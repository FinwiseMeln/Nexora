import type { SearchAgentInput } from './types';
import type SessionManager from '@/lib/session';
import { generateAnswer } from './answer';
import { searchSignal, untilAbort } from './deadline';
import { failure } from './outcome';

class APISearchAgent {
  async searchAsync(session: SessionManager, input: SearchAgentInput, parent?: AbortSignal) {
    const signal = searchSignal(parent);
    const result = await untilAbort(signal, () => generateAnswer(session, input, signal, false))
      .catch(() => failure(signal));
    session.emit(result.status === 'error' ? 'error' : 'end', result);
  }
}

export default APISearchAgent;
