// Evidence source registry and connectors.
// WHICH sources are used (on/off, priority, limits, approved domains) is configuration, read from the public.evidence_sources table.
// HOW a source is searched and re-verified is code: each connector type below is fixed, and its hosts are a hard floor that no table row can widen.
import { fetchEvidence, parseAbstracts } from '../medical-research/evidence-utils.mjs';

export const CONNECTORS = {
  pubmed: {
    hosts: ['eutils.ncbi.nlm.nih.gov', 'pubmed.ncbi.nlm.nih.gov'],
    roles: ['RESEARCH'],
    idPattern: /^PMID:\d+$/,
  },
};
export const ROLES = ['RESEARCH', 'GUIDANCE'];
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

// Validates the table rows against the code floor. Invalid enabled rows are reported and never used.
export function resolveSources(rows) {
  const sources = [], rejected = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.enabled !== true) continue;
    const code = String(row.code || '');
    const connector = CONNECTORS[row.connector_type];
    const domains = Array.isArray(row.allowed_domains) ? row.allowed_domains.map(d => String(d).toLowerCase()) : [];
    const problem =
      !/^[a-z][a-z0-9_]{1,39}$/.test(code) ? 'invalid code' :
      !connector ? 'unsupported connector_type ' + JSON.stringify(row.connector_type) :
      !ROLES.includes(row.role) || !connector.roles.includes(row.role) ? 'role ' + JSON.stringify(row.role) + ' not supported by connector ' + row.connector_type :
      !domains.length ? 'allowed_domains is empty' :
      domains.some(d => !HOSTNAME.test(d)) ? 'allowed_domains must be plain host names' :
      domains.some(d => !connector.hosts.includes(d)) ? 'allowed_domains outside the hosts the ' + row.connector_type + ' connector may use' :
      !Number.isSafeInteger(row.max_documents) || row.max_documents < 1 || row.max_documents > 12 ? 'max_documents must be 1..12' :
      !Number.isSafeInteger(row.priority) ? 'priority must be an integer' :
      row.max_age_years != null && (!Number.isSafeInteger(row.max_age_years) || row.max_age_years < 1 || row.max_age_years > 50) ? 'max_age_years must be 1..50' : '';
    if (problem) { rejected.push({ code, reason: problem }); continue; }
    sources.push({ code, name: String(row.name || code), connector_type: row.connector_type, role: row.role, priority: row.priority,
      max_documents: row.max_documents, allowed_domains: domains, max_age_years: row.max_age_years ?? null, region: String(row.region || 'GLOBAL') });
  }
  sources.sort((a, b) => a.priority - b.priority || a.code.localeCompare(b.code));
  return { sources, rejected, config_version: fingerprint(sources) };
}

// Short stable fingerprint of the settings in force, recorded with each run so the source configuration behind a dossier is traceable.
export function fingerprint(value) {
  let h = 0x811c9dc5;
  for (const ch of JSON.stringify(value)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return 'src-' + h.toString(16).padStart(8, '0');
}

// Every request a connector makes must go to an approved host of that source.
function guardedUrl(source, url) {
  const host = new URL(url).hostname.toLowerCase();
  if (new URL(url).protocol !== 'https:' || !source.allowed_domains.includes(host) || !CONNECTORS[source.connector_type].hosts.includes(host)) throw new Error('Blocked request to unapproved host ' + host + ' for source ' + source.code);
  return url;
}
const asStrings = x => Array.isArray(x) ? x.filter(v => typeof v === 'string' && v.trim().length > 0) : [];

export async function searchSource(source, query, max, cutoff, { fetcher = fetchEvidence, signal } = {}) {
  if (source.connector_type !== 'pubmed') throw new Error('No search connector for ' + source.connector_type);
  const params = new URLSearchParams({ db: 'pubmed', term: query, retmode: 'json', retmax: String(max), sort: 'relevance', datetype: 'pdat', mindate: '1900/01/01', maxdate: cutoff.replaceAll('-', '/') });
  const search = await fetcher(guardedUrl(source, 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?' + params), { signal });
  if (!search.ok) throw new Error('PubMed search HTTP ' + search.status);
  const ids = asStrings((await search.json())?.esearchresult?.idlist).slice(0, max);
  if (!ids.length) return [];
  const summary = await fetcher(guardedUrl(source, 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?' + new URLSearchParams({ db: 'pubmed', id: ids.join(','), retmode: 'json' })), { signal });
  if (!summary.ok) throw new Error('PubMed metadata HTTP ' + summary.status);
  const result = (await summary.json())?.result || {};
  return ids.flatMap(id => {
    const item = result[id]; if (!item || !item.title) return [];
    const doi = (item.articleids || []).find(v => v.idtype === 'doi')?.value || '';
    return [{ source_id: 'PMID:' + id, title: String(item.title), authors_or_organization: (item.authors || []).map(a => a.name || '').filter(Boolean).join(', '), publisher_or_journal: String(item.fulljournalname || item.source || ''), publication_date: String(item.pubdate || ''), accessed_at: new Date().toISOString(), url: 'https://pubmed.ncbi.nlm.nih.gov/' + id + '/', doi_or_identifier: doi || 'PMID:' + id, document_type: asStrings(item.pubtype).join(', ') || 'PubMed record', verification_status: 'METADATA_VERIFIED_CONTENT_UNREVIEWED' }];
  });
}

// Adds the abstract text the model is allowed to read. A failed download never throws; it is reported in `error`.
export async function fetchSourceContent(source, records, { fetcher = fetchEvidence, signal } = {}) {
  if (!records.length) return { records, error: '' };
  if (source.connector_type !== 'pubmed') throw new Error('No content connector for ' + source.connector_type);
  const ids = records.map(s => s.source_id.replace('PMID:', '')).filter(id => /^\d+$/.test(id));
  try {
    const response = await fetcher(guardedUrl(source, 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?' + new URLSearchParams({ db: 'pubmed', id: ids.join(','), retmode: 'xml' })), { signal });
    if (!response.ok) throw new Error('PubMed abstract HTTP ' + response.status);
    const byId = parseAbstracts(await response.text());
    return { error: '', records: records.map(s => ({ ...s, abstract_text: byId.get(s.source_id) || '', abstract_retrieval_status: byId.has(s.source_id) ? 'ABSTRACT_RETRIEVED_UNVERIFIED' : 'ABSTRACT_UNAVAILABLE' })) };
  } catch (error) {
    return { error: String(error), records: records.map(s => ({ ...s, abstract_text: '', abstract_retrieval_status: 'ABSTRACT_FETCH_FAILED' })) };
  }
}

export const sourceConnector = id => Object.entries(CONNECTORS).find(([, c]) => c.idPattern.test(String(id)))?.[0] || null;

// Fresh re-check used by the evidence review and Agent 04: identity (title still matches), retraction and current text.
// It depends only on the code connectors, so it works for every stored source ID even if a source was later switched off for new research.
export async function verifySources(wanted, originals, { fetcher = fetchEvidence, normalize } = {}) {
  if (!Array.isArray(wanted) || !wanted.length || wanted.length > 12 || !wanted.every(id => sourceConnector(id))) throw new Error('Invalid source identifiers');
  const out = new Map();
  const pubmedIds = wanted.filter(id => sourceConnector(id) === 'pubmed');
  if (pubmedIds.length) {
    const pubmed = { code: 'pubmed', connector_type: 'pubmed', allowed_domains: CONNECTORS.pubmed.hosts };
    const ids = pubmedIds.map(id => id.slice(5)).join(',');
    const summaryResponse = await fetcher(guardedUrl(pubmed, 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?' + new URLSearchParams({ db: 'pubmed', id: ids, retmode: 'json' })));
    if (!summaryResponse.ok) throw new Error('PubMed identity service failed (HTTP ' + summaryResponse.status + '); retry shortly');
    const metadata = (await summaryResponse.json()).result || {};
    const abstractResponse = await fetcher(guardedUrl(pubmed, 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?' + new URLSearchParams({ db: 'pubmed', id: ids, retmode: 'xml' })));
    if (!abstractResponse.ok) throw new Error('PubMed abstract service failed (HTTP ' + abstractResponse.status + '); retry shortly');
    const abstracts = parseAbstracts(await abstractResponse.text());
    for (const id of pubmedIds) {
      const meta = metadata[id.slice(5)], original = (originals || []).find(s => s.source_id === id);
      out.set(id, { source_id: id, title: String(meta?.title || ''), identity_verified: !!meta && !!original && normalize(meta.title) === normalize(original.title),
        retracted: /retracted publication|retraction of publication/i.test((meta?.pubtype || []).join(' ')), abstract_text: abstracts.get(id) || '', publication_date: String(meta?.pubdate || '') });
    }
  }
  return wanted.map(id => out.get(id));
}
