import {matchingBoundary} from './boundaries.js';

export function trace(reason: string, url = '') {
  if (process.env.VANE_EVIDENCE_TRACE !== '1') return;
  // No query strings, credentials, question text or source content in logs.
  let path = '';
  try {
    const u = new URL(url);
    path = u.hostname + u.pathname;
  } catch {}
  console.info('vane_evidence ' + JSON.stringify({reason, path}));
}

export function key(url: string) {
  try {
    const u = new URL(url);
    if (!['https:', 'http:'].includes(u.protocol)) return '';
    u.hash = '';
    for (const k of Array.from(u.searchParams.keys()))
      if (/^(utm_|fbclid$|gclid$)/i.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch { return ''; }
}

type Candidate = {metadata: Record<string, any>, content: string};
// Only promote likely guideline publications, never all pages on a host.
export function publication(c: Candidate) {
  const url = key(c.metadata.url);
  if (!url) return false;
  const {hostname, pathname} = new URL(url);
  if (/\/(?:all-esc-practice-guidelines|clinical-practice-guidelines|guidelines|recommendations|guidance)\/?$/i.test(pathname))
    return false;
  const text = [c.metadata.title, pathname, (c.content || '').slice(0,600)].join(' ');
  if (!/guideline|recommendation|practice statement|рекомендаци/i.test(text)) return false;
  if (/^(www\.)?(uspreventiveservicestaskforce\.org|nice\.org\.uk|who\.int|escardio\.org|acc\.org)$/.test(hostname))
    return /guidance|guideline|recommendation|publication/i.test(pathname);
  return /^(pmc\.ncbi\.nlm\.nih\.gov|pubmed\.ncbi\.nlm\.nih\.gov|academic\.oup\.com|(?:www\.)?(ahajournals\.org|jamanetwork\.com|jacc\.org))$/.test(hostname)
    && /guideline|recommendation statement/i.test(c.metadata.title || '')
    && !/commentary|editorial|implications|comparison|review of/i.test(c.metadata.title || '');
}

export function choose<T extends Candidate>(rows:T[], picks:number[], seen:Set<string>, guideline:boolean) {
  const order = [...new Set(picks)].filter(i=>Number.isInteger(i) && !!rows[i]);
  const promoted = guideline ? rows.map((_,i)=>i).filter(i=>publication(rows[i])) : [];
  const indices = [...new Set([...order.filter(i=>promoted.includes(i)), ...promoted, ...order])];
  const result:T[] = [];
  let auto = 0;
  for (const i of indices) {
    const url = key(rows[i].metadata.url);
    if (!url || seen.has(url)) { trace('duplicate_or_invalid', url); continue; }
    const extra = !order.includes(i);
    if (result.length >= 3 || (extra && auto >= 2)) { trace('limit',url); continue; }
    if (extra) auto++;
    result.push(rows[i]);
    seen.add(url);
    trace(extra ? 'promoted' : 'picked',url);
  }
  rows.forEach((r,i)=>{if (!indices.includes(i)) trace('not_picked', r.metadata.url);});
  return result;
}

export const guidelineQuery = (s:string) => /гайдлайн|рекомендаци|guideline|practice recommendation/i.test(s);
export function gaps(query:string, quotes:string[]) {
  const missing:string[] = [];
  if (!guidelineQuery(query)) return missing;
  const day = /\b(?:19|20)\d\d[-./]\d{1,2}[-./]\d{1,2}\b|\b\d{1,2}[-./]\d{1,2}[-./](?:19|20)\d\d\b|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|янв|фев|мар|апр|мая|июн|июл|авг|сен|окт|ноя|дек)[a-zа-я.]*\s+\d{1,2}\b|\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|янв|фев|мар|апр|мая|июн|июл|авг|сен|окт|ноя|дек)/i;
  const wantsLevel = /доказательност|level of evidence/i.test(query);
  const level = /\b(?:[BC]-(?:R|NR|LD|EO)|(?:grade|level(?: of evidence)?|LOE)[: ]+[A-D])\b/i;
  const normalized = quotes.map(q=>q.replace(/\bLOE(?=[BC]-)/gi,'LOE '));
  const passages = normalized.flatMap(q=>q.split('\n'));
  const dated = passages.filter(q=>day.test(q) && /\b(?:19|20)\d{2}\b/.test(q));
  if (/дат[ауыойе]|\bdate\b/i.test(query)) {
    // Keep dated editions distinct. Never infer a date from a different society.
    const editions = new Set<string>();
    // A table and its citation header can be separate lines in one source.
    // Match only an adjacent issuer/year pair, not an unrelated date.
    for (const source of normalized) {
      if (!wantsLevel) break;
      const lines = source.split('\n');
      for (let i=0; i<lines.length; i++) {
        if (!level.test(lines[i]) || !matchingBoundary(query,lines[i])) continue;
        const refs = (text:string) => Array.from(text.matchAll(/\b(?:(19\d{2}|20\d{2})\s+(ACC\/AHA|AHA\/ACC|AHA\/ASA|USPSTF|ESC|NICE|WHO)\b|(ACC\/AHA|AHA\/ACC|AHA\/ASA|USPSTF|ESC|NICE|WHO)\s*(19\d{2}|20\d{2}))/gi));
        const inline = refs(lines[i]);
        const ref = inline.length ? inline[0] : refs(lines[i-1] || '').pop();
        if (!ref) continue;
        const issuer=(ref[2] || ref[3]).toUpperCase(), year=ref[1] || ref[4];
        if (!dated.some(d=>d.includes(year) && d.toUpperCase().includes(issuer)))
          editions.add(issuer+' '+year);
      }
    }
    if (!dated.length || editions.size)
      missing.push('full publication date (day, month, year) from the guideline citation or publisher for '+([...editions].join(', ') || 'the requested edition'));
  }
  if (wantsLevel && !passages.some(q=>level.test(q) && matchingBoundary(query,q)))
    missing.push('evidence level for the requested population');
  return missing;
}
