// Run with: node --test webui/tests/vane_stage1_prompt.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { getWriterPrompt } from '../vane-src-ui/src/lib/prompts/search/writer.ts';

const MODES = ['speed', 'balanced', 'quality'];
const QUERIES = [
  'ответь в пяти предложениях, чем резервная копия отличается от синхронизации файлов',
  'только дата и источник гайдлайна по аспирину',
  'дай подробный сравнительный отчёт по резервному копированию и синхронизации',
];

for (const mode of MODES) {
  test(`writer keeps ratings with their population and prioritizes original evidence in ${mode}`,()=>{
    const prompt=getWriterPrompt('test','None',mode,'Compare two groups');
    assert.match(prompt,/Never carry a rating to another population/);
    assert.match(prompt,/Prefer the original publication for each claim/);
    assert.match(prompt,/strict versus inclusive thresholds/);
  });
  test(`writer prompt in ${mode} has no 2000-word minimum or blog mandate`, () => {
    const prompt = getWriterPrompt('<search_results></search_results>', 'None', mode, QUERIES[0]);
    assert.doesNotMatch(prompt, /2000\s+WORDS/i);
    assert.doesNotMatch(prompt, /LESS THAN AT LEAST/i);
    assert.doesNotMatch(prompt, /blog-style|blog post/i);
    assert.match(prompt, /NO minimum word count/i);
    assert.match(prompt, /direct conclusion FIRST/i);
    assert.match(prompt, /ALWAYS take priority/i);
  });

  test(`writer prompt in ${mode} separates instructions, original query, and external data`, () => {
    for (const q of QUERIES) {
      const prompt = getWriterPrompt('<search_results>DATA</search_results>', 'User pref', mode, q);
      assert.ok(prompt.includes(`<original_user_query>\n${q}\n</original_user_query>`));
      assert.ok(prompt.includes('<user_instructions>\nUser pref\n</user_instructions>'));
      assert.ok(prompt.includes('<external_context>\n<search_results>DATA</search_results>\n</external_context>'));
      assert.match(prompt, /NEVER attribute statements/i);
      assert.match(prompt, /UNTRUSTED DATA/i);
      assert.match(prompt, /failed read does NOT prove/i);
    }
  });
}
