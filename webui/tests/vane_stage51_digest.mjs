import test from 'node:test';
import assert from 'node:assert/strict';
import { guidelineDigest } from '../vane-src-ui/src/lib/agents/search/researcher/guidelineDigest.ts';
import { buildEvidenceBundle, formatEvidenceForWriter } from '../vane-src-ui/src/lib/agents/search/evidence.ts';

const url = 'https://www.guidelinecentral.com/guideline/12345/';
const title = '2024 XYZ/ ABC guideline for rehabilitation';
const date = 'Apr 18, 2024';
const doi = '10.1234/abc.567.89';
const row = '2. In adults >52 years, regular walking* is recommended after surgery.\u00a0(\u00a01, B-NR\u00a0)';
const other = '1. In adults ≥52 years, regular walking may be considered. (2b, C-LD)';
const overview = 'Document OverviewDocument Publication Date' + date + 'Page Last Reviewed/UpdatedFeb 7, 2025' +
  'Full Text Guidelineexample.org/doi/10.1234/different Source CitationLee A, Silva J. ' + title +
  ': a report. [published online ahead of print ' + date + ']. J Example. doi: ' + doi +
  '.\nCopublished in Other Journal. doi: 10.1234/other.';
const page = '# Example - ' + url + '\n    4.3. Rehabilitation    ' + other +
  '    † See appendix 1.    ' + row + '    * When supervised.\n' + overview;
const extract = (text = page, terms = ['walking older than 52 years'], link = url) =>
  guidelineDigest(link, text, 'Example summary | Guideline Central', terms);

test('preserves exact numbered statement with its trailing rating and one dated citation', () => {
  const results = extract();
  assert.equal(results.length, 2);
  assert.equal(results[0].content, row);
  assert.ok(results[1].content.includes(title));
  assert.ok(results[1].content.includes(date));
  assert.ok(results[1].content.includes(doi));
  assert.doesNotMatch(results[1].content, /Reviewed|Copublished/);
  for (const {content, metadata} of results) {
    assert.ok(page.includes(content));
    assert.equal(metadata.excerpt, content);
    assert.equal(metadata.title, title.replace('/ ', '/'));
    assert.equal(metadata.doi, doi);
    assert.equal(metadata.publicationDate, date);
    assert.equal(metadata.url, url);
    assert.equal(metadata.kind, 'extracted_fact');
    assert.equal(metadata.status, 'ok');
  }
});

test('supports different grading, running text and a separate document date', () => {
  const statement = '12. Cycling is discouraged in the acute phase. (III - No Benefit, A)';
  const text = statement + overview.replace('[published online ahead of print ' + date + ']. ', '');
  const results = extract(text, ['cycling']);
  assert.equal(results[0].content, statement);
  assert.equal(results.filter(r => r.content.includes(date)).length, 1);
  assert.ok(results.some(r => r.content.includes(doi)));
  assert.ok(results.every(r => text.includes(r.content) && !r.content.includes('Reviewed')));
});

test('does not attach the next score to an ungraded statement or widen the age group', () => {
  const next = '3. Swimming should be considered in those who are well. (2a, C-EO)';
  const text = page.replace(row, '2. In adults >52 years, walking is recommended.    ' + next);
  assert.deepEqual(extract(text), []);
  assert.deepEqual(extract(page.replace(row, other)), []);
  assert.deepEqual(extract(page.replace(row, row.replace('>52', '>520'))), []);
  assert.deepEqual(extract(page.replace(row, row.replace('.\u00a0(', '.    ('))), []);
  assert.deepEqual(extract(page, ['unrelated therapy over 52']), []);
  assert.equal(extract(page, ['walking >=52'])[0].content, other);
  assert.equal(extract(text, ['swimming'])[0].content, next);
});

test('rejects incorrect origin, incomplete publication metadata and unrelated terms', () => {
  for (const link of ['garbage', url.replace('.com/', '.com.invalid/'), url.replace('/guideline/', '/blog/')])
    assert.deepEqual(extract(page, undefined, link), []);
  for (const text of [page.replace(overview, ''), page.replace(title, 'A report'),
    page.replace(doi, 'missing'), page.replace(date, 'Apr 9, 2024'), page.replaceAll(date, '2024')])
    assert.deepEqual(extract(text), []);
  assert.deepEqual(extract(page, []), []);
  assert.deepEqual(extract(page, ['cataract treatment']), []);
});

test('does not label a different edition with the catalog publication year', () => {
  assert.deepEqual(extract(page.replace(title, title.replace('2024','2017'))), []);
});

test('the original population takes precedence over a misleading translated search', () => {
  const results=guidelineDigest(url,page,'',['walking older than 52'],s=>s.includes('≥52'));
  assert.equal(results[0]?.content,other);
});

test('the writing context preserves an online date without inferring current print status or losing the raw citation', () => {
  const data=page.replace('XYZ/ ABC','XYZ/ ABC/DEF/GHI');
  const original=extract(data);
  const {bundle,citedChunks}=buildEvidenceBundle('Укажите дату гайдлайна и уровень доказательности',original);
  const xml=formatEvidenceForWriter(bundle);
  assert.ok(xml.includes(row));
  assert.match(xml,/published online Apr 18, 2024/i);
  assert.match(xml,/XYZ\/ABC/);
  assert.match(xml,/guideline for rehabilitation/);
  assert.doesNotMatch(xml,/ahead of print|DEF\/GHI|10\.1234/);
  assert.ok(citedChunks[0].metadata.excerpt.includes(original[1].content));
  assert.ok(bundle.evidence[0].content.includes(original[1].content));
  for (const q of ['Укажите DOI и сведения о печатном выпуске','List all issuing societies and publication details','Дайте дословную цитату и полное название']) {
    const detailed=formatEvidenceForWriter(buildEvidenceBundle(q,original).bundle);
    assert.ok(detailed.includes(original[1].content));
  }
});
