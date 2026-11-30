-- Owner safety sign-off 30 Nov 2026 (A.2, A.4, A.5): the SQL product safety register.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

select is(private.agrochemical_banned_match('Atrazine 500 g/L'), 'atrazine', 'atrazine is prohibited');
select is(private.agrochemical_banned_match('Gramoxone Super'), 'paraquat', 'a paraquat brand is matched to its ingredient');
select is(private.agrochemical_banned_match('Furadan 3G'), 'carbofuran', 'Furadan is matched to carbofuran');
select is(private.agrochemical_banned_match('Curaterr granules'), 'carbofuran', 'Curaterr is matched to carbofuran');
select is(private.agrochemical_banned_match('Carbodan 3%'), 'carbofuran', 'Carbodan is matched to carbofuran');
select is(private.agrochemical_banned_match('Emamectin benzoate 50 g/kg'), null, 'an unlisted ingredient passes');

-- The catalogue table refuses a banned brand on a direct write too.
select throws_ok($$
  insert into public.agrochemical_products (trade_name, product_category, active_ingredients, label_source)
  values ('Furadan 3G', 'nematicide', 'unknown', 'test')
$$, '22023', null, 'a direct insert with a banned brand as trade name is refused');
select lives_ok($$
  insert into public.agrochemical_products (trade_name, product_category, active_ingredients, label_source)
  values ('Emamectin Test 50', 'insecticide', 'Emamectin benzoate 50 g/kg', 'test')
$$, 'an allowed product can still be written');

select * from finish();
rollback;
