import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {buildAssets} from './build-assets.mjs';
import {reviewAsset, listAssets, parseReviewArgs, main} from './review.mjs';
import {fakeVoiceProvider, fakePexelsFetch, loadPlan, tempDir} from './test-fakes.mjs';

async function pendingBuild(){
 const out=tempDir(),{fetch}=fakePexelsFetch();
 const r=await buildAssets(loadPlan('salt-blood-pressure'),out,{voiceProvider:fakeVoiceProvider(),env:{PEXELS_API_KEY:'k'},fetch});
 const ids=r.manifest.scenes.flatMap(s=>s.visuals.filter(v=>v.review.status==='PENDING').map(v=>v.asset_id));
 return {out,ids};
}
const capture=()=>{const o={logs:[],errors:[]};o.log=m=>o.logs.push(m);o.error=m=>o.errors.push(m);return o;};
const manifestOf=out=>JSON.parse(readFileSync(join(out,'asset-manifest.json'),'utf8'));

test('approving every stock clip makes the manifest ASSETS_READY', async ()=>{
 const {out,ids}=await pendingBuild();
 assert.equal(ids.length,5);
 let r;
 for(const [i,id] of ids.entries()){
  r=reviewAsset(out,{assetId:id,decision:'PASS',reviewer:'Dr Reviewer',notes:'Neutral footage.',now:new Date('2026-11-24T10:00:00Z')});
  assert.equal(r.pending_reviews,ids.length-i-1);
 }
 assert.equal(r.status,'ASSETS_READY');
 const v=manifestOf(out).scenes.flatMap(s=>s.visuals).find(x=>x.asset_id===ids[0]);
 assert.deepEqual(v.review,{status:'PASS',reviewer:'Dr Reviewer',reviewed_at:'2026-11-24T10:00:00.000Z',notes:'Neutral footage.'});
});

test('rejecting sets REVISE, needs notes, and keeps the manifest pending', async ()=>{
 const {out,ids}=await pendingBuild();
 assert.throws(()=>reviewAsset(out,{assetId:ids[0],decision:'REVISE',reviewer:'A'}),/--notes required/);
 const r=reviewAsset(out,{assetId:ids[0],decision:'REVISE',reviewer:'A',notes:'Shows a hospital; script does not.'});
 assert.equal(r.status,'ASSETS_PENDING_REVIEW');assert.equal(r.review.status,'REVISE');
 for(const id of ids.slice(1))reviewAsset(out,{assetId:id,decision:'PASS',reviewer:'A'});
 assert.equal(listAssets(out).status,'ASSETS_PENDING_REVIEW','a REVISE asset still blocks ASSETS_READY');
});

test('bad requests change nothing', async ()=>{
 const {out,ids}=await pendingBuild();
 const before=readFileSync(join(out,'asset-manifest.json'),'utf8');
 assert.throws(()=>reviewAsset(out,{assetId:'nope',decision:'PASS',reviewer:'A'}),/No asset nope/);
 assert.throws(()=>reviewAsset(out,{assetId:ids[0],decision:'PASS',reviewer:' '}),/--reviewer/);
 assert.throws(()=>reviewAsset(out,{assetId:ids[0],decision:'MAYBE',reviewer:'A'}),/PASS or REVISE/);
 // A stock file changed after the build fails validation, so the approval is not saved.
 const m=manifestOf(out),v=m.scenes.flatMap(s=>s.visuals).find(x=>x.asset_id===ids[0]);
 writeFileSync(join(out,v.file),'tampered');
 assert.throws(()=>reviewAsset(out,{assetId:ids[0],decision:'PASS',reviewer:'A'}),/sha256 does not match/);
 assert.equal(readFileSync(join(out,'asset-manifest.json'),'utf8'),before);
});

test('review CLI: list, approve, reject and usage errors', async ()=>{
 const {out,ids}=await pendingBuild();
 let o=capture();
 assert.equal(main([out,'--list'],o),0);
 assert.equal(o.logs.at(-1),'ASSETS_PENDING_REVIEW (5 to review)');
 assert.ok(o.logs.some(l=>l.startsWith('PENDING  '+ids[0]+'  VIDEO  https://www.pexels.com/')));
 o=capture();
 assert.equal(main([out,'--approve',ids[0],'--reviewer','Asha'],o),0);
 assert.match(o.logs[0],new RegExp('^'+ids[0]+' -> PASS by Asha; manifest ASSETS_PENDING_REVIEW \\(4 still to review\\)$'));
 o=capture();
 assert.equal(main([out,'--reject',ids[1],'--reviewer','Asha','--notes','Too clinical'],o),0);
 assert.match(o.logs[0],/-> REVISE by Asha/);
 o=capture();
 assert.equal(main([out,'--approve'],o),2);assert.match(o.errors[0],/asset_id required/);
 assert.equal(main([out],capture()),2);
 o=capture();
 assert.equal(main([out,'--approve','missing','--reviewer','A'],o),1);assert.match(o.errors[0],/No asset missing/);
 assert.deepEqual(parseReviewArgs([out,'--reject','x','--reviewer','B','--notes','n']),{outDir:out,decision:'REVISE',assetId:'x',reviewer:'B',notes:'n'});
});
