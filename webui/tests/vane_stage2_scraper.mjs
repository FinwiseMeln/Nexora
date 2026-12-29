// Run with: node --test webui/tests/vane_stage2_scraper.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractPdfPages,
  PdfSignatureDetector,
  rankPdfPages,
  stripRepeatingBoilerplate,
} from '../vane-src-ui/src/lib/scraper/pdf.ts';
import { isPrivateOrReservedIp, validateExternalUrl } from '../vane-src-ui/src/lib/scraper/urlSafety.ts';

test('PdfSignatureDetector handles split %PDF- signature across arbitrary chunks', () => {
  const det = new PdfSignatureDetector();
  assert.equal(det.push(new Uint8Array([0x20, 0x0a, 0x25])), 'undecided');
  assert.equal(det.push(new Uint8Array([0x50, 0x44])), 'undecided');
  assert.equal(det.push(new Uint8Array([0x46])), 'undecided');
  assert.equal(det.push(new Uint8Array([0x2d, 0x31, 0x2e, 0x37])), 'pdf');

  const html = new PdfSignatureDetector();
  assert.equal(html.push(new Uint8Array([0x3c, 0x21, 0x44, 0x4f, 0x43])), 'not_pdf');
});

test('SSRF validator blocks loopback, metadata, private, and DNS-resolved private IPs', async () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
  assert.equal(isPrivateOrReservedIp('172.16.5.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

  for (const bad of [
    'http://127.0.0.1:8080/search',
    'http://localhost:3000/api',
    'http://host.docker.internal:19431/',
    'http://169.254.169.254/latest/meta-data',
    'file:///etc/passwd',
    'https://user:pass@example.com/a',
  ]) {
    const res = await validateExternalUrl(bad);
    assert.equal(res.ok, false, `Expected blocked: ${bad}`);
  }

  const dnsBlocked = await validateExternalUrl('https://evil.example/doc', {
    lookupFn: async () => [{ address: '10.20.30.40', family: 4 }],
  });
  assert.equal(dnsBlocked.ok, false);
  assert.equal(dnsBlocked.reason, 'blocked_resolved_ip');

  const ok = await validateExternalUrl('https://eas-society.org/doc', {
    lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
  });
  assert.equal(ok.ok, true);
});

test('stripRepeatingBoilerplate removes edge headers while preserving sparse tables', () => {
  const pages = Array.from({ length: 6 }, (_, i) => ({
    num: i + 1,
    text:
      `European Heart Journal (2021) 42, 3227-3337\nESC Guidelines\n` +
      (i === 3 ? 'Table 12 Class III Level A aspirin' : `Body paragraph for page ${i + 1} with substantial clinical content.`) +
      `\nPage ${i + 1} of 6`,
    rawLength: 100,
    looksLikeTable: i === 3,
  }));
  const { pages: cleaned, removedLines } = stripRepeatingBoilerplate(pages);
  assert.ok(removedLines >= 10);
  assert.ok(cleaned[3].text.includes('Table 12 Class III Level A aspirin'));
  assert.ok(!cleaned[3].text.includes('ESC Guidelines'));
  assert.equal(cleaned[3].looksLikeTable, true);
});

test('extractPdfPages serializes 3 parallel parses and cancels aborted waiter', async () => {
  let concurrent = 0;
  let maxConcurrent = 0;
  const parseImpl = async () => {
    concurrent++;
    maxConcurrent = Math.max(maxConcurrent, concurrent);
    await new Promise((r) => setTimeout(r, 80));
    concurrent--;
    return { pages: [{ num: 1, text: 'Some PDF text content here with enough readable characters to represent a valid digital document page.' }], title: 'Test' };
  };

  const ac = new AbortController();
  const p1 = extractPdfPages(new Uint8Array([1]), { parseImpl });
  const p2 = extractPdfPages(new Uint8Array([1]), { parseImpl, signal: ac.signal });
  const p3 = extractPdfPages(new Uint8Array([1]), { parseImpl });
  setTimeout(() => ac.abort(), 15);
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(maxConcurrent, 1);
  assert.equal(r1.status, 'ok');
  assert.equal(r2.status, 'aborted');
  assert.equal(r3.status, 'ok');
});

test('extractPdfPages detects empty text and likely scan', async () => {
  const empty = await extractPdfPages(new Uint8Array([1]), {
    parseImpl: async () => ({ pages: [{ num: 1, text: '   ' }] }),
  });
  assert.equal(empty.status, 'empty_text');

  const scan = await extractPdfPages(new Uint8Array([1]), {
    parseImpl: async () => ({
      pages: Array.from({ length: 5 }, (_, i) => ({ num: i + 1, text: `${i + 1}` })),
    }),
  });
  assert.equal(scan.status, 'likely_scan');
});

test('rankPdfPages never drops trailing pages and falls back to bilingual keywords', async () => {
  const pages = Array.from({ length: 110 }, (_, i) => ({
    num: i + 1,
    text: i === 64
      ? 'Recommendations for antiplatelet therapy: Aspirin is not recommended for primary prevention in low-to-moderate risk. Class III Level A.'
      : i === 81
        ? 'Aspirin in primary prevention of CVD in older individuals >70 years: Table summary, risk of bleeding.'
        : `General background section ${i + 1}.`,
    rawLength: 100,
    looksLikeTable: i === 64 || i === 81,
  }));
  const ruQuery =
    'Рекомендуется ли аспирин для первичной профилактики сердечно-сосудистых заболеваний у людей старше 70 лет? Укажите уровень доказательности и дату гайдлайна';
  const res = await rankPdfPages(pages, ruQuery, {
    embedding: {
      embedText: async () => { throw new Error('embeddings down'); },
    },
    topK: 2,
    candidateLimit: 12,
  });
  assert.equal(res.method, 'keyword');
  const top12Nums = res.rankedCandidates.map((p) => p.num);
  assert.ok(top12Nums.includes(65), `Expected 65 in ${top12Nums}`);
  assert.ok(top12Nums.includes(82), `Expected 82 in ${top12Nums}`);
  assert.ok(res.rankedCandidates.slice(0, 2).some((p) => p.num === 65 || p.num === 82));
  const tight = await rankPdfPages(pages,ruQuery,{topK:2,maxTotalChars:150});
  assert.equal(tight.selected[0].num,tight.rankedCandidates[0].num);
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(rankPdfPages(pages,ruQuery,{signal:controller.signal}),{name:'AbortError'});
});
