import test from 'node:test';
import assert from 'node:assert/strict';
import { detailProgress, defaultStep, friendlyStatus, fmtWhen, stepSummaries, scriptText, hindiTitle } from './detail-model.mjs';

const item = { id: 'i1', content_id: 'HT-1', topic: 'Salt', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', hold: false, overall_status: 'NEEDS_RESEARCH' };
const script = (extra = {}) => ({
  id: 's1',
  script_status: 'READY_FOR_AGENT07',
  created_at: '2026-11-30T00:00:00Z',
  dossier: {
    scripts: {
      hinglish: { title: 'Namak', word_count: 712, estimated_duration_seconds: 330, opening: { text: 'Open' }, sections: [{ section_id: 'S1', heading: 'H', lines: [{ text: 'L1' }, { text: 'L2' }] }], closing: { text: 'Close' } },
      ...extra,
    },
  },
});
const full = (scripts) => ({
  item,
  briefs: [{ version: 1, created_at: '2026-11-24T00:00:00Z' }],
  research: [{ id: 'd1', research_status: 'NEEDS_SOURCE_VERIFICATION', created_at: '2026-11-24T00:01:00Z', dossier: { evidence_sources: [{}, {}] } }],
  reviews: { d1: { decision: 'APPROVED', reviewed_at: '2026-11-24T00:02:00Z', findings: { metrics: { accepted_claims: 12 } } } },
  analyses: [{ analysis_status: 'READY_FOR_AGENT04', created_at: '2026-11-24T00:03:00Z', dossier: { sections: [{ findings: [{}, {}] }], quality: { support_percent: 100 } } }],
  safety: [{ safety_status: 'READY_FOR_AGENT05_WITH_EXCLUSIONS', created_at: '2026-11-24T00:04:00Z', report: { quality: { passed_findings: 13, findings_total: 15 } } }],
  strategies: [{ strategy_status: 'READY_FOR_AGENT06', created_at: '2026-11-24T00:05:00Z', report: { strategy: { sections: [{}, {}, {}] } } }],
  scripts,
  executions: [],
});

test('the detail page computes real progress and ignores the stale content_items status', () => {
  const row = detailProgress(full([script()]), Date.parse('2026-12-28T00:00:00Z'));
  assert.equal(row.done, 6);
  assert.equal(row.status.label, 'Script ready');
  assert.equal(row.status.next, 'Make Hindi script');
  assert.equal(defaultStep(row), 'hindi');
});

test('with a Hindi script every step is done and the page opens on the Hindi script', () => {
  const row = detailProgress(full([script({ hindi: { title: 'नमक', word_count: 700 } })]), Date.parse('2026-12-28T00:00:00Z'));
  assert.equal(row.status.label, 'Ready to record');
  assert.equal(defaultStep(row), 'hindi');
});

test('a new topic opens on the topic brief; a failed run opens the run history', () => {
  assert.equal(defaultStep(detailProgress({ item }, Date.now())), 'brief');
  const failed = { ...full([script()]), executions: [{ status: 'FAILED', agent_name: 'Hindi edition', error_message: 'boom', created_at: '2026-12-01T00:00:00Z' }] };
  const row = detailProgress(failed, Date.parse('2026-12-28T00:00:00Z'));
  assert.equal(row.status.label, 'Last run failed');
  assert.equal(defaultStep(row), 'history');
});

test('a research step without an approved review opens on research', () => {
  const data = full([]);
  data.reviews = {};
  data.analyses = data.safety = data.strategies = [];
  assert.equal(defaultStep(detailProgress(data, Date.now())), 'research');
});

test('friendly status labels keep the code for the tooltip', () => {
  assert.deepEqual(friendlyStatus('READY_FOR_AGENT05_WITH_EXCLUSIONS'), { label: 'Passed, some findings left out', tone: 'green', code: 'READY_FOR_AGENT05_WITH_EXCLUSIONS' });
  assert.equal(friendlyStatus('FAILED').tone, 'red');
  assert.equal(friendlyStatus('SOMETHING_NEW').label, 'Something new');
  assert.equal(friendlyStatus(null).label, '—');
});

test('dates are short and add the year only when it differs', () => {
  const now = new Date(2026, 11, 28).getTime();
  assert.equal(fmtWhen(new Date(2026, 10, 24, 2, 31), now), '24 Nov, 2:31 AM');
  assert.equal(fmtWhen(new Date(2025, 0, 5, 14, 5), now), '5 Jan 2025, 2:05 PM');
  assert.equal(fmtWhen(new Date(2026, 0, 5, 0, 0), now), '5 Jan, 12:00 AM');
  assert.equal(fmtWhen(null, now), '—');
});

test('step summaries', () => {
  const s = stepSummaries({ ...full([script()]), brief: { version: 1, medical_risk_level: 'MEDIUM' }, safety: full([]).safety, strategies: full([]).strategies });
  assert.equal(s.brief, 'Version 1 · medium medical risk');
  assert.equal(s.research, '2 sources · 12 claims accepted');
  assert.equal(s.analysis, '2 findings · support 100%');
  assert.equal(s.safety, '13 of 15 findings passed');
  assert.equal(s.strategy, '3 sections planned');
  assert.equal(s.script, '712 words · about 6 min');
  assert.equal(s.hindi, 'Not made yet');
  assert.equal(stepSummaries({}).research, 'Not started');
});

test('script text for copying, and the Hindi title from either place', () => {
  assert.equal(scriptText(script().dossier.scripts.hinglish), 'Namak\n\nOpen\n\nS1 · H\nL1\nL2\n\nClose');
  assert.equal(hindiTitle({ dossier: { agent07_handoff: { scripts: { hindi: { title: 'x' } } } } }), 'x');
  assert.equal(hindiTitle({ dossier: {} }), null);
});
