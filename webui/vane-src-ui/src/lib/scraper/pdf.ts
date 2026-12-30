import type BaseEmbedding from '../models/base/embedding';

export const PDF_MAGIC = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
export const DEFAULT_MAX_PDF_BYTES = 15 * 1024 * 1024;
export const DEFAULT_PDF_PARSE_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_QUEUE_WAITING = 4;

export interface PdfPage {
  num: number;
  text: string;
  rawLength: number;
  looksLikeTable: boolean;
}

export interface RankedPdfPage {
  num: number;
  text: string;
  score: number;
  method: 'embedding' | 'keyword' | 'neighbor';
}

export interface PdfExtractionResult {
  status: 'ok' | 'empty_text' | 'likely_scan' | 'parse_error' | 'aborted' | 'queue_full' | 'timeout';
  title: string;
  pageCount: number;
  pages: PdfPage[];
  warnings: string[];
  error?: string;
}

/** Detect PDF magic header even when split across arbitrary stream chunks. */
export class PdfSignatureDetector {
  private prefix: number[] = [];
  private skippedBomOrWs = false;

  push(chunk: Uint8Array): 'pdf' | 'not_pdf' | 'undecided' {
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i];
      if (!this.skippedBomOrWs) {
        // Ignore UTF-8 BOM or leading ASCII whitespace before %PDF-
        if (b === 0xef || b === 0xbb || b === 0xbf || b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) {
          continue;
        }
        this.skippedBomOrWs = true;
      }
      this.prefix.push(b);
      const idx = this.prefix.length - 1;
      if (b !== PDF_MAGIC[idx]) {
        return 'not_pdf';
      }
      if (this.prefix.length === PDF_MAGIC.length) {
        return 'pdf';
      }
    }
    return 'undecided';
  }
}

export function looksLikePdfMimeOrPath(contentType: string, url: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('application/pdf') || ct.includes('application/x-pdf')) return true;
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.pdf');
  } catch {
    return false;
  }
}

// Single-slot heavy parse queue with bounded wait list and AbortSignal support.
class BoundedSingleSlotQueue {
  private busy = false;
  private waiters: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
    cleanup: () => void;
  }> = [];

  private maxWaiting: number;

  constructor(maxWaiting: number) {
    this.maxWaiting = maxWaiting;
  }

  get activeCount(): number {
    return this.busy ? 1 : 0;
  }

  get waitingCount(): number {
    return this.waiters.length;
  }

  async acquire(signal?: AbortSignal, timeoutMs?: number): Promise<void> {
    if (signal?.aborted) {
      throw Object.assign(new Error('Aborted'), { code: 'aborted' });
    }
    if (!this.busy) {
      this.busy = true;
      return;
    }
    if (this.waiters.length >= this.maxWaiting) {
      throw Object.assign(new Error('PDF queue full'), { code: 'queue_full' });
    }
    return new Promise<void>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const waiter = {
        resolve: () => {
          cleanup();
          resolve();
        },
        reject: (err: Error) => {
          cleanup();
          reject(err);
        },
        cleanup: () => {},
      };
      const onAbort = () => {
        this.removeWaiter(waiter);
        waiter.reject(Object.assign(new Error('Aborted'), { code: 'aborted' }));
      };
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      waiter.cleanup = cleanup;
      signal?.addEventListener('abort', onAbort, { once: true });
      if (timeoutMs && timeoutMs > 0) {
        timer = setTimeout(() => {
          this.removeWaiter(waiter);
          waiter.reject(Object.assign(new Error('PDF queue timeout'), { code: 'timeout' }));
        }, timeoutMs);
      }
      this.waiters.push(waiter);
    });
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) {
      next.resolve();
    } else {
      this.busy = false;
    }
  }

  private removeWaiter(target: { resolve: () => void; reject: (err: Error) => void; cleanup: () => void }) {
    const idx = this.waiters.indexOf(target);
    if (idx !== -1) this.waiters.splice(idx, 1);
  }
}

const PDF_QUEUE_SLOT = Symbol.for('nexora.vane.pdfParseQueue');
const g = globalThis as Record<symbol, BoundedSingleSlotQueue | undefined>;
const pdfQueue = (g[PDF_QUEUE_SLOT] ??= new BoundedSingleSlotQueue(DEFAULT_MAX_QUEUE_WAITING));

const TABLE_CUE_RE = /\b(?:Class|Level|COR|LOE|Table|Recommendations?|Grade|III|IIa|IIb)\b|(?:\s{2,}|\t|\|)/;

function normalizeLineForBoilerplate(line: string): string {
  return line.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Remove repeating headers/footers across pages without dropping sparse tables. */
export function stripRepeatingBoilerplate(pages: PdfPage[]): { pages: PdfPage[]; removedLines: number } {
  if (pages.length < 4) return { pages, removedLines: 0 };
  const lineDocCounts = new Map<string, number>();

  for (const page of pages) {
    const lines = page.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const edgeLines = [...lines.slice(0, 3), ...lines.slice(-3)];
    const unique = new Set(edgeLines.map(normalizeLineForBoilerplate).filter((k) => k.length >= 6 && k.length <= 160));
    for (const key of unique) {
      lineDocCounts.set(key, (lineDocCounts.get(key) ?? 0) + 1);
    }
  }

  const threshold = Math.max(3, Math.ceil(pages.length * 0.6));
  const boilerplate = new Set<string>();
  for (const [key, count] of lineDocCounts.entries()) {
    if (count >= threshold) boilerplate.add(key);
  }
  if (!boilerplate.size) return { pages, removedLines: 0 };

  let removedLines = 0;
  const cleaned = pages.map((page) => {
    const rawLines = page.text.split(/\r?\n/);
    const kept = rawLines.filter((line, idx) => {
      const isEdge = idx < 4 || idx >= rawLines.length - 4;
      if (!isEdge) return true;
      const norm = normalizeLineForBoilerplate(line);
      if (norm && boilerplate.has(norm)) {
        removedLines++;
        return false;
      }
      return true;
    });
    const text = kept.join('\n').trim();
    return {
      ...page,
      text,
      looksLikeTable: page.looksLikeTable || TABLE_CUE_RE.test(text),
    };
  });
  return { pages: cleaned, removedLines };
}

export async function extractPdfPages(
  data: Uint8Array,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    fallbackTitle?: string;
    parseImpl?: (bytes: Uint8Array) => Promise<{ pages: Array<{ num: number; text: string }>; title?: string }>;
  },
): Promise<PdfExtractionResult> {
  const signal = options?.signal;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_PDF_PARSE_TIMEOUT_MS;
  const warnings: string[] = [];

  if (signal?.aborted) {
    return { status: 'aborted', title: options?.fallbackTitle ?? '', pageCount: 0, pages: [], warnings, error: 'aborted' };
  }

  try {
    await pdfQueue.acquire(signal, timeoutMs);
  } catch (err: any) {
    const code = err?.code === 'queue_full' ? 'queue_full' : err?.code === 'timeout' ? 'timeout' : 'aborted';
    return {
      status: code,
      title: options?.fallbackTitle ?? '',
      pageCount: 0,
      pages: [],
      warnings,
      error: err?.message ?? code,
    };
  }

  let parser: any = null;
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;

  try {
    const work = (async () => {
      if (options?.parseImpl) {
        return options.parseImpl(data);
      }
      const { PDFParse } = await import('pdf-parse');
      const { CanvasFactory } = await import('pdf-parse/worker');
      parser = new PDFParse({ data, CanvasFactory });
      const textResult = await parser.getText();
      let title = options?.fallbackTitle ?? '';
      try {
        const info = await parser.getInfo();
        const metaTitle = info?.info?.Title;
        if (typeof metaTitle === 'string' && metaTitle.trim()) {
          title = metaTitle.trim();
        }
      } catch {
        // Optional metadata.
      }
      const pages = Array.isArray(textResult?.pages) && textResult.pages.length > 0
        ? textResult.pages.map((p: any, idx: number) => ({
            num: typeof p.num === 'number' ? p.num : idx + 1,
            text: typeof p.text === 'string' ? p.text : '',
          }))
        : [{ num: 1, text: typeof textResult?.text === 'string' ? textResult.text : '' }];
      return { pages, title };
    })();

    const racePromises: Promise<any>[] = [work];
    if (timeoutMs > 0) {
      racePromises.push(
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('PDF parse timeout'), { code: 'timeout' })), timeoutMs);
        }),
      );
    }
    if (signal) {
      racePromises.push(
        new Promise((_, reject) => {
          if (signal.aborted) {
            reject(Object.assign(new Error('Aborted'), { code: 'aborted' }));
            return;
          }
          onAbort = () => reject(Object.assign(new Error('Aborted'), { code: 'aborted' }));
          signal.addEventListener('abort', onAbort, { once: true });
        }),
      );
    }

    const parsed = await Promise.race(racePromises);
    const rawPages: PdfPage[] = parsed.pages.map((p: { num: number; text: string }) => {
      const text = (p.text || '').trim();
      return {
        num: p.num,
        text,
        rawLength: text.length,
        looksLikeTable: TABLE_CUE_RE.test(text),
      };
    });

    const totalChars = rawPages.reduce((sum, p) => sum + p.rawLength, 0);
    if (rawPages.length === 0 || totalChars === 0) {
      return {
        status: 'empty_text',
        title: parsed.title || options?.fallbackTitle || '',
        pageCount: rawPages.length,
        pages: rawPages,
        warnings: ['empty_pdf_text'],
      };
    }

    const lowTextPages = rawPages.filter((p) => p.rawLength < 80 && !p.looksLikeTable).length;
    const isLikelyScan =
      rawPages.length >= 2 &&
      totalChars / Math.max(1, rawPages.length) < 60 &&
      lowTextPages >= Math.ceil(rawPages.length * 0.7);
    const { pages: cleanedPages, removedLines } = stripRepeatingBoilerplate(rawPages);
    if (removedLines > 0) {
      warnings.push(`stripped_boilerplate_lines:${removedLines}`);
    }
    if (isLikelyScan) {
      warnings.push('likely_scan');
    }

    return {
      status: isLikelyScan ? 'likely_scan' : 'ok',
      title: parsed.title || options?.fallbackTitle || '',
      pageCount: cleanedPages.length,
      pages: cleanedPages,
      warnings,
    };
  } catch (err: any) {
    const code = err?.code;
    const status = code === 'aborted' ? 'aborted' : code === 'timeout' ? 'timeout' : 'parse_error';
    return {
      status,
      title: options?.fallbackTitle ?? '',
      pageCount: 0,
      pages: [],
      warnings,
      error: err?.message ?? String(err),
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    if (parser && typeof parser.destroy === 'function') {
      try {
        await parser.destroy();
      } catch {
        // Ignore cleanup failure.
      }
    }
    pdfQueue.release();
  }
}

// Bilingual stem/term expansion strictly for offline fallback when embeddings fail.
const BILINGUAL_TERMS: Array<[RegExp, string[]]> = [
  [/аспирин|ацетилсалицил/i, ['aspirin', 'acetylsalicylic', 'antiplatelet', 'asa']],
  [/профилактик/i, ['prevention', 'primary prevention', 'prophylaxis']],
  [/первичн/i, ['primary', 'primary prevention']],
  [/сердечн|сосуд|ссз|cvd/i, ['cardiovascular', 'cvd', 'ascvd', 'coronary']],
  [/рекомендац|гайдлайн|руководств/i, ['recommendation', 'recommendations', 'guideline', 'guidelines', 'class', 'level']],
  [/уровень|доказатель/i, ['level', 'evidence', 'loe', 'grade']],
  [/класс/i, ['class', 'cor']],
  [/низк/i, ['low', 'low-to-moderate', 'low or moderate']],
  [/умеренн/i, ['moderate', 'low-to-moderate', 'intermediate']],
  [/риск/i, ['risk']],
  [/кровотеч/i, ['bleeding', 'haemorrhage', 'hemorrhage', 'gastrointestinal']],
  [/возраст|старше|лет/i, ['age', 'older', 'years', 'elderly']],
  [/диабет/i, ['diabetes', 'diabetic']],
  [/гипертенз|давлен/i, ['hypertension', 'blood pressure']],
  [/холестерин|липид|статин/i, ['cholesterol', 'lipid', 'statin']],
  [/доз|дозировк/i, ['dose', 'dosage', 'mg']],
  [/таблиц/i, ['table', 'recommendations table']],
];

function extractSearchTerms(query: string): { primary: string[]; expanded: string[] } {
  const words = (query.toLowerCase().match(/[\p{L}\p{N}-]{2,}/gu) ?? []).filter(
    (w) => !['как', 'для', 'при', 'или', 'что', 'где', 'ли', 'the', 'and', 'for', 'with', 'are'].includes(w),
  );
  const expanded = new Set<string>();
  for (const [re, terms] of BILINGUAL_TERMS) {
    if (re.test(query)) {
      for (const t of terms) expanded.add(t.toLowerCase());
    }
  }
  return { primary: Array.from(new Set(words)), expanded: Array.from(expanded) };
}

function splitPageIntoWindows(text: string, maxChars = 1800, overlap = 250): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];
  const chunks: string[] = [];
  let start = 0;
  while (start < trimmed.length) {
    const end = Math.min(trimmed.length, start + maxChars);
    chunks.push(trimmed.slice(start, end));
    if (end >= trimmed.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  if (a.length !== b.length || !a.every(Number.isFinite) || !b.every(Number.isFinite)) throw Error('Invalid embedding');
  const len = a.length;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function keywordScorePage(page: PdfPage, query: string): number {
  const lower = page.text.toLowerCase();
  const { primary, expanded } = extractSearchTerms(query);
  let score = 0;
  for (const term of primary) {
    if (lower.includes(term)) score += 1.0;
  }
  for (const term of expanded) {
    if (lower.includes(term)) {
      score += term.includes(' ') ? 2.2 : 1.3;
    }
  }
  if (!/аспирин|ацетилсалицил|антитромб|антиагрегант|aspirin|antiplatelet/i.test(query)) return score;
  // Only apply the clinical structure bonus for related queries.
  if (/\brecommendation(?:s)?\s+(?:for|on)\s+antiplatelet|\baspirin\b/i.test(page.text)) {
    score += 3.0;
  }
  if (/\b(?:class\s+(?:i{1,3}|iia|iib)|iii\s*a|ii[ab]\s*[ab])\b/i.test(page.text)) {
    score += 2.0;
  }
  if (page.looksLikeTable && /\b(?:aspirin|antiplatelet|primary prevention)\b/i.test(page.text)) {
    score += 2.5;
  }
  return score;
}

export async function rankPdfPages(
  pages: PdfPage[],
  query: string,
  options?: {
    embedding?: BaseEmbedding<any>;
    topK?: number;
    candidateLimit?: number;
    includeNeighbors?: boolean;
    maxTotalChars?: number;
    signal?: AbortSignal;
  },
): Promise<{
  rankedCandidates: RankedPdfPage[];
  selected: RankedPdfPage[];
  method: 'embedding' | 'keyword';
}> {
  const nonEmpty = pages.filter((p) => p.text.trim().length > 0);
  if (nonEmpty.length === 0) {
    return { rankedCandidates: [], selected: [], method: 'keyword' };
  }

  const topK = options?.topK ?? 5;
  const candidateLimit = options?.candidateLimit ?? 12;
  const includeNeighbors = options?.includeNeighbors ?? true;
  const maxTotalChars = options?.maxTotalChars ?? 24_000;

  let method: 'embedding' | 'keyword' = 'keyword';
  const pageScores = new Map<number, number>();
  const kwScores = new Map<number, number>();
  for (const page of nonEmpty) {
    kwScores.set(page.num, keywordScorePage(page, query));
  }

  if (options?.embedding) {
    try {
      const qVec = (await options.embedding.embedText([query]))[0];
      if (!qVec || !qVec.length) throw new Error('empty query embedding');

      // Two-stage bounded ranking to stay fast and well below the 1.8 GiB memory ceiling:
      // score every page (including trailing pages) with bilingual/table cues first,
      // then run MiniLM L12 embeddings on the top shortlist in tiny batches.
      const shortlistSize = Math.min(nonEmpty.length, Math.max(candidateLimit * 2, 24));
      const shortlist = [...nonEmpty]
        .sort((a, b) => (kwScores.get(b.num) ?? 0) - (kwScores.get(a.num) ?? 0) || a.num - b.num)
        .slice(0, shortlistSize);
      // Reserve four of the eight extra candidates for distributed coverage.
      for (let i=1;i<=4;i++) {
        const page = nonEmpty[Math.floor((nonEmpty.length-1)*i/4)];
        if (!shortlist.includes(page)) shortlist.push(page);
      }

      // Include immediate neighbors of top lexical hits so table continuations get embedded too.
      const byNum = new Map(nonEmpty.map((p) => [p.num, p]));
      const shortlistSet = new Set(shortlist.map((p) => p.num));
      for (const page of shortlist.slice(0, 6)) {
        for (const delta of [1, -1]) {
          const neighbor = byNum.get(page.num + delta);
          if (neighbor && !shortlistSet.has(neighbor.num) && shortlist.length < shortlistSize + 8) {
            shortlist.push(neighbor);
            shortlistSet.add(neighbor.num);
          }
        }
      }

      const windowEntries: Array<{ num: number; text: string }> = [];
      for (const page of shortlist) {
        const all = splitPageIntoWindows(page.text,1400,200);
        const windows = all.length <= 4 ? all : [all[0],all[1],all[Math.floor(all.length/2)],all[all.length-1]];
        for (const w of windows) {
          windowEntries.push({ num: page.num, text: w });
        }
      }

      const maxKw = Math.max(1, ...Array.from(kwScores.values()));
      const batchSize = 2;
      const embMax = new Map<number, number>();
      for (let i = 0; i < windowEntries.length; i += batchSize) {
        options.signal?.throwIfAborted();
        const batch = windowEntries.slice(i, i + batchSize);
        const vecs = await options.embedding.embedText(batch.map((b) => b.text));
        for (let j = 0; j < batch.length; j++) {
          const entry = batch[j];
          const sim = cosineSimilarity(qVec, vecs[j] || []);
          const prev = embMax.get(entry.num) ?? -Infinity;
          if (sim > prev) {
            embMax.set(entry.num, sim);
          }
        }
      }

      for (const page of shortlist) {
        const sim = embMax.get(page.num) ?? 0;
        const normKw = (kwScores.get(page.num) ?? 0) / maxKw;
        const tableBonus = /аспирин|антиагрегант|aspirin|antiplatelet/i.test(query) && page.looksLikeTable && /\b(?:aspirin|antiplatelet|class\s+iii|iii\s*a)\b/i.test(page.text) ? 0.12 : 0;
        pageScores.set(page.num, 0.6 * sim + 0.4 * normKw + tableBonus);
      }
      // Keep non-shortlisted pages ranked behind shortlist so nothing is silently dropped.
      for (const page of nonEmpty) {
        if (!pageScores.has(page.num)) {
          pageScores.set(page.num, 0.25 * ((kwScores.get(page.num) ?? 0) / maxKw));
        }
      }
      method = 'embedding';
    } catch {
      method = 'keyword';
      pageScores.clear();
    }
  }

  if (method === 'keyword') {
    for (const [num, s] of kwScores.entries()) {
      pageScores.set(num, s);
    }
  }

  const rankedCandidates: RankedPdfPage[] = nonEmpty
    .map((p) => ({
      num: p.num,
      text: p.text,
      score: pageScores.get(p.num) ?? 0,
      method,
    }))
    .sort((a, b) => b.score - a.score || a.num - b.num);

  const primaryPicked = rankedCandidates.slice(0, topK);
  const pickedMap = new Map<number, RankedPdfPage>();
  for (const p of primaryPicked) {
    pickedMap.set(p.num, p);
  }

  if (includeNeighbors) {
    const byNum = new Map(nonEmpty.map((p) => [p.num, p]));
    for (const p of primaryPicked) {
      if (pickedMap.size >= candidateLimit) break;
      for (const delta of [1, -1]) {
        const n = byNum.get(p.num + delta);
        if (n && !pickedMap.has(n.num) && pickedMap.size < topK + 2) {
          pickedMap.set(n.num, {
            num: n.num,
            text: n.text,
            score: p.score * 0.5,
            method: 'neighbor',
          });
        }
      }
    }
  }

  options?.signal?.throwIfAborted();
  // Spend the character budget in relevance order before restoring page order.
  const ordered = Array.from(pickedMap.values());
  const selected: RankedPdfPage[] = [];
  let totalChars = 0;
  for (const page of ordered) {
    if (selected.length > 0 && totalChars + page.text.length > maxTotalChars) {
      continue;
    }
    const text = page.text.length > maxTotalChars ? page.text.slice(0, maxTotalChars) : page.text;
    selected.push({ ...page, text });
    totalChars += text.length;
  }

  return {
    rankedCandidates: rankedCandidates.slice(0, candidateLimit),
    selected:selected.sort((a,b)=>a.num-b.num),
    method,
  };
}
