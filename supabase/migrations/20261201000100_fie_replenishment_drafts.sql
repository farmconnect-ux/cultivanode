-- Gap 3 (blueprint Engine 7): "Prepare a replenishment list" becomes an action CultivaNode can take,
-- as a draft only (Level 2, the action's ceiling).
--
-- The list is built in the database from the farm's own stock lines at or below the reorder level
-- the farmer set: item, how much brings it back to that level, unit, and the cost at the farmer's own
-- last price. The caller supplies only the farm. It is kept as an action proposal and never leaves
-- the farm's private space: no request is posted to sellers, nothing is reserved or ordered, and no
-- execution row is ever written for it (approve_fie_action refuses it because the type is not
-- executable, and its ceiling stays Level 2).
--   * Fertiliser and chemical stock lines, and any line naming a product prohibited in Nigeria, are
--     left out. The list carries no product advice, dose or rate.
--   * A farm whose policy for this action is Level 1 (tell me only) gets no draft.
--   * One open draft per farm: a new one replaces the previous open draft (marked expired).
--   * The farmer drafts one with draft_replenishment_list(farm); the stock-low monitor also
--     refreshes it when it raises an alert (proposed_via = 'system').

alter table public.fie_action_types add column if not exists draftable boolean not null default false;

update public.fie_action_types
   set draftable = true,
       executable = false,
       ceiling_level = 2,
       note = 'Draft only. Built from the farm''s own reorder levels; nothing is posted, reserved or ordered.'
 where action_type = 'prepare_replenishment_list';

-- Builds the list. Returns null when nothing qualifies.
create or replace function private.fie_build_replenishment_payload(p_farm uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with lines as (
    select i.id, i.item_name, i.unit, i.quantity, i.reorder_threshold, i.unit_cost_kobo,
           greatest(i.reorder_threshold - i.quantity, 0) as to_reorder_level
      from public.farm_inventory i
     where i.farm_id = p_farm
       and i.reorder_threshold > 0
       and i.quantity <= i.reorder_threshold
       and i.category not in ('fertiliser', 'chemical')
       and i.item_name !~* '(spray|herbicide|pesticide|insecticide|fungicide|weedkiller|fertili[sz]er|npk|urea|agrochemical)'
       and private.agrochemical_banned_match(i.item_name) is null
     order by (i.quantity / nullif(i.reorder_threshold, 0)) asc, i.item_name
     limit 50
  )
  select case when count(*) = 0 then null else jsonb_build_object(
    'title', 'Replenishment list',
    'items', jsonb_agg(jsonb_build_object(
      'inventory_id', id,
      'item_name', item_name,
      'unit', unit,
      'on_hand', trim_scale(quantity),
      'reorder_at', trim_scale(reorder_threshold),
      'to_reorder_level', trim_scale(to_reorder_level),
      'estimated_cost_kobo', case when unit_cost_kobo > 0 then round(to_reorder_level * unit_cost_kobo)::bigint end)),
    'estimated_total_kobo', sum(case when unit_cost_kobo > 0 then round(to_reorder_level * unit_cost_kobo) else 0 end)::bigint,
    'built_at', clock_timestamp())
  end
  from lines;
$$;

-- Writes the draft (replacing any open one). Caller checks access and level.
create or replace function private.fie_save_replenishment_draft(p_farm uuid, p_by uuid, p_via text, p_event uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb := private.fie_build_replenishment_payload(p_farm);
  v_id      uuid;
begin
  if v_payload is null then
    return null;
  end if;
  update public.fie_action_proposals
     set status = 'expired', decided_at = clock_timestamp(), decision_reason = 'Replaced by a newer replenishment list.'
   where farm_id = p_farm and action_type = 'prepare_replenishment_list' and status = 'proposed';
  insert into public.fie_action_proposals
    (farm_id, event_id, action_type, payload, estimated_cost_kobo, proposed_by, proposed_via, expires_at)
  values
    (p_farm, p_event, 'prepare_replenishment_list', v_payload, 0, p_by, p_via, clock_timestamp() + interval '14 days')
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.draft_replenishment_list(p_farm_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  if not private.account_active(v_uid) then
    raise exception 'Active account required.' using errcode = '42501';
  end if;
  if not private.can_edit_farm(p_farm_id) then
    raise exception 'Farm access denied.' using errcode = '42501';
  end if;
  if private.fie_allowed_level(p_farm_id, 'prepare_replenishment_list') < 2 then
    raise exception 'This farm is set to tell you only for replenishment lists. An owner or farm manager can change it in Autonomy settings.'
      using errcode = '42501';
  end if;
  v_id := private.fie_save_replenishment_draft(p_farm_id, v_uid, 'user', null);
  if v_id is null then
    return jsonb_build_object('status', 'nothing_to_restock');
  end if;
  return jsonb_build_object('status', 'proposed', 'proposal_id', v_id);
end;
$$;

-- The stock-low monitor refreshes the farm's draft list. A failure never stops the alert.
create or replace function private.fie_replenishment_from_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.monitor_key = 'inventory_low_stock'
     and private.fie_allowed_level(new.farm_id, 'prepare_replenishment_list') >= 2 then
    perform private.fie_save_replenishment_draft(new.farm_id, null, 'system', new.id);
  end if;
  return new;
exception when others then
  return new;
end;
$$;

drop trigger if exists fie_intelligence_events_replenishment on public.fie_intelligence_events;
create trigger fie_intelligence_events_replenishment
  after insert on public.fie_intelligence_events
  for each row execute function private.fie_replenishment_from_event();

-- A draft-only action can never be executed, whoever asks.
create or replace function private.fie_draft_only_never_runs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.fie_action_types t where t.action_type = new.action_type and t.draftable and not t.executable) then
    raise exception 'This is a draft only. CultivaNode does not carry it out.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists fie_action_executions_draft_only on public.fie_action_executions;
create trigger fie_action_executions_draft_only
  before insert on public.fie_action_executions
  for each row execute function private.fie_draft_only_never_runs();

do $$
declare f text;
begin
  foreach f in array array[
    'private.fie_build_replenishment_payload(uuid)',
    'private.fie_save_replenishment_draft(uuid,uuid,text,uuid)',
    'private.fie_replenishment_from_event()',
    'private.fie_draft_only_never_runs()',
    'public.draft_replenishment_list(uuid)'
  ] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
grant execute on function public.draft_replenishment_list(uuid) to authenticated;
