import z from 'zod';
import type { ResearchAction } from '../../../types';
import type { ResearchBlock } from '@/lib/types';
import { executeSearch } from './baseSearch';

const actionSchema = z.object({
  type: z.literal('web_search'),
  queries: z
    .array(z.string())
    .describe('An array of search queries to perform web searches for.'),
});

const searchDescription =
  'Search the web with up to three distinct, focused queries per call. Use only as many as needed to fill evidence gaps.';

const webSearchAction: ResearchAction<typeof actionSchema> = {
  name: 'web_search',
  schema: actionSchema,
  getToolDescription: () => searchDescription,
  getDescription: ({ mode }) => `${searchDescription}
${mode === 'speed' ? 'Use a single web_search call.' : 'Follow up only on missing evidence or conflicting primary sources.'}
For clinical guidelines without a specified year or edition, the first web_search must include a short neutral English query to find the latest applicable edition in the issuing society's catalog.
Use this pattern with actual terms from the question and the official English topic name, omitting unknown fields.
[society acronym if known] [guideline topic] guideline [intervention] [exact age boundary if given] ${new Date().getUTCFullYear()}.
Use the current year only for discovery. Verify the actual publication year. For a requested year or edition, use that instead. Preserve the requested jurisdiction, issuer and comparison. Do not guess the outcome, class or evidence grade in a query.`,
  enabled: (config) =>
    config.sources.includes('web') &&
    config.classification.classification.skipSearch === false,
  execute: async (input, additionalConfig) => {
    input.queries = (
      Array.isArray(input.queries) ? input.queries : [input.queries]
    ).slice(0, 3);

    const researchBlock = additionalConfig.session.getBlock(
      additionalConfig.researchBlockId,
    ) as ResearchBlock | undefined;

    if (!researchBlock) throw new Error('Failed to retrieve research block');

    const outcome = await executeSearch({
      llm: additionalConfig.llm,
      embedding: additionalConfig.embedding,
      mode: additionalConfig.mode,
      queries: input.queries,
      researchBlock: researchBlock,
      session: additionalConfig.session,
      originalQuery: additionalConfig.originalQuery,
      signal: additionalConfig.signal,
    });

    return {
      type: 'search_results',
      results: outcome.results,
      failedSources: outcome.failedSources,
    };
  },
};

export default webSearchAction;
