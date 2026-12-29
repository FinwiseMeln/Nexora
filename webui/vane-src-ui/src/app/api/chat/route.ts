import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';
import ModelRegistry from '@/lib/models/registry';
import { ModelWithProvider } from '@/lib/models/types';
import SearchAgent from '@/lib/agents/search';
import SessionManager from '@/lib/session';
import { ChatTurnMessage } from '@/lib/types';
import { SearchSources } from '@/lib/agents/search/types';
import db from '@/lib/db';
import { eq } from 'drizzle-orm';
import { chats } from '@/lib/db/schema';
import UploadManager from '@/lib/uploads/manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STOP_JOBS_SLOT = Symbol.for('nexora.vane.activeJobs');
const ABORT_SCOPE_SLOT = Symbol.for('nexora.vane.abortScope');
const FETCH_PATCHED_SLOT = Symbol.for('nexora.vane.fetchPatched');

const g = globalThis as Record<symbol, any>;
const activeJobs: Map<string, () => Promise<void>> = (g[STOP_JOBS_SLOT] ??=
  new Map());
const abortScope: AsyncLocalStorage<AbortSignal> = (g[ABORT_SCOPE_SLOT] ??=
  new AsyncLocalStorage());

if (!g[FETCH_PATCHED_SLOT]) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
    const signal = abortScope.getStore();
    if (!signal) {
      return originalFetch.call(this, input, init);
    }
    if (signal.aborted) {
      return Promise.reject(signal.reason);
    }
    const other =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    return originalFetch.call(this, input, {
      ...init,
      signal: other ? AbortSignal.any([other, signal]) : signal,
    });
  };
  g[FETCH_PATCHED_SLOT] = true;
}

const messageSchema = z.object({
  messageId: z.string().min(1, 'Message ID is required'),
  chatId: z.string().min(1, 'Chat ID is required'),
  content: z.string().min(1, 'Message content is required'),
});

const chatModelSchema: z.ZodType<ModelWithProvider> = z.object({
  providerId: z.string({ message: 'Chat model provider id must be provided' }),
  key: z.string({ message: 'Chat model key must be provided' }),
});

const embeddingModelSchema: z.ZodType<ModelWithProvider> = z.object({
  providerId: z.string({
    message: 'Embedding model provider id must be provided',
  }),
  key: z.string({ message: 'Embedding model key must be provided' }),
});

const bodySchema = z.object({
  message: messageSchema,
  optimizationMode: z.enum(['speed', 'balanced', 'quality'], {
    message: 'Optimization mode must be one of: speed, balanced, quality',
  }),
  sources: z.array(z.string()).optional().default([]),
  history: z
    .array(z.tuple([z.string(), z.string()]))
    .optional()
    .default([]),
  files: z.array(z.string()).optional().default([]),
  chatModel: chatModelSchema,
  embeddingModel: embeddingModelSchema,
  systemInstructions: z.string().nullable().optional().default(''),
});

type Body = z.infer<typeof bodySchema>;

const safeValidateBody = (data: unknown) => {
  const result = bodySchema.safeParse(data);

  if (!result.success) {
    return {
      success: false,
      error: result.error.issues.map((e: any) => ({
        path: e.path.join('.'),
        message: e.message,
      })),
    };
  }

  return {
    success: true,
    data: result.data,
  };
};

const ensureChatExists = async (input: {
  id: string;
  sources: SearchSources[];
  query: string;
  fileIds: string[];
}) => {
  try {
    const exists = await db.query.chats
      .findFirst({
        where: eq(chats.id, input.id),
      })
      .execute();

    if (!exists) {
      await db.insert(chats).values({
        id: input.id,
        createdAt: new Date().toISOString(),
        sources: input.sources,
        title: input.query,
        files: input.fileIds.map((id) => {
          return {
            fileId: id,
            name: UploadManager.getFile(id)?.name || 'Uploaded File',
          };
        }),
      });
    }
  } catch (err) {
    console.error('Failed to check/save chat:', err);
  }
};

export const POST = async (req: Request) => {
  try {
    if (req.headers.get('x-nexora-stop') === '1') {
      const { chatId, messageId } = (await req.json()) as {
        chatId?: string;
        messageId?: string;
      };
      const stop = activeJobs.get(JSON.stringify([chatId, messageId]));
      if (!stop) {
        return Response.json({ stopped: false }, { status: 404 });
      }
      await stop();
      return Response.json({ stopped: true });
    }

    const reqBody = (await req.json()) as Body;

    const parseBody = safeValidateBody(reqBody);

    if (!parseBody.success) {
      return Response.json(
        { message: 'Invalid request body', error: parseBody.error },
        { status: 400 },
      );
    }

    const body = parseBody.data as Body;
    const { message } = body;

    if (message.content === '') {
      return Response.json(
        {
          message: 'Please provide a message to process',
        },
        { status: 400 },
      );
    }

    const registry = new ModelRegistry();

    const [llm, embedding] = await Promise.all([
      registry.loadChatModel(body.chatModel.providerId, body.chatModel.key),
      registry.loadEmbeddingModel(
        body.embeddingModel.providerId,
        body.embeddingModel.key,
      ),
    ]);

    const history: ChatTurnMessage[] = body.history.map((msg) => {
      if (msg[0] === 'human') {
        return {
          role: 'user',
          content: msg[1],
        };
      } else {
        return {
          role: 'assistant',
          content: msg[1],
        };
      }
    });

    const agent = new SearchAgent();
    const session = SessionManager.createSession();
    const jobKey = JSON.stringify([body.message.chatId, body.message.messageId]);
    const abortController = new AbortController();
    const signal = abortController.signal;

    const responseStream = new TransformStream();
    const writer = responseStream.writable.getWriter();
    const encoder = new TextEncoder();

    const safeWrite = (payload: unknown) => {
      try {
        void writer.write(encoder.encode(JSON.stringify(payload) + '\n'));
      } catch {
        // Stream already closed by client disconnect.
      }
    };

    const safeClose = () => {
      try {
        void writer.close();
      } catch {
        // Stream already closed.
      }
    };

    const disconnect = session.subscribe((event: string, data: any) => {
      if (event === 'data') {
        if (data.type === 'block') {
          safeWrite({ type: 'block', block: data.block });
        } else if (data.type === 'updateBlock') {
          safeWrite({
            type: 'updateBlock',
            blockId: data.blockId,
            patch: data.patch,
          });
        } else if (data.type === 'researchComplete') {
          safeWrite({ type: 'researchComplete' });
        }
      } else if (event === 'end') {
        safeWrite({ type: 'messageEnd' });
        safeClose();
        session.removeAllListeners();
      } else if (event === 'error') {
        safeWrite({ type: 'error', data: data.data });
        safeClose();
        session.removeAllListeners();
      }
    });

    abortScope.run(signal, () =>
      agent.searchAsync(
        session,
        {
          chatHistory: history,
          followUp: message.content,
          chatId: body.message.chatId,
          messageId: body.message.messageId,
          config: {
            llm,
            embedding: embedding,
            sources: body.sources as SearchSources[],
            mode: body.optimizationMode,
            fileIds: body.files,
            systemInstructions: body.systemInstructions || 'None',
          },
        },
        {
          signal,
          registerStop: (stop) => {
            activeJobs.set(jobKey, stop);
          },
          cleanupStop: (stop) => {
            if (activeJobs.get(jobKey) === stop) {
              activeJobs.delete(jobKey);
            }
          },
          abortController,
        },
      ),
    );

    ensureChatExists({
      id: body.message.chatId,
      sources: body.sources as SearchSources[],
      fileIds: body.files,
      query: body.message.content,
    });

    req.signal.addEventListener('abort', () => {
      disconnect();
      safeClose();
    });

    return new Response(responseStream.readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
        'Cache-Control': 'no-cache, no-transform',
      },
    });
  } catch (err) {
    console.error('An error occurred while processing chat request:', err);
    return Response.json(
      { message: 'An error occurred while processing chat request' },
      { status: 500 },
    );
  }
};
