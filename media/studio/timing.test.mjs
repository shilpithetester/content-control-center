import test from 'node:test';
import assert from 'node:assert/strict';
import {wordsFromEvents, evenSlots, sceneDurationMs, spokenText, wordsPerMinute, DEFAULT_PAUSE_MS} from './timing.mjs';
import {readWavInfo} from './wav.mjs';
import {silentWav} from '../tools/make-sample-manifest.mjs';

const ev=(char_pos,audio_ms)=>({char_pos,char_len:1,audio_ms});

test('words cover the spoken text exactly, with start times from the events', ()=>{
 const text='Salt and blood pressure, briefly.';
 const w=wordsFromEvents(text,[ev(0,100),ev(5,400),ev(9,700),ev(15,1000),ev(25,1500)],2000);
 assert.deepEqual(w.map(x=>x.text),['Salt','and','blood','pressure,','briefly.']);
 assert.deepEqual(w.map(x=>x.start_ms),[100,400,700,1000,1500]);
 assert.deepEqual(w.map(x=>x.end_ms),[400,700,1000,1500,2000]);
 assert.equal(w.map(x=>x.text).join(' '),text);
});

test('repeated events for one position (numbers read out) keep the first time', ()=>{
 const text='less than 0.8 g per day';
 const w=wordsFromEvents(text,[ev(0,0),ev(5,300),ev(10,600),ev(10,900),ev(10,1200),ev(14,1500),ev(16,1700),ev(20,1900)],2400);
 assert.deepEqual(w.map(x=>[x.text,x.start_ms]),[['less',0],['than',300],['0.8',600],['g',1500],['per',1700],['day',1900]]);
});

test('events out of order are sorted and audio never runs backwards', ()=>{
 const w=wordsFromEvents('one two three',[ev(8,500),ev(0,0),ev(4,600)],1000);
 assert.deepEqual(w.map(x=>x.start_ms),[0,600,600]);
 for(let i=1;i<w.length;i++)assert.ok(w[i].start_ms>=w[i-1].start_ms&&w[i].end_ms>=w[i].start_ms);
});

test('a span the engine skipped is split by token length, and leading text joins the first word', ()=>{
 const w=wordsFromEvents('"Hi there friend end',[ev(1,0),ev(16,900)],1200);
 assert.deepEqual(w.map(x=>x.text),['"Hi','there','friend','end']);
 assert.equal(w[0].start_ms,0);assert.equal(w[3].start_ms,900);
 assert.ok(w[1].start_ms>0&&w[1].start_ms<w[2].start_ms&&w[2].start_ms<900);
});

test('word timings stay inside the voice and fail loudly when the clock is wrong', ()=>{
 const w=wordsFromEvents('a b',[ev(0,0),ev(2,1100)],1000); // within the 250 ms tolerance: clamped
 assert.equal(w[1].start_ms,1000);assert.equal(w[1].end_ms,1000);
 assert.throws(()=>wordsFromEvents('a b',[ev(0,0),ev(2,5000)],1000),/past the end of the audio/);
 assert.deepEqual(wordsFromEvents('a b',[],1000),[]);
 assert.deepEqual(wordsFromEvents('a b',[{char_pos:99,audio_ms:1}],1000),[]);
});

test('very long tokens are cut to the caption word limit', ()=>{
 const long='x'.repeat(170);
 const w=wordsFromEvents(long,[ev(0,0)],1000);
 assert.deepEqual(w.map(x=>x.text.length),[80,80,10]);
});

test('even slots cover 0..total back to back', ()=>{
 for(const [n,t] of [[1,5000],[3,10000],[4,47125],[7,19625]]){
  const s=evenSlots(n,t);
  assert.equal(s.length,n);assert.equal(s[0].start_ms,0);assert.equal(s.at(-1).end_ms,t);
  s.forEach((x,i)=>{assert.ok(x.end_ms>x.start_ms);if(i)assert.equal(x.start_ms,s[i-1].end_ms);});
 }
 assert.throws(()=>evenSlots(0,1000));assert.throws(()=>evenSlots(3,2));
});

test('scene duration is the voice plus the pause; spoken text joins narration lines', ()=>{
 assert.equal(sceneDurationMs(10000),10000+DEFAULT_PAUSE_MS);
 assert.equal(sceneDurationMs(10000,0),10000);
 assert.equal(spokenText({narration:[{text:' One. '},{text:'Two.'}]}),'One. Two.');
 assert.equal(wordsPerMinute('a b c d',2000),120);
});

test('WAV duration is read from the header', ()=>{
 const info=readWavInfo(silentWav(1234,16000));
 assert.equal(info.sample_rate,16000);assert.equal(info.channels,1);assert.equal(info.format,1);assert.equal(info.duration_ms,1234);
 // A LIST chunk before data, and an unfinished size field, are both handled.
 const pcm=Buffer.alloc(32000),list=Buffer.alloc(8+4);list.write('LIST',0);list.writeUInt32LE(4,4);
 const w=silentWav(0,16000);const head=w.subarray(0,36),data=Buffer.alloc(8);data.write('data',0);data.writeUInt32LE(0xFFFFFFFF,4);
 assert.equal(readWavInfo(Buffer.concat([head,list,data,pcm])).duration_ms,1000);
 assert.throws(()=>readWavInfo(Buffer.from('not a wav file at all')),/RIFF/);
});
