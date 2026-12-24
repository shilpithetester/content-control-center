// Human narration for media/studio: imports one recording per scene (the presenter's own voice),
// converts it to a clean 48 kHz mono WAV, trims silence and times the caption words from the pauses
// between narration lines. No speech recognition: the words are the approved narration, and a person
// confirms by listening that the recording says exactly that (voice review starts PENDING).
import {readdirSync, existsSync, readFileSync, writeFileSync, unlinkSync} from 'node:fs';
import {join, extname, dirname, basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

export const RECORDING_EXTS=['.wav','.m4a','.mp3','.aac','.ogg','.opus','.webm','.flac','.mp4'];
export const OUTPUT_RATE=48000;
export const EDGE_PAD_MS=150;      // silence kept before the first and after the last word
export const MIN_PAUSE_MS=180;     // shorter gaps are breaths inside a sentence
export const SILENT_DBFS=-50;      // a recording with no frame louder than this has no usable speech
export const HUMAN_PROVIDER='human-recording';
export const VOICE_REVIEW_NOTE='Listen to the whole recording: it must say exactly the approved narration, with no added claims, numbers or advice.';

// The recording for a scene: <dir>/<scene_id>.<ext>, file name case-insensitive. Two candidates is an error.
export function findRecording(dir,sceneId){
 const hits=readdirSync(dir).filter(f=>RECORDING_EXTS.includes(extname(f).toLowerCase())&&basename(f,extname(f)).toLowerCase()===sceneId.toLowerCase());
 if(hits.length>1)throw Error('More than one recording for '+sceneId+': '+hits.join(', ')+' (keep one)');
 return hits.length?join(dir,hits[0]):null;
}

// ffmpeg: $FFMPEG, else the one bundled with Remotion in media/render, else ffmpeg on PATH.
export function defaultFfmpeg(env=process.env){
 if(env.FFMPEG)return env.FFMPEG;
 const base=join(dirname(fileURLToPath(import.meta.url)),'..','..','render','node_modules','@remotion');
 if(existsSync(base))for(const d of readdirSync(base).filter(d=>d.startsWith('compositor-')))for(const f of ['ffmpeg.exe','ffmpeg']){const p=join(base,d,f);if(existsSync(p))return p;}
 return 'ffmpeg';
}

// Any audio file -> 48 kHz mono 16-bit PCM WAV, loudness-normalised for speech (about -16 LUFS).
export function convertWithFfmpeg(input,output,{ffmpeg=defaultFfmpeg()}={}){
 const r=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-i',input,'-vn','-ac','1','-af','loudnorm=I=-16:TP=-1.5:LRA=11','-ar',String(OUTPUT_RATE),'-c:a','pcm_s16le',output],{encoding:'utf8'});
 if(r.error)throw Error('ffmpeg not usable ('+r.error.message+'); run npm ci in media/render or set FFMPEG');
 if(r.status!==0)throw Error('ffmpeg could not convert '+basename(input)+': '+String(r.stderr).trim().slice(0,300));
}

export function readPcm16Mono(buffer){
 let o=12,fmt=null;
 while(o+8<=buffer.length){
  const id=buffer.toString('ascii',o,o+4),size=buffer.readUInt32LE(o+4),body=o+8;
  if(id==='fmt ')fmt={format:buffer.readUInt16LE(body),channels:buffer.readUInt16LE(body+2),rate:buffer.readUInt32LE(body+4),bits:buffer.readUInt16LE(body+14)};
  else if(id==='data'){
   if(!fmt||fmt.format!==1||fmt.channels!==1||fmt.bits!==16)throw Error('Expected 16-bit mono PCM WAV');
   const end=Math.min(buffer.length,body+size),n=Math.floor((end-body)/2),samples=new Int16Array(n);
   for(let i=0;i<n;i++)samples[i]=buffer.readInt16LE(body+i*2);
   return {rate:fmt.rate,samples};
  }
  o=body+size+(size&1);
 }
 throw Error('WAV data chunk missing');
}

export function writePcm16Mono(samples,rate){
 const b=Buffer.alloc(44+samples.length*2);
 b.write('RIFF',0);b.writeUInt32LE(36+samples.length*2,4);b.write('WAVE',8);b.write('fmt ',12);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
 b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(samples.length*2,40);
 for(let i=0;i<samples.length;i++)b.writeInt16LE(samples[i],44+i*2);
 return b;
}

// Loudness per 10 ms frame in dBFS.
export function frameLevels(samples,rate,frameMs=10){
 const n=Math.max(1,Math.round(rate*frameMs/1000)),out=[];
 for(let i=0;i<samples.length;i+=n){let s=0,c=0;for(let j=i;j<Math.min(i+n,samples.length);j++){s+=samples[j]*samples[j];c++;}out.push(10*Math.log10((s/Math.max(1,c))/(32768*32768)+1e-12));}
 return out;
}

// Speech threshold: well above the room noise (5th percentile frame) and never closer than 20 dB to the loud
// frames, so a recording that is nearly all speech (little silence to measure the room from) still works.
export function speechThreshold(levels){
 const sorted=[...levels].sort((a,b)=>a-b),q=f=>sorted[Math.min(sorted.length-1,Math.floor(f*sorted.length))];
 const floor=q(0.05),loud=q(0.95);
 return Math.min(Math.max(floor+10,floor+(loud-floor)*0.35,-60),loud-20);
}

// Silent runs inside the speech, as {start_ms,end_ms}; frames are frameMs long.
export function findPauses(levels,threshold,{frameMs=10,minPauseMs=MIN_PAUSE_MS}={}){
 const voiced=levels.map(l=>l>threshold),first=voiced.indexOf(true),last=voiced.lastIndexOf(true),out=[];
 if(first<0)return {first:-1,last:-1,pauses:out};
 let run=null;
 for(let i=first;i<=last;i++){
  if(!voiced[i]){if(run===null)run=i;}
  else if(run!==null){if((i-run)*frameMs>=minPauseMs)out.push({start_ms:run*frameMs,end_ms:i*frameMs});run=null;}
 }
 return {first:first*frameMs,last:(last+1)*frameMs,pauses:out};
}

// Keeps the speech plus EDGE_PAD_MS each side. Returns the trimmed samples and the pauses shifted to match.
export function trimSpeech(samples,rate){
 const levels=frameLevels(samples,rate);
 if(!levels.some(l=>l>SILENT_DBFS))throw Error('the recording is silent (nothing louder than '+SILENT_DBFS+' dBFS)');
 const th=speechThreshold(levels),{first,last,pauses}=findPauses(levels,th);
 if(first<0)throw Error('the recording is silent');
 const startMs=Math.max(0,first-EDGE_PAD_MS),endMs=Math.min(Math.round(samples.length*1000/rate),last+EDGE_PAD_MS);
 const out=samples.slice(Math.round(startMs*rate/1000),Math.round(endMs*rate/1000));
 return {samples:out,duration_ms:Math.round(out.length*1000/rate),speech:{start_ms:first-startMs,end_ms:last-startMs},pauses:pauses.map(p=>({start_ms:p.start_ms-startMs,end_ms:p.end_ms-startMs}))};
}

const tokens=t=>t.split(/\s+/).filter(Boolean);

// How long a line takes to say, relative to other lines: characters, with digits weighted up because
// "5545" or "3.2" is read out as several words.
// Length counts visible characters, so Devanagari vowel signs (matras) do not inflate Hindi lines.
const visible=t=>t.replace(/\p{M}/gu,'').length;
export const spokenWeight=line=>visible(line)+(line.match(/\d/g)||[]).length*4;

// Splits [speech.start_ms, speech.end_ms] into one span per narration line, with every line boundary inside a
// pause. The boundaries are chosen together (dynamic programming over the pauses, in order) so each line's
// length best fits its spoken weight, preferring longer pauses (people pause longer between sentences).
// With fewer pauses than boundaries, the lines are split by spoken weight alone.
export function lineSpans(lines,pauses,speech){
 const n=lines.length,span=speech.end_ms-speech.start_ms;
 const cand=pauses.filter(p=>p.start_ms>speech.start_ms&&p.end_ms<speech.end_ms).sort((a,b)=>a.start_ms-b.start_ms);
 const weights=lines.map(spokenWeight),total=weights.reduce((a,b)=>a+b,0)||1;
 if(n===1)return [{start_ms:speech.start_ms,end_ms:speech.end_ms}];
 if(cand.length<n-1){
  const out=[];let start=speech.start_ms,acc=0;
  for(let i=0;i<n-1;i++){acc+=weights[i];const cut=Math.max(start+1,Math.round(speech.start_ms+span*acc/total));out.push({start_ms:start,end_ms:cut});start=cut;}
  out.push({start_ms:start,end_ms:speech.end_ms});return out;
 }
 // Talking time excludes the pauses used as boundaries; expected length of line i is its share of it.
 const fit=(i,a,b,gaps)=>{const expected=Math.max(1,(span-gaps)*weights[i]/total),actual=Math.max(1,b-a);return Math.log(actual/expected)**2;};
 const med=[...cand].map(p=>p.end_ms-p.start_ms).sort((a,b)=>a-b)[cand.length>>1],bonus=p=>Math.log((p.end_ms-p.start_ms)/med);
 const K=cand.length,avgGap=cand.reduce((t,p)=>t+p.end_ms-p.start_ms,0)/K*(n-1);
 // dp[i][k]: best cost with line i ending at pause k (lines 0..i placed).
 const dp=Array.from({length:n-1},()=>new Array(K).fill(Infinity)),from=Array.from({length:n-1},()=>new Array(K).fill(-1));
 for(let k=0;k<K;k++)dp[0][k]=fit(0,speech.start_ms,cand[k].start_ms,avgGap)-bonus(cand[k]);
 for(let i=1;i<n-1;i++)for(let k=i;k<K;k++)for(let j=i-1;j<k;j++){
  if(dp[i-1][j]===Infinity)continue;
  const c=dp[i-1][j]+fit(i,cand[j].end_ms,cand[k].start_ms,avgGap)-bonus(cand[k]);
  if(c<dp[i][k]){dp[i][k]=c;from[i][k]=j;}
 }
 let best=-1,bestCost=Infinity;
 for(let k=n-2;k<K;k++){const c=dp[n-2][k]+fit(n-1,cand[k].end_ms,speech.end_ms,avgGap);if(c<bestCost){bestCost=c;best=k;}}
 const chosen=[];for(let i=n-2,k=best;i>=0;k=from[i][k],i--)chosen.unshift(cand[k]);
 const out=[];let start=speech.start_ms;
 for(const p of chosen){out.push({start_ms:start,end_ms:p.start_ms});start=p.end_ms;}
 out.push({start_ms:start,end_ms:speech.end_ms});
 return out;
}

// Caption words: each line's words spread over its span by length. Joined, they are exactly the narration.
export function wordsFromLines(lines,spans){
 const words=[];
 lines.forEach((line,i)=>{
  const t=tokens(line),{start_ms:a,end_ms:b}=spans[i],len=t.reduce((n,x)=>n+visible(x)+1,0)||1;let acc=0;
  for(const tok of t){const s=a+Math.floor((b-a)*acc/len);acc+=visible(tok)+1;words.push({text:tok,start_ms:s,end_ms:Math.max(s,a+Math.floor((b-a)*acc/len))});}
 });
 return words;
}

// Imports one scene: converts, trims, writes outFile and returns the voice timing data.
export function importRecording({input,outFile,lines,convert=convertWithFfmpeg,ffmpeg}){
 const raw=outFile+'.converted.wav';
 try{
  convert(input,raw,{ffmpeg});
  const {rate,samples}=readPcm16Mono(readFileSync(raw));
  const t=trimSpeech(samples,rate);
  if(t.speech.end_ms-t.speech.start_ms<500)throw Error('less than half a second of speech');
  writeFileSync(outFile,writePcm16Mono(t.samples,rate));
  const spans=lineSpans(lines,t.pauses,t.speech);
  return {duration_ms:t.duration_ms,sample_rate:rate,pauses_found:t.pauses.length,words:wordsFromLines(lines,spans)};
 }finally{if(existsSync(raw))unlinkSync(raw);}
}
