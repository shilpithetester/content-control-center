import {createHash} from 'node:crypto';
import {readFileSync, existsSync} from 'node:fs';
import {resolve} from 'node:path';

// Stable JSON: object keys sorted, so the same content always gives the same hash.
export function canonicalJson(value){
 if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).filter(k=>value[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+canonicalJson(value[k])).join(',')+'}';
 return JSON.stringify(value);
}
export const sha256=text=>createHash('sha256').update(text).digest('hex');
export const sha256Json=value=>sha256(canonicalJson(value));
export const sha256File=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
// Letters and digits only: used to compare what is spoken or shown with the approved script text.
export const norm=x=>String(x||'').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,' ').trim().toLowerCase();
export const nonempty=(x,max=2000)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
export const isInt=(x,min=0)=>Number.isInteger(x)&&x>=min;

// Collects problems so one validation pass reports everything wrong, not just the first issue.
export class Problems{
 constructor(label){this.label=label;this.list=[];}
 add(where,message){this.list.push(where+': '+message);}
 check(ok,where,message){if(!ok)this.add(where,message);return !!ok;}
 throwIfAny(){if(this.list.length)throw Object.assign(Error(this.label+' invalid ('+this.list.length+' problem'+(this.list.length>1?'s':'')+'): '+this.list.join(' | ')),{problems:this.list});}
}

// A file path in a contract is relative to the folder holding that contract; it must stay inside it.
export function checkFile(problems,where,file,expectedSha,baseDir){
 if(!problems.check(nonempty(file,400)&&!/^(?:[a-z]:|[\\/])/i.test(file)&&!file.split(/[\\/]/).includes('..'),where,'file must be a relative path inside the output folder'))return;
 if(!problems.check(/^[0-9a-f]{64}$/.test(String(expectedSha||'')),where,'sha256 (64 hex characters) required'))return;
 if(!baseDir)return;
 const full=resolve(baseDir,file);
 if(!problems.check(existsSync(full),where,'file not found: '+file))return;
 problems.check(sha256File(full)===expectedSha,where,'sha256 does not match the file on disk: '+file);
}
