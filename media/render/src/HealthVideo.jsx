import React from 'react';
import {AbsoluteFill, Sequence, Html5Audio, Img, OffthreadVideo, staticFile, useCurrentFrame, interpolate, Easing, delayRender, continueRender, cancelRender} from 'remotion';
import inter400 from '@fontsource/inter/files/inter-latin-400-normal.woff2';
import inter600 from '@fontsource/inter/files/inter-latin-600-normal.woff2';
import inter700 from '@fontsource/inter/files/inter-latin-700-normal.woff2';
import deva400 from '@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff2';
import deva600 from '@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-600-normal.woff2';
import deva700 from '@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff2';

// Draws only: manifest overlay text, the plan disclaimer and source titles (closing), the corner label,
// the "Sources" label and the captions (the spoken words). Nothing else is written on screen.

// Inter draws Latin text; Noto Sans Devanagari draws Hindi (the browser falls back per character, so a Hindi line
// with English terms such as BP uses both).
const FONT="Inter, 'Noto Sans Devanagari', sans-serif";
const fontHandle=delayRender('Loading fonts');
Promise.all([...[[inter400,400],[inter600,600],[inter700,700]].map(([url,weight])=>['Inter',url,weight]),...[[deva400,400],[deva600,600],[deva700,700]].map(([url,weight])=>['Noto Sans Devanagari',url,weight])]
 .map(([family,url,weight])=>new FontFace(family,`url(${url}) format('woff2')`,{weight:String(weight)}).load().then(f=>document.fonts.add(f))))
 .then(()=>continueRender(fontHandle)).catch(e=>cancelRender(e));

// Safe areas on the 1920x1080 canvas: title-safe sides, room for the corner label above and captions below.
const SAFE={left:150,right:150,top:130,bottom:220};
const DEFAULT_BG='#12324a';
const ACCENT='#7fd1c4';
const clamp={extrapolateLeft:'clamp',extrapolateRight:'clamp'};

function luminance(hex){
 const m=/^#?([0-9a-f]{6})$/i.exec(String(hex||''));if(!m)return 0;
 const [r,g,b]=[0,2,4].map(i=>parseInt(m[1].slice(i,i+2),16)/255).map(c=>c<=0.03928?c/12.92:((c+0.055)/1.055)**2.4);
 return 0.2126*r+0.7152*g+0.0722*b;
}
// White text on dark backgrounds, near-black on light ones (whichever has the higher contrast).
const textOn=bg=>{const L=luminance(bg);return (L+0.05)/0.05>1.05/(L+0.05)?'#111111':'#ffffff';};

// One size per visual, chosen from the amount of text, so long lines shrink instead of overflowing.
function overlaySize(texts,kind){
 const chars=texts.reduce((t,x)=>t+x.length,0),longest=Math.max(0,...texts.map(x=>x.length));
 if(kind==='OPENING')return longest<=70?92:76;
 if(chars<=60)return 80;
 if(chars<=110)return 68;
 if(chars<=180)return 58;
 return 50;
}

const OverlayText=({texts,kind,color,frame,fade})=>{
 if(!texts.length)return null;
 const size=overlaySize(texts,kind);
 const rise=interpolate(frame,[0,fade*1.6],[24,0],{...clamp,easing:Easing.out(Easing.cubic)});
 const opacity=interpolate(frame,[fade*0.5,fade*1.6],[0,1],clamp);
 return (
  <AbsoluteFill style={{paddingLeft:SAFE.left,paddingRight:SAFE.right,paddingTop:SAFE.top,paddingBottom:SAFE.bottom,justifyContent:'center',alignItems:kind==='OPENING'?'center':'flex-start'}}>
   <div style={{maxWidth:1500,transform:`translateY(${rise}px)`,opacity,display:'flex',flexDirection:'column',gap:size*0.55,alignItems:kind==='OPENING'?'center':'flex-start'}}>
    <div style={{width:120,height:8,borderRadius:4,background:ACCENT}}/>
    {texts.map((t,i)=>(
     <div key={i} style={{fontFamily:FONT,fontWeight:kind==='OPENING'?700:600,fontSize:size,lineHeight:1.2,color,textWrap:'balance',textAlign:kind==='OPENING'?'center':'left',overflowWrap:'break-word'}}>{t}</div>
    ))}
   </div>
  </AbsoluteFill>
 );
};

const ClosingText=({texts,closing,label,color,frame,fade})=>{
 // Source titles are always listed below, so overlay items that are source titles are not repeated as large text.
 const lines=texts.filter(t=>!closing.sources.includes(t));
 if(closing.disclaimer&&!lines.includes(closing.disclaimer))lines.push(closing.disclaimer);
 const n=closing.sources.length,srcSize=n<=5?24:n<=8?20:17;
 const opacity=interpolate(frame,[fade*0.5,fade*1.6],[0,1],clamp);
 return (
  // Extra bottom space keeps the source list clear of the burned-in captions.
  <AbsoluteFill style={{paddingLeft:SAFE.left,paddingRight:SAFE.right,paddingTop:SAFE.top+40,paddingBottom:SAFE.bottom+150,justifyContent:'center',opacity}}>
   <div style={{maxWidth:1620,display:'flex',flexDirection:'column',gap:22}}>
    <div style={{width:120,height:8,borderRadius:4,background:ACCENT}}/>
    {lines.map((t,i)=>(<div key={i} style={{fontFamily:FONT,fontWeight:600,fontSize:36,lineHeight:1.3,color,textWrap:'balance'}}>{t}</div>))}
    {n>0&&(<>
     <div style={{height:2,background:color,opacity:0.25,marginTop:10}}/>
     <div style={{fontFamily:FONT,fontWeight:700,fontSize:22,letterSpacing:3,textTransform:'uppercase',color:ACCENT}}>{label}</div>
     <ol style={{margin:0,paddingLeft:srcSize*1.6,display:'flex',flexDirection:'column',gap:srcSize*0.4}}>
      {closing.sources.map((s,i)=>(<li key={i} style={{fontFamily:FONT,fontWeight:400,fontSize:srcSize,lineHeight:1.3,color,opacity:0.92}}>{s}</li>))}
     </ol>
    </>)}
   </div>
  </AbsoluteFill>
 );
};

const Background=({layer,frame})=>{
 const bg=layer.color||DEFAULT_BG;
 if(layer.type==='IMAGE'){
  const zoom=interpolate(frame,[0,layer.durationInFrames],[1,1.05],clamp);
  return (<AbsoluteFill style={{backgroundColor:'#000'}}>
   <Img src={staticFile(layer.file)} style={{width:'100%',height:'100%',objectFit:'cover',transform:`scale(${zoom})`}}/>
   {layer.overlay.length>0&&<AbsoluteFill style={{background:'linear-gradient(90deg, rgba(0,0,0,0.72) 0%, rgba(0,0,0,0.5) 55%, rgba(0,0,0,0.25) 100%)'}}/>}
  </AbsoluteFill>);
 }
 if(layer.type==='VIDEO')return (<AbsoluteFill style={{backgroundColor:'#000'}}>
  <OffthreadVideo src={staticFile(layer.file)} muted style={{width:'100%',height:'100%',objectFit:'cover'}}/>
  <AbsoluteFill style={{backgroundColor:'rgba(0,0,0,0.55)'}}/>
 </AbsoluteFill>);
 if(layer.type==='CHART')return (<AbsoluteFill style={{backgroundColor:bg}}>
  <AbsoluteFill style={{paddingLeft:SAFE.left,paddingRight:SAFE.right,paddingTop:layer.overlay.length?330:SAFE.top,paddingBottom:SAFE.bottom}}>
   <Img src={staticFile(layer.file)} style={{width:'100%',height:'100%',objectFit:'contain'}}/>
  </AbsoluteFill>
 </AbsoluteFill>);
 // CARD: the background colour with a soft vignette so it does not look flat.
 return (<AbsoluteFill style={{backgroundColor:bg}}>
  <AbsoluteFill style={{background:'radial-gradient(ellipse at 30% 40%, rgba(255,255,255,0.07) 0%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.22) 100%)'}}/>
 </AbsoluteFill>);
};

const Layer=({layer,closing,sourcesLabel})=>{
 const frame=useCurrentFrame();
 const fade=Math.max(1,layer.fadeInFrames);
 const opacity=layer.fadeInFrames>0?interpolate(frame,[0,layer.fadeInFrames],[0,1],clamp):1;
 const color=layer.type==='CARD'||layer.type==='CHART'?textOn(layer.color||DEFAULT_BG):'#ffffff';
 return (
  <AbsoluteFill style={{opacity}}>
   <Background layer={layer} frame={frame}/>
   {/* Outgoing text clears during the first half of the next visual's fade, so texts never overlap. */}
   <AbsoluteFill style={{opacity:interpolate(frame,[layer.ownFrames,layer.ownFrames+fade*0.5],[1,0],clamp)}}>
   {layer.scene_kind==='CLOSING'
    ?<ClosingText texts={layer.overlay} closing={closing} label={sourcesLabel} color={color} frame={frame} fade={fade}/>
    :layer.type==='CHART'
     ?<AbsoluteFill style={{paddingLeft:SAFE.left,paddingRight:SAFE.right,paddingTop:SAFE.top,height:330+SAFE.top}}>{layer.overlay.map((t,i)=>(<div key={i} style={{fontFamily:FONT,fontWeight:600,fontSize:48,lineHeight:1.2,color,maxWidth:1500}}>{t}</div>))}</AbsoluteFill>
     :<OverlayText texts={layer.overlay} kind={layer.scene_kind} color={color} frame={frame} fade={fade}/>}
   </AbsoluteFill>
  </AbsoluteFill>
 );
};

const Captions=({cues})=>{
 const frame=useCurrentFrame();
 const cue=cues.find(c=>frame>=c.from&&frame<c.to);
 if(!cue)return null;
 return (
  <AbsoluteFill style={{justifyContent:'flex-end',alignItems:'center',paddingBottom:64}}>
   <div style={{fontFamily:FONT,fontWeight:600,fontSize:44,lineHeight:1.25,color:'#ffffff',backgroundColor:'rgba(0,0,0,0.78)',padding:'10px 26px',borderRadius:10,maxWidth:1500,textAlign:'center'}}>{cue.text}</div>
  </AbsoluteFill>
 );
};

const CornerLabel=({text})=>text?(
 <div style={{position:'absolute',top:48,left:64,fontFamily:FONT,fontWeight:600,fontSize:22,color:'rgba(255,255,255,0.92)',backgroundColor:'rgba(0,0,0,0.62)',padding:'8px 16px',borderRadius:8,letterSpacing:0.3}}>{text}</div>
):null;

export const HealthVideo=props=>{
 const {layers,audio,captions,burnCaptions,closing,cornerLabel,sourcesLabel}=props;
 return (
  <AbsoluteFill style={{backgroundColor:'#000'}}>
   {layers.map(l=>(
    <Sequence key={l.asset_id} from={l.from} durationInFrames={l.durationInFrames} name={l.asset_id}>
     <Layer layer={l} closing={closing} sourcesLabel={sourcesLabel}/>
    </Sequence>
   ))}
   {audio.map(a=>(
    <Sequence key={'voice-'+a.scene_id} from={a.from} durationInFrames={a.durationInFrames} name={'voice '+a.scene_id} layout="none">
     <Html5Audio src={staticFile(a.file)}/>
    </Sequence>
   ))}
   <CornerLabel text={cornerLabel}/>
   {burnCaptions&&<Captions cues={captions}/>}
  </AbsoluteFill>
 );
};
