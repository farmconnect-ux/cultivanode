-- PR-10 (blueprint Engine 6, §5.6): more farm monitors, quiet hours, and a system audit row per run.
--
-- 1. Quiet hours (Engine 6 "apply cooldowns and quiet hours"): non-urgent alerts raised while the farm
--    owner is in quiet hours (default 21:00 to 06:00 Lagos time) are held and delivered when quiet hours
--    end, by an hourly scheduled task. Urgent alerts are never held. The farmer can change or turn off
--    quiet hours (set_alert_quiet_hours).
-- 2. System audit (Engine 6 execution model "each monitor run writes actor_kind = 'system' audit
--    records"): fie_monitor_run_audit holds one append-only row per run, farm and monitor that raised
--    something, readable by the farm.
-- 3. Five monitors from the catalogue, all deterministic and number-free on agronomy:
--    harvest_window_approaching (opportunity), budget_overrun (anomaly), machinery_maintenance_due,
--    labour_shortfall and livestock_feed_running_out (need).
-- run_farm_monitors is copied from 20261129000600 with the new branches, the held-alert release and
-- the audit write; run_scheduled_task is copied from 20261128000100 with one new branch.

------------------------------------------------------------------------------------------------
-- 1. Quiet hours
------------------------------------------------------------------------------------------------
alter table public.notification_preferences
  add column if not exists quiet_hours_on boolean not null default true,
  add column if not exists quiet_start smallint not null default 21 check (quiet_start between 0 and 23),
  add column if not exists quiet_end smallint not null default 6 check (quiet_end between 0 and 23);

comment on column public.notification_preferences.quiet_start is 'Hour (0-23, Africa/Lagos) non-urgent farm alerts start being held.';
comment on column public.notification_preferences.quiet_end is 'Hour (0-23, Africa/Lagos) held farm alerts are delivered.';

alter table public.fie_intelligence_events
  add column if not exists delivery_status text not null default 'sent'
    check (delivery_status in ('sent', 'held', 'dropped')),
  add column if not exists alert_kind text check (alert_kind is null or alert_kind ~ '^farm_[a-z_]{3,40}$'),
  add column if not exists alert_data jsonb check (alert_data is null or jsonb_typeof(alert_data) = 'object'),
  add column if not exists delivered_at timestamptz;

create index if not exists fie_intelligence_events_held_idx
  on public.fie_intelligence_events (detected_at) where delivery_status = 'held';

create or replace function private.fie_in_quiet_hours(p_profile uuid, p_at timestamptz default clock_timestamp())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with pref as (
    select coalesce(n.quiet_hours_on, true) as on_, coalesce(n.quiet_start, 21) as s, coalesce(n.quiet_end, 6) as e
      from (select 1) one
      left join public.notification_preferences n on n.profile_id = p_profile
  ), h as (
    select extract(hour from (p_at at time zone 'Africa/Lagos'))::int as hr
  )
  select case
           when not pref.on_ or pref.s = pref.e then false
           when pref.s > pref.e then h.hr >= pref.s or h.hr < pref.e
           else h.hr >= pref.s and h.hr < pref.e
         end
    from pref, h;
$$;

alter function private.fie_in_quiet_hours(uuid, timestamptz) owner to postgres;
revoke all on function private.fie_in_quiet_hours(uuid, timestamptz) from public, anon, authenticated, service_role;

create or replace function public.set_alert_quiet_hours(p_on boolean, p_start integer default 21, p_end integer default 6)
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
  if p_on is null or p_start is null or p_end is null or p_start not between 0 and 23 or p_end not between 0 and 23 then
    raise exception 'Choose quiet hours between 0 and 23.' using errcode = '22023';
  end if;
  insert into public.notification_preferences (profile_id, quiet_hours_on, quiet_start, quiet_end, updated_at)
  values (v_uid, p_on, p_start, p_end, clock_timestamp())
  on conflict (profile_id) do update
    set quiet_hours_on = excluded.quiet_hours_on, quiet_start = excluded.quiet_start,
        quiet_end = excluded.quiet_end, updated_at = excluded.updated_at;
end;
$$;

alter function public.set_alert_quiet_hours(boolean, integer, integer) owner to postgres;
revoke all on function public.set_alert_quiet_hours(boolean, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.set_alert_quiet_hours(boolean, integer, integer) to authenticated;

-- fie_raise_event copied from 20261126000000: keeps the alert so it can be held, and holds a
-- non-urgent alert during the owner's quiet hours.
create or replace function private.fie_raise_event(
  p_farm_id        uuid,
  p_monitor_key    text,
  p_severity       text,
  p_subject_type   text,
  p_subject_id     uuid,
  p_crop_cycle_id  uuid,
  p_dedup_key      text,
  p_evidence       jsonb,
  p_kind           text,
  p_note_data      jsonb,
  p_trace_id       uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_id    uuid;
  v_hold  boolean;
  v_data  jsonb;
begin
  if exists (
    select 1 from public.fie_intelligence_events e
     where e.dedup_key = p_dedup_key
       and e.cooldown_until > clock_timestamp()
  ) then
    return false;
  end if;

  select owner_id into v_owner from public.farms where id = p_farm_id;
  if v_owner is null then
    return false;
  end if;

  v_hold := p_severity <> 'urgent' and private.fie_in_quiet_hours(v_owner);

  insert into public.fie_intelligence_events (
    farm_id, monitor_key, monitor_version, event_type, severity, subject_type, subject_id,
    crop_cycle_id, dedup_key, evidence, notified_profile_id, run_trace_id, cooldown_until,
    delivery_status, alert_kind, alert_data, delivered_at
  ) values (
    p_farm_id, p_monitor_key, 0, 'need', p_severity, p_subject_type, p_subject_id,
    p_crop_cycle_id, p_dedup_key, coalesce(p_evidence, '{}'::jsonb), v_owner, p_trace_id,
    clock_timestamp() + interval '1 hour',  -- replaced by the trigger from the registry
    case when v_hold then 'held' else 'sent' end, p_kind, coalesce(p_note_data, '{}'::jsonb),
    case when v_hold then null else clock_timestamp() end
  )
  returning id into v_id;

  if not v_hold then
    v_data := coalesce(p_note_data, '{}'::jsonb) || jsonb_build_object('event_id', v_id, 'monitor_key', p_monitor_key);
    perform private.notify(v_owner, p_kind, null, v_data, false);
  end if;
  return true;
end;
$$;

alter function private.fie_raise_event(uuid, text, text, text, uuid, uuid, text, jsonb, text, jsonb, uuid) owner to postgres;
revoke all on function private.fie_raise_event(uuid, text, text, text, uuid, uuid, text, jsonb, text, jsonb, uuid)
  from public, anon, authenticated, service_role;

-- Deliver held alerts whose owner is out of quiet hours. Alerts answered or closed meanwhile are dropped.
create or replace function private.fie_release_held_alerts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_count integer := 0;
begin
  update public.fie_intelligence_events
     set delivery_status = 'dropped'
   where delivery_status = 'held' and status <> 'open';

  for r in
    select e.id, e.notified_profile_id, e.alert_kind, e.alert_data, e.monitor_key
      from public.fie_intelligence_events e
     where e.delivery_status = 'held'
       and e.notified_profile_id is not null
       and not private.fie_in_quiet_hours(e.notified_profile_id)
     order by e.detected_at
     limit 5000
     for update skip locked
  loop
    perform private.notify(
      r.notified_profile_id, r.alert_kind, null,
      coalesce(r.alert_data, '{}'::jsonb) || jsonb_build_object('event_id', r.id, 'monitor_key', r.monitor_key),
      false
    );
    update public.fie_intelligence_events
       set delivery_status = 'sent', delivered_at = clock_timestamp()
     where id = r.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

alter function private.fie_release_held_alerts() owner to postgres;
revoke all on function private.fie_release_held_alerts() from public, anon, authenticated, service_role;

------------------------------------------------------------------------------------------------
-- 2. System audit per run
------------------------------------------------------------------------------------------------
create table if not exists public.fie_monitor_run_audit (
  id             uuid primary key default gen_random_uuid(),
  run_trace_id   uuid not null,
  farm_id        uuid not null references public.farms (id) on delete cascade,
  actor_kind     text not null default 'system' check (actor_kind = 'system'),
  monitor_key    text not null references public.fie_monitors (monitor_key) on delete restrict,
  run_date       date not null,
  events_raised  integer not null check (events_raised >= 0),
  alerts_held    integer not null default 0 check (alerts_held >= 0),
  created_at     timestamptz not null default clock_timestamp(),
  unique (run_trace_id, farm_id, monitor_key)
);
create index if not exists fie_monitor_run_audit_farm_idx on public.fie_monitor_run_audit (farm_id, created_at desc);

comment on table public.fie_monitor_run_audit is
  'One system-actor row per monitor run, farm and monitor that raised events (blueprint Engine 6 execution model). Append-only.';

alter table public.fie_monitor_run_audit owner to postgres;
alter table public.fie_monitor_run_audit enable row level security;
alter table public.fie_monitor_run_audit force row level security;
revoke all on table public.fie_monitor_run_audit from public, anon, authenticated, service_role;
grant select on table public.fie_monitor_run_audit to authenticated;

drop policy if exists fie_monitor_run_audit_read on public.fie_monitor_run_audit;
create policy fie_monitor_run_audit_read on public.fie_monitor_run_audit
  for select to authenticated using (public.can_view_farm(farm_id));

drop trigger if exists fie_monitor_run_audit_no_update on public.fie_monitor_run_audit;
create trigger fie_monitor_run_audit_no_update
  before update or delete on public.fie_monitor_run_audit
  for each row execute function private.forbid_change();

------------------------------------------------------------------------------------------------
-- 3. Monitors
------------------------------------------------------------------------------------------------
alter table public.fie_intelligence_events drop constraint if exists fie_intelligence_events_subject_type_check;
alter table public.fie_intelligence_events add constraint fie_intelligence_events_subject_type_check
  check (subject_type in ('crop_cycle_operation', 'farm_operational_task', 'crop_cycle', 'plot', 'inventory_item',
                          'farm_budget', 'machinery_asset', 'farm'));

insert into public.fie_monitors (monitor_key, version, enabled, event_type, cooldown, description)
values
  ('harvest_window_approaching', 1, true, 'opportunity', interval '14 days',
   'A crop cycle is expected to be ready for harvest within 14 days, so labour, bags and transport can be planned.'),
  ('budget_overrun', 1, true, 'anomaly', interval '30 days',
   'Expenses recorded against an approved or active budget have reached 90% or passed 100% of it.'),
  ('machinery_maintenance_due', 1, true, 'need', interval '7 days',
   'A machine has a scheduled service in the next 7 days or overdue, or has reached its next service engine hours.'),
  ('labour_shortfall', 1, true, 'need', interval '7 days',
   'Estimated hours of open tasks due in the next 7 days exceed what active workers can cover (48 hours per worker per week).'),
  ('livestock_feed_running_out', 1, true, 'need', interval '3 days',
   'Feed stock in kg will last 7 days or less at the average daily feeding of the last 14 days.')
on conflict (monitor_key) do update
  set description = excluded.description,
      event_type = excluded.event_type,
      cooldown = excluded.cooldown,
      updated_at = clock_timestamp();

create or replace function private.fie_monitor_harvest_window(p_today date, p_trace_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_days  integer;
  v_count integer := 0;
begin
  for r in
    select c.id, c.farm_id, c.crop_id, c.expected_harvest_date, f.name as farm_name
      from public.crop_cycles c
      join public.farms f on f.id = c.farm_id
     where c.status not in ('harvesting', 'completed', 'abandoned')
       and c.actual_harvest_date is null
       and c.expected_harvest_date between p_today and p_today + 14
       and private.fie_farm_is_monitored(f.id)
     order by c.farm_id, c.id
     limit 5000
  loop
    v_days := r.expected_harvest_date - p_today;
    if private.fie_raise_event(
      r.farm_id, 'harvest_window_approaching', case when v_days <= 3 then 'warning' else 'info' end,
      'crop_cycle', r.id, r.id,
      format('harvest_window:%s:%s', r.id, r.expected_harvest_date),
      jsonb_build_object('source', 'crop_cycles', 'state', 'farmer_planned', 'crop', r.crop_id,
                         'expected_harvest_date', r.expected_harvest_date, 'days_left', v_days),
      'farm_harvest_window',
      jsonb_build_object('title', left(initcap(replace(r.crop_id, '_', ' ')), 120), 'name', left(r.farm_name, 120),
                         'job_date', r.expected_harvest_date, 'farm_id', r.farm_id),
      p_trace_id
    ) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

create or replace function private.fie_monitor_budget_overrun(p_today date, p_trace_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_band  integer;
  v_count integer := 0;
begin
  for r in
    select b.id, b.farm_id, b.title, b.total_budget_kobo, b.crop_cycle_id, f.name as farm_name,
           coalesce(sum(t.amount_kobo), 0) as spent_kobo
      from public.farm_budgets b
      join public.farms f on f.id = b.farm_id
      left join public.farm_financial_transactions t
        on t.budget_id = b.id and t.type = 'expense' and t.transaction_date <= p_today
     where b.status in ('approved', 'active')
       and b.total_budget_kobo > 0
       and private.fie_farm_is_monitored(f.id)
     group by b.id, b.farm_id, b.title, b.total_budget_kobo, b.crop_cycle_id, f.name
    having coalesce(sum(t.amount_kobo), 0) * 10 >= b.total_budget_kobo * 9
     order by b.farm_id, b.id
     limit 5000
  loop
    v_band := case when r.spent_kobo > r.total_budget_kobo then 100 else 90 end;
    if private.fie_raise_event(
      r.farm_id, 'budget_overrun', case when v_band = 100 then 'urgent' else 'warning' end,
      'farm_budget', r.id, r.crop_cycle_id,
      format('budget_overrun:%s:%s', r.id, v_band),
      jsonb_build_object('source', 'farm_financial_transactions', 'state', 'farmer_recorded',
                         'spent_kobo', r.spent_kobo, 'budget_kobo', r.total_budget_kobo,
                         'percent_used', floor(r.spent_kobo * 100.0 / r.total_budget_kobo)),
      'farm_budget_overrun',
      jsonb_build_object('title', left(r.title, 120), 'name', left(r.farm_name, 120),
                         'note', left('₦' || to_char(r.spent_kobo / 100, 'FM999,999,999,990') || ' / ₦'
                                      || to_char(r.total_budget_kobo / 100, 'FM999,999,999,990'), 60),
                         'farm_id', r.farm_id),
      p_trace_id
    ) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

create or replace function private.fie_monitor_maintenance_due(p_today date, p_trace_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_count integer := 0;
begin
  for r in
    with sched as (
      select m.machinery_id, min(m.service_date) as service_date
        from public.farm_machinery_maintenance m
       where m.status = 'scheduled' and m.service_date <= p_today + 7
       group by m.machinery_id
    )
    select a.id, a.farm_id, a.name, a.engine_hours, a.next_service_hours, f.name as farm_name,
           s.service_date,
           (a.next_service_hours is not null and a.engine_hours >= a.next_service_hours) as hours_due
      from public.farm_machinery_assets a
      join public.farms f on f.id = a.farm_id
      left join sched s on s.machinery_id = a.id
     where a.current_status not in ('out_of_service', 'under_maintenance')
       and (s.service_date is not null or (a.next_service_hours is not null and a.engine_hours >= a.next_service_hours))
       and private.fie_farm_is_monitored(f.id)
     order by a.farm_id, a.id
     limit 5000
  loop
    if private.fie_raise_event(
      r.farm_id, 'machinery_maintenance_due',
      case when r.hours_due or r.service_date < p_today then 'urgent' else 'warning' end,
      'machinery_asset', r.id, null,
      format('maintenance_due:%s:%s', r.id,
             case when r.hours_due then 'h' || trim_scale(r.next_service_hours)::text else r.service_date::text end),
      jsonb_build_object('source', 'farm_machinery_assets', 'state', 'farmer_recorded',
                         'engine_hours', trim_scale(r.engine_hours), 'next_service_hours', trim_scale(r.next_service_hours),
                         'scheduled_service_date', r.service_date, 'reason', case when r.hours_due then 'engine_hours' else 'scheduled' end),
      'farm_maintenance_due',
      jsonb_build_object('title', left(r.name, 120), 'name', left(r.farm_name, 120),
                         'job_date', r.service_date,
                         'note', left(case when r.hours_due
                                       then trim_scale(r.engine_hours)::text || ' h / ' || trim_scale(r.next_service_hours)::text || ' h'
                                       else 'scheduled service' end, 60),
                         'farm_id', r.farm_id),
      p_trace_id
    ) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

create or replace function private.fie_monitor_labour_shortfall(p_today date, p_trace_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_week  date := p_today - ((extract(isodow from p_today)::int) - 1);
  v_count integer := 0;
begin
  for r in
    with tasks as (
      select t.farm_id, count(*) as open_tasks,
             coalesce(sum(t.estimated_duration_hours), 0) as needed_hours,
             count(*) filter (where t.estimated_duration_hours is null) as without_estimate
        from public.farm_operational_tasks t
       where t.status in ('planned', 'assigned', 'in_progress', 'blocked', 'overdue')
         and t.due_date between p_today and p_today + 6
       group by t.farm_id
    ), workers as (
      select w.farm_id, count(*) filter (where w.status = 'active') as active
        from public.farm_workers w
       group by w.farm_id
    )
    select tk.farm_id, tk.open_tasks, tk.needed_hours, tk.without_estimate, wk.active, f.name as farm_name
      from tasks tk
      join workers wk on wk.farm_id = tk.farm_id   -- only farms that keep a worker list
      join public.farms f on f.id = tk.farm_id
     where (wk.active = 0 or tk.needed_hours > wk.active * 48)
       and private.fie_farm_is_monitored(f.id)
     order by tk.farm_id
     limit 5000
  loop
    if private.fie_raise_event(
      r.farm_id, 'labour_shortfall', case when r.active = 0 then 'urgent' else 'warning' end,
      'farm', r.farm_id, null,
      format('labour_shortfall:%s:%s', r.farm_id, v_week),
      jsonb_build_object('source', 'farm_operational_tasks', 'state', 'farmer_planned',
                         'open_tasks', r.open_tasks, 'needed_hours', trim_scale(r.needed_hours),
                         'tasks_without_estimate', r.without_estimate, 'active_workers', r.active,
                         'available_hours', r.active * 48, 'assumption', '48 working hours per active worker per week'),
      'farm_labour_shortfall',
      jsonb_build_object('title', 'Next 7 days', 'name', left(r.farm_name, 120),
                         'note', left(trim_scale(r.needed_hours)::text || ' h / ' || (r.active * 48)::text || ' h', 60),
                         'farm_id', r.farm_id),
      p_trace_id
    ) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

create or replace function private.fie_monitor_feed_running_out(p_today date, p_trace_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_days  numeric;
  v_week  date := p_today - ((extract(isodow from p_today)::int) - 1);
  v_count integer := 0;
begin
  for r in
    with stock as (
      select i.farm_id, sum(greatest(i.quantity - coalesce(i.reserved_quantity, 0), 0)) as free_kg
        from public.farm_inventory i
       where i.category = 'feed' and lower(btrim(i.unit)) in ('kg', 'kgs', 'kilogram', 'kilograms')
       group by i.farm_id
    ), use_ as (
      select fd.farm_id, sum(fd.quantity_kg) as used_kg, count(*) as feedings
        from public.farm_livestock_feedings fd
       where fd.feeding_date between p_today - 13 and p_today
       group by fd.farm_id
    )
    select s.farm_id, s.free_kg, u.used_kg, u.feedings, f.name as farm_name
      from stock s
      join use_ u on u.farm_id = s.farm_id
      join public.farms f on f.id = s.farm_id
     where u.feedings >= 3 and u.used_kg > 0
       and s.free_kg / (u.used_kg / 14.0) <= 7
       and private.fie_farm_is_monitored(f.id)
     order by s.farm_id
     limit 5000
  loop
    v_days := floor(r.free_kg / (r.used_kg / 14.0));
    if private.fie_raise_event(
      r.farm_id, 'livestock_feed_running_out', case when v_days <= 3 then 'urgent' else 'warning' end,
      'farm', r.farm_id, null,
      format('feed_running_out:%s:%s', r.farm_id, v_week),
      jsonb_build_object('source', 'farm_livestock_feedings', 'state', 'farmer_recorded',
                         'free_kg', trim_scale(r.free_kg), 'used_kg_last_14_days', trim_scale(r.used_kg),
                         'feedings', r.feedings, 'days_left', v_days,
                         'scope', 'feed stock recorded in kg only'),
      'farm_feed_running_out',
      jsonb_build_object('title', 'Livestock feed', 'name', left(r.farm_name, 120),
                         'note', left(v_days::text || ' days', 60), 'farm_id', r.farm_id),
      p_trace_id
    ) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['fie_monitor_harvest_window', 'fie_monitor_budget_overrun', 'fie_monitor_maintenance_due',
                           'fie_monitor_labour_shortfall', 'fie_monitor_feed_running_out'] loop
    execute format('alter function private.%I(date, uuid) owner to postgres', f);
    execute format('revoke all on function private.%I(date, uuid) from public, anon, authenticated, service_role', f);
  end loop;
end $$;

------------------------------------------------------------------------------------------------
-- 4. run_farm_monitors copied from 20261129000600: release held alerts first, new branches, and the
--    system audit rows for this run.
------------------------------------------------------------------------------------------------
create or replace function private.run_farm_monitors(p_trace_id uuid, p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today   date := coalesce(p_today, (now() at time zone 'Africa/Lagos')::date);
  v_summary jsonb;
  v_m       record;
  v_n       integer;
  v_audit   integer;
begin
  if nullif(current_setting('request.jwt.claim.sub', true), '') is not null
     or session_user not in ('cultivanode_scheduler', 'postgres', 'supabase_admin') then
    raise exception 'Unauthorized monitor execution identity.' using errcode = '42501';
  end if;

  v_summary := jsonb_build_object('today', v_today, 'released_held_alerts', private.fie_release_held_alerts());

  for v_m in select monitor_key from public.fie_monitors where enabled order by monitor_key loop
    v_n := case v_m.monitor_key
      when 'upcoming_operation' then private.fie_monitor_upcoming_operation(v_today, p_trace_id)
      when 'overdue_operation'  then private.fie_monitor_overdue_operation(v_today, p_trace_id)
      when 'soil_test_stale'    then private.fie_monitor_soil_test_stale(v_today, p_trace_id)
      when 'weather_window_conflict' then private.fie_monitor_weather_window(v_today, p_trace_id)
      when 'inventory_low_stock' then private.fie_monitor_inventory_low_stock(v_today, p_trace_id)
      when 'inventory_expiring'  then private.fie_monitor_inventory_expiring(v_today, p_trace_id)
      when 'inventory_shortfall_before_operation' then private.fie_monitor_inventory_shortfall(v_today, p_trace_id)
      when 'harvest_window_approaching' then private.fie_monitor_harvest_window(v_today, p_trace_id)
      when 'budget_overrun' then private.fie_monitor_budget_overrun(v_today, p_trace_id)
      when 'machinery_maintenance_due' then private.fie_monitor_maintenance_due(v_today, p_trace_id)
      when 'labour_shortfall' then private.fie_monitor_labour_shortfall(v_today, p_trace_id)
      when 'livestock_feed_running_out' then private.fie_monitor_feed_running_out(v_today, p_trace_id)
      else null
    end;
    if v_n is not null then
      v_summary := v_summary || jsonb_build_object(v_m.monitor_key, v_n);
    end if;
  end loop;

  insert into public.fie_monitor_run_audit (run_trace_id, farm_id, monitor_key, run_date, events_raised, alerts_held)
  select p_trace_id, e.farm_id, e.monitor_key, v_today, count(*), count(*) filter (where e.delivery_status = 'held')
    from public.fie_intelligence_events e
   where e.run_trace_id = p_trace_id
   group by e.farm_id, e.monitor_key
  on conflict (run_trace_id, farm_id, monitor_key) do nothing;
  get diagnostics v_audit = row_count;

  return v_summary || jsonb_build_object('audit_rows', v_audit);
end;
$$;

alter function private.run_farm_monitors(uuid, date) owner to postgres;
revoke all on function private.run_farm_monitors(uuid, date) from public, anon, authenticated, service_role;

------------------------------------------------------------------------------------------------
-- 5. Scheduler: run_scheduled_task copied from 20261128000100 with the fie_release_alerts branch,
--    scheduled hourly at minute 5.
------------------------------------------------------------------------------------------------
create or replace function private.run_scheduled_task(
  p_task_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoking_role  text := session_user;
  v_jwt_sub        text := nullif(current_setting('request.jwt.claim.sub', true), '');
  v_task           private.scheduled_task_registry%rowtype;
  v_trace_id       uuid := gen_random_uuid();
  v_started_at     timestamptz := clock_timestamp();
  v_finished_at    timestamptz;
  v_duration_ms    integer;
  v_lock_key       bigint;
  v_locked         boolean := true;
  v_expired_count  integer;
  v_confirmed_cnt  integer;
  v_worker_woken   boolean;
  v_summary        jsonb := '{}'::jsonb;
  v_err_code       text;
  v_err_msg        text;
begin
  -- 1. Reject any PostgREST / JWT-authenticated session immediately.
  if v_jwt_sub is not null then
    raise exception 'Scheduled task runner cannot be invoked from a JWT-authenticated session.'
      using errcode = '42501';
  end if;

  -- 2. Validate invoking identity (only `cultivanode_scheduler`, `postgres`, or `supabase_admin`).
  if v_invoking_role not in ('cultivanode_scheduler', 'postgres', 'supabase_admin') then
    raise exception 'Unauthorized scheduler execution identity: %', v_invoking_role
      using errcode = '42501';
  end if;

  -- 3. Validate task name format and explicit registry allowlist (prevents arbitrary SQL).
  if p_task_name is null or p_task_name !~ '^[a-z][a-z0-9_]{2,63}$' then
    raise exception 'Invalid scheduled task identifier.' using errcode = '22023';
  end if;

  select * into v_task
    from private.scheduled_task_registry
   where task_name = p_task_name;

  if not found or not v_task.is_enabled then
    raise exception 'Scheduled task "%" is not registered or is disabled.', p_task_name
      using errcode = '42501';
  end if;

  -- 4. Prevent duplicate/concurrent execution via advisory transaction lock.
  if v_task.prevent_concurrent then
    v_lock_key := hashtextextended('cultivanode_scheduler:' || p_task_name, 0);
    v_locked := pg_try_advisory_xact_lock(v_lock_key);
    if not v_locked then
      v_finished_at := clock_timestamp();
      v_duration_ms := greatest(0, floor(extract(epoch from (v_finished_at - v_started_at)) * 1000)::integer);

      insert into private.scheduled_task_runs (
        trace_id, task_name, invoking_user, effective_user, status,
        started_at, finished_at, duration_ms, result_summary
      )
      values (
        v_trace_id, p_task_name, v_invoking_role, current_user, 'skipped_concurrent',
        v_started_at, v_finished_at, v_duration_ms,
        jsonb_build_object('reason', 'advisory_lock_held')
      );

      return jsonb_build_object(
        'ok', true,
        'status', 'skipped_concurrent',
        'task_name', p_task_name,
        'trace_id', v_trace_id,
        'invoking_user', v_invoking_role,
        'duration_ms', v_duration_ms
      );
    end if;
  end if;

  -- 5. Static allowlist dispatch inside subtransaction: partial failures roll back cleanly
  --    while the failure ledger entry still persists durably.
  begin
    case p_task_name
      when 'expire_bookings' then
        v_expired_count := private.expire_bookings();
        v_summary := jsonb_build_object('expired_count', coalesce(v_expired_count, 0));
      when 'wake_notify_worker' then
        v_worker_woken := private.wake_notify_worker();
        v_summary := jsonb_build_object('worker_woken', coalesce(v_worker_woken, false));
      when 'auto_confirm_bookings' then
        v_confirmed_cnt := private.auto_confirm_bookings();
        v_summary := jsonb_build_object('auto_confirmed_count', coalesce(v_confirmed_cnt, 0));
      when 'farm_monitors' then
        v_summary := private.run_farm_monitors(v_trace_id);
      when 'wake_weather_worker' then
        v_summary := jsonb_build_object('worker_woken', coalesce(private.wake_weather_worker(), false));
      when 'wake_email_worker' then
        v_summary := jsonb_build_object('worker_woken', coalesce(private.wake_email_worker(), false));
      when 'fie_release_alerts' then
        v_summary := jsonb_build_object('released', coalesce(private.fie_release_held_alerts(), 0));
      else
        raise exception 'Task "%" has no static handler in scheduler allowlist.', p_task_name
          using errcode = '42501';
    end case;

    v_finished_at := clock_timestamp();
    v_duration_ms := greatest(0, floor(extract(epoch from (v_finished_at - v_started_at)) * 1000)::integer);

    insert into private.scheduled_task_runs (
      trace_id, task_name, invoking_user, effective_user, status,
      started_at, finished_at, duration_ms, result_summary
    )
    values (
      v_trace_id, p_task_name, v_invoking_role, current_user, 'completed',
      v_started_at, v_finished_at, v_duration_ms, v_summary
    );

    return jsonb_build_object(
      'ok', true,
      'status', 'completed',
      'task_name', p_task_name,
      'trace_id', v_trace_id,
      'invoking_user', v_invoking_role,
      'duration_ms', v_duration_ms,
      'result', v_summary
    );
  exception when others then
    v_err_code := sqlstate;
    v_err_msg := left(sqlerrm, 500);
    v_finished_at := clock_timestamp();
    v_duration_ms := greatest(0, floor(extract(epoch from (v_finished_at - v_started_at)) * 1000)::integer);

    insert into private.scheduled_task_runs (
      trace_id, task_name, invoking_user, effective_user, status,
      started_at, finished_at, duration_ms, result_summary, error_code, error_message
    )
    values (
      v_trace_id, p_task_name, v_invoking_role, current_user, 'failed',
      v_started_at, v_finished_at, v_duration_ms, '{}'::jsonb, v_err_code, v_err_msg
    );

    return jsonb_build_object(
      'ok', false,
      'status', 'failed',
      'task_name', p_task_name,
      'trace_id', v_trace_id,
      'invoking_user', v_invoking_role,
      'duration_ms', v_duration_ms,
      'error_code', v_err_code
    );
  end;
end;
$$;

alter function private.run_scheduled_task(text) owner to postgres;
revoke all on function private.run_scheduled_task(text) from public, anon, authenticated, service_role;
grant execute on function private.run_scheduled_task(text) to cultivanode_scheduler;
insert into private.scheduled_task_registry (
  task_name, cron_job_name, cron_schedule, description, is_enabled, prevent_concurrent
) values (
  'fie_release_alerts',
  'cultivanode-fie-release-alerts',
  '5 * * * *',
  'Deliver farm alerts held during quiet hours (PR-10).',
  true,
  true
)
on conflict (task_name) do update
  set cron_job_name = excluded.cron_job_name,
      cron_schedule = excluded.cron_schedule,
      description = excluded.description,
      updated_at = clock_timestamp();

do $$
declare
  v_job record;
  v_job_id bigint;
  v_actual_user text;
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    update private.scheduled_task_registry
       set effective_cron_username = null,
           username_assignment_note = 'pg_cron extension not installed in this environment',
           updated_at = clock_timestamp()
     where task_name = 'fie_release_alerts';
    return;
  end if;

  for v_job in execute format('select jobid from cron.job where jobname = %L', 'cultivanode-fie-release-alerts') loop
    execute format('select cron.unschedule(%s)', v_job.jobid);
  end loop;

  execute format(
    'select cron.schedule(%L, %L, %L)',
    'cultivanode-fie-release-alerts',
    '5 * * * *',
    'select private.run_scheduled_task(''fie_release_alerts''); commit; select private.assert_scheduled_task_succeeded(''fie_release_alerts'');'
  ) into v_job_id;

  execute format('select username from cron.job where jobid = %s', v_job_id) into v_actual_user;

  update private.scheduled_task_registry
     set effective_cron_username = v_actual_user,
         username_assignment_note = 'Not reassigned: same arrangement as the Batch 03.3 jobs (pg_cron via libpq, '
                                    || 'cultivanode_scheduler is NOLOGIN). The job only calls the allowlisted wrapper.',
         updated_at = clock_timestamp()
   where task_name = 'fie_release_alerts';
end $$;
