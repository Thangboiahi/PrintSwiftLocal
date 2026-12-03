-- =============================================================================
-- pass_v38c — enquiries INSERT RLS + staff resource_photo media binding
-- =============================================================================
-- 1. `public.enquiries` had RLS enabled but no INSERT policy, so every
--    EnquiryForm submission was rejected. Add a narrowly scoped INSERT policy
--    (anon + authenticated) that only accepts enquiries for publicly visible,
--    active listings, with bounded field lengths and at least one contact.
--    A BEFORE INSERT trigger stamps server-owned columns (sender_id,
--    owner_id, listing_title, status, reply fields) so clients cannot forge
--    them, and throttles signed-in senders.
--    Senders may read back ONLY their own rows (sender_id = auth.uid()).
--    No UPDATE/DELETE access is granted to senders; existing owner/staff
--    SELECT/UPDATE/DELETE policies are unchanged.
-- 2. `_v21a_can_manage_media_entity('resource_photo')` was owner-only, so
--    delegated staff who can manage booking resources (RLS on
--    listing_booking_resources = is_booking_operator_for -> booking_checkin
--    scope) could save a room/venue but the photo bind was refused and the
--    upload was purged. Match the resource table's own operator rule.
-- Idempotent: safe to replay.
-- =============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1a. Listing gate (SECURITY DEFINER so anon evaluation does not depend on
--     listings RLS; mirrors the public visibility rule).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v38c_listing_accepts_enquiries(p_listing_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT p_listing_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.listings l
      WHERE l.id = p_listing_id
        AND l.status IN ('published', 'approved')
        AND COALESCE(l.lifecycle_status, 'active') = 'active'
        AND public.is_monetized_item_publicly_visible(l.paid_until)
    );
$function$;

REVOKE ALL ON FUNCTION public._v38c_listing_accepts_enquiries(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._v38c_listing_accepts_enquiries(uuid) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1b. BEFORE INSERT: stamp server-owned columns for client roles.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_v38c_enquiries_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  -- PostgREST does SET ROLE anon/authenticated; the GUC survives SECURITY DEFINER
  -- (same detection bind_media_assets uses for service_role).
  v_client_role text := COALESCE(NULLIF(current_setting('role', true), ''), '');
  v_owner uuid;
  v_title text;
  v_recent int;
BEGIN
  -- Trusted server paths (service_role, SQL editor, migrations) are left alone.
  IF v_client_role NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  SELECT l.owner_id, l.title INTO v_owner, v_title
  FROM public.listings l
  WHERE l.id = NEW.listing_id;

  NEW.sender_id     := v_uid;              -- NULL for anonymous visitors
  NEW.owner_id      := v_owner;
  NEW.listing_title := v_title;
  NEW.status        := 'new';
  NEW.owner_reply   := NULL;
  NEW.replied_at    := NULL;
  NEW.replied_by    := NULL;
  NEW.activity_log  := '[]'::jsonb;
  NEW.created_at    := now();
  NEW.sender_name   := btrim(NEW.sender_name);
  NEW.message       := btrim(NEW.message);
  NEW.sender_phone  := NULLIF(btrim(COALESCE(NEW.sender_phone, '')), '');
  NEW.sender_email  := NULLIF(lower(btrim(COALESCE(NEW.sender_email, ''))), '');
  NEW.source        := left(COALESCE(NULLIF(btrim(NEW.source), ''), 'Map Preview'), 60);

  -- Flood guards (each enquiry notifies the owner + all delegated staff).
  -- Advisory locks serialise concurrent inserts so the counts cannot be raced.
  IF v_uid IS NOT NULL THEN
    -- Signed-in senders: 20 enquiries per rolling hour.
    PERFORM pg_advisory_xact_lock(hashtext('v38c_enq_uid:' || v_uid::text));
    SELECT count(*) INTO v_recent
    FROM public.enquiries e
    WHERE e.sender_id = v_uid
      AND e.created_at > now() - interval '1 hour';
    IF v_recent >= 20 THEN
      RAISE EXCEPTION 'Too many enquiries sent recently. Please try again later.'
        USING ERRCODE = '54000';
    END IF;
  ELSE
    -- Anonymous visitors: 5 per contact (phone/email) per 10 minutes, and
    -- 30 anonymous enquiries per listing per 10 minutes.
    PERFORM pg_advisory_xact_lock(hashtext('v38c_enq_listing:' || COALESCE(NEW.listing_id::text, '')));
    SELECT count(*) INTO v_recent
    FROM public.enquiries e
    WHERE e.sender_id IS NULL
      AND e.created_at > now() - interval '10 minutes'
      AND (
        (NEW.sender_phone IS NOT NULL AND e.sender_phone = NEW.sender_phone)
        OR (NEW.sender_email IS NOT NULL AND e.sender_email = NEW.sender_email)
      );
    IF v_recent >= 5 THEN
      RAISE EXCEPTION 'Too many enquiries sent recently. Please try again later.'
        USING ERRCODE = '54000';
    END IF;
    SELECT count(*) INTO v_recent
    FROM public.enquiries e
    WHERE e.sender_id IS NULL
      AND e.listing_id = NEW.listing_id
      AND e.created_at > now() - interval '10 minutes';
    IF v_recent >= 30 THEN
      RAISE EXCEPTION 'This listing is receiving too many enquiries right now. Please try again later.'
        USING ERRCODE = '54000';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_fn_v38c_enquiries_before_insert() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_v38c_enquiries_before_insert ON public.enquiries;
CREATE TRIGGER trg_v38c_enquiries_before_insert
  BEFORE INSERT ON public.enquiries
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_v38c_enquiries_before_insert();

-- ---------------------------------------------------------------------------
-- 1c. INSERT policy (evaluated after the BEFORE trigger has normalised NEW).
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "enquiries_public_insert_v38c" ON public.enquiries;
CREATE POLICY "enquiries_public_insert_v38c"
  ON public.enquiries
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    public._v38c_listing_accepts_enquiries(listing_id)
    AND char_length(btrim(sender_name)) BETWEEN 1 AND 120
    AND char_length(btrim(message)) BETWEEN 1 AND 4000
    AND (sender_phone IS NOT NULL OR sender_email IS NOT NULL)
    AND char_length(COALESCE(sender_phone, '')) <= 32
    AND char_length(COALESCE(sender_email, '')) <= 254
    AND sender_id IS NOT DISTINCT FROM auth.uid()
    AND owner_reply IS NULL
    AND replied_by IS NULL
    AND replied_at IS NULL
  );

-- ---------------------------------------------------------------------------
-- 1d. Senders read back only their own enquiries (Messages / Activity).
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "enquiries_sender_select_own_v38c" ON public.enquiries;
CREATE POLICY "enquiries_sender_select_own_v38c"
  ON public.enquiries
  FOR SELECT
  TO authenticated
  USING (sender_id IS NOT NULL AND sender_id = auth.uid());

CREATE INDEX IF NOT EXISTS idx_enquiries_sender_created
  ON public.enquiries (sender_id, created_at DESC)
  WHERE sender_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_enquiries_listing_created
  ON public.enquiries (listing_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. resource_photo: owners OR booking-operator staff (booking_checkin scope),
--    matching is_booking_operator_for(); super_admin / service_role are already
--    trusted by bind_media_assets before this check. Other branches unchanged.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v21a_can_manage_media_entity(p_uid uuid, p_entity_type text, p_entity_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_uid IS NULL OR p_entity_id IS NULL THEN
    RETURN false;
  END IF;

  CASE p_entity_type
    WHEN 'avatar' THEN
      RETURN p_entity_id = p_uid;
    WHEN 'listing_cover', 'listing_gallery' THEN
      RETURN EXISTS (SELECT 1 FROM public.listings l WHERE l.id = p_entity_id AND l.owner_id = p_uid)
        OR public.staff_has_listing_grant(p_entity_id, 'can_manage_media', NULL, p_uid)
        OR public.staff_has_listing_grant(p_entity_id, 'can_edit_details', NULL, p_uid);
    WHEN 'product_image' THEN
      RETURN EXISTS (
        SELECT 1
        FROM public.marketplace_products mp
        WHERE mp.id = p_entity_id
          AND (
            mp.owner_id = p_uid
            OR public.staff_has_listing_grant(mp.listing_id, 'can_manage_catalogue', NULL, p_uid)
          )
      );
    WHEN 'menu_item_image' THEN
      RETURN EXISTS (
        SELECT 1
        FROM public.restaurant_menu_items mi
        JOIN public.listings l ON l.id = mi.listing_id
        WHERE mi.id = p_entity_id
          AND (
            l.owner_id = p_uid
            OR public.staff_has_listing_grant(l.id, 'can_manage_catalogue', NULL, p_uid)
          )
      );
    WHEN 'resource_photo' THEN
      -- v38c: delegated booking staff (booking_checkin scope) manage resources
      -- via is_booking_operator_for(); allow them to bind photos too.
      RETURN EXISTS (
        SELECT 1
        FROM public.listing_booking_resources r
        JOIN public.listings l ON l.id = r.listing_id
        WHERE r.id = p_entity_id
          AND (
            l.owner_id = p_uid
            OR public.staff_has_listing_grant(l.id, NULL, 'booking_checkin', p_uid)
          )
      );
    WHEN 'vehicle_photo' THEN
      RETURN EXISTS (
        SELECT 1 FROM public.vehicle_listings v
        WHERE v.id = p_entity_id AND v.owner_id = p_uid
      );
    WHEN 'bulletin_media' THEN
      RETURN EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = p_entity_id AND b.author_id = p_uid);
    WHEN 'banner_image' THEN
      RETURN public.is_pnd_admin(p_uid);
    ELSE
      RETURN false;
  END CASE;
END;
$function$;

COMMIT;
