// Timing helpers for media/studio: word timings from speech events, scene length, and even card slots.

export const DEFAULT_PAUSE_MS=600;
export const MAX_WORD_CHARS=80;

// The exact text the voice is asked to say: the scene's approved narration lines joined with spaces.
export const spokenText=scene=>scene.narration.map(n=>n.text.trim()).join(' ');

// Turns provider word events ({char_pos, audio_ms}) into caption words ({text, start_ms, end_ms}).
// Each event starts a span of the spoken text that runs to the next event, so the words joined back
// together are exactly the spoken text (punctuation included). A span holding several whitespace-separated
// tokens (the engine skipped an event) is split, with time shared out by token length.
export function wordsFromEvents(text,events,durationMs){
 if(!Number.isInteger(durationMs)||durationMs<0)throw Error('durationMs must be a non-negative integer');
 const list=(Array.isArray(events)?events:[])
  .filter(e=>Number.isInteger(e?.char_pos)&&e.char_pos>=0&&e.char_pos<text.length&&Number.isFinite(e?.audio_ms))
  .map(e=>({char_pos:e.char_pos,audio_ms:Math.max(0,Math.round(e.audio_ms))}))
  .sort((a,b)=>a.char_pos-b.char_pos||a.audio_ms-b.audio_ms);
 // One start per character position (engines repeat an event while reading out "0.8" etc.).
 const starts=[];
 for(const e of list){if(starts.length&&starts.at(-1).char_pos===e.char_pos)continue;starts.push({...e});}
 if(!starts.length)return [];
 starts[0].char_pos=0; // leading text belongs to the first word
 // Audio must not run backwards; a late event never moves an earlier word.
 for(let i=1;i<starts.length;i++)starts[i].audio_ms=Math.max(starts[i].audio_ms,starts[i-1].audio_ms);
 const last=starts.at(-1).audio_ms;
 if(last>durationMs+250)throw Error('Word event at '+last+' ms is past the end of the audio ('+durationMs+' ms): timings are not in audio milliseconds');
 const words=[];
 starts.forEach((s,i)=>{
  const endChar=i+1<starts.length?starts[i+1].char_pos:text.length;
  const t0=Math.min(s.audio_ms,durationMs),t1=i+1<starts.length?Math.min(starts[i+1].audio_ms,durationMs):durationMs;
  const tokens=text.slice(s.char_pos,endChar).split(/\s+/).filter(Boolean);
  if(!tokens.length)return;
  const total=tokens.reduce((n,t)=>n+t.length,0);let acc=0;
  tokens.forEach(tok=>{
   const a=t0+Math.floor((t1-t0)*acc/total);acc+=tok.length;
   const b=t0+Math.floor((t1-t0)*acc/total);
   for(let k=0;k<tok.length;k+=MAX_WORD_CHARS)words.push({text:tok.slice(k,k+MAX_WORD_CHARS),start_ms:a,end_ms:b});
  });
 });
 // End each word where the next one starts (the last one at the end of the audio).
 for(let i=0;i<words.length;i++)words[i].end_ms=Math.max(words[i].start_ms,i+1<words.length?words[i+1].start_ms:durationMs);
 return words;
}

// Scene length: the voice plus a short pause before the next scene.
export const sceneDurationMs=(voiceMs,pauseMs=DEFAULT_PAUSE_MS)=>voiceMs+Math.max(0,Math.round(pauseMs));

// Splits 0..totalMs into n back-to-back integer slots that cover it exactly.
export function evenSlots(n,totalMs){
 if(!Number.isInteger(n)||n<1)throw Error('n must be a positive integer');
 if(!Number.isInteger(totalMs)||totalMs<n)throw Error('totalMs must be an integer of at least n');
 return Array.from({length:n},(_,i)=>({start_ms:Math.round(i*totalMs/n),end_ms:Math.round((i+1)*totalMs/n)}));
}

const countWords=t=>String(t).trim().split(/\s+/).filter(Boolean).length;
export const wordsPerMinute=(text,ms)=>ms>0?Math.round(countWords(text)/(ms/60000)*10)/10:0;
