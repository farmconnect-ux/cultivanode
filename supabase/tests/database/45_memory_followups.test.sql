-- PR-4 (FIE audit 26 Nov): PR #23 memory follow-ups.
-- Delete redacts content, idempotency keys are per author, and farm memories may only cite marketplace
-- orders that are bound to that farm.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, phone)
values
  ('45000000-0000-4000-8000-000000000001', '2348045000001'),
  ('45000000-0000-4000-8000-000000000002', '2348045000002')
on conflict (id) do nothing;

insert into public.organizations (id, name, owner_id) values ('45000000-0000-4000-8000-0000000000a1', 'Ade Agro 45', '45000000-0000-4000-8000-000000000001');
-- User 2 manages the organisation's farms, so can edit farm 101 without owning it.
insert into public.org_members (organization_id, profile_id, member_role)
values ('45000000-0000-4000-8000-0000000000a1', '45000000-0000-4000-8000-000000000002', 'farm_manager');

insert into public.farms (id, owner_id, organization_id, name, zone, state, location)
values ('45000000-0000-4000-8000-000000000101', '45000000-0000-4000-8000-000000000001', '45000000-0000-4000-8000-0000000000a1',
        'Ade Farm 45', 'rainforest', 'Oyo', extensions.st_geogfromtext('POINT(3.947 7.3775)'))
on conflict (id) do nothing;

insert into public.consents (profile_id, consent_type, granted, document_version, created_at)
values
  ('45000000-0000-4000-8000-000000000001', 'ai_intelligence', true, 'v1.0', clock_timestamp()),
  ('45000000-0000-4000-8000-000000000002', 'ai_intelligence', true, 'v1.0', clock_timestamp());

insert into public.marketplace_orders (
  id, order_number, buyer_id, buyer_org_id, status, payment_mode, payment_status,
  items_subtotal_kobo, total_amount_kobo, delivery_address
)
values
  -- User 2's personal purchase: not bound to farm 101.
  ('45000000-0000-4000-8000-0000000000d1', 'ORD-45-001', '45000000-0000-4000-8000-000000000002', null,
   'placed', 'direct', 'pending', 1000, 1000, '{"state":"Oyo"}'::jsonb),
  -- User 2 buying for the organisation that runs farm 101: bound.
  ('45000000-0000-4000-8000-0000000000d2', 'ORD-45-002', '45000000-0000-4000-8000-000000000002', '45000000-0000-4000-8000-0000000000a1',
   'placed', 'direct', 'pending', 1000, 1000, '{"state":"Oyo"}'::jsonb),
  -- The farm owner's personal purchase: bound.
  ('45000000-0000-4000-8000-0000000000d3', 'ORD-45-003', '45000000-0000-4000-8000-000000000001', null,
   'placed', 'direct', 'pending', 1000, 1000, '{"state":"Oyo"}'::jsonb)
on conflict (id) do nothing;

-- 1. Idempotency is scoped to the author.
select ok(
  not exists (
    select 1 from pg_constraint c
     where c.conrelid = 'public.farm_memory_items'::regclass and c.contype = 'u'
       and c.conkey = array[(select attnum from pg_attribute
                              where attrelid = 'public.farm_memory_items'::regclass and attname = 'idempotency_key')]::smallint[]
  ),
  'there is no global unique constraint on idempotency_key any more'
);
select ok(
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'farm_memory_items_creator_idempotency_key_uidx'),
  'idempotency_key is unique per author'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '45000000-0000-4000-8000-000000000001', true);

create temporary table t45 (label text primary key, id uuid) on commit drop;
grant all on t45 to authenticated;

insert into t45
select 'owner_k1', (public.create_farm_memory_item(
  p_memory_scope => 'farm', p_farm_id => '45000000-0000-4000-8000-000000000101', p_category => 'semantic',
  p_memory_type => 'field_note', p_title => 'Owner note', p_structured_content => '{"note":"wet corner"}'::jsonb,
  p_source_kind => 'farmer_explicit', p_idempotency_key => 'k45',
  p_embedding => (array_fill(0.1::real, array[1536]))::extensions.vector, p_embedding_model => 'test-embed', p_embedding_version => 'v1'
)).id;

select is(
  (public.create_farm_memory_item(
    p_memory_scope => 'farm', p_farm_id => '45000000-0000-4000-8000-000000000101', p_category => 'semantic',
    p_memory_type => 'field_note', p_title => 'Owner note again', p_structured_content => '{}'::jsonb,
    p_source_kind => 'farmer_explicit', p_idempotency_key => 'k45')).id,
  (select id from t45 where label = 'owner_k1'),
  'the same author reusing a key gets the original memory back'
);

select set_config('request.jwt.claim.sub', '45000000-0000-4000-8000-000000000002', true);
insert into t45
select 'manager_k1', (public.create_farm_memory_item(
  p_memory_scope => 'farm', p_farm_id => '45000000-0000-4000-8000-000000000101', p_category => 'semantic',
  p_memory_type => 'field_note', p_title => 'Manager note', p_structured_content => '{}'::jsonb,
  p_source_kind => 'farmer_explicit', p_idempotency_key => 'k45')).id;

select isnt(
  (select id from t45 where label = 'manager_k1'),
  (select id from t45 where label = 'owner_k1'),
  'another author with the same key gets their own memory, not the first author''s'
);

-- 2. Marketplace order references on farm memories need a farm binding.
select throws_ok(
  $$
    select public.create_farm_memory_item(
      p_memory_scope => 'farm', p_farm_id => '45000000-0000-4000-8000-000000000101', p_category => 'episodic',
      p_memory_type => 'purchase', p_title => 'Personal order', p_structured_content => '{}'::jsonb,
      p_source_kind => 'farmer_explicit',
      p_source_refs => '[{"source":"marketplace_orders","record_id":"45000000-0000-4000-8000-0000000000d1"}]'::jsonb)
  $$,
  '42501', null,
  'a farm manager cannot pin their personal order onto a farm they do not own'
);

select lives_ok(
  $$
    select public.create_farm_memory_item(
      p_memory_scope => 'farm', p_farm_id => '45000000-0000-4000-8000-000000000101', p_category => 'episodic',
      p_memory_type => 'purchase', p_title => 'Org order', p_structured_content => '{}'::jsonb,
      p_source_kind => 'farmer_explicit',
      p_source_refs => '[{"source":"marketplace_orders","record_id":"45000000-0000-4000-8000-0000000000d2"}]'::jsonb)
  $$,
  'an order bought for the farm''s organisation can be cited on the farm''s memory'
);

select lives_ok(
  $$
    select public.create_farm_memory_item(
      p_memory_scope => 'profile', p_farm_id => null, p_category => 'preference',
      p_memory_type => 'supplier', p_title => 'Likes this seller', p_structured_content => '{}'::jsonb,
      p_source_kind => 'farmer_explicit',
      p_source_refs => '[{"source":"marketplace_orders","record_id":"45000000-0000-4000-8000-0000000000d1"}]'::jsonb)
  $$,
  'a personal order can still be cited on the buyer''s own profile memory'
);

select throws_ok(
  $$
    select public.create_farm_memory_item(
      p_memory_scope => 'farm', p_farm_id => '45000000-0000-4000-8000-000000000101', p_category => 'episodic',
      p_memory_type => 'purchase', p_title => 'Someone else''s order', p_structured_content => '{}'::jsonb,
      p_source_kind => 'farmer_explicit',
      p_source_refs => '[{"source":"marketplace_orders","record_id":"45000000-0000-4000-8000-0000000000d3"}]'::jsonb)
  $$,
  '42501', null,
  'nobody can cite another person''s order'
);

select set_config('request.jwt.claim.sub', '45000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$
    select public.create_farm_memory_item(
      p_memory_scope => 'farm', p_farm_id => '45000000-0000-4000-8000-000000000101', p_category => 'episodic',
      p_memory_type => 'purchase', p_title => 'Owner order', p_structured_content => '{}'::jsonb,
      p_source_kind => 'farmer_explicit',
      p_source_refs => '[{"source":"marketplace_orders","record_id":"45000000-0000-4000-8000-0000000000d3"}]'::jsonb)
  $$,
  'the farm owner can cite their own personal order on their farm'
);

-- 3. Delete redacts the content.
select lives_ok(
  $$ select public.transition_farm_memory_item((select id from t45 where label = 'owner_k1'), 'delete') $$,
  'the author can delete the memory'
);
reset role;

select is(
  (select row(lifecycle_status, title, structured_content)::text from public.farm_memory_items
    where id = (select id from t45 where label = 'owner_k1')),
  row('deleted', '[deleted]', '{}'::jsonb)::text,
  'a deleted memory keeps no title or content'
);
select ok(
  (select embedding is null and embedding_model is null and embedding_version is null and deleted_at is not null
     from public.farm_memory_items where id = (select id from t45 where label = 'owner_k1')),
  'a deleted memory keeps no embedding'
);

select * from finish();
rollback;
