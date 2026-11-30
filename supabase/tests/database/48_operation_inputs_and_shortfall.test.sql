-- Audit PR-6b pgTAP tests: inputs used on an operation are stock consumptions linked to it, and the
-- shortfall-before-operation monitor compares planned inputs with free stock.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

insert into auth.users (id, phone, raw_user_meta_data) values
  ('48000000-0000-4000-8000-000000000001', '2348048000001', '{"full_name":"Farmer Bisi"}'),
  ('48000000-0000-4000-8000-000000000002', '2348048000002', '{"full_name":"Farmer Other"}')
on conflict (id) do nothing;
insert into public.consents (profile_id, consent_type, granted, document_version, created_by)
values ('48000000-0000-4000-8000-000000000001', 'ai_intelligence', true, 'test-48', '48000000-0000-4000-8000-000000000001');

insert into public.farms (id, owner_id, name, location, area_ha, zone, state, lga) values
  ('48000000-0000-4000-8000-000000000101', '48000000-0000-4000-8000-000000000001', 'Bisi Farm 48',
   'SRID=4326;POINT(3.89 7.37)', 2.0, 'derived_savanna', 'Oyo', 'Ibadan'),
  ('48000000-0000-4000-8000-000000000102', '48000000-0000-4000-8000-000000000002', 'Other Farm 48',
   'SRID=4326;POINT(3.89 7.37)', 1.0, 'derived_savanna', 'Oyo', 'Ibadan');
insert into public.plots (id, farm_id, name, area_ha) values
  ('48000000-0000-4000-8000-000000000201', '48000000-0000-4000-8000-000000000101', 'Bisi plot', 1.0),
  ('48000000-0000-4000-8000-000000000202', '48000000-0000-4000-8000-000000000102', 'Other plot', 1.0);
insert into public.crop_cycles (id, farm_id, plot_id, crop_id, season, status, target_area_ha, planting_date, expected_harvest_date, target_yield_kg) values
  ('48000000-0000-4000-8000-000000000301', '48000000-0000-4000-8000-000000000101', '48000000-0000-4000-8000-000000000201',
   'maize', 'early_rainy', 'maintenance', 1.0, current_date - 30, current_date + 75, 3000),
  ('48000000-0000-4000-8000-000000000302', '48000000-0000-4000-8000-000000000102', '48000000-0000-4000-8000-000000000202',
   'maize', 'early_rainy', 'maintenance', 1.0, current_date - 30, current_date + 75, 3000);

insert into public.farm_inventory (id, farm_id, item_name, category, quantity, unit, reorder_threshold) values
  ('48000000-0000-4000-8000-000000000501', '48000000-0000-4000-8000-000000000101', 'Urea 50kg', 'fertiliser', 3, 'bags', 0),
  ('48000000-0000-4000-8000-000000000502', '48000000-0000-4000-8000-000000000101', 'NPK 15-15-15', 'fertiliser', 10, 'bags', 0),
  ('48000000-0000-4000-8000-000000000503', '48000000-0000-4000-8000-000000000101', 'Emamectin', 'chemical', 1, 'liters', 0),
  ('48000000-0000-4000-8000-000000000504', '48000000-0000-4000-8000-000000000102', 'Other urea', 'fertiliser', 5, 'bags', 0);

insert into public.crop_cycle_operations (id, crop_cycle_id, operation_type, name, stage, status, scheduled_date, required_inputs) values
  -- needs 4 bags urea, 3 in stock: shortfall.
  ('48000000-0000-4000-8000-000000000401', '48000000-0000-4000-8000-000000000301', 'fertiliser', 'Top-dress urea', 'Vegetative', 'pending', current_date + 2,
   '[{"name":"Urea 50kg","quantity":4,"unit":"bags","inventory_id":"48000000-0000-4000-8000-000000000501"}]'),
  -- needs 6 bags NPK, 10 in stock: no shortfall.
  ('48000000-0000-4000-8000-000000000402', '48000000-0000-4000-8000-000000000301', 'fertiliser', 'Basal NPK', 'Vegetative', 'pending', current_date + 3,
   '[{"name":"NPK 15-15-15","quantity":6,"unit":"bags","inventory_id":"48000000-0000-4000-8000-000000000502"}]'),
  -- needs 2 L Emamectin but in 10 days: outside the 7-day window.
  ('48000000-0000-4000-8000-000000000403', '48000000-0000-4000-8000-000000000301', 'pest_control', 'Later spray', 'Vegetative', 'pending', current_date + 10,
   '[{"name":"Emamectin","quantity":2,"unit":"liters","inventory_id":"48000000-0000-4000-8000-000000000503"}]'),
  -- names Emamectin with no stock link: not checked.
  ('48000000-0000-4000-8000-000000000404', '48000000-0000-4000-8000-000000000301', 'pest_control', 'Spray now', 'Vegetative', 'in_progress', current_date + 1,
   '[{"name":"Emamectin","quantity":5,"unit":"liters"}, "free text entry"]'),
  -- skipped operation.
  ('48000000-0000-4000-8000-000000000405', '48000000-0000-4000-8000-000000000301', 'weed_control', 'Skipped weeding', 'Vegetative', 'skipped', current_date + 1, '[]'),
  -- another farm's operation.
  ('48000000-0000-4000-8000-000000000406', '48000000-0000-4000-8000-000000000302', 'fertiliser', 'Other farm job', 'Vegetative', 'pending', current_date + 1, '[]');

-- 1-2: privileges and definer shape.
select ok(
  has_function_privilege('authenticated', 'public.record_operation_input(uuid,uuid,numeric,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.record_operation_input(uuid,uuid,numeric,text)', 'EXECUTE'),
  'record_operation_input is for signed-in users only'
);
select ok(
  (select p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres' and 'search_path=""' = any(p.proconfig)
     from pg_proc p where p.oid = 'public.record_operation_input(uuid,uuid,numeric,text)'::regprocedure),
  'record_operation_input is postgres-owned SECURITY DEFINER with an empty search_path'
);

-- 3-8: the farmer records what was used.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select ok(
  (public.record_operation_input('48000000-0000-4000-8000-000000000402', '48000000-0000-4000-8000-000000000502', 2, ' First half ') ->> 'new_quantity')::numeric = 8,
  'recording 2 bags used lowers NPK stock from 10 to 8'
);
reset role;
select ok(
  exists (select 1 from public.farm_inventory_transactions
           where operation_id = '48000000-0000-4000-8000-000000000402'
             and inventory_id = '48000000-0000-4000-8000-000000000502'
             and transaction_type = 'consumption' and quantity = 2
             and crop_cycle_id = '48000000-0000-4000-8000-000000000301'
             and recorded_by = '48000000-0000-4000-8000-000000000001'
             and notes = 'First half'),
  'the consumption is linked to the operation, its crop cycle and the farmer'
);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$ select public.record_operation_input('48000000-0000-4000-8000-000000000401', '48000000-0000-4000-8000-000000000501', 5) $$,
  '23514', null, 'cannot use more than the free stock'
);
select throws_ok(
  $$ select public.record_operation_input('48000000-0000-4000-8000-000000000405', '48000000-0000-4000-8000-000000000501', 1) $$,
  '22023', 'This operation was skipped or cancelled.', 'cannot record inputs on a skipped operation'
);
select throws_ok(
  $$ select public.record_operation_input('48000000-0000-4000-8000-000000000401', '48000000-0000-4000-8000-000000000504', 1) $$,
  'P0002', 'Stock item not found on this farm.', 'cannot take stock from another farm'
);
select throws_ok(
  $$ select public.record_operation_input('48000000-0000-4000-8000-000000000406', '48000000-0000-4000-8000-000000000504', 1) $$,
  '42501', 'You cannot record inputs on this farm.', 'cannot record on another farmer''s operation'
);

-- 9-10: the guard stops a direct write linking a foreign or non-consumption movement.
select throws_ok(
  $$ insert into public.farm_inventory_transactions (farm_id, inventory_id, transaction_type, quantity, operation_id)
     values ('48000000-0000-4000-8000-000000000101', '48000000-0000-4000-8000-000000000501', 'consumption', 1,
             '48000000-0000-4000-8000-000000000406') $$,
  '23514', 'That operation is not on this farm.', 'a direct insert cannot link another farm''s operation'
);
select throws_ok(
  $$ insert into public.farm_inventory_transactions (farm_id, inventory_id, transaction_type, quantity, operation_id)
     values ('48000000-0000-4000-8000-000000000101', '48000000-0000-4000-8000-000000000501', 'purchase', 1,
             '48000000-0000-4000-8000-000000000401') $$,
  '23514', null, 'only a consumption can be linked to an operation'
);
reset role;

-- 11-16: the shortfall monitor.
-- PR-10 added quiet hours (default 21:00-06:00 Lagos). These tests check alert delivery, so they run
-- with quiet hours off and pass at any time of day.
insert into public.notification_preferences (profile_id, quiet_hours_on)
select id, false from public.profiles on conflict (profile_id) do update set quiet_hours_on = false;
select private.run_farm_monitors(gen_random_uuid(), current_date);

select is(
  (select count(*)::int from public.fie_intelligence_events
    where monitor_key = 'inventory_shortfall_before_operation' and subject_id = '48000000-0000-4000-8000-000000000501'),
  1, 'urea planned above free stock raises a shortfall');
select is(
  (select evidence ->> 'needed' || '/' || (evidence ->> 'free') from public.fie_intelligence_events
    where monitor_key = 'inventory_shortfall_before_operation' and subject_id = '48000000-0000-4000-8000-000000000501'),
  '4/3', 'the event records what is needed and what is free');
select is(
  (select count(*)::int from public.fie_intelligence_events
    where monitor_key = 'inventory_shortfall_before_operation' and subject_id = '48000000-0000-4000-8000-000000000502'),
  0, 'NPK has enough free stock (4 still needed after 2 used, 8 free)');
select is(
  (select count(*)::int from public.fie_intelligence_events
    where monitor_key = 'inventory_shortfall_before_operation' and subject_id = '48000000-0000-4000-8000-000000000503'),
  0, 'a plan 10 days away and a plan with no stock link are not checked');
select is(
  (select data ->> 'note' from public.notifications
    where kind = 'farm_stock_shortfall' and data ->> 'title' = 'Urea 50kg'),
  '4 bags / 3 bags', 'the farmer alert says needed and free amounts');

select private.run_farm_monitors(gen_random_uuid(), current_date);
select is(
  (select count(*)::int from public.fie_intelligence_events where monitor_key = 'inventory_shortfall_before_operation'),
  1, 'a second run inside the cooldown raises nothing new');

-- 17: after a full use on the urea job, nothing is still needed beyond stock... use 3, need 1 more, free 0.
update public.crop_cycle_operations set required_inputs =
  '[{"name":"Urea 50kg","quantity":3,"unit":"bags","inventory_id":"48000000-0000-4000-8000-000000000501"}]'
 where id = '48000000-0000-4000-8000-000000000401';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.record_operation_input('48000000-0000-4000-8000-000000000401', '48000000-0000-4000-8000-000000000501', 3);
reset role;
delete from public.fie_intelligence_events where monitor_key = 'inventory_shortfall_before_operation';
select private.run_farm_monitors(gen_random_uuid(), current_date);
select is(
  (select count(*)::int from public.fie_intelligence_events where monitor_key = 'inventory_shortfall_before_operation'),
  0, 'once the planned amount is recorded as used, there is no shortfall even with stock at zero');

select * from finish();
rollback;
