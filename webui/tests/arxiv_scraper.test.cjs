// Run in the offline builder with the current src mounted at /home/vane/src.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, file) => module._compile(
  ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true},
  }).outputText, file);
const Scraper = require('./src/lib/scraper.ts').default;

const html = '<html><head><title>[1903.12345] Example</title><meta name="citation_title" content="Example"></head><body>' +
  '<div class="dateline">\n [Submitted on 3 Mar 2019 (<a>v1</a>), last revised 5 May 2022 (this version, v2)]\n</div>' +
  '<blockquote class="abstract">Example abstract.</blockquote></body></html>';
const read = url => Scraper.scrape(url, {
  disablePlaywrightFallback: true, allowPrivateForTest: true,
  fetchImpl: async () => new Response(html, {headers: {'Content-Type': 'text/html'}}),
});

test('arXiv dateline survives HTML extraction with its link text and source offsets', async () => {
  const page = await read('https://arxiv.org/abs/1903.12345');
  assert.equal(page.status, 'ok');
  assert.equal(page.title, 'Example');
  assert.equal(page.arxivDateline, '[Submitted on 3 Mar 2019 (v1), last revised 5 May 2022 (this version, v2)]');
  assert.equal(page.content.split('\n')[1], page.arxivDateline);
});

test('unrelated HTML cannot supply the arXiv submission field', async () => {
  const page = await read('https://example.org/abs/1903.12345');
  assert.equal(page.arxivDateline, undefined);
});
