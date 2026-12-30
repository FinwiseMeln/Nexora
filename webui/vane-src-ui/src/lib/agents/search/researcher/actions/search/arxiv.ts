import type { SearxngSearchResult } from '@/lib/searxng';
import Scraper, { type ScrapeResult } from '@/lib/scraper';
import type { Chunk } from '@/lib/types';
import { documentVersion } from '../../quotes';
import type { FailedSource } from '../../../evidence';

const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export function arxivRequest(question: string) {
  if (!/\barxiv\b/i.test(question)) return;
  const id = /\barxiv\s*:?\s*(\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?\b/i.exec(question)?.[1];
  const quoted = /["«“]([^"»”\n]{2,250})["»”]/.exec(question)?.[1];
  const named = /(?:стать[юяи]|работ[уыа]|\bpaper|\btitled)\s+([A-Z][^.!?;\n]{2,250}?)(?=\s+(?:and (?:give|tell|find)|on arXiv)|[.!?;\n]|$)/u.exec(question)?.[1];
  const title = (quoted || named)?.trim();
  // SearXNG prefixes queries with all:. Constrain this lookup to the title
  // as well, so a mention in a review's abstract does not fill the page.
  const lookup = id || (title && '"' + title + '" AND ti:"' + title + '"');
  const first = /впервые|перв\S*\s+(?:публикац|верси|размещ)|\b(?:first|initial|originally|v1)\b/i.test(question);
  const date = /год|дат[ауые]|когда|\b(?:year|date|when|submitted|published)\b/i.test(question);
  return { id, title, lookup, date, first: date && first, question: normalize(question) };
}

export type ArxivRequest = NonNullable<ReturnType<typeof arxivRequest>>;

function validDate(day: string) {
  const parsed = new Date(day + 'T00:00:00Z');
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === day;
}

export function arxivMatch(request: ArxivRequest, row: SearxngSearchResult) {
  const path = /^https?:\/\/(?:www\.)?arxiv\.org\/(abs|pdf|html)\/(\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?(?:\.pdf)?\/?(?:[?#].*)?$/i.exec(row.url);
  if (!path) return;
  const [, kind, id] = path;
  const title = normalize(row.title || '');
  if (request.id) {
    if (request.id !== id) return;
  } else if (request.title) {
    if (normalize(request.title) !== title) return;
  } else if (title.split(' ').length < 3 || !request.question.includes(title)) return;

  // Only the arxiv engine maps Atom entry.published (v1) to publishedDate.
  // A Scholar result at the same URL, entry.updated and the ID are not dates.
  const published = row.engine === 'arxiv' && kind === 'abs' && typeof row.publishedDate === 'string'
    ? /^((?:19|20)\d{2}-\d\d-\d\d)(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z?)?$/.exec(row.publishedDate)?.[1]
    : undefined;
  return { id, first: request.first, submitted: published && validDate(published) ? published : undefined };
}

export function arxivPriority(chunk: Chunk) {
  return chunk.metadata.arxiv?.submitted ? 2 : chunk.metadata.arxiv ? 1 : 0;
}

export function abstractUrl(chunk: Chunk) {
  return 'https://arxiv.org/abs/' + chunk.metadata.arxiv.id;
}

// Read only the first submission from the record's dateline. Never take a
// date from arbitrary article prose, revision history or a redirected paper.
function submissionQuote(chunk: Chunk, page: ScrapeResult): Chunk | undefined {
  if (page.status !== 'ok' || page.kind !== 'html' || page.url !== abstractUrl(chunk)) return;
  const dateline = page.arxivDateline;
  if (!dateline || normalize(page.title.replace(/^\[[^\]]+\]\s*/, '')) !== normalize(chunk.metadata.title)) return;
  const match = /^\[?(Submitted on (\d{1,2}) ([A-Z][a-z]{2}) ((?:19|20)\d{2}))(?=\s*(?:\(v1\)|\]|$))/.exec(dateline);
  if (!match) return;
  const [, text, day, name, year] = match;
  const month = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(name) + 1;
  const submitted = [year, String(month).padStart(2, '0'), day.padStart(2, '0')].join('-');
  if (!validDate(submitted)) return;
  const offset = page.content.indexOf(dateline);
  if (offset < 0) return;
  const start = offset + match[0].indexOf(text);
  const version = documentVersion([{text: page.content}]);
  return {content: text, metadata: {
    title: chunk.metadata.title, url: page.url, kind: 'extracted_fact', status: 'ok',
    arxiv: {...chunk.metadata.arxiv, submitted}, excerpt: text, start, end: start + text.length,
    version, chunkId: version + ':dateline:' + start,
  }};
}

export function withSubmission(chunk: Chunk, page: ScrapeResult, passages: Chunk[]): Chunk[] {
  const submission = submissionQuote(chunk, page);
  // A model-selected passage can span the whole history, including revisions.
  // The first date must refer to the same verified record for every passage.
  const arxiv = submission?.metadata.arxiv ?? {...chunk.metadata.arxiv, submitted: undefined};
  const annotated = passages.map(p => ({...p, metadata: {...p.metadata, arxiv}}));
  return submission ? [submission, ...annotated.filter(p => p.content !== submission.content)] : annotated;
}

export async function datedResult(chunk: Chunk, failures: FailedSource[], signal?: AbortSignal): Promise<Chunk> {
  const { submitted } = chunk.metadata.arxiv;
  if (submitted) {
    return {...chunk, content: 'arXiv first submission (v1): ' + submitted + '\n\n' + chunk.content};
  }
  // Enrich at most the best matching record, without downloading its PDF.
  const url = abstractUrl(chunk);
  const page = await Scraper.scrape(url, {
    signal, downloadTimeoutMs: 5000, maxHtmlBytes: 512 * 1024, maxPdfBytes: 0, disablePlaywrightFallback: true,
  }).catch(() => undefined);
  signal?.throwIfAborted();
  const quote = page && submissionQuote(chunk, page);
  if (quote) return quote;
  // The optional read failed, not the original search. Keep the snippet.
  failures.push({url: 'arxiv:submission:' + chunk.metadata.arxiv.id,
    status: !page ? 'parse_error' : page.status === 'ok' ? 'no_match' : page.status});
  return chunk;
}
