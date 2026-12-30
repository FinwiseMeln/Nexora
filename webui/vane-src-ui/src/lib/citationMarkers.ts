// Both the final check and the clipboard must ignore bracketed numbers in code,
// comments and explicit Markdown links. HTML citations never supply their own URL.
const markers = /<!--[\s\S]*?-->|^\x60{3,}[\s\S]*?^\x60{3,}|^~{3,}[\s\S]*?^~{3,}|\x60+[^\n]*?\x60+|\[[^\]\n]+\]\([^\n)]*\)|<citation\b[^>]*>\s*\[?(\d+)\]?\s*<\/citation>|\[(\d+(?:\s*,\s*\d+)*)\]/gim;

export const missingCitation = '〔не подтверждено источником〕';

// Preserve UTF-16 offsets for mapReferences, including across inline links and code.
export function referenceContext(text: string) {
  return text.replace(markers, raw => ' '.repeat(raw.length));
}

export function mapReferences(text:string, convert:(id:number,offset:number)=>string) {
  return text.replace(markers, (raw, html:string|undefined, group:string|undefined, offset:number) => {
    const ids = html ?? group;
    if (!ids) return raw;
    return ids.split(',').map(n=>convert(Number(n),offset)).join('');
  });
}

export function usedReferences(text:string) {
  const ids = new Set<number>();
  mapReferences(text,id=>{ ids.add(id); return ''; });
  return ids;
}
