import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Import the production prompt builders without the Next.js aliases, storage or network.
const stubs = new Map([
  ['@/lib/uploads/store', 'export default { getFileData: ids => ids.map(fileName => ({fileName, initialContent: "sample"})) }'],
  ['zod', 'export default { object: x => x, literal: x => x, string: () => ({}), array: () => ({describe() {}}) }'],
  ['./baseSearch', 'export function executeSearch() { throw Error("unexpected network search") }'],
]);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!stubs.has(specifier)) return nextResolve(specifier, context);
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs.get(specifier)) };
  },
});
const { getResearcherPrompt } = await import('../vane-src-ui/src/lib/prompts/search/researcher.ts');
const { default: web } = await import('../vane-src-ui/src/lib/agents/search/researcher/actions/search/webSearch.ts');
hooks.deregister();

for (const [mode, limit] of [['speed', 2], ['balanced', 6], ['quality', 10]]) {
  const render = () => getResearcherPrompt(web.getDescription({mode}), mode, 0, limit, []);
  test(mode + ' uses the search year only to discover guidelines in scope', t => {
    t.mock.timers.enable({apis: ['Date'], now: Date.UTC(2031, 11, 31, 23, 59)});
    const first = render();
    assert.match(first, /first web_search.*short neutral English query/i);
    assert.match(first, /society acronym.*guideline topic.*guideline.*intervention.*exact age.*2031/i);
    assert.match(first, /requested year or edition/i);
    assert.match(first, /jurisdiction/i);
    assert.match(first, /each side of a comparison/i);
    assert.match(first, /exact recommendation row/i);
    assert.match(first, /never transfer.*edition/i);
    assert.doesNotMatch(first, /aspirin|ACC\/AHA|B-R|USPSTF|>70/i);
    t.mock.timers.tick(60_000);
    assert.match(render(), /exact age.*2032/i);
  });
  test(mode + ' preserves user language and does not impose a search quota', () => {
    const prompt = render();
    assert.match(prompt, /language of the original question/i);
    assert.match(prompt, /older than N.*N or older/);
    assert.match(prompt, /call done as soon as/i);
    assert.match(prompt, new RegExp('iteration 1 of ' + limit, 'i'));
    assert.match(web.getToolDescription({mode}), /up to three/i);
    assert.doesNotMatch(prompt + web.getToolDescription({mode}),
      /aim for (?:at least|4-7)|utilize all 3|every single time|don't stop after|interesting sub-topics/i);
    const offline = getResearcherPrompt('uploads_search', mode, 1, limit, ['отчёт.pdf']);
    assert.ok(offline.includes('<name>отчёт.pdf</name><initial_content>sample</initial_content>'));
    assert.match(offline, /uploads_search/);
    assert.doesNotMatch(offline, /first web_search/i);
  });
}
