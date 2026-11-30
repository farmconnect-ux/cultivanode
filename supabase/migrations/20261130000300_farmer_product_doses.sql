-- Owner refinement, 30 Nov 2026: CultivaNode has no sourced dose for any spray product, so the spray
-- planner asks the farmer for the rate on their own product label. That dose is stored for the farmer
-- and product and reused next time unless they change it.
--
-- 1. farmer_product_doses: one current dose per farmer and product, readable only by that farmer.
--    Source is always 'farmer_supplied': it is never a CultivaNode recommendation.
-- 2. farmer_product_dose_events: append-only audit of every set, change, clear and use.
-- 3. Prohibited products are refused, by ingredient and by brand, even with a farmer-supplied dose.

create table if not exists public.farmer_product_doses (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  product_key text not null check (product_key ~ '^[a-z0-9][a-z0-9:_-]{1,79}$'),
  product_name text not null check (length(btrim(product_name)) between 2 and 120),
  active_ingredient text check (active_ingredient is null or length(btrim(active_ingredient)) between 2 and 120),
  rate_per_ha numeric(12,4) not null check (rate_per_ha > 0 and rate_per_ha <= 1000),
  rate_unit text not null check (rate_unit in ('L', 'kg')),
  spray_volume_l_per_ha numeric(10,2) check (spray_volume_l_per_ha is null or (spray_volume_l_per_ha > 0 and spray_volume_l_per_ha <= 5000)),
  phi_days integer check (phi_days is null or phi_days between 0 and 365),
  rei_hours integer check (rei_hours is null or rei_hours between 0 and 720),
  source text not null default 'farmer_supplied' check (source = 'farmer_supplied'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (profile_id, product_key)
);

alter table public.farmer_product_doses enable row level security;
drop policy if exists farmer_product_doses_select_own on public.farmer_product_doses;
create policy farmer_product_doses_select_own on public.farmer_product_doses
  for select to authenticated using (profile_id = (select auth.uid()));
revoke all on public.farmer_product_doses from anon, authenticated;
grant select on public.farmer_product_doses to authenticated;

create table if not exists public.farmer_product_dose_events (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  product_key text not null,
  action text not null check (action in ('set', 'changed', 'cleared', 'used')),
  dose jsonb not null default '{}'::jsonb check (jsonb_typeof(dose) = 'object'),
  context jsonb not null default '{}'::jsonb check (jsonb_typeof(context) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists farmer_product_dose_events_profile_idx
  on public.farmer_product_dose_events (profile_id, created_at desc);

alter table public.farmer_product_dose_events enable row level security;
drop policy if exists farmer_product_dose_events_select_own on public.farmer_product_dose_events;
create policy farmer_product_dose_events_select_own on public.farmer_product_dose_events
  for select to authenticated using (profile_id = (select auth.uid()));
revoke all on public.farmer_product_dose_events from anon, authenticated;
grant select on public.farmer_product_dose_events to authenticated;

drop trigger if exists farmer_product_dose_events_append_only on public.farmer_product_dose_events;
create trigger farmer_product_dose_events_append_only
  before update or delete on public.farmer_product_dose_events
  for each row execute function private.forbid_change();

create or replace function public.set_farmer_product_dose(
  p_product_key text,
  p_product_name text,
  p_active_ingredient text,
  p_rate_per_ha numeric,
  p_rate_unit text,
  p_spray_volume_l_per_ha numeric default null,
  p_phi_days integer default null,
  p_rei_hours integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_banned text;
  v_existed boolean;
  v_dose jsonb;
begin
  if v_uid is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  v_banned := private.agrochemical_banned_match(coalesce(p_product_name, '') || ' ' || coalesce(p_active_ingredient, '') || ' ' || coalesce(p_product_key, ''));
  if v_banned is not null then
    raise exception 'This product is prohibited for agricultural use in Nigeria (%). It cannot be planned, even with your own dose.', v_banned
      using errcode = '22023';
  end if;
  if p_rate_per_ha is null or p_rate_per_ha <= 0 or p_rate_per_ha > 1000 then
    raise exception 'Enter the rate per hectare from your product label.' using errcode = '22023';
  end if;
  if p_rate_unit is null or p_rate_unit not in ('L', 'kg') then
    raise exception 'Choose litres or kilograms per hectare.' using errcode = '22023';
  end if;

  select exists (select 1 from public.farmer_product_doses where profile_id = v_uid and product_key = p_product_key) into v_existed;

  insert into public.farmer_product_doses as d
    (profile_id, product_key, product_name, active_ingredient, rate_per_ha, rate_unit, spray_volume_l_per_ha, phi_days, rei_hours)
  values
    (v_uid, p_product_key, btrim(p_product_name), nullif(btrim(coalesce(p_active_ingredient, '')), ''), p_rate_per_ha, p_rate_unit,
     p_spray_volume_l_per_ha, p_phi_days, p_rei_hours)
  on conflict (profile_id, product_key) do update set
    product_name = excluded.product_name,
    active_ingredient = excluded.active_ingredient,
    rate_per_ha = excluded.rate_per_ha,
    rate_unit = excluded.rate_unit,
    spray_volume_l_per_ha = excluded.spray_volume_l_per_ha,
    phi_days = excluded.phi_days,
    rei_hours = excluded.rei_hours,
    updated_at = now();

  v_dose := jsonb_build_object(
    'product_name', btrim(p_product_name), 'active_ingredient', p_active_ingredient,
    'rate_per_ha', p_rate_per_ha, 'rate_unit', p_rate_unit, 'spray_volume_l_per_ha', p_spray_volume_l_per_ha,
    'phi_days', p_phi_days, 'rei_hours', p_rei_hours, 'source', 'farmer_supplied');
  insert into public.farmer_product_dose_events (profile_id, product_key, action, dose)
  values (v_uid, p_product_key, case when v_existed then 'changed' else 'set' end, v_dose);
end;
$$;

create or replace function public.clear_farmer_product_dose(p_product_key text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  delete from public.farmer_product_doses where profile_id = v_uid and product_key = p_product_key;
  if found then
    insert into public.farmer_product_dose_events (profile_id, product_key, action) values (v_uid, p_product_key, 'cleared');
  end if;
end;
$$;

create or replace function public.record_farmer_product_dose_use(p_product_key text, p_context jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.farmer_product_doses%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  select * into v_row from public.farmer_product_doses where profile_id = v_uid and product_key = p_product_key;
  if not found then
    raise exception 'No saved dose for this product.' using errcode = 'P0002';
  end if;
  insert into public.farmer_product_dose_events (profile_id, product_key, action, dose, context)
  values (v_uid, p_product_key, 'used',
          jsonb_build_object('rate_per_ha', v_row.rate_per_ha, 'rate_unit', v_row.rate_unit,
                             'spray_volume_l_per_ha', v_row.spray_volume_l_per_ha, 'phi_days', v_row.phi_days,
                             'rei_hours', v_row.rei_hours, 'source', v_row.source),
          case when jsonb_typeof(coalesce(p_context, '{}'::jsonb)) = 'object' then coalesce(p_context, '{}'::jsonb) else '{}'::jsonb end);
end;
$$;

alter function public.set_farmer_product_dose(text, text, text, numeric, text, numeric, integer, integer) owner to postgres;
alter function public.clear_farmer_product_dose(text) owner to postgres;
alter function public.record_farmer_product_dose_use(text, jsonb) owner to postgres;
revoke all on function public.set_farmer_product_dose(text, text, text, numeric, text, numeric, integer, integer) from public, anon;
revoke all on function public.clear_farmer_product_dose(text) from public, anon;
revoke all on function public.record_farmer_product_dose_use(text, jsonb) from public, anon;
grant execute on function public.set_farmer_product_dose(text, text, text, numeric, text, numeric, integer, integer) to authenticated;
grant execute on function public.clear_farmer_product_dose(text) to authenticated;
grant execute on function public.record_farmer_product_dose_use(text, jsonb) to authenticated;
