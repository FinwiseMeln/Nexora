import { Budget, withBudget } from './budget';
import { ResearcherOutput, SearchAgentInput } from './types';
import SessionManager from '@/lib/session';
import { classify } from './classifier';
import Researcher from './researcher';
import { getWriterPrompt } from '@/lib/prompts/search/writer';
import { WidgetExecutor } from './widgets';
import { formatEvidenceForWriter } from './evidence';

import { checkAnswer, type Outcome } from './outcome';
import { requestedRoute } from './routing';
import { cancellableModel } from './deadline';
import { getTokenCount } from '@/lib/utils/splitText';
import type { ChatTurnMessage } from '@/lib/types';

// Keep a contiguous suffix of whole turns. cl100k_base is an estimate, so
// reserve extra space for the provider's chat template and message separators.
function recentTurns(history: ChatTurnMessage[], remaining: number) {
  let start = history.length;
  for (let i = history.length - 1; i >= 0; i--) {
    remaining -= getTokenCount(history[i].content) + 16;
    if (remaining < 0) break;
    if (history[i].role === 'user') start = i;
  }
  return history.slice(start);
}

const contextLimit: Outcome = {
  status: 'error', reason: 'context_limit',
  message: 'Запрос не помещается в контекст модели. Сократите вопрос или объём материалов.',
};

export async function generateAnswer(
  session: SessionManager,
  input: SearchAgentInput,
  signal: AbortSignal,
  chat: boolean,
): Promise<Outcome> {
  signal.throwIfAborted();
  const budget = input.config.mode === 'quality' ? new Budget(signal) : undefined;
  const llm = cancellableModel(input.config.llm, signal);
  const windowSize = llm.contextWindow;
  const outputReserve = 8192;
  const available = windowSize ? windowSize - outputReserve - 1024 - getTokenCount(input.followUp) : Infinity;
  let evidenceLimit: number | undefined;
  if (windowSize) {
    const promptCost = getTokenCount(getWriterPrompt('', input.config.systemInstructions, input.config.mode, input.followUp));
    if (available <= promptCost) return contextLimit;
    evidenceLimit = available - promptCost;
    input = {...input, chatHistory: recentTurns(input.chatHistory, evidenceLimit)};
  }
  input = {...input, config: {...input.config,
    llm: budget ? withBudget(llm, budget) : llm,
    embedding: cancellableModel(input.config.embedding, signal),
  }};
  const classification = await classify({
    chatHistory: input.chatHistory,
    enabledSources: input.config.sources,
    fileIds: input.config.fileIds,
    query: input.followUp,
    llm: input.config.llm,
  });

  signal.throwIfAborted();
  if (requestedRoute(input.followUp,input.config)) {
    classification.classification.skipSearch = false;
  }
  if (budget) budget.phase = 'widget';
  const widgetPromise = WidgetExecutor.executeAll({
    classification,
    chatHistory: input.chatHistory,
    followUp: input.followUp,
    llm: input.config.llm,
  }).catch(() => []);

  let searchPromise: Promise<ResearcherOutput> | null = null;

  if (!classification.classification.skipSearch) {
    const researcher = new Researcher();
    searchPromise = researcher.research(chat ? session : new SessionManager(), {
      signal,
      evidenceLimit,
      chatHistory: input.chatHistory,
      followUp: input.followUp,
      classification: classification,
      config: input.config,
    });
  }

  const [widgetOutputs, searchResults] = await Promise.all([
    widgetPromise,
    searchPromise,
  ]);

  signal.throwIfAborted();
  if (chat) {
    for (const output of widgetOutputs) {
      session.emitBlock({id: crypto.randomUUID(), type: 'widget',
        data: {widgetType: output.type, params: output.data}});
    }
  } else if (searchResults) {
    session.emit('data', {
      type: 'searchResults',
      data: searchResults.searchFindings,
      failedSources: searchResults.failedSources ?? [],
    });
  }

  session.emit('data', {
    type: 'researchComplete',
  });

  const finalContext = searchResults?.evidenceBundle
    ? formatEvidenceForWriter(searchResults.evidenceBundle)
    : searchResults?.searchFindings
        .map(
          (f, index) =>
            `<result index="${index + 1}" title="${f.metadata.title}">${f.content}</result>`,
        )
        .join('\n') || '';

  const widgetContext = widgetOutputs
    .map((o) => {
      return `<result>${o.llmContext}</result>`;
    })
    .join('\n-------------\n');

  const finalContextWithWidgets = `<search_results note="These are the search results and assistant can cite these">\n${finalContext}\n</search_results>\n<widgets_result noteForAssistant="Its output is already showed to the user, assistant can use this information to answer the query but do not CITE this as a souce">\n${widgetContext}\n</widgets_result>`;

  const writerPrompt = getWriterPrompt(
    finalContextWithWidgets,
    input.config.systemInstructions,
    input.config.mode,
    input.followUp,
  ) + (searchResults?.editionGap || '') + (classification.classification.skipSearch ? " Search intentionally skipped. Do not append a search-status note or disclaimer about missing external sources. Respect the total sentence limit." : "");

  if (budget) budget.phase = 'writer';
  const historySpace = windowSize ? available - getTokenCount(writerPrompt) : Infinity;
  if (historySpace < 0) return contextLimit;
  const answerStream = input.config.llm.streamText({
    stage: 'writer',
    ...(windowSize ? {options: {maxTokens: outputReserve}} : {}),
    messages: [
      {
        role: 'system',
        content: writerPrompt,
      },
      ...(windowSize ? recentTurns(input.chatHistory, historySpace) : input.chatHistory),
      {
        role: 'user',
        content: input.followUp,
      },
    ],
  });


  let text = '';
  let finishReason: string | undefined;
  let incomplete = false;
  const id = crypto.randomUUID();
  // Catch only errors from the provider. A failed block update must still fail the request.
  while (true) {
    let next;
    try {
      next = await answerStream.next();
    } catch (error) {
      if (signal.aborted || !text.trim()) throw error;
      finishReason = 'interrupted';
      break;
    }
    if (next.done) break;
    signal.throwIfAborted();
    const chunk = next.value;
    finishReason = chunk.additionalInfo?.finishReason || finishReason;
    incomplete = chunk.done !== true;
    if (!chunk.contentChunk) continue;
    const first = !text;
    text += chunk.contentChunk;
    if (!chat) {
      session.emit('data', {type: 'response', data: chunk.contentChunk, provisional: true});
    } else if (first) {
      session.emitBlock({id, type: 'text', data: text});
    } else {
      session.updateBlock(id, [{op:'replace', path:'/data', value:text}]);
    }
  }
  signal.throwIfAborted();
  const outcome = checkAnswer(text, searchResults?.searchFindings ?? [], finishReason, incomplete);
  if (outcome.status === 'completed' && searchResults && !searchResults.searchFindings.length &&
      searchResults.failedSources?.some(item=>item.status !== 'no_match')) {
    outcome.status = 'partial';
    outcome.reason = 'sources_unavailable';
  }
  if (chat && outcome.message !== text && text) {
    session.updateBlock(id, [{op:'replace', path:'/data', value:outcome.message}]);
  }
  return outcome;
}
