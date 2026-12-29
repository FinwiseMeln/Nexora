// node webui/tests/vane_embeddings.cjs <directory with 136.js, 68.js and client.js>
// The JS comes from the pinned Vane build, before or after /lab/boot.sh.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(process.argv[2], file+'.js'), 'utf8');
const key = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const old = 'Xenova/all-MiniLM-L6-v2';
const label = 'MiniLM L12 Q8';
const other = 'mixedbread-ai/mxbai-embed-large-v1';

function adapter(id) {
  const source = read(id);
  const [begin, end, name] = id === 136 ? ['class I extends g{', 'class M extends r{', 'L']
                                        : ['class ro extends dR{', 'class rs extends qB{', 'rr'];
  const start = source.indexOf(begin), stop = source.indexOf(end,start);
  assert.ok(start>=0 && stop>start);
  const calls = [], runs = [];
  const pipeline = async (task, model, opts) => {
    calls.push({task,model,opts});
    return async (texts,opts) => { runs.push({texts,opts}); return {tolist:()=>[[1]]}; };
  };
  const config = () => ({embeddingModels:[{key:'user/own-model'}]});
  class Base { constructor(id) {this.id=id;} }
  const Provider = vm.runInNewContext(source.slice(start,stop)+';'+name,
    {g:Base,dR:Base,j:{A:Base},dV:Base,d:{LB:config},a3:config,c:()=>({pipeline})});
  return {provider:new Provider('local'),runs,calls};
}
for (const id of [136,68]) {
  test(id+' lists Q8 first, keeps alternatives, drops L6', async()=>{
    const {provider}=adapter(id);
    const {embedding}=await provider.getModelList();
    assert.equal(embedding[0].key,key);
    assert.equal(embedding[0].name,label);
    assert.deepEqual(Array.from(embedding,m=>m.key),[key,other,'Xenova/nomic-embed-text-v1','user/own-model']);
  });
  test(id+' uses one Q8 pipeline for text, documents and a stale local tab', async()=>{
    const {provider,runs,calls}=adapter(id);
    const a=await provider.loadEmbeddingModel(key), b=await provider.loadEmbeddingModel(old);
    await Promise.all([a.embedText(['a']),b.embedChunks([{content:'b'}])]);
    assert.equal(calls.length,1);
    assert.equal(calls[0].task,'feature-extraction');
    assert.equal(calls[0].model,key);
    assert.equal(calls[0].opts.dtype,'q8');
    assert.deepEqual(runs.map(r=>r.texts[0]).sort(),['a','b']);
    assert.ok(runs.every(r=>r.opts.pooling==='mean' && r.opts.normalize===true));
  });
  test(id+' leaves other Transformers models in fp32',async()=>{
    const {provider,calls}=adapter(id);
    await (await provider.loadEmbeddingModel(other)).embedText(['example']);
    assert.equal(calls[0].opts.dtype,'fp32');
    assert.equal(calls[0].model,other);
  });
}

const client = read('client');
const start=client.indexOf('let h=async(e,t,r,a)=>{try{let a=localStorage.getItem("chatModelKey")');
const stop=client.indexOf(',p=async(e,t,r,a,s,l,d,o)=>',start);
assert.ok(start>=0 && stop>start);
async function check(providerId,modelKey,expectedId,expectedKey) {
  const providers=[
    {id:'vane-token-harbor',chatModels:[{key:'first'},{key:'second'}],embeddingModels:[{key:'mxbai-embed-large-v1'}]},
    {id:'ollama',chatModels:[],embeddingModels:[{key:'vane-embed:4b'}]},
    {id:'local',chatModels:[],embeddingModels:[{key},{key:other}]},
  ];
  const data={chatModelProviderId:'vane-token-harbor',chatModelKey:'second',
              embeddingModelProviderId:providerId,embeddingModelKey:modelKey};
  const localStorage={getItem:k=>data[k]??null,setItem:(k,v)=>data[k]=v};
  const init=vm.runInNewContext(client.slice(start,stop)+';h',{
    localStorage,fetch:async()=>Response.json({providers}),i:{o:{error:assert.fail}}});
  let choice,ready;
  await init(()=>{},v=>choice=v,v=>ready=v,assert.fail);
  assert.equal(ready,true);
  assert.equal(data.chatModelKey,'second');
  assert.equal(data.chatModelProviderId,'vane-token-harbor');
  assert.equal(choice.providerId,expectedId);
  assert.equal(choice.key,expectedKey);
  assert.equal(data.embeddingModelKey,expectedKey);
  assert.equal(data.embeddingModelProviderId,expectedId);
}
test('new browser starts with local Q8 regardless of provider order',()=>check(null,null,'local',key));
test('old Transformers selection migrates',()=>check('local',old,'local',key));
test('invalid manual L6 in Token Harbor migrates',()=>check('vane-token-harbor','all-MiniLM-L6-v2','local',key));
test('Ollama choice survives reload',()=>check('ollama','vane-embed:4b','ollama','vane-embed:4b'));
test('an explicit alternative survives reload',()=>check('local',other,'local',other));
