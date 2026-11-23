import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {webcrypto} from 'node:crypto';
import {buildResearchDecision,buildExtractiveRevision,normalize,POLICY_VERSION} from './review-policy.mjs';
import {fetchEvidence} from '../medical-research/evidence-utils.mjs';
import {verifySources} from '../_shared/evidence-sources.mjs';
const id='a57addc0-023c-430b-bd44-871393a5da10';
const abstract='Adults showed an association between activity and sleep; this observational study does not establish causality.';
async function run({authorized=true,missing=false,hold=false,action='REVIEW',truncated=false,badQuote=false,claimCount=3,truncateOnce=false,revisionReady=false,slowModel=false,badQuoteOnce=false}={}){
 const writes=[],filters=[];let handler;let network=0;let modelCalls=0;let inFlight=0,maxInFlight=0;const reviewOrder=[];
 const dossier={evidence_sources:[{source_id:'PMID:1',title:'Activity and sleep'}],medical_claims:Array.from({length:claimCount},(_,i)=>i+1).map(n=>({claim_id:'C'+n,statement:'Association only',source_ids:['PMID:1'],verification_status:'UNVERIFIED'})),evidence_gaps:[]};
 const base={medical_research_dossiers:missing?null:{id,content_item_id:'item-1',topic_brief_version:6,dossier},content_items:{id:'item-1',hold},llm_settings:{provider:'deepseek',model:'deepseek-flash'},agent_executions:{id:'run-1'},medical_research_reviews:{id:'review-1'}};
 if(revisionReady){const raw={claims:dossier.medical_claims.map(c=>({claim_id:c.claim_id,verdict:'PARTIAL',applicability:'DIRECT',rationale:'Wording needs correction',limitation:'Observational only',evidence_quotes:[{source_id:'PMID:1',quote:abstract}]}))};base.medical_research_reviews.findings={...buildResearchDecision(dossier,[{source_id:'PMID:1',title:'Activity and sleep',abstract_text:abstract,identity_verified:true}],raw),execution_id:'run-1'};base.agent_executions.status='COMPLETED';base.agent_executions.output={review_id:'review-1'};}
 const admin={auth:{getUser:async()=>({data:{user:authorized?{id:'owner-1'}:null}})},from(table){const q={select(){return q},eq(k,v){filters.push({table,k,v});return q},order(){return q},limit(){return q},insert(value){writes.push({table,action:'insert',value});return q},update(value){writes.push({table,action:'update',value});return q},maybeSingle:async()=>({data:base[table]}),single:async()=>({data:base[table]}),then(resolve){resolve({data:[],error:null})}};return q}};
 const mockFetch=async(url,opts)=>{
  network++;const u=new URL(url);
  if(u.pathname.endsWith('esummary.fcgi'))return Response.json({result:{1:{title:'Activity and sleep'}}});
  if(u.pathname.endsWith('efetch.fcgi'))return new Response('<PubmedArticle><PMID>1</PMID><AbstractText>'+abstract+'</AbstractText></PubmedArticle>');
  if(u.hostname==='api.deepseek.com'){modelCalls++;const batch=JSON.parse(JSON.parse(opts.body).messages[1].content).claims;inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);reviewOrder.push(batch[0].claim_id);if(slowModel)await new Promise(r=>setTimeout(r,batch[0].claim_id==='C1'?15:2));inFlight--;return Response.json({usage:{total_tokens:123},choices:[{finish_reason:truncated||(truncateOnce&&modelCalls===1)?'length':'stop',message:{content:JSON.stringify({claims:batch.map(c=>({claim_id:c.claim_id,verdict:'SUPPORTED',applicability:'DIRECT',rationale:'Association in abstract',limitation:'Observational; not clinical approval',evidence_quotes:[{source_id:'PMID:1',quote:(badQuote||(badQuoteOnce&&modelCalls===1))?'A fabricated supporting passage that does not exist.':abstract}]}))})}}]});}
  throw Error('Unexpected URL');
 };
 const code=stripTypeScriptTypes(readFileSync(new URL('./index.ts',import.meta.url),'utf8').replace(/^import .*;\n/gm,''));
 vm.runInNewContext(code,{createClient:()=>admin,buildResearchDecision,buildExtractiveRevision,normalize,POLICY_VERSION,verifySources:(w,o,opts)=>verifySources(w,o,{...opts,fetcher:(url,fo)=>fetchEvidence(url,fo,{fetcher:mockFetch,sleep:async()=>{}})}),fetch:mockFetch,Request,Response,URLSearchParams,AbortSignal,TextEncoder,crypto:webcrypto,Date,Deno:{env:{get:()=> 'test-value'},serve:fn=>handler=fn}});
 const response=await handler(new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer test'},body:JSON.stringify({action,dossier_id:id})}));
 return {status:response.status,body:await response.json(),writes,filters,network,modelCalls,maxInFlight,reviewOrder};
}
test('review handler rejects unauthenticated calls without network/writes',async()=>{const r=await run({authorized:false});assert.equal(r.status,401);assert.equal(r.network,0);assert.equal(r.writes.length,0)});
test('review handler rejects missing/other-owner dossier before paid work',async()=>{const r=await run({missing:true});assert.equal(r.status,404);assert.equal(r.network,0);assert.ok(r.filters.some(x=>x.table==='medical_research_dossiers'&&x.k==='owner_id'&&x.v==='owner-1'))});
test('review handler enforces HOLD',async()=>{const r=await run({hold:true});assert.equal(r.status,409);assert.equal(r.network,0);assert.equal(r.writes.length,0)});
test('read-only review lookup never spends tokens',async()=>{const r=await run({action:'GET_REVIEW'});assert.equal(r.status,200);assert.equal(r.network,0);assert.equal(r.writes.length,0);assert.ok(r.filters.some(x=>x.table==='medical_research_reviews'&&x.k==='owner_id'))});
test('end-to-end mocked review persists scoped research approval, hash and handoff without changing dossier/content',async()=>{const r=await run();assert.equal(r.status,200);assert.equal(r.body.review.findings.status,'APPROVED_FOR_RESEARCH');assert.equal(r.body.review.findings.clinical_approval,false);assert.equal(r.body.review.findings.handoff.claims.length,3);assert.equal(r.body.review.findings.handoff.sources.length,1);assert.equal(r.body.review.findings.dossier_sha256.length,64);assert.equal(r.writes.filter(w=>['content_items','medical_research_dossiers'].includes(w.table)).length,0);assert.equal(r.writes.at(-1).value.status,'COMPLETED')});
test('fabricated support produces revision, never approval',async()=>{const r=await run({badQuote:true});assert.equal(r.status,200);assert.equal(r.body.review.decision,'REQUEST_REVISION');assert.equal(r.body.review.findings.handoff,null)});
test('truncated review fails without persisting review approval',async()=>{const r=await run({truncated:true});assert.equal(r.status,500);assert.equal(r.writes.filter(w=>w.table==='medical_research_reviews').length,0);assert.equal(r.writes.at(-1).value.status,'FAILED')});

test('seven claims are reviewed exactly once across three bounded batches',async()=>{const r=await run({claimCount:7});assert.equal(r.status,200);assert.equal(r.modelCalls,3);assert.equal(r.body.review.findings.metrics.claims_total,7);assert.equal(r.body.review.findings.handoff.claims.length,7)});
test('one truncated batch is retried without duplicate accepted claims',async()=>{const r=await run({truncateOnce:true});assert.equal(r.status,200);assert.equal(r.modelCalls,2);assert.equal(r.body.review.findings.metrics.claims_total,3)});

test('extractive revision requires genuine completed execution provenance',async()=>{const r=await run({action:'REVISE'});assert.equal(r.status,409);assert.equal(r.network,0);assert.equal(r.writes.length,0)});
test('safe revision creates a new unverified dossier without paid call or overwriting parent',async()=>{const r=await run({action:'REVISE',revisionReady:true});assert.equal(r.status,200);assert.equal(r.network,0);const w=r.writes.find(x=>x.table==='medical_research_dossiers');assert.equal(w.action,'insert');assert.equal(w.value.dossier.revision_lineage.auto_revision_count,1);assert.equal(w.value.dossier.agent03_handoff_allowed,false);assert.equal(r.writes.some(x=>x.action==='update'),false)});

test('review batches run at most two at a time and keep claim order',async()=>{const r=await run({claimCount:12,slowModel:true});assert.equal(r.status,200);assert.equal(r.modelCalls,4);assert.equal(r.maxInFlight,2);assert.equal(r.body.review.findings.metrics.claims_total,12);assert.deepEqual(r.body.review.findings.claims.map(c=>c.claim_id),Array.from({length:12},(_,i)=>'C'+(i+1)))});
test('supported claims with a miscopied quote get one exact-quote repair pass',async()=>{const r=await run({badQuoteOnce:true});assert.equal(r.status,200);assert.equal(r.modelCalls,2);assert.equal(r.body.review.findings.status,'APPROVED_FOR_RESEARCH');assert.equal(r.body.review.findings.metrics.claims_total,3)});
test('persistent fabricated quotes are still rejected after the repair pass',async()=>{const r=await run({badQuote:true});assert.equal(r.modelCalls,2);assert.equal(r.body.review.decision,'REQUEST_REVISION');assert.equal(r.body.review.findings.handoff,null)});
