import type { SearchAgentInput } from './types';
import type SessionManager from '@/lib/session';
import db from '@/lib/db';
import { messages } from '@/lib/db/schema';
import { and, eq, gt } from 'drizzle-orm';
import { generateAnswer } from './answer';
import { searchSignal, untilAbort } from './deadline';
import { failure, type Outcome } from './outcome';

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
  async searchAsync(session: SessionManager, input: SearchAgentInput, control?: SearchControl) {
    const signal = searchSignal(control?.signal);
    let saving = false;
    let resolveStop!: () => void;
    const finished = new Promise<void>(resolve => { resolveStop = resolve; });
    const stop = () => {
      control?.abortController.abort();
      return finished;
    };
    const persist = (status: Outcome['status']) => db.update(messages)
      .set({status, responseBlocks:session.getAllBlocks()})
      .where(and(eq(messages.backendId,session.id), eq(messages.status,'answering')))
      .execute();

    try {
      await this.prepare(session, input);
      control?.registerStop(stop);
      session.emitBlock({
        id:crypto.randomUUID(), type:'request',
        data:{
          mode:input.config.mode,
          sources:input.config.sources,
          files:input.config.files ?? input.config.fileIds.map(fileId=>({fileId,name:'Файл'})),
        },
      });
      const outcome = await untilAbort(signal, () => generateAnswer(session, input, signal, true))
        .catch(err => {
          if (!signal.aborted) throw err;
          return failure(signal);
        });
      control?.cleanupStop(stop);
      if (outcome.status === 'stopped' || outcome.status === 'partial') {
        session.emitBlock({
          id: outcome.status + '-' + crypto.randomUUID(),
          type: 'text',
          data: outcome.status === 'stopped' ? outcome.message :
            outcome.reason === 'length' ? 'Ответ прерван из-за ограничения длины.' :
            outcome.reason === 'interrupted' ? 'Получение ответа прервалось. Сохранена только часть текста.' :
            outcome.reason === 'missing_citation' ? 'В ответе есть числовые данные без ссылки на источник. Проверьте их перед использованием.' :
            'Ответ частичный. Проверьте отмеченные фрагменты и источники.',
        });
      }
      saving = true;
      const saved = await persist(outcome.status);
      if (saved?.changes === 0) throw Error('Stale chat');
      saving = false;
      if (outcome.status === 'error') {
        session.emit('error', {...outcome, data:outcome.message});
      } else {
        session.emit('end', outcome);
      }
    } catch (err: any) {
      const status = Number.isInteger(err?.status) ? (err.status as number) : 0;
      const reason = saving ? 'Не удалось сохранить результат в истории.' : HTTP_ERROR_MESSAGES[status] ||
        'Не удалось завершить ответ. Проверьте подключение и совместимость модели с Vane.';
      const model = (input.config.llm as any)?.config?.model;
      const title = typeof model === 'string' ? model.slice(0,120) : 'Vane';
      const data = title + (status ? ' · HTTP ' + status : '') + '. ' + reason;
      try { await persist('error'); } catch { /* A failed write must not hide the terminal event. */ }
      session.emit('error', {status:'error', reason:saving ? 'storage_failed' : 'search_failed', data});
    } finally {
      control?.cleanupStop(stop);
      resolveStop();
    }
  }

  private async prepare(session: SessionManager, input: SearchAgentInput) {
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
  }
}

export default SearchAgent;
