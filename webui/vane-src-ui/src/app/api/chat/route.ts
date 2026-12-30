import { searchSignal, untilAbort } from '@/lib/agents/search/deadline';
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
const g = globalThis as Record<symbol, any>;
const activeJobs: Map<string, () => Promise<void>> = (g[STOP_JOBS_SLOT] ??= new Map());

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
  sources: z.array(z.enum(['web','academic','discussions'])).optional().default([]),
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
  files: {fileId:string;name:string}[];
}) => {
  try {
    const exists = await db.query.chats
      .findFirst({
        where: eq(chats.id, input.id),
      })
      .execute();

    const files = input.files;
    if (exists) {
      await db.update(chats).set({sources:input.sources,files}).where(eq(chats.id,input.id)).execute();
    } else {
      await db.insert(chats).values({
        id: input.id,
        createdAt: new Date().toISOString(),
        sources: input.sources,
        title: input.query,
        files,
      });
    }
  } catch {
    throw new Error('Failed to save chat');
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

    if (!message.content.trim()) {
      return Response.json(
        {
          message: 'Please provide a message to process',
        },
        { status: 400 },
      );
    }

    const registry = new ModelRegistry();

    const deadline = searchSignal();
    const [llm, embedding] = await untilAbort(AbortSignal.any([deadline,req.signal]), () => Promise.all([
      registry.loadChatModel(body.chatModel.providerId, body.chatModel.key),
      registry.loadEmbeddingModel(
        body.embeddingModel.providerId,
        body.embeddingModel.key,
      ),
    ]));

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

    const files = body.files.map(fileId=>({
      fileId,name:UploadManager.getFile(fileId)?.name || 'Файл',
    }));
    await ensureChatExists({id: message.chatId, sources: body.sources, files, query: message.content});
    const agent = new SearchAgent();
    const session = SessionManager.createSession();
    const jobKey = JSON.stringify([body.message.chatId, body.message.messageId]);
    const abortController = new AbortController();
    const signal = AbortSignal.any([deadline,abortController.signal]);

    const response = session.chatResponse(req.signal);
    void agent.searchAsync(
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
            files,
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
      ).catch(() => session.emit('error', {status:'error',data:'Не удалось завершить ответ.'}));

    return response;
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      return Response.json({status:'error',reason:'timeout',message:'Время ожидания ответа истекло.'},{status:504});
    }
    return Response.json(
      { message: 'An error occurred while processing chat request' },
      { status: 500 },
    );
  }
};
