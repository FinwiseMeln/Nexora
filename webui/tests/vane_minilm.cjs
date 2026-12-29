// From /home/vane: node --input-type=commonjs - < vane_minilm.cjs
// Use the installed registry, pipeline and search filter. Substitute only the
// incoming search hits. Neither a chat provider nor a real search is required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const key = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const cache = 'node_modules/@huggingface/transformers/.cache/'+key;
const titles = ['Как поменять модель в Vane? Инструкция по настройке',
  'Як змінити модель у Vane?', 'Выбор модели в настройках Vane',
  'В каком городе находится музей?', 'How to change the model in Vane'];
const questions = ['Как поменять модель в Vane?', 'How to change the model in Vane?'];
const dot = (a,b) => a.reduce((s,x,i)=>s+x*b[i],0);
const values = xs => xs.map(x=>Number(x.toFixed(6)));
const net = [];
global.fetch = async () => {net.push(1);throw Error('Unexpected network call')};

async function run() {
  assert.deepEqual(fs.readdirSync(cache+'/onnx'),['model_quantized.onnx']);
  const tmp=fs.mkdtempSync('/tmp/vane-minilm-');
  process.env.DATA_DIR=tmp;
  fs.mkdirSync(tmp+'/data');
  fs.writeFileSync(tmp+'/data/config.json',JSON.stringify({version:1,setupComplete:true,
    preferences:{},search:{},personalization:{},modelProviders:[
      {id:'local',type:'transformers',name:'Transformers',config:{},chatModels:[],embeddingModels:[]}
    ]}));
  await require('./.next/server/app/api/chat/route.js');
  const runtime=require('./.next/server/webpack-runtime.js');
  const Registry=runtime(16505).A;
  const model=()=>new Registry().loadEmbeddingModel('local',key);
  const registry=new Registry();
  const local=(await registry.getActiveProviders()).find(p=>p.id==='local');
  assert.equal(local.embeddingModels[0].key,key);
  const embedding=await model();
  const start=performance.now();
  const queries=await Promise.all(questions.map(async q=>(await embedding.embedText([q]))[0]));
  const coldMs=Math.round(performance.now()-start);
  const docs=await Promise.all(titles.map(async content=>(await embedding.embedChunks([{content}]))[0]));
  for(const v of [...queries,...docs]) {
    assert.equal(v.length,384);
    assert.ok(Math.abs(dot(v,v)-1)<1e-5);
  }
  const scores=queries.map(q=>values(docs.map(d=>dot(q,d))));
  assert.ok(Math.abs(scores[0][4]-.927)<.001);
  assert.ok(Math.abs(scores[0][3]+.0207)<.001);
  const stub={n:async()=>({results:[titles[4],titles[3],titles[4]].map((title,i)=>({
    title,url:'https://example.invalid/'+i,content:title
  }))})};
  const inject=id=>id===56471?stub:runtime(id);
  inject.d=runtime.d;
  const search={};
  runtime.m[40824]({},search,inject);
  const runs=[];
  for(const mode of ['balanced','speed','balanced']) {
    const block={id:'test',data:{subSteps:[]}};
    const hits=await search.k({mode,queries:[questions[0]],embedding:await model(),
      researchBlock:block,session:{updateBlock(){}}});
    const filtered=block.data.subSteps.find(step=>step.type==='search_results').reading;
    // The upstream silent fallback on embedding errors would pass all 3 hits.
    assert.equal(filtered.length,2);
    assert.equal(hits.length,1);
    assert.equal(hits[0].content,titles[4]);
    runs.push({mode,input:3,filtered:filtered.length,unique:hits.length});
  }
  assert.equal(net.length,0);
  console.log(JSON.stringify({key,dimensions:384,coldMs,scores,firstVsThird:dot(docs[0],docs[2]),
    runs,fetches:net.length,nodePeakKiB:process.resourceUsage().maxRSS,
    containerPeakBytes:Number(fs.readFileSync('/sys/fs/cgroup/memory.peak','utf8'))}));
}
run().then(()=>process.exit(0),err=>{console.error(err);process.exit(1)});
