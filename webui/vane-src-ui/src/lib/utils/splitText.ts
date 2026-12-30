import { getEncoding } from 'js-tiktoken';

const splitRegex = /(?<=\. |\n|! |\? |; |:\s|\d+\.\s|- |\* )/g;

const enc = getEncoding('cl100k_base');

export const getTokenCount = (text: string): number => {
  try {
    return enc.encode(text).length;
  } catch {
    return Math.ceil(text.length / 4);
  }
};

export const splitWithOffsets = (
  text: string,
  maxTokens = 512,
  overlapTokens = 64,
): Array<{text:string;start:number;end:number}> => {
  if (maxTokens < 1 || overlapTokens < 0) throw new Error('Invalid token budget');
  const segments = text.split(splitRegex).filter(Boolean);

  if (segments.length === 0) {
    return [];
  }

  const segmentTokenCounts = segments.map(getTokenCount);

  const result: Array<{text:string;start:number;end:number}> = [];
  let start = 0;

  let chunkStart = 0;

  while (chunkStart < segments.length) {
    let chunkEnd = chunkStart;
    let currentTokenCount = 0;

    while (chunkEnd < segments.length && currentTokenCount < maxTokens) {
      if (currentTokenCount + segmentTokenCounts[chunkEnd] > maxTokens) {
        break;
      }

      currentTokenCount += segmentTokenCounts[chunkEnd];
      chunkEnd++;
    }

    if (chunkEnd === chunkStart) {
      const chars = Array.from(segments[chunkStart]);
      const mid = Math.floor(chars.length / 2);
      if (!mid) {
        throw new Error('Invalid token budget');
      }
      const left = chars.slice(0, mid).join('');
      const right = chars.slice(mid).join('');
      segments.splice(chunkStart, 1, left, right);
      segmentTokenCounts.splice(
        chunkStart,
        1,
        getTokenCount(left),
        getTokenCount(right),
      );
      continue;
    }

    const text = segments.slice(chunkStart,chunkEnd).join('');
    const end = start + text.length;
    result.push({text,start,end});
    let next = chunkEnd;
    let overlap = 0;
    // Include overlap inside the budget. Leave room for at least one new segment.
    while (next > chunkStart + 1 && chunkEnd < segments.length) {
      const count = overlap + segmentTokenCounts[next-1];
      if (count > overlapTokens || count + segmentTokenCounts[chunkEnd] > maxTokens) break;
      overlap = count;
      next--;
    }
    start = end - segments.slice(next,chunkEnd).join('').length;
    chunkStart = next;
  }

  return result;
};

export const splitText = (text:string, maxTokens=512, overlapTokens=64): string[] =>
  splitWithOffsets(text,maxTokens,overlapTokens).map(part=>part.text);
