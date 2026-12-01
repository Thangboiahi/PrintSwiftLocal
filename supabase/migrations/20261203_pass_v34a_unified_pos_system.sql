-- =============================================================================
-- Migration: 20261203_pass_v34a_unified_pos_system.sql
-- Sprint v34a — Unified Multi-Vertical Point-of-Sale (POS) System (Part 1 of 2)
--
-- Features:
--   1. Cash Register Shifts (`public.pos_register_shifts`) with at-most-1 open
--      shift per listing (`WHERE status = 'open'`) & strict owner/staff/admin RLS.
--   2. Counter POS extension columns + indexes on `public.shop_orders`,
--      `public.restaurant_orders` (widening `fulfillment_mode` to include `dine_in`),
--      and `public.print_orders`.
--   3. Atomic `SECURITY DEFINER` RPC `public.create_pos_counter_sale(...)`:
--      - Shop mode: locks `marketplace_products` rows `FOR UPDATE`, validates &
--        decrements stock atomically, writes completed counter row to `shop_orders`.
--      - Restaurant mode: validates `restaurant_menu_items` / custom items, writes
--        completed counter row with `table_or_token_label` & `dine_in`/`takeaway`
--        to `restaurant_orders`.
--      - Print mode: records print job specs & totals, writes completed counter
--        row to `print_orders`.
--      - Updates running totals on any open `pos_register_shifts` row for the
--        listing, computes exact `change_due_inr`, and appends an audit log entry.
--
-- Hosted-Supabase Safe (AGENTS.md §3.8):
--   - 100% idempotent, wrapped in BEGIN; ... COMMIT;
--   - Checks `auth.uid()` and `auth.jwt() ->> 'role'` (NEVER `current_user`)
--   - Scopes REVOKE/GRANT strictly to functions created in this migration
-- =============================================================================

BEGIN;

-- =============================================================================
-- §1. CASH REGISTER SHIFTS TABLE (`public.pos_register_shifts`)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.pos_register_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  hub_id uuid REFERENCES public.service_hubs(id) ON DELETE SET NULL,
  opened_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  closed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'closed')),
  opening_cash_inr numeric(10,2) NOT NULL DEFAULT 0
    CHECK (opening_cash_inr >= 0),
  expected_cash_inr numeric(10,2) NOT NULL DEFAULT 0,
  expected_upi_inr numeric(10,2) NOT NULL DEFAULT 0,
  expected_card_inr numeric(10,2) NOT NULL DEFAULT 0,
  actual_cash_counted_inr numeric(10,2),
  cash_variance_inr numeric(10,2),
  sales_count integer NOT NULL DEFAULT 0,
  notes text,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_register_shifts_one_open_per_listing
  ON public.pos_register_shifts (listing_id)
  WHERE status = 'open';

CREATE INDEX IF NOT EXISTS idx_pos_register_shifts_listing_opened_desc
  ON public.pos_register_shifts (listing_id, opened_at DESC);

-- =============================================================================
-- §2. POS OPERATOR ACCESS HELPER & RLS POLICIES
-- =============================================================================
CREATE OR REPLACE FUNCTION public.can_operate_pos_listing_v34a(p_listing_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := COALESCE(auth.jwt() ->> 'role', '');
  v_uid uuid := auth.uid();
BEGIN
  IF p_listing_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_jwt_role = 'service_role' THEN
    RETURN true;
  END IF;

  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_super_admin() THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.listings l
    WHERE l.id = p_listing_id
      AND l.owner_id = v_uid
  ) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.staff_delegations sd
    WHERE sd.listing_id = p_listing_id
      AND sd.staff_id = v_uid
      AND sd.status = 'active'
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

ALTER TABLE public.pos_register_shifts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pos_register_shifts_select_v34a" ON public.pos_register_shifts;
CREATE POLICY "pos_register_shifts_select_v34a"
  ON public.pos_register_shifts
  FOR SELECT
  TO authenticated
  USING (public.can_operate_pos_listing_v34a(listing_id));

DROP POLICY IF EXISTS "pos_register_shifts_insert_v34a" ON public.pos_register_shifts;
CREATE POLICY "pos_register_shifts_insert_v34a"
  ON public.pos_register_shifts
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.can_operate_pos_listing_v34a(listing_id)
    AND opened_by = auth.uid()
  );

DROP POLICY IF EXISTS "pos_register_shifts_update_v34a" ON public.pos_register_shifts;
CREATE POLICY "pos_register_shifts_update_v34a"
  ON public.pos_register_shifts
  FOR UPDATE
  TO authenticated
  USING (public.can_operate_pos_listing_v34a(listing_id))
  WITH CHECK (public.can_operate_pos_listing_v34a(listing_id));

GRANT SELECT, INSERT, UPDATE ON public.pos_register_shifts TO authenticated, service_role;

-- =============================================================================
-- §3. EXTEND EXISTING ORDER TABLES FOR COUNTER POS SALES
-- =============================================================================

-- 3A. public.shop_orders
ALTER TABLE public.shop_orders
  ADD COLUMN IF NOT EXISTS order_source text NOT NULL DEFAULT 'online',
  ADD COLUMN IF NOT EXISTS pos_receipt_code text,
  ADD COLUMN IF NOT EXISTS pos_payment_method text,
  ADD COLUMN IF NOT EXISTS pos_cash_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_digital_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_discount_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_tax_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_shift_id uuid REFERENCES public.pos_register_shifts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cashier_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS customer_name text,
  ADD COLUMN IF NOT EXISTS customer_phone text,
  ADD COLUMN IF NOT EXISTS table_or_token_label text;

CREATE INDEX IF NOT EXISTS idx_shop_orders_listing_source_created_v34a
  ON public.shop_orders (listing_id, order_source, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shop_orders_pos_shift_id_v34a
  ON public.shop_orders (pos_shift_id)
  WHERE pos_shift_id IS NOT NULL;

-- 3B. public.restaurant_orders
ALTER TABLE public.restaurant_orders
  ADD COLUMN IF NOT EXISTS order_source text NOT NULL DEFAULT 'online',
  ADD COLUMN IF NOT EXISTS pos_receipt_code text,
  ADD COLUMN IF NOT EXISTS pos_payment_method text,
  ADD COLUMN IF NOT EXISTS pos_cash_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_digital_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_discount_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_tax_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_shift_id uuid REFERENCES public.pos_register_shifts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cashier_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS customer_name text,
  ADD COLUMN IF NOT EXISTS customer_phone text,
  ADD COLUMN IF NOT EXISTS table_or_token_label text;

-- Widen restaurant_orders.fulfillment_mode CHECK cleanly to support dine_in counter sales
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.restaurant_orders'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%fulfillment_mode%'
  LOOP
    EXECUTE format('ALTER TABLE public.restaurant_orders DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  ALTER TABLE public.restaurant_orders
    ADD CONSTRAINT restaurant_orders_fulfillment_mode_v34a_check
    CHECK (fulfillment_mode IN ('dine_in', 'takeaway', 'pick_n_drop'));
END;
$$;

CREATE INDEX IF NOT EXISTS idx_restaurant_orders_listing_source_created_v34a
  ON public.restaurant_orders (listing_id, order_source, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_restaurant_orders_pos_shift_id_v34a
  ON public.restaurant_orders (pos_shift_id)
  WHERE pos_shift_id IS NOT NULL;

-- 3C. public.print_orders
ALTER TABLE public.print_orders
  ADD COLUMN IF NOT EXISTS order_source text NOT NULL DEFAULT 'online',
  ADD COLUMN IF NOT EXISTS pos_receipt_code text,
  ADD COLUMN IF NOT EXISTS pos_payment_method text,
  ADD COLUMN IF NOT EXISTS pos_cash_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_digital_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_discount_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_tax_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_shift_id uuid REFERENCES public.pos_register_shifts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cashier_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS customer_name text,
  ADD COLUMN IF NOT EXISTS customer_phone text,
  ADD COLUMN IF NOT EXISTS table_or_token_label text;

CREATE INDEX IF NOT EXISTS idx_print_orders_listing_source_created_v34a
  ON public.print_orders (listing_id, order_source, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_print_orders_pos_shift_id_v34a
  ON public.print_orders (pos_shift_id)
  WHERE pos_shift_id IS NOT NULL;

-- =============================================================================
-- §4. INTERNAL RECEIPT CODE GENERATOR
-- =============================================================================
CREATE OR REPLACE FUNCTION public._generate_pos_receipt_code_v34a()
RETURNS text
LANGUAGE sql
VOLATILE
AS $$
  SELECT 'DD-POS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
$$;

-- =============================================================================
-- §5. ATOMIC POS CHECKOUT RPC (`public.create_pos_counter_sale`)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.create_pos_counter_sale(
  p_listing_id uuid,
  p_vertical_mode text,
  p_items jsonb,
  p_payment_method text,
  p_cash_tendered_inr numeric DEFAULT 0,
  p_digital_paid_inr numeric DEFAULT 0,
  p_discount_inr numeric DEFAULT 0,
  p_tax_inr numeric DEFAULT 0,
  p_customer_name text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL,
  p_table_or_token_label text DEFAULT NULL,
  p_dining_mode text DEFAULT 'takeaway',
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := COALESCE(auth.jwt() ->> 'role', '');
  v_actor_id uuid := auth.uid();
  v_mode text := lower(trim(COALESCE(p_vertical_mode, '')));
  v_pay_method text := lower(trim(COALESCE(p_payment_method, '')));
  v_dining_mode text := lower(trim(COALESCE(p_dining_mode, 'takeaway')));
  v_listing record;
  v_hub_id uuid;
  v_customer_profile_id uuid;
  v_is_first_party_print boolean := false;
  v_payment_rail text;
  v_receipt_code text;
  v_item jsonb;
  v_idx integer;
  v_qty integer;
  v_unit_price numeric(10,2);
  v_line_total numeric(10,2);
  v_title text;
  v_sku text;
  v_prod_id uuid;
  v_menu_id uuid;
  v_prod_row record;
  v_menu_row record;
  v_req_row record;
  v_clean_items jsonb := '[]'::jsonb;
  v_subtotal_inr numeric(10,2) := 0;
  v_discount_inr numeric(10,2) := 0;
  v_tax_inr numeric(10,2) := 0;
  v_total_inr numeric(10,2) := 0;
  v_cash_tendered numeric(10,2) := ROUND(GREATEST(0, COALESCE(p_cash_tendered_inr, 0))::numeric, 2);
  v_digital_paid numeric(10,2) := ROUND(GREATEST(0, COALESCE(p_digital_paid_inr, 0))::numeric, 2);
  v_cash_net_inr numeric(10,2) := 0;
  v_digital_net_inr numeric(10,2) := 0;
  v_change_due_inr numeric(10,2) := 0;
  v_shift record;
  v_shift_id uuid := NULL;
  v_shift_json jsonb := NULL;
  v_order_id uuid;
  v_order_json jsonb;
  v_customer_name text := NULLIF(trim(COALESCE(p_customer_name, '')), '');
  v_customer_phone text := NULLIF(trim(COALESCE(p_customer_phone, '')), '');
  v_table_label text := NULLIF(trim(COALESCE(p_table_or_token_label, '')), '');
  v_notes text := NULLIF(trim(COALESCE(p_notes, '')), '');
  v_target_table text;
BEGIN
  -- 1. Authentication & Authorization
  IF v_jwt_role <> 'service_role' AND v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to complete a POS counter sale.'
      USING ERRCODE = '42501';
  END IF;

  IF p_listing_id IS NULL OR NOT public.can_operate_pos_listing_v34a(p_listing_id) THEN
    RAISE EXCEPTION 'Forbidden: You are not authorized to operate POS for this business.'
      USING ERRCODE = '42501';
  END IF;

  IF v_mode NOT IN ('shop', 'restaurant', 'print') THEN
    RAISE EXCEPTION 'Invalid vertical mode "%". Expected shop, restaurant, or print.', v_mode
      USING ERRCODE = '22023';
  END IF;

  IF v_pay_method NOT IN ('cash', 'upi', 'card', 'split') THEN
    RAISE EXCEPTION 'Invalid payment method "%". Expected cash, upi, card, or split.', v_pay_method
      USING ERRCODE = '22023';
  END IF;

  IF v_dining_mode NOT IN ('dine_in', 'takeaway') THEN
    v_dining_mode := 'takeaway';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart is empty. Add at least one item before charging.'
      USING ERRCODE = '22023';
  END IF;

  -- 2. Resolve Listing, Hub & Profile anchor
  SELECT l.id, l.title, l.owner_id, l.hub_id, l.listing_vertical
    INTO v_listing
  FROM public.listings l
  WHERE l.id = p_listing_id;

  IF v_listing.id IS NULL THEN
    RAISE EXCEPTION 'Listing not found.'
      USING ERRCODE = 'P0002';
  END IF;

  v_hub_id := v_listing.hub_id;
  IF v_hub_id IS NULL THEN
    SELECT h.id
      INTO v_hub_id
    FROM public.service_hubs h
    WHERE COALESCE(h.is_active, true) = true
    ORDER BY COALESCE(h.is_default, false) DESC, h.created_at ASC
    LIMIT 1;
  END IF;

  IF v_hub_id IS NULL THEN
    RAISE EXCEPTION 'Unable to resolve active service hub for this listing.'
      USING ERRCODE = '22023';
  END IF;

  v_customer_profile_id := COALESCE(v_actor_id, v_listing.owner_id);
  IF v_customer_profile_id IS NULL THEN
    RAISE EXCEPTION 'Unable to resolve operator profile for counter order.'
      USING ERRCODE = '22023';
  END IF;

  -- 3. Validate line items & compute authoritative subtotal
  --    For Shop mode: lock products in deterministic UUID order FOR UPDATE first
  --    to prevent deadlocks and atomically enforce & decrement stock.
  IF v_mode = 'shop' THEN
    FOR v_req_row IN
      SELECT
        (elem ->> 'product_id')::uuid AS prod_id,
        SUM(GREATEST(1, COALESCE((elem ->> 'qty')::integer, 1)))::integer AS total_qty
      FROM jsonb_array_elements(p_items) AS elem
      WHERE NULLIF(trim(COALESCE(elem ->> 'product_id', '')), '') IS NOT NULL
      GROUP BY 1
      ORDER BY 1
    LOOP
      SELECT
        mp.id,
        mp.listing_id,
        mp.title,
        mp.price,
        mp.sku,
        mp.stock_quantity,
        mp.track_inventory
      INTO v_prod_row
      FROM public.marketplace_products mp
      WHERE mp.id = v_req_row.prod_id
      FOR UPDATE;

      IF v_prod_row.id IS NULL OR v_prod_row.listing_id <> p_listing_id THEN
        RAISE EXCEPTION 'Product % does not belong to this shop.', v_req_row.prod_id
          USING ERRCODE = '22023';
      END IF;

      IF COALESCE(v_prod_row.track_inventory, true) THEN
        IF COALESCE(v_prod_row.stock_quantity, 0) < v_req_row.total_qty THEN
          RAISE EXCEPTION 'Insufficient stock for "%": only % left.',
            v_prod_row.title, COALESCE(v_prod_row.stock_quantity, 0)
            USING ERRCODE = 'P0001';
        END IF;

        UPDATE public.marketplace_products
        SET
          stock_quantity = stock_quantity - v_req_row.total_qty,
          updated_at = now()
        WHERE id = v_prod_row.id;
      END IF;
    END LOOP;
  END IF;

  -- Build normalized items_snapshot & subtotal across all 3 verticals
  FOR v_idx IN 0 .. (jsonb_array_length(p_items) - 1) LOOP
    v_item := p_items -> v_idx;
    v_qty := COALESCE((v_item ->> 'qty')::integer, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Every line item must have quantity >= 1.'
        USING ERRCODE = '22023';
    END IF;

    v_unit_price := ROUND(COALESCE((v_item ->> 'unit_price_inr')::numeric, -1), 2);
    IF v_unit_price < 0 THEN
      RAISE EXCEPTION 'Every line item must have a non-negative unit price.'
        USING ERRCODE = '22023';
    END IF;

    v_title := NULLIF(trim(COALESCE(v_item ->> 'title', '')), '');
    v_sku := NULLIF(trim(COALESCE(v_item ->> 'sku', '')), '');
    v_prod_id := NULL;
    v_menu_id := NULL;

    IF v_mode = 'shop' AND NULLIF(trim(COALESCE(v_item ->> 'product_id', '')), '') IS NOT NULL THEN
      v_prod_id := (v_item ->> 'product_id')::uuid;
      SELECT mp.title, mp.price, mp.sku
        INTO v_prod_row
      FROM public.marketplace_products mp
      WHERE mp.id = v_prod_id AND mp.listing_id = p_listing_id;

      IF v_prod_row.title IS NOT NULL THEN
        v_title := COALESCE(v_title, v_prod_row.title);
        v_sku := COALESCE(v_sku, v_prod_row.sku);
      END IF;
    ELSIF v_mode = 'restaurant' AND NULLIF(trim(COALESCE(v_item ->> 'menu_item_id', '')), '') IS NOT NULL THEN
      v_menu_id := (v_item ->> 'menu_item_id')::uuid;
      SELECT rmi.id, rmi.listing_id, rmi.name, rmi.base_price_inr
        INTO v_menu_row
      FROM public.restaurant_menu_items rmi
      WHERE rmi.id = v_menu_id;

      IF v_menu_row.id IS NULL OR v_menu_row.listing_id <> p_listing_id THEN
        RAISE EXCEPTION 'Menu item % does not belong to this restaurant.', v_menu_id
          USING ERRCODE = '22023';
      END IF;

      v_title := COALESCE(v_title, v_menu_row.name);
    END IF;

    IF v_title IS NULL THEN
      RAISE EXCEPTION 'Every line item must have a title.'
        USING ERRCODE = '22023';
    END IF;

    v_line_total := ROUND((v_qty * v_unit_price)::numeric, 2);
    v_subtotal_inr := ROUND((v_subtotal_inr + v_line_total)::numeric, 2);

    v_clean_items := v_clean_items || jsonb_build_array(
      jsonb_strip_nulls(
        jsonb_build_object(
          'product_id', v_prod_id,
          'menu_item_id', v_menu_id,
          'title', v_title,
          'sku', v_sku,
          'qty', v_qty,
          'unit_price_inr', v_unit_price,
          'line_total_inr', v_line_total,
          'is_custom', COALESCE((v_item ->> 'is_custom')::boolean, (v_prod_id IS NULL AND v_menu_id IS NULL)),
          'meta', CASE WHEN v_item ? 'meta' THEN v_item -> 'meta' ELSE NULL END
        )
      )
    );
  END LOOP;

  -- 4. Totals, Tender Validation & Change Calculation
  v_discount_inr := ROUND(LEAST(v_subtotal_inr, GREATEST(0, COALESCE(p_discount_inr, 0)))::numeric, 2);
  v_tax_inr := ROUND(GREATEST(0, COALESCE(p_tax_inr, 0))::numeric, 2);
  v_total_inr := ROUND(GREATEST(0, v_subtotal_inr - v_discount_inr + v_tax_inr)::numeric, 2);

  IF v_pay_method = 'cash' THEN
    IF v_cash_tendered < v_total_inr THEN
      RAISE EXCEPTION 'Cash tendered (₹%) is less than total due (₹%).', v_cash_tendered, v_total_inr
        USING ERRCODE = '22023';
    END IF;
    v_cash_net_inr := v_total_inr;
    v_digital_net_inr := 0;
    v_change_due_inr := ROUND((v_cash_tendered - v_total_inr)::numeric, 2);
    v_payment_rail := 'direct_counter';
  ELSIF v_pay_method = 'upi' THEN
    v_cash_tendered := 0;
    v_digital_paid := v_total_inr;
    v_cash_net_inr := 0;
    v_digital_net_inr := v_total_inr;
    v_change_due_inr := 0;
    v_payment_rail := 'direct_shop_upi';
  ELSIF v_pay_method = 'card' THEN
    v_cash_tendered := 0;
    v_digital_paid := v_total_inr;
    v_cash_net_inr := 0;
    v_digital_net_inr := v_total_inr;
    v_change_due_inr := 0;
    v_payment_rail := 'direct_counter';
  ELSE
    -- split (Cash + UPI)
    IF ROUND((v_cash_tendered + v_digital_paid)::numeric, 2) < v_total_inr THEN
      RAISE EXCEPTION 'Split tender (₹% cash + ₹% UPI) is less than total due (₹%).',
        v_cash_tendered, v_digital_paid, v_total_inr
        USING ERRCODE = '22023';
    END IF;
    v_digital_net_inr := ROUND(LEAST(v_total_inr, v_digital_paid)::numeric, 2);
    v_cash_net_inr := ROUND(GREATEST(0, v_total_inr - v_digital_net_inr)::numeric, 2);
    v_change_due_inr := ROUND(GREATEST(0, (v_cash_tendered + v_digital_paid) - v_total_inr)::numeric, 2);
    v_payment_rail := 'direct_counter';
  END IF;

  -- 5. Lock Active Open Register Shift (if one exists) & Increment Running Totals
  SELECT *
    INTO v_shift
  FROM public.pos_register_shifts s
  WHERE s.listing_id = p_listing_id
    AND s.status = 'open'
  FOR UPDATE;

  IF v_shift.id IS NOT NULL THEN
    v_shift_id := v_shift.id;
    UPDATE public.pos_register_shifts
    SET
      expected_cash_inr = ROUND((expected_cash_inr + v_cash_net_inr)::numeric, 2),
      expected_upi_inr = ROUND((expected_upi_inr + CASE WHEN v_pay_method IN ('upi', 'split') THEN v_digital_net_inr ELSE 0 END)::numeric, 2),
      expected_card_inr = ROUND((expected_card_inr + CASE WHEN v_pay_method = 'card' THEN v_digital_net_inr ELSE 0 END)::numeric, 2),
      sales_count = sales_count + 1
    WHERE id = v_shift_id
    RETURNING * INTO v_shift;

    v_shift_json := to_jsonb(v_shift);
  END IF;

  -- 6. Generate Unique Receipt Code (`DD-POS-XXXXXX`) & Insert Order Row
  v_receipt_code := public._generate_pos_receipt_code_v34a();

  IF v_mode = 'shop' THEN
    v_target_table := 'shop_orders';
    WHILE EXISTS (
      SELECT 1 FROM public.shop_orders WHERE order_code = v_receipt_code OR pos_receipt_code = v_receipt_code
    ) LOOP
      v_receipt_code := public._generate_pos_receipt_code_v34a();
    END LOOP;

    INSERT INTO public.shop_orders (
      order_code,
      hub_id,
      listing_id,
      customer_id,
      items_snapshot,
      subtotal_inr,
      packaging_fee_inr,
      delivery_fee_inr,
      total_amount_inr,
      handover_mode,
      payment_rail,
      customer_note,
      order_status,
      payment_status,
      settlement_status,
      completed_at,
      order_source,
      pos_receipt_code,
      pos_payment_method,
      pos_cash_inr,
      pos_digital_inr,
      pos_discount_inr,
      pos_tax_inr,
      pos_shift_id,
      cashier_user_id,
      customer_name,
      customer_phone,
      table_or_token_label
    )
    VALUES (
      v_receipt_code,
      v_hub_id,
      p_listing_id,
      v_customer_profile_id,
      v_clean_items,
      v_subtotal_inr,
      0,
      0,
      v_total_inr,
      'counter_pickup',
      v_payment_rail,
      v_notes,
      'completed',
      'paid_direct_confirmed',
      'not_applicable',
      now(),
      'pos_counter',
      v_receipt_code,
      v_pay_method,
      v_cash_net_inr,
      v_digital_net_inr,
      v_discount_inr,
      v_tax_inr,
      v_shift_id,
      v_actor_id,
      v_customer_name,
      v_customer_phone,
      v_table_label
    )
    RETURNING id, to_jsonb(shop_orders.*) INTO v_order_id, v_order_json;

  ELSIF v_mode = 'restaurant' THEN
    v_target_table := 'restaurant_orders';
    WHILE EXISTS (
      SELECT 1 FROM public.restaurant_orders WHERE order_code = v_receipt_code OR pos_receipt_code = v_receipt_code
    ) LOOP
      v_receipt_code := public._generate_pos_receipt_code_v34a();
    END LOOP;

    INSERT INTO public.restaurant_orders (
      order_code,
      hub_id,
      listing_id,
      customer_id,
      items_snapshot,
      subtotal_inr,
      packaging_fee_inr,
      delivery_fee_inr,
      total_amount_inr,
      fulfillment_mode,
      payment_rail,
      cooking_instructions,
      kitchen_status,
      payment_status,
      settlement_status,
      completed_at,
      order_source,
      pos_receipt_code,
      pos_payment_method,
      pos_cash_inr,
      pos_digital_inr,
      pos_discount_inr,
      pos_tax_inr,
      pos_shift_id,
      cashier_user_id,
      customer_name,
      customer_phone,
      table_or_token_label
    )
    VALUES (
      v_receipt_code,
      v_hub_id,
      p_listing_id,
      v_customer_profile_id,
      v_clean_items,
      v_subtotal_inr,
      0,
      0,
      v_total_inr,
      v_dining_mode,
      v_payment_rail,
      v_notes,
      'completed',
      'paid_direct_confirmed',
      'not_applicable',
      now(),
      'pos_counter',
      v_receipt_code,
      v_pay_method,
      v_cash_net_inr,
      v_digital_net_inr,
      v_discount_inr,
      v_tax_inr,
      v_shift_id,
      v_actor_id,
      v_customer_name,
      v_customer_phone,
      v_table_label
    )
    RETURNING id, to_jsonb(restaurant_orders.*) INTO v_order_id, v_order_json;

  ELSE
    -- print mode
    v_target_table := 'print_orders';
    WHILE EXISTS (
      SELECT 1 FROM public.print_orders WHERE order_code = v_receipt_code OR pos_receipt_code = v_receipt_code
    ) LOOP
      v_receipt_code := public._generate_pos_receipt_code_v34a();
    END LOOP;

    SELECT COALESCE(lpp.is_first_party_printswift, false)
      INTO v_is_first_party_print
    FROM public.listing_print_profiles lpp
    WHERE lpp.listing_id = p_listing_id;

    INSERT INTO public.print_orders (
      order_code,
      hub_id,
      listing_id,
      customer_id,
      is_first_party_order,
      job_mode,
      service_category_slug,
      customer_instructions,
      quote_snapshot,
      quoted_amount_inr,
      platform_fee_inr,
      payment_rail,
      handover_mode,
      quote_status,
      payment_status,
      fulfillment_status,
      settlement_status,
      purge_status,
      collected_at,
      order_source,
      pos_receipt_code,
      pos_payment_method,
      pos_cash_inr,
      pos_digital_inr,
      pos_discount_inr,
      pos_tax_inr,
      pos_shift_id,
      cashier_user_id,
      customer_name,
      customer_phone,
      table_or_token_label
    )
    VALUES (
      v_receipt_code,
      v_hub_id,
      p_listing_id,
      v_customer_profile_id,
      COALESCE(v_is_first_party_print, false),
      'instant_print',
      'pos_counter_print',
      v_notes,
      jsonb_build_object(
        'source', 'pos_counter',
        'items', v_clean_items,
        'subtotal_inr', v_subtotal_inr,
        'discount_inr', v_discount_inr,
        'tax_inr', v_tax_inr,
        'total_inr', v_total_inr
      ),
      v_total_inr,
      0,
      v_payment_rail,
      'walk_in_pickup',
      'accepted',
      'paid_direct_confirmed',
      'collected',
      'not_applicable',
      'purged',
      now(),
      'pos_counter',
      v_receipt_code,
      v_pay_method,
      v_cash_net_inr,
      v_digital_net_inr,
      v_discount_inr,
      v_tax_inr,
      v_shift_id,
      v_actor_id,
      v_customer_name,
      v_customer_phone,
      v_table_label
    )
    RETURNING id, to_jsonb(print_orders.*) INTO v_order_id, v_order_json;
  END IF;

  -- 7. Append Immutable Governance Audit Log Entry (if write_audit_log exists)
  IF to_regprocedure('public.write_audit_log(uuid,text,text,text,text,jsonb)') IS NOT NULL THEN
    BEGIN
      PERFORM public.write_audit_log(
        v_actor_id,
        NULL,
        'pos_counter_sale_completed',
        v_target_table,
        v_order_id::text,
        jsonb_build_object(
          'workspace', 'pos',
          'target_name', v_listing.title,
          'details', format('POS %s sale %s (₹%s via %s)', v_mode, v_receipt_code, v_total_inr, v_pay_method),
          'receipt_code', v_receipt_code,
          'listing_id', p_listing_id,
          'vertical_mode', v_mode,
          'payment_method', v_pay_method,
          'total_inr', v_total_inr,
          'shift_id', v_shift_id,
          'items_count', jsonb_array_length(v_clean_items)
        )
      );
    EXCEPTION WHEN OTHERS THEN
      -- Do not abort a committed counter sale if optional audit helper raises
      NULL;
    END;
  END IF;

  -- 8. Return Structured Receipt Payload
  RETURN jsonb_build_object(
    'ok', true,
    'receipt_code', v_receipt_code,
    'order_id', v_order_id,
    'vertical_mode', v_mode,
    'subtotal_inr', v_subtotal_inr,
    'discount_inr', v_discount_inr,
    'tax_inr', v_tax_inr,
    'total_inr', v_total_inr,
    'cash_tendered_inr', v_cash_tendered,
    'digital_paid_inr', v_digital_paid,
    'cash_net_inr', v_cash_net_inr,
    'digital_net_inr', v_digital_net_inr,
    'change_due_inr', v_change_due_inr,
    'payment_method', v_pay_method,
    'customer_name', v_customer_name,
    'customer_phone', v_customer_phone,
    'table_or_token_label', v_table_label,
    'dining_mode', CASE WHEN v_mode = 'restaurant' THEN v_dining_mode ELSE NULL END,
    'items', v_clean_items,
    'order', v_order_json,
    'shift', v_shift_json
  );
END;
$$;

-- =============================================================================
-- §6. FUNCTION GRANTS (SCOPED STRICTLY TO FUNCTIONS CREATED IN THIS MIGRATION)
-- =============================================================================
REVOKE ALL ON FUNCTION public.can_operate_pos_listing_v34a(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_operate_pos_listing_v34a(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public._generate_pos_receipt_code_v34a() FROM PUBLIC;
REVOKE ALL ON FUNCTION public._generate_pos_receipt_code_v34a() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public._generate_pos_receipt_code_v34a() TO service_role;

REVOKE ALL ON FUNCTION public.create_pos_counter_sale(
  uuid, text, jsonb, text, numeric, numeric, numeric, numeric, text, text, text, text, text
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_pos_counter_sale(
  uuid, text, jsonb, text, numeric, numeric, numeric, numeric, text, text, text, text, text
) FROM anon;
GRANT EXECUTE ON FUNCTION public.create_pos_counter_sale(
  uuid, text, jsonb, text, numeric, numeric, numeric, numeric, text, text, text, text, text
) TO authenticated, service_role;

COMMIT;
