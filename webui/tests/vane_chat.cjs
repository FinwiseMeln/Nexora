// In the Vane 1.12.2 container: node --input-type=commonjs - < vane_chat.cjs
// Use a dedicated SQLite database and replace the provider at the fetch boundary.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const dir = fs.mkdtempSync('/tmp/vane-chat-test-');
process.env.DATA_DIR = dir;
fs.mkdirSync(dir+'/data');
const db = new Database(dir+'/data/db.sqlite');
db.exec('CREATE TABLE messages(id INTEGER PRIMARY KEY, messageId TEXT,chatId TEXT, backendId TEXT,query TEXT,createdAt TEXT,status TEXT,responseBlocks TEXT);CREATE TABLE chats(id TEXT PRIMARY KEY,title TEXT,createdAt TEXT,sources TEXT,files TEXT)');
const keys=['deepseek-v4.1-flash-1214','subq-savant-1.5','claude-haiku-5.5'];
fs.writeFileSync(dir+'/data/config.json',JSON.stringify({version:1,setupComplete:true,preferences:{},search:{},personalization:{},modelProviders:[
  {type:'openai',id:'test',name:'Test',config:{apiKey:'dummy',baseURL:'http://stub.invalid/v1'},chatModels:keys.map(key=>({name:key,key})),embeddingModels:[]},
  {type:'transformers',id:'local',name:'Transformers',config:{},embeddingModels:[],chatModels:[]}
]}));
const seen=[];
global.fetch=async (url,opts)=>{
  const {model,stream}=JSON.parse(opts.body);
  if(global.testSlow && (!global.streamOnly || stream)) return global.testSlow(opts.signal);
  seen.push(model);
  if(model===keys[0]) return Response.json({error:{message:'private upstream body'}},{status:403});
  if(!stream) {
    const classification={skipSearch:true,personalSearch:false,academicSearch:false,discussionSearch:false,showWeatherWidget:false,showStockWidget:false,showCalculationWidget:false};
    return Response.json({choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({standaloneFollowUp:'hi',classification})}}]});
  }
  if(model===keys[2]) return Response.json({error:{message:'private upstream body'}},{status:402});
  return new Response('data: {"choices":[{"index":0,"delta":{"content":"hello"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
};
async function run(){
  const route=await require('./.next/server/app/api/chat/route.js');
  const {POST}=route.routeModule.userland;
  for(const [index,key] of keys.entries()){
    seen.length=0;
    const chatId='test'+index;
    const req=new Request('http://localhost/api/chat',{method:'POST',body:JSON.stringify({message:{chatId,messageId:'m',content:'hi'},optimizationMode:'balanced',sources:['web'],chatModel:{providerId:'test',key},embeddingModel:{providerId:'local',key:'Xenova/all-MiniLM-L6-v2'}})});
    const res=await POST(req);
    const events=(await res.text()).trim().split('\n').map(row=>JSON.parse(row));
    await new Promise(resolve=>setImmediate(resolve));
    const row=db.prepare('SELECT status FROM messages WHERE chatId=?').get(chatId);
    console.log(key,seen.length,events.map(e=>e.type),row?.status);
    assert.equal(res.status,200);
    assert.deepEqual(seen, index===0?[key]:[key,key]);
    assert.equal(row.status,index===1?'completed':'error');
    if(index===1){assert.equal(events.at(-1).type,'messageEnd');assert.equal(events.find(e=>e.type==='block').block.data,'hello');}
    else {assert.equal(events.at(-1).type,'error');assert.ok(events.at(-1).data.includes(index===0?'403':'402'));assert.ok(events.at(-1).data.includes(key));assert.ok(!events.at(-1).data.includes('private'));}
  }
  for(const streaming of [false,true]){
    global.streamOnly=streaming;
    let started, cancelled=false;
    const ready = new Promise(resolve=>{started=resolve});
    global.testSlow = signal=>new Promise((resolve,reject)=>{
      started();
      signal.addEventListener('abort',()=>{cancelled=true;reject(signal.reason)},{once:true});
    });
    const chatId='cancel-test'+streaming,messageId='slow';
    const request=(headers,body)=>new Request('http://localhost/api/chat',{method:'POST',headers,body:JSON.stringify(body)});
    const response=await POST(request({}, {message:{chatId,messageId,content:'slow'},optimizationMode:'balanced',sources:['web'],chatModel:{providerId:'test',key:keys[1]},embeddingModel:{providerId:'local',key:'Xenova/all-MiniLM-L6-v2'}}));
    await ready;
    const stopped=await POST(request({'x-nexora-stop':'1'},{chatId,messageId}));
    assert.equal(stopped.status,200);
    assert.equal(cancelled,true);
    const output=await response.text();
    assert.match(output,/messageEnd/);
    assert.match(output,/stopped-/);
    assert.match(db.prepare('SELECT responseBlocks FROM messages WHERE chatId=?').get(chatId).responseBlocks,/stopped-/);
    assert.equal(db.prepare('SELECT status FROM messages WHERE chatId=?').get(chatId).status,'completed');
    console.log('Stop cancelled provider request and finalized chat');
  }
}
setTimeout(()=>{console.error('The response stream did not finish');process.exit(1)},9000).unref();
run().then(()=>process.exit(0),err=>{console.error(err);process.exit(1)});
