type Passage = {text:string; page?:number};

// A class/level cell by itself cannot establish which recommendation it governs.
// Require the extractor to quote the recommendation with its classification.
export function orphanRating(quote:string) {
  const text = quote.replace(/\s+/g,' ').trim();
  const code = /\b(?:[BC]-(?:LD|NR|R|EO)|LOE\s*[:=]?\s*[A-D]|grade\s*[:=]?\s*[A-D])\b/i;
  if (!code.test(text) && !/^(?:class\s+)?(?:III|3)\s*:?\s*(?:harm|no benefit)\b/i.test(text)) return false;
  return !text.replace(/\b(?:class|COR|LOE|level of evidence|grade|harm|no benefit|II[ab]|III|II|I)\b/gi,' ')
    .replace(/\b[BC]-(?:LD|NR|R|EO)\b/gi,' ').match(/\p{L}{2,}/u);
}

// The caller already ran multilingual PDF page selection. Use the original
// question and the researcher's translated search terms within those pages.
export function selectPassages<T extends Passage>(pieces:T[], question:string, queries:string[]) {
  const terms = new Set(([question,...queries].join(' ').toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || []).filter(t=>t.length>=3 || /^\d{2}$/.test(t)));
  const dates = /дат[ауые]|\bdate\b/i.test(question);
  const evidence = /доказательност|уровень|класс|evidence|grade/i.test(question);
  const seen = new Set<string>();
  const rows = pieces.flatMap((piece,index)=>{
    const text = piece.text.replace(/\s+/g,' ').trim();
    if (!text || seen.has(text)) return [];
    seen.add(text);
    const words = new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
    let score = 0;
    for (const term of terms) if (words.has(term)) score++;
    if (evidence && /\b(?:LOE|COR|class|grade|level of evidence|[BC]-(?:R|NR|LD|EO))\b|класс|уровень/i.test(text)) score+=4;
    const citation = /epub|published (?:online|on)|publication date|first published|опубликован|doi\s*:/i.test(text);
    if (dates && citation) score+=2;
    return [{piece,index,score,citation,bytes:Buffer.byteLength(JSON.stringify(piece))}];
  });
  const ranked = [...rows].sort((a,b)=>b.score-a.score || a.index-b.index);
  const selected = new Set<typeof rows[number]>();
  const pages = new Set<number>();
  let bytes = 0;
  function add(row?:typeof rows[number]) {
    if (!row || selected.has(row) || selected.size>=5 || bytes+row.bytes>20000) return;
    bytes+=row.bytes;
    selected.add(row);
    if (row.piece.page !== undefined) pages.add(row.piece.page);
  }
  add(ranked[0]);
  if (dates) add(rows.find(r=>r.citation) || rows[0]);
  for (const r of ranked) if (r.piece.page!==undefined && !pages.has(r.piece.page)) add(r);
  for (const r of ranked) add(r);
  return [...selected].sort((a,b)=>a.index-b.index).map(r=>r.piece);
}
