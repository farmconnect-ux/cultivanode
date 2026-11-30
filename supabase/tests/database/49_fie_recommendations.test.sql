-- PR-8 pgTAP tests: the recommendation record (BP-2).
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) values
  ('49000000-0000-0000-0000-000000000001', '2348049000001', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated'),
  ('49000000-0000-0000-0000-000000000002', '2348049000002', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
on conflict (id) do nothing;
insert into public.profiles (id, phone, full_name, state, lga) values
  ('49000000-0000-0000-0000-000000000001', '2348049000001', 'Rec Farmer', 'Oyo', 'Ibadan'),
  ('49000000-0000-0000-0000-000000000002', '2348049000002', 'Other Farmer', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.farms (id, name, location, owner_id, zone, state, lga) values
  ('49000000-0000-0000-0000-0000000000f1', 'Rec Farm', extensions.st_geogfromtext('SRID=4326;POINT(3.9 7.3)'),
   '49000000-0000-0000-0000-000000000001', 'derived_savanna', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.plots (id, farm_id, name, area_ha) values
  ('49000000-0000-0000-0000-0000000000b1', '49000000-0000-0000-0000-0000000000f1', 'Rec plot', 1.0);
insert into public.crop_cycles (id, farm_id, plot_id, crop_id, season, status, target_area_ha, planting_date, expected_harvest_date, target_yield_kg) values
  ('49000000-0000-0000-0000-0000000000c1', '49000000-0000-0000-0000-0000000000f1', '49000000-0000-0000-0000-0000000000b1',
   'maize', 'early_rainy', 'maintenance', 1.0, current_date - 30, current_date + 75, 3000);

-- 1-3: privileges and definer shape.
select ok(
  has_function_privilege('service_role', 'public.record_fie_recommendation(uuid,text,text,text,uuid,jsonb,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.record_fie_recommendation(uuid,text,text,text,uuid,jsonb,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.record_fie_recommendation(uuid,text,text,text,uuid,jsonb,text)', 'EXECUTE'),
  'only the server can write a recommendation');
select ok(
  has_function_privilege('authenticated', 'public.decide_fie_recommendation(uuid,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.record_fie_recommendation_outcome(uuid,text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.decide_fie_recommendation(uuid,text,text)', 'EXECUTE'),
  'signed-in farmers decide and record outcomes');
select ok(
  not exists (
    select 1 from pg_proc p
     where p.oid in ('public.record_fie_recommendation(uuid,text,text,text,uuid,jsonb,text)'::regprocedure,
                     'public.decide_fie_recommendation(uuid,text,text)'::regprocedure,
                     'public.record_fie_recommendation_outcome(uuid,text,text)'::regprocedure)
       and not (p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres' and 'search_path=""' = any(p.proconfig))),
  'all three RPCs are postgres-owned SECURITY DEFINER with an empty search_path');

-- Three audited answers: completed, fallback, failed.
set local role service_role;
select public.write_ai_audit_event('49000000-0000-0000-0000-000000000001', '49000000-0000-0000-0000-0000000000f1',
  '49000000-0000-0000-0000-0000000000a1', 'gemini', 'gemini-test', 'assistant-v1', 'completed',
  '{"status":"passed","rule_ids":[],"reason_codes":[],"blocked":false}'::jsonb,
  '[{"source":"farms","record_id":"49000000-0000-0000-0000-0000000000f1","observed_at":"2026-11-29T06:00:00Z"}]'::jsonb, '{}'::uuid[], null);
select public.write_ai_audit_event('49000000-0000-0000-0000-000000000001', '49000000-0000-0000-0000-0000000000f1',
  '49000000-0000-0000-0000-0000000000a2', 'rule-engine', 'rule-engine', 'assistant-v1', 'fallback',
  '{"status":"passed","rule_ids":[],"reason_codes":[],"blocked":false}'::jsonb, '[]'::jsonb, '{}'::uuid[], null);
select public.write_ai_audit_event('49000000-0000-0000-0000-000000000001', '49000000-0000-0000-0000-0000000000f1',
  '49000000-0000-0000-0000-0000000000a3', 'gemini', 'gemini-test', 'assistant-v1', 'failed',
  '{"status":"passed","rule_ids":[],"reason_codes":[],"blocked":false}'::jsonb, '[]'::jsonb, '{}'::uuid[], null);

-- 4-8: the writer copies provenance from the audit row and is idempotent.
select set_config('test.rec1', public.record_fie_recommendation('49000000-0000-0000-0000-0000000000a1', 'recommendation',
  'Scout for armyworm', 'Scout twice weekly.', '49000000-0000-0000-0000-0000000000c1',
  '{"degradedGrounding":false}'::jsonb, repeat('a', 64))::text, true);
select is(public.record_fie_recommendation('49000000-0000-0000-0000-0000000000a1', 'recommendation', 'Again', 'Again'),
  current_setting('test.rec1')::uuid, 'recording the same answer twice returns the same recommendation');
select set_config('test.rec2', public.record_fie_recommendation('49000000-0000-0000-0000-0000000000a2', 'recommendation',
  'Basic advice', 'Keep weeds down.')::text, true);
select throws_ok($$ select public.record_fie_recommendation('49000000-0000-0000-0000-0000000000a3', 'recommendation', 'Failed', 'x') $$,
  '22023', 'A failed AI execution is not a recommendation.', 'a failed answer is not recorded');
select throws_ok($$ select public.record_fie_recommendation('49000000-0000-0000-0000-0000000000ff', 'recommendation', 'Missing', 'x') $$,
  'P0002', 'AI audit event not found.', 'a recommendation needs a real audited answer');
reset role;
select ok(
  (select farm_id = '49000000-0000-0000-0000-0000000000f1' and provider = 'gemini' and model_id = 'gemini-test'
      and prompt_version = 'assistant-v1' and execution_outcome = 'completed' and kind = 'recommendation'
      and crop_cycle_id = '49000000-0000-0000-0000-0000000000c1' and jsonb_array_length(evidence_refs) = 1
      and status = 'open'
     from public.fie_recommendations where id = current_setting('test.rec1')::uuid),
  'provenance comes from the audit row');
select is((select kind from public.fie_recommendations where id = current_setting('test.rec2')::uuid), 'information',
  'a fallback answer is stored as information, never as a recommendation');

-- 9-10: reads are farm-scoped.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"49000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is((select count(*)::int from public.fie_recommendations), 0, 'another farmer sees none of this farm''s recommendations');
select throws_ok($$ select public.decide_fie_recommendation(current_setting('test.rec1')::uuid, 'accepted') $$,
  '42501', 'Farm access denied.', 'another farmer cannot decide');

-- 11-16: the farmer decides and records an outcome.
select set_config('request.jwt.claims', '{"sub":"49000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.fie_recommendations), 2, 'the farmer sees their two recommendations');
select throws_ok($$ select public.record_fie_recommendation_outcome(current_setting('test.rec1')::uuid, 'Pests went down', 'better') $$,
  '22023', null, 'no outcome before a decision');
select throws_ok($$ select public.decide_fie_recommendation(current_setting('test.rec1')::uuid, 'modified', '  ') $$,
  '22023', 'Say what you changed.', 'a modification needs a reason');
select is(public.decide_fie_recommendation(current_setting('test.rec1')::uuid, 'accepted', 'Will scout') ->> 'status', 'accepted',
  'the farmer accepts');
select ok(public.record_fie_recommendation_outcome(current_setting('test.rec1')::uuid, 'Damage stopped after scouting', 'better') is not null,
  'the farmer records what happened');
reset role;
select ok(
  exists (select 1 from public.fie_recommendation_decisions
           where recommendation_id = current_setting('test.rec1')::uuid and decision = 'accepted'
             and decided_by = '49000000-0000-0000-0000-000000000001' and via = 'decision')
  and exists (select 1 from public.ai_audit_feedback where trace_id = '49000000-0000-0000-0000-0000000000a1' and outcome = 'accepted'),
  'the decision is stored and answer feedback is kept in step');

-- 17-18: existing answer feedback decides the matching open recommendation.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"49000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select public.record_ai_feedback('49000000-0000-0000-0000-0000000000a2', 'rejected', 'Too general');
reset role;
select is((select status from public.fie_recommendations where id = current_setting('test.rec2')::uuid), 'rejected',
  'answer feedback rejects the open recommendation');
select ok(
  exists (select 1 from public.fie_recommendation_decisions
           where recommendation_id = current_setting('test.rec2')::uuid and via = 'answer_feedback' and reason = 'Too general'),
  'the feedback decision is recorded with its note');

-- 19-20: decisions are append-only; expired recommendations cannot be decided.
select throws_ok($$ delete from public.fie_recommendation_decisions $$, '42501', null, 'decisions cannot be deleted');
update public.fie_recommendations set status = 'open', expires_at = created_at + interval '1 microsecond'
 where id = current_setting('test.rec2')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"49000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok($$ select public.decide_fie_recommendation(current_setting('test.rec2')::uuid, 'accepted') $$,
  '22023', 'This recommendation has expired.', 'an expired recommendation cannot be decided');
reset role;

select * from finish();
rollback;
