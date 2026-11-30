-- PR-11 pgTAP: action proposals, autonomy policies and executions (ACT-AC-01, 03, 04).
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

insert into auth.users (id, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) values
  ('53000000-0000-0000-0000-000000000001', '2348053000001', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated'),
  ('53000000-0000-0000-0000-000000000002', '2348053000002', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
on conflict (id) do nothing;
insert into public.profiles (id, phone, full_name, state, lga) values
  ('53000000-0000-0000-0000-000000000001', '2348053000001', 'Action Farmer', 'Oyo', 'Ibadan'),
  ('53000000-0000-0000-0000-000000000002', '2348053000002', 'Other Farmer', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.farms (id, name, location, owner_id, zone, state, lga) values
  ('53000000-0000-0000-0000-0000000000f1', 'Action Farm', extensions.st_geogfromtext('SRID=4326;POINT(3.9 7.3)'),
   '53000000-0000-0000-0000-000000000001', 'derived_savanna', 'Oyo', 'Ibadan')
on conflict (id) do nothing;

-- 1-3: grants and definer shape.
select ok(
  has_function_privilege('authenticated', 'public.approve_fie_action(uuid,text)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.approve_fie_action(uuid,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.approve_fie_action(uuid,text)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.propose_fie_action(uuid,text,jsonb,uuid,uuid,bigint)', 'EXECUTE'),
  'only a signed-in person can propose or approve: no service-role or model path');
select ok(
  not has_table_privilege('authenticated', 'public.fie_action_executions', 'INSERT')
  and not has_table_privilege('authenticated', 'public.fie_action_proposals', 'INSERT')
  and not has_table_privilege('authenticated', 'public.fie_autonomy_policies', 'INSERT'),
  'no direct writes to the action tables');
select ok(
  not exists (
    select 1 from pg_proc p
     where p.oid in ('public.propose_fie_action(uuid,text,jsonb,uuid,uuid,bigint)'::regprocedure,
                     'public.approve_fie_action(uuid,text)'::regprocedure,
                     'public.set_fie_autonomy_policy(uuid,text,integer,bigint,integer)'::regprocedure,
                     'private.fie_execute_action(uuid,uuid,smallint,text)'::regprocedure)
       and not (p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres' and 'search_path=""' = any(p.proconfig))),
  'RPCs are postgres-owned SECURITY DEFINER with an empty search_path');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"53000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

-- 4-8: proposals and the Level 2 default.
select set_config('test.p1', (public.propose_fie_action('53000000-0000-0000-0000-0000000000f1', 'create_farm_task',
  jsonb_build_object('title', 'Scout the maize for armyworm', 'due_date', current_date + 1)) ->> 'proposal_id'), true);
select is((select status from public.fie_action_proposals where id = current_setting('test.p1')::uuid), 'proposed',
  'a proposal waits; nothing runs at the default Level 2');
select throws_ok($$ select public.approve_fie_action(current_setting('test.p1')::uuid, 'key-default-level') $$,
  '42501', null, 'approval is refused while the farm allows drafts only (ACT-AC-01)');
select throws_ok($$ select public.propose_fie_action('53000000-0000-0000-0000-0000000000f1', 'create_farm_task',
  jsonb_build_object('title', 'Spray herbicide on the plot', 'due_date', current_date + 1)) $$,
  '22023', null, 'a spraying task cannot be created from advice');
select throws_ok($$ select public.propose_fie_action('53000000-0000-0000-0000-0000000000f1', 'place_marketplace_order',
  '{"item":"x"}'::jsonb) $$, '22023', null, 'non-executable actions cannot be proposed');
select throws_ok($$ select public.set_fie_autonomy_policy('53000000-0000-0000-0000-0000000000f1', 'create_chemical_task', 4) $$,
  '22023', null, 'a policy cannot go above the action''s ceiling');

-- 9-14: Level 3 approval, idempotency and the trace.
select is((public.set_fie_autonomy_policy('53000000-0000-0000-0000-0000000000f1', 'create_farm_task', 3, null, 2)) ->> 'max_level', '3',
  'the owner allows approvals');
select set_config('test.e1', (public.approve_fie_action(current_setting('test.p1')::uuid, 'key-approve-1') ->> 'execution_id'), true);
select is((select status from public.fie_action_proposals where id = current_setting('test.p1')::uuid), 'executed',
  'an approved proposal executes');
select is((public.approve_fie_action(current_setting('test.p1')::uuid, 'key-approve-1') ->> 'execution_id'), current_setting('test.e1'),
  'replaying the approval returns the same execution (ACT-AC-03)');
select is((public.approve_fie_action(current_setting('test.p1')::uuid, 'key-approve-other') ->> 'execution_id'), current_setting('test.e1'),
  'approving an executed proposal again never runs it twice');
select is((select count(*)::int from public.farm_operational_tasks where farm_id = '53000000-0000-0000-0000-0000000000f1'), 1,
  'exactly one task was created');
select ok(
  (select approved_by = '53000000-0000-0000-0000-000000000001' and trace ? 'outcome_prompt' and trace ? 'evidence_refs'
     from public.fie_action_executions where id = current_setting('test.e1')::uuid),
  'the execution names the approver and carries the trace (ACT-AC-05)');

-- 15-16: frequency cap (2 per week) enforced in the database.
select set_config('test.p2', (public.propose_fie_action('53000000-0000-0000-0000-0000000000f1', 'create_farm_task',
  jsonb_build_object('title', 'Weed the cassava rows', 'due_date', current_date + 2)) ->> 'proposal_id'), true);
select lives_ok($$ select public.approve_fie_action(current_setting('test.p2')::uuid, 'key-approve-2') $$, 'second task this week runs');
select set_config('test.p3', (public.propose_fie_action('53000000-0000-0000-0000-0000000000f1', 'create_farm_task',
  jsonb_build_object('title', 'Check the drainage', 'due_date', current_date + 3)) ->> 'proposal_id'), true);
select throws_ok($$ select public.approve_fie_action(current_setting('test.p3')::uuid, 'key-approve-3') $$,
  '22023', null, 'the weekly frequency cap stops a third (ACT-AC-04)');

-- 17-18: Level 4 runs under the policy, and undo cancels the task.
select public.set_fie_autonomy_policy('53000000-0000-0000-0000-0000000000f1', 'create_farm_task', 4, null, null);
select is((public.propose_fie_action('53000000-0000-0000-0000-0000000000f1', 'create_farm_task',
  jsonb_build_object('title', 'Repair the fence', 'due_date', current_date + 4)) ->> 'status'), 'executed',
  'at Level 4 the policy runs the action without a separate approval');
select is((public.undo_fie_action(current_setting('test.p1')::uuid) ->> 'status'), 'undone', 'a created task can be undone');

-- 19-20: other farmers.
select set_config('request.jwt.claims', '{"sub":"53000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is((select count(*)::int from public.fie_action_proposals), 0, 'another farmer sees none of this farm''s actions');
select throws_ok($$ select public.set_fie_autonomy_policy('53000000-0000-0000-0000-0000000000f1', 'create_farm_task', 4) $$,
  '42501', null, 'another farmer cannot change the autonomy policy');
reset role;

-- 21-22: append-only and the ACT-AC-01 constraint.
select throws_ok($$ delete from public.fie_action_executions $$, '42501', null, 'executions cannot be deleted');
select throws_ok($$ insert into public.fie_action_executions (proposal_id, farm_id, action_type, idempotency_key)
  values (current_setting('test.p3')::uuid, '53000000-0000-0000-0000-0000000000f1', 'create_farm_task', 'key-no-approver') $$,
  '23514', null, 'an execution without an approver or a Level 4 policy is impossible');

select * from finish();
rollback;
