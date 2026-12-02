-- Fix 3 (2 Dec 2026): the full NAFDAC banned list in one table, used by every database check.
--
-- Source: NAFDAC VMAP, "List of Banned Pesticide in Nigeria" (List-of-Banned-Pesticides-2026.pdf),
-- 43 entries, checked line by line on 2 Dec 2026. Mirrors PRODUCT_SAFETY_REGISTER in
-- packages/shared/src/engines/ai-assistant/product-safety-register.ts; nafdac-banned-list.test.ts fails
-- if the two differ.
--
-- Additive and idempotent:
-- 1. private.prohibited_agrochemical_terms: one row per ingredient name, synonym or brand alias.
-- 2. private.agrochemical_banned_match reads that table and matches whole words on normalised text
--    (lower case, letters and digits only), the same rule as the TypeScript matcher. It was a fixed
--    list of 12 substrings covering 8 ingredients. Its callers are unchanged: the agrochemical catalogue
--    (RPCs and trigger), farmer product doses and the action engine.
-- 3. The marketplace refuses a listing whose title or description names a banned product, on every
--    insert and on any change to the title or description (web form and the mobile app write directly).
--    Existing listings are not changed.

create table if not exists private.prohibited_agrochemical_terms (
  term        text primary key check (term ~ '^[a-z0-9]+( [a-z0-9]+)*$'),
  ingredient  text not null,
  nafdac_sn   integer not null check (nafdac_sn between 1 and 43),
  kind        text not null check (kind in ('synonym', 'brand')),
  created_at  timestamptz not null default now()
);

alter table private.prohibited_agrochemical_terms owner to postgres;
revoke all on table private.prohibited_agrochemical_terms from public, anon, authenticated, service_role;

insert into private.prohibited_agrochemical_terms (term, ingredient, nafdac_sn, kind) values
  ('aldrin', 'aldrin', 1, 'synonym'),
  ('binapacryl', 'binapacryl', 2, 'synonym'),
  ('captafol', 'captafol', 3, 'synonym'),
  ('chlordane', 'chlordane', 4, 'synonym'),
  ('chlordimeform', 'chlordimeform', 5, 'synonym'),
  ('ddt', 'ddt', 6, 'synonym'),
  ('dichlorodiphenyltrichloroethane', 'ddt', 6, 'synonym'),
  ('dieldrin', 'dieldrin', 7, 'synonym'),
  ('dinoseb', 'dinoseb', 8, 'synonym'),
  ('heptachlor', 'heptachlor', 9, 'synonym'),
  ('lindane', 'lindane', 10, 'synonym'),
  ('gamma hch', 'lindane', 10, 'synonym'),
  ('gamma bhc', 'lindane', 10, 'synonym'),
  ('gamma hexachlorocyclohexane', 'lindane', 10, 'synonym'),
  ('gammalin', 'lindane', 10, 'brand'),
  ('ethylene dichloride', 'ethylene dichloride', 11, 'synonym'),
  ('1 2 dichloroethane', 'ethylene dichloride', 11, 'synonym'),
  ('parathion', 'parathion', 12, 'synonym'),
  ('ethyl parathion', 'parathion', 12, 'synonym'),
  ('parathion ethyl', 'parathion', 12, 'synonym'),
  ('folidol', 'parathion', 12, 'brand'),
  ('methyl parathion', 'methyl parathion', 13, 'synonym'),
  ('parathion methyl', 'methyl parathion', 13, 'synonym'),
  ('phosphamidon', 'phosphamidon', 14, 'synonym'),
  ('monocrotophos', 'monocrotophos', 15, 'synonym'),
  ('monocroptophos', 'monocrotophos', 15, 'synonym'),
  ('nuvacron', 'monocrotophos', 15, 'brand'),
  ('azodrin', 'monocrotophos', 15, 'brand'),
  ('methamidophos', 'methamidophos', 16, 'synonym'),
  ('tamaron', 'methamidophos', 16, 'brand'),
  ('chlorobenzilate', 'chlorobenzilate', 17, 'synonym'),
  ('toxaphene', 'toxaphene', 18, 'synonym'),
  ('camphechlor', 'toxaphene', 18, 'synonym'),
  ('pentachlorophenol', 'pentachlorophenol', 19, 'synonym'),
  ('ethylene oxide', 'ethylene oxide', 20, 'synonym'),
  ('hch', 'hch', 21, 'synonym'),
  ('bhc', 'hch', 21, 'synonym'),
  ('hcf', 'hch', 21, 'synonym'),
  ('hexachlorocyclohexane', 'hch', 21, 'synonym'),
  ('benzene hexachloride', 'hch', 21, 'synonym'),
  ('edb', 'edb', 22, 'synonym'),
  ('1 2 dibromoethene', 'edb', 22, 'synonym'),
  ('1 2 dibromoethane', 'edb', 22, 'synonym'),
  ('2 4 5 t', '2,4,5-t', 23, 'synonym'),
  ('2 4 5 trichlorophenoxy acetic acid', '2,4,5-t', 23, 'synonym'),
  ('2 4 5 trichlorophenoxyacetic acid', '2,4,5-t', 23, 'synonym'),
  ('endrin', 'endrin', 24, 'synonym'),
  ('mirex', 'mirex', 25, 'synonym'),
  ('ethylene dibromide', 'ethylene dibromide', 26, 'synonym'),
  ('hexachlorobenzene', 'hexachlorobenzene', 27, 'synonym'),
  ('endosulfan', 'endosulfan', 28, 'synonym'),
  ('endosulphan', 'endosulfan', 28, 'synonym'),
  ('thiodan', 'endosulfan', 28, 'brand'),
  ('delta hch', 'delta hch', 29, 'synonym'),
  ('delta bhc', 'delta hch', 29, 'synonym'),
  ('fluoroacetamide', 'fluoroacetamide', 30, 'synonym'),
  ('flouracetamide', 'fluoroacetamide', 30, 'synonym'),
  ('fluoracetamide', 'fluoroacetamide', 30, 'synonym'),
  ('paraquat', 'paraquat', 31, 'synonym'),
  ('paraquat dichloride', 'paraquat', 31, 'synonym'),
  ('gramoxone', 'paraquat', 31, 'brand'),
  ('carbofuran', 'carbofuran', 32, 'synonym'),
  ('furadan', 'carbofuran', 32, 'brand'),
  ('curaterr', 'carbofuran', 32, 'brand'),
  ('carbodan', 'carbofuran', 32, 'brand'),
  ('atrazine', 'atrazine', 33, 'synonym'),
  ('gesaprim', 'atrazine', 33, 'brand'),
  ('primextra', 'atrazine', 33, 'brand'),
  ('ametryn', 'ametryn', 34, 'synonym'),
  ('ametryne', 'ametryn', 34, 'synonym'),
  ('gesapax', 'ametryn', 34, 'brand'),
  ('clothianidin', 'clothianidin', 35, 'synonym'),
  ('chlothianidin', 'clothianidin', 35, 'synonym'),
  ('poncho', 'clothianidin', 35, 'brand'),
  ('dantotsu', 'clothianidin', 35, 'brand'),
  ('chlorpyrifos', 'chlorpyrifos', 36, 'synonym'),
  ('dursban', 'chlorpyrifos', 36, 'brand'),
  ('lorsban', 'chlorpyrifos', 36, 'brand'),
  ('anthraquinone', 'anthraquinone', 37, 'synonym'),
  ('carbendazim', 'carbendazim', 38, 'synonym'),
  ('bavistin', 'carbendazim', 38, 'brand'),
  ('derosal', 'carbendazim', 38, 'brand'),
  ('chlorothalonil', 'chlorothalonil', 39, 'synonym'),
  ('daconil', 'chlorothalonil', 39, 'brand'),
  ('oxadiargyl', 'oxadiargyl', 40, 'synonym'),
  ('oxadiargyle', 'oxadiargyl', 40, 'synonym'),
  ('thiacloprid', 'thiacloprid', 41, 'synonym'),
  ('calypso', 'thiacloprid', 41, 'brand'),
  ('biscaya', 'thiacloprid', 41, 'brand'),
  ('methomyl', 'methomyl', 42, 'synonym'),
  ('lannate', 'methomyl', 42, 'brand'),
  ('thiamethoxam', 'thiamethoxam', 43, 'synonym'),
  ('actara', 'thiamethoxam', 43, 'brand'),
  ('engeo', 'thiamethoxam', 43, 'brand'),
  ('apron star', 'thiamethoxam', 43, 'brand')

on conflict (term) do update
  set ingredient = excluded.ingredient, nafdac_sn = excluded.nafdac_sn, kind = excluded.kind;

create or replace function private.normalise_product_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9]+', ' ', 'g'));
$$;

alter function private.normalise_product_text(text) owner to postgres;
revoke all on function private.normalise_product_text(text) from public, anon, authenticated, service_role;

-- Returns the banned active ingredient named in the text, or null. Security definer so callers never
-- need access to the private table.
create or replace function private.agrochemical_banned_match(p_active_ingredients text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select t.ingredient
    from private.prohibited_agrochemical_terms t
   where ' ' || private.normalise_product_text(p_active_ingredients) || ' ' like '% ' || t.term || ' %'
   order by t.nafdac_sn, t.term
   limit 1;
$$;

alter function private.agrochemical_banned_match(text) owner to postgres;
revoke all on function private.agrochemical_banned_match(text) from public, anon, authenticated, service_role;

create or replace function private.marketplace_listings_banned_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_banned text := private.agrochemical_banned_match(coalesce(new.title, '') || ' ' || coalesce(new.description, ''));
begin
  if v_banned is not null then
    raise exception 'This listing names "%", which is banned for agricultural use in Nigeria (NAFDAC list). It cannot be listed.', v_banned
      using errcode = '22023';
  end if;
  return new;
end;
$$;

alter function private.marketplace_listings_banned_guard() owner to postgres;
revoke all on function private.marketplace_listings_banned_guard() from public, anon, authenticated, service_role;

drop trigger if exists marketplace_listings_banned_guard on public.marketplace_listings;
create trigger marketplace_listings_banned_guard
  before insert or update of title, description on public.marketplace_listings
  for each row execute function private.marketplace_listings_banned_guard();
