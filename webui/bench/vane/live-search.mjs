// Run only against compose.live.yaml. Never read a real chat or a credential.
import assert from 'node:assert/strict';
const base = 'http://127.0.0.1:3131/api/';
const [model = 'deepseek-v4.1-flash:free', ...cases] = process.argv.slice(2);
const local = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const settings = {
  chatModel: {providerId: 'review-harbor', key: model},
  embeddingModel: {providerId: 'review-local', key: local},
};
const tests = {
  web: {mode:'speed', sources:['web'], stream:false,
    query:'Найди на сайте NASA дату запуска Voyager 1. Кратко, с номером источника в квадратных скобках.',
    fact:/5\s+сентября\s+1977/i, host:/(^|\.)nasa\.gov$/, support:/1977/},
  academic: {mode:'balanced', sources:['academic'], stream:true,
    query:'Найди на arXiv научную статью Attention Is All You Need. Назови год первой публикации и дай ссылку [номер].',
    fact:/2017/, host:/(^|\.)arxiv\.org$/, support:/Attention Is All You Need/i},
  direct: {mode:'quality', sources:[], stream:true,
    query:'Прочитай https://www.rfc-editor.org/rfc/rfc9110.html и назови английское название кода 404 из раздела 15.5.5. Приведи ссылку [номер].',
    fact:/Not Found/i, host:/(^|\.)rfc-editor\.org$/, support:/404\s*Not Found/i},
};
function post(path, body) {
  return fetch(base+path,{method:'POST',signal:AbortSignal.timeout(315000),
    headers:{'content-type':'application/json'},body:JSON.stringify(body)});
}
async function events(response, terminal) {
  assert.equal(response.status,200,'stream HTTP '+response.status);
  assert.match(response.headers.get('content-type') || '',/^application\/x-ndjson/);
  const rows=(await response.text()).trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(rows.filter(row=>[terminal,'error'].includes(row.type)).length,1,'terminal count');
  const end=rows.at(-1);
  assert.equal(end.type,terminal,'terminal '+(end.reason ?? end.type));
  return rows;
}
function references(message, sources) {
  const ids=Array.from(message.matchAll(/\[(\d+)\]/g),m=>Number(m[1]));
  assert.ok(ids.length && ids.every(n=>n>=1 && n<=sources.length),'missing or out-of-range citation');
  return [...new Set(ids)].map(n=>sources[n-1]);
}
async function search(name) {
  const {mode,sources,stream,query,fact,host,support}=tests[name];
  const response=await post('search',{...settings,optimizationMode:mode,sources,stream,query});
  const rows=stream ? await events(response,'done') : [await response.json()];
  const end=rows.at(-1);
  const evidence=rows.find(row=>row.type==='sources');
  const hits=evidence?.data ?? end.sources ?? [];
  const failures=(evidence?.failedSources ?? end.failedSources ?? []).map(f=>f.status);
  console.log(JSON.stringify({name,http:response.status,status:end.status,reason:end.reason,
    answer:end.message?.slice(0,350),hits:hits.length,failures}));
  assert.equal(response.status,200);
  if (stream) {
    assert.equal(rows[0].type,'init');
    assert.ok(rows.some(row=>row.type==='response'));
    assert.ok(rows.filter(row=>row.type==='response').every(row=>row.provisional===true));
  }
  assert.ok(fact.test(end.message),'expected fact absent');
  assert.ok(!failures.includes('embedding_error'),'embedding failed');
  const cited=references(end.message,hits);
  console.log(JSON.stringify(cited.map(({metadata:m})=>({host:new URL(m.url).hostname,
    kind:m.kind,excerpt:m.excerpt?.slice(0,180),start:m.start,end:m.end}))));
  assert.ok(cited.some(({metadata:m})=>host.test(new URL(m.url).hostname) && support.test(m.excerpt+' '+m.title)),
    'expected supporting document absent from citations');
  if (name==='academic') {
    const original=({metadata:m})=>{
      const url=new URL(m.url);
      return host.test(url.hostname) && /^\/(?:abs|pdf|html)\/1706\.03762(?:v\d+)?(?:\.pdf)?\/?$/.test(url.pathname);
    };
    assert.ok(hits.some(original),'primary paper absent from retrieval');
    assert.ok(cited.some(original),'citation points only to secondary literature');
    console.log('Primary citation verified: arXiv 1706.03762');
  }
  assert.equal(end.status,'completed');
  if (name==='direct') assert.ok(cited.some(({metadata:m})=>m.kind==='extracted_fact' &&
    m.chunkId && m.version && m.start>=0 && m.end-m.start===m.excerpt.length && support.test(m.excerpt)),
    'missing located quote');
}
async function upload() {
  const text='📦 Контрольная карточка Т-17. Допустимая масса посылки составляет 10 кг.';
  const form=new FormData();
  form.set('files',new File([text],'limits.txt',{type:'text/plain'}));
  form.set('embedding_model_key',local);
  form.set('embedding_model_provider_id',settings.embeddingModel.providerId);
  const uploaded=await fetch(base+'uploads',{method:'POST',body:form,signal:AbortSignal.timeout(60000)});
  assert.equal(uploaded.status,200,'upload failed');
  const {files:[{fileId}]}=await uploaded.json();
  const chatId=crypto.randomUUID();
  const message={chatId,messageId:crypto.randomUUID(),content:'Какая допустимая масса посылки по карточке Т-17 во вложении? Дай только число с единицами и ссылку [номер].'};
  const rows=await events(await post('chat',{...settings,optimizationMode:'speed',sources:[],files:[fileId],message}),'messageEnd');
  const end=rows.at(-1);
  console.log(JSON.stringify({name:'upload',status:end.status,answer:end.message?.slice(0,160)}));
  assert.equal(end.status,'completed');
  assert.ok(/\b10\s*кг/i.test(end.message) && !/90/.test(end.message),'incorrect weight');
  const saved=await (await fetch(base+'chats/'+chatId)).json();
  const [turn]=saved.messages;
  assert.equal(turn.status,end.status);
  assert.equal(turn.responseBlocks.find(b=>b.type==='text').data,end.message);
  const hits=turn.responseBlocks.find(b=>b.type==='source').data;
  assert.equal(hits.length,1);
  const [{metadata:m}]=references(end.message,hits);
  assert.equal(m.fileId,fileId);
  assert.equal(m.retrieval,'vector');
  assert.equal(text.slice(m.start,m.end),m.excerpt);
  assert.equal(m.excerpt,text);
  const replay=await events(await post('reconnect/'+turn.backendId,{}),'messageEnd');
  assert.deepEqual(replay.at(-1),end);
  console.log('Review chat for the browser check:',chatId);
}
const selected=cases.length ? cases : [...Object.keys(tests),'upload'];
assert.ok(selected.every(name=>Object.hasOwn(tests,name) || name==='upload'),'unknown case');
const {providers}=await (await fetch(base+'providers')).json();
assert.equal(providers.filter(p=>p.type==='transformers').length,1,'expected one local provider');
assert.ok(providers.some(p=>p.id===settings.chatModel.providerId && p.chatModels.some(m=>m.key===model)), 'review provider missing');
assert.ok(providers.some(p=>p.id===settings.embeddingModel.providerId &&
  p.embeddingModels.some(m=>m.key===local && m.downloadStatus==='downloaded')), 'local Q8 cache missing');
for (const name of selected) {
  const start=performance.now();
  try {
    if (name==='upload') await upload(); else await search(name);
    console.log('PASS',model,name,Math.round(performance.now()-start)+' ms');
  } catch (error) {
    console.error('FAIL',model,name,Math.round(performance.now()-start)+' ms',error.message.slice(0,180));
    process.exitCode=1;
  }
}
