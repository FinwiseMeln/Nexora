import test from 'node:test';
import assert from 'node:assert/strict';
import {choose, gaps, key, publication} from '../vane-src-ui/src/lib/agents/search/researcher/evidence.ts';

const row = (url,title='guideline')=>({metadata:{url,title},content:''});
const rows = ['a','b','c','d'].map(x=>row('https://example.org/'+x));
const primary = row('https://pmc.ncbi.nlm.nih.gov/articles/PMC7734661/', 'Guideline on primary prevention');
test('seen and repeated indices do not use selection slots',()=>{
  const seen = new Set([key('https://example.org/a?utm_source=x#intro')]);
  assert.deepEqual(choose(rows,[0,0,-1,1,2,3],seen,true),rows.slice(1));
  assert.equal(choose(rows,[0,1,2,3],seen,true).length,0);
});
test('promote publications only for guideline searches',()=>{
  assert.equal(publication(row('https://pmc.ncbi.nlm.nih.gov.example.org/')),false);
  assert.equal(publication(row(primary.metadata.url,'Review of guidelines')),false);
  assert.deepEqual(choose([...rows,primary],[0,1,2],new Set(),true),[primary,...rows.slice(0,2)]);
  assert.deepEqual(choose([...rows,primary],[0],new Set(),false),[rows[0]]);
});
test('year alone does not supply full publication date',()=>{
  const q='Укажите уровень доказательности и дату гайдлайна';
  assert.equal(gaps(q,[]).length,2);
  assert.equal(gaps(q,['2019 B-R']).length,1);
  for (const date of ['17.03.2019','2019 Mar 17','March 17, 2019','17 марта 2019'])
    assert.deepEqual(gaps(q,[date,'Level of Evidence B-R']),[]);
  assert.deepEqual(gaps('Рецепт пирога',[]),[]);
  const evidence=['2019 ACC/AHA Class III B-R','ESC 27 Aug, 2021','USPSTF Grade D April 26, 2022'];
  assert.match(gaps(q,evidence)[0],/ACC\/AHA 2019/);
  assert.match(gaps(q,['Previous USPSTF 2016 statement, guidance from the 2019 ACC/AHA Guideline\nCOR III [harm], LOEB-R','April 26, 2022 Grade D'])[0],/ACC\/AHA 2019/);
  assert.deepEqual(gaps(q,[...evidence,'ACC/AHA March 17, 2019']),[]);
  assert.equal(publication(row('https://www.escardio.org/Guidelines/Clinical-Practice-Guidelines')),false);
  assert.equal(publication(row('https://www.escardio.org/guidelines/clinical-practice-guidelines/all-esc-practice-guidelines/')),false);
});
