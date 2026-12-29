import { Budget, withBudget } from '../vane-src-ui/src/lib/agents/search/budget.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
test('intermediate completeness preserves reserve until an edition gap emerges',()=>{
 const b=new Budget();b.holdForEvidence();
 b.releaseForEvidence(false,2);
 assert.equal(b.held,110000);
 b.releaseForEvidence(true,3,true);
 assert.equal(b.held,0);assert.equal(b.focused,true);
});
test('parallel research leaves one focused batch plus Writer',async()=>{
 const b=new Budget();
 b.holdForEvidence(); b.holdForEvidence();
 assert.equal(b.remaining,340000);
 const tasks=await Promise.allSettled(Array.from({length:55},async()=>b.admit(false,100)));
 assert.equal(tasks.filter(t=>t.status==='fulfilled').length,43);
 b.releaseForEvidence(true,4);
 assert.equal(b.remaining,110000);
 assert.ok(b.focused);
 for(let i=0;i<6;i++) b.admit(false,100);
 assert.throws(()=>b.admit(false,1));
 b.admit(true,8192);
 assert.equal(b.calls,50);
});
test('focused query slots and byte allowance release only once',()=>{
 const b=new Budget();
 b.holdForEvidence();
 b.releaseForEvidence(true,1);
 assert.equal(b.held,110000);
 for(let i=0;i<24;i++) assert.ok(b.unique(String(i),'web'));
 assert.equal(b.unique('extra','web'),false);
 assert.throws(()=>b.admit(false,360000));
 b.releaseForEvidence(true,3);
 b.releaseForEvidence(true,4);
 assert.equal(b.remaining,110000);
 for(let i=24;i<27;i++) assert.ok(b.unique(String(i),'web'));
 assert.equal(b.unique('extra','web'),false);
 b.admit(false,110000);
 assert.ok(b.exhausted);
 b.admit(true,8192);
});
test('reserve cannot reopen cancelled or stale research',()=>{
 const signal=new AbortController(),b=new Budget(signal.signal);
 b.holdForEvidence();signal.abort();b.releaseForEvidence(true,8);
 assert.equal(b.focused,false);assert.throws(()=>b.admit(false,1));
 const c=new Budget();c.holdForEvidence();c.progress([]);c.progress([]);
 c.releaseForEvidence(true,8);assert.ok(c.exhausted);c.admit(true,1);
});
test('49 calls and one reserved writer, no extra work',async()=>{
 const b=new Budget(),log=[];
 const m=withBudget({generateObject(input){log.push(input.stage)}},b);
 await Promise.allSettled(Array.from({length:120},async()=>m.generateObject({messages:[]})));
 assert.equal(log.length,49);
 b.phase='writer';
 m.generateObject({messages:[]});
 assert.equal(log.at(-1),'writer');
 assert.throws(()=>m.generateObject({messages:[]}));
});
test('time and input limit leave room for writer',async()=>{
 const b=new Budget(undefined,1000,990);
 await wait(25);
 assert.throws(()=>b.admit(false,1));
 b.admit(true,1);
 const c=new Budget();
 assert.throws(()=>c.admit(false,500000));
 c.admit(true,1);
});
test('cancel even while queued',async()=>{
 const a=new AbortController(),b=new Budget(a.signal);
 let started=0;
 const tasks=Array.from({length:6},()=>b.extract(async()=>{started++;await wait(10)}));
 a.abort();
 await Promise.allSettled(tasks);
 assert.equal(started,2);
 assert.throws(()=>b.admit(true,0));
});
test('maximum two extractors, recovery from failed task',async()=>{
 const b=new Budget();let n=0,peak=0;
 await Promise.allSettled(Array.from({length:12},(_,i)=>b.extract(async()=>{
 peak=Math.max(peak,++n);await wait(3);n--;if(!i)throw Error('provider');
 })));
 assert.equal(peak,2);assert.equal(b.busy,0);
});
test('distinct engines, redundant rounds and query cap',()=>{
 const b=new Budget();
 assert.ok(b.unique('Test  case','web'));assert.ok(!b.unique(' test case','web'));
 assert.ok(b.unique('test case','academic'));
 for(let i=0;i<25;i++)assert.ok(b.unique(String(i),'web'));
 assert.ok(!b.unique('extra','web'));
 b.progress(['fact']); b.progress(['FACT']);assert.ok(!b.exhausted);
 b.progress([]);assert.ok(b.exhausted);
});
test('simulated slow client receives cutoff and separate writer signal',async()=>{
 const b=new Budget(undefined,1000,980);
 const m=withBudget({generateObject:({signal})=>wait(50,'ok',{signal})},b);
 await assert.rejects(m.generateObject({messages:[]}),{name:'AbortError'});
 b.phase='writer';assert.equal(await m.generateObject({messages:[]}),'ok');
});
test('late local job cannot block final handoff',async()=>{
 const b=new Budget(undefined,1000,990);
 await assert.rejects(b.untilCutoff(wait(70)),{name:'TimeoutError'});
 b.admit(true,100);
});
test('stage 4 call counts including both failed reruns leave a slot',()=>{
 for(const count of [120,111,120,120]){
   const b=new Budget();
   for(let i=0;i<count&&!b.exhausted;++i)b.admit(false,1);
   b.admit(true,1);
   assert.equal(b.calls,50);
 }
});
