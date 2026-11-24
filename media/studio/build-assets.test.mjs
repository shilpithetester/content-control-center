import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {buildAssets, summarize, parseArgs} from './build-assets.mjs';
import {cardGroups, cardVisuals, CARD_SCHEMES} from './cards.mjs';
import {DEFAULT_PAUSE_MS} from './timing.mjs';
import {validateAssetManifest} from '../contracts/asset-manifest.mjs';
import {allowedOverlayText} from '../contracts/scene-plan.mjs';
import {fakeVoiceProvider, fakePexelsFetch, loadPlan, tempDir} from './test-fakes.mjs';

for(const name of ['salt-blood-pressure','iron-deficiency-women','type2-diabetes']){
 test('builds a valid ASSETS_READY manifest for '+name+' (voice mocked, no stock without a key)', async ()=>{
  const plan=loadPlan(name),out=tempDir(),voice=fakeVoiceProvider();
  const r=await buildAssets(plan,out,{voiceProvider:voice,env:{},now:new Date('2026-11-24T00:00:00Z')});
  assert.equal(r.status,'ASSETS_READY');assert.equal(r.pending_reviews,0);
  const saved=JSON.parse(readFileSync(join(out,'asset-manifest.json'),'utf8'));
  assert.deepEqual(saved,r.manifest);
  assert.deepEqual(JSON.parse(readFileSync(join(out,'scene-plan.json'),'utf8')),plan);
  assert.equal(validateAssetManifest(saved,plan,{baseDir:out}).status,'ASSETS_READY');
  assert.equal(voice.calls.length,1,'all scenes in one synthesis call');
  assert.equal(existsSync(join(out,'visuals')),false);
  saved.scenes.forEach((s,i)=>{
   const ps=plan.scenes[i];
   assert.equal(s.voice.spoken_text,ps.narration.map(n=>n.text).join(' '));
   assert.equal(s.duration_ms,s.voice.duration_ms+DEFAULT_PAUSE_MS);
   assert.equal(s.voice.words.length,s.voice.spoken_text.split(/\s+/).length);
   assert.ok(s.visuals.every(v=>v.type==='CARD'&&v.review.status==='PASS'&&v.review.reviewer==='studio-rules'&&v.provenance.provider==='studio-cards'&&v.provenance.ai_generated===false));
   assert.equal(s.visuals[0].start_ms,0);assert.equal(s.visuals.at(-1).end_ms,s.duration_ms);
   assert.deepEqual(s.visuals[0].background,CARD_SCHEMES[ps.kind]);
  });
  assert.equal(saved.scenes[0].visuals[0].overlay[0].text,plan.title,'opening shows the title');
  assert.equal(saved.scenes.at(-1).visuals[0].overlay[0].text,plan.disclaimer,'closing shows the disclaimer first');
  assert.equal(saved.ai_generated_any,false);assert.equal(saved.publishing_allowed,false);
  const t=summarize(saved);assert.equal(t.scenes,plan.scenes.length);assert.ok(t.total_ms>t.voice_ms);
 });
}

test('cards show only approved lines: section on-screen text, closing disclaimer then source titles', ()=>{
 const plan=loadPlan('salt-blood-pressure');
 for(const s of plan.scenes){
  const allowed=allowedOverlayText(plan,s);
  for(const g of cardGroups(plan,s))for(const o of g)assert.ok(allowed.some(a=>a.text===o.text&&JSON.stringify(a.finding_ids)===JSON.stringify(o.finding_ids)));
 }
 const closing=plan.scenes.at(-1),groups=cardGroups(plan,closing);
 assert.equal(groups[0][0].text,plan.disclaimer);
 assert.deepEqual(groups.slice(1).flat().map(o=>o.text),plan.sources.map(s=>s.title));
 assert.ok(groups.slice(1).every(g=>g.length<=4));
 const s1=plan.scenes[1],cards=cardVisuals(plan,s1,10001);
 assert.deepEqual(cards.map(c=>c.overlay[0].text),s1.onscreen.map(o=>o.text));
 assert.deepEqual(cards.map(c=>[c.start_ms,c.end_ms]),[[0,5001],[5001,10001]]);
 assert.throws(()=>cardVisuals(plan,{...s1,onscreen:[{text:'Salt cures everything',finding_ids:[]}]},5000),/not approved/);
 assert.equal(cardVisuals(plan,{...s1,onscreen:[]},5000)[0].overlay.length,0,'no on-screen text: one plain card');
});

test('a plan edited after it was built is refused', async ()=>{
 const plan=loadPlan('salt-blood-pressure');plan.scenes[1].narration[0].text+=' Extra words.';
 await assert.rejects(buildAssets(plan,tempDir(),{voiceProvider:fakeVoiceProvider(),env:{}}),/hash mismatch/);
});

test('voice override and missing voices', async ()=>{
 const plan=loadPlan('salt-blood-pressure');
 const voices=[{name:'Microsoft David Desktop',culture:'en-US'},{name:'Microsoft Zira Desktop',culture:'en-US'}];
 const r=await buildAssets(plan,tempDir(),{voiceProvider:fakeVoiceProvider(voices),voice:'Microsoft Zira Desktop',env:{}});
 assert.ok(r.manifest.scenes.every(s=>s.voice.voice_name==='Microsoft Zira Desktop'&&s.voice.provider==='fake-voice'));
 await assert.rejects(buildAssets(plan,tempDir(),{voiceProvider:fakeVoiceProvider(voices),voice:'Nobody',env:{}}),/Voice not installed/);
});

test('with PEXELS_API_KEY each section gets one PENDING stock video (fetch mocked)', async ()=>{
 const plan=loadPlan('salt-blood-pressure'),out=tempDir(),{fetch,calls}=fakePexelsFetch();
 const r=await buildAssets(plan,out,{voiceProvider:fakeVoiceProvider(),env:{PEXELS_API_KEY:'test-key'},fetch});
 const sections=plan.scenes.filter(s=>s.kind==='SECTION').length;
 assert.equal(r.status,'ASSETS_PENDING_REVIEW');assert.equal(r.pending_reviews,sections);
 const stock=r.manifest.scenes.flatMap(s=>s.visuals.filter(v=>v.type==='VIDEO').map(v=>({s,v})));
 assert.equal(stock.length,sections);
 assert.ok(stock.every(({s})=>plan.scenes.find(p=>p.scene_id===s.scene_id).kind==='SECTION'));
 for(const {s,v} of stock){
  assert.equal(v.start_ms,0);assert.equal(v.end_ms,s.duration_ms);assert.deepEqual(v.overlay,[]);
  assert.equal(v.review.status,'PENDING');assert.equal(v.provenance.provider_kind,'STOCK');assert.equal(v.provenance.ai_generated,false);
  assert.match(v.provenance.source_url,/^https:\/\/www\.pexels\.com\/video\//);assert.match(v.provenance.author,/^Author /);assert.match(v.provenance.licence,/Pexels License/);
  assert.match(v.file,/^visuals\/.+\.mp4$/);assert.ok(existsSync(join(out,v.file)));assert.match(v.sha256,/^[0-9a-f]{64}$/);
  assert.equal(v.height,1080,'1080p rendition chosen');
 }
 assert.equal(new Set(stock.map(x=>x.v.provenance.stock_id)).size,sections,'no clip reused');
 assert.ok(!stock.some(x=>x.v.provenance.stock_id===1001),'clips shorter than 5 s are skipped');
 assert.ok(calls.every(c=>/^https:\/\/(api|videos)\.pexels\.com\//.test(c.url)));
 assert.ok(calls.filter(c=>c.url.startsWith('https://api.')).every(c=>c.init.headers.Authorization==='test-key'));
 assert.equal(validateAssetManifest(r.manifest,plan,{baseDir:out}).status,'ASSETS_PENDING_REVIEW');
});

test('stock failures degrade to cards only, with a warning', async ()=>{
 const plan=loadPlan('salt-blood-pressure');
 const fetch=async()=>({ok:false,status:429});
 const r=await buildAssets(plan,tempDir(),{voiceProvider:fakeVoiceProvider(),env:{PEXELS_API_KEY:'k'},fetch});
 assert.equal(r.status,'ASSETS_READY');assert.ok(r.warnings.length>0&&r.warnings.every(w=>/HTTP 429/.test(w)));
 const off=await buildAssets(plan,tempDir(),{voiceProvider:fakeVoiceProvider(),env:{PEXELS_API_KEY:'k'},fetch:()=>{throw Error('must not fetch');},stock:false});
 assert.equal(off.status,'ASSETS_READY');assert.equal(off.warnings.length,0);
});

test('CLI arguments', ()=>{
 assert.deepEqual(parseArgs(['p.json','out','--voice','Microsoft Zira Desktop','--rate','-1','--pause-ms','800','--no-stock']),{planFile:'p.json',outDir:'out',options:{voice:'Microsoft Zira Desktop',rate:-1,pauseMs:800,stock:false}});
 assert.throws(()=>parseArgs(['p','o','--rate','11']),/--rate/);
 assert.throws(()=>parseArgs(['p','o','--bogus']),/Unknown option/);
});
