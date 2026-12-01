-- Gap 3 pgTAP: "Prepare a replenishment list" is a draft only (Level 2), built from the farm's own
-- reorder levels, with no fertiliser or chemical lines, and it is never carried out.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (id, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) values
  ('59000000-0000-0000-0000-000000000001', '2348059000001', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated'),
  ('59000000-0000-0000-0000-000000000002', '2348059000002', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
on conflict (id) do nothing;
insert into public.profiles (id, phone, full_name, state, lga) values
  ('59000000-0000-0000-0000-000000000001', '2348059000001', 'List Farmer', 'Oyo', 'Ibadan'),
  ('59000000-0000-0000-0000-000000000002', '2348059000002', 'Outsider', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.farms (id, name, location, owner_id, zone, state, lga) values
  ('59000000-0000-0000-0000-0000000000f1', 'List Farm', extensions.st_geogfromtext('SRID=4326;POINT(3.9 7.3)'),
   '59000000-0000-0000-0000-000000000001', 'derived_savanna', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.farm_inventory (id, farm_id, item_name, category, quantity, unit, reorder_threshold, unit_cost_kobo) values
  ('59000000-0000-0000-0000-0000000000a1', '59000000-0000-0000-0000-0000000000f1', 'Maize seed', 'seed', 2, 'bags', 5, 1500000),
  ('59000000-0000-0000-0000-0000000000a2', '59000000-0000-0000-0000-0000000000f1', 'Layer mash', 'feed', 0, 'bags', 4, 0),
  ('59000000-0000-0000-0000-0000000000a3', '59000000-0000-0000-0000-0000000000f1', 'Diesel', 'fuel', 100, 'liters', 20, 90000),
  ('59000000-0000-0000-0000-0000000000a4', '59000000-0000-0000-0000-0000000000f1', 'Urea 50kg', 'fertiliser', 0, 'bags', 3, 2000000),
  ('59000000-0000-0000-0000-0000000000a5', '59000000-0000-0000-0000-0000000000f1', 'Glyphosate', 'chemical', 0, 'liters', 5, 500000),
  ('59000000-0000-0000-0000-0000000000a6', '59000000-0000-0000-0000-0000000000f1', 'Gramoxone spare', 'other', 0, 'units', 2, 0)
on conflict (id) do nothing;

-- 1-3: catalogue and grants.
select ok(
  (select draftable and not executable and ceiling_level = 2 from public.fie_action_types where action_type = 'prepare_replenishment_list'),
  'the replenishment list is draft-only with a Level 2 ceiling');
select ok(
  has_function_privilege('authenticated', 'public.draft_replenishment_list(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.draft_replenishment_list(uuid)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.draft_replenishment_list(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.fie_save_replenishment_draft(uuid,uuid,text,uuid)', 'EXECUTE'),
  'only a signed-in person can draft a list; the internals are private');
select ok(
  not exists (
    select 1 from pg_proc p
     where p.oid in ('public.draft_replenishment_list(uuid)'::regprocedure,
                     'private.fie_save_replenishment_draft(uuid,uuid,text,uuid)'::regprocedure,
                     'private.fie_build_replenishment_payload(uuid)'::regprocedure)
       and not (p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres' and 'search_path=""' = any(p.proconfig))),
  'postgres-owned SECURITY DEFINER with an empty search_path');

-- 4-8: the farmer drafts a list.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"59000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is(public.draft_replenishment_list('59000000-0000-0000-0000-0000000000f1') ->> 'status', 'proposed', 'the farmer drafts a list');
select is(
  (select array_agg(x ->> 'item_name' order by x ->> 'item_name')
     from public.fie_action_proposals p, jsonb_array_elements(p.payload -> 'items') x
    where p.farm_id = '59000000-0000-0000-0000-0000000000f1' and p.status = 'proposed'),
  array['Layer mash', 'Maize seed'],
  'only lines at or below the reorder level, with no fertiliser, chemical or prohibited product');
select is(
  (select format('%s|%s|%s', x ->> 'to_reorder_level', x ->> 'estimated_cost_kobo', p.payload ->> 'estimated_total_kobo')
     from public.fie_action_proposals p, jsonb_array_elements(p.payload -> 'items') x
    where p.farm_id = '59000000-0000-0000-0000-0000000000f1' and p.status = 'proposed' and x ->> 'item_name' = 'Maize seed'),
  '3|4500000|4500000',
  'quantity back to the reorder level and the cost at the farmer''s own last price');
select ok(
  (select payload::text !~* '(dose|rate|kg/ha|l/ha|apply)' and proposed_via = 'user' and proposed_by = '59000000-0000-0000-0000-000000000001'
     from public.fie_action_proposals where farm_id = '59000000-0000-0000-0000-0000000000f1' and status = 'proposed'),
  'the list carries no dose or application content and names who drafted it');
select is(public.draft_replenishment_list('59000000-0000-0000-0000-0000000000f1') ->> 'status', 'proposed', 'drafting again');
select is(
  (select count(*)::int from public.fie_action_proposals
    where farm_id = '59000000-0000-0000-0000-0000000000f1' and action_type = 'prepare_replenishment_list' and status = 'proposed'),
  1, 'one open draft per farm; the older one is replaced');

-- 10-11: a draft is never carried out.
select throws_ok(
  format($$ select public.approve_fie_action(%L, 'approve-test59-1') $$,
         (select id from public.fie_action_proposals where farm_id = '59000000-0000-0000-0000-0000000000f1' and status = 'proposed')),
  '22023', null, 'approving a draft list does nothing');
reset role;
select throws_ok(
  format($$ insert into public.fie_action_executions (proposal_id, farm_id, action_type, approved_by, idempotency_key)
            values (%L, '59000000-0000-0000-0000-0000000000f1', 'prepare_replenishment_list', '59000000-0000-0000-0000-000000000001', 'exec-test59-1') $$,
         (select id from public.fie_action_proposals where farm_id = '59000000-0000-0000-0000-0000000000f1' and status = 'proposed')),
  '42501', null, 'no execution row can be written for a draft-only action');

-- 12: the stock-low monitor refreshes the draft from the system.
select private.fie_raise_event('59000000-0000-0000-0000-0000000000f1', 'inventory_low_stock', 'warning',
  'inventory_item', '59000000-0000-0000-0000-0000000000a1', null, 'low_stock:test59:a1',
  '{}'::jsonb, 'farm_stock_low', '{"title":"Maize seed"}'::jsonb, null);
select is(
  (select proposed_via from public.fie_action_proposals
    where farm_id = '59000000-0000-0000-0000-0000000000f1' and action_type = 'prepare_replenishment_list' and status = 'proposed'),
  'system', 'a stock-low alert refreshes the draft list');

-- 13: Level 1 (tell me only) gets no draft.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"59000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select public.set_fie_autonomy_policy('59000000-0000-0000-0000-0000000000f1', 'prepare_replenishment_list', 1, null, null);
select throws_ok($$ select public.draft_replenishment_list('59000000-0000-0000-0000-0000000000f1') $$,
  '42501', null, 'at Level 1 no list is drafted');

-- 14: someone outside the farm cannot draft one.
select set_config('request.jwt.claims', '{"sub":"59000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select throws_ok($$ select public.draft_replenishment_list('59000000-0000-0000-0000-0000000000f1') $$,
  '42501', null, 'outsiders cannot draft a list');

select * from finish();
rollback;
