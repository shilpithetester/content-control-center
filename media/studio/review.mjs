// Human review of assets that need it (stock footage and recorded voices start PENDING).
//   node media/studio/review.mjs <out> --list
//   node media/studio/review.mjs <out> --approve <asset_id> --reviewer <name> [--notes "..."]
//   node media/studio/review.mjs <out> --reject  <asset_id> --reviewer <name>  --notes "why"
// Approve sets review.status PASS; reject sets REVISE (the asset must be replaced or removed before
// the manifest can be ASSETS_READY). The manifest is re-validated against the plan and files before it is saved.
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyPlanHash} from '../contracts/scene-plan.mjs';
import {validateAssetManifest} from '../contracts/asset-manifest.mjs';

const load=outDir=>{
 const plan=verifyPlanHash(JSON.parse(readFileSync(join(outDir,'scene-plan.json'),'utf8')));
 const manifest=JSON.parse(readFileSync(join(outDir,'asset-manifest.json'),'utf8'));
 return {plan,manifest};
};

export function listAssets(outDir){
 const {plan,manifest}=load(outDir);
 const result=validateAssetManifest(manifest,plan,{baseDir:outDir});
 const assets=manifest.scenes.flatMap(s=>[
  ...(s.voice?.review?[{scene_id:s.scene_id,asset_id:s.voice.asset_id,type:'VOICE',status:s.voice.review.status,reviewer:s.voice.review.reviewer||null,source_url:null,file:s.voice.file}]:[]),
  ...s.visuals.map(v=>({scene_id:s.scene_id,asset_id:v.asset_id,type:v.type,status:v.review?.status,reviewer:v.review?.reviewer||null,source_url:v.provenance?.source_url||null,file:v.file||null})),
 ]);
 return {status:result.status,pending_reviews:result.pending_reviews,assets};
}

export function reviewAsset(outDir,{assetId,decision,reviewer,notes,now=new Date()}){
 if(!['PASS','REVISE'].includes(decision))throw Error('decision must be PASS or REVISE');
 if(typeof reviewer!=='string'||!reviewer.trim())throw Error('--reviewer <name> required');
 if(decision==='REVISE'&&!(typeof notes==='string'&&notes.trim()))throw Error('--notes required when rejecting: say what is wrong');
 const {plan,manifest}=load(outDir);
 const hits=manifest.scenes.flatMap(s=>[...(s.voice?.review?[s.voice]:[]),...s.visuals].filter(v=>v.asset_id===assetId).map(v=>({s,v})));
 if(hits.length!==1)throw Error(hits.length?'asset_id '+assetId+' is not unique':'No asset '+assetId+' in this manifest');
 const {v}=hits[0];
 v.review={status:decision,reviewer:reviewer.trim(),reviewed_at:now.toISOString(),...(notes?{notes:notes.trim()}:{})};
 const result=validateAssetManifest(manifest,plan,{baseDir:outDir});
 writeFileSync(join(outDir,'asset-manifest.json'),JSON.stringify(manifest,null,1)+'\n');
 return {...result,asset_id:assetId,review:v.review};
}

export function parseReviewArgs(argv){
 const o={outDir:null};
 for(let i=0;i<argv.length;i++){
  const a=argv[i];
  if(a==='--approve'){o.decision='PASS';o.assetId=argv[++i];}
  else if(a==='--reject'){o.decision='REVISE';o.assetId=argv[++i];}
  else if(a==='--reviewer')o.reviewer=argv[++i];
  else if(a==='--notes')o.notes=argv[++i];
  else if(a==='--list')o.list=true;
  else if(a.startsWith('--'))throw Error('Unknown option '+a);
  else if(!o.outDir)o.outDir=a;
  else throw Error('Unexpected argument '+a);
 }
 if(!o.outDir)throw Error('output folder required');
 if(!o.list&&!o.decision)throw Error('one of --list, --approve <asset_id>, --reject <asset_id> required');
 if(o.decision&&!o.assetId)throw Error('asset_id required after --approve/--reject');
 return o;
}

export function main(argv,out=console){
 const usage='usage: node media/studio/review.mjs <out> (--list | --approve <asset_id> --reviewer <name> [--notes text] | --reject <asset_id> --reviewer <name> --notes text)';
 let o;
 try{o=parseReviewArgs(argv);}catch(e){out.error(e.message+'\n'+usage);return 2;}
 try{
  if(o.list){
   const r=listAssets(o.outDir);
   for(const a of r.assets)out.log([a.status,a.asset_id,a.type,a.source_url||a.file||''].join('  ').trim());
   out.log(r.status+(r.pending_reviews?' ('+r.pending_reviews+' to review)':''));
   return 0;
  }
  const r=reviewAsset(o.outDir,o);
  out.log(o.assetId+' -> '+r.review.status+' by '+r.review.reviewer+'; manifest '+r.status+(r.pending_reviews?' ('+r.pending_reviews+' still to review)':''));
  return 0;
 }catch(e){out.error(e.message);return 1;}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=main(process.argv.slice(2));
