import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {hindiItems,hindiItemProblems,runHindiEdition,visibleLength,TRANSLATE_SYSTEM,AUDIT_SYSTEM} from './hindi-policy.mjs';

const record=JSON.parse(readFileSync(new URL('../../../media/fixtures/script-salt-blood-pressure-v2.json',import.meta.url),'utf8'));
const english=record.agent07_handoff.scripts.english;
const facts=english.approved_evidence;
const item=(english,kind='narration')=>({path:'x',kind,english,finding_ids:['A03_nutrition_1']});

test('items cover title, opening, every heading, line, on-screen item and closing, with English finding IDs',()=>{
 const items=hindiItems(english);
 const expected=2+english.sections.reduce((n,s)=>n+1+s.lines.length+s.onscreen.length,0)+1;
 assert.equal(items.length,expected);
 assert.equal(items[0].path,'title');assert.equal(items.at(-1).path,'closing');
 const l=items.find(i=>i.path==='sections.S1.lines.3');assert.deepEqual(l.finding_ids,english.sections[0].lines[3].finding_ids);
 assert.throws(()=>hindiItems({title:'x'}));
});

test('a good Hindi line with a word-for-word Hinglish copy passes',()=>{
 assert.deepEqual(hindiItemProblems(item('This pattern started below 0.8 g of sodium a day.'),'यह pattern रोज़ 0.8 g से कम sodium से शुरू हुआ।','Yeh pattern roz 0.8 g se kam sodium se shuru hua.'),[]);
});

test('numbers must match the English exactly, as Western digits',()=>{
 const it=item('This pattern started below 0.8 g of sodium a day.');
 assert.match(hindiItemProblems(it,'यह pattern रोज़ 2 g से कम sodium से शुरू हुआ।','Yeh pattern roz 2 g se kam sodium se shuru hua.').join(' '),/exactly the numbers/);
 assert.match(hindiItemProblems(it,'यह pattern रोज़ ०.८ g से कम sodium से शुरू हुआ।','Yeh pattern roz 0.8 g se kam sodium se shuru hua.').join(' '),/Western digits/);
});

test('Hinglish must be word for word: same word count and the same Roman-letter words in place',()=>{
 const it=item('It reports that the more sodium, the higher BP went.');
 assert.match(hindiItemProblems(it,'जितना ज़्यादा sodium, उतना ज़्यादा BP।','Jitna zyada sodium utna hi zyada BP.').join(' '),/same number of words/);
 assert.match(hindiItemProblems(it,'जितना ज़्यादा sodium, उतना ज़्यादा BP।','Jitna zyada namak, utna zyada BP.').join(' '),/"sodium" is in Roman letters/);
});

test('scripts are enforced: Devanagari in hi, Roman letters only in latn',()=>{
 const it=item('Talk to your doctor.');
 assert.match(hindiItemProblems(it,'Apne doctor se baat karein.','Apne doctor se baat karein.').join(' '),/Devanagari/);
 assert.match(hindiItemProblems(it,'अपने doctor से बात करें।','अपने doctor se baat karein.').join(' '),/Roman letters only/);
});

test('cure, guarantee, miracle, diagnosis, dose and medicine-change wording is blocked in Hindi and Hinglish',()=>{
 const it=item('Talk to your doctor.');
 for(const [hi,latn] of [
  ['यह BP का पक्का इलाज है।','Yeh BP ka pakka ilaaj hai.'],
  ['इससे BP ठीक हो जाएगा।','Isse BP theek ho jayega.'],
  ['यह चमत्कार है।','Yeh chamatkar hai.'],
  ['अपनी दवा तुरंत बंद करें।','Apni dawa turant band karein.'],
  ['सही खुराक लें।','Sahi khuraak lein.'],
  ['यह guarantee है।','Yeh guarantee hai.'],
 ])assert.match(hindiItemProblems(it,hi,latn).join(' '),/blocked wording/,hi);
 // Treatment talk without a promise stays allowed.
 assert.deepEqual(hindiItemProblems(it,'अपने doctor से बात करें।','Apne doctor se baat karein.'),[]);
});

test('titles may not claim what works',()=>{
 assert.match(hindiItemProblems(item('How much salt is too much?','title'),'क्या कम नमक सच में काम करता है?','Kya kam namak sach mein kaam karta hai?').join(' '),/claims an effect/);
 assert.deepEqual(hindiItemProblems(item('How much salt is too much?','title'),'कितना नमक ज़्यादा है?','Kitna namak zyada hai?'),[]);
});

test('visible length ignores matras',()=>{assert.equal(visibleLength('ज़्यादा'),3);assert.equal(visibleLength('BP'),2);});

// A fake translator that produces a valid Hindi/Hinglish pair for every item, so the orchestration can be tested
// without a model: Hindi = Devanagari filler word + the English words, Hinglish = Roman filler + the same words.
function fakeTranslator({breakOnce=null,auditFailOnce=null}={}){
 const calls={translate:0,audit:0,broken:false,failed:false};
 const call=async(system,input)=>{
  if(system===TRANSLATE_SYSTEM){calls.translate++;return {items:input.items.map(x=>{
   const ws=String(x.english).split(/\s+/);
   if(breakOnce===x.path&&!calls.broken){calls.broken=true;return {path:x.path,hi:'यह '+x.english,latn:'Yeh extra '+x.english};}
   return {path:x.path,hi:['यह',...(/\bday\b|daily/i.test(x.english)?['रोज़']:[]),...ws].join(' '),latn:['Yeh',...(/\bday\b|daily/i.test(x.english)?['roz']:[]),...ws].join(' ')};
  })};}
  if(system===AUDIT_SYSTEM){calls.audit++;return {checks:input.items.map(x=>{
   if(auditFailOnce===x.path&&!calls.failed){calls.failed=true;return {path:x.path,verdict:'REVISE',reason:'meaning drift'};}
   return {path:x.path,verdict:'PASS',reason:'same meaning'};
  })};}
  throw Error('unexpected system prompt');
 };
 return {call,calls};
}

test('the edition translates, checks and audits every item and builds a Hindi script with text_latn',async()=>{
 const {call}=fakeTranslator();
 const r=await runHindiEdition({english,facts,call});
 assert.equal(r.status,'READY');
 assert.equal(r.script.language,'hindi');
 assert.equal(r.script.sections.length,english.sections.length);
 const line=r.script.sections[0].lines[3];
 assert.deepEqual(line.finding_ids,english.sections[0].lines[3].finding_ids);
 assert.equal(line.text.split(' ').length,line.text_latn.split(' ').length);
 assert.ok(r.script.title_latn&&r.script.sections[0].heading_latn);
 assert.equal(r.quality.passed,r.quality.items);
});

test('a rule failure is repaired by re-translating only that item',async()=>{
 const {call,calls}=fakeTranslator({breakOnce:'sections.S2.lines.1'});
 const r=await runHindiEdition({english,facts,call});
 assert.equal(r.status,'READY');
 assert.ok(r.repairs.some(x=>x.path==='sections.S2.lines.1'&&x.kind==='rule'));
 assert.ok(calls.translate>english.sections.length);
});

test('an audit REVISE is repaired and re-audited; persistent failure is not READY',async()=>{
 const ok=await runHindiEdition({english,facts,call:fakeTranslator({auditFailOnce:'opening'}).call});
 assert.equal(ok.status,'READY');assert.ok(ok.repairs.some(x=>x.path==='opening'&&x.kind==='audit'));
 const always=async(system,input)=>system===AUDIT_SYSTEM?{checks:input.items.map(x=>({path:x.path,verdict:x.path==='closing'?'REVISE':'PASS',reason:'adds a claim'}))}:fakeTranslator().call(system,input);
 const bad=await runHindiEdition({english,facts,call:always});
 assert.equal(bad.status,'REVISION_REQUIRED');assert.equal(bad.script,null);
});

test('untranslatable output fails closed with the problems listed',async()=>{
 const call=async(system,input)=>system===TRANSLATE_SYSTEM?{items:input.items.map(x=>({path:x.path,hi:x.english,latn:x.english}))}:{checks:[]};
 const r=await runHindiEdition({english,facts,call});
 assert.equal(r.status,'REVISION_REQUIRED');assert.ok(r.problems.length>0);assert.match(r.problems[0].problems.join(' '),/Devanagari/);
});

test('style: stiff English or formal words get one rewrite but never block the edition',async()=>{
 const {hindiStyleIssues}=await import('./hindi-policy.mjs');
 assert.equal(hindiStyleIssues('ये numbers अलग-अलग bodies से आए हैं।').length,1);
 assert.equal(hindiStyleIssues('इससे यह सीमित हो जाता है।').length,1);
 assert.equal(hindiStyleIssues('अपने doctor से बात करें।').length,0);
 let styleCalls=0;
 const base=fakeTranslator();
 const call=async(system,input)=>{if(system===TRANSLATE_SYSTEM&&input.items.some(x=>String(x.problem||'').startsWith('Style')))styleCalls++;
  if(system===TRANSLATE_SYSTEM&&!input.items[0].problem)return {items:input.items.map(x=>{const ws=String(x.english).split(/\s+/);return {path:x.path,hi:['सीमित',...(/\bday\b|daily/i.test(x.english)?['रोज़']:[]),...ws].join(' '),latn:['Seemit',...(/\bday\b|daily/i.test(x.english)?['roz']:[]),...ws].join(' ')};})};
  return base.call(system,input);};
 const r=await runHindiEdition({english,facts,call});
 assert.equal(r.status,'READY');assert.ok(styleCalls>=1);assert.ok(r.repairs.some(x=>x.kind==='style'));
 assert.ok(!JSON.stringify(r.script.sections).includes('सीमित'));
});

test('time periods must survive: "a day" needs रोज़ in Hindi and roz in Hinglish',()=>{
 const it=item('This pattern started below 0.8 g of sodium a day.');
 assert.match(hindiItemProblems(it,'यह pattern 0.8 g से कम sodium से शुरू हुआ।','Yeh pattern 0.8 g se kam sodium se shuru hua.').join(' '),/drops "a day"/);
 assert.deepEqual(hindiItemProblems(it,'यह pattern रोज़ 0.8 g से कम sodium से शुरू हुआ।','Yeh pattern roz 0.8 g se kam sodium se shuru hua.'),[]);
 assert.match(hindiItemProblems(item('Walk each week.'),'चलिए।','Chaliye.').join(' '),/time period/);
});

test('packaging: Hindi titles, thumbnail text and Short titles are translated, checked and merged beside English and Hinglish',async()=>{
 const {mergeHindiPackaging}=await import('./hindi-policy.mjs');
 const packaging=record.agent07_handoff.packaging;
 const r=await runHindiEdition({english,packaging,facts,call:fakeTranslator().call});
 assert.equal(r.status,'READY');
 assert.equal(r.packaging.title_options.length,packaging.english.title_options.length);
 assert.equal(r.packaging.thumbnail_text.length,packaging.english.thumbnail_text.length);
 assert.equal(r.packaging.shorts.length,packaging.shorts.length);
 assert.ok(r.packaging.title_options[0].text_latn);
 const merged=mergeHindiPackaging(packaging,r.packaging);
 assert.deepEqual(merged.english,packaging.english);assert.deepEqual(merged.hinglish,packaging.hinglish);
 assert.ok(merged.hindi.title_options.length);assert.ok(merged.shorts.every(s=>s.hindi_title&&s.english_title));
});

test('packaging: a failing item is dropped and never blocks the script',async()=>{
 const packaging=record.agent07_handoff.packaging;
 const base=fakeTranslator();
 const call=async(system,input)=>system===AUDIT_SYSTEM?{checks:input.items.map(x=>({path:x.path,verdict:x.path==='packaging.title_options.0'?'REVISE':'PASS',reason:'clickbait'}))}:base.call(system,input);
 const r=await runHindiEdition({english,packaging,facts,call});
 assert.equal(r.status,'READY');assert.ok(r.script);
 assert.equal(r.packaging.title_options.length,packaging.english.title_options.length-1);
 assert.ok(r.packaging.dropped.some(d=>d.path==='packaging.title_options.0'));
});

test('keepScript: an existing Hindi script stays word for word and only packaging is translated',async()=>{
 const first=await runHindiEdition({english,facts,call:fakeTranslator().call});
 const seen=[];const base=fakeTranslator();
 const call=async(system,input)=>{seen.push(...input.items.map(x=>x.path));return base.call(system,input);};
 const r=await runHindiEdition({english,packaging:record.agent07_handoff.packaging,keepScript:first.script,facts,call});
 assert.equal(r.status,'READY');assert.equal(r.script,first.script);
 assert.ok(seen.length>0&&seen.every(p=>p.startsWith('packaging.')));
 await assert.rejects(runHindiEdition({english,keepScript:{language:'english'},facts,call}),/keepScript/);
});
