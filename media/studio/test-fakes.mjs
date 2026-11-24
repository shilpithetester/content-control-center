// Test doubles for media/studio tests: a voice provider that writes silent WAVs with even word events,
// and a fetch that serves a fake Pexels API (the real API is never called in tests).
import {writeFileSync, readFileSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {silentWav} from '../tools/make-sample-manifest.mjs';

export const FIXTURES=join(dirname(fileURLToPath(import.meta.url)),'..','fixtures');
export const loadPlan=name=>JSON.parse(readFileSync(join(FIXTURES,'plan-'+name+'.english.json'),'utf8'));
export const tempDir=()=>mkdtempSync(join(tmpdir(),'studio-test-'));

export const MS_PER_WORD=400;
export function fakeVoiceProvider(voices=[{name:'Microsoft David Desktop',culture:'en-US',gender:'Male'}]){
 const calls=[];
 return {
  id:'fake-voice',calls,
  listVoices:async()=>voices,
  synthesize:async(items,opts)=>{
   calls.push({items,opts});
   return items.map(it=>{
    const events=[];const re=/\S+/g;let m,i=0;
    while((m=re.exec(it.text)))events.push({char_pos:m.index,char_len:m[0].length,audio_ms:100+(i++)*MS_PER_WORD});
    writeFileSync(it.out,silentWav(200+i*MS_PER_WORD,8000));
    return {id:it.id,events};
   });
  },
 };
}

export const FAKE_MP4=Buffer.from('fake mp4 bytes for tests');
export function fakePexelsFetch({videos}={}){
 const calls=[];
 const list=videos||[1,2,3,4,5,6].map(n=>({
  id:1000+n,url:'https://www.pexels.com/video/clip-'+n+'/',duration:n===1?3:12,user:{name:'Author '+n,url:'https://www.pexels.com/@a'+n},
  video_files:[
   {id:n*10+1,quality:'hd',file_type:'video/mp4',width:1920,height:1080,link:'https://videos.pexels.com/'+n+'-1080.mp4'},
   {id:n*10+2,quality:'uhd',file_type:'video/mp4',width:3840,height:2160,link:'https://videos.pexels.com/'+n+'-2160.mp4'},
   {id:n*10+3,quality:'sd',file_type:'video/mp4',width:640,height:360,link:'https://videos.pexels.com/'+n+'-360.mp4'},
  ],
 }));
 const fetch=async(url,init={})=>{
  calls.push({url:String(url),init});
  const u=new URL(url);
  if(u.hostname==='api.pexels.com')return {ok:true,status:200,json:async()=>({videos:list})};
  if(u.hostname==='videos.pexels.com')return {ok:true,status:200,headers:{get:k=>k.toLowerCase()==='content-type'?'video/mp4':null},arrayBuffer:async()=>FAKE_MP4.buffer.slice(FAKE_MP4.byteOffset,FAKE_MP4.byteOffset+FAKE_MP4.length)};
  throw Error('unexpected fetch '+url);
 };
 return {fetch,calls};
}
