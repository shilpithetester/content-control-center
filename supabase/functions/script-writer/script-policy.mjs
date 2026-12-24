export const POLICY_VERSION='agent06-script-v2';
const nonempty=(x,max=1200)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const FORBIDDEN_RE=/\b(?:cures?|guarantee(?:d|s)?|miracle|prescribe|diagnos(?:e|is))\b|\b\d+(?:\.\d+)?\s*(?:mg|mcg|milligrams?|tablets?)\b|\b(?:stop|discontinue|replace|increase|reduce|start|take)\b.{0,45}\b(?:medication|medicine|drug|dose)\b/i;
const forbidden=s=>FORBIDDEN_RE.test(s);
const TITLE_EFFECT_RE=/\b(?:works? better|proven effective|guidelines? (?:say|recommend)|guidance says)\b|kya (?:sach mein )?kaam karta hai/i;
export function scriptPacket(record,origin,safety){
 const r=record?.report,h=r?.agent06_handoff;
 if(record?.strategy_status!=='READY_FOR_AGENT06'||r?.strategy_status!=='READY_FOR_AGENT06'||r?.approval_scope!=='RESEARCH_ONLY'||r?.clinical_approval!==false||r?.publishing_allowed!==false||!h||h.mode!=='SCRIPT_WRITING_RESEARCH_INPUT'||h.clinical_approval!==false||h.publishing_allowed!==false)throw Error('Ready research-only Agent05 brief required');
 if(JSON.stringify(h.strategy)!==JSON.stringify(r.strategy)||JSON.stringify(h.languages)!==JSON.stringify(r.languages)||JSON.stringify(h.safety_boundaries)!==JSON.stringify(r.safety_boundaries))throw Error('Agent05 brief snapshot mismatch');
 if(origin?.status!=='COMPLETED'||origin?.agent_code!=='AGENT_05'||origin?.output?.strategy_report_id!==record.id||r?.provenance?.execution_id!==record.execution_id)throw Error('Agent05 execution provenance mismatch');
 if(!['READY_FOR_AGENT05','READY_FOR_AGENT05_WITH_EXCLUSIONS'].includes(safety?.safety_status)||safety?.report?.clinical_approval!==false||safety?.report?.publishing_allowed!==false||!safety.report?.agent05_handoff)throw Error('Agent04 safety handoff required');
 const pass=new Map((safety.report.claim_decisions||[]).filter(x=>x.decision==='PASS').map(x=>[x.finding_id,x]));
 const excluded=(safety.report.claim_decisions||[]).filter(x=>x.decision!=='PASS').map(x=>x.finding_id);
 if(!Array.isArray(h.strategy?.sections)||h.strategy.sections.length<3||h.strategy.sections.length>8||!h.languages?.hinglish||!h.languages?.english)throw Error('Complete bilingual section brief required');
 const seen=new Set();const sections=h.strategy.sections.map(section=>{
  if(!section.section_id||seen.has(section.section_id)||!Array.isArray(section.finding_ids)||!section.finding_ids.length)throw Error('Invalid brief section');seen.add(section.section_id);
  const facts=section.finding_ids.map(id=>{const safe=pass.get(id),brief=section.approved_evidence?.find(e=>e.finding_id===id);if(!safe||!brief||safe.statement!==brief.statement||JSON.stringify(safe.source_ids)!==JSON.stringify(brief.source_ids))throw Error('Brief references excluded or mismatched finding');return {finding_id:id,statement:safe.statement,source_ids:safe.source_ids,claim_ids:safe.claim_ids,populations:safe.applicable_populations||[],limitations:safe.limitations||[],domain:safe.domain};});
  return {section_id:section.section_id,heading:section.heading,purpose:section.purpose,visual_direction:section.visual_direction,engagement:section.engagement,findings:facts};
 });
 return {context:h.context||{},languages:h.languages,sections,safety_boundaries:{...h.safety_boundaries,excluded_finding_ids:excluded},sources:h.sources||[]};
}
// Name phrases such as "Type 2" in the topic are condition names, not numeric facts, so they are removed before the number check.
const topicNamePhrases=topic=>[...new Set(String(topic||'').match(/[A-Za-z]+[\s-]*\d+(?:\.\d+)?/g)||[])].map(p=>new RegExp('\\b'+p.replace(/[\s-]+/g,'[\\s-]*').replace(/\./g,'\\.')+'\\b','gi'));
let activeTopicPhrases=[];
function unit(text,path,ids,allowed,facts){
 if(!nonempty(text,1200)||!Array.isArray(ids)||!ids.length||ids.some(id=>!allowed.has(id)))throw Error('Every spoken/on-screen line needs approved mapped finding IDs: '+path+'; allowed='+JSON.stringify([...allowed])+'; received='+JSON.stringify(ids));
 if(forbidden(text))throw Error('Unsafe prescribing, dosage or cure language in '+path+' (matched "'+String(text).match(FORBIDDEN_RE)[0]+'"). Rewrite that line without cure, guarantee, miracle, diagnose/diagnosis, prescribe, dose amounts or take/start/stop/increase/reduce near medicine, drug or dose, in English and Hinglish alike.');if((text.match(/A03_[a-z_]+_\d+/gi)||[]).some(id=>!ids.includes(id)))throw Error('Excluded or unknown finding reference in '+path);
 const allowedNums=facts.filter(f=>ids.includes(f.finding_id)).map(f=>f.statement).join(' ').match(/\d+(?:\.\d+)?/g)||[];
 const numberText=activeTopicPhrases.reduce((t,re)=>t.replace(re,' '),String(text));
 const unapproved=[...new Set((numberText.match(/\d+(?:\.\d+)?/g)||[]).filter(n=>!allowedNums.includes(n)))];
 if(unapproved.length)throw Error('Unapproved number in '+path+': '+unapproved.join(', ')+' is not in its mapped findings '+JSON.stringify([...new Set(ids)])+' (numbers allowed there: '+([...new Set(allowedNums)].join(', ')||'none')+'). Rewrite this line without that number or its spelled-out equivalent, including counting phrases such as steps, minutes or tips.');
 return {path,text,finding_ids:[...new Set(ids)]};
}
export function validateScript(raw,packet){
 if(!raw?.languages?.hinglish||!raw?.languages?.english)throw Error('Both language scripts required');
 const allFacts=[...new Map(packet.sections.flatMap(s=>s.findings).map(f=>[f.finding_id,f])).values()],allIds=new Set(allFacts.map(f=>f.finding_id));
 const scripts={},auditable=[];activeTopicPhrases=topicNamePhrases(packet.context?.topic);
 // English is the factual master, so it is validated first: a Hinglish-only failure then guarantees the English draft passed every deterministic rule.
 for(const lang of ['english','hinglish']){
  const l=raw.languages[lang];if(!nonempty(l.title,180)||!Array.isArray(l.sections)||l.sections.length!==packet.sections.length||!l.opening||!l.closing)throw Error('Incomplete '+lang+' script');
  const effect=l.title.match(TITLE_EFFECT_RE);if(effect)throw Error('Unsupported effect or current-guideline framing in '+lang+' title (matched "'+effect[0]+'" in "'+l.title+'"); rewrite the title as a neutral question about what the research looked at, without claiming what works or what guidelines say');const title=unit(l.title,lang+'.title',l.opening.finding_ids,allIds,allFacts);auditable.push({...title,kind:'title'});
  const opening=unit(l.opening.text,lang+'.opening',l.opening.finding_ids,allIds,allFacts);auditable.push({...opening,kind:'narration'});
  const closing=unit(l.closing.text,lang+'.closing',l.closing.finding_ids,allIds,allFacts);auditable.push({...closing,kind:'narration'});
  const seen=new Set();const sections=l.sections.map((s,i)=>{
   const brief=packet.sections.find(b=>b.section_id===s.section_id);if(!brief||seen.has(s.section_id))throw Error('Unknown/duplicate script section');seen.add(s.section_id);
   const sectionProblems=[!Array.isArray(s.lines)||s.lines.length<2||s.lines.length>8?'lines must be an array of 2 to 8 narration lines (received '+(Array.isArray(s.lines)?s.lines.length:'none')+')':null,!Array.isArray(s.onscreen)||s.onscreen.length>4?'onscreen must be an array of at most 4 items (received '+(Array.isArray(s.onscreen)?s.onscreen.length:'none')+')':null,!nonempty(s.visual_cue,500)?'visual_cue must be non-empty text of at most 500 characters (received '+String(s.visual_cue??'').length+')':null,!nonempty(s.voice_direction,300)?'voice_direction must be non-empty text of at most 300 characters (received '+String(s.voice_direction??'').length+')':null].filter(Boolean);
   if(sectionProblems.length)throw Error('Invalid script section content in '+lang+'.sections.'+s.section_id+': '+sectionProblems.join('; '));
   const allowed=new Set(brief.findings.map(f=>f.finding_id));
   const lines=s.lines.map((x,j)=>unit(x.text,lang+'.sections.'+s.section_id+'.lines.'+j,x.finding_ids,allowed,brief.findings));
   const onscreen=s.onscreen.map((x,j)=>unit(x.text,lang+'.sections.'+s.section_id+'.onscreen.'+j,x.finding_ids,allowed,brief.findings));
   if(forbidden(s.visual_cue)||forbidden(s.voice_direction)||/\b(?:vegetables|legumes|whole grains|healthy fats)\b/i.test(s.visual_cue)&&!brief.findings.some(f=>/\b(?:vegetables|legumes|whole grains|healthy fats)\b/i.test(f.statement)))throw Error('Unapproved visual or voice direction');
   if([s.visual_cue,s.voice_direction].some(text=>(text.match(/A03_[a-z_]+_\d+/gi)||[]).some(id=>!allowed.has(id))))throw Error('Excluded or unknown visual finding reference');const controls=[{path:lang+'.sections.'+s.section_id+'.visual_cue',text:s.visual_cue,finding_ids:brief.findings.map(f=>f.finding_id),kind:'visual'}, {path:lang+'.sections.'+s.section_id+'.voice_direction',text:s.voice_direction,finding_ids:brief.findings.map(f=>f.finding_id),kind:'voice'}];
   const section_context=[...lines,...onscreen].map(x=>({text:x.text,finding_ids:x.finding_ids}));auditable.push(...lines.map(x=>({...x,kind:'narration',section_context})),...onscreen.map(x=>({...x,kind:'onscreen',section_context})),...controls.map(x=>({...x,section_context})));
   const used=[...new Set([...lines,...onscreen].flatMap(x=>x.finding_ids))],facts=brief.findings.filter(f=>used.includes(f.finding_id));
   return {section_id:s.section_id,heading:brief.heading,lines,onscreen,visual_cue:s.visual_cue,voice_direction:s.voice_direction,approved_evidence:facts,source_ids:[...new Set(facts.flatMap(f=>f.source_ids))]};
  });
  const words=[l.opening.text,...sections.flatMap(s=>s.lines.map(x=>x.text)),l.closing.text].join(' ').trim().split(/\s+/).length;
  const referenced=new Set([...opening.finding_ids,...closing.finding_ids,...sections.flatMap(s=>[...s.lines,...s.onscreen].flatMap(x=>x.finding_ids))]);scripts[lang]={language:lang,title:l.title,opening,sections,closing,approved_evidence:allFacts.filter(f=>referenced.has(f.finding_id)),word_count:words,estimated_duration_seconds:Math.ceil(words/130*60),duration_note:'Estimate at 130 spoken words per minute; actual narration and edit may differ.'};
 }
 for(const en of scripts.english.sections){const hi=scripts.hinglish.sections.find(s=>s.section_id===en.section_id);const ids=x=>[...new Set([...x.lines,...x.onscreen].flatMap(v=>v.finding_ids))].sort().join('|');if(ids(en)!==ids(hi))throw Error('Language evidence mapping mismatch in '+en.section_id);}
 const parity=[{path:'title',hinglish:scripts.hinglish.title,english:scripts.english.title},{path:'opening',hinglish:scripts.hinglish.opening.text,english:scripts.english.opening.text},...packet.sections.map(s=>({path:s.section_id,hinglish:scripts.hinglish.sections.find(x=>x.section_id===s.section_id).lines.map(x=>x.text).join(' '),english:scripts.english.sections.find(x=>x.section_id===s.section_id).lines.map(x=>x.text).join(' '),hinglish_onscreen:scripts.hinglish.sections.find(x=>x.section_id===s.section_id).onscreen.map(x=>x.text).join(' '),english_onscreen:scripts.english.sections.find(x=>x.section_id===s.section_id).onscreen.map(x=>x.text).join(' ')})),{path:'closing',hinglish:scripts.hinglish.closing.text,english:scripts.english.closing.text}];
 return {scripts,auditable,parity,allFacts};
}
export function assessScript(checked,audit,parityAudit,packet){
 const verify=(items,expected,label)=>{if(!Array.isArray(items)||items.length!==expected.length)throw Error('Complete '+label+' audit required');const seen=new Set();for(const x of items){if(!expected.some(e=>e.path===x.path)||seen.has(x.path)||!['PASS','REVISE'].includes(x.verdict)||!nonempty(x.reason,600))throw Error('Invalid '+label+' audit item at '+String(x?.path)+': needs a known unique path, verdict PASS or REVISE and a reason of 1-600 characters');seen.add(x.path);}};
 verify(audit?.checks,checked.auditable,'script');verify(parityAudit?.checks,checked.parity,'language parity');
 const failed=[...audit.checks,...parityAudit.checks].filter(x=>x.verdict!=='PASS'),ready=!failed.length;
 const result={policy_version:POLICY_VERSION,script_status:ready?'READY_FOR_AGENT07':'REVISION_REQUIRED',approval_scope:'RESEARCH_ONLY',clinical_approval:false,publishing_allowed:false,scripts:checked.scripts,quality:{script_fields:checked.auditable.length,audited_fields:audit.checks.length,supported_fields:audit.checks.filter(x=>x.verdict==='PASS').length,parity_sections:checked.parity.length,parity_passed:parityAudit.checks.filter(x=>x.verdict==='PASS').length,failed_checks:failed.length},script_audit:audit.checks,parity_audit:parityAudit.checks,safety_boundaries:packet.safety_boundaries,sources:packet.sources};
 return {...result,agent07_handoff:ready?{mode:'VISUAL_DIRECTION_RESEARCH_INPUT',scripts:result.scripts,safety_boundaries:result.safety_boundaries,sources:result.sources,clinical_approval:false,publishing_allowed:false}:null};
}

// Packaging (v2): YouTube title options, thumbnail text and Short-ready moments for a script that is already
// READY_FOR_AGENT07. Best effort: every item must pass the same deterministic rules as script text and then the
// independent audit; items that fail are dropped (recorded in "dropped") and never block the script handoff.
export const PACKAGING={title_max:70,thumbnail_max_words:5,options:3,shorts_min:2,shorts_max:4,short_min_words:40,short_max_words:170};
export function packagingInput(checked,packet){
 const lang=l=>({title:checked.scripts[l].title,opening:checked.scripts[l].opening.text,sections:checked.scripts[l].sections.map(s=>({section_id:s.section_id,lines:s.lines.map(x=>x.text)}))});
 return {english_script:lang('english'),hinglish_script:lang('hinglish'),findings:packet.sections.flatMap(s=>s.findings.map(f=>({finding_id:f.finding_id,section_id:s.section_id,statement:f.statement}))),limits:PACKAGING};
}
export function validatePackaging(raw,checked,packet){
 activeTopicPhrases=topicNamePhrases(packet.context?.topic);
 const allFacts=checked.allFacts,allIds=new Set(allFacts.map(f=>f.finding_id)),dropped=[],auditable=[];
 const keep=(text,path,ids,allowed,facts,{maxChars,maxWords}={})=>{
  try{
   if(typeof text!=='string'||(maxChars&&text.length>maxChars)||(maxWords&&text.trim().split(/\s+/).length>maxWords))throw Error('too long or not text');
   const effect=text.match(TITLE_EFFECT_RE);if(effect)throw Error('unsupported effect or guideline framing ("'+effect[0]+'")');
   const u=unit(text,path,ids,allowed,facts);auditable.push({...u,kind:'title'});return {text:u.text,finding_ids:u.finding_ids};
  }catch(e){dropped.push({path,reason:String(e.message||e).slice(0,300)});return null;}
 };
 const out={english:{title_options:[],thumbnail_text:[]},hinglish:{title_options:[],thumbnail_text:[]},shorts:[]};
 for(const l of ['english','hinglish']){
  const src=raw?.[l]||{};
  (Array.isArray(src.title_options)?src.title_options:[]).slice(0,PACKAGING.options).forEach((t,i)=>{const k=keep(t?.text,'packaging.'+l+'.title_options.'+i,t?.finding_ids,allIds,allFacts,{maxChars:PACKAGING.title_max});if(k)out[l].title_options.push({...k,path:'packaging.'+l+'.title_options.'+i});});
  (Array.isArray(src.thumbnail_text)?src.thumbnail_text:[]).slice(0,PACKAGING.options).forEach((t,i)=>{const k=keep(t?.text,'packaging.'+l+'.thumbnail_text.'+i,t?.finding_ids,allIds,allFacts,{maxWords:PACKAGING.thumbnail_max_words,maxChars:40});if(k)out[l].thumbnail_text.push({...k,path:'packaging.'+l+'.thumbnail_text.'+i});});
 }
 const used=[];
 (Array.isArray(raw?.shorts)?raw.shorts:[]).slice(0,PACKAGING.shorts_max).forEach((x,i)=>{
  const path='packaging.shorts.'+i,en=checked.scripts.english.sections.find(s=>s.section_id===x?.section_id),brief=packet.sections.find(s=>s.section_id===x?.section_id);
  const a=x?.from_line,b=x?.to_line;
  if(!en||!brief||!Number.isInteger(a)||!Number.isInteger(b)||a<0||b<a||b>=en.lines.length){dropped.push({path,reason:'unknown section or line range'});return;}
  if(used.some(u=>u.section_id===x.section_id&&!(b<u.from_line||a>u.to_line))){dropped.push({path,reason:'overlaps another short'});return;}
  const words=en.lines.slice(a,b+1).map(y=>y.text).join(' ').split(/\s+/).length;
  if(words<PACKAGING.short_min_words||words>PACKAGING.short_max_words){dropped.push({path,reason:'short must be '+PACKAGING.short_min_words+'-'+PACKAGING.short_max_words+' English words (got '+words+')'});return;}
  const allowed=new Set(brief.findings.map(f=>f.finding_id));
  const et=keep(x.english_title?.text,path+'.english_title',x.english_title?.finding_ids,allowed,brief.findings,{maxChars:PACKAGING.title_max});
  const ht=keep(x.hinglish_title?.text,path+'.hinglish_title',x.hinglish_title?.finding_ids,allowed,brief.findings,{maxChars:PACKAGING.title_max});
  if(!et||!ht){dropped.push({path,reason:'short needs a valid title in both languages'});auditable.splice(0,auditable.length,...auditable.filter(f=>!f.path.startsWith(path+'.')));return;}
  used.push({section_id:x.section_id,from_line:a,to_line:b});
  out.shorts.push({section_id:x.section_id,from_line:a,to_line:b,english_words:words,english_title:{...et,path:path+'.english_title'},hinglish_title:{...ht,path:path+'.hinglish_title'}});
 });
 return {packaging:out,auditable,dropped};
}
// Applies the independent audit: only PASS items stay. Status READY needs 2+ titles and 1+ thumbnail text per
// language and 2+ shorts; anything less that still has items is PARTIAL.
export function finalizePackaging(checkedPackaging,checks){
 const pass=new Set((checks||[]).filter(c=>c.verdict==='PASS').map(c=>c.path)),dropped=[...checkedPackaging.dropped];
 const reason=p=>(checks||[]).find(c=>c.path===p)?.reason||'not audited';
 // Title and thumbnail positions are paired across languages (English is the factual master): a position stays only if both pass.
 const ok=x=>x&&pass.has(x.path);
 const filt=(list,other)=>list.filter(x=>{const twin=other.find(y=>y.path.split('.').pop()===x.path.split('.').pop());if(ok(x)&&ok(twin))return true;dropped.push({path:x.path,reason:ok(x)?'paired '+(twin?'item failed: '+reason(twin.path):'item missing in the other language'):'audit: '+reason(x.path)});return false;}).map(({path,...x})=>x);
 const p=checkedPackaging.packaging,out={english:{title_options:filt(p.english.title_options,p.hinglish.title_options),thumbnail_text:filt(p.english.thumbnail_text,p.hinglish.thumbnail_text)},hinglish:{title_options:filt(p.hinglish.title_options,p.english.title_options),thumbnail_text:filt(p.hinglish.thumbnail_text,p.english.thumbnail_text)},shorts:[]};
 for(const s of p.shorts){if(pass.has(s.english_title.path)&&pass.has(s.hinglish_title.path)){const {path:_a,...et}=s.english_title,{path:_b,...ht}=s.hinglish_title;out.shorts.push({...s,english_title:et,hinglish_title:ht});}else dropped.push({path:s.english_title.path.replace(/\.english_title$/,''),reason:'audit: '+[reason(s.english_title.path),reason(s.hinglish_title.path)].join(' / ')});}
 const full=['english','hinglish'].every(l=>out[l].title_options.length>=2&&out[l].thumbnail_text.length>=1)&&out.shorts.length>=PACKAGING.shorts_min;
 const any=['english','hinglish'].some(l=>out[l].title_options.length||out[l].thumbnail_text.length)||out.shorts.length;
 return {status:full?'READY':any?'PARTIAL':'NONE',...out,dropped,note:'Automated research-only packaging; a person chooses the final title and thumbnail.'};
}
