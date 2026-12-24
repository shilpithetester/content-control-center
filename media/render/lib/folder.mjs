// Loading and checking an output folder, and building the render report. Node built-ins and the
// media contracts only (no Remotion), so this is unit-testable from the repo root.
import {readFileSync, existsSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {sha256File, sha256Json} from '../../contracts/common.mjs';
import {validateScenePlan, verifyPlanHash} from '../../contracts/scene-plan.mjs';
import {validateAssetManifest} from '../../contracts/asset-manifest.mjs';
import {validateRenderReport, RENDER_REPORT_VERSION} from '../../contracts/render-report.mjs';
import {FIXED_TEXT} from './timeline.mjs';

export class RefusedError extends Error{}

const readJson=(file,label)=>{
 if(!existsSync(file))throw new RefusedError(label+' not found: '+file);
 try{return JSON.parse(readFileSync(file,'utf8'));}catch(e){throw new RefusedError(label+' is not valid JSON: '+e.message);}
};

// Refuses (throws RefusedError) unless the plan is intact and the manifest is valid and ASSETS_READY.
// allowPending (drafts only): assets still waiting for review are accepted, but every other check still applies.
export function loadFolder(outDir,{allowPending=false}={}){
 const baseDir=resolve(outDir);
 if(!existsSync(baseDir)||!statSync(baseDir).isDirectory())throw new RefusedError('Output folder not found: '+baseDir);
 const plan=readJson(join(baseDir,'scene-plan.json'),'scene-plan.json');
 const manifest=readJson(join(baseDir,'asset-manifest.json'),'asset-manifest.json');
 let result;
 try{validateScenePlan(plan);verifyPlanHash(plan);result=validateAssetManifest(manifest,plan,{baseDir});}
 catch(e){throw new RefusedError('Refusing to render: '+e.message);}
 if(result.status!=='ASSETS_READY'&&!allowPending)throw new RefusedError('Refusing to render: manifest is '+result.status+' ('+result.pending_reviews+' review(s) not PASS). Approve them with media/studio/review.mjs, or make a draft with --scale below 1.');
 return {baseDir,plan,manifest,manifest_sha256:result.manifest_sha256,pending_reviews:result.pending_reviews};
}

// Builds and validates the render report. probe = what ffprobe measured on the written video.
export function buildRenderReport({baseDir,plan,manifest,probe,captions,videoFile='video.mp4',captionsFile='captions.srt',rendererVersion,renderMs,renderedAt=new Date().toISOString()}){
 const report={
  contract:'render-report',version:RENDER_REPORT_VERSION,
  plan_id:plan.plan_id,plan_sha256:plan.plan_sha256,manifest_sha256:sha256Json(manifest),
  renderer:'remotion',renderer_version:rendererVersion||null,rendered_at:renderedAt,render_ms:renderMs??null,
  video:{file:videoFile,sha256:sha256File(join(baseDir,videoFile)),width:probe.width,height:probe.height,fps:probe.fps,duration_ms:probe.duration_ms,video_codec:probe.video_codec||null,audio_codec:probe.audio_codec||null,size_bytes:statSync(join(baseDir,videoFile)).size},
  captions:{file:captionsFile,sha256:sha256File(join(baseDir,captionsFile)),format:'srt',cue_count:captions.cue_count,burned_in:!!captions.burned_in,
   ...(captions.hinglish_file?{hinglish:{file:captions.hinglish_file,sha256:sha256File(join(baseDir,captions.hinglish_file)),format:'srt',note:'Same cue times as the Hindi captions, in Roman letters; upload as a second caption track.'}}:{})},
  on_screen_text:{source:'manifest overlay items, plan disclaimer and plan source titles only',fixed_renderer_text:[...FIXED_TEXT]},
  ai_disclosure_required:manifest.ai_generated_any,
  render_status:'RENDERED',
  human_review:{status:'PENDING',reviewer:null,notes:'A person must watch the full video before any publishing decision.'},
  publishing_allowed:false,
 };
 return validateRenderReport(report,plan,manifest,{baseDir});
}

// Parses `ffprobe -of json -show_format -show_streams` output.
export function parseProbe(json){
 const d=typeof json==='string'?JSON.parse(json):json;
 const v=(d.streams||[]).find(s=>s.codec_type==='video'),a=(d.streams||[]).find(s=>s.codec_type==='audio');
 if(!v)throw Error('ffprobe found no video stream');
 const [n,m]=String(v.avg_frame_rate||v.r_frame_rate||'0/1').split('/').map(Number);
 const fps=m?Math.round(n/m*1000)/1000:0;
 const seconds=Number(d.format?.duration??v.duration);
 return {width:v.width,height:v.height,fps:Math.abs(fps-Math.round(fps))<0.01?Math.round(fps):fps,duration_ms:Math.round(seconds*1000),video_codec:v.codec_name,audio_codec:a?.codec_name||null};
}
