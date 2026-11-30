-- PR-16 pgTAP: farm monitors draft farm tasks; a draft always needs a named person to approve it.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) values
  ('56000000-0000-0000-0000-000000000001', '2348056000001', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
on conflict (id) do nothing;
insert into public.profiles (id, phone, full_name, state, lga) values
  ('56000000-0000-0000-0000-000000000001', '2348056000001', 'Draft Farmer', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.farms (id, name, location, owner_id, zone, state, lga) values
  ('56000000-0000-0000-0000-0000000000f1', 'Draft Farm', extensions.st_geogfromtext('SRID=4326;POINT(3.9 7.3)'),
   '56000000-0000-0000-0000-000000000001', 'derived_savanna', 'Oyo', 'Ibadan')
on conflict (id) do nothing;

-- 1: a maintenance alert drafts a service task, from the system, waiting for a person.
select private.fie_raise_event('56000000-0000-0000-0000-0000000000f1', 'machinery_maintenance_due', 'urgent',
  'machinery_asset', '56000000-0000-0000-0000-0000000000a1', null, 'maintenance_due:test56:a1',
  '{"source":"farm_machinery_assets"}'::jsonb, 'farm_maintenance_due',
  jsonb_build_object('title', 'Tractor MF 375', 'job_date', current_date + 2), null);
select is(
  (select format('%s|%s|%s|%s', payload ->> 'title', proposed_via, status, payload ->> 'priority')
     from public.fie_action_proposals where farm_id = '56000000-0000-0000-0000-0000000000f1'),
  'Service Tractor MF 375|system|proposed|high',
  'a maintenance alert drafts a service task from the system');
select ok(
  (select proposed_by is null and event_id is not null and (payload ->> 'due_date')::date = current_date + 2
     from public.fie_action_proposals where farm_id = '56000000-0000-0000-0000-0000000000f1'),
  'the draft is linked to its alert, has no proposer and uses the recorded service date');

-- 2: the weekly low-stock reminder does not pile up copies of the same open draft.
select private.fie_raise_event('56000000-0000-0000-0000-0000000000f1', 'inventory_low_stock', 'warning',
  'inventory_item', '56000000-0000-0000-0000-0000000000b1', null, 'low_stock:test56:b1:w1',
  '{}'::jsonb, 'farm_stock_low', '{"title":"Maize seed"}'::jsonb, null);
select private.fie_raise_event('56000000-0000-0000-0000-0000000000f1', 'inventory_low_stock', 'warning',
  'inventory_item', '56000000-0000-0000-0000-0000000000b1', null, 'low_stock:test56:b1:w2',
  '{}'::jsonb, 'farm_stock_low', '{"title":"Maize seed"}'::jsonb, null);
select is((select count(*)::int from public.fie_action_proposals
            where farm_id = '56000000-0000-0000-0000-0000000000f1' and payload ->> 'title' = 'Restock Maize seed'),
  1, 'one open draft per title');

-- 3: no draft names a fertiliser or a prohibited product; the alert itself is still raised.
select private.fie_raise_event('56000000-0000-0000-0000-0000000000f1', 'inventory_low_stock', 'warning',
  'inventory_item', '56000000-0000-0000-0000-0000000000b2', null, 'low_stock:test56:b2',
  '{}'::jsonb, 'farm_stock_low', '{"title":"NPK 15-15-15"}'::jsonb, null);
select private.fie_raise_event('56000000-0000-0000-0000-0000000000f1', 'inventory_low_stock', 'warning',
  'inventory_item', '56000000-0000-0000-0000-0000000000b3', null, 'low_stock:test56:b3',
  '{}'::jsonb, 'farm_stock_low', '{"title":"Gramoxone"}'::jsonb, null);
select is((select count(*)::int from public.fie_action_proposals
            where farm_id = '56000000-0000-0000-0000-0000000000f1' and payload ->> 'title' ~* '(npk|gramoxone)'),
  0, 'no draft for fertiliser or prohibited products');
select is((select count(*)::int from public.fie_intelligence_events
            where farm_id = '56000000-0000-0000-0000-0000000000f1' and dedup_key in ('low_stock:test56:b2', 'low_stock:test56:b3')),
  2, 'the alerts are still raised');

-- 4: other monitors do not draft anything.
select private.fie_raise_event('56000000-0000-0000-0000-0000000000f1', 'weather_window_conflict', 'warning',
  'farm_operational_task', '56000000-0000-0000-0000-0000000000c1', null, 'weather:test56:c1',
  '{}'::jsonb, 'farm_weather_risk', '{"title":"Weeding"}'::jsonb, null);
select is((select count(*)::int from public.fie_action_proposals where farm_id = '56000000-0000-0000-0000-0000000000f1'),
  2, 'only the four covered monitors draft tasks');

-- 5: at Level 2 (the default) a draft cannot be approved.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"56000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok(
  format($$ select public.approve_fie_action(%L, 'approve-test56-1') $$,
         (select id from public.fie_action_proposals where payload ->> 'title' = 'Service Tractor MF 375')),
  '42501', null, 'at Level 2 the draft stays a draft');

-- 6: even with Level 4, a system draft is not carried out without a person.
select public.set_fie_autonomy_policy('56000000-0000-0000-0000-0000000000f1', 'create_farm_task', 4, null, null);
reset role;
select throws_ok(
  format($$ select private.fie_execute_action(%L, null, 4::smallint, 'policy-test56-1') $$,
         (select id from public.fie_action_proposals where payload ->> 'title' = 'Service Tractor MF 375')),
  '42501', null, 'a system draft never runs on a policy alone');

-- 7: a named person can approve it, and the task is created.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"56000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is(
  public.approve_fie_action((select id from public.fie_action_proposals where payload ->> 'title' = 'Service Tractor MF 375'),
                            'approve-test56-2') ->> 'status',
  'executed', 'a named person approves the draft');
reset role;
select is((select count(*)::int from public.farm_operational_tasks
            where farm_id = '56000000-0000-0000-0000-0000000000f1' and title = 'Service Tractor MF 375'),
  1, 'the approved task is on the farm');

select * from finish();
rollback;
