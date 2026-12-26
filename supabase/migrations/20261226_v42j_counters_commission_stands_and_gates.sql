-- =============================================================================
-- Sprint v42j: First-Class Booking Counters, Route-Level Return Counters,
-- Counter Cash & Commission Ledger, Two-Way Counter↔Vehicle Invites,
-- & Public Transport Stand Suggestions
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. First-Class Booking Counter / Travel Agency Designation (`public.listings`)
-- -----------------------------------------------------------------------------
ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS is_booking_counter boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_listings_is_booking_counter_active
  ON public.listings (hub_id, id)
  WHERE is_booking_counter = true;

-- Seed active non-vehicle storefront category under Local Services & Trades (general)
INSERT INTO public.categories (
  name, display_name, slug, description, entity_type, parent_id, depth, root_key,
  is_active, sort_order, icon_name, icon_key, short_code, review_status
)
SELECT
  'Ticket Counter & Travel Agency',
  'Ticket Counter & Travel Agency',
  'travel_booking_counter',
  'Authorized ticket booking counters, travel desks, and transport partner agencies.',
  'listing',
  p.id,
  3,
  'general',
  true,
  35,
  'Ticket',
  'ticket',
  'TC',
  'official'
FROM public.categories p
WHERE p.slug = 'general_services'
  AND p.entity_type = 'listing'
  AND NOT EXISTS (
    SELECT 1 FROM public.categories existing WHERE existing.slug = 'travel_booking_counter'
  )
LIMIT 1;

-- Backfill any existing storefront already linked as a vehicle counter
UPDATE public.listings l
SET is_booking_counter = true
WHERE l.is_booking_counter = false
  AND EXISTS (
    SELECT 1 FROM public.vehicle_listings vl WHERE vl.counter_listing_id = l.id
  );

-- -----------------------------------------------------------------------------
-- 2. Route-Level Origin Stand / Counter (`public.bus_routes`)
-- -----------------------------------------------------------------------------
ALTER TABLE public.bus_routes
  ADD COLUMN IF NOT EXISTS origin_stand_id uuid REFERENCES public.transport_stands(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS origin_counter_listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS origin_counter_link_status text NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS allow_origin_counter_staff_ops boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'bus_routes_origin_counter_link_status_chk'
      AND conrelid = 'public.bus_routes'::regclass
  ) THEN
    ALTER TABLE public.bus_routes
      ADD CONSTRAINT bus_routes_origin_counter_link_status_chk
      CHECK (origin_counter_link_status IN ('not_required', 'pending_counter_confirm', 'confirmed_by_counter', 'declined_by_counter'));
  END IF;
END $$;

-- Extend can_manage_vehicle_or_bus_route with optional route_id for return-leg counters
CREATE OR REPLACE FUNCTION public.can_manage_vehicle_or_bus_route(
  p_listing_id uuid DEFAULT NULL::uuid,
  p_vehicle_listing_id uuid DEFAULT NULL::uuid,
  p_route_id uuid DEFAULT NULL::uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    OR (auth.uid() IS NOT NULL AND (
      public.is_super_admin() OR public.is_pnd_admin(auth.uid())
      OR (p_listing_id IS NOT NULL AND (
        public.can_manage_bus_listing_v33a(p_listing_id)
        OR EXISTS (
          SELECT 1 FROM public.listings l
          WHERE l.id = p_listing_id AND l.hub_id IS NOT NULL AND public.is_hub_manager_for(l.hub_id)
        )
      ))
      OR (p_vehicle_listing_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        LEFT JOIN public.drivers d ON d.id = vl.driver_id
        WHERE vl.id = p_vehicle_listing_id AND (
          vl.owner_id = auth.uid()
          OR d.profile_id = auth.uid()
          OR (vl.origin_hub_id IS NOT NULL AND public.is_hub_manager_for(vl.origin_hub_id))
          OR EXISTS (
            SELECT 1 FROM public.staff_delegations sd
            WHERE sd.vehicle_listing_id = vl.id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active'
          )
          OR (vl.linked_listing_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.staff_delegations sd
            WHERE sd.listing_id = vl.linked_listing_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active'
          ))
          OR (vl.counter_listing_id IS NOT NULL
              AND vl.counter_link_status = 'confirmed_by_counter'
              AND coalesce(vl.allow_counter_staff_ops, false) = true
              AND (
                EXISTS (SELECT 1 FROM public.listings cl WHERE cl.id = vl.counter_listing_id AND cl.owner_id = auth.uid())
                OR EXISTS (SELECT 1 FROM public.staff_delegations sd WHERE sd.listing_id = vl.counter_listing_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active')
              ))
          OR EXISTS (
            SELECT 1 FROM public.staff_delegations sd
            WHERE sd.owner_id = vl.owner_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active'
              AND (
                coalesce(sd.vertical_scopes, '[]'::jsonb) ?| ARRAY['bookings', 'booking_checkin', 'vehicles', 'vehicle_fleet', 'fleet']
                OR coalesce((sd.permissions->>'booking_checkin')::boolean, false)
                OR coalesce((sd.permissions->>'manage_bookings')::boolean, false)
                OR coalesce((sd.permissions->>'manage_vehicles')::boolean, false)
                OR coalesce((sd.permissions->>'check_in')::boolean, false)
              )
          )
        )
      ))
      -- Route-level origin counter override (e.g., return leg operated by a separate partner counter)
      OR (p_route_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.bus_routes br
        WHERE br.id = p_route_id
          AND br.origin_counter_listing_id IS NOT NULL
          AND br.origin_counter_link_status = 'confirmed_by_counter'
          AND coalesce(br.allow_origin_counter_staff_ops, false) = true
          AND (
            EXISTS (SELECT 1 FROM public.listings rcl WHERE rcl.id = br.origin_counter_listing_id AND rcl.owner_id = auth.uid())
            OR EXISTS (SELECT 1 FROM public.staff_delegations sd WHERE sd.listing_id = br.origin_counter_listing_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active')
          )
      ))
    ));
$function$;

-- -----------------------------------------------------------------------------
-- 3. Counter-to-Vehicle-Owner Cash & Commission Tracking
-- -----------------------------------------------------------------------------
ALTER TABLE public.vehicle_listings
  ADD COLUMN IF NOT EXISTS counter_commission_type text,
  ADD COLUMN IF NOT EXISTS counter_commission_value numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS counter_link_initiated_by text;

ALTER TABLE public.bus_routes
  ADD COLUMN IF NOT EXISTS counter_commission_type text,
  ADD COLUMN IF NOT EXISTS counter_commission_value numeric(10,2) NOT NULL DEFAULT 0;

ALTER TABLE public.bus_ticket_bookings
  ADD COLUMN IF NOT EXISTS sold_by_counter_listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS counter_commission_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS counter_settlement_status text NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS counter_settled_at timestamptz,
  ADD COLUMN IF NOT EXISTS counter_settled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS counter_settlement_ref text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_commission_type_chk' AND conrelid = 'public.vehicle_listings'::regclass) THEN
    ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_commission_type_chk
      CHECK (counter_commission_type IS NULL OR counter_commission_type IN ('flat_per_seat', 'percent'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_commission_val_chk' AND conrelid = 'public.vehicle_listings'::regclass) THEN
    ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_commission_val_chk
      CHECK (counter_commission_value >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_counter_initiated_by_chk' AND conrelid = 'public.vehicle_listings'::regclass) THEN
    ALTER TABLE public.vehicle_listings ADD CONSTRAINT vehicle_listings_counter_initiated_by_chk
      CHECK (counter_link_initiated_by IS NULL OR counter_link_initiated_by IN ('vehicle', 'counter'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_routes_commission_type_chk' AND conrelid = 'public.bus_routes'::regclass) THEN
    ALTER TABLE public.bus_routes ADD CONSTRAINT bus_routes_commission_type_chk
      CHECK (counter_commission_type IS NULL OR counter_commission_type IN ('flat_per_seat', 'percent'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_routes_commission_val_chk' AND conrelid = 'public.bus_routes'::regclass) THEN
    ALTER TABLE public.bus_routes ADD CONSTRAINT bus_routes_commission_val_chk
      CHECK (counter_commission_value >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_ticket_bookings_comm_nonneg_chk' AND conrelid = 'public.bus_ticket_bookings'::regclass) THEN
    ALTER TABLE public.bus_ticket_bookings ADD CONSTRAINT bus_ticket_bookings_comm_nonneg_chk
      CHECK (counter_commission_inr >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_ticket_bookings_counter_settlement_chk' AND conrelid = 'public.bus_ticket_bookings'::regclass) THEN
    ALTER TABLE public.bus_ticket_bookings ADD CONSTRAINT bus_ticket_bookings_counter_settlement_chk
      CHECK (counter_settlement_status IN ('not_applicable', 'unsettled', 'settled'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bus_tickets_counter_settlement
  ON public.bus_ticket_bookings (sold_by_counter_listing_id, counter_settlement_status)
  WHERE sold_by_counter_listing_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.settle_counter_partner_cash(
  p_counter_listing_id uuid,
  p_vehicle_owner_id uuid,
  p_booking_ids uuid[] DEFAULT NULL,
  p_ref text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_is_admin boolean := false;
  v_counter_hub uuid;
  v_settled_count integer := 0;
  v_settled_net numeric(12,2) := 0;
  v_actor_name text := 'Partner';
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT hub_id INTO v_counter_hub FROM public.listings WHERE id = p_counter_listing_id;

  IF v_jwt_role = 'service_role' THEN
    v_is_admin := true;
  ELSIF public.is_super_admin() THEN
    v_is_admin := true;
  ELSIF v_counter_hub IS NOT NULL AND public.is_hub_manager_for(v_counter_hub) THEN
    v_is_admin := true;
  END IF;

  -- Strictly ONLY Vehicle Owner, Hub Manager, or Superadmin (delegated staff rejected 42501!)
  IF NOT v_is_admin AND (v_uid IS DISTINCT FROM p_vehicle_owner_id) THEN
    RAISE EXCEPTION 'Forbidden: Only the vehicle owner, hub manager, or superadmin can confirm partner cash settlement.' USING ERRCODE = '42501';
  END IF;

  WITH target AS (
    SELECT bt.id, greatest(0::numeric, coalesce(bt.total_fare_inr, 0) - coalesce(bt.counter_commission_inr, 0)) AS net_owed
    FROM public.bus_ticket_bookings bt
    JOIN public.vehicle_listings vl ON vl.id = bt.vehicle_listing_id
    WHERE bt.sold_by_counter_listing_id = p_counter_listing_id
      AND vl.owner_id = p_vehicle_owner_id
      AND bt.counter_settlement_status = 'unsettled'
      AND (p_booking_ids IS NULL OR array_length(p_booking_ids, 1) IS NULL OR bt.id = ANY(p_booking_ids))
  ),
  upd AS (
    UPDATE public.bus_ticket_bookings bt
    SET
      counter_settlement_status = 'settled',
      counter_settled_at = now(),
      counter_settled_by = v_uid,
      counter_settlement_ref = NULLIF(btrim(coalesce(p_ref, '')), ''),
      updated_at = now()
    FROM target t
    WHERE bt.id = t.id
    RETURNING t.net_owed
  )
  SELECT count(*)::integer, coalesce(sum(net_owed), 0)::numeric(12,2)
  INTO v_settled_count, v_settled_net
  FROM upd;

  IF v_settled_count > 0 THEN
    SELECT coalesce(full_name, name, email, 'Partner') INTO v_actor_name
    FROM public.profiles WHERE id = v_uid;

    INSERT INTO public.audit_logs (
      actor_id, actor_name, actor_role, workspace, action, target_id, target_name, details, target_table, metadata
    ) VALUES (
      v_uid,
      coalesce(v_actor_name, 'Partner'),
      CASE WHEN v_jwt_role = 'service_role' THEN 'service_role' WHEN v_is_admin THEN 'admin' ELSE 'owner' END,
      'owner',
      'settle_counter_partner_cash',
      p_counter_listing_id::text,
      'Partner Cash Settlement',
      format('Settled %s counter tickets totaling ₹%s net owed.', v_settled_count, v_settled_net),
      'bus_ticket_bookings',
      jsonb_build_object(
        'counter_listing_id', p_counter_listing_id,
        'vehicle_owner_id', p_vehicle_owner_id,
        'settled_count', v_settled_count,
        'settled_net_inr', v_settled_net,
        'ref', NULLIF(btrim(coalesce(p_ref, '')), '')
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'settled_count', v_settled_count,
    'settled_net_inr', v_settled_net
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_counter_cash_summary(
  p_counter_listing_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_is_admin boolean := false;
  v_is_counter_owner boolean := false;
  v_is_vehicle_owner boolean := false;
  v_counter_hub uuid;
  v_rows jsonb;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_counter_listing_id IS NOT NULL THEN
    SELECT hub_id, (owner_id = v_uid) INTO v_counter_hub, v_is_counter_owner
    FROM public.listings WHERE id = p_counter_listing_id;
  END IF;

  v_is_admin := (v_jwt_role = 'service_role')
    OR public.is_super_admin()
    OR (v_counter_hub IS NOT NULL AND public.is_hub_manager_for(v_counter_hub));

  SELECT EXISTS (
    SELECT 1 FROM public.vehicle_listings vl
    WHERE vl.owner_id = v_uid
      AND (p_counter_listing_id IS NULL OR vl.counter_listing_id = p_counter_listing_id)
  ) INTO v_is_vehicle_owner;

  IF NOT v_is_admin AND NOT coalesce(v_is_counter_owner, false) AND NOT coalesce(v_is_vehicle_owner, false) THEN
    RAISE EXCEPTION 'Forbidden: You do not have access to this counter cash summary.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      bt.sold_by_counter_listing_id AS counter_listing_id,
      vl.owner_id AS vehicle_owner_id,
      coalesce(p.full_name, p.name, 'Vehicle Operator') AS vehicle_owner_name,
      coalesce(sum(bt.total_fare_inr), 0)::numeric(12,2) AS gross_collected_inr,
      coalesce(sum(bt.counter_commission_inr), 0)::numeric(12,2) AS commission_inr,
      coalesce(sum(CASE WHEN bt.counter_settlement_status = 'unsettled' THEN greatest(0, bt.total_fare_inr - bt.counter_commission_inr) ELSE 0 END), 0)::numeric(12,2) AS net_owed_to_owner_inr,
      count(*) FILTER (WHERE bt.counter_settlement_status = 'unsettled')::integer AS unsettled_count,
      coalesce(sum(CASE WHEN bt.counter_settlement_status = 'settled' THEN greatest(0, bt.total_fare_inr - bt.counter_commission_inr) ELSE 0 END), 0)::numeric(12,2) AS settled_total_inr
    FROM public.bus_ticket_bookings bt
    JOIN public.vehicle_listings vl ON vl.id = bt.vehicle_listing_id
    LEFT JOIN public.profiles p ON p.id = vl.owner_id
    WHERE bt.sold_by_counter_listing_id IS NOT NULL
      AND (p_counter_listing_id IS NULL OR bt.sold_by_counter_listing_id = p_counter_listing_id)
      AND (
        v_is_admin
        OR coalesce(v_is_counter_owner, false)
        OR vl.owner_id = v_uid
      )
    GROUP BY bt.sold_by_counter_listing_id, vl.owner_id, p.full_name, p.name
    ORDER BY net_owed_to_owner_inr DESC
  ) t;

  RETURN jsonb_build_object('ok', true, 'partners', v_rows);
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Two-Way Counter → Vehicle Invite Linking
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.counter_invite_vehicle_link(
  p_counter_listing_id uuid,
  p_vehicle_listing_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_counter record;
  v_vehicle record;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT id, title, owner_id, hub_id, is_booking_counter INTO v_counter
  FROM public.listings WHERE id = p_counter_listing_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Counter listing not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.is_super_admin()
     AND v_counter.owner_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Forbidden: Only the booking counter owner can send vehicle link invites.' USING ERRCODE = '42501';
  END IF;

  SELECT id, title, owner_id, origin_hub_id INTO v_vehicle
  FROM public.vehicle_listings WHERE id = p_vehicle_listing_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle listing not found.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.vehicle_listings
  SET
    stand_mode = 'booking_counter',
    counter_listing_id = p_counter_listing_id,
    counter_link_status = 'pending_counter_confirm',
    counter_link_initiated_by = 'counter',
    updated_at = now()
  WHERE id = p_vehicle_listing_id;

  -- Mark listing as booking counter if not already
  IF NOT coalesce(v_counter.is_booking_counter, false) THEN
    UPDATE public.listings SET is_booking_counter = true WHERE id = p_counter_listing_id;
  END IF;

  -- Send bell notification to Vehicle Owner
  INSERT INTO public.notifications (
    recipient_id, user_id, title, message, type, category, role_scope, action_url, hub_id, metadata
  ) VALUES (
    v_vehicle.owner_id,
    v_vehicle.owner_id,
    'Counter Link Request',
    format('%s invited your vehicle "%s" to sell tickets from their counter.', v_counter.title, v_vehicle.title),
    'system',
    'partner',
    'owner',
    '/workspace/owner',
    coalesce(v_counter.hub_id, v_vehicle.origin_hub_id),
    jsonb_build_object(
      'kind', 'counter_vehicle_invite',
      'counter_listing_id', p_counter_listing_id,
      'vehicle_listing_id', p_vehicle_listing_id
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'counter_listing_id', p_counter_listing_id,
    'vehicle_listing_id', p_vehicle_listing_id,
    'status', 'pending_counter_confirm'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.vehicle_respond_counter_invite(
  p_vehicle_listing_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_vehicle record;
  v_next_status text;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_action NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION 'Invalid action. Must be accept or decline.' USING ERRCODE = '22023';
  END IF;

  SELECT id, owner_id, counter_listing_id, counter_link_initiated_by INTO v_vehicle
  FROM public.vehicle_listings WHERE id = p_vehicle_listing_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle listing not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.is_super_admin()
     AND v_vehicle.owner_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Forbidden: Only the vehicle owner can respond to this counter invite.' USING ERRCODE = '42501';
  END IF;

  v_next_status := CASE WHEN p_action = 'accept' THEN 'confirmed_by_counter' ELSE 'declined_by_counter' END;

  UPDATE public.vehicle_listings
  SET
    counter_link_status = v_next_status,
    allow_counter_staff_ops = CASE WHEN p_action = 'accept' THEN true ELSE false END,
    updated_at = now()
  WHERE id = p_vehicle_listing_id;

  RETURN jsonb_build_object(
    'ok', true,
    'vehicle_listing_id', p_vehicle_listing_id,
    'counter_link_status', v_next_status
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Public Transport Stand Suggestions + Approval RPC
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.transport_stand_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_id uuid NOT NULL REFERENCES public.service_hubs(id) ON DELETE CASCADE,
  locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL,
  suggested_name text NOT NULL,
  address_note text,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  suggested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewer_notes text,
  created_stand_id uuid REFERENCES public.transport_stands(id) ON DELETE SET NULL,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stand_suggestions_hub_status
  ON public.transport_stand_suggestions (hub_id, status, created_at DESC);

ALTER TABLE public.transport_stand_suggestions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stand_suggestions_insert_auth ON public.transport_stand_suggestions;
CREATE POLICY stand_suggestions_insert_auth ON public.transport_stand_suggestions
  FOR INSERT TO authenticated
  WITH CHECK (suggested_by = auth.uid() AND status = 'pending');

DROP POLICY IF EXISTS stand_suggestions_select_scoped ON public.transport_stand_suggestions;
CREATE POLICY stand_suggestions_select_scoped ON public.transport_stand_suggestions
  FOR SELECT TO authenticated
  USING (
    suggested_by = auth.uid()
    OR public.is_super_admin()
    OR public.is_hub_manager_for(hub_id)
  );

DROP POLICY IF EXISTS stand_suggestions_update_reviewer ON public.transport_stand_suggestions;
CREATE POLICY stand_suggestions_update_reviewer ON public.transport_stand_suggestions
  FOR UPDATE TO authenticated
  USING (public.is_super_admin() OR public.is_hub_manager_for(hub_id))
  WITH CHECK (public.is_super_admin() OR public.is_hub_manager_for(hub_id));

CREATE OR REPLACE FUNCTION public.approve_transport_stand_suggestion(
  p_suggestion_id uuid,
  p_decision text DEFAULT 'approve',
  p_reviewer_notes text DEFAULT NULL,
  p_slug_override text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_sug public.transport_stand_suggestions%ROWTYPE;
  v_slug text;
  v_new_stand_id uuid;
  v_actor_name text := 'Reviewer';
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Decision must be approve or reject.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_sug FROM public.transport_stand_suggestions WHERE id = p_suggestion_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stand suggestion not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.is_super_admin()
     AND NOT public.is_hub_manager_for(v_sug.hub_id) THEN
    RAISE EXCEPTION 'Forbidden: Only a hub manager for this hub or superadmin can review stand suggestions.' USING ERRCODE = '42501';
  END IF;

  IF p_decision = 'reject' THEN
    UPDATE public.transport_stand_suggestions
    SET status = 'rejected', reviewer_notes = NULLIF(btrim(coalesce(p_reviewer_notes, '')), ''), reviewed_by = v_uid, reviewed_at = now()
    WHERE id = p_suggestion_id;
    RETURN jsonb_build_object('ok', true, 'status', 'rejected', 'suggestion_id', p_suggestion_id);
  END IF;

  v_slug := lower(regexp_replace(coalesce(NULLIF(btrim(p_slug_override), ''), v_sug.suggested_name), '[^a-zA-Z0-9]+', '-', 'g'));
  v_slug := btrim(v_slug, '-');
  IF v_slug = '' THEN
    v_slug := 'stand-' || substr(replace(p_suggestion_id::text, '-', ''), 1, 8);
  END IF;
  IF EXISTS (SELECT 1 FROM public.transport_stands ts WHERE ts.slug = v_slug) THEN
    v_slug := v_slug || '-' || substr(replace(p_suggestion_id::text, '-', ''), 1, 4);
  END IF;

  INSERT INTO public.transport_stands (hub_id, locality_id, slug, name, address, lat, lng, is_active)
  VALUES (v_sug.hub_id, v_sug.locality_id, v_slug, v_sug.suggested_name, v_sug.address_note, v_sug.lat, v_sug.lng, true)
  RETURNING id INTO v_new_stand_id;

  UPDATE public.transport_stand_suggestions
  SET
    status = 'approved',
    created_stand_id = v_new_stand_id,
    reviewer_notes = NULLIF(btrim(coalesce(p_reviewer_notes, '')), ''),
    reviewed_by = v_uid,
    reviewed_at = now()
  WHERE id = p_suggestion_id;

  SELECT coalesce(full_name, name, email, 'Reviewer') INTO v_actor_name
  FROM public.profiles WHERE id = v_uid;

  INSERT INTO public.audit_logs (
    actor_id, actor_name, actor_role, workspace, action, target_id, target_name, details, target_table, metadata
  ) VALUES (
    v_uid,
    coalesce(v_actor_name, 'Reviewer'),
    CASE WHEN v_jwt_role = 'service_role' THEN 'service_role' WHEN public.is_super_admin() THEN 'super_admin' ELSE 'hub_manager' END,
    'hub',
    'approve_transport_stand_suggestion',
    v_new_stand_id::text,
    v_sug.suggested_name,
    format('Approved stand suggestion and created canonical stand %s (%s).', v_sug.suggested_name, v_slug),
    'transport_stands',
    jsonb_build_object('suggestion_id', p_suggestion_id, 'stand_slug', v_slug, 'hub_id', v_sug.hub_id)
  );

  RETURN jsonb_build_object('ok', true, 'status', 'approved', 'stand_id', v_new_stand_id, 'slug', v_slug);
END;
$$;

-- Strict grants on our own newly created functions only (never touch extension functions)
REVOKE ALL ON FUNCTION public.can_manage_vehicle_or_bus_route(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.settle_counter_partner_cash(uuid, uuid, uuid[], text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_counter_cash_summary(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.counter_invite_vehicle_link(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vehicle_respond_counter_invite(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.approve_transport_stand_suggestion(uuid, text, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.can_manage_vehicle_or_bus_route(uuid, uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.settle_counter_partner_cash(uuid, uuid, uuid[], text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_counter_cash_summary(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.counter_invite_vehicle_link(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vehicle_respond_counter_invite(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_transport_stand_suggestion(uuid, text, text, text) TO authenticated, service_role;

COMMIT;
