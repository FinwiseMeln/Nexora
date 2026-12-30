import {budgetOf} from '../../budget';
import z from 'zod';
import { ResearchAction } from '../../types';
import { Chunk, ReadingResearchBlock } from '@/lib/types';
import Scraper from '@/lib/scraper';
import { extractQuotes } from '../quotes';
import type { FailedSource } from '../../evidence';

const schema = z.object({
  urls: z.array(z.string()).describe('A list of URLs to scrape content from.'),
});

const actionDescription = `
Use this tool to scrape and extract content from the provided URLs. This is useful when you the user has asked you to extract or summarize information from specific web pages. You can provide up to 3 URLs at a time. NEVER CALL THIS TOOL EXPLICITLY YOURSELF UNLESS INSTRUCTED TO DO SO BY THE USER.
You should only call this tool when the user has specifically requested information from certain web pages, never call this yourself to get extra information without user instruction.

For example, if the user says "Please summarize the content of https://example.com/article", you can call this tool with that URL to get the content and then provide the summary or "What does X mean according to https://example.com/page", you can call this tool with that URL to get the content and provide the explanation.
`;

const scrapeURLAction: ResearchAction<typeof schema> = {
  name: 'scrape_url',
  schema: schema,
  getToolDescription: () =>
    'Use this tool to scrape and extract content from the provided URLs. This is useful when you the user has asked you to extract or summarize information from specific web pages. You can provide up to 3 URLs at a time. NEVER CALL THIS TOOL EXPLICITLY YOURSELF UNLESS INSTRUCTED TO DO SO BY THE USER.',
  getDescription: () => actionDescription,
  enabled: (_) => true,
  execute: async (params, additionalConfig) => {
    params.urls = params.urls.slice(0, 3);

    const readingBlockId = crypto.randomUUID();
    let readingEmitted = false;

    const researchBlock = additionalConfig.session.getBlock(
      additionalConfig.researchBlockId,
    );

    const byDocument: Chunk[][] = [];
    const failedSources: FailedSource[] = [];
    const originalQuery = additionalConfig.originalQuery || '';

    await Promise.all(
      params.urls.map(async (url,index) => {
        const budget = budgetOf(additionalConfig.llm);
        if (budget?.documents.has(url)) return;
        budget?.documents.add(url);
        try {
          const scraped = await Scraper.scrape(url, {
            query: originalQuery || undefined,
            embedding: additionalConfig.embedding,
            mode: additionalConfig.mode,
            signal: additionalConfig.signal,
          });

          if (scraped.status !== 'ok') {
            failedSources.push({
              url: scraped.url || url,
              status: scraped.status,
              http: scraped.httpStatus,
              error: scraped.error,
            });
            return;
          }

          const finalUrl = scraped.url || url;
          const title = scraped.title || finalUrl;

          if (
            !readingEmitted &&
            researchBlock &&
            researchBlock.type === 'research'
          ) {
            readingEmitted = true;
            researchBlock.data.subSteps.push({
              id: readingBlockId,
              type: 'reading',
              reading: [
                {
                  content: '',
                  metadata: { url: finalUrl, title },
                },
              ],
            });

            additionalConfig.session.updateBlock(
              additionalConfig.researchBlockId,
              [
                {
                  op: 'replace',
                  path: '/data/subSteps',
                  value: researchBlock.data.subSteps,
                },
              ],
            );
          } else if (
            readingEmitted &&
            researchBlock &&
            researchBlock.type === 'research'
          ) {
            const subStepIndex = researchBlock.data.subSteps.findIndex(
              (step: any) => step.id === readingBlockId,
            );
            const subStep = researchBlock.data.subSteps[
              subStepIndex
            ] as ReadingResearchBlock;
            subStep.reading.push({
              content: '',
              metadata: { url: finalUrl, title },
            });

            additionalConfig.session.updateBlock(
              additionalConfig.researchBlockId,
              [
                {
                  op: 'replace',
                  path: '/data/subSteps',
                  value: researchBlock.data.subSteps,
                },
              ],
            );
          }

          const units: Array<{ page?: number; text: string }> =
            scraped.kind === 'pdf' && scraped.selectedPages?.length
              ? scraped.selectedPages.map((p) => ({ page: p.num, text: p.text }))
              : [{ text: scraped.content }];

          const extraction = await extractQuotes(units, finalUrl, title, originalQuery,
            [], additionalConfig.llm, true);
          byDocument[index] = extraction.results;
          if (extraction.failure) failedSources.push(extraction.failure);
        } catch {
          additionalConfig.signal?.throwIfAborted();
          failedSources.push({
            url,
            status: 'parse_error',
          });
        }
      }),
    );

    return {
      type: 'search_results',
      results:byDocument.flat(),
      failedSources,
    };
  },
};

export default scrapeURLAction;
