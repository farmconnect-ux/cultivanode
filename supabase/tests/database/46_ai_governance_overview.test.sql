begin;

create extension if not exists pgtap with schema extensions;
select plan(16);

-- 1-3: privileges
select ok(
  has_function_privilege('service_role', 'public.resolve_ai_prompt_version_id(text,text,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.resolve_ai_prompt_version_id(text,text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.resolve_ai_prompt_version_id(text,text,text)', 'EXECUTE'),
  'prompt version resolver is service_role-only'
);

select ok(
  has_function_privilege('authenticated', 'public.admin_ai_governance_overview(integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_ai_governance_overview(integer)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.admin_ai_governance_overview(integer)', 'EXECUTE'),
  'governance overview is authenticated-only (checks staff permission itself)'
);

select ok(
  not exists (
    select 1 from pg_proc p
     where p.oid in ('public.resolve_ai_prompt_version_id(text,text,text)'::regprocedure,
                     'public.admin_ai_governance_overview(integer)'::regprocedure)
       and not (p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres' and 'search_path=""' = any(p.proconfig))
  ),
  'both functions are postgres-owned SECURITY DEFINER with an empty search_path'
);

-- Fixtures: a super admin, a farmer with a farm, and a staff member without AI or audit permission.
insert into auth.users (id, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role)
values
  ('46000000-0000-0000-0000-000000000001', '2348046000001', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated'),
  ('46000000-0000-0000-0000-000000000002', '2348046000002', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
on conflict (id) do nothing;

insert into public.profiles (id, phone, full_name, state, lga)
values
  ('46000000-0000-0000-0000-000000000001', '2348046000001', 'Governance Admin', 'Oyo', 'Ibadan'),
  ('46000000-0000-0000-0000-000000000002', '2348046000002', 'Governance Farmer', 'Oyo', 'Ibadan')
on conflict (id) do nothing;

insert into public.admin_roles (profile_id, admin_role)
values ('46000000-0000-0000-0000-000000000001', 'super_admin')
on conflict do nothing;

insert into public.farms (id, name, location, owner_id, zone, state, lga)
values (
  '46000000-0000-0000-0000-0000000000f1', 'Governance Farm',
  extensions.st_geogfromtext('SRID=4326;POINT(3.9 7.3)'),
  '46000000-0000-0000-0000-000000000002', 'derived_savanna', 'Oyo', 'Ibadan'
) on conflict (id) do nothing;

-- 4: the super admin registers a prompt version through the existing governed RPC.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"46000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select ok(
  (public.create_ai_prompt_version('assistant', 'assistant-v1', 'Governance test prompt text', '{}'::jsonb) ->> 'id') ~ '^[0-9a-f-]{36}$',
  'super admin registers the assistant prompt version'
);
reset role;

-- 5-7: the resolver matches key, version and exact content hash only.
set local role service_role;
select ok(
  public.resolve_ai_prompt_version_id('assistant', 'assistant-v1',
    encode(extensions.digest('Governance test prompt text', 'sha256'), 'hex')) is not null,
  'resolver returns the id when key, version and content hash match'
);
select is(
  public.resolve_ai_prompt_version_id('assistant', 'assistant-v1',
    encode(extensions.digest('Edited prompt text', 'sha256'), 'hex')),
  null::uuid,
  'resolver returns null when the running text differs from the registered text'
);
select is(
  public.resolve_ai_prompt_version_id('assistant', 'assistant-v2',
    encode(extensions.digest('Governance test prompt text', 'sha256'), 'hex')),
  null::uuid,
  'resolver returns null for a version that is not registered'
);

-- 8: an audit row links to the resolved version.
select ok(
  public.write_ai_audit_event(
    '46000000-0000-0000-0000-000000000002',
    '46000000-0000-0000-0000-0000000000f1',
    '46000000-0000-0000-0000-0000000000a1',
    'gemini', 'gemini-test', 'assistant-v1', 'completed',
    '{"status":"passed","rule_ids":[],"reason_codes":[],"blocked":false}'::jsonb,
    '[]'::jsonb,
    '{}'::uuid[],
    public.resolve_ai_prompt_version_id('assistant', 'assistant-v1',
      encode(extensions.digest('Governance test prompt text', 'sha256'), 'hex'))
  ) is not null,
  'audit event is written with the resolved prompt_version_id'
);
reset role;

-- 9: the farmer leaves feedback on that answer.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"46000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select ok(
  public.record_ai_feedback('46000000-0000-0000-0000-0000000000a1', 'rejected', 'Answer ignored my soil test') is not null,
  'farmer records feedback'
);

-- 10: a farmer cannot open the staff overview.
select throws_ok(
  $$select public.admin_ai_governance_overview(30)$$,
  '42501',
  'AI governance permission required.',
  'a farmer without ai.manage or audit.read cannot read the overview'
);

-- 11-15: the super admin sees outcomes, feedback and prompt versions.
select set_config('request.jwt.claims', '{"sub":"46000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select set_config('test.overview', public.admin_ai_governance_overview(30)::text, true);

select ok(
  exists (
    select 1 from jsonb_array_elements(current_setting('test.overview')::jsonb -> 'outcomes') o
     where o ->> 'provider' = 'gemini' and o ->> 'execution_outcome' = 'completed'
       and o ->> 'prompt_version' = 'assistant-v1' and (o ->> 'linked')::boolean
       and (o ->> 'events')::int >= 1
  ),
  'overview counts the completed Gemini answer as linked to a registered prompt'
);
select ok(
  (current_setting('test.overview')::jsonb #>> '{feedback,rejected}')::int >= 1,
  'overview counts rejected feedback'
);
select ok(
  exists (
    select 1 from jsonb_array_elements(current_setting('test.overview')::jsonb -> 'recent_feedback') r
     where r ->> 'note' = 'Answer ignored my soil test' and r ->> 'execution_outcome' = 'completed'
  ),
  'overview lists the feedback note with the outcome it was about'
);
select ok(
  exists (
    select 1 from jsonb_array_elements(current_setting('test.overview')::jsonb -> 'prompt_versions') p
     where p ->> 'prompt_key' = 'assistant' and p ->> 'version' = 'assistant-v1'
       and not (p ->> 'validated')::boolean and not (p ->> 'active')::boolean
  ),
  'overview lists the registered prompt version with its validation and activation state'
);
select ok(
  position('actor_subject_id' in current_setting('test.overview')) = 0
  and position('46000000-0000-0000-0000-0000000000f1' in current_setting('test.overview')) = 0
  and position('46000000-0000-0000-0000-000000000002' in current_setting('test.overview')) = 0,
  'overview exposes no actor id, farm id or profile id'
);

-- 16: window is bounded.
select throws_ok(
  $$select public.admin_ai_governance_overview(0)$$,
  '22023',
  'Choose a window between 1 and 365 days.',
  'overview rejects a window outside 1 to 365 days'
);
reset role;

select * from finish();
rollback;
