import test from 'node:test';
import assert from 'node:assert/strict';
import {approvedPacket,validateAnalysis,assessAnalysis,DOMAINS} from './analysis-policy.mjs';
import {mixesEventSeverity} from './analysis-policy.mjs';
import {packet,raw} from './fixtures.mjs';
const review={id:'review-1',decision:'APPROVED',review_source:'AUTOMATED_RESEARCH_EVIDENCE',findings:{status:'APPROVED_FOR_RESEARCH',approval_scope:'RESEARCH_ONLY',research_handoff_allowed:true,clinical_approval:false,publishing_allowed:false,dossier_sha256:'hash',accepted_claim_ids:['C1','C2','C3'],handoff:packet}};
const origin={status:'COMPLETED',agent_code:'AGENT_02_EVIDENCE_REVIEW',output:{review_id:'review-1'}};
test('input must have approved research provenance and immutable hash',()=>{assert.equal(approvedPacket(review,origin,'hash'),packet);assert.throws(()=>approvedPacket(review,origin,'changed'));assert.throws(()=>approvedPacket(review,{...origin,status:'RUNNING'},'hash'));assert.throws(()=>approvedPacket({...review,decision:'REQUEST_REVISION'},origin,'hash'))});
test('excluded input claim cannot be smuggled into packet',()=>{assert.throws(()=>approvedPacket({...review,findings:{...review.findings,accepted_claim_ids:['C1']}},origin,'hash'))});
test('analysis retains populations, caveats, source links and evidence gaps',()=>{const result=validateAnalysis(raw(),packet);assert.equal(result.sections.length,8);assert.deepEqual(result.sections[1].findings[0].source_ids,['PMID:1']);assert.deepEqual(result.sections[1].findings[0].limitations,['Observational only']);assert.equal(result.clinical_approval,false);assert.equal(result.publishing_allowed,false);assert.equal(result.research_requests.length,5)});
test('unsupported claim IDs rejected',()=>{const x=raw();x.sections[1].findings[0].claim_ids=['C999'];assert.throws(()=>validateAnalysis(x,packet))});
test('invented or mismatched quotes rejected',()=>{const x=raw();x.sections[1].findings[0].support_quotes[0].quote='This is a fabricated quote that was never in the input.';assert.throws(()=>validateAnalysis(x,packet))});
test('new numeric claims rejected',()=>{const x=raw();x.sections[1].findings[0].statement='Diet reduces risk by 99 percent.';assert.throws(()=>validateAnalysis(x,packet))});
test('dosing and medication substitution rejected',()=>{for(const text of ['Take 50 mg daily.','Stop your medication and use yoga.','This practice cures disease.']){const x=raw();x.sections[1].findings[0].statement=text;assert.throws(()=>validateAnalysis(x,packet))}});
test('missing and duplicate domains rejected',()=>{const x=raw();x.sections.pop();assert.throws(()=>validateAnalysis(x,packet));const y=raw();y.sections[0].domain=y.sections[1].domain;assert.throws(()=>validateAnalysis(y,packet))});
test('explicit gap is required when section has no evidence',()=>{const x=raw();x.sections[0].gaps=[];assert.throws(()=>validateAnalysis(x,packet))});
test('model finding IDs are replaced with deterministic unique IDs',()=>{const x=raw();x.sections[2].findings[0].id='F1';const a=validateAnalysis(x,packet);const ids=a.sections.flatMap(s=>s.findings.map(f=>f.id));assert.equal(new Set(ids).size,3);assert.ok(ids.every(id=>id.startsWith('A03_')))});
test('independent audit needs 100 percent supported findings',()=>{const a=validateAnalysis(raw(),packet);const audit={findings:a.sections.flatMap(s=>s.findings).map(f=>({id:f.id,verdict:'SUPPORTED',reason:'Matches cited accepted claim'}))};const passed=assessAnalysis(a,audit);assert.equal(passed.analysis_status,'READY_FOR_AGENT04');assert.equal(passed.agent04_handoff.mode,'RESEARCH_SAFETY_REVIEW');audit.findings[0].verdict='UNSUPPORTED';assert.equal(assessAnalysis(a,audit).agent04_handoff,null);audit.findings.pop();assert.throws(()=>assessAnalysis(a,audit))});

test('every accepted input claim must be accounted for',()=>{const x=raw();x.sections[3].findings[0].claim_ids=['C1'];x.sections[3].findings[0].support_quotes=[{claim_id:'C1',quote:packet.claims[0].statement}];x.sections[3].findings[0].statement=packet.claims[0].statement;assert.throws(()=>validateAnalysis(x,packet),/Accepted claims not covered/)});
test('serious and mild event summaries cannot be ambiguously merged',()=>{const x=raw();x.sections[2].findings[0].statement='Serious adverse events were reported, mostly mild injuries.';assert.throws(()=>validateAnalysis(x,packet),/Separate serious-event/)});

test('missing empty domains become explicit research gaps without inventing findings',async()=>{const {completeSections}=await import('./analysis-policy.mjs');const x=raw();x.sections=x.sections.filter(s=>s.findings.length);const y=completeSections(x);assert.equal(y.sections.length,8);assert.equal(y.sections.flatMap(s=>s.findings).length,x.sections.flatMap(s=>s.findings).length);assert.ok(y.sections.filter(s=>!s.findings.length).every(s=>s.gaps.length));assert.equal(validateAnalysis(y,packet).input_claim_coverage_percent,100)});

test('server attaches exact accepted input statements; model quote text is not trusted',async()=>{const {attachInputQuotes}=await import('./analysis-policy.mjs');const x=raw();x.sections.find(s=>s.findings.length).findings[0].support_quotes=[{claim_id:'C1',quote:'invented'}];const y=attachInputQuotes(x,packet);assert.equal(y.sections.find(s=>s.findings.length).findings[0].support_quotes[0].quote,packet.claims[0].statement);assert.equal(validateAnalysis(y,packet).input_claim_coverage_percent,100)});
test('claim and source reference IDs are not numeric facts, real invented numbers still are',()=>{const x=raw();x.sections[1].findings[0].statement+=' This point comes from claim C7 and PMID:123456.';validateAnalysis(x,packet);const y=raw();y.sections[1].findings[0].statement+=' See C7; risk fell 77 percent.';assert.throws(()=>validateAnalysis(y,packet),/uses 77 /)});
test('a condition name from the approved claims is not an invented number, but a swapped one is',()=>{
 const p={...packet,claims:packet.claims.map((c,i)=>i===2?{...c,statement:c.statement+' Participants had type 2 diabetes.'}:c)};
 const ok=raw();ok.sections[1].findings[0].statement+=' This applies to adults generally, not specifically to type 2 diabetes.';validateAnalysis(ok,p);
 const bad=raw();bad.sections[1].findings[0].statement+=' This applies to people with type 1 diabetes.';assert.throws(()=>validateAnalysis(bad,p),/uses 1 /);
 const added=raw();added.sections[1].findings[0].statement+=' Most trials lasted 1 year or less in type 2 diabetes.';assert.throws(()=>validateAnalysis(added,p),/uses 1 /);
});
test('describing how severe a condition is may say mild and serious; merged adverse-event severity is still rejected',()=>{
 assert.equal(mixesEventSeverity('People with mild iron-deficiency anemia may have no symptoms, and more serious anemia may cause tiredness.'),false);
 assert.equal(mixesEventSeverity('Serious adverse events were reported, mostly mild injuries.'),true);
 assert.equal(mixesEventSeverity('Mild and serious side effects were pooled.'),true);
});
