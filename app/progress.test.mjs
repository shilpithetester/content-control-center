import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProgress, countGroups, filterRows, timeAgo, RUNNING_WINDOW_MS } from './progress.mjs';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const at = (min) => new Date(NOW - min * 60000).toISOString();
const item = (id, extra = {}) => ({ id, content_id: id.toUpperCase(), topic: `Topic ${id}`, created_at: at(10000), updated_at: at(10000), hold: false, ...extra });

const full = (id, hindi = true) => ({
  briefs: [{ content_item_id: id, created_at: at(900) }],
  research: [{ id: id + 'd', content_item_id: id, research_status: 'NEEDS_SOURCE_VERIFICATION', created_at: at(800) }],
  reviews: [{ dossier_id: id + 'd', content_item_id: id, decision: 'APPROVED', created_at: at(790) }],
  analyses: [{ content_item_id: id, analysis_status: 'READY_FOR_AGENT04', created_at: at(700) }],
  safety: [{ content_item_id: id, safety_status: 'READY_FOR_AGENT05_WITH_EXCLUSIONS', created_at: at(600) }],
  strategies: [{ content_item_id: id, strategy_status: 'READY_FOR_AGENT06', created_at: at(500) }],
  scripts: [
    { content_item_id: id, script_status: 'REVISION_REQUIRED', created_at: at(450) },
    { content_item_id: id, script_status: 'READY_FOR_AGENT07', created_at: at(400), hindi: hindi ? 'नमक' : null },
  ],
});

test('a topic with every step done is ready to record, whatever the old content_items fields say', () => {
  const [r] = buildProgress([item('a', { overall_status: 'NEEDS_RESEARCH', current_stage: 'RESEARCH_ROUTER' })], full('a'), NOW);
  assert.equal(r.status.label, 'Ready to record');
  assert.equal(r.status.group, 'ready');
  assert.equal(r.done, 7);
  assert.equal(r.updatedAt, Date.parse(at(400)));
});

test('a ready English script without Hindi asks for the Hindi script next', () => {
  const [r] = buildProgress([item('a')], full('a', false), NOW);
  assert.equal(r.status.label, 'Script ready');
  assert.equal(r.status.next, 'Make Hindi script');
  assert.equal(r.steps.hindi, 'todo');
  assert.equal(r.done, 6);
});

test('a new topic with nothing saved', () => {
  const [r] = buildProgress([item('n')], {}, NOW);
  assert.equal(r.status.label, 'New topic');
  assert.equal(r.status.group, 'new');
  assert.match(r.status.next, /Agent 01/);
});

test('research without an approved review needs attention', () => {
  const rec = full('a');
  rec.reviews = [{ dossier_id: 'ad', content_item_id: 'a', decision: 'REQUEST_REVISION', created_at: at(790) }];
  rec.analyses = rec.safety = rec.strategies = rec.scripts = [];
  const [r] = buildProgress([item('a')], rec, NOW);
  assert.equal(r.status.label, 'Research needs review');
  assert.equal(r.status.group, 'attention');
});

test('a review of an older dossier does not approve the newest one', () => {
  const rec = full('a');
  rec.research.push({ id: 'new', content_item_id: 'a', research_status: 'NEEDS_SOURCE_VERIFICATION', created_at: at(100) });
  const [r] = buildProgress([item('a')], rec, NOW);
  assert.equal(r.steps.research, 'attention');
});

test('the latest script decides: a newer revision-required script needs attention', () => {
  const rec = full('a');
  rec.scripts.push({ content_item_id: 'a', script_status: 'REVISION_REQUIRED', created_at: at(10) });
  const [r] = buildProgress([item('a')], rec, NOW);
  assert.equal(r.status.label, 'Script needs revision');
});

test('a failed run newer than every output is shown with its error', () => {
  const rec = { ...full('a', false), executions: [{ content_item_id: 'a', agent_name: 'Hindi edition', status: 'FAILED', error_message: 'boom', created_at: at(5) }] };
  const [r] = buildProgress([item('a')], rec, NOW);
  assert.equal(r.status.label, 'Last run failed');
  assert.equal(r.status.error, 'boom');
  assert.equal(r.status.group, 'attention');
});

test('an old failure followed by newer outputs is ignored', () => {
  const rec = { ...full('a'), executions: [{ content_item_id: 'a', status: 'FAILED', created_at: at(1000) }] };
  assert.equal(buildProgress([item('a')], rec, NOW)[0].status.label, 'Ready to record');
});

test('a RUNNING execution counts only while recent; stale ones are ignored', () => {
  const recent = { ...full('a', false), executions: [{ content_item_id: 'a', agent_name: 'Script Writer', status: 'RUNNING', started_at: at(3), created_at: at(3) }] };
  assert.equal(buildProgress([item('a')], recent, NOW)[0].status.label, 'Running');
  const staleMin = RUNNING_WINDOW_MS / 60000 + 5;
  const stale = { ...full('a', false), executions: [{ content_item_id: 'a', status: 'RUNNING', started_at: at(staleMin), created_at: at(staleMin) }] };
  assert.equal(buildProgress([item('a')], stale, NOW)[0].status.label, 'Script ready');
});

test('hold wins over everything', () => {
  assert.equal(buildProgress([item('a', { hold: true })], full('a'), NOW)[0].status.group, 'hold');
});

test('records of other topics do not leak', () => {
  const rows = buildProgress([item('a'), item('b')], full('a'), NOW);
  assert.equal(rows[1].status.label, 'New topic');
});

test('counts, filter, search and sort', () => {
  const rows = buildProgress([item('a'), item('b'), item('c', { hold: true })], { ...full('a'), briefs: [...full('a').briefs, { content_item_id: 'b', created_at: at(1) }] }, NOW);
  const c = countGroups(rows);
  assert.deepEqual([c.all, c.ready, c.progress, c.hold, c.new, c.attention], [3, 1, 1, 1, 0, 0]);
  assert.deepEqual(filterRows(rows, { group: 'ready' }).map((r) => r.item.id), ['a']);
  assert.deepEqual(filterRows(rows, { query: 'topic b' }).map((r) => r.item.id), ['b']);
  assert.deepEqual(filterRows(rows, { query: 'READY TO' }).map((r) => r.item.id), ['a']);
  assert.equal(filterRows(rows, { sort: 'updated' })[0].item.id, 'b');
  assert.equal(filterRows(rows, { sort: 'progress' })[0].item.id, 'a');
  assert.deepEqual(filterRows(rows, { sort: 'id' }).map((r) => r.item.id), ['c', 'b', 'a']);
});

test('timeAgo', () => {
  assert.equal(timeAgo(0, NOW), '—');
  assert.equal(timeAgo(NOW - 10000, NOW), 'just now');
  assert.equal(timeAgo(NOW - 5 * 60000, NOW), '5 min ago');
  assert.equal(timeAgo(NOW - 3 * 3600000, NOW), '3 h ago');
  assert.equal(timeAgo(NOW - 86400000, NOW), '1 day ago');
});
