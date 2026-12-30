import { compiler, RuleType } from 'markdown-to-jsx';
import type { ReactElement } from 'react';
import { Chunk } from './types';
import { missingCitation } from './citationMarkers';
export { usedReferences } from './citationMarkers';

export type CitationSegment =
  | { type: 'text'; value: string }
  | { type: 'citation'; label: string; href: string };

const CITATION_GROUP_RE = /\[([^\]]+)\]/g;
export function citationHref(source: Chunk): string {
  const {url,page} = source.metadata;
  if (!url) return '';
  return Number.isInteger(page) && page > 0 ? url.split('#')[0]+'#page='+page : url;
}

const POSITIVE_INT_RE = /^\d+$/;
const HTML_CITATION_RE = /<citation\b[^>]*>([\s\S]*?)<\/citation>/gi;

/**
 * Splits a single Markdown AST text node (already known to be outside code and
 * links) into plain text segments and citation links.
 */
export function splitTextByCitations(
  text: string,
  sources: Chunk[],
): CitationSegment[] {
  if (!text) return [];

  const segments: CitationSegment[] = [];
  let lastIndex = 0;

  CITATION_GROUP_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CITATION_GROUP_RE.exec(text)) !== null) {
    const fullMatch = match[0];
    const inner = match[1];
    const parts = inner.split(',').map((s) => s.trim());
    const allNumeric =
      parts.length > 0 &&
      parts.every((p) => POSITIVE_INT_RE.test(p));

    if (!allNumeric) {
      continue;
    }

    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        value: text.slice(lastIndex, match.index),
      });
    }

    for (const numStr of parts) {
      const idx = parseInt(numStr, 10) - 1;
      const url = sources[idx] && citationHref(sources[idx]);
      if (url) {
        segments.push({ type: 'citation', label: numStr, href: url });
      } else {
        segments.push({ type: 'text', value: missingCitation });
      }
    }

    lastIndex = match.index + fullMatch.length;
  }

  if (lastIndex === 0) {
    return [{ type: 'text', value: text }];
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}

const SPEECH_BLOCK_TYPES = new Set<string>([
  RuleType.heading,
  RuleType.headingSetext,
  RuleType.paragraph,
  RuleType.blockQuote,
  RuleType.orderedList,
  RuleType.unorderedList,
  RuleType.codeBlock,
  RuleType.table,
]);

function stripSpeechCitations(
  text: string,
  before: string,
  after: string,
): string {
  return text.replace(/[ \t]*(?:\[\d+\][ \t]*)+/g, (match, offset: number) => {
    const previous = text[offset - 1] ?? before;
    const following = text[offset + match.length] ?? after;
    if (
      !/[ \t]/.test(match) ||
      !previous ||
      !following ||
      /\s/.test(previous) ||
      /\s/.test(following) ||
      /[.,!?;:…。，！？；：)\]}]/.test(following)
    ) {
      return '';
    }
    return ' ';
  });
}

/**
 * Strips numeric citation markers only from prose text nodes parsed by
 * markdown-to-jsx, preserving code in blocks, blockquotes, lists, indented
 * blocks, and inline code spans verbatim, while keeping block boundaries
 * separated by newlines for speech synthesis.
 */
export function formatSpeechText(rawText: string): string {
  if (!rawText) return '';

  const chunks: string[] = [];
  const verbatimChunks = new Set<number>();
  let linkDepth = 0;

  const trailingNewlines = () => {
    let count = 0;
    for (let i = chunks.length - 1; i >= 0; i -= 1) {
      const part = chunks[i];
      for (let j = part.length - 1; j >= 0; j -= 1) {
        if (part[j] === '\n') {
          count += 1;
        } else {
          return count;
        }
      }
    }
    return count;
  };

  const ensureSeparator = (sep: '\n' | '\n\n' | ' ') => {
    if (chunks.length === 0) return;
    if (sep === ' ') {
      if (!/\s$/.test(chunks[chunks.length - 1])) {
        chunks.push(' ');
      }
      return;
    }
    const needed = sep.length;
    const existing = trailingNewlines();
    if (existing < needed) {
      chunks.push('\n'.repeat(needed - existing));
    }
  };

  compiler(rawText, {
    createElement(type: unknown, props: unknown, ...children: unknown[]) {
      if (type === 'br' || type === 'li' || type === 'tr') {
        ensureSeparator('\n');
      } else if (type === 'th' || type === 'td') {
        ensureSeparator(' ');
      } else if (
        typeof type === 'string' &&
        /^(p|div|h[1-6]|blockquote|ul|ol|pre|table)$/.test(type)
      ) {
        ensureSeparator('\n\n');
      }
      return { type, props, children } as unknown as ReactElement;
    },
    renderRule(next, node) {
      if (node.type === RuleType.breakLine) {
        ensureSeparator('\n');
        return null;
      }

      if (
        node.type === RuleType.codeBlock ||
        node.type === RuleType.codeInline
      ) {
        const text = String(node.text ?? '');
        if (node.type === RuleType.codeBlock) {
          ensureSeparator('\n\n');
          verbatimChunks.add(chunks.length);
          chunks.push(text);
          ensureSeparator('\n\n');
        } else {
          verbatimChunks.add(chunks.length);
          chunks.push(text);
        }
        return null;
      }

      if (node.type === RuleType.link || node.type === RuleType.refLink) {
        linkDepth += 1;
        try {
          return next();
        } finally {
          linkDepth -= 1;
        }
      }

      if (node.type === RuleType.text) {
        const text = String(node.text ?? '');
        if (linkDepth > 0) verbatimChunks.add(chunks.length);
        chunks.push(text);
        return null;
      }

      const rendered = next();
      if (SPEECH_BLOCK_TYPES.has(node.type)) {
        ensureSeparator('\n\n');
      }
      return rendered;
    },
  });

  // Clean contiguous prose after rendering so emphasis cannot split a citation
  // from its punctuation. Code and link labels retain their original content.
  let speech = '';
  let prose = '';
  chunks.forEach((chunk, index) => {
    if (verbatimChunks.has(index)) {
      speech +=
        stripSpeechCitations(prose, speech.slice(-1), chunk[0] ?? '') + chunk;
      prose = '';
    } else {
      prose += chunk;
    }
  });
  return (speech + stripSpeechCitations(prose, speech.slice(-1), '')).replace(
    /^\n+|\n+$/g,
    '',
  );
}

/**
 * Normalizes any pre-existing <citation> HTML tags outside code into readable
 * [N] markers using markdown-to-jsx's own parser so literal <citation> tags
 * inside fenced, tilde, blockquote, list, indented, or inline code stay intact.
 */
export function normalizeCitationsForCopy(rawText: string): string {
  if (!rawText || !/<citation\b/i.test(rawText)) {
    return rawText;
  }

  // Assign each candidate its original source range. Only tags recognized as
  // HTML by the Markdown parser may be replaced, preserving code and comments.
  let markerAttribute = 'data-nexora-copy-index';
  while (rawText.toLowerCase().includes(markerAttribute))
    markerAttribute += '-x';
  const candidates: Array<{ start: number; end: number; label: string }> = [];
  const markedText = rawText.replace(
    HTML_CITATION_RE,
    (tag, label: string, start: number) => {
      const index = candidates.length;
      candidates.push({ start, end: start + tag.length, label });
      return tag.replace(
        /^<citation\b/i,
        '<citation ' + markerAttribute + '="' + index + '"',
      );
    },
  );
  const parsedCitations = new Set<number>();
  compiler(markedText, {
    createElement(type: unknown, props: unknown, ...children: unknown[]) {
      return { type, props, children } as unknown as ReactElement;
    },
    renderRule(next, node) {
      if (
        node.type === RuleType.codeBlock ||
        node.type === RuleType.codeInline
      ) {
        return null;
      }
      if (
        node.type === RuleType.htmlBlock &&
        node.tag.toLowerCase() === 'citation'
      ) {
        const index = (node.attrs as Record<string, string> | undefined)?.[
          markerAttribute
        ];
        if (index !== undefined) parsedCitations.add(Number(index));
      }
      return next();
    },
  });

  const replacements: Array<{
    start: number;
    end: number;
    replacement: string;
  }> = [];
  candidates.forEach((candidate, index) => {
    if (parsedCitations.has(index)) {
      const label = candidate.label.trim();
      const replacement = !label
        ? ''
        : /^\[[^\]]+\]$/.test(label)
          ? label
          : `[${label}]`;
      replacements.push({
        start: candidate.start,
        end: candidate.end,
        replacement,
      });
    }
  });

  if (replacements.length === 0) {
    return rawText;
  }

  let out = '';
  let prev = 0;
  for (const r of replacements) {
    out += rawText.slice(prev, r.start) + r.replacement;
    prev = r.end;
  }
  out += rawText.slice(prev);
  return out;
}
