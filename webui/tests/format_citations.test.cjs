'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('/home/vane/node_modules/typescript');

require.extensions['.ts'] = (m, p) =>
  m._compile(
    ts.transpileModule(fs.readFileSync(p, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    p,
  );

const {
  splitTextByCitations,
  formatSpeechText,
  normalizeCitationsForCopy,
} = require('/home/vane/src/lib/formatCitations.ts');

const SOURCES = [
  { content: 'One', metadata: { title: 'One', url: 'https://example.org/one' } },
  { content: 'Two', metadata: { title: 'Two', url: 'https://example.org/two' } },
];

test('speech removes citation gaps around punctuation and words across formatting', () => {
  assert.equal(formatSpeechText('First [1]. Second [2], third [1] word.'), 'First. Second, third word.');
  assert.equal(formatSpeechText('First [1]**.** Next [2] *word*.'), 'First. Next word.');
  assert.equal(formatSpeechText('Before [1] `a [1] ,  b` after.'), 'Before a [1] ,  b after.');
});

test('speech preserves HTML line breaks and paragraph boundaries', () => {
  assert.equal(formatSpeechText('First<br />Second<br>Third'), 'First\nSecond\nThird');
  assert.equal(formatSpeechText('<p>First</p><p>Second</p>'), 'First\n\nSecond');
});

test('copy preserves code when identical citation tags occur in comments', () => {
  const tag = '<citation href="https://example.org/source">1</citation>';
  const prefix = '<!-- ' + tag + ' -->\n\n~~~html\n' + tag + '\n~~~\n\nFact ';
  assert.equal(normalizeCitationsForCopy(prefix + tag + '.'), prefix + '[1].');
});

test('copy preserves comment tags while normalizing prose', () => {
  const tag = '<citation href="x">1</citation>';
  assert.equal(normalizeCitationsForCopy('<!-- ' + tag + ' -->\n\nFact ' + tag + '.'), '<!-- ' + tag + ' -->\n\nFact [1].');
});

test('copy keeps inline, nested and CRLF code literal', () => {
  const tag = '<citation href="x">1</citation>';
  for (const code of ['`' + tag + '`', '> ~~~html\r\n> ' + tag + '\r\n> ~~~', '    ' + tag]) {
    const prefix = '<!-- ' + tag + ' -->\r\n\r\n' + code + '\r\n\r\n';
    assert.equal(normalizeCitationsForCopy(prefix + tag), prefix + '[1]');
  }
});

test('copy handles a pre-existing internal-looking attribute', () => {
  const raw = '<citation data-nexora-copy-index="99" href="x">[2]</citation>';
  assert.equal(normalizeCitationsForCopy(raw), '[2]');
});

test('splitTextByCitations converts single and multi citations with sources', () => {
  assert.deepEqual(splitTextByCitations('Ответ [1, 2].', SOURCES), [
    { type: 'text', value: 'Ответ ' },
    { type: 'citation', label: '1', href: 'https://example.org/one' },
    { type: 'citation', label: '2', href: 'https://example.org/two' },
    { type: 'text', value: '.' },
  ]);
});

test('splitTextByCitations preserves non-numeric and mixed brackets', () => {
  const raw = 'Текст [voltage, capacity_mah_g], [1, note], [label].';
  assert.deepEqual(splitTextByCitations(raw, SOURCES), [
    { type: 'text', value: raw },
  ]);
});

test('splitTextByCitations marks out-of-range numeric citation', () => {
  assert.deepEqual(splitTextByCitations('См. [99].', SOURCES), [
    { type: 'text', value: 'См. ' },
    { type: 'text', value: '〔не подтверждено источником〕' },
    { type: 'text', value: '.' },
  ]);
});

test('splitTextByCitations marks numeric references without sources', () => {
  assert.deepEqual(splitTextByCitations('Ответ [1].', []), [
    { type: 'text', value: 'Ответ ' },
    { type: 'text', value: '〔не подтверждено источником〕' },
    { type: 'text', value: '.' },
  ]);
});

test('formatSpeechText separates headings, paragraphs, and list items without altering inline text', () => {
  const md = '## Заголовок\n\nПервый абзац\n\nВторой абзац\n\n- Первый пункт\n- Второй пункт';
  const out = formatSpeechText(md);
  assert.match(out, /Заголовок\s+Первый абзац/);
  assert.match(out, /Первый абзац\s+Второй абзац/);
  assert.match(out, /Второй абзац\s+Первый пункт/);
  assert.match(out, /Первый пункт\s+Второй пункт/);
});

test('formatSpeechText does not insert spaces inside words, inline code, or before punctuation', () => {
  const md = '**жир**ный, [ссылка](#a)! Код `a[1]` и текст[1].';
  const out = formatSpeechText(md);
  assert.equal(out, 'жирный, ссылка! Код a[1] и текст.');
});

test('formatSpeechText preserves code inside blockquote, list, indented, and inline', () => {
  const md = [
    'Ответ [1].',
    '',
    '> ~~~python',
    '> result = values[1]',
    '> ~~~',
    '',
    '100. Пример [2]',
    '',
    '     ~~~python',
    '     arr = items[1]',
    '     ~~~',
    '',
    'Отдельный абзац:',
    '',
    '    x = data[1]',
    '',
    'См. [1](#details) и `k[1]`.',
  ].join('\n');
  const out = formatSpeechText(md);
  assert.ok(out.includes('result = values[1]'));
  assert.ok(out.includes('arr = items[1]'));
  assert.ok(out.includes('x = data[1]'));
  assert.ok(out.includes('k[1]'));
  assert.ok(out.includes('См. 1 и k[1].'));
  assert.ok(!out.includes('Ответ [1]'));
  assert.ok(!out.includes('Пример [2]'));
});

test('normalizeCitationsForCopy converts prose citations and preserves literal citations in blockquote code', () => {
  const raw = [
    'Ответ <citation href="https://example.org/one">1</citation>.',
    '',
    '> ~~~python',
    '> <citation href="https://example.org/one">1</citation>',
    '> result = values[1]',
    '> ~~~',
  ].join('\n');
  const out = normalizeCitationsForCopy(raw);
  assert.ok(out.startsWith('Ответ [1].'));
  assert.ok(out.includes('> <citation href="https://example.org/one">1</citation>'));
  assert.ok(out.includes('> result = values[1]'));
});

test('normalizeCitationsForCopy keeps raw Markdown untouched when no citation tag exists', () => {
  const raw = 'См. [1](#details) и [1].\n\n    result = values[1]';
  assert.equal(normalizeCitationsForCopy(raw), raw);
});

test('normalizeCitationsForCopy keeps literal citation tag inside indented code without sources', () => {
  const raw = 'Пример\n\n    <citation href="x">1</citation>\n    result = values[1]';
  assert.equal(normalizeCitationsForCopy(raw), raw);
});
