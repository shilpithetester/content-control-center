import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync, readFileSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildAssets, parseArgs} from './build-assets.mjs';
import {reviewAsset, listAssets} from './review.mjs';
import {writeRecordingKit, teleprompterHtml, bilingualText} from './recording-kit.mjs';
import {findRecording, trimSpeech, lineSpans, wordsFromLines, writePcm16Mono, readPcm16Mono, defaultFfmpeg, convertWithFfmpeg, EDGE_PAD_MS} from './voice/recordings.mjs';
import {validateAssetManifest} from '../contracts/asset-manifest.mjs';
import {readWavInfo} from './wav.mjs';
import {FIXTURES, tempDir} from './test-fakes.mjs';

const RATE=16000;
const hinglish=name=>JSON.parse(readFileSync(join(FIXTURES,'plan-'+name+'.hinglish.json'),'utf8'));
// Fake speech: deterministic noise bursts (one per line, length by characters) with silences between them.
function fakeSpeech(lines,{leadMs=800,gapMs=450,tailMs=900,msPerChar=55,noise=40}={}){
 const parts=[],marks=[];let t=0,seed=7;const rnd=()=>((seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff)*2-1;
 const push=(ms,amp)=>{const n=Math.round(RATE*ms/1000);for(let i=0;i<n;i++)parts.push(Math.round(rnd()*amp));t+=ms;};
 push(leadMs,noise);
 lines.forEach((l,i)=>{const ms=l.length*msPerChar;marks.push({start_ms:t,end_ms:t+ms});push(ms,9000);if(i<lines.length-1)push(gapMs,noise);});
 push(tailMs,noise);
 return {wav:writePcm16Mono(Int16Array.from(parts),RATE),marks};
}
// Stands in for ffmpeg in tests: the "recording" is already a 16-bit mono WAV, so just copy it.
const copyConvert=(input,output)=>writeFileSync(output,readFileSync(input));
function recordAll(plan,dir,ext='.wav'){
 const marks={};
 for(const s of plan.scenes){const r=fakeSpeech(s.narration.map(n=>n.text));writeFileSync(join(dir,s.scene_id+ext),r.wav);marks[s.scene_id]=r.marks;}
 return marks;
}

test('silence is trimmed to the speech plus a short pad, and pauses are found between lines',()=>{
 const lines=['Pehli line thodi lambi hai.','Doosri.','Teesri line bhi hai.'];
 const {wav,marks}=fakeSpeech(lines);
 const t=trimSpeech(readPcm16Mono(wav).samples,RATE);
 const shift=marks[0].start_ms-EDGE_PAD_MS;
 assert.ok(Math.abs(t.speech.start_ms-EDGE_PAD_MS)<=20&&Math.abs(t.speech.end_ms-(marks.at(-1).end_ms-shift))<=20);
 assert.equal(t.pauses.length,2);
 assert.ok(Math.abs(t.duration_ms-(marks.at(-1).end_ms-marks[0].start_ms+2*EDGE_PAD_MS))<=20);
});

test('caption words follow the pauses between lines and join back to exactly the narration',()=>{
 const lines=['Namak ka bada hissa processed foods se aata hai.','Label padhna madad karta hai.','Doctor se baat karein.'];
 const {wav,marks}=fakeSpeech(lines,{msPerChar:40});
 const t=trimSpeech(readPcm16Mono(wav).samples,RATE),spans=lineSpans(lines,t.pauses,t.speech),shift=marks[0].start_ms-EDGE_PAD_MS;
 spans.forEach((s,i)=>{assert.ok(Math.abs(s.start_ms-(marks[i].start_ms-shift))<=20,'line '+i+' start');assert.ok(Math.abs(s.end_ms-(marks[i].end_ms-shift))<=20,'line '+i+' end');});
 const words=wordsFromLines(lines,spans);
 assert.equal(words.map(w=>w.text).join(' '),lines.join(' '));
 assert.ok(words.every((w,i)=>w.end_ms>=w.start_ms&&(i===0||w.start_ms>=words[i-1].start_ms)));
});

test('without usable pauses, line boundaries fall back to even pacing',()=>{
 const spans=lineSpans(['aaaa','bbbb'],[],{start_ms:0,end_ms:1000});
 assert.deepEqual(spans,[{start_ms:0,end_ms:500},{start_ms:500,end_ms:1000}]);
});

test('your own recordings build a manifest whose voices wait for review, then become ASSETS_READY',async()=>{
 const plan=hinglish('salt-blood-pressure'),rec=tempDir(),out=tempDir();
 recordAll(plan,rec);
 const r=await buildAssets(plan,out,{recordings:{dir:rec,speaker:'Presenter',convert:copyConvert},stock:false});
 assert.equal(r.status,'ASSETS_PENDING_REVIEW');assert.equal(r.pending_reviews,plan.scenes.length);
 for(const s of r.manifest.scenes){
  assert.equal(s.voice.provider,'human-recording');assert.equal(s.voice.provider_kind,'HUMAN');assert.equal(s.voice.voice_name,'Presenter');
  assert.equal(s.voice.review.status,'PENDING');assert.equal(s.voice.source_file,s.scene_id+'.wav');
  assert.equal(readWavInfo(join(out,s.voice.file)).duration_ms,s.voice.duration_ms);
  assert.ok(s.duration_ms>=s.voice.duration_ms);
 }
 assert.equal(listAssets(out).assets.filter(a=>a.type==='VOICE').length,plan.scenes.length);
 let last;
 for(const s of r.manifest.scenes)last=reviewAsset(out,{assetId:s.scene_id+'-voice',decision:'PASS',reviewer:'Presenter',notes:'Says the script exactly.'});
 assert.equal(last.status,'ASSETS_READY');
});

test('a missing recording is reported by scene, and recordings are found whatever the extension case',async()=>{
 const plan=hinglish('salt-blood-pressure'),rec=tempDir();
 recordAll(plan,rec);
 const gone=plan.scenes[2].scene_id;unlinkSync(join(rec,gone+'.wav'));
 await assert.rejects(buildAssets(plan,tempDir(),{recordings:{dir:rec,speaker:'P',convert:copyConvert},stock:false}),new RegExp('Missing recordings.*'+gone));
 await assert.rejects(buildAssets(plan,tempDir(),{recordings:{dir:rec},stock:false}),/--speaker/);
 const dir=tempDir();writeFileSync(join(dir,'S1.M4A'),'x');writeFileSync(join(dir,'notes.txt'),'x');
 assert.equal(findRecording(dir,'s1'),join(dir,'S1.M4A'));
 assert.equal(findRecording(dir,'S2'),null);
 writeFileSync(join(dir,'s1.wav'),'x');
 assert.throws(()=>findRecording(dir,'S1'),/More than one recording/);
 // A recording with no speech is refused rather than silently timed.
 const quiet=tempDir();recordAll(plan,quiet);writeFileSync(join(quiet,'S1.wav'),writePcm16Mono(new Int16Array(RATE*2),RATE));
 await assert.rejects(buildAssets(plan,tempDir(),{recordings:{dir:quiet,speaker:'P',convert:copyConvert},stock:false}),/silent|half a second/);
});

test('a recorded voice needs a review in the contract, and an unreviewed one cannot pass as ready',async()=>{
 const plan=hinglish('salt-blood-pressure'),rec=tempDir(),out=tempDir();recordAll(plan,rec);
 const {manifest}=await buildAssets(plan,out,{recordings:{dir:rec,speaker:'P',convert:copyConvert},stock:false});
 const m=structuredClone(manifest);delete m.scenes[0].voice.review;
 assert.throws(()=>validateAssetManifest(m,plan),/voice review.status/);
 const m2=structuredClone(manifest);m2.scenes[0].voice.review={status:'PASS'};
 assert.throws(()=>validateAssetManifest(m2,plan),/reviewer required/);
});

test('CLI flags: --recordings with --speaker, and not mixed with synthetic voice flags',()=>{
 assert.deepEqual(parseArgs(['p.json','out','--recordings','rec','--speaker','Me']).options,{recordings:{dir:'rec',speaker:'Me'}});
 assert.throws(()=>parseArgs(['p','o','--speaker','Me']),/needs --recordings/);
 assert.throws(()=>parseArgs(['p','o','--recordings','r','--voice','David']),/not used with --recordings/);
});

test('the teleprompter lists every scene file and every approved line, escaped',()=>{
 const plan=hinglish('salt-blood-pressure'),dir=tempDir(),r=writeRecordingKit(plan,dir);
 const html=readFileSync(r.file,'utf8');
 for(const s of plan.scenes){assert.ok(html.includes('<b>'+s.scene_id+'</b>.m4a'));for(const n of s.narration)assert.ok(html.includes(n.text.replace(/&/g,'&amp;').replace(/'/g,'&#39;').replace(/"/g,'&quot;')));}
 const bad=structuredClone(plan);bad.scenes[1].narration[0].text='<script>x</script>';
 assert.throws(()=>teleprompterHtml(bad),/hash mismatch/);
});

const ffmpeg=defaultFfmpeg();
const haveFfmpeg=!spawnSync(ffmpeg,['-version']).error;
test('real ffmpeg converts a recording to 48 kHz mono and keeps its length',{skip:!haveFfmpeg&&'ffmpeg not installed (npm ci in media/render)'},()=>{
 const dir=tempDir(),{wav}=fakeSpeech(['Ek line.','Doosri line.']);writeFileSync(join(dir,'in.wav'),wav);
 convertWithFfmpeg(join(dir,'in.wav'),join(dir,'out.wav'),{ffmpeg});
 const a=readWavInfo(join(dir,'in.wav')),b=readWavInfo(join(dir,'out.wav'));
 assert.equal(b.sample_rate,48000);assert.equal(b.channels,1);assert.ok(Math.abs(a.duration_ms-b.duration_ms)<=60);
});

test('with Agent 06 packaging, the teleprompter shows title options and marks each Short on its lines',()=>{
 const plan=JSON.parse(readFileSync(join(FIXTURES,'plan-salt-blood-pressure-v2.hinglish.json'),'utf8'));
 assert.ok(plan.packaging.shorts.length>=2);
 const html=teleprompterHtml(plan);
 for(const t of plan.packaging.title_options)assert.ok(html.includes(t.text.replace(/&/g,'&amp;').replace(/'/g,'&#39;')));
 plan.packaging.shorts.forEach((x,i)=>{assert.ok(html.includes('✂ Short '+(i+1)+' starts'));assert.ok(html.includes('✂ Short '+(i+1)+' ends'));});
 assert.ok(!teleprompterHtml(hinglish('salt-blood-pressure')).includes('Title options'));
});

test('with an English reference, every Hinglish line shows its English line, and a side-by-side text file is written',()=>{
 const read=l=>JSON.parse(readFileSync(join(FIXTURES,'plan-salt-blood-pressure-v2.'+l+'.json'),'utf8'));
 const h=read('hinglish'),e=read('english'),dir=tempDir(),r=writeRecordingKit(h,dir,{reference:e});
 const html=readFileSync(r.file,'utf8'),txt=readFileSync(r.text,'utf8'),enc=t=>t.replace(/&/g,'&amp;').replace(/'/g,'&#39;').replace(/"/g,'&quot;');
 h.scenes.forEach((s,i)=>s.narration.forEach((n,j)=>{
  const en=e.scenes[i].narration[j].text,a=html.indexOf(enc(n.text)),b=html.indexOf(enc(en),a);
  assert.ok(a>=0&&b>a,'English follows its Hinglish line '+s.scene_id+'.'+j);
  assert.ok(txt.includes(s.scene_id+'.'+(j+1)+'  HINGLISH: '+n.text)&&txt.includes('ENGLISH: '+en));
 }));
 assert.ok(html.includes(enc(e.packaging.title_options[0].text)));
 const other=structuredClone(e);other.script_dossier_id='x';assert.throws(()=>teleprompterHtml(h,{reference:other}),/different script|hash mismatch/);
 assert.throws(()=>bilingualText(h,hinglish('salt-blood-pressure')),/different script/);
 assert.equal(writeRecordingKit(h,tempDir()).text,null);
});
