// Recording kit for the presenter's own voice: a teleprompter page with one card per scene.
//   node media/studio/recording-kit.mjs <plan.json> <recordings-folder> [--reference <other-language-plan.json>]
// With --reference (for example the English plan of the same script), each line also shows its matching line in that
// language as a reading aid, and script-bilingual.txt is written next to the teleprompter. Only the main plan's text is
// recorded and captioned.
// Writes <folder>/teleprompter.html. Record each scene as its own file named <scene_id> (for example S1.m4a),
// save them all in that folder, then run build-assets.mjs with --recordings <folder> --speaker "<name>".
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyPlanHash, validateScenePlan} from '../contracts/scene-plan.mjs';

const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const secs=ms=>{const s=Math.round(ms/1000);return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');};

export const RECORDING_TIPS=[
 'Quiet room with soft furnishings; phone about 20 cm from your mouth, slightly to the side; aeroplane mode on.',
 'One file per scene, named exactly as shown on its card (for example S1.m4a). Any phone voice-recorder format works.',
 'Read the lines exactly as written: no added facts, numbers or advice. If you stumble, record that scene again.',
 'Leave a short breath (about half a second) between lines: the captions are timed from those pauses.',
 'Talk to one person, a little slower than normal conversation. Smile on the first line; it can be heard.',
];

// HTML language tags: Hindi is Devanagari ("hi"), Hinglish is Hindi in Roman letters ("hi-Latn").
export const LANG_TAGS={english:'en',hinglish:'hi-Latn',hindi:'hi'};
const tag=l=>LANG_TAGS[l]||'und';
export const HINDI_TIPS=['Words in Roman letters (BP, sodium, review...) are said in English, the way you normally would.','The Hinglish button shows each line in Roman letters too, if that is quicker to read; say exactly the same words.'];

// The reference plan must come from the same script: same scenes, same number of lines in each.
export function checkReference(plan,ref){
 validateScenePlan(ref);verifyPlanHash(ref);
 if(ref.script_dossier_id!==plan.script_dossier_id)throw new Error('reference plan is from a different script');
 if(ref.scenes.length!==plan.scenes.length||ref.scenes.some((s,i)=>s.scene_id!==plan.scenes[i].scene_id||s.narration.length!==plan.scenes[i].narration.length))throw new Error('reference plan scenes or line counts do not match');
 return ref;
}

export function teleprompterHtml(plan,{reference}={}){
 validateScenePlan(plan);verifyPlanHash(plan);
 const ref=reference?checkReference(plan,reference):null,refLang=ref?esc(ref.language):'';
 const hasLatn=plan.scenes.some(s=>s.narration.some(n=>typeof n.text_latn==='string'));
 const tips=[...RECORDING_TIPS,...(plan.language==='hindi'?HINDI_TIPS:[])];
 const total=plan.scenes.reduce((n,s)=>n+s.estimated_duration_ms,0);
 // Agent 06 packaging, when the plan has it: title and thumbnail options, and the lines each Short is cut from.
 const pk=plan.packaging,shorts=(pk?.shorts||[]).map((x,i)=>({...x,label:'Short '+(i+1)}));
 const rpk=ref?.packaging;
 const list=(items,other)=>'<ul>'+items.map((t,i)=>'<li>'+esc(t.text)+(other?.[i]?'<span class="ref">'+esc(other[i].text)+'</span>':'')+'</li>').join('')+'</ul>';
 const packaging=pk?'<section class="pack"><h2>Title options</h2>'+list(pk.title_options,rpk?.title_options)+'<h2>Thumbnail text</h2>'+list(pk.thumbnail_text,rpk?.thumbnail_text)
  +(shorts.length?'<p class="sub">'+shorts.length+' Short(s) are marked with ✂ below. They are cut from this same recording, so keep a steady pace through them.</p>':'')+'</section>':'';
 const lineHtml=(s,n,j,i)=>{
  const here=shorts.filter(x=>x.scene_id===s.scene_id);
  const starts=here.filter(x=>x.from_line===j).map(x=>'<p class="short">✂ '+esc(x.label)+' starts: '+esc(x.title.text)+'</p>').join('');
  const ends=here.filter(x=>x.to_line===j).map(x=>'<p class="short">✂ '+esc(x.label)+' ends</p>').join('');
  const inShort=here.some(x=>j>=x.from_line&&j<=x.to_line);
  const refLine=ref?'<p class="ref'+(inShort?' in-short':'')+'" lang="'+tag(ref.language)+'">'+esc(ref.scenes[i].narration[j].text)+'</p>':'';
  const latnLine=typeof n.text_latn==='string'?'<p class="latn'+(inShort?' in-short':'')+'" lang="hi-Latn">'+esc(n.text_latn)+'</p>':'';
  return starts+'<p class="line'+(inShort?' in-short':'')+(ref||latnLine?' paired':'')+'">'+esc(n.text)+'</p>'+latnLine+refLine+ends;
 };
 const cards=plan.scenes.map((s,i)=>`
<section class="card" id="${esc(s.scene_id)}">
 <header><span class="file">Save as <b>${esc(s.scene_id)}</b>.m4a</span><span class="meta">${i+1} of ${plan.scenes.length} · ${esc(s.kind.toLowerCase())} · about ${secs(s.estimated_duration_ms)}</span></header>
 ${s.voice_direction?`<p class="dir">${esc(s.voice_direction)}</p>`:''}
 ${s.narration.map((n,j)=>lineHtml(s,n,j,i)).join('\n ')}
</section>`).join('\n');
 return `<!doctype html>
<html lang="${tag(plan.language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(plan.title)} · teleprompter</title>
<style>
:root{--bg:#0f1418;--fg:#f4f1ea;--muted:#9aa5ad;--accent:#7fd1c4;--card:#172028}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:20px/1.5 system-ui,"Nirmala UI","Noto Sans Devanagari","Mangal",sans-serif}
html[lang="hi"] .line{line-height:1.7}p.latn{display:none;color:#c9d3d9;font-size:19px;line-height:1.4;margin:0 0 .5em}body.show-latn p.latn{display:block}
main{max-width:900px;margin:0 auto;padding:24px 16px 50vh}
h1{font-size:28px;line-height:1.25;margin:0 0 4px}.sub{color:var(--muted);margin:0 0 20px}
ul.tips{color:var(--muted);font-size:17px;padding-left:20px;margin:0 0 28px}
.card{background:var(--card);border-radius:12px;padding:20px 22px;margin:0 0 22px;border-left:5px solid var(--accent)}
.card header{display:flex;flex-wrap:wrap;gap:6px 18px;justify-content:space-between;align-items:baseline;margin-bottom:10px}
.file{font-size:19px}.file b{color:var(--accent);font-size:24px}.meta{color:var(--muted);font-size:15px}
.dir{color:var(--muted);font-style:italic;font-size:16px;margin:0 0 10px}
.line{font-size:clamp(24px,3.4vw,34px);line-height:1.45;margin:0 0 .7em}
.line::after{content:" ·";color:var(--accent)}
.controls{position:sticky;top:0;background:var(--bg);padding:10px 0;display:flex;gap:10px;z-index:1}
.pack{background:var(--card);border-radius:12px;padding:14px 22px;margin:0 0 22px}.pack h2{font-size:15px;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin:10px 0 4px}.pack ul{margin:0 0 6px;padding-left:20px}
.line.paired{margin-bottom:.15em}p.ref{color:var(--muted);font-size:17px;line-height:1.4;margin:0 0 1.1em}li .ref{display:block;color:var(--muted);font-size:15px}
.short{color:var(--accent);font-size:15px;font-weight:600;margin:0 0 .4em}.in-short{border-left:3px solid var(--accent);padding-left:12px}
button{font:inherit;font-size:16px;background:var(--card);color:var(--fg);border:1px solid #2c3a44;border-radius:8px;padding:6px 12px;cursor:pointer}
</style></head><body><main>
<div class="controls"><button onclick="z(-2)">A−</button><button onclick="z(2)">A+</button>${hasLatn?'<button onclick="document.body.classList.toggle(\'show-latn\')">Hinglish</button>':''}</div>
<h1>${esc(plan.title)}</h1>
<p class="sub">${plan.scenes.length} recordings · about ${secs(total)} in total · language: ${esc(plan.language)}</p>
${ref?`<p class="sub">Grey text under each line is the ${refLang} version, for meaning only. Read the large ${esc(plan.language)} line. If you want to say something differently, get the script changed first so the captions match.</p>`:''}
<ul class="tips">${tips.map(t=>`<li>${esc(t)}</li>`).join('')}</ul>
${packaging}
${cards}
</main><script>
let size=0;function z(d){size+=d;document.querySelectorAll('.line').forEach(e=>e.style.fontSize=size?'calc(clamp(24px,3.4vw,34px) + '+size+'px)':'');}
</script></body></html>
`;
}

// Plain-text side-by-side script, one numbered line per row, for reading or marking up changes.
export function bilingualText(plan,ref){
 checkReference(plan,ref);
 const out=[plan.title,ref.title,''];
 plan.scenes.forEach((s,i)=>{
  out.push('=== '+s.scene_id+' ('+s.kind.toLowerCase()+') ===');
  s.narration.forEach((n,j)=>out.push(s.scene_id+'.'+(j+1)+'  '+plan.language.toUpperCase()+': '+n.text,...(typeof n.text_latn==='string'?['      HINGLISH: '+n.text_latn]:[]),'      '+ref.language.toUpperCase()+': '+ref.scenes[i].narration[j].text,''));
 });
 return out.join('\n');
}

export function writeRecordingKit(plan,folder,{reference}={}){
 mkdirSync(folder,{recursive:true});
 const file=join(folder,'teleprompter.html');
 writeFileSync(file,teleprompterHtml(plan,{reference}));
 const text=reference?join(folder,'script-bilingual.txt'):null;
 if(text)writeFileSync(text,bilingualText(plan,reference));
 return {file,text,scenes:plan.scenes.map(s=>s.scene_id)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2),k=args.indexOf('--reference'),refFile=k>=0?args.splice(k,2)[1]:null;
 const [planFile,folder]=args;
 if(!planFile||!folder||(k>=0&&!refFile)){console.error('usage: node media/studio/recording-kit.mjs <plan.json> <recordings-folder> [--reference <other-language-plan.json>]');process.exit(2);}
 try{
  const read=f=>JSON.parse(readFileSync(f,'utf8'));
  const r=writeRecordingKit(read(planFile),folder,{reference:refFile?read(refFile):undefined});
  console.log('Teleprompter: '+r.file+(r.text?'\nSide-by-side script: '+r.text:'')+'\nRecord: '+r.scenes.map(s=>s+'.m4a').join(', '));
 }
 catch(e){console.error(e.message);process.exit(1);}
}
