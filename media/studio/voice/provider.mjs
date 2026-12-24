// Voice provider interface for media/studio. A provider is a plain object:
//
//   {
//     id: 'windows-speech',                       // recorded as voice.provider in the manifest
//     async listVoices() -> [{name, culture, gender}]
//     async synthesize(items, {voice, rate}) -> [{id, events:[{char_pos, char_len, audio_ms}]}]
//        items: [{id, text, out}]  — speak `text` exactly, write a PCM WAV to the absolute path `out`.
//        events: one per spoken word, char_pos into `text`, audio_ms from the start of that WAV
//        (empty if the provider gives no word timings).
//   }
//
// buildAssets measures each WAV itself, so providers never report durations. Later providers
// (ElevenLabs, Azure) only need to implement these two methods.

export const PREFERRED_CULTURES=['en-IN','en-GB','en-US'];

// Deterministic choice: an explicit name if given (must be installed), otherwise the first preferred
// culture that has a voice, alphabetical by name within it, then any English voice.
export function chooseVoice(voices,{voice,cultures=PREFERRED_CULTURES}={}){
 const usable=(voices||[]).filter(v=>v&&v.name&&v.enabled!==false);
 if(voice){
  const hit=usable.find(v=>v.name===voice);
  if(!hit)throw Error('Voice not installed: '+voice+' (installed: '+usable.map(v=>v.name).join(', ')+')');
  return hit;
 }
 const byName=(a,b)=>a.name<b.name?-1:a.name>b.name?1:0;
 for(const c of cultures){
  const m=usable.filter(v=>String(v.culture).toLowerCase()===c.toLowerCase()).sort(byName);
  if(m.length)return m[0];
 }
 const en=usable.filter(v=>/^en(-|$)/i.test(String(v.culture))).sort(byName);
 if(en.length)return en[0];
 throw Error('No English voice installed (installed: '+usable.map(v=>v.name+' '+v.culture).join(', ')+')');
}

export function assertProvider(p){
 if(!p||typeof p.id!=='string'||typeof p.listVoices!=='function'||typeof p.synthesize!=='function')throw Error('Voice provider needs id, listVoices() and synthesize()');
 return p;
}
