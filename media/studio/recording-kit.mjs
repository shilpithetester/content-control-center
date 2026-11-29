// Recording kit for the presenter's own voice: a teleprompter page with one card per scene.
//   node media/studio/recording-kit.mjs <plan.json> <recordings-folder>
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

export function teleprompterHtml(plan){
 validateScenePlan(plan);verifyPlanHash(plan);
 const total=plan.scenes.reduce((n,s)=>n+s.estimated_duration_ms,0);
 // Agent 06 packaging, when the plan has it: title and thumbnail options, and the lines each Short is cut from.
 const pk=plan.packaging,shorts=(pk?.shorts||[]).map((x,i)=>({...x,label:'Short '+(i+1)}));
 const list=items=>'<ul>'+items.map(t=>'<li>'+esc(t.text)+'</li>').join('')+'</ul>';
 const packaging=pk?'<section class="pack"><h2>Title options</h2>'+list(pk.title_options)+'<h2>Thumbnail text</h2>'+list(pk.thumbnail_text)
  +(shorts.length?'<p class="sub">'+shorts.length+' Short(s) are marked with ✂ below. They are cut from this same recording, so keep a steady pace through them.</p>':'')+'</section>':'';
 const lineHtml=(s,n,j)=>{
  const here=shorts.filter(x=>x.scene_id===s.scene_id);
  const starts=here.filter(x=>x.from_line===j).map(x=>'<p class="short">✂ '+esc(x.label)+' starts: '+esc(x.title.text)+'</p>').join('');
  const ends=here.filter(x=>x.to_line===j).map(x=>'<p class="short">✂ '+esc(x.label)+' ends</p>').join('');
  const inShort=here.some(x=>j>=x.from_line&&j<=x.to_line);
  return starts+'<p class="line'+(inShort?' in-short':'')+'">'+esc(n.text)+'</p>'+ends;
 };
 const cards=plan.scenes.map((s,i)=>`
<section class="card" id="${esc(s.scene_id)}">
 <header><span class="file">Save as <b>${esc(s.scene_id)}</b>.m4a</span><span class="meta">${i+1} of ${plan.scenes.length} · ${esc(s.kind.toLowerCase())} · about ${secs(s.estimated_duration_ms)}</span></header>
 ${s.voice_direction?`<p class="dir">${esc(s.voice_direction)}</p>`:''}
 ${s.narration.map((n,j)=>lineHtml(s,n,j)).join('\n ')}
</section>`).join('\n');
 return `<!doctype html>
<html lang="hi-Latn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(plan.title)} · teleprompter</title>
<style>
:root{--bg:#0f1418;--fg:#f4f1ea;--muted:#9aa5ad;--accent:#7fd1c4;--card:#172028}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:20px/1.5 system-ui,sans-serif}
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
.short{color:var(--accent);font-size:15px;font-weight:600;margin:0 0 .4em}.in-short{border-left:3px solid var(--accent);padding-left:12px}
button{font:inherit;font-size:16px;background:var(--card);color:var(--fg);border:1px solid #2c3a44;border-radius:8px;padding:6px 12px;cursor:pointer}
</style></head><body><main>
<div class="controls"><button onclick="z(-2)">A−</button><button onclick="z(2)">A+</button></div>
<h1>${esc(plan.title)}</h1>
<p class="sub">${plan.scenes.length} recordings · about ${secs(total)} in total · language: ${esc(plan.language)}</p>
<ul class="tips">${RECORDING_TIPS.map(t=>`<li>${esc(t)}</li>`).join('')}</ul>
${packaging}
${cards}
</main><script>
let size=0;function z(d){size+=d;document.querySelectorAll('.line').forEach(e=>e.style.fontSize=size?'calc(clamp(24px,3.4vw,34px) + '+size+'px)':'');}
</script></body></html>
`;
}

export function writeRecordingKit(plan,folder){
 mkdirSync(folder,{recursive:true});
 const file=join(folder,'teleprompter.html');
 writeFileSync(file,teleprompterHtml(plan));
 return {file,scenes:plan.scenes.map(s=>s.scene_id)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [planFile,folder]=process.argv.slice(2);
 if(!planFile||!folder){console.error('usage: node media/studio/recording-kit.mjs <plan.json> <recordings-folder>');process.exit(2);}
 try{const r=writeRecordingKit(JSON.parse(readFileSync(planFile,'utf8')),folder);console.log('Teleprompter: '+r.file+'\nRecord: '+r.scenes.map(s=>s+'.m4a').join(', '));}
 catch(e){console.error(e.message);process.exit(1);}
}
