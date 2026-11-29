import test from 'node:test';
import assert from 'node:assert/strict';
import {scriptPacket,validateScript,assessScript,validatePackaging,finalizePackaging} from './script-policy.mjs';
import {record,origin,safety,raw} from './fixtures.mjs';
const packet=()=>scriptPacket(structuredClone(record),origin,structuredClone(safety));
const audit=c=>({checks:c.auditable.map(x=>({path:x.path,verdict:'PASS',reason:'Within passed evidence'}))});
const parity=c=>({checks:c.parity.map(x=>({path:x.path,verdict:'PASS',reason:'Meaning consistent'}))});
test('input requires complete research-only Agent05 and Agent04 provenance',()=>{assert.equal(packet().sections.length,3);assert.throws(()=>scriptPacket(record,{...origin,status:'FAILED'},safety));const bad=structuredClone(record);bad.report.agent06_handoff.publishing_allowed=true;assert.throws(()=>scriptPacket(bad,origin,safety))});
test('tampered brief or excluded safety finding is rejected',()=>{const bad=structuredClone(record);bad.report.agent06_handoff.strategy.sections[0].approved_evidence[0].statement='fabricated';assert.throws(()=>scriptPacket(bad,origin,safety));const other=structuredClone(safety);other.report.claim_decisions[0].decision='EXCLUDE';assert.throws(()=>scriptPacket(record,origin,other))});
test('bilingual sections attach approved evidence and estimated durations',()=>{const c=validateScript(raw(),packet());assert.equal(c.scripts.english.sections.length,3);assert.ok(c.scripts.english.word_count>0);assert.equal(c.parity.length,6);assert.ok(c.parity.some(p=>p.english_onscreen))});
test('missing language, section or complete narration fails closed',()=>{for(const fn of [r=>delete r.languages.hinglish,r=>r.languages.english.sections.pop(),r=>r.languages.english.sections[0].lines.pop()]){const r=raw();fn(r);assert.throws(()=>validateScript(r,packet()))}});
test('excluded or other-section evidence cannot support script text',()=>{const r=raw();r.languages.english.sections[0].lines[0].finding_ids=['A03_sleep_2'];assert.throws(()=>validateScript(r,packet()));r.languages.english.sections[0].lines[0].finding_ids=['A03_sleep_1'];assert.throws(()=>validateScript(r,packet()))});
test('invented numbers and unsafe medical advice fail',()=>{for(const t of ['Take 50 mg daily','Replace medication with yoga','The outcome improved by 99 percent']){const r=raw();r.languages.english.sections[0].lines[0].text=t;assert.throws(()=>validateScript(r,packet()))}});
test('Hinglish and English require the same section evidence',()=>{const p=packet(),r=raw();p.sections[0].findings.push(p.sections[1].findings[0]);r.languages.english.sections[0].lines[0].finding_ids=['A03_sleep_1'];assert.throws(()=>validateScript(r,p),/mapping mismatch/)});
test('incomplete or duplicate field and parity audits fail closed',()=>{const c=validateScript(raw(),packet()),a=audit(c),b=parity(c);a.checks.pop();assert.throws(()=>assessScript(c,a,b,packet()));const ok=audit(c);b.checks[0].path=b.checks[1].path;assert.throws(()=>assessScript(c,ok,b,packet()))});
test('unsupported language or content blocks Agent07 handoff',()=>{const c=validateScript(raw(),packet()),a=audit(c),b=parity(c);b.checks[0].verdict='REVISE';const r=assessScript(c,a,b,packet());assert.equal(r.script_status,'REVISION_REQUIRED');assert.equal(r.agent07_handoff,null)});
test('fully audited script remains research-only with excluded IDs preserved',()=>{const c=validateScript(raw(),packet()),r=assessScript(c,audit(c),parity(c),packet());assert.equal(r.script_status,'READY_FOR_AGENT07');assert.equal(r.publishing_allowed,false);assert.equal(r.agent07_handoff.clinical_approval,false);assert.deepEqual(r.safety_boundaries.excluded_finding_ids,['A03_sleep_2'])});

test('unknown or excluded references and overpromising title are blocked',()=>{const x=raw();x.languages.english.sections[0].lines[0].text='Use A03_sleep_2.';assert.throws(()=>validateScript(x,packet()));const y=raw();y.languages.hinglish.title='Kya sach mein kaam karta hai';assert.throws(()=>validateScript(y,packet()))});
test('digits inside the topic name are not numeric facts, other numbers still need evidence',()=>{
 const withTopic=topic=>{const p=packet();p.context={...p.context,topic};return p;};
 const r=raw();r.languages.english.sections[0].lines[0].text='People living with type 2 diabetes can review this evidence calmly.';
 assert.doesNotThrow(()=>validateScript(structuredClone(r),withTopic('Type 2 Diabetes')));
 assert.throws(()=>validateScript(structuredClone(r),withTopic('Diabetes')),/Unapproved number/);
 const s=raw();s.languages.english.sections[0].lines[0].text='Type 2 diabetes affects 12 people in this example.';
 assert.throws(()=>validateScript(s,withTopic('Type 2 Diabetes')),/Unapproved number.*12/);
});

test('shorts must be a valid, non-overlapping 40-170 word run of lines with titles in both languages',()=>{
 const r=raw(),long='Research in adults reports an association with wellbeing, and the evidence here is observational, so it shows a link and not a cause.';
 for(const l of ['english','hinglish'])r.languages[l].sections[0].lines=[0,1,2].map(()=>({text:long,finding_ids:['A03_movement_1']}));
 const pk=packet(),c=validateScript(r,pk),t=x=>({text:x,finding_ids:['A03_movement_1']});
 const v=validatePackaging({shorts:[{section_id:'S1',from_line:0,to_line:2,english_title:t('Routine and wellbeing'),hinglish_title:t('Routine aur wellbeing')},{section_id:'S1',from_line:1,to_line:2,english_title:t('Overlap'),hinglish_title:t('Overlap')},{section_id:'S2',from_line:0,to_line:1,english_title:t('Too short'),hinglish_title:t('Too short')},{section_id:'S1',from_line:0,to_line:9,english_title:t('Bad range'),hinglish_title:t('Bad')}]},c,pk);
 assert.equal(v.packaging.shorts.length,1);assert.deepEqual(v.dropped.map(d=>d.path),['packaging.shorts.1','packaging.shorts.2','packaging.shorts.3']);
 const short2=validatePackaging({shorts:[{section_id:'S1',from_line:0,to_line:2,english_title:t('Routine and wellbeing'),hinglish_title:{text:'Wrong section',finding_ids:['A03_sleep_1']}}]},c,pk);
 assert.equal(short2.packaging.shorts.length,0);assert.equal(short2.auditable.length,0);
 const all=v.auditable.map(f=>({path:f.path,verdict:'PASS',reason:'ok'})),f=finalizePackaging(v,all);
 assert.equal(f.shorts[0].english_title.text,'Routine and wellbeing');assert.equal(f.shorts[0].english_title.path,undefined);assert.equal(f.status,'PARTIAL');
});
test('packaging titles and thumbnails follow the script rules: numbers, banned words, length, citations',()=>{
 const pk=packet(),c=validateScript(raw(),pk),t=(x,ids=['A03_movement_1'])=>({text:x,finding_ids:ids});
 const v=validatePackaging({english:{title_options:[t('Routine and wellbeing in 12 weeks'),t('A routine that will cure stress'),t('x'.repeat(71)),t('Routine and wellbeing',['A03_sleep_2'])],thumbnail_text:[t('One two three four five six'),t('Routine?')]}},c,pk);
 assert.equal(v.packaging.english.title_options.length,0);assert.deepEqual(v.packaging.english.thumbnail_text.map(x=>x.text),['Routine?']);
});
