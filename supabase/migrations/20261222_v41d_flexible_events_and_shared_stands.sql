-- =============================================================================
-- Migration: v41d — Flexible Events (Organizer ↔ Venue) & Shared Vehicle Stands
-- =============================================================================
-- 1. Extends public.bulletins (canonical event store) with decoupled organizer,
--    3 non-blocking venue link modes, and 3 ticketing modes.
-- 2. Adds public.event_ticket_tiers, public.event_tickets & customer-only
--    public.event_ticket_otps (zero-trust SHA-256 OTP vault).
-- 3. Extends public.staff_delegations with nullable event_id so Advertisers
--    with 0 listings can delegate temporary event_gate_scanner volunteers.
-- 4. Adds public.transport_stands + canonical Lamka stands and extends
--    public.vehicle_listings with stand_mode, transport_stand_id,
--    counter_listing_id, counter_link_status & allow_counter_staff_ops.
-- 5. Adds RPCs: venue_respond_hosted_event, create_event_ticket_checkout,
--    verify_event_ticket_checkin, get_event_gate_stats,
--    counter_respond_partner_vehicle.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. FLEXIBLE DECOUPLED EVENTS (on public.bulletins)
-- -----------------------------------------------------------------------------
ALTER TABLE public.bulletins
  ADD COLUMN IF NOT EXISTS venue_link_mode text NOT NULL DEFAULT 'custom_location',
  ADD COLUMN IF NOT EXISTS venue_confirm_status text NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS host_listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS host_venue_booking_id uuid REFERENCES public.resource_bookings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS custom_venue_name text,
  ADD COLUMN IF NOT EXISTS custom_venue_locality text,
  ADD COLUMN IF NOT EXISTS custom_venue_lat double precision,
  ADD COLUMN IF NOT EXISTS custom_venue_lng double precision,
  ADD COLUMN IF NOT EXISTS ticketing_mode text NOT NULL DEFAULT 'info_free_gate',
  ADD COLUMN IF NOT EXISTS external_ticket_url text,
  ADD COLUMN IF NOT EXISTS external_contact_whatsapp text,
  ADD COLUMN IF NOT EXISTS event_starts_at timestamptz,
  ADD COLUMN IF NOT EXISTS event_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS lineup_tags text[] NOT NULL DEFAULT '{}'::text[];

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bulletins_venue_link_mode_v41d_chk') THEN
    ALTER TABLE public.bulletins ADD CONSTRAINT bulletins_venue_link_mode_v41d_chk
      CHECK (venue_link_mode IN ('verified_self', 'verified_booking', 'listed_venue_soft', 'custom_location'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bulletins_venue_confirm_status_v41d_chk') THEN
    ALTER TABLE public.bulletins ADD CONSTRAINT bulletins_venue_confirm_status_v41d_chk
      CHECK (venue_confirm_status IN ('not_required', 'pending_venue_confirm', 'confirmed_by_venue', 'declined_by_venue'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bulletins_ticketing_mode_v41d_chk') THEN
    ALTER TABLE public.bulletins ADD CONSTRAINT bulletins_ticketing_mode_v41d_chk
      CHECK (ticketing_mode IN ('info_free_gate', 'external_link', 'native_ddoodle'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bulletins_host_listing_v41d
  ON public.bulletins(host_listing_id, venue_confirm_status)
  WHERE category = 'event' AND host_listing_id IS NOT NULL;

-- Auto-compute non-blocking venue link mode & notify Venue Owner on soft tag
CREATE OR REPLACE FUNCTION public.trg_fn_bulletins_event_venue_sync_v41d()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_venue_owner uuid;
  v_venue_title text;
  v_booking_ok boolean := false;
BEGIN
  IF NEW.category IS DISTINCT FROM 'event' THEN
    RETURN NEW;
  END IF;

  -- Keep linked_listing_id & host_listing_id aligned
  IF NEW.host_listing_id IS NULL AND NEW.linked_listing_id IS NOT NULL THEN
    NEW.host_listing_id := NEW.linked_listing_id;
  ELSIF NEW.host_listing_id IS NOT NULL AND NEW.linked_listing_id IS DISTINCT FROM NEW.host_listing_id THEN
    NEW.linked_listing_id := NEW.host_listing_id;
  END IF;

  -- Keep custom_venue_name aligned with venue_label fallback
  IF NEW.custom_venue_name IS NULL AND NEW.venue_label IS NOT NULL THEN
    NEW.custom_venue_name := NEW.venue_label;
  ELSIF NEW.custom_venue_name IS NOT NULL AND (NEW.venue_label IS NULL OR btrim(NEW.venue_label) = '') THEN
    NEW.venue_label := NEW.custom_venue_name;
  END IF;

  IF NEW.host_listing_id IS NOT NULL THEN
    SELECT l.owner_id, l.title INTO v_venue_owner, v_venue_title
    FROM public.listings l
    WHERE l.id = NEW.host_listing_id;

    IF v_venue_owner IS NOT NULL AND v_venue_owner = NEW.author_id THEN
      NEW.venue_link_mode := 'verified_self';
      NEW.venue_confirm_status := 'confirmed_by_venue';
    ELSIF NEW.host_venue_booking_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM public.resource_bookings rb
        WHERE rb.id = NEW.host_venue_booking_id
          AND rb.listing_id = NEW.host_listing_id
          AND rb.customer_id = NEW.author_id
          AND rb.booking_status IN ('confirmed', 'checked_in')
      ) INTO v_booking_ok;
      IF v_booking_ok THEN
        NEW.venue_link_mode := 'verified_booking';
        NEW.venue_confirm_status := 'confirmed_by_venue';
      ELSE
        NEW.venue_link_mode := 'listed_venue_soft';
        IF TG_OP = 'INSERT' OR OLD.host_listing_id IS DISTINCT FROM NEW.host_listing_id THEN
          NEW.venue_confirm_status := 'pending_venue_confirm';
        END IF;
      END IF;
    ELSE
      NEW.venue_link_mode := 'listed_venue_soft';
      IF TG_OP = 'INSERT' OR OLD.host_listing_id IS DISTINCT FROM NEW.host_listing_id THEN
        NEW.venue_confirm_status := 'pending_venue_confirm';
      END IF;
    END IF;
  ELSE
    NEW.venue_link_mode := 'custom_location';
    NEW.venue_confirm_status := 'not_required';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_bulletins_event_venue_sync_v41d ON public.bulletins;
CREATE TRIGGER trg_bulletins_event_venue_sync_v41d
  BEFORE INSERT OR UPDATE OF category, host_listing_id, linked_listing_id, host_venue_booking_id, venue_label, custom_venue_name
  ON public.bulletins
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_bulletins_event_venue_sync_v41d();

-- After-insert/update notifier to Venue Owner when tagged via listed_venue_soft
CREATE OR REPLACE FUNCTION public.trg_fn_notify_venue_hosted_event_v41d()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_venue_owner uuid;
  v_venue_title text;
BEGIN
  IF NEW.category <> 'event'
     OR NEW.host_listing_id IS NULL
     OR NEW.venue_link_mode <> 'listed_venue_soft'
     OR NEW.venue_confirm_status <> 'pending_venue_confirm' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.host_listing_id IS NOT DISTINCT FROM NEW.host_listing_id
     AND OLD.venue_confirm_status IS NOT DISTINCT FROM NEW.venue_confirm_status THEN
    RETURN NEW;
  END IF;

  SELECT owner_id, title INTO v_venue_owner, v_venue_title
  FROM public.listings WHERE id = NEW.host_listing_id;

  IF v_venue_owner IS NOT NULL AND v_venue_owner <> NEW.author_id THEN
    BEGIN
      INSERT INTO public.notifications (
        user_id, recipient_id, title, message, type, category, is_read, action_url, metadata
      ) VALUES (
        v_venue_owner,
        v_venue_owner,
        'Hosted Event Request: ' || COALESCE(NEW.title, 'Community Event'),
        'An organizer tagged "' || COALESCE(v_venue_title, 'your venue') || '" as the host venue. Confirm to cross-list it on your venue page or decline to detach.',
        'moderation',
        'orders_bookings',
        false,
        '/workspace/owner?tab=bookings_stays',
        jsonb_build_object(
          'source', 'hosted_event_request',
          'event_id', NEW.id,
          'host_listing_id', NEW.host_listing_id,
          'organizer_id', NEW.author_id
        )
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_venue_hosted_event_v41d ON public.bulletins;
CREATE TRIGGER trg_notify_venue_hosted_event_v41d
  AFTER INSERT OR UPDATE OF host_listing_id, venue_confirm_status
  ON public.bulletins
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_venue_hosted_event_v41d();

-- -----------------------------------------------------------------------------
-- 2. EVENT TICKET TIERS, TICKETS & CUSTOMER-ONLY OTP VAULT
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.event_ticket_tiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.bulletins(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  price_inr numeric(10,2) NOT NULL DEFAULT 0 CHECK (price_inr >= 0),
  capacity integer CHECK (capacity IS NULL OR capacity >= 1),
  sold_count integer NOT NULL DEFAULT 0 CHECK (sold_count >= 0),
  max_per_user integer NOT NULL DEFAULT 10 CHECK (max_per_user >= 1 AND max_per_user <= 50),
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_ticket_tiers_event_v41d
  ON public.event_ticket_tiers(event_id, sort_order);

ALTER TABLE public.event_ticket_tiers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_ticket_tiers_select_v41d ON public.event_ticket_tiers;
CREATE POLICY event_ticket_tiers_select_v41d ON public.event_ticket_tiers
  FOR SELECT TO public
  USING (
    is_active = true
    OR (auth.uid() IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = event_ticket_tiers.event_id AND b.author_id = auth.uid())
      OR public.is_super_admin()
      OR public.is_pnd_admin(auth.uid())
    ))
  );

DROP POLICY IF EXISTS event_ticket_tiers_manage_v41d ON public.event_ticket_tiers;
CREATE POLICY event_ticket_tiers_manage_v41d ON public.event_ticket_tiers
  FOR ALL TO authenticated
  USING (
    auth.uid() IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = event_ticket_tiers.event_id AND b.author_id = auth.uid())
      OR public.is_super_admin()
    )
  )
  WITH CHECK (
    auth.uid() IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = event_ticket_tiers.event_id AND b.author_id = auth.uid())
      OR public.is_super_admin()
    )
  );

CREATE TABLE IF NOT EXISTS public.event_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_code text NOT NULL UNIQUE,
  event_id uuid NOT NULL REFERENCES public.bulletins(id) ON DELETE CASCADE,
  tier_id uuid NOT NULL REFERENCES public.event_ticket_tiers(id) ON DELETE RESTRICT,
  buyer_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  hub_id uuid REFERENCES public.service_hubs(id) ON DELETE SET NULL,
  attendee_name text NOT NULL,
  attendee_phone text,
  qty integer NOT NULL DEFAULT 1 CHECK (qty >= 1 AND qty <= 20),
  unit_price_inr numeric(10,2) NOT NULL DEFAULT 0,
  total_amount_inr numeric(10,2) NOT NULL DEFAULT 0,
  convenience_fee_inr numeric(10,2) NOT NULL DEFAULT 0,
  payment_intent_id uuid REFERENCES public.payment_intents(id) ON DELETE SET NULL,
  checkin_otp_hash text,
  status text NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('pending_payment', 'confirmed', 'checked_in', 'cancelled')),
  checked_in_at timestamptz,
  checked_in_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_tickets_event_v41d ON public.event_tickets(event_id, status);
CREATE INDEX IF NOT EXISTS idx_event_tickets_buyer_v41d ON public.event_tickets(buyer_id, created_at DESC);

ALTER TABLE public.event_tickets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_tickets_select_v41d ON public.event_tickets;
CREATE POLICY event_tickets_select_v41d ON public.event_tickets
  FOR SELECT TO authenticated
  USING (
    auth.uid() IS NOT NULL AND (
      buyer_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = event_tickets.event_id AND b.author_id = auth.uid())
      OR public.is_pnd_mediator(auth.uid())
      OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
      OR public.is_super_admin()
    )
  );

-- Separate customer-only OTP vault (never readable by gate volunteers / organizers)
CREATE TABLE IF NOT EXISTS public.event_ticket_otps (
  ticket_id uuid PRIMARY KEY REFERENCES public.event_tickets(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  otp_display text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.event_ticket_otps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_ticket_otps_buyer_select_v41d ON public.event_ticket_otps;
CREATE POLICY event_ticket_otps_buyer_select_v41d ON public.event_ticket_otps
  FOR SELECT TO authenticated
  USING (buyer_id = auth.uid());

-- Extend payment_intents for event_ticket purpose & column
ALTER TABLE public.payment_intents
  ADD COLUMN IF NOT EXISTS event_ticket_id uuid REFERENCES public.event_tickets(id) ON DELETE SET NULL;

ALTER TABLE public.payment_intents DROP CONSTRAINT IF EXISTS payment_intents_purpose_check;
ALTER TABLE public.payment_intents ADD CONSTRAINT payment_intents_purpose_check
  CHECK (purpose = ANY (ARRAY[
    'pick_n_drop','vehicle_booking','bulletin_subscription','bulletin_post_pass',
    'print_order','print_order_with_delivery','print_pro_subscription',
    'resource_booking','booking_pro_subscription','stay_pro_subscription',
    'shop_order','shop_order_with_delivery','restaurant_order','restaurant_order_with_delivery',
    'catalogue_pro_subscription','restaurant_pro_subscription','real_estate_boost_30d',
    'agent_pro_subscription','bus_ticket','pay_per_order','event_ticket'
  ]));

-- -----------------------------------------------------------------------------
-- 3. DECOUPLED GATE VOLUNTEERS ON public.staff_delegations (event_id)
-- -----------------------------------------------------------------------------
ALTER TABLE public.staff_delegations
  ADD COLUMN IF NOT EXISTS event_id uuid REFERENCES public.bulletins(id) ON DELETE CASCADE;

ALTER TABLE public.staff_delegations DROP CONSTRAINT IF EXISTS staff_delegations_target_v40w_chk;
ALTER TABLE public.staff_delegations ADD CONSTRAINT staff_delegations_target_v41d_chk
  CHECK (listing_id IS NOT NULL OR vehicle_listing_id IS NOT NULL OR event_id IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_delegations_unique_active_event_v41d
  ON public.staff_delegations(staff_id, event_id)
  WHERE event_id IS NOT NULL AND status IN ('pending', 'pending_acceptance', 'active');

DROP POLICY IF EXISTS staff_delegations_v18a_select ON public.staff_delegations;
CREATE POLICY staff_delegations_v18a_select ON public.staff_delegations
  FOR SELECT TO authenticated
  USING (
    auth.uid() IS NOT NULL AND (
      staff_id = auth.uid()
      OR owner_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.listings l WHERE l.id = staff_delegations.listing_id AND l.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.vehicle_listings vl WHERE vl.id = staff_delegations.vehicle_listing_id AND vl.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = staff_delegations.event_id AND b.author_id = auth.uid())
      OR public.is_pnd_admin(auth.uid())
    )
  );

DROP POLICY IF EXISTS staff_delegations_v18a_insert ON public.staff_delegations;
CREATE POLICY staff_delegations_v18a_insert ON public.staff_delegations
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.listings l WHERE l.id = staff_delegations.listing_id AND l.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.vehicle_listings vl WHERE vl.id = staff_delegations.vehicle_listing_id AND vl.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = staff_delegations.event_id AND b.author_id = auth.uid())
      OR public.is_super_admin()
    )
  );

DROP POLICY IF EXISTS staff_delegations_v18a_update ON public.staff_delegations;
CREATE POLICY staff_delegations_v18a_update ON public.staff_delegations
  FOR UPDATE TO authenticated
  USING (
    auth.uid() IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.listings l WHERE l.id = staff_delegations.listing_id AND l.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.vehicle_listings vl WHERE vl.id = staff_delegations.vehicle_listing_id AND vl.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = staff_delegations.event_id AND b.author_id = auth.uid())
      OR public.is_super_admin()
    )
  )
  WITH CHECK (
    auth.uid() IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.listings l WHERE l.id = staff_delegations.listing_id AND l.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.vehicle_listings vl WHERE vl.id = staff_delegations.vehicle_listing_id AND vl.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = staff_delegations.event_id AND b.author_id = auth.uid())
      OR public.is_super_admin()
    )
  );

DROP POLICY IF EXISTS staff_delegations_v18a_delete ON public.staff_delegations;
CREATE POLICY staff_delegations_v18a_delete ON public.staff_delegations
  FOR DELETE TO authenticated
  USING (
    auth.uid() IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.listings l WHERE l.id = staff_delegations.listing_id AND l.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.vehicle_listings vl WHERE vl.id = staff_delegations.vehicle_listing_id AND vl.owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = staff_delegations.event_id AND b.author_id = auth.uid())
      OR public.is_super_admin()
    )
  );

-- Update enforce_and_audit_staff_delegation_v18a to accept event_id (free temporary gate volunteers exempt from listing staff seat cap)
CREATE OR REPLACE FUNCTION public.enforce_and_audit_staff_delegation_v18a()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_listing_id uuid := COALESCE(NEW.listing_id, OLD.listing_id);
  v_vehicle_listing_id uuid := COALESCE(NEW.vehicle_listing_id, OLD.vehicle_listing_id);
  v_event_id uuid := COALESCE(NEW.event_id, OLD.event_id);
  v_owner_id uuid;
  v_target_title text;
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
  IF current_setting('app.dd_internal_lifecycle_rpc', true) = '1' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    IF NEW.listing_id IS NOT NULL THEN
      SELECT l.owner_id, l.title INTO v_owner_id, v_target_title FROM public.listings l WHERE l.id = NEW.listing_id;
    ELSIF NEW.vehicle_listing_id IS NOT NULL THEN
      SELECT vl.owner_id, vl.title INTO v_owner_id, v_target_title FROM public.vehicle_listings vl WHERE vl.id = NEW.vehicle_listing_id;
    ELSIF NEW.event_id IS NOT NULL THEN
      SELECT b.author_id, b.title INTO v_owner_id, v_target_title FROM public.bulletins b WHERE b.id = NEW.event_id;
    END IF;
    IF v_owner_id IS NULL THEN
      RAISE EXCEPTION 'Cannot assign staff to a non-existent listing, vehicle, or event.' USING ERRCODE = 'P0002';
    END IF;
    IF NEW.staff_id = v_owner_id THEN
      RAISE EXCEPTION 'The owner/organizer already has full access and cannot be added as delegated staff.' USING ERRCODE = '22023';
    END IF;
    NEW.owner_id := v_owner_id;
    NEW.granted_by_owner_id := COALESCE(NEW.granted_by_owner_id, v_actor_id, v_owner_id);
    NEW.updated_at := now();

    -- Temporary event_gate_scanner volunteers are scoped strictly to a single event and exempt from business staff quota
    IF NEW.event_id IS NOT NULL AND NEW.listing_id IS NULL AND NEW.vehicle_listing_id IS NULL THEN
      NEW.vertical_scopes := '["event_gate_scanner"]'::jsonb;
      NEW.permissions := '{"can_edit_details":false,"can_manage_media":false,"can_reply_reviews":false,"can_view_analytics":false,"can_reply_enquiries":false,"can_manage_catalogue":false}'::jsonb;
    ELSE
      v_is_activating := COALESCE(NEW.status, 'active') = 'active' AND (TG_OP = 'INSERT' OR COALESCE(OLD.status, '') <> 'active' OR OLD.staff_id IS DISTINCT FROM NEW.staff_id OR OLD.listing_id IS DISTINCT FROM NEW.listing_id OR OLD.vehicle_listing_id IS DISTINCT FROM NEW.vehicle_listing_id);
      v_is_inviting := COALESCE(NEW.status, 'active') IN ('pending', 'pending_acceptance', 'invited') AND (TG_OP = 'INSERT' OR OLD.listing_id IS DISTINCT FROM NEW.listing_id OR OLD.vehicle_listing_id IS DISTINCT FROM NEW.vehicle_listing_id OR COALESCE(OLD.status, '') NOT IN ('pending', 'pending_acceptance', 'invited'));
      IF (v_is_activating OR v_is_inviting) AND NOT public.is_super_admin() THEN
        IF NEW.listing_id IS NOT NULL THEN
          v_ent := public._v40q1_staffing_entitlements_for_listing(v_owner_id, NEW.listing_id);
        ELSE
          v_ent := public.get_effective_entitlements(v_owner_id, NULL);
        END IF;
        v_staffing_enabled := COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_ent #>> '{features,staff_delegation}')::boolean, false);
        v_raw_limit := COALESCE(v_ent #>> '{staffing,max_staff}', v_ent #>> '{staffing,limit}', v_ent #>> '{limits,max_staff_members}');
        IF v_raw_limit IS NOT NULL AND v_raw_limit ~ '^-?[0-9]+$' THEN
          v_max_staff := v_raw_limit::integer;
          IF v_max_staff < 0 OR v_max_staff >= 9999 THEN v_max_staff := NULL; END IF;
        END IF;
        IF NOT v_staffing_enabled OR (v_max_staff IS NOT NULL AND v_max_staff = 0) THEN
          RAISE EXCEPTION 'Delegated staff seats are not enabled for "%" on your current subscription plan.', COALESCE(v_target_title, 'this listing') USING ERRCODE = 'P0001';
        END IF;
        IF v_is_activating AND v_max_staff IS NOT NULL THEN
          SELECT COUNT(DISTINCT sd.staff_id)::integer INTO v_current_active_staff
          FROM public.staff_delegations sd
          LEFT JOIN public.listings l ON l.id = sd.listing_id
          LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
          WHERE COALESCE(sd.owner_id, l.owner_id, vl.owner_id) = v_owner_id
            AND sd.event_id IS NULL
            AND COALESCE(sd.status, 'active') = 'active'
            AND sd.id IS DISTINCT FROM NEW.id AND sd.staff_id IS DISTINCT FROM NEW.staff_id;
          IF v_current_active_staff >= v_max_staff THEN
            RAISE EXCEPTION 'Staff seat quota reached (% / % active staff members across your account).', v_current_active_staff, v_max_staff USING ERRCODE = 'P0001';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    IF public.is_super_admin() THEN v_actor_role := 'super_admin'; END IF;
    INSERT INTO public.audit_logs (actor_id, actor_role, workspace, action, target_table, target_id, details, metadata)
    VALUES (
      v_actor_id, v_actor_role, CASE WHEN v_event_id IS NOT NULL THEN 'advertiser' ELSE 'owner_workspace' END,
      CASE WHEN TG_OP = 'INSERT' THEN 'grant_staff_delegation' WHEN TG_OP = 'DELETE' THEN 'revoke_staff_delegation' WHEN COALESCE(NEW.status, 'active') <> 'active' THEN 'deactivate_staff_delegation' ELSE 'update_staff_delegation' END,
      'staff_delegations', COALESCE(NEW.id, OLD.id)::text,
      CASE WHEN TG_OP = 'INSERT' THEN 'Granted delegated access on ' || COALESCE(v_target_title, '')
           WHEN TG_OP = 'DELETE' THEN 'Removed delegated access on ' || COALESCE(v_target_title, '')
           ELSE 'Updated delegated access on ' || COALESCE(v_target_title, '') END,
      jsonb_build_object(
        'listing_id', v_listing_id::text,
        'vehicle_listing_id', v_vehicle_listing_id::text,
        'event_id', v_event_id::text,
        'staff_id', COALESCE(NEW.staff_id, OLD.staff_id)::text,
        'status', CASE WHEN TG_OP = 'DELETE' THEN 'deleted' ELSE COALESCE(NEW.status, 'active') END
      )
    );
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

-- Update staff invite / hat / respond / leave RPCs for event_id support
CREATE OR REPLACE FUNCTION public.get_my_pending_staff_invites()
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sd.id,
        'listing_id', sd.listing_id,
        'vehicle_listing_id', sd.vehicle_listing_id,
        'event_id', sd.event_id,
        'listing_title', COALESCE(l.title, vl.title, b.title, 'Assignment'),
        'listing_vertical', CASE
          WHEN b.id IS NOT NULL AND l.id IS NULL AND vl.id IS NULL THEN 'event_gate'
          WHEN vl.id IS NOT NULL AND l.id IS NULL THEN 'vehicle_fleet'
          ELSE l.listing_vertical
        END,
        'owner_id', COALESCE(sd.owner_id, l.owner_id, vl.owner_id, b.author_id),
        'owner_name', COALESCE(NULLIF(btrim(op.full_name), ''), NULLIF(btrim(op.username), ''), 'Organizer'),
        'vertical_scopes', COALESCE(sd.vertical_scopes, '[]'::jsonb),
        'invited_at', COALESCE(sd.invited_at, sd.granted_at),
        'status', sd.status
      )
      ORDER BY COALESCE(sd.invited_at, sd.granted_at) DESC NULLS LAST
    ),
    '[]'::jsonb
  )
  FROM public.staff_delegations sd
  LEFT JOIN public.listings l ON l.id = sd.listing_id
  LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
  LEFT JOIN public.bulletins b ON b.id = sd.event_id
  LEFT JOIN public.profiles op ON op.id = COALESCE(sd.owner_id, l.owner_id, vl.owner_id, b.author_id)
  WHERE auth.uid() IS NOT NULL
    AND sd.staff_id = auth.uid()
    AND sd.status IN ('pending', 'pending_acceptance')
    AND (
      (l.id IS NOT NULL AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining'))
      OR (vl.id IS NOT NULL AND COALESCE(vl.is_active, true) = true)
      OR (b.id IS NOT NULL AND b.status IN ('published', 'pending_review'))
    );
$function$;

CREATE OR REPLACE FUNCTION public.get_user_operational_hats(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := COALESCE(p_user_id, auth.uid());
  v_role text := 'visitor';
  v_owned_listings integer := 0;
  v_owned_vehicles integer := 0;
  v_staff_assignments jsonb := '[]'::jsonb;
  v_pending_staff_invites integer := 0;
  v_driver_profile jsonb := NULL;
  v_managed_hubs jsonb := '[]'::jsonb;
BEGIN
  IF p_user_id IS NOT NULL
     AND p_user_id IS DISTINCT FROM auth.uid()
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: you may only load your own operational hats.'
      USING ERRCODE = '42501';
  END IF;

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'platform_role', 'visitor', 'owned_listings_count', 0, 'owned_vehicles_count', 0,
      'active_staff_assignments', '[]'::jsonb, 'pending_staff_invites_count', 0,
      'driver_profile', NULL, 'managed_hubs', '[]'::jsonb
    );
  END IF;

  SELECT lower(COALESCE(role, 'visitor')) INTO v_role FROM public.profiles WHERE id = v_uid;

  SELECT COUNT(*)::integer INTO v_owned_listings FROM public.listings
  WHERE owner_id = v_uid AND COALESCE(lifecycle_status, 'active') <> 'archived_by_owner';

  SELECT COUNT(*)::integer INTO v_owned_vehicles FROM public.vehicle_listings WHERE owner_id = v_uid;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', sd.id,
      'listing_id', sd.listing_id,
      'vehicle_listing_id', sd.vehicle_listing_id,
      'event_id', sd.event_id,
      'listing_title', COALESCE(l.title, vl.title, b.title, 'Assignment'),
      'listing_vertical', CASE
        WHEN b.id IS NOT NULL AND l.id IS NULL AND vl.id IS NULL THEN 'event_gate'
        WHEN vl.id IS NOT NULL AND l.id IS NULL THEN 'vehicle_fleet'
        ELSE COALESCE(l.listing_vertical, 'general')
      END,
      'vertical_scopes', sd.vertical_scopes,
      'status', sd.status
    )
  ), '[]'::jsonb) INTO v_staff_assignments
  FROM public.staff_delegations sd
  LEFT JOIN public.listings l ON l.id = sd.listing_id
  LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
  LEFT JOIN public.bulletins b ON b.id = sd.event_id
  WHERE sd.staff_id = v_uid
    AND COALESCE(sd.status, 'active') = 'active'
    AND (
      (l.id IS NOT NULL AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining'))
      OR (vl.id IS NOT NULL AND COALESCE(vl.is_active, true) = true)
      OR (b.id IS NOT NULL AND b.status IN ('published', 'pending_review'))
    );

  SELECT COUNT(*)::integer INTO v_pending_staff_invites
  FROM public.staff_delegations sd
  LEFT JOIN public.listings l ON l.id = sd.listing_id
  LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
  LEFT JOIN public.bulletins b ON b.id = sd.event_id
  WHERE sd.staff_id = v_uid
    AND COALESCE(sd.status, '') IN ('pending', 'pending_acceptance')
    AND (
      (l.id IS NOT NULL AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining'))
      OR (vl.id IS NOT NULL AND COALESCE(vl.is_active, true) = true)
      OR (b.id IS NOT NULL AND b.status IN ('published', 'pending_review'))
    );

  SELECT jsonb_build_object(
    'id', d.id, 'user_id', d.profile_id, 'profile_id', d.profile_id, 'hub_id', d.hub_id,
    'vehicle_type', d.vehicle_type, 'vehicle_reg_no', d.vehicle_reg_no,
    'kyc_status', d.kyc_status, 'kyc_verified', d.kyc_verified, 'is_online', d.is_online, 'is_active', d.is_active
  ) INTO v_driver_profile
  FROM public.drivers d WHERE d.profile_id = v_uid AND d.is_active = true LIMIT 1;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('hub_id', hm.hub_id, 'hub_name', sh.name, 'hub_slug', sh.slug,
      'can_confirm_manual_payments', hm.can_confirm_manual_payments, 'can_edit_rates', hm.can_edit_rates)
  ), '[]'::jsonb) INTO v_managed_hubs
  FROM public.hub_managers hm JOIN public.service_hubs sh ON sh.id = hm.hub_id
  WHERE hm.profile_id = v_uid AND hm.is_active = true;

  RETURN jsonb_build_object(
    'platform_role', COALESCE(v_role, 'visitor'),
    'owned_listings_count', v_owned_listings,
    'owned_vehicles_count', v_owned_vehicles,
    'active_staff_assignments', v_staff_assignments,
    'pending_staff_invites_count', v_pending_staff_invites,
    'driver_profile', v_driver_profile,
    'managed_hubs', v_managed_hubs
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.respond_to_staff_delegation(p_delegation_id uuid, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_row public.staff_delegations%ROWTYPE;
  v_target_title text := 'your assignment';
  v_owner_id uuid;
  v_staff_name text;
  v_new_status text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Please sign in to respond to this invitation.' USING ERRCODE = '28000'; END IF;
  IF v_action NOT IN ('accept', 'decline') THEN RAISE EXCEPTION 'Invalid action "%". Use accept or decline.', p_action USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_row FROM public.staff_delegations WHERE id = p_delegation_id FOR UPDATE;
  IF NOT FOUND OR v_row.staff_id IS DISTINCT FROM v_uid THEN RAISE EXCEPTION 'This staff invitation was not found for your account.' USING ERRCODE = '42501'; END IF;
  IF COALESCE(v_row.status, '') NOT IN ('pending', 'pending_acceptance') THEN RAISE EXCEPTION 'This invitation is no longer pending.' USING ERRCODE = '22023'; END IF;
  v_new_status := CASE WHEN v_action = 'accept' THEN 'active' ELSE 'declined' END;
  UPDATE public.staff_delegations SET status = v_new_status, responded_at = now(), accepted_at = CASE WHEN v_action = 'accept' THEN now() ELSE NULL END, updated_at = now() WHERE id = p_delegation_id;
  IF v_row.listing_id IS NOT NULL THEN
    SELECT COALESCE(l.title, 'your business'), COALESCE(v_row.owner_id, l.owner_id) INTO v_target_title, v_owner_id FROM public.listings l WHERE l.id = v_row.listing_id;
  ELSIF v_row.vehicle_listing_id IS NOT NULL THEN
    SELECT COALESCE(vl.title, 'your vehicle'), COALESCE(v_row.owner_id, vl.owner_id) INTO v_target_title, v_owner_id FROM public.vehicle_listings vl WHERE vl.id = v_row.vehicle_listing_id;
  ELSIF v_row.event_id IS NOT NULL THEN
    SELECT COALESCE(b.title, 'your event'), COALESCE(v_row.owner_id, b.author_id) INTO v_target_title, v_owner_id FROM public.bulletins b WHERE b.id = v_row.event_id;
  END IF;
  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.username), ''), 'Your invited volunteer') INTO v_staff_name FROM public.profiles p WHERE p.id = v_uid;
  IF v_owner_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications (user_id, recipient_id, title, message, type, category, is_read, action_url, metadata)
      VALUES (v_owner_id, v_owner_id,
        CASE WHEN v_action = 'accept' THEN 'Invite Accepted: ' || v_target_title ELSE 'Invite Declined: ' || v_target_title END,
        COALESCE(v_staff_name, 'Your team member') || ' ' || CASE WHEN v_action = 'accept' THEN 'accepted' ELSE 'declined' END || ' the invite for ' || v_target_title || '.',
        'team_staff', 'team_staff', false,
        CASE WHEN v_row.event_id IS NOT NULL THEN '/workspace/advertiser' ELSE '/workspace/owner' END,
        jsonb_build_object('table', 'staff_delegations', 'entity_id', p_delegation_id::text, 'event_id', v_row.event_id::text, 'status', v_new_status));
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
  RETURN jsonb_build_object('id', p_delegation_id, 'status', v_new_status, 'listing_id', v_row.listing_id, 'vehicle_listing_id', v_row.vehicle_listing_id, 'event_id', v_row.event_id, 'listing_title', v_target_title);
END;
$function$;

CREATE OR REPLACE FUNCTION public.leave_staff_assignment(p_delegation_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.staff_delegations%ROWTYPE;
  v_target_title text := 'your assignment';
  v_owner_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Please sign in to leave this assignment.' USING ERRCODE = '28000'; END IF;
  SELECT * INTO v_row FROM public.staff_delegations WHERE id = p_delegation_id FOR UPDATE;
  IF NOT FOUND OR v_row.staff_id IS DISTINCT FROM v_uid THEN RAISE EXCEPTION 'Staff assignment not found for your account.' USING ERRCODE = '42501'; END IF;
  IF COALESCE(v_row.status, '') IN ('left_by_staff', 'revoked', 'declined') THEN
    RETURN jsonb_build_object('id', p_delegation_id, 'listing_id', v_row.listing_id, 'vehicle_listing_id', v_row.vehicle_listing_id, 'event_id', v_row.event_id, 'status', v_row.status);
  END IF;
  UPDATE public.staff_delegations SET status = 'left_by_staff', responded_at = now(), updated_at = now() WHERE id = p_delegation_id;
  IF v_row.listing_id IS NOT NULL THEN
    SELECT COALESCE(l.title, 'your business'), COALESCE(v_row.owner_id, l.owner_id) INTO v_target_title, v_owner_id FROM public.listings l WHERE l.id = v_row.listing_id;
  ELSIF v_row.vehicle_listing_id IS NOT NULL THEN
    SELECT COALESCE(vl.title, 'your vehicle'), COALESCE(v_row.owner_id, vl.owner_id) INTO v_target_title, v_owner_id FROM public.vehicle_listings vl WHERE vl.id = v_row.vehicle_listing_id;
  ELSIF v_row.event_id IS NOT NULL THEN
    SELECT COALESCE(b.title, 'your event'), COALESCE(v_row.owner_id, b.author_id) INTO v_target_title, v_owner_id FROM public.bulletins b WHERE b.id = v_row.event_id;
  END IF;
  RETURN jsonb_build_object('id', p_delegation_id, 'listing_id', v_row.listing_id, 'vehicle_listing_id', v_row.vehicle_listing_id, 'event_id', v_row.event_id, 'listing_title', v_target_title, 'status', 'left_by_staff');
END;
$function$;

-- -----------------------------------------------------------------------------
-- 4. EVENT RPCs (venue confirm, atomic ticket checkout, gate check-in, stats)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.venue_respond_hosted_event(p_event_id uuid, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_ev public.bulletins%ROWTYPE;
  v_venue_owner uuid;
  v_venue_title text;
  v_new_status text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
  IF v_action NOT IN ('confirm', 'decline') THEN
    RAISE EXCEPTION 'Invalid action "%". Expected confirm or decline.', p_action USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ev FROM public.bulletins WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND OR v_ev.host_listing_id IS NULL THEN
    RAISE EXCEPTION 'Hosted event request not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT owner_id, title INTO v_venue_owner, v_venue_title FROM public.listings WHERE id = v_ev.host_listing_id;
  IF v_venue_owner IS DISTINCT FROM v_uid
     AND NOT public.is_super_admin()
     AND NOT (v_ev.hub_id IS NOT NULL AND public.is_hub_manager_for(v_ev.hub_id)) THEN
    RAISE EXCEPTION 'Forbidden: only the host venue owner can confirm or decline this tag.' USING ERRCODE = '42501';
  END IF;

  v_new_status := CASE WHEN v_action = 'confirm' THEN 'confirmed_by_venue' ELSE 'declined_by_venue' END;

  IF v_action = 'confirm' THEN
    UPDATE public.bulletins SET venue_confirm_status = v_new_status, updated_at = now() WHERE id = p_event_id;
  ELSE
    -- Detach cleanly from venue page without deleting the organizer's event
    UPDATE public.bulletins
    SET venue_confirm_status = v_new_status,
        host_listing_id = NULL,
        linked_listing_id = NULL,
        venue_link_mode = 'custom_location',
        custom_venue_name = COALESCE(NULLIF(btrim(custom_venue_name), ''), v_venue_title),
        updated_at = now()
    WHERE id = p_event_id;
  END IF;

  BEGIN
    INSERT INTO public.notifications (user_id, recipient_id, title, message, type, category, is_read, action_url, metadata)
    VALUES (
      v_ev.author_id, v_ev.author_id,
      CASE WHEN v_action = 'confirm' THEN 'Venue Confirmed: ' || v_ev.title ELSE 'Venue Tag Declined: ' || v_ev.title END,
      CASE WHEN v_action = 'confirm'
        THEN COALESCE(v_venue_title, 'The venue') || ' confirmed your event — it now appears on their venue page.'
        ELSE COALESCE(v_venue_title, 'The venue') || ' detached their venue link. Your event remains live with the custom venue label.'
      END,
      'moderation', 'orders_bookings', false, '/bulletin?post=' || p_event_id::text,
      jsonb_build_object('event_id', p_event_id, 'action', v_action, 'venue_title', v_venue_title)
    );
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  RETURN jsonb_build_object('ok', true, 'event_id', p_event_id, 'venue_confirm_status', v_new_status);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_event_ticket_checkout(
  p_event_id uuid,
  p_tier_id uuid,
  p_qty integer,
  p_attendee_name text,
  p_attendee_phone text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ev public.bulletins%ROWTYPE;
  v_tier public.event_ticket_tiers%ROWTYPE;
  v_qty integer := GREATEST(1, LEAST(COALESCE(p_qty, 1), 20));
  v_name text := btrim(COALESCE(p_attendee_name, ''));
  v_total numeric(10,2);
  v_fee numeric(10,2) := 0;
  v_code text;
  v_otp text;
  v_otp_hash text;
  v_ticket public.event_tickets%ROWTYPE;
  v_intent_id uuid := NULL;
  v_intent_code text := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to claim or purchase event tickets.' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_name) < 2 THEN
    RAISE EXCEPTION 'Please enter attendee name (at least 2 characters).' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ev FROM public.bulletins WHERE id = p_event_id;
  IF NOT FOUND OR v_ev.status <> 'published' THEN
    RAISE EXCEPTION 'Event is not open for ticketing.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_tier FROM public.event_ticket_tiers
  WHERE id = p_tier_id AND event_id = p_event_id AND is_active = true
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ticket tier not found or inactive.' USING ERRCODE = 'P0002';
  END IF;

  IF v_qty > v_tier.max_per_user THEN
    RAISE EXCEPTION 'Maximum % tickets allowed per order for "%".', v_tier.max_per_user, v_tier.name USING ERRCODE = '22023';
  END IF;

  IF v_tier.capacity IS NOT NULL AND (v_tier.sold_count + v_qty) > v_tier.capacity THEN
    RAISE EXCEPTION 'Sold out or insufficient seats remaining for "%" (% left).', v_tier.name, GREATEST(0, v_tier.capacity - v_tier.sold_count)
      USING ERRCODE = 'P0001';
  END IF;

  v_total := round(v_tier.price_inr * v_qty, 2);
  IF v_total > 0 THEN
    v_fee := LEAST(149, GREATEST(2, round(v_total * 0.03, 0)));
  END IF;

  v_code := 'EVT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 7));
  v_otp := lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');
  v_otp_hash := encode(digest(v_otp, 'sha256'), 'hex');

  UPDATE public.event_ticket_tiers SET sold_count = sold_count + v_qty WHERE id = v_tier.id;

  INSERT INTO public.event_tickets (
    ticket_code, event_id, tier_id, buyer_id, hub_id, attendee_name, attendee_phone,
    qty, unit_price_inr, total_amount_inr, convenience_fee_inr, checkin_otp_hash, status
  ) VALUES (
    v_code, p_event_id, p_tier_id, v_uid, v_ev.hub_id, v_name, NULLIF(btrim(COALESCE(p_attendee_phone, '')), ''),
    v_qty, v_tier.price_inr, v_total, v_fee, v_otp_hash,
    CASE WHEN v_total <= 0 THEN 'confirmed' ELSE 'pending_payment' END
  ) RETURNING * INTO v_ticket;

  INSERT INTO public.event_ticket_otps (ticket_id, buyer_id, otp_display)
  VALUES (v_ticket.id, v_uid, v_otp);

  IF v_total > 0 THEN
    v_intent_code := 'DD-EVT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    INSERT INTO public.payment_intents (
      intent_code, user_id, hub_id, purpose, reference_id, event_ticket_id,
      amount_inr, base_amount_inr, convenience_fee_inr, provider, status, expires_at
    ) VALUES (
      v_intent_code, v_uid, v_ev.hub_id, 'event_ticket', v_ticket.id, v_ticket.id,
      v_total + v_fee, v_total, v_fee, 'manual_upi', 'awaiting_payment', now() + interval '20 minutes'
    ) RETURNING id INTO v_intent_id;

    UPDATE public.event_tickets SET payment_intent_id = v_intent_id WHERE id = v_ticket.id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'ticket', to_jsonb(v_ticket) - 'checkin_otp_hash',
    'ticket_code', v_code,
    'tier_name', v_tier.name,
    'otp_display', v_otp,
    'payment_intent_id', v_intent_id,
    'amount_due_inr', v_total + v_fee,
    'is_free_rsvp', (v_total <= 0)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.verify_event_ticket_checkin(p_ticket_code text, p_otp text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := COALESCE(auth.jwt() ->> 'role', '') = 'service_role';
  v_t public.event_tickets%ROWTYPE;
  v_ev public.bulletins%ROWTYPE;
  v_tier_name text;
  v_is_gate_staff boolean := false;
  v_input_hash text;
BEGIN
  IF v_uid IS NULL AND NOT v_is_service THEN
    RAISE EXCEPTION 'Sign in to check in tickets.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_t FROM public.event_tickets
  WHERE upper(ticket_code) = upper(btrim(COALESCE(p_ticket_code, '')))
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'Event ticket not found.');
  END IF;

  SELECT * INTO v_ev FROM public.bulletins WHERE id = v_t.event_id;
  SELECT name INTO v_tier_name FROM public.event_ticket_tiers WHERE id = v_t.tier_id;

  SELECT EXISTS (
    SELECT 1 FROM public.staff_delegations sd
    WHERE sd.event_id = v_t.event_id
      AND sd.staff_id = v_uid
      AND COALESCE(sd.status, 'active') = 'active'
  ) INTO v_is_gate_staff;

  IF NOT v_is_service
     AND v_ev.author_id IS DISTINCT FROM v_uid
     AND NOT v_is_gate_staff
     AND NOT public.is_super_admin()
     AND NOT (v_ev.hub_id IS NOT NULL AND public.is_hub_manager_for(v_ev.hub_id)) THEN
    RAISE EXCEPTION 'Forbidden: only the organizer or delegated gate volunteers can scan this event.' USING ERRCODE = '42501';
  END IF;

  IF v_t.status = 'checked_in' THEN
    RETURN jsonb_build_object(
      'ok', false, 'code', 'already_admitted',
      'error', 'Already checked in.', 'ticket_code', v_t.ticket_code, 'checked_in_at', v_t.checked_in_at
    );
  END IF;

  IF v_t.status <> 'confirmed' THEN
    RETURN jsonb_build_object(
      'ok', false, 'code', 'not_admissible',
      'error', 'Ticket status is "' || replace(v_t.status, '_', ' ') || '" — not valid for entry.'
    );
  END IF;

  v_input_hash := encode(digest(btrim(COALESCE(p_otp, '')), 'sha256'), 'hex');
  IF v_t.checkin_otp_hash IS NOT NULL AND v_input_hash IS DISTINCT FROM v_t.checkin_otp_hash THEN
    RETURN jsonb_build_object('ok', false, 'code', 'wrong_otp', 'error', 'Invalid 4-digit gate OTP.');
  END IF;

  UPDATE public.event_tickets
  SET status = 'checked_in', checked_in_at = now(), checked_in_by = v_uid, updated_at = now()
  WHERE id = v_t.id
  RETURNING * INTO v_t;

  BEGIN
    INSERT INTO public.audit_logs (actor_id, actor_role, workspace, action, target_table, target_id, target_name, details, metadata)
    VALUES (
      v_uid, CASE WHEN v_ev.author_id = v_uid THEN 'advertiser' ELSE 'staff' END,
      'event_gate', 'event_ticket_checkin', 'event_tickets', v_t.id::text, v_t.ticket_code,
      'Admitted ' || v_t.qty || ' guest(s) for ' || COALESCE(v_ev.title, 'event'),
      jsonb_build_object('event_id', v_t.event_id, 'tier', v_tier_name, 'qty', v_t.qty)
    );
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true, 'code', 'admitted', 'ticket_id', v_t.id, 'ticket_code', v_t.ticket_code,
    'attendee_name', v_t.attendee_name, 'tier_name', v_tier_name, 'qty', v_t.qty,
    'checked_in_at', v_t.checked_in_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_event_gate_stats(p_event_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'event_id', p_event_id,
    'total_sold', COALESCE((SELECT sum(qty)::int FROM public.event_tickets WHERE event_id = p_event_id AND status IN ('confirmed','checked_in')), 0),
    'total_checked_in', COALESCE((SELECT sum(qty)::int FROM public.event_tickets WHERE event_id = p_event_id AND status = 'checked_in'), 0),
    'total_capacity', COALESCE((SELECT sum(capacity)::int FROM public.event_ticket_tiers WHERE event_id = p_event_id AND is_active = true AND capacity IS NOT NULL), 0)
  )
  WHERE auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = p_event_id AND b.author_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.staff_delegations sd WHERE sd.event_id = p_event_id AND sd.staff_id = auth.uid() AND COALESCE(sd.status,'active') = 'active')
    OR public.is_super_admin()
    OR EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = p_event_id AND b.hub_id IS NOT NULL AND public.is_hub_manager_for(b.hub_id))
  );
$function$;

-- -----------------------------------------------------------------------------
-- 5. SHARED VEHICLE STANDS & BOOKING COUNTERS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.transport_stands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_id uuid NOT NULL REFERENCES public.service_hubs(id) ON DELETE CASCADE,
  locality_id uuid,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  address text,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.transport_stands ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS transport_stands_public_read_v41d ON public.transport_stands;
CREATE POLICY transport_stands_public_read_v41d ON public.transport_stands
  FOR SELECT TO public USING (is_active = true OR public.is_super_admin());

DROP POLICY IF EXISTS transport_stands_manage_v41d ON public.transport_stands;
CREATE POLICY transport_stands_manage_v41d ON public.transport_stands
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.is_hub_manager_for(hub_id))
  WITH CHECK (public.is_super_admin() OR public.is_hub_manager_for(hub_id));

-- Seed canonical Lamka stands idempotently
INSERT INTO public.transport_stands (hub_id, slug, name, address, lat, lng, is_active)
VALUES
  ('beee2391-297b-4ba6-8927-f216c4852055', 'lamka-bazar-taxi-sumo-stand', 'Lamka Bazar Taxi & Sumo Stand', 'Central Lamka, Tedim Road', 24.3352, 93.6828, true),
  ('beee2391-297b-4ba6-8927-f216c4852055', 'tuibong-stand', 'Tuibong Stand', 'Tuibong Main Road, Near DC Office', 24.3422, 93.7048, true),
  ('beee2391-297b-4ba6-8927-f216c4852055', 'new-lamka-counter-hub', 'New Lamka Counter Hub', 'New Lamka Bazar Road', 24.3275, 93.6968, true),
  ('beee2391-297b-4ba6-8927-f216c4852055', 'hiangtam-lamka-stand', 'Hiangtam Lamka Stand', 'Hiangtam Lamka Main Junction', 24.3335, 93.6978, true)
ON CONFLICT (slug) DO NOTHING;

-- Extend public.vehicle_listings with stand/counter linking
ALTER TABLE public.vehicle_listings
  ADD COLUMN IF NOT EXISTS stand_mode text NOT NULL DEFAULT 'independent',
  ADD COLUMN IF NOT EXISTS transport_stand_id uuid REFERENCES public.transport_stands(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS counter_listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS counter_link_status text NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS allow_counter_staff_ops boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_stand_mode_v41d_chk') THEN
    ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_stand_mode_v41d_chk
      CHECK (stand_mode IN ('independent', 'public_stand', 'booking_counter'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_counter_link_status_v41d_chk') THEN
    ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_counter_link_status_v41d_chk
      CHECK (counter_link_status IN ('not_required', 'pending_counter_confirm', 'confirmed_by_counter', 'declined_by_counter'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_vehicle_listings_stand_v41d
  ON public.vehicle_listings(transport_stand_id)
  WHERE transport_stand_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_vehicle_listings_counter_v41d
  ON public.vehicle_listings(counter_listing_id, counter_link_status)
  WHERE counter_listing_id IS NOT NULL;

-- Counter owner 1-tap confirm / decline partner vehicle
CREATE OR REPLACE FUNCTION public.counter_respond_partner_vehicle(p_vehicle_listing_id uuid, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_vl public.vehicle_listings%ROWTYPE;
  v_counter_owner uuid;
  v_counter_title text;
  v_new_status text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
  IF v_action NOT IN ('confirm', 'decline') THEN
    RAISE EXCEPTION 'Invalid action "%". Expected confirm or decline.', p_action USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_vl FROM public.vehicle_listings WHERE id = p_vehicle_listing_id FOR UPDATE;
  IF NOT FOUND OR v_vl.counter_listing_id IS NULL THEN
    RAISE EXCEPTION 'Partner vehicle counter request not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT owner_id, title INTO v_counter_owner, v_counter_title FROM public.listings WHERE id = v_vl.counter_listing_id;
  IF v_counter_owner IS DISTINCT FROM v_uid
     AND NOT public.is_super_admin()
     AND NOT (v_vl.origin_hub_id IS NOT NULL AND public.is_hub_manager_for(v_vl.origin_hub_id)) THEN
    RAISE EXCEPTION 'Forbidden: only the booking counter owner can confirm or decline this partner vehicle.' USING ERRCODE = '42501';
  END IF;

  v_new_status := CASE WHEN v_action = 'confirm' THEN 'confirmed_by_counter' ELSE 'declined_by_counter' END;

  UPDATE public.vehicle_listings
  SET counter_link_status = v_new_status,
      allow_counter_staff_ops = CASE WHEN v_action = 'decline' THEN false ELSE allow_counter_staff_ops END,
      updated_at = now()
  WHERE id = p_vehicle_listing_id;

  BEGIN
    INSERT INTO public.notifications (user_id, recipient_id, title, message, type, category, is_read, action_url, metadata)
    VALUES (
      v_vl.owner_id, v_vl.owner_id,
      CASE WHEN v_action = 'confirm' THEN 'Counter Confirmed: ' || v_vl.title ELSE 'Counter Request Declined: ' || v_vl.title END,
      COALESCE(v_counter_title, 'Booking counter') || ' ' || CASE WHEN v_action = 'confirm' THEN 'confirmed your vehicle on their departures board.' ELSE 'declined the counter link request.' END,
      'moderation', 'orders_bookings', false, '/workspace/owner',
      jsonb_build_object('vehicle_listing_id', p_vehicle_listing_id, 'counter_listing_id', v_vl.counter_listing_id, 'action', v_action)
    );
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  RETURN jsonb_build_object('ok', true, 'vehicle_listing_id', p_vehicle_listing_id, 'counter_link_status', v_new_status);
END;
$function$;

-- Extend can_manage_vehicle_or_bus_route so confirmed opt-in Counter Owners & their delegated counter staff can operate boarding/seat blocks
CREATE OR REPLACE FUNCTION public.can_manage_vehicle_or_bus_route(
  p_listing_id uuid DEFAULT NULL::uuid,
  p_vehicle_listing_id uuid DEFAULT NULL::uuid
)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    OR (
      auth.uid() IS NOT NULL AND (
        public.is_super_admin() OR public.is_pnd_admin(auth.uid())
        OR (p_listing_id IS NOT NULL AND (
          public.can_manage_bus_listing_v33a(p_listing_id)
          OR EXISTS (SELECT 1 FROM public.listings l WHERE l.id = p_listing_id AND l.hub_id IS NOT NULL AND public.is_hub_manager_for(l.hub_id))
        ))
        OR (p_vehicle_listing_id IS NOT NULL AND EXISTS (
          SELECT 1
          FROM public.vehicle_listings vl
          LEFT JOIN public.drivers d ON d.id = vl.driver_id
          WHERE vl.id = p_vehicle_listing_id AND (
            vl.owner_id = auth.uid() OR d.profile_id = auth.uid()
            OR (vl.origin_hub_id IS NOT NULL AND public.is_hub_manager_for(vl.origin_hub_id))
            OR EXISTS (SELECT 1 FROM public.staff_delegations sd WHERE sd.vehicle_listing_id = vl.id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active')
            OR (vl.linked_listing_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.staff_delegations sd WHERE sd.listing_id = vl.linked_listing_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active'))
            -- Opt-in confirmed Booking Counter Owner & active counter staff ops
            OR (
              vl.counter_listing_id IS NOT NULL
              AND vl.counter_link_status = 'confirmed_by_counter'
              AND vl.allow_counter_staff_ops = true
              AND (
                EXISTS (SELECT 1 FROM public.listings cl WHERE cl.id = vl.counter_listing_id AND cl.owner_id = auth.uid())
                OR EXISTS (SELECT 1 FROM public.staff_delegations sd WHERE sd.listing_id = vl.counter_listing_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active')
              )
            )
            OR EXISTS (SELECT 1 FROM public.staff_delegations sd WHERE sd.owner_id = vl.owner_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active'
              AND (coalesce(sd.vertical_scopes, '[]'::jsonb) ?| ARRAY['bookings', 'booking_checkin', 'vehicles', 'vehicle_fleet', 'fleet']
                OR coalesce((sd.permissions ->> 'booking_checkin')::boolean, false) OR coalesce((sd.permissions ->> 'manage_bookings')::boolean, false)
                OR coalesce((sd.permissions ->> 'manage_vehicles')::boolean, false) OR coalesce((sd.permissions ->> 'check_in')::boolean, false)))
          )
        ))
      )
    );
$function$;

COMMIT;
