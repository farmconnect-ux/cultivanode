-- Owner safety sign-off, 30 Nov 2026 (decisions A.2, A.4, A.5): the database mirror of the product
-- safety register in packages/shared/src/engines/ai-assistant/product-safety-register.ts.
--
-- 1. Atrazine is prohibited (NAFDAC, from 1 January 2025).
-- 2. Products are matched by active ingredient and by brand alias (Gramoxone for paraquat; Furadan,
--    Curaterr and Carbodan for carbofuran, blocked pending definitive regulatory confirmation).
-- 3. The agrochemical catalogue refuses a product whose trade name or active ingredients match, on
--    every insert and update, not only through the two RPCs that already call the matcher.
-- Read-only check on 30 Nov 2026: no catalogue row in Production matches the new terms.

create or replace function private.agrochemical_banned_match(p_active_ingredients text)
returns text
language sql
immutable
set search_path = ''
as $$
  select m.ingredient
    from (values
      ('paraquat', 'paraquat'), ('gramoxone', 'paraquat'),
      ('carbofuran', 'carbofuran'), ('furadan', 'carbofuran'), ('curaterr', 'carbofuran'), ('carbodan', 'carbofuran'),
      ('atrazine', 'atrazine'),
      ('ddt', 'ddt'), ('endosulfan', 'endosulfan'), ('lindane', 'lindane'), ('monocrotophos', 'monocrotophos'), ('aldrin', 'aldrin')
    ) as m(term, ingredient)
   where lower(coalesce(p_active_ingredients, '')) like '%' || m.term || '%'
   order by m.ingredient
   limit 1;
$$;

alter function private.agrochemical_banned_match(text) owner to postgres;
revoke all on function private.agrochemical_banned_match(text) from public, anon, authenticated, service_role;

create or replace function private.agrochemical_products_banned_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_banned text := private.agrochemical_banned_match(coalesce(new.trade_name, '') || ' ' || coalesce(new.active_ingredients, ''));
begin
  if v_banned is not null then
    raise exception 'This product contains "%", which is on CultivaNode''s banned list and cannot be added.', v_banned
      using errcode = '22023';
  end if;
  return new;
end;
$$;

alter function private.agrochemical_products_banned_guard() owner to postgres;
revoke all on function private.agrochemical_products_banned_guard() from public, anon, authenticated, service_role;

drop trigger if exists agrochemical_products_banned_guard on public.agrochemical_products;
create trigger agrochemical_products_banned_guard
  before insert or update of trade_name, active_ingredients on public.agrochemical_products
  for each row execute function private.agrochemical_products_banned_guard();
