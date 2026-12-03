-- Step 1 of 2 for private profile fields. Safe to run any time (adds two
-- read functions; changes no access). Step 2 (20261204_profile_private_columns.sql)
-- hides the private columns and must only run once the app code that uses
-- these functions is live.

-- The signed-in person's own full profile row, private fields included.
create or replace function public.my_profile()
returns setof public.profiles
language sql stable security definer set search_path = public
as $$
  select * from public.profiles where id = (select auth.uid())
$$;
revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;

-- Where pros and shops work (business address and map pin), for Explore
-- and offers. Never returns clients, whose home address uses the same columns.
drop function if exists public.pro_locations(uuid[]);
create function public.pro_locations(ids uuid[] default null)
returns table (id uuid, formatted_address text, location_lat double precision, location_lng double precision, location_place_id text)
language sql stable security definer set search_path = public
as $$
  select p.id, p.formatted_address, p.location_lat, p.location_lng, p.location_place_id
  from public.profiles p
  where p.role in ('professional', 'shop')
    and (ids is null or p.id = any (ids))
$$;
revoke all on function public.pro_locations(uuid[]) from public;
grant execute on function public.pro_locations(uuid[]) to anon, authenticated;
