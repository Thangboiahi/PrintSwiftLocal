-- v40-SIM3 polish: listing-approval deep links + auto-enable online bookings on publish.
-- Idempotent. No current_user in SECURITY DEFINER bodies.
BEGIN;

-- 1) "Listing Approved: …" notifications always carry a valid in-app deep link.
CREATE OR REPLACE FUNCTION public.trg_notifications_listing_approved_url()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.action_url IS NULL OR btrim(NEW.action_url) = '' THEN
    IF NEW.title LIKE 'Listing Approved%' THEN
      NEW.action_url := '/workspace/owner?tab=listings';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_listing_approved_url ON public.notifications;
CREATE TRIGGER trg_notifications_listing_approved_url
  BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.trg_notifications_listing_approved_url();

-- Backfill existing rows.
UPDATE public.notifications
   SET action_url = '/workspace/owner?tab=listings'
 WHERE title LIKE 'Listing Approved%'
   AND (action_url IS NULL OR btrim(action_url) = '');

-- 2) Auto-enable online bookings when a listing with booking entitlement is published.
--    An explicit owner opt-out (feature_config.bookings = false, key present) is respected.
CREATE OR REPLACE FUNCTION public.trg_listings_autoenable_bookings()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_fc jsonb := COALESCE(NEW.feature_config::jsonb, '{}'::jsonb);
  v_vertical text := CASE WHEN COALESCE(NEW.listing_vertical, '') = 'hotel_stay' THEN 'hotel_stay' ELSE 'venue_slot' END;
BEGIN
  IF NEW.status = 'published'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published')
     AND NOT (v_fc ? 'bookings') THEN
    BEGIN
      IF public.has_active_booking_entitlement(NEW.id, v_vertical) IS TRUE THEN
        NEW.feature_config := (v_fc || jsonb_build_object('bookings', true));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL; -- never block publish
    END;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_listings_autoenable_bookings ON public.listings;
CREATE TRIGGER trg_listings_autoenable_bookings
  BEFORE INSERT OR UPDATE OF status ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.trg_listings_autoenable_bookings();

COMMIT;
