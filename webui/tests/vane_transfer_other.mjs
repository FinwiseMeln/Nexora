import assert from 'node:assert/strict';
import test from 'node:test';
import {evidencePairs, matchingBoundary, singleRecommendation} from '../vane-src-ui/src/lib/agents/search/researcher/coverage.ts';
import {choose, gaps, publication} from '../vane-src-ui/src/lib/agents/search/researcher/evidence.ts';
import {superseded} from '../vane-src-ui/src/lib/agents/search/researcher/editions.ts';
import {orphanRating, selectPassages} from '../vane-src-ui/src/lib/agents/search/researcher/passages.ts';
import {buildEvidenceBundle, formatEvidenceForWriter} from '../vane-src-ui/src/lib/agents/search/evidence.ts';
import {getWriterPrompt} from '../vane-src-ui/src/lib/prompts/search/writer.ts';

// Offline transfer probe. The English search terms and extractor outputs are
// supplied here. No model, paid service, local stand or network is invoked.
const question = 'Что рекомендует USPSTF для скрининга остеопороза у женщин 65 лет и старше? Укажите дату публикации рекомендации, оценку Grade и отдельный уровень доказательности, если он указан.';
const searches = ['USPSTF osteoporosis screening women 65 years or older guideline'];
const url = 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/osteoporosis-screening';
// Official HTML title, clinician summary row and pubdate, whitespace normalized.
const title = 'Recommendation: Osteoporosis to Prevent Fractures: Screening | United States Preventive Services Taskforce';
const row = 'Women 65 years or older: Screen for osteoporosis to prevent osteoporotic fractures. Grade: B';
const date = 'January 14, 2025';
// Synthetic distractors. Do not quote them as published recommendations.
const other = 'A different screening rule applies to women younger than 65 years at increased risk. Grade: B';
const chunk = (excerpt, source = url) => ({content: excerpt, metadata: {
  title, url: source, kind: 'extracted_fact', status: 'ok', excerpt,
}});

test('the official result is promoted and English terms rescue the requested row from below the passage cutoff', () => {
  assert.equal(singleRecommendation(question), true);
  const primary = chunk(row);
  const generic = chunk('Unverified search result', 'https://example.org/summary');
  assert.deepEqual(choose([generic, primary], [0], new Set(), true), [primary, generic]);
  const pieces = [date, other, ...Array.from({length: 5}, (_, i) =>
    'Section ' + i + ' about another population aged 65 years. Grade: C'), row].map(text => ({text}));
  const selected = terms => selectPassages(pieces, question, terms).map(p => p.text);
  assert.ok(!selected([]).includes(row));
  assert.ok(selected(searches).includes(row));
  assert.ok(selected(searches).includes(date));
  assert.equal(orphanRating(row), false);
  assert.equal(orphanRating('Grade: B'), true);
});

test('the inclusive age boundary survives translation and excludes both adjacent populations', () => {
  assert.ok(matchingBoundary(question, row));
  assert.ok(!matchingBoundary(question, other));
  assert.ok(!matchingBoundary(question, 'Women older than 65 years'));
  assert.ok(!matchingBoundary(question.replace('65 лет и старше', 'старше 65 лет'), row));
});

test('a grade restricted to the younger group must leave an evidence gap for the older group', () => {
  for (const wrong of [other, 'Grade: B', 'Women older than 65 years. Grade: B',
    'Women 65 years or older.\n' + other])
    assert.ok(gaps(question, [date, wrong]).some(gap => /population/i.test(gap)), wrong);
  assert.deepEqual(gaps(question, [date, row, '2018 USPSTF ' + other]), []);
});

test('the yearless official title should allow a same-page primary row and date to reach the verifier', () => {
  const recommendation = chunk(row);
  const published = chunk(date);
  const sources = [chunk(other), recommendation, published,
    chunk('June 26, 2018', url + '-archived-example')];
  const pairs = evidencePairs(question, sources, publication);
  assert.equal(pairs.length, 1);
  assert.deepEqual(pairs[0].row, {...recommendation, metadata: {
    ...recommendation.metadata, publicationDate: '2025-01-14',
  }});
  assert.equal(pairs[0].date, published);
  assert.equal(recommendation.metadata.publicationDate, undefined);
});

const match = (sources, query = question) => evidencePairs(query, sources, publication);
test('dates on unrelated pages, archives, directories and non-USPSTF domains cannot establish the edition', () => {
  for (const source of [url + '-2018', url + '-archived', url + '?archive=2018',
    url + '/summary', url.replace('recommendation/', 'document/'),
    url.replace('osteoporosis-screening', ''), url.replace('.org/', '.org.example.org/'),
    url.replace('https:', 'http:'), url.replace('uspreventiveservicestaskforce.org', 'nice.org.uk')]) {
    assert.deepEqual(match([chunk(row, source), chunk(date, source)]), [], source);
  }
  assert.deepEqual(match([chunk(row), chunk(date, url + '-unrelated')]), []);
  const archived = chunk(row);
  archived.metadata.title = 'Archived ' + title;
  assert.deepEqual(match([archived, chunk(date)]), []);
  const another = chunk(date);
  another.metadata.title = title.replace('Osteoporosis', 'Another topic');
  assert.deepEqual(match([chunk(row), another]), []);
  assert.deepEqual(match([chunk(row), chunk(date)], question.replace('USPSTF', 'NICE')), []);
});

test('only an unambiguous publication date, matching any requested year, can support the row', () => {
  const recommendation = chunk(row);
  for (const invalid of ['January 2025', 'February 30, 2025', '9999-01-14',
    'A study was published on ' + date, 'Last Updated: ' + date,
    'The previous edition was released on ' + date, date + ' and March 17, 2025'])
    assert.deepEqual(match([recommendation, chunk(invalid)]), [], invalid);
  for (const conflict of ['April 15, 2025', 'Published on 2018-06-26', '25 Oct 2024', '02/17/2022',
    'A second date appears in a footnote: Dec 15, 2024.'])
    assert.deepEqual(match([recommendation, chunk(date), chunk(conflict)]), [], conflict);
  assert.deepEqual(match([recommendation, chunk(date)], question + ' За 2018 год.'), []);
  assert.equal(match([recommendation, chunk('Publication Date: ' + date), chunk('2025-01-14')],
    question + ' За 2025 год.').length, 1);
});

test('a newer notice about the same USPSTF topic blocks an earlier yearless recommendation', () => {
  const [pair] = match([chunk(row), chunk('June 26, 2018')]);
  assert.ok(pair);
  const notice = title => ({metadata:{title},content:''});
  for (const next of ['2025 USPSTF Recommendation: Osteoporosis to Prevent Fractures: Screening',
    '2025 Screening for Osteoporosis to Prevent Fractures: US Preventive Services Task Force Recommendation Statement']) {
    assert.equal(superseded(question, pair.row, [notice(next)]), true, next);
    assert.equal(superseded(question + ' За 2018 год.', pair.row, [notice(next)]), false);
  }
  for (const unrelated of ['2025 USPSTF Recommendation: Colorectal Cancer: Screening',
    '2025 NICE Guideline on Screening for Osteoporosis to Prevent Fractures'])
    assert.equal(superseded(question, pair.row, [notice(unrelated)]), false, unrelated);
});

// Check the unverified fallback path separately. This tests exactly what the
// writer receives, not what a model will say or how it will translate Grade B.
for (const mode of ['speed', 'balanced', 'quality']) {
  test(mode + ' keeps the Russian question and one numbered source for both English excerpts', () => {
    const {bundle, citedChunks} = buildEvidenceBundle(question, [chunk(row), chunk(date)]);
    assert.equal(citedChunks.length, 1);
    assert.equal(citedChunks[0].metadata.url, url);
    assert.equal(citedChunks[0].metadata.evidenceId, 1);
    assert.equal(citedChunks[0].metadata.excerpt, row + '\n' + date);
    const context = '<search_results>' + formatEvidenceForWriter(bundle) + '</search_results>';
    const prompt = getWriterPrompt(context, '', mode, bundle.original_query);
    assert.ok(prompt.includes('<original_user_query>\n' + question + '\n</original_user_query>'));
    assert.ok(!prompt.includes(searches[0]));
    assert.ok(prompt.includes('<result index="1" kind="extracted_fact" url="' + url + '"'));
    assert.ok(prompt.includes(row + '\n\n' + date));
  });
}
