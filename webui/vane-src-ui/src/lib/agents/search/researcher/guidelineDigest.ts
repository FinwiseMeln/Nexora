// Guideline Central's numbered statements are followed by their own (class, level).
// Keep all evidence as contiguous substrings of the document text.
type DigestChunk = {content: string; metadata: Record<string, any>};
const monthDate = /(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4}/i;
const rating = /\(\s*(?:class\s+)?(?:\d+|[IVX]+)[ab]?(?:\s*[-–—:]\s*[a-z ]{1,32})?\s*,\s*[A-Z](?:[-–][A-Z]{1,4})?\s*\)/i;
const words = (s: string): string[] => s.toLowerCase().match(/[a-z]{3,}|\b\d{1,3}\b/g) || [];

export function guidelineDigest(url: string, text: string, title: string, terms: string[],
  matchesPopulation?: (statement:string)=>boolean): DigestChunk[] {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !/^(www\.)?guidelinecentral\.com$/.test(u.hostname) ||
        !/^\/guideline\/\d+\/?$/.test(u.pathname)) return [];
  } catch { return []; }

  const citationAt = text.lastIndexOf('Source Citation');
  if (citationAt < 0) return [];
  const citation = text.slice(citationAt + 'Source Citation'.length, citationAt + 3000).trimStart()
    .split(/Copublished in|Supplemental Implementation Resources/i)[0];
  const doiMatch = /\bdoi\s*:\s*(10\.\d{4,9}\/[a-z0-9._/()-]+[a-z0-9)])/i.exec(citation);
  if (!doiMatch) return [];
  const reference = citation.slice(0, doiMatch.index + doiMatch[0].length);
  const name = /(?:^|\.\s+)(\d{4}\s+[^:.]{8,400})[.:]/.exec(reference);
  if (!name || !/guideline|recommendation|statement/i.test(name[1])) return [];
  title = name[1].trim().replace(/\s+/g, ' ').replace(/\s*\/\s*/g, '/');
  const source = reference.slice(reference.indexOf(name[1]));
  const field = /Document Publication Date\s*:?\s*$/i;
  const docAt = text.lastIndexOf('Document Publication Date', citationAt);
  const label = docAt < 0 ? '' : text.slice(docAt, Math.min(docAt + 70, citationAt));
  const doc = monthDate.exec(label);
  const docDate = doc && field.test(label.slice(0, doc.index)) ? doc[0] : '';
  const citedDate = source.match(monthDate)?.[0];
  const publicationDate = citedDate || docDate;
  if (!publicationDate || !Number.isFinite(Date.parse(publicationDate)) ||
      !title.startsWith(publicationDate.slice(-4)+' ') ||
      (citedDate && docDate && Date.parse(citedDate) !== Date.parse(docDate))) return [];

  const query = terms.join(' ');
  const tokens = new Set(words(query).filter(w => !/^(the|and|for|with|than|age|year|years|adults|older|guideline|evidence|class|recommendations?)$/.test(w)));
  const threshold = /(\bolder than|\bover|>=?|≥)\s*(\d{1,3})\b/i.exec(query);
  const operator = threshold && /≥|>=/.test(threshold[1]) ? '(?:≥|>=)' : '(?:\\bolder than|\\bover|>)';
  const boundary = threshold && new RegExp(operator + '\\s*' + threshold[2] + '\\b', 'i');
  const rows: {excerpt: string; score: number}[] = [];
  // Split at every numbered row first. Never search forward for a grade across rows.
  const body = text.slice(0, docAt < 0 ? citationAt : docAt);
  for (const part of body.split(/(?=\b\d{1,3}\.\s+)/)) {
    if (!/^\d{1,3}\.\s+/.test(part)) continue;
    const match = rating.exec(part.slice(0, 1200));
    if (!match) continue;
    const statement = part.slice(0, match.index).replace(/^\d+\.\s+/, '');
    if (statement.length < 16 || /\n\s*\n|\s{4,}/.test(statement)) continue;
    if (matchesPopulation ? !matchesPopulation(statement) : boundary && !boundary.test(statement)) continue;
    const hits = [...new Set(words(statement))].filter(w => tokens.has(w));
    if (!hits.some(w => /[a-z]/.test(w))) continue;
    const score = hits.length;
    if (score) rows.push({excerpt: part.slice(0, match.index + match[0].length), score});
  }
  if (!rows.length) return [];
  const excerpts = rows.sort((a, b) => b.score - a.score).filter(r => r.score === rows[0].score)
    .slice(0, 3).map(r => r.excerpt);
  if (!citedDate && doc) excerpts.push(label.slice(0, doc.index + doc[0].length));
  excerpts.push(source);
  return excerpts.map(excerpt => ({content: excerpt, metadata: {
    url, title, kind: 'extracted_fact', status: 'ok', excerpt, doi: doiMatch[1], publicationDate,
  }}));
}
