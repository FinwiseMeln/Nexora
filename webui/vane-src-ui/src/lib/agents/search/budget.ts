// One per Quality request. Admission is synchronous, before any await.
export class Budget {
  calls = 0;
  remaining = 450000;
  held = 0;
  focused = false;
  // Partition the existing envelope. The writer's reservation is independent.
  holdForEvidence() {
    if (!this.held && !this.focused && this.remaining > 120000) {
      this.held = 110000;
      this.remaining -= this.held;
    }
  }
  releaseForEvidence(missing:boolean, iteration:number, specificEdition=false) {
    if (!this.held || this.research.aborted || this.phase === 'finished' || this.stale >= 2) return;
    // Another document may introduce a new gap. Do not release the reserve
    // simply because one intermediate set of excerpts appears complete.
    if (!specificEdition && this.remaining > 55000 && this.calls < 41 && this.searches.size < 23 && iteration < 7 && !this.stale) return;
    this.remaining += this.held;
    this.held = 0;
    this.focused = missing;
  }
  searches = new Set<string>();
  documents = new Set<string>();
  facts = new Set<string>();
  stale = 0;
  busy = 0;
  queue: Array<() => void> = [];
  phase = 'classifier';
  deadline: AbortSignal;
  research: AbortSignal;
  constructor(signal?: AbortSignal, total = 300000, reserve = 75000) {
    this.deadline = AbortSignal.any([AbortSignal.timeout(total), ...(signal ? [signal] : [])]);
    this.research = AbortSignal.any([this.deadline, AbortSignal.timeout(total - reserve)]);
  }
  get exhausted() {
    return this.phase === 'finished' || this.calls >= (this.held ? 43 : 49) || this.remaining <= 0 || this.research.aborted || this.stale >= 2;
  }
  admit(writer: boolean, units: number) {
    this.deadline.throwIfAborted();
    if (writer) {
      if (this.calls >= 50 || this.phase === 'finished') throw Error('Writer already admitted');
      this.phase = 'finished';
    } else {
      if (this.exhausted || units > this.remaining || this.phase === 'finished') {
        this.remaining = 0;
        throw Error('Research budget reserved for writer');
      }
      this.remaining -= units;
    }
    this.calls++;
  }
  unique(query: string, scope: string) {
    const key = scope + ':' + query.trim().toLowerCase().replace(/\s+/g, ' ');
    if (this.exhausted || this.searches.size >= (this.held ? 24 : 27) || this.searches.has(key)) return false;
    this.searches.add(key);
    return true;
  }
  progress(results: string[]) {
    const before = this.facts.size;
    for (const fact of results) {
      const key = fact.toLowerCase().replace(/\s+/g, ' ').trim();
      if (key) this.facts.add(key);
    }
    this.stale = before === this.facts.size ? this.stale + 1 : 0;
  }
  async untilCutoff<T>(operation: Promise<T>): Promise<T> {
    const signal = this.research;
    let cancel = () => {};
    const cutoff = new Promise<never>((_, reject) => {
      cancel = () => reject(signal.reason);
      if (signal.aborted) cancel();
      else signal.addEventListener('abort', cancel, {once:true});
    });
    try { return await Promise.race([operation, cutoff]); }
    finally { signal.removeEventListener('abort', cancel); }
  }
  async extract<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy >= 2) await new Promise<void>(resolve => this.queue.push(resolve));
    else this.busy++;
    try {
      this.research.throwIfAborted();
      if (this.exhausted) throw Error('Extraction budget exhausted');
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next(); else this.busy--;
    }
  }
}
const budgets = new WeakMap<object, Budget>();
export const budgetOf = (model: object) => budgets.get(model);
export function withBudget<T extends object>(model: T, budget: Budget): T {
  const proxy = new Proxy(model, {
    get(target, key) {
      const fn: any = Reflect.get(target, key);
      if (!['generateObject','generateText','streamText'].includes(String(key))) return fn;
      return (input: any) => {
        const phase = input.stage || (input.tools ? 'researcher' : budget.phase);
        const writer = phase === 'writer';
        const maxTokens = Math.min(input.options?.maxTokens ?? Infinity, writer ? 8192 : 2048);
        // Conservative UTF-8 input accounting for the local research envelope.
        const units = Buffer.byteLength(JSON.stringify(input.messages)) + maxTokens;
        budget.admit(writer, units);
        if (process.env.VANE_EVIDENCE_TRACE === '1')
          console.info('vane_units '+JSON.stringify({phase,units,left:budget.remaining,held:budget.held,focused:budget.focused}));
        return fn.call(target, {...input, stage: phase,
          signal: writer ? budget.deadline : budget.research,
          options: {...input.options, maxTokens}});
      };
    }
  });
  budgets.set(proxy,budget);
  return proxy;
}
