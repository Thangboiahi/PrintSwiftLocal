-- =============================================================================
-- Sprint v40-E1: Pay-Per Included Features & Canonical Payment Policies
-- =============================================================================
-- 1. Adds `included_features jsonb NOT NULL DEFAULT '{}'::jsonb` to
--    `public.pay_per_pricing_configs` and backfills module-specific defaults
--    for `marketplace_item`, `bulletin_post`, `real_estate_sale`, and
--    `real_estate_rent`.
-- 2. Updates `public.calculate_pay_per_quote` to return `included_features` in
--    its quote payload.
-- 3. Idempotently seeds canonical `public.payment_feature_policies` rows
--    covering all 7 Platform Services (`scope_type = 'feature'`, including
--    `subscriptions` & `bus_ticket`) and all 7 Business Types
--    (`scope_type = 'listing_type'`).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Add `included_features` JSONB column to `public.pay_per_pricing_configs`
-- -----------------------------------------------------------------------------
ALTER TABLE public.pay_per_pricing_configs
  ADD COLUMN IF NOT EXISTS included_features jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.pay_per_pricing_configs
SET included_features = jsonb_build_object(
  'max_photos', 6,
  'allow_online_checkout', true,
  'allow_pnd_delivery', true,
  'allow_variants', true,
  'featured_included', false,
  'auto_verify', false
)
WHERE module_key = 'marketplace_item'
  AND (included_features IS NULL OR included_features = '{}'::jsonb);

UPDATE public.pay_per_pricing_configs
SET included_features = jsonb_build_object(
  'max_photos', 6,
  'allow_youtube', true,
  'allow_entity_link', true,
  'featured_included', false,
  'auto_verify', false
)
WHERE module_key = 'bulletin_post'
  AND (included_features IS NULL OR included_features = '{}'::jsonb);

UPDATE public.pay_per_pricing_configs
SET included_features = jsonb_build_object(
  'max_photos', 10,
  'allow_panorama_360', true,
  'max_panorama_360', 2,
  'allow_boundary_polygon', true,
  'allow_site_visits', true,
  'featured_included', false,
  'auto_verify', false
)
WHERE module_key IN ('real_estate_sale', 'real_estate_rent')
  AND (included_features IS NULL OR included_features = '{}'::jsonb);

-- -----------------------------------------------------------------------------
-- 2. Include `included_features` in `public.calculate_pay_per_quote` return
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.calculate_pay_per_quote(
  p_module_key text,
  p_duration_days integer,
  p_property_price_inr numeric DEFAULT NULL,
  p_area_value numeric DEFAULT NULL,
  p_area_unit text DEFAULT 'sqft',
  p_addon_ids text[] DEFAULT '{}'::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg public.pay_per_pricing_configs%ROWTYPE;
  v_unit text := lower(trim(COALESCE(p_area_unit, 'sqft')));
  v_normalized_sqft numeric := 0;
  v_slab jsonb := NULL;
  v_matched_slab jsonb := NULL;
  v_base_inr numeric(10,2) := 0;
  v_resolved_days integer := COALESCE(p_duration_days, 30);
  v_resolved_slab_label text := '';
  v_price_band jsonb := NULL;
  v_price_surcharge_inr numeric(10,2) := 0;
  v_price_band_label text := NULL;
  v_area_band jsonb := NULL;
  v_area_surcharge_inr numeric(10,2) := 0;
  v_area_band_label text := NULL;
  v_addon jsonb := NULL;
  v_addons_total_inr numeric(10,2) := 0;
  v_selected_addons jsonb := '[]'::jsonb;
  v_raw_total_inr numeric(10,2) := 0;
  v_final_total_inr numeric(10,2) := 0;
  v_cap_applied text := NULL;
BEGIN
  SELECT *
    INTO v_cfg
  FROM public.pay_per_pricing_configs
  WHERE module_key = trim(COALESCE(p_module_key, ''));

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or unconfigured pay-per module_key: %', p_module_key
      USING ERRCODE = '22023';
  END IF;

  -- 1. Resolve matching duration slab (exact days match, or nearest slab fallback)
  IF jsonb_typeof(v_cfg.duration_slabs) = 'array' AND jsonb_array_length(v_cfg.duration_slabs) > 0 THEN
    FOR v_slab IN
      SELECT value FROM jsonb_array_elements(v_cfg.duration_slabs)
    LOOP
      IF COALESCE((v_slab->>'days')::integer, 0) = p_duration_days THEN
        v_matched_slab := v_slab;
        EXIT;
      END IF;
      IF v_matched_slab IS NULL THEN
        v_matched_slab := v_slab;
      END IF;
    END LOOP;
  END IF;

  IF v_matched_slab IS NOT NULL THEN
    v_base_inr := GREATEST(0, COALESCE((v_matched_slab->>'price_inr')::numeric, 0));
    v_resolved_days := GREATEST(1, COALESCE((v_matched_slab->>'days')::integer, COALESCE(p_duration_days, 30)));
    v_resolved_slab_label := COALESCE(v_matched_slab->>'label', v_resolved_days || ' Days');
  ELSE
    v_base_inr := 0;
    v_resolved_days := GREATEST(1, COALESCE(p_duration_days, 30));
    v_resolved_slab_label := v_resolved_days || ' Days';
  END IF;

  -- 2. Normalize area value -> sq.ft (sqft, sqm, acre, sangam)
  IF p_area_value IS NOT NULL AND p_area_value > 0 THEN
    IF v_unit IN ('sqm', 'sq.m', 'm2', 'sq_m') THEN
      v_normalized_sqft := round(p_area_value * 10.7639104, 2);
    ELSIF v_unit IN ('acre', 'acres') THEN
      v_normalized_sqft := round(p_area_value * 43560.0, 2);
    ELSIF v_unit IN ('sangam', 'sangams') THEN
      v_normalized_sqft := round(p_area_value * 27225.0, 2);
    ELSE
      v_normalized_sqft := round(p_area_value, 2);
    END IF;
  END IF;

  -- 3. Evaluate Real Estate Property Price Band surcharge
  IF p_property_price_inr IS NOT NULL
     AND p_property_price_inr >= 0
     AND jsonb_typeof(v_cfg.price_bands) = 'array' THEN
    FOR v_price_band IN
      SELECT value FROM jsonb_array_elements(v_cfg.price_bands)
    LOOP
      IF p_property_price_inr >= COALESCE((v_price_band->>'min_inr')::numeric, 0)
         AND (
           v_price_band->'max_inr' IS NULL
           OR v_price_band->'max_inr' = 'null'::jsonb
           OR (v_price_band->>'max_inr') = ''
           OR p_property_price_inr <= (v_price_band->>'max_inr')::numeric
         ) THEN
        v_price_surcharge_inr := GREATEST(0, COALESCE((v_price_band->>'surcharge_inr')::numeric, 0));
        v_price_band_label := COALESCE(v_price_band->>'label', 'Price Bracket');
        EXIT;
      END IF;
    END LOOP;
  END IF;

  -- 4. Evaluate Real Estate Land / Floor Area Band surcharge (in normalized sq.ft)
  IF v_normalized_sqft > 0
     AND jsonb_typeof(v_cfg.area_bands_sqft) = 'array' THEN
    FOR v_area_band IN
      SELECT value FROM jsonb_array_elements(v_cfg.area_bands_sqft)
    LOOP
      IF v_normalized_sqft >= COALESCE((v_area_band->>'min_sqft')::numeric, 0)
         AND (
           v_area_band->'max_sqft' IS NULL
           OR v_area_band->'max_sqft' = 'null'::jsonb
           OR (v_area_band->>'max_sqft') = ''
           OR v_normalized_sqft <= (v_area_band->>'max_sqft')::numeric
         ) THEN
        v_area_surcharge_inr := GREATEST(0, COALESCE((v_area_band->>'surcharge_inr')::numeric, 0));
        v_area_band_label := COALESCE(v_area_band->>'label', 'Area Bracket');
        EXIT;
      END IF;
    END LOOP;
  END IF;

  -- 5. Evaluate optional Add-ons (honoring enabled != false)
  IF COALESCE(array_length(p_addon_ids, 1), 0) > 0
     AND jsonb_typeof(v_cfg.addons) = 'array' THEN
    FOR v_addon IN
      SELECT value FROM jsonb_array_elements(v_cfg.addons)
    LOOP
      IF COALESCE((v_addon->>'enabled')::boolean, true) = true
         AND (v_addon->>'id') = ANY(p_addon_ids) THEN
        v_addons_total_inr := v_addons_total_inr + GREATEST(0, COALESCE((v_addon->>'price_inr')::numeric, 0));
        v_selected_addons := v_selected_addons || jsonb_build_array(
          jsonb_build_object(
            'id', v_addon->>'id',
            'label', COALESCE(v_addon->>'label', v_addon->>'id'),
            'price_inr', GREATEST(0, COALESCE((v_addon->>'price_inr')::numeric, 0))
          )
        );
      END IF;
    END LOOP;
  END IF;

  v_raw_total_inr := v_base_inr + v_price_surcharge_inr + v_area_surcharge_inr + v_addons_total_inr;
  v_final_total_inr := v_raw_total_inr;

  -- 6. Clamp between min_cap_inr and max_cap_inr
  IF v_cfg.min_cap_inr IS NOT NULL AND v_final_total_inr < v_cfg.min_cap_inr THEN
    v_final_total_inr := v_cfg.min_cap_inr;
    v_cap_applied := 'min_cap';
  END IF;

  IF v_cfg.max_cap_inr IS NOT NULL AND v_cfg.max_cap_inr > 0 AND v_final_total_inr > v_cfg.max_cap_inr THEN
    v_final_total_inr := v_cfg.max_cap_inr;
    v_cap_applied := 'max_cap';
  END IF;

  RETURN jsonb_build_object(
    'module_key', v_cfg.module_key,
    'module_label', v_cfg.label,
    'is_enabled', v_cfg.is_enabled,
    'duration_days', v_resolved_days,
    'duration_label', v_resolved_slab_label,
    'base_inr', round(v_base_inr, 2),
    'property_price_inr', p_property_price_inr,
    'price_band_label', v_price_band_label,
    'price_surcharge_inr', round(v_price_surcharge_inr, 2),
    'input_area_value', p_area_value,
    'input_area_unit', v_unit,
    'normalized_sqft', v_normalized_sqft,
    'area_band_label', v_area_band_label,
    'area_surcharge_inr', round(v_area_surcharge_inr, 2),
    'selected_addons', v_selected_addons,
    'addons_total_inr', round(v_addons_total_inr, 2),
    'raw_total_inr', round(v_raw_total_inr, 2),
    'min_cap_inr', v_cfg.min_cap_inr,
    'max_cap_inr', v_cfg.max_cap_inr,
    'cap_applied', v_cap_applied,
    'total_inr', round(v_final_total_inr, 2),
    'included_features', COALESCE(v_cfg.included_features, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_pay_per_quote(text, integer, numeric, numeric, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.calculate_pay_per_quote(text, integer, numeric, numeric, text, text[]) TO anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Seed canonical `public.payment_feature_policies` rows
-- -----------------------------------------------------------------------------
INSERT INTO public.payment_feature_policies (
  scope_key,
  scope_type,
  label,
  upi_enabled,
  manual_enabled,
  escrow_required,
  allow_listing_override
)
VALUES
  -- Platform Services (scope_type = 'feature')
  ('pnd', 'feature', 'Pick N Drop Deliveries & Rides', true, true, true, false),
  ('vehicles', 'feature', 'Scheduled Vehicles & Charters', true, true, true, false),
  ('bus_ticket', 'feature', 'Inter-City Bus & Counter Tickets', true, true, true, true),
  ('print_order', 'feature', 'Print Hub & Document Printing', true, true, false, true),
  ('marketplace', 'feature', 'Shop & Food Marketplace', true, true, false, true),
  ('bulletin', 'feature', 'Community Bulletins & Paid Posts', true, true, false, false),
  ('subscriptions', 'feature', 'Partner Plans & Add-On Packs', true, true, false, false),
  -- Business Types (scope_type = 'listing_type')
  ('shop_catalogue', 'listing_type', 'Shops & Retail Stores', true, true, false, true),
  ('restaurant_food', 'listing_type', 'Restaurants, Cafés & Bakeries', true, true, false, true),
  ('print_digital', 'listing_type', 'Print & Digital Shops', true, true, false, true),
  ('booking_venue', 'listing_type', 'Turfs, Halls & Bookable Venues', true, true, false, true),
  ('hotel_stay', 'listing_type', 'Hotels, Lodges & Homestays', true, true, false, true),
  ('real_estate', 'listing_type', 'Real Estate & Property Listings', true, true, false, true),
  ('general', 'listing_type', 'General Local Businesses & Services', true, true, false, true)
ON CONFLICT (scope_key) DO NOTHING;

COMMIT;
