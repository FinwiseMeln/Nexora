import { AsyncLocalStorage } from 'node:async_hooks';

const ABORT_SCOPE_SLOT = Symbol.for('nexora.vane.abortScope');
const FETCH_PATCHED_SLOT = Symbol.for('nexora.vane.fetchPatched');

const g = globalThis as Record<symbol, any>;
export const abortScope: AsyncLocalStorage<AbortSignal> = (g[ABORT_SCOPE_SLOT] ??=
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

// Keep the existing five minute Quality ceiling for every entry point.
export function searchSignal(parent?: AbortSignal) {
  return AbortSignal.any([AbortSignal.timeout(300_000), ...(parent ? [parent] : [])]);
}

export async function untilAbort<T>(signal: AbortSignal, run: () => Promise<T>) {
  signal.throwIfAborted();
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, {once: true});
  });
  try {
    return await Promise.race([abortScope.run(signal, run), cancelled]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

// Some adapters ignore signals. Guard each admission as well as the overall wait.
export function cancellableModel<T extends object>(model: T, signal: AbortSignal): T {
  if (!model) return model;
  return new Proxy(model, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      return (...args: any[]) => {
        signal.throwIfAborted();
        if (['generateText','generateObject','streamText','streamObject'].includes(String(key))) {
          args[0] = {...args[0], signal: args[0]?.signal ?? signal};
        }
        return value.apply(target, args);
      };
    },
  });
}
