import test from 'node:test';
import assert from 'node:assert/strict';
import {orphanRating,selectPassages} from '../vane-src-ui/src/lib/agents/search/researcher/passages.ts';
test('a detached grading cell cannot support a claim about the preceding row',()=>{
  for(const text of ['III: Harm C-LD','III: Harm B-R 2.', 'Class 3: No Benefit, LOE A','Grade: D'])
    assert.ok(orphanRating(text));
  for(const text of ['III: Harm B-R 2. Do not use routinely in adults >70 years.',
    'For adults age 60 or older: Do not initiate. Grade D','Published online March 17, 2019'])
    assert.ok(!orphanRating(text));
});
test('translated search terms select late pages while retaining publication header',()=>{
  const pieces=Array.from({length:100},(_,i)=>({page:i+1,text:'background section '+i}));
  pieces[0].text='Published online 17 March 2019';
  pieces[64].text='aspirin low-risk population class III';
  pieces[81].text='aspirin prevention in older adults B-R';
  const rows=selectPassages(pieces,'Укажите дату и уровень доказательности',['aspirin prevention']);
  assert.equal(rows.length,5);
  for(const i of [0,64,81]) assert.ok(rows.includes(pieces[i]));
  assert.deepEqual(rows,[...rows].sort((a,b)=>a.page-b.page));
});
test('duplicates removed, exact text preserved, distinct pages prioritized',()=>{
  const first={page:3,text:'  a   b '};
  const rows=selectPassages([first,{page:4,text:'a b'},...Array.from({length:9},(_,i)=>({page:3,text:'match '+i})),{page:6,text:'other'}],'match',[]);
  assert.ok(rows.some(r=>r.page===6));
  assert.ok(!rows.some(r=>r.page===4));
  assert.deepEqual(selectPassages([first,{text:'a b'}],'',[]),[first]);
});
test('UTF-8 budget applies per document and empty passages are skipped',()=>{
  const rows=selectPassages(Array.from({length:10},(_,i)=>({text:'данные'.repeat(420)+i})),'данные',[]);
  assert.ok(rows.length>0 && rows.length<5);
  assert.ok(Buffer.byteLength(JSON.stringify(rows))<=20006);
  assert.deepEqual(selectPassages([{text:'  '}],'',[]),[]);
});
