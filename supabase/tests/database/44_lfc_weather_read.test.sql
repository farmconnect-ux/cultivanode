-- PR-2: the assistant reads farm weather through farm_weather_for_context, never weather_cache directly.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, phone, raw_user_meta_data) values
  ('44000000-0000-4000-8000-000000000001', '2348044000001', '{"full_name":"Farmer Ade"}'),
  ('44000000-0000-4000-8000-000000000002', '2348044000002', '{"full_name":"Stranger Bisi"}'),
  ('44000000-0000-4000-8000-000000000003', '2348044000003', '{"full_name":"Suspended Chidi"}')
on conflict (id) do nothing;

insert into public.farms (id, owner_id, name, location, area_ha, zone, state, lga) values
  ('44000000-0000-4000-8000-000000000101', '44000000-0000-4000-8000-000000000001', 'Ade Farm 44',
   'SRID=4326;POINT(3.95 7.38)', 2.0, 'derived_savanna', 'Oyo', 'Ibadan'),
  ('44000000-0000-4000-8000-000000000103', '44000000-0000-4000-8000-000000000003', 'Chidi Farm 44',
   'SRID=4326;POINT(3.95 7.38)', 1.0, 'derived_savanna', 'Oyo', 'Ibadan');
update public.profiles set suspended_at = now() where id = '44000000-0000-4000-8000-000000000003';

insert into public.weather_cache (provider, payload, fetched_at)
values ('weatherapi', '[{"place":{"state":"Oyo","town":"Ibadan","lat":7.38,"lon":3.95},"now":{"tempC":31}}]'::jsonb, now() - interval '1 hour')
on conflict (provider) do update set payload = excluded.payload, fetched_at = excluded.fetched_at;

-- The table stays closed to clients.
select ok(not has_table_privilege('authenticated', 'public.weather_cache', 'select'), 'signed-in people still cannot read weather_cache directly');
select ok(not has_function_privilege('anon', 'public.farm_weather_for_context(uuid)', 'execute'), 'visitors cannot call the weather RPC');
select ok(has_function_privilege('authenticated', 'public.farm_weather_for_context(uuid)', 'execute'), 'signed-in people can call the weather RPC');
select is((select prosecdef from pg_proc where oid = 'public.farm_weather_for_context(uuid)'::regprocedure), true, 'the RPC is security definer');
select is((select proconfig from pg_proc where oid = 'public.farm_weather_for_context(uuid)'::regprocedure), array['search_path=""'], 'the RPC pins an empty search_path');

set local role authenticated;
-- Owner: gets the cached forecast for their farm.
select set_config('request.jwt.claims', '{"sub":"44000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.farm_weather_for_context('44000000-0000-4000-8000-000000000101') where provider = 'weatherapi'), 1,
  'the farm owner gets the cached forecast');
select is((select payload -> 0 -> 'now' ->> 'tempC' from public.farm_weather_for_context('44000000-0000-4000-8000-000000000101') where provider = 'weatherapi'), '31',
  'the payload comes back unchanged for server-side location matching');

-- Stranger: denied for someone else's farm, and for a farm that does not exist (same error, no probing).
select set_config('request.jwt.claims', '{"sub":"44000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$ select * from public.farm_weather_for_context('44000000-0000-4000-8000-000000000101') $$, '42501', null,
  'a stranger cannot read weather for someone else''s farm');
select throws_ok($$ select * from public.farm_weather_for_context('44000000-0000-4000-8000-0000000009ff') $$, '42501', null,
  'an unknown farm gives the same denial');

-- Suspended owner: denied even for their own farm.
select set_config('request.jwt.claims', '{"sub":"44000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$ select * from public.farm_weather_for_context('44000000-0000-4000-8000-000000000103') $$, '42501', null,
  'a suspended account cannot read farm weather');
reset role;

select * from finish();
rollback;
