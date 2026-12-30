import type { SearchAgentConfig } from './types';
import type { ToolCall } from '@/lib/models/types';

const tools = {web:'web_search',academic:'academic_search',discussions:'social_search'};

export function requestedRoute(query:string, config:SearchAgentConfig):ToolCall|undefined {
  const text = query.trim();
  const action = (name:string,args:Record<string,unknown>) => ({id:crypto.randomUUID(),name,arguments:args});
  const urls = text.match(/https?:\/\/[^\s<>()]+/gi)?.map(url=>url.replace(/[.,!?;]+$/,'')) ?? [];
  if (urls.length) return action('scrape_url',{urls:urls.slice(0,3)});
  if (/^(?:привет|здравствуй(?:те)?|добрый (?:день|вечер)|спасибо|hi|hello|thanks)[.!\s]*$/i.test(text)) return;

  const queries = [text];
  if (config.fileIds.length && (!config.sources.length || /вложен|прикрепл|файл|документ|\bpdf\b|upload|attach|file/i.test(text))) {
    return action('uploads_search',{queries});
  }
  if (config.sources.includes('academic') && /научн|стать|исследован|публикац|journals?|papers?|study|pubmed|\barxiv\b/i.test(text)) {
    return action('academic_search',{queries});
  }
  if (config.sources.includes('discussions') && /reddit|реддит|обсужден/i.test(text)) {
    return action('social_search',{queries});
  }
  const [first] = config.sources;
  if (first && (first !== 'web' || /найди|поищи|ссылк|источник|поиск|\b(?:search|find|source|cite)\b/i.test(text))) {
    return action(tools[first],{queries});
  }
}

// A generated tool call cannot override the source selection. Deduplicate terms
// per tool so the same phrase may still run in two independent search scopes.
export function allowedCalls(calls:ToolCall[], allowed:Set<string>, seen:Set<string>, readableUrls:Set<string>) {
  const result:ToolCall[] = [];
  for (const call of calls) {
    if (call.name === 'done' || !allowed.has(call.name)) continue;
    if (call.name === '__reasoning_preamble') {
      result.push(call);
      continue;
    }
    const key = call.name === 'scrape_url' ? 'urls' : 'queries';
    const unique:string[] = [];
    for (const token of [call.arguments?.[key]].flat()) {
      if (typeof token !== 'string' || !token.trim()) continue;
      const value = token.trim();
      if (key === 'urls' && !readableUrls.has(value)) continue;
      const id = call.name + ':' + (key === 'urls' ? value : value.toLowerCase().replace(/\s+/g,' '));
      if (seen.has(id)) continue;
      seen.add(id);
      unique.push(value);
      if (unique.length === 3) break;
    }
    if (unique.length) result.push({...call,arguments:{[key]:unique}});
  }
  return result;
}
