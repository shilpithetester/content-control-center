import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildScenePlan, validateScenePlan, verifyPlanHash} from './scene-plan.mjs';
import {validateAssetManifest} from './asset-manifest.mjs';
import {validateRenderReport} from './render-report.mjs';
import {sha256File, sha256Json} from './common.mjs';
import {makeSampleManifest} from '../tools/make-sample-manifest.mjs';

const fixtures=join(dirname(fileURLToPath(import.meta.url)),'..','fixtures');
const script=name=>JSON.parse(readFileSync(join(fixtures,'script-'+name+'.json'),'utf8'));
const NAMES=['salt-blood-pressure','iron-deficiency-women','type2-diabetes'];
const clone=x=>structuredClone(x);
const sample=()=>{const plan=buildScenePlan(script('salt-blood-pressure'));const dir=mkdtempSync(join(tmpdir(),'media-'));const r=makeSampleManifest(plan,dir);return {plan,dir,manifest:r.manifest};};
const problems=fn=>{try{fn();}catch(e){return e.message;}assert.fail('expected a validation failure');};

test('scene plans build from all three real scripts, in both languages',()=>{
 for(const n of NAMES)for(const language of ['english','hinglish']){
  const plan=buildScenePlan(script(n),{language});
  assert.equal(plan.scenes[0].kind,'OPENING');assert.equal(plan.scenes.at(-1).kind,'CLOSING');
  assert.equal(plan.scenes.length,script(n).agent07_handoff.scripts[language].sections.length+2);
  assert.equal(plan.publishing_allowed,false);assert.equal(plan.clinical_approval,false);
  assert.ok(plan.scenes.every(s=>s.narration.every(l=>l.finding_ids.length)));
  assert.ok(plan.sources.length>0&&plan.sources.every(s=>plan.scenes.some(x=>x.source_ids.includes(s.source_id))));
  verifyPlanHash(plan);
 }
});
test('a scene plan is only built from a script that is READY_FOR_AGENT07',()=>{
 const r=script('salt-blood-pressure');
 assert.throws(()=>buildScenePlan({...r,script_status:'REVISION_REQUIRED'}),/READY_FOR_AGENT07/);
 assert.throws(()=>buildScenePlan({...r,agent07_handoff:{...r.agent07_handoff,publishing_allowed:true}}),/READY_FOR_AGENT07/);
 assert.throws(()=>buildScenePlan(r,{language:'tamil'}),/Unknown language/);
});
test('an edited plan is detected by its hash',()=>{
 const plan=buildScenePlan(script('salt-blood-pressure'));plan.scenes[1].narration[0].text='Salt is always bad.';
 assert.throws(()=>verifyPlanHash(plan),/hash mismatch/);
 assert.throws(()=>validateScenePlan({...plan,publishing_allowed:true}),/research-only/);
});
test('the placeholder manifest is valid and its files are checked on disk',()=>{
 const {plan,dir,manifest}=sample();
 assert.equal(validateAssetManifest(manifest,plan,{baseDir:dir}).status,'ASSETS_READY');
 writeFileSync(join(dir,manifest.scenes[0].voice.file),'changed');
 assert.match(problems(()=>validateAssetManifest(manifest,plan,{baseDir:dir})),/sha256 does not match/);
});
test('visuals may not show text that is not approved for that scene',()=>{
 const {plan,manifest}=sample();const m=clone(manifest);
 m.scenes[1].visuals[0].overlay=[{text:'Cut salt to zero today!',finding_ids:['A03_nutrition_1']}];
 assert.match(problems(()=>validateAssetManifest(m,plan)),/overlay text is not an approved/);
 const m2=clone(manifest);m2.scenes[1].visuals[0].overlay[0].finding_ids=['A03_other_9'];
 assert.match(problems(()=>validateAssetManifest(m2,plan)),/overlay text is not an approved/);
});
test('the voice must say exactly the approved narration',()=>{
 const {plan,manifest}=sample();const m=clone(manifest);m.scenes[2].voice.spoken_text+=' And it is guaranteed to work.';
 assert.match(problems(()=>validateAssetManifest(m,plan)),/spoken_text must match/);
 const m2=clone(manifest);m2.scenes[2].voice.words[1].start_ms=0;m2.scenes[2].voice.words[0].start_ms=50;
 assert.match(problems(()=>validateAssetManifest(m2,plan)),/timings must be in order/);
});
test('visuals must cover the scene without gaps',()=>{
 const {plan,manifest}=sample();const m=clone(manifest);const v=m.scenes[1].visuals;v[0].end_ms=v[1].start_ms-500;
 assert.match(problems(()=>validateAssetManifest(m,plan)),/without gaps/);
});
test('AI and stock assets carry prompt, attribution and the disclosure flag',()=>{
 const {plan,manifest}=sample();const m=clone(manifest);
 Object.assign(m.scenes[1].visuals[0],{type:'IMAGE',file:'img/a.png',sha256:'a'.repeat(64),provenance:{provider:'image-model',licence:'Generated',ai_generated:true}});
 const msg=problems(()=>validateAssetManifest(m,plan));assert.match(msg,/must record the prompt/);assert.match(msg,/ai_generated_any must be true/);
 const m2=clone(manifest);Object.assign(m2.scenes[1].visuals[0],{type:'VIDEO',file:'clips/a.mp4',sha256:'b'.repeat(64),provenance:{provider:'pexels',provider_kind:'STOCK',licence:'Pexels licence',ai_generated:false}});
 assert.match(problems(()=>validateAssetManifest(m2,plan)),/source_url and author/);
 const m3=clone(manifest);m3.scenes[1].visuals[0].file='../../etc/x.png';m3.scenes[1].visuals[0].type='IMAGE';m3.scenes[1].visuals[0].sha256='c'.repeat(64);
 assert.match(problems(()=>validateAssetManifest(m3,plan)),/relative path inside/);
});
test('unreviewed assets keep the manifest out of ASSETS_READY',()=>{
 const {plan,manifest}=sample();const m=clone(manifest);m.scenes[1].visuals[0].review={status:'PENDING'};
 assert.deepEqual([validateAssetManifest(m,plan).status,validateAssetManifest(m,plan).pending_reviews],['ASSETS_PENDING_REVIEW',1]);
 const m2=clone(manifest);m2.plan_sha256='0'.repeat(64);
 assert.match(problems(()=>validateAssetManifest(m2,plan)),/must match the scene plan/);
});
test('a render report must match its plan and manifest and never allow publishing',()=>{
 const {plan,dir,manifest}=sample();
 writeFileSync(join(dir,'video.mp4'),'fake video');writeFileSync(join(dir,'captions.srt'),'1\n00:00:00,000 --> 00:00:01,000\nHi\n');
 const total=manifest.scenes.reduce((t,s)=>t+s.duration_ms,0);
 const report={contract:'render-report',version:1,plan_id:plan.plan_id,plan_sha256:plan.plan_sha256,manifest_sha256:sha256Json(manifest),renderer:'remotion',render_status:'RENDERED',video:{file:'video.mp4',sha256:sha256File(join(dir,'video.mp4')),duration_ms:total,width:1920,height:1080,fps:30},captions:{file:'captions.srt',sha256:sha256File(join(dir,'captions.srt'))},ai_disclosure_required:false,human_review:{status:'PENDING'},publishing_allowed:false};
 validateRenderReport(report,plan,manifest,{baseDir:dir});
 const msg=problems(()=>validateRenderReport({...report,publishing_allowed:true,video:{...report.video,duration_ms:total+5000,width:1280}},plan,manifest,{baseDir:dir}));
 assert.match(msg,/publishing_allowed must stay false/);assert.match(msg,/within 1 second/);assert.match(msg,/size and frame rate/);
});
test('Agent 06 v2 packaging is carried into the plan for its language and checked',()=>{
 const r=script('salt-blood-pressure-v2');
 for(const language of ['english','hinglish']){const plan=buildScenePlan(r,{language});
  assert.ok(['READY','PARTIAL'].includes(plan.packaging.status));
  assert.deepEqual(plan.packaging.title_options.map(t=>t.text),r.agent07_handoff.packaging[language].title_options.map(t=>t.text));
  assert.ok(plan.packaging.shorts.every(x=>plan.scenes.some(s=>s.scene_id===x.scene_id&&x.to_line<s.narration.length)));}
 const bad=structuredClone(r);bad.agent07_handoff.packaging.shorts[0].to_line=99;
 assert.throws(()=>buildScenePlan(bad,{language:'hinglish'}),/line range inside one section/);
 assert.equal(buildScenePlan(script('salt-blood-pressure')).packaging,undefined);
});
