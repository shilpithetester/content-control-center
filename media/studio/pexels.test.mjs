import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createPexelsProvider, stockQuery, pickFile, STOCK_QUERIES, DEFAULT_STOCK_QUERY} from './stock/pexels.mjs';
import {fakePexelsFetch, FAKE_MP4, loadPlan, tempDir} from './test-fakes.mjs';

test('stock queries are deterministic, generic and never taken from the narration', ()=>{
 const allowed=new Set([...STOCK_QUERIES.map(x=>x[1]),DEFAULT_STOCK_QUERY]);
 for(const name of ['salt-blood-pressure','iron-deficiency-women','type2-diabetes']){
  for(const s of loadPlan(name).scenes.filter(s=>s.kind==='SECTION')){
   const q=stockQuery(s);
   assert.equal(q,stockQuery(structuredClone(s)));
   assert.ok(allowed.has(q),q);
   assert.doesNotMatch(q,/\d|salt|sodium|diabet|iron|blood|glucose|pill|medic/i);
  }
 }
 assert.equal(stockQuery({visual_cue:'Stethoscope icon and a walking figure icon',heading:'x'}),'calm conversation at a desk');
 assert.equal(stockQuery({visual_cue:'Bar chart icon',heading:'Plate par kya'}),'empty plate on a wooden table','heading is the fallback');
 assert.equal(stockQuery({visual_cue:'Bar chart icon',heading:'Results'}),DEFAULT_STOCK_QUERY);
});

test('file choice: tallest MP4 up to 1080p, landscape, https only', ()=>{
 const v={video_files:[
  {id:1,file_type:'video/mp4',width:3840,height:2160,link:'https://x/4k.mp4'},
  {id:2,file_type:'video/mp4',width:1280,height:720,link:'https://x/720.mp4'},
  {id:3,file_type:'video/mp4',width:1080,height:1920,link:'https://x/portrait.mp4'},
  {id:4,file_type:'video/webm',width:1920,height:1080,link:'https://x/hd.webm'},
  {id:5,file_type:'video/mp4',width:1920,height:1080,link:'http://x/insecure.mp4'},
 ]};
 assert.equal(pickFile(v).id,2);
 assert.equal(pickFile({video_files:[]}),null);
});

test('search sends the key, skips used and short clips, and returns attribution (fetch mocked)', async ()=>{
 const {fetch,calls}=fakePexelsFetch();
 const p=createPexelsProvider({apiKey:'secret-test-key',fetch});
 const hit=await p.findVideo('calendar on a desk',{exclude:new Set([1002])});
 assert.equal(hit.stock_id,1003,'1001 is too short, 1002 already used');
 assert.equal(hit.author,'Author 3');assert.equal(hit.page_url,'https://www.pexels.com/video/clip-3/');
 assert.equal(hit.download_url,'https://videos.pexels.com/3-1080.mp4');
 const u=new URL(calls[0].url);
 assert.equal(u.origin+u.pathname,'https://api.pexels.com/videos/search');
 assert.equal(u.searchParams.get('query'),'calendar on a desk');assert.equal(u.searchParams.get('orientation'),'landscape');
 assert.equal(calls[0].init.headers.Authorization,'secret-test-key');
 assert.equal(await createPexelsProvider({apiKey:'k',fetch:fakePexelsFetch({videos:[]}).fetch}).findVideo('x'),null);
});

test('download writes the file and refuses non-MP4 or failed responses', async ()=>{
 const {fetch}=fakePexelsFetch();
 const p=createPexelsProvider({apiKey:'k',fetch});
 const file=join(tempDir(),'clip.mp4');
 assert.equal(await p.download('https://videos.pexels.com/3-1080.mp4',file),FAKE_MP4.length);
 assert.deepEqual(readFileSync(file),FAKE_MP4);
 const html=createPexelsProvider({apiKey:'k',fetch:async()=>({ok:true,headers:{get:()=>'text/html'},arrayBuffer:async()=>new ArrayBuffer(4)})});
 await assert.rejects(html.download('https://videos.pexels.com/x',file),/not an MP4/);
 const fail=createPexelsProvider({apiKey:'k',fetch:async()=>({ok:false,status:403})});
 await assert.rejects(fail.findVideo('x'),/HTTP 403/);
 await assert.rejects(fail.download('https://videos.pexels.com/x',file),/HTTP 403/);
});

test('the provider needs a key', ()=>{
 assert.throws(()=>createPexelsProvider({fetch:()=>{}}),/PEXELS_API_KEY/);
});
