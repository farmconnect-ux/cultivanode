-- PR-13 pgTAP: token and cost metering.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

insert into auth.users (id, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) values
  ('55000000-0000-0000-0000-000000000001', '2348055000001', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated'),
  ('55000000-0000-0000-0000-000000000002', '2348055000002', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
on conflict (id) do nothing;
insert into public.profiles (id, phone, full_name, state, lga) values
  ('55000000-0000-0000-0000-000000000001', '2348055000001', 'Metering Admin', 'Oyo', 'Ibadan'),
  ('55000000-0000-0000-0000-000000000002', '2348055000002', 'Metering Farmer', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.admin_roles (profile_id, admin_role) values ('55000000-0000-0000-0000-000000000001', 'super_admin')
on conflict do nothing;

-- 1-3: grants and definer shape.
select ok(
  has_function_privilege('service_role', 'public.record_ai_usage(uuid,text,text,text,integer,integer,integer)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.record_ai_usage(uuid,text,text,text,integer,integer,integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.record_ai_usage(uuid,text,text,text,integer,integer,integer)', 'EXECUTE'),
  'only the server records usage');
select ok(
  has_function_privilege('authenticated', 'public.admin_ai_usage_summary(integer)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_set_ai_model_price(text,text,numeric,numeric)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_ai_usage_summary(integer)', 'EXECUTE')
  and not has_table_privilege('authenticated', 'public.ai_usage_events', 'SELECT')
  and not has_table_privilege('authenticated', 'public.ai_model_prices', 'INSERT'),
  'staff read usage only through the summary; no direct table access');
select ok(
  not exists (
    select 1 from pg_proc p
     where p.oid in ('public.record_ai_usage(uuid,text,text,text,integer,integer,integer)'::regprocedure,
                     'public.admin_set_ai_model_price(text,text,numeric,numeric)'::regprocedure,
                     'public.admin_ai_usage_summary(integer)'::regprocedure)
       and not (p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres' and 'search_path=""' = any(p.proconfig))),
  'functions are postgres-owned SECURITY DEFINER with an empty search_path');

-- 4-6: the server records usage, idempotently.
set local role service_role;
select set_config('test.u1', public.record_ai_usage('55000000-0000-0000-0000-0000000000a1', 'assistant', 'gemini', 'gemini-test', 1200, 300, 1)::text, true);
select is(public.record_ai_usage('55000000-0000-0000-0000-0000000000a1', 'assistant', 'gemini', 'gemini-test', 9999, 9999, 1),
  current_setting('test.u1')::uuid, 'recording the same trace twice keeps the first row');
select public.record_ai_usage('55000000-0000-0000-0000-0000000000a2', 'assistant', 'rule-engine', '', 0, 0, 2);
select throws_ok($$ select public.record_ai_usage('55000000-0000-0000-0000-0000000000a3', 'assistant', 'mystery', 'x', 1, 1) $$,
  '23514', null, 'an unknown provider is refused');
reset role;
select is((select input_tokens from public.ai_usage_events where trace_id = '55000000-0000-0000-0000-0000000000a1'), 1200,
  'the first token count stands');

-- 7-8: a farmer cannot read the summary or set prices.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select throws_ok($$ select public.admin_ai_usage_summary(30) $$, '42501', null, 'a farmer cannot read usage');
select throws_ok($$ select public.admin_set_ai_model_price('gemini', 'gemini-test', 1, 2) $$, '42501', null, 'a farmer cannot set prices');

-- 9-12: staff see tokens, and cost only once a price is entered.
select set_config('request.jwt.claims', '{"sub":"55000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((public.admin_ai_usage_summary(30) -> 'totals' ->> 'cost_usd'), null, 'no cost is shown before a price is entered');
select is((public.admin_ai_usage_summary(30) -> 'totals' ->> 'unpriced_runs')::int, 1, 'the unpriced model run is counted');
reset role;
-- A price that took effect before the run (entered directly so its effective date can be set).
insert into public.ai_model_prices (provider, model_id, input_usd_per_million, output_usd_per_million, effective_from)
values ('gemini', 'gemini-test', 1.0, 4.0, now() - interval '1 day');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((public.admin_ai_usage_summary(30) -> 'totals' ->> 'cost_usd')::numeric, 0.0024::numeric,
  'cost uses the price in force when the run happened');
select lives_ok($$ select public.admin_set_ai_model_price('gemini', 'gemini-test', 2, 8) $$, 'a super admin enters a new price');
reset role;

-- 13: append-only.
select throws_ok($$ delete from public.ai_usage_events $$, '42501', null, 'usage rows cannot be deleted');

select * from finish();
rollback;
