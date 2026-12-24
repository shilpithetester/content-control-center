// Builds a scene plan from each script fixture: node media/tools/build-plans.mjs [english|hinglish|hindi]
// Fixtures without that language are skipped (a Hindi script exists only after media/tools/hindi-script.mjs).
// Writes media/fixtures/plan-<name>.<language>.json
import {readFileSync, writeFileSync, readdirSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildScenePlan} from '../contracts/scene-plan.mjs';

const dir=join(dirname(fileURLToPath(import.meta.url)),'..','fixtures');
const language=process.argv[2]||'english';
for(const f of readdirSync(dir).filter(f=>/^script-.+\.json$/.test(f))){
 const record=JSON.parse(readFileSync(join(dir,f),'utf8'));
 if(!record.agent07_handoff?.scripts?.[language]){console.log(f,'has no '+language+' script, skipped');continue;}
 const plan=buildScenePlan(record,{language});
 const out='plan-'+f.slice(7,-5)+'.'+language+'.json';
 writeFileSync(join(dir,out),JSON.stringify(plan,null,1)+'\n');
 console.log(out,plan.scenes.length+' scenes',Math.round(plan.scenes.reduce((t,s)=>t+s.estimated_duration_ms,0)/1000)+'s estimated');
}
