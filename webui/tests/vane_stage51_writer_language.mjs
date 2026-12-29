import assert from 'node:assert/strict';
import test from 'node:test';
import { getWriterPrompt } from '../vane-src-ui/src/lib/prompts/search/writer.ts';

const row = '<result index="2" kind="html" title="Joint guideline">Published online ahead of print. Adults older than 55 years.</result>';
const sources = '<search_results>' + row + '</search_results>';

for (const mode of ['speed', 'balanced', 'quality']) {
  test(mode + ' localizes English evidence without implying a verbatim Russian quote', () => {
    const prompt = getWriterPrompt(sources, '', mode, 'Какова рекомендация для людей старше 55 лет?');
    assert.ok(prompt.includes(row));
    assert.match(prompt, /опубликовано онлайн/);
    assert.match(prompt, /без кавычек/);
    assert.match(prompt, /без повторов/);
    assert.match(prompt, /краткое название/);
    assert.match(prompt, /grade codes and strict vs inclusive bounds/);
  });

  test(mode + ' distinguishes authorship of the grade from the secondary source', () => {
    const prompt = getWriterPrompt(sources, '', mode, 'Summarize the recommendation.');
    assert.match(prompt, /attribute the grade to the guideline/i);
    assert.match(prompt, /name the secondary source/i);
    assert.match(prompt, /same recommendation row/i);
    assert.doesNotMatch(prompt, /its own rating|опубликовано онлайн/i);
  });

  test(mode + ' skips extra publication guidance for a no-search response', () => {
    const query = 'Объясни разницу ровно в пяти предложениях.';
    const prompt = getWriterPrompt('<search_results><Query to be answered without searching; Search not made></search_results>', '', mode, query);
    assert.ok(prompt.includes(query));
    assert.match(prompt, /ENTIRE visible response/);
    assert.doesNotMatch(prompt, /опубликовано онлайн|its own rating/);
  });

  test(mode + ' gives an actionable check in short explanations without search', () => {
    const context = '<search_results note="test">\n<Query to be answered without searching; Search not made>\n</search_results>';
    const query = 'В трёх предложениях объясни, как проверить, что уведомления работают.';
    const prompt = getWriterPrompt(context, '', mode, query);
    assert.match(prompt, /short explanations with a sentence limit/i);
    assert.match(prompt, /plain language.*short complete sentences.*without numbering unless requested/i);
    assert.match(prompt, /one concrete action.*observable result/i);
    assert.match(prompt, /depends on settings/i);
    assert.match(prompt, /omit unrelated advice/i);
    assert.doesNotMatch(prompt, /резервн|копи[яийю]|синхронизац|backup|restore/i);
    assert.doesNotMatch(getWriterPrompt(sources, '', mode, query), /one concrete action/i);
  });
}
