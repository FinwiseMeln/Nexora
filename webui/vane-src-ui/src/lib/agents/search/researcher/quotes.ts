import { createHash } from 'node:crypto';
import z from 'zod';
import type BaseLLM from '@/lib/models/base/llm';
import type { Chunk } from '@/lib/types';
import { splitWithOffsets } from '@/lib/utils/splitText';
import { budgetOf } from '../budget';
import { STRICT_EXTRACTOR_PROMPT, type FailedSource } from '../evidence';
import { orphanRating, selectPassages } from './passages';

type Unit = {text:string; page?:number};
export const documentVersion = (units: Unit[]) => createHash('sha256').update(JSON.stringify(units)).digest('hex');
type Extraction = {results:Chunk[]; failure?:FailedSource};
const schema = z.object({items:z.array(z.object({id:z.number().int(), quote:z.string()}))});

// Map a whitespace-normalised quote back to UTF-16 offsets in the extracted
// page. Expand to sentence or row boundaries to retain negation and qualifiers.
function locate(text:string, candidate:string) {
  const needle = candidate.trim().replace(/\s+/g,' ');
  if (!needle || orphanRating(needle)) return;
  const offsets:number[] = [];
  const normalized = text.replace(/\s+|\S/g,(part,offset:number) => {
    offsets.push(offset);
    return part.length === 1 && !/\s/.test(part) ? part : ' ';
  });
  const index = normalized.indexOf(needle);
  if (index < 0 || normalized.indexOf(needle,index+1) !== -1) return;
  let start = offsets[index];
  let end = offsets[index+needle.length] ?? text.length;
  const before = text.slice(0,start);
  const sentence = before.split(/(?<=[.!?])\s+|\n/).at(-1) || '';
  start -= sentence.length;
  if (!/[.!?]$/.test(text.slice(start,end))) {
    const tail = text.slice(end).match(/^[^\n]*?(?:[.!?](?=\s|$)|(?=\n|$))/);
    end += tail?.[0].length ?? 0;
  }
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end-1])) end--;
  const excerpt = text.slice(start,end);
  if (!excerpt || excerpt.length > 4000) return;
  // A single cell is only interpretable with its row and column labels.
  let header: string | undefined;
  if (/[|\t]/.test(excerpt)) {
    const lines = text.slice(0,start).trimEnd().split('\n');
    let first = lines.length;
    while (first > 0 && /[|\t]/.test(lines[first-1])) first--;
    if (first < lines.length && (/^[\s|:-]+$/.test(lines[first+1] || '') || !/\d/.test(lines[first]))) header = lines[first];
  }
  return {start,end,excerpt,header};
}

export async function extractQuotes(units:Unit[], url:string, title:string, question:string,
  queries:string[], llm:BaseLLM<any>, direct=false): Promise<Extraction> {
  const budget = budgetOf(llm);
  const version = documentVersion(units);
  const pieces = units.flatMap(unit => splitWithOffsets(unit.text,720,60)
    .map(part=>({...part,page:unit.page})));
  const results:Chunk[] = [];
  const failure = (status:FailedSource['status']):Extraction => ({results,failure:{url,status}});
  if (direct && pieces.length === 1 && pieces[0].text.trim()) {
    const {text,page,start,end} = pieces[0];
    results.push({content:text,metadata:{title,url,page,version,start,end,
      chunkId:version+':'+(page??0)+':0',kind:'full_text',status:'ok',excerpt:text}});
    return {results};
  }
  const batch = selectPassages(pieces,question,queries);
  if (!batch.length) return failure('no_match');
  if (budget?.exhausted) return failure('extract_error');
  const run = () => llm.generateObject<typeof schema>({
    stage:'extractor',schema,
    messages:[
      {role:'system',content:STRICT_EXTRACTOR_PROMPT.split('6. If')[0] +
        ' Copy only verbatim quotes from the supplied chunks. Include the whole sentence or table row, qualifiers, edition and publication date where relevant. Never attach a detached rating to a nearby row. Return JSON {items:[{id:number,quote:string}]} using the numeric chunk IDs. Empty items if none.'},
      {role:'user',content:JSON.stringify({original_query:question,
        search_terms_for_context_only:queries.map(q=>q.slice(0,180)),
        chunks:batch.map(({text,page},id)=>({id,text,page}))})},
    ],
  });
  try {
    const output = await (budget ? budget.extract(run) : run());
    const seen = new Set<string>();
    for (const item of output.items) {
      const piece = batch[item.id];
      if (!Number.isInteger(item.id) || !piece || typeof item.quote !== 'string') continue;
      const hit = locate(piece.text,item.quote);
      if (!hit) continue;
      const {excerpt,header} = hit;
      const start = piece.start+hit.start;
      const end = piece.start+hit.end;
      const page = piece.page;
      const key = [page,start,end].join(':');
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        content:header ? header+'\n'+excerpt : excerpt,
        metadata:{title,url,page,version,start,end,chunkId:[version,page,piece.start].join(':'),
          kind:'extracted_fact',status:'ok',excerpt,header},
      });
    }
    if (!results.length) return failure(output.items.length ? 'rejected_quote' : 'no_match');
    return {results};
  } catch {
    return failure('extract_error');
  }
}
