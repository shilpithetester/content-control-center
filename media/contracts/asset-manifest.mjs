// Contract 2 (Stream 02 -> Stream 03): the asset manifest.
// For every scene of a scene plan: the voice track and the visuals laid over it, with where each came from,
// its licence and its review result. Text drawn on screen must be approved text from the scene plan.
import {sha256Json, norm, nonempty, isInt, Problems, checkFile} from './common.mjs';
import {allowedOverlayText} from './scene-plan.mjs';

export const ASSET_MANIFEST_VERSION=1;
// CARD = a plain background drawn by the renderer (no file). The rest are files in the output folder.
export const VISUAL_TYPES=['CARD','IMAGE','VIDEO','CHART'];
export const REVIEW_STATUSES=['PASS','REVISE','PENDING'];
const sameIds=(a,b)=>JSON.stringify([...new Set(a)].sort())===JSON.stringify([...new Set(b)].sort());

export function validateAssetManifest(manifest,plan,{baseDir}={}){
 const p=new Problems('Asset manifest');
 p.check(manifest?.contract==='asset-manifest'&&manifest?.version===ASSET_MANIFEST_VERSION,'manifest','contract asset-manifest version '+ASSET_MANIFEST_VERSION+' required');
 p.check(manifest?.plan_id===plan.plan_id&&manifest?.plan_sha256===plan.plan_sha256,'manifest','plan_id and plan_sha256 must match the scene plan it was made from');
 p.check(manifest?.publishing_allowed===false,'manifest','publishing_allowed must be false');
 const scenes=Array.isArray(manifest?.scenes)?manifest.scenes:[];
 p.check(scenes.length===plan.scenes.length&&scenes.every((s,i)=>s?.scene_id===plan.scenes[i].scene_id),'scenes','one entry per plan scene, in plan order');
 let aiUsed=false,pending=0;
 scenes.forEach((s,i)=>{
  const ps=plan.scenes[i];if(!ps||s?.scene_id!==ps.scene_id)return;
  const w='scenes.'+s.scene_id;
  // Voice: must say exactly the approved narration, nothing added or left out.
  const v=s.voice;
  if(p.check(v&&typeof v==='object',w+'.voice','voice track required')){
   checkFile(p,w+'.voice',v.file,v.sha256,baseDir);
   p.check(isInt(v.duration_ms,500),w+'.voice','duration_ms required');
   p.check(nonempty(v.provider,80)&&nonempty(v.voice_name,120),w+'.voice','provider and voice_name required');
   p.check(norm(v.spoken_text)===norm(ps.narration.map(n=>n.text).join(' ')),w+'.voice','spoken_text must match the approved narration exactly');
   if(p.check(Array.isArray(v.words),w+'.voice','words (word timings for captions) required; may be empty only if the provider gives none')){
    let last=0;v.words.forEach((x,j)=>{if(!(nonempty(x?.text,80)&&isInt(x.start_ms)&&isInt(x.end_ms)&&x.start_ms>=last&&x.end_ms>=x.start_ms&&x.end_ms<=v.duration_ms))p.add(w+'.voice.words.'+j,'timings must be in order and inside the voice duration');else last=x.start_ms;});
   }
   // A human recording can only be checked by listening, so it needs a review like any other asset.
   if(v.provider_kind==='HUMAN'||v.review!==undefined){
    if(v.provider_kind==='HUMAN')p.check(nonempty(v.asset_id,80),w+'.voice','asset_id required for a recorded voice (used by the review tool)');
    const r=v.review;
    if(p.check(r&&REVIEW_STATUSES.includes(r.status),w+'.voice','voice review.status must be one of '+REVIEW_STATUSES.join(', '))){if(r.status!=='PASS')pending++;p.check(r.status==='PENDING'||nonempty(r.reviewer,120),w+'.voice','review.reviewer required once reviewed');}
   }
  }
  p.check(isInt(s.duration_ms,500)&&(!isInt(v?.duration_ms)||s.duration_ms>=v.duration_ms),w,'duration_ms required and at least as long as the voice');
  // Visuals: must cover the whole scene, without gaps.
  const visuals=Array.isArray(s.visuals)?s.visuals:[];
  if(!p.check(visuals.length>0,w+'.visuals','at least one visual required'))return;
  const sorted=[...visuals].sort((a,b)=>(a?.start_ms??0)-(b?.start_ms??0));
  p.check(sorted[0]?.start_ms===0&&sorted.at(-1)?.end_ms>=s.duration_ms&&sorted.every((x,j)=>j===0||x.start_ms<=sorted[j-1].end_ms),w+'.visuals','visuals must cover the scene from 0 to duration_ms without gaps');
  const allowed=allowedOverlayText(plan,ps),ids=new Set();
  visuals.forEach((x,j)=>{const vw=w+'.visuals.'+(x?.asset_id??j);
   p.check(nonempty(x?.asset_id,80)&&!ids.has(x.asset_id),vw,'unique asset_id required');ids.add(x?.asset_id);
   p.check(VISUAL_TYPES.includes(x?.type),vw,'type must be one of '+VISUAL_TYPES.join(', '));
   p.check(isInt(x?.start_ms)&&isInt(x?.end_ms)&&x.end_ms>x.start_ms,vw,'start_ms < end_ms required');
   if(x?.type!=='CARD')checkFile(p,vw,x?.file,x?.sha256,baseDir);
   // No new text on screen: every overlay must be an approved line, with the same finding IDs.
   (Array.isArray(x?.overlay)?x.overlay:[]).forEach((o,k)=>{if(!allowed.some(a=>a.text===o?.text&&sameIds(a.finding_ids,o?.finding_ids||[])))p.add(vw+'.overlay.'+k,'overlay text is not an approved on-screen or narration line of this scene: '+JSON.stringify(String(o?.text).slice(0,80)));});
   if(!Array.isArray(x?.overlay))p.add(vw,'overlay must be a list (may be empty)');
   const pr=x?.provenance;
   if(p.check(pr&&typeof pr==='object',vw,'provenance required')){
    p.check(nonempty(pr.provider,80)&&nonempty(pr.licence,200),vw,'provenance.provider and provenance.licence required');
    p.check(typeof pr.ai_generated==='boolean',vw,'provenance.ai_generated must be true or false');
    if(pr.ai_generated){aiUsed=true;p.check(nonempty(pr.prompt,2000),vw,'AI-generated assets must record the prompt');}
    if(pr.provider_kind==='STOCK')p.check(nonempty(pr.source_url,500)&&nonempty(pr.author,200),vw,'stock assets need source_url and author for attribution');
   }
   const r=x?.review;
   if(p.check(r&&REVIEW_STATUSES.includes(r.status),vw,'review.status must be one of '+REVIEW_STATUSES.join(', '))){if(r.status!=='PASS')pending++;p.check(r.status==='PENDING'||nonempty(r.reviewer,120),vw,'review.reviewer required once reviewed');}
  });
 });
 p.check(manifest?.ai_generated_any===aiUsed,'manifest','ai_generated_any must be '+aiUsed+' (true when any visual is AI-generated; YouTube needs a disclosure for realistic AI content)');
 p.throwIfAny();
 return {status:pending?'ASSETS_PENDING_REVIEW':'ASSETS_READY',pending_reviews:pending,manifest_sha256:sha256Json(manifest)};
}
