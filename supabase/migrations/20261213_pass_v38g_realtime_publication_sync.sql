-- v38g: Realtime publication sync.
-- The client subscribes to postgres_changes on these tables (useLiveNavBadges,
-- useRealtimeTableRefresh, OwnerStaffWorkspace enquiries, turf/venue host lists), but they were
-- never added to `supabase_realtime`. If one binding in a channel names an unpublished table,
-- Realtime rejects the whole channel ("Unable to subscribe to changes with given parameters"),
-- so even the published tables in that channel never delivered events.
-- Every table below has RLS enabled; Realtime evaluates each subscriber's SELECT policy before
-- delivering a row, so publishing does not widen visibility.
-- Idempotent: only adds tables that exist and are not yet published.
BEGIN;

DO $$
DECLARE
  v_table text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'supabase_realtime publication missing; skipping';
    RETURN;
  END IF;

  FOREACH v_table IN ARRAY ARRAY[
    'resource_bookings',
    'vehicle_bookings',
    'bus_ticket_bookings',
    'enquiries',
    'reviews',
    'bulletins',
    'bulletin_reports',
    'listings',
    'marketplace_products',
    'payment_intents',
    'pay_per_orders',
    'partner_applications',
    'featured_requests',
    'civic_correction_reports',
    'platform_settings'
  ] LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM pg_publication_tables
          WHERE pubname = 'supabase_realtime'
            AND schemaname = 'public'
            AND tablename = v_table
       ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    END IF;
  END LOOP;
END
$$;

COMMIT;
