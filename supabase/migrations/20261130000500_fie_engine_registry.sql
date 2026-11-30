-- PR-12 (blueprint BP-3, Engine 5 "Deterministic calculation"; RSN-AC-01, RSN-AC-03, RSN-AC-04).
--
-- 1. public.fie_engines: the registry of deterministic calculators. Each engine version has an input
--    schema and an approval state. Only an 'approved' engine version may produce an 'ok' result with
--    numbers; a 'provisional' or 'retired' engine can only record that it refused or lacked evidence.
-- 2. public.fie_calculation_runs: append-only record of every engine run (inputs, a database-computed
--    input hash, result status, outputs, reason codes), visible to the farm (or, without a farm, to the
--    person who ran it). The numeric validator and the recommendation record point at these rows.
-- 3. A run that carries a trace id is linked to the recommendation with the same trace id, whichever
--    is written first, so RSN-AC-04 "engine runs" is filled without changing the recommendation writer.
--
-- No agronomic number is stored here: the registry holds metadata only, and outputs are whatever the
-- engine computed from the caller's own inputs.

------------------------------------------------------------------------------------------------
-- 1. Registry
------------------------------------------------------------------------------------------------
create table if not exists public.fie_engines (
  engine_key     text not null check (engine_key ~ '^[a-z][a-z0-9_]{2,60}$'),
  version        text not null check (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  title          text not null check (char_length(title) between 3 and 120),
  description    text not null check (char_length(description) between 3 and 1000),
  approval_state text not null check (approval_state in ('approved', 'provisional', 'retired')),
  input_schema   jsonb not null default '{}'::jsonb check (jsonb_typeof(input_schema) = 'object'),
  output_fields  text[] not null default '{}'::text[],
  created_at     timestamptz not null default clock_timestamp(),
  primary key (engine_key, version)
);

insert into public.fie_engines (engine_key, version, title, description, approval_state, input_schema, output_fields) values
  ('spray_plan_farmer_dose', '1.0.0', 'Spray planner (farmer''s own label dose)',
   'Works out product, water, knapsack tanks and harvest date from the rate the farmer copied from their own product label. Refuses prohibited products. Without a dose it returns no quantities.',
   'approved',
   '{"required":["productName","areaHectares","applicationDate","knapsackTankLiters"],"optional":["activeIngredient","plannedHarvestDate","farmerDose"],"units":{"areaHectares":"ha","knapsackTankLiters":"L"}}'::jsonb,
   array['totalChemicalRequiredLitersOrKg', 'totalWaterVolumeLiters', 'knapsackTanksCount', 'dosePerTankMlOrGrams', 'earliestSafeHarvestDate', 'reEntryIntervalHours']),
  ('fertiliser_recommendation', '2.0.0', 'Fertiliser recommendation',
   'Fail-closed fertiliser engine. Every built-in protocol is provisional until an agronomist approves it, so this engine records refusals and missing evidence only.',
   'provisional',
   '{"required":["cropId","targetYieldTonnesPerHa","farmAreaHectares","soil","zone","farmId"],"optional":["plotId","growthStage","requestId"],"units":{"farmAreaHectares":"ha","targetYieldTonnesPerHa":"t/ha"}}'::jsonb,
   array[]::text[])
on conflict (engine_key, version) do nothing;

------------------------------------------------------------------------------------------------
-- 2. Runs
------------------------------------------------------------------------------------------------
create table if not exists public.fie_calculation_runs (
  id               uuid primary key default gen_random_uuid(),
  engine_key       text not null,
  engine_version   text not null,
  protocol_version text check (protocol_version is null or char_length(protocol_version) <= 80),
  input_hash       text not null check (input_hash ~ '^[0-9a-f]{64}$'),
  inputs           jsonb not null check (jsonb_typeof(inputs) = 'object' and pg_column_size(inputs) <= 16384),
  result_status    text not null check (result_status in ('ok', 'insufficient_evidence', 'refused', 'invalid_input')),
  outputs          jsonb not null default '{}'::jsonb check (jsonb_typeof(outputs) = 'object' and pg_column_size(outputs) <= 16384),
  reason_codes     text[] not null default '{}'::text[],
  farm_id          uuid references public.farms (id) on delete cascade,
  profile_id       uuid references public.profiles (id) on delete set null,
  trace_id         uuid,
  created_at       timestamptz not null default clock_timestamp(),
  foreign key (engine_key, engine_version) references public.fie_engines (engine_key, version),
  check (result_status = 'ok' or outputs = '{}'::jsonb),
  check (result_status = 'ok' or cardinality(reason_codes) > 0)
);

create index if not exists fie_calculation_runs_farm_idx on public.fie_calculation_runs (farm_id, created_at desc) where farm_id is not null;
create index if not exists fie_calculation_runs_profile_idx on public.fie_calculation_runs (profile_id, created_at desc) where profile_id is not null;
create index if not exists fie_calculation_runs_trace_idx on public.fie_calculation_runs (trace_id) where trace_id is not null;
create index if not exists fie_calculation_runs_engine_idx on public.fie_calculation_runs (engine_key, engine_version);

alter table public.fie_engines owner to postgres;
alter table public.fie_engines enable row level security;
alter table public.fie_engines force row level security;
revoke all on table public.fie_engines from public, anon, authenticated, service_role;
grant select on table public.fie_engines to authenticated, service_role;
drop policy if exists fie_engines_read on public.fie_engines;
create policy fie_engines_read on public.fie_engines for select to authenticated, service_role using (true);

alter table public.fie_calculation_runs owner to postgres;
alter table public.fie_calculation_runs enable row level security;
alter table public.fie_calculation_runs force row level security;
revoke all on table public.fie_calculation_runs from public, anon, authenticated, service_role;
grant select on table public.fie_calculation_runs to authenticated;
drop policy if exists fie_calculation_runs_read on public.fie_calculation_runs;
create policy fie_calculation_runs_read on public.fie_calculation_runs for select to authenticated
  using (
    (farm_id is not null and public.can_view_farm(farm_id))
    or (farm_id is null and profile_id = (select auth.uid()))
  );

drop trigger if exists fie_calculation_runs_append_only on public.fie_calculation_runs;
create trigger fie_calculation_runs_append_only before update or delete on public.fie_calculation_runs
  for each row when (pg_trigger_depth() = 0) execute function private.fie_forbid_change();

------------------------------------------------------------------------------------------------
-- 3. Writer. The signed-in caller records their own run; the server (service role) may record a
--    run for a named person. The input hash is computed here, never taken from the caller.
------------------------------------------------------------------------------------------------
create or replace function public.record_fie_calculation_run(
  p_engine_key text,
  p_engine_version text,
  p_inputs jsonb,
  p_result_status text,
  p_outputs jsonb default '{}'::jsonb,
  p_reason_codes text[] default '{}'::text[],
  p_farm_id uuid default null,
  p_trace_id uuid default null,
  p_protocol_version text default null,
  p_profile_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_server boolean := coalesce(auth.role(), '') = 'service_role';
  v_profile uuid;
  v_state text;
  v_codes text[];
  v_id uuid;
  v_hash text;
begin
  if v_uid is null and not v_is_server then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  v_profile := case when v_is_server then p_profile_id else v_uid end;

  select approval_state into v_state from public.fie_engines
   where engine_key = p_engine_key and version = p_engine_version;
  if v_state is null then
    raise exception 'Engine % version % is not registered.', p_engine_key, p_engine_version using errcode = '22023';
  end if;
  if p_result_status is null or p_result_status not in ('ok', 'insufficient_evidence', 'refused', 'invalid_input') then
    raise exception 'Unknown result status.' using errcode = '22023';
  end if;
  if p_result_status = 'ok' and v_state <> 'approved' then
    raise exception 'Engine % version % is %, so it cannot produce numbers.', p_engine_key, p_engine_version, v_state
      using errcode = '22023';
  end if;
  if p_inputs is null or jsonb_typeof(p_inputs) <> 'object' then
    raise exception 'Inputs must be an object.' using errcode = '22023';
  end if;
  if p_outputs is not null and jsonb_typeof(p_outputs) <> 'object' then
    raise exception 'Outputs must be an object.' using errcode = '22023';
  end if;
  if p_farm_id is not null and not v_is_server and not private.can_view_farm(p_farm_id) then
    raise exception 'You cannot record a calculation for this farm.' using errcode = '42501';
  end if;
  if p_farm_id is not null and v_is_server and not exists (select 1 from public.farms where id = p_farm_id) then
    raise exception 'Farm not found.' using errcode = 'P0002';
  end if;

  v_codes := coalesce((select array_agg(distinct c order by c) from unnest(coalesce(p_reason_codes, '{}'::text[])) c
                        where c ~ '^[a-z][a-z0-9_]{1,63}$'), '{}'::text[]);
  if p_result_status <> 'ok' and cardinality(v_codes) = 0 then
    v_codes := array[p_result_status];
  end if;
  v_hash := encode(extensions.digest(convert_to(p_inputs::text, 'UTF8'), 'sha256'), 'hex');

  insert into public.fie_calculation_runs
    (engine_key, engine_version, protocol_version, input_hash, inputs, result_status, outputs, reason_codes,
     farm_id, profile_id, trace_id)
  values
    (p_engine_key, p_engine_version, nullif(btrim(coalesce(p_protocol_version, '')), ''), v_hash, p_inputs, p_result_status,
     case when p_result_status = 'ok' then coalesce(p_outputs, '{}'::jsonb) else '{}'::jsonb end, v_codes,
     p_farm_id, v_profile, p_trace_id)
  returning id into v_id;

  return jsonb_build_object('calculation_run_id', v_id, 'input_hash', v_hash, 'result_status', p_result_status,
                            'approval_state', v_state);
end;
$$;

alter function public.record_fie_calculation_run(text, text, jsonb, text, jsonb, text[], uuid, uuid, text, uuid) owner to postgres;
revoke all on function public.record_fie_calculation_run(text, text, jsonb, text, jsonb, text[], uuid, uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.record_fie_calculation_run(text, text, jsonb, text, jsonb, text[], uuid, uuid, text, uuid)
  to authenticated, service_role;

------------------------------------------------------------------------------------------------
-- 4. Link runs and recommendations that share a trace id (RSN-AC-04).
------------------------------------------------------------------------------------------------
create or replace function private.fie_link_run_to_recommendation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.trace_id is not null then
    update public.fie_recommendations r
       set calculation_run_ids = array_append(r.calculation_run_ids, new.id)
     where r.trace_id = new.trace_id
       and not (new.id = any (r.calculation_run_ids))
       and (new.farm_id is null or r.farm_id = new.farm_id);
  end if;
  return null;
end;
$$;

create or replace function private.fie_link_recommendation_to_runs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.trace_id is not null then
    new.calculation_run_ids := coalesce((
      select array_agg(distinct x)
        from (select unnest(new.calculation_run_ids) x
              union
              select c.id from public.fie_calculation_runs c
               where c.trace_id = new.trace_id and (c.farm_id is null or c.farm_id = new.farm_id)) s), '{}'::uuid[]);
  end if;
  return new;
end;
$$;

alter function private.fie_link_run_to_recommendation() owner to postgres;
alter function private.fie_link_recommendation_to_runs() owner to postgres;
revoke all on function private.fie_link_run_to_recommendation() from public, anon, authenticated, service_role;
revoke all on function private.fie_link_recommendation_to_runs() from public, anon, authenticated, service_role;

drop trigger if exists fie_calculation_runs_link on public.fie_calculation_runs;
create trigger fie_calculation_runs_link after insert on public.fie_calculation_runs
  for each row execute function private.fie_link_run_to_recommendation();

drop trigger if exists fie_recommendations_link_runs on public.fie_recommendations;
create trigger fie_recommendations_link_runs before insert on public.fie_recommendations
  for each row execute function private.fie_link_recommendation_to_runs();
