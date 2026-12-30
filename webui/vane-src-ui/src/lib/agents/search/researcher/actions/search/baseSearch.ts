import { budgetOf } from '../../../budget';
import BaseEmbedding from '@/lib/models/base/embedding';
import BaseLLM from '@/lib/models/base/llm';
import { searchSearxng, SearxngSearchOptions } from '@/lib/searxng';
import SessionManager from '@/lib/session';
import { Chunk, ResearchBlock } from '@/lib/types';
import { SearchAgentConfig } from '../../../types';
import computeSimilarity from '@/lib/utils/computeSimilarity';
import z from 'zod';
import {choose, guidelineQuery, key, trace} from '../../evidence';
import { extractQuotes } from '../../quotes';
import Scraper from '@/lib/scraper';
import type { FailedSource } from '../../../evidence';
import { abstractUrl, arxivMatch, arxivPriority, datedResult, withSubmission, type ArxivRequest } from './arxiv';

export const executeSearch = async (input: {
  queries: string[];
  mode: SearchAgentConfig['mode'];
  searchConfig?: SearxngSearchOptions;
  arxiv?: ArxivRequest;
  acceptUrl?: (url: string) => boolean;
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

  const failedSources: FailedSource[] = [];
  const responses = await Promise.allSettled(input.queries.map(q =>
    searchSearxng(q, q === input.arxiv?.lookup ? {engines: ['arxiv']} : input.searchConfig)));
  input.signal?.throwIfAborted();
  const searchResults: Chunk[] = [];
  for (const [index, response] of responses.entries()) {
    const queryId = 'search:' + index;
    if (response.status === 'rejected') {
      failedSources.push({url:queryId,status:'search_error'});
      continue;
    }
    for (const engine of response.value.unresponsiveEngines ?? []) {
      failedSources.push({url:queryId + ':' + engine, status:'search_error'});
    }
    const chunks = response.value.results.map<Chunk>((r, rank) => {
      const arxiv = input.arxiv && arxivMatch(input.arxiv, r);
      return {
        content:r.content || r.title,
        metadata:{title:r.title,url:r.url,kind:'snippet',status:'ok',rank:rank+1,queryIndex:index,
          ...(arxiv ? {arxiv} : {})},
      };
    }).filter(chunk => !input.acceptUrl || input.acceptUrl(chunk.metadata.url));
    if (input.mode !== 'quality' && chunks.length) {
      // Bound inference batches. An unavailable score must never outrank a measured one.
      try {
        const [query] = await input.embedding.embedText([input.queries[index]]);
        for (let offset=0; offset<chunks.length; offset+=8) {
          input.signal?.throwIfAborted();
          const batch = chunks.slice(offset,offset+8);
          const vectors = await input.embedding.embedText(batch.map(c=>c.content));
          batch.forEach((chunk,i) => {
            const score = computeSimilarity(query,vectors[i]);
            if (Number.isFinite(score)) chunk.metadata.similarity = score;
          });
        }
      } catch {
        input.signal?.throwIfAborted();
        failedSources.push({url:queryId,status:'embedding_error'});
      }
    }
    searchResults.push(...chunks);
  }
  researchBlock.data.subSteps.push({
    id:crypto.randomUUID(),type:'search_results',reading:searchResults,
  });
  input.session.updateBlock(researchBlock.id, [
    {op:'replace',path:'/data/subSteps',value:researchBlock.data.subSteps},
  ]);
  if (input.mode !== 'quality') {
    const seen = new Set<string>();
    const results = [...searchResults].sort((a,b) =>
      arxivPriority(b) - arxivPriority(a) ||
      (b.metadata.similarity ?? -Infinity) - (a.metadata.similarity ?? -Infinity) ||
      a.metadata.rank - b.metadata.rank)
      .filter(chunk => {
        const id = chunk.metadata.arxiv ? abstractUrl(chunk) : key(chunk.metadata.url);
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      }).slice(0,20);
    if (input.arxiv?.date && results[0]?.metadata.arxiv) {
      results[0] = await datedResult(results[0], failedSources, input.signal);
    }
    return {results,failedSources};
  } else {
    if (!searchResults.length) return {results:[],failedSources};
    const seen = budget?.documents ?? new Set<string>();
    for (const step of researchBlock.data.subSteps)
      if (step.type === 'reading') for (const c of step.reading) seen.add(key(c.metadata.url));
    const distinct = new Set<string>();
    const ordered = input.arxiv ? [...searchResults].sort((a,b) => arxivPriority(b) - arxivPriority(a)) : searchResults;
    const candidates = ordered.map(r => input.arxiv?.date && r.metadata.arxiv
      ? {...r, metadata: {...r.metadata, url: abstractUrl(r)}} : r).filter(r=>{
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

    if (!candidates.length || budget?.exhausted) return {results:[],failedSources};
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
    const picks = candidates[0].metadata.arxiv ? [0, ...pickerResponse.picked_indices] : pickerResponse.picked_indices;
    const filteredResults = choose(candidates, picks, seen,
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

    const byDocument = filteredResults.map(():Chunk[]=>[]);
    const originalQuery = input.originalQuery || input.queries[0] || '';

    await Promise.all(
      filteredResults.map(async (result,index) => {
        let accepted = 0;
        let reason = 'no_matching_quote';
        try {
          const scrapedData = await Scraper.scrape(result.metadata.url, {
            query: [originalQuery,...input.queries].join(' '),
            embedding: input.embedding,
            mode: input.mode,
            signal: input.signal,
          }).catch(() => null);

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

          const extraction = await extractQuotes(units, sourceUrl, sourceTitle,
            originalQuery, input.queries, input.llm);
          byDocument[index] = input.arxiv?.date && result.metadata.arxiv
            ? withSubmission(result, scrapedData, extraction.results) : extraction.results;
          accepted = byDocument[index].length;
          if (!accepted && extraction.failure) {
            reason = extraction.failure.status;
            failedSources.push(extraction.failure);
          }
        } catch {
          input.signal?.throwIfAborted();
          failedSources.push({
            url: result.metadata.url,
            status: 'parse_error',
          });
          reason = 'parse_error';
        } finally {
          trace(accepted ? 'evidence' : reason, result.metadata.url);
        }
      }),
    );

    return { results: byDocument.flat(), failedSources };
  }
};
