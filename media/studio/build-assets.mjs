// Stream 02 (media studio): builds the voice and visuals for a scene plan and writes a validated asset manifest.
//   node media/studio/build-assets.mjs <plan.json> <out-folder> [--voice "<name>"] [--rate <-10..10>] [--pause-ms 600] [--no-stock]
//   node media/studio/build-assets.mjs <plan.json> <out-folder> --recordings <folder> --speaker "<name>" [--pause-ms 600] [--no-stock]
// With --recordings the voice is the presenter's own recording of each scene (<folder>/<scene_id>.m4a|wav|mp3|...,
// see media/studio/recording-kit.mjs); every recording starts review PENDING until a person confirms it says the script.
// Output: <out>/scene-plan.json, <out>/asset-manifest.json, <out>/voice/<scene_id>.wav, <out>/visuals/* (stock only).
// Stock footage (Pexels) is only fetched when PEXELS_API_KEY is set, and leaves the manifest ASSETS_PENDING_REVIEW
// until a person approves each clip with media/studio/review.mjs.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join, resolve, basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {sha256File, sha256Json} from '../contracts/common.mjs';
import {validateScenePlan, verifyPlanHash} from '../contracts/scene-plan.mjs';
import {validateAssetManifest, ASSET_MANIFEST_VERSION} from '../contracts/asset-manifest.mjs';
import {readWavInfo} from './wav.mjs';
import {spokenText, wordsFromEvents, sceneDurationMs, wordsPerMinute, DEFAULT_PAUSE_MS} from './timing.mjs';
import {cardVisuals} from './cards.mjs';
import {chooseVoice, assertProvider} from './voice/provider.mjs';
import {createWindowsSpeechProvider} from './voice/windows-speech.mjs';
import {findRecording, importRecording, HUMAN_PROVIDER, VOICE_REVIEW_NOTE} from './voice/recordings.mjs';
import {createPexelsProvider, stockQuery, PEXELS_LICENCE} from './stock/pexels.mjs';

export const GENERATOR='media-studio';

function stockFrom(options){
 if(options.stock===false)return null;
 if(options.stock)return options.stock;
 const key=(options.env||process.env).PEXELS_API_KEY;
 return key?createPexelsProvider({apiKey:key,fetch:options.fetch}):null;
}

async function stockVisual(stock,scene,durationMs,outDir,used,warnings){
 const query=stockQuery(scene);
 try{
  const hit=await stock.findVideo(query,{exclude:used});
  if(!hit){warnings.push(scene.scene_id+': no stock video for "'+query+'", cards only');return null;}
  used.add(hit.stock_id);
  const file='visuals/'+scene.scene_id+'-'+stock.id+'-'+hit.stock_id+'.mp4';
  await stock.download(hit.download_url,join(outDir,file));
  return {
   asset_id:scene.scene_id+'-stock-0',type:'VIDEO',layer:'background',loop:true,start_ms:0,end_ms:durationMs,
   file,sha256:sha256File(join(outDir,file)),width:hit.width,height:hit.height,source_duration_ms:Math.round(hit.duration_s*1000),
   overlay:[],
   provenance:{provider:stock.id,provider_kind:'STOCK',licence:PEXELS_LICENCE,source_url:hit.page_url,author:hit.author,author_url:hit.author_url,stock_id:hit.stock_id,query,ai_generated:false},
   review:{status:'PENDING',notes:'Check the footage is neutral and implies nothing the script does not say.'},
  };
 }catch(e){warnings.push(scene.scene_id+': stock skipped ('+e.message+')');return null;}
}

export async function buildAssets(plan,outDir,options={}){
 validateScenePlan(plan);verifyPlanHash(plan);
 const pauseMs=options.pauseMs??DEFAULT_PAUSE_MS;
 const rec=options.recordings||null;
 const stock=stockFrom(options);
 const log=options.log||(()=>{});
 mkdirSync(join(outDir,'voice'),{recursive:true});
 if(stock)mkdirSync(join(outDir,'visuals'),{recursive:true});

 const items=plan.scenes.map(s=>({id:s.scene_id,text:spokenText(s),file:'voice/'+s.scene_id+'.wav'}));
 let voice,voiceProvider,events,recorded;
 if(rec){
  if(typeof rec.speaker!=='string'||!rec.speaker.trim())throw Error('--speaker "<name>" required with --recordings');
  const found=plan.scenes.map(s=>({s,file:findRecording(rec.dir,s.scene_id)})),missing=found.filter(f=>!f.file);
  if(missing.length)throw Error('Missing recordings in '+rec.dir+': '+missing.map(f=>f.s.scene_id).join(', ')+' (save each scene as <scene_id>.m4a, .wav or .mp3)');
  voice={name:rec.speaker.trim(),culture:rec.culture||'hi-IN'};
  recorded=new Map(found.map(({s,file},i)=>{const r=importRecording({input:file,outFile:join(outDir,items[i].file),lines:s.narration.map(n=>n.text.trim()),convert:rec.convert,ffmpeg:rec.ffmpeg});return [s.scene_id,{...r,source_file:basename(file)}];}));
  log('voice: '+voice.name+' (own recordings from '+rec.dir+')');
 }else{
  voiceProvider=assertProvider(options.voiceProvider||createWindowsSpeechProvider({rate:options.rate??0}));
  voice=chooseVoice(await voiceProvider.listVoices(),{voice:options.voice});
  log('voice: '+voice.name+' ('+voice.culture+') via '+voiceProvider.id);
  const spoken=await voiceProvider.synthesize(items.map(it=>({id:it.id,text:it.text,out:resolve(outDir,it.file)})),{voice:voice.name,rate:options.rate??0});
  events=new Map(spoken.map(r=>[r.id,r.events]));
 }

 const warnings=[],used=new Set(),scenes=[];
 for(const [i,s] of plan.scenes.entries()){
  const it=items[i],wavPath=join(outDir,it.file);
  const info=readWavInfo(wavPath);
  if(info.format!==1)throw Error(s.scene_id+': voice WAV must be PCM');
  const voiceMs=info.duration_ms,durationMs=sceneDurationMs(voiceMs,pauseMs);
  const visuals=[];
  if(stock&&s.kind==='SECTION'){const v=await stockVisual(stock,s,durationMs,outDir,used,warnings);if(v)visuals.push(v);}
  visuals.push(...cardVisuals(plan,s,durationMs));
  scenes.push({
   scene_id:s.scene_id,duration_ms:durationMs,
   voice:rec
    ?{asset_id:s.scene_id+'-voice',file:it.file,sha256:sha256File(wavPath),duration_ms:voiceMs,sample_rate:info.sample_rate,provider:HUMAN_PROVIDER,provider_kind:'HUMAN',voice_name:voice.name,voice_culture:voice.culture,source_file:recorded.get(s.scene_id).source_file,spoken_text:it.text,word_timing:'estimated from pauses between lines',words:recorded.get(s.scene_id).words,review:{status:'PENDING',notes:VOICE_REVIEW_NOTE}}
    :{file:it.file,sha256:sha256File(wavPath),duration_ms:voiceMs,sample_rate:info.sample_rate,provider:voiceProvider.id,voice_name:voice.name,voice_culture:voice.culture,rate:options.rate??0,spoken_text:it.text,words:wordsFromEvents(it.text,events.get(s.scene_id),voiceMs)},
   visuals,
  });
  log(s.scene_id+': '+voiceMs+' ms voice, '+wordsPerMinute(it.text,voiceMs)+' wpm, '+visuals.length+' visual(s)');
 }
 const manifest={
  contract:'asset-manifest',version:ASSET_MANIFEST_VERSION,plan_id:plan.plan_id,plan_sha256:plan.plan_sha256,
  created_at:(options.now||new Date()).toISOString(),generator:GENERATOR,
  scenes,ai_generated_any:false,publishing_allowed:false,
 };
 const result=validateAssetManifest(manifest,plan,{baseDir:outDir});
 writeFileSync(join(outDir,'scene-plan.json'),JSON.stringify(plan,null,1)+'\n');
 writeFileSync(join(outDir,'asset-manifest.json'),JSON.stringify(manifest,null,1)+'\n');
 return {manifest,...result,warnings,voice,manifest_sha256:sha256Json(manifest)};
}

// Totals used for the run summary and plausibility checks.
export function summarize(manifest){
 const words=manifest.scenes.reduce((n,s)=>n+s.voice.spoken_text.split(/\s+/).filter(Boolean).length,0);
 const voiceMs=manifest.scenes.reduce((n,s)=>n+s.voice.duration_ms,0);
 const totalMs=manifest.scenes.reduce((n,s)=>n+s.duration_ms,0);
 return {scenes:manifest.scenes.length,words,voice_ms:voiceMs,total_ms:totalMs,wpm:Math.round(words/(voiceMs/60000)*10)/10};
}

export function parseArgs(argv){
 const pos=[],o={};
 for(let i=0;i<argv.length;i++){
  const a=argv[i];
  if(a==='--voice')o.voice=argv[++i];
  else if(a==='--rate')o.rate=Number(argv[++i]);
  else if(a==='--pause-ms')o.pauseMs=Number(argv[++i]);
  else if(a==='--no-stock')o.stock=false;
  else if(a==='--recordings')(o.recordings??={}).dir=argv[++i];
  else if(a==='--speaker')(o.recordings??={}).speaker=argv[++i];
  else if(a.startsWith('--'))throw Error('Unknown option '+a);
  else pos.push(a);
 }
 if(o.recordings&&!o.recordings.dir)throw Error('--speaker needs --recordings <folder>');
 if(o.recordings&&(o.voice!==undefined||o.rate!==undefined))throw Error('--voice and --rate are for synthetic speech; not used with --recordings');
 if(o.rate!==undefined&&!(Number.isInteger(o.rate)&&o.rate>=-10&&o.rate<=10))throw Error('--rate must be an integer from -10 to 10');
 if(o.pauseMs!==undefined&&!(Number.isInteger(o.pauseMs)&&o.pauseMs>=0&&o.pauseMs<=5000))throw Error('--pause-ms must be an integer from 0 to 5000');
 return {planFile:pos[0],outDir:pos[1],options:o};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const {planFile,outDir,options}=parseArgs(process.argv.slice(2));
  if(!planFile||!outDir){console.error('usage: node media/studio/build-assets.mjs <plan.json> <out-folder> [--voice "<name>" --rate n | --recordings <folder> --speaker "<name>"] [--pause-ms n] [--no-stock]');process.exit(2);}
  const plan=JSON.parse(readFileSync(planFile,'utf8'));
  const r=await buildAssets(plan,outDir,{...options,log:m=>console.log('  '+m)});
  for(const w of r.warnings)console.warn('warning: '+w);
  const t=summarize(r.manifest);
  console.log(r.status+(r.pending_reviews?' ('+r.pending_reviews+' asset(s) to review)':'')+': '+t.scenes+' scenes, '+(t.total_ms/1000).toFixed(1)+' s, '+t.wpm+' wpm -> '+join(outDir,'asset-manifest.json'));
 }catch(e){console.error(e.message);process.exit(1);}
}
