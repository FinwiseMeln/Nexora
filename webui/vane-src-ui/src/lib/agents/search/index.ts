import { Budget, withBudget } from './budget';
import { ResearcherOutput, SearchAgentInput } from './types';
import SessionManager from '@/lib/session';
import { classify } from './classifier';
import Researcher from './researcher';
import { getWriterPrompt } from '@/lib/prompts/search/writer';
import { WidgetExecutor } from './widgets';
import db from '@/lib/db';
import { messages } from '@/lib/db/schema';
import { and, eq, gt } from 'drizzle-orm';
import { TextBlock } from '@/lib/types';
import { formatEvidenceForWriter } from './evidence';

export interface SearchControl {
  signal: AbortSignal;
  abortController: AbortController;
  registerStop: (stop: () => Promise<void>) => void;
  cleanupStop: (stop: () => Promise<void>) => void;
}

const HTTP_ERROR_MESSAGES: Record<number, string> = {
  400: 'Проверьте Model key и поддержку инструментов и структурированных ответов.',
  401: 'Проверьте авторизацию подключения.',
  402: 'Проверьте баланс и тариф модели.',
  403: 'Провайдер отказал в доступе. Проверьте тариф и доступ к модели.',
  404: 'Проверьте Model key и адрес подключения.',
  413: 'Слишком большой запрос. Попробуйте новый чат или меньше документов.',
  429: 'Достигнут лимит запросов. Подождите или смените модель.',
  502: 'Шлюз не получил корректный ответ. Проверьте доступность и совместимость модели.',
  503: 'Маршрут временно недоступен. Повторите позже.',
  504: 'Превышено время ожидания модели. Попробуйте позже.',
};

class SearchAgent {
  async searchAsync(
    session: SessionManager,
    input: SearchAgentInput,
    control?: SearchControl,
  ) {
    let finishStop: Promise<void> | undefined;
    const stop = () => {
      if (!finishStop) {
        finishStop = (async () => {
          control?.abortController.abort();
          session.emitBlock({
            id: 'stopped-' + crypto.randomUUID(),
            type: 'text',
            data: 'Остановлено пользователем.',
          });
          await db
            .update(messages)
            .set({
              status: 'completed',
              responseBlocks: session.getAllBlocks(),
            })
            .where(
              and(
                eq(messages.backendId, session.id),
                eq(messages.status, 'answering'),
              ),
            )
            .execute();
          session.emit('end', {});
        })();
      }
      return finishStop;
    };

    try {
      return await this.runSearch(session, input, control?.signal, () =>
        control?.registerStop(stop),
      );
    } catch (err: any) {
      if (control?.signal.aborted) {
        return finishStop;
      }
      const status = Number.isInteger(err?.status) ? (err.status as number) : 0;
      const reason =
        HTTP_ERROR_MESSAGES[status] ||
        'Не удалось завершить ответ. Проверьте подключение и совместимость модели с Vane.';
      const model = (input.config.llm as any)?.config?.model;
      const title = typeof model === 'string' ? model.slice(0, 120) : 'Vane';
      const data = title + (status ? ' · HTTP ' + status : '') + '. ' + reason;
      try {
        await db
          .update(messages)
          .set({
            status: 'error',
            responseBlocks: session.getAllBlocks(),
          })
          .where(
            and(
              eq(messages.backendId, session.id),
              eq(messages.status, 'answering'),
            ),
          )
          .execute();
      } catch {
        // Always notify a connected client even if storage failed.
      }
      try {
        session.emit('error', { data });
      } catch {
        // The tab was closed.
      }
    } finally {
      control?.cleanupStop(stop);
    }
  }

  private async runSearch(
    session: SessionManager,
    input: SearchAgentInput,
    signal?: AbortSignal,
    register?: () => void,
  ) {
    const exists = await db.query.messages.findFirst({
      where: and(
        eq(messages.chatId, input.chatId),
        eq(messages.messageId, input.messageId),
      ),
    });

    if (!exists) {
      await db.insert(messages).values({
        chatId: input.chatId,
        messageId: input.messageId,
        backendId: session.id,
        query: input.followUp,
        createdAt: new Date().toISOString(),
        status: 'answering',
        responseBlocks: [],
      });
    } else {
      await db
        .delete(messages)
        .where(
          and(eq(messages.chatId, input.chatId), gt(messages.id, exists.id)),
        )
        .execute();
      await db
        .update(messages)
        .set({
          status: 'answering',
          backendId: session.id,
          responseBlocks: [],
        })
        .where(
          and(
            eq(messages.chatId, input.chatId),
            eq(messages.messageId, input.messageId),
          ),
        )
        .execute();
    }

    register?.();
    const budget = input.config.mode === 'quality' ? new Budget(signal) : undefined;
    if (budget) input = {...input, config: {...input.config, llm: withBudget(input.config.llm, budget)}};
    const classification = await classify({
      chatHistory: input.chatHistory,
      enabledSources: input.config.sources,
      query: input.followUp,
      llm: input.config.llm,
    });

    if (budget) budget.phase = 'widget';
    const widgetPromise = WidgetExecutor.executeAll({
      classification,
      chatHistory: input.chatHistory,
      followUp: input.followUp,
      llm: input.config.llm,
    }).then((widgetOutputs) => {
      widgetOutputs.forEach((o) => {
        session.emitBlock({
          id: crypto.randomUUID(),
          type: 'widget',
          data: {
            widgetType: o.type,
            params: o.data,
          },
        });
      });
      return widgetOutputs;
    });

    let searchPromise: Promise<ResearcherOutput> | null = null;

    if (!classification.classification.skipSearch) {
      const researcher = new Researcher();
      searchPromise = researcher.research(session, {
        signal,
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

    signal?.throwIfAborted();
    session.emit('data', {
      type: 'researchComplete',
    });

    let finalContext =
      '<Query to be answered without searching; Search not made>';

    if (searchResults?.evidenceBundle) {
      finalContext = formatEvidenceForWriter(searchResults.evidenceBundle);
    } else if (searchResults) {
      finalContext = searchResults.searchFindings
        .map(
          (f, index) =>
            `<result index="${index + 1}" title="${f.metadata.title}">${f.content}</result>`,
        )
        .join('\n');
    }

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
    const answerStream = input.config.llm.streamText({
      stage: 'writer',
      messages: [
        {
          role: 'system',
          content: writerPrompt,
        },
        ...input.chatHistory,
        {
          role: 'user',
          content: input.followUp,
        },
      ],
    });

    let responseBlockId = '';

    for await (const chunk of answerStream) {
      if (signal?.aborted) return;
      if (!responseBlockId) {
        const block: TextBlock = {
          id: crypto.randomUUID(),
          type: 'text',
          data: chunk.contentChunk,
        };

        session.emitBlock(block);

        responseBlockId = block.id;
      } else {
        const block = session.getBlock(responseBlockId) as TextBlock | null;

        if (!block) {
          continue;
        }

        block.data += chunk.contentChunk;

        session.updateBlock(block.id, [
          {
            op: 'replace',
            path: '/data',
            value: block.data,
          },
        ]);
      }
    }

    signal?.throwIfAborted();
    session.emit('end', {});

    await db
      .update(messages)
      .set({
        status: 'completed',
        responseBlocks: session.getAllBlocks(),
      })
      .where(
        and(
          eq(messages.chatId, input.chatId),
          eq(messages.messageId, input.messageId),
        ),
      )
      .execute();
  }
}

export default SearchAgent;
