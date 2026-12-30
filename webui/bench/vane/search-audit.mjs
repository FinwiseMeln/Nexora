// Node.js 24.16. Run in a separate process from the project root:
// node --experimental-transform-types webui/bench/vane/search-audit.mjs
// Observations, not assertions of desirable behavior. No project data or network.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { rankPdfPages } from '../../vane-src-ui/src/lib/scraper/pdf.ts';

const root = new URL('../../vane-src-ui/src/lib/', import.meta.url);
const fixture = {
  chunks: [], hits: {}, calls: [], text: '',
  async search(q) {
    this.calls.push(q);
    const result = this.hits[q];
    if (result instanceof Error) throw result;
    if (!result) throw Error('Missing fixture: ' + q);
    return { results: result };
  },
};
globalThis.auditFixture = fixture;
const stubs = new Map([
  ['zod', `const schema = new Proxy({}, {get: () => () => schema});
    export { schema as default, schema as z };`],
  ['@/lib/searxng', `export const SearxngSearchOptions = null;
    export const searchSearxng = q => globalThis.auditFixture.search(q);`],
  ['@/lib/scraper', `export default {scrape: async url =>
    ({status:'ok', kind:'html', title:'Test', url, content:globalThis.auditFixture.text})};`],
  ['./manager', `export default {getFile: id => ({id, name:'test.txt'}),
    getFileChunks: () => globalThis.auditFixture.chunks};`],
  ['js-tiktoken', `export const getEncoding = () => ({encode: text => text.trim().split(/\\s+/)});`],
  ['markdown-to-jsx', `export const RuleType = {}, compiler = () => { throw Error('No rendering') };`],
  ['@/lib/session', 'export default class {}'],
  ['./widgets', 'export const WidgetExecutor = {executeAll: async () => []};'],
]);
const types = `export default null; export const Chunk=null, ResearchBlock=null,
  SearchResultsResearchBlock=null, ReadingResearchBlock=null, SearchAgentConfig=null,
  ActionOutput=null, AdditionalConfig=null, ClassifierOutput=null, ResearchAction=null,
  SearchSources=null, Tool=null, ToolCall=null, ClassifierInput=null, ResearcherInput=null,
  ResearcherOutput=null, SearchAgentInput=null, Message=null, ReasoningResearchBlock=null,
  ChatTurnMessage=null;`;
const hooks = registerHooks({
  resolve(name, context, next) {
    const mock = /(?:^|\/)(types|base\/embedding|base\/llm)$/.test(name) ? types : stubs.get(name);
    if (mock) return {shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent(mock)};
    if (name.startsWith('@/lib/') || name.startsWith('.')) {
      const path = name.startsWith('@/lib/') ? new URL(name.slice(6), root) : new URL(name, context.parentURL);
      for (const suffix of ['', '.ts', '/index.ts']) {
        const url = path.href + suffix;
        if (/\.(ts|js)$/.test(url) && existsSync(new URL(url))) return {shortCircuit:true, url};
      }
    }
    return next(name, context);
  },
});
const load = name => import(new URL(name + '.ts', root));
const {profile} = await load('uploads/indexFormat');
const {default: Store} = await load('uploads/store');
const {executeSearch} = await load('agents/search/researcher/actions/search/baseSearch');
const {ActionRegistry} = await load('agents/search/researcher/actions/index');
const {default: Researcher} = await load('agents/search/researcher/index');
const {default: Api} = await load('agents/search/api');
const {classify} = await load('agents/search/classifier');
const {splitTextByCitations} = await load('formatCitations');
const {buildEvidenceBundle, formatEvidenceForWriter} = await load('agents/search/evidence');
hooks.deregister();

const log = (caseName, result) => console.log(caseName, JSON.stringify(result));
const rejected = async promise => {
  try { await promise; return false; } catch (e) { return e.message; }
};
function session() {
  const blocks = new Map();
  return { events: [], emit(name) { this.events.push(name); }, emitBlock: b => blocks.set(b.id, b),
    getBlock: id => blocks.get(id), updateBlock() {} };
}
const indexIdentity = {providerType:'local',providerId:'synthetic',model:'synthetic-v1'};
const embedding = vectors => ({indexIdentity,embedText: async texts => texts.map(t => {
  if (!vectors[t]) throw Error('Unavailable embedding');
  return vectors[t];
})});
const vectors = {q:[1,0], q2:[1,0.2], A:[1,0], B:[0,1], C:[0.98,0.2]};
const upload = (items, queries, k) => {
  const manifest = {profile:profile(indexIdentity),version:'fixture',count:items.length,dimensions:items[0][1].length};
  fixture.chunks = items.map(([content,vector],start)=>({content,embedding:vector,manifest,start,end:start+content.length}));
  const store = new Store({fileIds:['synthetic'], embeddingModel:embedding(vectors)});
  return store.query(queries, k).then(rows => rows.map(r => r.content));
};
log('uploads.top2', await upload([['A',vectors.A],['B',vectors.B]], ['q','q2'], 2));
log('uploads.tie', await upload([['left',[1,1]],['right',[1,-1]]], ['q'], 2));
log('uploads.changedDimensions', await rejected(upload([['old',[1,0,0]]], ['q'], 1)));

const hit = content => ({title:content, url:'https://example.org/' + content, content});
fixture.hits = {q:[hit('A'), hit('C'), hit('B')], broken:[hit('unknown')], timeout:Error('timeout')};
const run = (mode, queries, opts = {}) => executeSearch({mode, queries, originalQuery:'q',
  researchBlock:{id:'test',data:{subSteps:[]}}, session:session(), llm:{},
  embedding:embedding(vectors), ...opts});
for (const mode of ['speed','balanced']) {
  const normal = await run(mode,['q']);
  const lost = await run(mode,['q'],{embedding:embedding({...vectors, q:[-1,0]})});
  const degraded = await run(mode,['q','broken'],{embedding:embedding({...vectors, q:[1,0.1], broken:[1,0]})});
  log(mode, {kept:normal.results.map(r=>r.content), belowCutoff:lost.results.length,
    fallback:degraded.results.map(r=>r.content), failed:degraded.failedSources.length,
    partialError:await rejected(run(mode,['q','timeout']))});
}

// Distinguish literal quotation checks from the truth of the generated paraphrase.
fixture.text = 'Limit: 10 kg.';
const contradict = 'Limit: 90 kg.';
const extraction = quote => ({generateObject:async ({stage}) => stage==='picker'
  ? {picked_indices:[0]} : {items:[{id:0,quote,fact:contradict}]}});
for (const quote of [fixture.text, 'Absent quote']) {
  const res = await run('quality',['q'],{llm:extraction(quote)});
  const {bundle} = buildEvidenceBundle('q',res.results,res.failedSources);
  const writer = formatEvidenceForWriter(bundle);
  log('quality.web',{quote, accepted:res.results.length, failed:res.failedSources.length,
    contains90:writer.includes('90 kg'), contains10:writer.includes('10 kg')});
}
fixture.text = 'Test text. '.repeat(2200) + 'Limit: 10 kg.';
const direct = await ActionRegistry.execute('scrape_url',{urls:[hit('A').url]},{
  session:session(), mode:'quality', originalQuery:'q', embedding:embedding(vectors),
  llm:{generateObject:async()=>({extracted_facts:contradict})}});
log('quality.direct',{accepted:direct.results.length,diagnostics:direct.failedSources.map(f=>f.status),
  kind:direct.results[0]?.metadata.kind,
  contains90:direct.results[0]?.content.includes('90 kg'),
  excerptContainsLimit:direct.results[0]?.metadata.excerpt.includes('Limit')});

const verifiedDirect = await ActionRegistry.execute('scrape_url',{urls:[hit('A').url]},{
  session:session(),mode:'quality',originalQuery:'limit',embedding:embedding(vectors),
  llm:{generateObject:async({messages})=>{
    const {chunks}=JSON.parse(messages[1].content);
    const selected=chunks.find(c=>c.text.includes('Limit: 10 kg.'));
    return {items:[{id:selected.id,quote:'Limit: 10 kg.',fact:contradict}]};
  }}});
log('quality.directQuote',verifiedDirect.results.map(r=>({content:r.content,offset:r.metadata.start})));

const page = (num,text) => ({num,text,rawLength:text.length,looksLikeTable:false});
const pdf = [page(1,'Телескоп'),page(2,'Aspirin')];
const generic = await rankPdfPages(pdf,'Телескоп',{topK:1,includeNeighbors:false});
log('pdf.keyword',generic.rankedCandidates.map(p=>[p.text,p.score]));
const mixed = [...Array.from({length:12},(_,i)=>page(i+1,'Aspirin '+i)),page(13,'Телескоп')];
const keyword = await rankPdfPages(mixed,'Телескоп',{topK:10,candidateLimit:12});
log('pdf.keywordTop10',{targetSelected:keyword.selected.some(p=>p.num===13)});
const pages = Array.from({length:80},(_,i)=>page(i+1,i===79?'Telescope':'Background '+i));
const seen = [];
const cross = await rankPdfPages(pages,'Телескоп',{topK:10,candidateLimit:12,
  embedding:{embedText:async batch => {seen.push(...batch); return batch.map(t =>
    ['Телескоп','Telescope'].includes(t)?[1,0]:[0,1]);}}});
log('pdf.ruToEn',{embeddedWindows:seen.length-1, targetEmbedded:seen.includes('Telescope'),
  targetSelected:cross.selected.some(p=>p.num===80)});

const sources = buildEvidenceBundle('q',[3,17].map(page=>({content:'p'+page,
  metadata:{url:'https://example.org/doc.pdf',page,kind:'full_text'}}))).citedChunks;
log('citations',splitTextByCitations('A [1] B [2] C [99]',sources));
const classification = {classification:{skipSearch:false,academicSearch:false,discussionSearch:false},
  standaloneFollowUp:'q'};
const classifyInput = {chatHistory:[], query:'q', llm:{generateObject: async input=>input.messages}};
const messages = sources => classify({...classifyInput,enabledSources:sources});
log('routing',{samePrompt:JSON.stringify(await messages(['web']))===JSON.stringify(await messages(['academic'])),
  academicTools:ActionRegistry.getAvailableActions({classification,fileIds:[],mode:'speed',
    sources:['academic']}).map(a=>a.name)});
fixture.calls = [];
const llm = {async *streamText(){yield {toolCallChunk:[
  {id:'s',name:'web_search',arguments:{queries:['q']}},{id:'d',name:'done',arguments:{}}]};}};
const config = {mode:'speed',llm,embedding:embedding(vectors),sources:['web'],fileIds:[]};
const outcome = await new Researcher().research(session(),{config,classification,followUp:'q',chatHistory:[]});
log('research.searchAndDone',{searches:fixture.calls.length,findings:outcome.searchFindings.length});
const apiSession = session();
const failedLLM = {generateObject:async()=>{throw Error('classifier failed');}};
const error = await rejected(new Api().searchAsync(apiSession,{config:{...config,llm:failedLLM},
  followUp:'q',chatHistory:[]}));
log('api.error',{error,events:apiSession.events});
for (const content of ['', 'The result is 10 [99]']) {
  const replies = [];
  const collector = {emit:(name, data) => replies.push([name,data])};
  const writer = {
    generateObject:async()=>({...classification,classification:{skipSearch:true}}),
    async *streamText() {
      if (content) yield {contentChunk:content,done:true,additionalInfo:{finishReason:'length'}};
    },
  };
  await new Api().searchAsync(collector,{config:{...config,llm:writer},followUp:'q',chatHistory:[]});
  log(content?'api.truncated':'api.empty',replies);
}
delete globalThis.auditFixture;
