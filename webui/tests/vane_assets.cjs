// Run with node webui/tests/vane_assets.cjs <folder with pinned 512.js, 641.js, client.js and chat.js>.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const dir = path.resolve(process.argv[2]);
const modules = { ...require(path.join(dir, '512.js')).modules,
                  ...require(path.join(dir, '641.js')).modules };
function load(id) {
  const exports = {};
  modules[id]({}, exports, load);
  return exports;
}
load.d = (out, getters) => {
  for (const [key, get] of Object.entries(getters)) Object.defineProperty(out, key, { get });
};
const split = load(29092).A;
const enc = load(98512)._1('cl100k_base');

test('a paragraph over 4000 tokens terminates without losing text', () => {
  const text = 'Title. ' + '每日签到免费额度🌐'.repeat(750) + '\nEnd';
  assert.ok(enc.encode(text).length > 4000);
  // Stop the original loop before it exhausts memory.
  const chunks = vm.runInNewContext('split(text,4000,0)', {split, text}, {timeout: 350});
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.every(c => c && c.isWellFormed() && enc.encode(c).length <= 4000));
  assert.ok(split(text,4000,500).at(-1).endsWith('End'));
});

test('preserves normal text and handles empty pages', () => {
  assert.deepEqual(split('',4000,500), []);
  assert.deepEqual(split('First. Second. Third.',4000,500), ['First. Second. Third.']);
});

const source = fs.readFileSync(path.join(dir, 'client.js'), 'utf8');
const between = (a,b) => {
  const start = source.indexOf(a), end = source.indexOf(b, start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start,end);
};
const handlers = between('Q=async()=>', ';(0,s.useEffect)') + ',' +
                 between('let ee=e=>', ';return(0,a.jsx)(m.Provider').slice(4);
async function chat(fetch, reconnect=false, embedding={}) {
  const messages = reconnect ? [{messageId:'1',status:'answering',responseBlocks:[]}] : [];
  const notices = [];
  let loading = false;
  const noop = () => {};
  const ctx = {fetch, TextDecoder, console:{debug:noop,warn:noop}, window:{history:{replaceState:noop}},
    k:false,S:messages,Z:{current:false},X:{current:new Set()},N:{current:[]},W:{current:messages},
    H:noop,b:value=>loading=value,w:noop,v:noop,i:{o:{error:s=>notices.push(s)}},
    M:update=>messages.splice(0,messages.length,...update(messages)), c:{o1:()=>false},
    d:()=>({randomBytes:()=> '1'}),l:'chat',A:[],P:['web'],T:'balanced',q:{},L:embedding,localStorage:{getItem:()=>null}};
  const api = vm.runInNewContext('let '+handlers+';({Q,et})',ctx);
  await (reconnect ? api.Q() : api.et('hello'));
  assert.equal(loading,false,'loading must end');
  return {message:messages.at(-1),notices};
}
test('missing session on reconnect releases the spinner', async () => {
  const {message,notices} = await chat(async()=>Response.json({message:'Session not found'},{status:404}),true);
  assert.equal(message.status,'error');
  assert.equal(notices.length,1);
});
test('early EOF retains search results and releases the spinner', async () => {
  const {message,notices} = await chat(async()=>new Response('{"type":"block","block":{"type":"research","id":"r"}}\n'));
  assert.equal(message.status,'error');
  assert.equal(message.responseBlocks[0].id,'r');
  assert.equal(notices.length,1);
});
test('transport failure releases the spinner', async () => {
  const {message} = await chat(async()=>{throw new TypeError('connection reset')});
  assert.equal(message.status,'error');
});
test('normal answer ends once without false alerts', async () => {
  const {message,notices} = await chat(async()=>new Response('{"type":"block","block":{"type":"text","id":"a","data":"Да"}}\n{"type":"messageEnd"}\n'));
  assert.equal(message.status,'completed');
  assert.equal(message.responseBlocks[0].data,'Да');
  assert.equal(notices.length,0);
});

test('unsupported local embedding connection warns without changing the chosen chat', async () => {
  const {message,notices} = await chat(async()=>new Response('{"type":"messageEnd"}\n'),false,
    {providerId:'vane-token-harbor',key:'all-MiniLM-L6-v2'});
  assert.equal(message.status,'completed');
  assert.equal(notices.length,1);
  assert.match(notices[0],/Transformers/);
});

// Exercise the installed server's actual agent, replacing only remote IO and storage.
const route = fs.readFileSync(path.join(dir,'chat.js'),'utf8');
const agent = route.slice(route.indexOf('class m{async searchAsync('), route.indexOf('let n=m;d()'));
async function failedSearch(status, disconnect=false, partial=false) {
  const events=[], rows=[], blocks=[];
  const session = {id:'attempt',getAllBlocks:()=>blocks,emit:(event,body)=>{
    if(disconnect) throw Error('no listeners');
    events.push({event,body});
  }};
  const failure = Object.assign(Error('private provider message'), {status});
  const db = {query:{messages:{findFirst:async()=>null}},insert:()=>({values:row=>rows.push(row)}),
    update:()=>({set:row=>({where:filter=>({execute:async()=>{
      assert.ok(filter.some(([k,v])=>k==='backendId' && v==='attempt'));
      rows.push(row);
    }})})})};
  const Agent = vm.runInNewContext('('+agent+')',{
    i:{A:db},j:{messages:{backendId:'backendId'}},k:{Uo:(...args)=>args,eq:(a,b)=>[a,b]},
    e:{L:async()=>{if(!partial)throw failure;return {classification:{skipSearch:false}}}},
    f:{A:class{async research(){blocks.push({id:'saved',type:'source'});throw failure}}},
    h:{u:{executeAll:async()=>[]}},crypto:globalThis.crypto,
  });
  await new Agent().searchAsync(session,{chatId:'c',messageId:'m',followUp:'Q',config:{llm:{config:{model:'test-model'}}}});
  return {events,rows};
}
for(const status of [400,401,402,403,404,429,502,504,undefined]) {
  test('classification failure terminates chat safely, status '+status, async()=>{
    const {events,rows}=await failedSearch(status);
    assert.equal(rows.at(-1).status,'error');
    assert.equal(events.length,1);
    assert.equal(events[0].event,'error');
    const notice=events[0].body.data;
    assert.doesNotMatch(notice,/private/);
    if(status) assert.ok(notice.includes(String(status)));
  });
}
test('disconnected failed search saves sources and releases the pending state',async()=>{
  const {rows}=await failedSearch(429,true,true);
  assert.equal(rows.at(-1).status,'error');
  assert.equal(rows.at(-1).responseBlocks[0].id,'saved');
});
