-- Audit PR-6b (decision D5, chosen 29 Nov 2026: "Link to stock movements").
-- What a farmer actually applied on a crop operation is recorded as a stock consumption that points at the
-- operation, so the farm keeps one record of what was used and stock goes down with it.
--
-- 1. farm_inventory_transactions.operation_id: the operation a consumption was used on. A guard trigger keeps
--    the link honest for every writer: the operation must be on the same farm, only a consumption can carry
--    it, and crop_cycle_id is set from the operation.
-- 2. public.record_operation_input: the farmer's "record what I used" call. One transaction locks the stock
--    row, refuses to take more than is free, lowers the stock and writes the linked consumption.
-- 3. inventory_shortfall_before_operation monitor (Batch 05 registry): an operation in the next 7 days plans
--    more of a stock item (planned inputs carrying inventory_id) than the farm has free, after taking off
--    what was already recorded as used on that operation. Plans that name an input without linking a stock
--    item are not checked, because a name alone cannot be matched to stock safely.

------------------------------------------------------------------------------------------------
-- 1. Link a consumption to its operation
------------------------------------------------------------------------------------------------
alter table public.farm_inventory_transactions
  add column if not exists operation_id uuid references public.crop_cycle_operations (id) on delete set null;

create index if not exists farm_inv_tx_operation_idx
  on public.farm_inventory_transactions (operation_id)
  where operation_id is not null;

create or replace function private.farm_inventory_tx_operation_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_farm  uuid;
  v_cycle uuid;
begin
  if new.operation_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.operation_id is not distinct from old.operation_id
     and new.farm_id is not distinct from old.farm_id
     and new.transaction_type is not distinct from old.transaction_type then
    return new;
  end if;

  select c.farm_id, c.id into v_farm, v_cycle
    from public.crop_cycle_operations o
    join public.crop_cycles c on c.id = o.crop_cycle_id
   where o.id = new.operation_id;

  if v_farm is null or v_farm <> new.farm_id then
    raise exception 'That operation is not on this farm.' using errcode = '23514';
  end if;
  if new.transaction_type <> 'consumption' then
    raise exception 'Only stock used up (consumption) can be linked to an operation.' using errcode = '23514';
  end if;

  new.crop_cycle_id := v_cycle;
  return new;
end;
$$;

alter function private.farm_inventory_tx_operation_guard() owner to postgres;
revoke all on function private.farm_inventory_tx_operation_guard() from public, anon, authenticated, service_role;

drop trigger if exists farm_inventory_tx_operation_guard on public.farm_inventory_transactions;
create trigger farm_inventory_tx_operation_guard
  before insert or update on public.farm_inventory_transactions
  for each row execute function private.farm_inventory_tx_operation_guard();

------------------------------------------------------------------------------------------------
-- 2. Record what was used on an operation
------------------------------------------------------------------------------------------------
create or replace function public.record_operation_input(
  p_operation_id uuid,
  p_inventory_id uuid,
  p_quantity numeric,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_farm     uuid;
  v_cycle    uuid;
  v_status   text;
  v_stock    numeric;
  v_reserved numeric;
  v_new      numeric;
  v_tx       uuid;
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  if not private.account_active(v_uid) then
    raise exception 'This account is not active.' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity > 1000000 then
    raise exception 'Quantity must be more than zero.' using errcode = '22023';
  end if;

  select c.farm_id, c.id, o.status into v_farm, v_cycle, v_status
    from public.crop_cycle_operations o
    join public.crop_cycles c on c.id = o.crop_cycle_id
   where o.id = p_operation_id;
  if v_farm is null then
    raise exception 'Operation not found.' using errcode = 'P0002';
  end if;
  if not private.can_edit_farm(v_farm) then
    raise exception 'You cannot record inputs on this farm.' using errcode = '42501';
  end if;
  if v_status in ('skipped', 'cancelled') then
    raise exception 'This operation was skipped or cancelled.' using errcode = '22023';
  end if;

  select quantity, coalesce(reserved_quantity, 0) into v_stock, v_reserved
    from public.farm_inventory
   where id = p_inventory_id and farm_id = v_farm
     for update;
  if not found then
    raise exception 'Stock item not found on this farm.' using errcode = 'P0002';
  end if;
  if (v_stock - v_reserved) < p_quantity then
    raise exception 'Only % available (% reserved); cannot use %.', v_stock - v_reserved, v_reserved, p_quantity
      using errcode = '23514';
  end if;
  v_new := v_stock - p_quantity;

  update public.farm_inventory
     set quantity = v_new, updated_at = now()
   where id = p_inventory_id;

  insert into public.farm_inventory_transactions (
    farm_id, inventory_id, transaction_type, quantity, crop_cycle_id, operation_id, notes, recorded_by
  ) values (
    v_farm, p_inventory_id, 'consumption', p_quantity, v_cycle, p_operation_id,
    left(nullif(btrim(p_notes), ''), 500), v_uid
  )
  returning id into v_tx;

  return jsonb_build_object('transaction_id', v_tx, 'operation_id', p_operation_id, 'new_quantity', v_new);
end;
$$;

alter function public.record_operation_input(uuid, uuid, numeric, text) owner to postgres;
revoke all on function public.record_operation_input(uuid, uuid, numeric, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_operation_input(uuid, uuid, numeric, text) to authenticated;

------------------------------------------------------------------------------------------------
-- 3. Shortfall before an operation
------------------------------------------------------------------------------------------------
insert into public.fie_monitors (monitor_key, version, enabled, event_type, cooldown, description)
values
  ('inventory_shortfall_before_operation', 1, true, 'need', interval '3 days',
   'An operation in the next 7 days plans more of a stock item than the farm has free.')
on conflict (monitor_key) do update
  set description = excluded.description,
      event_type = excluded.event_type,
      cooldown = excluded.cooldown,
      updated_at = clock_timestamp();

create or replace function private.fie_monitor_inventory_shortfall(p_today date, p_trace_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r        record;
  v_free   numeric;
  v_count  integer := 0;
begin
  for r in
    with planned as (
      select o.id as operation_id, o.crop_cycle_id, o.scheduled_date, c.farm_id,
             (e ->> 'inventory_id')::uuid as inventory_id,
             (e ->> 'quantity')::numeric as quantity
        from public.crop_cycle_operations o
        join public.crop_cycles c on c.id = o.crop_cycle_id
        cross join lateral jsonb_array_elements(
          case when jsonb_typeof(o.required_inputs) = 'array' then o.required_inputs else '[]'::jsonb end
        ) e
       where o.status in ('pending', 'in_progress')
         and o.scheduled_date between p_today and p_today + 7
         and jsonb_typeof(e) = 'object'
         and (e ->> 'inventory_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         and (e ->> 'quantity') ~ '^[0-9]{1,9}(\.[0-9]{1,3})?$'
    ),
    remaining as (
      -- What is still to be taken from stock for each operation: planned minus already recorded as used.
      select p.farm_id, p.inventory_id, p.operation_id, p.crop_cycle_id, p.scheduled_date,
             greatest(sum(p.quantity) - coalesce((
               select sum(t.quantity) from public.farm_inventory_transactions t
                where t.operation_id = p.operation_id
                  and t.inventory_id = p.inventory_id
                  and t.transaction_type = 'consumption'
             ), 0), 0) as still_needed
        from planned p
       group by p.farm_id, p.inventory_id, p.operation_id, p.crop_cycle_id, p.scheduled_date
    ),
    per_item as (
      select rm.farm_id, rm.inventory_id,
             sum(rm.still_needed) as needed,
             min(rm.scheduled_date) as first_date,
             (array_agg(rm.crop_cycle_id order by rm.scheduled_date, rm.operation_id))[1] as first_cycle,
             count(*) filter (where rm.still_needed > 0) as ops
        from remaining rm
       group by rm.farm_id, rm.inventory_id
    )
    select pi.farm_id, pi.inventory_id, pi.needed, pi.first_date, pi.first_cycle, pi.ops,
           i.item_name, i.category, i.unit, i.quantity, coalesce(i.reserved_quantity, 0) as reserved,
           f.name as farm_name
      from per_item pi
      join public.farm_inventory i on i.id = pi.inventory_id and i.farm_id = pi.farm_id
      join public.farms f on f.id = pi.farm_id
     where pi.needed > 0
       and pi.needed > i.quantity - coalesce(i.reserved_quantity, 0)
       and private.fie_farm_is_monitored(f.id)
     order by pi.farm_id, pi.inventory_id
     limit 5000
  loop
    v_free := greatest(r.quantity - r.reserved, 0);
    if private.fie_raise_event(
      r.farm_id, 'inventory_shortfall_before_operation', case when v_free = 0 then 'urgent' else 'warning' end,
      'inventory_item', r.inventory_id, r.first_cycle,
      format('inventory_shortfall:%s:%s', r.inventory_id, r.first_date),
      jsonb_build_object(
        'source', 'farm_inventory', 'state', 'unverified_provisional', 'category', r.category,
        'needed', trim_scale(r.needed), 'free', trim_scale(v_free), 'unit', r.unit, 'operations', r.ops,
        'first_operation_date', r.first_date),
      'farm_stock_shortfall',
      jsonb_build_object('title', left(r.item_name, 120), 'name', left(r.farm_name, 120),
                         'job_date', r.first_date,
                         'note', left(trim(to_char(r.needed, 'FM999999990.###')) || ' ' || coalesce(r.unit, '')
                                      || ' / ' || trim(to_char(v_free, 'FM999999990.###')) || ' ' || coalesce(r.unit, ''), 60),
                         'farm_id', r.farm_id),
      p_trace_id
    ) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

alter function private.fie_monitor_inventory_shortfall(date, uuid) owner to postgres;
revoke all on function private.fie_monitor_inventory_shortfall(date, uuid) from public, anon, authenticated, service_role;

-- run_farm_monitors copied from 20261127000000 with one new branch.
create or replace function private.run_farm_monitors(p_trace_id uuid, p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today   date := coalesce(p_today, (now() at time zone 'Africa/Lagos')::date);
  v_summary jsonb := jsonb_build_object('today', v_today);
  v_m       record;
  v_n       integer;
begin
  if nullif(current_setting('request.jwt.claim.sub', true), '') is not null
     or session_user not in ('cultivanode_scheduler', 'postgres', 'supabase_admin') then
    raise exception 'Unauthorized monitor execution identity.' using errcode = '42501';
  end if;

  for v_m in select monitor_key from public.fie_monitors where enabled order by monitor_key loop
    v_n := case v_m.monitor_key
      when 'upcoming_operation' then private.fie_monitor_upcoming_operation(v_today, p_trace_id)
      when 'overdue_operation'  then private.fie_monitor_overdue_operation(v_today, p_trace_id)
      when 'soil_test_stale'    then private.fie_monitor_soil_test_stale(v_today, p_trace_id)
      when 'weather_window_conflict' then private.fie_monitor_weather_window(v_today, p_trace_id)
      when 'inventory_low_stock' then private.fie_monitor_inventory_low_stock(v_today, p_trace_id)
      when 'inventory_expiring'  then private.fie_monitor_inventory_expiring(v_today, p_trace_id)
      when 'inventory_shortfall_before_operation' then private.fie_monitor_inventory_shortfall(v_today, p_trace_id)
      else null
    end;
    if v_n is not null then
      v_summary := v_summary || jsonb_build_object(v_m.monitor_key, v_n);
    end if;
  end loop;

  return v_summary;
end;
$$;

alter function private.run_farm_monitors(uuid, date) owner to postgres;
revoke all on function private.run_farm_monitors(uuid, date) from public, anon, authenticated, service_role;
