-- PR-10 pgTAP tests: quiet hours, the system audit per run, and five new monitors.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

insert into auth.users (id, phone, raw_user_meta_data) values
  ('51000000-0000-4000-8000-000000000001', '2348051000001', '{"full_name":"Farmer Ada"}'),
  ('51000000-0000-4000-8000-000000000002', '2348051000002', '{"full_name":"Farmer Other"}')
on conflict (id) do nothing;
insert into public.consents (profile_id, consent_type, granted, document_version, created_by) values
  ('51000000-0000-4000-8000-000000000001', 'ai_intelligence', true, 'test-51', '51000000-0000-4000-8000-000000000001');
insert into public.farms (id, owner_id, name, location, area_ha, zone, state, lga) values
  ('51000000-0000-4000-8000-000000000101', '51000000-0000-4000-8000-000000000001', 'Ada Farm 51',
   'SRID=4326;POINT(3.89 7.37)', 3.0, 'derived_savanna', 'Oyo', 'Ibadan'),
  ('51000000-0000-4000-8000-000000000102', '51000000-0000-4000-8000-000000000002', 'Other Farm 51',
   'SRID=4326;POINT(3.89 7.37)', 1.0, 'derived_savanna', 'Oyo', 'Ibadan');
insert into public.plots (id, farm_id, name, area_ha) values
  ('51000000-0000-4000-8000-000000000201', '51000000-0000-4000-8000-000000000101', 'Ada plot', 1.0),
  ('51000000-0000-4000-8000-000000000202', '51000000-0000-4000-8000-000000000102', 'Other plot', 1.0);

-- Harvest: one due in 2 days, one in 30 days, one already harvesting; the other farm has no consent.
insert into public.crop_cycles (id, farm_id, plot_id, crop_id, season, status, target_area_ha, planting_date, expected_harvest_date, target_yield_kg) values
  ('51000000-0000-4000-8000-000000000301', '51000000-0000-4000-8000-000000000101', '51000000-0000-4000-8000-000000000201',
   'maize', 'early_rainy', 'maintenance', 1.0, current_date - 100, current_date + 2, 3000),
  ('51000000-0000-4000-8000-000000000302', '51000000-0000-4000-8000-000000000101', '51000000-0000-4000-8000-000000000201',
   'cassava', 'early_rainy', 'maintenance', 1.0, current_date - 100, current_date + 30, 3000),
  ('51000000-0000-4000-8000-000000000303', '51000000-0000-4000-8000-000000000101', '51000000-0000-4000-8000-000000000201',
   'rice', 'early_rainy', 'harvesting', 1.0, current_date - 100, current_date + 1, 3000),
  ('51000000-0000-4000-8000-000000000304', '51000000-0000-4000-8000-000000000102', '51000000-0000-4000-8000-000000000202',
   'maize', 'early_rainy', 'maintenance', 1.0, current_date - 100, current_date + 2, 3000);

-- Budget: 95% used (warning), 120% used (urgent), 50% used (nothing).
insert into public.farm_budgets (id, farm_id, title, enterprise_type, fiscal_year, total_budget_kobo, status) values
  ('51000000-0000-4000-8000-000000000401', '51000000-0000-4000-8000-000000000101', 'Maize season', 'crop', 2026, 1000000, 'active'),
  ('51000000-0000-4000-8000-000000000402', '51000000-0000-4000-8000-000000000101', 'Poultry', 'livestock', 2026, 1000000, 'approved'),
  ('51000000-0000-4000-8000-000000000403', '51000000-0000-4000-8000-000000000101', 'Machinery', 'machinery', 2026, 1000000, 'active');
insert into public.farm_financial_transactions (farm_id, type, category, amount_kobo, description, budget_id, transaction_date) values
  ('51000000-0000-4000-8000-000000000101', 'expense', 'seeds', 950000, 'Seed and labour', '51000000-0000-4000-8000-000000000401', current_date - 3),
  ('51000000-0000-4000-8000-000000000101', 'expense', 'feed', 1200000, 'Feed bags', '51000000-0000-4000-8000-000000000402', current_date - 3),
  ('51000000-0000-4000-8000-000000000101', 'expense', 'repairs', 500000, 'Repairs', '51000000-0000-4000-8000-000000000403', current_date - 3);

-- Machinery: one past its service hours, one with a service in 3 days, one fine.
insert into public.farm_machinery_assets (id, farm_id, asset_code, name, category, engine_hours, next_service_hours) values
  ('51000000-0000-4000-8000-000000000501', '51000000-0000-4000-8000-000000000101', 'T51-1', 'Tractor A', 'tractor', 510, 500),
  ('51000000-0000-4000-8000-000000000502', '51000000-0000-4000-8000-000000000101', 'T51-2', 'Pump B', 'water_pump', 100, 400),
  ('51000000-0000-4000-8000-000000000503', '51000000-0000-4000-8000-000000000101', 'T51-3', 'Trailer C', 'trailer', 50, 400);
insert into public.farm_machinery_maintenance (farm_id, machinery_id, service_type, description, service_date, status) values
  ('51000000-0000-4000-8000-000000000101', '51000000-0000-4000-8000-000000000502', 'routine_service', 'Pump service', current_date + 3, 'scheduled');

-- Labour: one active worker (48 h) and 60 h of tasks due this week.
insert into public.farm_workers (farm_id, full_name, role, employment_type, daily_wage_kobo, status) values
  ('51000000-0000-4000-8000-000000000101', 'Worker One', 'field_worker', 'permanent', 300000, 'active'),
  ('51000000-0000-4000-8000-000000000101', 'Worker Two', 'field_worker', 'seasonal', 300000, 'on_leave');
insert into public.farm_operational_tasks (farm_id, title, category, start_date, due_date, status, estimated_duration_hours) values
  ('51000000-0000-4000-8000-000000000101', 'Weeding north', 'weeding', current_date, current_date + 2, 'planned', 40),
  ('51000000-0000-4000-8000-000000000101', 'Fence repair', 'other', current_date, current_date + 4, 'assigned', 20),
  ('51000000-0000-4000-8000-000000000101', 'Done job', 'other', current_date, current_date + 1, 'completed', 30);

-- Feed: 50 kg free, 140 kg used in 14 days (10 kg/day) -> 5 days left.
insert into public.farm_inventory (farm_id, item_name, category, quantity, unit, reorder_threshold) values
  ('51000000-0000-4000-8000-000000000101', 'Layer mash', 'feed', 50, 'kg', 0),
  ('51000000-0000-4000-8000-000000000101', 'Grower bags', 'feed', 20, 'bags', 0);
insert into public.farm_livestock_feedings (farm_id, feed_type, feeding_date, quantity_kg)
select '51000000-0000-4000-8000-000000000101', 'Layer mash', current_date - g, 10 from generate_series(0, 13) g;

-- 1-2: privileges and definer shape.
select ok(
  has_function_privilege('authenticated', 'public.set_alert_quiet_hours(boolean,integer,integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.set_alert_quiet_hours(boolean,integer,integer)', 'EXECUTE'),
  'only signed-in people set quiet hours');
select ok(
  not exists (
    select 1 from pg_proc p
     where p.oid in ('public.set_alert_quiet_hours(boolean,integer,integer)'::regprocedure,
                     'private.fie_release_held_alerts()'::regprocedure,
                     'private.fie_monitor_labour_shortfall(date,uuid)'::regprocedure)
       and not (p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres' and 'search_path=""' = any(p.proconfig))),
  'new functions are postgres-owned SECURITY DEFINER with an empty search_path');

-- 3: the farmer puts the current hour inside quiet hours.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"51000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.set_alert_quiet_hours(true, extract(hour from now() at time zone 'Africa/Lagos')::int,
                                    ((extract(hour from now() at time zone 'Africa/Lagos')::int) + 1) % 24);
reset role;
select ok(private.fie_in_quiet_hours('51000000-0000-4000-8000-000000000001'), 'the owner is in quiet hours now');

select set_config('test.trace', gen_random_uuid()::text, true);
select private.run_farm_monitors(current_setting('test.trace')::uuid, current_date);

-- 4-6: harvest window.
select is((select severity from public.fie_intelligence_events where monitor_key = 'harvest_window_approaching'
            and subject_id = '51000000-0000-4000-8000-000000000301'), 'warning', 'harvest in 2 days is a warning');
select is((select count(*)::int from public.fie_intelligence_events where monitor_key = 'harvest_window_approaching'
            and subject_id in ('51000000-0000-4000-8000-000000000302', '51000000-0000-4000-8000-000000000303',
                               '51000000-0000-4000-8000-000000000304')), 0,
  'no alert for a harvest 30 days away, a cycle already harvesting, or a farm without consent');
select is((select event_type from public.fie_intelligence_events where monitor_key = 'harvest_window_approaching' limit 1),
  'opportunity', 'harvest window is an opportunity');

-- 7-9: budget overrun.
select is((select severity from public.fie_intelligence_events where subject_id = '51000000-0000-4000-8000-000000000401'), 'warning', '95% used is a warning');
select is((select severity from public.fie_intelligence_events where subject_id = '51000000-0000-4000-8000-000000000402'), 'urgent', 'over budget is urgent');
select is((select count(*)::int from public.fie_intelligence_events where subject_id = '51000000-0000-4000-8000-000000000403'), 0, 'half used raises nothing');

-- 10-11: maintenance.
select is((select severity from public.fie_intelligence_events where subject_id = '51000000-0000-4000-8000-000000000501'), 'urgent', 'past service hours is urgent');
select is((select count(*)::int from public.fie_intelligence_events where monitor_key = 'machinery_maintenance_due'), 2,
  'the scheduled service is raised and the healthy machine is not');

-- 12-13: labour.
select is((select evidence ->> 'needed_hours' || '/' || (evidence ->> 'available_hours') from public.fie_intelligence_events
            where monitor_key = 'labour_shortfall'), '60/48', 'open task hours against one active worker');
select is((select data ->> 'note' from public.notifications where kind = 'farm_labour_shortfall'), null,
  'the non-urgent labour alert is held during quiet hours');

-- 14: feed.
select is((select (evidence ->> 'days_left')::int from public.fie_intelligence_events where monitor_key = 'livestock_feed_running_out'), 5,
  'feed recorded in kg lasts 5 days at 10 kg a day (bags are not counted)');

-- 15-17: quiet hours hold non-urgent alerts and send urgent ones.
select is((select count(*)::int from public.fie_intelligence_events
            where farm_id = '51000000-0000-4000-8000-000000000101' and severity <> 'urgent' and delivery_status <> 'held'), 0,
  'every non-urgent alert is held');
select ok((select bool_and(delivery_status = 'sent') from public.fie_intelligence_events
            where farm_id = '51000000-0000-4000-8000-000000000101' and severity = 'urgent'),
  'urgent alerts are sent at once');
select is((select count(*)::int from public.notifications where kind = 'farm_budget_overrun'), 1,
  'only the urgent budget alert reached the inbox');

-- 18-19: the system audit.
select ok((select bool_and(actor_kind = 'system' and run_date = current_date) from public.fie_monitor_run_audit
            where run_trace_id = current_setting('test.trace')::uuid), 'audit rows are system-actor rows for this run');
select is((select events_raised from public.fie_monitor_run_audit
            where run_trace_id = current_setting('test.trace')::uuid and monitor_key = 'budget_overrun'), 2,
  'the audit counts the events each monitor raised');

-- 20: quiet hours end, the held alerts are delivered.
update public.notification_preferences set quiet_hours_on = false where profile_id = '51000000-0000-4000-8000-000000000001';
select ok(private.fie_release_held_alerts() >= 5, 'held alerts are delivered when quiet hours end');
select is((select data ->> 'note' from public.notifications where kind = 'farm_labour_shortfall'), '60 h / 48 h',
  'the released labour alert carries its note');

-- 22: audit rows are append-only.
select throws_ok($$ delete from public.fie_monitor_run_audit $$, '42501', null, 'the audit cannot be deleted');

select * from finish();
rollback;
