// Works out each topic's real progress from the records the agents saved.
// The old content_items stage/status fields are not updated by Agents 02-06, so they are not used here.

export const STEPS = [
  { key: 'brief', label: 'Topic brief', short: '01' },
  { key: 'research', label: 'Medical research', short: '02' },
  { key: 'analysis', label: 'Integrative analysis', short: '03' },
  { key: 'safety', label: 'Safety check', short: '04' },
  { key: 'strategy', label: 'Content strategy', short: '05' },
  { key: 'script', label: 'Script', short: '06' },
  { key: 'hindi', label: 'Hindi script', short: 'HI' },
];

// What to show while the first non-finished step is waiting to start.
const TODO = {
  brief: { label: 'New topic', next: 'Run Topic Research (Agent 01)' },
  research: { label: 'Topic brief ready', next: 'Run Medical Research (Agent 02)' },
  analysis: { label: 'Research approved', next: 'Run Integrative Analysis (Agent 03)' },
  safety: { label: 'Analysis ready', next: 'Run Safety Check (Agent 04)' },
  strategy: { label: 'Safety checked', next: 'Run Content Strategy (Agent 05)' },
  script: { label: 'Strategy ready', next: 'Run Script Writer (Agent 06)' },
  hindi: { label: 'Script ready', next: 'Make Hindi script' },
};

// What to show when a step finished but needs the owner's attention.
const ATTENTION = {
  research: { label: 'Research needs review', next: 'Review the medical research' },
  analysis: { label: 'Analysis needs revision', next: 'Open the analysis and revise' },
  safety: { label: 'Safety check found problems', next: 'Open the safety report' },
  strategy: { label: 'Strategy needs revision', next: 'Open the strategy' },
  script: { label: 'Script needs revision', next: 'Open the script and revise' },
};

export const RUNNING_WINDOW_MS = 20 * 60 * 1000;

const time = (x) => (x ? Date.parse(x) || 0 : 0);
const latest = (rows) => rows.reduce((a, b) => (time(b.created_at) > time(a?.created_at) ? b : a), null);

function groupBy(rows) {
  const map = new Map();
  for (const r of rows || []) {
    if (!r?.content_item_id) continue;
    if (!map.has(r.content_item_id)) map.set(r.content_item_id, []);
    map.get(r.content_item_id).push(r);
  }
  return map;
}

function stepStates(rec) {
  const s = {};
  s.brief = rec.briefs.length ? 'done' : 'todo';

  const dossier = latest(rec.research);
  if (!dossier) s.research = 'todo';
  else if (dossier.research_status === 'APPROVED_FOR_HANDOFF') s.research = 'done';
  else {
    const review = latest(rec.reviews.filter((r) => r.dossier_id === dossier.id));
    s.research = review?.decision === 'APPROVED' ? 'done' : 'attention';
  }

  const analysis = latest(rec.analyses);
  s.analysis = !analysis ? 'todo' : analysis.analysis_status === 'READY_FOR_AGENT04' ? 'done' : 'attention';

  const safety = latest(rec.safety);
  s.safety = !safety ? 'todo' : String(safety.safety_status || '').startsWith('READY_FOR_AGENT05') ? 'done' : 'attention';

  const strategy = latest(rec.strategies);
  s.strategy = !strategy ? 'todo' : strategy.strategy_status === 'READY_FOR_AGENT06' ? 'done' : 'attention';

  const script = latest(rec.scripts);
  s.script = !script ? 'todo' : script.script_status === 'READY_FOR_AGENT07' ? 'done' : 'attention';
  s.hindi = s.script === 'done' && script.hindi ? 'done' : 'todo';
  return s;
}

// items: content_items rows. records: { briefs, research, reviews, analyses, safety, strategies, scripts, executions }.
export function buildProgress(items, records = {}, now = Date.now()) {
  const by = Object.fromEntries(
    ['briefs', 'research', 'reviews', 'analyses', 'safety', 'strategies', 'scripts', 'executions'].map((k) => [k, groupBy(records[k])]),
  );
  return (items || []).map((item) => {
    const rec = Object.fromEntries(Object.keys(by).map((k) => [k, by[k].get(item.id) || []]));
    const steps = stepStates(rec);
    const done = STEPS.filter((x) => steps[x.key] === 'done').length;
    const outputs = ['briefs', 'research', 'reviews', 'analyses', 'safety', 'strategies', 'scripts'].flatMap((k) => rec[k]);
    const lastOutput = Math.max(0, ...outputs.map((r) => time(r.created_at)));
    const lastExec = latest(rec.executions);
    const updatedAt = Math.max(time(item.updated_at), time(item.created_at), lastOutput, time(lastExec?.created_at));

    let status;
    const firstOpen = STEPS.find((x) => steps[x.key] !== 'done');
    if (item.hold) status = { label: 'On hold', next: 'Open the topic and remove the hold', tone: 'grey', group: 'hold' };
    else if (lastExec?.status === 'RUNNING' && now - time(lastExec.started_at || lastExec.created_at) < RUNNING_WINDOW_MS)
      status = { label: 'Running', next: `${lastExec.agent_name || 'An agent'} is working…`, tone: 'blue', group: 'progress' };
    else if (lastExec?.status === 'FAILED' && time(lastExec.created_at) > lastOutput)
      status = { label: 'Last run failed', next: 'Open the topic and run the step again', tone: 'red', group: 'attention', error: lastExec.error_message || '', agent: lastExec.agent_name || '' };
    else if (!firstOpen) status = { label: 'Ready to record', next: 'Record the Hindi video', tone: 'green', group: 'ready' };
    else if (steps[firstOpen.key] === 'attention') status = { ...ATTENTION[firstOpen.key], tone: 'amber', group: 'attention' };
    else if (firstOpen.key === 'brief') status = { ...TODO.brief, tone: 'grey', group: 'new' };
    else status = { ...TODO[firstOpen.key], tone: firstOpen.key === 'hindi' ? 'teal' : 'blue', group: 'progress' };

    return { item, steps, done, total: STEPS.length, status, updatedAt };
  });
}

export const GROUPS = [
  { key: 'all', label: 'All' },
  { key: 'attention', label: 'Needs attention' },
  { key: 'progress', label: 'In progress' },
  { key: 'ready', label: 'Ready to record' },
  { key: 'new', label: 'New' },
  { key: 'hold', label: 'On hold' },
];

export function countGroups(rows) {
  const c = Object.fromEntries(GROUPS.map((g) => [g.key, 0]));
  for (const r of rows) {
    c.all++;
    c[r.status.group]++;
  }
  return c;
}

export function filterRows(rows, { group = 'all', query = '', sort = 'updated' } = {}) {
  const q = query.trim().toLowerCase();
  const out = rows.filter(
    (r) =>
      (group === 'all' || r.status.group === group) &&
      (!q || `${r.item.content_id} ${r.item.topic} ${r.item.content_pillar || ''} ${r.status.label}`.toLowerCase().includes(q)),
  );
  const cmp = {
    updated: (a, b) => b.updatedAt - a.updatedAt,
    progress: (a, b) => b.done - a.done || b.updatedAt - a.updatedAt,
    id: (a, b) => String(b.item.content_id).localeCompare(String(a.item.content_id), undefined, { numeric: true }),
    topic: (a, b) => String(a.item.topic).localeCompare(String(b.item.topic)),
  }[sort] || (() => 0);
  return out.sort(cmp);
}

export function timeAgo(ms, now = Date.now()) {
  if (!ms) return '—';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
