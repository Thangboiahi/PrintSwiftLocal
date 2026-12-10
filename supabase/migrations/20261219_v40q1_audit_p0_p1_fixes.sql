-- ============================================================================
-- v40q1 — v40 full-E2E audit P0/P1 database fixes (idempotent)
--   C4-01 (P0) listings.featured_order DEFAULT 0 tripped guard_listing_plan_and_admin_fields
--              on every non-admin INSERT -> owners could not create any listing.
--   C3-01 (P0) populate_pay_per_order_hub_id_v21b / suggest_leaf_category read the
--              nonexistent profiles.home_hub_id (real column: default_hub_id).
--              (search_users_by_username only uses `home_hub_id` as an OUTPUT alias of
--               p.default_hub_id — not a bug, left untouched to keep its return type.)
--   C5-01 (P1) staff invite to a draft listing could be sent but never accepted:
--              the accept gate used get_effective_entitlements(owner, listing) whose plan
--              scope (applicable_root_keys) did not yet match the unpublished draft, while
--              the invite gate used owner-level entitlements. Invite and accept now run the
--              SAME gate, and draft/pending listings inherit the owner's staffing entitlement.
--   C4-12 (P0) listings INSERT open to any authenticated user (masked by C4-01); now partner-gated.
--   C3-02 (P1) Property Pass checkout obeyed the buyer-facing real_estate policy (UPI off);
--              platform pay-per fees now obey the `subscriptions` policy.
--   C4-10 (P2) notifications INSERT had no RLS policy, so hub-manager/admin moderation
--              notices raised "new row violates row-level security policy". The new policy
--              mirrors emit_notification()'s existing authorization exactly (no widening).
--              (EXECUTE on get_user_operational_hats / get_my_actionable_badges /
--               get_assistant_channel_badges is re-asserted for authenticated + service_role;
--               the logged denials were anon pre-session calls, fixed app-side.)
-- Ordered after 20261218 so a fresh replay keeps these definitions.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- C4-01: treat the column default (featured_order = 0, not featured) as "not set"
-- ---------------------------------------------------------------------------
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
  -- Trusted internal lifecycle RPCs, service_role, or migration scripts bypass owner guard
  IF current_setting('app.dd_internal_lifecycle_rpc', true) = '1' OR v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  v_is_admin := public.is_pnd_admin(v_uid);
  IF v_is_admin THEN
    RETURN NEW;
  END IF;

  v_is_hub_mgr := (COALESCE(NEW.hub_id, OLD.hub_id) IS NOT NULL AND public.is_hub_manager_for(COALESCE(NEW.hub_id, OLD.hub_id)));

  -- 1. Block non-admin direct tampering with admin-only columns & internal lifecycle flags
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

    -- Block direct unpausing of custody_admin or plan_paused listings outside authorized RPCs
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

  -- Hub managers performing moderation updates are exempt from owner quota checks
  IF v_is_hub_mgr AND (NEW.owner_id IS DISTINCT FROM v_uid) THEN
    RETURN NEW;
  END IF;

  -- 2. Split Business vs. Real Estate Quota Guard (for non-official, non-Pay-Per active listings)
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

  -- Only enforce cap when creating or transitioning into a counted active slot
  IF v_is_counted_new AND (TG_OP = 'INSERT' OR NOT v_was_counted_old) THEN
    v_ent := public.get_effective_entitlements(NEW.owner_id, NULL);

    IF v_is_re THEN
      v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_ent #>> '{limits,max_real_estate_listings}');
      IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
        v_cap := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
      ELSE
        v_cap := 0;
      END IF;

      IF v_cap IS NOT NULL THEN
        SELECT COUNT(*)::integer
          INTO v_used
        FROM public.listings l
        WHERE l.owner_id = NEW.owner_id
          AND l.id IS DISTINCT FROM NEW.id
          AND l.official_asset_type IS NULL
          AND public.is_real_estate_listing_row(l.listing_vertical, l.root_key, l.category)
          AND COALESCE(l.lifecycle_status, 'active') = 'active'
          AND COALESCE(l.status, 'draft') NOT IN ('draft', 'pending_payment', 'archived', 'rejected')
          AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now());

        IF v_used >= v_cap THEN
          RAISE EXCEPTION 'Real Estate listings require an active Real Estate plan, Property Pack Add-On, or a Pay-Per pass (active slots: % / %).', v_used, v_cap
            USING ERRCODE = 'P0001';
        END IF;
      END IF;
    ELSIF v_is_perm THEN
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

-- ---------------------------------------------------------------------------
-- C3-01: profiles.home_hub_id never existed -> use default_hub_id
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.populate_pay_per_order_hub_id_v21b()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.hub_id IS NULL THEN
    IF NEW.target_table = 'listings' THEN
      SELECT hub_id INTO NEW.hub_id FROM public.listings WHERE id = NEW.target_id LIMIT 1;
    ELSIF NEW.target_table = 'bulletins' THEN
      SELECT hub_id INTO NEW.hub_id FROM public.bulletins WHERE id = NEW.target_id LIMIT 1;
    ELSIF NEW.target_table IN ('marketplace_products', 'marketplace_items') AND to_regclass('public.marketplace_products') IS NOT NULL THEN
      SELECT hub_id INTO NEW.hub_id FROM public.marketplace_products WHERE id = NEW.target_id LIMIT 1;
    END IF;
    IF NEW.hub_id IS NULL AND NEW.user_id IS NOT NULL THEN
      SELECT default_hub_id INTO NEW.hub_id FROM public.profiles WHERE id = NEW.user_id LIMIT 1;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.suggest_leaf_category(p_parent_id uuid, p_name text, p_hub_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_name text := regexp_replace(trim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  v_base_slug text;
  v_candidate_slug text;
  v_pending_count int := 0;
  v_parent record;
  v_existing record;
  v_inserted record;
  v_suffix int := 1;
  v_hub_id uuid := p_hub_id;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to suggest a new category.' USING ERRCODE = '42501';
  END IF;

  IF p_parent_id IS NULL THEN
    RAISE EXCEPTION 'A parent Level-1 System Root or Level-2 category is required.' USING ERRCODE = '22023';
  END IF;

  IF char_length(v_clean_name) < 2 OR char_length(v_clean_name) > 60 THEN
    RAISE EXCEPTION 'Category name must be between 2 and 60 characters.' USING ERRCODE = '22023';
  END IF;

  IF v_hub_id IS NULL THEN
    SELECT default_hub_id INTO v_hub_id
    FROM public.profiles
    WHERE id = v_uid;
  END IF;

  SELECT id, entity_type, root_key, depth, display_name, icon_key, accent_color, is_active, review_status
    INTO v_parent
  FROM public.categories
  WHERE id = p_parent_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected parent category does not exist.' USING ERRCODE = '23503';
  END IF;

  IF v_parent.is_active IS DISTINCT FROM true OR v_parent.review_status IS DISTINCT FROM 'official' THEN
    RAISE EXCEPTION 'Suggestions must be placed under an active official category.' USING ERRCODE = '22023';
  END IF;

  IF v_parent.depth IS NULL OR v_parent.depth NOT IN (1, 2) THEN
    RAISE EXCEPTION 'Maximum category depth is 3 levels. Choose a Level-1 System Root or Level-2 parent.' USING ERRCODE = '22023';
  END IF;

  v_base_slug := lower(regexp_replace(v_clean_name, '[^a-zA-Z0-9]+', '-', 'g'));
  v_base_slug := trim(both '-' FROM v_base_slug);
  IF char_length(v_base_slug) < 2 THEN
    v_base_slug := 'cat-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  END IF;
  v_base_slug := left(v_base_slug, 52);

  SELECT * INTO v_existing
  FROM public.categories c
  WHERE c.entity_type = v_parent.entity_type
    AND c.root_key = v_parent.root_key
    AND c.review_status = 'official'
    AND c.is_active = true
    AND (lower(trim(c.display_name)) = lower(v_clean_name) OR lower(c.slug) = v_base_slug)
  ORDER BY c.depth DESC, c.sort_order ASC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'existing_official',
      'message', format('"%s" already exists under %s and has been selected.', v_existing.display_name, v_parent.root_key),
      'category', jsonb_build_object(
        'id', v_existing.id, 'slug', v_existing.slug, 'display_name', v_existing.display_name,
        'entity_type', v_existing.entity_type, 'root_key', v_existing.root_key,
        'parent_id', v_existing.parent_id, 'depth', v_existing.depth,
        'review_status', v_existing.review_status, 'is_active', v_existing.is_active
      )
    );
  END IF;

  SELECT * INTO v_existing
  FROM public.categories c
  WHERE c.entity_type = v_parent.entity_type
    AND c.root_key = v_parent.root_key
    AND c.review_status = 'pending_review'
    AND c.suggested_by = v_uid
    AND (lower(trim(c.display_name)) = lower(v_clean_name) OR lower(c.slug) = v_base_slug)
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'existing_pending',
      'message', format('Your pending suggestion "%s" has been selected.', v_existing.display_name),
      'category', jsonb_build_object(
        'id', v_existing.id, 'slug', v_existing.slug, 'display_name', v_existing.display_name,
        'entity_type', v_existing.entity_type, 'root_key', v_existing.root_key,
        'parent_id', v_existing.parent_id, 'depth', v_existing.depth,
        'review_status', v_existing.review_status, 'is_active', v_existing.is_active
      )
    );
  END IF;

  SELECT count(*) INTO v_pending_count
  FROM public.categories
  WHERE suggested_by = v_uid AND review_status = 'pending_review';

  IF v_pending_count >= 5 THEN
    RAISE EXCEPTION 'You already have 5 pending category suggestions awaiting review. Please wait for review or select an existing category.'
      USING ERRCODE = 'P0001';
  END IF;

  v_candidate_slug := v_base_slug;
  WHILE EXISTS (
    SELECT 1 FROM public.categories c
    WHERE c.entity_type = v_parent.entity_type AND lower(c.slug) = v_candidate_slug
  ) LOOP
    v_suffix := v_suffix + 1;
    v_candidate_slug := left(v_base_slug, 46) || '-' || v_suffix::text;
    IF v_suffix > 25 THEN
      v_candidate_slug := left(v_base_slug, 40) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
      EXIT;
    END IF;
  END LOOP;

  INSERT INTO public.categories (
    entity_type, root_key, parent_id, depth, is_system_root,
    slug, display_name, icon, icon_key, color_hex, accent_color,
    sort_order, is_active, review_status, suggested_by, suggested_hub_id, hub_triage_status
  )
  VALUES (
    v_parent.entity_type, v_parent.root_key, v_parent.id, (v_parent.depth + 1)::smallint, false,
    v_candidate_slug, v_clean_name,
    COALESCE(v_parent.icon_key, 'tag'), COALESCE(v_parent.icon_key, 'tag'),
    COALESCE(v_parent.accent_color, '#2563EB'), COALESCE(v_parent.accent_color, '#2563EB'),
    999, false, 'pending_review', v_uid, v_hub_id, 'pending'
  )
  RETURNING * INTO v_inserted;

  RETURN jsonb_build_object(
    'status', 'created_pending',
    'message', format('Suggested "%s" under %s (pending review).', v_inserted.display_name, v_parent.display_name),
    'category', jsonb_build_object(
      'id', v_inserted.id, 'slug', v_inserted.slug, 'display_name', v_inserted.display_name,
      'entity_type', v_inserted.entity_type, 'root_key', v_inserted.root_key,
      'parent_id', v_inserted.parent_id, 'depth', v_inserted.depth,
      'review_status', v_inserted.review_status, 'is_active', v_inserted.is_active,
      'suggested_hub_id', v_inserted.suggested_hub_id
    )
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- C5-01: one staffing gate for invite AND accept; drafts inherit owner staffing
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v40q1_staffing_entitlements_for_listing(p_owner_id uuid, p_listing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ent jsonb;
  v_owner_ent jsonb;
  v_status text;
BEGIN
  v_ent := public.get_effective_entitlements(p_owner_id, p_listing_id);

  IF COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_ent #>> '{features,staff_delegation}')::boolean, false) THEN
    RETURN v_ent;
  END IF;

  -- A not-yet-live listing (onboarding draft / pending review) has not been bound to the
  -- owner's plan scope yet. It inherits the owner's account-level staffing entitlement so an
  -- invite the owner can send is always one the staff member can accept.
  SELECT l.status INTO v_status FROM public.listings l WHERE l.id = p_listing_id;
  IF COALESCE(v_status, 'draft') IN ('draft', 'pending', 'pending_review', 'pending_payment', 'changes_requested') THEN
    v_owner_ent := public.get_effective_entitlements(p_owner_id, NULL);
    IF COALESCE((v_owner_ent #>> '{staffing,enabled}')::boolean, (v_owner_ent #>> '{features,staff_delegation}')::boolean, false) THEN
      RETURN v_owner_ent;
    END IF;
  END IF;

  RETURN v_ent;
END;
$function$;

REVOKE ALL ON FUNCTION public._v40q1_staffing_entitlements_for_listing(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._v40q1_staffing_entitlements_for_listing(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_and_audit_staff_delegation_v18a()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_listing_id uuid := COALESCE(NEW.listing_id, OLD.listing_id);
  v_owner_id uuid;
  v_listing_title text;
  v_ent jsonb;
  v_staffing_enabled boolean := true;
  v_raw_limit text;
  v_max_staff integer := NULL;
  v_current_active_staff integer := 0;
  v_is_activating boolean := false;
  v_is_inviting boolean := false;
  v_actor_id uuid := auth.uid();
  v_actor_role text := 'owner';
BEGIN
  -- Internal lifecycle RPCs have already validated effective caps and write consolidated audit rows
  IF current_setting('app.dd_internal_lifecycle_rpc', true) = '1' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT l.owner_id, l.title
      INTO v_owner_id, v_listing_title
    FROM public.listings l
    WHERE l.id = NEW.listing_id;

    IF v_owner_id IS NULL THEN
      RAISE EXCEPTION 'Cannot assign staff to a non-existent listing.'
        USING ERRCODE = 'P0002';
    END IF;

    -- Prevent self-delegation by the listing owner
    IF NEW.staff_id = v_owner_id THEN
      RAISE EXCEPTION 'The listing owner already has full access and cannot be added as delegated staff.'
        USING ERRCODE = '22023';
    END IF;

    NEW.owner_id := v_owner_id;
    NEW.granted_by_owner_id := COALESCE(NEW.granted_by_owner_id, v_actor_id, v_owner_id);
    NEW.updated_at := now();

    v_is_activating :=
      COALESCE(NEW.status, 'active') = 'active'
      AND (
        TG_OP = 'INSERT'
        OR COALESCE(OLD.status, '') <> 'active'
        OR OLD.staff_id IS DISTINCT FROM NEW.staff_id
        OR OLD.listing_id IS DISTINCT FROM NEW.listing_id
      );

    -- v40q1: a new (or re-targeted) pending invite must pass the same staffing gate as accept
    v_is_inviting :=
      COALESCE(NEW.status, 'active') IN ('pending', 'invited')
      AND (TG_OP = 'INSERT' OR OLD.listing_id IS DISTINCT FROM NEW.listing_id OR COALESCE(OLD.status, '') NOT IN ('pending', 'invited'));

    IF (v_is_activating OR v_is_inviting) AND NOT public.is_super_admin() THEN
      v_ent := public._v40q1_staffing_entitlements_for_listing(v_owner_id, NEW.listing_id);

      v_staffing_enabled := COALESCE(
        (v_ent #>> '{staffing,enabled}')::boolean,
        (v_ent #>> '{features,staff_delegation}')::boolean,
        false
      );

      v_raw_limit := COALESCE(
        v_ent #>> '{staffing,max_staff}',
        v_ent #>> '{staffing,limit}',
        v_ent #>> '{limits,max_staff_members}'
      );

      IF v_raw_limit IS NOT NULL AND v_raw_limit ~ '^-?[0-9]+$' THEN
        v_max_staff := v_raw_limit::integer;
        IF v_max_staff < 0 OR v_max_staff >= 9999 THEN
          v_max_staff := NULL; -- Negative or >=9999 sentinel means unlimited
        END IF;
      END IF;

      IF NOT v_staffing_enabled OR (v_max_staff IS NOT NULL AND v_max_staff = 0) THEN
        RAISE EXCEPTION 'Delegated staff seats are not enabled for "%" on your current subscription plan. Upgrade your plan or stack the +3 Staff Seats Add-On to add team members.',
          COALESCE(v_listing_title, 'this listing')
          USING ERRCODE = 'P0001';
      END IF;

      IF v_is_activating AND v_max_staff IS NOT NULL THEN
        SELECT COUNT(DISTINCT sd.staff_id)::integer
          INTO v_current_active_staff
        FROM public.staff_delegations sd
        JOIN public.listings l ON l.id = sd.listing_id
        WHERE l.owner_id = v_owner_id
          AND COALESCE(sd.status, 'active') = 'active'
          AND sd.id IS DISTINCT FROM NEW.id
          AND sd.staff_id IS DISTINCT FROM NEW.staff_id;

        IF v_current_active_staff >= v_max_staff THEN
          RAISE EXCEPTION 'Staff seat quota reached (% / % active staff members across your account). Upgrade your subscription plan or stack the +3 Staff Seats Add-On to add more delegated staff.',
            v_current_active_staff,
            v_max_staff
            USING ERRCODE = 'P0001';
        END IF;
      END IF;
    END IF;
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    IF public.is_super_admin() THEN
      v_actor_role := 'super_admin';
    END IF;

    INSERT INTO public.audit_logs (
      actor_id,
      actor_role,
      workspace,
      action,
      target_table,
      target_id,
      details,
      metadata
    )
    VALUES (
      v_actor_id,
      v_actor_role,
      'owner_workspace',
      CASE
        WHEN TG_OP = 'INSERT' THEN 'grant_staff_delegation'
        WHEN TG_OP = 'DELETE' THEN 'revoke_staff_delegation'
        WHEN COALESCE(NEW.status, 'active') <> 'active' THEN 'deactivate_staff_delegation'
        ELSE 'update_staff_delegation'
      END,
      'staff_delegations',
      COALESCE(NEW.id, OLD.id)::text,
      CASE
        WHEN TG_OP = 'INSERT' THEN 'Granted delegated staff access on listing ' || COALESCE(v_listing_title, v_listing_id::text)
        WHEN TG_OP = 'DELETE' THEN 'Removed delegated staff access on listing ' || COALESCE(v_listing_id::text, '')
        ELSE 'Updated delegated staff permissions/status on listing ' || COALESCE(v_listing_title, v_listing_id::text)
      END,
      jsonb_build_object(
        'listing_id', v_listing_id::text,
        'staff_id', COALESCE(NEW.staff_id, OLD.staff_id)::text,
        'status', CASE WHEN TG_OP = 'DELETE' THEN 'deleted' ELSE COALESCE(NEW.status, 'active') END,
        'permissions', CASE WHEN TG_OP = 'DELETE' THEN COALESCE(OLD.permissions, '{}'::jsonb) ELSE COALESCE(NEW.permissions, '{}'::jsonb) END,
        'vertical_scopes', CASE WHEN TG_OP = 'DELETE' THEN COALESCE(OLD.vertical_scopes, '[]'::jsonb) ELSE COALESCE(NEW.vertical_scopes, '[]'::jsonb) END
      )
    );
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- C4-10: notifications INSERT policy (mirrors emit_notification authorization)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "v40q1 authorized senders can insert notifications" ON public.notifications;
CREATE POLICY "v40q1 authorized senders can insert notifications"
  ON public.notifications
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    OR public.is_super_admin()
    OR EXISTS (
      SELECT 1 FROM public.hub_managers hm
      WHERE hm.profile_id = auth.uid()
        AND COALESCE(hm.is_active, true)
    )
    OR (
      link_listing_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.listings l
        WHERE l.id = link_listing_id AND l.owner_id = auth.uid()
      )
    )
  );

-- emit_notification() had the same latent bug (hub_managers has is_active, not status):
-- a hub manager notifying another user raised 42703. Patch only that predicate (idempotent).
DO $$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'emit_notification'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    AND pg_has_role(current_user, p.proowner, 'MEMBER')
  LIMIT 1;
  IF v_def IS NOT NULL AND position('hm.status' IN v_def) > 0 THEN
    v_def := replace(v_def, 'COALESCE(hm.status, ''active'') = ''active''', 'COALESCE(hm.is_active, true)');
    EXECUTE v_def;
  END IF;
END
$$;

GRANT EXECUTE ON FUNCTION public.get_user_operational_hats(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_actionable_badges() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_assistant_channel_badges() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- C3-02: Property Pass / real-estate pay-per are owner -> platform fees, so they obey the
-- `subscriptions` ("Partner Plans & Add-On Packs") payment policy, like plans and add-ons.
-- The `real_estate` listing-type policy keeps governing buyer -> property payments only.
-- (Decision confirmed by the product owner, 2026-12-10.) Guarded, idempotent text patches.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_rec record;
  v_def text;
  v_new text;
BEGIN
  FOR v_rec IN
    SELECT p.oid, p.proname
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('submit_pay_per_order', 'submit_property_slot_pass')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
      AND pg_has_role(current_user, p.proowner, 'MEMBER')
  LOOP
    v_def := pg_get_functiondef(v_rec.oid);
    IF v_rec.proname = 'submit_pay_per_order' THEN
      v_new := regexp_replace(
        v_def,
        '(WHEN p_module_key = ''bulletin_post'' THEN ''bulletin''\s+)ELSE ''real_estate''',
        '\1ELSE ''subscriptions''');
    ELSE
      v_new := regexp_replace(
        v_def,
        '(SELECT upi_enabled, manual_enabled INTO v_policy\s+FROM public\.payment_feature_policies\s+)WHERE scope_key = ''real_estate''',
        '\1WHERE scope_key = ''subscriptions''');
    END IF;
    IF v_new IS DISTINCT FROM v_def THEN
      EXECUTE v_new;
    END IF;
  END LOOP;
END
$$;


-- ----------------------------------------------------------------------------
-- C4-12 (P0) listings INSERT was open to every authenticated user: the
-- "Allow owners to insert own listings" policy only checked owner_id = auth.uid().
-- (Masked until C4-01: the featured_order guard rejected every non-admin INSERT.)
-- Only verified partners may create owned listings: profile role owner / admin /
-- super_admin, or an APPROVED business_owner partner application. Hub managers keep
-- their own hub-scoped INSERT policy. KYC-rejected visitors, drivers, advertisers,
-- staff and mediators are refused.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_create_owned_listing(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT p_uid IS NOT NULL AND (
    public.is_pnd_admin(p_uid)
    OR EXISTS (
      SELECT 1 FROM public.profiles pr
      WHERE pr.id = p_uid AND pr.role IN ('owner', 'admin', 'super_admin')
    )
    OR EXISTS (
      SELECT 1 FROM public.partner_applications pa
      WHERE pa.applicant_id = p_uid
        AND pa.application_type = 'business_owner'
        AND pa.status = 'approved'
    )
  );
$fn$;

REVOKE ALL ON FUNCTION public.can_create_owned_listing(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_create_owned_listing(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "Allow owners to insert own listings" ON public.listings;
CREATE POLICY "Allow owners to insert own listings"
  ON public.listings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND (
      (owner_id = auth.uid() AND public.can_create_owned_listing(auth.uid()))
      OR public.is_super_admin()
    )
  );


COMMIT;
