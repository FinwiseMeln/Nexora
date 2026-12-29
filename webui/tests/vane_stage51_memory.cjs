// Run in the isolated bench with source mounted at /home/vane/lab.
const fs=require('node:fs'),ts=require('typescript'),assert=require('node:assert/strict');
require.extensions['.ts']=(m,p)=>m._compile(ts.transpileModule(fs.readFileSync(p,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,p);
const pdf=require('./lab/scraper/pdf.ts');
const Embedding=require('./lab/models/providers/transformers/transformerEmbedding.ts').default;
const {selectPassages}=require('./lab/agents/search/researcher/passages.ts');
const {splitText}=require('./lab/utils/splitText.ts');
const embedding=new Embedding({model:'Xenova/paraphrase-multilingual-MiniLM-L12-v2'});
const t=performance.now(),counts={parse:0,rank:0};
const mem=k=>+(Number(fs.readFileSync('/sys/fs/cgroup/memory.'+k))/1048576).toFixed(1);
function mark(stage){console.log(stage,Math.round(performance.now()-t),mem('current'),mem('peak'),Math.round(process.memoryUsage.rss()/1048576))}
for(const [name,stage] of [['extractPdfPages','parse'],['rankPdfPages','rank']]){
 const fn=pdf[name];
 pdf[name]=async(...args)=>{
   const id=stage+(++counts[stage]);
   mark(id+'-start');
   const result=await fn(...args);
   mark(id+'-end');
   if(stage==='rank')assert.equal(result.method,'embedding');
   return result;
 };
}
const Scraper=require('./lab/scraper.ts').default;
const query='Рекомендуется ли аспирин для первичной профилактики сердечно-сосудистых заболеваний у людей старше 70 лет? Укажите уровень доказательности и дату гайдлайна';
const signal=new AbortController().signal;
let downloads=0;
async function read(id){
 const url='https://93.184.216.34/'+id+'.pdf';
 const r=await Scraper.scrape(url,{mode:'quality',signal,query,embedding,fetchImpl:async()=>{
   downloads++;
   const raw=fs.readFileSync('/fixture.pdf');
   mark('read-'+id);
   return new Response(id==='variant'?Buffer.concat([raw,Buffer.from('\n% fixture copy\n')]):raw,
     {headers:{'content-type':'application/pdf'}});
 }});
 assert.equal(r.status,'ok',r.error);
 if(process.env.EXPECT)for(const n of [65,82])assert.ok(r.selectedPages.some(p=>p.num===n));
 mark('selection-start');
 const chosen=selectPassages(r.selectedPages.flatMap(p=>splitText(p.text,720,60).map(text=>({text,page:p.num}))),query,['aspirin antiplatelet primary prevention']);
 assert.ok(chosen.length);
 console.log('pages',r.selectedPages.map(p=>p.num).join(','),'chosen',chosen.map(p=>p.page).join(','));
 mark('selection-end');
}
(async()=>{
 mark('start-ms-current-peak-rss');
 await Promise.all([read('original'),read(process.env.VARIANT?'variant':'mirror')]);
 if(process.env.EXPECT){
   await read('original');
   assert.equal(downloads,2);
   assert.equal(counts.parse,Number(process.env.EXPECT));
 }
 console.log(counts);
 if(process.env.EXPECT)assert.equal(counts.rank,Number(process.env.EXPECT));
})().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
