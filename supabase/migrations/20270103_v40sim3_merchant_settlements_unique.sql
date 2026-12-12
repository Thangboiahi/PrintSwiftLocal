-- v40-SIM3: Fix SQLSTATE 42P10 when fulfilling escrow shop_order / restaurant_order intents.
-- fulfill_payment_intent uses ON CONFLICT (shop_order_id) and ON CONFLICT (restaurant_order_id),
-- which require non-partial UNIQUE constraints (matching print_order_id and resource_booking_id)
-- rather than partial unique indexes (WHERE ... IS NOT NULL).
-- Idempotent. No current_user in SECURITY DEFINER bodies.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'merchant_settlements'
      AND c.conname = 'merchant_settlements_shop_order_id_key'
  ) THEN
    ALTER TABLE public.merchant_settlements
      ADD CONSTRAINT merchant_settlements_shop_order_id_key UNIQUE (shop_order_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'merchant_settlements'
      AND c.conname = 'merchant_settlements_restaurant_order_id_key'
  ) THEN
    ALTER TABLE public.merchant_settlements
      ADD CONSTRAINT merchant_settlements_restaurant_order_id_key UNIQUE (restaurant_order_id);
  END IF;
END;
$$;

DROP INDEX IF EXISTS public.idx_merchant_settlements_shop_order_unique;
DROP INDEX IF EXISTS public.idx_merchant_settlements_restaurant_order_unique;

COMMIT;
