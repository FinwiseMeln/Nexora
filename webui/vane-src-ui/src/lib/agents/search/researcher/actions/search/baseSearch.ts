import { budgetOf } from '../../../budget';
import BaseEmbedding from '@/lib/models/base/embedding';
import BaseLLM from '@/lib/models/base/llm';
import { searchSearxng, SearxngSearchOptions } from '@/lib/searxng';
import SessionManager from '@/lib/session';
import { Chunk, ResearchBlock, SearchResultsResearchBlock } from '@/lib/types';
import { SearchAgentConfig } from '../../../types';
import computeSimilarity from '@/lib/utils/computeSimilarity';
import z from 'zod';
import {choose, guidelineQuery, key, trace} from '../../evidence';
import {orphanRating, selectPassages} from '../../passages';
import Scraper from '@/lib/scraper';
import { splitText } from '@/lib/utils/splitText';
import {
  STRICT_EXTRACTOR_PROMPT,
  type FailedSource,
} from '../../../evidence';

export const executeSearch = async (input: {
  queries: string[];
  mode: SearchAgentConfig['mode'];
  searchConfig?: SearxngSearchOptions;
  researchBlock: ResearchBlock;
  session: InstanceType<typeof SessionManager>;
  llm: BaseLLM<any>;
  embedding: BaseEmbedding<any>;
  originalQuery?: string;
  signal?: AbortSignal;
}): Promise<{ results: Chunk[]; failedSources: FailedSource[] }> => {
  const budget = budgetOf(input.llm);
  if (budget) {
    input.queries = input.queries.filter(q => budget.unique(q,JSON.stringify(input.searchConfig || {})));
  }
  if (!input.queries.length) return {results:[], failedSources:[]};
  const researchBlock = input.researchBlock;

  researchBlock.data.subSteps.push({
    id: crypto.randomUUID(),
    type: 'searching',
    searching: input.queries,
  });

  input.session.updateBlock(researchBlock.id, [
    {
      op: 'replace',
      path: '/data/subSteps',
      value: researchBlock.data.subSteps,
    },
  ]);

  if (input.mode === 'speed' || input.mode === 'balanced') {
    const searchResultsBlockId = crypto.randomUUID();
    let searchResultsEmitted = false;

    const results: Chunk[] = [];

    const search = async (q: string) => {
      const res = await searchSearxng(q, {
        ...(input.searchConfig ? input.searchConfig : {}),
      });

      let resultChunks: Chunk[] = [];

      try {
        const queryEmbedding = (await input.embedding.embedText([q]))[0];

        resultChunks = (
          await Promise.all(
            res.results.map(async (r) => {
              const content = r.content || r.title;
              const chunkEmbedding = (
                await input.embedding.embedText([content])
              )[0];

              return {
                content,
                metadata: {
                  title: r.title,
                  url: r.url,
                  kind: 'snippet',
                  status: 'ok',
                  similarity: computeSimilarity(queryEmbedding, chunkEmbedding),
                  embedding: chunkEmbedding,
                },
              };
            }),
          )
        ).filter((c) => c.metadata.similarity > 0.5);
      } catch (err) {
        resultChunks = res.results.map((r) => {
          const content = r.content || r.title;

          return {
            content,
            metadata: {
              title: r.title,
              url: r.url,
              kind: 'snippet',
              status: 'ok',
              similarity: 1,
              embedding: [],
            },
          };
        });
      } finally {
        results.push(...resultChunks);
      }

      if (!searchResultsEmitted) {
        searchResultsEmitted = true;

        researchBlock.data.subSteps.push({
          id: searchResultsBlockId,
          type: 'search_results',
          reading: resultChunks,
        });

        input.session.updateBlock(researchBlock.id, [
          {
            op: 'replace',
            path: '/data/subSteps',
            value: researchBlock.data.subSteps,
          },
        ]);
      } else if (searchResultsEmitted) {
        const subStepIndex = researchBlock.data.subSteps.findIndex(
          (step) => step.id === searchResultsBlockId,
        );

        const subStep = researchBlock.data.subSteps[
          subStepIndex
        ] as SearchResultsResearchBlock;

        subStep.reading.push(...resultChunks);

        input.session.updateBlock(researchBlock.id, [
          {
            op: 'replace',
            path: '/data/subSteps',
            value: researchBlock.data.subSteps,
          },
        ]);
      }
    };

    await Promise.all(input.queries.map(search));


    results.sort((a, b) => b.metadata.similarity - a.metadata.similarity);

    const uniqueSearchResultIndices: Set<number> = new Set();

    for (let i = 0; i < results.length; i++) {
      let isDuplicate = false;

      for (const indice of uniqueSearchResultIndices.keys()) {
        if (
          results[i].metadata.embedding.length === 0 ||
          results[indice].metadata.embedding.length === 0
        )
          continue;

        const similarity = computeSimilarity(
          results[i].metadata.embedding,
          results[indice].metadata.embedding,
        );

        if (similarity > 0.75) {
          isDuplicate = true;
          break;
        }
      }

      if (!isDuplicate) {
        uniqueSearchResultIndices.add(i);
      }
    }

    const uniqueSearchResults = Array.from(uniqueSearchResultIndices.keys())
      .map((i) => {
        const uniqueResult = results[i];

        delete uniqueResult.metadata.embedding;
        delete uniqueResult.metadata.similarity;

        return uniqueResult;
      })
      .slice(0, 20);

    return { results: uniqueSearchResults, failedSources: [] };
  } else if (input.mode === 'quality') {
    const searchResultsBlockId = crypto.randomUUID();
    let searchResultsEmitted = false;

    const searchResults: Chunk[] = [];

    const search = async (q: string) => {
      const res = await searchSearxng(q, {
        ...(input.searchConfig ? input.searchConfig : {}),
      });

      let resultChunks: Chunk[] = [];

      resultChunks = res.results.map((r) => {
        const content = r.content || r.title;

        return {
          content,
          metadata: {
            title: r.title,
            url: r.url,
            kind: 'snippet',
            status: 'ok',
            similarity: 1,
            embedding: [],
          },
        };
      });

      searchResults.push(...resultChunks);

      if (!searchResultsEmitted) {
        searchResultsEmitted = true;

        researchBlock.data.subSteps.push({
          id: searchResultsBlockId,
          type: 'search_results',
          reading: resultChunks,
        });

        input.session.updateBlock(researchBlock.id, [
          {
            op: 'replace',
            path: '/data/subSteps',
            value: researchBlock.data.subSteps,
          },
        ]);
      } else if (searchResultsEmitted) {
        const subStepIndex = researchBlock.data.subSteps.findIndex(
          (step) => step.id === searchResultsBlockId,
        );

        const subStep = researchBlock.data.subSteps[
          subStepIndex
        ] as SearchResultsResearchBlock;

        subStep.reading.push(...resultChunks);

        input.session.updateBlock(researchBlock.id, [
          {
            op: 'replace',
            path: '/data/subSteps',
            value: researchBlock.data.subSteps,
          },
        ]);
      }
    };

    await Promise.all(input.queries.map(search));

    const seen = budget?.documents ?? new Set<string>();
    for (const step of researchBlock.data.subSteps)
      if (step.type === 'reading') for (const c of step.reading) seen.add(key(c.metadata.url));
    const distinct = new Set<string>();
    const candidates = searchResults.filter(r=>{
      const url = key(r.metadata.url);
      if (!url || distinct.has(url) || seen.has(url)) {
        trace('duplicate_or_invalid',url);
        return false;
      }
      distinct.add(url);
      return true;
    });
    const pickerPrompt = `
      Assistant is an AI search result picker. Assistant's task is to pick 2-3 of the most relevant search results based off the query which can be then scraped for information to answer the query.
      Assistant will be shared with the search results retrieved from a search engine along with the queries used to retrieve those results. Assistant will then pick maxiumum 3 of the most relevant search results based on the queries and the content of the search results. Assistant should only pick search results that are relevant to the query and can help in answering the question.

      ## Things to taken into consideration when picking the search results:
      1. Relevance to the query: The search results should be relevant to the query provided. Irrelevant results should be ignored.
      2. Content quality: The content of the search results should be of high quality and provide valuable information that can help in answering the question.
      3. Favour known and reputable sources: If there are search results from known and reputable sources that are relevant to the query, those should be prioritized.
      4. Diversity: If there are multiple search results that are relevant and of high quality, try to pick results that provide diverse perspectives or information to get a well-rounded understanding of the topic.
      5. Avoid picking search results that are too similar to each other in terms of content to maximize the amount of information gathered.
      6. Maximum 3 results: Assistant should pick a maximum of 3 search results. If there are more than 3 relevant and high-quality search results, pick the top 3 based on the above criteria. If the queries are very specific and there are only 1 or 2 relevant search results, it's okay to pick only those 1 or 2 results.
      7. Try to pick only one high quality result unless there are diverse perspective in multiple results then you can pick a maximum of 3.
      8. Analyze the title, the snippet and the URL to determine the relevant to query, quality of the content that might be present inside and the reputation of the source before picking the search result.

      ## Output format
      Assistant should output an array of indices corresponding to the search results that were picked based on the above criteria. The indices should be based on the order of the search results provided to Assistant. For example, if Assistant picks the 1st, 3rd, and 5th search results, Assistant should output [0, 2, 4].

      <example_output>
      {
       "picked_indices": [0,2,4]
      }
      </example_output>
      `;

    const pickerSchema = z.object({
      picked_indices: z
        .array(z.number())
        .describe(
          'The array of the picked indices to be scraped for answering',
        ),
    });

    if (!candidates.length || budget?.exhausted) return {results:[],failedSources:[]};
    const pickerResponse = await input.llm.generateObject<typeof pickerSchema>({
      stage:'picker', schema: pickerSchema,
      messages: [
        {
          role: 'system',
          content: pickerPrompt + ' Prefer the exact primary publication and official recommendations over summaries. For requested dates seek bibliographic records of the same edition.',
        },
        {
          role: 'user',
          content: JSON.stringify({queries:input.queries, search_results:candidates.map((r,index)=>({
            index,url:r.metadata.url,title:r.metadata.title?.slice(0,160),snippet:r.content?.slice(0,180)
          }))}),
        },
      ],
    }).catch(err => {
      if (budget?.exhausted) return {picked_indices: []};
      throw err;
    });
    const filteredResults = choose(candidates, pickerResponse.picked_indices, seen,
      guidelineQuery(input.originalQuery || input.queries.join(' ')));

    if (filteredResults.length > 0) {
      researchBlock.data.subSteps.push({
        id: crypto.randomUUID(),
        type: 'reading',
        reading: filteredResults,
      });

      input.session.updateBlock(researchBlock.id, [
        {
          path: '/data/subSteps',
          op: 'replace',
          value: researchBlock.data.subSteps,
        },
      ]);
    }

    const extractedFacts: Chunk[] = [];
    const failedSources: FailedSource[] = [];
    const originalQuery = input.originalQuery || input.queries[0] || '';

    const extractorSchema = z.object({items:z.array(z.object({id:z.number(), quote:z.string(), fact:z.string()}))});
    await Promise.all(
      filteredResults.map(async (result) => {
        let accepted = 0;
        let reason = 'no_matching_quote';
        try {
          const scrapedData = await Scraper.scrape(result.metadata.url, {
            query: originalQuery,
            embedding: input.embedding,
            mode: input.mode,
            signal: input.signal,
          }).catch((err) => {
            console.log('Error scraping data from', result.metadata.url, err);
            return null;
          });

          if (!scrapedData) {
            reason = 'scrape_exception';
            failedSources.push({
              url: result.metadata.url,
              status: 'parse_error',
              error: 'scrape_exception',
            });
            return;
          }

          if (scrapedData.status !== 'ok') {
            reason = scrapedData.status + '-' + (scrapedData.httpStatus || '');
            failedSources.push({
              url: scrapedData.url || result.metadata.url,
              status: scrapedData.status,
              http: scrapedData.httpStatus,
              error: scrapedData.error,
            });
            return;
          }

          const sourceUrl = scrapedData.url || result.metadata.url;
          const sourceTitle = scrapedData.title || result.metadata.title || sourceUrl;

          // Keep page-level provenance when reading PDFs so citations point to exact pages.
          const units: Array<{ page?: number; text: string }> =
            scrapedData.kind === 'pdf' && scrapedData.selectedPages?.length
              ? scrapedData.selectedPages.map((p) => ({ page: p.num, text: p.text }))
              : [{ text: scrapedData.content }];

          const pieces = units.flatMap(unit =>
            splitText(unit.text, 720, 60).map(text => ({text, page: unit.page})));
          const batch = selectPassages(pieces, originalQuery, input.queries);
          if (process.env.VANE_EVIDENCE_TRACE === '1')
            console.info('vane_passages '+JSON.stringify({available:pieces.length,selected:batch.length,
              bytes:Buffer.byteLength(JSON.stringify(batch)),pdf:scrapedData.kind==='pdf'}));
          // Exactly one bounded extraction per selected document.
          if (batch.length && !budget?.exhausted) {
            const run = () => input.llm.generateObject<typeof extractorSchema>({
              stage: 'extractor',
              schema: extractorSchema,
              messages: [
                {role:'system',content: STRICT_EXTRACTOR_PROMPT.split('6. If')[0] +
                  ' For tables, quote the complete row including the recommendation and population with its rating. Never attach a detached class or level to an adjacent row. If uncertain, omit the rating.' +
                  ' Extract exact publication dates including day and month when requested, even in citation headers. Keep edition and date together. Never infer absence from partial text. Each quote must support its whole fact.' +
                  ' Return JSON {items:[{id:number, quote:string, fact:string}]}. Use only the given numeric chunk IDs. Copy an exact supporting quote including qualifiers from that chunk. Omit unsupported items. Empty items if none.'},
                {role:'user',content: JSON.stringify({original_query: originalQuery,
                  search_terms_for_context_only:input.queries.map(q=>q.slice(0,180)),
                  chunks: batch.map((p,id)=>({id,...p}))})}
              ]
            });
            try {
              const out = await (budget ? budget.extract(run) : run());
              const norm = (v:string) => v.replace(/\s+/g,' ').trim();
              for (const item of out.items) {
                const piece = batch[item.id];
                const quote = norm(item.quote);
                if (!piece || !quote || !item.fact.trim() || !norm(piece.text).includes(quote)) continue;
                if (orphanRating(quote)) {
                  trace('orphan_rating',sourceUrl);
                  continue;
                }
                accepted++;
                extractedFacts.push({
                  content: item.fact.trim() + '\n' + quote,
                  metadata: {title:sourceTitle,url:sourceUrl,page:piece.page,
                    kind:'extracted_fact',status:'ok',excerpt:quote}
                });
              }
            } catch {
              reason = budget?.exhausted?'research_limit':'extract_failed';
              failedSources.push({url:sourceUrl,status:'parse_error',error:reason});
            }
          }
        } catch (err: any) {
          console.log(
            'Error scraping or extracting information from',
            result.metadata.url,
            err,
          );
          failedSources.push({
            url: result.metadata.url,
            status: 'parse_error',
            error: err?.message ?? String(err),
          });
          reason = 'parse_error';
        } finally {
          trace(accepted ? 'evidence' : reason, result.metadata.url);
        }
      }),
    );

    return { results: extractedFacts, failedSources };
  } else {
    return { results: [], failedSources: [] };
  }
};
