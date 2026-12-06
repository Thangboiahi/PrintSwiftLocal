-- =============================================================================
-- v39-B (2026-12-12): INTEGRITY GUARDS, SUPPORT TICKET RPC & SECURITY LOCKDOWN
-- =============================================================================
-- Hosted-Supabase safe & 100% idempotent.
-- Strictly complies with AGENTS.md §3.8: never touches extension-owned or
-- non-owned functions in pg_proc.
--
-- Covers:
--   1. Ensure `contact_messages` reply columns exist (R-08)
--   2. RPC `admin_reply_contact_message_v39b` (SECURITY DEFINER, R-08)
--   3. Guard `drivers.avg_rating` & `rating_count` from client tampering (R-21)
--   4. Guard `reviews.moderation_status` from owner/staff mutation (R-21)
-- =============================================================================

BEGIN;

SET LOCAL search_path = public, pg_temp;

-- =============================================================================
-- 1. ENSURE `contact_messages` REPLY & METADATA COLUMNS EXIST
-- =============================================================================

ALTER TABLE public.contact_messages
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS admin_reply text,
  ADD COLUMN IF NOT EXISTS admin_replied_at timestamptz,
  ADD COLUMN IF NOT EXISTS replied_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS submission_type text NOT NULL DEFAULT 'support',
  ADD COLUMN IF NOT EXISTS ticket_code text,
  ADD COLUMN IF NOT EXISTS page_path text,
  ADD COLUMN IF NOT EXISTS hub_context text,
  ADD COLUMN IF NOT EXISTS user_last_read_at timestamptz;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.contact_messages'::regclass
      AND conname = 'contact_messages_status_check'
  ) THEN
    ALTER TABLE public.contact_messages DROP CONSTRAINT contact_messages_status_check;
  END IF;

  ALTER TABLE public.contact_messages
    ADD CONSTRAINT contact_messages_status_check
    CHECK (status IN ('new', 'open', 'read', 'in_progress', 'replied', 'resolved', 'closed', 'archived'));
END;
$$;

-- =============================================================================
-- 2. CREATE RPC `admin_reply_contact_message_v39b` (SECURITY DEFINER)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.admin_reply_contact_message_v39b(
  p_message_id uuid,
  p_reply_text text,
  p_status text DEFAULT 'replied'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reply text := trim(COALESCE(p_reply_text, ''));
  v_status text := lower(trim(COALESCE(p_status, 'replied')));
  v_ticket record;
BEGIN
  IF v_uid IS NULL OR NOT public.is_pnd_admin(v_uid) THEN
    RAISE EXCEPTION 'Forbidden: Administrator access required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_message_id IS NULL THEN
    RAISE EXCEPTION 'Message ID is required.'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(v_reply) < 2 OR char_length(v_reply) > 2000 THEN
    RAISE EXCEPTION 'Reply text must be between 2 and 2000 characters.'
      USING ERRCODE = '22023';
  END IF;

  IF v_status NOT IN ('replied', 'in_progress', 'resolved', 'closed') THEN
    RAISE EXCEPTION 'Invalid status "%". Must be replied, in_progress, resolved, or closed.', v_status
      USING ERRCODE = '22023';
  END IF;

  SELECT id, user_id, submission_type, ticket_code
    INTO v_ticket
    FROM public.contact_messages
   WHERE id = p_message_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact message not found.'
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.contact_messages
     SET admin_reply = v_reply,
         admin_replied_at = now(),
         replied_by = v_uid,
         status = v_status,
         updated_at = now()
   WHERE id = p_message_id;

  IF v_ticket.user_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications (
        user_id,
        recipient_id,
        title,
        message,
        type,
        category,
        is_read,
        action_url,
        metadata
      )
      VALUES (
        v_ticket.user_id,
        v_ticket.user_id,
        CASE
          WHEN v_ticket.submission_type = 'suggestion' THEN 'Feedback Update: ' || COALESCE(v_ticket.ticket_code, 'Suggestion')
          ELSE 'Support Update: ' || COALESCE(v_ticket.ticket_code, 'Support Ticket')
        END,
        left(v_reply, 200),
        'support',
        'support',
        false,
        '/explore?openAssistant=support',
        jsonb_build_object(
          'message_id', p_message_id::text,
          'ticket_code', v_ticket.ticket_code,
          'status', v_status
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'message_id', p_message_id,
    'status', v_status,
    'admin_reply', v_reply,
    'admin_replied_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reply_contact_message_v39b(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reply_contact_message_v39b(uuid, text, text) TO authenticated, service_role;

-- =============================================================================
-- 3. LOCK `drivers.avg_rating` & `rating_count` FROM CLIENT TAMPERING (R-21)
-- =============================================================================

ALTER TABLE public.drivers
  ADD COLUMN IF NOT EXISTS avg_rating numeric(3,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rating_count integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.trg_fn_guard_driver_rating_cols_v39b()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon')
     AND NOT public.is_pnd_admin(auth.uid())
     AND (NEW.avg_rating IS DISTINCT FROM OLD.avg_rating OR NEW.rating_count IS DISTINCT FROM OLD.rating_count) THEN
    NEW.avg_rating := OLD.avg_rating;
    NEW.rating_count := OLD.rating_count;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_driver_rating_cols_v39b ON public.drivers;
CREATE TRIGGER trg_guard_driver_rating_cols_v39b
  BEFORE UPDATE ON public.drivers
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_guard_driver_rating_cols_v39b();

-- =============================================================================
-- 4. VERIFY `reviews.moderation_status` LOCK AGAINST OWNER/STAFF MUTATION (R-21)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.trg_fn_guard_reviews_moderation_v39b()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon')
     AND NOT public.is_pnd_admin(auth.uid()) THEN
    NEW.moderation_status := OLD.moderation_status;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_reviews_moderation_v39b ON public.reviews;
CREATE TRIGGER trg_guard_reviews_moderation_v39b
  BEFORE UPDATE ON public.reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_guard_reviews_moderation_v39b();

COMMIT;
