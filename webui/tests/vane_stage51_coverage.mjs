import test from 'node:test';
import assert from 'node:assert/strict';
import {evidencePairs, matchingBoundary, singleRecommendation} from '../vane-src-ui/src/lib/agents/search/researcher/coverage.ts';
import {publication} from '../vane-src-ui/src/lib/agents/search/researcher/evidence.ts';
const query='Для людей старше 70 лет укажите уровень доказательности и дату гайдлайна';
const title='2019 Example Guideline on Prevention';
const row=(excerpt,name=title,url='https://pmc.ncbi.nlm.nih.gov/articles/example/')=>({content:excerpt,metadata:{title:name,url,excerpt}});
const recommendation=row('III Harm B-R. Routine use is not recommended for primary prevention in adults >70 years.');
const citation=row('Published in final edited form 2019 Mar 17.');
test('early exit scope excludes comparisons and requests for latest edition',()=>{
 assert.ok(singleRecommendation(query));
 for(const prefix of ['Сравните рекомендации. ','ACC/AHA и ESC. ','Последние данные. '])
   assert.ok(!singleRecommendation(prefix+query));
});
test('an explicit request for the current edition still discovers a table without short-circuiting the search',async()=>{
 const {catalogRecommendation}=await import('../vane-src-ui/src/lib/agents/search/researcher/coverage.ts');
 for (const q of ['Актуальная редакция. '+query,'Latest guideline date and level of evidence']) {
   assert.equal(catalogRecommendation(q),true);
   assert.equal(singleRecommendation(q),false);
 }
 assert.equal(catalogRecommendation('Сравните рекомендации разных обществ. '+query),false);
});
test('strict lower boundary cannot be widened',()=>{
 assert.ok(matchingBoundary(query,'adults >70'));
 for(const text of ['≥70','>=70','older than 700','70 and older']) assert.ok(!matchingBoundary(query,text));
});
test('a negated upper bound must never qualify as a strict lower bound',()=>{
 for (const age of ['не старше 70 лет', 'no older than 70', 'not over 70', '≤70 years', 'моложе 70 лет'])
   assert.equal(matchingBoundary(age,'adults >70 years'),false,age);
 for (const age of ['не старше 70 лет', 'no older than 70', 'not over 70'])
   assert.equal(matchingBoundary(query,age),false,age);
 assert.ok(matchingBoundary('не старше 70 лет','adults ≤70 years'));
 assert.ok(matchingBoundary('70 лет и старше','70 years or older'));
});
test('issuer summary requires explicit attribution and a dated PDF front page with DOI',()=>{
 const name='2019 ACC/AHA Guideline on Prevention';
 const summary=text=>row(text,'New recommendation from the ACC','https://www.acc.org/latest-in-cardiology/articles/recommendation');
 const rating=summary('Routine use of example is discouraged in adults >70 years. COR III, LOEB-R.');
 const attribution=summary('According to the '+name+' the following applies');
 const pdf=row('September 10, 2019. DOI: 10.1234/example',name,'https://example.org/example.pdf');
 pdf.metadata.page=1;
 const match=(...sources)=>evidencePairs(query,sources,publication);
 assert.equal(match(rating,pdf).length,0);
 assert.equal(match(rating,summary('2024 Another guideline'),pdf).length,0);
 assert.equal(match(rating,attribution,pdf)[0].attribution,attribution);
 pdf.metadata.page=2;
 assert.equal(match(rating,attribution,pdf).length,0);
 pdf.metadata.page=1;
 pdf.metadata.excerpt='September 10, 2019';
 assert.equal(match(rating,attribution,pdf).length,0);
});
test('only primary rows with dates of the same edition qualify',()=>{
 const match=(a,b)=>evidencePairs(query,[a,b],publication).length;
 assert.equal(match(recommendation,citation),1);
 assert.equal(match(recommendation,row('2019','2019 Example Guideline on Prevention')),0);
 assert.equal(match(recommendation,row('2019 Mar 17','2019 Other Guideline','https://pmc.ncbi.nlm.nih.gov/articles/other/')),0);
 assert.equal(match(recommendation,row('2024 Mar 17')),0);
 assert.equal(match(row(recommendation.content,title,'https://example.com'),citation),0);
 assert.equal(match(row('III Harm B-R'),citation),0);
 assert.equal(match(row(recommendation.content.replace('>','≥')),citation),0);
});
