-- PR-11 (blueprint Engine 7, BP-5, ACT-AC-01 to 05): action proposals, autonomy policies and
-- idempotent executions.
--
-- Recommending is not authorisation. An action runs only with a named human approval (Level 3) or a
-- matching Level 4 policy entry. Every farm starts at Level 2 (drafts only) for every action type until
-- an owner or farm manager raises it, and no policy can go above the action type's ceiling.
--
-- 1. fie_action_types: the catalogue, with risk tier, ceiling level and whether CultivaNode can carry
--    the action out yet. Only "create_farm_task" is executable in this release. Spraying and fertiliser
--    tasks, orders, bookings, irrigation and inventory changes are listed but not executable.
-- 2. fie_autonomy_policies: per farm and action type, with spend and frequency caps, changed only
--    through set_fie_autonomy_policy (owner or farm manager) and audited in fie_autonomy_policy_changes.
-- 3. fie_action_proposals: a state machine (proposed, executed, rejected, expired, failed, undone).
-- 4. fie_action_executions: append-only, one per proposal, keyed by an idempotency key, with the full
--    trace (recommendation, evidence, approver or policy, result).
-- Model output never reaches these RPCs: they need a signed-in person, and no service-role or model
-- path can approve.

------------------------------------------------------------------------------------------------
-- 1. Catalogue
------------------------------------------------------------------------------------------------
create table if not exists public.fie_action_types (
  action_type   text primary key check (action_type ~ '^[a-z][a-z_]{2,40}$'),
  label         text not null,
  risk_tier     text not null check (risk_tier in ('low', 'medium', 'high')),
  ceiling_level smallint not null check (ceiling_level between 1 and 4),
  executable    boolean not null default false,
  moves_money   boolean not null default false,
  note          text
);

insert into public.fie_action_types (action_type, label, risk_tier, ceiling_level, executable, moves_money, note) values
  ('create_farm_task', 'Create a farm task (not spraying or fertiliser)', 'low', 4, true, false, 'Level 4 only when the farm policy allows it.'),
  ('send_reminder', 'Send a reminder', 'low', 4, false, false, 'Not available yet.'),
  ('generate_report', 'Generate a report', 'low', 4, false, false, 'Not available yet.'),
  ('create_chemical_task', 'Create a spraying or fertiliser task', 'high', 3, false, false, 'Needs the task validator and a verified dose; not available yet.'),
  ('prepare_replenishment_list', 'Prepare a replenishment list', 'medium', 2, false, false, 'Draft only; not available yet.'),
  ('place_marketplace_order', 'Place a marketplace order', 'high', 3, false, true, 'Not available yet.'),
  ('request_booking', 'Request machinery or labour', 'medium', 3, false, true, 'Not available yet.'),
  ('change_irrigation', 'Change the irrigation schedule', 'high', 3, false, false, 'Not available yet.'),
  ('inventory_adjustment', 'Adjust inventory', 'medium', 3, false, false, 'Not available yet.')
on conflict (action_type) do update set
  label = excluded.label, risk_tier = excluded.risk_tier, ceiling_level = excluded.ceiling_level,
  executable = excluded.executable, moves_money = excluded.moves_money, note = excluded.note;

alter table public.fie_action_types enable row level security;
drop policy if exists fie_action_types_read on public.fie_action_types;
create policy fie_action_types_read on public.fie_action_types for select to authenticated using (true);
revoke all on public.fie_action_types from anon, authenticated;
grant select on public.fie_action_types to authenticated;

------------------------------------------------------------------------------------------------
-- 2. Autonomy policies
------------------------------------------------------------------------------------------------
create table if not exists public.fie_autonomy_policies (
  farm_id          uuid not null references public.farms(id) on delete cascade,
  action_type      text not null references public.fie_action_types(action_type),
  max_level        smallint not null default 2 check (max_level between 1 and 4),
  spend_cap_kobo   bigint check (spend_cap_kobo is null or spend_cap_kobo >= 0),
  frequency_cap    integer check (frequency_cap is null or frequency_cap between 0 and 1000),
  set_by           uuid not null references public.profiles(id),
  updated_at       timestamptz not null default now(),
  primary key (farm_id, action_type)
);

create table if not exists public.fie_autonomy_policy_changes (
  id             uuid primary key default gen_random_uuid(),
  farm_id        uuid not null references public.farms(id) on delete cascade,
  action_type    text not null,
  old_level      smallint,
  new_level      smallint not null,
  spend_cap_kobo bigint,
  frequency_cap  integer,
  changed_by     uuid not null references public.profiles(id),
  changed_at     timestamptz not null default now()
);
create index if not exists fie_autonomy_policy_changes_farm_idx on public.fie_autonomy_policy_changes (farm_id, changed_at desc);

------------------------------------------------------------------------------------------------
-- 3. Proposals and executions
------------------------------------------------------------------------------------------------
create table if not exists public.fie_action_proposals (
  id                  uuid primary key default gen_random_uuid(),
  farm_id             uuid not null references public.farms(id) on delete cascade,
  recommendation_id   uuid references public.fie_recommendations(id) on delete set null,
  event_id            uuid references public.fie_intelligence_events(id) on delete set null,
  action_type         text not null references public.fie_action_types(action_type),
  payload             jsonb not null check (jsonb_typeof(payload) = 'object'),
  estimated_cost_kobo bigint not null default 0 check (estimated_cost_kobo >= 0),
  status              text not null default 'proposed'
                      check (status in ('proposed', 'executed', 'rejected', 'expired', 'failed', 'undone')),
  proposed_by         uuid references public.profiles(id),
  proposed_via        text not null default 'user' check (proposed_via in ('user', 'system')),
  created_at          timestamptz not null default now(),
  expires_at          timestamptz not null default (now() + interval '7 days'),
  decided_at          timestamptz,
  decided_by          uuid references public.profiles(id),
  decision_reason     text check (decision_reason is null or char_length(decision_reason) <= 1000),
  check (expires_at > created_at)
);
create index if not exists fie_action_proposals_farm_idx on public.fie_action_proposals (farm_id, status, created_at desc);
create index if not exists fie_action_proposals_rec_idx on public.fie_action_proposals (recommendation_id) where recommendation_id is not null;
create index if not exists fie_action_proposals_event_idx on public.fie_action_proposals (event_id) where event_id is not null;

create table if not exists public.fie_action_executions (
  id              uuid primary key default gen_random_uuid(),
  proposal_id     uuid not null unique references public.fie_action_proposals(id) on delete cascade,
  farm_id         uuid not null references public.farms(id) on delete cascade,
  action_type     text not null,
  approved_by     uuid references public.profiles(id),
  policy_level    smallint,
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 128),
  result          jsonb not null default '{}'::jsonb,
  error_code      text,
  undo_ref        jsonb,
  trace           jsonb not null default '{}'::jsonb,
  cost_kobo       bigint not null default 0,
  executed_at     timestamptz not null default now(),
  -- ACT-AC-01: an execution has a named approver (Level 3) or a Level 4 policy, never neither.
  check (approved_by is not null or coalesce(policy_level, 0) = 4)
);
create index if not exists fie_action_executions_farm_idx on public.fie_action_executions (farm_id, action_type, executed_at desc);

drop trigger if exists fie_action_executions_append_only on public.fie_action_executions;
create trigger fie_action_executions_append_only
  before update or delete on public.fie_action_executions
  for each row execute function private.forbid_change();
drop trigger if exists fie_autonomy_policy_changes_append_only on public.fie_autonomy_policy_changes;
create trigger fie_autonomy_policy_changes_append_only
  before update or delete on public.fie_autonomy_policy_changes
  for each row execute function private.forbid_change();

do $$
declare t text;
begin
  foreach t in array array['fie_autonomy_policies', 'fie_autonomy_policy_changes', 'fie_action_proposals', 'fie_action_executions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.can_view_farm(farm_id))', t || '_read', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

------------------------------------------------------------------------------------------------
-- 4. Helpers
------------------------------------------------------------------------------------------------
-- Owner or a delegated manager of the farm's organisation (blueprint: autonomy policy endpoint rule).
create or replace function private.fie_can_manage_autonomy(p_farm uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.farms f
     where f.id = p_farm
       and (f.owner_id = auth.uid()
            or (f.organization_id is not null and public.org_role(f.organization_id) in ('owner', 'farm_manager')))
  );
$$;

-- The level an action may run at on a farm: the policy (default Level 2), never above the ceiling.
create or replace function private.fie_allowed_level(p_farm uuid, p_action_type text)
returns smallint
language sql
stable
security definer
set search_path = ''
as $$
  select least(coalesce(p.max_level, 2), t.ceiling_level)::smallint
    from public.fie_action_types t
    left join public.fie_autonomy_policies p on p.farm_id = p_farm and p.action_type = t.action_type
   where t.action_type = p_action_type;
$$;

-- Validates and normalises an action payload. Raises 22023 with a farmer-readable message.
create or replace function private.fie_validate_action_payload(p_action_type text, p_payload jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_title text;
  v_desc  text;
  v_due   date;
  v_prio  text;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Action details are missing.' using errcode = '22023';
  end if;
  if p_action_type = 'create_farm_task' then
    v_title := btrim(coalesce(p_payload ->> 'title', ''));
    v_desc  := nullif(btrim(coalesce(p_payload ->> 'description', '')), '');
    v_prio  := coalesce(nullif(p_payload ->> 'priority', ''), 'medium');
    begin
      v_due := (p_payload ->> 'due_date')::date;
    exception when others then
      raise exception 'Choose a due date for the task.' using errcode = '22023';
    end;
    if char_length(v_title) not between 2 and 160 then
      raise exception 'Give the task a title (2 to 160 characters).' using errcode = '22023';
    end if;
    if v_desc is not null and char_length(v_desc) > 2000 then
      raise exception 'Keep the task description under 2,000 characters.' using errcode = '22023';
    end if;
    if v_due is null or v_due < current_date - 1 or v_due > current_date + 366 then
      raise exception 'Choose a due date within the next year.' using errcode = '22023';
    end if;
    if v_prio not in ('low', 'medium', 'high', 'urgent') then
      raise exception 'Choose a priority: low, medium, high or urgent.' using errcode = '22023';
    end if;
    -- Spraying and fertiliser work is a high-risk action type that is not executable yet.
    if (v_title || ' ' || coalesce(v_desc, '')) ~* '(spray|herbicide|pesticide|insecticide|fungicide|weedkiller|fertili[sz]er|npk|urea|agrochemical)' then
      raise exception 'Spraying and fertiliser tasks cannot be created from advice yet. Plan them yourself from the product label.'
        using errcode = '22023';
    end if;
    if private.agrochemical_banned_match(v_title || ' ' || coalesce(v_desc, '')) is not null then
      raise exception 'This task names a product prohibited for agricultural use in Nigeria.' using errcode = '22023';
    end if;
    return jsonb_build_object('title', v_title, 'description', v_desc, 'due_date', v_due, 'priority', v_prio);
  end if;
  raise exception 'CultivaNode cannot carry out this action yet.' using errcode = '22023';
end;
$$;

-- Executes one proposal through static dispatch. Writes the append-only execution row.
create or replace function private.fie_execute_action(
  p_proposal_id uuid,
  p_approved_by uuid,
  p_policy_level smallint,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  p        public.fie_action_proposals%rowtype;
  r        public.fie_recommendations%rowtype;
  v_task   uuid;
  v_exec   uuid;
  v_result jsonb;
  v_undo   jsonb;
begin
  select * into p from public.fie_action_proposals where id = p_proposal_id for update;
  if p.action_type = 'create_farm_task' then
    insert into public.farm_operational_tasks (farm_id, title, description, category, priority, status, start_date, due_date, notes)
    values (p.farm_id, p.payload ->> 'title', p.payload ->> 'description', 'general', p.payload ->> 'priority', 'planned',
            least(current_date, (p.payload ->> 'due_date')::date), (p.payload ->> 'due_date')::date,
            'Created from farm intelligence advice.')
    returning id into v_task;
    v_result := jsonb_build_object('task_id', v_task);
    v_undo := jsonb_build_object('table', 'farm_operational_tasks', 'id', v_task);
  else
    raise exception 'CultivaNode cannot carry out this action yet.' using errcode = '22023';
  end if;

  if p.recommendation_id is not null then
    select * into r from public.fie_recommendations where id = p.recommendation_id;
  end if;

  insert into public.fie_action_executions
    (proposal_id, farm_id, action_type, approved_by, policy_level, idempotency_key, result, undo_ref, trace, cost_kobo)
  values
    (p.id, p.farm_id, p.action_type, p_approved_by, p_policy_level, p_idempotency_key, v_result, v_undo,
     jsonb_build_object(
       'recommendation_id', p.recommendation_id,
       'event_id', p.event_id,
       'evidence_refs', coalesce(r.evidence_refs, '[]'::jsonb),
       'trace_id', r.trace_id,
       'approved_by', p_approved_by,
       'policy_level', p_policy_level,
       'outcome_prompt', 'Record what happened on the advice page once the task is done.'),
     p.estimated_cost_kobo)
  returning id into v_exec;

  update public.fie_action_proposals
     set status = 'executed', decided_at = clock_timestamp(), decided_by = p_approved_by
   where id = p.id;
  return v_exec;
end;
$$;

-- Spend (rolling 30 days) and frequency (rolling 7 days) caps, enforced in the database (ACT-AC-04).
create or replace function private.fie_check_caps(p_farm uuid, p_action_type text, p_cost bigint)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  pol     public.fie_autonomy_policies%rowtype;
  v_spent bigint;
  v_count integer;
begin
  select * into pol from public.fie_autonomy_policies where farm_id = p_farm and action_type = p_action_type;
  if not found then return; end if;
  if pol.spend_cap_kobo is not null then
    select coalesce(sum(cost_kobo), 0) into v_spent
      from public.fie_action_executions
     where farm_id = p_farm and action_type = p_action_type and executed_at > clock_timestamp() - interval '30 days';
    if v_spent + coalesce(p_cost, 0) > pol.spend_cap_kobo then
      raise exception 'This would go over the farm''s 30-day spending limit for this action.' using errcode = '22023';
    end if;
  end if;
  if pol.frequency_cap is not null then
    select count(*) into v_count
      from public.fie_action_executions
     where farm_id = p_farm and action_type = p_action_type and executed_at > clock_timestamp() - interval '7 days';
    if v_count >= pol.frequency_cap then
      raise exception 'The farm has reached its weekly limit for this action.' using errcode = '22023';
    end if;
  end if;
end;
$$;

------------------------------------------------------------------------------------------------
-- 5. Public RPCs
------------------------------------------------------------------------------------------------
create or replace function public.propose_fie_action(
  p_farm_id uuid,
  p_action_type text,
  p_payload jsonb,
  p_recommendation_id uuid default null,
  p_event_id uuid default null,
  p_estimated_cost_kobo bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  t         public.fie_action_types%rowtype;
  v_payload jsonb;
  v_id      uuid;
  v_level   smallint;
  v_exec    uuid;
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
  select * into t from public.fie_action_types where action_type = p_action_type;
  if not found then
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  if not t.executable then
    raise exception 'CultivaNode cannot carry out this action yet.' using errcode = '22023';
  end if;
  if p_recommendation_id is not null
     and not exists (select 1 from public.fie_recommendations where id = p_recommendation_id and farm_id = p_farm_id) then
    raise exception 'Recommendation not found on this farm.' using errcode = 'P0002';
  end if;
  if p_event_id is not null
     and not exists (select 1 from public.fie_intelligence_events where id = p_event_id and farm_id = p_farm_id) then
    raise exception 'Alert not found on this farm.' using errcode = 'P0002';
  end if;
  if coalesce(p_estimated_cost_kobo, 0) < 0 then
    raise exception 'The cost cannot be negative.' using errcode = '22023';
  end if;
  v_payload := private.fie_validate_action_payload(p_action_type, p_payload);

  insert into public.fie_action_proposals
    (farm_id, recommendation_id, event_id, action_type, payload, estimated_cost_kobo, proposed_by, proposed_via)
  values
    (p_farm_id, p_recommendation_id, p_event_id, p_action_type, v_payload, coalesce(p_estimated_cost_kobo, 0), v_uid, 'user')
  returning id into v_id;

  -- Level 4: the farm's policy lets this action run without a separate approval, within its caps.
  v_level := private.fie_allowed_level(p_farm_id, p_action_type);
  if v_level = 4 then
    begin
      perform private.fie_check_caps(p_farm_id, p_action_type, coalesce(p_estimated_cost_kobo, 0));
      v_exec := private.fie_execute_action(v_id, null, 4::smallint, 'policy:' || v_id::text);
    exception when sqlstate '22023' then
      v_exec := null; -- over a cap: the proposal waits for an approval instead
    end;
  end if;

  return jsonb_build_object('proposal_id', v_id, 'status', case when v_exec is null then 'proposed' else 'executed' end,
                            'execution_id', v_exec, 'allowed_level', v_level);
end;
$$;

create or replace function public.approve_fie_action(p_proposal_id uuid, p_idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  p       public.fie_action_proposals%rowtype;
  e       public.fie_action_executions%rowtype;
  t       public.fie_action_types%rowtype;
  v_level smallint;
  v_exec  uuid;
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  if not private.account_active(v_uid) then
    raise exception 'Active account required.' using errcode = '42501';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then
    raise exception 'A request key is required.' using errcode = '22023';
  end if;

  -- ACT-AC-03: replaying an approval returns the first execution and never runs twice.
  select * into e from public.fie_action_executions where idempotency_key = p_idempotency_key;
  if found then
    if not private.can_view_farm(e.farm_id) then
      raise exception 'Farm access denied.' using errcode = '42501';
    end if;
    return jsonb_build_object('proposal_id', e.proposal_id, 'status', 'executed', 'execution_id', e.id, 'replayed', true);
  end if;

  select * into p from public.fie_action_proposals where id = p_proposal_id for update;
  if not found then
    raise exception 'Action not found.' using errcode = 'P0002';
  end if;
  if not private.can_edit_farm(p.farm_id) then
    raise exception 'Farm access denied.' using errcode = '42501';
  end if;
  if p.status = 'executed' then
    select * into e from public.fie_action_executions where proposal_id = p.id;
    return jsonb_build_object('proposal_id', p.id, 'status', 'executed', 'execution_id', e.id, 'replayed', true);
  end if;
  if p.status <> 'proposed' then
    raise exception 'This action is already %.', p.status using errcode = '22023';
  end if;
  if p.expires_at <= clock_timestamp() then
    update public.fie_action_proposals set status = 'expired', decided_at = clock_timestamp() where id = p.id;
    return jsonb_build_object('proposal_id', p.id, 'status', 'expired');
  end if;

  select * into t from public.fie_action_types where action_type = p.action_type;
  if not t.executable then
    raise exception 'CultivaNode cannot carry out this action yet.' using errcode = '22023';
  end if;
  v_level := private.fie_allowed_level(p.farm_id, p.action_type);
  if v_level < 3 then
    raise exception 'This farm allows drafts only for this action. An owner or farm manager can allow approvals in Autonomy settings.'
      using errcode = '42501';
  end if;
  perform private.fie_check_caps(p.farm_id, p.action_type, p.estimated_cost_kobo);
  v_exec := private.fie_execute_action(p.id, v_uid, null, p_idempotency_key);
  return jsonb_build_object('proposal_id', p.id, 'status', 'executed', 'execution_id', v_exec, 'replayed', false);
end;
$$;

create or replace function public.reject_fie_action(p_proposal_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  p     public.fie_action_proposals%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  select * into p from public.fie_action_proposals where id = p_proposal_id for update;
  if not found then
    raise exception 'Action not found.' using errcode = 'P0002';
  end if;
  if not private.can_edit_farm(p.farm_id) then
    raise exception 'Farm access denied.' using errcode = '42501';
  end if;
  if p.status <> 'proposed' then
    raise exception 'This action is already %.', p.status using errcode = '22023';
  end if;
  update public.fie_action_proposals
     set status = 'rejected', decided_at = clock_timestamp(), decided_by = v_uid,
         decision_reason = left(nullif(btrim(p_reason), ''), 1000)
   where id = p.id;
  return jsonb_build_object('proposal_id', p.id, 'status', 'rejected');
end;
$$;

-- Undo where the domain allows it: a created task is cancelled if no one has started it.
create or replace function public.undo_fie_action(p_proposal_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  p     public.fie_action_proposals%rowtype;
  e     public.fie_action_executions%rowtype;
  v_n   integer;
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  select * into p from public.fie_action_proposals where id = p_proposal_id for update;
  if not found then
    raise exception 'Action not found.' using errcode = 'P0002';
  end if;
  if not private.can_edit_farm(p.farm_id) then
    raise exception 'Farm access denied.' using errcode = '42501';
  end if;
  if p.status <> 'executed' then
    raise exception 'Only a completed action can be undone.' using errcode = '22023';
  end if;
  select * into e from public.fie_action_executions where proposal_id = p.id;
  if e.undo_ref ->> 'table' = 'farm_operational_tasks' then
    update public.farm_operational_tasks
       set status = 'cancelled', notes = coalesce(notes || E'\n', '') || 'Cancelled: farm intelligence action undone.'
     where id = (e.undo_ref ->> 'id')::uuid and farm_id = p.farm_id and status in ('planned', 'assigned');
    get diagnostics v_n = row_count;
    if v_n = 0 then
      raise exception 'The task has already started or finished, so it cannot be undone.' using errcode = '22023';
    end if;
  else
    raise exception 'This action cannot be undone.' using errcode = '22023';
  end if;
  update public.fie_action_proposals
     set status = 'undone', decision_reason = coalesce(decision_reason, 'Undone')
   where id = p.id;
  return jsonb_build_object('proposal_id', p.id, 'status', 'undone');
end;
$$;

create or replace function public.set_fie_autonomy_policy(
  p_farm_id uuid,
  p_action_type text,
  p_max_level integer,
  p_spend_cap_kobo bigint default null,
  p_frequency_cap integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  t     public.fie_action_types%rowtype;
  v_old smallint;
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  if not private.account_active(v_uid) then
    raise exception 'Active account required.' using errcode = '42501';
  end if;
  if not private.fie_can_manage_autonomy(p_farm_id) then
    raise exception 'Only the farm owner or a farm manager can change autonomy settings.' using errcode = '42501';
  end if;
  select * into t from public.fie_action_types where action_type = p_action_type;
  if not found then
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  if p_max_level is null or p_max_level not between 1 and 4 then
    raise exception 'Choose a level from 1 to 4.' using errcode = '22023';
  end if;
  if p_max_level > t.ceiling_level then
    raise exception 'This action can go up to Level % only.', t.ceiling_level using errcode = '22023';
  end if;
  if (p_spend_cap_kobo is not null and p_spend_cap_kobo < 0) or (p_frequency_cap is not null and p_frequency_cap not between 0 and 1000) then
    raise exception 'Limits must be zero or more.' using errcode = '22023';
  end if;

  select max_level into v_old from public.fie_autonomy_policies where farm_id = p_farm_id and action_type = p_action_type;
  insert into public.fie_autonomy_policies (farm_id, action_type, max_level, spend_cap_kobo, frequency_cap, set_by, updated_at)
  values (p_farm_id, p_action_type, p_max_level, p_spend_cap_kobo, p_frequency_cap, v_uid, now())
  on conflict (farm_id, action_type) do update set
    max_level = excluded.max_level, spend_cap_kobo = excluded.spend_cap_kobo, frequency_cap = excluded.frequency_cap,
    set_by = excluded.set_by, updated_at = excluded.updated_at;
  insert into public.fie_autonomy_policy_changes (farm_id, action_type, old_level, new_level, spend_cap_kobo, frequency_cap, changed_by)
  values (p_farm_id, p_action_type, coalesce(v_old, 2), p_max_level, p_spend_cap_kobo, p_frequency_cap, v_uid);
  return jsonb_build_object('farm_id', p_farm_id, 'action_type', p_action_type, 'max_level', p_max_level);
end;
$$;

------------------------------------------------------------------------------------------------
-- 6. Ownership and grants
------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'private.fie_can_manage_autonomy(uuid)',
    'private.fie_allowed_level(uuid,text)',
    'private.fie_validate_action_payload(text,jsonb)',
    'private.fie_execute_action(uuid,uuid,smallint,text)',
    'private.fie_check_caps(uuid,text,bigint)'] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
  foreach f in array array[
    'public.propose_fie_action(uuid,text,jsonb,uuid,uuid,bigint)',
    'public.approve_fie_action(uuid,text)',
    'public.reject_fie_action(uuid,text)',
    'public.undo_fie_action(uuid)',
    'public.set_fie_autonomy_policy(uuid,text,integer,bigint,integer)'] loop
    execute format('alter function %s owner to postgres', f);
    -- Only a signed-in person: no anonymous call and no service-role (model or worker) path.
    execute format('revoke all on function %s from public, anon, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
