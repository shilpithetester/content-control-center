// Adds a checked Hindi edition to a READY script fixture, on this PC, with the same code as Agent 06's HINDI action:
//   node media/tools/hindi-script.mjs media/fixtures/script-<name>.json [--model deepseek-flash]
//   node media/tools/hindi-script.mjs media/fixtures/script-<name>.json --packaging-only
//     keeps the existing Hindi script word for word (the presenter may already be recording from it) and adds only
//     the Hindi YouTube packaging (title options, thumbnail text, Short titles).
// Reads DEEPSEEK_API_KEY from the environment or supabase/functions/.env (never printed). Writes the Hindi script into
// agent07_handoff.scripts.hindi of the same file, plus a hindi_edition audit trail. English and Hinglish are not touched.
// A fixture that already has Hindi is refused (no silent replacement); a run that fails any check writes nothing.
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runHindiEdition, HINDI_POLICY_VERSION, mergeHindiPackaging} from '../../supabase/functions/script-writer/hindi-policy.mjs';

const root=join(dirname(fileURLToPath(import.meta.url)),'..','..');
const args=process.argv.slice(2),file=args.find(a=>!a.startsWith('--')),mi=args.indexOf('--model');
const model=mi>=0?args[mi+1]:'deepseek-flash';
if(!file){console.error('usage: node media/tools/hindi-script.mjs <script-fixture.json> [--model deepseek-flash]');process.exit(2);}

function apiKey(){
 if(process.env.DEEPSEEK_API_KEY)return process.env.DEEPSEEK_API_KEY;
 const env=join(root,'supabase','functions','.env');
 if(existsSync(env)){const m=readFileSync(env,'utf8').match(/^DEEPSEEK_API_KEY=(.+)$/m);if(m&&m[1].trim())return m[1].trim().replace(/^['"]|['"]$/g,'');}
 throw Error('DEEPSEEK_API_KEY not set (environment or supabase/functions/.env)');
}

const path=resolve(file),record=JSON.parse(readFileSync(path,'utf8')),h=record.agent07_handoff;
if(record.script_status!=='READY_FOR_AGENT07'||!h?.scripts?.english)throw Error('A READY_FOR_AGENT07 script with an English master is required');
const packagingOnly=args.includes('--packaging-only');
if(packagingOnly){if(!h.scripts.hindi){console.error('--packaging-only needs an existing Hindi script');process.exit(2);}if(h.packaging?.hindi){console.error('This fixture already has Hindi packaging; refusing to replace it.');process.exit(2);}}
else if(h.scripts.hindi){console.error('This fixture already has a Hindi script; refusing to replace it (use --packaging-only to add only the packaging).');process.exit(2);}
const key=apiKey(),usage={},started=Date.now();let calls=0;
async function call(system,input){
 for(let attempt=0;attempt<3;attempt++){
  calls++;
  const res=await fetch('https://api.deepseek.com/chat/completions',{method:'POST',signal:AbortSignal.timeout(120000),headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
   body:JSON.stringify({model,thinking:{type:'disabled'},response_format:{type:'json_object'},temperature:0,max_tokens:8000,messages:[{role:'system',content:system+' Return exactly one complete JSON object and nothing else.'},{role:'user',content:JSON.stringify(input)}]})});
  const data=await res.json();
  if(!res.ok)throw Error('DeepSeek HTTP '+res.status+': '+String(data?.error?.message||'').slice(0,200));
  for(const k of ['prompt_tokens','completion_tokens','total_tokens'])if(Number.isSafeInteger(data.usage?.[k]))usage[k]=(usage[k]||0)+data.usage[k];
  if(data.choices?.[0]?.finish_reason!=='stop'){if(attempt===2)throw Error('output truncated');continue;}
  try{return JSON.parse(String(data.choices[0].message.content).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{if(attempt===2)throw Error('malformed JSON three times');}
 }
}
console.log('Translating',record.topic,'with',model,'...');
const r=await runHindiEdition({english:h.scripts.english,packaging:h.packaging||null,keepScript:packagingOnly?h.scripts.hindi:null,facts:h.scripts.english.approved_evidence||[],call});
const trail={policy_version:HINDI_POLICY_VERSION,generated_by:'media/tools/hindi-script.mjs',base_script_dossier_id:record.script_dossier_id,status:r.status,quality:r.quality,audit:r.audit,repairs:r.repairs,problems:r.problems,model,usage,calls,elapsed_ms:Date.now()-started,created_at:new Date().toISOString()};
console.log('status',r.status,'| items',r.quality.items,'| passed',r.quality.passed??0,'| repairs',r.repairs.length,'| calls',calls,'| tokens',usage.total_tokens||0,'|',Math.round(trail.elapsed_ms/1000)+'s');
if(r.status!=='READY'){
 writeFileSync(path.replace(/\.json$/,'.hindi-failed.json'),JSON.stringify(trail,null,1)+'\n');
 console.error('Hindi edition did not pass every check; the fixture is unchanged. Details:',path.replace(/\.json$/,'.hindi-failed.json'));
 process.exit(1);
}
if(r.packaging)console.log('packaging kept',r.quality.packaging_kept+'/'+r.quality.packaging_items,r.packaging.dropped.length?'| dropped: '+r.packaging.dropped.map(d=>d.path).join(', '):'');
if(packagingOnly){if(!r.packaging){console.error('No packaging to add');process.exit(1);}h.packaging=mergeHindiPackaging(h.packaging,r.packaging);record.hindi_packaging=trail;}
else{h.scripts.hindi=r.script;if(r.packaging)h.packaging=mergeHindiPackaging(h.packaging,r.packaging);record.hindi_edition=trail;}
writeFileSync(path,JSON.stringify(record,null,1)+'\n');
console.log(packagingOnly?'wrote Hindi packaging into':'wrote Hindi script into',path);
