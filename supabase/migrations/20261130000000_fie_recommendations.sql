-- PR-8 (blueprint BP-2, Engine 5 "Recording"; RSN-AC-04): the recommendation record.
--
-- Every audited assistant answer that reaches the farmer is stored as a recommendation the farm can see,
-- decide on (accept / reject / modify, with a reason) and later report the outcome of. The record copies
-- its provenance from the AI audit row with the same trace id (provider, model, prompt version and id,
-- execution outcome, context refs, memory ids), so a caller can never attach a recommendation to evidence
-- it did not use. Monitor events can point at a recommendation (hand-off, PR-10).
--
--   public.fie_recommendations            farm-visible, server-written (record_fie_recommendation, service_role)
--   public.fie_recommendation_decisions   append-only, written by decide_fie_recommendation or by answer feedback
--   public.fie_recommendation_outcomes    append-only, written by record_fie_recommendation_outcome
--
-- Existing answer feedback (record_ai_feedback) also decides the matching open recommendation, so the
-- web and phone feedback buttons keep working unchanged.

------------------------------------------------------------------------------------------------
-- 1. Tables
------------------------------------------------------------------------------------------------
create table if not exists public.fie_recommendations (
  id                    uuid primary key default gen_random_uuid(),
  farm_id               uuid not null references public.farms (id) on delete cascade,
  source                text not null check (source in ('assistant', 'monitor')),
  trace_id              uuid unique,
  intelligence_event_id uuid references public.fie_intelligence_events (id) on delete set null,
  kind                  text not null check (kind in ('information', 'risk', 'recommendation')),
  crop_cycle_id         uuid references public.crop_cycles (id) on delete set null,
  title                 text not null check (char_length(title) between 3 and 160),
  summary               text not null check (char_length(summary) between 1 and 4000),
  status                text not null default 'open'
                        check (status in ('open', 'accepted', 'rejected', 'modified', 'expired', 'superseded')),
  sufficiency           jsonb not null default '{}'::jsonb
                        check (jsonb_typeof(sufficiency) = 'object' and pg_column_size(sufficiency) <= 8192),
  context_snapshot_hash text check (context_snapshot_hash is null or context_snapshot_hash ~ '^[0-9a-f]{64}$'),
  evidence_refs         jsonb not null default '[]'::jsonb
                        check (jsonb_typeof(evidence_refs) = 'array' and jsonb_array_length(evidence_refs) <= 100),
  memory_item_ids       uuid[] not null default '{}'::uuid[],
  calculation_run_ids   uuid[] not null default '{}'::uuid[],
  provider              text,
  model_id              text,
  prompt_version        text,
  prompt_version_id     uuid,
  execution_outcome     text,
  created_at            timestamptz not null default clock_timestamp(),
  expires_at            timestamptz not null default (clock_timestamp() + interval '30 days'),
  decided_at            timestamptz,
  check (source <> 'assistant' or trace_id is not null),
  check (expires_at > created_at)
);

create index if not exists fie_recommendations_farm_idx on public.fie_recommendations (farm_id, created_at desc);
create index if not exists fie_recommendations_open_idx on public.fie_recommendations (farm_id) where status = 'open';
create index if not exists fie_recommendations_event_idx on public.fie_recommendations (intelligence_event_id)
  where intelligence_event_id is not null;
create index if not exists fie_recommendations_cycle_idx on public.fie_recommendations (crop_cycle_id)
  where crop_cycle_id is not null;

create table if not exists public.fie_recommendation_decisions (
  id                uuid primary key default gen_random_uuid(),
  recommendation_id uuid not null references public.fie_recommendations (id) on delete cascade,
  farm_id           uuid not null references public.farms (id) on delete cascade,
  decision          text not null check (decision in ('accepted', 'rejected', 'modified')),
  reason            text check (reason is null or char_length(reason) <= 1000),
  decided_by        uuid references public.profiles (id) on delete set null,
  via               text not null default 'decision' check (via in ('decision', 'answer_feedback')),
  decided_at        timestamptz not null default clock_timestamp()
);
create index if not exists fie_rec_decisions_rec_idx on public.fie_recommendation_decisions (recommendation_id, decided_at desc);
create index if not exists fie_rec_decisions_farm_idx on public.fie_recommendation_decisions (farm_id);
create index if not exists fie_rec_decisions_by_idx on public.fie_recommendation_decisions (decided_by) where decided_by is not null;

create table if not exists public.fie_recommendation_outcomes (
  id                uuid primary key default gen_random_uuid(),
  recommendation_id uuid not null references public.fie_recommendations (id) on delete cascade,
  farm_id           uuid not null references public.farms (id) on delete cascade,
  observed_outcome  text not null check (char_length(observed_outcome) between 3 and 2000),
  rating            text check (rating is null or rating in ('better', 'same', 'worse', 'unknown')),
  provenance        text not null default 'farmer_reported' check (provenance = 'farmer_reported'),
  recorded_by       uuid references public.profiles (id) on delete set null,
  recorded_at       timestamptz not null default clock_timestamp()
);
create index if not exists fie_rec_outcomes_rec_idx on public.fie_recommendation_outcomes (recommendation_id, recorded_at desc);
create index if not exists fie_rec_outcomes_farm_idx on public.fie_recommendation_outcomes (farm_id);
create index if not exists fie_rec_outcomes_by_idx on public.fie_recommendation_outcomes (recorded_by) where recorded_by is not null;

-- Monitor hand-off (PR-10 fills it).
alter table public.fie_intelligence_events
  add column if not exists recommendation_id uuid references public.fie_recommendations (id) on delete set null;
create index if not exists fie_intelligence_events_rec_idx on public.fie_intelligence_events (recommendation_id)
  where recommendation_id is not null;

do $$
declare
  t text;
begin
  foreach t in array array['fie_recommendations', 'fie_recommendation_decisions', 'fie_recommendation_outcomes'] loop
    execute format('alter table public.%I owner to postgres', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.can_view_farm(farm_id))', t || '_read', t);
  end loop;
end $$;

-- Decisions and outcomes are append-only.
create or replace function private.fie_forbid_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception '% is append-only.', tg_table_name using errcode = '42501';
end;
$$;
alter function private.fie_forbid_change() owner to postgres;
revoke all on function private.fie_forbid_change() from public, anon, authenticated, service_role;

drop trigger if exists fie_rec_decisions_append_only on public.fie_recommendation_decisions;
create trigger fie_rec_decisions_append_only before update or delete on public.fie_recommendation_decisions
  for each row when (pg_trigger_depth() = 0) execute function private.fie_forbid_change();
drop trigger if exists fie_rec_outcomes_append_only on public.fie_recommendation_outcomes;
create trigger fie_rec_outcomes_append_only before update or delete on public.fie_recommendation_outcomes
  for each row when (pg_trigger_depth() = 0) execute function private.fie_forbid_change();

------------------------------------------------------------------------------------------------
-- 2. Server writer: one recommendation per audited answer (idempotent on trace id)
------------------------------------------------------------------------------------------------
create or replace function public.record_fie_recommendation(
  p_trace_id uuid,
  p_kind text,
  p_title text,
  p_summary text,
  p_crop_cycle_id uuid default null,
  p_sufficiency jsonb default '{}'::jsonb,
  p_context_snapshot_hash text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  e        public.ai_audit_events%rowtype;
  v_id     uuid;
  v_cycle  uuid;
  v_title  text := left(btrim(coalesce(p_title, '')), 160);
  v_sum    text := left(btrim(coalesce(p_summary, '')), 4000);
begin
  if p_trace_id is null or p_kind not in ('information', 'risk', 'recommendation')
     or char_length(v_title) < 3 or char_length(v_sum) < 1
     or (p_sufficiency is not null and (jsonb_typeof(p_sufficiency) <> 'object' or pg_column_size(p_sufficiency) > 8192))
     or (p_context_snapshot_hash is not null and p_context_snapshot_hash !~ '^[0-9a-f]{64}$') then
    raise exception 'Invalid recommendation.' using errcode = '22023';
  end if;

  select id into v_id from public.fie_recommendations where trace_id = p_trace_id;
  if found then
    return v_id;
  end if;

  select * into e from public.ai_audit_events where trace_id = p_trace_id;
  if not found then
    raise exception 'AI audit event not found.' using errcode = 'P0002';
  end if;
  if e.execution_outcome = 'failed' then
    raise exception 'A failed AI execution is not a recommendation.' using errcode = '22023';
  end if;

  if p_crop_cycle_id is not null then
    select id into v_cycle from public.crop_cycles where id = p_crop_cycle_id and farm_id = e.farm_id;
  end if;

  insert into public.fie_recommendations (
    farm_id, source, trace_id, kind, crop_cycle_id, title, summary, sufficiency, context_snapshot_hash,
    evidence_refs, memory_item_ids, provider, model_id, prompt_version, prompt_version_id, execution_outcome
  ) values (
    e.farm_id, 'assistant', p_trace_id,
    case when e.execution_outcome = 'completed' then p_kind else 'information' end,
    v_cycle, v_title, v_sum, coalesce(p_sufficiency, '{}'::jsonb), p_context_snapshot_hash,
    e.context_refs, e.memory_item_ids, e.provider, e.model_id, e.prompt_version, e.prompt_version_id,
    e.execution_outcome
  )
  on conflict (trace_id) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.fie_recommendations where trace_id = p_trace_id;
  end if;
  return v_id;
end;
$$;

alter function public.record_fie_recommendation(uuid, text, text, text, uuid, jsonb, text) owner to postgres;
revoke all on function public.record_fie_recommendation(uuid, text, text, text, uuid, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_fie_recommendation(uuid, text, text, text, uuid, jsonb, text) to service_role;

------------------------------------------------------------------------------------------------
-- 3. Farmer decision and outcome
------------------------------------------------------------------------------------------------
create or replace function public.decide_fie_recommendation(
  p_recommendation_id uuid,
  p_decision text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  r        public.fie_recommendations%rowtype;
  v_reason text := left(nullif(btrim(p_reason), ''), 1000);
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  if not private.account_active(v_uid) then
    raise exception 'Active account required.' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('accepted', 'rejected', 'modified') then
    raise exception 'Choose accept, reject or modify.' using errcode = '22023';
  end if;
  if p_decision = 'modified' and v_reason is null then
    raise exception 'Say what you changed.' using errcode = '22023';
  end if;

  select * into r from public.fie_recommendations where id = p_recommendation_id for update;
  if not found then
    raise exception 'Recommendation not found.' using errcode = 'P0002';
  end if;
  if not private.can_view_farm(r.farm_id) then
    raise exception 'Farm access denied.' using errcode = '42501';
  end if;
  if r.status in ('expired', 'superseded') or r.expires_at <= clock_timestamp() then
    raise exception 'This recommendation has expired.' using errcode = '22023';
  end if;

  update public.fie_recommendations
     set status = p_decision, decided_at = clock_timestamp()
   where id = r.id;

  insert into public.fie_recommendation_decisions (recommendation_id, farm_id, decision, reason, decided_by, via)
  values (r.id, r.farm_id, p_decision, v_reason, v_uid, 'decision');

  -- Keep answer feedback in step (one feedback row per person per answer).
  if r.trace_id is not null then
    insert into public.ai_audit_feedback (trace_id, actor_subject_id, outcome, note)
    values (r.trace_id, private.resolve_or_create_ai_actor(v_uid), p_decision, v_reason)
    on conflict on constraint ai_audit_feedback_one_per_actor_trace do nothing;
  end if;

  return jsonb_build_object('recommendation_id', r.id, 'status', p_decision);
end;
$$;

alter function public.decide_fie_recommendation(uuid, text, text) owner to postgres;
revoke all on function public.decide_fie_recommendation(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.decide_fie_recommendation(uuid, text, text) to authenticated;

create or replace function public.record_fie_recommendation_outcome(
  p_recommendation_id uuid,
  p_observed_outcome text,
  p_rating text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  r      public.fie_recommendations%rowtype;
  v_text text := left(btrim(coalesce(p_observed_outcome, '')), 2000);
  v_id   uuid;
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  if not private.account_active(v_uid) then
    raise exception 'Active account required.' using errcode = '42501';
  end if;
  if char_length(v_text) < 3 or (p_rating is not null and p_rating not in ('better', 'same', 'worse', 'unknown')) then
    raise exception 'Describe what happened.' using errcode = '22023';
  end if;

  select * into r from public.fie_recommendations where id = p_recommendation_id;
  if not found then
    raise exception 'Recommendation not found.' using errcode = 'P0002';
  end if;
  if not private.can_view_farm(r.farm_id) then
    raise exception 'Farm access denied.' using errcode = '42501';
  end if;
  if r.status not in ('accepted', 'modified') then
    raise exception 'Record an outcome after you accept or modify the recommendation.' using errcode = '22023';
  end if;

  insert into public.fie_recommendation_outcomes (recommendation_id, farm_id, observed_outcome, rating, recorded_by)
  values (r.id, r.farm_id, v_text, p_rating, v_uid)
  returning id into v_id;
  return v_id;
end;
$$;

alter function public.record_fie_recommendation_outcome(uuid, text, text) owner to postgres;
revoke all on function public.record_fie_recommendation_outcome(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.record_fie_recommendation_outcome(uuid, text, text) to authenticated;

------------------------------------------------------------------------------------------------
-- 4. Answer feedback decides the open recommendation for that answer
------------------------------------------------------------------------------------------------
create or replace function private.fie_feedback_decides_recommendation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.fie_recommendations%rowtype;
begin
  select * into r from public.fie_recommendations
   where trace_id = new.trace_id and status = 'open' and expires_at > clock_timestamp()
     for update;
  if not found then
    return new;
  end if;
  update public.fie_recommendations set status = new.outcome, decided_at = clock_timestamp() where id = r.id;
  insert into public.fie_recommendation_decisions (recommendation_id, farm_id, decision, reason, decided_by, via)
  values (r.id, r.farm_id, new.outcome, new.note, auth.uid(), 'answer_feedback');
  return new;
end;
$$;
alter function private.fie_feedback_decides_recommendation() owner to postgres;
revoke all on function private.fie_feedback_decides_recommendation() from public, anon, authenticated, service_role;

drop trigger if exists ai_audit_feedback_decides_recommendation on public.ai_audit_feedback;
create trigger ai_audit_feedback_decides_recommendation
  after insert on public.ai_audit_feedback
  for each row execute function private.fie_feedback_decides_recommendation();
