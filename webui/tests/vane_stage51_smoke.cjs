const fs = require('node:fs');
const chat=fs.readFileSync('webui/tests/vane_chat.cjs','utf8');
const header=chat.slice(0,chat.indexOf('const seen=')).replace('search:{}',"search:{searxngURL:'http://search.invalid'}");
process.stdout.write(header+ `
const phases=[];
const verify=${process.argv.includes('--verify') || process.argv.includes('--reject')};
const reject=${process.argv.includes('--reject')};
const row='III Harm B-R. Routine use of the example treatment is discouraged for adults older than 70 years.';
const date='Published online March 17, 2019.';
const title='2019 Example Guideline on Prevention';
let rounds=0,fetches=0;
const object = o=>Response.json({choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(o)}}]});
const stream = delta=>new Response('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:'stop'}]})+'\\n\\ndata: [DONE]\\n\\n',{headers:{'content-type':'text/event-stream'}});
global.fetch=async(url,opts)=>{
 if(verify && String(url).includes('/search?')) return Response.json({results:[{url:'https://pmc.ncbi.nlm.nih.gov/story',title,content:'guideline'}],suggestions:[]});
 if(verify && String(url).includes('/story')){
   fetches++;
   return new Response('<html><title>'+title+'</title><body><article><p>'+date+' '+row+' '+'Background text. '.repeat(60)+'</p></article></body></html>',{headers:{'content-type':'text/html'}});
 }
 if(String(url).includes('/search?'))return Response.json({results:[{url:'https://93.184.216.34/story',title:'Example',content:'fact'}],suggestions:[]});
 if(String(url).includes('/story')){
 fetches++;return new Response('<html><title>Article</title><body><article><p>'+Array.from({length:1400},(_,i)=>'Background section '+i+' has an unrelated paragraph. ').join('')+'topic: Original verified quote in context. III: Harm C-LD </p></article></body></html>',{headers:{'content-type':'text/html'}})}
 const stage=new Headers(opts.headers).get('x-vane-stage');
 phases.push(stage);
 if(stage==='classifier')return object({standaloneFollowUp:'topic',classification:{skipSearch:false,personalSearch:false,academicSearch:false,discussionSearch:false,showWeatherWidget:false,showStockWidget:false,showCalculationWidget:false}});
 if(stage==='researcher'){
   const messages=JSON.parse(opts.body).messages;
   assert.ok(messages.filter(m=>m.role==='assistant' && m.tool_calls?.length).length<=1);
   if(!verify && rounds===2 && messages.some(m=>String(m.content).includes('guideline date'))) {
     assert.ok(opts.body.includes('remaining research ONLY'));
     assert.ok(opts.body.includes('Original verified quote'));
   }
   return stream({tool_calls:[{index:0,type:'function',id:'web'+ ++rounds,function:{name:'web_search',arguments:JSON.stringify({type:'web_search',queries:['topic']})}}]});
 }
 if(stage==='picker')return object({picked_indices:[0]});
 if(stage==='verifier')return object({index:reject?99:0,complete:true});
 if(verify && stage==='extractor')return object({items:[{id:0,quote:row,fact:'unchecked paraphrase'},{id:0,quote:date,fact:'publication'}]});
 if(verify && stage==='writer')return stream({content:opts.body.includes(row)&&opts.body.includes(date)&&(reject||!opts.body.includes('unchecked paraphrase'))?'success':'missing'});
 if(stage==='extractor'){
   const chunks=JSON.parse(JSON.parse(opts.body).messages.at(-1).content).chunks;
   assert.ok(chunks.length<=5);
   const {id}=chunks.find(c=>c.text.includes('Original verified quote'));
   return object({items:[{id,quote:"III: Harm C-LD",fact:"unsupported row"},{id,quote:'Original verified quote',fact:'confirmed'},{id,quote:'invented quotation',fact:'invalid'}]});
 }
 if(stage==='writer')return stream({content:opts.body.includes('confirmed')&&!opts.body.includes('invented quotation')&&!opts.body.includes('unsupported row')?'success':'missing'});
 throw Error('unexpected stage '+stage)
};
(async()=>{
 const {POST}=(await require('./.next/server/app/api/chat/route.js')).routeModule.userland;
 const req=new Request('http://localhost/api/chat',{method:'POST',body:JSON.stringify({message:{chatId:'offline',messageId:'m',content:verify?'Guideline date and level of evidence for adults older than 70':'${process.argv.includes("--date") ? "guideline date" : "topic"}'},optimizationMode:'quality',sources:['web'],chatModel:{providerId:'test',key:keys[1]},embeddingModel:{providerId:'local',key:'Xenova/all-MiniLM-L6-v2'}})});
 const events=await (await POST(req)).text();
 console.log(phases,fetches,events.slice(-240));
 assert.equal(phases.filter(p=>p==='extractor').length,1);
 if(verify)assert.equal(phases.filter(p=>p==='verifier').length,1);
 assert.equal(fetches,1);assert.equal(rounds,verify&&!reject?1:3);assert.match(events,/"data":"success"/);
})().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
`);
