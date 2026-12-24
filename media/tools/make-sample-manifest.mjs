// Makes a valid placeholder asset manifest for a scene plan, so Stream 03 can be built before Stream 02 exists:
//   node media/tools/make-sample-manifest.mjs <plan.json> <output-folder>
// Each scene gets a silent WAV of the estimated length and a plain CARD visual showing the approved on-screen text.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {sha256File, sha256Json} from '../contracts/common.mjs';
import {verifyPlanHash} from '../contracts/scene-plan.mjs';
import {validateAssetManifest} from '../contracts/asset-manifest.mjs';

export function silentWav(ms,rate=16000){
 const n=Math.round(rate*ms/1000),b=Buffer.alloc(44+n*2);
 b.write('RIFF',0);b.writeUInt32LE(36+n*2,4);b.write('WAVE',8);b.write('fmt ',12);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
 b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);
 return b;
}
// Spreads the narration words evenly over the duration, so captions can be tested.
const evenWords=(text,ms)=>{const w=text.split(/\s+/).filter(Boolean),step=Math.floor(ms/Math.max(1,w.length));return w.map((t,i)=>({text:t,start_ms:i*step,end_ms:(i+1)*step}));};

export function makeSampleManifest(plan,outDir){
 verifyPlanHash(plan);
 mkdirSync(join(outDir,'voice'),{recursive:true});
 const scenes=plan.scenes.map(s=>{
  const ms=s.estimated_duration_ms,file='voice/'+s.scene_id+'.wav',text=s.narration.map(n=>n.text).join(' ');
  writeFileSync(join(outDir,file),silentWav(ms));
  const overlays=s.kind==='CLOSING'?[{text:plan.disclaimer,finding_ids:[]}]:s.onscreen.map(o=>({text:o.text,finding_ids:o.finding_ids}));
  const per=Math.max(1,overlays.length),slice=Math.floor(ms/per);
  const visuals=(overlays.length?overlays:[null]).map((o,i)=>({asset_id:s.scene_id+'-card-'+i,type:'CARD',start_ms:i*slice,end_ms:i===per-1?ms:(i+1)*slice,overlay:o?[o]:[],background:{color:'#12324a'},provenance:{provider:'placeholder',licence:'Generated placeholder, no third-party content',ai_generated:false},review:{status:'PASS',reviewer:'placeholder-generator',notes:'Placeholder card for Stream 03 development.'}}));
  return {scene_id:s.scene_id,duration_ms:ms,voice:{file,sha256:sha256File(join(outDir,file)),duration_ms:ms,provider:'placeholder-silence',voice_name:'silent',spoken_text:text,words:evenWords(text,ms)},visuals};
 });
 const manifest={contract:'asset-manifest',version:1,plan_id:plan.plan_id,plan_sha256:plan.plan_sha256,created_at:new Date().toISOString(),generator:'make-sample-manifest',scenes,ai_generated_any:false,publishing_allowed:false};
 const result=validateAssetManifest(manifest,plan,{baseDir:outDir});
 writeFileSync(join(outDir,'scene-plan.json'),JSON.stringify(plan,null,1)+'\n');
 writeFileSync(join(outDir,'asset-manifest.json'),JSON.stringify(manifest,null,1)+'\n');
 return {manifest,...result,manifest_sha256:sha256Json(manifest)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [planFile,outDir]=process.argv.slice(2);
 if(!planFile||!outDir){console.error('usage: node media/tools/make-sample-manifest.mjs <plan.json> <output-folder>');process.exit(2);}
 const r=makeSampleManifest(JSON.parse(readFileSync(planFile,'utf8')),outDir);
 console.log(r.status,r.manifest.scenes.length+' scenes ->',join(outDir,'asset-manifest.json'));
}
