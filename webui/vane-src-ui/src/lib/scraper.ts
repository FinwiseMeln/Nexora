import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { Mutex } from 'async-mutex';
import { createHash } from 'node:crypto';
import type BaseEmbedding from './models/base/embedding';
import {
  DEFAULT_MAX_PDF_BYTES,
  extractPdfPages,
  looksLikePdfMimeOrPath,
  PdfSignatureDetector,
  rankPdfPages,
  type RankedPdfPage,
} from './scraper/pdf';
import { validateExternalUrl } from './scraper/urlSafety';
import { directoryEntries, type Entry } from './agents/search/researcher/editions';

export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 20_000;
export const DEFAULT_MAX_HTML_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MIN_HTML_TEXT_CHARS = 250;
export const MAX_REDIRECTS = 5;

export type ScrapeStatus =
  | 'ok'
  | 'http_error'
  | 'timeout'
  | 'size_limit'
  | 'blocked_url'
  | 'empty_text'
  | 'likely_scan'
  | 'parse_error'
  | 'aborted'
  | 'queue_full';

export interface ScrapeOptions {
  guidelineDirectory?: boolean;
  signal?: AbortSignal;
  query?: string;
  embedding?: BaseEmbedding<any>;
  mode?: 'speed' | 'balanced' | 'quality';
  maxPdfBytes?: number;
  maxHtmlBytes?: number;
  downloadTimeoutMs?: number;
  allowPrivateForTest?: boolean;
  fetchImpl?: typeof fetch;
  disablePlaywrightFallback?: boolean;
}

export interface ScrapeResult {
  entries?: Entry[];
  arxivDateline?: string;
  status: ScrapeStatus;
  kind: 'html' | 'pdf' | 'unknown';
  url: string;
  title: string;
  content: string;
  httpStatus?: number;
  selectedPages?: RankedPdfPage[];
  pageCount?: number;
  warnings?: string[];
  error?: string;
}

// Quality shares one research signal across actions in a question. Never share
// documents across questions. Store selected pages only, not raw PDF buffers.
const requests = new WeakMap<AbortSignal,Map<string,Promise<ScrapeResult>>>();
const pdfWork = new Mutex();
function pdfMetric(stage:string) {
  if (process.env.VANE_EVIDENCE_TRACE==='1')
    console.info('vane_memory '+JSON.stringify({stage,rss:process.memoryUsage.rss()}));
}

function pageBudgetForMode(mode?: 'speed' | 'balanced' | 'quality'): number {
  if (mode === 'speed') return 2;
  if (mode === 'quality') return 10;
  return 4;
}

function concatChunks(chunks: Uint8Array[], totalBytes: number): Uint8Array {
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function fetchWithValidatedRedirects(
  startUrl: string,
  options: ScrapeOptions,
  timeoutSignal: AbortSignal,
): Promise<
  | { ok: true; response: Response; finalUrl: string }
  | { ok: false; result: ScrapeResult }
> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  let currentUrl = startUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const check = await validateExternalUrl(currentUrl, {
      allowPrivateForTest: options.allowPrivateForTest,
    });
    if (!check.ok) {
      return {
        ok: false,
        result: {
          status: 'blocked_url',
          kind: 'unknown',
          url: currentUrl,
          title: '',
          content: '',
          error: check.reason,
        },
      };
    }

    let response: Response;
    try {
      response = await fetchFn(check.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: timeoutSignal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
          Accept: 'text/html,application/pdf,application/xhtml+xml;q=0.9,*/*;q=0.8',
        },
      });
    } catch (err: any) {
      const abortedByCaller = options.signal?.aborted;
      const isTimeout = err?.name === 'TimeoutError' || (timeoutSignal.aborted && !abortedByCaller);
      return {
        ok: false,
        result: {
          status: abortedByCaller ? 'aborted' : isTimeout ? 'timeout' : 'http_error',
          kind: 'unknown',
          url: currentUrl,
          title: '',
          content: '',
          error: abortedByCaller ? 'aborted' : isTimeout ? 'download_timeout' : err?.message ?? 'fetch_error',
        },
      };
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => undefined);
      if (!location) {
        return {
          ok: false,
          result: {
            status: 'http_error',
            kind: 'unknown',
            url: currentUrl,
            title: '',
            content: '',
            httpStatus: response.status,
            error: 'redirect_without_location',
          },
        };
      }
      if (hop === MAX_REDIRECTS) {
        return {
          ok: false,
          result: {
            status: 'http_error',
            kind: 'unknown',
            url: currentUrl,
            title: '',
            content: '',
            httpStatus: response.status,
            error: 'too_many_redirects',
          },
        };
      }
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        return {
          ok: false,
          result: {
            status: 'blocked_url',
            kind: 'unknown',
            url: currentUrl,
            title: '',
            content: '',
            error: 'invalid_redirect_url',
          },
        };
      }
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return {
        ok: false,
        result: {
          status: 'http_error',
          kind: 'unknown',
          url: currentUrl,
          title: '',
          content: '',
          httpStatus: response.status,
          error: `http_${response.status}`,
        },
      };
    }

    return { ok: true, response, finalUrl: currentUrl };
  }

  return {
    ok: false,
    result: {
      status: 'http_error',
      kind: 'unknown',
      url: currentUrl,
      title: '',
      content: '',
      error: 'too_many_redirects',
    },
  };
}

class Scraper {
  private static browser: any | undefined;
  private static IDLE_KILL_TIMEOUT = 30000;
  private static NAVIGATION_TIMEOUT = 20000;
  private static idleTimeout: NodeJS.Timeout | undefined;
  private static browserMutex = new Mutex();
  private static userCount = 0;

  private static async initBrowser() {
    await this.browserMutex.runExclusive(async () => {
      if (!this.browser) {
        const { chromium } = await import('playwright');
        this.browser = await chromium.launch({
          headless: true,
          channel: 'chromium-headless-shell',
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--disable-blink-features=AutomationControlled',
          ],
        });
      }
      if (this.idleTimeout) clearTimeout(this.idleTimeout);
    });
  }

  private static scheduleIdleKill() {
    if (this.idleTimeout) clearTimeout(this.idleTimeout);
    this.idleTimeout = setTimeout(async () => {
      await this.browserMutex.runExclusive(async () => {
        if (this.browser && this.userCount === 0) {
          await this.browser.close();
          this.browser = undefined;
        }
      });
    }, this.IDLE_KILL_TIMEOUT);
  }

  private static parseHtml(html: string, url: string): { title: string; text: string; arxivDateline?: string } {
    const dom = new JSDOM(html, { url });
    if (/^https:\/\/(?:www\.)?guidelinecentral\.com\/guideline\/\d+\/?(?:\?|$)/.test(url)) {
      // Readability strips numbered recommendations from this site's tables.
      const doc = dom.window.document;
      doc.querySelectorAll('script,style,noscript,nav,footer,header,[hidden]').forEach(el=>el.remove());
      const result = {title:doc.title, text:doc.body.textContent?.trim() || ''};
      dom.window.close();
      return result;
    }
    // Readability can discard the submission history above the abstract.
    const record = url.startsWith('https://arxiv.org/abs/') ? dom.window.document : undefined;
    const arxivDateline = record?.querySelector('.dateline')?.textContent?.trim();
    const paperTitle = record?.querySelector('meta[name="citation_title"]')?.getAttribute('content')?.trim();
    const parsed = new Readability(dom.window.document).parse();
    const title = paperTitle || parsed?.title?.trim() || dom.window.document.title?.trim() || '';
    const text = parsed?.textContent?.trim() || '';
    dom.window.close();
    return { title, text, arxivDateline };
  }

  private static async scrapeWithPlaywright(
    url: string,
    signal?: AbortSignal,
  ): Promise<ScrapeResult> {
    if (signal?.aborted) {
      return { status: 'aborted', kind: 'html', url, title: '', content: '', error: 'aborted' };
    }
    await this.initBrowser();
    if (!this.browser) {
      return { status: 'parse_error', kind: 'html', url, title: '', content: '', error: 'browser_unavailable' };
    }

    const context = await this.browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
    });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });

    const page = await context.newPage();
    this.userCount++;

    const onAbort = () => {
      void page.close().catch(() => undefined);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const response = await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: this.NAVIGATION_TIMEOUT,
      });
      await page.waitForLoadState('load', { timeout: 5000 }).catch(() => undefined);
      await page.waitForTimeout(500);

      const html = await page.content();
      const { title: readabilityTitle, text } = this.parseHtml(html, url);
      const title = (await page.title().catch(() => '')) || readabilityTitle || '';

      if (!text) {
        return {
          status: 'empty_text',
          kind: 'html',
          url,
          title,
          content: '',
          httpStatus: response?.status(),
        };
      }

      return {
        status: 'ok',
        kind: 'html',
        url,
        title,
        content: `# ${title || 'No title'} - ${url}\n${text}`,
        httpStatus: response?.status(),
      };
    } catch (err: any) {
      return {
        status: signal?.aborted ? 'aborted' : 'parse_error',
        kind: 'html',
        url,
        title: '',
        content: '',
        error: signal?.aborted ? 'aborted' : err?.message ?? 'playwright_error',
      };
    } finally {
      signal?.removeEventListener('abort', onAbort);
      this.userCount--;
      await context.close().catch(() => undefined);
      if (this.userCount === 0) {
        this.scheduleIdleKill();
      }
    }
  }

  static async scrape(url: string, options: ScrapeOptions = {}): Promise<ScrapeResult> {
    const {signal}=options;
    if (!signal || options.mode!=='quality' || signal.aborted) return this.read(url,options);
    let cache=requests.get(signal);
    if (!cache) {cache=new Map();requests.set(signal,cache);}
    const scope=JSON.stringify([options.query,options.maxPdfBytes,options.maxHtmlBytes,options.allowPrivateForTest]);
    const k=scope+'url:'+url.split('#')[0];
    const prior=cache.get(k);
    if (prior) return prior;
    const work=this.read(url,options,cache,scope);
    cache.set(k,work);
    try {
      const r=await work;
      if (r.kind!=='pdf'||r.status!=='ok') cache.delete(k);
      return r;
    } catch(e) {cache.delete(k);throw e;}
  }

  private static async read(url:string, options:ScrapeOptions, cache?:Map<string,Promise<ScrapeResult>>,scope=''):Promise<ScrapeResult> {
    if (options.signal?.aborted) {
      return { status: 'aborted', kind: 'unknown', url, title: '', content: '', error: 'aborted' };
    }

    const maxPdfBytes = options.maxPdfBytes ?? DEFAULT_MAX_PDF_BYTES;
    const maxHtmlBytes = options.maxHtmlBytes ?? DEFAULT_MAX_HTML_BYTES;
    const timeoutMs = options.downloadTimeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;

    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
    const combinedSignal = options.signal
      ? AbortSignal.any([options.signal, timeoutController.signal])
      : timeoutController.signal;

    try {
      const downloadStart = performance.now();
      const fetched = await fetchWithValidatedRedirects(url, options, combinedSignal);
      if (!fetched.ok) {
        return fetched.result;
      }

      const { response, finalUrl } = fetched;
      const contentType = response.headers.get('content-type') ?? '';
      const contentLengthHeader = response.headers.get('content-length');
      const declaredLength = contentLengthHeader ? Number(contentLengthHeader) : NaN;
      const likelyPdf = looksLikePdfMimeOrPath(contentType, finalUrl);

      if (Number.isFinite(declaredLength) && declaredLength > (likelyPdf ? maxPdfBytes : maxHtmlBytes)) {
        await response.body?.cancel().catch(() => undefined);
        return {
          status: 'size_limit',
          kind: likelyPdf ? 'pdf' : 'html',
          url: finalUrl,
          title: '',
          content: '',
          httpStatus: response.status,
          error: `declared_size_exceeded:${declaredLength}`,
        };
      }

      if (!response.body) {
        return {
          status: 'empty_text',
          kind: likelyPdf ? 'pdf' : 'html',
          url: finalUrl,
          title: '',
          content: '',
          httpStatus: response.status,
        };
      }

      const reader = response.body.getReader();
      const detector = new PdfSignatureDetector();
      let sigState: 'pdf' | 'not_pdf' | 'undecided' = 'undecided';
      const chunks: Uint8Array[] = [];
      let receivedBytes = 0;

      try {
        for (;;) {
          if (combinedSignal.aborted) {
            await reader.cancel().catch(() => undefined);
            const byCaller = options.signal?.aborted;
            return {
              status: byCaller ? 'aborted' : 'timeout',
              kind: sigState === 'pdf' ? 'pdf' : likelyPdf ? 'pdf' : 'html',
              url: finalUrl,
              title: '',
              content: '',
              error: byCaller ? 'aborted' : 'download_timeout',
            };
          }

          const { value, done } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          if (sigState === 'undecided') {
            sigState = detector.push(value);
          }

          const limit = sigState === 'pdf' || likelyPdf ? maxPdfBytes : maxHtmlBytes;
          receivedBytes += value.byteLength;
          if (receivedBytes > limit) {
            await reader.cancel().catch(() => undefined);
            return {
              status: 'size_limit',
              kind: sigState === 'pdf' || likelyPdf ? 'pdf' : 'html',
              url: finalUrl,
              title: '',
              content: '',
              httpStatus: response.status,
              error: `stream_size_exceeded:${receivedBytes}`,
            };
          }
          chunks.push(value);
        }
      } catch (err: any) {
        await reader.cancel().catch(() => undefined);
        const byCaller = options.signal?.aborted;
        const isTimeout = err?.name === 'TimeoutError' || (timeoutController.signal.aborted && !byCaller);
        return {
          status: byCaller ? 'aborted' : isTimeout ? 'timeout' : 'http_error',
          kind: sigState === 'pdf' ? 'pdf' : 'unknown',
          url: finalUrl,
          title: '',
          content: '',
          error: byCaller ? 'aborted' : isTimeout ? 'download_timeout' : err?.message ?? 'stream_error',
        };
      } finally {
        reader.releaseLock();
      }

      let raw = concatChunks(chunks, receivedBytes);
      chunks.length=0;

      if (sigState === 'pdf') {
        clearTimeout(timer);
        pdfMetric('downloaded');
        const downloadEnd=performance.now();
        const id=cache ? scope+'sha256:'+createHash('sha256').update(raw).digest('hex') : '';
        const previous=cache?.get(id);
        if (previous) {
          raw=new Uint8Array(0);
          pdfMetric('hash_hit');
          return previous;
        }
        const processPdf=async ():Promise<ScrapeResult>=>{
          options.signal?.throwIfAborted();
          pdfMetric('parse');
          const parseStart = performance.now();
          const extracted = await extractPdfPages(raw, {
            signal: options.signal,
            fallbackTitle: finalUrl.split('/').pop() || finalUrl,
          });
          raw=new Uint8Array(0);
          pdfMetric('parsed');
          if (extracted.status !== 'ok' && extracted.status !== 'likely_scan') {
            return {
              status: extracted.status,
              kind: 'pdf',
              url: finalUrl,
              title: extracted.title,
              content: '',
              httpStatus: response.status,
              pageCount: extracted.pageCount,
              warnings: extracted.warnings,
              error: extracted.error,
            };
          }

          const topK = pageBudgetForMode(options.mode);
          let selectedPages: RankedPdfPage[];
          if (options.query) {
            const rankStart = performance.now();
            options.signal?.throwIfAborted();
            const ranked = await rankPdfPages(extracted.pages, options.query, {
              embedding: options.embedding,
              signal:options.signal,
              topK,
              candidateLimit: 12,
              includeNeighbors: true,
            });
            selectedPages = ranked.selected;
            pdfMetric('ranked');
            console.info('vane_pdf_ms', JSON.stringify({download:downloadEnd-downloadStart,waitAndHash:parseStart-downloadEnd,parse:rankStart-parseStart,rank:performance.now()-rankStart}));
          } else {
            selectedPages = extracted.pages.slice(0, topK).map((p) => ({
              num: p.num,
              text: p.text,
              score: 1,
              method: 'keyword' as const,
            }));
          }

          extracted.pages.length=0;
          const body = selectedPages
            .map((p) => `## Page ${p.num}\n${p.text}`)
            .join('\n\n');

          return {
            status: extracted.status,
            kind: 'pdf',
            url: finalUrl,
            title: extracted.title || finalUrl,
            content: body,
            httpStatus: response.status,
            pageCount: extracted.pageCount,
            selectedPages,
            warnings: extracted.warnings,
          };
        };
        if (!cache) return processPdf();
        const work=pdfWork.runExclusive(processPdf);
        cache.set(id,work);
        try {
          const r=await work;
          if (r.status!=='ok') cache.delete(id);
          return r;
        } catch(e) {cache.delete(id);throw e;}
      }

      // If caller expected PDF (e.g. .pdf or application/pdf MIME) but got HTML/other bytes,
      // treat it honestly as HTML or parse_error rather than passing garbage to pdf-parse.
      const decoded = new TextDecoder('utf-8', { fatal: false }).decode(raw);
      if (contentType.toLowerCase().includes('application/pdf') && sigState === 'not_pdf') {
        const { title, text } = this.parseHtml(decoded, finalUrl);
        return {
          status: 'parse_error',
          kind: 'pdf',
          url: finalUrl,
          title,
          content: '',
          httpStatus: response.status,
          warnings: text ? ['html_returned_for_pdf_mime'] : ['invalid_pdf_signature'],
          error: 'invalid_pdf_signature',
        };
      }

      if (options.guidelineDirectory && /^https:\/\/www\.guidelinecentral\.com\/guidelines\/(?:specialty\/)?[a-z-]+\/?$/.test(finalUrl)) {
        const dom = new JSDOM(decoded);
        try {
          const data = dom.window.document.querySelector('#gc[data-page]')?.getAttribute('data-page');
          const entries = directoryEntries(data && JSON.parse(data)?.props?.results?.data);
          return {kind:'html',status:entries.length?'ok':'empty_text',url:finalUrl,title:'',content:'',entries};
        } catch {
          return {kind:'html',status:'parse_error',url:finalUrl,title:'',content:''};
        } finally { dom.window.close(); }
      }
      const { title, text, arxivDateline } = this.parseHtml(decoded, finalUrl);
      if (text.length >= DEFAULT_MIN_HTML_TEXT_CHARS || arxivDateline) {
        return {
          status: 'ok',
          kind: 'html',
          url: finalUrl,
          title,
          ...(arxivDateline ? { arxivDateline } : {}),
          content: [`# ${title || 'No title'} - ${finalUrl}`, arxivDateline, text].filter(Boolean).join('\n'),
          httpStatus: response.status,
        };
      }

      if (options.disablePlaywrightFallback) {
        return {
          status: text.length > 0 ? 'ok' : 'empty_text',
          kind: 'html',
          url: finalUrl,
          title,
          content: text ? `# ${title || 'No title'} - ${finalUrl}\n${text}` : '',
          httpStatus: response.status,
        };
      }

      clearTimeout(timer);
      return await this.scrapeWithPlaywright(finalUrl, options.signal);
    } finally {
      clearTimeout(timer);
    }
  }
}

export default Scraper;
