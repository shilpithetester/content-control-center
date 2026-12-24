// Unit tests for Stream 03. Runs from the repo root without media/render/node_modules (no Remotion imports).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {makeSampleManifest} from '../tools/make-sample-manifest.mjs';
import {wrapLines, buildCues, srtTime, toSrt} from './lib/captions.mjs';
import {msToFrame, sceneTimeline, totalFrames, visualLayers, videoCues, buildInputProps, referencedFiles, CORNER_LABEL, FADE_MS} from './lib/timeline.mjs';
import {loadFolder, buildRenderReport, parseProbe, RefusedError} from './lib/folder.mjs';
import {parseArgs} from './render.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const planFile=join(here,'..','fixtures','plan-salt-blood-pressure.english.json');
const plan=()=>JSON.parse(readFileSync(planFile,'utf8'));
const words=(text,start=0,step=300)=>text.split(' ').map((t,i)=>({text:t,start_ms:start+i*step,end_ms:start+(i+1)*step}));

function sampleFolder(t){
 const dir=mkdtempSync(join(tmpdir(),'media-render-test-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const r=makeSampleManifest(plan(),dir);
 return {dir,manifest:r.manifest,plan:JSON.parse(readFileSync(join(dir,'scene-plan.json'),'utf8'))};
}
const rewriteManifest=(dir,edit)=>{const f=join(dir,'asset-manifest.json'),m=JSON.parse(readFileSync(f,'utf8'));edit(m);writeFileSync(f,JSON.stringify(m));return m;};

// ---- captions / SRT
test('wrapLines keeps short text on one line and balances long text over two lines of <= 42 chars',()=>{
 assert.deepEqual(wrapLines('Short caption'),['Short caption']);
 const lines=wrapLines('Sodium and blood pressure show a progressive linear dose response');
 assert.equal(lines.length,2);
 assert.ok(lines.every(l=>l.length<=42),JSON.stringify(lines));
 assert.equal(lines.join(' '),'Sodium and blood pressure show a progressive linear dose response');
 assert.deepEqual(wrapLines('a b c',42,1),['a b c']);
});

test('buildCues regroups words without adding, dropping or changing any word',()=>{
 const text='Everyone says watch your salt, but what has research actually looked at? This video walks through published reviews and official guidance, one careful step at a time, without making personal recommendations.';
 const cues=buildCues(words(text));
 assert.equal(cues.map(c=>c.text).join(' '),text);
 assert.equal(cues.map(c=>c.lines.join(' ')).join(' '),text);
 for(const c of cues){
  assert.ok(c.lines.length<=2);
  assert.ok(c.lines.every(l=>l.length<=42),JSON.stringify(c.lines));
  assert.ok(c.end_ms>c.start_ms);
 }
 cues.slice(1).forEach((c,i)=>assert.ok(cues[i].end_ms<=c.start_ms,'cues must not overlap'));
 // Sentence ends close a cue.
 assert.ok(cues.some(c=>c.text.endsWith('looked at?')));
});

test('buildCues breaks on long pauses and caps cue duration; never runs past the scene end',()=>{
 const w=[{text:'one',start_ms:0,end_ms:200},{text:'two',start_ms:2000,end_ms:2200}];
 assert.equal(buildCues(w).length,2);
 const long=Array.from({length:12},(_,i)=>({text:'w'+i,start_ms:i*1000,end_ms:i*1000+900}));
 assert.ok(buildCues(long,{maxDurationMs:4000}).every(c=>c.end_ms-c.start_ms<=4300));
 const last=buildCues([{text:'end',start_ms:0,end_ms:100}],{sceneEndMs:500});
 assert.equal(last[0].end_ms,500);
 assert.deepEqual(buildCues([]),[]);
});

test('single-line burned-in cues stay within 42 characters',()=>{
 const text='Thresholds as stated in the review abstract only, with group means rather than personal predictions for anyone.';
 const cues=buildCues(words(text),{maxLineChars:42,maxLines:1});
 assert.ok(cues.every(c=>c.lines.length===1&&c.text.length<=42),JSON.stringify(cues.map(c=>c.text)));
});

test('srtTime and toSrt produce standard SRT',()=>{
 assert.equal(srtTime(0),'00:00:00,000');
 assert.equal(srtTime(3723004),'01:02:03,004');
 const srt=toSrt([{start_ms:0,end_ms:1500,lines:['Hello there,','second line']},{start_ms:1500,end_ms:2500,lines:['Next']}]);
 assert.equal(srt,'1\n00:00:00,000 --> 00:00:01,500\nHello there,\nsecond line\n\n2\n00:00:01,500 --> 00:00:02,500\nNext\n');
});

// ---- timing math
test('scene frames are contiguous and sum to round(total_ms * fps / 1000)',t=>{
 const {manifest}=sampleFolder(t);
 const sc=sceneTimeline(manifest,30);
 assert.equal(sc[0].from,0);
 sc.slice(1).forEach((s,i)=>assert.equal(s.from,sc[i].from+sc[i].durationInFrames));
 const totalMs=manifest.scenes.reduce((a,s)=>a+s.duration_ms,0);
 assert.equal(sc.at(-1).from+sc.at(-1).durationInFrames,Math.round(totalMs*30/1000));
 assert.equal(totalFrames(manifest,30),Math.round(totalMs*30/1000));
 assert.equal(msToFrame(1000,30),30);
 assert.equal(msToFrame(12462,30),374);
});

test('visual layers start at their scene offset, cross-fade into the next and never pass the video end',t=>{
 const {manifest,plan}=sampleFolder(t);
 const layers=visualLayers(plan,manifest,30),total=totalFrames(manifest,30),fade=msToFrame(FADE_MS,30);
 assert.equal(layers.length,manifest.scenes.reduce((a,s)=>a+s.visuals.length,0));
 assert.equal(layers[0].from,0);
 const s1=sceneTimeline(manifest,30)[1];
 assert.equal(layers.find(l=>l.scene_id==='S1').from,s1.from);
 layers.forEach((l,i)=>{
  assert.ok(l.from+l.durationInFrames<=total);
  if(i+1<layers.length)assert.ok(l.from+l.durationInFrames>=layers[i+1].from,'no gap between layers');
  assert.ok(l.fadeInFrames<=fade);
 });
 assert.equal(layers.at(-1).from+layers.at(-1).durationInFrames,total);
 assert.equal(layers.at(-1).scene_kind,'CLOSING');
});

test('video caption cues are offset by scene starts and stay inside their scene',t=>{
 const {manifest}=sampleFolder(t);
 const cues=videoCues(manifest);
 const sc=sceneTimeline(manifest,30);
 const spoken=manifest.scenes.map(s=>s.voice.words.map(w=>w.text).join(' ')).join(' ');
 assert.equal(cues.map(c=>c.text).join(' '),spoken);
 for(const c of cues){const s=sc.find(x=>c.start_ms>=x.start_ms&&c.start_ms<x.end_ms);assert.ok(s&&c.end_ms<=s.end_ms);}
});

test('input props carry only manifest overlay text plus the fixed elements',t=>{
 const {manifest,plan}=sampleFolder(t);
 const props=buildInputProps(plan,manifest);
 const overlays=new Set(manifest.scenes.flatMap(s=>s.visuals.flatMap(v=>v.overlay.map(o=>o.text))));
 assert.ok(props.layers.flatMap(l=>l.overlay).every(x=>overlays.has(x)));
 assert.equal(props.cornerLabel,CORNER_LABEL);
 assert.equal(props.closing.disclaimer,plan.disclaimer);
 assert.deepEqual(props.closing.sources,plan.sources.map(s=>s.title));
 assert.equal(props.durationInFrames,totalFrames(manifest,30));
 assert.ok(props.captions.length>0&&props.captions.every(c=>c.text.length<=42&&c.to>c.from));
 const off=buildInputProps(plan,manifest,{burnCaptions:false});
 assert.equal(off.burnCaptions,false);
 assert.deepEqual(off.captions,[]);
 assert.deepEqual(referencedFiles(manifest),manifest.scenes.map(s=>s.voice.file));
});

// ---- refusal
test('loadFolder accepts a valid ASSETS_READY folder',t=>{
 const {dir}=sampleFolder(t);
 const r=loadFolder(dir);
 assert.equal(r.manifest.scenes.length,r.plan.scenes.length);
});

test('loadFolder refuses a manifest with visuals still PENDING review',t=>{
 const {dir}=sampleFolder(t);
 rewriteManifest(dir,m=>{m.scenes[1].visuals[0].review={status:'PENDING'};});
 assert.throws(()=>loadFolder(dir),e=>e instanceof RefusedError&&/ASSETS_PENDING_REVIEW/.test(e.message));
});

test('a draft may load a folder with reviews pending, but never an invalid one',t=>{
 const {dir}=sampleFolder(t);
 rewriteManifest(dir,m=>{m.scenes[1].visuals[0].review={status:'PENDING'};});
 assert.equal(loadFolder(dir,{allowPending:true}).pending_reviews,1);
 rewriteManifest(dir,m=>{m.publishing_allowed=true;});
 assert.throws(()=>loadFolder(dir,{allowPending:true}),RefusedError);
});

test('loadFolder refuses invalid manifests: invented on-screen text, changed voice file, publishing allowed',t=>{
 const {dir}=sampleFolder(t);
 rewriteManifest(dir,m=>{m.scenes[1].visuals[0].overlay=[{text:'Salt cures everything',finding_ids:[]}];});
 assert.throws(()=>loadFolder(dir),e=>e instanceof RefusedError&&/not an approved/.test(e.message));
 const b=sampleFolder(t);
 writeFileSync(join(b.dir,'voice','S1.wav'),Buffer.from('tampered'));
 assert.throws(()=>loadFolder(b.dir),e=>e instanceof RefusedError&&/sha256 does not match/.test(e.message));
 const c=sampleFolder(t);
 rewriteManifest(c.dir,m=>{m.publishing_allowed=true;});
 assert.throws(()=>loadFolder(c.dir),RefusedError);
});

test('loadFolder refuses a missing folder, missing manifest or an edited plan',t=>{
 assert.throws(()=>loadFolder(join(tmpdir(),'does-not-exist-'+Date.now())),RefusedError);
 const {dir}=sampleFolder(t);
 const p=JSON.parse(readFileSync(join(dir,'scene-plan.json'),'utf8'));p.title='Edited title';
 writeFileSync(join(dir,'scene-plan.json'),JSON.stringify(p));
 assert.throws(()=>loadFolder(dir),e=>e instanceof RefusedError&&/hash mismatch/.test(e.message));
 const b=sampleFolder(t);
 rmSync(join(b.dir,'asset-manifest.json'));
 assert.throws(()=>loadFolder(b.dir),e=>e instanceof RefusedError&&/not found/.test(e.message));
});

// ---- report
test('buildRenderReport writes a valid, unpublishable report that follows the manifest',t=>{
 const {dir,manifest,plan}=sampleFolder(t);
 writeFileSync(join(dir,'video.mp4'),Buffer.from('fake video bytes'));
 writeFileSync(join(dir,'captions.srt'),toSrt(videoCues(manifest)));
 const total=manifest.scenes.reduce((a,s)=>a+s.duration_ms,0);
 const probe={width:1920,height:1080,fps:30,duration_ms:total+20,video_codec:'h264',audio_codec:'aac'};
 const r=buildRenderReport({baseDir:dir,plan,manifest,probe,captions:{cue_count:3,burned_in:true},rendererVersion:'4.0.540',renderMs:1234});
 assert.equal(r.renderer,'remotion');
 assert.equal(r.render_status,'RENDERED');
 assert.equal(r.human_review.status,'PENDING');
 assert.equal(r.publishing_allowed,false);
 assert.equal(r.ai_disclosure_required,manifest.ai_generated_any);
 assert.match(r.video.sha256,/^[0-9a-f]{64}$/);
 assert.match(r.captions.sha256,/^[0-9a-f]{64}$/);
 assert.ok(r.on_screen_text.fixed_renderer_text.includes(CORNER_LABEL));
 // A video of the wrong length or size is rejected.
 assert.throws(()=>buildRenderReport({baseDir:dir,plan,manifest,probe:{...probe,duration_ms:total+5000},captions:{cue_count:3}}),/within 1 second/);
 assert.throws(()=>buildRenderReport({baseDir:dir,plan,manifest,probe:{...probe,width:960,height:540},captions:{cue_count:3}}),/frame rate must match/);
});

test('parseProbe reads ffprobe JSON',()=>{
 const p=parseProbe({streams:[{codec_type:'video',codec_name:'h264',width:1920,height:1080,avg_frame_rate:'30/1'},{codec_type:'audio',codec_name:'aac'}],format:{duration:'294.933333'}});
 assert.deepEqual(p,{width:1920,height:1080,fps:30,duration_ms:294933,video_codec:'h264',audio_codec:'aac'});
 assert.equal(parseProbe({streams:[{codec_type:'video',width:1,height:1,avg_frame_rate:'30000/1001'}],format:{duration:'1'}}).fps,29.97);
 assert.throws(()=>parseProbe({streams:[],format:{}}),/no video stream/);
});

test('parseArgs reads the CLI options and rejects bad ones',()=>{
 assert.deepEqual(parseArgs(['out']),{outDir:'out',burnCaptions:true,scale:1,stills:null,concurrency:null});
 const o=parseArgs(['out','--no-burned-captions','--scale','0.5','--stills','0,1000']);
 assert.equal(o.burnCaptions,false);assert.equal(o.scale,0.5);assert.deepEqual(o.stills,[0,1000]);
 assert.throws(()=>parseArgs([]),RefusedError);
 assert.throws(()=>parseArgs(['out','--scale','2']),RefusedError);
 assert.throws(()=>parseArgs(['out','--bogus']),RefusedError);
});
