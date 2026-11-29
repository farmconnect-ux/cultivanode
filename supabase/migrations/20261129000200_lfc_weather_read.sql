-- PR-2 (audit 26 Nov, section 8): weather into the Live Farm Context.
--
-- public.weather_cache is service-role only (20260927011448), so the assistant's weather domain,
-- which reads with the caller's JWT, was always "missing" in Production. This adds one narrow,
-- read-only door: a signed-in, active person who can see a farm gets the cached forecast rows that
-- the server then matches to that farm's coordinates or state (live-farm-context.service.ts).
-- The table itself stays closed to clients, and nothing here writes.

create or replace function public.farm_weather_for_context(p_farm_id uuid)
returns table (provider text, payload jsonb, fetched_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Sign in to read farm weather.' using errcode = '42501';
  end if;
  if p_farm_id is null then
    raise exception 'A farm is required.' using errcode = '22023';
  end if;
  if not private.account_active(v_uid) then
    raise exception 'This account is not active.' using errcode = '42501';
  end if;
  -- Same visibility rule as farm RLS: owner, organisation member, onboarding field agent or staff.
  -- An unknown farm and someone else's farm give the same answer, so farm ids cannot be probed.
  if not private.can_view_farm(p_farm_id) then
    raise exception 'You cannot view this farm.' using errcode = '42501';
  end if;

  return query
    select w.provider, w.payload, w.fetched_at
    from public.weather_cache w
    order by w.fetched_at desc
    limit 10;
end;
$$;

comment on function public.farm_weather_for_context(uuid) is
  'Latest cached forecasts for the assistant''s weather context. Caller must be signed in, active and able to view the farm. Read-only.';

alter function public.farm_weather_for_context(uuid) owner to postgres;
revoke all on function public.farm_weather_for_context(uuid) from public, anon;
grant execute on function public.farm_weather_for_context(uuid) to authenticated;
