import {matchingBoundary} from './boundaries.js';
export {matchingBoundary};

type Source = {metadata:Record<string,any>, content:string};

export function catalogRecommendation(q:string) {
  return /гайдлайн|руководств|guideline|рекомендаци/i.test(q)
    && /дат[ауыеой]|\bdate\b/i.test(q) && /доказательност|level of evidence/i.test(q)
    && !/сравн|сопостав|нескольк|различн|всех|кажд|обзор|гайдлайнов|руководств(?:а и| и)|compare|contrast|each|review|multiple/i.test(q)
    && (q.match(/\b(?:ACC\/AHA|AHA\/ACC|AHA\/ASA|USPSTF|NICE|WHO|ESC)\b/gi)||[]).length<2;
}

// A request for the latest edition needs a separate search for later publications.
export function singleRecommendation(q:string) {
  return catalogRecommendation(q) && !/latest|most recent|current|последн|действующ|новейш|актуальн/i.test(q);
}

// A structured secondary table has a separate provenance path. It is never primary.
export function digestPairs<T extends Source>(query:string, rows:T[]) {
  return rows.flatMap(row=>{
    const m=row.metadata;
    if (!/^https:\/\/(?:www\.)?guidelinecentral\.com\/guideline\/\d+\/?$/.test(m.url) ||
        !m.doi || !m.publicationDate || m.kind!=='extracted_fact' ||
        !matchingBoundary(query,m.excerpt) || !/^\d+\.\s+[\s\S]{16,}\(.*?,\s*[A-Z](?:[-–][A-Z]{1,4})?\s*\)$/i.test(m.excerpt)) return [];
    const same=rows.filter(s=>s.metadata.url===m.url && s.metadata.title===m.title && s.metadata.doi===m.doi);
    const citation=same.find(s=>s.metadata.excerpt.includes(m.doi));
    const date=same.find(s=>s.metadata.excerpt.includes(m.publicationDate));
    if (!citation || !date || !citation.metadata.excerpt.includes(m.publicationDate.slice(-4))) return [];
    return [{row,date,citation}];
  });
}

// USPSTF puts a standalone publication date above the table, with no year in
// the title. Offer a pair to the verifier only on a current recommendation page.
const monthName = /(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?/.source;
const fullDate = new RegExp('\\b(?:(?:'+monthName+'\\s+\\d{1,2}|\\d{1,2}\\s+'+monthName+')'+
  ',?\\s+(?:19|20)\\d{2}|(?:19|20)\\d{2}-\\d{2}-\\d{2})\\b','gi');
function uspstfPublication<T extends Source>(query:string, row:T, sources:T[]) {
  const {url,title} = row.metadata;
  if (!/^https:\/\/(?:www\.)?uspreventiveservicestaskforce\.org\/uspstf\/recommendation\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/i.test(url)
    || !/^(?:Final )?Recommendation(?: Statement)?:\s+\S/i.test(title)
    || /\b(?:archiv(?:e|ed|es)|draft|superseded|previous|withdrawn|(?:19|20)\d{2})\b/i.test(url+' '+title)
    || !/\bgrade[: ]+[A-D]\b/i.test(row.metadata.excerpt)
    || /\b(?:ACC|AHA|NICE|ESC|WHO|ACP|AAFP|ADA|ASCO)\b/.test(query)) return;
  let candidate: T | undefined;
  let publicationDate = '';
  for (const source of sources) {
    if (source.metadata.url!==url) continue;
    const quote = String(source.metadata.excerpt || '').trim();
    if (source.metadata.title!==title || /\b(?:archived|superseded|withdrawn)\b/i.test(quote)) return;
    // Do not guess day/month order or ignore competing non-ISO numeric dates.
    if (/\b(?:\d{1,2}[-./]\d{1,2}[-./]\d{4}|\d{4}[./]\d{1,2}[./]\d{1,2})\b/.test(quote)) return;
    for (const match of quote.matchAll(fullDate)) {
      const raw = match[0];
      const iso = /^\d{4}-/.test(raw);
      const parsed = new Date(iso ? raw : raw+' UTC');
      // Date.parse rolls some invalid days into the next month.
      if (!Number.isFinite(parsed.getTime()) || parsed.getTime()>Date.now() ||
        parsed.getUTCDate()!==Number(iso ? raw.slice(-2) : raw.match(/\d+/)?.[0])) return;
      const day = parsed.toISOString().slice(0,10);
      if (publicationDate && publicationDate!==day) return;
      publicationDate = day;
      const prefix = quote.slice(0,match.index).trim();
      if ((!prefix || /^(?:publication date|published(?: on)?|final recommendation statement):?$/i.test(prefix))
        && !quote.slice(match.index+raw.length).trim()) candidate ??= source;
    }
  }
  const requested = query.match(/\b(?:19|20)\d{2}\b/g) || [];
  if (!candidate || requested.some(year=>year!==publicationDate.slice(0,4))) return;
  // Keep the original title and verbatim excerpts for citations. The date lets
  // superseded() compare this row with later editions before verification.
  return {row:{...row,metadata:{...row.metadata,publicationDate}},date:candidate};
}

export function evidencePairs<T extends Source>(query:string, sources:T[], primary:(c:T)=>boolean) {
  if (!singleRecommendation(query)) return [];
  const pairs:Array<{row:T,date:T,attribution?:T}>=[];
  const canon=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const titleOf=(c:T)=>canon(String(c.metadata.title||'').split(':')[0]);
  const official=(c:T)=>{
    try {
      const host = new URL(c.metadata.url).hostname.replace(/^www\./,'');
      return new Map([['acc.org','acc'],['heart.org','aha'],['escardio.org','esc'],
        ['nice.org.uk','nice'],['uspreventiveservicestaskforce.org','uspstf']]).get(host);
    } catch {return undefined;}
  };
  for (const row of sources) {
    const q=String(row.metadata.excerpt||'').replace(/\bLOE(?=[BC]-)/gi,'LOE ');
    if (!matchingBoundary(query,q) || q.length<50 ||
        !/\b(?:[BC]-(?:R|NR|LD|EO)|(?:grade|level(?: of evidence)?|LOE)[: ]+[A-D])\b/i.test(q)) continue;
    const issuer=official(row);
    if (issuer==='uspstf' && !/\b(?:19|20)\d{2}\b/.test(row.metadata.title || '')) {
      const pair=primary(row) && uspstfPublication(query,row,sources);
      if (pair && primary(pair.date)) pairs.push(pair);
      continue;
    }
    const original=primary(row) && /guideline|recommendation statement/i.test(row.metadata.title||'')
      && !/\/latest-in-cardiology\/articles\//i.test(row.metadata.url);
    if (!original && !issuer) continue;
    for (const date of sources) {
      const title=original ? titleOf(row) : titleOf(date);
      const year=title.match(/\b(?:19|20)\d{2}\b/)?.[0];
      if (!year || title.length<24) continue;
      const passage=String(date.metadata.excerpt||'');
      if (!passage.includes(year) ||
          !/(?:\b\d{1,2}[-./]\d{1,2}[-./]\d{4}\b|\b\d{4}[-./]\d{1,2}[-./]\d{1,2}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\s+\d{1,2}\b|\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|янв|фев|мар|апр|мая|июн|июл|авг|сен|окт|ноя|дек))/i.test(passage)) continue;
      if (!original) {
        // An issuer's summary is secondary. Only offer it for review with
        // explicit attribution and a matching, DOI-bearing PDF front page.
        if (!issuer || !title.split(' ').includes(issuer) || !title.includes('guideline')
          || date.metadata.page!==1 || !/\b10\.\d{4,9}\/[^\s]+/i.test(passage)) continue;
        const attribution=sources.find(s=>s.metadata.url===row.metadata.url &&
          canon(String(s.metadata.excerpt||'')).includes(title));
        if (attribution) pairs.push({row,date,attribution});
        continue;
      }
      const other=titleOf(date);
      const same=primary(date) && (other===title || date.metadata.url===row.metadata.url);
      if (!same && !canon(passage).includes(title)) continue;
      pairs.push({row,date});
    }
  }
  return pairs.sort((a,b)=>Number(!!a.attribution)-Number(!!b.attribution));
}
