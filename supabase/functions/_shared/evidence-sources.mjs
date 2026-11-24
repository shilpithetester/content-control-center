// Evidence source registry and connectors.
// WHICH sources are used (on/off, role, priority, limits, approved domains) is configuration, read from the public.evidence_sources table.
// HOW a source is searched and re-verified is code: each connector type below is fixed, and its hosts are a hard floor that no table row can widen.
import { fetchEvidence, parseAbstracts } from '../medical-research/evidence-utils.mjs';

export const CONNECTORS = {
  pubmed: {
    label: 'PubMed',
    hosts: ['eutils.ncbi.nlm.nih.gov', 'pubmed.ncbi.nlm.nih.gov'],
    roles: ['RESEARCH'],
    idPattern: /^PMID:\d+$/,
    idSearch: 'PMID:\\d+',
  },
  // MedlinePlus (US National Library of Medicine) plain-language health topic summaries: background, warning signs, when to seek care.
  medlineplus: {
    label: 'MedlinePlus',
    hosts: ['wsearch.nlm.nih.gov'],
    roles: ['BACKGROUND'],
    idPattern: /^MEDLINEPLUS:[a-z0-9]+$/,
    idSearch: 'MEDLINEPLUS:[a-z0-9]+',
  },
  // Curated library: verbatim excerpts of official guidance stored in public.guidance_documents. Nothing is fetched at run time;
  // `hosts` lists the official sites a stored document's URL may point to.
  curated_library: {
    label: 'Guidance library',
    hosts: ['www.nin.res.in', 'nin.res.in', 'www.icmr.gov.in', 'main.icmr.nic.in', 'www.nhlbi.nih.gov', 'www.niddk.nih.gov', 'ods.od.nih.gov', 'www.niams.nih.gov', 'www.nih.gov', 'www.cdc.gov'],
    roles: ['GUIDANCE'],
    idPattern: /^GUIDE:[a-z][a-z0-9_]{2,79}$/,
    idSearch: 'GUIDE:[a-z][a-z0-9_]{2,79}',
  },
};
// RESEARCH: studies with results. BACKGROUND: plain-language overviews. GUIDANCE: official recommendations (curated library, later phase).
export const ROLES = ['RESEARCH', 'BACKGROUND', 'GUIDANCE'];
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
// Maximum number of source IDs re-verified in one call (research limit 12 plus background documents).
export const MAX_VERIFIED_SOURCES = 20;

// Every source ID format any connector produces. Agents use this instead of assuming PubMed IDs.
export const SOURCE_ID_SEARCH = new RegExp('\\b(?:' + Object.values(CONNECTORS).map(c => c.idSearch).join('|') + ')\\b', 'gi');
export const findSourceIds = text => String(text || '').match(new RegExp(SOURCE_ID_SEARCH.source, 'gi')) || [];
// Removes source IDs so the digits inside an ID are never read as a numeric fact.
export const stripSourceIds = text => String(text || '').replace(new RegExp(SOURCE_ID_SEARCH.source, 'gi'), ' ');

// Validates the table rows against the code floor. Invalid enabled rows are reported and never used.
export function resolveSources(rows) {
  const sources = [], rejected = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.enabled !== true) continue;
    const code = String(row.code || '');
    const connector = CONNECTORS[row.connector_type];
    const domains = Array.isArray(row.allowed_domains) ? row.allowed_domains.map(d => String(d).toLowerCase()) : [];
    const minDocs = row.min_documents ?? 0;
    const problem =
      !/^[a-z][a-z0-9_]{1,39}$/.test(code) ? 'invalid code' :
      !connector ? 'unsupported connector_type ' + JSON.stringify(row.connector_type) :
      !ROLES.includes(row.role) || !connector.roles.includes(row.role) ? 'role ' + JSON.stringify(row.role) + ' not supported by connector ' + row.connector_type :
      !domains.length ? 'allowed_domains is empty' :
      domains.some(d => !HOSTNAME.test(d)) ? 'allowed_domains must be plain host names' :
      domains.some(d => !connector.hosts.includes(d)) ? 'allowed_domains outside the hosts the ' + row.connector_type + ' connector may use' :
      !Number.isSafeInteger(row.max_documents) || row.max_documents < 1 || row.max_documents > 12 ? 'max_documents must be 1..12' :
      !Number.isSafeInteger(minDocs) || minDocs < 0 || minDocs > row.max_documents ? 'min_documents must be 0..max_documents' :
      !Number.isSafeInteger(row.priority) ? 'priority must be an integer' :
      row.max_age_years != null && (!Number.isSafeInteger(row.max_age_years) || row.max_age_years < 1 || row.max_age_years > 50) ? 'max_age_years must be 1..50' : '';
    if (problem) { rejected.push({ code, reason: problem }); continue; }
    sources.push({ code, name: String(row.name || code), connector_type: row.connector_type, role: row.role, priority: row.priority,
      max_documents: row.max_documents, min_documents: minDocs, allowed_domains: domains, max_age_years: row.max_age_years ?? null, region: String(row.region || 'GLOBAL') });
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

export async function sha256(text) {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text || '')));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join('');
}

// Every request a connector makes must go to an approved host of that source.
function guardedUrl(source, url) {
  const host = new URL(url).hostname.toLowerCase();
  if (new URL(url).protocol !== 'https:' || !source.allowed_domains.includes(host) || !CONNECTORS[source.connector_type].hosts.includes(host)) throw new Error('Blocked request to unapproved host ' + host + ' for source ' + source.code);
  return url;
}
const asStrings = x => Array.isArray(x) ? x.filter(v => typeof v === 'string' && v.trim().length > 0) : [];
const label = source => CONNECTORS[source.connector_type]?.label || source.connector_type;

// ---------- MedlinePlus ----------
const xmlUnescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
// Search-highlight <span> tags are removed without a gap (they sit inside words and vary per query); block tags become a space.
const htmlText = s => xmlUnescape(xmlUnescape(s).replace(/<\/?span\b[^>]*>/gi, '').replace(/<[^>]+>/g, ' ')).replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, n) => {
  const cp = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n);
  return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
}).replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
// The XML escapes the page HTML once, so real tags become &lt;...&gt; while literal "<" in text stays escaped twice: tags are removed after one unescape.
export function parseMedlinePlus(xml) {
  const out = [];
  for (const doc of String(xml).matchAll(/<document\b[^>]*\burl="([^"]+)"[^>]*>([\s\S]*?)<\/document>/g)) {
    const url = xmlUnescape(doc[1]);
    const slug = url.match(/^https:\/\/medlineplus\.gov\/([a-z0-9]+)\.html$/)?.[1];
    if (!slug) continue; // English health topic pages only
    const field = name => [...doc[2].matchAll(new RegExp('<content name="' + name + '">([\\s\\S]*?)</content>', 'g'))].map(m => htmlText(m[1]));
    const title = field('title')[0] || '', text = field('FullSummary')[0] || '';
    if (title && text) out.push({ slug, url, title, organization: field('organizationName')[0] || 'National Library of Medicine', text: text.slice(0, 4000) });
  }
  return out;
}
const STOP = new Set('a an and are best can do does for from how i in is it its my of on or the their them to tips ways what when which with your you reduce reducing control controlling relief benefit benefits improve improving guide intake manage managing natural naturally simple daily role effect effects better'.split(' '));
export const keyWords = topic => String(topic || '').toLowerCase().replace(/[^\p{L}\p{N}\s-]+/gu, ' ').split(/\s+/).filter(w => (w.length > 1 || /\d/.test(w)) && !STOP.has(w));
// Ranks pages by how many topic key words (or their stems) appear in the title, then in the summary.
const topicStems = topic => keyWords(topic).map(w => w.replace(/(?:ers|ing|ies|es|s)$/, '')).filter(w => w.length > 2);
export const titleMatches = (doc, topic) => topicStems(topic).some(w => doc.title.toLowerCase().includes(w));
export function rankByTopic(docs, topic) {
  const stems = topicStems(topic);
  const score = d => { const t = d.title.toLowerCase(), x = d.text.toLowerCase(); return stems.reduce((n, w) => n + (t.includes(w) ? 10 : 0) + (x.includes(w) ? 1 : 0), 0); };
  return docs.map((d, i) => ({ d, i, s: score(d) })).sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.d);
}
// MedlinePlus requires every word to match, so a long topic sentence finds nothing. Try the topic, then its key words, then the key words joined with OR.
export function medlinePlusQueries(topic) {
  const clean = String(topic || '').toLowerCase().replace(/[^\p{L}\p{N}\s-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const words = keyWords(clean);
  return [...new Set([clean, words.join(' '), words.slice(0, 3).join(' '), words.join(' OR ')].filter(q => q && q.length >= 3))];
}
async function medlinePlusSearch(source, term, max, { fetcher, signal }) {
  const response = await fetcher(guardedUrl(source, 'https://wsearch.nlm.nih.gov/ws/query?' + new URLSearchParams({ db: 'healthTopics', term, retmax: String(max) })), { signal });
  if (!response.ok) throw new Error('MedlinePlus search HTTP ' + response.status);
  return parseMedlinePlus(await response.text());
}
async function medlinePlusRecord(source, doc) {
  return { source_id: 'MEDLINEPLUS:' + doc.slug, title: doc.title, authors_or_organization: doc.organization, publisher_or_journal: 'MedlinePlus (U.S. National Library of Medicine)',
    publication_date: '', accessed_at: new Date().toISOString(), url: doc.url, doi_or_identifier: doc.url, document_type: 'MedlinePlus health topic summary (consumer health overview, not a study)',
    verification_status: 'METADATA_VERIFIED_CONTENT_UNREVIEWED', abstract_text: doc.text, abstract_retrieval_status: 'SUMMARY_RETRIEVED_UNVERIFIED', content_sha256: await sha256(doc.text) };
}

// ---------- Curated guidance library ----------
const hostOf = url => { try { const u = new URL(url); return u.protocol === 'https:' ? u.hostname.toLowerCase() : ''; } catch { return ''; } };
// A stored document is usable only if it belongs to this source, is ACTIVE, and its URL is on both the source's and the connector's approved hosts.
const libraryDocOk = (source, d) => d && d.source_code === source.code && d.status === 'ACTIVE' && source.allowed_domains.includes(hostOf(d.url)) && CONNECTORS.curated_library.hosts.includes(hostOf(d.url));
function libraryRecord(source, d) {
  return { source_id: 'GUIDE:' + d.doc_key, title: d.title, authors_or_organization: d.issuing_body, publisher_or_journal: d.document_title + (d.section ? ' (' + d.section + ')' : ''),
    publication_date: d.publication_date, accessed_at: new Date().toISOString(), url: d.url, doi_or_identifier: d.url, region: d.region, audience: d.audience,
    document_type: 'Official guidance excerpt, ' + d.issuing_body + ' (curated library; recommendation, not a study)', verification_status: 'CURATED_EXCERPT_CONTENT_UNREVIEWED',
    abstract_text: d.content_text, abstract_retrieval_status: 'CURATED_EXCERPT', content_sha256: d.content_sha256 };
}
// Words too general to choose a guidance document on their own (they still add to the score).
const GENERIC = new Set(['green', 'food', 'healthy', 'health', 'habit', 'women', 'men', 'sign', 'warn', 'tip', 'life', 'lifestyle', 'diet', 'adult', 'people', 'eat', 'good', 'tea', 'home', 'day', 'week', 'india', 'indian']);
// Ranks the library by topic words in the keywords and the section title, then the text. A document is eligible only if a specific
// (non-generic) topic word is in its keywords or section title, and it is kept only if it scores at least half of this source's best match.
function searchLibrary(source, topic, max, cutoff, library) {
  const stems = topicStems(topic), specific = stems.filter(w => !GENERIC.has(w));
  const minYear = source.max_age_years ? Number(cutoff.slice(0, 4)) - source.max_age_years : 0;
  const scored = (library || []).filter(d => libraryDocOk(source, d) && Number(String(d.publication_date).slice(0, 4)) >= minYear).map(d => {
    // The section title is the part after the publication name ("Dietary Guidelines for Indians 2024: Guideline 11, ...").
    const kw = (d.keywords || []).join(' | ').toLowerCase(), title = d.title.toLowerCase().split(':').pop(), text = d.content_text.toLowerCase();
    return { d, s: stems.reduce((n, w) => n + (kw.includes(w) ? 10 : 0) + (title.includes(w) ? 5 : 0) + (text.includes(w) ? 1 : 0), 0), on: specific.some(w => kw.includes(w) || title.includes(w)) };
  }).filter(x => x.on).sort((a, b) => b.s - a.s || a.d.doc_key.localeCompare(b.d.doc_key));
  const best = scored[0]?.s || 0;
  return scored.filter(x => x.s >= best / 2).slice(0, max).map(x => libraryRecord(source, x.d));
}

// ---------- Search ----------
// `query` is a PubMed query for research sources and the plain topic text for background sources.
export async function searchSource(source, query, max, cutoff, { fetcher = fetchEvidence, signal, library } = {}) {
  if (source.connector_type === 'curated_library') {
    if (!Array.isArray(library)) throw new Error('Guidance library not loaded for ' + source.code);
    return searchLibrary(source, query, max, cutoff, library);
  }
  if (source.connector_type === 'medlineplus') {
    // Every step of the ladder is searched (the first non-empty step can be poor), results are merged, ranked by title match,
    // and pages whose title shares no topic key word are dropped unless nothing better exists.
    const seen = new Map();
    for (const term of medlinePlusQueries(query)) for (const d of await medlinePlusSearch(source, term, 10, { fetcher, signal })) if (!seen.has(d.slug)) seen.set(d.slug, d);
    const ranked = rankByTopic([...seen.values()], query);
    const onTopic = ranked.filter(d => titleMatches(d, query));
    return Promise.all((onTopic.length ? onTopic : ranked).slice(0, max).map(d => medlinePlusRecord(source, d)));
  }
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

// Adds the text the model is allowed to read. A failed download never throws; it is reported in `error`.
export async function fetchSourceContent(source, records, { fetcher = fetchEvidence, signal } = {}) {
  if (!records.length) return { records, error: '' };
  if (source.connector_type === 'medlineplus' || source.connector_type === 'curated_library') return { records, error: '' }; // the text arrives with the search result
  if (source.connector_type !== 'pubmed') throw new Error('No content connector for ' + source.connector_type);
  const ids = records.map(s => s.source_id.replace('PMID:', '')).filter(id => /^\d+$/.test(id));
  try {
    const response = await fetcher(guardedUrl(source, 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?' + new URLSearchParams({ db: 'pubmed', id: ids.join(','), retmode: 'xml' })), { signal });
    if (!response.ok) throw new Error('PubMed abstract HTTP ' + response.status);
    const byId = parseAbstracts(await response.text());
    return { error: '', records: records.map(s => ({ ...s, abstract_text: byId.get(s.source_id) || '', abstract_retrieval_status: byId.has(s.source_id) ? 'ABSTRACT_RETRIEVED_UNVERIFIED' : 'ABSTRACT_UNAVAILABLE' })) };
  } catch (error) {
    return { error: label(source) + ': ' + String(error), records: records.map(s => ({ ...s, abstract_text: '', abstract_retrieval_status: 'ABSTRACT_FETCH_FAILED' })) };
  }
}

export const sourceConnector = id => Object.entries(CONNECTORS).find(([, c]) => c.idPattern.test(String(id)))?.[0] || null;

// ---------- Combining several sources ----------
const titleKey = t => String(t || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// The same document reached twice (same ID, or the same title from another source) is kept once, first source wins.
export function dedupeRecords(records) {
  const ids = new Set(), titles = new Set(), kept = [];
  for (const r of records) { const t = titleKey(r.title); if (ids.has(r.source_id) || (t && titles.has(t))) continue; ids.add(r.source_id); if (t) titles.add(t); kept.push(r); }
  return kept;
}
// Marks each claim with the sources behind it. A claim backed by two or more different sources is MULTI_SOURCE (each still needs its own exact quote in review).
export function annotateCorroboration(claims, sources) {
  const byId = new Map(sources.map(s => [s.source_id, s]));
  return claims.map(c => {
    const codes = [...new Set(c.source_ids.map(id => byId.get(id)?.source_code).filter(Boolean))];
    const roles = [...new Set(c.source_ids.map(id => byId.get(id)?.source_role).filter(Boolean))];
    return { ...c, source_codes: codes, source_roles: roles, corroboration: codes.length >= 2 ? 'MULTI_SOURCE' : 'SINGLE_SOURCE' };
  });
}
// Disagreements between sources are kept and passed on as evidence gaps, never silently resolved. Each must name two or more supplied sources.
export function validateConflicts(raw, sources) {
  const known = new Set(sources.map(s => s.source_id));
  return (Array.isArray(raw) ? raw : []).flatMap(c => {
    const ids = [...new Set(Array.isArray(c?.source_ids) ? c.source_ids.filter(id => known.has(id)) : [])];
    const description = typeof c?.description === 'string' ? c.description.trim().slice(0, 600) : '';
    return ids.length >= 2 && description ? [{ topic: String(c.topic || '').slice(0, 160), source_ids: ids, description }] : [];
  }).slice(0, 10);
}
// Per-source counts recorded in the dossier, plus the minimum-mix rule: a source with min_documents > 0 must contribute that many readable documents.
export function sourceMix(sources, records, claims, failures = {}) {
  const mix = sources.map(s => {
    const own = records.filter(r => r.source_code === s.code);
    return { code: s.code, role: s.role, retrieved: own.length, readable: own.filter(r => r.abstract_text?.trim()).length,
      cited_by_claims: claims.filter(c => c.source_ids.some(id => own.some(r => r.source_id === id))).length, min_documents: s.min_documents || 0, ...(failures[s.code] ? { error: failures[s.code] } : {}) };
  });
  const short = mix.filter(m => m.readable < m.min_documents);
  return { mix, short };
}

// ---------- Re-verification ----------
// Fresh re-check used by the evidence review and Agent 04: identity (title still matches), retraction and current text.
// It depends only on the code connectors, so it works for every stored source ID even if a source was later switched off for new research.
export async function verifySources(wanted, originals, { fetcher = fetchEvidence, normalize, library } = {}) {
  if (!Array.isArray(wanted) || !wanted.length || wanted.length > MAX_VERIFIED_SOURCES || !wanted.every(id => sourceConnector(id))) throw new Error('Invalid source identifiers');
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
  // MedlinePlus has no lookup by ID: search by the stored title and accept only the same page URL. The fresh summary replaces the stored text,
  // and content_changed records whether it differs from what Agent 02 read.
  const medlineIds = wanted.filter(id => sourceConnector(id) === 'medlineplus');
  const medline = { code: 'medlineplus', connector_type: 'medlineplus', allowed_domains: CONNECTORS.medlineplus.hosts };
  for (const id of medlineIds) {
    const original = (originals || []).find(s => s.source_id === id), slug = id.slice(12);
    let doc = null;
    for (const term of [original?.title, slug].filter(Boolean)) {
      const response = await fetcher(guardedUrl(medline, 'https://wsearch.nlm.nih.gov/ws/query?' + new URLSearchParams({ db: 'healthTopics', term, retmax: '20' })));
      if (!response.ok) throw new Error('MedlinePlus identity service failed (HTTP ' + response.status + '); retry shortly');
      doc = parseMedlinePlus(await response.text()).find(d => d.slug === slug) || null;
      if (doc) break;
    }
    const fresh = doc ? await sha256(doc.text) : '';
    out.set(id, { source_id: id, title: doc?.title || '', identity_verified: !!doc && !!original && normalize(doc.title) === normalize(original.title), retracted: false,
      abstract_text: doc?.text || '', publication_date: original?.publication_date || '', url: doc?.url || '', content_sha256: fresh,
      content_changed: !!doc && !!original?.content_sha256 && fresh !== original.content_sha256 });
  }
  // Curated guidance: re-read from the library table (the caller loads the rows). WITHDRAWN counts as retracted; a changed excerpt is flagged.
  const guideIds = wanted.filter(id => sourceConnector(id) === 'curated_library');
  if (guideIds.length && !Array.isArray(library)) throw new Error('Guidance library unavailable; retry shortly');
  for (const id of guideIds) {
    const row = library.find(d => d.doc_key === id.slice(6)), original = (originals || []).find(s => s.source_id === id);
    const hostOk = !!row && CONNECTORS.curated_library.hosts.includes(hostOf(row.url));
    // Later stages receive the copy this function returned earlier, so url and content_sha256 are passed on for the next re-check.
    out.set(id, { source_id: id, title: row?.title || '', identity_verified: hostOk && !!original && normalize(row.title) === normalize(original.title) && (!original.url || row.url === original.url),
      retracted: row?.status === 'WITHDRAWN', abstract_text: row?.status === 'ACTIVE' ? row.content_text : '', publication_date: row?.publication_date || '',
      url: row?.url || '', content_sha256: row?.content_sha256 || '', content_changed: !!row && !!original?.content_sha256 && row.content_sha256 !== original.content_sha256 });
  }
  return wanted.map(id => out.get(id));
}
// IDs of curated documents among the given source IDs (doc keys), so callers load only those library rows.
export const guidanceKeys = ids => (ids || []).filter(id => sourceConnector(id) === 'curated_library').map(id => id.slice(6));
export const LIBRARY_COLUMNS = 'doc_key,source_code,title,issuing_body,document_title,section,publication_date,url,region,audience,keywords,content_text,content_sha256,status';
