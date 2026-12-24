// The HINDI action of the script-writer edge function, run in a sandbox with a fake database and a fake model.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {webcrypto} from 'node:crypto';
import {scriptPacket,validateScript,assessScript,POLICY_VERSION,packagingInput,validatePackaging,finalizePackaging} from './script-policy.mjs';
import {runHindiEdition,HINDI_POLICY_VERSION,mergeHindiPackaging,TRANSLATE_SYSTEM,AUDIT_SYSTEM} from './hindi-policy.mjs';

const fixture=JSON.parse(readFileSync(new URL('../../../media/fixtures/script-salt-blood-pressure-v2.json',import.meta.url),'utf8'));
// The fixture may already carry a Hindi edition (media/tools/hindi-script.mjs); these tests start from the version without it.
delete fixture.agent07_handoff.scripts.hindi;delete fixture.hindi_edition;delete fixture.agent07_handoff.packaging?.hindi;fixture.agent07_handoff.packaging?.shorts?.forEach(x=>delete x.hindi_title);delete fixture.hindi_packaging;
const baseRow=()=>({id:'11111111-2222-3333-4444-555555555555',content_item_id:'item',strategy_report_id:'strategy',input_sha256:'a'.repeat(64),script_status:'READY_FOR_AGENT07',
 dossier:{scripts:structuredClone(fixture.agent07_handoff.scripts),agent07_handoff:structuredClone(fixture.agent07_handoff),provenance:{strategy_report_id:'strategy',execution_id:'old'}}});

async function run({row=baseRow(),latest=null,hold=false,auditAlwaysFails=false,badId=false}={}){
 const writes=[];let handler,network=0;
 const db={auth:{getUser:async()=>({data:{user:{id:'owner'}}})},from(table){let selection='';const q={select(s){selection=s;return q},eq(){return q},order(){return q},limit(){return q},
  insert(value){writes.push({table,action:'insert',value});return q},update(value){writes.push({table,action:'update',value});return q},
  maybeSingle:async()=>{
   if(table==='script_dossiers')return {data:selection==='id'?{id:latest||row.id}:row};
   if(table==='content_items')return {data:{id:'item',hold}};
   if(table==='llm_settings')return {data:{provider:'deepseek',model:'deepseek-flash'}};
   return {data:null};},
  single:async()=>({data:{id:table==='agent_executions'?'hindi-execution':'hindi-dossier'}})};return q;}};
 const fetch=async(url,options)=>{network++;const b=JSON.parse(options.body),system=b.messages[0].content,input=JSON.parse(b.messages[1].content);let out;
  if(system.startsWith(TRANSLATE_SYSTEM))out={items:input.items.map(x=>{const ws=String(x.english).split(/\s+/);return {path:x.path,hi:['यह',...(/\bday\b|daily/i.test(x.english)?['रोज़']:[]),...ws].join(' '),latn:['Yeh',...(/\bday\b|daily/i.test(x.english)?['roz']:[]),...ws].join(' ')};})};
  else if(system.startsWith(AUDIT_SYSTEM))out={checks:input.items.map(x=>({path:x.path,verdict:auditAlwaysFails&&x.path==='opening'?'REVISE':'PASS',reason:'checked'}))};
  else throw Error('unexpected prompt');
  return Response.json({usage:{total_tokens:5},choices:[{finish_reason:'stop',message:{content:JSON.stringify(out)}}]});};
 const code=stripTypeScriptTypes(readFileSync(new URL('./index.ts',import.meta.url),'utf8').replace(/^import .*;\n/gm,''));
 vm.runInNewContext(code,{createClient:()=>db,scriptPacket,validateScript,assessScript,POLICY_VERSION,packagingInput,validatePackaging,finalizePackaging,runHindiEdition,HINDI_POLICY_VERSION,mergeHindiPackaging,crypto:webcrypto,TextEncoder,Date,Request,Response,AbortSignal,fetch,Deno:{env:{get:()=>'test-only'},serve:fn=>handler=fn}});
 const r=await handler(new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer test'},body:JSON.stringify({action:'HINDI',script_dossier_id:badId?'nope':row.id})}));
 return {status:r.status,body:await r.json(),writes,network};
}

test('HINDI adds a checked Hindi edition as a new dossier row and leaves English and Hinglish unchanged',async()=>{
 const r=await run();
 assert.equal(r.status,200);assert.equal(r.body.script_status,'READY_FOR_AGENT07');
 const w=r.writes.find(x=>x.table==='script_dossiers');assert.equal(w.action,'insert');
 const d=w.value.dossier;
 assert.equal(d.agent07_handoff.scripts.hindi.language,'hindi');
 assert.ok(d.agent07_handoff.packaging.hindi.title_options.length>0);assert.ok(d.agent07_handoff.packaging.shorts.every(x=>x.hindi_title));assert.deepEqual(d.agent07_handoff.packaging.english,fixture.agent07_handoff.packaging.english);
 assert.deepEqual(d.agent07_handoff.scripts.english,fixture.agent07_handoff.scripts.english);
 assert.deepEqual(d.agent07_handoff.scripts.hinglish,fixture.agent07_handoff.scripts.hinglish);
 assert.equal(d.agent07_handoff.publishing_allowed,false);
 assert.equal(d.hindi_edition.base_script_dossier_id,baseRow().id);
 assert.equal(d.provenance.base_script_dossier_id,baseRow().id);
 assert.ok(!r.writes.some(x=>x.table==='script_dossiers'&&x.action==='update'));
});

test('HINDI refuses an old version, HOLD, a bad id or an existing Hindi edition before any paid call',async()=>{
 const withHindi=baseRow();withHindi.dossier.agent07_handoff.scripts.hindi={language:'hindi'};
 const notReady=baseRow();notReady.script_status='REVISION_REQUIRED';
 for(const x of [{latest:'99999999-2222-3333-4444-555555555555'},{hold:true},{badId:true},{row:withHindi},{row:notReady}]){
  const r=await run(x);assert.ok([400,409,422].includes(r.status),JSON.stringify(x)+' -> '+r.status);assert.equal(r.network,0);assert.equal(r.writes.length,0);
 }
});

test('a Hindi edition that fails the audit saves no dossier and leaves the script unchanged',async()=>{
 const r=await run({auditAlwaysFails:true});
 assert.equal(r.status,422);
 assert.equal(r.writes.some(x=>x.table==='script_dossiers'),false);
 assert.ok(r.writes.some(x=>x.table==='agent_executions'&&x.action==='update'&&x.value.status==='FAILED'));
});
