import test from 'node:test';
import assert from 'node:assert/strict';
import {bestEntry,directory,directoryEntries,superseded} from '../vane-src-ui/src/lib/agents/search/researcher/editions.ts';
import {digestPairs} from '../vane-src-ui/src/lib/agents/search/researcher/coverage.ts';
import {guidelineDigest} from '../vane-src-ui/src/lib/agents/search/researcher/guidelineDigest.ts';
const query='Укажите дату гайдлайна и уровень доказательности для людей старше 65 лет';
const queries=['ACC AHA chronic coronary disease guideline intervention older than 65'];
const catalog=directoryEntries([2014,2023].map((year,id)=>({id:id+1,title:'Chronic Coronary Disease',published_at_readable:'Feb 2, '+year})));
const source=title=>({content:'',metadata:{title}});
test('a failed catalog read or a newer publication found during normal search still reaches the writer',async()=>{
 const {editionWarning}=await import('../vane-src-ui/src/lib/agents/search/researcher/editions.ts');
 const old=source('2014 ACC/AHA Guideline on Chronic Coronary Disease');
 const next=source('2023 ACC/AHA Guideline on Chronic Coronary Disease');
 assert.match(editionWarning(query,[next],[]),/2023/);
 assert.match(editionWarning(query,[],[old,next]),/2023/);
 assert.equal(editionWarning(query,[],[old,source('2024 ESC Guideline on Chronic Coronary Disease')]),undefined);
 assert.equal(editionWarning(query+' за 2014 год',[],[old,next]),undefined);
});
test('a matching newer edition outranks an exact but older catalog title',()=>{
 const entries=[catalog[0],{...catalog[1],title:'Chronic Coronary Disease Care'}];
 assert.equal(bestEntry(entries,query,queries).year,2023);
 assert.equal(bestEntry(entries,query+' за 2014 год',queries).year,2014);
});
test('an English relative pronoun does not restrict the issuer to WHO',()=>{
 const entries=[{...catalog[1],title:'ACC Guideline on Chronic Coronary Disease'}];
 assert.equal(bestEntry(entries,'Adults who are older than 65',queries)?.year,2023);
 assert.equal(bestEntry(entries,'WHO guidance for adults older than 65',queries),undefined);
});
test('a short catalog heading can replace the longer published title',()=>{
 const old={...catalog[0],year:2019,title:'2019 ACC/AHA Guideline on the Primary Prevention of Cardiovascular Disease'};
 const next={...catalog[1],year:2026,title:'Primary Prevention of Cardiovascular Disease'};
 const search=['ACC AHA primary prevention of cardiovascular disease guideline'];
 assert.equal(bestEntry([old,next],query,search).year,2026);
 assert.ok(superseded(query,source(old.title),[source('2026 '+next.title)]));
});
test('an unrelated newer publication or another society cannot supersede the requested guideline',()=>{
 const title='Guideline on Primary Prevention of Cardiovascular Disease';
 const old={...catalog[0],title:'ACC '+title};
 const others=['ESC '+title,'ACC Guideline on Secondary Prevention of Cardiovascular Disease',
   'ACC Guideline on Valvular Heart Disease'].map(t=>({...catalog[1],title:t}));
 const search=['ACC ESC primary prevention of cardiovascular disease guideline'];
 assert.equal(bestEntry([old,...others],query+' ACC',search).year,2014);
 assert.ok(!superseded(query,source('2014 '+old.title),others.map(s=>source('2023 '+s.title))));
});
test('catalog matches English topic, excludes invalid IDs and respects an explicit year',()=>{
 assert.equal(directory(query,queries),'https://www.guidelinecentral.com/guidelines/acc/');
 assert.equal(bestEntry(catalog,query,queries).year,2023);
 assert.equal(bestEntry(catalog,query+' за 2014 г.',queries).year,2014);
 assert.equal(bestEntry(catalog,query,['diabetes guideline']),undefined);
 assert.deepEqual(directoryEntries([{id:'../../1',title:'Other',published_at_readable:'Jan 1, 2018'}]),[]);
});
test('a later release of the same guideline prevents stopping on an older grade',()=>{
 const old=source('2014 ACC/AHA Guideline on Chronic Coronary Disease');
 const next=source('2023 AHA/ACC Guideline on Chronic Coronary Disease');
 assert.ok(superseded(query,old,[next]));
 assert.ok(!superseded(query+' за 2014 год',old,[next]));
 assert.ok(!superseded(query,old,[source('2025 ESC Guideline on Chronic Coronary Disease'),source('2023 ACC Guideline on Valvular Heart Disease')]));
});
test('rating and date must belong to the very same summary with a DOI and strict threshold',()=>{
 const text='1. In adults >65 years of age, intervention may help in chronic coronary disease. (2b, A)    Document Publication DateFeb 2, 2023Page Last UpdatedJul 2, 2025 Source CitationDoe J. 2023 ACC guideline on Chronic Coronary Disease: a report. Published online Feb 2, 2023. doi: 10.1234/example.';
 const rows=guidelineDigest('https://www.guidelinecentral.com/guideline/23/',text,'',queries);
 assert.equal(digestPairs(query,rows).length,1);
 assert.equal(digestPairs(query,rows.slice(0,1)).length,0);
 assert.equal(digestPairs(query.replace('старше 65 лет','65 лет и старше'),rows).length,0);
 rows[1].metadata.url+='wrong';
 assert.equal(digestPairs(query,rows).length,0);
});
