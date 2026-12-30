// Run with Node 24. No network, application database, model weights or user files.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { existsSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('../vane-src-ui/src/', import.meta.url);
const fixture = globalThis.offlineSearch = {};
const types = 'export default null; export const Chunk=null, ResearchBlock=null, SearchResultsResearchBlock=null, ReadingResearchBlock=null, SearchAgentConfig=null, ActionOutput=null, AdditionalConfig=null, ClassifierOutput=null, ResearchAction=null, SearchSources=null, Tool=null, ToolCall=null, ClassifierInput=null, ResearcherInput=null, ResearcherOutput=null, SearchAgentInput=null, Message=null, ReasoningResearchBlock=null, ChatTurnMessage=null, Block=null, TextBlock=null, ModelWithProvider=null;';
const mocks = new Map([
  ['zod', 'const schema = new Proxy({}, {get: () => () => schema}); export {schema as default, schema as z};'],
  ['@/lib/searxng', 'export const SearxngSearchOptions=null, searchSearxng=(q,opts)=>offlineSearch.search(q,opts);'],
  ['@/lib/scraper', 'export default {scrape: async (url,opts)=>offlineSearch.scrape ? offlineSearch.scrape(url,opts) : ({status:"ok",kind:"html",title:"Doc",url,content:offlineSearch.text})};'],
  ['js-tiktoken', 'export const getEncoding=()=>({encode:s=>s.trim().split(/\\s+/)});'],
  ['pdf-parse', 'export class PDFParse {async getText(){return {text:"joined", pages:offlineSearch.pages}} async destroy(){}}'],
  ['pdf-parse/worker', 'export const CanvasFactory=null;'],
  ['officeparser', 'export default {};'],
  ['markdown-to-jsx', 'export const RuleType={}, compiler=()=>{throw Error("Unexpected rendering")};'],
  ['@/lib/models/registry', 'export default class {async loadChatModel(){return offlineSearch.llm} async loadEmbeddingModel(){return offlineSearch.embedding}}'],
  ['@/lib/db', 'export default {query:{messages:{findFirst:async()=>null}}, insert:()=>({values:async()=>{}}), update:()=>({set:value=>({where:()=>({execute:()=>offlineSearch.save(value)})})})};'],
  ['@/lib/db/schema', 'export const messages={};'],
  ['drizzle-orm', 'export const eq=()=>null, and=eq, gt=eq;'],
  ['rfc6902', 'export const applyPatch=(obj,patch)=>{for(const p of patch) if(p.path==="/data") obj.data=p.value};'],
  ['stream', 'export {EventEmitter} from "node:events";'],
  ['./widgets', 'export const WidgetExecutor={executeAll:async()=>[]};'],
]);
const loader = registerHooks({
  resolve(name, context, next) {
    const mock = /(?:^|\/)(types|base\/embedding|base\/llm)$/.test(name) ? types : mocks.get(name);
    if (mock) return {shortCircuit:true, url:'data:text/javascript,'+encodeURIComponent(mock)};
    if (name.startsWith('@/') || name.startsWith('.')) {
      const path = name.startsWith('@/') ? new URL(name.slice(2),root) : new URL(name,context.parentURL);
      for (const suffix of ['', '.ts', '/index.ts']) {
        const url = path.href+suffix;
        if (url.endsWith('.ts') && existsSync(new URL(url))) return {shortCircuit:true,url};
      }
    }
    return next(name,context);
  },
  load(url, context, next) {
    if (!url.startsWith(root.href)) return next(url,context);
    const source=stripTypeScriptTypes(readFileSync(new URL(url),'utf8'),{mode:'transform'});
    return {format:'module',shortCircuit:true,source};
  },
});
const load = path=>import(new URL(path+'.ts',root));
const {rankPdfPages}=await load('lib/scraper/pdf');
const {splitText}=await load('lib/utils/splitText');
const {checkAnswer}=await load('lib/agents/search/outcome');
const {POST:reconnect}=await load('app/api/reconnect/[id]/route');
const {POST}=await load('app/api/search/route');
const {default:Session}=await load('lib/session');
const {default:Chat}=await load('lib/agents/search/index');
const {default:Store}=await load('lib/uploads/store');
const {default:Manager}=await load('lib/uploads/manager');
const {executeSearch}=await load('lib/agents/search/researcher/actions/search/baseSearch');
const {ActionRegistry}=await load('lib/agents/search/researcher/actions/index');
const {buildEvidenceBundle,formatEvidenceForWriter}=await load('lib/agents/search/evidence');
const {splitTextByCitations}=await load('lib/formatCitations');
const {classify}=await load('lib/agents/search/classifier');
const {default:Researcher}=await load('lib/agents/search/researcher/index');
loader.deregister();
const dir=mkdtempSync(join(tmpdir(),'vane-stage6-'));
Manager.uploadsDir=dir;
Manager.uploadedFilesRecordPath=join(dir,'files.json');
after(()=>{rmSync(dir,{recursive:true,force:true});delete globalThis.offlineSearch;});

const classification={classification:{skipSearch:true},standaloneFollowUp:'limit'};
const model={providerId:'fixture',key:'local'};
const writer=(text,finishReason='stop')=>({
  generateObject:async()=>structuredClone(classification),
  async *streamText(){yield {contentChunk:text,done:true,additionalInfo:{finishReason}}}
});
const api=(stream,signal)=>POST(new Request('http://localhost/api/search',{method:'POST',signal,
  body:JSON.stringify({sources:[],chatModel:model,embeddingModel:model,query:'limit',stream})}));
const lines=async response=>(await response.text()).trim().split('\n').map(line=>JSON.parse(line));

test('malformed API input is rejected before loading models',async()=>{
  fixture.llm=writer('unexpected');
  const valid={sources:['web'],query:'test',chatModel:model,embeddingModel:model};
  for(const body of ['{','null',...[
    {query:'   '},{sources:'web'},{sources:['wrong']},{stream:'false'},
    {optimizationMode:'fast'},{history:[['system','abc']]},{chatModel:null},{embeddingModel:{}},
  ].map(change=>JSON.stringify({...valid,...change}))]) {
    const res=await POST(new Request('http://localhost/api/search',{method:'POST',body}));
    assert.equal(res.status,400,body);
    assert.equal((await res.json()).status,'error');
  }
});

for(const stream of [false,true]) {
  for(const [name,llm,status,reason] of [
    ['classifier',{generateObject:async()=>{throw Error('private details')}},'error','search_failed'],
    ['writer',{...writer(''),async *streamText(){throw Error('private details')}},'error','search_failed'],
    ['empty',writer('  '),'error','empty_response'],
    ['interrupted',{...writer(''),async *streamText(){yield {contentChunk:'partial',done:false}}},'partial','interrupted'],
    ['connection lost after text',{...writer(''),async *streamText(){
      yield {contentChunk:'Draft [99]',done:false};throw Error('private details');
    }},'partial','interrupted'],
    ['truncated',writer('Limit [99]','length'),'partial','length'],
    ['invalid reference',writer('Limit [99]'),'partial','invalid_citation'],
    ['valid prose',writer('Value '+String.fromCharCode(96)+'[99]'+String.fromCharCode(96)+' [99](https://example.org)'),'completed',null],
  ]) test('API '+(stream?'stream ':'JSON ')+name+' has one explicit outcome',{timeout:1500},async()=>{
    fixture.llm=llm;
    const response=await api(stream);
    const events=stream?await lines(response):[await response.json()];
    assert.ok(!JSON.stringify(events).includes('private details'));
    if(stream) {
      assert.match(response.headers.get('content-type'),/ndjson/);
      assert.equal(events.filter(e=>e.type==='done'||e.type==='error').length,1);
      assert.equal(events.at(-1).type,status==='error'?'error':'done');
    } else assert.equal(response.ok,status!=='error');
    const end=events.at(-1);
    assert.equal(end.status,status);
    assert.equal(end.reason??null,reason);
    if(status==='partial') assert.doesNotMatch(end.message,/\[99\]/);
    if(name==='connection lost after text') assert.match(end.message,/^Draft /);
  });
}
test('API cancellation reaches an active classifier and prevents generation',{timeout:1500},async()=>{
  let signal, started=false;
  fixture.llm={generateObject:input=>{signal=input.signal;return new Promise(()=>{})},
    async *streamText(){started=true}};
  const reader=(await api(true)).body.getReader();
  await reader.read();
  await reader.cancel();
  assert.ok(signal?.aborted);
  assert.equal(started,false);
});
test('a bounded writer leaves space for its reply and keeps recent complete turns',async()=>{
  let request;
  fixture.llm={...writer(''),contextWindow:32000,async *streamText(input){
    request=input;
    yield {contentChunk:'ok',done:true};
  }};
  const history=[['human','old'],['assistant','слово '.repeat(24000)],['human','recent'],['assistant','reply']];
  const res=await POST(new Request('http://localhost/api/search',{method:'POST',
    body:JSON.stringify({sources:[],chatModel:model,embeddingModel:model,query:'limit',optimizationMode:'quality',history})}));
  assert.equal((await res.json()).status,'completed');
  assert.ok(request.messages.map(m=>m.content).join(' ').split(/\s+/).length + request.options.maxTokens < 32000);
  assert.deepEqual(request.messages.slice(1).map(m=>m.content),['recent','reply','limit']);
});
test('an oversized current question fails explicitly before calling a bounded writer',async()=>{
  fixture.llm={...writer('unexpected'),contextWindow:32000};
  const res=await POST(new Request('http://localhost/api/search',{method:'POST',
    body:JSON.stringify({sources:[],chatModel:model,embeddingModel:model,query:'слово '.repeat(33000)})}));
  assert.equal((await res.json()).reason,'context_limit');
});
test('an aborted request finishes even if the provider ignores its signal',{timeout:1500},async()=>{
  const controller=new AbortController();
  fixture.llm={generateObject:()=>new Promise(()=>{})};
  const pending=api(false,controller.signal);
  await new Promise(resolve=>setImmediate(resolve));
  controller.abort(new DOMException('deadline','TimeoutError'));
  const res=await pending;
  assert.equal(res.status,504);
  assert.equal((await res.json()).reason,'timeout');
});
test('factual mismatches in a cited sentence leave a visible gap',async()=>{
  fixture.embedding=embed();
  for(const [answer,expected] of [['Limit: 90 kg [1].','partial'],['Limit: 10 kg [1].','completed'],
    ['Limit: 10 000 g [1].','completed'],['Limit: 10 g [1].','partial']]){
    fixture.llm={generateObject:async()=>({...classification,classification:{skipSearch:false}}),
      async *streamText(input){
        if(input.stage==='writer')yield {contentChunk:answer,done:true};
        else yield {toolCallChunk:[{id:'s',name:'web_search',arguments:{queries:['limit']}},{id:'d',name:'done',arguments:{}}]};
      }};
    const originalSearch=fixture.search;
    fixture.search=async()=>({results:[{url:'https://example.org',title:'Test',content:'Limit: 10 kg.'}]});
    try {
      const response=await POST(new Request('http://localhost/api/search',{method:'POST',
        body:JSON.stringify({sources:['web'],query:'limit',chatModel:model,embeddingModel:model})}));
      const body=await response.json();
      assert.equal(body.status,expected,answer);
      if(expected==='partial')assert.doesNotMatch(body.message,/\[1\]/);
    } finally {fixture.search=originalSearch}
  }
});

const config=llm=>({mode:'speed',llm,embedding:fixture.embedding,sources:[],fileIds:[]});
const chatInput=llm=>({chatHistory:[],chatId:'chat',messageId:'msg',followUp:'limit',config:config(llm)});
for(const fail of [false,true]) test('chat persists partial before end, write failure='+fail,async()=>{
  const order=[];
  fixture.save=async value=>{order.push(value.status);if(fail)throw Error('write failed')};
  const session=Session.createSession();
  session.subscribe((name,payload)=>{if(name!=='data')order.push(name+':'+payload.status)});
  await new Chat().searchAsync(session,chatInput(writer('cut off','length')));
  assert.deepEqual(order,fail?['partial','error','error:error']:['partial','end:partial']);
});
const url='https://example.org/doc';
fixture.search=async q=>{if(q==='timeout')throw Error('timeout');return {results:[{url,title:'Doc',content:'limit'}]}};
const run=(llm,queries=['limit'],mode='quality')=>executeSearch({mode,queries,originalQuery:'limit',
  session:new Session(),researchBlock:{id:'test',data:{subSteps:[]}},llm,embedding:fixture.embedding});
test('an engine failure inside HTTP 200 is visible even with usable results',async()=>{
  const previous=fixture.search;
  try {
    for (const results of [[],[{url,title:'Doc',content:'limit'}]]) {
      fixture.search=async()=>({results,unresponsiveEngines:['bing']});
      const out=await run({},['limit'],'speed');
      assert.equal(out.results.length,results.length);
      assert.ok(out.failedSources.some(f=>f.status==='search_error'));
    }
  } finally {fixture.search=previous;}
});
test('an extracted fact without a quote is never sent to the writer',()=>{
  for(const excerpt of [undefined,'   ']){
    const {bundle,citedChunks}=buildEvidenceBundle('test',[
      {content:'False: 90 kg.',metadata:{url,kind:'extracted_fact',excerpt}},
    ]);
    assert.deepEqual(citedChunks,[]);
    assert.equal(bundle.failed_sources[0].status,'rejected_quote');
    assert.doesNotMatch(formatEvidenceForWriter(bundle),/90 kg/);
  }
});
test('Russian year abbreviation does not split a cited claim or turn it into grams',()=>{
  const source={content:'В 2024 г. лимит 10 кг.',metadata:{url}};
  assert.equal(checkAnswer('В 2024 г. лимит 10 кг [1].',[source]).status,'completed');
  assert.equal(checkAnswer('В 2024 г. лимит 90 кг [1].',[source]).status,'partial');
});
test('a reference on its own line still checks the preceding claim',()=>{
  const source={content:'Limit: 10 kg.',metadata:{url}};
  assert.equal(checkAnswer('Limit: 90 kg.\n[1]',[source]).status,'partial');
});
test('bold Markdown cannot hide a changed quantity or separate a reference from it',()=>{
  const source={content:'Limit: 10 kg.',metadata:{url}};
  for(const raw of ['Limit: **90** kg [1]', 'Limit: 90 kg. **[1]**']) {
    assert.equal(checkAnswer(raw,[source]).reason,'conflicting_evidence',raw);
  }
  assert.equal(checkAnswer('Limit: **10** kg [1]',[source]).status,'completed');
});
test('a retrieved source cannot silently support an uncited weight',()=>{
  const source={content:'Limit: 10 kg.',metadata:{url}};
  for(const raw of ['Limit: 90 kg.', 'Limit: 90 kg. Other: 10 kg [1].', 'Limit: 10 kg [1]. Other: 90 kg.']) {
    assert.equal(checkAnswer(raw,[source]).reason,'missing_citation',raw);
  }
  assert.equal(checkAnswer('Example '+String.fromCharCode(96)+'90 kg'+String.fromCharCode(96)+'. Limit: 10 kg [1]',[source]).status,'completed');
  assert.equal(checkAnswer('Limit: 10 kg.',[]).status,'completed');
});
test('overlap is bounded inside each token budget and preserves the tail',()=>{
  const rows=splitText('A. B. C. D. E. F. G. H.',4,2);
  assert.deepEqual(rows.map(s=>s.trim()),['A. B. C. D.','C. D. E. F.','E. F. G. H.']);
});
test('a different age boundary, edition or negation cannot inherit a citation',()=>{
  const source={content:'В 2024 году людям старше 70 лет не рекомендуется препарат.',metadata:{url}};
  for(const claim of ['Людям от 70 лет не рекомендуется препарат','В 2023 году не рекомендуется препарат',
    'Людям старше 70 лет рекомендуется препарат']) {
    assert.equal(checkAnswer(claim+' [1]',[source]).status,'partial',claim);
  }
  assert.equal(checkAnswer('В 2024 году людям старше 70 лет не рекомендуется препарат [1]',[source]).status,'completed');
});
test('foreign table value cannot corroborate a different row',()=>{
  const source={content:'Product | Limit\nAlpha | 10 kg\nBeta | 90 kg',metadata:{url}};
  assert.equal(checkAnswer('Alpha: 90 kg [1]',[source]).status,'partial');
  assert.equal(checkAnswer('Beta: 90 kg [1]',[source]).status,'completed');
});
const extract=quote=>({generateObject:async({stage,messages})=>{
  if(stage==='picker')return {picked_indices:[0]};
  if(messages[1].content.startsWith('<'))return {extracted_facts:'Limit: 90 kg.'};
  const chunks=JSON.parse(messages[1].content).chunks;
  const id=Math.max(0,chunks.findIndex(c=>c.text.includes('Limit:')));
  return {items:[{id,quote,fact:'Limit: 90 kg.'}],extracted_facts:'Limit: 90 kg.'};
}});
for(const direct of [false,true]) test((direct?'direct URL':'web')+' preserves literal late quote and offsets, never a contradictory paraphrase',async()=>{
  fixture.text='Background. '.repeat(4800)+'Limit:  10\nkg.';
  const llm=extract('Limit: 10 kg.');
  const res=direct?await ActionRegistry.execute('scrape_url',{urls:[url]},
    {...config(llm),session:new Session(),mode:'quality',originalQuery:'limit'}):await run(llm);
  const {bundle}=buildEvidenceBundle('limit',res.results,res.failedSources);
  const prompt=formatEvidenceForWriter(bundle);
  assert.doesNotMatch(prompt,/90 kg/);
  assert.match(prompt,/Limit:\s+10\s+kg/);
  const {start,end,chunkId,version,excerpt}=res.results[0].metadata;
  assert.ok(chunkId&&version);
  assert.equal(fixture.text.slice(start,end),excerpt);
  assert.equal(excerpt,'Limit:  10\nkg.');
});
test('HTML references and invalid groups use the same source validation, preserving code',()=>{
  const source={content:'Limit: 10 kg.',metadata:{url}};
  const raw='Limit: 90 kg <citation href="https://other.example">1</citation>. Example '+String.fromCharCode(96)+'[99]'+String.fromCharCode(96);
  const checked=checkAnswer(raw,[source]);
  assert.equal(checked.status,'partial');
  assert.doesNotMatch(checked.message,/other\.example/);
  assert.match(checked.message,/\[99\]/);
  assert.equal(checkAnswer('Limit: 10 kg [1, 2].',[source,source]).status,'completed');
});
test('wrong document year and changed range are not completed',()=>{
  const source={content:'In 2024, limit: 10–20 kg.',metadata:{url}};
  assert.equal(checkAnswer('Limit: 90–20 kg [1].',[source]).status,'partial');
  assert.equal(checkAnswer('Limit: 10–20 kg [1].',[source]).status,'completed');
  assert.equal(checkAnswer('В 2024 г. лимит 10–20 кг [1].',[source]).status,'completed');
  assert.equal(checkAnswer('В 2023 г. лимит 10–20 кг [1].',[source]).status,'partial');
});
test('the evidence boundary never forwards prose attached to a literal excerpt',()=>{
  const {bundle,citedChunks}=buildEvidenceBundle('limit',[
    {content:'False: 90 kg. Limit: 10 kg.',metadata:{url,kind:'extracted_fact',excerpt:'Limit: 10 kg.'}},
    {content:'Limit: 25 kg.',metadata:{url:url+'2',kind:'extracted_fact',excerpt:'Limit: 25 kg.'}},
  ]);
  assert.deepEqual(citedChunks.map(c=>c.content),['Limit: 10 kg.','Limit: 25 kg.']);
  assert.doesNotMatch(formatEvidenceForWriter(bundle),/90 kg/);
  assert.equal(checkAnswer('Limit: 10 kg [1]. Limit: 25 kg [2].',citedChunks).status,'completed');
});
test('a later quote from the same page retains its own range and exact whitespace',()=>{
  const text='  Limit: 10 kg.\n';
  const {citedChunks}=buildEvidenceBundle('q',[0,50].map(start=>({content:text,
    metadata:{url,kind:'extracted_fact',excerpt:text,version:'v1',chunkId:'c',page:1,start,end:start+text.length}})));
  assert.equal(citedChunks.length,2);
  assert.equal(citedChunks[1].metadata.excerpt,text);
});
test('an incomplete quote cannot strip negation or table labels',async()=>{
  fixture.text='Do not use for children.';
  const decision=await run(extract('use for children.'));
  assert.ok(!decision.results.length || decision.results[0].content.includes('not use'));
  fixture.text='Product | Limit\nAlpha | 10 kg\nBeta | 90 kg';
  const row=await run({generateObject:async({stage})=>stage==='picker'?{picked_indices:[0]}:
    {items:[{id:0,quote:'10 kg',fact:'Beta | 10 kg'}]}});
  assert.match(row.results[0].content,/Alpha \| 10 kg/);
  assert.doesNotMatch(row.results[0].content,/Beta/);
});
test('rejected quote is distinguishable from a network failure or no match',async()=>{
  fixture.text='Limit: 10 kg.';
  const res=await run(extract('Limit: 90 kg.'));
  assert.equal(res.results.length,0);
  assert.equal(res.failedSources[0]?.status,'rejected_quote');
});
test('distinct PDF links and visible missing support',()=>{
  const sources=[3,17].map(page=>({metadata:{url,page}}));
  const segments=splitTextByCitations('A [1, 2] [99]',sources);
  assert.deepEqual(segments.filter(s=>s.type==='citation').map(s=>s.href),[url+'#page=3',url+'#page=17']);
  assert.match(segments.map(s=>s.value).join(''),/не подтвержд/i);
});
const embed=(key='v1',vec=[1,0])=>({indexIdentity:{providerId:'fixture',model:key,providerType:'local'},
  embedText:async texts=>texts.map(t=>t==='B'?[0,1]:t==='q2'?[1,.2]:vec)});
async function upload(texts,embeddingModel=embed(),type='text/plain'){
  const files=texts.map(t=>new File([t],'doc.'+(type==='text/plain'?'txt':'pdf'),{type}));
  return (await new Manager({embeddingModel}).processFiles(files)).map(f=>f.fileId);
}
test('one slot per fragment across queries, stable ties across same-named files',async()=>{
  const fileIds=await upload(['A','B']);
  const rows=await new Store({fileIds,embeddingModel:embed()}).query(['q','q2'],2);
  assert.deepEqual(rows.map(r=>r.content),['A','B']);
  const tied=await upload(['left','right']);
  const result=await new Store({fileIds:tied,embeddingModel:embed()}).query(['q'],2);
  assert.deepEqual(result.map(r=>r.metadata.fileId),tied);
});
test('PDF page identity survives action and evidence numbering',async()=>{
  fixture.pages=[3,17].map(num=>({num,text:'repeat'}));
  const fileIds=await upload(['pdf'],embed(),'application/pdf');
  const out=await ActionRegistry.execute('uploads_search',{queries:['repeat']},{fileIds,session:new Session(),embedding:embed()});
  const {citedChunks}=buildEvidenceBundle('repeat',out.results);
  assert.deepEqual(citedChunks.map(c=>[c.metadata.page,c.metadata.kind]),[[3,'upload'],[17,'upload']]);
});
for(const mode of ['different','legacy','dimension','corrupt']) test('safe local fallback for '+mode+' index',async()=>{
  const fileIds=await upload(['target']);
  const path=Manager.getFile(fileIds[0]).contentPath;
  const record=JSON.parse(readFileSync(path));
  if(mode==='legacy')delete record.manifest;
  if(mode==='corrupt')record.chunks[0].embedding=[null,1];
  writeFileSync(path,JSON.stringify(record));
  const embeddingModel=embed(mode==='different'?'v2':'v1',mode==='dimension'?[1,0,0]:[1,0]);
  let calls=0;
  const original=embeddingModel.embedText;
  embeddingModel.embedText=texts=>{calls++;return original(texts)};
  const rows=await new Store({fileIds,embeddingModel}).query(['target'],1);
  assert.equal(rows[0]?.metadata.retrieval,'lexical');
  if(mode!=='dimension')assert.equal(calls,0);
});
test('a failed rebuild preserves the old index and original, a successful rebuild can be rolled back',async()=>{
  const [id]=await upload(['Alpha']);
  const {contentPath,filePath}=Manager.getFile(id);
  const before=readFileSync(contentPath,'utf8');
  const broken=new Manager({embeddingModel:embed('v2',[Infinity,1])});
  await assert.rejects(async()=>broken.rebuild(id));
  assert.equal(Manager.getFile(id).contentPath,contentPath);
  const next=new Manager({embeddingModel:embed('v2')});
  await next.rebuild(id);
  assert.notEqual(Manager.getFile(id).contentPath,contentPath);
  assert.equal(readFileSync(contentPath,'utf8'),before);
  assert.equal(readFileSync(filePath,'utf8'),'Alpha');
  Manager.rollback(id);
  assert.equal(Manager.getFile(id).contentPath,contentPath);
});
test('unreadable index does not hide another attachment or silently look empty',async()=>{
  const fileIds=await upload(['good','bad']);
  writeFileSync(Manager.getFile(fileIds[1]).contentPath,'{');
  const out=await ActionRegistry.execute('uploads_search',{queries:['good']},{fileIds,session:new Session(),embedding:embed()});
  assert.deepEqual(out.results.map(c=>c.content),['good']);
  assert.equal(out.failedSources?.[0]?.status,'index_error');
});
test('saved chat blocks keep the file and source selection of that turn',async()=>{
  const saved=[];
  fixture.save=async value=>{saved.push(value);return {changes:1}};
  for(const sources of [['web'],[]]){
    const input=chatInput(writer('Answer'));
    input.config.sources=sources;
    input.config.fileIds=['example'];
    input.config.files=[{fileId:'example',name:'notes.txt'}];
    input.config.llm.streamText=async function*(args) {
      if(args.stage==='writer')yield {contentChunk:'Answer',done:true};
      else yield {toolCallChunk:[{id:'finish',name:'done',arguments:{}}]};
    };
    await new Chat().searchAsync(Session.createSession(),input);
  }
  const snapshots=saved.map(row=>row.responseBlocks.find(b=>b.type==='request')?.data);
  assert.deepEqual(snapshots.map(s=>s?.sources),[['web'],[]]);
  assert.deepEqual(snapshots[0].files,[{fileId:'example',name:'notes.txt'}]);
});
test('chat persists checked partial text and replays one final event after a writer disconnect',async()=>{
  const saved=[];
  fixture.save=async value=>{saved.push(value);return {changes:1}};
  const session=Session.createSession();
  await new Chat().searchAsync(session,chatInput({...writer(''),async *streamText(){
    yield {contentChunk:'Draft ',done:false};
    yield {contentChunk:'[99]',done:false};
    throw Error('private details');
  }}));
  assert.deepEqual(saved.map(row=>row.status),['partial']);
  const text=saved[0].responseBlocks.find(b=>b.type==='text').data;
  assert.match(text,/^Draft /);
  assert.doesNotMatch(JSON.stringify(saved),/\[99\]|private details/);
  const replay=await lines(session.chatResponse(new AbortController().signal));
  assert.deepEqual(replay.filter(e=>['messageEnd','error'].includes(e.type)),[
    {type:'messageEnd',status:'partial',reason:'interrupted',message:text},
  ]);
});
test('reconnect replays a terminal outcome without a second completion',async()=>{
  const session=Session.createSession();
  session.emit('end',{status:'partial',reason:'length',message:'part'});
  const response=await reconnect(new Request('http://localhost/reconnect'),{params:Promise.resolve({id:session.id})});
  assert.equal(response.status,200);
  assert.deepEqual(await lines(response),[{type:'messageEnd',status:'partial',reason:'length',message:'part'}]);
});
test('a stale database update cannot masquerade as success',async()=>{
  const session=Session.createSession();
  const events=[];
  fixture.save=async()=>({changes:0});
  session.subscribe((event,data)=>{if(event!=='data')events.push([event,data.reason])});
  await new Chat().searchAsync(session,chatInput(writer('response')));
  assert.deepEqual(events,[['error','storage_failed']]);
});
test('explicit stop aborts a stalled provider, persists stopped and can be replayed', {timeout:1200},async()=>{
  const session=Session.createSession();
  const controller=new AbortController();
  const states=[];
  let stop;
  fixture.save=async value=>{states.push(value.status);return {changes:1}};
  const job=new Chat().searchAsync(session,chatInput({generateObject:()=>new Promise(()=>{})}),{
    signal:controller.signal,abortController:controller,registerStop:fn=>stop=fn,cleanupStop:()=>{}});
  await new Promise(resolve=>setImmediate(resolve));
  await Promise.all([stop(),stop(),job]);
  session.subscribe((name,data)=>{if(name!=='data')states.push(name+':'+data.status)});
  assert.deepEqual(states,['stopped','end:stopped']);
});
const pdfPage=(num,text)=>({num,text,rawLength:text.length,looksLikeTable:false});
test('unrelated clinical terms cannot dominate a literal PDF query',async()=>{
  const pages=[...Array.from({length:12},(_,i)=>pdfPage(i+1,'Aspirin')),pdfPage(13,'Телескоп')];
  const result=await rankPdfPages(pages,'Телескоп',{topK:1,includeNeighbors:false});
  assert.equal(result.selected[0].num,13);
});
test('bounded PDF shortlist and windows include the tail of a long document',async()=>{
  const pages=Array.from({length:80},(_,i)=>pdfPage(i+1,'Background '+i));
  pages[79]=pdfPage(80,'background '.repeat(700)+'Telescope');
  const embedding={embedText:async batch=>batch.map(t=>/Телескоп|Telescope/.test(t)?[1,0]:[0,1])};
  const result=await rankPdfPages(pages,'Телескоп',{topK:1,candidateLimit:12,includeNeighbors:false,embedding});
  assert.equal(result.selected[0].num,80);
});
test('unavailable search and no matching quotation remain distinct in a final API response',async()=>{
  for(const stream of [false,true]) {
    fixture.llm={generateObject:async()=>({...classification,classification:{skipSearch:false}}),
      async *streamText(input){
        if(input.stage==='writer')yield {contentChunk:'No data',done:true};
        else yield {toolCallChunk:[{id:'s',name:'web_search',arguments:{queries:['timeout']}},{id:'d',name:'done',arguments:{}}]};
      }};
    const response=await POST(new Request('http://localhost/api/search',{method:'POST',
      body:JSON.stringify({sources:['web'],stream,query:'limit',chatModel:model,embeddingModel:model})}));
    const results=stream ? await lines(response) : [await response.json()];
    assert.equal(results.at(-1).status,'partial');
    assert.equal(results.at(-1).reason,'sources_unavailable');
    assert.equal(results.find(e=>e.failedSources)?.failedSources[0].status,'search_error');
  }
});
test('partial research errors do not stop mixed source batches',async()=>{
  const session=new Session();
  session.emitBlock({id:'test',type:'research',data:{subSteps:[]}});
  const outputs=await ActionRegistry.executeAll([
    {name:'web_search',arguments:{queries:['limit']}},{name:'missing_tool',arguments:{}}],
    {session,researchBlockId:'test',mode:'speed',embedding:embed(),llm:{},fileIds:[]});
  assert.equal(outputs[0].results.length,1);
  assert.equal(outputs[1].failedSources[0].status,'search_error');
});
test('one failed subquery cannot discard a successful search or expose vectors',async()=>{
  fixture.embedding=embed();
  const res=await run({},['limit','timeout'],'speed');
  assert.equal(res.results.length,1);
  assert.equal(res.failedSources.length,1);
  assert.ok(!('embedding' in res.results[0].metadata));
});
test('explicit academic choice is visible to classifier and tools',async()=>{
  const llm={generateObject:async input=>input.messages};
  const prompt=enabledSources=>classify({llm,enabledSources,chatHistory:[],query:'q'});
  assert.notDeepEqual(await prompt(['web']),await prompt(['academic']));
  const actions=ActionRegistry.getAvailableActions({classification,fileIds:[],mode:'speed',sources:['academic']});
  assert.ok(actions.some(a=>a.name==='academic_search'));
});
test('an explicit academic request uses only that route if a model skips or emits a disabled tool',async()=>{
  const observed=[];
  const initialSearch=fixture.search;
  fixture.search=async q=>{observed.push(q);return initialSearch(q)};
  fixture.embedding=embed();
  fixture.llm={generateObject:async()=>structuredClone(classification),
    async *streamText(input){
      if(input.stage==='writer')yield {contentChunk:'Limit [1]',done:true};
      else yield {toolCallChunk:[{id:'w',name:'web_search',arguments:{queries:['wrong']}},{id:'d',name:'done',arguments:{}}]};
    }};
  try {
    const res=await POST(new Request('http://localhost/api/search',{method:'POST',
      body:JSON.stringify({sources:['academic'],query:'Найди статью про limit',chatModel:model,embeddingModel:model})}));
    assert.equal((await res.json()).sources.length,1);
    assert.deepEqual(observed,['Найди статью про limit']);
  } finally {fixture.search=initialSearch}
});
const paperTitle='Attention Is All You Need';
const dateline='[Submitted on 12 Jun 2017 (v1), last revised 2 Aug 2023 (this version, v7)]';
const abstractPage=(url,arxivDateline=dateline)=>({url,status:'ok',kind:'html',title:paperTitle,
  content:'# '+paperTitle+' - '+url+'\n'+arxivDateline+'\nSome abstract.',arxivDateline});
const paperQuestion='Найди на arXiv научную статью '+paperTitle+'. Назови год первой публикации и дай ссылку [номер].';
const paper={url:'http://arxiv.org/abs/1706.03762v7',title:paperTitle,engine:'arxiv',
  content:'We propose a new simple network architecture.',publishedDate:'2017-06-12T17:57:34',updated:'2023-08-02T00:00:00Z'};
const review={url:'https://arxiv.org/abs/2306.00001',title:paperTitle+' revisited',
  content:'The 2017 paper '+paperTitle+' is widely cited.',engine:'arxiv',publishedDate:'2023-06-01T00:00:00Z'};
async function academic(t,results,{question=paperQuestion,mode='balanced',scrape,queries=['survey'],signal,quotes=[]}={}) {
  const session=new Session();
  session.emitBlock({id:'test',type:'research',data:{subSteps:[]}});
  t.mock.method(fixture,'search',async()=>({results}));
  fixture.scrape=scrape;
  t.after(()=>{delete fixture.scrape});
  const llm={generateObject:async ({stage})=>stage==='picker'?{picked_indices:[]}:{items:quotes}};
  const output=await ActionRegistry.execute('academic_search',{queries},{session,researchBlockId:'test',mode,
    embedding:embed(),llm,originalQuery:question,fileIds:[],signal});
  return buildEvidenceBundle(question,output.results,output.failedSources);
}
test('arXiv title search reaches the writer, streamed sources and final year check with the same index',async t=>{
  const requests=[];
  t.mock.method(fixture,'search',async(q,opts)=>{
    requests.push([q,opts]);
    return {results:q.includes('"'+paperTitle+'"')?[paper]:[review]};
  });
  let prompt;
  fixture.embedding=embed();
  fixture.llm={generateObject:async()=>structuredClone(classification),async *streamText(input){
    if(input.stage==='writer'){
      prompt=input.messages[0].content;
      yield {contentChunk:'Первая публикация в 2017 году [1].',done:true};
    } else yield {toolCallChunk:[{id:'a',name:'academic_search',arguments:{queries:['survey','attention overview','background']}},
      {id:'d',name:'done',arguments:{}}]};
  }};
  const response=await POST(new Request('http://localhost/api/search',{method:'POST',body:JSON.stringify({
    sources:['academic'],stream:true,query:paperQuestion,optimizationMode:'balanced',chatModel:model,embeddingModel:model})}));
  const events=await lines(response);
  const hits=events.find(e=>e.type==='sources').data;
  assert.ok(requests.length<=3 && requests.every(([,opts])=>opts.engines.every(e=>['arxiv','google scholar','pubmed'].includes(e))));
  assert.ok(requests.some(([q,opts])=>q.includes('ti:"'+paperTitle+'"') && opts.engines.join(',')==='arxiv'));
  assert.match(hits[0].metadata.url,/\/abs\/1706\.03762/);
  assert.match(hits[0].metadata.excerpt,/2017-06-12/);
  assert.ok(prompt.includes(hits[0].content));
  assert.match(prompt,/<result index="1"[^>]*1706\.03762[^>]*>[^<]*2017-06-12/);
  assert.equal(events.at(-1).status,'completed');
  assert.match(events.at(-1).message,/2017 году \[1\]/);
  assert.equal(checkAnswer('Опубликована в 2023 году [1].',hits).reason,'conflicting_evidence');
});
test('arXiv exact title outranks twenty reviews and an undated duplicate even with a lower similarity',async t=>{
  const rows=Array.from({length:20},(_,i)=>({...review,url:'https://arxiv.org/abs/2306.'+(10000+i)}));
  const {citedChunks}=await academic(t,[...rows,{...paper,engine:'google scholar',publishedDate:'2023-01-02'},
    {...paper,title:'Attention  Is All You Need',content:'B'}],{mode:'speed'});
  assert.equal(citedChunks.length,20);
  assert.match(citedChunks[0].metadata.url,/1706\.03762/);
  assert.match(citedChunks[0].content,/2017-06-12/);
  assert.doesNotMatch(citedChunks[0].content,/2023/);
});
test('arXiv exact ID uses the record date, never digits from the ID, an update or a similar title',async t=>{
  const original={...paper,title:'Other paper',url:'https://arxiv.org/abs/1912.12345v3',publishedDate:'2020-01-01T00:00:00Z'};
  const {citedChunks}=await academic(t,[review,original],{question:'First submission year of arXiv:1912.12345?'});
  assert.equal(citedChunks[0].metadata.title,original.title);
  assert.equal(checkAnswer('Submitted in 2020 [1].',citedChunks).status,'completed');
  assert.equal(checkAnswer('arXiv:1912.12345 was submitted in 2020 [1].',citedChunks).status,'completed');
  for(const year of [2019,2023]) assert.equal(checkAnswer('Submitted in '+year+' [1].',citedChunks).reason,'conflicting_evidence');
});
test('arXiv first submission cannot be supported by an unrelated year in the abstract',async t=>{
  const title='Orbits of Distant Moons';
  const {citedChunks}=await academic(t,[{...paper,title,content:'A data set from 2015 was reprocessed in 2023.',
    publishedDate:'2021-02-03T09:42:41',url:'https://arxiv.org/abs/2102.00123v2'}],
    {question:'Когда впервые опубликована «'+title+'» на arXiv?'});
  assert.equal(checkAnswer('Первая публикация в 2021 году [1].',citedChunks).status,'completed');
  for(const year of [2015,2023])assert.equal(checkAnswer('Первая публикация в '+year+' году [1].',citedChunks).reason,'conflicting_evidence');
});
test('arXiv missing submission cannot be replaced by the revision date in a snippet',async t=>{
  const {citedChunks,bundle}=await academic(t,[{...paper,publishedDate:null,content:'Last revised 2 Aug 2023.'}],{
    scrape:async url=>({url,status:'timeout'}),
  });
  assert.equal(citedChunks.length,1);
  assert.equal(bundle.failed_sources[0].status,'timeout');
  assert.equal(checkAnswer('2023 [1]',citedChunks).reason,'conflicting_evidence');
});
test('arXiv optional record read respects cancellation',async t=>{
  const controller=new AbortController();
  await assert.rejects(academic(t,[{...paper,publishedDate:null}],{signal:controller.signal,scrape:async()=>{
    controller.abort();
    throw controller.signal.reason;
  }}),{name:'AbortError'});
});
test('arXiv uses only the original submission line when the result came from a different engine',async t=>{
  const reads=[];
  const {bundle,citedChunks}=await academic(t,[{...paper,engine:'google scholar',url:'https://arxiv.org/pdf/1706.03762v7.pdf',publishedDate:'2023-08-02'}],{
    scrape:async(url,options)=>{
      reads.push({url,options});
      return abstractPage(url);
    }});
  assert.deepEqual(reads.map(r=>r.url),['https://arxiv.org/abs/1706.03762']);
  assert.equal(reads[0].options.disablePlaywrightFallback,true);
  assert.match(formatEvidenceForWriter(bundle),/Submitted on 12 Jun 2017/);
  assert.equal(checkAnswer('2017 [1]',citedChunks).status,'completed');
  assert.equal(checkAnswer('2023 [1]',citedChunks).reason,'conflicting_evidence');
});
test('arXiv quality retains a located first submission even if the picker ignores the primary record',async t=>{
  const {citedChunks}=await academic(t,[review,paper],{mode:'quality',scrape:async url=>abstractPage(url),
    quotes:[{id:0,quote:dateline}]});
  const source=citedChunks[0];
  assert.ok(source?.metadata.chunkId);
  assert.match(source.metadata.excerpt,/Submitted on 12 Jun 2017/);
  assert.equal(source.metadata.end-source.metadata.start,source.metadata.excerpt.length);
  assert.equal(abstractPage(source.metadata.url).content.slice(source.metadata.start,source.metadata.end),source.metadata.excerpt);
  assert.doesNotMatch(source.content,/2023/);
  for(const chunk of citedChunks)assert.equal(checkAnswer('Впервые опубликована в 2023 году [1].',[chunk]).reason,'conflicting_evidence');
});
test('arXiv title lookup failure leaves other academic engines available',async t=>{
  t.mock.method(fixture,'search',async(q,opts)=>{
    if(opts.engines.length===1)throw Error('offline');
    return {results:[review]};
  });
  const llm={async *streamText(){yield {toolCallChunk:[{id:'d',name:'done',arguments:{}}]}}};
  const res=await new Researcher().research(new Session(),{config:{...config(llm),sources:['academic'],embedding:embed()},
    classification,followUp:paperQuestion,chatHistory:[]});
  assert.deepEqual(res.searchFindings.map(c=>c.metadata.url),[review.url]);
  assert.equal(res.failedSources[0].status,'search_error');
});
for(const failure of ['timeout','revised only','different paper','invalid date','different title']) test('arXiv rejects unverified dates and retains other results on '+failure,async t=>{
  const {citedChunks,bundle}=await academic(t,[{...paper,publishedDate:'2017-02-30T00:00:00Z'},review],{scrape:async url=>{
    if(failure==='timeout')throw Error('timeout');
    if(failure==='different title')return {...abstractPage(url),title:review.title};
    return abstractPage(failure==='different paper'?review.url:url,
      failure==='revised only'?'[Revised on 2 Aug 2023 (v2)]':failure==='invalid date'?'[Submitted on 31 Feb 2017]':'[Submitted on 12 Jun 2017]');
  }});
  assert.equal(bundle.failed_sources.length,1);
  assert.ok(citedChunks.some(c=>c.metadata.url.includes('2306.00001')));
  const source=citedChunks.find(c=>c.metadata.url.includes('1706.03762'));
  assert.ok(source);
  for(const year of [2017,2023])assert.equal(checkAnswer(year+' [1]',[source]).reason,'conflicting_evidence');
});
test('an unrelated host and a mere mention cannot trigger an arXiv record read',async t=>{
  let reads=0;
  const {citedChunks}=await academic(t,[{...paper,url:'https://arxiv.org.example.com/abs/1706.03762'},review],
    {scrape:async()=>{reads++;throw Error('unexpected read')}});
  assert.equal(reads,0);
  assert.doesNotMatch(citedChunks.find(c=>c.metadata.title===paperTitle).content,/2017/);
});
test('an invented URL cannot replace the requested URL or enable fetching with all sources off',async()=>{
  fixture.text='Example page';
  const llm={async *streamText(){yield {toolCallChunk:[
    {id:'url',name:'scrape_url',arguments:{urls:['https://example.org/other']}},
    {id:'done',name:'done',arguments:{}}]}}};
  for(const [followUp,expected] of [['Read '+url,[url]],['Explain this',[]]]){
    const result=await new Researcher().research(new Session(),{config:config(llm),
      classification:{...classification,classification:{skipSearch:false}},followUp,chatHistory:[]});
    assert.deepEqual(result.searchFindings.map(r=>r.metadata.url),expected);
  }
});
test('Reddit-only ranking filters unrelated hosts before the result cap',async()=>{
  const initial=fixture.search;
  const reddit='https://www.reddit.com/r/example/';
  fixture.search=async()=>({results:[...Array.from({length:20},(_,i)=>({url:url+i,title:'Doc',content:'limit'})),
    {url:reddit,title:'Post',content:'limit'}]});
  const llm={async *streamText(){yield {toolCallChunk:[{id:'d',name:'done',arguments:{}}]}}};
  try {
    const result=await new Researcher().research(new Session(),{config:{...config(llm),embedding:embed(),sources:['discussions']},
      classification,followUp:'Найди на Reddit',chatHistory:[]});
    assert.deepEqual(result.searchFindings.map(r=>r.metadata.url),[reddit]);
  } finally {fixture.search=initial;}
});
test('greetings skip search even if a source is selected',async()=>{
  let researchCalls=0;
  fixture.llm={generateObject:async()=>structuredClone(classification),
    async *streamText(input){
      if(input.stage==='writer')yield {contentChunk:'Привет!',done:true};
      else {researchCalls++;yield {toolCallChunk:[]}}
    }};
  const res=await POST(new Request('http://localhost/api/search',{method:'POST',
    body:JSON.stringify({sources:['academic'],query:'Привет!',chatModel:model,embeddingModel:model})}));
  assert.equal((await res.json()).status,'completed');
  assert.equal(researchCalls,0);
});
test('an explicit attachment request uses a local file when the model only says done',async()=>{
  const fileIds=await upload(['limit']);
  const llm={async *streamText(){yield {toolCallChunk:[{id:'d',name:'done',arguments:{}}]}}};
  const result=await new Researcher().research(new Session(),{config:{...config(llm),fileIds,embedding:embed()},
    classification,followUp:'Найди limit в файле',chatHistory:[]});
  assert.equal(result.searchFindings[0]?.metadata.fileId,fileIds[0]);
});
test('a repeated query in one tool batch is executed once',async()=>{
  let calls=0;
  const initial=fixture.search;
  fixture.search=async q=>{calls++;return initial(q)};
  const llm={async *streamText(){yield {toolCallChunk:[
    {id:'a',name:'web_search',arguments:{queries:['limit','limit']}},
    {id:'b',name:'web_search',arguments:{queries:['limit']}},{id:'d',name:'done',arguments:{}}]}}};
  try {
    await new Researcher().research(new Session(),{config:{...config(llm),embedding:embed(),sources:['web']},
      classification:{...classification,classification:{skipSearch:false}},followUp:'limit',chatHistory:[]});
    assert.equal(calls,1);
  } finally {fixture.search=initial}
});
test('done in the same batch does not discard the search',async()=>{
  fixture.embedding=embed();
  const llm={async *streamText(){yield {toolCallChunk:[
    {id:'s',name:'web_search',arguments:{queries:['limit']}},{id:'d',name:'done',arguments:{}}]}}};
  const result=await new Researcher().research(new Session(),{config:{...config(llm),sources:['web']},
    classification:{...classification,classification:{skipSearch:false}},followUp:'limit',chatHistory:[]});
  assert.equal(result.searchFindings.length,1);
});
