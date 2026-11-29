-- Sample-shop activity, kept apart from real people at the database level.
-- profiles.is_demo marks the sample shop's accounts (its barbers and its
-- made-up clients); service_requests.is_demo marks requests made for it.
-- Real accounts never see sample requests, sample accounts never see real
-- ones, and offers only ever go between the same side.

alter table profiles add column if not exists is_demo boolean not null default false;
alter table service_requests add column if not exists is_demo boolean not null default false;

create or replace function public.viewer_is_demo()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce((select is_demo from profiles where id = auth.uid()), false);
$$;

-- Signed-in people only, as before.
alter policy "Authenticated users can view relevant service requests" on service_requests
  to authenticated using (
    (client_id = (select auth.uid()))
    or (accepted_professional_id = (select auth.uid()))
    or (preferred_professional_id = (select auth.uid()))
    or (status = 'open' and coalesce(is_direct_rebook, false) = false and is_demo = (select public.viewer_is_demo()))
  );

-- Signed-in people only, as before.
alter policy "Professionals can view matching open requests" on service_requests
  to authenticated using (
    status = 'open'
    and is_demo = (select public.viewer_is_demo())
    and exists (
      select 1 from profiles
      where profiles.id = (select auth.uid())
        and profiles.role = 'professional'
        and profiles.professional_type = any (service_requests.target_professions)
    )
  );

-- Whether a request is a sample one, even when the person asking can't see
-- it (the offer check below runs as them).
create or replace function public.request_is_demo(p_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce((select is_demo from service_requests where id = p_request_id), false);
$$;

create or replace function public.require_verified_professional_for_offers()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_status text;
  v_until date;
  v_pro_demo boolean;
  v_req_demo boolean;
begin
  if coalesce(auth.role(), 'service_role') = 'service_role' then
    return new;
  end if;

  -- Only gate the professional creating or reviving a live offer. Customers
  -- accepting/declining, and a professional withdrawing their own offer, must
  -- keep working even if verification has lapsed.
  if tg_op = 'UPDATE' and (
       auth.uid() is distinct from new.professional_id
       or new.status not in ('pending', 'payment_pending')
     ) then
    return new;
  end if;

  select verification_status, verified_until, coalesce(is_demo, false)
    into v_status, v_until, v_pro_demo
    from profiles
    where id = new.professional_id;
  v_req_demo := public.request_is_demo(new.request_id);

  -- Sample-shop barbers answer sample requests only, and only they can.
  if coalesce(v_req_demo, false) <> coalesce(v_pro_demo, false) then
    raise exception 'This request is not available.';
  end if;
  if v_pro_demo then
    return new;
  end if;

  if v_status is distinct from 'verified' or (v_until is not null and v_until < current_date) then
    raise exception 'Your account must be verified before you can send offers.';
  end if;

  return new;
end;
$function$;

-- Only LineUp (the service role) can put something on the sample side.
create or replace function public.protect_demo_flag()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if coalesce(auth.role(), 'service_role') = 'service_role' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.is_demo then
      raise exception 'That field can only be set by LineUp.';
    end if;
  elsif new.is_demo is distinct from old.is_demo then
    raise exception 'That field can only be changed by LineUp.';
  end if;
  return new;
end;
$function$;

drop trigger if exists protect_demo_flag on profiles;
create trigger protect_demo_flag before insert or update on profiles
  for each row execute function public.protect_demo_flag();
drop trigger if exists protect_demo_flag on service_requests;
create trigger protect_demo_flag before insert or update on service_requests
  for each row execute function public.protect_demo_flag();

revoke execute on function public.viewer_is_demo() from public, anon;
grant execute on function public.viewer_is_demo() to authenticated, service_role;
revoke execute on function public.request_is_demo(uuid) from public, anon;
grant execute on function public.request_is_demo(uuid) to authenticated, service_role;
