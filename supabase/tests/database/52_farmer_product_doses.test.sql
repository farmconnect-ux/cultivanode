-- Farmer-supplied spray doses: stored per farmer and product, audited, never for a prohibited product.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) values
  ('52000000-0000-0000-0000-000000000001', '2348052000001', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated'),
  ('52000000-0000-0000-0000-000000000002', '2348052000002', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
on conflict (id) do nothing;
insert into public.profiles (id, phone, full_name, state, lga) values
  ('52000000-0000-0000-0000-000000000001', '2348052000001', 'Dose Farmer', 'Oyo', 'Ibadan'),
  ('52000000-0000-0000-0000-000000000002', '2348052000002', 'Other Farmer', 'Oyo', 'Ibadan')
on conflict (id) do nothing;

select ok(
  has_function_privilege('authenticated', 'public.set_farmer_product_dose(text,text,text,numeric,text,numeric,integer,integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.set_farmer_product_dose(text,text,text,numeric,text,numeric,integer,integer)', 'EXECUTE')
  and not has_table_privilege('authenticated', 'public.farmer_product_doses', 'INSERT')
  and not has_table_privilege('authenticated', 'public.farmer_product_dose_events', 'INSERT'),
  'farmers write doses only through the RPC');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"52000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select lives_ok($$ select public.set_farmer_product_dose('mancozeb-80wp', 'Dithane M-45', 'Mancozeb', 2.0, 'kg', 300, 7, 24) $$,
  'a farmer saves the dose from their label');
select is((select rate_per_ha from public.farmer_product_doses where product_key = 'mancozeb-80wp'), 2.0000::numeric(12,4),
  'the saved dose is read back');
select lives_ok($$ select public.set_farmer_product_dose('mancozeb-80wp', 'Dithane M-45', 'Mancozeb', 2.5, 'kg') $$,
  'the farmer changes the dose');
select is((select array_agg(action order by created_at, action) from public.farmer_product_dose_events where product_key = 'mancozeb-80wp'),
  array['changed', 'set'], 'set and change are both audited');
select throws_ok($$ select public.set_farmer_product_dose('custom:weedkiller', 'Gramoxone', null, 2, 'L') $$,
  '22023', null, 'a prohibited brand is refused even with the farmer''s dose');
select throws_ok($$ select public.set_farmer_product_dose('atrazine-500sc', 'Atrazine 500 SC', 'Atrazine', 3, 'L') $$,
  '22023', null, 'a prohibited ingredient is refused');
select throws_ok($$ select public.set_farmer_product_dose('mancozeb-80wp', 'Dithane M-45', 'Mancozeb', 0, 'kg') $$,
  '22023', null, 'a zero rate is refused');
select lives_ok($$ select public.record_farmer_product_dose_use('mancozeb-80wp', '{"area_ha":2}'::jsonb) $$,
  'using the saved dose is audited');

select set_config('request.jwt.claims', '{"sub":"52000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is((select count(*)::int from public.farmer_product_doses), 0, 'another farmer cannot see this farmer''s doses');

select set_config('request.jwt.claims', '{"sub":"52000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select public.clear_farmer_product_dose('mancozeb-80wp');
select is((select count(*)::int from public.farmer_product_doses), 0, 'the farmer clears the dose');
reset role;

select throws_ok($$ delete from public.farmer_product_dose_events $$, '42501', null, 'the dose audit cannot be deleted');

select * from finish();
rollback;
