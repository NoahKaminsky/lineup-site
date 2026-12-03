-- Step 2 of 2: private profile fields (email, phone, home address, map pin,
-- Stripe ids, consent and settings) can no longer be read through the
-- public API by anyone, signed in or not. People read their own through
-- my_profile(); the server reads with the service role as before.
--
-- RUN ONLY AFTER the app code using my_profile()/pro_locations() is deployed.
--
-- A NEW profiles column is private until it's added to the list below.

revoke select on public.profiles from anon, authenticated;
grant select (
  id, full_name, username, avatar_url, banner_url, bio, business_name, city, location,
  role, professional_type, professional_types, specialties, instagram_handle,
  service_modes, service_radius_km, travel_radius_km,
  direct_booking_enabled, public_availability_enabled,
  booking_buffer_minutes, booking_window_days, default_appointment_duration,
  is_featured, is_founding_artist, is_demo,
  verification_status, verification_track, verified_at, verified_until,
  subscription_plan, subscription_status, studio_id, created_at, time_zone
) on public.profiles to anon, authenticated;
