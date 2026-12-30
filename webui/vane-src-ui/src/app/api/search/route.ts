import { searchSignal, untilAbort } from '@/lib/agents/search/deadline';
import { failure, type Outcome } from '@/lib/agents/search/outcome';
import type { Chunk } from '@/lib/types';
import type { FailedSource } from '@/lib/agents/search/evidence';
import ModelRegistry from '@/lib/models/registry';
import { ModelWithProvider } from '@/lib/models/types';
import SessionManager from '@/lib/session';
import { ChatTurnMessage } from '@/lib/types';
import { SearchSources } from '@/lib/agents/search/types';
import APISearchAgent from '@/lib/agents/search/api';

interface ChatRequestBody {
  optimizationMode: 'speed' | 'balanced' | 'quality';
  sources: SearchSources[];
  chatModel: ModelWithProvider;
  embeddingModel: ModelWithProvider;
  query: string;
  history: Array<[string, string]>;
  stream?: boolean;
  systemInstructions?: string;
}

function validRequest(value: unknown): value is ChatRequestBody {
  if (!value || typeof value !== 'object') return false;
  const body = value as Partial<ChatRequestBody>;
  const nonempty = (s: unknown) => typeof s === 'string' && !!s.trim();
  const model = (m?: ModelWithProvider) => nonempty(m?.providerId) && nonempty(m?.key);
  return nonempty(body.query) && model(body.chatModel) && model(body.embeddingModel) &&
    Array.isArray(body.sources) && body.sources.every(s => ['web','academic','discussions'].includes(s)) &&
    (body.optimizationMode === undefined || ['speed','balanced','quality'].includes(body.optimizationMode)) &&
    (body.stream === undefined || typeof body.stream === 'boolean') &&
    (body.systemInstructions === undefined || typeof body.systemInstructions === 'string') &&
    (body.history === undefined || (Array.isArray(body.history) && body.history.every(pair =>
      Array.isArray(pair) && pair.length === 2 && ['human','assistant'].includes(pair[0]) && typeof pair[1] === 'string')));
}

export const POST = async (req: Request) => {
  const cancel = new AbortController();
  const signal = searchSignal(AbortSignal.any([req.signal,cancel.signal]));
  try {
    const body: unknown = await untilAbort(signal, () => req.json().catch(() => null));
    if (!validRequest(body)) {
      return Response.json(
        { status: 'error', reason: 'invalid_request', message: 'Invalid search request' },
        { status: 400 },
      );
    }

    body.history = body.history || [];
    body.optimizationMode = body.optimizationMode || 'speed';
    body.stream = body.stream || false;

    const registry = new ModelRegistry();

    const [llm, embeddings] = await untilAbort(signal, () => Promise.all([
      registry.loadChatModel(body.chatModel.providerId, body.chatModel.key),
      registry.loadEmbeddingModel(
        body.embeddingModel.providerId,
        body.embeddingModel.key,
      ),
    ]));

    const history: ChatTurnMessage[] = body.history.map((msg) => {
      return msg[0] === 'human'
        ? { role: 'user', content: msg[1] }
        : { role: 'assistant', content: msg[1] };
    });


    // Standalone API calls have no reconnect endpoint. Do not retain them in the chat registry.
    const session = new SessionManager();
    const agent = new APISearchAgent();
    const run = (send: (payload: Record<string,unknown>) => void, finish: (outcome: Outcome) => void) => {
      let settled = false;
      const complete = (outcome: Outcome) => {
        if (settled) return;
        settled = true;
        unsubscribe();
        finish(outcome);
      };
      const unsubscribe = session.subscribe((event, data) => {
        if (event === 'data' && data.type === 'searchResults') {
          send({type:'sources', data:data.data, failedSources:data.failedSources ?? []});
        } else if (event === 'data' && data.type === 'response') {
          send(data);
        } else if (event === 'end' || event === 'error') {
          complete(data);
        }
      });
      void agent.searchAsync(session, {
        chatHistory: history,
        config: {
          embedding: embeddings, llm, sources: body.sources,
          mode: body.optimizationMode, fileIds: [],
          systemInstructions: body.systemInstructions || '',
        },
        followUp: body.query, chatId: crypto.randomUUID(), messageId: crypto.randomUUID(),
      }, signal).catch(() => complete(failure(signal)));
    };

    if (!body.stream) {
      return new Promise<Response>(resolve => {
        let sources: Chunk[] = [];
        let failedSources: FailedSource[] = [];
        run(event => {
          if (event.type === 'sources') {
            sources = event.data as Chunk[];
            failedSources = event.failedSources as FailedSource[];
          }
        }, outcome => resolve(Response.json({...outcome, sources, failedSources},
          {status: httpStatus(outcome)})));
      });
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        const send = (data: Record<string,unknown>) => {
          if (!cancel.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(data) + '\n'));
        };
        send({type:'init',data:'Stream connected'});
        run(send, outcome => {
          if (cancel.signal.aborted) return;
          send({type:outcome.status === 'error' ? 'error' : 'done', ...outcome});
          controller.close();
        });
      },
      cancel() { cancel.abort(); },
    });
    return new Response(stream, {headers: {
      'Content-Type':'application/x-ndjson; charset=utf-8',
      'Cache-Control':'no-cache, no-transform',
    }});
  } catch {
    const outcome = failure(signal);
    return Response.json(outcome, {status:httpStatus(outcome)});
  }
};

function httpStatus(outcome: Outcome) {
  if (outcome.reason === 'context_limit') return 413;
  if (outcome.status === 'stopped') return 499;
  if (outcome.reason === 'timeout') return 504;
  if (outcome.status === 'error') return 500;
  return 200;
}
