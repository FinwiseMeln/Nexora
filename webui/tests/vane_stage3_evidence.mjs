// Run with: node --test webui/tests/vane_stage3_evidence.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEvidenceBundle,
  formatEvidenceForWriter,
  STRICT_EXTRACTOR_PROMPT,
} from '../vane-src-ui/src/lib/agents/search/evidence.ts';

test('failed sources are excluded from evidence and citation numbering', () => {
  const { bundle, citedChunks } = buildEvidenceBundle(
    'Укажите дату документа и уровень доказательности.',
    [
      {
        content: 'Failed to fetch content',
        metadata: { url: 'https://example.org/old.pdf', title: 'Old', status: 'http_error', httpStatus: 404 },
      },
      {
        content: 'Class III Level A for primary prevention in low-to-moderate risk.',
        metadata: { url: 'https://example.org/guide.pdf', title: 'ESC 2021', page: 65, kind: 'full_text', status: 'ok' },
      },
      {
        content: '   ',
        metadata: { url: 'https://example.org/empty.pdf', title: 'Empty', status: 'ok' },
      },
    ],
    [{ url: 'https://example.org/timeout.pdf', status: 'timeout' }],
  );

  assert.equal(bundle.evidence.length, 1);
  assert.equal(citedChunks.length, 1);
  assert.equal(bundle.evidence[0].id, 1);
  assert.equal(bundle.evidence[0].page, 65);
  assert.equal(citedChunks[0].metadata.evidenceId, 1);
  assert.deepEqual(
    bundle.failed_sources.map((f) => [f.url, f.status, f.http ?? null]),
    [
      ['https://example.org/timeout.pdf', 'timeout', null],
      ['https://example.org/old.pdf', 'http_error', 404],
    ],
  );
  const xml = formatEvidenceForWriter(bundle);
  assert.match(xml, /<result index="1" kind="full_text" page="65"/);
  assert.match(xml, /<failed_sources note="Unreadable or failed sources\. DO NOT CITE/);
  assert.match(xml, /url="https:\/\/example\.org\/old\.pdf" status="http_error" http="404"/);
  assert.doesNotMatch(xml, /<result index="2"/);
});

test('different pages of the same URL stay separate evidence entries', () => {
  const { bundle, citedChunks } = buildEvidenceBundle('Аспирин', [
    {
      content: 'Page 65 table row III A',
      metadata: { url: 'https://eas-society.org/2021.pdf', title: 'ESC 2021', page: 65, kind: 'full_text', status: 'ok' },
    },
    {
      content: 'Page 82 older adults >70',
      metadata: { url: 'https://eas-society.org/2021.pdf', title: 'ESC 2021', page: 82, kind: 'extracted_fact', status: 'ok', excerpt: 'Page 82 older adults >70' },
    },
    {
      content: 'Extra detail from page 65',
      metadata: { url: 'https://eas-society.org/2021.pdf', title: 'ESC 2021', page: 65, kind: 'extracted_fact', status: 'ok', excerpt: 'Extra detail from page 65' },
    },
  ]);

  assert.equal(bundle.evidence.length, 2);
  assert.equal(citedChunks.length, 2);
  assert.equal(bundle.evidence[0].id, 1);
  assert.equal(bundle.evidence[0].page, 65);
  assert.equal(bundle.evidence[0].kind, 'extracted_fact');
  assert.match(bundle.evidence[0].content, /Extra detail from page 65/);
  assert.equal(bundle.evidence[1].id, 2);
  assert.equal(bundle.evidence[1].page, 82);
});

test('legacy chat chunks without status/kind/page remain compatible', () => {
  const { bundle } = buildEvidenceBundle('Legacy', [
    { content: 'Old snippet', metadata: { url: 'https://example.com', title: 'Example' } },
  ]);
  assert.equal(bundle.evidence.length, 1);
  assert.equal(bundle.evidence[0].kind, 'snippet');
  assert.equal(bundle.evidence[0].status, 'ok');
  assert.equal(bundle.evidence[0].page, undefined);
});

test('strict extractor prompt isolates original_query and forbids false hypotheses', () => {
  assert.match(STRICT_EXTRACTOR_PROMPT, /<original_query>/);
  assert.doesNotMatch(STRICT_EXTRACTOR_PROMPT, /<queries>/);
  assert.match(STRICT_EXTRACTOR_PROMPT, /NEVER invent facts/i);
  assert.match(STRICT_EXTRACTOR_PROMPT, /return an empty string/i);
});

test('a failed page cannot be cited via a snippet, even if the error arrives later', () => {
  const url='https://example.org/guide';
  const snippet={content:'Search preview',metadata:{url:url+'#top',kind:'snippet',status:'ok'}};
  const failure={content:'',metadata:{url,status:'http_error',httpStatus:503}};
  const other={content:'Original document',metadata:{url:url+'-2',kind:'full_text',status:'ok'}};
  for(const chunks of [[snippet,other,failure],[failure,other,snippet]]) {
    const {bundle,citedChunks}=buildEvidenceBundle('question',chunks);
    assert.deepEqual(citedChunks.map(c=>[c.metadata.evidenceId,c.metadata.url]),[[1,url+'-2']]);
    assert.deepEqual(bundle.failed_sources.map(f=>f.http),[503]);
    assert.doesNotMatch(formatEvidenceForWriter(bundle),/Search preview/);
  }
});

test('a successful retry keeps only the read text and clears the conflicting failure', () => {
  const url='https://example.org/guide';
  const snippet={content:'Stale preview',metadata:{url,kind:'snippet',status:'ok'}};
  const retry={content:'Current text',metadata:{url,kind:'extracted_fact',status:'ok',excerpt:'Current text'}};
  for(const chunks of [[snippet,retry],[retry,snippet]]) {
    const {bundle,citedChunks}=buildEvidenceBundle('question',chunks,[{url,status:'timeout'}]);
    assert.deepEqual(bundle.failed_sources,[]);
    assert.deepEqual(citedChunks.map(c=>c.content),['Current text']);
    assert.doesNotMatch(formatEvidenceForWriter(bundle),/Stale preview|<failed/);
  }
});
