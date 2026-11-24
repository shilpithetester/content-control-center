// Caption cues from voice word timings, and SRT output. Pure functions, no dependencies.
// Cues only regroup the spoken words; they never add, drop or change a word.

const join=ws=>ws.map(w=>w.text).join(' ');

// Splits text into at most maxLines lines of about maxLineChars, as balanced as possible.
export function wrapLines(text,maxLineChars=42,maxLines=2){
 const words=text.split(/\s+/).filter(Boolean);
 if(maxLines<2||text.length<=maxLineChars)return [words.join(' ')];
 let best=null;
 for(let i=1;i<words.length;i++){
  const a=words.slice(0,i).join(' '),b=words.slice(i).join(' ');
  const over=Math.max(0,a.length-maxLineChars)+Math.max(0,b.length-maxLineChars);
  const score=over*1000+Math.abs(a.length-b.length);
  if(!best||score<best.score)best={score,lines:[a,b]};
 }
 return best?best.lines:[words.join(' ')];
}

// Groups words into short, readable cues: at most maxLines lines of maxLineChars, at most maxDurationMs long,
// breaking at sentence ends, at longer pauses, and preferably after commas once a cue is half full.
export function buildCues(words,{maxLineChars=42,maxLines=2,maxDurationMs=6000,gapMs=700,minDurationMs=1000,lingerMs=300,sceneEndMs=Infinity}={}){
 const cap=maxLineChars*maxLines,groups=[];let cur=[];
 for(const w of words){
  if(!w||!String(w.text||'').trim())continue;
  if(cur.length){
   const prev=cur.at(-1),text=join(cur),next=text+' '+w.text;
   const brk=next.length>cap||w.end_ms-cur[0].start_ms>maxDurationMs||w.start_ms-prev.end_ms>gapMs||/[.!?]["')\]]*$/.test(prev.text)||(/[,;:]["')\]]*$/.test(prev.text)&&text.length>=cap/2);
   if(brk){groups.push(cur);cur=[];}
  }
  cur.push(w);
 }
 if(cur.length)groups.push(cur);
 const cues=groups.map(g=>({start_ms:g[0].start_ms,end_ms:g.at(-1).end_ms,text:join(g)}));
 cues.forEach((c,i)=>{
  const limit=Math.min(i+1<cues.length?cues[i+1].start_ms:Infinity,sceneEndMs);
  c.end_ms=Math.min(limit,Math.max(c.end_ms+lingerMs,c.start_ms+minDurationMs));
  if(c.end_ms<=c.start_ms)c.end_ms=c.start_ms+1;
  c.lines=wrapLines(c.text,maxLineChars,maxLines);
 });
 return cues;
}

export function srtTime(ms){
 ms=Math.max(0,Math.round(ms));
 const p=(n,l=2)=>String(n).padStart(l,'0');
 return p(Math.floor(ms/3600000))+':'+p(Math.floor(ms/60000)%60)+':'+p(Math.floor(ms/1000)%60)+','+p(ms%1000,3);
}
export const toSrt=cues=>cues.map((c,i)=>(i+1)+'\n'+srtTime(c.start_ms)+' --> '+srtTime(c.end_ms)+'\n'+c.lines.join('\n')+'\n').join('\n');
