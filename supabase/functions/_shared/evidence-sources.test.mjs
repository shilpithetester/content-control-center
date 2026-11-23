import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSources, searchSource, verifySources, sourceConnector } from './evidence-sources.mjs';
import { normalize } from '../evidence-review/review-policy.mjs';
const pubmed = { code: 'pubmed', name: 'PubMed', connector_type: 'pubmed', role: 'RESEARCH', enabled: true, priority: 10, max_documents: 12, allowed_domains: ['eutils.ncbi.nlm.nih.gov', 'pubmed.ncbi.nlm.nih.gov'], max_age_years: null, region: 'GLOBAL' };
const noNetwork = async () => { throw Error('network must not be called'); };

test('the seeded PubMed row is accepted and fingerprinted stably', () => {
  const a = resolveSources([pubmed]), b = resolveSources([{ ...pubmed }]);
  assert.deepEqual(a.sources.map(s => s.code), ['pubmed']);
  assert.equal(a.rejected.length, 0);
  assert.match(a.config_version, /^src-[0-9a-f]{8}$/);
  assert.equal(a.config_version, b.config_version);
  assert.notEqual(a.config_version, resolveSources([{ ...pubmed, max_documents: 6 }]).config_version);
});
test('disabled rows are ignored and invalid enabled rows are rejected with a reason', () => {
  const r = resolveSources([
    { ...pubmed, code: 'off', enabled: false, connector_type: 'nope' },
    { ...pubmed, code: 'who', connector_type: 'who_iris' },
    { ...pubmed, code: 'wider', allowed_domains: ['eutils.ncbi.nlm.nih.gov', 'evil.example.com'] },
    { ...pubmed, code: 'guide', role: 'GUIDANCE' },
    { ...pubmed, code: 'big', max_documents: 40 },
    { ...pubmed, code: 'path', allowed_domains: ['eutils.ncbi.nlm.nih.gov/x'] },
    null,
  ]);
  assert.equal(r.sources.length, 0);
  assert.deepEqual(r.rejected.map(x => x.code), ['who', 'wider', 'guide', 'big', 'path']);
  assert.match(r.rejected[1].reason, /outside the hosts/);
});
test('sources are ordered by priority', () => {
  const r = resolveSources([{ ...pubmed, code: 'second', priority: 20 }, { ...pubmed, code: 'first', priority: 5 }]);
  assert.deepEqual(r.sources.map(s => s.code), ['first', 'second']);
});
test('a source can never reach a host missing from its approved domains', async () => {
  const narrowed = resolveSources([{ ...pubmed, allowed_domains: ['pubmed.ncbi.nlm.nih.gov'] }]).sources[0];
  await assert.rejects(searchSource(narrowed, 'sleep', 5, '2026-01-01', { fetcher: noNetwork }), /Blocked request to unapproved host eutils/);
});
test('re-verification refuses unknown source types before any network call', async () => {
  assert.equal(sourceConnector('PMID:12'), 'pubmed');
  assert.equal(sourceConnector('WHO:12'), null);
  await assert.rejects(verifySources(['PMID:1', 'WHO:2'], [], { fetcher: noNetwork, normalize }), /Invalid source identifiers/);
  await assert.rejects(verifySources([], [], { fetcher: noNetwork, normalize }), /Invalid source identifiers/);
});
test('re-verification flags a changed title and a retraction', async () => {
  const fetcher = async url => url.includes('esummary')
    ? Response.json({ result: { 1: { title: 'Walking and sleep', pubtype: [] }, 2: { title: 'Something else', pubtype: [] }, 3: { title: 'Diet', pubtype: ['Retracted Publication'] } } })
    : new Response(['1', '2', '3'].map(id => '<PubmedArticle><PMID>' + id + '</PMID><AbstractText>Text ' + id + '</AbstractText></PubmedArticle>').join(''));
  const out = await verifySources(['PMID:1', 'PMID:2', 'PMID:3'], [{ source_id: 'PMID:1', title: 'Walking and <i>sleep</i>' }, { source_id: 'PMID:2', title: 'Original title' }, { source_id: 'PMID:3', title: 'Diet' }], { fetcher, normalize });
  assert.deepEqual(out.map(s => [s.identity_verified, s.retracted, s.abstract_text]), [[true, false, 'Text 1'], [false, false, 'Text 2'], [true, true, 'Text 3']]);
});

// ---- Phase 2: MedlinePlus connector and combining helpers ----
import { parseMedlinePlus, medlinePlusQueries, rankByTopic, stripSourceIds, findSourceIds, dedupeRecords, annotateCorroboration, validateConflicts, sourceMix, MAX_VERIFIED_SOURCES } from './evidence-sources.mjs';
const medline = { code: 'medlineplus', name: 'MedlinePlus', connector_type: 'medlineplus', role: 'BACKGROUND', enabled: true, priority: 20, max_documents: 3, min_documents: 0, allowed_domains: ['wsearch.nlm.nih.gov'], max_age_years: null, region: 'US' };
const enc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const doc = (slug, title, html, host = 'medlineplus.gov') => '<document rank="0" url="https://' + host + '/' + slug + '.html"><content name="title">' + enc(title) + '</content><content name="organizationName">National Library of Medicine</content><content name="FullSummary">' + enc(html) + '</content></document>';
const xml = (...docs) => '<nlmSearchResult><list>' + docs.join('') + '</list></nlmSearchResult>';

test('the MedlinePlus row is accepted; it cannot take the RESEARCH role or reach another host', () => {
  const r = resolveSources([pubmed, medline, { ...medline, code: 'ml_research', role: 'RESEARCH' }, { ...medline, code: 'ml_wide', allowed_domains: ['medlineplus.gov'] }, { ...medline, code: 'ml_min', min_documents: 4 }]);
  assert.deepEqual(r.sources.map(s => s.code), ['pubmed', 'medlineplus']);
  assert.deepEqual(r.rejected.map(x => x.code), ['ml_research', 'ml_wide', 'ml_min']);
  assert.match(r.rejected[2].reason, /min_documents/);
});
test('MedlinePlus text: highlight tags vanish without gaps, block tags become spaces, a literal < in the text survives', () => {
  const [d] = parseMedlinePlus(xml(doc('highbloodpressure', 'High <span class="qt1">Blood</span> Pressure', '<p>Keep <span class="qt2">blood</span> pressure under 130/80 &lt; target.</p><p>Call a doctor.</p>')));
  assert.equal(d.title, 'High Blood Pressure');
  assert.equal(d.text, 'Keep blood pressure under 130/80 < target. Call a doctor.');
  assert.equal(d.slug, 'highbloodpressure');
});
test('only English MedlinePlus topic pages are kept', () => {
  assert.equal(parseMedlinePlus(xml(doc('spanish/sodium', 'Sodio', '<p>x</p>'), doc('sodium', 'Sodium', '<p>Salt facts.</p>'), doc('x', 'Bad', '<p>y</p>', 'evil.example.com'))).map(d => d.slug).join(), 'sodium');
});
test('a long topic sentence falls back to key words, then key words joined with OR', () => {
  assert.deepEqual(medlinePlusQueries('Reducing salt intake to control high blood pressure'), ['reducing salt intake to control high blood pressure', 'salt high blood pressure', 'salt high blood', 'salt OR high OR blood OR pressure']);
});
test('pages whose title matches the topic rank first', () => {
  const docs = [{ title: 'Child Mental Health', text: 'sleep sometimes' }, { title: 'Healthy Sleep', text: 'sleep for teens' }];
  assert.equal(rankByTopic(docs, 'Sleep tips for teenagers')[0].title, 'Healthy Sleep');
});
test('MedlinePlus search tries every step of the query ladder, merges results, and labels the record as a summary, not a study', async () => {
  const terms = [];
  const fetcher = async url => { const u = new URL(url); assert.equal(u.hostname, 'wsearch.nlm.nih.gov'); terms.push(u.searchParams.get('term')); return new Response(terms.length < 2 ? xml() : xml(doc('sodium', 'Sodium', '<p>Most salt comes from processed food.</p>'))); };
  const r = await searchSource(medline, 'Reducing salt intake to control high blood pressure', 3, '2026-11-24', { fetcher });
  assert.equal(terms.length, 4);
  assert.equal(r[0].source_id, 'MEDLINEPLUS:sodium');
  assert.match(r[0].document_type, /not a study/);
  assert.equal(r[0].abstract_text, 'Most salt comes from processed food.');
  assert.equal(sourceConnector(r[0].source_id), 'medlineplus');
});
test('MedlinePlus re-verification finds the same page, flags a changed summary, and fails when the page is gone', async () => {
  const original = { source_id: 'MEDLINEPLUS:sodium', title: 'Sodium', content_sha256: 'old' };
  const page = async () => new Response(xml(doc('sodium', 'Sodium', '<p>New wording.</p>')));
  const [v] = await verifySources(['MEDLINEPLUS:sodium'], [original], { fetcher: page, normalize });
  assert.equal(v.identity_verified, true); assert.equal(v.retracted, false); assert.equal(v.abstract_text, 'New wording.'); assert.equal(v.content_changed, true);
  const [gone] = await verifySources(['MEDLINEPLUS:sodium'], [original], { fetcher: async () => new Response(xml()), normalize });
  assert.equal(gone.identity_verified, false); assert.equal(gone.abstract_text, '');
  await assert.rejects(verifySources(['MEDLINEPLUS:sodium'], [original], { fetcher: async () => new Response('x', { status: 503 }), normalize }), /MedlinePlus identity service failed \(HTTP 503\)/);
});
test('source IDs of every connector are found and stripped, so digits inside IDs are never counted as numbers', () => {
  assert.deepEqual(findSourceIds('see PMID:42 and MEDLINEPLUS:covid19'), ['PMID:42', 'MEDLINEPLUS:covid19']);
  assert.equal(/\d/.test(stripSourceIds('PMID:42 MEDLINEPLUS:covid19')), false);
  assert.equal(MAX_VERIFIED_SOURCES >= 15, true);
});
test('combining helpers: duplicates by title are kept once, corroboration, conflicts and the minimum mix', () => {
  const recs = [{ source_id: 'PMID:1', title: 'Salt and BP', source_code: 'pubmed', source_role: 'RESEARCH', abstract_text: 'a' }, { source_id: 'MEDLINEPLUS:x', title: 'Salt and BP!', source_code: 'medlineplus', abstract_text: 'b' }, { source_id: 'MEDLINEPLUS:y', title: 'Sodium', source_code: 'medlineplus', source_role: 'BACKGROUND', abstract_text: 'c' }];
  const kept = dedupeRecords(recs); assert.deepEqual(kept.map(r => r.source_id), ['PMID:1', 'MEDLINEPLUS:y']);
  const claims = annotateCorroboration([{ source_ids: ['PMID:1', 'MEDLINEPLUS:y'] }, { source_ids: ['PMID:1'] }], kept);
  assert.deepEqual(claims.map(c => c.corroboration), ['MULTI_SOURCE', 'SINGLE_SOURCE']);
  assert.equal(validateConflicts([{ source_ids: ['PMID:1', 'MEDLINEPLUS:y'], description: 'differ' }, { source_ids: ['PMID:1', 'PMID:1'], description: 'same' }, { source_ids: ['PMID:1', 'MEDLINEPLUS:y'] }], kept).length, 1);
  const { short } = sourceMix([{ code: 'pubmed', role: 'RESEARCH', min_documents: 1 }, { code: 'medlineplus', role: 'BACKGROUND', min_documents: 2 }], kept, claims);
  assert.deepEqual(short.map(s => s.code), ['medlineplus']);
});
test('an off-topic first result does not hide on-topic pages found by later ladder steps', async () => {
  const fetcher = async url => { const term = new URL(url).searchParams.get('term'); return new Response(term.includes(' with ') ? xml(doc('stroke', 'Stroke', '<p>Stroke facts.</p>')) : xml(doc('stroke', 'Stroke', '<p>Stroke facts.</p>'), doc('diabetestype2', 'Diabetes Type 2', '<p>Type 2 diabetes facts.</p>'))); };
  const r = await searchSource(medline, 'Managing type 2 diabetes with diet and walking', 3, '2026-11-24', { fetcher });
  assert.deepEqual(r.map(x => x.source_id), ['MEDLINEPLUS:diabetestype2']);
});
