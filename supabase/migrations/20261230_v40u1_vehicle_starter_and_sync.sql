-- =====================================================================
-- v40-U1 — Vehicle & Fleet Starter plan, +3 Vehicles add-on,
--          booking_starter repositioning & vehicle_listings schema parity
-- Idempotent: safe to replay.
-- Notes:
--   * get_effective_entitlements (core v40s1) already SUMs add-on
--     entitlements.bookings.limit and entitlements.staffing.max_staff × stack_qty,
--     so the add-on below stacks +3 vehicle/route slots & +1 staff seat with no
--     RPC change.
--   * No SECURITY DEFINER functions are created here.
-- =====================================================================
BEGIN;

-- ---------------------------------------------------------------------
-- 1. vehicle_listings schema parity
-- ---------------------------------------------------------------------
ALTER TABLE public.vehicle_listings
  ADD COLUMN IF NOT EXISTS panorama_360_urls   text[]  NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS seat_layout_json    jsonb,
  ADD COLUMN IF NOT EXISTS vehicle_category    text,
  ADD COLUMN IF NOT EXISTS payment_policy      text    NOT NULL DEFAULT 'percentage_escrow',
  ADD COLUMN IF NOT EXISTS fixed_token_inr     numeric(10,2),
  ADD COLUMN IF NOT EXISTS allow_pnd_enlistment boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS linked_listing_id   uuid,
  ADD COLUMN IF NOT EXISTS blocked_dates       date[]  NOT NULL DEFAULT '{}'::date[];

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_vehicle_category_v40u1_check') THEN
    ALTER TABLE public.vehicle_listings
      ADD CONSTRAINT vehicle_listings_vehicle_category_v40u1_check
      CHECK (vehicle_category IS NULL OR vehicle_category IN
        ('intercity_bus','intercity_bolero','intercity_sumo','local_charter','rental'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_payment_policy_v40u1_check') THEN
    ALTER TABLE public.vehicle_listings
      ADD CONSTRAINT vehicle_listings_payment_policy_v40u1_check
      CHECK (payment_policy IN ('full_online','fixed_token_plus_cash','percentage_escrow','pay_at_counter'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_fixed_token_v40u1_check') THEN
    ALTER TABLE public.vehicle_listings
      ADD CONSTRAINT vehicle_listings_fixed_token_v40u1_check
      CHECK (fixed_token_inr IS NULL OR fixed_token_inr >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_linked_listing_v40u1_fkey') THEN
    ALTER TABLE public.vehicle_listings
      ADD CONSTRAINT vehicle_listings_linked_listing_v40u1_fkey
      FOREIGN KEY (linked_listing_id) REFERENCES public.listings(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_panorama_cap_v40u1_check') THEN
    ALTER TABLE public.vehicle_listings
      ADD CONSTRAINT vehicle_listings_panorama_cap_v40u1_check
      CHECK (cardinality(panorama_360_urls) <= 10);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_vehicle_listings_linked_listing_v40u1
  ON public.vehicle_listings (linked_listing_id) WHERE linked_listing_id IS NOT NULL;

-- Backfill legacy single panorama into the array
UPDATE public.vehicle_listings
SET panorama_360_urls = ARRAY[panorama_url]
WHERE panorama_url IS NOT NULL AND panorama_url <> ''
  AND cardinality(panorama_360_urls) = 0;

COMMENT ON COLUMN public.vehicle_listings.seat_layout_json IS
  'v40-U1: 2D seat matrix {rows, cols, preset, cells:[{r,c,label,kind:seat|aisle|driver|empty}]}';
COMMENT ON COLUMN public.vehicle_listings.linked_listing_id IS
  'v40-U1: storefront listing powering /q/l/<id> Storefront QR & /q/b Check-In Pass QR';

-- ---------------------------------------------------------------------
-- 2. Seed vehicle_booking_starter & addon_extra_vehicles (clone shape of
--    booking_starter / addon_extra_staff_3, then overwrite every field)
-- ---------------------------------------------------------------------
INSERT INTO public.subscription_plans
SELECT (jsonb_populate_record(
          NULL::public.subscription_plans,
          to_jsonb(p) || jsonb_build_object(
            'id', gen_random_uuid(), 'slug', 'vehicle_booking_starter',
            'created_at', now(), 'updated_at', now())
       )).*
FROM public.subscription_plans p
WHERE p.slug = 'booking_starter'
  AND NOT EXISTS (SELECT 1 FROM public.subscription_plans WHERE slug = 'vehicle_booking_starter');

INSERT INTO public.subscription_plans
SELECT (jsonb_populate_record(
          NULL::public.subscription_plans,
          to_jsonb(p) || jsonb_build_object(
            'id', gen_random_uuid(), 'slug', 'addon_extra_vehicles',
            'created_at', now(), 'updated_at', now())
       )).*
FROM public.subscription_plans p
WHERE p.slug = 'addon_extra_staff_3'
  AND NOT EXISTS (SELECT 1 FROM public.subscription_plans WHERE slug = 'addon_extra_vehicles');

UPDATE public.subscription_plans SET
  name = 'Vehicle & Fleet Starter',
  title = 'Vehicle & Fleet Starter',
  tagline = 'Seat bookings, charters & rentals for buses, Bolero, Sumo & taxis.',
  info = 'List up to 4 vehicles or fixed routes with 2D seat matrix, 360° interior tours, flexible token / counter payment policies, QR check-in and 2 staff seats.',
  highlights = ARRAY[
    '4 vehicles or fixed routes (Bus, Bolero, Sumo, Taxi, Rental)',
    '2D Seat Matrix builder + Online UPI, token or counter payments',
    '2 staff seats, Counter QR posters & QR Check-In Gate',
    '8 gallery photos & 2 360° interior tours per vehicle'
  ]::text[],
  price_inr = 399, original_price_inr = NULL, duration_days = 30, billing_cycle = 'monthly',
  is_addon = false, addon_type = NULL, plan_scope = 'booking_pro',
  is_active = true, is_archived = false, is_featured = true, is_popular = false,
  is_default_free = false, is_custom_plan = false, is_public_comparison = true,
  target_scope = 'public', target_user_ids = '{}'::uuid[],
  applicable_roles = ARRAY['owner']::text[],
  target_verticals = ARRAY['vehicles','booking_venue']::text[],
  applicable_root_keys = ARRAY['vehicles','booking_venue']::text[],
  applicable_categories = ARRAY['*']::text[], applicable_subcategories = ARRAY['*']::text[],
  applicable_category_ids = '{}'::uuid[],
  trial_days = 14, grace_period_days = 3, auto_trial_on_approval = false,
  sort_order = 31, display_order = 31,
  can_accept_bookings = true, can_use_seat_builder = true, can_use_pos = false,
  max_bookable_resources = 4, max_360_views = 2, max_gallery_photos = 8,
  allow_youtube = true, allow_listing_youtube = true, max_youtube_videos_per_listing = 1,
  can_post_bulletin = true, monthly_bulletin_posts = 2, max_monthly_posts = 2,
  max_active_bulletins = 2, max_images_per_post = 4,
  max_stack_qty = 1, prorate_coterm = true,
  addon_duration_mode = 'co_term_with_base', addon_applies_to = 'account',
  eligible_base_scope = 'any_including_free', eligible_base_plan_ids = '{}'::uuid[],
  limits = jsonb_build_object(
    'max_listings', 1, 'max_active_listings', 1,
    'max_bookable_resources', 4, 'max_booking_resources', 4, 'max_vehicles', 4,
    'max_staff_members', 2,
    'max_360_views', 2, 'max_360_panoramas', 2,
    'max_gallery_photos', 8, 'max_media_per_listing', 8,
    'max_monthly_bulletins', 2, 'max_active_bulletins', 2,
    'max_youtube_videos_per_listing', 1,
    'max_menu_items', 0, 'max_catalogue_items', 0, 'max_marketplace_items', 0,
    'max_real_estate_listings', 0, 'active_boost_slots', 0, 'max_featured_requests_per_month', 0),
  features = jsonb_build_object(
    'booking_slots', true, 'seat_builder', true, 'vehicle_seat_matrix', true,
    'panorama_360', true, 'panorama_360_showcase', true,
    'online_payment', true, 'online_payments', true,
    'staff_delegation', true, 'counter_qr_posters', true, 'qr_checkin_gate', true,
    'bulletin_posting', true, 'listing_youtube_embeds', true, 'product_youtube_embeds', false,
    'can_use_pos', false, 'pos_counter', false, 'pos_barcode_billing', false, 'inventory_sku_scan', false,
    'table_bookings', false, 'restaurant_table_booking', false, 'restaurant_menu_ordering', false,
    'hotel_multi_room', false, 'shop_basket_checkout', false,
    'print_online_orders', false, 'print_custom_digital', false,
    'pick_n_drop_dispatch', false, 'pick_n_drop_merchant_dispatch', false,
    'real_estate_polygon', false, 'real_estate_polygon_overlay', false,
    'featured_boost', false, 'featured_map_pin', false, 'featured_slot_requests', false,
    'auto_verify_listings', false, 'auto_verify_bulletins', false),
  entitlements = jsonb_build_object(
    'allowed_listing_types', jsonb_build_array('vehicles','booking_venue'),
    'allowed_root_keys', jsonb_build_array('vehicles','booking_venue'),
    'allowed_category_ids', '[]'::jsonb,
    'max_listings', 1,
    'bookings', jsonb_build_object('enabled', true, 'limit', 4),
    'vehicles', jsonb_build_object('enabled', true, 'limit', 4),
    'staffing', jsonb_build_object('enabled', true, 'limit', 2, 'max_staff', 2),
    'bulletins', jsonb_build_object('enabled', true, 'limit', 2, 'monthly_limit', 2, 'max_images', 4, 'allow_youtube', true),
    'panorama_360', jsonb_build_object('enabled', true, 'limit', 2, 'max_per_listing', 2),
    'max_360_views', 2, 'max_gallery_photos', 8,
    'youtube_embeds', jsonb_build_object('enabled', true, 'max_per_listing', 1, 'allow_on_products', false),
    'allow_listing_youtube', true, 'max_youtube_videos_per_listing', 1,
    'online_payment', jsonb_build_object('enabled', true, 'limit', NULL),
    'counter_qr_posters', true, 'qr_checkin_gate', true,
    'can_use_pos', false, 'pos_counter', jsonb_build_object('enabled', false),
    'pnd_dispatch', jsonb_build_object('enabled', false, 'limit', NULL),
    'print_order', jsonb_build_object('enabled', false, 'limit', NULL),
    'real_estate_poly', jsonb_build_object('enabled', false, 'limit', NULL),
    'featured_boost', jsonb_build_object('enabled', false, 'limit', 0, 'monthly_limit', 0),
    'max_menu_items', 0, 'max_marketplace_items', 0, 'max_real_estate_listings', 0,
    'auto_verify_listings', false, 'auto_verify_bulletins', false),
  updated_at = now()
WHERE slug = 'vehicle_booking_starter';

UPDATE public.subscription_plans SET
  name = '+3 Vehicles & Routes Pack',
  title = '+3 Vehicles & Routes Pack',
  tagline = 'Grow your fleet: 3 more vehicles or fixed routes plus 1 staff seat.',
  info = 'Adds +3 bookable vehicle / route slots and +1 staff seat on top of any paid Base Plan. Co-termed with your Base Plan, stackable up to 5x.',
  highlights = ARRAY[
    '+3 vehicles or fixed routes on your account',
    '+1 staff seat for counter check-in & seat holds',
    'Co-termed with your Base Plan, stackable up to 5x'
  ]::text[],
  price_inr = 199, original_price_inr = NULL, duration_days = 30, billing_cycle = 'monthly',
  is_addon = true, addon_type = 'bookable_resources', plan_scope = 'addon_pack',
  is_active = true, is_archived = false, is_featured = false, is_popular = false,
  is_default_free = false, is_custom_plan = false, is_public_comparison = true,
  target_scope = 'public', target_user_ids = '{}'::uuid[],
  applicable_roles = ARRAY['owner']::text[],
  target_verticals = ARRAY['vehicles','booking_venue']::text[],
  applicable_root_keys = ARRAY['vehicles','booking_venue']::text[],
  applicable_categories = ARRAY['*']::text[], applicable_subcategories = ARRAY['*']::text[],
  applicable_category_ids = '{}'::uuid[],
  trial_days = 0, grace_period_days = 3, auto_trial_on_approval = false,
  sort_order = 125, display_order = 125,
  can_accept_bookings = true, can_use_seat_builder = false, can_use_pos = false,
  max_bookable_resources = 3, max_360_views = 0, max_gallery_photos = 0,
  allow_youtube = false, allow_listing_youtube = false, max_youtube_videos_per_listing = 0,
  can_post_bulletin = false, monthly_bulletin_posts = 0, max_monthly_posts = 0,
  max_active_bulletins = 0, max_images_per_post = 0,
  max_stack_qty = 5, prorate_coterm = true,
  addon_duration_mode = 'co_term_with_base', addon_applies_to = 'account',
  eligible_base_scope = 'paid_base_only', eligible_base_plan_ids = '{}'::uuid[],
  limits = jsonb_build_object('max_bookable_resources', 3, 'max_booking_resources', 3,
                              'max_vehicles', 3, 'max_staff_members', 1),
  features = jsonb_build_object('booking_slots', true, 'staff_delegation', true),
  entitlements = jsonb_build_object(
    'bookings', jsonb_build_object('enabled', true, 'limit', 3),
    'vehicles', jsonb_build_object('enabled', true, 'limit', 3),
    'staffing', jsonb_build_object('enabled', true, 'limit', 1, 'max_staff', 1),
    'auto_verify_listings', false, 'auto_verify_bulletins', false),
  updated_at = now()
WHERE slug = 'addon_extra_vehicles';

-- booking_starter: reposition for Turfs, Halls & Venues; keep vehicles working
UPDATE public.subscription_plans SET
  tagline = 'Turfs, Halls & Venues: slot bookings, court schedules & seat maps.',
  highlights = ARRAY[
    '1 storefront with 4 bookable turfs, courts, halls or chairs',
    'Visual Seat & Slot Builder + Online UPI payments',
    '1 staff seat & 2 monthly community bulletins',
    '8 gallery photos, 1 360° view & 1 YouTube video per listing'
  ]::text[],
  target_verticals = ARRAY['booking_venue','vehicles']::text[],
  applicable_root_keys = ARRAY['booking_venue','vehicles']::text[],
  entitlements = entitlements
    || jsonb_build_object('allowed_listing_types', jsonb_build_array('booking_venue','vehicles'),
                          'allowed_root_keys', jsonb_build_array('booking_venue','vehicles')),
  updated_at = now()
WHERE slug = 'booking_starter';

-- ---------------------------------------------------------------------
-- 3. Billing slabs (30 / 90 / 360 days)
-- ---------------------------------------------------------------------
DO $$
DECLARE
  v_spec record;
  v_plan_id uuid;
BEGIN
  FOR v_spec IN
    SELECT * FROM (VALUES
      ('vehicle_booking_starter', 30, 399::numeric, NULL::numeric, 'Monthly (30d)', true, 10),
      ('vehicle_booking_starter', 90, 1079::numeric, 1197::numeric, 'Quarterly (90d)', false, 20),
      ('vehicle_booking_starter', 360, 3840::numeric, 4788::numeric, 'Annual (360d)', false, 30),
      ('addon_extra_vehicles', 30, 199::numeric, NULL::numeric, 'Monthly (30d)', true, 10),
      ('addon_extra_vehicles', 90, 539::numeric, 597::numeric, 'Quarterly (90d)', false, 20),
      ('addon_extra_vehicles', 360, 1920::numeric, 2388::numeric, 'Annual (360d)', false, 30)
    ) AS s(slug, days, price, compare_at, label, is_def, ord)
  LOOP
    SELECT id INTO v_plan_id FROM public.subscription_plans WHERE slug = v_spec.slug;
    CONTINUE WHEN v_plan_id IS NULL;

    UPDATE public.subscription_plan_prices
    SET price_inr = v_spec.price, compare_at_inr = v_spec.compare_at, duration_label = v_spec.label,
        is_default = v_spec.is_def, is_active = true, sort_order = v_spec.ord, updated_at = now()
    WHERE plan_id = v_plan_id AND duration_days = v_spec.days;

    IF NOT FOUND THEN
      INSERT INTO public.subscription_plan_prices
        (plan_id, duration_days, price_inr, compare_at_inr, duration_label, is_default, is_active, sort_order)
      VALUES (v_plan_id, v_spec.days, v_spec.price, v_spec.compare_at, v_spec.label, v_spec.is_def, true, v_spec.ord);
    END IF;
  END LOOP;

  -- Remove clone-only off-cycle slabs (none expected; guarded for replays)
  UPDATE public.subscription_plan_prices spp
  SET is_active = false, is_default = false, updated_at = now()
  FROM public.subscription_plans sp
  WHERE sp.id = spp.plan_id
    AND sp.slug IN ('vehicle_booking_starter','addon_extra_vehicles')
    AND spp.duration_days NOT IN (30, 90, 360);
END $$;

COMMIT;
