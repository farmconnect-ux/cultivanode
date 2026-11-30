-- PR-16 (blueprint Engine 7, BP-5): farm monitors draft tasks for the farmer to review.
--
-- When one of four monitors raises an alert, CultivaNode also drafts a farm task for it and puts it in
-- "Actions waiting for approval". The draft is a proposal only:
--   * proposed_via = 'system', proposed_by is empty, and it is never carried out on its own, even when
--     the farm's policy allows Level 4 for farm tasks. A named person must approve it (Level 3), and
--     at Level 2 (the default) it stays a draft the farmer can reject or copy into their own plan.
--   * The task text is built from the farmer's own records (machine, crop or stock item name). It
--     names no product, dose or rate, and it goes through the same validator as every other task, so
--     spraying, fertiliser and prohibited-product text is refused and simply not drafted.
--   * One open draft per farm and title: a weekly low-stock reminder does not pile up copies.
-- Monitors covered: machinery maintenance due, harvest window approaching, stock at or below the
-- reorder level, livestock feed running out.

create or replace function private.fie_propose_task_from_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name    text := left(btrim(coalesce(new.alert_data ->> 'title', '')), 100);
  v_job     date;
  v_title   text;
  v_desc    text;
  v_due     date;
  v_prio    text := case new.severity when 'urgent' then 'high' else 'medium' end;
  v_payload jsonb;
begin
  begin
    v_job := (new.alert_data ->> 'job_date')::date;
  exception when others then
    v_job := null;
  end;

  if new.monitor_key = 'machinery_maintenance_due' and v_name <> '' then
    v_title := 'Service ' || v_name;
    v_desc  := 'The machine is due for its service by the date or engine hours you recorded. Follow the maker''s service manual.';
    v_due   := greatest(current_date, coalesce(v_job, current_date + 3));
  elsif new.monitor_key = 'harvest_window_approaching' and v_name <> '' then
    v_title := 'Plan the ' || v_name || ' harvest: labour, bags and transport';
    v_desc  := 'The crop cycle you recorded is expected to be ready for harvest soon. Line up workers, bags, storage and transport before then.';
    v_due   := greatest(current_date, coalesce(v_job, current_date + 7));
  elsif new.monitor_key = 'inventory_low_stock' and v_name <> '' then
    v_title := 'Restock ' || v_name;
    v_desc  := 'This item is at or below the reorder level you set. The restock list on the inventory page shows how much brings it back to that level.';
    v_due   := current_date + 7;
  elsif new.monitor_key = 'livestock_feed_running_out' then
    v_title := 'Buy more livestock feed';
    v_desc  := 'At the feeding you recorded over the last 14 days, the feed in stock lasts a week or less.';
    v_due   := current_date + 3;
  else
    return new;
  end if;

  if exists (
    select 1 from public.fie_action_proposals p
     where p.farm_id = new.farm_id and p.status = 'proposed' and p.expires_at > clock_timestamp()
       and p.action_type = 'create_farm_task' and p.payload ->> 'title' = v_title
  ) then
    return new;
  end if;

  begin
    v_payload := private.fie_validate_action_payload(
      'create_farm_task',
      jsonb_build_object('title', v_title, 'description', v_desc, 'due_date', v_due, 'priority', v_prio));
  exception when sqlstate '22023' then
    return new; -- e.g. the item name is a fertiliser or a prohibited product: no draft
  end;

  insert into public.fie_action_proposals
    (farm_id, event_id, action_type, payload, estimated_cost_kobo, proposed_by, proposed_via)
  values
    (new.farm_id, new.id, 'create_farm_task', v_payload, 0, null, 'system');
  return new;
exception when others then
  -- A draft must never stop the alert itself from being raised.
  return new;
end;
$$;

alter function private.fie_propose_task_from_event() owner to postgres;
revoke all on function private.fie_propose_task_from_event() from public, anon, authenticated, service_role;

drop trigger if exists fie_intelligence_events_propose_task on public.fie_intelligence_events;
create trigger fie_intelligence_events_propose_task
  after insert on public.fie_intelligence_events
  for each row execute function private.fie_propose_task_from_event();

-- A system draft is never carried out by policy alone: it always needs a named approver.
create or replace function private.fie_system_proposal_needs_person()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.approved_by is null
     and exists (select 1 from public.fie_action_proposals p where p.id = new.proposal_id and p.proposed_via = 'system') then
    raise exception 'A task drafted by CultivaNode needs a person to approve it.' using errcode = '42501';
  end if;
  return new;
end;
$$;
alter function private.fie_system_proposal_needs_person() owner to postgres;
revoke all on function private.fie_system_proposal_needs_person() from public, anon, authenticated, service_role;

drop trigger if exists fie_action_executions_system_needs_person on public.fie_action_executions;
create trigger fie_action_executions_system_needs_person
  before insert on public.fie_action_executions
  for each row execute function private.fie_system_proposal_needs_person();
