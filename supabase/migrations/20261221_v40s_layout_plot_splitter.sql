-- =============================================================================
-- v40s: Master Layout / Consecutive Plot Splitter
--
--  1. `count_owner_active_real_estate_slots()` — single source of truth for RE
--     slot usage. Plots whose profile is `sold_rented` no longer hold a slot.
--  2. `guard_listing_plan_and_admin_fields()` — RE cap uses the shared counter and
--     skips the cap for a listing whose own profile is already `sold_rented`.
--  3. `get_owner_property_slot_summary()` — same counter (meter == server truth).
--  4. `guard_real_estate_reactivation_quota()` — flipping a Sold plot back to
--     Available / Under Offer re-checks the owner's live RE cap.
--  5. `create_property_layout_with_plots(p_layout, p_plots)` — atomically inserts
--     `property_layouts` + N child `listings` + `listing_real_estate_profiles`.
--  6. `update_property_layout_shared_specs(p_layout_id, p_patch)` — owner edit of
--     shared road / Patta / NOC specs, propagated to every child plot profile.
--
-- Idempotent (CREATE OR REPLACE / DROP TRIGGER IF EXISTS); only touches functions
-- created by our own migrations (no extension functions).
-- =============================================================================
BEGIN;

-- 1. Shared RE slot counter --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.count_owner_active_real_estate_slots(
  p_owner_id uuid,
  p_exclude_listing_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COUNT(*)::integer
  FROM public.listings l
  WHERE l.owner_id = p_owner_id
    AND l.id IS DISTINCT FROM p_exclude_listing_id
    AND l.official_asset_type IS NULL
    AND public.is_real_estate_listing_row(l.listing_vertical, l.root_key, l.category)
    AND COALESCE(l.lifecycle_status, 'active') = 'active'
    AND COALESCE(l.status, 'draft') NOT IN ('draft', 'pending_payment', 'archived', 'rejected')
    AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now())
    AND NOT EXISTS (
      SELECT 1
      FROM public.listing_real_estate_profiles rp
      WHERE rp.listing_id = l.id
        AND rp.availability_status = 'sold_rented'
    );
$function$;

-- Internal helper (triggers / definer RPCs only): never expose per-owner counts.
REVOKE ALL ON FUNCTION public.count_owner_active_real_estate_slots(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.count_owner_active_real_estate_slots(uuid, uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_owner_active_real_estate_slots(uuid, uuid) TO service_role;

-- Resolve an owner's RE cap. NULL = unlimited.
CREATE OR REPLACE FUNCTION public.resolve_owner_real_estate_cap(p_owner_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ent jsonb;
  v_raw text;
BEGIN
  IF public.is_pnd_admin(p_owner_id) THEN
    RETURN NULL;
  END IF;
  v_ent := public.get_effective_entitlements(p_owner_id, NULL);
  IF COALESCE((v_ent ->> 'is_super_admin_bypass')::boolean, false) THEN
    RETURN NULL;
  END IF;
  v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_ent #>> '{limits,max_real_estate_listings}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    IF v_raw::integer < 0 OR v_raw::integer >= 9999 THEN
      RETURN NULL;
    END IF;
    RETURN v_raw::integer;
  END IF;
  RETURN 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_owner_real_estate_cap(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_owner_real_estate_cap(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_owner_real_estate_cap(uuid) TO service_role;

-- 2. Listing plan/admin guard (RE branch uses the shared counter) ----------------
CREATE OR REPLACE FUNCTION public.guard_listing_plan_and_admin_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean := false;
  v_is_hub_mgr boolean := false;
  v_ent jsonb;
  v_raw text;
  v_cap integer := NULL;
  v_used integer := 0;
  v_is_re boolean := false;
  v_is_perm boolean := false;
  v_is_pay_per_active boolean := false;
  v_is_counted_new boolean := false;
  v_was_counted_old boolean := false;
BEGIN
  IF current_setting('app.dd_internal_lifecycle_rpc', true) = '1' OR v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  v_is_admin := public.is_pnd_admin(v_uid);
  IF v_is_admin THEN
    RETURN NEW;
  END IF;

  v_is_hub_mgr := (COALESCE(NEW.hub_id, OLD.hub_id) IS NOT NULL AND public.is_hub_manager_for(COALESCE(NEW.hub_id, OLD.hub_id)));

  IF TG_OP = 'INSERT' THEN
    -- v40q1: featured_order DEFAULT 0 (not featured) is the neutral column default and is allowed;
    -- any non-zero order, is_featured = true, or a paid_until still require an admin/lifecycle RPC.
    IF NEW.paid_until IS NOT NULL
       OR COALESCE(NEW.is_featured, false) = true
       OR COALESCE(NEW.featured_order, 0) <> 0
       OR NEW.official_asset_type IS NOT NULL
       OR cardinality(COALESCE(NEW.attached_hub_ids, '{}'::uuid[])) > 0
       OR COALESCE(NEW.is_primary_free_listing, false) = true
       OR (NOT v_is_hub_mgr AND COALESCE(NEW.is_verified, false) = true)
    THEN
      RAISE EXCEPTION 'Only authorized administrators or internal lifecycle RPCs can set paid_until, featured status, verification, primary free slot, or official asset attributes.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.official_asset_type IS DISTINCT FROM OLD.official_asset_type
       OR NEW.attached_hub_ids IS DISTINCT FROM OLD.attached_hub_ids
       OR NEW.paid_until IS DISTINCT FROM OLD.paid_until
       OR NEW.is_featured IS DISTINCT FROM OLD.is_featured
       OR COALESCE(NEW.featured_order, 0) IS DISTINCT FROM COALESCE(OLD.featured_order, 0)
       OR NEW.is_primary_free_listing IS DISTINCT FROM OLD.is_primary_free_listing
       OR (NOT v_is_hub_mgr AND NEW.is_verified IS DISTINCT FROM OLD.is_verified)
    THEN
      RAISE EXCEPTION 'Only authorized administrators or internal lifecycle RPCs can modify paid_until, featured flags, verification, primary free slot, or official asset attributes.'
        USING ERRCODE = '42501';
    END IF;

    IF NOT v_is_hub_mgr AND OLD.lifecycle_status = 'custody_admin' AND NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status THEN
      RAISE EXCEPTION 'Listings in admin custody cannot be modified by owners.'
        USING ERRCODE = '42501';
    END IF;

    IF NOT v_is_hub_mgr
       AND OLD.lifecycle_status = 'plan_paused'
       AND NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status
       AND NEW.lifecycle_status <> 'archived_by_owner'
    THEN
      RAISE EXCEPTION 'This listing is paused due to plan limits. Upgrade your plan, stack an Add-On, or use Free-Slot Swap to reactivate it.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_is_hub_mgr AND (NEW.owner_id IS DISTINCT FROM v_uid) THEN
    RETURN NEW;
  END IF;

  v_is_pay_per_active := (NEW.paid_until IS NOT NULL AND NEW.paid_until > now());
  IF v_is_pay_per_active OR NEW.owner_id IS NULL OR NEW.official_asset_type IS NOT NULL THEN
    RETURN NEW;
  END IF;

  v_is_re := public.is_real_estate_listing_row(NEW.listing_vertical, NEW.root_key, NEW.category);
  v_is_perm := public.is_permanent_business_listing_row(
    NEW.listing_vertical,
    NEW.root_key,
    NEW.category,
    NEW.is_civic_record,
    NEW.official_asset_type
  );

  v_is_counted_new := (
    COALESCE(NEW.lifecycle_status, 'active') = 'active'
    AND COALESCE(NEW.status, 'draft') NOT IN ('draft', 'pending_payment', 'archived', 'rejected')
  );

  IF TG_OP = 'UPDATE' THEN
    v_was_counted_old := (
      COALESCE(OLD.lifecycle_status, 'active') = 'active'
      AND COALESCE(OLD.status, 'draft') NOT IN ('draft', 'pending_payment', 'archived', 'rejected')
      AND NOT (OLD.paid_until IS NOT NULL AND OLD.paid_until > now())
    );
  END IF;

  IF v_is_counted_new AND (TG_OP = 'INSERT' OR NOT v_was_counted_old) THEN
    IF v_is_re THEN
      -- v40s: a plot already marked Sold does not occupy a Real Estate slot.
      IF TG_OP = 'UPDATE' AND EXISTS (
        SELECT 1 FROM public.listing_real_estate_profiles rp
        WHERE rp.listing_id = NEW.id AND rp.availability_status = 'sold_rented'
      ) THEN
        RETURN NEW;
      END IF;

      v_cap := public.resolve_owner_real_estate_cap(NEW.owner_id);
      IF v_cap IS NOT NULL THEN
        v_used := public.count_owner_active_real_estate_slots(NEW.owner_id, NEW.id);
        IF v_used >= v_cap THEN
          RAISE EXCEPTION 'Real Estate listings require an active Real Estate plan, Property Pack Add-On, or a Pay-Per pass (active slots: % / %).', v_used, v_cap
            USING ERRCODE = 'P0001';
        END IF;
      END IF;
    ELSIF v_is_perm THEN
      v_ent := public.get_effective_entitlements(NEW.owner_id, NULL);
      v_raw := COALESCE(v_ent ->> 'max_listings', v_ent #>> '{limits,max_listings}');
      IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
        v_cap := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
      END IF;

      IF v_cap IS NOT NULL THEN
        SELECT COUNT(*)::integer
          INTO v_used
        FROM public.listings l
        WHERE l.owner_id = NEW.owner_id
          AND l.id IS DISTINCT FROM NEW.id
          AND public.is_permanent_business_listing_row(l.listing_vertical, l.root_key, l.category, l.is_civic_record, l.official_asset_type)
          AND COALESCE(l.lifecycle_status, 'active') = 'active'
          AND COALESCE(l.status, 'draft') NOT IN ('draft', 'pending_payment', 'archived', 'rejected')
          AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now());

        IF v_used >= v_cap THEN
          RAISE EXCEPTION 'Permanent business storefront limit reached (% / %). Upgrade your plan or stack the +1 Extra Business Storefront Add-On.', v_used, v_cap
            USING ERRCODE = 'P0001';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- 3. Owner slot summary (same counter) -------------------------------------------
CREATE OR REPLACE FUNCTION public.get_owner_property_slot_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_cap integer;
  v_unlimited boolean := false;
  v_used integer := 0;
  v_available jsonb;
  v_pending jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to view your property slots.' USING ERRCODE = '42501';
  END IF;

  v_cap := public.resolve_owner_real_estate_cap(v_uid);
  v_unlimited := v_cap IS NULL;
  v_used := public.count_owner_active_real_estate_slots(v_uid, NULL);

  SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.created_at ASC), '[]'::jsonb)
    INTO v_available
  FROM (
    SELECT id, module_key, duration_days, amount_inr, payment_method, upi_utr_ref,
           status, pass_status, pass_limits_snapshot, created_at
    FROM public.pay_per_orders
    WHERE user_id = v_uid
      AND module_key LIKE 'real_estate%'
      AND target_id IS NULL
      AND pass_status = 'available'
      AND status = 'paid'
  ) p;

  SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.created_at ASC), '[]'::jsonb)
    INTO v_pending
  FROM (
    SELECT id, module_key, duration_days, amount_inr, payment_method, upi_utr_ref,
           status, pass_status, pass_limits_snapshot, created_at
    FROM public.pay_per_orders
    WHERE user_id = v_uid
      AND module_key LIKE 'real_estate%'
      AND target_id IS NULL
      AND pass_status = 'pending_payment'
      AND status = 'pending_verification'
  ) p;

  RETURN jsonb_build_object(
    'is_unlimited', v_unlimited,
    'plan_max', CASE WHEN v_unlimited THEN NULL ELSE v_cap END,
    'plan_used', v_used,
    'plan_remaining', CASE WHEN v_unlimited THEN NULL ELSE GREATEST(0, v_cap - v_used) END,
    'available_passes', v_available,
    'pending_passes', v_pending
  );
END;
$function$;

-- 4. Sold → Available / Under Offer re-checks the live RE cap --------------------
CREATE OR REPLACE FUNCTION public.guard_real_estate_reactivation_quota()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_listing record;
  v_cap integer;
  v_used integer;
BEGIN
  IF OLD.availability_status IS DISTINCT FROM 'sold_rented'
     OR NEW.availability_status = 'sold_rented' THEN
    RETURN NEW;
  END IF;

  IF current_setting('role', true) = 'service_role'
     OR current_setting('app.dd_internal_lifecycle_rpc', true) = '1'
     OR v_uid IS NULL
     OR public.is_pnd_admin(v_uid) THEN
    RETURN NEW;
  END IF;

  SELECT l.id, l.owner_id, l.hub_id, l.status, l.lifecycle_status, l.paid_until, l.official_asset_type
    INTO v_listing
  FROM public.listings l
  WHERE l.id = NEW.listing_id;

  IF NOT FOUND
     OR v_listing.owner_id IS NULL
     OR v_listing.official_asset_type IS NOT NULL
     OR (v_listing.paid_until IS NOT NULL AND v_listing.paid_until > now())
     OR COALESCE(v_listing.lifecycle_status, 'active') <> 'active'
     OR COALESCE(v_listing.status, 'draft') IN ('draft', 'pending_payment', 'archived', 'rejected')
  THEN
    RETURN NEW;
  END IF;

  IF v_listing.owner_id IS DISTINCT FROM v_uid
     AND v_listing.hub_id IS NOT NULL
     AND public.is_hub_manager_for(v_listing.hub_id) THEN
    RETURN NEW;
  END IF;

  v_cap := public.resolve_owner_real_estate_cap(v_listing.owner_id);
  IF v_cap IS NULL THEN
    RETURN NEW;
  END IF;

  v_used := public.count_owner_active_real_estate_slots(v_listing.owner_id, v_listing.id);
  IF v_used >= v_cap THEN
    RAISE EXCEPTION 'All Real Estate slots are in use (% / %). Mark another plot Sold, stack +5 Real Estate Slots, or upgrade to re-list this plot.', v_used, v_cap
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_real_estate_reactivation_quota ON public.listing_real_estate_profiles;
CREATE TRIGGER trg_guard_real_estate_reactivation_quota
  BEFORE UPDATE OF availability_status ON public.listing_real_estate_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_real_estate_reactivation_quota();

-- 5. Atomic layout + consecutive plots creation ----------------------------------
CREATE OR REPLACE FUNCTION public.create_property_layout_with_plots(
  p_layout jsonb,
  p_plots jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_hub_id uuid;
  v_locality_id uuid;
  v_locality text;
  v_name text;
  v_cap integer;
  v_used integer;
  v_active_new integer := 0;
  v_plot_count integer;
  v_layout_id uuid;
  v_plot jsonb;
  v_listing_id uuid;
  v_listing_ids uuid[] := '{}';
  v_status text;
  v_ent jsonb;
  v_auto_verify boolean := false;
  v_category_id uuid;
  v_availability text;
  v_plot_no text;
  v_price numeric;
  v_area_sqft numeric;
  v_lat double precision;
  v_lng double precision;
  v_road jsonb;
  v_patta text;
  v_noc text;
  v_cover text;
  v_scenes jsonb;
  v_phone text;
  v_whatsapp text;
  v_title text;
  v_actor_name text;
  v_actor_role text;
  v_seen_numbers text[] := '{}';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to create a plot layout.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_layout) IS DISTINCT FROM 'object' OR jsonb_typeof(p_plots) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid layout payload.' USING ERRCODE = '22023';
  END IF;

  v_plot_count := jsonb_array_length(p_plots);
  IF v_plot_count < 2 OR v_plot_count > 30 THEN
    RAISE EXCEPTION 'A layout needs between 2 and 30 plots (got %).', v_plot_count USING ERRCODE = '22023';
  END IF;

  v_name := btrim(COALESCE(p_layout ->> 'name', ''));
  IF length(v_name) < 3 OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'Layout name must be 3–120 characters.' USING ERRCODE = '22023';
  END IF;

  v_hub_id := NULLIF(p_layout ->> 'hub_id', '')::uuid;
  IF v_hub_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.service_hubs h WHERE h.id = v_hub_id) THEN
    RAISE EXCEPTION 'Choose a valid service hub for this layout.' USING ERRCODE = '22023';
  END IF;

  v_locality_id := NULLIF(p_layout ->> 'locality_id', '')::uuid;
  IF v_locality_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.hub_localities hl WHERE hl.id = v_locality_id
  ) THEN
    v_locality_id := NULL;
  END IF;
  v_locality := NULLIF(btrim(COALESCE(p_layout ->> 'locality', '')), '');

  IF jsonb_typeof(p_layout -> 'parent_boundary_geojson') IS DISTINCT FROM 'object'
     OR (p_layout -> 'parent_boundary_geojson' ->> 'type') IS DISTINCT FROM 'Polygon' THEN
    RAISE EXCEPTION 'Draw the outer layout boundary before splitting plots.' USING ERRCODE = '22023';
  END IF;

  -- Entitlement gate: at least 2 Real Estate slots (or unlimited / super admin).
  v_cap := public.resolve_owner_real_estate_cap(v_uid);
  IF v_cap IS NOT NULL AND v_cap < 2 THEN
    RAISE EXCEPTION 'Subdividing a Patta tract into consecutive plots needs at least 2 Real Estate slots. Unlock with Real Estate Agent Starter.'
      USING ERRCODE = '42501';
  END IF;

  -- Validate plots + count active (available / under_offer) plots.
  FOR v_plot IN SELECT * FROM jsonb_array_elements(p_plots) LOOP
    v_availability := COALESCE(v_plot ->> 'availability_status', 'available');
    IF v_availability NOT IN ('available', 'under_offer', 'sold_rented') THEN
      RAISE EXCEPTION 'Invalid plot availability "%".', v_availability USING ERRCODE = '22023';
    END IF;
    IF v_availability <> 'sold_rented' THEN
      v_active_new := v_active_new + 1;
    END IF;
    v_plot_no := btrim(COALESCE(v_plot ->> 'plot_number', ''));
    IF v_plot_no = '' OR length(v_plot_no) > 20 THEN
      RAISE EXCEPTION 'Every plot needs a plot number (max 20 characters).' USING ERRCODE = '22023';
    END IF;
    IF v_plot_no = ANY (v_seen_numbers) THEN
      RAISE EXCEPTION 'Plot number "%" is used twice in this layout.', v_plot_no USING ERRCODE = '22023';
    END IF;
    v_seen_numbers := v_seen_numbers || v_plot_no;
    IF jsonb_typeof(v_plot -> 'boundary_geojson') IS DISTINCT FROM 'object'
       OR (v_plot -> 'boundary_geojson' ->> 'type') IS DISTINCT FROM 'Polygon' THEN
      RAISE EXCEPTION 'Plot % is missing its boundary polygon.', v_plot_no USING ERRCODE = '22023';
    END IF;
    IF COALESCE((v_plot ->> 'price_inr')::numeric, 0) < 0 THEN
      RAISE EXCEPTION 'Plot % has a negative price.', v_plot_no USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF v_cap IS NOT NULL THEN
    v_used := public.count_owner_active_real_estate_slots(v_uid, NULL);
    IF v_used + v_active_new > v_cap THEN
      RAISE EXCEPTION 'This layout needs % active plot slots but only % of % Real Estate slots are free. Mark some plots Sold or stack +5 Real Estate Slots.',
        v_active_new, GREATEST(0, v_cap - v_used), v_cap
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Publish status mirrors the single-property editor: auto-verify plans go live,
  -- everyone else enters the hub moderation queue.
  v_ent := public.get_effective_entitlements(v_uid, NULL);
  v_auto_verify := COALESCE((v_ent ->> 'auto_verify_listings')::boolean, false);
  v_status := CASE WHEN public.is_super_admin() OR v_auto_verify THEN 'published' ELSE 'pending' END;

  SELECT c.id INTO v_category_id
  FROM public.categories c
  WHERE c.slug = 'plots_land_sale' AND c.root_key = 'real_estate' AND c.is_active = true
  ORDER BY c.depth DESC NULLS LAST
  LIMIT 1;

  v_road := CASE WHEN jsonb_typeof(p_layout -> 'shared_road_specs') = 'object'
                 THEN p_layout -> 'shared_road_specs' ELSE '{}'::jsonb END;
  v_patta := COALESCE(NULLIF(p_layout ->> 'shared_patta_status', ''), 'verified_patta');
  IF v_patta NOT IN ('verified_patta', 'village_authority', 'leasehold', 'not_applicable') THEN
    v_patta := 'verified_patta';
  END IF;
  v_noc := NULLIF(btrim(COALESCE(p_layout ->> 'shared_village_noc', '')), '');
  v_cover := NULLIF(btrim(COALESCE(p_layout ->> 'cover_image', '')), '');
  IF v_cover IS NOT NULL AND v_cover !~* '^https?://' THEN
    v_cover := NULL;
  END IF;
  v_scenes := CASE WHEN jsonb_typeof(p_layout -> 'panorama_scenes') = 'array'
                   THEN p_layout -> 'panorama_scenes' ELSE '[]'::jsonb END;
  v_phone := NULLIF(btrim(COALESCE(p_layout ->> 'contact_phone', '')), '');
  v_whatsapp := COALESCE(NULLIF(btrim(COALESCE(p_layout ->> 'whatsapp', '')), ''), v_phone);

  INSERT INTO public.property_layouts (
    hub_id, owner_id, locality_id, locality, name, description,
    parent_boundary_geojson, total_area_sqft, total_plots, internal_lane_width_ft,
    shared_road_specs, shared_patta_status, shared_village_noc, is_active
  ) VALUES (
    v_hub_id, v_uid, v_locality_id, v_locality, v_name,
    NULLIF(btrim(COALESCE(p_layout ->> 'description', '')), ''),
    p_layout -> 'parent_boundary_geojson',
    NULLIF(p_layout ->> 'total_area_sqft', '')::numeric,
    v_plot_count,
    NULLIF(p_layout ->> 'internal_lane_width_ft', '')::numeric,
    v_road, v_patta, v_noc, true
  )
  RETURNING id INTO v_layout_id;

  FOR v_plot IN SELECT * FROM jsonb_array_elements(p_plots) LOOP
    v_availability := COALESCE(v_plot ->> 'availability_status', 'available');
    v_plot_no := btrim(v_plot ->> 'plot_number');
    v_price := GREATEST(0, COALESCE(NULLIF(v_plot ->> 'price_inr', '')::numeric, 0));
    v_area_sqft := NULLIF(v_plot ->> 'area_sqft', '')::numeric;
    v_lat := NULLIF(v_plot ->> 'lat', '')::double precision;
    v_lng := NULLIF(v_plot ->> 'lng', '')::double precision;
    IF v_lat IS NULL OR v_lng IS NULL OR v_lat NOT BETWEEN -90 AND 90 OR v_lng NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'Plot % has an invalid centre point.', v_plot_no USING ERRCODE = '22023';
    END IF;
    v_title := left('Plot #' || v_plot_no || ' · ' || v_name, 160);

    -- Sold plots are inserted as draft first so the insert never takes a slot,
    -- then promoted once their sold profile exists (guard skips Sold plots).
    INSERT INTO public.listings (
      owner_id, hub_id, locality_id, locality, address, title,
      short_description, description,
      category, category_id, subcategory, root_key, listing_vertical, is_civic_record,
      price, contact_phone, whatsapp,
      coordinates, lat, lng,
      cover_image, gallery_images,
      feature_config, status, lifecycle_status, created_at, updated_at
    ) VALUES (
      v_uid, v_hub_id, v_locality_id, COALESCE(v_locality, 'Churachandpur'),
      COALESCE(v_locality, v_name),
      v_title,
      left(
        'Plot #' || v_plot_no || ' in ' || v_name
        || CASE WHEN v_area_sqft IS NOT NULL THEN ' · ' || round(v_area_sqft)::text || ' sq.ft' ELSE '' END
        || CASE WHEN COALESCE((v_plot ->> 'is_corner_plot')::boolean, false) THEN ' · Corner plot' ELSE '' END,
        140
      ),
      'Consecutive Patta plot #' || v_plot_no || ' in the ' || v_name || ' layout'
        || COALESCE(' (' || v_locality || ')', '') || '.',
      'real_estate', v_category_id, 'For Sale · Plots & Land', 'real_estate', 'real_estate', false,
      CASE WHEN v_price > 0 THEN v_price ELSE NULL END, v_phone, v_whatsapp,
      jsonb_build_object('lat', v_lat, 'lng', v_lng), v_lat, v_lng,
      v_cover, CASE WHEN v_cover IS NOT NULL THEN jsonb_build_array(v_cover) ELSE '[]'::jsonb END,
      jsonb_build_object(
        'enquiries', true, 'shop_catalogue', false, 'restaurant_food', false, 'print_order', false,
        'bookings', false, 'pick_n_drop', false, 'pos_counter', false, 'staffing', false
      ),
      CASE WHEN v_availability = 'sold_rented' THEN 'draft' ELSE v_status END,
      'active', now(), now()
    )
    RETURNING id INTO v_listing_id;

    INSERT INTO public.listing_real_estate_profiles (
      listing_id, hub_id, deal_type, property_type, price_inr, price_period, is_negotiable,
      area_sqft, area_unit, area_value, land_area_text,
      patta_status, road_access, listed_by_role, show_exact_pin,
      availability_status, boundary_geojson, layout_id, plot_number,
      main_road_name, main_road_distance_m, approach_road_width_ft, approach_road_surface,
      road_frontage_ft, is_corner_plot, village_authority_noc, panorama_scenes, furnishing
    ) VALUES (
      v_listing_id, v_hub_id, 'sale', 'plot_land', v_price, 'total',
      COALESCE((v_plot ->> 'is_negotiable')::boolean, true),
      CASE WHEN v_area_sqft IS NOT NULL THEN round(v_area_sqft)::integer ELSE NULL END,
      'sqft', v_area_sqft,
      NULLIF(v_plot ->> 'land_area_text', ''),
      v_patta,
      CASE
        WHEN COALESCE((v_road ->> 'approach_road_width_ft')::numeric, 0) >= 10 THEN 'car_accessible'
        WHEN COALESCE((v_road ->> 'approach_road_width_ft')::numeric, 0) > 0 THEN 'two_wheeler_only'
        ELSE 'car_accessible'
      END,
      CASE WHEN v_cap IS NULL OR v_cap >= 2 THEN 'agent' ELSE 'owner' END,
      true,
      v_availability,
      v_plot -> 'boundary_geojson',
      v_layout_id,
      v_plot_no,
      NULLIF(v_road ->> 'main_road_name', ''),
      NULLIF(v_road ->> 'main_road_distance_m', '')::numeric::integer,
      NULLIF(v_road ->> 'approach_road_width_ft', '')::numeric,
      NULLIF(v_road ->> 'approach_road_surface', ''),
      NULLIF(v_plot ->> 'road_frontage_ft', '')::numeric,
      COALESCE((v_plot ->> 'is_corner_plot')::boolean, false),
      v_noc,
      v_scenes,
      'not_applicable'
    );

    IF v_availability = 'sold_rented' THEN
      UPDATE public.listings SET status = v_status, updated_at = now() WHERE id = v_listing_id;
    END IF;

    v_listing_ids := v_listing_ids || v_listing_id;
  END LOOP;

  UPDATE public.property_layouts
  SET total_area_sqft = COALESCE(
        total_area_sqft,
        (SELECT SUM(NULLIF(x ->> 'area_sqft', '')::numeric) FROM jsonb_array_elements(p_plots) x)
      ),
      updated_at = now()
  WHERE id = v_layout_id;

  SELECT COALESCE(p.full_name, p.email), COALESCE(p.role, 'owner')
    INTO v_actor_name, v_actor_role
  FROM public.profiles p WHERE p.id = v_uid;

  INSERT INTO public.audit_logs (
    actor_id, actor_name, actor_role, workspace, action,
    target_id, target_name, details, target_table, metadata
  ) VALUES (
    v_uid, v_actor_name, v_actor_role, 'owner_workspace', 'property_layout_created',
    v_layout_id::text, v_name,
    'Split layout "' || v_name || '" into ' || v_plot_count || ' consecutive plots (' || v_active_new || ' active).',
    'property_layouts',
    jsonb_build_object(
      'hub_id', v_hub_id,
      'plot_count', v_plot_count,
      'active_plots', v_active_new,
      'listing_ids', to_jsonb(v_listing_ids),
      'status', v_status
    )
  );

  RETURN jsonb_build_object(
    'layout_id', v_layout_id,
    'listing_ids', to_jsonb(v_listing_ids),
    'status', v_status,
    'active_plots', v_active_new
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_property_layout_with_plots(jsonb, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_property_layout_with_plots(jsonb, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.create_property_layout_with_plots(jsonb, jsonb) TO authenticated, service_role;

-- 6. Shared spec edit, propagated to every plot ---------------------------------
CREATE OR REPLACE FUNCTION public.update_property_layout_shared_specs(
  p_layout_id uuid,
  p_patch jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_layout public.property_layouts%ROWTYPE;
  v_road jsonb;
  v_patta text;
  v_noc text;
  v_name text;
  v_updated integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_layout FROM public.property_layouts WHERE id = p_layout_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Layout not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_layout.owner_id IS DISTINCT FROM v_uid AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only the layout owner can edit shared specs.' USING ERRCODE = '42501';
  END IF;

  v_name := COALESCE(NULLIF(btrim(COALESCE(p_patch ->> 'name', '')), ''), v_layout.name);
  IF length(v_name) < 3 OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'Layout name must be 3–120 characters.' USING ERRCODE = '22023';
  END IF;
  v_road := CASE WHEN jsonb_typeof(p_patch -> 'shared_road_specs') = 'object'
                 THEN v_layout.shared_road_specs || (p_patch -> 'shared_road_specs')
                 ELSE v_layout.shared_road_specs END;
  v_patta := COALESCE(NULLIF(p_patch ->> 'shared_patta_status', ''), v_layout.shared_patta_status, 'verified_patta');
  IF v_patta NOT IN ('verified_patta', 'village_authority', 'leasehold', 'not_applicable') THEN
    v_patta := 'verified_patta';
  END IF;
  v_noc := CASE WHEN p_patch ? 'shared_village_noc'
                THEN NULLIF(btrim(COALESCE(p_patch ->> 'shared_village_noc', '')), '')
                ELSE v_layout.shared_village_noc END;

  UPDATE public.property_layouts
  SET name = v_name,
      shared_road_specs = v_road,
      shared_patta_status = v_patta,
      shared_village_noc = v_noc,
      updated_at = now()
  WHERE id = p_layout_id;

  UPDATE public.listing_real_estate_profiles rp
  SET patta_status = v_patta,
      village_authority_noc = v_noc,
      main_road_name = NULLIF(v_road ->> 'main_road_name', ''),
      main_road_distance_m = NULLIF(v_road ->> 'main_road_distance_m', '')::numeric::integer,
      approach_road_width_ft = NULLIF(v_road ->> 'approach_road_width_ft', '')::numeric,
      approach_road_surface = NULLIF(v_road ->> 'approach_road_surface', '')
  WHERE rp.layout_id = p_layout_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO public.audit_logs (
    actor_id, actor_role, workspace, action, target_id, target_name, details, target_table, metadata
  ) VALUES (
    v_uid, CASE WHEN public.is_super_admin() THEN 'super_admin' ELSE 'owner' END, 'owner_workspace',
    'property_layout_specs_updated', p_layout_id::text, v_name,
    'Updated shared road / Patta specs on ' || v_updated || ' plots.',
    'property_layouts',
    jsonb_build_object('plots_updated', v_updated)
  );

  RETURN jsonb_build_object('layout_id', p_layout_id, 'plots_updated', v_updated);
END;
$function$;

REVOKE ALL ON FUNCTION public.update_property_layout_shared_specs(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_property_layout_shared_specs(uuid, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.update_property_layout_shared_specs(uuid, jsonb) TO authenticated, service_role;

COMMIT;
