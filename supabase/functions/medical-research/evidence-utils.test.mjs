import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAbstracts,fetchEvidence,routineSourceEligible,withNcbiKey} from './evidence-utils.mjs';
test('multiline structured abstracts, inline markup, unicode and article mapping',()=>{
 const xml='<PubmedArticleSet><PubmedArticle>\n<MedlineCitation><PMID Version="1">123</PMID><Abstract><AbstractText Label="A">Sleep <i>quality</i> &amp; health.</AbstractText>\n<AbstractText>Adults &#x2265;18.</AbstractText></Abstract></MedlineCitation></PubmedArticle><PubmedArticle><PMID>456</PMID></PubmedArticle></PubmedArticleSet>';
 const parsed=parseAbstracts(xml);assert.equal(parsed.size,1);assert.equal(parsed.get('PMID:123'),'Sleep quality & health. Adults ≥18.');
});
test('empty and unavailable abstracts stay absent',()=>{assert.equal(parseAbstracts('').size,0);assert.equal(parseAbstracts('<PubmedArticle><PMID>1</PMID><AbstractText> </AbstractText></PubmedArticle>').size,0)});
test('NCBI rate limit retries are bounded and recover',async()=>{let n=0;const waits=[];const r=await fetchEvidence('https://example.test',{}, {fetcher:async()=>new Response('x',{status:++n<5?429:200,headers:{'retry-after':'10'}}),sleep:async ms=>waits.push(ms)});assert.equal(n,5);assert.equal(r.status,200);assert.deepEqual(waits,[4000,4000,4000,4000])});
test('permanent upstream error is not retried',async()=>{let n=0;const r=await fetchEvidence('https://example.test',{}, {fetcher:async()=>{n++;return new Response('',{status:400})},sleep:async()=>{}});assert.equal(n,1);assert.equal(r.status,400)});
test('network failures stop at five attempts',async()=>{let n=0;await assert.rejects(fetchEvidence('https://example.test',{}, {fetcher:async()=>{n++;throw Error('offline')},sleep:async()=>{}}));assert.equal(n,5)});

test('routine relevance rejects domain drift, patient treatment and future publication months',()=>{
 const ok=(title,domain,date='2025')=>routineSourceEligible({title,publication_date:date},domain,'2026-10-26');
 assert.equal(ok('Versican: cardiac repair and matrix hydration','hydration'),false);
 assert.equal(ok('Medical cannabis for insomnia','sleep'),false);
 assert.equal(ok('Manual therapy and exercise for adhesive capsulitis','physical_activity'),false);
 assert.equal(ok('The Role of Magnesium in Sleep Health','sleep'),false);
 assert.equal(ok('Yoga safety in women with breast cancer','yoga_safety'),false);
 assert.equal(ok('Water intake and hydration status in adults','hydration'),true);
 assert.equal(ok('Sleep duration recommendations for healthy adults','sleep'),true);
 assert.equal(ok('Sleep duration recommendations','sleep','2026 Dec'),false);
 assert.equal(ok('Physical activity guidelines','physical_activity','2027'),false);
 assert.equal(ok('Healthy dietary patterns and mortality','nutrition'),true);
});
test('optional NCBI API key is added only to E-utilities URLs and never twice',()=>{assert.equal(withNcbiKey('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed','k1'),'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&api_key=k1');assert.equal(withNcbiKey('https://api.deepseek.com/x','k1'),'https://api.deepseek.com/x');assert.equal(withNcbiKey('https://eutils.ncbi.nlm.nih.gov/a?api_key=k0','k1'),'https://eutils.ncbi.nlm.nih.gov/a?api_key=k0');assert.equal(withNcbiKey('https://eutils.ncbi.nlm.nih.gov/a?x=1',''),'https://eutils.ncbi.nlm.nih.gov/a?x=1')});
