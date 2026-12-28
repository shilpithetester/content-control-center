// Pure helpers for the Content Detail page: progress from the loaded topic data,
// plain-language status labels, dates, the default step and per-step summaries.
import { buildProgress, STEPS } from './progress.mjs';

// Which step body each step opens. 'executions' is the run history.
export const STEP_TABS = ['brief', 'research', 'analysis', 'safety', 'strategy', 'script', 'hindi', 'history'];

export const hindiTitle = (d) => d?.dossier?.scripts?.hindi?.title || d?.dossier?.agent07_handoff?.scripts?.hindi?.title || null;

// Turns what the detail page loaded into the record shape buildProgress expects,
// so the page shows the same status as the Dashboard and Pipeline Board.
export function detailRecords({ item, briefs = [], research = [], reviews = {}, analyses = [], safety = [], strategies = [], scripts = [], executions = [] }) {
  const id = item.id;
  const own = (rows, map) => (rows || []).map((r) => ({ ...map(r), content_item_id: id }));
  return {
    briefs: own(briefs, (r) => ({ created_at: r.created_at })),
    research: own(research, (r) => ({ id: r.id, research_status: r.research_status, created_at: r.created_at })),
    reviews: own(
      Object.entries(reviews || {}).filter(([, v]) => v),
      ([dossierId, v]) => ({ dossier_id: dossierId, decision: v.decision, created_at: v.reviewed_at || v.created_at }),
    ),
    analyses: own(analyses, (r) => ({ analysis_status: r.analysis_status, created_at: r.created_at })),
    safety: own(safety, (r) => ({ safety_status: r.safety_status, created_at: r.created_at })),
    strategies: own(strategies, (r) => ({ strategy_status: r.strategy_status, created_at: r.created_at })),
    scripts: own(scripts, (r) => ({ script_status: r.script_status, created_at: r.created_at, hindi: hindiTitle(r) })),
    executions: own(executions, (r) => ({ agent_name: r.agent_name, status: r.status, error_message: r.error_message, started_at: r.started_at, created_at: r.created_at })),
  };
}

export function detailProgress(data, now = Date.now()) {
  return buildProgress([data.item], detailRecords(data), now)[0];
}

// The step the page opens on: the first one that is not done, otherwise the Hindi script.
export function defaultStep(row) {
  if (!row) return 'brief';
  if (row.status?.group === 'attention' && row.status?.label === 'Last run failed') return 'history';
  return STEPS.find((s) => row.steps[s.key] !== 'done')?.key || 'hindi';
}

const LABELS = {
  APPROVED_FOR_RESEARCH: ['Approved for research', 'green'],
  APPROVED_FOR_RESEARCH_WITH_EXCLUSIONS: ['Approved, some claims left out', 'green'],
  APPROVED_FOR_HANDOFF: ['Approved', 'green'],
  NEEDS_SOURCE_VERIFICATION: ['Sources not yet checked', 'amber'],
  REVISION_REQUIRED: ['Needs revision', 'amber'],
  NEEDS_REVISION: ['Needs revision', 'amber'],
  READY_FOR_AGENT04: ['Ready', 'green'],
  READY_FOR_AGENT05: ['Passed', 'green'],
  READY_FOR_AGENT05_WITH_EXCLUSIONS: ['Passed, some findings left out', 'green'],
  READY_FOR_AGENT06: ['Ready', 'green'],
  READY_FOR_AGENT07: ['Ready', 'green'],
  APPROVED: ['Approved', 'green'],
  PASS: ['Passed', 'green'],
  COMPLETED: ['Finished', 'green'],
  RUNNING: ['Running', 'blue'],
  FAILED: ['Failed', 'red'],
  FAIL: ['Failed', 'red'],
  BLOCKED: ['Blocked', 'red'],
  REJECTED: ['Rejected', 'red'],
  PENDING: ['Not done', 'grey'],
};

// Plain words for an agent status code. The code itself stays available as a tooltip.
export function friendlyStatus(code) {
  if (!code) return { label: '—', tone: 'grey', code: '' };
  const hit = LABELS[code];
  if (hit) return { label: hit[0], tone: hit[1], code };
  const words = String(code).toLowerCase().replaceAll('_', ' ');
  return { label: words[0].toUpperCase() + words.slice(1), tone: 'grey', code };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "24 Nov, 2:31 AM" (the year is added when it is not the current year). Local time.
export function fmtWhen(value, now = Date.now()) {
  const d = value instanceof Date ? value : new Date(value);
  if (!value || Number.isNaN(d.getTime())) return '—';
  const year = d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`;
  const h = d.getHours() % 12 || 12;
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year}, ${h}:${m} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
}

const pct = (x) => (x == null ? null : `${x}%`);

// One line per step, shown in the step list.
export function stepSummaries({ brief, research = [], reviews = {}, analyses = [], safety = [], strategies = [], scripts = [] }) {
  const out = {};
  out.brief = brief ? `Version ${brief.version}${brief.medical_risk_level ? ` · ${String(brief.medical_risk_level).toLowerCase()} medical risk` : ''}` : 'Not started';
  const dossier = research[0];
  const metrics = reviews[dossier?.id]?.findings?.metrics;
  out.research = !dossier
    ? 'Not started'
    : [`${(dossier.dossier?.evidence_sources || []).length} sources`, metrics ? `${metrics.accepted_claims} claims accepted` : 'not checked yet'].join(' · ');
  const a = analyses[0];
  out.analysis = a ? `${(a.dossier?.sections || []).reduce((n, s) => n + (s.findings?.length || 0), 0)} findings · support ${pct(a.dossier?.quality?.support_percent) ?? '—'}` : 'Not started';
  const s = safety[0];
  out.safety = s ? `${s.report?.quality?.passed_findings ?? '—'} of ${s.report?.quality?.findings_total ?? '—'} findings passed` : 'Not started';
  const st = strategies[0];
  out.strategy = st ? `${(st.report?.strategy?.sections || []).length} sections planned` : 'Not started';
  const sc = scripts[0];
  const hl = sc?.dossier?.scripts?.hinglish;
  out.script = sc ? (hl ? `${hl.word_count} words · about ${Math.ceil((hl.estimated_duration_seconds || 0) / 60)} min` : friendlyStatus(sc.script_status).label) : 'Not started';
  const hi = sc?.dossier?.scripts?.hindi;
  out.hindi = hi ? `${hi.word_count} words · about ${Math.ceil((hi.estimated_duration_seconds || 0) / 60)} min` : sc?.script_status === 'READY_FOR_AGENT07' ? 'Not made yet' : 'Needs the script first';
  out.history = '';
  return out;
}

// Plain narration text of one script, for the copy button.
export function scriptText(script) {
  if (!script) return '';
  const parts = [script.title, '', script.opening?.text || ''];
  for (const s of script.sections || []) {
    parts.push('', `${s.section_id} · ${s.heading}`);
    for (const line of s.lines || []) parts.push(line.text);
  }
  parts.push('', script.closing?.text || '');
  return parts.join('\n').trim();
}
