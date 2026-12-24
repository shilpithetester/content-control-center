// Caption cues from voice word timings, and SRT output. Pure functions, no dependencies.
// Cues only regroup the spoken words; they never add, drop or change a word.
// Hindi: lengths count visible characters (vowel signs take no extra width), "।" ends a sentence, and when every
// word carries `alt` (its Hinglish spelling) each cue also gets alt_text/alt_lines grouped exactly like the Hindi.

const join=ws=>ws.map(w=>w.text).join(' ');
export const visibleLength=t=>String(t).replace(/\p{M}/gu,'').length;
const SENTENCE_END=/[.!?।॥]["')\]]*$/,CLAUSE_END=/[,;:]["')\]]*$/;

// Splits text into at most maxLines lines of about maxLineChars, as balanced as possible.
export function wrapLines(text,maxLineChars=42,maxLines=2){
 const words=text.split(/\s+/).filter(Boolean);
 if(maxLines<2||visibleLength(text)<=maxLineChars)return [words.join(' ')];
 let best=null;
 for(let i=1;i<words.length;i++){
  const a=words.slice(0,i).join(' '),b=words.slice(i).join(' '),la=visibleLength(a),lb=visibleLength(b);
  const over=Math.max(0,la-maxLineChars)+Math.max(0,lb-maxLineChars);
  const score=over*1000+Math.abs(la-lb);
  if(!best||score<best.score)best={score,lines:[a,b],at:i};
 }
 return best?best.lines:[words.join(' ')];
}
// The same split, applied word for word to a parallel text (the Hinglish of a Hindi cue).
function wrapLike(text,alt,maxLineChars,maxLines){
 const lines=wrapLines(text,maxLineChars,maxLines);if(lines.length<2)return [alt];
 const n=lines[0].split(/\s+/).filter(Boolean).length,ws=alt.split(/\s+/).filter(Boolean);
 return [ws.slice(0,n).join(' '),ws.slice(n).join(' ')];
}

// Groups words into short, readable cues: at most maxLines lines of maxLineChars, at most maxDurationMs long,
// breaking at sentence ends, at longer pauses, and preferably after commas once a cue is half full.
export function buildCues(words,{maxLineChars=42,maxLines=2,maxDurationMs=6000,gapMs=700,minDurationMs=1000,lingerMs=300,sceneEndMs=Infinity}={}){
 const cap=maxLineChars*maxLines,groups=[];let cur=[];
 const list=words.filter(w=>w&&String(w.text||'').trim());
 const withAlt=list.length>0&&list.every(w=>typeof w.alt==='string'&&w.alt.trim());
 for(const w of list){
  if(cur.length){
   const prev=cur.at(-1),text=join(cur),next=text+' '+w.text;
   const brk=visibleLength(next)>cap||w.end_ms-cur[0].start_ms>maxDurationMs||w.start_ms-prev.end_ms>gapMs||SENTENCE_END.test(prev.text)||(CLAUSE_END.test(prev.text)&&visibleLength(text)>=cap/2);
   if(brk){groups.push(cur);cur=[];}
  }
  cur.push(w);
 }
 if(cur.length)groups.push(cur);
 const cues=groups.map(g=>({start_ms:g[0].start_ms,end_ms:g.at(-1).end_ms,text:join(g),...(withAlt?{alt_text:g.map(w=>w.alt).join(' ')}:{})}));
 cues.forEach((c,i)=>{
  const limit=Math.min(i+1<cues.length?cues[i+1].start_ms:Infinity,sceneEndMs);
  c.end_ms=Math.min(limit,Math.max(c.end_ms+lingerMs,c.start_ms+minDurationMs));
  if(c.end_ms<=c.start_ms)c.end_ms=c.start_ms+1;
  c.lines=wrapLines(c.text,maxLineChars,maxLines);
  if(withAlt)c.alt_lines=wrapLike(c.text,c.alt_text,maxLineChars,maxLines);
 });
 return cues;
}

export function srtTime(ms){
 ms=Math.max(0,Math.round(ms));
 const p=(n,l=2)=>String(n).padStart(l,'0');
 return p(Math.floor(ms/3600000))+':'+p(Math.floor(ms/60000)%60)+':'+p(Math.floor(ms/1000)%60)+','+p(ms%1000,3);
}
export const toSrt=cues=>cues.map((c,i)=>(i+1)+'\n'+srtTime(c.start_ms)+' --> '+srtTime(c.end_ms)+'\n'+c.lines.join('\n')+'\n').join('\n');
// The Hinglish track of a Hindi video: same cue times, alt lines.
export const toAltSrt=cues=>{if(!cues.every(c=>Array.isArray(c.alt_lines)))throw Error('cues have no Hinglish text');return toSrt(cues.map(c=>({...c,lines:c.alt_lines})));};
