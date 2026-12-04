-- =============================================================================
-- pass_v38e — data fix: Lamka Express Travels legacy category
-- =============================================================================
-- Lamka Express Travels (listing d142b2e3-948a-4e83-8614-19c314c8a40c) is a bus
-- operator (booking_mode = 'per_seat_matrix', category_id = Inter-City Bus &
-- Transport under booking_venue) but was seeded with the legacy text column
-- `category = 'sports'`, so CATEGORY_LABELS rendered it as "Sports &
-- Recreation" and sports/turf buckets picked it up. Re-classify the legacy
-- column to 'service' (the closest ListingCategory for a transport operator).
-- Idempotent: only touches rows still mis-seeded.
-- =============================================================================
BEGIN;

-- Re-classify every bus operator seeded the same way (Lamka Express Travels
-- is the only live row as of 2026-12-04).
UPDATE public.listings
SET category = 'service'
WHERE category = 'sports'
  AND booking_mode IN ('per_seat', 'per_seat_matrix');

COMMIT;
