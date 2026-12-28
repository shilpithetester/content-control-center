'use client';

import { useEffect, useState } from 'react';
import { STEPS } from './progress.mjs';
import { defaultStep, friendlyStatus, fmtWhen, stepSummaries, scriptText, STEP_TABS } from './detail-model.mjs';

const STATE_TEXT = { done: 'Done', attention: 'Needs attention', todo: 'Not started' };
const STEP_ICON = { done: '✓', attention: '!', todo: '·' };

function Status({ code }) {
  const s = friendlyStatus(code);
  return (
    <span className={`uxPill tone-${s.tone}`} title={s.code}>
      {s.label}
    </span>
  );
}

function Tech({ summary = 'Technical details', value }) {
  return (
    <details className="tdTech">
      <summary>{summary}</summary>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}

const Ids = ({ ids }) => (ids?.length ? <small className="tdIds">{ids.join(', ')}</small> : null);

// A run button. When the step already has a result it asks first, because a re-run makes paid AI calls.
function RunButton({ label, done, disabled, running, onRun, primary }) {
  const [ask, setAsk] = useState(false);
  if (running) return <button type="button" className="secondary" disabled>Running…</button>;
  if (ask)
    return (
      <span className="tdConfirm" role="alert">
        This makes a new version with paid AI calls. The current one is kept.
        <button type="button" className="primary" onClick={() => (setAsk(false), onRun())}>Yes, run again</button>
        <button type="button" className="secondary" onClick={() => setAsk(false)}>Cancel</button>
      </span>
    );
  return (
    <button type="button" className={primary && !done ? 'primary' : 'secondary'} disabled={disabled} onClick={() => (done ? setAsk(true) : onRun())}>
      {done ? `${label} again` : label}
    </button>
  );
}

function Earlier({ items, children, noun = 'versions' }) {
  if (!items.length) return null;
  return (
    <details className="tdEarlier">
      <summary>
        Earlier {noun} ({items.length})
      </summary>
      {items.map((x) => (
        <details key={x.id} className="tdEarlierItem">
          <summary>
            {fmtWhen(x.created_at)} · <Status code={x._status} />
          </summary>
          {children(x)}
        </details>
      ))}
    </details>
  );
}

function StepHead({ title, status, when, children }) {
  return (
    <div className="tdStepHead">
      <div>
        <h3>{title}</h3>
        <p className="uxMuted">
          {status && <Status code={status} />} {when && <span>{fmtWhen(when)}</span>}
        </p>
      </div>
      <div className="tdStepActions">{children}</div>
    </div>
  );
}

const Msg = ({ text }) => (text ? <p className="tdMsg" role="status">{text}</p> : null);
const Empty = ({ children }) => <div className="uxEmptySmall">{children}</div>;
const ApprovalNote = () => <p className="tdNote">Research use only. Clinical approval is not granted and publishing is not allowed until a person reviews it.</p>;

/* ---------- step bodies ---------- */

function BriefBody({ brief, briefV2, ctx }) {
  return (
    <>
      <StepHead title="Topic brief" when={brief?.created_at}>
        <RunButton label="Run Topic Research (Agent 01)" done={!!brief} disabled={ctx.busy || ctx.item.hold} running={ctx.running.engine} onRun={ctx.actions.runEngine} primary />
      </StepHead>
      {!brief ? (
        <Empty>No topic brief yet. Agent 01 writes it from the topic name.</Empty>
      ) : (
        <div className="tdProse">
          <p><b>Summary:</b> {brief.topic_summary || '—'}</p>
          <p><b>Audience problem:</b> {brief.audience_problem || '—'}</p>
          <p><b>Why now:</b> {brief.why_now || '—'}</p>
          <p><b>Medical risk:</b> {brief.medical_risk_level || 'Not assessed'}{briefV2.medical_risk_rationale ? ` — ${briefV2.medical_risk_rationale}` : ''}</p>
          {briefV2.target_audience && <p><b>Target audience:</b> {briefV2.target_audience}</p>}
          {briefV2.integrative_health_scope && <p><b>Scope:</b> {briefV2.integrative_health_scope}</p>}
          {[['Content angles', brief.content_angles], ['Research questions', brief.research_questions], ['Search queries', brief.search_queries]].map(([name, entries]) => (
            <div key={name}>
              <h4>{name}</h4>
              {Array.isArray(entries) && entries.length ? <ol>{entries.map((e, i) => <li key={i}>{String(e)}</li>)}</ol> : <p className="uxMuted">None.</p>}
            </div>
          ))}
          {brief.differentiation_notes && <p><b>What makes it different:</b> {brief.differentiation_notes}</p>}
        </div>
      )}
    </>
  );
}

function ResearchDossier({ r, review }) {
  const f = review?.findings;
  const m = f?.metrics;
  return (
    <div className="tdProse">
      {f && (
        <div className="tdScore">
          <b>Automated evidence check: <Status code={f.status} /></b>
          <span>Sources found: {m.source_identity_percent}% · Abstracts read: {m.abstract_coverage_percent}% · Quotes matched: {m.verified_quote_percent}% · Claims supported: {m.supported_claim_percent}% (needs 80%)</span>
          <span>{m.accepted_claims} claims accepted, {m.excluded_claims} left out · {f.research_handoff_allowed ? 'Sent on to the analysis' : 'Needs revision before the analysis'}</span>
        </div>
      )}
      <p><b>Summary:</b> {r.dossier?.medical_summary || '—'}</p>
      <h4>Sources ({(r.dossier?.evidence_sources || []).length})</h4>
      <ol>
        {(r.dossier?.evidence_sources || []).map((s, i) => (
          <li key={i}>
            <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title || s.source_id}</a>
            <small className="tdIds"> {[s.publisher_or_journal, s.publication_date].filter(Boolean).join(' · ')}</small>
          </li>
        ))}
      </ol>
      <h4>Claims ({(r.dossier?.medical_claims || []).length})</h4>
      <ol>
        {(r.dossier?.medical_claims || []).map((c, i) => (
          <li key={c.claim_id || i}>
            {c.statement || c.claim || JSON.stringify(c)} <Ids ids={[c.claim_id, ...(c.source_ids || [])].filter(Boolean)} />
            {c.applicable_population && <small className="tdSub">Applies to: {c.applicable_population}</small>}
          </li>
        ))}
      </ol>
      {[['contraindications', 'When not to apply'], ['drug_interactions_or_precautions', 'Medicine interactions and precautions'], ['vulnerable_populations', 'People who need extra care'], ['red_flags', 'Red flags'], ['evidence_gaps', 'Gaps in the evidence']].map(([k, label]) =>
        (r.dossier?.[k] || []).length ? (
          <div key={k}>
            <h4>{label}</h4>
            <ul>{r.dossier[k].map((x, i) => <li key={i}>{typeof x === 'string' ? x : x.statement || x.text || JSON.stringify(x)}</li>)}</ul>
          </div>
        ) : null,
      )}
      {f && <Tech summary="Claim checks (technical)" value={{ checks: f.claims, handoff: f.handoff }} />}
    </div>
  );
}

function ResearchBody({ ctx }) {
  const { research, researchReviews } = ctx.data;
  const r = research[0];
  const review = researchReviews[r?.id];
  return (
    <>
      <StepHead title="Medical research" status={review?.findings?.status || r?.research_status} when={r?.created_at}>
        <RunButton label="Check the evidence" done={!!review} disabled={ctx.busy || !r || ctx.item.hold} running={ctx.running.research} onRun={() => ctx.actions.reviewResearch(r.id)} primary={!review} />
        <RunButton label="Run Medical Research (Agent 02)" done={!!r} disabled={ctx.busy || !ctx.data.brief || ctx.item.hold} running={false} onRun={ctx.actions.runResearch} primary />
      </StepHead>
      <Msg text={ctx.msgs.research} />
      {!r ? <Empty>No research yet. It needs the topic brief.</Empty> : <ResearchDossier r={r} review={review} />}
      <Earlier items={research.slice(1).map((x) => ({ ...x, _status: x.research_status }))}>{(x) => <ResearchDossier r={x} review={researchReviews[x.id]} />}</Earlier>
    </>
  );
}

function AnalysisOne({ a }) {
  return (
    <div className="tdProse">
      <p className="uxMuted">Support {a.dossier?.quality?.support_percent ?? '—'}% · Citations intact {a.dossier?.quality?.citation_integrity_percent ?? '—'}%</p>
      {(a.dossier?.sections || []).map((section) => (
        <div key={section.domain}>
          <h4 className="tdCap">{section.domain.replaceAll('_', ' ')}</h4>
          <ul>
            {section.findings.map((f) => (
              <li key={f.id}>
                {f.statement} <Ids ids={f.source_ids} />
                <small className="tdSub">Applies to: {f.applicable_populations.join('; ') || 'see the source'}{f.limitations.length ? ` · Limits: ${f.limitations.join('; ')}` : ''}</small>
              </li>
            ))}
          </ul>
          {section.gaps.length > 0 && <p className="uxMuted">Gaps: {section.gaps.join('; ')}</p>}
        </div>
      ))}
      <Tech value={{ provenance: a.dossier?.provenance, quality: a.dossier?.quality, input_review: a.research_review_id, handoff: a.dossier?.agent04_handoff }} />
    </div>
  );
}

function AnalysisBody({ ctx }) {
  const { analyses, research, researchReviews } = ctx.data;
  const a = analyses[0];
  return (
    <>
      <StepHead title="Integrative analysis" status={a?.analysis_status} when={a?.created_at}>
        <RunButton label="Run Integrative Analysis (Agent 03)" done={!!a} disabled={ctx.busy || ctx.item.hold || !researchReviews[research[0]?.id]?.findings?.research_handoff_allowed} running={ctx.running.analysis} onRun={ctx.actions.runAnalysis} primary />
      </StepHead>
      <Msg text={ctx.msgs.analysis} />
      {!a ? <Empty>No analysis yet. It needs approved research.</Empty> : <AnalysisOne a={a} />}
      <Earlier items={analyses.slice(1).map((x) => ({ ...x, _status: x.analysis_status }))}>{(x) => <AnalysisOne a={x} />}</Earlier>
    </>
  );
}

function SafetyOne({ r }) {
  const list = r.report?.claim_decisions || [];
  return (
    <div className="tdProse">
      <p className="uxMuted">{r.report?.quality?.passed_findings}/{r.report?.quality?.findings_total} findings passed · {r.report?.quality?.review_coverage_percent}% reviewed</p>
      <ul className="tdDecisions">
        {list.map((d) => (
          <li key={d.finding_id}>
            <Status code={d.decision} /> {d.statement} <Ids ids={d.source_ids} />
            <small className="tdSub">{d.reason}</small>
            {d.deterministic_failures.length > 0 && <small className="tdSub tdBad">{d.deterministic_failures.join('; ')}</small>}
          </li>
        ))}
      </ul>
      {(r.report?.safety_boundaries?.prohibited_statements || []).length > 0 && (
        <>
          <h4>The video must not say</h4>
          <ul>{r.report.safety_boundaries.prohibited_statements.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </>
      )}
      {(r.report?.safety_boundaries?.unresolved_evidence_gaps || []).length > 0 && (
        <>
          <h4>Open evidence gaps</h4>
          <ul>{r.report.safety_boundaries.unresolved_evidence_gaps.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </>
      )}
      <Tech value={{ input_analysis: r.analysis_id, provenance: r.report?.provenance, iterations: r.report?.iterations, checks: list.map((d) => ({ id: d.finding_id, checks: d.checks })), handoff: r.report?.agent05_handoff }} />
    </div>
  );
}

function SafetyBody({ ctx }) {
  const { safetyReports, analyses } = ctx.data;
  const r = safetyReports[0];
  return (
    <>
      <StepHead title="Safety check" status={r?.safety_status} when={r?.created_at}>
        <RunButton label="Run Safety Check (Agent 04)" done={!!r} disabled={ctx.busy || ctx.item.hold || analyses[0]?.analysis_status !== 'READY_FOR_AGENT04'} running={ctx.running.safety} onRun={ctx.actions.runSafety} primary />
      </StepHead>
      <Msg text={ctx.msgs.safety} />
      {!r ? <Empty>No safety check yet. It needs a ready analysis.</Empty> : <SafetyOne r={r} />}
      <Earlier items={safetyReports.slice(1).map((x) => ({ ...x, _status: x.safety_status }))}>{(x) => <SafetyOne r={x} />}</Earlier>
    </>
  );
}

function StrategyOne({ r }) {
  const s = r.report?.strategy || {};
  return (
    <div className="tdProse">
      <p><b>Angle:</b> {s.angle}</p>
      <p><b>Objective:</b> {s.objective}</p>
      <p><b>Audience problem:</b> {s.audience_problem}</p>
      <div className="tdLangGrid">
        {['hinglish', 'english'].map((lang) => {
          const L = r.report?.languages?.[lang] || {};
          return (
            <div key={lang} className="tdLangCard">
              <h4>{lang === 'hinglish' ? 'Hinglish' : 'English'} video</h4>
              <p><b>Title ideas:</b></p>
              <ul>{(L.titles || []).map((t, i) => <li key={i}>{t}</li>)}</ul>
              <p><b>Hook:</b> {L.hook}</p>
              <p><b>Thumbnail text:</b> {L.thumbnail_text}</p>
              <p><b>Description:</b> {L.description}</p>
              <p><b>Call to action:</b> {L.cta}</p>
            </div>
          );
        })}
      </div>
      <h4>Video outline</h4>
      <ol>
        {(s.sections || []).map((x) => (
          <li key={x.section_id}>
            <b>{x.heading}</b> — {x.purpose}
            <small className="tdSub">Visual: {x.visual_direction}</small>
          </li>
        ))}
      </ol>
      <p className="uxMuted">Keywords (estimates, not search data): {(s.keywords || []).join(', ')}</p>
      <Tech value={{ input_safety_report: r.safety_report_id, boundaries: r.report?.safety_boundaries, audit: r.report?.independent_audit, handoff: r.report?.agent06_handoff }} />
    </div>
  );
}

function StrategyBody({ ctx }) {
  const { strategyReports, safetyReports, analyses } = ctx.data;
  const r = strategyReports[0];
  const ready = safetyReports.find((x) => x.analysis_id === analyses[0]?.id)?.safety_status?.startsWith('READY_FOR_AGENT05');
  return (
    <>
      <StepHead title="Content strategy" status={r?.strategy_status} when={r?.created_at}>
        <RunButton label="Run Content Strategy (Agent 05)" done={!!r} disabled={ctx.busy || ctx.item.hold || !ready} running={ctx.running.strategy} onRun={ctx.actions.runStrategy} primary />
      </StepHead>
      <Msg text={ctx.msgs.strategy} />
      {!r ? <Empty>No strategy yet. It needs a passed safety check.</Empty> : <StrategyOne r={r} />}
      <Earlier items={strategyReports.slice(1).map((x) => ({ ...x, _status: x.strategy_status }))}>{(x) => <StrategyOne r={x} />}</Earlier>
    </>
  );
}

const LANG_NAME = { hindi: 'Hindi', hinglish: 'Hinglish', english: 'English' };

function ScriptOne({ d, lang: wanted }) {
  const langs = ['hindi', 'hinglish', 'english'].filter((l) => d.dossier?.scripts?.[l]);
  const [lang, setLang] = useState(langs.includes(wanted) ? wanted : langs[0]);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (langs.includes(wanted)) setLang(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, d.id]);
  const script = d.dossier?.scripts?.[lang];
  if (!script) return <Empty>This version has no script text.</Empty>;
  async function copy() {
    try {
      await navigator.clipboard.writeText(scriptText(script));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="tdProse">
      <div className="tdLangBar">
        <div className="uxChips" role="tablist" aria-label="Script language">
          {langs.map((l) => (
            <button key={l} type="button" role="tab" aria-selected={lang === l} className={`uxChip ${lang === l ? 'isOn' : ''}`} onClick={() => setLang(l)}>
              {LANG_NAME[l]}
            </button>
          ))}
        </div>
        <button type="button" className="secondary" onClick={copy}>{copied ? 'Copied ✓' : 'Copy script'}</button>
      </div>
      <h3 lang={lang === 'hindi' ? 'hi' : undefined} className="tdScriptTitle">{script.title}</h3>
      <p className="uxMuted">
        {script.word_count} words · about {Math.ceil((script.estimated_duration_seconds || 0) / 60)} min to read aloud
        {lang === 'hindi' && d.dossier?.hindi_edition?.quality && ` · ${d.dossier.hindi_edition.quality.passed}/${d.dossier.hindi_edition.quality.items} checks passed · grey lines are the Hinglish captions`}
      </p>
      <div className="tdScript" lang={lang === 'hindi' ? 'hi' : undefined}>
        <h4>Opening</h4>
        <p>{script.opening?.text}</p>
        {(script.sections || []).map((s) => (
          <section key={s.section_id}>
            <h4>{s.section_id} · {s.heading}</h4>
            {s.lines.map((line, j) => (
              <p key={j}>
                {line.text}
                {line.text_latn && <small className="tdLatn" lang="hi-Latn">{line.text_latn}</small>}
              </p>
            ))}
            {(s.onscreen?.length > 0 || s.visual_cue || s.voice_direction) && (
              <div className="tdCues">
                {s.onscreen?.length > 0 && <span><b>On screen:</b> {s.onscreen.map((x) => x.text).join(' · ')}</span>}
                {s.visual_cue && <span><b>Visual:</b> {s.visual_cue}</span>}
                {s.voice_direction && <span><b>Voice:</b> {s.voice_direction}</span>}
              </div>
            )}
          </section>
        ))}
        <h4>Closing</h4>
        <p>{script.closing?.text}</p>
      </div>
      <Tech summary="Evidence links, checks and the Agent 07 packet (technical)" value={{ quality: d.dossier?.quality, script_audit: d.dossier?.script_audit, parity_audit: d.dossier?.parity_audit, boundaries: d.dossier?.safety_boundaries, input_strategy: d.strategy_report_id, handoff: d.dossier?.agent07_handoff }} />
    </div>
  );
}

function ScriptBody({ ctx, hindiStep }) {
  const { scriptDossiers, strategyReports, safetyReports, analyses } = ctx.data;
  const d = scriptDossiers[0];
  const hasHindi = !!d?.dossier?.scripts?.hindi;
  const safe = safetyReports.find((x) => x.analysis_id === analyses[0]?.id);
  const ready = strategyReports.find((x) => x.safety_report_id === safe?.id)?.strategy_status === 'READY_FOR_AGENT06';
  const canHindi = d?.script_status === 'READY_FOR_AGENT07' && !hasHindi;
  return (
    <>
      <StepHead title={hindiStep ? 'Hindi script' : 'Script'} status={d?.script_status} when={d?.created_at}>
        {canHindi && (
          <button type="button" className="primary" disabled={ctx.busy || ctx.item.hold} onClick={() => ctx.actions.runHindi(d.id)}>
            {ctx.running.script ? 'Writing Hindi script…' : 'Make Hindi script'}
          </button>
        )}
        <RunButton label="Run Script Writer (Agent 06)" done={!!d} disabled={ctx.busy || ctx.item.hold || !ready} running={ctx.running.script && !canHindi} onRun={ctx.actions.runScript} primary={!d} />
      </StepHead>
      <Msg text={ctx.msgs.script} />
      {canHindi && hindiStep && <p className="tdNote">The English master script is ready. “Make Hindi script” writes the Devanagari version with Hinglish captions. It takes about 2 minutes and uses paid AI calls.</p>}
      {!d ? <Empty>No script yet. It needs a ready content strategy.</Empty> : <ScriptOne d={d} lang={hindiStep ? 'hindi' : 'hinglish'} />}
      <Earlier items={scriptDossiers.slice(1).map((x) => ({ ...x, _status: x.script_status }))}>{(x) => <ScriptOne d={x} lang="hinglish" />}</Earlier>
    </>
  );
}

function HistoryBody({ ctx }) {
  const runs = ctx.data.executions;
  return (
    <>
      <StepHead title="Run history" />
      {!runs.length ? (
        <Empty>No agent runs yet.</Empty>
      ) : (
        <ul className="tdRuns">
          {runs.map((x) => (
            <li key={x.id}>
              <Status code={x.status} />
              <span>
                <b>{x.agent_name || x.agent_code}</b>
                <small className="tdSub">{fmtWhen(x.created_at)}{x.model ? ` · ${x.model}` : ''}</small>
                {x.error_message && <small className="tdSub tdBad">{x.error_message}</small>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ---------- page ---------- */

function nextAction(row, ctx) {
  if (!row) return null;
  const { actions, data } = ctx;
  const latestScript = data.scriptDossiers[0];
  if (row.status.group === 'hold') return { label: 'Remove the hold', run: () => actions.act('RESEARCH_AGAIN') };
  if (row.status.label === 'Running') return { label: 'Running…', disabled: true };
  if (row.status.label === 'Last run failed') return { label: 'See what failed', go: 'history' };
  if (row.status.group === 'ready') return { label: 'Open the Hindi script', go: 'hindi' };
  const open = STEPS.find((s) => row.steps[s.key] !== 'done');
  if (!open) return null;
  if (row.steps[open.key] === 'attention') return { label: row.status.next, go: open.key };
  const runs = {
    brief: actions.runEngine,
    research: actions.runResearch,
    analysis: actions.runAnalysis,
    safety: actions.runSafety,
    strategy: actions.runStrategy,
    script: actions.runScript,
    hindi: latestScript ? () => actions.runHindi(latestScript.id) : null,
  };
  return { label: row.status.next, run: runs[open.key], go: open.key, paid: open.key === 'hindi' ? 'Uses paid AI calls and takes about 2 minutes.' : open.key === 'brief' ? 'Uses paid AI calls.' : 'Starts paid AI calls. The next agents run on their own when this one passes.' };
}

export function TopicDetail(props) {
  const { item, row, ready, tab, setTab, onBack, actions, running, msgs, data, onError } = props;
  const busy = Object.values(running).some(Boolean);
  const ctx = { item, data, actions, running, msgs, busy };
  const step = STEP_TABS.includes(tab) ? tab : null;
  // Open on the step that needs doing, once the topic's data has loaded.
  useEffect(() => {
    if (ready && !step) setTab(defaultStep(row));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, item.id, step]);
  const summaries = stepSummaries({ brief: data.brief, research: data.research, reviews: data.researchReviews, analyses: data.analyses, safety: data.safetyReports, strategies: data.strategyReports, scripts: data.scriptDossiers });
  const next = ready ? nextAction(row, ctx) : null;
  const current = step || (ready ? defaultStep(row) : null);

  const body = {
    brief: <BriefBody brief={data.brief} briefV2={data.briefV2} ctx={ctx} />,
    research: <ResearchBody ctx={ctx} />,
    analysis: <AnalysisBody ctx={ctx} />,
    safety: <SafetyBody ctx={ctx} />,
    strategy: <StrategyBody ctx={ctx} />,
    script: <ScriptBody ctx={ctx} />,
    hindi: <ScriptBody ctx={ctx} hindiStep />,
    history: <HistoryBody ctx={ctx} />,
  }[current];

  return (
    <div className="uxPage tdPage">
      <button type="button" className="uxLink tdBack" onClick={onBack}>← Pipeline Board</button>
      <header className="card tdHeader">
        <div className="tdTitleRow">
          <div className="tdTitle">
            <span className="uxId">{item.content_id}{item.content_pillar ? ` · ${item.content_pillar}` : ''}</span>
            <h2>{item.topic}</h2>
          </div>
          {row && <span className={`uxPill tone-${row.status.tone}`}>{row.status.label}</span>}
        </div>
        {row && (
          <div className="tdProgress">
            <div className="uxSteps" aria-label={`${row.done} of ${row.total} steps done`}>
              {STEPS.map((s) => (
                <span key={s.key} className={`uxStep is-${row.steps[s.key]}`} title={`${s.label}: ${STATE_TEXT[row.steps[s.key]].toLowerCase()}`}>{s.short}</span>
              ))}
            </div>
            <span className="uxMuted">{row.done} of {row.total} steps done</span>
          </div>
        )}
        {row?.status.error && <p className="tdBad">Last error: {row.status.error}</p>}
        <Msg text={msgs.general} />
        {next && (
          <div className="tdNext">
            <span className="tdNextLabel">Next step</span>
            {next.run ? (
              <button type="button" className="primary" disabled={busy || item.hold || next.disabled} onClick={() => { if (next.go) setTab(next.go); Promise.resolve(next.run()).catch((e) => onError(e)); }}>
                {busy ? 'Working…' : next.label}
              </button>
            ) : next.go ? (
              <button type="button" className="primary" onClick={() => setTab(next.go)}>{next.label}</button>
            ) : (
              <button type="button" className="primary" disabled>{next.label}</button>
            )}
            {next.paid && !busy && <span className="uxMuted">{next.paid}</span>}
          </div>
        )}
        {item.hold && <p className="tdNote">This topic is on hold. Agents won’t run until the hold is removed.</p>}
      </header>

      <div className="tdLayout">
        <nav className="card tdSteps" aria-label="Steps">
          {STEPS.map((s) => {
            const st = row?.steps[s.key] || 'todo';
            return (
              <button key={s.key} type="button" className={`tdStepBtn ${current === s.key ? 'isOn' : ''}`} aria-current={current === s.key ? 'step' : undefined} onClick={() => setTab(s.key)}>
                <span className={`uxStep is-${st}`}>{STEP_ICON[st]}</span>
                <span className="tdStepText">
                  <b>{s.short === 'HI' ? '' : `${s.short} · `}{s.label}</b>
                  <small>{ready ? summaries[s.key] || STATE_TEXT[st] : '…'}</small>
                </span>
              </button>
            );
          })}
          <button type="button" className={`tdStepBtn ${current === 'history' ? 'isOn' : ''}`} onClick={() => setTab('history')}>
            <span className="uxStep">≡</span>
            <span className="tdStepText">
              <b>Run history</b>
              <small>{data.executions.length} runs</small>
            </span>
          </button>
          <p className="tdLater">Video steps 07–10 (visuals, production, assets, assembly) are not built yet.</p>
        </nav>
        <section className="card tdBody" aria-live="polite">
          {!ready ? <Empty>Loading the topic…</Empty> : body}
        </section>
      </div>

      <details className="card tdAdvanced">
        <summary>Advanced: hold, approval and lock</summary>
        <p className="uxMuted">These change the topic’s record only. They don’t run any agent.</p>
        <div className="tdAdvActions">
          {item.hold ? (
            <button type="button" className="secondary" onClick={() => actions.act('RESEARCH_AGAIN')}>Remove hold</button>
          ) : (
            <button type="button" className="secondary" onClick={() => actions.act('HOLD')}>Put on hold</button>
          )}
          <button type="button" className="secondary" onClick={() => actions.act('APPROVE_CONTENT')}>Mark medically approved</button>
          <button type="button" className="danger" onClick={() => actions.act('REJECT_CONTENT')}>Mark rejected</button>
          <button type="button" className="secondary" onClick={() => actions.act('LOCK_CONTENT')}>Lock content</button>
        </div>
        <p className="uxMuted">Lock needs all four review gates passed. These older record fields are not updated by Agents 02–06:</p>
        <p className="tdLegacy">
          Status {item.overall_status || '—'} · Stage {item.current_stage || '—'} · Evidence gate {item.evidence_gate || '—'} · Safety gate {item.safety_gate || '—'} · Content QA {item.content_qa_gate || '—'} · Human review {item.human_medical_review || '—'} · Lock {item.content_lock || '—'}
        </p>
      </details>
    </div>
  );
}
