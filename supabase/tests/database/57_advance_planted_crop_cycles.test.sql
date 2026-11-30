-- Planned crop cycles move to 'planting' once their planting date arrives, so the farm assistant
-- and the Live Farm Context can see them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, phone, raw_user_meta_data) values
  ('57000000-0000-4000-8000-000000000001', '2348057000001', '{"full_name":"Farmer Planner"}')
on conflict (id) do nothing;
insert into public.farms (id, owner_id, name, location, area_ha, zone, state, lga) values
  ('57000000-0000-4000-8000-000000000101', '57000000-0000-4000-8000-000000000001', 'Planner Farm 57',
   'SRID=4326;POINT(3.89 7.37)', 2.0, 'derived_savanna', 'Oyo', 'Ibadan');

-- 301: planned, planting day passed. 302: planned, planting day is today (Lagos).
-- 303: planned for next week. 304: planned with a farmer-written stage. 305: completed.
insert into public.crop_cycles (id, farm_id, crop_id, season, status, current_stage, target_area_ha, planting_date, expected_harvest_date) values
  ('57000000-0000-4000-8000-000000000301', '57000000-0000-4000-8000-000000000101', 'maize', 's', 'planning', 'Planning', 1.0,
   (now() at time zone 'Africa/Lagos')::date - 7, (now() at time zone 'Africa/Lagos')::date + 90),
  ('57000000-0000-4000-8000-000000000302', '57000000-0000-4000-8000-000000000101', 'cassava', 's', 'planning', 'planning', 1.0,
   (now() at time zone 'Africa/Lagos')::date, (now() at time zone 'Africa/Lagos')::date + 300),
  ('57000000-0000-4000-8000-000000000303', '57000000-0000-4000-8000-000000000101', 'tomato', 's', 'planning', 'Planning', 1.0,
   (now() at time zone 'Africa/Lagos')::date + 7, (now() at time zone 'Africa/Lagos')::date + 100),
  ('57000000-0000-4000-8000-000000000304', '57000000-0000-4000-8000-000000000101', 'pepper', 's', 'planning', 'Nursery', 1.0,
   (now() at time zone 'Africa/Lagos')::date - 1, (now() at time zone 'Africa/Lagos')::date + 100),
  ('57000000-0000-4000-8000-000000000305', '57000000-0000-4000-8000-000000000101', 'okra', 's', 'completed', 'Harvest', 1.0,
   (now() at time zone 'Africa/Lagos')::date - 120, (now() at time zone 'Africa/Lagos')::date - 10);

select is(
  (private.run_scheduled_task('advance_planted_crop_cycles') ->> 'status'),
  'completed',
  'the scheduler runs the advance_planted_crop_cycles task'
);
select is((select status from public.crop_cycles where id = '57000000-0000-4000-8000-000000000301'), 'planting', 'past planting date moves to planting');
select is((select current_stage from public.crop_cycles where id = '57000000-0000-4000-8000-000000000301'), 'Planting', 'the default Planning stage becomes Planting');
select is((select status || '/' || current_stage from public.crop_cycles where id = '57000000-0000-4000-8000-000000000302'), 'planting/Planting', 'planting date of today moves to planting');
select is((select status from public.crop_cycles where id = '57000000-0000-4000-8000-000000000303'), 'planning', 'a future planting date stays planning');
select is((select current_stage from public.crop_cycles where id = '57000000-0000-4000-8000-000000000304'), 'Nursery', 'a stage the farmer wrote is kept');
select is((select status from public.crop_cycles where id = '57000000-0000-4000-8000-000000000305'), 'completed', 'completed cycles are untouched');
select is(private.advance_planted_crop_cycles(), 0, 'running again changes nothing');
select ok(
  not has_function_privilege('authenticated', 'private.advance_planted_crop_cycles()', 'execute'),
  'signed-in users cannot call the function directly'
);

select * from finish();
rollback;
