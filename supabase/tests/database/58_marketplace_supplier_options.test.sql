-- Gap 1 pgTAP: sellers near a farm for one of its stock items (read-only, farm members only).
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) values
  ('58000000-0000-0000-0000-000000000001', '2348058000001', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated'),
  ('58000000-0000-0000-0000-000000000002', '2348058000002', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated'),
  ('58000000-0000-0000-0000-000000000003', '2348058000003', now(), '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
on conflict (id) do nothing;
insert into public.profiles (id, phone, full_name, state, lga) values
  ('58000000-0000-0000-0000-000000000001', '2348058000001', 'Supply Farmer', 'Oyo', 'Ibadan'),
  ('58000000-0000-0000-0000-000000000002', '2348058000002', 'Near Seller', 'Oyo', 'Ibadan'),
  ('58000000-0000-0000-0000-000000000003', '2348058000003', 'Other Person', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.farms (id, name, location, owner_id, zone, state, lga) values
  ('58000000-0000-0000-0000-0000000000f1', 'Supply Farm', extensions.st_geogfromtext('SRID=4326;POINT(3.9 7.3)'),
   '58000000-0000-0000-0000-000000000001', 'derived_savanna', 'Oyo', 'Ibadan')
on conflict (id) do nothing;
insert into public.marketplace_sellers (id, profile_id, business_name, seller_type, verification_status, rating_avg) values
  ('58000000-0000-0000-0000-0000000000a1', '58000000-0000-0000-0000-000000000002', 'Near Agro', 'agro_dealer', 'verified', 4.5)
on conflict (id) do nothing;
insert into public.marketplace_categories (id, slug, name) values
  ('58000000-0000-0000-0000-0000000000c1', 'gap1-test-inputs', 'Gap 1 Test Inputs')
on conflict (id) do nothing;
insert into public.marketplace_listings
  (id, seller_id, category_id, listing_type, title, unit, price_model, base_price_kobo, min_order_quantity, available_quantity, location, location_state, status)
values
  ('58000000-0000-0000-0000-0000000000b1', '58000000-0000-0000-0000-0000000000a1', '58000000-0000-0000-0000-0000000000c1',
   'input', 'Maize seed 10kg', 'bag', 'fixed', 1500000, 1, 30, extensions.st_geogfromtext('SRID=4326;POINT(3.95 7.35)'), 'Oyo', 'active'),
  ('58000000-0000-0000-0000-0000000000b2', '58000000-0000-0000-0000-0000000000a1', '58000000-0000-0000-0000-0000000000c1',
   'input', 'Maize seed far away', 'bag', 'fixed', 1000000, 1, 30, extensions.st_geogfromtext('SRID=4326;POINT(7.5 9.0)'), 'FCT', 'active'),
  ('58000000-0000-0000-0000-0000000000b3', '58000000-0000-0000-0000-0000000000a1', '58000000-0000-0000-0000-0000000000c1',
   'input', 'Maize seed paused', 'bag', 'fixed', 900000, 1, 30, extensions.st_geogfromtext('SRID=4326;POINT(3.91 7.31)'), 'Oyo', 'paused')
on conflict (id) do nothing;

select ok(
  has_function_privilege('authenticated', 'public.marketplace_supplier_options(uuid,text,numeric)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.marketplace_supplier_options(uuid,text,numeric)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.marketplace_supplier_options(uuid,text,numeric)', 'EXECUTE'),
  'only a signed-in person can ask');
select ok(
  (select p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres' and 'search_path=""' = any(p.proconfig) and p.provolatile = 's'
     from pg_proc p where p.oid = 'public.marketplace_supplier_options(uuid,text,numeric)'::regprocedure),
  'postgres-owned, stable SECURITY DEFINER with an empty search_path');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"58000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select is(
  (select array_agg(listing_id order by distance_km) from public.marketplace_supplier_options('58000000-0000-0000-0000-0000000000f1', 'maize seed', 100)),
  array['58000000-0000-0000-0000-0000000000b1'::uuid],
  'only active listings within the radius are returned');
select ok(
  (select seller_verified and seller_rating = 4.5 and distance_km between 1 and 20 and available_quantity = 30
     from public.marketplace_supplier_options('58000000-0000-0000-0000-0000000000f1', 'maize seed', 100)),
  'each option carries distance, rating, verification and stock');
select is(
  (select count(*)::int from public.marketplace_supplier_options('58000000-0000-0000-0000-0000000000f1', 'maize seed', 500)),
  2, 'a wider radius reaches the farther seller');
select is(
  (select count(*)::int from public.marketplace_supplier_options('58000000-0000-0000-0000-0000000000f1', 'Gramoxone', 100)),
  0, 'a prohibited product returns nothing');
select throws_ok(
  $$ select * from public.marketplace_supplier_options('58000000-0000-0000-0000-0000000000f1', 'x', 100) $$,
  '22023', null, 'an item name is required');

select set_config('request.jwt.claims', '{"sub":"58000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select throws_ok(
  $$ select * from public.marketplace_supplier_options('58000000-0000-0000-0000-0000000000f1', 'maize seed', 100) $$,
  '42501', null, 'someone outside the farm cannot ask');

reset role;
select is((select count(*)::int from public.marketplace_order_items oi
            join public.marketplace_listings l on l.id = oi.listing_id
           where l.seller_id = '58000000-0000-0000-0000-0000000000a1'),
  0, 'asking orders nothing');

select * from finish();
rollback;
