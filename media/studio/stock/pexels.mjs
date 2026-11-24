// Optional stock provider: one neutral background video per SECTION scene from Pexels.
// Only used when PEXELS_API_KEY is set. Footage always starts review.status PENDING: a person must check
// it implies nothing the script does not say. The query never comes from narration text, only from a
// fixed list of generic, non-medical subjects matched against the scene's visual cue and heading.
import {writeFileSync} from 'node:fs';

export const PEXELS_LICENCE='Pexels License (free to use, attribution not required): https://www.pexels.com/license/';
const API='https://api.pexels.com/videos/search';
const MAX_BYTES=300*1024*1024;

// Checked in this order; the first keyword found in the visual cue (then the heading) picks the query.
export const STOCK_QUERIES=[
 [/stethoscope|clinician|doctor/,'calm conversation at a desk'],
 [/conversation|talk/,'two people talking calmly'],
 [/walking|walk|shoe/,'people walking in a park'],
 [/yoga|\bmat\b|movement/,'rolled yoga mat in morning light'],
 [/plate|meal|food|fruit/,'empty plate on a wooden table'],
 [/calendar|timeline|\bday\b/,'calendar on a desk'],
 [/map/,'world map close up'],
 [/test-tube|test tube|lab/,'laboratory glassware'],
 [/clipboard|label|magnifying|packet/,'reading notes at a table'],
];
export const DEFAULT_STOCK_QUERY='calm abstract soft light background';

export function stockQuery(scene){
 for(const field of [scene.visual_cue,scene.heading]){
  const t=String(field||'').toLowerCase();
  for(const [re,q] of STOCK_QUERIES)if(re.test(t))return q;
 }
 return DEFAULT_STOCK_QUERY;
}

// Deterministic file choice: MP4, landscape, the tallest rendition up to 1080p (ties by id).
export function pickFile(video){
 const files=(video?.video_files||[]).filter(f=>f&&f.file_type==='video/mp4'&&typeof f.link==='string'&&/^https:\/\//.test(f.link)&&f.width>=f.height&&f.height<=1080&&f.height>0);
 files.sort((a,b)=>b.height-a.height||b.width-a.width||String(a.id).localeCompare(String(b.id)));
 return files[0]||null;
}

export function createPexelsProvider({apiKey,fetch:fetchImpl=globalThis.fetch,minDurationS=5}={}){
 if(!apiKey)throw Error('PEXELS_API_KEY required for the Pexels provider');
 return {
  id:'pexels',
  // Returns the first suitable video (in Pexels' order) not already used, or null.
  async findVideo(query,{exclude=new Set()}={}){
   const url=API+'?'+new URLSearchParams({query,orientation:'landscape',size:'medium',per_page:'15',page:'1'});
   const res=await fetchImpl(url,{headers:{Authorization:apiKey}});
   if(!res.ok)throw Error('Pexels search failed: HTTP '+res.status);
   const body=await res.json();
   for(const v of body?.videos||[]){
    if(exclude.has(v.id)||!(v.duration>=minDurationS))continue;
    const file=pickFile(v);
    if(!file||!v.url||!v.user?.name)continue;
    return {stock_id:v.id,page_url:v.url,author:v.user.name,author_url:v.user.url||null,download_url:file.link,width:file.width,height:file.height,duration_s:v.duration,query};
   }
   return null;
  },
  async download(url,file){
   const res=await fetchImpl(url);
   if(!res.ok)throw Error('Pexels download failed: HTTP '+res.status);
   const type=String(res.headers?.get?.('content-type')||'');
   if(type&&!/^video\/mp4/.test(type))throw Error('Pexels download is not an MP4: '+type);
   const buf=Buffer.from(await res.arrayBuffer());
   if(!buf.length||buf.length>MAX_BYTES)throw Error('Pexels download has an unexpected size: '+buf.length);
   writeFileSync(file,buf);
   return buf.length;
  },
 };
}
