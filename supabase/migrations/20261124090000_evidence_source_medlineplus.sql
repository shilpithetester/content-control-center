-- Evidence source registry (Phase 2): MedlinePlus as a BACKGROUND source next to PubMed.
-- Widens the allowed connector types and roles to match the connectors now in supabase/functions/_shared/evidence-sources.mjs,
-- adds the per-source minimum-mix setting, and registers MedlinePlus.
-- Additive only: existing rows keep their values; nothing is deleted.

alter table public.evidence_sources drop constraint if exists evidence_sources_connector_type_check;
alter table public.evidence_sources add constraint evidence_sources_connector_type_check
  check (connector_type in ('pubmed', 'medlineplus'));

alter table public.evidence_sources drop constraint if exists evidence_sources_role_check;
alter table public.evidence_sources add constraint evidence_sources_role_check
  check (role in ('RESEARCH', 'BACKGROUND', 'GUIDANCE'));

-- Minimum mix: a source with min_documents > 0 must contribute that many readable documents, or the research run stops with a clear reason.
-- 0 (the default) means the source is used when it has something relevant and is otherwise skipped.
alter table public.evidence_sources add column if not exists min_documents integer not null default 0;
alter table public.evidence_sources drop constraint if exists evidence_sources_min_documents_check;
alter table public.evidence_sources add constraint evidence_sources_min_documents_check
  check (min_documents >= 0 and min_documents <= max_documents);

comment on column public.evidence_sources.role is 'RESEARCH: studies with results. BACKGROUND: plain-language overviews (definitions, warning signs, when to seek care). GUIDANCE: official recommendations.';
comment on column public.evidence_sources.min_documents is 'Readable documents this source must contribute to each research run; 0 = optional.';

insert into public.evidence_sources (code, name, connector_type, role, enabled, priority, max_documents, min_documents, allowed_domains, region, notes)
values ('medlineplus', 'MedlinePlus health topics (U.S. National Library of Medicine)', 'medlineplus', 'BACKGROUND', true, 20, 3, 0,
        array['wsearch.nlm.nih.gov'], 'US',
        'Plain-language health topic summaries used for background, warning signs and when to seek care. Not a study source.')
on conflict (code) do nothing;
