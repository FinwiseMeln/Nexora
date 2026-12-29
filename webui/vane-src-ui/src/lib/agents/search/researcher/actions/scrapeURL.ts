import {budgetOf} from '../../budget';
import z from 'zod';
import { ResearchAction } from '../../types';
import { Chunk, ReadingResearchBlock } from '@/lib/types';
import Scraper from '@/lib/scraper';
import { splitText } from '@/lib/utils/splitText';
import { STRICT_EXTRACTOR_PROMPT, type FailedSource } from '../../evidence';

const extractorSchema = z.object({
  extracted_facts: z
    .string()
    .describe(
      'Factual evidence strictly supported by the source document that answers the original user query.',
    ),
});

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

    const results: Chunk[] = [];
    const failedSources: FailedSource[] = [];
    const originalQuery = additionalConfig.originalQuery || '';

    await Promise.all(
      params.urls.map(async (url) => {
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

          for (const unit of units) {
            const chunks = splitText(unit.text, 4000, 500);
            let accumulatedContent = '';
            let kind: 'full_text' | 'extracted_fact' = 'full_text';

            if (chunks.length > 1 && originalQuery) {
              try {
                await Promise.all(
                  chunks.map(async (chunk) => {
                    const pageMeta = unit.page !== undefined ? ` page="${unit.page}"` : '';
                    const run = () => additionalConfig.llm.generateObject<
                      typeof extractorSchema
                    >({
                      messages: [
                        { role: 'system', content: STRICT_EXTRACTOR_PROMPT },
                        {
                          role: 'user',
                          content: `<original_query>${originalQuery}</original_query>\n<document_meta url="${finalUrl}" title="${title}"${pageMeta} />\n<scraped_data>${chunk}</scraped_data>`,
                        },
                      ],
                      stage: 'extractor', schema: extractorSchema,
                    });
                    const extracted = await (budget ? budget.extract(run) : run());
                    const facts = (extracted.extracted_facts || '').trim();
                    if (facts) accumulatedContent += facts + '\n';
                  }),
                );
                kind = 'extracted_fact';
              } catch (err) {
                console.log('Error during extraction, falling back to full text', err);
                accumulatedContent = chunks[0];
              }
            } else {
              accumulatedContent = unit.text;
            }

            if (accumulatedContent.trim()) {
              results.push({
                content: accumulatedContent.trim(),
                metadata: {
                  url: finalUrl,
                  title,
                  ...(unit.page !== undefined ? { page: unit.page } : {}),
                  kind,
                  status: 'ok',
                  excerpt: unit.text.replace(/\s+/g, ' ').trim().slice(0, 400),
                },
              });
            }
          }
        } catch (error: any) {
          failedSources.push({
            url,
            status: 'parse_error',
            error: error?.message ?? String(error),
          });
        }
      }),
    );

    return {
      type: 'search_results',
      results,
      failedSources,
    };
  },
};

export default scrapeURLAction;
