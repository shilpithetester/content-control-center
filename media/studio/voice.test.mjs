import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {chooseVoice, assertProvider, PREFERRED_CULTURES} from './voice/provider.mjs';
import {createWindowsSpeechProvider, parseVoices, parseSpeakResult, SAMPLE_RATE} from './voice/windows-speech.mjs';

const V=(name,culture,enabled=true)=>({name,culture,gender:'Female',enabled});

test('voice choice prefers en-IN, then en-GB, then en-US, alphabetically within a culture', ()=>{
 assert.deepEqual(PREFERRED_CULTURES,['en-IN','en-GB','en-US']);
 const us=[V('Microsoft Zira Desktop','en-US'),V('Microsoft David Desktop','en-US')];
 assert.equal(chooseVoice(us).name,'Microsoft David Desktop');
 assert.equal(chooseVoice([...us,V('Microsoft Hazel Desktop','en-GB')]).name,'Microsoft Hazel Desktop');
 assert.equal(chooseVoice([V('Microsoft Hazel Desktop','en-GB'),V('Microsoft Heera Desktop','en-IN'),...us]).name,'Microsoft Heera Desktop');
 assert.equal(chooseVoice([V('Microsoft Heera Desktop','en-IN',false),...us]).name,'Microsoft David Desktop','disabled voices are skipped');
 assert.equal(chooseVoice([V('Catherine','en-AU'),V('Hortense','fr-FR')]).name,'Catherine','any English voice as a fallback');
 assert.throws(()=>chooseVoice([V('Hortense','fr-FR')]),/No English voice/);
});

test('an explicit voice overrides the preference and must be installed', ()=>{
 const us=[V('Microsoft Zira Desktop','en-US'),V('Microsoft David Desktop','en-US')];
 assert.equal(chooseVoice(us,{voice:'Microsoft Zira Desktop'}).name,'Microsoft Zira Desktop');
 assert.throws(()=>chooseVoice(us,{voice:'Microsoft Heera Desktop'}),/Voice not installed/);
});

test('PowerShell JSON quirks are normalised (single object, null events, BOM-free numbers)', ()=>{
 assert.deepEqual(parseVoices({name:'A',culture:'en-US',gender:'Male',enabled:true}),[{name:'A',culture:'en-US',gender:'Male',enabled:true}]);
 assert.deepEqual(parseVoices(null),[]);
 const items=[{id:'opening'},{id:'S1'}];
 const r=parseSpeakResult([{id:'S1',events:{char_pos:0,char_len:3,audio_ms:100}},{id:'opening',events:null}],items);
 assert.deepEqual(r,[{id:'opening',events:[]},{id:'S1',events:[{char_pos:0,char_len:3,audio_ms:100}]}]);
 assert.throws(()=>parseSpeakResult([],items),/no result for opening/);
});

test('the Windows provider writes a job, runs PowerShell once and parses the result (PowerShell mocked)', async ()=>{
 const calls=[];
 const run=async({mode,jobFile,resultFile})=>{
  calls.push(mode);
  if(mode==='list'){writeFileSync(resultFile,'﻿'+JSON.stringify([{name:'Microsoft David Desktop',culture:'en-US',gender:'Male',enabled:true}]));return;}
  const job=JSON.parse(readFileSync(jobFile,'utf8'));
  assert.equal(job.voice,'Microsoft David Desktop');assert.equal(job.sample_rate,SAMPLE_RATE);assert.equal(job.rate,1);
  assert.deepEqual(job.items.map(i=>i.id),['a','b']);
  assert.equal(job.items[0].text,'Hello "world" \\ done.','text is passed through a file, untouched');
  writeFileSync(resultFile,JSON.stringify(job.items.map((i,k)=>({id:i.id,out:i.out,events:k?[]:[{char_pos:0,char_len:5,audio_ms:120},{char_pos:6,char_len:7,audio_ms:480}]}))));
 };
 const p=assertProvider(createWindowsSpeechProvider({run,rate:1}));
 assert.equal(p.id,'windows-speech');
 assert.deepEqual((await p.listVoices()).map(v=>v.name),['Microsoft David Desktop']);
 const r=await p.synthesize([{id:'a',text:'Hello "world" \\ done.',out:'a.wav'},{id:'b',text:'Two',out:'b.wav'}],{voice:'Microsoft David Desktop'});
 assert.deepEqual(calls,['list','speak']);
 assert.deepEqual(r[0].events.map(e=>e.audio_ms),[120,480]);
 assert.deepEqual(r[1].events,[]);
 await assert.rejects(p.synthesize([{id:'a',text:'x',out:'a.wav'}],{}),/voice name required/);
});

test('a PowerShell failure is reported, not swallowed', async ()=>{
 const p=createWindowsSpeechProvider({run:async()=>{throw Error('Windows speech failed: no voice');}});
 await assert.rejects(p.listVoices(),/no voice/);
});
