// Free default voice provider: Windows built-in speech (System.Speech.Synthesis) through PowerShell.
// All scenes are spoken in one PowerShell process (windows-speech.ps1) to keep start-up cost low.
import {execFile} from 'node:child_process';
import {mkdtempSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

export const SCRIPT=join(dirname(fileURLToPath(import.meta.url)),'windows-speech.ps1');
// System.Speech reports SpeakProgress.AudioPosition as if the audio were 16 kHz, whatever the output
// format (measured: at 22.05 kHz every position is 1.378x too late). Writing 16 kHz keeps them exact.
export const SAMPLE_RATE=16000;

// Runs the PowerShell script; replaced by a fake in unit tests.
export function runPowerShell({mode,jobFile,resultFile,timeoutMs=20*60000}){
 const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',SCRIPT,'-Mode',mode,'-ResultFile',resultFile];
 if(jobFile)args.push('-JobFile',jobFile);
 return new Promise((resolve,reject)=>execFile('powershell.exe',args,{timeout:timeoutMs,windowsHide:true,maxBuffer:16*1024*1024},(err,stdout,stderr)=>{
  if(err)reject(Object.assign(Error('Windows speech failed: '+(String(stderr).trim()||err.message)),{cause:err}));else resolve(stdout);
 }));
}

const readJson=file=>JSON.parse(readFileSync(file,'utf8').replace(/^﻿/,''));
// PowerShell 5.1 ConvertTo-Json can turn a one-element array into a bare object, and an empty one into null.
const asList=x=>Array.isArray(x)?x:x==null?[]:[x];

export function parseVoices(json){
 return asList(json).map(v=>({name:String(v.name),culture:String(v.culture||''),gender:String(v.gender||''),enabled:v.enabled!==false}));
}
export function parseSpeakResult(json,items){
 const byId=new Map(asList(json).map(r=>[String(r.id),r]));
 return items.map(it=>{
  const r=byId.get(String(it.id));
  if(!r)throw Error('Windows speech returned no result for '+it.id);
  const events=asList(r.events).map(e=>({char_pos:Number(e.char_pos),char_len:Number(e.char_len),audio_ms:Number(e.audio_ms)}))
   .filter(e=>Number.isInteger(e.char_pos)&&Number.isFinite(e.audio_ms));
  return {id:it.id,events};
 });
}

export function createWindowsSpeechProvider({run=runPowerShell,rate=0}={}){
 const withTemp=async fn=>{const dir=mkdtempSync(join(tmpdir(),'studio-speech-'));try{return await fn(dir);}finally{rmSync(dir,{recursive:true,force:true});}};
 return {
  id:'windows-speech',
  sample_rate:SAMPLE_RATE,
  listVoices:()=>withTemp(async dir=>{
   const resultFile=join(dir,'voices.json');
   await run({mode:'list',resultFile});
   return parseVoices(readJson(resultFile));
  }),
  synthesize:(items,{voice,rate:r=rate}={})=>withTemp(async dir=>{
   if(!voice)throw Error('voice name required');
   const jobFile=join(dir,'job.json'),resultFile=join(dir,'result.json');
   writeFileSync(jobFile,JSON.stringify({voice,rate:r,sample_rate:SAMPLE_RATE,items:items.map(({id,text,out})=>({id,text,out}))}));
   await run({mode:'speak',jobFile,resultFile});
   return parseSpeakResult(readJson(resultFile),items);
  }),
 };
}
