-- =============================================================================
-- v40-U — Multi-Base Plan Stacking + Dedicated `vehicle_fleet` Vertical
-- Idempotent migration (BEGIN; ... COMMIT;)
-- =============================================================================

BEGIN;

-- =============================================================================
-- A. UPGRADED 3-LAYER + MULTI-BASE `public.get_effective_entitlements`
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_effective_entitlements(
  p_user_id uuid,
  p_listing_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := p_user_id;
  v_is_super_admin boolean := false;
  v_default_plan record;
  v_base_sub record;
  v_addon_rec record;
  v_override_rec record;
  v_override jsonb;
  v_override_exp text;
  v_stack_qty integer := 1;
  v_base_count integer := 0;

  v_base_plan_id uuid := NULL;
  v_has_active_base_plan boolean := false;
  v_has_active_addon boolean := false;
  v_is_free_baseline boolean := true;
  v_status text := 'default_free';
  v_ends_at timestamptz := NULL;
  v_active_base_plan_ids uuid[] := '{}'::uuid[];
  v_active_plan_ids uuid[] := '{}'::uuid[];
  v_active_addon_ids uuid[] := '{}'::uuid[];

  v_allowed_listing_types text[] := '{}'::text[];
  v_allowed_root_keys text[] := '{}'::text[];
  v_allowed_category_ids uuid[] := '{}'::uuid[];
  v_types_arr text[];
  v_row_root_keys text[];
  v_row_category_ids uuid[];

  v_max_listings integer := 1;
  v_max_listings_unlimited boolean := false;
  v_max_real_estate_listings integer := 0;
  v_max_real_estate_unlimited boolean := false;
  v_max_vehicle_listings integer := 0;
  v_max_vehicle_unlimited boolean := false;
  v_max_marketplace_items integer := 0;
  v_max_marketplace_unlimited boolean := false;
  v_max_menu_items integer := 0;
  v_max_menu_unlimited boolean := false;
  v_max_bookable_resources integer := 0;
  v_max_bookable_unlimited boolean := false;
  v_max_staff integer := 0;
  v_max_staff_unlimited boolean := false;
  v_monthly_bulletins integer := 0;
  v_monthly_bulletins_unlimited boolean := false;
  v_max_active_bulletins integer := 0;
  v_max_active_bulletins_unlimited boolean := false;
  v_max_gallery_photos integer := 1;
  v_max_gallery_unlimited boolean := false;
  v_max_360_views integer := 0;
  v_max_360_unlimited boolean := false;
  v_max_youtube_videos_per_listing integer := 0;
  v_max_youtube_videos_unlimited boolean := false;
  v_active_boost_slots integer := 0;
  v_active_boost_unlimited boolean := false;

  v_pnd_dispatch boolean := false;
  v_online_payment boolean := false;
  v_shop_basket_checkout boolean := false;
  v_restaurant_menu_ordering boolean := false;
  v_restaurant_table_booking boolean := false;
  v_print_order boolean := false;
  v_print_custom_digital boolean := false;
  v_real_estate_poly boolean := false;
  v_vehicle_fleet_listings boolean := false;
  v_staffing_enabled boolean := false;
  v_can_post_bulletin boolean := false;
  v_bookings_enabled boolean := false;
  v_hotel_multi_room boolean := false;
  v_seat_builder boolean := false;
  v_panorama_360 boolean := false;
  v_allow_listing_youtube boolean := false;
  v_allow_product_youtube boolean := false;
  v_featured_boost boolean := false;
  v_counter_qr_posters boolean := false;
  v_inventory_sku_scan boolean := false;
  v_pos_barcode_billing boolean := false;
  v_qr_checkin_gate boolean := false;
  v_pos_counter boolean := false;
  v_auto_verify_listings boolean := false;
  v_auto_verify_bulletins boolean := false;

  v_booking_modules jsonb := '{}'::jsonb;
  v_mod_key text;
  v_mod_val jsonb;
  v_prev_mod jsonb;
  v_mod_enabled boolean;
  v_mod_prev_unlim boolean;
  v_mod_new_unlim boolean;
  v_mod_prev_lim integer;
  v_mod_new_lim integer;
  v_mod_merged_lim jsonb;

  v_quota_scopes jsonb := jsonb_build_object(
    'account_wide', jsonb_build_array(
      'max_listings',
      'max_real_estate_listings',
      'max_vehicle_listings',
      'monthly_bulletin_posts',
      'max_active_bulletins',
      'active_boost_slots',
      'max_staff_members'
    ),
    'per_listing', jsonb_build_array(
      'max_gallery_photos',
      'max_360_views',
      'max_youtube_videos_per_listing',
      'max_marketplace_items',
      'max_menu_items',
      'max_bookable_resources'
    )
  );

  v_ent jsonb;
  v_lim jsonb;
  v_feat jsonb;
  v_raw text;
  v_num integer;
  v_row_mkt_num integer;
  v_row_mkt_unlim boolean;
  v_row_bul_num integer;
  v_row_bul_unlim boolean;
  v_scanner_flags jsonb;
BEGIN
  IF v_user_id IS NULL AND p_listing_id IS NOT NULL THEN
    SELECT l.owner_id INTO v_user_id
    FROM public.listings l
    WHERE l.id = p_listing_id
    LIMIT 1;
  END IF;

  IF v_user_id IS NOT NULL THEN
    SELECT (lower(COALESCE(role, '')) = 'super_admin')
      INTO v_is_super_admin
    FROM public.profiles
    WHERE id = v_user_id;
  END IF;

  IF COALESCE(v_is_super_admin, false) THEN
    RETURN jsonb_build_object(
      'allowed_listing_types', to_jsonb(ARRAY['shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay', 'vehicle_fleet', 'print_digital', 'real_estate', 'general', 'public_civic']::text[]),
      'allowed_root_keys', to_jsonb(ARRAY['*']::text[]),
      'allowed_category_ids', '[]'::jsonb,
      'max_listings', NULL,
      'max_real_estate_listings', NULL,
      'max_vehicle_listings', NULL,
      'max_marketplace_items', NULL,
      'max_menu_items', NULL,
      'max_bookable_resources', NULL,
      'max_gallery_photos', NULL,
      'max_360_views', NULL,
      'allow_listing_youtube', true,
      'max_youtube_videos_per_listing', NULL,
      'monthly_bulletin_posts', NULL,
      'max_active_bulletins', NULL,
      'active_boost_slots', NULL,
      'pnd_dispatch', jsonb_build_object('enabled', true, 'limit', NULL),
      'online_payment', jsonb_build_object('enabled', true, 'limit', NULL),
      'print_order', jsonb_build_object('enabled', true, 'limit', NULL),
      'real_estate_poly', jsonb_build_object('enabled', true, 'limit', NULL),
      'staffing', jsonb_build_object('enabled', true, 'limit', NULL, 'max_staff', NULL),
      'bulletins', jsonb_build_object('enabled', true, 'limit', NULL, 'monthly_limit', NULL),
      'bookings', jsonb_build_object('enabled', true, 'limit', NULL, 'modules', '{}'::jsonb),
      'panorama_360', jsonb_build_object('enabled', true, 'limit', NULL, 'max_per_listing', NULL),
      'youtube_embeds', jsonb_build_object('enabled', true, 'max_per_listing', NULL, 'allow_on_products', true),
      'featured_boost', jsonb_build_object('enabled', true, 'limit', NULL, 'monthly_limit', NULL),
      'pos_counter', jsonb_build_object('enabled', true),
      'can_use_pos', true,
      'can_accept_bookings', true,
      'can_use_seat_builder', true,
      'can_post_bulletin', true,
      'auto_verify_listings', true,
      'auto_verify_bulletins', true,
      'counter_qr_posters', true,
      'inventory_sku_scan', true,
      'pos_barcode_billing', true,
      'qr_checkin_gate', true,
      'is_free_baseline', false,
      'has_active_subscription', true,
      'subscription_status', 'super_admin',
      'ends_at', NULL,
      'is_super_admin_bypass', true,
      'base_plan_id', NULL,
      'active_base_plan_ids', '[]'::jsonb,
      'active_plan_ids', '[]'::jsonb,
      'active_addon_ids', '[]'::jsonb,
      'quota_scopes', v_quota_scopes,
      'features', jsonb_build_object(
        'pick_n_drop_dispatch', true,
        'pick_n_drop_merchant_dispatch', true,
        'online_payment', true,
        'online_payments', true,
        'shop_basket_checkout', true,
        'restaurant_menu_ordering', true,
        'restaurant_table_booking', true,
        'print_online_orders', true,
        'print_custom_digital', true,
        'booking_slots', true,
        'table_bookings', true,
        'hotel_multi_room', true,
        'seat_builder', true,
        'real_estate_polygon', true,
        'real_estate_polygon_overlay', true,
        'vehicle_fleet_listings', true,
        'staff_delegation', true,
        'bulletin_posting', true,
        'panorama_360', true,
        'panorama_360_showcase', true,
        'listing_youtube_embeds', true,
        'product_youtube_embeds', true,
        'featured_boost', true,
        'featured_map_pin', true,
        'featured_slot_requests', true,
        'counter_qr_posters', true,
        'inventory_sku_scan', true,
        'pos_barcode_billing', true,
        'qr_checkin_gate', true,
        'pos_counter', true,
        'can_use_pos', true,
        'auto_verify_listings', true,
        'auto_verify_bulletins', true
      ),
      'limits', jsonb_build_object(
        'max_listings', -1,
        'max_active_listings', -1,
        'max_real_estate_listings', -1,
        'max_vehicle_listings', -1,
        'max_marketplace_items', -1,
        'max_catalogue_items', -1,
        'max_menu_items', -1,
        'max_bookable_resources', -1,
        'max_booking_resources', -1,
        'max_staff_members', -1,
        'max_monthly_bulletins', -1,
        'max_active_bulletins', -1,
        'max_gallery_photos', -1,
        'max_media_per_listing', -1,
        'max_360_views', -1,
        'max_360_panoramas', -1,
        'max_youtube_videos_per_listing', -1,
        'active_boost_slots', -1,
        'max_featured_requests_per_month', -1
      )
    );
  END IF;

  -- Layer 1: Combine ALL active/trialing Base Plans (is_addon = false)
  IF v_user_id IS NOT NULL THEN
    v_max_listings := 0;
    v_max_gallery_photos := 0;

    FOR v_base_sub IN
      SELECT
        us.id AS subscription_id,
        us.plan_id,
        us.status,
        COALESCE(us.ends_at, us.expires_at) AS effective_ends_at,
        sp.entitlements,
        sp.limits,
        sp.features,
        sp.applicable_root_keys,
        sp.applicable_category_ids,
        sp.can_use_pos,
        sp.can_accept_bookings,
        sp.can_use_seat_builder,
        sp.can_post_bulletin,
        sp.max_bookable_resources,
        sp.max_gallery_photos,
        sp.max_360_views,
        sp.allow_listing_youtube,
        sp.max_youtube_videos_per_listing,
        sp.monthly_bulletin_posts,
        sp.max_monthly_posts,
        sp.max_active_bulletins
      FROM public.user_subscriptions us
      JOIN public.subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = v_user_id
        AND COALESCE(sp.is_addon, false) = false
        AND us.status IN ('active', 'trialing')
        AND (COALESCE(us.ends_at, us.expires_at) IS NULL OR COALESCE(us.ends_at, us.expires_at) > now())
        AND (p_listing_id IS NULL OR us.listing_id IS NULL OR us.listing_id = p_listing_id)
        AND public._v21a_plan_scope_matches_listing(p_listing_id, sp.applicable_root_keys, sp.applicable_category_ids)
      ORDER BY
        CASE WHEN us.status = 'active' THEN 0 ELSE 1 END,
        COALESCE(us.ends_at, us.expires_at) DESC NULLS FIRST,
        us.created_at DESC
    LOOP
      v_base_count := v_base_count + 1;
      v_has_active_base_plan := true;
      v_is_free_baseline := false;

      IF v_base_count = 1 THEN
        v_base_plan_id := v_base_sub.plan_id;
        v_status := v_base_sub.status;
        v_ends_at := v_base_sub.effective_ends_at;
      END IF;

      IF NOT (v_base_sub.plan_id = ANY(v_active_base_plan_ids)) THEN
        v_active_base_plan_ids := array_append(v_active_base_plan_ids, v_base_sub.plan_id);
      END IF;
      IF NOT (v_base_sub.plan_id = ANY(v_active_plan_ids)) THEN
        v_active_plan_ids := array_append(v_active_plan_ids, v_base_sub.plan_id);
      END IF;

      v_ent := COALESCE(v_base_sub.entitlements, '{}'::jsonb);
      v_lim := COALESCE(v_base_sub.limits, '{}'::jsonb);
      v_feat := COALESCE(v_base_sub.features, '{}'::jsonb);

      v_row_root_keys := COALESCE(v_base_sub.applicable_root_keys, '{}'::text[]);
      IF '*' = ANY(v_row_root_keys) OR '*' = ANY(v_allowed_root_keys) THEN
        v_allowed_root_keys := ARRAY['*']::text[];
      ELSIF cardinality(v_row_root_keys) > 0 THEN
        SELECT COALESCE(array_agg(DISTINCT x), '{}'::text[])
          INTO v_allowed_root_keys
        FROM unnest(COALESCE(v_allowed_root_keys, '{}'::text[]) || v_row_root_keys) AS x
        WHERE x IS NOT NULL AND x <> '';
      END IF;

      v_row_category_ids := COALESCE(v_base_sub.applicable_category_ids, '{}'::uuid[]);
      IF cardinality(v_row_category_ids) > 0 THEN
        SELECT COALESCE(array_agg(DISTINCT x), '{}'::uuid[])
          INTO v_allowed_category_ids
        FROM unnest(COALESCE(v_allowed_category_ids, '{}'::uuid[]) || v_row_category_ids) AS x
        WHERE x IS NOT NULL;
      END IF;

      IF jsonb_typeof(v_ent -> 'allowed_listing_types') = 'array' THEN
        SELECT COALESCE(array_agg(x), '{}'::text[]) INTO v_types_arr
        FROM jsonb_array_elements_text(v_ent -> 'allowed_listing_types') AS x;
        IF cardinality(v_types_arr) > 0 THEN
          SELECT COALESCE(array_agg(DISTINCT x), '{}'::text[])
            INTO v_allowed_listing_types
          FROM unnest(COALESCE(v_allowed_listing_types, '{}'::text[]) || v_types_arr) AS x
          WHERE x IS NOT NULL AND x <> '';
        END IF;
      END IF;

      -- ACCOUNT-WIDE QUOTAS (SUM, sticky Unlimited)
      IF NOT v_max_listings_unlimited THEN
        v_raw := COALESCE(v_ent ->> 'max_listings', v_lim ->> 'max_listings', v_lim ->> 'max_active_listings');
        IF (v_ent ? 'max_listings' AND jsonb_typeof(v_ent -> 'max_listings') = 'null')
           OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
          v_max_listings_unlimited := true; v_max_listings := -1;
        ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
          v_max_listings := v_max_listings + v_raw::integer;
        ELSE
          v_max_listings := v_max_listings + 1;
        END IF;
      END IF;

      IF NOT v_max_real_estate_unlimited THEN
        v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_lim ->> 'max_real_estate_listings');
        IF (v_ent ? 'max_real_estate_listings' AND jsonb_typeof(v_ent -> 'max_real_estate_listings') = 'null')
           OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
          v_max_real_estate_unlimited := true; v_max_real_estate_listings := -1;
        ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
          v_max_real_estate_listings := v_max_real_estate_listings + v_raw::integer;
        END IF;
      END IF;

      IF NOT v_max_vehicle_unlimited THEN
        IF (v_ent ? 'max_vehicle_listings' AND jsonb_typeof(v_ent -> 'max_vehicle_listings') = 'null')
           OR (jsonb_typeof(v_ent -> 'vehicles') = 'object' AND COALESCE((v_ent #>> '{vehicles,enabled}')::boolean, false) = true AND (v_ent -> 'vehicles') ? 'limit' AND jsonb_typeof(v_ent #> '{vehicles,limit}') = 'null') THEN
          v_max_vehicle_unlimited := true; v_max_vehicle_listings := -1; v_vehicle_fleet_listings := true;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_vehicle_listings', v_lim ->> 'max_vehicle_listings', v_lim ->> 'max_vehicles', v_ent #>> '{vehicles,limit}');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_max_vehicle_unlimited := true; v_max_vehicle_listings := -1; v_vehicle_fleet_listings := true;
            ELSIF v_num > 0 THEN
              v_max_vehicle_listings := v_max_vehicle_listings + v_num; v_vehicle_fleet_listings := true;
            END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_max_staff_unlimited THEN
        v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_ent #>> '{staffing,limit}', v_lim ->> 'max_staff_members');
        IF (jsonb_typeof(v_ent -> 'staffing') = 'object' AND COALESCE((v_ent #>> '{staffing,enabled}')::boolean, false) = true AND (
              ((v_ent -> 'staffing') ? 'max_staff' AND jsonb_typeof(v_ent #> '{staffing,max_staff}') = 'null')
              OR ((v_ent -> 'staffing') ? 'limit' AND jsonb_typeof(v_ent #> '{staffing,limit}') = 'null')
            ))
           OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
          v_max_staff_unlimited := true; v_max_staff := -1;
        ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
          v_max_staff := v_max_staff + v_raw::integer;
        END IF;
      END IF;

      v_row_bul_unlim := false; v_row_bul_num := 0;
      v_raw := COALESCE(v_ent #>> '{bulletins,monthly_limit}', v_ent #>> '{bulletins,limit}', v_lim ->> 'max_monthly_bulletins', v_base_sub.monthly_bulletin_posts::text, v_base_sub.max_monthly_posts::text);
      IF (jsonb_typeof(v_ent -> 'bulletins') = 'object' AND COALESCE((v_ent #>> '{bulletins,enabled}')::boolean, false) = true AND (
            ((v_ent -> 'bulletins') ? 'monthly_limit' AND jsonb_typeof(v_ent #> '{bulletins,monthly_limit}') = 'null')
            OR ((v_ent -> 'bulletins') ? 'limit' AND jsonb_typeof(v_ent #> '{bulletins,limit}') = 'null')
          ))
         OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_row_bul_unlim := true; v_monthly_bulletins_unlimited := true; v_monthly_bulletins := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
        v_row_bul_num := v_raw::integer;
        IF NOT v_monthly_bulletins_unlimited THEN v_monthly_bulletins := v_monthly_bulletins + v_row_bul_num; END IF;
      END IF;

      v_raw := COALESCE(v_lim ->> 'max_active_bulletins', v_base_sub.max_active_bulletins::text);
      IF (v_lim ? 'max_active_bulletins' AND jsonb_typeof(v_lim -> 'max_active_bulletins') = 'null')
         OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_active_bulletins_unlimited := true; v_max_active_bulletins := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
        IF NOT v_max_active_bulletins_unlimited THEN v_max_active_bulletins := v_max_active_bulletins + v_raw::integer; END IF;
      ELSIF v_row_bul_unlim THEN
        v_max_active_bulletins_unlimited := true; v_max_active_bulletins := -1;
      ELSIF NOT v_max_active_bulletins_unlimited THEN
        v_max_active_bulletins := v_max_active_bulletins + v_row_bul_num;
      END IF;

      IF NOT v_active_boost_unlimited THEN
        v_raw := COALESCE(v_ent #>> '{featured_boost,monthly_limit}', v_ent #>> '{featured_boost,limit}', v_lim ->> 'active_boost_slots', v_lim ->> 'max_featured_requests_per_month');
        IF (jsonb_typeof(v_ent -> 'featured_boost') = 'object' AND COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, false) = true AND (
              ((v_ent -> 'featured_boost') ? 'monthly_limit' AND jsonb_typeof(v_ent #> '{featured_boost,monthly_limit}') = 'null')
              OR ((v_ent -> 'featured_boost') ? 'limit' AND jsonb_typeof(v_ent #> '{featured_boost,limit}') = 'null')
            ))
           OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
          v_active_boost_unlimited := true; v_active_boost_slots := -1;
        ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
          v_active_boost_slots := v_active_boost_slots + v_raw::integer;
        END IF;
      END IF;

      -- PER-LISTING CAPS (GREATEST, sticky Unlimited)
      IF NOT v_max_gallery_unlimited THEN
        v_raw := COALESCE(v_ent ->> 'max_gallery_photos', v_lim ->> 'max_gallery_photos', v_lim ->> 'max_media_per_listing', v_base_sub.max_gallery_photos::text);
        IF (v_ent ? 'max_gallery_photos' AND jsonb_typeof(v_ent -> 'max_gallery_photos') = 'null')
           OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
          v_max_gallery_unlimited := true; v_max_gallery_photos := -1;
        ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
          v_max_gallery_photos := GREATEST(v_max_gallery_photos, v_raw::integer);
        ELSE
          v_max_gallery_photos := GREATEST(v_max_gallery_photos, 8);
        END IF;
      END IF;

      IF NOT v_max_360_unlimited THEN
        v_raw := COALESCE(v_ent ->> 'max_360_views', v_ent #>> '{panorama_360,max_per_listing}', v_ent #>> '{panorama_360,limit}', v_lim ->> 'max_360_views', v_lim ->> 'max_360_panoramas', v_base_sub.max_360_views::text);
        IF (v_ent ? 'max_360_views' AND jsonb_typeof(v_ent -> 'max_360_views') = 'null')
           OR (jsonb_typeof(v_ent -> 'panorama_360') = 'object' AND COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, false) = true AND (v_ent -> 'panorama_360') ? 'max_per_listing' AND jsonb_typeof(v_ent #> '{panorama_360,max_per_listing}') = 'null')
           OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
          v_max_360_unlimited := true; v_max_360_views := -1;
        ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
          v_max_360_views := GREATEST(v_max_360_views, v_raw::integer);
        END IF;
      END IF;

      IF NOT v_max_youtube_videos_unlimited THEN
        v_raw := COALESCE(v_ent ->> 'max_youtube_videos_per_listing', v_ent #>> '{youtube_embeds,max_per_listing}', v_lim ->> 'max_youtube_videos_per_listing', v_base_sub.max_youtube_videos_per_listing::text);
        IF (v_ent ? 'max_youtube_videos_per_listing' AND jsonb_typeof(v_ent -> 'max_youtube_videos_per_listing') = 'null')
           OR (jsonb_typeof(v_ent -> 'youtube_embeds') = 'object' AND COALESCE((v_ent #>> '{youtube_embeds,enabled}')::boolean, false) = true AND (v_ent -> 'youtube_embeds') ? 'max_per_listing' AND jsonb_typeof(v_ent #> '{youtube_embeds,max_per_listing}') = 'null')
           OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
          v_max_youtube_videos_unlimited := true; v_max_youtube_videos_per_listing := -1;
        ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
          v_max_youtube_videos_per_listing := GREATEST(v_max_youtube_videos_per_listing, v_raw::integer);
        END IF;
      END IF;

      v_row_mkt_unlim := false; v_row_mkt_num := 0;
      v_raw := COALESCE(v_ent ->> 'max_marketplace_items', v_lim ->> 'max_marketplace_items', v_lim ->> 'max_catalogue_items');
      IF (v_ent ? 'max_marketplace_items' AND jsonb_typeof(v_ent -> 'max_marketplace_items') = 'null')
         OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_row_mkt_unlim := true; v_max_marketplace_unlimited := true; v_max_marketplace_items := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
        v_row_mkt_num := v_raw::integer;
        IF NOT v_max_marketplace_unlimited THEN v_max_marketplace_items := GREATEST(v_max_marketplace_items, v_row_mkt_num); END IF;
      END IF;

      IF NOT v_max_menu_unlimited THEN
        v_raw := COALESCE(v_lim ->> 'max_menu_items', v_ent ->> 'max_menu_items');
        IF (v_ent ? 'max_menu_items' AND jsonb_typeof(v_ent -> 'max_menu_items') = 'null')
           OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
          v_max_menu_unlimited := true; v_max_menu_items := -1;
        ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
          v_max_menu_items := GREATEST(v_max_menu_items, v_raw::integer);
        ELSIF v_row_mkt_unlim THEN
          v_max_menu_unlimited := true; v_max_menu_items := -1;
        ELSE
          v_max_menu_items := GREATEST(v_max_menu_items, v_row_mkt_num);
        END IF;
      END IF;

      IF NOT v_max_bookable_unlimited THEN
        v_raw := COALESCE(v_ent #>> '{bookings,limit}', v_lim ->> 'max_bookable_resources', v_lim ->> 'max_booking_resources', v_base_sub.max_bookable_resources::text);
        IF (jsonb_typeof(v_ent -> 'bookings') = 'object' AND COALESCE((v_ent #>> '{bookings,enabled}')::boolean, false) = true AND (v_ent -> 'bookings') ? 'limit' AND jsonb_typeof(v_ent #> '{bookings,limit}') = 'null')
           OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
          v_max_bookable_unlimited := true; v_max_bookable_resources := -1;
        ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
          v_max_bookable_resources := GREATEST(v_max_bookable_resources, v_raw::integer);
        END IF;
      END IF;

      -- BOOLEAN FLAGS (OR across Base Plans)
      v_pos_counter := v_pos_counter OR COALESCE(v_base_sub.can_use_pos, (v_ent #>> '{pos_counter,enabled}')::boolean, (v_ent ->> 'can_use_pos')::boolean, (v_feat ->> 'pos_counter')::boolean, (v_feat ->> 'can_use_pos')::boolean, false);
      v_bookings_enabled := v_bookings_enabled OR COALESCE((v_ent #>> '{bookings,enabled}')::boolean, (v_feat ->> 'booking_slots')::boolean, (v_feat ->> 'table_bookings')::boolean, v_base_sub.can_accept_bookings, false);
      v_seat_builder := v_seat_builder OR COALESCE(v_base_sub.can_use_seat_builder, (v_feat ->> 'seat_builder')::boolean, false);
      v_can_post_bulletin := v_can_post_bulletin OR COALESCE((v_ent #>> '{bulletins,enabled}')::boolean, (v_feat ->> 'bulletin_posting')::boolean, v_base_sub.can_post_bulletin, false);
      v_pnd_dispatch := v_pnd_dispatch OR COALESCE((v_ent #>> '{pnd_dispatch,enabled}')::boolean, (v_feat ->> 'pick_n_drop_dispatch')::boolean, (v_feat ->> 'pick_n_drop_merchant_dispatch')::boolean, false);
      v_online_payment := v_online_payment OR COALESCE((v_ent #>> '{online_payment,enabled}')::boolean, (v_feat ->> 'online_payment')::boolean, (v_feat ->> 'online_payments')::boolean, false);
      v_shop_basket_checkout := v_shop_basket_checkout OR COALESCE((v_feat ->> 'shop_basket_checkout')::boolean, v_row_mkt_unlim OR v_row_mkt_num > 0);
      v_restaurant_menu_ordering := v_restaurant_menu_ordering OR COALESCE((v_feat ->> 'restaurant_menu_ordering')::boolean, false);
      v_restaurant_table_booking := v_restaurant_table_booking OR COALESCE((v_feat ->> 'restaurant_table_booking')::boolean, false);
      v_print_order := v_print_order OR COALESCE((v_ent #>> '{print_order,enabled}')::boolean, (v_feat ->> 'print_online_orders')::boolean, false);
      v_print_custom_digital := v_print_custom_digital OR COALESCE((v_feat ->> 'print_custom_digital')::boolean, false);
      v_real_estate_poly := v_real_estate_poly OR COALESCE((v_ent #>> '{real_estate_poly,enabled}')::boolean, (v_feat ->> 'real_estate_polygon')::boolean, (v_feat ->> 'real_estate_polygon_overlay')::boolean, false);
      v_vehicle_fleet_listings := v_vehicle_fleet_listings OR COALESCE((v_feat ->> 'vehicle_fleet_listings')::boolean, (v_ent ->> 'vehicle_fleet_listings')::boolean, (v_ent #>> '{vehicles,enabled}')::boolean, false) OR ('vehicle_fleet' = ANY(v_row_root_keys)) OR ('vehicles' = ANY(v_row_root_keys));
      v_staffing_enabled := v_staffing_enabled OR COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_feat ->> 'staff_delegation')::boolean, false);
      v_hotel_multi_room := v_hotel_multi_room OR COALESCE((v_feat ->> 'hotel_multi_room')::boolean, false);
      v_panorama_360 := v_panorama_360 OR COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, (v_feat ->> 'panorama_360')::boolean, (v_feat ->> 'panorama_360_showcase')::boolean, false);
      v_allow_listing_youtube := v_allow_listing_youtube OR COALESCE(v_base_sub.allow_listing_youtube, false) OR COALESCE((v_ent ->> 'allow_listing_youtube')::boolean, (v_ent #>> '{youtube_embeds,enabled}')::boolean, (v_feat ->> 'listing_youtube_embeds')::boolean, false);
      v_allow_product_youtube := v_allow_product_youtube OR v_allow_listing_youtube OR COALESCE((v_ent #>> '{youtube_embeds,allow_on_products}')::boolean, (v_feat ->> 'product_youtube_embeds')::boolean, false);
      v_featured_boost := v_featured_boost OR COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, (v_feat ->> 'featured_boost')::boolean, (v_feat ->> 'featured_map_pin')::boolean, (v_feat ->> 'featured_slot_requests')::boolean, false);
      v_counter_qr_posters := v_counter_qr_posters OR COALESCE((v_feat ->> 'counter_qr_posters')::boolean, (v_ent ->> 'counter_qr_posters')::boolean, true);
      v_inventory_sku_scan := v_inventory_sku_scan OR COALESCE((v_feat ->> 'inventory_sku_scan')::boolean, (v_ent ->> 'inventory_sku_scan')::boolean, false);
      v_pos_barcode_billing := v_pos_barcode_billing OR COALESCE((v_feat ->> 'pos_barcode_billing')::boolean, (v_ent ->> 'pos_barcode_billing')::boolean, false);
      v_qr_checkin_gate := v_qr_checkin_gate OR COALESCE((v_feat ->> 'qr_checkin_gate')::boolean, (v_ent ->> 'qr_checkin_gate')::boolean, false);
      v_auto_verify_listings := v_auto_verify_listings OR COALESCE((v_ent ->> 'auto_verify_listings')::boolean, (v_feat ->> 'auto_verify_listings')::boolean, false);
      v_auto_verify_bulletins := v_auto_verify_bulletins OR COALESCE((v_ent ->> 'auto_verify_bulletins')::boolean, (v_feat ->> 'auto_verify_bulletins')::boolean, false);

      -- Deep-merge bookings.modules across Base Plans
      IF jsonb_typeof(v_ent #> '{bookings,modules}') = 'object' THEN
        FOR v_mod_key, v_mod_val IN SELECT key, value FROM jsonb_each(v_ent #> '{bookings,modules}')
        LOOP
          CONTINUE WHEN jsonb_typeof(v_mod_val) <> 'object';
          v_prev_mod := COALESCE(v_booking_modules -> v_mod_key, '{}'::jsonb);
          v_mod_enabled := COALESCE((v_prev_mod ->> 'enabled')::boolean, false) OR COALESCE((v_mod_val ->> 'enabled')::boolean, false);
          v_mod_prev_unlim := COALESCE((v_prev_mod ->> 'enabled')::boolean, false)
            AND (NOT (v_prev_mod ? 'limit') OR jsonb_typeof(v_prev_mod -> 'limit') = 'null'
                 OR ((v_prev_mod ->> 'limit') ~ '^-?[0-9]+$' AND ((v_prev_mod ->> 'limit')::integer < 0 OR (v_prev_mod ->> 'limit')::integer >= 9999)));
          v_mod_new_unlim := COALESCE((v_mod_val ->> 'enabled')::boolean, false)
            AND (((v_mod_val ? 'limit') AND jsonb_typeof(v_mod_val -> 'limit') = 'null')
                 OR ((v_mod_val ->> 'limit') ~ '^-?[0-9]+$' AND ((v_mod_val ->> 'limit')::integer < 0 OR (v_mod_val ->> 'limit')::integer >= 9999)));
          v_mod_prev_lim := CASE WHEN (v_prev_mod ->> 'limit') ~ '^[0-9]+$' THEN (v_prev_mod ->> 'limit')::integer ELSE 0 END;
          v_mod_new_lim := CASE WHEN (v_mod_val ->> 'limit') ~ '^[0-9]+$' THEN (v_mod_val ->> 'limit')::integer ELSE 0 END;

          IF NOT v_mod_enabled THEN v_mod_merged_lim := '0'::jsonb;
          ELSIF v_mod_prev_unlim OR v_mod_new_unlim THEN v_mod_merged_lim := 'null'::jsonb;
          ELSE v_mod_merged_lim := to_jsonb(GREATEST(v_mod_prev_lim, v_mod_new_lim));
          END IF;

          v_booking_modules := v_booking_modules || jsonb_build_object(v_mod_key, jsonb_build_object('enabled', v_mod_enabled, 'limit', v_mod_merged_lim));
        END LOOP;
      END IF;
    END LOOP;
  END IF;

  -- Fallback to Default Free Tier when no active/trialing Base Plan matched
  IF NOT v_has_active_base_plan THEN
    SELECT * INTO v_default_plan
    FROM public.subscription_plans sp
    WHERE sp.is_default_free = true AND sp.is_active = true AND COALESCE(sp.is_archived, false) = false
    ORDER BY sp.created_at ASC LIMIT 1;

    IF v_default_plan.id IS NOT NULL THEN
      v_base_plan_id := v_default_plan.id;
      v_ent := COALESCE(v_default_plan.entitlements, '{}'::jsonb);
      v_lim := COALESCE(v_default_plan.limits, '{}'::jsonb);
      v_feat := COALESCE(v_default_plan.features, '{}'::jsonb);
      v_allowed_root_keys := COALESCE(v_default_plan.applicable_root_keys, '{}'::text[]);
      v_allowed_category_ids := COALESCE(v_default_plan.applicable_category_ids, '{}'::uuid[]);

      v_pos_counter := COALESCE(v_default_plan.can_use_pos, (v_ent #>> '{pos_counter,enabled}')::boolean, (v_ent ->> 'can_use_pos')::boolean, (v_feat ->> 'pos_counter')::boolean, (v_feat ->> 'can_use_pos')::boolean, false);
      v_bookings_enabled := COALESCE((v_ent #>> '{bookings,enabled}')::boolean, (v_feat ->> 'booking_slots')::boolean, (v_feat ->> 'table_bookings')::boolean, v_default_plan.can_accept_bookings, false);
      v_seat_builder := COALESCE(v_default_plan.can_use_seat_builder, (v_feat ->> 'seat_builder')::boolean, false);
      v_can_post_bulletin := COALESCE((v_ent #>> '{bulletins,enabled}')::boolean, (v_feat ->> 'bulletin_posting')::boolean, v_default_plan.can_post_bulletin, false);
      v_max_gallery_photos := COALESCE(v_default_plan.max_gallery_photos, 1);
      v_max_360_views := COALESCE(v_default_plan.max_360_views, 0);
      v_max_youtube_videos_per_listing := COALESCE(v_default_plan.max_youtube_videos_per_listing, 0);
      IF v_max_youtube_videos_per_listing < 0 OR v_max_youtube_videos_per_listing >= 9999 THEN
        v_max_youtube_videos_unlimited := true; v_max_youtube_videos_per_listing := -1;
      END IF;
      v_allow_listing_youtube := COALESCE(v_default_plan.allow_listing_youtube, false);
      v_max_bookable_resources := COALESCE(v_default_plan.max_bookable_resources, 0);
      v_monthly_bulletins := COALESCE(v_default_plan.monthly_bulletin_posts, v_default_plan.max_monthly_posts, 0);
      v_max_active_bulletins := COALESCE(v_default_plan.max_active_bulletins, v_monthly_bulletins, 0);
    ELSE
      v_ent := '{}'::jsonb; v_lim := '{}'::jsonb; v_feat := '{}'::jsonb;
      v_max_listings := 1; v_max_gallery_photos := 1;
    END IF;

    IF jsonb_typeof(v_ent -> 'allowed_listing_types') = 'array' THEN
      SELECT COALESCE(array_agg(x), '{}'::text[]) INTO v_allowed_listing_types
      FROM jsonb_array_elements_text(v_ent -> 'allowed_listing_types') AS x;
    END IF;

    v_raw := COALESCE(v_ent ->> 'max_listings', v_lim ->> 'max_listings', v_lim ->> 'max_active_listings');
    IF (v_ent ? 'max_listings' AND jsonb_typeof(v_ent -> 'max_listings') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_listings_unlimited := true; v_max_listings := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_listings := v_raw::integer; END IF;

    v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_lim ->> 'max_real_estate_listings');
    IF (v_ent ? 'max_real_estate_listings' AND jsonb_typeof(v_ent -> 'max_real_estate_listings') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_real_estate_unlimited := true; v_max_real_estate_listings := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_real_estate_listings := v_raw::integer;
    ELSE v_max_real_estate_listings := 0; END IF;

    v_raw := COALESCE(v_ent ->> 'max_vehicle_listings', v_lim ->> 'max_vehicle_listings', v_lim ->> 'max_vehicles', v_ent #>> '{vehicles,limit}');
    IF (v_ent ? 'max_vehicle_listings' AND jsonb_typeof(v_ent -> 'max_vehicle_listings') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_vehicle_unlimited := true; v_max_vehicle_listings := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_vehicle_listings := v_raw::integer;
    ELSE v_max_vehicle_listings := 0; END IF;

    v_raw := COALESCE(v_ent ->> 'max_marketplace_items', v_lim ->> 'max_marketplace_items', v_lim ->> 'max_catalogue_items');
    IF (v_ent ? 'max_marketplace_items' AND jsonb_typeof(v_ent -> 'max_marketplace_items') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_marketplace_unlimited := true; v_max_marketplace_items := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_marketplace_items := v_raw::integer; END IF;

    v_raw := COALESCE(v_lim ->> 'max_menu_items', v_ent ->> 'max_menu_items');
    IF (v_ent ? 'max_menu_items' AND jsonb_typeof(v_ent -> 'max_menu_items') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_menu_unlimited := true; v_max_menu_items := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_menu_items := v_raw::integer;
    ELSIF v_max_marketplace_unlimited THEN v_max_menu_unlimited := true; v_max_menu_items := -1;
    ELSE v_max_menu_items := v_max_marketplace_items; END IF;

    v_raw := COALESCE(v_ent #>> '{bookings,limit}', v_lim ->> 'max_bookable_resources', v_lim ->> 'max_booking_resources');
    IF (jsonb_typeof(v_ent -> 'bookings') = 'object' AND COALESCE((v_ent #>> '{bookings,enabled}')::boolean, false) = true AND (v_ent -> 'bookings') ? 'limit' AND jsonb_typeof(v_ent #> '{bookings,limit}') = 'null')
       OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_bookable_unlimited := true; v_max_bookable_resources := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_bookable_resources := v_raw::integer; END IF;

    v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_ent #>> '{staffing,limit}', v_lim ->> 'max_staff_members');
    IF (jsonb_typeof(v_ent -> 'staffing') = 'object' AND COALESCE((v_ent #>> '{staffing,enabled}')::boolean, false) = true AND (((v_ent -> 'staffing') ? 'max_staff' AND jsonb_typeof(v_ent #> '{staffing,max_staff}') = 'null') OR ((v_ent -> 'staffing') ? 'limit' AND jsonb_typeof(v_ent #> '{staffing,limit}') = 'null')))
       OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_staff_unlimited := true; v_max_staff := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_staff := v_raw::integer; END IF;

    v_raw := COALESCE(v_ent #>> '{bulletins,monthly_limit}', v_ent #>> '{bulletins,limit}', v_lim ->> 'max_monthly_bulletins');
    IF (jsonb_typeof(v_ent -> 'bulletins') = 'object' AND COALESCE((v_ent #>> '{bulletins,enabled}')::boolean, false) = true AND (((v_ent -> 'bulletins') ? 'monthly_limit' AND jsonb_typeof(v_ent #> '{bulletins,monthly_limit}') = 'null') OR ((v_ent -> 'bulletins') ? 'limit' AND jsonb_typeof(v_ent #> '{bulletins,limit}') = 'null')))
       OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_monthly_bulletins_unlimited := true; v_monthly_bulletins := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_monthly_bulletins := v_raw::integer; END IF;

    v_raw := COALESCE(v_lim ->> 'max_active_bulletins', v_monthly_bulletins::text);
    IF (v_lim ? 'max_active_bulletins' AND jsonb_typeof(v_lim -> 'max_active_bulletins') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_active_bulletins_unlimited := true; v_max_active_bulletins := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_active_bulletins := v_raw::integer; END IF;

    v_raw := COALESCE(v_ent ->> 'max_gallery_photos', v_lim ->> 'max_gallery_photos', v_lim ->> 'max_media_per_listing');
    IF (v_ent ? 'max_gallery_photos' AND jsonb_typeof(v_ent -> 'max_gallery_photos') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_gallery_unlimited := true; v_max_gallery_photos := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_gallery_photos := v_raw::integer; END IF;

    v_raw := COALESCE(v_ent ->> 'max_360_views', v_ent #>> '{panorama_360,max_per_listing}', v_ent #>> '{panorama_360,limit}', v_lim ->> 'max_360_views', v_lim ->> 'max_360_panoramas');
    IF (v_ent ? 'max_360_views' AND jsonb_typeof(v_ent -> 'max_360_views') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_360_unlimited := true; v_max_360_views := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_360_views := v_raw::integer; END IF;

    v_raw := COALESCE(v_ent ->> 'max_youtube_videos_per_listing', v_ent #>> '{youtube_embeds,max_per_listing}', v_lim ->> 'max_youtube_videos_per_listing');
    IF (v_ent ? 'max_youtube_videos_per_listing' AND jsonb_typeof(v_ent -> 'max_youtube_videos_per_listing') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_max_youtube_videos_unlimited := true; v_max_youtube_videos_per_listing := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_max_youtube_videos_per_listing := v_raw::integer; END IF;

    v_raw := COALESCE(v_ent #>> '{featured_boost,monthly_limit}', v_ent #>> '{featured_boost,limit}', v_lim ->> 'active_boost_slots', v_lim ->> 'max_featured_requests_per_month');
    IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
      v_active_boost_unlimited := true; v_active_boost_slots := -1;
    ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN v_active_boost_slots := v_raw::integer; END IF;

    v_pnd_dispatch := COALESCE((v_ent #>> '{pnd_dispatch,enabled}')::boolean, (v_feat ->> 'pick_n_drop_dispatch')::boolean, (v_feat ->> 'pick_n_drop_merchant_dispatch')::boolean, false);
    v_online_payment := COALESCE((v_ent #>> '{online_payment,enabled}')::boolean, (v_feat ->> 'online_payment')::boolean, (v_feat ->> 'online_payments')::boolean, false);
    v_shop_basket_checkout := COALESCE((v_feat ->> 'shop_basket_checkout')::boolean, v_max_marketplace_unlimited OR v_max_marketplace_items > 0);
    v_restaurant_menu_ordering := COALESCE((v_feat ->> 'restaurant_menu_ordering')::boolean, false);
    v_restaurant_table_booking := COALESCE((v_feat ->> 'restaurant_table_booking')::boolean, false);
    v_print_order := COALESCE((v_ent #>> '{print_order,enabled}')::boolean, (v_feat ->> 'print_online_orders')::boolean, false);
    v_print_custom_digital := COALESCE((v_feat ->> 'print_custom_digital')::boolean, false);
    v_real_estate_poly := COALESCE((v_ent #>> '{real_estate_poly,enabled}')::boolean, (v_feat ->> 'real_estate_polygon')::boolean, (v_feat ->> 'real_estate_polygon_overlay')::boolean, false);
    v_vehicle_fleet_listings := COALESCE((v_feat ->> 'vehicle_fleet_listings')::boolean, (v_ent ->> 'vehicle_fleet_listings')::boolean, (v_ent #>> '{vehicles,enabled}')::boolean, v_max_vehicle_unlimited OR v_max_vehicle_listings > 0);
    v_staffing_enabled := COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_feat ->> 'staff_delegation')::boolean, false);
    v_hotel_multi_room := COALESCE((v_feat ->> 'hotel_multi_room')::boolean, false);
    v_panorama_360 := COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, (v_feat ->> 'panorama_360')::boolean, (v_feat ->> 'panorama_360_showcase')::boolean, false);
    v_allow_listing_youtube := v_allow_listing_youtube OR COALESCE((v_ent ->> 'allow_listing_youtube')::boolean, (v_ent #>> '{youtube_embeds,enabled}')::boolean, (v_feat ->> 'listing_youtube_embeds')::boolean, false);
    v_allow_product_youtube := v_allow_listing_youtube OR COALESCE((v_ent #>> '{youtube_embeds,allow_on_products}')::boolean, (v_feat ->> 'product_youtube_embeds')::boolean, false);
    v_featured_boost := COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, (v_feat ->> 'featured_boost')::boolean, (v_feat ->> 'featured_map_pin')::boolean, (v_feat ->> 'featured_slot_requests')::boolean, false);
    v_counter_qr_posters := COALESCE((v_feat ->> 'counter_qr_posters')::boolean, (v_ent ->> 'counter_qr_posters')::boolean, false);
    v_inventory_sku_scan := COALESCE((v_feat ->> 'inventory_sku_scan')::boolean, (v_ent ->> 'inventory_sku_scan')::boolean, false);
    v_pos_barcode_billing := COALESCE((v_feat ->> 'pos_barcode_billing')::boolean, (v_ent ->> 'pos_barcode_billing')::boolean, false);
    v_qr_checkin_gate := COALESCE((v_feat ->> 'qr_checkin_gate')::boolean, (v_ent ->> 'qr_checkin_gate')::boolean, false);
    v_auto_verify_listings := COALESCE((v_ent ->> 'auto_verify_listings')::boolean, (v_feat ->> 'auto_verify_listings')::boolean, false);
    v_auto_verify_bulletins := COALESCE((v_ent ->> 'auto_verify_bulletins')::boolean, (v_feat ->> 'auto_verify_bulletins')::boolean, false);
    IF jsonb_typeof(v_ent #> '{bookings,modules}') = 'object' THEN
      v_booking_modules := COALESCE(v_ent #> '{bookings,modules}', '{}'::jsonb);
    END IF;
  END IF;

  -- Layer 2: Stack ALL active Add-On Packs (`is_addon = true`, SUM numeric quotas * stack_qty, OR booleans)
  IF v_user_id IS NOT NULL THEN
    FOR v_addon_rec IN
      SELECT
        us.plan_id,
        GREATEST(1, COALESCE(us.stack_quantity, 1)) AS stack_quantity,
        COALESCE(us.ends_at, us.expires_at) AS effective_ends_at,
        sp.entitlements, sp.limits, sp.features,
        sp.can_use_pos, sp.can_use_seat_builder,
        sp.allow_listing_youtube, sp.max_youtube_videos_per_listing
      FROM public.user_subscriptions us
      JOIN public.subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = v_user_id
        AND COALESCE(sp.is_addon, false) = true
        AND us.status IN ('active', 'trialing')
        AND (COALESCE(us.ends_at, us.expires_at) IS NULL OR COALESCE(us.ends_at, us.expires_at) > now())
        AND (p_listing_id IS NULL OR us.listing_id IS NULL OR us.listing_id = p_listing_id)
        AND (COALESCE(sp.inherit_base_audience, true) = true OR public._v21a_plan_scope_matches_listing(p_listing_id, sp.applicable_root_keys, sp.applicable_category_ids))
      ORDER BY us.created_at ASC
    LOOP
      v_has_active_addon := true;
      v_stack_qty := GREATEST(1, COALESCE(v_addon_rec.stack_quantity, 1));
      IF NOT (v_addon_rec.plan_id = ANY(v_active_addon_ids)) THEN v_active_addon_ids := array_append(v_active_addon_ids, v_addon_rec.plan_id); END IF;
      IF NOT (v_addon_rec.plan_id = ANY(v_active_plan_ids)) THEN v_active_plan_ids := array_append(v_active_plan_ids, v_addon_rec.plan_id); END IF;
      IF v_ends_at IS NULL AND v_addon_rec.effective_ends_at IS NOT NULL THEN v_ends_at := v_addon_rec.effective_ends_at; END IF;

      v_ent := COALESCE(v_addon_rec.entitlements, '{}'::jsonb);
      v_lim := COALESCE(v_addon_rec.limits, '{}'::jsonb);
      v_feat := COALESCE(v_addon_rec.features, '{}'::jsonb);

      IF NOT v_max_listings_unlimited THEN
        IF (v_ent ? 'max_listings' AND jsonb_typeof(v_ent -> 'max_listings') = 'null') THEN v_max_listings_unlimited := true; v_max_listings := -1;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_listings', v_lim ->> 'max_listings', v_lim ->> 'max_active_listings');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_max_listings_unlimited := true; v_max_listings := -1;
            ELSIF v_num > 0 THEN v_max_listings := GREATEST(v_max_listings, 0) + (v_num * v_stack_qty); END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_max_real_estate_unlimited THEN
        IF (v_ent ? 'max_real_estate_listings' AND jsonb_typeof(v_ent -> 'max_real_estate_listings') = 'null') THEN v_max_real_estate_unlimited := true; v_max_real_estate_listings := -1;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_lim ->> 'max_real_estate_listings');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_max_real_estate_unlimited := true; v_max_real_estate_listings := -1;
            ELSIF v_num > 0 THEN v_max_real_estate_listings := GREATEST(v_max_real_estate_listings, 0) + (v_num * v_stack_qty); END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_max_vehicle_unlimited THEN
        IF (v_ent ? 'max_vehicle_listings' AND jsonb_typeof(v_ent -> 'max_vehicle_listings') = 'null')
           OR (jsonb_typeof(v_ent -> 'vehicles') = 'object' AND COALESCE((v_ent #>> '{vehicles,enabled}')::boolean, false) = true AND (v_ent -> 'vehicles') ? 'limit' AND jsonb_typeof(v_ent #> '{vehicles,limit}') = 'null') THEN
          v_max_vehicle_unlimited := true; v_max_vehicle_listings := -1; v_vehicle_fleet_listings := true;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_vehicle_listings', v_lim ->> 'max_vehicle_listings', v_lim ->> 'max_vehicles', v_ent #>> '{vehicles,limit}');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_max_vehicle_unlimited := true; v_max_vehicle_listings := -1; v_vehicle_fleet_listings := true;
            ELSIF v_num > 0 THEN v_max_vehicle_listings := GREATEST(v_max_vehicle_listings, 0) + (v_num * v_stack_qty); v_vehicle_fleet_listings := true; END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_max_marketplace_unlimited THEN
        IF (v_ent ? 'max_marketplace_items' AND jsonb_typeof(v_ent -> 'max_marketplace_items') = 'null') THEN v_max_marketplace_unlimited := true; v_max_marketplace_items := -1;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_marketplace_items', v_lim ->> 'max_marketplace_items', v_lim ->> 'max_catalogue_items');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_max_marketplace_unlimited := true; v_max_marketplace_items := -1;
            ELSIF v_num > 0 THEN v_max_marketplace_items := GREATEST(v_max_marketplace_items, 0) + (v_num * v_stack_qty); END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_max_menu_unlimited THEN
        IF (v_ent ? 'max_menu_items' AND jsonb_typeof(v_ent -> 'max_menu_items') = 'null') THEN v_max_menu_unlimited := true; v_max_menu_items := -1;
        ELSE
          v_raw := COALESCE(v_lim ->> 'max_menu_items', v_ent ->> 'max_menu_items');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_max_menu_unlimited := true; v_max_menu_items := -1;
            ELSIF v_num > 0 THEN v_max_menu_items := GREATEST(v_max_menu_items, 0) + (v_num * v_stack_qty); END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_max_bookable_unlimited THEN
        IF (jsonb_typeof(v_ent -> 'bookings') = 'object' AND COALESCE((v_ent #>> '{bookings,enabled}')::boolean, false) = true AND (v_ent -> 'bookings') ? 'limit' AND jsonb_typeof(v_ent #> '{bookings,limit}') = 'null') THEN
          v_max_bookable_unlimited := true; v_max_bookable_resources := -1; v_bookings_enabled := true;
        ELSE
          v_raw := COALESCE(v_ent #>> '{bookings,limit}', v_lim ->> 'max_bookable_resources', v_lim ->> 'max_booking_resources');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_max_bookable_unlimited := true; v_max_bookable_resources := -1; v_bookings_enabled := true;
            ELSIF v_num > 0 THEN v_max_bookable_resources := GREATEST(v_max_bookable_resources, 0) + (v_num * v_stack_qty); v_bookings_enabled := true; END IF;
          END IF;
        END IF;
      END IF;

      IF jsonb_typeof(v_ent #> '{bookings,modules}') = 'object' THEN
        FOR v_mod_key, v_mod_val IN SELECT key, value FROM jsonb_each(v_ent #> '{bookings,modules}')
        LOOP
          CONTINUE WHEN jsonb_typeof(v_mod_val) <> 'object';
          v_prev_mod := COALESCE(v_booking_modules -> v_mod_key, '{}'::jsonb);
          v_mod_enabled := COALESCE((v_prev_mod ->> 'enabled')::boolean, false) OR COALESCE((v_mod_val ->> 'enabled')::boolean, false);
          v_mod_prev_unlim := COALESCE((v_prev_mod ->> 'enabled')::boolean, false) AND (NOT (v_prev_mod ? 'limit') OR jsonb_typeof(v_prev_mod -> 'limit') = 'null' OR ((v_prev_mod ->> 'limit') ~ '^-?[0-9]+$' AND ((v_prev_mod ->> 'limit')::integer < 0 OR (v_prev_mod ->> 'limit')::integer >= 9999)));
          v_mod_new_unlim := COALESCE((v_mod_val ->> 'enabled')::boolean, false) AND (((v_mod_val ? 'limit') AND jsonb_typeof(v_mod_val -> 'limit') = 'null') OR ((v_mod_val ->> 'limit') ~ '^-?[0-9]+$' AND ((v_mod_val ->> 'limit')::integer < 0 OR (v_mod_val ->> 'limit')::integer >= 9999)));
          v_mod_prev_lim := CASE WHEN (v_prev_mod ->> 'limit') ~ '^[0-9]+$' THEN (v_prev_mod ->> 'limit')::integer ELSE 0 END;
          v_mod_new_lim := CASE WHEN (v_mod_val ->> 'limit') ~ '^[0-9]+$' THEN (v_mod_val ->> 'limit')::integer ELSE 0 END;
          IF NOT v_mod_enabled THEN v_mod_merged_lim := '0'::jsonb;
          ELSIF v_mod_prev_unlim OR v_mod_new_unlim THEN v_mod_merged_lim := 'null'::jsonb;
          ELSE v_mod_merged_lim := to_jsonb(GREATEST(v_mod_prev_lim, 0) + (GREATEST(v_mod_new_lim, 0) * v_stack_qty)); END IF;
          v_booking_modules := v_booking_modules || jsonb_build_object(v_mod_key, jsonb_build_object('enabled', v_mod_enabled, 'limit', v_mod_merged_lim));
        END LOOP;
      END IF;

      IF NOT v_max_staff_unlimited THEN
        IF (jsonb_typeof(v_ent -> 'staffing') = 'object' AND COALESCE((v_ent #>> '{staffing,enabled}')::boolean, false) = true AND (((v_ent -> 'staffing') ? 'max_staff' AND jsonb_typeof(v_ent #> '{staffing,max_staff}') = 'null') OR ((v_ent -> 'staffing') ? 'limit' AND jsonb_typeof(v_ent #> '{staffing,limit}') = 'null'))) THEN
          v_max_staff_unlimited := true; v_max_staff := -1; v_staffing_enabled := true;
        ELSE
          v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_ent #>> '{staffing,limit}', v_lim ->> 'max_staff_members');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_max_staff_unlimited := true; v_max_staff := -1; v_staffing_enabled := true;
            ELSIF v_num > 0 THEN v_max_staff := GREATEST(v_max_staff, 0) + (v_num * v_stack_qty); v_staffing_enabled := true; END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_monthly_bulletins_unlimited THEN
        IF (jsonb_typeof(v_ent -> 'bulletins') = 'object' AND COALESCE((v_ent #>> '{bulletins,enabled}')::boolean, false) = true AND (((v_ent -> 'bulletins') ? 'monthly_limit' AND jsonb_typeof(v_ent #> '{bulletins,monthly_limit}') = 'null') OR ((v_ent -> 'bulletins') ? 'limit' AND jsonb_typeof(v_ent #> '{bulletins,limit}') = 'null'))) THEN
          v_monthly_bulletins_unlimited := true; v_monthly_bulletins := -1; v_max_active_bulletins_unlimited := true; v_max_active_bulletins := -1; v_can_post_bulletin := true;
        ELSE
          v_raw := COALESCE(v_ent #>> '{bulletins,monthly_limit}', v_ent #>> '{bulletins,limit}', v_lim ->> 'max_monthly_bulletins');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_monthly_bulletins_unlimited := true; v_monthly_bulletins := -1; v_max_active_bulletins_unlimited := true; v_max_active_bulletins := -1; v_can_post_bulletin := true;
            ELSIF v_num > 0 THEN
              v_monthly_bulletins := GREATEST(v_monthly_bulletins, 0) + (v_num * v_stack_qty);
              IF NOT v_max_active_bulletins_unlimited THEN v_max_active_bulletins := GREATEST(v_max_active_bulletins, 0) + (v_num * v_stack_qty); END IF;
              v_can_post_bulletin := true;
            END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_max_gallery_unlimited THEN
        IF (v_ent ? 'max_gallery_photos' AND jsonb_typeof(v_ent -> 'max_gallery_photos') = 'null') THEN v_max_gallery_unlimited := true; v_max_gallery_photos := -1;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_gallery_photos', v_lim ->> 'max_gallery_photos', v_lim ->> 'max_media_per_listing');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_max_gallery_unlimited := true; v_max_gallery_photos := -1;
            ELSIF v_num > 0 THEN v_max_gallery_photos := GREATEST(v_max_gallery_photos, 0) + (v_num * v_stack_qty); END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_max_360_unlimited THEN
        IF (v_ent ? 'max_360_views' AND jsonb_typeof(v_ent -> 'max_360_views') = 'null') OR (jsonb_typeof(v_ent -> 'panorama_360') = 'object' AND COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, false) = true AND (v_ent -> 'panorama_360') ? 'max_per_listing' AND jsonb_typeof(v_ent #> '{panorama_360,max_per_listing}') = 'null') THEN
          v_max_360_unlimited := true; v_max_360_views := -1; v_panorama_360 := true;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_360_views', v_ent #>> '{panorama_360,max_per_listing}', v_ent #>> '{panorama_360,limit}', v_lim ->> 'max_360_views', v_lim ->> 'max_360_panoramas');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_max_360_unlimited := true; v_max_360_views := -1; v_panorama_360 := true;
            ELSIF v_num > 0 THEN v_max_360_views := GREATEST(v_max_360_views, 0) + (v_num * v_stack_qty); v_panorama_360 := true; END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_max_youtube_videos_unlimited THEN
        IF (v_ent ? 'max_youtube_videos_per_listing' AND jsonb_typeof(v_ent -> 'max_youtube_videos_per_listing') = 'null') OR (jsonb_typeof(v_ent -> 'youtube_embeds') = 'object' AND COALESCE((v_ent #>> '{youtube_embeds,enabled}')::boolean, false) = true AND (v_ent -> 'youtube_embeds') ? 'max_per_listing' AND jsonb_typeof(v_ent #> '{youtube_embeds,max_per_listing}') = 'null') THEN
          v_max_youtube_videos_unlimited := true; v_max_youtube_videos_per_listing := -1; v_allow_listing_youtube := true;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_youtube_videos_per_listing', v_ent #>> '{youtube_embeds,max_per_listing}', v_lim ->> 'max_youtube_videos_per_listing',
            CASE WHEN COALESCE(v_addon_rec.max_youtube_videos_per_listing, 0) <> 0 THEN v_addon_rec.max_youtube_videos_per_listing::text ELSE NULL END);
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_max_youtube_videos_unlimited := true; v_max_youtube_videos_per_listing := -1; v_allow_listing_youtube := true;
            ELSIF v_num > 0 THEN v_max_youtube_videos_per_listing := GREATEST(v_max_youtube_videos_per_listing, 0) + (v_num * v_stack_qty); v_allow_listing_youtube := true; END IF;
          END IF;
        END IF;
      END IF;

      IF NOT v_active_boost_unlimited THEN
        IF (jsonb_typeof(v_ent -> 'featured_boost') = 'object' AND COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, false) = true AND (((v_ent -> 'featured_boost') ? 'monthly_limit' AND jsonb_typeof(v_ent #> '{featured_boost,monthly_limit}') = 'null') OR ((v_ent -> 'featured_boost') ? 'limit' AND jsonb_typeof(v_ent #> '{featured_boost,limit}') = 'null'))) THEN
          v_active_boost_unlimited := true; v_active_boost_slots := -1; v_featured_boost := true;
        ELSE
          v_raw := COALESCE(v_ent #>> '{featured_boost,monthly_limit}', v_ent #>> '{featured_boost,limit}', v_lim ->> 'active_boost_slots', v_lim ->> 'max_featured_requests_per_month');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN v_active_boost_unlimited := true; v_active_boost_slots := -1; v_featured_boost := true;
            ELSIF v_num > 0 THEN v_active_boost_slots := GREATEST(v_active_boost_slots, 0) + (v_num * v_stack_qty); v_featured_boost := true; END IF;
          END IF;
        END IF;
      END IF;

      v_pnd_dispatch := v_pnd_dispatch OR COALESCE((v_ent #>> '{pnd_dispatch,enabled}')::boolean, (v_feat ->> 'pick_n_drop_dispatch')::boolean, (v_feat ->> 'pick_n_drop_merchant_dispatch')::boolean, false);
      v_online_payment := v_online_payment OR COALESCE((v_ent #>> '{online_payment,enabled}')::boolean, (v_feat ->> 'online_payment')::boolean, (v_feat ->> 'online_payments')::boolean, false);
      v_shop_basket_checkout := v_shop_basket_checkout OR COALESCE((v_feat ->> 'shop_basket_checkout')::boolean, false);
      v_restaurant_menu_ordering := v_restaurant_menu_ordering OR COALESCE((v_feat ->> 'restaurant_menu_ordering')::boolean, false);
      v_restaurant_table_booking := v_restaurant_table_booking OR COALESCE((v_feat ->> 'restaurant_table_booking')::boolean, false);
      v_print_order := v_print_order OR COALESCE((v_ent #>> '{print_order,enabled}')::boolean, (v_feat ->> 'print_online_orders')::boolean, false);
      v_print_custom_digital := v_print_custom_digital OR COALESCE((v_feat ->> 'print_custom_digital')::boolean, false);
      v_real_estate_poly := v_real_estate_poly OR COALESCE((v_ent #>> '{real_estate_poly,enabled}')::boolean, (v_feat ->> 'real_estate_polygon')::boolean, (v_feat ->> 'real_estate_polygon_overlay')::boolean, false);
      v_vehicle_fleet_listings := v_vehicle_fleet_listings OR COALESCE((v_feat ->> 'vehicle_fleet_listings')::boolean, (v_ent ->> 'vehicle_fleet_listings')::boolean, (v_ent #>> '{vehicles,enabled}')::boolean, false);
      v_staffing_enabled := v_staffing_enabled OR COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_feat ->> 'staff_delegation')::boolean, false);
      v_can_post_bulletin := v_can_post_bulletin OR COALESCE((v_ent #>> '{bulletins,enabled}')::boolean, (v_feat ->> 'bulletin_posting')::boolean, false);
      v_bookings_enabled := v_bookings_enabled OR COALESCE((v_ent #>> '{bookings,enabled}')::boolean, (v_feat ->> 'booking_slots')::boolean, (v_feat ->> 'table_bookings')::boolean, false);
      v_hotel_multi_room := v_hotel_multi_room OR COALESCE((v_feat ->> 'hotel_multi_room')::boolean, false);
      v_seat_builder := v_seat_builder OR COALESCE(v_addon_rec.can_use_seat_builder, (v_feat ->> 'seat_builder')::boolean, false);
      v_panorama_360 := v_panorama_360 OR COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, (v_feat ->> 'panorama_360')::boolean, (v_feat ->> 'panorama_360_showcase')::boolean, false);
      v_allow_listing_youtube := v_allow_listing_youtube OR COALESCE(v_addon_rec.allow_listing_youtube, false) OR COALESCE((v_ent ->> 'allow_listing_youtube')::boolean, (v_ent #>> '{youtube_embeds,enabled}')::boolean, (v_feat ->> 'listing_youtube_embeds')::boolean, false);
      v_allow_product_youtube := v_allow_product_youtube OR v_allow_listing_youtube OR COALESCE((v_ent #>> '{youtube_embeds,allow_on_products}')::boolean, (v_feat ->> 'product_youtube_embeds')::boolean, false);
      v_featured_boost := v_featured_boost OR COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, (v_feat ->> 'featured_boost')::boolean, (v_feat ->> 'featured_map_pin')::boolean, (v_feat ->> 'featured_slot_requests')::boolean, false);
      v_counter_qr_posters := v_counter_qr_posters OR COALESCE((v_feat ->> 'counter_qr_posters')::boolean, (v_ent ->> 'counter_qr_posters')::boolean, false);
      v_inventory_sku_scan := v_inventory_sku_scan OR COALESCE((v_feat ->> 'inventory_sku_scan')::boolean, (v_ent ->> 'inventory_sku_scan')::boolean, false);
      v_pos_barcode_billing := v_pos_barcode_billing OR COALESCE((v_feat ->> 'pos_barcode_billing')::boolean, (v_ent ->> 'pos_barcode_billing')::boolean, false);
      v_qr_checkin_gate := v_qr_checkin_gate OR COALESCE((v_feat ->> 'qr_checkin_gate')::boolean, (v_ent ->> 'qr_checkin_gate')::boolean, false);
      v_pos_counter := v_pos_counter OR COALESCE(v_addon_rec.can_use_pos, (v_ent #>> '{pos_counter,enabled}')::boolean, (v_ent ->> 'can_use_pos')::boolean, (v_feat ->> 'pos_counter')::boolean, (v_feat ->> 'can_use_pos')::boolean, false);
      v_auto_verify_listings := v_auto_verify_listings OR COALESCE((v_ent ->> 'auto_verify_listings')::boolean, (v_feat ->> 'auto_verify_listings')::boolean, false);
      v_auto_verify_bulletins := v_auto_verify_bulletins OR COALESCE((v_ent ->> 'auto_verify_bulletins')::boolean, (v_feat ->> 'auto_verify_bulletins')::boolean, false);
    END LOOP;
  END IF;

  -- Layer 3: Super-Admin VIP Overrides
  IF v_user_id IS NOT NULL THEN
    FOR v_override_rec IN
      SELECT
        COALESCE(NULLIF(us.custom_overrides, '{}'::jsonb), NULLIF(us.entitlement_overrides, '{}'::jsonb)) AS merged_override,
        us.override_expires_at
      FROM public.user_subscriptions us
      WHERE us.user_id = v_user_id
        AND us.status IN ('active', 'trialing')
        AND (COALESCE(us.ends_at, us.expires_at) IS NULL OR COALESCE(us.ends_at, us.expires_at) > now())
        AND ((us.custom_overrides IS NOT NULL AND us.custom_overrides <> '{}'::jsonb) OR (us.entitlement_overrides IS NOT NULL AND us.entitlement_overrides <> '{}'::jsonb))
        AND (p_listing_id IS NULL OR us.listing_id IS NULL OR us.listing_id = p_listing_id)
      ORDER BY us.updated_at ASC NULLS LAST, us.created_at ASC
    LOOP
      IF v_override_rec.override_expires_at IS NOT NULL AND v_override_rec.override_expires_at <= now() THEN CONTINUE; END IF;
      v_override := COALESCE(v_override_rec.merged_override, '{}'::jsonb);
      v_override_exp := v_override ->> 'expires_at';
      IF v_override_exp IS NOT NULL THEN
        BEGIN IF v_override_exp::timestamptz <= now() THEN CONTINUE; END IF; EXCEPTION WHEN OTHERS THEN NULL; END;
      END IF;

      v_raw := COALESCE(v_override ->> 'max_listings', v_override #>> '{limits,max_listings}', v_override #>> '{limits,max_active_listings}');
      IF (v_override ? 'max_listings' AND jsonb_typeof(v_override -> 'max_listings') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_listings_unlimited := true; v_max_listings := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_listings_unlimited THEN v_max_listings := GREATEST(v_max_listings, v_raw::integer); END IF;

      v_raw := COALESCE(v_override ->> 'max_real_estate_listings', v_override #>> '{limits,max_real_estate_listings}');
      IF (v_override ? 'max_real_estate_listings' AND jsonb_typeof(v_override -> 'max_real_estate_listings') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_real_estate_unlimited := true; v_max_real_estate_listings := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_real_estate_unlimited THEN v_max_real_estate_listings := GREATEST(v_max_real_estate_listings, v_raw::integer); END IF;

      v_raw := COALESCE(v_override ->> 'max_vehicle_listings', v_override #>> '{limits,max_vehicle_listings}', v_override #>> '{limits,max_vehicles}', v_override #>> '{vehicles,limit}');
      IF (v_override ? 'max_vehicle_listings' AND jsonb_typeof(v_override -> 'max_vehicle_listings') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_vehicle_unlimited := true; v_max_vehicle_listings := -1; v_vehicle_fleet_listings := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_vehicle_unlimited THEN
        v_max_vehicle_listings := GREATEST(v_max_vehicle_listings, v_raw::integer);
        IF v_raw::integer > 0 THEN v_vehicle_fleet_listings := true; END IF;
      END IF;

      v_raw := COALESCE(v_override ->> 'max_marketplace_items', v_override #>> '{limits,max_marketplace_items}', v_override #>> '{limits,max_catalogue_items}');
      IF (v_override ? 'max_marketplace_items' AND jsonb_typeof(v_override -> 'max_marketplace_items') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_marketplace_unlimited := true; v_max_marketplace_items := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_marketplace_unlimited THEN v_max_marketplace_items := GREATEST(v_max_marketplace_items, v_raw::integer); END IF;

      v_raw := COALESCE(v_override ->> 'max_menu_items', v_override #>> '{limits,max_menu_items}');
      IF (v_override ? 'max_menu_items' AND jsonb_typeof(v_override -> 'max_menu_items') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_menu_unlimited := true; v_max_menu_items := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_menu_unlimited THEN v_max_menu_items := GREATEST(v_max_menu_items, v_raw::integer); END IF;

      v_raw := COALESCE(v_override #>> '{bookings,limit}', v_override #>> '{limits,max_bookable_resources}', v_override #>> '{limits,max_booking_resources}');
      IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_bookable_unlimited := true; v_max_bookable_resources := -1; v_bookings_enabled := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_bookable_unlimited THEN
        v_max_bookable_resources := GREATEST(v_max_bookable_resources, v_raw::integer);
        IF v_raw::integer > 0 THEN v_bookings_enabled := true; END IF;
      END IF;

      v_raw := COALESCE(v_override #>> '{staffing,max_staff}', v_override #>> '{limits,max_staff_members}');
      IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_staff_unlimited := true; v_max_staff := -1; v_staffing_enabled := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_staff_unlimited THEN
        v_max_staff := GREATEST(v_max_staff, v_raw::integer);
        IF v_raw::integer > 0 THEN v_staffing_enabled := true; END IF;
      END IF;

      v_raw := COALESCE(v_override #>> '{bulletins,monthly_limit}', v_override #>> '{bulletins,limit}', v_override #>> '{limits,max_monthly_bulletins}');
      IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_monthly_bulletins_unlimited := true; v_monthly_bulletins := -1; v_max_active_bulletins_unlimited := true; v_max_active_bulletins := -1; v_can_post_bulletin := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_monthly_bulletins_unlimited THEN
        v_monthly_bulletins := GREATEST(v_monthly_bulletins, v_raw::integer);
        IF NOT v_max_active_bulletins_unlimited THEN v_max_active_bulletins := GREATEST(v_max_active_bulletins, v_raw::integer); END IF;
        IF v_raw::integer > 0 THEN v_can_post_bulletin := true; END IF;
      END IF;

      v_raw := COALESCE(v_override ->> 'max_gallery_photos', v_override #>> '{limits,max_gallery_photos}', v_override #>> '{limits,max_media_per_listing}');
      IF (v_override ? 'max_gallery_photos' AND jsonb_typeof(v_override -> 'max_gallery_photos') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_gallery_unlimited := true; v_max_gallery_photos := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_gallery_unlimited THEN v_max_gallery_photos := GREATEST(v_max_gallery_photos, v_raw::integer); END IF;

      v_raw := COALESCE(v_override ->> 'max_360_views', v_override #>> '{limits,max_360_views}', v_override #>> '{limits,max_360_panoramas}');
      IF (v_override ? 'max_360_views' AND jsonb_typeof(v_override -> 'max_360_views') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_360_unlimited := true; v_max_360_views := -1; v_panorama_360 := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_360_unlimited THEN
        v_max_360_views := GREATEST(v_max_360_views, v_raw::integer);
        IF v_raw::integer > 0 THEN v_panorama_360 := true; END IF;
      END IF;

      v_raw := COALESCE(v_override ->> 'max_youtube_videos_per_listing', v_override #>> '{youtube_embeds,max_per_listing}', v_override #>> '{limits,max_youtube_videos_per_listing}');
      IF (v_override ? 'max_youtube_videos_per_listing' AND jsonb_typeof(v_override -> 'max_youtube_videos_per_listing') = 'null') OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_youtube_videos_unlimited := true; v_max_youtube_videos_per_listing := -1; v_allow_listing_youtube := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_youtube_videos_unlimited THEN
        v_max_youtube_videos_per_listing := GREATEST(v_max_youtube_videos_per_listing, v_raw::integer);
        IF v_raw::integer > 0 THEN v_allow_listing_youtube := true; END IF;
      END IF;

      v_raw := COALESCE(v_override #>> '{featured_boost,monthly_limit}', v_override #>> '{limits,active_boost_slots}', v_override #>> '{limits,max_featured_requests_per_month}');
      IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_active_boost_unlimited := true; v_active_boost_slots := -1; v_featured_boost := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_active_boost_unlimited THEN
        v_active_boost_slots := GREATEST(v_active_boost_slots, v_raw::integer);
        IF v_raw::integer > 0 THEN v_featured_boost := true; END IF;
      END IF;

      IF (v_override #>> '{pnd_dispatch,enabled}') IS NOT NULL OR (v_override #>> '{features,pick_n_drop_dispatch}') IS NOT NULL THEN
        v_pnd_dispatch := COALESCE((v_override #>> '{pnd_dispatch,enabled}')::boolean, (v_override #>> '{features,pick_n_drop_dispatch}')::boolean, v_pnd_dispatch);
      END IF;
      IF (v_override #>> '{online_payment,enabled}') IS NOT NULL OR (v_override #>> '{features,online_payment}') IS NOT NULL OR (v_override #>> '{features,online_payments}') IS NOT NULL THEN
        v_online_payment := COALESCE((v_override #>> '{online_payment,enabled}')::boolean, (v_override #>> '{features,online_payment}')::boolean, (v_override #>> '{features,online_payments}')::boolean, v_online_payment);
      END IF;
      IF (v_override #>> '{print_order,enabled}') IS NOT NULL OR (v_override #>> '{features,print_online_orders}') IS NOT NULL THEN
        v_print_order := COALESCE((v_override #>> '{print_order,enabled}')::boolean, (v_override #>> '{features,print_online_orders}')::boolean, v_print_order);
      END IF;
      IF (v_override #>> '{real_estate_poly,enabled}') IS NOT NULL OR (v_override #>> '{features,real_estate_polygon}') IS NOT NULL THEN
        v_real_estate_poly := COALESCE((v_override #>> '{real_estate_poly,enabled}')::boolean, (v_override #>> '{features,real_estate_polygon}')::boolean, v_real_estate_poly);
      END IF;
      IF (v_override ->> 'vehicle_fleet_listings') IS NOT NULL OR (v_override #>> '{features,vehicle_fleet_listings}') IS NOT NULL OR (v_override #>> '{vehicles,enabled}') IS NOT NULL THEN
        v_vehicle_fleet_listings := COALESCE((v_override ->> 'vehicle_fleet_listings')::boolean, (v_override #>> '{features,vehicle_fleet_listings}')::boolean, (v_override #>> '{vehicles,enabled}')::boolean, v_vehicle_fleet_listings);
      END IF;
      IF (v_override #>> '{staffing,enabled}') IS NOT NULL OR (v_override #>> '{features,staff_delegation}') IS NOT NULL THEN
        v_staffing_enabled := COALESCE((v_override #>> '{staffing,enabled}')::boolean, (v_override #>> '{features,staff_delegation}')::boolean, v_staffing_enabled);
      END IF;
      IF (v_override #>> '{bulletins,enabled}') IS NOT NULL OR (v_override #>> '{features,bulletin_posting}') IS NOT NULL THEN
        v_can_post_bulletin := COALESCE((v_override #>> '{bulletins,enabled}')::boolean, (v_override #>> '{features,bulletin_posting}')::boolean, v_can_post_bulletin);
      END IF;
      IF (v_override #>> '{bookings,enabled}') IS NOT NULL OR (v_override #>> '{features,booking_slots}') IS NOT NULL OR (v_override #>> '{features,table_bookings}') IS NOT NULL THEN
        v_bookings_enabled := COALESCE((v_override #>> '{bookings,enabled}')::boolean, (v_override #>> '{features,booking_slots}')::boolean, (v_override #>> '{features,table_bookings}')::boolean, v_bookings_enabled);
      END IF;
      IF (v_override ->> 'can_use_seat_builder') IS NOT NULL OR (v_override #>> '{features,seat_builder}') IS NOT NULL THEN
        v_seat_builder := COALESCE((v_override ->> 'can_use_seat_builder')::boolean, (v_override #>> '{features,seat_builder}')::boolean, v_seat_builder);
      END IF;
      IF (v_override ->> 'allow_listing_youtube') IS NOT NULL OR (v_override #>> '{youtube_embeds,enabled}') IS NOT NULL OR (v_override #>> '{features,listing_youtube_embeds}') IS NOT NULL THEN
        v_allow_listing_youtube := COALESCE((v_override ->> 'allow_listing_youtube')::boolean, (v_override #>> '{youtube_embeds,enabled}')::boolean, (v_override #>> '{features,listing_youtube_embeds}')::boolean, v_allow_listing_youtube);
      END IF;
      IF (v_override #>> '{youtube_embeds,allow_on_products}') IS NOT NULL OR (v_override #>> '{features,product_youtube_embeds}') IS NOT NULL THEN
        v_allow_product_youtube := COALESCE((v_override #>> '{youtube_embeds,allow_on_products}')::boolean, (v_override #>> '{features,product_youtube_embeds}')::boolean, v_allow_product_youtube);
      END IF;
      IF (v_override #>> '{pos_counter,enabled}') IS NOT NULL OR (v_override ->> 'can_use_pos') IS NOT NULL OR (v_override #>> '{features,pos_counter}') IS NOT NULL OR (v_override #>> '{features,can_use_pos}') IS NOT NULL THEN
        v_pos_counter := COALESCE((v_override #>> '{pos_counter,enabled}')::boolean, (v_override ->> 'can_use_pos')::boolean, (v_override #>> '{features,pos_counter}')::boolean, (v_override #>> '{features,can_use_pos}')::boolean, v_pos_counter);
      END IF;
      IF (v_override ->> 'counter_qr_posters') IS NOT NULL OR (v_override #>> '{features,counter_qr_posters}') IS NOT NULL THEN
        v_counter_qr_posters := COALESCE((v_override ->> 'counter_qr_posters')::boolean, (v_override #>> '{features,counter_qr_posters}')::boolean, v_counter_qr_posters);
      END IF;
      IF (v_override ->> 'inventory_sku_scan') IS NOT NULL OR (v_override #>> '{features,inventory_sku_scan}') IS NOT NULL THEN
        v_inventory_sku_scan := COALESCE((v_override ->> 'inventory_sku_scan')::boolean, (v_override #>> '{features,inventory_sku_scan}')::boolean, v_inventory_sku_scan);
      END IF;
      IF (v_override ->> 'pos_barcode_billing') IS NOT NULL OR (v_override #>> '{features,pos_barcode_billing}') IS NOT NULL THEN
        v_pos_barcode_billing := COALESCE((v_override ->> 'pos_barcode_billing')::boolean, (v_override #>> '{features,pos_barcode_billing}')::boolean, v_pos_barcode_billing);
      END IF;
      IF (v_override ->> 'qr_checkin_gate') IS NOT NULL OR (v_override #>> '{features,qr_checkin_gate}') IS NOT NULL THEN
        v_qr_checkin_gate := COALESCE((v_override ->> 'qr_checkin_gate')::boolean, (v_override #>> '{features,qr_checkin_gate}')::boolean, v_qr_checkin_gate);
      END IF;
      IF (v_override ->> 'auto_verify_listings') IS NOT NULL THEN v_auto_verify_listings := COALESCE((v_override ->> 'auto_verify_listings')::boolean, v_auto_verify_listings); END IF;
      IF (v_override ->> 'auto_verify_bulletins') IS NOT NULL THEN v_auto_verify_bulletins := COALESCE((v_override ->> 'auto_verify_bulletins')::boolean, v_auto_verify_bulletins); END IF;
    END LOOP;
  END IF;

  IF v_allow_listing_youtube THEN v_allow_product_youtube := true; END IF;

  IF to_regprocedure('public._v40s1_scanner_flags(uuid, uuid, uuid[])') IS NOT NULL THEN
    v_scanner_flags := public._v40s1_scanner_flags(v_user_id, p_listing_id, v_active_plan_ids);
    v_counter_qr_posters := v_counter_qr_posters OR COALESCE((v_scanner_flags ->> 'counter_qr_posters')::boolean, false);
    v_inventory_sku_scan := v_inventory_sku_scan OR COALESCE((v_scanner_flags ->> 'inventory_sku_scan')::boolean, false);
    v_pos_barcode_billing := v_pos_barcode_billing OR COALESCE((v_scanner_flags ->> 'pos_barcode_billing')::boolean, false);
    v_qr_checkin_gate := v_qr_checkin_gate OR COALESCE((v_scanner_flags ->> 'qr_checkin_gate')::boolean, false);
  END IF;

  v_pos_barcode_billing := v_pos_barcode_billing OR v_pos_counter;
  v_inventory_sku_scan := v_inventory_sku_scan OR v_shop_basket_checkout;
  v_qr_checkin_gate := v_qr_checkin_gate OR v_bookings_enabled OR v_shop_basket_checkout OR v_restaurant_menu_ordering OR v_print_order OR v_vehicle_fleet_listings OR v_max_real_estate_unlimited OR (v_max_real_estate_listings > 0);
  IF v_has_active_base_plan THEN v_counter_qr_posters := true; END IF;

  RETURN jsonb_build_object(
    'allowed_listing_types', to_jsonb(COALESCE(v_allowed_listing_types, '{}'::text[])),
    'allowed_root_keys', to_jsonb(COALESCE(v_allowed_root_keys, '{}'::text[])),
    'allowed_category_ids', to_jsonb(COALESCE(v_allowed_category_ids, '{}'::uuid[])),
    'max_listings', CASE WHEN v_max_listings_unlimited THEN NULL ELSE v_max_listings END,
    'max_real_estate_listings', CASE WHEN v_max_real_estate_unlimited THEN NULL ELSE v_max_real_estate_listings END,
    'max_vehicle_listings', CASE WHEN v_max_vehicle_unlimited THEN NULL ELSE v_max_vehicle_listings END,
    'max_marketplace_items', CASE WHEN v_max_marketplace_unlimited THEN NULL ELSE v_max_marketplace_items END,
    'max_menu_items', CASE WHEN v_max_menu_unlimited THEN NULL ELSE v_max_menu_items END,
    'max_bookable_resources', CASE WHEN v_max_bookable_unlimited THEN NULL ELSE v_max_bookable_resources END,
    'max_gallery_photos', CASE WHEN v_max_gallery_unlimited THEN NULL ELSE v_max_gallery_photos END,
    'max_360_views', CASE WHEN v_max_360_unlimited THEN NULL ELSE v_max_360_views END,
    'allow_listing_youtube', v_allow_listing_youtube,
    'max_youtube_videos_per_listing', CASE WHEN v_max_youtube_videos_unlimited THEN NULL ELSE v_max_youtube_videos_per_listing END,
    'monthly_bulletin_posts', CASE WHEN v_monthly_bulletins_unlimited THEN NULL ELSE v_monthly_bulletins END,
    'max_active_bulletins', CASE WHEN v_max_active_bulletins_unlimited THEN NULL ELSE v_max_active_bulletins END,
    'active_boost_slots', CASE WHEN v_active_boost_unlimited THEN NULL ELSE v_active_boost_slots END,
    'pnd_dispatch', jsonb_build_object('enabled', v_pnd_dispatch, 'limit', NULL),
    'online_payment', jsonb_build_object('enabled', v_online_payment, 'limit', NULL),
    'print_order', jsonb_build_object('enabled', v_print_order, 'limit', NULL),
    'real_estate_poly', jsonb_build_object('enabled', v_real_estate_poly, 'limit', NULL),
    'staffing', jsonb_build_object('enabled', v_staffing_enabled, 'limit', CASE WHEN v_max_staff_unlimited THEN NULL ELSE v_max_staff END, 'max_staff', CASE WHEN v_max_staff_unlimited THEN NULL ELSE v_max_staff END),
    'bulletins', jsonb_build_object('enabled', v_can_post_bulletin, 'limit', CASE WHEN v_monthly_bulletins_unlimited THEN NULL ELSE v_monthly_bulletins END, 'monthly_limit', CASE WHEN v_monthly_bulletins_unlimited THEN NULL ELSE v_monthly_bulletins END),
    'bookings', jsonb_build_object('enabled', v_bookings_enabled, 'limit', CASE WHEN v_max_bookable_unlimited THEN NULL ELSE v_max_bookable_resources END, 'modules', COALESCE(v_booking_modules, '{}'::jsonb)),
    'panorama_360', jsonb_build_object('enabled', v_panorama_360, 'limit', CASE WHEN v_max_360_unlimited THEN NULL ELSE v_max_360_views END, 'max_per_listing', CASE WHEN v_max_360_unlimited THEN NULL ELSE v_max_360_views END),
    'youtube_embeds', jsonb_build_object('enabled', v_allow_listing_youtube, 'max_per_listing', CASE WHEN v_max_youtube_videos_unlimited THEN NULL ELSE v_max_youtube_videos_per_listing END, 'allow_on_products', v_allow_product_youtube),
    'featured_boost', jsonb_build_object('enabled', v_featured_boost, 'limit', CASE WHEN v_active_boost_unlimited THEN NULL ELSE v_active_boost_slots END, 'monthly_limit', CASE WHEN v_active_boost_unlimited THEN NULL ELSE v_active_boost_slots END),
    'pos_counter', jsonb_build_object('enabled', v_pos_counter),
    'can_use_pos', v_pos_counter,
    'can_accept_bookings', v_bookings_enabled,
    'can_use_seat_builder', v_seat_builder,
    'can_post_bulletin', v_can_post_bulletin,
    'auto_verify_listings', v_auto_verify_listings,
    'auto_verify_bulletins', v_auto_verify_bulletins,
    'counter_qr_posters', v_counter_qr_posters,
    'inventory_sku_scan', v_inventory_sku_scan,
    'pos_barcode_billing', v_pos_barcode_billing,
    'qr_checkin_gate', v_qr_checkin_gate,
    'is_free_baseline', (v_is_free_baseline AND NOT v_has_active_addon),
    'has_active_subscription', (v_has_active_base_plan OR v_has_active_addon),
    'subscription_status', CASE WHEN v_has_active_base_plan THEN v_status WHEN v_has_active_addon THEN 'default_free_with_addons' ELSE 'default_free' END,
    'ends_at', v_ends_at,
    'is_super_admin_bypass', false,
    'base_plan_id', v_base_plan_id,
    'active_base_plan_ids', to_jsonb(COALESCE(v_active_base_plan_ids, '{}'::uuid[])),
    'active_plan_ids', to_jsonb(COALESCE(v_active_plan_ids, '{}'::uuid[])),
    'active_addon_ids', to_jsonb(COALESCE(v_active_addon_ids, '{}'::uuid[])),
    'quota_scopes', v_quota_scopes,
    'features', jsonb_build_object(
      'pick_n_drop_dispatch', v_pnd_dispatch,
      'pick_n_drop_merchant_dispatch', v_pnd_dispatch,
      'online_payment', v_online_payment,
      'online_payments', v_online_payment,
      'shop_basket_checkout', v_shop_basket_checkout,
      'restaurant_menu_ordering', v_restaurant_menu_ordering,
      'restaurant_table_booking', v_restaurant_table_booking,
      'print_online_orders', v_print_order,
      'print_custom_digital', v_print_custom_digital,
      'booking_slots', v_bookings_enabled,
      'table_bookings', v_bookings_enabled,
      'hotel_multi_room', v_hotel_multi_room,
      'seat_builder', v_seat_builder,
      'real_estate_polygon', v_real_estate_poly,
      'real_estate_polygon_overlay', v_real_estate_poly,
      'vehicle_fleet_listings', v_vehicle_fleet_listings,
      'staff_delegation', v_staffing_enabled,
      'bulletin_posting', v_can_post_bulletin,
      'panorama_360', v_panorama_360,
      'panorama_360_showcase', v_panorama_360,
      'listing_youtube_embeds', v_allow_listing_youtube,
      'product_youtube_embeds', v_allow_product_youtube,
      'featured_boost', v_featured_boost,
      'featured_map_pin', v_featured_boost,
      'featured_slot_requests', v_featured_boost,
      'counter_qr_posters', v_counter_qr_posters,
      'inventory_sku_scan', v_inventory_sku_scan,
      'pos_barcode_billing', v_pos_barcode_billing,
      'qr_checkin_gate', v_qr_checkin_gate,
      'pos_counter', v_pos_counter,
      'can_use_pos', v_pos_counter,
      'auto_verify_listings', v_auto_verify_listings,
      'auto_verify_bulletins', v_auto_verify_bulletins
    ),
    'limits', jsonb_build_object(
      'max_listings', CASE WHEN v_max_listings_unlimited THEN -1 ELSE v_max_listings END,
      'max_active_listings', CASE WHEN v_max_listings_unlimited THEN -1 ELSE v_max_listings END,
      'max_real_estate_listings', CASE WHEN v_max_real_estate_unlimited THEN -1 ELSE v_max_real_estate_listings END,
      'max_vehicle_listings', CASE WHEN v_max_vehicle_unlimited THEN -1 ELSE v_max_vehicle_listings END,
      'max_marketplace_items', CASE WHEN v_max_marketplace_unlimited THEN -1 ELSE v_max_marketplace_items END,
      'max_catalogue_items', CASE WHEN v_max_marketplace_unlimited THEN -1 ELSE v_max_marketplace_items END,
      'max_menu_items', CASE WHEN v_max_menu_unlimited THEN -1 ELSE v_max_menu_items END,
      'max_bookable_resources', CASE WHEN v_max_bookable_unlimited THEN -1 ELSE v_max_bookable_resources END,
      'max_booking_resources', CASE WHEN v_max_bookable_unlimited THEN -1 ELSE v_max_bookable_resources END,
      'max_staff_members', CASE WHEN v_max_staff_unlimited THEN -1 ELSE v_max_staff END,
      'max_monthly_bulletins', CASE WHEN v_monthly_bulletins_unlimited THEN -1 ELSE v_monthly_bulletins END,
      'max_active_bulletins', CASE WHEN v_max_active_bulletins_unlimited THEN -1 ELSE v_max_active_bulletins END,
      'max_gallery_photos', CASE WHEN v_max_gallery_unlimited THEN -1 ELSE v_max_gallery_photos END,
      'max_media_per_listing', CASE WHEN v_max_gallery_unlimited THEN -1 ELSE v_max_gallery_photos END,
      'max_360_views', CASE WHEN v_max_360_unlimited THEN -1 ELSE v_max_360_views END,
      'max_360_panoramas', CASE WHEN v_max_360_unlimited THEN -1 ELSE v_max_360_views END,
      'max_youtube_videos_per_listing', CASE WHEN v_max_youtube_videos_unlimited THEN -1 ELSE v_max_youtube_videos_per_listing END,
      'active_boost_slots', CASE WHEN v_active_boost_unlimited THEN -1 ELSE v_active_boost_slots END,
      'max_featured_requests_per_month', CASE WHEN v_active_boost_unlimited THEN -1 ELSE v_active_boost_slots END
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_effective_entitlements(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_effective_entitlements(uuid, uuid) TO anon, authenticated, service_role;

-- =============================================================================
-- B. UPGRADED `public.get_owner_workspace_summary(uuid)`
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_owner_workspace_summary(
  p_target_owner_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_owner_id uuid := COALESCE(p_target_owner_id, auth.uid());
  v_is_admin boolean := false;
  v_is_staff_caller boolean := false;
  v_owner_profile record;
  v_ent jsonb;
  v_default_free record;
  v_active_base_plans jsonb := '[]'::jsonb;
  v_subscription_summary jsonb;
  v_targeted_plans jsonb := '[]'::jsonb;
  v_trial_plans jsonb := '[]'::jsonb;
  v_expiring_items jsonb := '[]'::jsonb;
  v_staff_assignments jsonb := '[]'::jsonb;

  v_used_listings integer := 0;
  v_used_vehicles integer := 0;
  v_used_marketplace integer := 0;
  v_used_staff integer := 0;
  v_used_bulletins_month integer := 0;
  v_used_bulletins_active integer := 0;

  v_limit_listings integer := NULL;
  v_limit_vehicles integer := NULL;
  v_limit_marketplace integer := NULL;
  v_limit_staff integer := NULL;
  v_staffing_enabled boolean := true;
  v_limit_bulletins_month integer := NULL;
  v_limit_bulletins_active integer := NULL;
  v_raw text;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to load workspace summary.' USING ERRCODE = '42501';
  END IF;

  v_is_admin := public.is_pnd_admin(v_caller_id);

  IF v_caller_id <> v_owner_id AND NOT v_is_admin THEN
    SELECT EXISTS (
      SELECT 1 FROM public.staff_delegations sd JOIN public.listings l ON l.id = sd.listing_id
      WHERE l.owner_id = v_owner_id AND sd.staff_id = v_caller_id
        AND COALESCE(sd.status, 'active') = 'active'
        AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
    ) INTO v_is_staff_caller;

    IF NOT v_is_staff_caller THEN
      RAISE EXCEPTION 'You do not have active owner or delegated staff access for this business.' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT p.id, COALESCE(p.full_name, p.name, p.username, 'Business Owner') AS full_name,
         p.username, COALESCE(p.role, 'owner') AS role, p.trial_used_at
  INTO v_owner_profile
  FROM public.profiles p WHERE p.id = v_owner_id;

  v_ent := public.get_effective_entitlements(v_owner_id, NULL);

  v_raw := COALESCE(v_ent #>> '{listings,limit}', v_ent #>> '{limits,max_active_listings}', v_ent #>> '{limits,max_listings}', v_ent ->> 'max_listings');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN v_limit_listings := CASE WHEN v_raw::integer < 0 THEN NULL ELSE v_raw::integer END; END IF;

  v_raw := COALESCE(v_ent #>> '{limits,max_vehicle_listings}', v_ent ->> 'max_vehicle_listings');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN v_limit_vehicles := CASE WHEN v_raw::integer < 0 THEN NULL ELSE v_raw::integer END; END IF;

  v_raw := COALESCE(v_ent #>> '{marketplace,limit}', v_ent #>> '{limits,max_catalogue_items}', v_ent #>> '{limits,max_menu_items}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN v_limit_marketplace := CASE WHEN v_raw::integer < 0 THEN NULL ELSE v_raw::integer END; END IF;

  v_staffing_enabled := COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_ent #>> '{features,staff_delegation}')::boolean, true);
  v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_ent #>> '{staffing,limit}', v_ent #>> '{limits,max_staff_members}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN v_limit_staff := CASE WHEN v_raw::integer < 0 THEN NULL ELSE v_raw::integer END; END IF;

  v_raw := COALESCE(v_ent #>> '{bulletins,monthly_limit}', v_ent #>> '{bulletins,limit}', v_ent #>> '{bulletin,monthly_limit}', v_ent #>> '{bulletin,limit}', v_ent #>> '{limits,max_monthly_bulletins}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN v_limit_bulletins_month := CASE WHEN v_raw::integer < 0 THEN NULL ELSE v_raw::integer END; END IF;

  v_raw := COALESCE(v_ent #>> '{bulletin,max_active}', v_ent #>> '{limits,max_active_bulletins}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN v_limit_bulletins_active := CASE WHEN v_raw::integer < 0 THEN NULL ELSE v_raw::integer END; END IF;

  SELECT COUNT(*)::integer INTO v_used_listings FROM public.listings l
  WHERE l.owner_id = v_owner_id AND COALESCE(l.lifecycle_status, 'active') <> 'archived_by_owner' AND COALESCE(l.status, 'draft') NOT IN ('archived', 'rejected');

  SELECT COUNT(*)::integer INTO v_used_vehicles FROM public.vehicle_listings vl
  WHERE vl.owner_id = v_owner_id AND COALESCE(vl.is_active, true) = true;

  SELECT COUNT(*)::integer INTO v_used_marketplace FROM public.marketplace_products mp
  WHERE mp.owner_id = v_owner_id AND COALESCE(mp.is_active, true) = true;

  SELECT COUNT(DISTINCT sd.staff_id)::integer INTO v_used_staff FROM public.staff_delegations sd JOIN public.listings l ON l.id = sd.listing_id
  WHERE l.owner_id = v_owner_id AND COALESCE(sd.status, 'active') = 'active';

  SELECT COUNT(*) FILTER (WHERE b.created_at >= date_trunc('month', now()))::integer,
         COUNT(*) FILTER (WHERE b.status = 'published' AND (b.expires_at IS NULL OR b.expires_at > now()))::integer
  INTO v_used_bulletins_month, v_used_bulletins_active
  FROM public.bulletins b WHERE b.author_id = v_owner_id AND b.status <> 'removed_by_admin';

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'subscription_id', us.id,
        'plan_id', us.plan_id,
        'plan_slug', sp.slug,
        'plan_name', COALESCE(sp.title, sp.name, 'Active Plan'),
        'plan_info', COALESCE(sp.info, sp.tagline, ''),
        'status', us.status,
        'is_trial', (us.status = 'trialing'),
        'is_default_free', COALESCE(sp.is_default_free, false),
        'starts_at', us.starts_at,
        'ends_at', COALESCE(us.ends_at, us.expires_at),
        'days_remaining', GREATEST(0, CEIL(EXTRACT(EPOCH FROM (COALESCE(us.ends_at, us.expires_at) - now())) / 86400.0)::integer)
      )
      ORDER BY CASE WHEN us.status = 'active' THEN 0 ELSE 1 END, COALESCE(us.ends_at, us.expires_at) DESC NULLS FIRST, us.created_at DESC
    ), '[]'::jsonb)
  INTO v_active_base_plans
  FROM public.user_subscriptions us JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = v_owner_id AND COALESCE(sp.is_addon, false) = false AND us.status IN ('active', 'trialing')
    AND (COALESCE(us.ends_at, us.expires_at) IS NULL OR COALESCE(us.ends_at, us.expires_at) > now());

  IF jsonb_array_length(v_active_base_plans) > 0 THEN
    v_subscription_summary := v_active_base_plans -> 0;
  ELSE
    SELECT sp.id AS plan_id, sp.slug AS plan_slug, COALESCE(sp.title, sp.name, 'Default Free Tier') AS plan_name, COALESCE(sp.info, sp.tagline, 'Baseline community tier') AS plan_info
    INTO v_default_free FROM public.subscription_plans sp WHERE sp.is_default_free = true LIMIT 1;

    v_subscription_summary := jsonb_build_object(
      'subscription_id', NULL, 'plan_id', v_default_free.plan_id,
      'plan_slug', COALESCE(v_default_free.plan_slug, 'default-free-tier'),
      'plan_name', COALESCE(v_default_free.plan_name, 'Default Free Tier'),
      'plan_info', COALESCE(v_default_free.plan_info, 'Baseline community tier'),
      'status', 'default_free', 'is_trial', false, 'is_default_free', true,
      'starts_at', NULL, 'ends_at', NULL, 'days_remaining', NULL
    );
  END IF;

  IF NOT v_is_staff_caller THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', sp.id, 'slug', sp.slug, 'title', COALESCE(sp.title, sp.name), 'info', COALESCE(sp.info, sp.tagline, ''), 'trial_days', COALESCE(sp.trial_days, 0), 'price_inr', COALESCE(sp.price_inr, 0), 'duration_days', COALESCE(sp.duration_days, 30), 'target_scope', sp.target_scope) ORDER BY sp.sort_order ASC, sp.created_at ASC), '[]'::jsonb)
    INTO v_targeted_plans FROM public.subscription_plans sp
    WHERE sp.is_active = true AND COALESCE(sp.is_archived, false) = false AND sp.target_scope = 'selected_users' AND v_owner_id = ANY(COALESCE(sp.target_user_ids, '{}'::uuid[]));

    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', sp.id, 'slug', sp.slug, 'title', COALESCE(sp.title, sp.name), 'info', COALESCE(sp.info, sp.tagline, ''), 'trial_days', sp.trial_days, 'price_inr', COALESCE(sp.price_inr, 0), 'duration_days', COALESCE(sp.duration_days, 30), 'target_scope', sp.target_scope) ORDER BY sp.sort_order ASC, sp.created_at ASC), '[]'::jsonb)
    INTO v_trial_plans FROM public.subscription_plans sp
    WHERE sp.is_active = true AND COALESCE(sp.is_archived, false) = false AND COALESCE(sp.is_default_free, false) = false AND COALESCE(sp.trial_days, 0) > 0
      AND (sp.target_scope = 'public' OR (sp.target_scope = 'selected_users' AND v_owner_id = ANY(COALESCE(sp.target_user_ids, '{}'::uuid[]))));
  END IF;

  WITH raw_expiring AS (
    SELECT mp.id, mp.title, 'marketplace_products'::text AS target_table, 'marketplace_item'::text AS module_key, mp.paid_until, COALESCE(mp.price, 0)::numeric AS price_inr, 'shop_catalogue'::text AS listing_vertical
    FROM public.marketplace_products mp WHERE mp.owner_id = v_owner_id AND mp.paid_until IS NOT NULL AND mp.paid_until <= (now() + interval '7 days')
    UNION ALL
    SELECT b.id, b.title, 'bulletins'::text AS target_table, 'bulletin_post'::text AS module_key, b.paid_until, 0::numeric AS price_inr, 'bulletin'::text AS listing_vertical
    FROM public.bulletins b WHERE b.author_id = v_owner_id AND b.paid_until IS NOT NULL AND b.paid_until <= (now() + interval '7 days') AND b.status <> 'removed_by_admin'
    UNION ALL
    SELECT l.id, l.title, 'listings'::text AS target_table,
      CASE WHEN COALESCE(l.subcategory, '') ILIKE '%rent%' OR COALESCE(l.subcategory, '') ILIKE '%lease%' OR COALESCE(l.subcategory, '') ILIKE '%pg%' THEN 'real_estate_rent'::text ELSE 'real_estate_sale'::text END AS module_key,
      l.paid_until, 0::numeric AS price_inr, COALESCE(l.listing_vertical, 'real_estate')::text AS listing_vertical
    FROM public.listings l WHERE l.owner_id = v_owner_id AND l.paid_until IS NOT NULL AND l.paid_until <= (now() + interval '7 days') AND COALESCE(l.lifecycle_status, 'active') <> 'archived_by_owner'
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'target_table', r.target_table, 'module_key', r.module_key, 'paid_until', r.paid_until, 'is_expired', (r.paid_until <= now()), 'days_left', CEIL(EXTRACT(EPOCH FROM (r.paid_until - now())) / 86400.0)::integer, 'price_inr', r.price_inr, 'listing_vertical', r.listing_vertical) ORDER BY r.paid_until ASC), '[]'::jsonb)
  INTO v_expiring_items FROM raw_expiring r;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', sd.id, 'listing_id', sd.listing_id, 'listing_title', l.title, 'listing_vertical', COALESCE(l.listing_vertical, 'general'), 'parent_owner_id', l.owner_id, 'parent_lifecycle_status', COALESCE(l.lifecycle_status, 'active'), 'staff_id', sd.staff_id, 'status', COALESCE(sd.status, 'active'), 'permissions', COALESCE(sd.permissions, '{}'::jsonb), 'vertical_scopes', COALESCE(sd.vertical_scopes, '["enquiries"]'::jsonb)) ORDER BY sd.granted_at DESC NULLS LAST), '[]'::jsonb)
  INTO v_staff_assignments FROM public.staff_delegations sd JOIN public.listings l ON l.id = sd.listing_id
  WHERE l.owner_id = v_owner_id AND COALESCE(sd.status, 'active') = 'active' AND (NOT v_is_staff_caller OR sd.staff_id = v_caller_id);

  RETURN jsonb_build_object(
    'owner_id', v_owner_id,
    'caller_id', v_caller_id,
    'is_staff_caller', v_is_staff_caller,
    'owner_profile', jsonb_build_object(
      'id', v_owner_profile.id,
      'full_name', COALESCE(v_owner_profile.full_name, 'Business Owner'),
      'username', v_owner_profile.username,
      'role', COALESCE(v_owner_profile.role, 'owner'),
      'trial_used_at', CASE WHEN v_is_staff_caller THEN NULL ELSE v_owner_profile.trial_used_at END,
      'is_trial_eligible', CASE WHEN v_is_staff_caller THEN false ELSE (v_owner_profile.trial_used_at IS NULL) END
    ),
    'effective_entitlements', v_ent,
    'active_subscription', v_subscription_summary,
    'active_base_plans', v_active_base_plans,
    'quota_usage', jsonb_build_object(
      'listings', jsonb_build_object('used', v_used_listings, 'limit', v_limit_listings),
      'vehicle_listings', jsonb_build_object('used', v_used_vehicles, 'limit', v_limit_vehicles),
      'marketplace_items', jsonb_build_object('used', v_used_marketplace, 'limit', v_limit_marketplace),
      'active_staff', jsonb_build_object('used', v_used_staff, 'limit', v_limit_staff, 'enabled', v_staffing_enabled),
      'bulletins_this_month', jsonb_build_object('used', v_used_bulletins_month, 'limit', v_limit_bulletins_month, 'active_used', v_used_bulletins_active, 'active_limit', v_limit_bulletins_active)
    ),
    'targeted_vip_plans', v_targeted_plans,
    'trial_eligible_plans', v_trial_plans,
    'expiring_pay_per_items', v_expiring_items,
    'staff_assignments', v_staff_assignments
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_workspace_summary(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_owner_workspace_summary(uuid) TO authenticated, service_role;

-- =============================================================================
-- C. BACKFILL EXISTING VEHICLE PLANS & ALL-IN-ONE PLANS
-- =============================================================================

UPDATE public.subscription_plans sp
SET
  applicable_root_keys = CASE
    WHEN COALESCE(sp.applicable_root_keys, '{}'::text[]) = ARRAY['*']::text[] THEN ARRAY['*']::text[]
    WHEN 'vehicle_fleet' = ANY(COALESCE(sp.applicable_root_keys, '{}'::text[])) THEN sp.applicable_root_keys
    ELSE (SELECT COALESCE(array_agg(DISTINCT x), ARRAY['vehicle_fleet']::text[]) FROM unnest(COALESCE(sp.applicable_root_keys, '{}'::text[]) || ARRAY['vehicle_fleet']::text[]) AS x WHERE x IS NOT NULL AND x <> '')
  END,
  target_verticals = CASE
    WHEN COALESCE(sp.target_verticals, '{}'::text[]) = ARRAY['*']::text[] THEN ARRAY['*']::text[]
    WHEN 'vehicle_fleet' = ANY(COALESCE(sp.target_verticals, '{}'::text[])) THEN sp.target_verticals
    ELSE (SELECT COALESCE(array_agg(DISTINCT x), ARRAY['vehicle_fleet']::text[]) FROM unnest(COALESCE(sp.target_verticals, '{}'::text[]) || ARRAY['vehicle_fleet']::text[]) AS x WHERE x IS NOT NULL AND x <> '')
  END,
  addon_type = CASE WHEN COALESCE(sp.is_addon, false) = true AND (sp.slug ILIKE '%vehicle%' OR sp.slug ILIKE '%fleet%') THEN 'vehicle_pack' ELSE sp.addon_type END,
  features = COALESCE(sp.features, '{}'::jsonb) || jsonb_build_object('vehicle_fleet_listings', true),
  limits = COALESCE(sp.limits, '{}'::jsonb) || jsonb_build_object('max_vehicle_listings', GREATEST(
    CASE WHEN (sp.entitlements ->> 'max_vehicle_listings') ~ '^[0-9]+$' THEN (sp.entitlements ->> 'max_vehicle_listings')::integer ELSE 0 END,
    CASE WHEN (sp.limits ->> 'max_vehicle_listings') ~ '^[0-9]+$' THEN (sp.limits ->> 'max_vehicle_listings')::integer ELSE 0 END,
    CASE WHEN (sp.limits ->> 'max_vehicles') ~ '^[0-9]+$' THEN (sp.limits ->> 'max_vehicles')::integer ELSE 0 END,
    CASE WHEN (sp.entitlements #>> '{vehicles,limit}') ~ '^[0-9]+$' THEN (sp.entitlements #>> '{vehicles,limit}')::integer ELSE 0 END,
    COALESCE(sp.max_bookable_resources, CASE WHEN COALESCE(sp.is_addon, false) THEN 3 ELSE 4 END)
  )),
  entitlements = COALESCE(sp.entitlements, '{}'::jsonb) || jsonb_build_object(
    'max_vehicle_listings', GREATEST(
      CASE WHEN (sp.entitlements ->> 'max_vehicle_listings') ~ '^[0-9]+$' THEN (sp.entitlements ->> 'max_vehicle_listings')::integer ELSE 0 END,
      CASE WHEN (sp.limits ->> 'max_vehicle_listings') ~ '^[0-9]+$' THEN (sp.limits ->> 'max_vehicle_listings')::integer ELSE 0 END,
      CASE WHEN (sp.limits ->> 'max_vehicles') ~ '^[0-9]+$' THEN (sp.limits ->> 'max_vehicles')::integer ELSE 0 END,
      CASE WHEN (sp.entitlements #>> '{vehicles,limit}') ~ '^[0-9]+$' THEN (sp.entitlements #>> '{vehicles,limit}')::integer ELSE 0 END,
      COALESCE(sp.max_bookable_resources, CASE WHEN COALESCE(sp.is_addon, false) THEN 3 ELSE 4 END)
    ),
    'vehicle_fleet_listings', true
  ),
  updated_at = now()
WHERE sp.slug ILIKE '%vehicle%' OR sp.slug ILIKE '%fleet%';

UPDATE public.subscription_plans sp
SET
  applicable_root_keys = CASE
    WHEN COALESCE(sp.applicable_root_keys, '{}'::text[]) = ARRAY['*']::text[] THEN ARRAY['*']::text[]
    WHEN 'vehicle_fleet' = ANY(COALESCE(sp.applicable_root_keys, '{}'::text[])) THEN sp.applicable_root_keys
    ELSE (SELECT COALESCE(array_agg(DISTINCT x), ARRAY['vehicle_fleet']::text[]) FROM unnest(COALESCE(sp.applicable_root_keys, '{}'::text[]) || ARRAY['vehicle_fleet']::text[]) AS x WHERE x IS NOT NULL AND x <> '')
  END,
  target_verticals = CASE
    WHEN COALESCE(sp.target_verticals, '{}'::text[]) = ARRAY['*']::text[] THEN ARRAY['*']::text[]
    WHEN 'vehicle_fleet' = ANY(COALESCE(sp.target_verticals, '{}'::text[])) THEN sp.target_verticals
    ELSE (SELECT COALESCE(array_agg(DISTINCT x), ARRAY['vehicle_fleet']::text[]) FROM unnest(COALESCE(sp.target_verticals, '{}'::text[]) || ARRAY['vehicle_fleet']::text[]) AS x WHERE x IS NOT NULL AND x <> '')
  END,
  features = COALESCE(sp.features, '{}'::jsonb) || jsonb_build_object('vehicle_fleet_listings', true),
  updated_at = now()
WHERE COALESCE(sp.is_active, true) = true
  AND COALESCE(sp.is_archived, false) = false
  AND COALESCE(sp.is_addon, false) = false
  AND COALESCE(sp.can_use_seat_builder, false) = true
  AND (sp.slug ILIKE '%all_in_one%' OR sp.slug ILIKE '%all-in-one%' OR sp.slug ILIKE '%merchant%' OR sp.plan_scope = 'merchant_all_in_one');

NOTIFY pgrst, 'reload schema';

COMMIT;
