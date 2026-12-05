-- =============================================================================
-- Phase I-3: Multi-Channel Assistant Hub (Enquiries Thread, Property Visits
-- Reschedule/Approval Flow, Support Tickets & Suggestions, Self-Clearing Badges)
-- =============================================================================
-- 100% idempotent, wrapped in BEGIN/COMMIT, hosted-Supabase safe (never touches
-- extension-owned functions).
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. PUBLIC.ENQUIRIES — Multi-Turn Q&A Thread, Item Context & Read Tracking
-- =============================================================================

ALTER TABLE public.enquiries
  ADD COLUMN IF NOT EXISTS reply_thread jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS item_context jsonb,
  ADD COLUMN IF NOT EXISTS customer_last_read_at timestamptz,
  ADD COLUMN IF NOT EXISTS owner_last_read_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_enquiries_owner_created
  ON public.enquiries (owner_id, created_at DESC)
  WHERE owner_id IS NOT NULL;

-- Preserve all v38c anti-spoof & rate-limit guards while seeding initial thread & read timestamp.
CREATE OR REPLACE FUNCTION public.trg_fn_v38c_enquiries_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_client_role text := COALESCE(NULLIF(current_setting('role', true), ''), '');
  v_owner uuid;
  v_title text;
  v_recent int;
  v_now timestamptz := now();
BEGIN
  -- Trusted server paths (service_role, SQL editor, migrations) are left alone.
  IF v_client_role NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  SELECT l.owner_id, l.title INTO v_owner, v_title
  FROM public.listings l
  WHERE l.id = NEW.listing_id;

  NEW.sender_id     := v_uid;
  NEW.owner_id      := v_owner;
  NEW.listing_title := v_title;
  NEW.status        := 'new';
  NEW.owner_reply   := NULL;
  NEW.replied_at    := NULL;
  NEW.replied_by    := NULL;
  NEW.resolved_at   := NULL;
  NEW.activity_log  := '[]'::jsonb;
  NEW.created_at    := v_now;
  NEW.sender_name   := btrim(NEW.sender_name);
  NEW.message       := btrim(NEW.message);
  NEW.sender_phone  := NULLIF(btrim(COALESCE(NEW.sender_phone, '')), '');
  NEW.sender_email  := NULLIF(lower(btrim(COALESCE(NEW.sender_email, ''))), '');
  NEW.source        := left(COALESCE(NULLIF(btrim(NEW.source), ''), 'Map Preview'), 60);

  -- Sanitize optional item_context (keep small JSON object only)
  IF NEW.item_context IS NOT NULL THEN
    IF jsonb_typeof(NEW.item_context) <> 'object' OR char_length(NEW.item_context::text) > 2048 THEN
      NEW.item_context := NULL;
    END IF;
  END IF;

  -- Seed initial message in reply_thread so multi-turn UI renders uniformly
  NEW.reply_thread := jsonb_build_array(
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'sender_role', 'customer',
      'sender_id', CASE WHEN v_uid IS NOT NULL THEN v_uid::text ELSE NULL END,
      'sender_name', NEW.sender_name,
      'message', NEW.message,
      'created_at', v_now
    )
  );
  NEW.customer_last_read_at := v_now;
  NEW.owner_last_read_at := NULL;

  -- Flood guards (preserved from v38c)
  IF v_uid IS NOT NULL THEN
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

-- Upgrade reply_to_enquiry (exact existing signature preserved) to keep reply_thread in sync
CREATE OR REPLACE FUNCTION public.reply_to_enquiry(
  p_enquiry_id uuid,
  p_reply_text text,
  p_status text DEFAULT 'replied'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reply text := trim(COALESCE(p_reply_text, ''));
  v_status text := lower(trim(COALESCE(p_status, 'replied')));
  v_enq record;
  v_listing record;
  v_customer_id uuid;
  v_actor_name text;
  v_thread jsonb;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_reply) < 2 THEN
    RAISE EXCEPTION 'Reply message must be at least 2 characters.' USING ERRCODE = '22023';
  END IF;

  IF v_status NOT IN ('new', 'open', 'in_progress', 'read', 'replied', 'resolved', 'archived') THEN
    v_status := 'replied';
  END IF;

  SELECT * INTO v_enq
  FROM public.enquiries
  WHERE id = p_enquiry_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Enquiry not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT id, owner_id, title, hub_id INTO v_listing
  FROM public.listings
  WHERE id = v_enq.listing_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Parent listing not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_listing.owner_id IS DISTINCT FROM v_uid
     AND NOT public.staff_has_listing_grant(v_listing.id, 'can_reply_enquiries', NULL, v_uid)
     AND NOT public.is_pnd_admin(v_uid) THEN
    RAISE EXCEPTION 'Forbidden: you do not have permission to reply to enquiries for this listing.'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), v_listing.title, 'Business Owner')
  INTO v_actor_name
  FROM public.profiles
  WHERE id = v_uid;

  v_thread := COALESCE(v_enq.reply_thread, '[]'::jsonb);
  IF jsonb_typeof(v_thread) <> 'array' OR jsonb_array_length(v_thread) = 0 THEN
    v_thread := jsonb_build_array(
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'sender_role', 'customer',
        'sender_id', CASE WHEN v_enq.sender_id IS NOT NULL THEN v_enq.sender_id::text ELSE NULL END,
        'sender_name', COALESCE(v_enq.sender_name, 'Visitor'),
        'message', COALESCE(v_enq.message, ''),
        'created_at', COALESCE(v_enq.created_at, v_now)
      )
    );
  END IF;

  v_thread := v_thread || jsonb_build_array(
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'sender_role', 'owner',
      'sender_id', v_uid::text,
      'sender_name', COALESCE(v_actor_name, v_listing.title, 'Business Owner'),
      'message', v_reply,
      'created_at', v_now
    )
  );

  UPDATE public.enquiries
  SET
    owner_reply = v_reply,
    replied_at = v_now,
    replied_by = v_uid,
    status = v_status,
    reply_thread = v_thread,
    owner_last_read_at = v_now,
    customer_last_read_at = NULL,
    resolved_at = CASE WHEN v_status = 'resolved' THEN COALESCE(resolved_at, v_now) ELSE resolved_at END
  WHERE id = p_enquiry_id;

  v_customer_id := COALESCE(v_enq.sender_id, (to_jsonb(v_enq)->>'user_id')::uuid);
  IF v_customer_id IS NOT NULL THEN
    BEGIN
      PERFORM public.emit_notification(
        v_customer_id,
        'Reply from ' || COALESCE(v_listing.title, 'Business'),
        left(v_reply, 240),
        'enquiry',
        '/messages?enquiry=' || p_enquiry_id::text,
        jsonb_build_object('enquiry_id', p_enquiry_id, 'listing_id', v_listing.id),
        v_listing.id
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'id', p_enquiry_id,
    'status', v_status,
    'replied_at', v_now,
    'reply_thread', v_thread
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reply_to_enquiry(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reply_to_enquiry(uuid, text, text) TO authenticated;

-- Multi-turn reply & resolve RPC usable by both customer sender and listing owner/staff
CREATE OR REPLACE FUNCTION public.append_enquiry_reply(
  p_enquiry_id uuid,
  p_message text DEFAULT '',
  p_mark_resolved boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg text := trim(COALESCE(p_message, ''));
  v_enq record;
  v_listing record;
  v_is_owner boolean := false;
  v_is_sender boolean := false;
  v_sender_role text;
  v_actor_name text;
  v_thread jsonb;
  v_next_status text;
  v_now timestamptz := now();
  v_notify_target uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in required to reply to enquiries.' USING ERRCODE = '42501';
  END IF;

  IF NOT p_mark_resolved AND char_length(v_msg) < 1 THEN
    RAISE EXCEPTION 'Please enter a reply message.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_msg) > 2000 THEN
    RAISE EXCEPTION 'Reply message must be 2000 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_enq
  FROM public.enquiries
  WHERE id = p_enquiry_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Enquiry not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT id, owner_id, title, hub_id INTO v_listing
  FROM public.listings
  WHERE id = v_enq.listing_id;

  v_is_sender := (v_enq.sender_id IS NOT NULL AND v_enq.sender_id = v_uid);
  v_is_owner := (
    (v_listing.owner_id IS NOT NULL AND v_listing.owner_id = v_uid)
    OR public.staff_has_listing_grant(v_enq.listing_id, 'can_reply_enquiries', NULL, v_uid)
    OR public.is_pnd_admin(v_uid)
  );

  IF NOT v_is_sender AND NOT v_is_owner THEN
    RAISE EXCEPTION 'Forbidden: you do not have access to this enquiry thread.'
      USING ERRCODE = '42501';
  END IF;

  IF v_is_sender AND (v_listing.owner_id IS DISTINCT FROM v_uid) THEN
    v_sender_role := 'customer';
  ELSIF v_is_owner THEN
    v_sender_role := 'owner';
  ELSE
    v_sender_role := 'customer';
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), CASE WHEN v_sender_role = 'owner' THEN COALESCE(v_listing.title, 'Business') ELSE COALESCE(v_enq.sender_name, 'Customer') END)
  INTO v_actor_name
  FROM public.profiles
  WHERE id = v_uid;

  v_thread := COALESCE(v_enq.reply_thread, '[]'::jsonb);
  IF jsonb_typeof(v_thread) <> 'array' OR jsonb_array_length(v_thread) = 0 THEN
    v_thread := jsonb_build_array(
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'sender_role', 'customer',
        'sender_id', CASE WHEN v_enq.sender_id IS NOT NULL THEN v_enq.sender_id::text ELSE NULL END,
        'sender_name', COALESCE(v_enq.sender_name, 'Visitor'),
        'message', COALESCE(v_enq.message, ''),
        'created_at', COALESCE(v_enq.created_at, v_now)
      )
    );
    IF NULLIF(trim(COALESCE(v_enq.owner_reply, '')), '') IS NOT NULL THEN
      v_thread := v_thread || jsonb_build_array(
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'sender_role', 'owner',
          'sender_id', CASE WHEN v_enq.replied_by IS NOT NULL THEN v_enq.replied_by::text ELSE NULL END,
          'sender_name', COALESCE(v_listing.title, 'Business'),
          'message', v_enq.owner_reply,
          'created_at', COALESCE(v_enq.replied_at, v_now)
        )
      );
    END IF;
  END IF;

  IF char_length(v_msg) > 0 THEN
    v_thread := v_thread || jsonb_build_array(
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'sender_role', v_sender_role,
        'sender_id', v_uid::text,
        'sender_name', COALESCE(v_actor_name, 'Member'),
        'message', v_msg,
        'created_at', v_now
      )
    );
  END IF;

  IF p_mark_resolved THEN
    v_next_status := 'resolved';
  ELSIF v_sender_role = 'owner' THEN
    v_next_status := 'replied';
  ELSE
    v_next_status := 'open';
  END IF;

  UPDATE public.enquiries
  SET
    reply_thread = v_thread,
    status = v_next_status,
    owner_reply = CASE WHEN v_sender_role = 'owner' AND char_length(v_msg) > 0 THEN v_msg ELSE owner_reply END,
    replied_at = CASE WHEN v_sender_role = 'owner' AND char_length(v_msg) > 0 THEN v_now ELSE replied_at END,
    replied_by = CASE WHEN v_sender_role = 'owner' AND char_length(v_msg) > 0 THEN v_uid ELSE replied_by END,
    owner_last_read_at = CASE
      WHEN v_sender_role = 'owner' THEN v_now
      WHEN p_mark_resolved THEN v_now
      ELSE NULL
    END,
    customer_last_read_at = CASE
      WHEN v_sender_role = 'customer' THEN v_now
      WHEN p_mark_resolved THEN v_now
      ELSE NULL
    END,
    resolved_at = CASE WHEN p_mark_resolved THEN COALESCE(resolved_at, v_now) ELSE NULL END
  WHERE id = p_enquiry_id;

  v_notify_target := CASE
    WHEN v_sender_role = 'owner' THEN v_enq.sender_id
    ELSE v_listing.owner_id
  END;

  IF v_notify_target IS NOT NULL AND v_notify_target IS DISTINCT FROM v_uid AND char_length(v_msg) > 0 THEN
    BEGIN
      PERFORM public.emit_notification(
        v_notify_target,
        CASE
          WHEN v_sender_role = 'owner' THEN 'Reply from ' || COALESCE(v_listing.title, 'Business')
          ELSE 'Follow-up on ' || COALESCE(v_listing.title, 'your listing')
        END,
        left(v_msg, 240),
        'enquiry',
        '/messages?enquiry=' || p_enquiry_id::text,
        jsonb_build_object('enquiry_id', p_enquiry_id, 'listing_id', v_enq.listing_id),
        v_enq.listing_id
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'id', p_enquiry_id,
    'status', v_next_status,
    'reply_thread', v_thread,
    'resolved_at', CASE WHEN p_mark_resolved THEN v_now ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.append_enquiry_reply(uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.append_enquiry_reply(uuid, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_enquiry_read(p_enquiry_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_enq record;
  v_is_owner boolean := false;
BEGIN
  IF v_uid IS NULL OR p_enquiry_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT id, listing_id, sender_id, owner_id INTO v_enq
  FROM public.enquiries
  WHERE id = p_enquiry_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_is_owner := (
    v_enq.owner_id = v_uid
    OR EXISTS (SELECT 1 FROM public.listings l WHERE l.id = v_enq.listing_id AND l.owner_id = v_uid)
    OR public.staff_has_listing_grant(v_enq.listing_id, 'can_reply_enquiries', NULL, v_uid)
    OR public.is_pnd_admin(v_uid)
  );

  IF v_enq.sender_id = v_uid THEN
    UPDATE public.enquiries SET customer_last_read_at = now() WHERE id = p_enquiry_id;
  END IF;
  IF v_is_owner THEN
    UPDATE public.enquiries SET owner_last_read_at = now() WHERE id = p_enquiry_id;
  END IF;

  RETURN (v_enq.sender_id = v_uid OR v_is_owner);
END;
$$;

REVOKE ALL ON FUNCTION public.mark_enquiry_read(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_enquiry_read(uuid) TO authenticated;

-- =============================================================================
-- 2. PUBLIC.PROPERTY_VISIT_REQUESTS — Reschedule Proposals, Approval & Read State
-- =============================================================================

ALTER TABLE public.property_visit_requests
  ADD COLUMN IF NOT EXISTS proposed_visit_at timestamptz,
  ADD COLUMN IF NOT EXISTS proposed_note text,
  ADD COLUMN IF NOT EXISTS decline_reason text,
  ADD COLUMN IF NOT EXISTS buyer_last_read_at timestamptz,
  ADD COLUMN IF NOT EXISTS owner_last_read_at timestamptz;

DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'property_visit_requests'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.property_visit_requests DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  ALTER TABLE public.property_visit_requests
    ADD CONSTRAINT property_visit_requests_status_check CHECK (
      status IN (
        'requested',
        'accepted',
        'rescheduled',
        'reschedule_proposed',
        'completed',
        'declined',
        'cancelled'
      )
    );
END $$;

-- Owner actions: approve (unlocks phone), propose_time (alternate date/time + note), decline (with reason)
CREATE OR REPLACE FUNCTION public.owner_respond_property_visit(
  p_visit_id uuid,
  p_action text,
  p_proposed_visit_at timestamptz DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_action text := lower(trim(COALESCE(p_action, '')));
  v_note text := NULLIF(trim(COALESCE(p_note, '')), '');
  v_visit record;
  v_listing_title text;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_visit
  FROM public.property_visit_requests
  WHERE id = p_visit_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Site visit request not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_real_estate_operator_for(v_visit.listing_id)
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: only the property owner or delegated operator can update this site visit.'
      USING ERRCODE = '42501';
  END IF;

  SELECT title INTO v_listing_title FROM public.listings WHERE id = v_visit.listing_id;

  IF v_action = 'approve' THEN
    UPDATE public.property_visit_requests
    SET
      status = 'accepted',
      contact_revealed = true,
      owner_note = COALESCE(v_note, owner_note),
      owner_last_read_at = v_now,
      buyer_last_read_at = NULL,
      updated_at = v_now
    WHERE id = p_visit_id;
  ELSIF v_action = 'propose_time' THEN
    IF p_proposed_visit_at IS NULL THEN
      RAISE EXCEPTION 'Please pick an alternate date and time.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.property_visit_requests
    SET
      status = 'reschedule_proposed',
      proposed_visit_at = p_proposed_visit_at,
      proposed_note = left(COALESCE(v_note, ''), 400),
      owner_note = COALESCE(left(v_note, 400), owner_note),
      owner_last_read_at = v_now,
      buyer_last_read_at = NULL,
      updated_at = v_now
    WHERE id = p_visit_id;
  ELSIF v_action = 'decline' THEN
    UPDATE public.property_visit_requests
    SET
      status = 'declined',
      decline_reason = left(COALESCE(v_note, ''), 400),
      owner_note = COALESCE(left(v_note, 400), owner_note),
      owner_last_read_at = v_now,
      buyer_last_read_at = NULL,
      updated_at = v_now
    WHERE id = p_visit_id;
  ELSE
    RAISE EXCEPTION 'Invalid action. Expected approve, propose_time, or decline.' USING ERRCODE = '22023';
  END IF;

  IF v_visit.requester_id IS NOT NULL THEN
    BEGIN
      PERFORM public.emit_notification(
        v_visit.requester_id,
        CASE v_action
          WHEN 'approve' THEN 'Site visit approved · Phone unlocked'
          WHEN 'propose_time' THEN 'New site visit time proposed'
          ELSE 'Site visit request declined'
        END,
        COALESCE(v_listing_title, 'Property') || CASE WHEN v_note IS NOT NULL THEN ' — ' || left(v_note, 180) ELSE '' END,
        'visit',
        '/explore?assistant=visits',
        jsonb_build_object('visit_id', p_visit_id, 'listing_id', v_visit.listing_id, 'action', v_action),
        v_visit.listing_id
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', p_visit_id, 'action', v_action);
END;
$$;

REVOKE ALL ON FUNCTION public.owner_respond_property_visit(uuid, text, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_respond_property_visit(uuid, text, timestamptz, text) TO authenticated;

-- Buyer actions on a proposed alternate time: accept_proposed or decline_proposed
CREATE OR REPLACE FUNCTION public.buyer_respond_property_visit(
  p_visit_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_action text := lower(trim(COALESCE(p_action, '')));
  v_visit record;
  v_listing record;
  v_now timestamptz := now();
  v_new_date date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_visit
  FROM public.property_visit_requests
  WHERE id = p_visit_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Site visit request not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_visit.requester_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Forbidden: you can only respond to your own site visit requests.' USING ERRCODE = '42501';
  END IF;

  SELECT id, owner_id, title INTO v_listing FROM public.listings WHERE id = v_visit.listing_id;

  IF v_action = 'accept_proposed' THEN
    IF v_visit.status NOT IN ('reschedule_proposed', 'rescheduled') THEN
      RAISE EXCEPTION 'No proposed time is awaiting confirmation.' USING ERRCODE = '22023';
    END IF;
    v_new_date := COALESCE(
      (v_visit.proposed_visit_at AT TIME ZONE 'Asia/Kolkata')::date,
      v_visit.preferred_date
    );
    UPDATE public.property_visit_requests
    SET
      status = 'accepted',
      contact_revealed = true,
      preferred_date = v_new_date,
      buyer_last_read_at = v_now,
      updated_at = v_now
    WHERE id = p_visit_id;
  ELSIF v_action IN ('decline_proposed', 'cancel') THEN
    UPDATE public.property_visit_requests
    SET
      status = 'cancelled',
      buyer_last_read_at = v_now,
      updated_at = v_now
    WHERE id = p_visit_id;
  ELSE
    RAISE EXCEPTION 'Invalid action. Expected accept_proposed or decline_proposed.' USING ERRCODE = '22023';
  END IF;

  IF v_listing.owner_id IS NOT NULL AND v_listing.owner_id IS DISTINCT FROM v_uid THEN
    BEGIN
      PERFORM public.emit_notification(
        v_listing.owner_id,
        CASE v_action
          WHEN 'accept_proposed' THEN 'Buyer accepted proposed visit time'
          ELSE 'Buyer cancelled site visit'
        END,
        COALESCE(v_listing.title, 'Property') || ' (' || COALESCE(v_visit.requester_name, 'Buyer') || ')',
        'visit',
        '/explore?assistant=visits',
        jsonb_build_object('visit_id', p_visit_id, 'listing_id', v_visit.listing_id, 'action', v_action),
        v_visit.listing_id
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', p_visit_id, 'action', v_action);
END;
$$;

REVOKE ALL ON FUNCTION public.buyer_respond_property_visit(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.buyer_respond_property_visit(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_property_visit_read(p_visit_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_visit record;
  v_is_op boolean := false;
BEGIN
  IF v_uid IS NULL OR p_visit_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT id, listing_id, requester_id INTO v_visit
  FROM public.property_visit_requests
  WHERE id = p_visit_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_is_op := public.is_real_estate_operator_for(v_visit.listing_id) OR public.is_super_admin();

  IF v_visit.requester_id = v_uid THEN
    UPDATE public.property_visit_requests SET buyer_last_read_at = now() WHERE id = p_visit_id;
  END IF;
  IF v_is_op THEN
    UPDATE public.property_visit_requests SET owner_last_read_at = now() WHERE id = p_visit_id;
  END IF;

  RETURN (v_visit.requester_id = v_uid OR v_is_op);
END;
$$;

REVOKE ALL ON FUNCTION public.mark_property_visit_read(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_property_visit_read(uuid) TO authenticated;

-- =============================================================================
-- 3. PUBLIC.CONTACT_MESSAGES — Support Tickets (SUP-XXXX) vs Suggestions & Replies
-- =============================================================================

ALTER TABLE public.contact_messages
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  ADD COLUMN IF NOT EXISTS submission_type text NOT NULL DEFAULT 'support',
  ADD COLUMN IF NOT EXISTS ticket_code text,
  ADD COLUMN IF NOT EXISTS hub_context text,
  ADD COLUMN IF NOT EXISTS page_path text,
  ADD COLUMN IF NOT EXISTS admin_reply text,
  ADD COLUMN IF NOT EXISTS admin_replied_at timestamptz,
  ADD COLUMN IF NOT EXISTS user_last_read_at timestamptz;

DROP POLICY IF EXISTS contact_messages_user_select_own ON public.contact_messages;
CREATE POLICY contact_messages_user_select_own
  ON public.contact_messages
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_pnd_admin(auth.uid()));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.contact_messages'::regclass
      AND conname = 'contact_messages_submission_type_check'
  ) THEN
    ALTER TABLE public.contact_messages
      ADD CONSTRAINT contact_messages_submission_type_check
      CHECK (submission_type IN ('support', 'suggestion'));
  END IF;
END $$;

-- Backfill readable ticket codes for existing records
UPDATE public.contact_messages
SET ticket_code = CASE
  WHEN submission_type = 'suggestion' THEN 'IDEA-' || upper(substr(replace(id::text, '-', ''), 1, 4))
  ELSE 'SUP-' || upper(substr(replace(id::text, '-', ''), 1, 4))
END
WHERE ticket_code IS NULL;

CREATE INDEX IF NOT EXISTS idx_contact_messages_user_created
  ON public.contact_messages (user_id, created_at DESC)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_contact_messages_submission_type
  ON public.contact_messages (submission_type, status, created_at DESC);

CREATE OR REPLACE FUNCTION public.mark_contact_message_read(p_message_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_message_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.contact_messages
  SET user_last_read_at = now()
  WHERE id = p_message_id
    AND user_id = v_uid;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_contact_message_read(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_contact_message_read(uuid) TO authenticated;

-- =============================================================================
-- 4. LIVE SELF-CLEARING BADGE COUNT RPC FOR MULTI-CHANNEL ASSISTANT
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_assistant_channel_badges()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_enquiries int := 0;
  v_visits int := 0;
  v_support int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('enquiries', 0, 'visits', 0, 'support', 0, 'total', 0);
  END IF;

  -- Actionable Enquiries:
  --   (a) Owner side: non-resolved new/open enquiries with unread customer activity (owner_last_read_at IS NULL)
  --   (b) Customer side: non-resolved enquiries with unread owner reply (replied_at present & customer_last_read_at IS NULL or older)
  SELECT COUNT(*)::int INTO v_enquiries
  FROM public.enquiries e
  LEFT JOIN public.listings l ON l.id = e.listing_id
  WHERE COALESCE(e.status, 'new') NOT IN ('resolved', 'archived')
    AND (
      (
        (l.owner_id = v_uid OR e.owner_id = v_uid)
        AND COALESCE(e.status, 'new') IN ('new', 'open')
        AND e.owner_last_read_at IS NULL
      )
      OR (
        e.sender_id = v_uid
        AND e.replied_at IS NOT NULL
        AND (e.customer_last_read_at IS NULL OR e.replied_at > e.customer_last_read_at)
      )
    );

  -- Actionable Visits:
  --   (a) Property owner side: incoming 'requested' visits not yet reviewed (owner_last_read_at IS NULL)
  --   (b) Buyer side: visits with 'reschedule_proposed' or newly approved/declined not yet viewed
  SELECT COUNT(*)::int INTO v_visits
  FROM public.property_visit_requests v
  LEFT JOIN public.listings l ON l.id = v.listing_id
  WHERE (
    (
      l.owner_id = v_uid
      AND v.status = 'requested'
      AND v.owner_last_read_at IS NULL
    )
    OR (
      v.requester_id = v_uid
      AND v.status IN ('reschedule_proposed', 'accepted', 'declined')
      AND (v.buyer_last_read_at IS NULL OR v.updated_at > v.buyer_last_read_at)
    )
  );

  -- Actionable Support Tickets: user's tickets that received an admin_reply or status change after user_last_read_at
  SELECT COUNT(*)::int INTO v_support
  FROM public.contact_messages cm
  WHERE cm.user_id = v_uid
    AND (
      (cm.admin_reply IS NOT NULL AND (cm.user_last_read_at IS NULL OR COALESCE(cm.admin_replied_at, cm.updated_at) > cm.user_last_read_at))
      OR (cm.status = 'resolved' AND (cm.user_last_read_at IS NULL OR COALESCE(cm.resolved_at, cm.updated_at) > cm.user_last_read_at))
    );

  RETURN jsonb_build_object(
    'enquiries', v_enquiries,
    'visits', v_visits,
    'support', v_support,
    'total', v_enquiries + v_visits + v_support
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_assistant_channel_badges() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_assistant_channel_badges() TO authenticated;

-- =============================================================================
-- 5. REALTIME PUBLICATION (Idempotent)
-- =============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF to_regclass('public.enquiries') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'enquiries'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.enquiries;
    END IF;

    IF to_regclass('public.property_visit_requests') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'property_visit_requests'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.property_visit_requests;
    END IF;

    IF to_regclass('public.contact_messages') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'contact_messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.contact_messages;
    END IF;
  END IF;
END $$;

COMMIT;
