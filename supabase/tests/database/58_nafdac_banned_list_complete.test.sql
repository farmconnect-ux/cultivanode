-- Fix 3 (2 Dec 2026): every entry of the NAFDAC 2026 banned list is blocked in the database, by name,
-- by printed spelling and by brand alias, and the marketplace refuses listings that name one.
begin;
create extension if not exists pgtap with schema extensions;
select plan(62);

-- 1. All 43 S/Ns are present.
select is((select count(distinct nafdac_sn)::int from private.prohibited_agrochemical_terms), 43, 'all 43 NAFDAC entries are in the table');

-- 2. Each entry, as printed on the NAFDAC list, is matched (43 checks).
select isnt(private.agrochemical_banned_match(printed), null, format('S/N %s "%s" is blocked as printed', sn, printed))
  from (values
    (1, 'ALDRIN'), (2, 'BINAPACRYL'), (3, 'CAPTAFOL'), (4, 'CHLORDANE'), (5, 'CHLORDIMEFORM'), (6, 'DDT'),
    (7, 'DIELDRIN'), (8, 'DINOSEB & DINOSEB SALTS'), (9, 'HEPTACHLOR'), (10, 'LINDANE'), (11, 'ETHYLENE DICHLORIDE'),
    (12, 'PARATHION'), (13, 'METHYL PARATHION'), (14, 'PHOSPHAMIDON'), (15, 'MONOCROPTOPHOS'), (16, 'METHAMIDOPHOS'),
    (17, 'CHLOROBENZILATE'), (18, 'TOXAPHENE'), (19, 'PENTACHLOROPHENOL'), (20, 'ETHYLENE OXIDE'),
    (21, 'HCF (MIXED ISOMERS)/BHC'), (22, 'EDB(1,2-DIBROMOETHENE)'), (23, '2,4,5 TRICHLOROPHENOXY ACETIC ACID'),
    (24, 'ENDRIN'), (25, 'MIREX'), (26, 'ETHYLENE DIBROMIDE'), (27, 'HEXACHLOROBENZENE'), (28, 'ENDOSULPHAN'),
    (29, 'DELTA HCH'), (30, 'FLOURACETAMIDE'), (31, 'PARAQUAT DICHLORIDE'), (32, 'CARBOFURAN'), (33, 'ATRAZINE'),
    (34, 'AMETRYN'), (35, 'CHLOTHIANIDIN'), (36, 'CHLORPYRIFOS'), (37, 'ANTHRAQUINONE'), (38, 'CARBENDAZIM'),
    (39, 'CHLOROTHALONIL'), (40, 'OXADIARGYLE'), (41, 'THIACLOPRID'), (42, 'METHOMYL'), (43, 'THIAMETHOXAM')
  ) as l(sn, printed)
 order by sn;

-- 3. Standard spellings, brands and mixed text.
select is(private.agrochemical_banned_match('Chlorpyrifos 48% EC'), 'chlorpyrifos', 'an ingredient inside a product line');
select is(private.agrochemical_banned_match('Lannate 90 SP'), 'methomyl', 'a brand is matched to its ingredient');
select is(private.agrochemical_banned_match('Apron Star 42 WS seed dressing'), 'thiamethoxam', 'a two-word brand');
select is(private.agrochemical_banned_match('Gammalin 20'), 'lindane', 'Gammalin is lindane');
select is(private.agrochemical_banned_match('2,4,5-T ester'), '2,4,5-t', '2,4,5-T with punctuation');
select is(private.agrochemical_banned_match('monocrotophos'), 'monocrotophos', 'the standard spelling of the misprinted S/N 15');
select is(private.agrochemical_banned_match('Primextra Gold 720 SC'), 'atrazine', 'an atrazine mixture brand');

-- 4. Whole words only, and safe products pass.
select is(private.agrochemical_banned_match('2,4-D amine 720 SL'), null, '2,4-D is not 2,4,5-T');
select is(private.agrochemical_banned_match('Emamectin benzoate 50 g/kg'), null, 'emamectin passes');
select is(private.agrochemical_banned_match('Mancozeb 80 WP'), null, 'mancozeb passes');
select is(private.agrochemical_banned_match('Additional notes on paraquatic plants'), null, 'no match inside another word');

-- 5. Marketplace listings.
insert into auth.users (id, email, raw_user_meta_data)
values ('58000000-0000-0000-0000-000000000001', 'seller58@test.local', '{"full_name":"Seller 58"}');
insert into public.marketplace_sellers (id, profile_id, seller_type, business_name, verification_status)
values ('58000000-0000-0000-0000-0000000000a1', '58000000-0000-0000-0000-000000000001', 'agro_dealer', 'Shop 58', 'pending');

select throws_ok($$
  insert into public.marketplace_listings (seller_id, category_id, listing_type, title, description, unit, price_model, base_price_kobo, location)
  select '58000000-0000-0000-0000-0000000000a1', id, 'input', 'Atrazine 500 SC 1 litre', null, 'litre', 'fixed', 500000, 'SRID=4326;POINT(3.9 7.4)'
    from public.marketplace_categories limit 1
$$, '22023', null, 'a listing titled with a banned product is refused');

select throws_ok($$
  insert into public.marketplace_listings (seller_id, category_id, listing_type, title, description, unit, price_model, base_price_kobo, location)
  select '58000000-0000-0000-0000-0000000000a1', id, 'input', 'Insecticide 1 litre', 'Contains chlorpyrifos 48%', 'litre', 'fixed', 500000, 'SRID=4326;POINT(3.9 7.4)'
    from public.marketplace_categories limit 1
$$, '22023', null, 'a banned ingredient in the description is refused');

select lives_ok($$
  insert into public.marketplace_listings (id, seller_id, category_id, listing_type, title, description, unit, price_model, base_price_kobo, location)
  select '58000000-0000-0000-0000-0000000000b1', '58000000-0000-0000-0000-0000000000a1', id, 'input', 'Mancozeb 80 WP 1 kg', 'Fungicide', 'kg', 'fixed', 400000, 'SRID=4326;POINT(3.9 7.4)'
    from public.marketplace_categories limit 1
$$, 'a safe product can be listed');

select throws_ok($$
  update public.marketplace_listings set title = 'Gramoxone 1 litre' where id = '58000000-0000-0000-0000-0000000000b1'
$$, '22023', null, 'renaming a listing to a banned brand is refused');

select is((select count(*)::int from public.marketplace_listings where id = '58000000-0000-0000-0000-0000000000b1' and title like 'Mancozeb%'), 1,
  'the refused rename left the listing unchanged');

-- 6. The catalogue and farmer doses keep using the same matcher.
select throws_ok($$
  insert into public.agrochemical_products (trade_name, product_category, active_ingredients, label_source)
  values ('Dursban 4E', 'insecticide', 'unknown', 'test')
$$, '22023', null, 'the agrochemical catalogue refuses a newly listed brand');

select is(has_function_privilege('authenticated', 'private.agrochemical_banned_match(text)', 'execute'), false,
  'the matcher is not callable by signed-in users');

select * from finish();
rollback;
