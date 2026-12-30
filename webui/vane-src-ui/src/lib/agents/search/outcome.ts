import type { Chunk } from '@/lib/types';
import { mapReferences, missingCitation, referenceContext } from '../../citationMarkers';
import { matchingBoundary } from './researcher/boundaries.js';

export type Outcome = {
  status: 'completed' | 'partial' | 'stopped' | 'error';
  reason?: string;
  message: string;
};

export function failure(signal: AbortSignal): Outcome {
  if (signal.aborted && signal.reason?.name !== 'TimeoutError') {
    return {status:'stopped', reason:'cancelled', message:'Остановлено пользователем.'};
  }
  return signal.aborted
    ? {status:'error', reason:'timeout', message:'Время ожидания ответа истекло.'}
    : {status:'error', reason:'search_failed', message:'Не удалось завершить ответ.'};
}

const quantity = /([−+-]?\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?)(?:\s*[-–—]\s*([−+-]?\d+(?:[.,]\d+)?))?\s*(kg|кг|g|г|mg|мг|%)(?!\p{L})/giu;
function quantities(text:string) {
  return Array.from(text.matchAll(quantity), ([,low,high,unit]) => {
    const multiplier = /^(кг|kg)$/i.test(unit) ? 1e6 : /^(г|g)$/i.test(unit) ? 1e3 : 1;
    const scale = (raw:string) => Number(raw.replace(/\s/g,'').replace(',','.').replace('−','-')) * multiplier;
    return [unit==='%' ? '%' : 'mg',scale(low),high ? scale(high) : ''].join(':');
  });
}

// This is a contradiction filter, not an entailment score. Compare a claim to
// one source segment at a time so a neighbouring table row cannot supply units.
function conflicts(claim: string, source: Chunk) {
  const values = quantities(claim);
  // A matching identifier like arXiv:1912.12345 is not a year claim.
  const paper = source.metadata.arxiv;
  const datedClaim = paper ? claim.replace(/\barxiv\s*:?\s*(\d{4}\.\d{4,5})(?:v\d+)?\b/gi,
    (token, id) => id === paper.id ? '' : token) : claim;
  const years = datedClaim.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  // On a first-submission question another year in the abstract cannot
  // establish v1. The ordinary text check below still applies as well.
  if (paper?.first && years.some(year => year !== paper.submitted?.slice(0, 4))) return true;
  const negative = /(?<!\p{L})(?:не|нельзя|запрещено|not|never|no)(?!\p{L})/iu;
  const directive = /рекоменду|запрещ|разреш|следует|recommend|allowed|permitted|must|should/i;
  const rows = source.content.replace(/\b((?:19|20)\d{2})\s*г\./gi,'$1')
    .split(/\n\s*\n|(?<=[.!?])\s+|\n(?=[^\n]*[|\t])/);
  const labels = rows.filter(row=>/[|\t]/.test(row)).map(row=>row.split(/[|\t]/).find(s=>s.trim())?.trim().toLowerCase())
    .filter((s):s is string=>!!s && s.length>=2 && claim.toLowerCase().includes(s));
  return !rows.some(row => {
    if (labels.length && !labels.some(label=>row.toLowerCase().includes(label))) return false;
    if (directive.test(claim) && directive.test(row) && negative.test(claim) !== negative.test(row)) return false;
    if (!matchingBoundary(claim,row) || years.some(year=>!row.includes(year))) return false;
    const originals = quantities(row);
    return values.every(value=>originals.includes(value));
  });
}

// Only the final version goes to history and JSON.
export function checkAnswer(raw: string, sources: Chunk[], finish?: string, incomplete=false): Outcome {
  if (!raw.trim()) return {status:'error',reason:'empty_response',message:'Модель вернула пустой ответ.'};
  let reason = finish && !['stop','end_turn','completed'].includes(finish)
    ? (finish === 'length' || finish === 'max_tokens' ? 'length' : 'interrupted')
    : !finish && incomplete ? 'interrupted' : undefined;
  const context = referenceContext(raw);
  const prose = (text: string) => text.replace(/[*_~]+/g, '')
    .replace(/\b((?:19|20)\d{2})\s*г\./gi, '$1').trim();
  let previous = 0;
  let claim = '';
  const message = mapReferences(raw, (id,offset) => {
    // Adjacent markers (including [1, 2]) share the last claim. A citation
    // after a sentence or on the next line still belongs to that sentence.
    const span = prose(context.slice(previous, offset));
    previous = offset;
    if (span && !/^[.,!?\s]+$/.test(span)) {
      const sentences = span.split(/(?<=[.!?])\s+|\n/);
      claim = sentences.pop() ?? '';
      if (sources.length && sentences.some(s => quantities(s).length)) reason ??= 'missing_citation';
    }
    const source = sources[id-1];
    if (!source?.metadata.url || conflicts(claim,source)) {
      reason ??= source ? 'conflicting_evidence' : 'invalid_citation';
      return missingCitation;
    }
    return '['+id+']';
  });
  if (sources.length && quantities(prose(context.slice(previous))).length) reason ??= 'missing_citation';
  return reason ? {status:'partial',reason,message} : {status:'completed',message};
}
