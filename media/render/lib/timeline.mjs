// Pure timing and layout data for the Remotion composition. No Remotion or Node imports here,
// so the unit tests run from the repo root without the render package installed.
import {buildCues} from './captions.mjs';

// Fixed on-screen strings the renderer itself may draw (everything else comes from the manifest overlays,
// the plan disclaimer or the plan source titles).
export const CORNER_LABEL='Educational — not medical advice';
export const SOURCES_LABEL='Sources';
// Hindi videos: the same two labels in Hindi (fixed text, reviewed once).
export const HINDI_LABELS={corner:'सिर्फ़ जानकारी के लिए — medical सलाह नहीं',sources:'Sources'};
export const labelsFor=language=>language==='hindi'?HINDI_LABELS:{corner:CORNER_LABEL,sources:SOURCES_LABEL};
export const FIXED_TEXT=[CORNER_LABEL,SOURCES_LABEL,HINDI_LABELS.corner];
export const FADE_MS=500;

export const msToFrame=(ms,fps)=>Math.round(ms*fps/1000);
export const frameToMs=(frame,fps)=>Math.round(frame*1000/fps);

// Absolute frame range of every scene. Boundaries are rounded from cumulative milliseconds, so rounding
// never accumulates: the total is always round(total_ms * fps / 1000).
export function sceneTimeline(manifest,fps){
 let ms=0;
 return manifest.scenes.map(s=>{
  const startMs=ms;ms+=s.duration_ms;
  const from=msToFrame(startMs,fps),to=msToFrame(ms,fps);
  return {scene_id:s.scene_id,start_ms:startMs,end_ms:ms,from,durationInFrames:to-from};
 });
}
export const totalFrames=(manifest,fps)=>msToFrame(manifest.scenes.reduce((t,s)=>t+s.duration_ms,0),fps);

// One layer per visual, in absolute frames. Each layer stays on screen FADE_MS past its end (inside the
// video) so the next layer can fade in over it instead of over black.
export function visualLayers(plan,manifest,fps){
 const scenes=sceneTimeline(manifest,fps),total=totalFrames(manifest,fps),fade=msToFrame(FADE_MS,fps);
 const layers=[];
 manifest.scenes.forEach((s,i)=>{
  const ps=plan.scenes[i],sc=scenes[i];
  [...s.visuals].sort((a,b)=>a.start_ms-b.start_ms).forEach(v=>{
   const from=msToFrame(sc.start_ms+v.start_ms,fps);
   const end=msToFrame(sc.start_ms+Math.min(v.end_ms,s.duration_ms),fps);
   if(end<=from)return;
   const to=Math.min(total,end+fade);
   layers.push({
    asset_id:v.asset_id,scene_id:s.scene_id,scene_kind:ps.kind,type:v.type,
    file:v.type==='CARD'?null:v.file,
    color:v.background?.color||null,
    overlay:(v.overlay||[]).map(o=>o.text),
    from,durationInFrames:to-from,fadeInFrames:Math.min(fade,end-from),ownFrames:end-from,
   });
  });
 });
 return layers;
}

// Voice tracks, one per scene, starting at the scene start.
export const audioTracks=(manifest,fps)=>sceneTimeline(manifest,fps).map((sc,i)=>({scene_id:sc.scene_id,file:manifest.scenes[i].voice.file,from:sc.from,durationInFrames:sc.durationInFrames}));

// Hindi plans carry text_latn (the same words in Roman letters). Each voice word gets its Hinglish spelling by
// position, which only works when the voice words are exactly the script's words; anything else is refused.
export function withHinglish(plan,manifest){
 if(plan?.language!=='hindi')return manifest.scenes.map(s=>s.voice.words||[]);
 return manifest.scenes.map((s,i)=>{
  const ps=plan.scenes[i],words=(s.voice.words||[]).filter(w=>String(w?.text||'').trim());
  const main=ps.narration.flatMap(n=>n.text.split(/\s+/).filter(Boolean)),latn=ps.narration.flatMap(n=>String(n.text_latn||'').split(/\s+/).filter(Boolean));
  if(main.length!==latn.length||words.length!==main.length||words.some((w,k)=>w.text!==main[k]))throw Error('Hinglish captions for scene '+s.scene_id+' need the voice words to match the Hindi script word for word');
  return words.map((w,k)=>({...w,alt:latn[k]}));
 });
}

// Caption cues on the whole-video timeline (milliseconds). A cue never runs past its scene.
// With a Hindi plan, every cue also carries its Hinglish text (alt_text, alt_lines).
export function videoCues(manifest,opts={},plan=null){
 let offset=0;const out=[];const perScene=withHinglish(plan,manifest);
 manifest.scenes.forEach((s,i)=>{
  for(const c of buildCues(perScene[i],{...opts,sceneEndMs:s.duration_ms}))out.push({...c,start_ms:c.start_ms+offset,end_ms:c.end_ms+offset});
  offset+=s.duration_ms;
 });
 return out;
}

// Everything the composition needs, as plain JSON input props.
export function buildInputProps(plan,manifest,{burnCaptions=true}={}){
 const {fps,width,height}=plan;
 const burned=burnCaptions?videoCues(manifest,{maxLineChars:42,maxLines:1}).map(c=>({from:msToFrame(c.start_ms,fps),to:msToFrame(c.end_ms,fps),text:c.lines.join(' ')})):[];
 return {
  fps,width,height,durationInFrames:totalFrames(manifest,fps),
  layers:visualLayers(plan,manifest,fps),
  audio:audioTracks(manifest,fps),
  captions:burned,burnCaptions:!!burnCaptions,
  closing:{disclaimer:plan.disclaimer,sources:plan.sources.map(s=>s.title)},
  cornerLabel:labelsFor(plan.language).corner,sourcesLabel:labelsFor(plan.language).sources,
 };
}

// Every file the composition loads, for staging into the bundle's public folder.
export const referencedFiles=manifest=>[...new Set(manifest.scenes.flatMap(s=>[s.voice.file,...s.visuals.filter(v=>v.type!=='CARD').map(v=>v.file)]))];
