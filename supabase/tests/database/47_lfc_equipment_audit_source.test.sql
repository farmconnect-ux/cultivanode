begin;

create extension if not exists pgtap with schema extensions;
select plan(4);

-- Audit PR-6a: the AI audit writer accepts farm_equipment_assets as a context source, and nothing
-- else about its allowlist or grants changed.

insert into auth.users (id, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role)
values ('47000000-0000-0000-0000-000000000001', '2348047000001', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
on conflict (id) do nothing;
insert into public.profiles (id, phone, full_name, state, lga)
values ('47000000-0000-0000-0000-000000000001', '2348047000001', 'Equipment Farmer', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.farms (id, name, location, owner_id, zone, state, lga)
values ('47000000-0000-0000-0000-0000000000f1', 'Equipment Farm', extensions.st_geogfromtext('SRID=4326;POINT(3.9 7.3)'),
        '47000000-0000-0000-0000-000000000001', 'derived_savanna', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.farm_equipment_assets (id, farm_id, equipment_name, category)
values ('47000000-0000-0000-0000-0000000000e1', '47000000-0000-0000-0000-0000000000f1', 'Knapsack sprayer', 'knapsack_sprayer');

select ok(
  has_function_privilege('service_role', 'public.write_ai_audit_event(uuid,uuid,uuid,text,text,text,text,jsonb,jsonb,uuid[],uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.write_ai_audit_event(uuid,uuid,uuid,text,text,text,text,jsonb,jsonb,uuid[],uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.write_ai_audit_event(uuid,uuid,uuid,text,text,text,text,jsonb,jsonb,uuid[],uuid)', 'EXECUTE'),
  'audit writer grants are unchanged'
);

set local role service_role;

select ok(
  public.write_ai_audit_event(
    '47000000-0000-0000-0000-000000000001', '47000000-0000-0000-0000-0000000000f1', '47000000-0000-0000-0000-0000000000a1',
    'rule-engine', 'rule-engine', 'assistant-v1', 'fallback',
    '{"status":"passed","rule_ids":[],"reason_codes":[],"blocked":false}'::jsonb,
    '[{"source":"farm_equipment_assets","record_id":"47000000-0000-0000-0000-0000000000e1","observed_at":"2026-11-29T06:00:00Z"}]'::jsonb,
    '{}'::uuid[], null
  ) is not null,
  'an audit row can cite farm_equipment_assets'
);

select ok(
  public.write_ai_audit_event(
    '47000000-0000-0000-0000-000000000001', '47000000-0000-0000-0000-0000000000f1', '47000000-0000-0000-0000-0000000000a2',
    'rule-engine', 'rule-engine', 'assistant-v1', 'fallback',
    '{"status":"passed","rule_ids":[],"reason_codes":[],"blocked":false}'::jsonb,
    '[{"source":"farm_livestock_groups","record_id":"x1"},{"source":"farm_workers","record_id":"x2"}]'::jsonb,
    '{}'::uuid[], null
  ) is not null,
  'sources added in Batch 03.4 are still accepted'
);

select throws_ok(
  $$select public.write_ai_audit_event(
    '47000000-0000-0000-0000-000000000001', '47000000-0000-0000-0000-0000000000f1', '47000000-0000-0000-0000-0000000000a3',
    'rule-engine', 'rule-engine', 'assistant-v1', 'fallback',
    '{"status":"passed","rule_ids":[],"reason_codes":[],"blocked":false}'::jsonb,
    '[{"source":"profiles","record_id":"x"}]'::jsonb,
    '{}'::uuid[], null
  )$$,
  '22023',
  'Unsupported context reference source.',
  'a source outside the allowlist is still rejected'
);
reset role;

select * from finish();
rollback;
