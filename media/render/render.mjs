// Stream 03: renders an output folder (scene-plan.json + asset-manifest.json) into
// video.mp4 (H.264 + AAC), captions.srt and render-report.json.
//   node media/render/render.mjs <out-folder> [--no-burned-captions] [--scale 0.5] [--stills 1000,60000] [--concurrency N]
// --scale below 1 is a draft for checking: it writes draft-video.mp4 and draft-captions.srt and never a render
// report. A draft may be made while voices or visuals are still waiting for review (watching it is part of the
// review); the full-size video.mp4 needs every review to be PASS. --stills renders PNGs to <out>/stills/ instead of the video.
import {writeFileSync, mkdirSync, rmSync, cpSync, existsSync, readFileSync} from 'node:fs';
import {join, dirname, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {loadFolder, buildRenderReport, parseProbe, RefusedError} from './lib/folder.mjs';
import {buildInputProps, referencedFiles, videoCues, msToFrame} from './lib/timeline.mjs';
import {toSrt,toAltSrt} from './lib/captions.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const require=createRequire(import.meta.url);
export const COMPOSITION_ID='HealthVideo';

export function parseArgs(argv){
 const o={outDir:null,burnCaptions:true,scale:1,stills:null,concurrency:null};
 for(let i=0;i<argv.length;i++){
  const a=argv[i];
  if(a==='--no-burned-captions')o.burnCaptions=false;
  else if(a==='--scale'){o.scale=Number(argv[++i]);if(!(o.scale>0&&o.scale<=1))throw new RefusedError('--scale must be > 0 and <= 1');}
  else if(a==='--stills'){o.stills=String(argv[++i]||'').split(',').map(Number);if(!o.stills.length||o.stills.some(x=>!Number.isInteger(x)||x<0))throw new RefusedError('--stills takes comma-separated millisecond positions');}
  else if(a==='--concurrency')o.concurrency=Number(argv[++i]);
  else if(a.startsWith('--'))throw new RefusedError('Unknown option '+a);
  else if(!o.outDir)o.outDir=a;
  else throw new RefusedError('Unexpected argument '+a);
 }
 if(!o.outDir)throw new RefusedError('usage: node media/render/render.mjs <out-folder> [--no-burned-captions] [--scale 0.5] [--stills ms,ms] [--concurrency N]');
 return o;
}

// Remotion's bundled ffprobe (shipped in the platform compositor package).
function ffprobePath(){
 const pkg={'win32-x64':'@remotion/compositor-win32-x64-msvc','darwin-x64':'@remotion/compositor-darwin-x64','darwin-arm64':'@remotion/compositor-darwin-arm64','linux-x64':'@remotion/compositor-linux-x64-gnu','linux-arm64':'@remotion/compositor-linux-arm64-gnu'}[process.platform+'-'+process.arch];
 if(!pkg)throw Error('No Remotion compositor for '+process.platform+'-'+process.arch);
 const dir=dirname(require.resolve(pkg));
 return {bin:join(dir,process.platform==='win32'?'ffprobe.exe':'ffprobe'),dir};
}
export function probe(file){
 const {bin,dir}=ffprobePath();
 const env={...process.env,LD_LIBRARY_PATH:dir+(process.env.LD_LIBRARY_PATH?':'+process.env.LD_LIBRARY_PATH:''),DYLD_LIBRARY_PATH:dir};
 return parseProbe(execFileSync(bin,['-v','error','-of','json','-show_format','-show_streams',file],{env,encoding:'utf8'}));
}

export async function render(opts){
 const t0=Date.now();
 const draft=opts.scale!==1;
 const {baseDir,plan,manifest,pending_reviews}=loadFolder(opts.outDir,{allowPending:draft});
 const {fps}=plan;
 const inputProps=buildInputProps(plan,manifest,{burnCaptions:opts.burnCaptions});
 const log=(...a)=>console.log('[render]',...a);
 if(draft&&pending_reviews)log('DRAFT ONLY:',pending_reviews,'asset(s) still waiting for review; this draft is for checking, not for publishing');
 log(plan.plan_id,'|',manifest.scenes.length,'scenes |',inputProps.durationInFrames,'frames @',fps,'fps | captions burned in:',opts.burnCaptions);

 // Only the files the manifest references are served to the renderer.
 const stage=join(tmpdir(),'media-render-'+randomBytes(6).toString('hex'));
 for(const f of referencedFiles(manifest)){mkdirSync(dirname(join(stage,f)),{recursive:true});cpSync(join(baseDir,f),join(stage,f));}
 mkdirSync(stage,{recursive:true});
 const {bundle}=await import('@remotion/bundler');
 const {selectComposition,renderMedia,renderStill,ensureBrowser}=await import('@remotion/renderer');
 try{
  await ensureBrowser();
  const serveUrl=await bundle({entryPoint:join(here,'src','index.jsx'),publicDir:stage});
  const composition=await selectComposition({serveUrl,id:COMPOSITION_ID,inputProps});
  const common={serveUrl,composition,inputProps,scale:opts.scale};

  if(opts.stills){
   mkdirSync(join(baseDir,'stills'),{recursive:true});
   const out=[];
   for(const ms of opts.stills){
    const frame=Math.min(composition.durationInFrames-1,msToFrame(ms,fps));
    const output=join(baseDir,'stills','still-'+String(ms).padStart(7,'0')+'.png');
    await renderStill({...common,frame,output});
    out.push(output);log('still',ms,'ms -> frame',frame,'->',output);
   }
   return {stills:out};
  }

  // Captions file from the voice word timings (2 lines of up to 42 characters per cue).
  // A Hindi plan also gets the Hinglish track (same cue times, Roman letters) for a second YouTube caption file.
  const cues=videoCues(manifest,{maxLineChars:42,maxLines:2},plan);
  writeFileSync(join(baseDir,draft?'draft-captions.srt':'captions.srt'),toSrt(cues));
  const latnFile=plan.language==='hindi'?(draft?'draft-captions.hi-Latn.srt':'captions.hi-Latn.srt'):null;
  if(latnFile){writeFileSync(join(baseDir,latnFile),toAltSrt(cues));log('Hinglish caption track ->',latnFile);}
  const reportFile=join(baseDir,'render-report.json');
  if(!draft&&existsSync(reportFile))rmSync(reportFile);

  const videoFile=join(baseDir,draft?'draft-video.mp4':'video.mp4');
  let last=-1;
  await renderMedia({...common,codec:'h264',audioCodec:'aac',outputLocation:videoFile,overwrite:true,concurrency:opts.concurrency||null,
   onProgress:({progress})=>{const p=Math.floor(progress*20);if(p!==last){last=p;log('progress',(p*5)+'%','after',Math.round((Date.now()-t0)/1000)+'s');}}});
  const probed=probe(videoFile);
  const renderMs=Date.now()-t0;
  log('video',probed.width+'x'+probed.height,probed.fps+'fps',probed.duration_ms+'ms',probed.video_codec+'/'+probed.audio_codec,'in',Math.round(renderMs/1000)+'s');
  if(draft){log('draft render at scale',opts.scale,'->',videoFile,'(no render-report.json: only a full-size render of fully reviewed assets gets one)');return {draft:true,videoFile,pending_reviews,probe:probed,renderMs};}
  const rendererVersion=JSON.parse(readFileSync(require.resolve('remotion/package.json'),'utf8')).version;
  const report=buildRenderReport({baseDir,plan,manifest,probe:probed,captions:{cue_count:cues.length,burned_in:opts.burnCaptions,hinglish_file:latnFile},rendererVersion,renderMs});
  writeFileSync(reportFile,JSON.stringify(report,null,1)+'\n');
  log('render-report.json valid; human_review PENDING; publishing_allowed false');
  return {report,renderMs};
 }finally{
  rmSync(stage,{recursive:true,force:true});
 }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 let opts;
 try{opts=parseArgs(process.argv.slice(2));}catch(e){console.error(e.message);process.exit(2);}
 render(opts).catch(e=>{console.error(e instanceof RefusedError?e.message:(e.stack||e.message));process.exit(e instanceof RefusedError?2:1);});
}
