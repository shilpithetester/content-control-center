// Contract 3 (Stream 03 output): the render report for one finished video.
// A render is never publishable by itself: a person must watch it first (human_review starts PENDING).
import {sha256Json, nonempty, isInt, Problems, checkFile} from './common.mjs';

export const RENDER_REPORT_VERSION=1;

export function validateRenderReport(report,plan,manifest,{baseDir}={}){
 const p=new Problems('Render report');
 p.check(report?.contract==='render-report'&&report?.version===RENDER_REPORT_VERSION,'report','contract render-report version '+RENDER_REPORT_VERSION+' required');
 p.check(report?.plan_id===plan.plan_id&&report?.plan_sha256===plan.plan_sha256,'report','must match the scene plan');
 p.check(report?.manifest_sha256===sha256Json(manifest),'report','manifest_sha256 must match the asset manifest it was rendered from');
 const v=report?.video;
 if(p.check(v&&typeof v==='object','video','video required')){
  checkFile(p,'video',v.file,v.sha256,baseDir);
  p.check(v.width===plan.width&&v.height===plan.height&&v.fps===plan.fps,'video','size and frame rate must match the plan format');
  const expected=manifest.scenes.reduce((t,s)=>t+s.duration_ms,0);
  p.check(isInt(v.duration_ms,1000)&&Math.abs(v.duration_ms-expected)<=1000,'video','duration_ms must be within 1 second of the scene total ('+expected+' ms)');
 }
 const c=report?.captions;
 if(p.check(c&&typeof c==='object','captions','captions required')){
  checkFile(p,'captions',c.file,c.sha256,baseDir);
  // Hindi videos also ship a Hinglish caption track; other languages never do.
  if(plan.language==='hindi'){if(p.check(c.hinglish&&typeof c.hinglish==='object','captions.hinglish','Hindi videos need the Hinglish caption track'))checkFile(p,'captions.hinglish',c.hinglish.file,c.hinglish.sha256,baseDir);}
  else p.check(c.hinglish===undefined,'captions.hinglish','only Hindi videos have a Hinglish caption track');
 }
 p.check(report?.ai_disclosure_required===manifest.ai_generated_any,'report','ai_disclosure_required must follow the manifest');
 p.check(report?.render_status==='RENDERED','report','render_status RENDERED required');
 p.check(['PENDING','APPROVED','CHANGES_REQUESTED'].includes(report?.human_review?.status),'report','human_review.status required');
 p.check(report?.publishing_allowed===false,'report','publishing_allowed must stay false; publishing is a separate, human decision');
 p.check(nonempty(report?.renderer,80),'report','renderer required');
 p.throwIfAny();
 return report;
}
