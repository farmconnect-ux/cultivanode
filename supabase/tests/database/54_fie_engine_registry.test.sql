-- PR-12 pgTAP: engine registry and calculation runs (BP-3; RSN-AC-01, RSN-AC-03, RSN-AC-04).
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

insert into auth.users (id, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) values
  ('54000000-0000-0000-0000-000000000001', '2348054000001', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated'),
  ('54000000-0000-0000-0000-000000000002', '2348054000002', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
on conflict (id) do nothing;
insert into public.profiles (id, phone, full_name, state, lga) values
  ('54000000-0000-0000-0000-000000000001', '2348054000001', 'Engine Farmer', 'Oyo', 'Ibadan'),
  ('54000000-0000-0000-0000-000000000002', '2348054000002', 'Other Farmer', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.farms (id, name, location, owner_id, zone, state, lga) values
  ('54000000-0000-0000-0000-0000000000f1', 'Engine Farm', extensions.st_geogfromtext('SRID=4326;POINT(3.9 7.3)'),
   '54000000-0000-0000-0000-000000000001', 'derived_savanna', 'Oyo', 'Ibadan')
on conflict (id) do nothing;

-- 1-3: grants and definer shape.
select ok(
  has_function_privilege('authenticated', 'public.record_fie_calculation_run(text,text,jsonb,text,jsonb,text[],uuid,uuid,text,uuid)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.record_fie_calculation_run(text,text,jsonb,text,jsonb,text[],uuid,uuid,text,uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.record_fie_calculation_run(text,text,jsonb,text,jsonb,text[],uuid,uuid,text,uuid)', 'EXECUTE'),
  'signed-in people and the server record runs; anonymous callers cannot');
select ok(
  not has_table_privilege('authenticated', 'public.fie_calculation_runs', 'INSERT')
  and not has_table_privilege('authenticated', 'public.fie_engines', 'INSERT')
  and not has_table_privilege('service_role', 'public.fie_calculation_runs', 'INSERT'),
  'no direct writes to the registry or the runs');
select ok(
  not exists (
    select 1 from pg_proc p
     where p.oid in ('public.record_fie_calculation_run(text,text,jsonb,text,jsonb,text[],uuid,uuid,text,uuid)'::regprocedure,
                     'private.fie_link_run_to_recommendation()'::regprocedure,
                     'private.fie_link_recommendation_to_runs()'::regprocedure)
       and not (p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres' and 'search_path=""' = any(p.proconfig))),
  'functions are postgres-owned SECURITY DEFINER with an empty search_path');

-- 4-5: the registry.
select is((select approval_state from public.fie_engines where engine_key = 'spray_plan_farmer_dose' and version = '1.0.0'),
  'approved', 'the farmer-dose spray planner is approved');
select is((select approval_state from public.fie_engines where engine_key = 'fertiliser_recommendation' and version = '2.0.0'),
  'provisional', 'the fertiliser engine stays provisional');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"54000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

-- 6-11: recording runs.
select set_config('test.r1', (public.record_fie_calculation_run('spray_plan_farmer_dose', '1.0.0',
  '{"productName":"Dithane M-45","areaHectares":2}'::jsonb, 'ok', '{"totalChemicalRequiredLitersOrKg":4}'::jsonb,
  '{}'::text[], '54000000-0000-0000-0000-0000000000f1', '54000000-0000-0000-0000-0000000000a1') ->> 'calculation_run_id'), true);
select ok(
  (select profile_id = '54000000-0000-0000-0000-000000000001' and result_status = 'ok'
      and input_hash = encode(extensions.digest(convert_to('{"productName":"Dithane M-45","areaHectares":2}'::jsonb::text, 'UTF8'), 'sha256'), 'hex')
     from public.fie_calculation_runs where id = current_setting('test.r1')::uuid),
  'the run names the caller and the database computes the input hash');
select throws_ok($$ select public.record_fie_calculation_run('fertiliser_recommendation', '2.0.0', '{"cropId":"maize"}'::jsonb, 'ok',
  '{"nKgPerHa":1}'::jsonb) $$, '22023', null, 'a provisional engine cannot produce numbers (RSN-AC-01)');
select set_config('test.r2', (public.record_fie_calculation_run('fertiliser_recommendation', '2.0.0', '{"cropId":"maize"}'::jsonb,
  'insufficient_evidence', '{"nKgPerHa":1}'::jsonb, array['protocol_not_approved', 'BAD CODE']) ->> 'calculation_run_id'), true);
select ok(
  (select outputs = '{}'::jsonb and reason_codes = array['protocol_not_approved'] and farm_id is null
     from public.fie_calculation_runs where id = current_setting('test.r2')::uuid),
  'a refusal keeps no numbers and only well-formed reason codes');
select throws_ok($$ select public.record_fie_calculation_run('made_up_engine', '1.0.0', '{}'::jsonb, 'ok') $$,
  '22023', null, 'an unregistered engine is refused');
select throws_ok($$ select public.record_fie_calculation_run('spray_plan_farmer_dose', '9.9.9', '{}'::jsonb, 'ok') $$,
  '22023', null, 'an unregistered version is refused');

-- 12-13: other farmers.
select set_config('request.jwt.claims', '{"sub":"54000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is((select count(*)::int from public.fie_calculation_runs), 0, 'another farmer sees none of these runs');
select throws_ok($$ select public.record_fie_calculation_run('spray_plan_farmer_dose', '1.0.0', '{}'::jsonb, 'refused',
  '{}'::jsonb, array['prohibited_product'], '54000000-0000-0000-0000-0000000000f1') $$,
  '42501', null, 'another farmer cannot record a run against this farm');

select set_config('request.jwt.claims', '{"sub":"54000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.fie_calculation_runs), 2, 'the farmer sees their farm run and their own run');
reset role;

-- 14-16: linking runs and recommendations by trace id (RSN-AC-04).
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select public.write_ai_audit_event('54000000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-0000000000f1',
  '54000000-0000-0000-0000-0000000000a1', 'gemini', 'gemini-test', 'assistant-v1', 'completed',
  '{"status":"passed","rule_ids":[],"reason_codes":[],"blocked":false}'::jsonb, '[]'::jsonb, '{}'::uuid[], null);
select set_config('test.rec', public.record_fie_recommendation('54000000-0000-0000-0000-0000000000a1', 'recommendation',
  'Spray plan', 'Your own dose.')::text, true);
select set_config('test.r3', (public.record_fie_calculation_run('spray_plan_farmer_dose', '1.0.0', '{"areaHectares":3}'::jsonb,
  'ok', '{"knapsackTanksCount":5}'::jsonb, '{}'::text[], '54000000-0000-0000-0000-0000000000f1',
  '54000000-0000-0000-0000-0000000000a1', null, '54000000-0000-0000-0000-000000000001') ->> 'calculation_run_id'), true);
reset role;
select ok(
  (select current_setting('test.r1')::uuid = any (calculation_run_ids) from public.fie_recommendations where id = current_setting('test.rec')::uuid),
  'a run written before the recommendation is linked when the recommendation is recorded');
select ok(
  (select current_setting('test.r3')::uuid = any (calculation_run_ids) from public.fie_recommendations where id = current_setting('test.rec')::uuid),
  'a run written after the recommendation is linked to it');
select is((select profile_id::text from public.fie_calculation_runs where id = current_setting('test.r3')::uuid),
  '54000000-0000-0000-0000-000000000001', 'the server names the person it ran the engine for');

-- 17-18: append-only and the no-numbers-on-refusal constraint.
select throws_ok($$ delete from public.fie_calculation_runs $$, '42501', null, 'runs cannot be deleted');
select throws_ok($$ insert into public.fie_calculation_runs (engine_key, engine_version, input_hash, inputs, result_status, outputs, reason_codes)
  values ('fertiliser_recommendation', '2.0.0', repeat('a', 64), '{}'::jsonb, 'refused', '{"n":1}'::jsonb, array['x']) $$,
  '23514', null, 'a refused run cannot carry numbers');

select * from finish();
rollback;
