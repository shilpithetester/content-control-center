import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { parseAbstracts, fetchEvidence, routineSourceEligible } from './evidence-utils.mjs';
import { validateClaims, handoffAllowed, validateSourceLimit } from './safety-gate.mjs';
import { resolveSources, searchSource, fetchSourceContent, dedupeRecords, annotateCorroboration, validateConflicts, sourceMix } from '../_shared/evidence-sources.mjs';
export const PUBMED_ROW={code:'pubmed',name:'PubMed',connector_type:'pubmed',role:'RESEARCH',enabled:true,priority:10,max_documents:12,allowed_domains:['eutils.ncbi.nlm.nih.gov','pubmed.ncbi.nlm.nih.gov'],max_age_years:null,region:'GLOBAL'};

test('empty citation array is rejected', () => assert.throws(() => validateClaims({ medical_summary:'x', medical_claims:[{statement:'x',source_ids:[]}] }, [{source_id:'PMID:1'}])));
test('empty claims cannot approve handoff', () => assert.equal(handoffAllowed({ research_status:'APPROVED_FOR_HANDOFF', requires_medical_review:false, medical_claims:[] }), false));
test('empty claims cannot become a completed research draft', () => assert.throws(() => validateClaims({medical_summary:'x',medical_claims:[]}, [{source_id:'PMID:1'}])));
test('boolean is not a source limit', () => assert.throws(() => validateSourceLimit(true)));

export async function harness({body, authorized=true, hold=false, fetchImpl=async()=>{throw Error('unexpected network')}, dataOverrides={}, sourceRows=[PUBMED_ROW], sourceError=null, library=[], libraryError=null}={}) {
  const writes=[];
  const filters=[];
  let handler;
  const base={content_items:{id:'item-1',topic:'Healthy Daily Routine',hold},topic_briefs:{research_questions:['What helps healthy adults?'],search_queries:['healthy adults routine']},llm_settings:{provider:'deepseek',model:'deepseek-chat'},agent_executions:{id:'execution-1'},medical_research_dossiers:{id:'dossier-1',created_at:'2026-10-25'}};
  const client={auth:{getUser:async()=>({data:{user:authorized?{id:'owner-1'}:null},error:null})},from(table){
    const q={select(){return q},in(column,value){filters.push({table,column,value});return q},eq(column,value){filters.push({table,column,value});return q},order(){return q},limit(){return q},insert(value){writes.push({table,action:'insert',value});return q},update(value){writes.push({table,action:'update',value});return q},maybeSingle:async()=>({data:Object.hasOwn(dataOverrides,table)?dataOverrides[table]:base[table],error:null}),single:async()=>({data:base[table],error:null}),then(resolve){resolve(table==='evidence_sources'?{data:sourceError?null:sourceRows,error:sourceError}:table==='guidance_documents'?{data:libraryError?null:library,error:libraryError}:{data:[],error:null})}};return q;
  }};
  let source=readFileSync(new URL('./index.ts',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
  source=stripTypeScriptTypes(source);
  const wrapFetch=(url,opts)=>fetchEvidence(url,opts,{fetcher:fetchImpl,sleep:async()=>{}});
  const ctx={createClient:()=>client,routineSourceEligible,resolveSources,dedupeRecords,annotateCorroboration,validateConflicts,sourceMix,LIBRARY_COLUMNS:'*',crypto:globalThis.crypto,TextEncoder,searchSource:(s,q,m,c,o)=>searchSource(s,q,m,c,{...o,fetcher:wrapFetch}),fetchSourceContent:(s,r,o)=>fetchSourceContent(s,r,{...o,fetcher:wrapFetch}),validateClaims,validateSourceLimit,parseAbstracts,fetchEvidence:(url,opts)=>fetchEvidence(url,opts,{fetcher:fetchImpl,sleep:async()=>{}}),Date,AbortSignal,Request,Response,URLSearchParams,AbortController,setTimeout,clearTimeout,console,fetch:fetchImpl,Deno:{env:{get:(key)=>key==='DEEPSEEK_API_KEY'?'test-key':'test'},serve:fn=>{handler=fn}}};
  vm.runInNewContext(source,ctx);
  const response=await handler(new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer test-token','Content-Type':'application/json'},body:JSON.stringify(body === undefined ? {} : body)}));
  return {status:response.status,body:await response.json(),writes,filters};
}
const valid={content_id:'HT-0002',topic_brief_version:6,contract_version:1,research_mode:'EVIDENCE_FIRST',max_sources:12};
test('unauthorized request never calls research or writes',async()=>{const r=await harness({body:valid,authorized:false});assert.equal(r.status,401);assert.equal(r.writes.length,0)});
test('HOLD rejects execution before writes',async()=>{const r=await harness({body:valid,hold:true});assert.equal(r.status,409);assert.equal(r.writes.length,0)});
test('unsupported contract is rejected before writes',async()=>{const r=await harness({body:{...valid,contract_version:2}});assert.equal(r.status,400);assert.equal(r.writes.length,0)});
test('calendar overflow date rejected before writes',async()=>{const r=await harness({body:{...valid,evidence_cutoff_date:'2026-02-31'}});assert.equal(r.status,400);assert.equal(r.writes.length,0)});
test('null request returns validation error',async()=>{const r=await harness({body:null});assert.equal(r.status,400);assert.equal(r.writes.length,0)});
test('upstream outage fails execution without storing dossier',async()=>{const r=await harness({body:valid});assert.equal(r.status,500);assert.equal(r.writes.filter(x=>x.table==='medical_research_dossiers').length,0);assert.equal(r.writes.at(-1).value.status,'FAILED')});

function mockResearch({abstract=true,unknownCitation=false,truncated=false,moreOnRetry=false}={}) {
 let searches=0;let modelCalls=0;
 const fetchImpl=async(url,options)=>{
  const u=new URL(url);
  if(u.pathname.endsWith('esearch.fcgi'))return Response.json({esearchresult:{idlist:[String(++searches)]}});
  if(u.pathname.endsWith('esummary.fcgi')){const id=u.searchParams.get('id');return Response.json({result:{[id]:{title:({1:'Physical activity guidelines for healthy adults',2:'Sleep duration recommendations for healthy adults',3:'Healthy dietary patterns systematic review',4:'Sedentary behavior and sitting breaks systematic review',5:'Safety and adverse events of yoga systematic review',6:'Water intake and hydration status systematic review'}[id]||'Physical activity guidelines for healthy adults'),authors:[],pubdate:'2025',pubtype:['Systematic Review']}}})}
  if(u.pathname.endsWith('efetch.fcgi'))return new Response('<PubmedArticleSet>'+u.searchParams.get('id').split(',').map(id=>'<PubmedArticle><PMID>'+id+'</PMID>'+(abstract?'<Abstract><AbstractText>Healthy adult routines were studied. Evidence is limited.</AbstractText></Abstract>':'')+'</PubmedArticle>').join('')+'</PubmedArticleSet>');
  if(u.hostname==='api.deepseek.com'){
   modelCalls++;const sent=JSON.parse(options.body);if(modelCalls===2)assert.match(sent.messages[0].content,/at least three are required/);const context=JSON.parse(sent.messages[1].content);assert.ok(context.sources.every(x=>x.abstract_text));
   return Response.json({usage:{prompt_tokens:120,completion_tokens:80,total_tokens:200},choices:[{finish_reason:truncated?'length':'stop',message:{content:JSON.stringify({medical_summary:'Draft research only',medical_claims:(moreOnRetry&&modelCalls===2?context.sources.slice(0,3):context.sources.slice(0,1)).map((src,i)=>({statement:'Evidence remains limited '+(i+1)+'.',source_ids:[unknownCitation?'PMID:999':src.source_id],verification_status:'VERIFIED',evidence_strength:'HIGH'}))})}}]});
  }throw Error('unexpected URL');
 };return {fetchImpl,get modelCalls(){return modelCalls}};
}
test('end-to-end draft persists sources and unverified claims, without approving content',async()=>{
 const mock=mockResearch();const r=await harness({body:valid,fetchImpl:mock.fetchImpl});assert.equal(r.status,200);assert.equal(r.body.source_count,6);assert.equal(mock.modelCalls,2);
 const d=r.writes.find(x=>x.table==='medical_research_dossiers').value.dossier;
 assert.equal(d.agent03_handoff_allowed,false);assert.equal(d.requires_medical_review,true);assert.equal(d.medical_claims[0].verification_status,'UNVERIFIED');assert.equal(d.recommended_next_step,'MANUAL_SOURCE_VERIFICATION');assert.ok(d.evidence_sources.every(x=>x.abstract_text));
 assert.equal(r.writes.filter(x=>['content_items','topic_briefs','pb_tasks'].includes(x.table)).length,0);assert.equal(r.writes.at(-1).value.status,'COMPLETED');
});
test('no abstracts blocks model spend and dossier persistence',async()=>{const mock=mockResearch({abstract:false});const r=await harness({body:valid,fetchImpl:mock.fetchImpl});assert.equal(r.status,500);assert.equal(mock.modelCalls,0);assert.equal(r.writes.filter(x=>x.table==='medical_research_dossiers').length,0)});
test('invented citation fails closed',async()=>{const mock=mockResearch({unknownCitation:true});const r=await harness({body:valid,fetchImpl:mock.fetchImpl});assert.equal(r.status,500);assert.equal(r.writes.at(-1).value.status,'FAILED');assert.equal(r.writes.filter(x=>x.table==='medical_research_dossiers').length,0)});
test('truncated model response fails closed',async()=>{const mock=mockResearch({truncated:true});const r=await harness({body:valid,fetchImpl:mock.fetchImpl});assert.equal(r.status,500);assert.equal(r.writes.filter(x=>x.table==='medical_research_dossiers').length,0)});
test('coverage audit counts only sources actually retained by budget',async()=>{const mock=mockResearch();const r=await harness({body:{...valid,max_sources:1},fetchImpl:mock.fetchImpl});assert.equal(r.status,200);const d=r.writes.find(x=>x.table==='medical_research_dossiers').value.dossier;assert.equal(Object.values(d.retrieval_audit).reduce((n,x)=>n+x.selected,0),1);assert.ok(d.evidence_gaps.length>=5)});

// Ownership and immutable-input regressions. These assert request predicates as well as outcomes.
test('unknown or other-owner content is rejected before execution',async()=>{
 const r=await harness({body:valid,dataOverrides:{content_items:null}});
 assert.equal(r.status,404);assert.equal(r.writes.length,0);
 assert.ok(r.filters.some(x=>x.table==='content_items'&&x.column==='owner_id'&&x.value==='owner-1'));
});
test('dossier reads are scoped to authenticated owner and resolved content UUID',async()=>{
 const r=await harness({body:{action:'LIST_DOSSIERS',content_id:'HT-0002'}});
 assert.equal(r.status,200);assert.equal(r.writes.length,0);
 for(const table of ['content_items','medical_research_dossiers'])assert.ok(r.filters.some(x=>x.table===table&&x.column==='owner_id'&&x.value==='owner-1'));
 assert.ok(r.filters.some(x=>x.table==='medical_research_dossiers'&&x.column==='content_item_id'&&x.value==='item-1'));
});
test('dossier read cannot disclose other-owner content',async()=>{
 const r=await harness({body:{action:'LIST_DOSSIERS',content_id:'HT-0002'},dataOverrides:{content_items:null}});
 assert.equal(r.status,404);assert.equal(r.writes.length,0);
});
test('missing immutable brief version rejects before paid work',async()=>{
 const r=await harness({body:valid,dataOverrides:{topic_briefs:null}});
 assert.equal(r.status,404);assert.equal(r.writes.length,0);
 assert.ok(r.filters.some(x=>x.table==='topic_briefs'&&x.column==='version'&&x.value===6));
 assert.ok(r.filters.some(x=>x.table==='topic_briefs'&&x.column==='owner_id'&&x.value==='owner-1'));
});
test('brief without queries is rejected',async()=>{const r=await harness({body:valid,dataOverrides:{topic_briefs:{research_questions:['x'],search_queries:[]}}});assert.equal(r.status,422);assert.equal(r.writes.length,0)});
test('wrong provider rejects before execution',async()=>{const r=await harness({body:valid,dataOverrides:{llm_settings:{provider:'other'}}});assert.equal(r.status,422);assert.equal(r.writes.length,0)});
test('future evidence cutoff rejected',async()=>{const r=await harness({body:{...valid,evidence_cutoff_date:'2999-01-01'}});assert.equal(r.status,400);assert.equal(r.writes.length,0)});
test('array request rejected',async()=>{const r=await harness({body:[]});assert.equal(r.status,400);assert.equal(r.writes.length,0)});
test('repeated PMID across domains is stored once',async()=>{
 const mock=mockResearch();const fetchImpl=(url,options)=>new URL(url).pathname.endsWith('esearch.fcgi')?Promise.resolve(Response.json({esearchresult:{idlist:['1']}})):mock.fetchImpl(url,options);
 const r=await harness({body:valid,fetchImpl});assert.equal(r.status,200);assert.equal(r.body.source_count,1);
 const dossierWrites=r.writes.filter(x=>x.table==='medical_research_dossiers');assert.equal(dossierWrites.length,1);assert.equal(dossierWrites[0].action,'insert');
});
test('invalid model JSON fails without dossier',async()=>{
 const mock=mockResearch();const fetchImpl=(url,options)=>new URL(url).hostname==='api.deepseek.com'?Promise.resolve(Response.json({choices:[{finish_reason:'stop',message:{content:'{invalid'}}]})):mock.fetchImpl(url,options);
 const r=await harness({body:valid,fetchImpl});assert.equal(r.status,500);assert.equal(r.writes.filter(x=>x.table==='medical_research_dossiers').length,0);assert.equal(r.writes.at(-1).value.status,'FAILED');
});

test('successful dossier records bounded public usage and runtime provenance',async()=>{
 const mock=mockResearch();const r=await harness({body:valid,fetchImpl:mock.fetchImpl});assert.equal(r.status,200);
 const d=r.writes.find(x=>x.table==='medical_research_dossiers').value.dossier;
 assert.equal(d.execution_audit.usage.total_tokens,400);assert.equal(d.execution_audit.usage_available,true);
 assert.equal(d.execution_audit.runtime_revision,'agent02-guidance-library-20261124');
 assert.ok(d.execution_audit.elapsed_ms>=0);assert.equal(d.execution_audit.abstract_bearing_sources,6);
 assert.equal(JSON.stringify(d).includes('test-key'),false);
});
test('a draft with fewer than three claims gets one more synthesis and keeps the richer valid draft',async()=>{const mock=mockResearch({moreOnRetry:true});const r=await harness({body:valid,fetchImpl:mock.fetchImpl});assert.equal(r.status,200);assert.equal(mock.modelCalls,2);const d=r.writes.find(x=>x.table==='medical_research_dossiers').value.dossier;assert.equal(d.medical_claims.length,3);assert.ok(d.medical_claims.every(c=>c.verification_status==='UNVERIFIED'))});

test('no enabled research source stops the run before any spend or write',async()=>{const r=await harness({body:valid,sourceRows:[{...PUBMED_ROW,enabled:false}]});assert.equal(r.status,503);assert.match(r.body.error,/No enabled research evidence source/);assert.equal(r.writes.length,0)});
test('an invalid source row is refused and named in the error',async()=>{const r=await harness({body:valid,sourceRows:[{...PUBMED_ROW,allowed_domains:['evil.example.com']}]});assert.equal(r.status,503);assert.match(r.body.error,/pubmed - allowed_domains outside/);assert.equal(r.writes.length,0)});
test('unreadable source settings fail closed',async()=>{const r=await harness({body:valid,sourceError:{message:'relation does not exist'}});assert.equal(r.status,503);assert.match(r.body.error,/Evidence source settings unavailable/);assert.equal(r.writes.length,0)});
test('the dossier records which source settings produced it, and max_documents caps the source count',async()=>{const mock=mockResearch();const r=await harness({body:valid,fetchImpl:mock.fetchImpl,sourceRows:[{...PUBMED_ROW,max_documents:4}]});assert.equal(r.status,200);assert.equal(r.body.source_count,4);const d=r.writes.find(x=>x.table==='medical_research_dossiers').value.dossier;assert.deepEqual(d.evidence_source_config.research_sources,['pubmed']);assert.match(d.evidence_source_config.config_version,/^src-/);assert.deepEqual(d.execution_audit.evidence_source_config,d.evidence_source_config)});

// ---- Phase 2: several sources for one topic ----
export const MEDLINE_ROW={code:'medlineplus',name:'MedlinePlus',connector_type:'medlineplus',role:'BACKGROUND',enabled:true,priority:20,max_documents:2,min_documents:0,allowed_domains:['wsearch.nlm.nih.gov'],max_age_years:null,region:'US'};
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const wsearchXml=docs=>'<?xml version="1.0"?><nlmSearchResult><list>'+docs.map(([slug,title,text])=>'<document rank="0" url="https://medlineplus.gov/'+slug+'.html"><content name="title">'+esc(title)+'</content><content name="FullSummary">'+esc(text)+'</content></document>').join('')+'</list></nlmSearchResult>';
function mockMultiSource({medline='ok',conflict=true}={}){
 const base=mockResearch();let modelContext=null;
 const fetchImpl=async(url,options)=>{
  const u=new URL(url);
  if(u.hostname==='wsearch.nlm.nih.gov'){if(medline==='down')return new Response('busy',{status:503});return new Response(medline==='empty'?wsearchXml([]):wsearchXml([['healthyroutine','Healthy <span class="qt1">Daily</span> Routine','<p>Regular activity and sleep support health. See a doctor if you have chest pain.</p>']]));}
  if(u.hostname==='api.deepseek.com'){
   const sent=JSON.parse(options.body);modelContext=JSON.parse(sent.messages[1].content);
   const ids=modelContext.sources.map(s=>s.source_id),bg=ids.find(id=>id.startsWith('MEDLINEPLUS:')),pm=ids.filter(id=>id.startsWith('PMID:'));
   const claims=[{statement:'Healthy adult routines were studied.',source_ids:bg?[pm[0],bg]:[pm[0]]},{statement:'Evidence is limited.',source_ids:[pm[1]]},{statement:'Evidence remains limited.',source_ids:[pm[2]]}];
   return Response.json({usage:{total_tokens:10},choices:[{finish_reason:'stop',message:{content:JSON.stringify({medical_summary:'Draft',medical_claims:claims,source_conflicts:conflict&&bg?[{topic:'activity',source_ids:[pm[0],bg],description:'The study and the summary describe activity differently.'},{topic:'bad',source_ids:['PMID:999'],description:'unknown source only'}]:[]})}}]});
  }
  return base.fetchImpl(url,options);
 };return {fetchImpl,get context(){return modelContext}};
}
const dossierOf=r=>r.writes.find(x=>x.table==='medical_research_dossiers').value.dossier;
test('a background source adds a labelled summary on top of the research sources',async()=>{
 const m=mockMultiSource();const r=await harness({body:valid,fetchImpl:m.fetchImpl,sourceRows:[PUBMED_ROW,MEDLINE_ROW]});assert.equal(r.status,200);
 const d=dossierOf(r),bg=d.evidence_sources.find(s=>s.source_id==='MEDLINEPLUS:healthyroutine');
 assert.ok(bg);assert.equal(bg.source_role,'BACKGROUND');assert.equal(bg.source_code,'medlineplus');assert.equal(bg.title,'Healthy Daily Routine');assert.match(bg.abstract_text,/^Regular activity and sleep support health\. See a doctor/);assert.match(bg.content_sha256,/^[0-9a-f]{64}$/);
 assert.equal(d.evidence_sources.filter(s=>s.source_role==='RESEARCH').length,6);assert.deepEqual(d.evidence_source_config.background_sources,['medlineplus']);
 assert.ok(m.context.sources.some(s=>s.source_id==='MEDLINEPLUS:healthyroutine'));
});
test('a claim backed by two different sources is marked MULTI_SOURCE, others SINGLE_SOURCE',async()=>{
 const r=await harness({body:valid,fetchImpl:mockMultiSource().fetchImpl,sourceRows:[PUBMED_ROW,MEDLINE_ROW]});const d=dossierOf(r);
 assert.equal(d.medical_claims[0].corroboration,'MULTI_SOURCE');assert.deepEqual(d.medical_claims[0].source_codes,['pubmed','medlineplus']);
 assert.equal(d.medical_claims[1].corroboration,'SINGLE_SOURCE');assert.equal(d.execution_audit.multi_source_claims,1);
 assert.ok(d.medical_claims.every(c=>c.verification_status==='UNVERIFIED'));
});
test('a disagreement between sources is kept as an evidence gap; one naming fewer than two known sources is dropped',async()=>{
 const d=dossierOf(await harness({body:valid,fetchImpl:mockMultiSource().fetchImpl,sourceRows:[PUBMED_ROW,MEDLINE_ROW]}));
 assert.equal(d.source_conflicts.length,1);assert.ok(d.evidence_gaps.some(g=>/^Sources differ on activity: .*MEDLINEPLUS:healthyroutine/.test(g)));
});
test('the source mix records what each source contributed',async()=>{
 const d=dossierOf(await harness({body:valid,fetchImpl:mockMultiSource().fetchImpl,sourceRows:[PUBMED_ROW,MEDLINE_ROW]}));
 const mix=Object.fromEntries(d.source_mix.map(m=>[m.code,m]));assert.equal(mix.pubmed.readable,6);assert.equal(mix.medlineplus.readable,1);assert.equal(mix.medlineplus.cited_by_claims,1);
});
test('a background source that is down does not stop the run; the gap and failure are recorded',async()=>{
 const r=await harness({body:valid,fetchImpl:mockMultiSource({medline:'down'}).fetchImpl,sourceRows:[PUBMED_ROW,MEDLINE_ROW]});assert.equal(r.status,200);const d=dossierOf(r);
 assert.equal(d.evidence_sources.some(s=>s.source_role==='BACKGROUND'),false);assert.match(d.background_retrieval_audit.medlineplus.error,/503/);
 assert.ok(d.evidence_gaps.some(g=>/MedlinePlus had no matching summary for this topic \(request failed\)/.test(g)));assert.ok(d.evidence_gaps.some(g=>/requests failed \(medlineplus\)/.test(g)));
});
test('min_documents stops the run with a clear reason when a required source has nothing, before any model spend',async()=>{
 const m=mockMultiSource({medline:'empty'});const r=await harness({body:valid,fetchImpl:m.fetchImpl,sourceRows:[PUBMED_ROW,{...MEDLINE_ROW,min_documents:1}]});
 assert.equal(r.status,500);assert.match(r.body.error,/Minimum source mix not met: medlineplus provided 0 of the required 1/);assert.equal(m.context,null);
 assert.equal(r.writes.some(x=>x.table==='medical_research_dossiers'),false);
});
test('a background source alone cannot run research: a research source is still required',async()=>{const r=await harness({body:valid,sourceRows:[MEDLINE_ROW]});assert.equal(r.status,503);assert.match(r.body.error,/No enabled research evidence source/);assert.equal(r.writes.length,0)});

// ---- Phase 4: guidance library in Agent 02 ----
const ICMR_ROW={code:'icmr_nin',name:'ICMR-NIN guidance',connector_type:'curated_library',role:'GUIDANCE',enabled:true,priority:5,max_documents:2,min_documents:0,allowed_domains:['www.nin.res.in'],max_age_years:null,region:'IN'};
const LIB=[{doc_key:'icmr_routine',source_code:'icmr_nin',title:'Dietary Guidelines for Indians 2024: Guideline 10, physical activity and daily routine',issuing_body:'ICMR-NIN',document_title:'Dietary Guidelines for Indians (2024)',section:'Guideline 10',publication_date:'2024',url:'https://www.nin.res.in/dg.pdf',region:'IN',audience:'Adults in India',keywords:['routine','physical activity','sleep'],content_text:'A minimum 30-45 minutes brisk walk among adults helps in maintaining good health.',content_sha256:'abc',status:'ACTIVE'}];
test('a guidance source adds a labelled official excerpt from the library, recorded as guidance in the dossier',async()=>{
 const m=mockMultiSource();const r=await harness({body:valid,fetchImpl:m.fetchImpl,sourceRows:[PUBMED_ROW,ICMR_ROW],library:LIB});assert.equal(r.status,200);
 const d=dossierOf(r),g=d.evidence_sources.find(s=>s.source_id==='GUIDE:icmr_routine');
 assert.ok(g);assert.equal(g.source_role,'GUIDANCE');assert.equal(g.source_code,'icmr_nin');assert.equal(g.region,'IN');assert.match(g.document_type,/Official guidance excerpt/);
 assert.deepEqual(d.evidence_source_config.guidance_sources,['icmr_nin']);assert.ok(m.context.sources.some(s=>s.source_id==='GUIDE:icmr_routine'));
 assert.ok(r.filters.some(f=>f.table==='guidance_documents'&&f.column==='status'&&f.value==='ACTIVE'));
});
test('an unreadable guidance library is recorded and skipped; research still runs',async()=>{
 const r=await harness({body:valid,fetchImpl:mockMultiSource().fetchImpl,sourceRows:[PUBMED_ROW,ICMR_ROW],libraryError:{message:'relation missing'}});assert.equal(r.status,200);
 const d=dossierOf(r);assert.equal(d.evidence_sources.some(s=>s.source_role==='GUIDANCE'),false);assert.match(d.background_retrieval_audit.icmr_nin.error,/Guidance library unavailable/);
 assert.ok(d.evidence_gaps.some(g=>/ICMR-NIN guidance had no matching guidance document for this topic \(request failed\)/.test(g)));
});
test('no library row is read when no guidance source is switched on',async()=>{const r=await harness({body:valid,fetchImpl:mockMultiSource().fetchImpl,sourceRows:[PUBMED_ROW]});assert.equal(r.status,200);assert.equal(r.filters.some(f=>f.table==='guidance_documents'),false)});
