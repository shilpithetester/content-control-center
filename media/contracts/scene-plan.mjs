// Contract 1 (Stream 01 -> Stream 02): the scene plan.
// Built only from an Agent 06 dossier that is READY_FOR_AGENT07. Every spoken or on-screen line keeps
// the finding IDs it was approved with, so later streams can never show or say unapproved text.
import {sha256Json, nonempty, isInt, Problems} from './common.mjs';

export const SCENE_PLAN_VERSION=1;
export const LANGUAGES=['english','hinglish','hindi'];
// Hindi plans carry text_latn next to every text: the same Hindi words in Roman letters (Hinglish), word for word,
// used for the second caption track. Other languages never carry it.
export const TRANSLITERATED=new Set(['hindi']);
export const FORMATS={LONG_FORM_16x9:{width:1920,height:1080,fps:30}};
export const WORDS_PER_MINUTE=130; // Same estimate Agent 06 uses.
export const DISCLAIMER='Educational summary of published research and official guidance. Not medical advice. Talk to a qualified clinician before changing diet, exercise, sleep or treatment.';
// The same disclaimer for Hindi videos (fixed text, written once and reviewed; English terms stay in Roman letters).
export const DISCLAIMER_HINDI='प्रकाशित research और official guidance का आसान सारांश, सिर्फ़ जानकारी के लिए। यह medical सलाह नहीं है। खाने, exercise, नींद या इलाज में कोई भी बदलाव करने से पहले किसी qualified doctor से बात करें।';
export const disclaimerFor=language=>language==='hindi'?DISCLAIMER_HINDI:DISCLAIMER;

const words=t=>String(t).trim().split(/\s+/).filter(Boolean).length;
const tokenCount=words;
const estimateMs=lines=>Math.max(3000,Math.ceil(words(lines.map(l=>l.text).join(' '))/WORDS_PER_MINUTE*60000));
const latn=x=>typeof x?.text_latn==='string'?{text_latn:x.text_latn}:{};
const line=(x,id)=>({line_id:id,text:x.text,...latn(x),finding_ids:[...x.finding_ids]});

export function buildScenePlan(record,{language='english',format='LONG_FORM_16x9'}={}){
 const h=record?.agent07_handoff;
 if(record?.script_status!=='READY_FOR_AGENT07'||!h||h.mode!=='VISUAL_DIRECTION_RESEARCH_INPUT'||h.clinical_approval!==false||h.publishing_allowed!==false)throw Error('Research-only Agent 06 script that is READY_FOR_AGENT07 required');
 if(!LANGUAGES.includes(language))throw Error('Unknown language '+language);
 if(!FORMATS[format])throw Error('Unknown format '+format);
 const s=h.scripts?.[language];
 if(!s?.title||!s.opening||!s.closing||!Array.isArray(s.sections)||!s.sections.length)throw Error('Complete '+language+' script required');
 const title={text:s.title,...(s.title_latn?{text_latn:s.title_latn}:{}),finding_ids:[...s.opening.finding_ids]};
 const scenes=[
  {scene_id:'opening',kind:'OPENING',heading:s.title,narration:[line(s.opening,'opening.0')],onscreen:[title],visual_cue:'Title card with the video title.',voice_direction:'Warm, clear and unhurried.',source_ids:[]},
  ...s.sections.map(x=>({scene_id:x.section_id,kind:'SECTION',heading:x.heading,...(x.heading_latn?{heading_latn:x.heading_latn}:{}),narration:x.lines.map((l,i)=>line(l,x.section_id+'.'+i)),onscreen:x.onscreen.map(o=>({text:o.text,...latn(o),finding_ids:[...o.finding_ids]})),visual_cue:x.visual_cue,voice_direction:x.voice_direction,source_ids:[...x.source_ids]})),
  {scene_id:'closing',kind:'CLOSING',heading:'Closing',narration:[line(s.closing,'closing.0')],onscreen:[],visual_cue:'Closing card with the disclaimer and the sources shown on screen.',voice_direction:'Calm and reassuring.',source_ids:[]},
 ].map((x,i)=>({...x,order:i,estimated_duration_ms:estimateMs(x.narration)}));
 const used=new Set(scenes.flatMap(x=>x.source_ids));
 const plan={
  contract:'scene-plan',version:SCENE_PLAN_VERSION,
  plan_id:record.script_dossier_id+':'+language+':'+format,
  script_dossier_id:record.script_dossier_id,content_item_id:record.content_item_id,script_input_sha256:record.input_sha256,
  topic:record.topic||'',language,format,...FORMATS[format],title:s.title,...(s.title_latn?{title_latn:s.title_latn}:{}),
  scenes,
  sources:(h.sources||[]).filter(x=>used.has(x.source_id)).map(x=>({source_id:x.source_id,title:x.title,publication_date:x.publication_date||null,url:x.url||null})),
  mandatory_caveats:[...(h.safety_boundaries?.mandatory_caveats||[])],
  prohibited_statements:[...(h.safety_boundaries?.prohibited_statements||[])],
  disclaimer:disclaimerFor(language),
  approval_scope:'RESEARCH_ONLY',clinical_approval:false,publishing_allowed:false,
 };
 // Agent 06 v2 packaging (titles, thumbnail text, Short moments) for this language, when present. Never drawn on
 // the video; a person picks the final title and thumbnail.
 const pk=h.packaging;
 if(pk&&pk.status&&pk.status!=='NONE'&&pk[language])plan.packaging={status:pk.status,
  title_options:(pk[language].title_options||[]).map(t=>({text:t.text,...latn(t),finding_ids:[...t.finding_ids]})),
  thumbnail_text:(pk[language].thumbnail_text||[]).map(t=>({text:t.text,...latn(t),finding_ids:[...t.finding_ids]})),
  // A Short keeps its number even when its title in this language was dropped by the checks.
  shorts:(pk.shorts||[]).map((x,i)=>x[language+'_title']?{short_id:'short-'+(i+1),scene_id:x.section_id,from_line:x.from_line,to_line:x.to_line,title:{text:x[language+'_title'].text,...latn(x[language+'_title']),finding_ids:[...x[language+'_title'].finding_ids]}}:null).filter(Boolean),
 };
 validateScenePlan(plan);
 return {...plan,plan_sha256:sha256Json(plan)};
}

// Lines a visual may show: the scene's approved on-screen text, its narration lines, and (closing only) the disclaimer and sources.
export function allowedOverlayText(plan,scene){
 const items=[...scene.onscreen,...scene.narration.map(n=>({text:n.text,finding_ids:n.finding_ids}))];
 if(scene.kind==='CLOSING')items.push({text:plan.disclaimer,finding_ids:[]},...plan.sources.map(s=>({text:s.title,finding_ids:[]})));
 return items;
}

export function validateScenePlan(plan){
 const p=new Problems('Scene plan');
 if(plan?.packaging!==undefined){
  const k=plan.packaging,okText=t=>nonempty(t?.text,120)&&Array.isArray(t?.finding_ids)&&t.finding_ids.length>0;
  p.check(['READY','PARTIAL'].includes(k?.status),'packaging','status must be READY or PARTIAL');
  p.check([...(k?.title_options||[]),...(k?.thumbnail_text||[])].every(okText),'packaging','titles and thumbnail text need text and finding_ids');
  (k?.shorts||[]).forEach((x,i)=>{const sc=(plan.scenes||[]).find(y=>y.scene_id===x?.scene_id&&y.kind==='SECTION');
   p.check(sc&&isInt(x.from_line)&&isInt(x.to_line)&&x.from_line<=x.to_line&&x.to_line<sc.narration.length&&okText(x.title),'packaging.shorts.'+i,'a short is a line range inside one section scene, with a title');});
 }
 p.check(plan?.contract==='scene-plan'&&plan?.version===SCENE_PLAN_VERSION,'plan','contract scene-plan version '+SCENE_PLAN_VERSION+' required');
 p.check(plan?.clinical_approval===false&&plan?.publishing_allowed===false&&plan?.approval_scope==='RESEARCH_ONLY','plan','must stay research-only (clinical_approval and publishing_allowed false)');
 p.check(LANGUAGES.includes(plan?.language)&&!!FORMATS[plan?.format],'plan','known language and format required');
 p.check(nonempty(plan?.title,180)&&nonempty(plan?.plan_id,200),'plan','title and plan_id required');
 const scenes=Array.isArray(plan?.scenes)?plan.scenes:[];
 p.check(scenes.length>=3&&scenes[0]?.kind==='OPENING'&&scenes.at(-1)?.kind==='CLOSING','scenes','opening, at least one section, and closing required');
 const ids=new Set();
 scenes.forEach((s,i)=>{const w='scenes.'+(s?.scene_id??i);
  p.check(nonempty(s?.scene_id,40)&&!ids.has(s.scene_id),w,'unique scene_id required');ids.add(s?.scene_id);
  p.check(s?.order===i,w,'order must equal position');
  p.check(Array.isArray(s?.narration)&&s.narration.length>0&&s.narration.every(n=>nonempty(n.text)&&Array.isArray(n.finding_ids)&&(n.finding_ids.length>0)),w,'narration lines with finding IDs required');
  p.check(Array.isArray(s?.onscreen)&&s.onscreen.every(o=>nonempty(o.text)&&Array.isArray(o.finding_ids)),w,'onscreen must be a list of text with finding IDs');
  p.check(isInt(s?.estimated_duration_ms,1000),w,'estimated_duration_ms required');
  if(TRANSLITERATED.has(plan?.language)&&Array.isArray(s?.narration))s.narration.forEach((n,j)=>p.check(typeof n?.text_latn==='string'&&tokenCount(n.text_latn)===tokenCount(n?.text),w+'.narration.'+j,'Hindi lines need text_latn: the same words in Roman letters, word for word (same word count)'));
  else if(Array.isArray(s?.narration))p.check(s.narration.every(n=>n?.text_latn===undefined),w,'text_latn is only for Hindi plans');
 });
 p.throwIfAny();
 return plan;
}

// Checks a plan has not been edited since it was built.
export function verifyPlanHash(plan){const {plan_sha256,...rest}=plan;if(sha256Json(rest)!==plan_sha256)throw Error('Scene plan hash mismatch: the plan was edited after it was built');return plan;}
