-- Evidence source registry (Phase 1).
-- Rows decide WHICH sources the research agents use. The connector code decides HOW each source type is fetched and re-verified,
-- and also refuses any host outside its own fixed list, so a row can narrow but never widen what is reachable.
-- Additive only: no existing table, row or policy is changed.

create or replace function public.evidence_hostnames_valid(domains text[])
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(array_length(domains, 1), 0) between 1 and 20
     and not exists (
       select 1 from unnest(domains) as d
       where d is null or d !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
     )
$$;

create table if not exists public.evidence_sources (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  -- Must match a connector that exists in supabase/functions/_shared/evidence-sources.mjs; widened by migration when a connector ships.
  connector_type text not null check (connector_type in ('pubmed')),
  role text not null check (role in ('RESEARCH', 'GUIDANCE')),
  enabled boolean not null default false,
  priority integer not null default 100,
  max_documents integer not null default 6 check (max_documents between 1 and 12),
  allowed_domains text[] not null check (public.evidence_hostnames_valid(allowed_domains)),
  max_age_years integer check (max_age_years between 1 and 50),
  region text not null default 'GLOBAL' check (length(btrim(region)) between 2 and 40),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

comment on table public.evidence_sources is 'Global list of evidence sources for the research agents. Switch a source off with enabled=false; rows cannot be deleted.';

-- Change history: every insert and update is recorded with the before/after row.
create table if not exists public.evidence_source_changes (
  id bigint generated always as identity primary key,
  source_code text not null,
  action text not null check (action in ('INSERT', 'UPDATE')),
  old_row jsonb,
  new_row jsonb not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists evidence_source_changes_code_idx on public.evidence_source_changes (source_code, changed_at desc);

create or replace function public.evidence_sources_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Evidence sources cannot be deleted; set enabled = false instead';
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    if new.code is distinct from old.code then
      raise exception 'Evidence source code cannot be changed';
    end if;
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  insert into public.evidence_source_changes (source_code, action, old_row, new_row, changed_by)
  values (new.code, tg_op, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), auth.uid());
  return new;
end $$;

drop trigger if exists trg_evidence_sources_guard on public.evidence_sources;
create trigger trg_evidence_sources_guard before insert or update or delete on public.evidence_sources
  for each row execute function public.evidence_sources_guard();

-- Readable by signed-in users (it is global settings, no secrets). No write policies: changes go through the service role
-- (SQL editor / migrations) until the owner-only settings screen is added.
alter table public.evidence_sources enable row level security;
alter table public.evidence_source_changes enable row level security;
drop policy if exists evidence_sources_read on public.evidence_sources;
create policy evidence_sources_read on public.evidence_sources for select to authenticated using (true);

revoke execute on function public.evidence_sources_guard() from public, anon, authenticated;

-- PubMed: today's only source, kept at today's behaviour (up to 12 documents).
insert into public.evidence_sources (code, name, connector_type, role, enabled, priority, max_documents, allowed_domains, region, notes)
values ('pubmed', 'PubMed (US National Library of Medicine)', 'pubmed', 'RESEARCH', true, 10, 12,
        array['eutils.ncbi.nlm.nih.gov', 'pubmed.ncbi.nlm.nih.gov'], 'GLOBAL',
        'Peer-reviewed research abstracts. Re-verified by PMID (title match, retraction, abstract) before every safety stage.')
on conflict (code) do nothing;
