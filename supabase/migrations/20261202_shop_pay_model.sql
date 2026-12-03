-- How a shop's team is paid, picked when the shop is set up:
--   commission  the shop keeps a cut of each booking (commission_percent)
--   booth_rent  each pro pays the shop rent and keeps their bookings
--   hybrid      both, pro by pro
-- Plus the rent new pros start on in a booth-rent shop. Each pro's own
-- arrangement still lives on studio_members. Safe to re-run.

alter table studios
  add column if not exists pay_model text not null default 'commission',
  add column if not exists default_rent_cents integer,
  add column if not exists default_rent_interval text;

alter table studios drop constraint if exists studios_pay_model_check;
alter table studios
  add constraint studios_pay_model_check check (pay_model in ('commission', 'booth_rent', 'hybrid'));
alter table studios drop constraint if exists studios_default_rent_check;
alter table studios
  add constraint studios_default_rent_check check (
    (default_rent_cents is null or default_rent_cents between 500 and 1000000)
    and (default_rent_interval is null or default_rent_interval in ('week', 'month'))
  );

-- Shops that already have a pro on booth rent keep offering both.
update studios s set pay_model = 'hybrid'
where pay_model = 'commission'
  and exists (
    select 1 from studio_members m
    where m.studio_id = s.id and m.arrangement = 'booth_rent' and m.status = 'active'
  );
