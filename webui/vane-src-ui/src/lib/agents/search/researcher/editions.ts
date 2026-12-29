type Source = {content:string,metadata:Record<string,any>};
export type Entry = {title:string,url:string,year:number};
const terms = (s:string) => new Set((s.toLowerCase().replace(/\b(?:ascvd|cvd)\b/g,'cardiovascular disease')
  .match(/[a-z]{3,}/g)||[]).filter(w=>!['the','and','for','guideline','guidelines','recommendations','use','from','with','adults','management','patients','diagnosis','treatment'].includes(w)));
const topics = new Map([
  ['cardiology', /cardiovascular|coronary|cardiac|hypertension|heart failure|cardiology|сердечн|кардиолог|гипертензи/i],
  ['endocrinology', /diabetes|thyroid|endocrin|диабет|эндокрин/i],
  ['oncology', /cancer|oncolog|онколо/i],
  ['neurology', /dementia|neurolog|stroke|невролог|инсульт/i],
]);
export function directory(query:string, queries:string[]) {
  const text=[query,...queries].join(' ');
  const society=text.match(/\b(?:acc|aha|aafp|aap|asco|aan|acp|ada|acog|aace|idsa|ats|asn|acr|aga|aasm|aao|aans)\b/i)?.[0].toLowerCase();
  const topic=[...topics].find(([,re])=>re.test(text))?.[0];
  const path=society || (topic && 'specialty/'+topic);
  return path ? 'https://www.guidelinecentral.com/guidelines/'+path+'/' : undefined;
}

// The public document list is for discovery only.
export function directoryEntries(data:unknown): Entry[] {
  if (!Array.isArray(data)) return [];
  return data.slice(0,100).flatMap(item=>{
    const year=Number(String(item?.published_at_readable).match(/\b(?:19|20)\d{2}\b/)?.[0]);
    if (!Number.isSafeInteger(item?.id) || item.id<=0 || typeof item.title!=='string' || !year || year>new Date().getUTCFullYear()) return [];
    return [{title:item.title.slice(0,240),url:'https://www.guidelinecentral.com/guideline/'+item.id+'/',year}];
  });
}
export function bestEntry(entries:Entry[], query:string, queries:string[]) {
  const words=terms([query,...queries].join(' '));
  const requested=query.match(/\b(?:19|20)\d{2}\b/)?.[0];
  const societies=issuers(query);
  const matches=entries.flatMap(entry=>{
    if (requested && Number(requested)!==entry.year) return [];
    const title=terms(entry.title);
    const hits=[...title].filter(t=>words.has(t)).length;
    if (!hits || (hits<2 && (title.size>1 || [...title][0].length<6)) || hits/title.size<0.55) return [];
    const info=edition(entry.title,entry.year);
    if (societies.length && info.issuers.length && !societies.some(s=>info.issuers.includes(s))) return [];
    return [{entry,info,score:hits+hits/title.size}];
  });
  // Rank by relevance only after removing older editions of the same topic.
  return matches.filter(a=>!matches.some(b=>replaces(a.info,b.info)))
    .sort((a,b)=>b.score-a.score||b.entry.year-a.entry.year)[0]?.entry;
}

// Compare subject and issuer. Years buried in references are not publication years.
function issuers(title:string) {
  const matches=title.match(/\b(?:ACC|AHA|AAFP|ADA|ESC|AAN|WHO|NICE|USPSTF|ASCO|AASLD|KDIGO|ACP)\b/gi) || [];
  return matches.filter(x=>!/^(who|nice)$/i.test(x) || x===x.toUpperCase()).map(x=>x.toUpperCase());
}
function edition(title:string, year=Number(title.match(/\b(?:19|20)\d{2}\b/)?.[0])) {
  // For USPSTF, the topic follows "Recommendation:". Discarding everything
  // after that colon would make every topic look like the same one-word title.
  if (/\b(?:USPSTF|(?:US|United States) Preventive Services Task\s*Force)\b/i.test(title)) {
    const topic=title.replace(/\b(?:USPSTF|(?:US|United States) Preventive Services Task\s*Force|(?:final )?recommendation(?: statement)?)\b/gi,' ');
    return {year,words:terms(topic),issuers:['USPSTF']};
  }
  const words=terms(title.split(':')[0].replace(/^.*?guidelines? (?:on|for) (?:the )?/i,''));
  return {year,words,issuers:issuers(title)};
}
function sourceEdition(source:Source) {
  const title=String(source.metadata.title||'');
  const date=String(source.metadata.publicationDate||'');
  if (/^https:\/\/(?:www\.)?uspreventiveservicestaskforce\.org\/uspstf\/recommendation\//i.test(source.metadata.url)
    && /^(?:19|20)\d{2}-\d\d-\d\d$/.test(date) && !/\b(?:19|20)\d{2}\b/.test(title))
    return edition('USPSTF '+title,Number(date.slice(0,4)));
  return edition(title);
}
function replaces(a:ReturnType<typeof edition>, b:ReturnType<typeof edition>) {
  if (!a.year || !b.year || b.year<=a.year || b.year>new Date().getUTCFullYear()) return false;
  if (a.issuers.length && b.issuers.length && !a.issuers.some(x=>b.issuers.includes(x))) return false;
  // A shorter heading may omit words, but swapping e.g. primary for secondary changes the topic.
  const common=[...a.words].filter(t=>b.words.has(t)).length;
  return common>=2 && common===Math.min(a.words.size,b.words.size) && common>=0.75*Math.max(a.words.size,b.words.size);
}
export function superseded(query:string, row:Source, sources:Source[]) {
  const a=sourceEdition(row);
  const requested=query.match(/\b(?:19|20)\d{2}\b/)?.[0];
  if (requested) return !!a.year && a.year!==Number(requested);
  if (!a.year) return false;
  return sources.some(s=>replaces(a,sourceEdition(s)));
}

// A discovery notice is not citable evidence. Pass only its year as a lead,
// even if the page was unreadable and no older text was recovered at all.
export function editionLead(query:string, notices:Source[], sources:Source[]) {
  const requested=query.match(/\b(?:19|20)\d{2}\b/)?.[0];
  const titles=sources.map(sourceEdition);
  const candidates=requested ? notices : [...notices,...sources.filter((s,i)=>titles.some(old=>replaces(old,titles[i])))];
  const years=candidates.map(s=>sourceEdition(s).year)
    .filter(y=>y && y<=new Date().getUTCFullYear() && (!requested || y===Number(requested)));
  return years.length ? Math.max(...years) : undefined;
}
export function editionWarning(query:string, notices:Source[], sources:Source[]) {
  const year=editionLead(query,notices,sources);
  if (!year) return;
  return ' A potentially applicable '+year+' edition was identified. This lead alone is not evidence. If its exact row and date are missing from the cited sources, explicitly report that gap. Label any earlier grade as historical and do not present it as current.';
}
