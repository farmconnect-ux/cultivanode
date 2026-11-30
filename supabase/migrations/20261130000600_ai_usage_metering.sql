-- PR-13 (blueprint 5.8: "Token and cost metering"; part of the super-admin intelligence register).
--
-- 1. public.ai_usage_events: append-only token counts per audited AI run (one row per trace and
--    surface), written by the server only. No actor or farm id is stored: it links to the AI audit
--    row through the trace id, which already holds the pseudonymous actor.
-- 2. public.ai_model_prices: append-only price history per provider and model, entered by staff
--    with ai.manage. Nothing is seeded: a cost is shown only once staff enter the provider's price.
-- 3. public.admin_ai_usage_summary: staff summary of runs, tokens and estimated cost by model and day.

create table if not exists public.ai_usage_events (
  id            uuid primary key default gen_random_uuid(),
  trace_id      uuid not null,
  surface       text not null check (surface in ('assistant', 'photo_diagnosis')),
  provider      text not null check (provider in ('claude', 'gemini', 'openai', 'rule-engine')),
  model_id      text not null check (char_length(model_id) between 1 and 128),
  input_tokens  integer not null default 0 check (input_tokens between 0 and 10000000),
  output_tokens integer not null default 0 check (output_tokens between 0 and 10000000),
  attempts      integer not null default 1 check (attempts between 1 and 20),
  created_at    timestamptz not null default clock_timestamp(),
  unique (trace_id, surface)
);
create index if not exists ai_usage_events_created_idx on public.ai_usage_events (created_at desc);
create index if not exists ai_usage_events_model_idx on public.ai_usage_events (provider, model_id, created_at desc);

create table if not exists public.ai_model_prices (
  id                        uuid primary key default gen_random_uuid(),
  provider                  text not null check (provider in ('claude', 'gemini', 'openai')),
  model_id                  text not null check (char_length(model_id) between 1 and 128),
  input_usd_per_million     numeric(12,4) not null check (input_usd_per_million >= 0 and input_usd_per_million <= 10000),
  output_usd_per_million    numeric(12,4) not null check (output_usd_per_million >= 0 and output_usd_per_million <= 10000),
  effective_from            timestamptz not null default clock_timestamp(),
  set_by                    uuid references public.profiles (id) on delete set null,
  created_at                timestamptz not null default clock_timestamp()
);
create index if not exists ai_model_prices_lookup_idx on public.ai_model_prices (provider, model_id, effective_from desc);

do $$
declare
  t text;
begin
  foreach t in array array['ai_usage_events', 'ai_model_prices'] loop
    execute format('alter table public.%I owner to postgres', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;

drop trigger if exists ai_usage_events_append_only on public.ai_usage_events;
create trigger ai_usage_events_append_only before update or delete on public.ai_usage_events
  for each row when (pg_trigger_depth() = 0) execute function private.fie_forbid_change();
drop trigger if exists ai_model_prices_append_only on public.ai_model_prices;
create trigger ai_model_prices_append_only before update or delete on public.ai_model_prices
  for each row when (pg_trigger_depth() = 0) execute function private.fie_forbid_change();

------------------------------------------------------------------------------------------------
-- Server writer (idempotent on trace and surface).
------------------------------------------------------------------------------------------------
create or replace function public.record_ai_usage(
  p_trace_id uuid,
  p_surface text,
  p_provider text,
  p_model_id text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_attempts integer default 1
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_trace_id is null then
    raise exception 'A trace id is required.' using errcode = '22023';
  end if;
  insert into public.ai_usage_events (trace_id, surface, provider, model_id, input_tokens, output_tokens, attempts)
  values (p_trace_id, p_surface, p_provider, left(coalesce(nullif(btrim(p_model_id), ''), p_provider), 128),
          greatest(coalesce(p_input_tokens, 0), 0), greatest(coalesce(p_output_tokens, 0), 0),
          least(greatest(coalesce(p_attempts, 1), 1), 20))
  on conflict (trace_id, surface) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.ai_usage_events where trace_id = p_trace_id and surface = p_surface;
  end if;
  return v_id;
end;
$$;

alter function public.record_ai_usage(uuid, text, text, text, integer, integer, integer) owner to postgres;
revoke all on function public.record_ai_usage(uuid, text, text, text, integer, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.record_ai_usage(uuid, text, text, text, integer, integer, integer) to service_role;

------------------------------------------------------------------------------------------------
-- Staff: set a model price (ai.manage).
------------------------------------------------------------------------------------------------
create or replace function public.admin_set_ai_model_price(
  p_provider text,
  p_model_id text,
  p_input_usd_per_million numeric,
  p_output_usd_per_million numeric
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  if not private.account_active(v_uid) or not public.has_permission('ai.manage') then
    raise exception 'AI management permission required.' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('claude', 'gemini', 'openai') then
    raise exception 'Choose Claude, Gemini or OpenAI.' using errcode = '22023';
  end if;
  if p_model_id is null or char_length(btrim(p_model_id)) not between 1 and 128 then
    raise exception 'Enter the model id exactly as the provider names it.' using errcode = '22023';
  end if;
  if p_input_usd_per_million is null or p_output_usd_per_million is null
     or p_input_usd_per_million < 0 or p_output_usd_per_million < 0
     or p_input_usd_per_million > 10000 or p_output_usd_per_million > 10000 then
    raise exception 'Enter prices in US dollars per million tokens.' using errcode = '22023';
  end if;
  insert into public.ai_model_prices (provider, model_id, input_usd_per_million, output_usd_per_million, set_by)
  values (p_provider, btrim(p_model_id), p_input_usd_per_million, p_output_usd_per_million, v_uid)
  returning id into v_id;
  return v_id;
end;
$$;

alter function public.admin_set_ai_model_price(text, text, numeric, numeric) owner to postgres;
revoke all on function public.admin_set_ai_model_price(text, text, numeric, numeric)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_set_ai_model_price(text, text, numeric, numeric) to authenticated;

------------------------------------------------------------------------------------------------
-- Staff summary (ai.manage or audit.read). The price in force when each run happened is used.
------------------------------------------------------------------------------------------------
create or replace function public.admin_ai_usage_summary(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_since timestamptz;
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  if not private.account_active(v_uid)
     or not (public.has_permission('ai.manage') or public.has_permission('audit.read')) then
    raise exception 'AI governance permission required.' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 365 then
    raise exception 'Choose a window between 1 and 365 days.' using errcode = '22023';
  end if;
  v_since := now() - make_interval(days => p_days);

  return (
    with priced as (
      select u.*, p.input_usd_per_million, p.output_usd_per_million,
             case when p.id is null then null
                  else (u.input_tokens * p.input_usd_per_million + u.output_tokens * p.output_usd_per_million) / 1000000.0 end as cost_usd
        from public.ai_usage_events u
        left join lateral (
          select x.* from public.ai_model_prices x
           where x.provider = u.provider and x.model_id = u.model_id and x.effective_from <= u.created_at
           order by x.effective_from desc limit 1
        ) p on true
       where u.created_at >= v_since
    )
    select jsonb_build_object(
      'window_days', p_days,
      'since', v_since,
      'totals', (select jsonb_build_object(
                   'runs', count(*)::integer,
                   'input_tokens', coalesce(sum(input_tokens), 0)::bigint,
                   'output_tokens', coalesce(sum(output_tokens), 0)::bigint,
                   'cost_usd', round(sum(cost_usd), 4),
                   'unpriced_runs', count(*) filter (where cost_usd is null and provider <> 'rule-engine')::integer)
                 from priced),
      'by_model', coalesce((
        select jsonb_agg(m order by m.runs desc, m.provider, m.model_id)
          from (select provider, model_id, surface, count(*)::integer as runs,
                       sum(input_tokens)::bigint as input_tokens, sum(output_tokens)::bigint as output_tokens,
                       round(sum(cost_usd), 4) as cost_usd,
                       bool_or(cost_usd is null and provider <> 'rule-engine') as has_unpriced
                  from priced group by 1, 2, 3) m), '[]'::jsonb),
      'by_day', coalesce((
        select jsonb_agg(d order by d.day desc)
          from (select (created_at at time zone 'Africa/Lagos')::date as day, count(*)::integer as runs,
                       sum(input_tokens + output_tokens)::bigint as tokens, round(sum(cost_usd), 4) as cost_usd
                  from priced group by 1) d), '[]'::jsonb),
      'prices', coalesce((
        select jsonb_agg(p order by p.provider, p.model_id)
          from (select distinct on (provider, model_id) provider, model_id, input_usd_per_million,
                       output_usd_per_million, effective_from
                  from public.ai_model_prices order by provider, model_id, effective_from desc) p), '[]'::jsonb)
    )
  );
end;
$$;

alter function public.admin_ai_usage_summary(integer) owner to postgres;
revoke all on function public.admin_ai_usage_summary(integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_ai_usage_summary(integer) to authenticated;
