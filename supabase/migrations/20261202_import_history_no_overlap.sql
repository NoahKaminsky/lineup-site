-- Imported past visits are client history: they block no time, so they're
-- left out of the "no two front-desk appointments overlap" rule. Without
-- this, a past visit from another app that overlapped a past walk-in could
-- not be saved, and the import dropped it. Everything else is unchanged:
-- walk-ins, phone bookings and upcoming imported appointments still can't
-- overlap. Run after 20261122_import_save.sql. Safe to re-run.

create extension if not exists btree_gist;
alter table shop_appointments drop constraint if exists shop_appointments_no_overlap;
alter table shop_appointments
  add constraint shop_appointments_no_overlap
  exclude using gist (
    professional_id with =,
    tsrange(appointment_date + start_time, appointment_date + end_time, '[)') with &&
  )
  where (status in ('booked', 'completed') and not (kind = 'imported' and status = 'completed'));
