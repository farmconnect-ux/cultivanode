-- Gap 1 (supplier ranking): sellers near a farm for one of the farm's own stock items.
--
-- public.marketplace_supplier_options(farm, query, radius) returns the active listings whose title or
-- description matches the item, with the distance from the farm, the seller's rating and whether
-- the seller is verified. The web app ranks them with the shared BuyWhatINeedService (distance,
-- price within the same unit, rating, verification). It is read-only: nothing is reserved or ordered.
--   * Only someone who can view the farm can ask, and the farm's location never leaves the database.
--   * A search that names a product prohibited for agricultural use in Nigeria returns nothing.
--   * Suspended sellers and non-active listings are left out.

create or replace function public.marketplace_supplier_options(
  p_farm_id   uuid,
  p_query     text,
  p_radius_km numeric default 100
)
returns table (
  listing_id         uuid,
  title              text,
  unit               text,
  base_price_kobo    bigint,
  available_quantity numeric,
  seller_id          uuid,
  seller_name        text,
  seller_rating      numeric,
  seller_verified    boolean,
  distance_km        double precision,
  location_state     text,
  location_lga       text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_point  extensions.geography;
  v_query  text := btrim(regexp_replace(coalesce(p_query, ''), '[%_\\]', ' ', 'g'));
  v_radius numeric := least(greatest(coalesce(p_radius_km, 100), 1), 500);
begin
  if v_uid is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;
  if not private.account_active(v_uid) then
    raise exception 'Active account required.' using errcode = '42501';
  end if;
  if not private.can_view_farm(p_farm_id) then
    raise exception 'Farm access denied.' using errcode = '42501';
  end if;
  if char_length(v_query) < 2 or char_length(v_query) > 120 then
    raise exception 'Give an item name (2 to 120 characters).' using errcode = '22023';
  end if;
  if private.agrochemical_banned_match(v_query) is not null then
    return;
  end if;

  select f.location into v_point from public.farms f where f.id = p_farm_id;

  return query
  select
    l.id,
    l.title,
    l.unit,
    l.base_price_kobo,
    coalesce(
      (select sum(lot.physical_quantity - coalesce(lot.reserved_quantity, 0) - coalesce(lot.allocated_quantity, 0))
         from public.marketplace_inventory_lots lot where lot.listing_id = l.id),
      l.available_quantity, 0)::numeric,
    s.id,
    s.business_name,
    s.rating_avg,
    s.verification_status in ('verified', 'trusted'),
    case when v_point is null then null
         else round((extensions.ST_Distance(l.location, v_point) / 1000.0)::numeric, 1)::double precision end,
    l.location_state,
    l.location_lga
  from public.marketplace_listings l
  join public.marketplace_sellers s on s.id = l.seller_id
  where l.status = 'active'
    and not s.is_suspended
    and private.agrochemical_banned_match(l.title || ' ' || coalesce(l.description, '')) is null
    and (l.title ilike '%' || v_query || '%' or l.description ilike '%' || v_query || '%')
    and (v_point is null or extensions.ST_DWithin(l.location, v_point, v_radius * 1000))
  order by case when v_point is null then null else extensions.ST_Distance(l.location, v_point) end asc nulls last,
           l.created_at desc
  limit 50;
end;
$$;

alter function public.marketplace_supplier_options(uuid, text, numeric) owner to postgres;
revoke all on function public.marketplace_supplier_options(uuid, text, numeric) from public, anon, service_role;
grant execute on function public.marketplace_supplier_options(uuid, text, numeric) to authenticated;
