import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { validateClaims, validateSourceLimit } from "./safety-gate.mjs";
import { routineSourceEligible } from "./evidence-utils.mjs";
import { resolveSources, searchSource, fetchSourceContent, dedupeRecords, annotateCorroboration, validateConflicts, sourceMix, LIBRARY_COLUMNS } from "../_shared/evidence-sources.mjs";

const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
const now = () => new Date().toISOString();
const RUNTIME_REVISION = "agent02-guidance-library-20261124";
type Source = { source_id: string; title: string; authors_or_organization: string; publisher_or_journal: string; publication_date: string; accessed_at: string; url: string; doi_or_identifier: string; document_type: string; verification_status: "METADATA_VERIFIED"; verification_method: string; limitations: string; abstract_text?: string; abstract_retrieval_status?: string; source_code?: string; source_role?: string; content_sha256?: string };
function asStrings(x: unknown): string[] { return Array.isArray(x) ? x.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : []; }
function parseModel(text: string): Record<string, unknown> {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid model object");
  return parsed;
}
async function synthesize(apiKey: string, model: string, topic: string, questions: string[], sources: Source[], extraInstruction = "") {
  const system = "You are a medical literature research assistant. Return only strict compact JSON. Use ONLY supplied bibliographic metadata and the supplied source texts (abstract_text): PubMed abstracts (source_role RESEARCH) and MedlinePlus health topic summaries (source_role BACKGROUND); never claim to have read full texts. Source texts are not independent verification. BACKGROUND sources are plain-language overviews from the U.S. National Library of Medicine, not studies: use them only for what they state (definitions, symptoms, warning signs, when to seek care, general self-care), never attribute study results, numbers from trials or study designs to them. GUIDANCE sources (source_role GUIDANCE, IDs starting GUIDE:) are verbatim excerpts of official recommendations (ICMR-National Institute of Nutrition for India, U.S. NIH institutes); they are recommendations for a stated population and region, not study results: attribute each one to its issuing body and keep its region and audience (for example \"ICMR-NIN Dietary Guidelines for Indians (2024) recommend ...\"), and never present a US recommendation as Indian guidance or the reverse. If two supplied sources state different things about the same point (including two guidance bodies giving different limits), do not pick one: list it in source_conflicts with both source_ids. No diagnosis, prescribing, dosing or clinical approval. Every claim must be UNVERIFIED until content-level evidence is independently checked. If uncertain say so. No invented citations. Keep output concise: at most 12 claims, one or two per covered domain; avoid repeating source metadata or safety disclaimers in every field. Keep each string under 600 characters. Claim precision rules (an independent auditor rejects any claim that breaks them): state only what the cited abstract text explicitly reports, with no added mechanisms, recommendations, care pathways or inferences; keep each study's population, age group and setting inside the claim exactly as the abstract states them, and name a study design only when the abstract itself states it (never label a source as narrative, systematic, randomised or observational unless that word appears in its abstract); never merge findings from different populations or study types into one generalised statement, and write separate claims when adult and child or other population results differ; never use aggregating words such as consistently, all, always, proven or established unless the abstract itself says so; keep associations as associations, never causal; prefer one source per claim, adding a second source only when its text also directly supports every part of the claim (every cited source is checked for an exact supporting quote); cite only sources whose text directly supports every part of the claim; if a point is not directly stated in an abstract, put it in evidence_gaps instead of medical_claims." + extraInstruction;
  const prompt = JSON.stringify({ topic, questions: questions.slice(0, 8), sources, output_shape: { medical_summary: "string", medical_claims: [{ claim_id: "C1", statement: "string", source_ids: ["PMID:..."], evidence_strength: "UNKNOWN", verification_status: "UNVERIFIED", applicable_population: "string", caveats: "string", risk_flags: [] }], clinical_guidelines: [], contraindications: [], drug_interactions_or_precautions: [], vulnerable_populations: [], red_flags: [], evidence_gaps: [], source_conflicts: [{ topic: "string", source_ids: ["PMID:...", "MEDLINEPLUS:..."], description: "what each source says" }], research_confidence: "LOW" } });
  const response = await fetch("https://api.deepseek.com/chat/completions", { signal: AbortSignal.timeout(120000), method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey }, body: JSON.stringify({ model, temperature: 0.1, max_tokens: 12000, thinking: { type: "disabled" }, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }) });
  const data = await response.json(); if (!response.ok) throw new Error("DeepSeek failed: " + (data.error?.message || response.status));
  if (data.choices?.[0]?.finish_reason === "length") throw new Error("Medical research output truncated");
  const usage = data.usage && typeof data.usage === "object" ? Object.fromEntries(["prompt_tokens", "completion_tokens", "total_tokens"].filter(k => Number.isSafeInteger(data.usage[k]) && data.usage[k] >= 0).map(k => [k, data.usage[k]])) : {};
  return { raw: parseModel(String(data.choices?.[0]?.message?.content || "")), usage };
}
Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return reply({ error: "POST required" }, 405);
  const runStartedMs = Date.now();
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: auth, error: authError } = await admin.auth.getUser(token);
  if (authError || !auth.user) return reply({ error: "Unauthorized" }, 401);
  const owner = auth.user.id;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ error: 'JSON object required' }, 400);
  if (body.action === "LIST_DOSSIERS") {
    const contentId = String(body.content_id || "");
    if (!/^HT-[0-9]+$/.test(contentId)) return reply({ error: "Valid content_id required" }, 400);
    const { data: item, error: itemError } = await admin.from("content_items").select("id").eq("content_id", contentId).eq("owner_id", owner).maybeSingle();
    if (itemError || !item) return reply({ error: "Content not found" }, 404);
    const { data: dossiers, error: listError } = await admin.from("medical_research_dossiers").select("id,topic_brief_version,research_status,dossier,created_at").eq("owner_id", owner).eq("content_item_id", item.id).order("created_at", { ascending: false }).limit(5);
    if (listError) return reply({ error: "Dossier retrieval failed" }, 500);
    return reply({ ok: true, dossiers: dossiers || [] });
  }

  const contentId = String(body.content_id || "");
  const version = Number(body.topic_brief_version);
  if (!/^HT-[0-9]+$/.test(contentId) || !Number.isSafeInteger(version) || version < 1) return reply({ error: "Valid content_id and topic_brief_version required" }, 400);
  if (body.contract_version !== 1 || body.research_mode !== "EVIDENCE_FIRST") return reply({ error: "Unsupported contract or research mode" }, 400);
  const cutoff = String(body.evidence_cutoff_date || now().slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoff) || Number.isNaN(Date.parse(cutoff)) || new Date(cutoff).toISOString().slice(0, 10) !== cutoff || cutoff > now().slice(0, 10)) return reply({ error: "Invalid cutoff date" }, 400);
  let limit: number;
  try { limit = validateSourceLimit(body.max_sources); } catch (error) { return reply({ error: String(error) }, 400); }
  const { data: item } = await admin.from("content_items").select("id,content_id,topic,hold").eq("content_id", contentId).eq("owner_id", owner).maybeSingle();
  if (!item) return reply({ error: "Content not found" }, 404);
  if (item.hold) return reply({ error: "Content is on HOLD" }, 409);
  const { data: brief, error: briefError } = await admin.from("topic_briefs").select("*").eq("owner_id", owner).eq("content_item_id", item.id).eq("version", version).maybeSingle();
  if (briefError || !brief) return reply({ error: "Immutable Topic Brief version not found" }, 404);
  const questions = asStrings(brief.research_questions);
  const queries = asStrings(brief.search_queries);
  if (!questions.length || !queries.length) return reply({ error: "Topic Brief lacks research questions or search queries" }, 422);
  const { data: cfg } = await admin.from("llm_settings").select("provider,model").eq("owner_id", owner).maybeSingle();
  if (cfg?.provider !== "deepseek") return reply({ error: "Agent 02 draft runner supports DeepSeek only" }, 422);
  const key = Deno.env.get("DEEPSEEK_API_KEY"); if (!key) return reply({ error: "DeepSeek key unavailable" }, 503);
  // Which evidence sources are used comes from the evidence_sources table; the connectors and their host limits stay in code.
  const { data: sourceRows, error: sourceError } = await admin.from("evidence_sources").select("code,name,connector_type,role,enabled,priority,max_documents,min_documents,allowed_domains,max_age_years,region");
  if (sourceError) return reply({ error: "Evidence source settings unavailable: " + sourceError.message }, 503);
  const registry = resolveSources(sourceRows);
  const researchSources = registry.sources.filter(s => s.role === "RESEARCH");
  if (!researchSources.length) return reply({ error: "No enabled research evidence source" + (registry.rejected.length ? " (rejected: " + registry.rejected.map(r => r.code + " - " + r.reason).join("; ") + ")" : "") }, 503);
  limit = Math.min(limit, researchSources.reduce((n, s) => n + s.max_documents, 0));
  // Background sources (plain-language overviews) are searched once per topic and added on top of the research budget.
  // Guidance sources (curated official excerpts) work the same way and read the guidance_documents library instead of the web.
  const backgroundSources = registry.sources.filter(s => s.role === "BACKGROUND" || s.role === "GUIDANCE");
  const sourceConfig = { config_version: registry.config_version, research_sources: researchSources.map(s => s.code), background_sources: backgroundSources.filter(s => s.role === "BACKGROUND").map(s => s.code), guidance_sources: backgroundSources.filter(s => s.role === "GUIDANCE").map(s => s.code), rejected_sources: registry.rejected };
  const libraryCodes = backgroundSources.filter(s => s.connector_type === "curated_library").map(s => s.code);
  let library: any[] | undefined, libraryError = "";
  if (libraryCodes.length) {
    const { data: docs, error: docsError } = await admin.from("guidance_documents").select(LIBRARY_COLUMNS).in("source_code", libraryCodes).eq("status", "ACTIVE");
    if (docsError) libraryError = "Guidance library unavailable: " + docsError.message; else library = docs || [];
  }
  const { data: execution, error: executionError } = await admin.from("agent_executions").insert({ owner_id: owner, content_item_id: item.id, agent_code: "AGENT_02", agent_name: "Medical Research", status: "RUNNING", started_at: now(), input: { contract_version: 1, topic_brief_version: version, evidence_cutoff_date: cutoff, max_sources: limit } }).select("id").single();
  if (executionError) return reply({ error: "Execution log creation failed: " + executionError.message }, 500);
  try {
    const unique = new Map<string, Source>();
    const retrievalFailures: string[] = [];
    // Balanced evidence retrieval: each category gets its own source allocation.
    // Do not let the first (often disease-specific) query consume the full source budget.
    const dailyRoutine = /daily routine|healthy routine|daily habits|दिनचर्या/i.test(String(item.topic));
    const evidenceDomains = dailyRoutine ? [
      { name: "physical_activity", query: '("physical activity" OR exercise) AND ("healthy adults" OR "general population") AND (guideline[pt] OR systematic review[pt])' },
      { name: "sleep", query: '("sleep duration"[Title] OR "sleep hygiene"[Title] OR "recommended amount of sleep"[Title]) AND adults AND (guideline[pt] OR systematic review[pt] OR consensus[Title])' },
      { name: "nutrition", query: '("healthy dietary patterns" OR "healthy diet") AND adults AND (systematic review[pt] OR guideline[pt])' },
      { name: "sedentary", query: '("sedentary behavior" OR "sitting breaks") AND adults AND (systematic review[pt] OR randomized controlled trial[pt])' },
      { name: "yoga_safety", query: 'yoga[Title] AND (safety[Title] OR adverse[Title] OR injuries[Title] OR contraindications[Title]) AND (systematic review[pt] OR review[pt])' },
      { name: "hydration", query: '("water intake" OR hydration) AND adults AND (systematic review[pt] OR review[pt])' }
    ] : queries.slice(0, 8).map((query, i) => ({ name: "topic_" + (i + 1), query }));
    const retrievalAudit: Record<string, { query: string; found: number; selected: number; error?: string }> = {};
    const selectedByDomain: Record<string, Source[]> = {};
    const domainResults = [];
    const recordSource = new Map<string, any>();
    const sourceFailures: Record<string, string> = {};
    for (const domain of evidenceDomains) {
      const result = await (async () => {
      try {
        const found: Source[] = [];
        const sourceErrors: string[] = [];
        // One source failing is recorded and skipped; the other sources still contribute.
        for (const evidenceSource of researchSources) {
          const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 12000);
          try { for (const record of await searchSource(evidenceSource, domain.query, 15, cutoff, { signal: controller.signal })) { if (!recordSource.has(record.source_id)) recordSource.set(record.source_id, evidenceSource); found.push({ ...record, source_code: evidenceSource.code, source_role: evidenceSource.role } as Source); } }
          catch (error) { sourceErrors.push(evidenceSource.code + ": " + String(error)); sourceFailures[evidenceSource.code] = String(error); }
          finally { clearTimeout(timeout); }
        }
        if (!found.length && sourceErrors.length) throw new Error(sourceErrors.join("; "));
        const eligible = dailyRoutine
          ? found.filter(x => routineSourceEligible(x, domain.name, cutoff))
          : found;
        return { domain, found: found.length, selected: eligible.slice(0, 2) };
      } catch (error) { return { domain, found: 0, selected: [] as Source[], error: String(error) }; }
      })();
      domainResults.push(result);
    }
    for (const result of domainResults) {
      selectedByDomain[result.domain.name] = result.selected;
      retrievalAudit[result.domain.name] = { query: result.domain.query, found: result.found, selected: result.selected.length,
        ...(result.error ? { error: result.error } : {}) };
      if (result.error) retrievalFailures.push(result.domain.name + ": " + result.error);
    }
    // Round-robin prevents early domains from crowding out later domains.
    for (let round = 0; round < 2; round++) {
      for (const domain of evidenceDomains) {
        const source = selectedByDomain[domain.name]?.[round];
        if (source && unique.size < limit) unique.set(source.source_id, source);
      }
    }
    const sources: Source[] = [];
    const contentErrors: string[] = [];
    for (const evidenceSource of researchSources) {
      const own = [...unique.values()].filter(record => recordSource.get(record.source_id) === evidenceSource);
      const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 12000);
      try { const fetched = await fetchSourceContent(evidenceSource, own, { signal: controller.signal }); sources.push(...fetched.records); if (fetched.error) contentErrors.push(fetched.error); }
      finally { clearTimeout(timeout); }
    }
    for (const domain of evidenceDomains) retrievalAudit[domain.name].selected = selectedByDomain[domain.name].filter(source => unique.has(source.source_id)).length;
    const researchCount = sources.length;
    if (!researchCount) throw new Error("No retrievable research sources" + (Object.keys(sourceFailures).length ? " (" + Object.entries(sourceFailures).map(([c, e]) => c + ": " + e).join("; ") + ")" : "") + ". Research cannot be evidence verified.");
    const researchUsable = sources.filter(source => Boolean(source.abstract_text?.trim())).length;
    if (!researchUsable) throw new Error("No research abstracts available; refusing metadata-only medical synthesis" + (sources.every(s => s.abstract_retrieval_status === "ABSTRACT_FETCH_FAILED") ? " (abstract download failed" + (contentErrors.length ? ": " + contentErrors.join("; ") : "") + "; retry shortly)" : " (the retrieved research records have no abstracts)"));
    // Background sources: one plain-language search per topic. A failure or empty result is recorded and the run continues, unless min_documents requires it.
    const backgroundAudit: Record<string, { query: string; found: number; selected: number; error?: string }> = {};
    for (const background of backgroundSources) {
      const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 12000);
      try {
        if (background.connector_type === "curated_library" && libraryError) throw new Error(libraryError);
        const found = (await searchSource(background, String(item.topic), background.max_documents, cutoff, { signal: controller.signal, library })).map(r => ({ ...r, source_code: background.code, source_role: background.role } as Source));
        const fetched = await fetchSourceContent(background, found, { signal: controller.signal });
        sources.push(...fetched.records); if (fetched.error) contentErrors.push(fetched.error);
        backgroundAudit[background.code] = { query: String(item.topic), found: found.length, selected: fetched.records.length };
      } catch (error) { sourceFailures[background.code] = String(error); backgroundAudit[background.code] = { query: String(item.topic), found: 0, selected: 0, error: String(error) }; }
      finally { clearTimeout(timeout); }
    }
    // The same document reached through two sources is kept once.
    const merged = dedupeRecords(sources); sources.length = 0; sources.push(...merged);
    const coverageGaps = [
      ...evidenceDomains.filter(x => !retrievalAudit[x.name].selected).map(x => "No suitable research source retained within the source budget for " + x.name + "."),
      ...backgroundSources.filter(b => !backgroundAudit[b.code]?.selected).map(b => b.name + (b.role === "GUIDANCE" ? " had no matching guidance document for this topic" : " had no matching summary for this topic") + (backgroundAudit[b.code]?.error ? " (request failed)" : "") + "."),
    ];
    const usableSources = sources.filter(source => Boolean(source.abstract_text?.trim()));
    const activeSources = [...researchSources, ...backgroundSources];
    const minimum = sourceMix(activeSources, usableSources, [], sourceFailures);
    if (minimum.short.length) throw new Error("Minimum source mix not met: " + minimum.short.map(m => m.code + " provided " + m.readable + " of the required " + m.min_documents + " readable document(s)" + (m.error ? " (" + m.error + ")" : "")).join("; ") + ". Lower min_documents for that source or retry.");
    const synthesis = await synthesize(key, String(cfg.model || "deepseek-chat"), String(item.topic), questions, usableSources);
    let clean = validateClaims(synthesis.raw, usableSources);
    // Downstream analysis needs at least three claims. A draft with fewer gets one more synthesis asking for separate claims from different abstracts;
    // the second draft passes the same citation gate and is used only if it yields more valid claims.
    let synthesisUsage: Record<string, number> = { ...synthesis.usage };
    let chosenRaw: Record<string, unknown> = synthesis.raw;
    if (clean.medical_claims.length < 3 && usableSources.length >= 3 && Date.now() - runStartedMs < 60000) {
      const more = await synthesize(key, String(cfg.model || "deepseek-chat"), String(item.topic), questions, usableSources, " Your previous draft contained only " + clean.medical_claims.length + " medical claim(s); at least three are required. Write at least three separate claims, each citing a different abstract that directly states it, while following every precision rule above.");
      for (const [k, v] of Object.entries(more.usage)) synthesisUsage[k] = (synthesisUsage[k] || 0) + Number(v);
      try { const second = validateClaims(more.raw, usableSources); if (second.medical_claims.length > clean.medical_claims.length) { clean = second; chosenRaw = more.raw; } } catch { /* keep the first valid draft */ }
    }
    // Combining sources: each claim records which sources back it (MULTI_SOURCE when two or more different sources do),
    // and disagreements between sources are kept as evidence gaps instead of being silently resolved.
    const medicalClaims = annotateCorroboration(clean.medical_claims, usableSources);
    const sourceConflicts = validateConflicts(chosenRaw?.source_conflicts, usableSources);
    const mix = sourceMix(activeSources, sources, medicalClaims, sourceFailures).mix;
    const conflictGaps = sourceConflicts.map(c => "Sources differ" + (c.topic ? " on " + c.topic : "") + ": " + c.description + " (" + c.source_ids.join(", ") + ")");
    const failedCodes = Object.keys(sourceFailures);
    const executionAudit = { runtime_revision: RUNTIME_REVISION, evidence_source_config: sourceConfig, model: String(cfg.model || "deepseek-chat"), elapsed_ms: Date.now() - runStartedMs, usage: synthesisUsage, usage_available: Object.keys(synthesisUsage).length > 0, retrieved_sources: sources.length, abstract_bearing_sources: usableSources.length, source_mix: mix, multi_source_claims: medicalClaims.filter(c => c.corroboration === "MULTI_SOURCE").length };
    const dossier = { execution_audit: executionAudit, contract_version: 1, content_id: contentId, topic_brief_version: version, evidence_cutoff_date: cutoff, evidence_source_config: sourceConfig, medical_summary: clean.medical_summary, evidence_sources: sources, medical_claims: medicalClaims, source_mix: mix, source_conflicts: sourceConflicts, background_retrieval_audit: backgroundAudit, clinical_guidelines: clean.clinical_guidelines, contraindications: clean.contraindications, drug_interactions_or_precautions: clean.drug_interactions_or_precautions, vulnerable_populations: clean.vulnerable_populations, red_flags: clean.red_flags, evidence_gaps: [...clean.evidence_gaps, ...conflictGaps, ...coverageGaps, ...(retrievalFailures.length || failedCodes.length ? ["Some evidence source requests failed" + (failedCodes.length ? " (" + failedCodes.join(", ") + ")" : "") + "; source coverage may be incomplete."] : [])], retrieval_audit: retrievalAudit, research_confidence: "LOW", research_status: "NEEDS_SOURCE_VERIFICATION", requires_medical_review: true, recommended_next_step: "MANUAL_SOURCE_VERIFICATION", agent03_handoff_allowed: false };
    const { data: saved, error: saveError } = await admin.from("medical_research_dossiers").insert({ owner_id: owner, content_item_id: item.id, topic_brief_version: version, execution_id: execution.id, contract_version: 1, research_status: "NEEDS_SOURCE_VERIFICATION", dossier }).select("id,created_at").single();
    if (saveError) throw new Error("Dossier persistence failed: " + saveError.message);
    await admin.from("agent_executions").update({ status: "COMPLETED", finished_at: now(), model: "deepseek:" + cfg.model, output: { dossier_id: saved.id, research_status: dossier.research_status, execution_audit: executionAudit } }).eq("id", execution.id).eq("owner_id", owner);
    return reply({ ok: true, dossier_id: saved.id, research_status: dossier.research_status, medical_review_required: true, source_count: sources.length, next_stage: "MANUAL_SOURCE_VERIFICATION" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await admin.from("agent_executions").update({ status: "FAILED", error_message: message, finished_at: now() }).eq("id", execution.id).eq("owner_id", owner);
    return reply({ error: message, execution_id: execution.id }, 500);
  }
});

