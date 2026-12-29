import Scraper from '@/lib/scraper';
import type {Chunk} from '@/lib/types';
import type {FailedSource} from '../evidence';
import {bestEntry} from './editions';
import {matchingBoundary} from './coverage';
import {guidelineDigest} from './guidelineDigest';
import {trace} from './evidence';

// Resolve a translated search against a current publisher/specialty list. No
// case-specific document URL, source text, or claim is stored between requests.
export async function lookupTable(query:string, queries:string[], directoryUrl:string,
  mode:'speed'|'balanced'|'quality', signal:AbortSignal|undefined, failed:FailedSource[]) {
  const options={mode,signal,downloadTimeoutMs:mode==='speed'?5200:9000,
    disablePlaywrightFallback:true,maxPdfBytes:0};
  const read=async(url:string, guidelineDirectory=false)=>{
    const result=await Scraper.scrape(url,{...options,guidelineDirectory});
    if (result.status!=='ok') {
      failed.push({url,status:result.status,http:result.httpStatus});
      trace('catalog_'+result.status,url);
    }
    return result;
  };
  const list=await read(directoryUrl,true);
  const match=bestEntry(list.entries||[],query,queries);
  if (!match) { trace('catalog_no_match',directoryUrl); return; }
  trace('catalog_match',match.url);
  const notice:Chunk={content:match.title,metadata:{url:match.url,title:match.year+' '+match.title}};
  const page=await read(match.url);
  const rows=guidelineDigest(page.url,page.content,page.title,[query,...queries],
    statement=>matchingBoundary(query,statement));
  if (!rows.length || Number(rows[0].metadata.publicationDate.slice(-4))!==match.year) {
    trace('catalog_missing_row',match.url);
    return {notice,rows:[]};
  }
  trace('catalog_table',match.url);
  return {notice,rows};
}
