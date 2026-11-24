// Visuals v1: plain CARD visuals (drawn by the renderer, no file) that show only approved text.
// Opening: the title (its approved on-screen line). Sections: each approved on-screen line in turn.
// Closing: the disclaimer, then the source titles. Text is copied from the plan, never written here.
import {allowedOverlayText} from '../contracts/scene-plan.mjs';
import {evenSlots} from './timing.mjs';

// Calm, high-contrast schemes per scene kind (renderer reads background.color; the rest are hints).
export const CARD_SCHEMES={
 OPENING:{color:'#1d3a4f',text_color:'#f4f7f8',accent:'#7fb8c9'},
 SECTION:{color:'#24443f',text_color:'#f3f6f2',accent:'#9cc7a4'},
 CLOSING:{color:'#2e3447',text_color:'#f2f3f7',accent:'#a9b4d6'},
};
export const SOURCES_PER_CARD=4;
const PROVENANCE={provider:'studio-cards',provider_kind:'CARD',licence:'Original card drawn by the renderer from approved script text; no third-party content',ai_generated:false};
const REVIEW={status:'PASS',reviewer:'studio-rules',notes:'Card shows only approved text copied from the scene plan.'};

// The groups of overlay lines a scene's cards show, one group per card, in order.
export function cardGroups(plan,scene){
 if(scene.kind==='CLOSING'){
  const groups=[[{text:plan.disclaimer,finding_ids:[]}]];
  const titles=plan.sources.map(s=>({text:s.title,finding_ids:[]}));
  for(let i=0;i<titles.length;i+=SOURCES_PER_CARD)groups.push(titles.slice(i,i+SOURCES_PER_CARD));
  return groups;
 }
 return scene.onscreen.map(o=>[{text:o.text,finding_ids:[...o.finding_ids]}]);
}

export function cardVisuals(plan,scene,durationMs){
 const groups=cardGroups(plan,scene);
 // Checked against the plan's own copy of the scene, so a changed scene object cannot add text.
 const planScene=plan.scenes.find(s=>s.scene_id===scene.scene_id);
 if(!planScene)throw Error('Scene '+scene.scene_id+' is not in the plan');
 const allowed=allowedOverlayText(plan,planScene),ids=x=>JSON.stringify([...x].sort());
 for(const g of groups)for(const o of g)if(!allowed.some(a=>a.text===o.text&&ids(a.finding_ids)===ids(o.finding_ids)))throw Error('Card text is not approved for scene '+scene.scene_id+': '+o.text.slice(0,80));
 const list=groups.length?groups:[[]]; // a scene with no on-screen text still gets a plain card
 const slots=evenSlots(list.length,durationMs);
 const scheme=CARD_SCHEMES[scene.kind]||CARD_SCHEMES.SECTION;
 return list.map((overlay,i)=>({
  asset_id:scene.scene_id+'-card-'+i,type:'CARD',...slots[i],
  overlay,background:{...scheme},
  provenance:{...PROVENANCE},review:{...REVIEW},
 }));
}
