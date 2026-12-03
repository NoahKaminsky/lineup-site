-- Security tightening (Dec 3 audit). Safe to re-run.

-- 1. Storage: people may only add, change or delete files in their own
--    folder (every upload is saved under "<their user id>/..."). Reading
--    the public buckets is unchanged.
drop policy if exists "Allow authenticated deletes 1oj01fe_0" on storage.objects;
drop policy if exists "Allow authenticated updates 1oj01fe_1" on storage.objects;
drop policy if exists "Allow authenticated uploads 1oj01fe_0" on storage.objects;
drop policy if exists "Allow authenticated uploads" on storage.objects;
drop policy if exists "authenticated users can delete portfolio images 1pgxdi5_0" on storage.objects;
drop policy if exists "authenticated users can update portfolio images 1pgxdi5_0" on storage.objects;
drop policy if exists "authenticated users can upload portfolio images 1pgxdi5_0" on storage.objects;
drop policy if exists "Authenticated users can delete their own request reference phot" on storage.objects;
drop policy if exists "Authenticated users can update their own request reference phot" on storage.objects;
drop policy if exists "Authenticated users can upload request reference photos" on storage.objects;

drop policy if exists "own folder: upload" on storage.objects;
drop policy if exists "own folder: change" on storage.objects;
drop policy if exists "own folder: delete" on storage.objects;
create policy "own folder: upload" on storage.objects for insert to authenticated
  with check (bucket_id in ('avatars', 'portfolio-images', 'request-reference-photos')
    and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own folder: change" on storage.objects for update to authenticated
  using (bucket_id in ('avatars', 'portfolio-images', 'request-reference-photos')
    and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id in ('avatars', 'portfolio-images', 'request-reference-photos')
    and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own folder: delete" on storage.objects for delete to authenticated
  using (bucket_id in ('avatars', 'portfolio-images', 'request-reference-photos')
    and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 2. Notifications: no more "anyone can notify anyone". People can add
--    their own; a client can tell the pros who offered on their request.
drop policy if exists "allow insert notifications" on public.notifications;
drop policy if exists "clients can insert notifications for their own requests" on public.notifications;
create policy "clients can insert notifications for their own requests" on public.notifications
  for insert to authenticated
  with check (exists (
    select 1 from public.service_requests sr
    join public.request_offers o on o.request_id = sr.id
    where sr.id = notifications.request_id
      and sr.client_id = (select auth.uid())
      and o.professional_id = notifications.user_id
  ));

-- 3. Reviews: only for someone you actually had a booking or accepted
--    request with, and never with a made-up reply from the pro.
drop policy if exists "Users can insert reviews" on public.professional_reviews;
create policy "Users can insert reviews" on public.professional_reviews
  for insert to authenticated
  with check (
    reviewer_id = (select auth.uid())
    and pro_reply is null and pro_replied_at is null
    and (
      exists (select 1 from public.bookings b
              where b.id = professional_reviews.booking_id
                and b.customer_id = (select auth.uid())
                and b.professional_id = professional_reviews.professional_id)
      or exists (select 1 from public.service_requests sr
                 where sr.id = professional_reviews.request_id
                   and sr.client_id = (select auth.uid())
                   and sr.accepted_professional_id = professional_reviews.professional_id)
    )
  );

drop policy if exists "Professionals insert their own ratings" on public.customer_reviews;
create policy "Professionals insert their own ratings" on public.customer_reviews
  for insert to authenticated
  with check (
    reviewer_id = (select auth.uid())
    and (
      exists (select 1 from public.bookings b
              where b.id = customer_reviews.booking_id
                and b.professional_id = (select auth.uid())
                and b.customer_id = customer_reviews.customer_id)
      or exists (select 1 from public.service_requests sr
                 where sr.id = customer_reviews.request_id
                   and sr.accepted_professional_id = (select auth.uid())
                   and sr.client_id = customer_reviews.customer_id)
    )
  );

-- 4. Newsletter sign-ups go through /api/newsletter/subscribe (server).
drop policy if exists "anyone can sign up" on public.lineup_signups;

-- 5. Internal functions nobody should call directly.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from anon, authenticated, public;
  end if;
  if to_regprocedure('public.stamp_booking_came_from()') is not null then
    revoke execute on function public.stamp_booking_came_from() from anon, authenticated, public;
  end if;
end $$;
