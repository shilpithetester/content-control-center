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
