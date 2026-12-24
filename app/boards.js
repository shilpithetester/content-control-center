'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { STEPS, GROUPS, countGroups, filterRows, timeAgo } from './progress.mjs';

function StatusPill({ status }) {
  return <span className={`uxPill tone-${status.tone}`}>{status.label}</span>;
}

function StepDots({ row }) {
  return (
    <div className="uxSteps" aria-label={`${row.done} of ${row.total} steps done`}>
      {STEPS.map((s) => {
        const st = row.steps[s.key];
        return (
          <span key={s.key} className={`uxStep is-${st}`} title={`${s.label}: ${st === 'done' ? 'done' : st === 'attention' ? 'needs attention' : 'not started'}`}>
            {s.short}
          </span>
        );
      })}
    </div>
  );
}

export function NewTopicButton({ onOpen }) {
  return (
    <button type="button" className="primary uxNewBtn" onClick={onOpen}>
      + New topic
    </button>
  );
}

export function NewTopicDialog({ open, onClose, onCreate }) {
  const [topic, setTopic] = useState('');
  const [pillar, setPillar] = useState('');
  const [priority, setPriority] = useState(80);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = busy ? () => {} : onClose;
  useEffect(() => {
    if (!open) return;
    setError('');
    const t = setTimeout(() => input.current?.focus(), 0);
    const onKey = (e) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  if (!open) return null;
  async function submit(e) {
    e.preventDefault();
    if (!topic.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await onCreate({ topic: topic.trim(), pillar: pillar.trim(), priority: Number(priority) || 0 });
      setTopic('');
      setPillar('');
      setPriority(80);
      onClose();
    } catch (err) {
      setError(err?.message || 'Could not create the topic');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="uxModalBack" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form className="uxModal" role="dialog" aria-modal="true" aria-labelledby="newTopicTitle" onSubmit={submit}>
        <h3 id="newTopicTitle">New topic</h3>
        <p className="uxMuted">Name a health topic. The agents research it, check it for safety and write the script.</p>
        <label>
          Topic
          <input ref={input} placeholder="e.g. Reducing salt to control high blood pressure" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} />
        </label>
        <label>
          Content pillar <span className="uxOptional">optional</span>
          <input placeholder="e.g. Heart health" value={pillar} onChange={(e) => setPillar(e.target.value)} maxLength={80} />
        </label>
        <details className="uxMore">
          <summary>More options</summary>
          <label>
            Priority (0–100)
            <input type="number" min="0" max="100" value={priority} onChange={(e) => setPriority(e.target.value)} />
            <small className="uxMuted">Higher numbers mean more important. Most topics can stay at 80.</small>
          </label>
        </details>
        {error && <div className="uxError">{error}</div>}
        <div className="uxModalActions">
          <button type="button" className="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!topic.trim() || busy}>
            {busy ? 'Creating…' : 'Create topic'}
          </button>
        </div>
      </form>
    </div>
  );
}

function TopicList({ rows, onOpen, empty, now, showError }) {
  if (!rows.length) return <div className="uxEmptySmall">{empty}</div>;
  return (
    <ul className="uxList">
      {rows.map((r) => (
        <li key={r.item.id}>
          <button type="button" onClick={() => onOpen(r.item.id)}>
            <span className="uxListMain">
              <span className="uxId">{r.item.content_id}</span>
              <span className="uxTopic">{r.item.topic}</span>
            </span>
            <span className="uxListMeta">
              <StatusPill status={r.status} />
              <span className="uxNext">{r.status.next}</span>
              {showError && r.status.error && <span className="uxErrText">{r.status.error.slice(0, 140)}</span>}
            </span>
            <span className="uxWhen">{timeAgo(r.updatedAt, now)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function DashboardView({ rows, loading, onOpen, onNew, onFilter, now }) {
  const counts = countGroups(rows);
  const attention = filterRows(rows, { group: 'attention' }).slice(0, 5);
  const ready = filterRows(rows, { group: 'ready' }).slice(0, 5);
  const recent = filterRows(rows, { sort: 'updated' }).slice(0, 6);
  const stats = [
    { key: 'all', label: 'Topics', hint: 'All your topics', value: counts.all },
    { key: 'attention', label: 'Needs your attention', hint: 'Waiting for you', value: counts.attention, tone: counts.attention ? 'amber' : '' },
    { key: 'progress', label: 'In progress', hint: 'Agents still working', value: counts.progress },
    { key: 'ready', label: 'Ready to record', hint: 'Hindi script ready', value: counts.ready, tone: counts.ready ? 'green' : '' },
  ];
  return (
    <div className="uxPage">
      <div className="uxPageHead">
        <div>
          <h2>Dashboard</h2>
          <p className="uxMuted">What needs you today, and what's ready to record.</p>
        </div>
        <NewTopicButton onOpen={onNew} />
      </div>
      {!rows.length && !loading ? (
        <div className="card uxEmptyBig">
          <h3>No topics yet</h3>
          <p className="uxMuted">Add your first health topic and the agents will research it and write the script.</p>
          <NewTopicButton onOpen={onNew} />
        </div>
      ) : (
        <>
          <div className="uxStats">
            {stats.map((s) => (
              <button type="button" key={s.key} className={`card uxStat ${s.tone ? 'tone-' + s.tone : ''}`} onClick={() => onFilter(s.key)} title={`Show ${s.label.toLowerCase()} on the Pipeline Board`}>
                <span className="uxStatValue">{loading && !rows.length ? '…' : s.value}</span>
                <span className="uxStatLabel">{s.label}</span>
                <span className="uxStatHint">{s.hint} →</span>
              </button>
            ))}
          </div>
          <div className="uxColumns">
            <section className="card uxSection">
              <div className="uxSectionHead">
                <h3>Needs your attention</h3>
                {counts.attention > attention.length && <button type="button" className="uxLink" onClick={() => onFilter('attention')}>See all {counts.attention}</button>}
              </div>
              <TopicList rows={attention} onOpen={onOpen} now={now} showError empty="Nothing is waiting for you." />
            </section>
            <section className="card uxSection">
              <div className="uxSectionHead">
                <h3>Ready to record</h3>
                {counts.ready > ready.length && <button type="button" className="uxLink" onClick={() => onFilter('ready')}>See all {counts.ready}</button>}
              </div>
              <TopicList rows={ready} onOpen={onOpen} now={now} empty="No Hindi script is ready yet." />
            </section>
          </div>
          <section className="card uxSection">
            <div className="uxSectionHead">
              <h3>Recently updated</h3>
              <button type="button" className="uxLink" onClick={() => onFilter('all')}>Open Pipeline Board →</button>
            </div>
            <TopicList rows={recent} onOpen={onOpen} now={now} empty="No recent activity." />
          </section>
        </>
      )}
    </div>
  );
}

export function PipelineBoard({ rows, loading, onOpen, onNew, group, setGroup, now, selectedId }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('updated');
  const counts = useMemo(() => countGroups(rows), [rows]);
  const shown = useMemo(() => filterRows(rows, { group, query, sort }), [rows, group, query, sort]);
  return (
    <div className="uxPage">
      <div className="uxPageHead">
        <div>
          <h2>Pipeline Board</h2>
          <p className="uxMuted">
            {counts.all} topic{counts.all === 1 ? '' : 's'}. Click a topic to open it.
          </p>
        </div>
        <NewTopicButton onOpen={onNew} />
      </div>
      <div className="card uxToolbar">
        <input type="search" className="uxSearch" placeholder="Search by topic, ID or status…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search topics" />
        <div className="uxChips" role="tablist" aria-label="Filter by status">
          {GROUPS.filter((g) => g.key === 'all' || counts[g.key] || g.key === group).map((g) => (
            <button type="button" role="tab" aria-selected={group === g.key} key={g.key} className={`uxChip ${group === g.key ? 'isOn' : ''}`} onClick={() => setGroup(g.key)}>
              {g.label} <b>{counts[g.key]}</b>
            </button>
          ))}
        </div>
        <label className="uxSort">
          Sort
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="updated">Recently updated</option>
            <option value="progress">Most progress</option>
            <option value="id">Newest ID</option>
            <option value="topic">Topic A–Z</option>
          </select>
        </label>
      </div>
      <div className="card uxTableCard">
        <table className="uxTable">
          <thead>
            <tr>
              <th>ID</th>
              <th>Topic</th>
              <th>Progress</th>
              <th>Status</th>
              <th>Next step</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.item.id} className={selectedId === r.item.id ? 'selectedRow' : ''} onClick={() => onOpen(r.item.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen(r.item.id))} tabIndex={0} aria-label={`Open ${r.item.content_id} ${r.item.topic}`}>
                <td data-label="ID" className="uxId">{r.item.content_id}</td>
                <td data-label="Topic" className="uxTopicCell">
                  {r.item.topic}
                  {r.item.content_pillar && <small>{r.item.content_pillar}</small>}
                </td>
                <td data-label="Progress">
                  <StepDots row={r} />
                </td>
                <td data-label="Status">
                  <StatusPill status={r.status} />
                </td>
                <td data-label="Next step" className="uxNext" title={r.status.error || ''}>
                  {r.status.next}
                </td>
                <td data-label="Updated" className="uxWhen">{timeAgo(r.updatedAt, now)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && (
          <div className="uxEmptySmall">
            {loading && !rows.length ? 'Loading topics…' : rows.length ? 'No topics match this filter.' : 'No topics yet. Use “+ New topic” to add one.'}
            {rows.length > 0 && (group !== 'all' || query) && (
              <button type="button" className="uxLink" onClick={() => (setGroup('all'), setQuery(''))}>
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>
      <p className="uxLegend">
        Progress: {STEPS.map((s) => `${s.short} ${s.label}`).join(' · ')}. <span className="uxStep is-done">✓</span> done <span className="uxStep is-attention">!</span> needs attention <span className="uxStep is-todo">·</span> not started
      </p>
    </div>
  );
}
