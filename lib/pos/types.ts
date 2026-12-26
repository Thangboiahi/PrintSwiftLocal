// =============================================================================
// Sprint v34a — Unified Multi-Vertical Point-of-Sale (POS) Types & Helpers
// =============================================================================

export type PosVerticalMode = 'shop' | 'restaurant' | 'print';
export type PosPaymentMethod = 'cash' | 'upi' | 'card' | 'split';
export type PosDiningMode = 'dine_in' | 'takeaway';

export interface PosListingSummary {
  id: string;
  title: string;
  locality: string;
  hub_id: string | null;
  listing_vertical: string;
  phone: string | null;
  upi_id: string | null;
  upi_name: string | null;
  upi_verified: boolean;
  print_rate_card: PosPrintRateCard | null;
  access_role: 'owner' | 'staff' | 'admin';
  owner_id?: string | null;
  is_booking_counter?: boolean;
}

export interface PosPrintRateCard {
  bw_a4_single_inr: number;
  bw_a4_duplex_inr: number;
  color_a4_single_inr: number;
  color_a4_duplex_inr: number;
  bw_a3_single_inr: number;
  color_a3_single_inr: number;
  photo_print_inr: number;
  spiral_binding_inr: number;
  lamination_per_sheet_inr: number;
  min_order_inr: number;
}

export const DEFAULT_POS_PRINT_RATE_CARD: PosPrintRateCard = {
  bw_a4_single_inr: 3,
  bw_a4_duplex_inr: 5,
  color_a4_single_inr: 15,
  color_a4_duplex_inr: 25,
  bw_a3_single_inr: 10,
  color_a3_single_inr: 35,
  photo_print_inr: 40,
  spiral_binding_inr: 40,
  lamination_per_sheet_inr: 25,
  min_order_inr: 0,
};

export interface PosProductItem {
  id: string;
  listing_id: string;
  title: string;
  category: string;
  price: number;
  unit: string;
  sku: string | null;
  thumbnail_url: string | null;
  is_published: boolean;
  is_active: boolean;
  track_inventory: boolean;
  stock_quantity: number;
  in_stock: boolean;
}

export interface PosMenuItem {
  id: string;
  listing_id: string;
  category_name: string;
  name: string;
  description: string | null;
  diet_type: 'veg' | 'non_veg' | 'egg';
  base_price_inr: number;
  in_stock: boolean;
  is_bestseller: boolean;
  image_url: string | null;
  sort_order: number;
}

export interface PosRegisterShift {
  id: string;
  listing_id: string;
  hub_id: string | null;
  opened_by: string;
  closed_by: string | null;
  status: 'open' | 'closed';
  opening_cash_inr: number;
  expected_cash_inr: number;
  expected_upi_inr: number;
  expected_card_inr: number;
  actual_cash_counted_inr: number | null;
  cash_variance_inr: number | null;
  sales_count: number;
  notes: string | null;
  opened_at: string;
  closed_at: string | null;
}

export interface PosPrintJobMeta {
  pages: number;
  copies: number;
  color_mode: 'bw' | 'color';
  sides: 'single' | 'double';
  paper_size: 'A4' | 'A3' | 'Photo';
  binding: boolean;
  lamination: boolean;
  document_label?: string;
}

export interface PosCartLine {
  lineKey: string;
  product_id?: string | null;
  menu_item_id?: string | null;
  title: string;
  subtitle?: string | null;
  sku?: string | null;
  qty: number;
  unit_price_inr: number;
  maxStock?: number | null;
  is_custom?: boolean;
  meta?: PosPrintJobMeta | Record<string, unknown> | null;
}

export interface PosCompletedSalePayload {
  ok: boolean;
  receipt_code: string;
  order_id: string;
  vertical_mode: PosVerticalMode;
  listing_id: string;
  listing_title: string;
  listing_locality?: string;
  listing_phone?: string | null;
  subtotal_inr: number;
  discount_inr: number;
  tax_inr: number;
  total_inr: number;
  cash_tendered_inr: number;
  digital_paid_inr: number;
  cash_net_inr: number;
  digital_net_inr: number;
  change_due_inr: number;
  payment_method: PosPaymentMethod;
  customer_name: string | null;
  customer_phone: string | null;
  table_or_token_label: string | null;
  dining_mode: PosDiningMode | null;
  items: Array<{
    product_id?: string;
    menu_item_id?: string;
    title: string;
    sku?: string;
    qty: number;
    unit_price_inr: number;
    line_total_inr: number;
    is_custom?: boolean;
    meta?: Record<string, unknown>;
  }>;
  shift: PosRegisterShift | null;
  cashier_name?: string | null;
  notes?: string | null;
  created_at: string;
}

export function normalizePrintRateCard(
  raw: Record<string, unknown> | null | undefined
): PosPrintRateCard {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_POS_PRINT_RATE_CARD };
  }
  const pick = (keys: string[], fallback: number): number => {
    for (const k of keys) {
      const val = Number(raw[k]);
      if (Number.isFinite(val) && val >= 0) return val;
    }
    return fallback;
  };
  return {
    bw_a4_single_inr: pick(
      ['bw_a4_single_inr', 'bw_a4_per_page', 'bw_single_inr'],
      DEFAULT_POS_PRINT_RATE_CARD.bw_a4_single_inr
    ),
    bw_a4_duplex_inr: pick(
      ['bw_a4_duplex_inr', 'bw_a4_double_inr', 'bw_duplex_inr'],
      DEFAULT_POS_PRINT_RATE_CARD.bw_a4_duplex_inr
    ),
    color_a4_single_inr: pick(
      ['color_a4_single_inr', 'color_a4_per_page', 'color_single_inr'],
      DEFAULT_POS_PRINT_RATE_CARD.color_a4_single_inr
    ),
    color_a4_duplex_inr: pick(
      ['color_a4_duplex_inr', 'color_a4_double_inr', 'color_duplex_inr'],
      DEFAULT_POS_PRINT_RATE_CARD.color_a4_duplex_inr
    ),
    bw_a3_single_inr: pick(
      ['bw_a3_single_inr', 'bw_a3_per_page'],
      DEFAULT_POS_PRINT_RATE_CARD.bw_a3_single_inr
    ),
    color_a3_single_inr: pick(
      ['color_a3_single_inr', 'color_a3_per_page'],
      DEFAULT_POS_PRINT_RATE_CARD.color_a3_single_inr
    ),
    photo_print_inr: pick(
      ['photo_print_inr', 'photo_4x6_inr', 'photo_glossy_inr'],
      DEFAULT_POS_PRINT_RATE_CARD.photo_print_inr
    ),
    spiral_binding_inr: pick(
      ['spiral_binding_inr', 'binding_inr'],
      DEFAULT_POS_PRINT_RATE_CARD.spiral_binding_inr
    ),
    lamination_per_sheet_inr: pick(
      ['lamination_per_sheet_inr', 'lamination_inr', 'lamination_a4_inr'],
      DEFAULT_POS_PRINT_RATE_CARD.lamination_per_sheet_inr
    ),
    min_order_inr: pick(
      ['min_order_inr', 'minimum_order_inr'],
      DEFAULT_POS_PRINT_RATE_CARD.min_order_inr
    ),
  };
}

export function calculatePosPrintJobTotal(
  spec: PosPrintJobMeta,
  rateCard: PosPrintRateCard
): { unitPerCopyInr: number; totalInr: number; summaryLabel: string } {
  const pages = Math.max(1, Math.floor(spec.pages || 1));
  const copies = Math.max(1, Math.floor(spec.copies || 1));

  let perPageRate = rateCard.bw_a4_single_inr;
  if (spec.paper_size === 'Photo') {
    perPageRate = rateCard.photo_print_inr;
  } else if (spec.paper_size === 'A3') {
    perPageRate =
      spec.color_mode === 'color'
        ? rateCard.color_a3_single_inr
        : rateCard.bw_a3_single_inr;
  } else {
    // A4
    if (spec.color_mode === 'color') {
      perPageRate =
        spec.sides === 'double'
          ? rateCard.color_a4_duplex_inr / 2
          : rateCard.color_a4_single_inr;
    } else {
      perPageRate =
        spec.sides === 'double'
          ? rateCard.bw_a4_duplex_inr / 2
          : rateCard.bw_a4_single_inr;
    }
  }

  const sheetsPerCopy =
    spec.sides === 'double' && spec.paper_size !== 'Photo'
      ? Math.ceil(pages / 2)
      : pages;

  const printCostPerCopy = Math.round(pages * perPageRate * 100) / 100;
  const bindingCostPerCopy = spec.binding ? rateCard.spiral_binding_inr : 0;
  const laminationCostPerCopy = spec.lamination
    ? sheetsPerCopy * rateCard.lamination_per_sheet_inr
    : 0;

  const unitPerCopyInr =
    Math.round((printCostPerCopy + bindingCostPerCopy + laminationCostPerCopy) * 100) /
    100;
  const totalInr = Math.max(
    rateCard.min_order_inr || 0,
    Math.round(unitPerCopyInr * copies * 100) / 100
  );

  const parts: string[] = [
    `${pages}p × ${copies} ${copies === 1 ? 'copy' : 'copies'}`,
    spec.paper_size,
    spec.color_mode === 'color' ? 'Color' : 'B&W',
  ];
  if (spec.paper_size !== 'Photo') {
    parts.push(spec.sides === 'double' ? 'Duplex' : 'Single');
  }
  if (spec.binding) parts.push('Spiral Bind');
  if (spec.lamination) parts.push('Laminated');

  return {
    unitPerCopyInr,
    totalInr,
    summaryLabel: parts.join(' · '),
  };
}

export function inferDefaultPosVertical(
  listingVertical: string | null | undefined
): PosVerticalMode {
  const v = (listingVertical || '').toLowerCase();
  if (v === 'restaurant_food') return 'restaurant';
  if (v === 'print_digital') return 'print';
  return 'shop';
}

export function formatPosInr(amount: number | null | undefined): string {
  const n = Number(amount || 0);
  if (!Number.isFinite(n)) return '₹0';
  const rounded = Math.round(n * 100) / 100;
  const isWhole = Math.abs(rounded - Math.round(rounded)) < 0.005;
  return `₹${rounded.toLocaleString('en-IN', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function buildPosUpiDeepLink(params: {
  upiId: string;
  payeeName: string;
  amountInr: number;
  note?: string;
}): string {
  const cleanId = params.upiId.trim();
  const cleanName = params.payeeName.trim() || 'DD oodle Merchant';
  const amountStr = Math.max(0, params.amountInr).toFixed(2);
  const noteStr = (params.note || 'POS Counter Payment').trim();
  return `upi://pay?pa=${encodeURIComponent(cleanId)}&pn=${encodeURIComponent(
    cleanName
  )}&am=${encodeURIComponent(amountStr)}&cu=INR&tn=${encodeURIComponent(noteStr)}`;
}

// =============================================================================
// Sprint v34b — Receipt Formatting, WhatsApp Share & Order-Row Normalizers
// =============================================================================

export function normalizePosPaymentMethod(
  raw: string | null | undefined
): PosPaymentMethod {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'upi' || clean === 'upi_qr' || clean === 'direct_shop_upi') {
    return 'upi';
  }
  if (clean === 'card') return 'card';
  if (clean === 'split') return 'split';
  return 'cash';
}

export function formatPosPaymentMethodLabel(
  method: string | null | undefined
): string {
  switch (normalizePosPaymentMethod(method)) {
    case 'upi':
      return 'UPI QR';
    case 'card':
      return 'Card';
    case 'split':
      return 'Split (Cash + UPI)';
    default:
      return 'Cash';
  }
}

export function formatPosVerticalLabel(mode: PosVerticalMode): string {
  if (mode === 'restaurant') return 'Restaurant & Café';
  if (mode === 'print') return 'Print Desk';
  return 'Retail Shop';
}

/**
 * Formats an optional phone number into WhatsApp `91XXXXXXXXXX` digits-only format.
 * Returns empty string if no valid digits are present so WhatsApp opens contact picker.
 */
export function formatWhatsAppPhoneDigits(phone: string | null | undefined): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return '';
}

function receiptOrigin(): string {
  return typeof window !== 'undefined' ? window.location.origin : 'https://ddoodle.in';
}

export function buildPosReceiptText(sale: PosCompletedSalePayload): string {
  const dt = new Date(sale.created_at);
  const formattedTime = Number.isNaN(dt.getTime())
    ? sale.created_at
    : dt.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

  const lines: string[] = [
    `*${sale.listing_title}*`,
    ...(sale.listing_locality ? [sale.listing_locality] : []),
    ...(sale.listing_phone ? [`Ph: ${sale.listing_phone}`] : []),
    '------------------------',
    `Receipt: *${sale.receipt_code}*`,
    `Date: ${formattedTime}`,
    ...(sale.cashier_name ? [`Cashier: ${sale.cashier_name}`] : []),
    ...(sale.table_or_token_label
      ? [
          `${sale.dining_mode === 'dine_in' ? 'Dine-In · Table' : 'Token'}: ${sale.table_or_token_label}`,
        ]
      : []),
    ...(sale.customer_name ? [`Customer: ${sale.customer_name}`] : []),
    '------------------------',
    ...sale.items.map(
      (item) =>
        `${item.qty}× ${item.title} @ ${formatPosInr(item.unit_price_inr)} = *${formatPosInr(item.line_total_inr)}*`
    ),
    '------------------------',
    `Subtotal: ${formatPosInr(sale.subtotal_inr)}`,
    ...(sale.discount_inr > 0
      ? [`Discount: -${formatPosInr(sale.discount_inr)}`]
      : []),
    ...(sale.tax_inr > 0 ? [`GST/Tax: +${formatPosInr(sale.tax_inr)}`] : []),
    `*GRAND TOTAL: ${formatPosInr(sale.total_inr)}*`,
    `Paid via: ${formatPosPaymentMethodLabel(sale.payment_method)}`,
    ...(sale.payment_method === 'split'
      ? [
          `  Cash: ${formatPosInr(sale.cash_net_inr)} · UPI: ${formatPosInr(sale.digital_net_inr)}`,
        ]
      : []),
    ...(sale.change_due_inr > 0
      ? [
          `Cash Tendered: ${formatPosInr(sale.cash_tendered_inr)} · Change: ${formatPosInr(sale.change_due_inr)}`,
        ]
      : []),
    '------------------------',
    `Follow & review us: ${receiptOrigin()}/q/l/${encodeURIComponent(sale.listing_id)}?t=review&rc=${encodeURIComponent(sale.receipt_code)}`,
    `Receipt lookup: ${receiptOrigin()}/q/r/${encodeURIComponent(sale.listing_id)}?rc=${encodeURIComponent(sale.receipt_code)}`,
    'Thank you for visiting! — Powered by DD oodle',
  ];

  return lines.join('\n');
}

export function buildWhatsAppReceiptUrl(sale: PosCompletedSalePayload): string {
  const digits = formatWhatsAppPhoneDigits(sale.customer_phone);
  const encodedText = encodeURIComponent(buildPosReceiptText(sale));
  return digits
    ? `https://wa.me/${digits}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
}

export interface PosOrderRowSourceMeta {
  listingTitle: string;
  listingLocality?: string;
  listingPhone?: string | null;
  cashierName?: string | null;
}

/**
 * Converts a raw row from `shop_orders`, `restaurant_orders`, or `print_orders`
 * into a unified `PosCompletedSalePayload` for viewing/reprinting in `PosReceiptModal`.
 */
export function buildPosReceiptFromOrderRow(
  verticalMode: PosVerticalMode,
  row: Record<string, unknown>,
  meta: PosOrderRowSourceMeta
): PosCompletedSalePayload {
  const rawItems: Array<Record<string, unknown>> =
    verticalMode === 'print'
      ? Array.isArray((row.quote_snapshot as Record<string, unknown> | null)?.items)
        ? ((row.quote_snapshot as Record<string, unknown>).items as Array<
            Record<string, unknown>
          >)
        : []
      : Array.isArray(row.items_snapshot)
        ? (row.items_snapshot as Array<Record<string, unknown>>)
        : [];

  const items: PosCompletedSalePayload['items'] = rawItems.map((it) => {
    const qty = Math.max(1, Number(it.qty || 1));
    const unitPrice = Number(it.unit_price_inr ?? it.price ?? 0);
    const lineTotal = Number(
      it.line_total_inr ?? Math.round(qty * unitPrice * 100) / 100
    );
    const title = String(it.title || it.name || 'Counter Item');
    return {
      product_id: it.product_id ? String(it.product_id) : undefined,
      menu_item_id: it.menu_item_id ? String(it.menu_item_id) : undefined,
      title,
      sku: it.sku ? String(it.sku) : undefined,
      qty,
      unit_price_inr: unitPrice,
      line_total_inr: lineTotal,
      is_custom: Boolean(it.is_custom),
      meta:
        it.meta && typeof it.meta === 'object'
          ? (it.meta as Record<string, unknown>)
          : undefined,
    };
  });

  const quoteSnap =
    verticalMode === 'print' &&
    row.quote_snapshot &&
    typeof row.quote_snapshot === 'object'
      ? (row.quote_snapshot as Record<string, unknown>)
      : null;

  const totalInr = Number(
    verticalMode === 'print'
      ? row.quoted_amount_inr ?? quoteSnap?.total_inr ?? 0
      : row.total_amount_inr ?? 0
  );
  const discountInr = Number(row.pos_discount_inr ?? quoteSnap?.discount_inr ?? 0);
  const taxInr = Number(row.pos_tax_inr ?? quoteSnap?.tax_inr ?? 0);
  const computedItemsSubtotal =
    Math.round(items.reduce((sum, i) => sum + i.line_total_inr, 0) * 100) / 100;
  const subtotalInr = Number(
    verticalMode === 'print'
      ? quoteSnap?.subtotal_inr ?? (computedItemsSubtotal || totalInr)
      : row.subtotal_inr ?? (computedItemsSubtotal || totalInr)
  );

  if (items.length === 0) {
    items.push({
      title:
        verticalMode === 'print'
          ? String(row.service_category_slug || 'Walk-In Print Job').replace(
              /_/g,
              ' '
            )
          : 'Counter Sale',
      qty: 1,
      unit_price_inr: subtotalInr || totalInr,
      line_total_inr: subtotalInr || totalInr,
      is_custom: true,
    });
  }

  const paymentMethod = normalizePosPaymentMethod(
    (row.pos_payment_method as string | null) ||
      (row.payment_rail as string | null)
  );
  const cashNet = Number(row.pos_cash_inr ?? (paymentMethod === 'cash' ? totalInr : 0));
  const digitalNet = Number(
    row.pos_digital_inr ??
      (paymentMethod === 'upi' || paymentMethod === 'card' ? totalInr : 0)
  );

  const fulfillment = String(row.fulfillment_mode || '');
  const diningMode: PosDiningMode | null =
    verticalMode === 'restaurant'
      ? fulfillment === 'dine_in'
        ? 'dine_in'
        : 'takeaway'
      : null;

  const noteField =
    verticalMode === 'restaurant'
      ? row.cooking_instructions
      : verticalMode === 'print'
        ? row.customer_instructions
        : row.customer_note;

  return {
    ok: true,
    receipt_code: String(row.pos_receipt_code || row.order_code || 'DD-POS'),
    order_id: String(row.id || ''),
    vertical_mode: verticalMode,
    listing_id: String(row.listing_id || ''),
    listing_title: meta.listingTitle,
    listing_locality: meta.listingLocality,
    listing_phone: meta.listingPhone ?? null,
    subtotal_inr: subtotalInr,
    discount_inr: discountInr,
    tax_inr: taxInr,
    total_inr: totalInr,
    cash_tendered_inr: cashNet,
    digital_paid_inr: digitalNet,
    cash_net_inr: cashNet,
    digital_net_inr: digitalNet,
    change_due_inr: 0,
    payment_method: paymentMethod,
    customer_name: row.customer_name ? String(row.customer_name) : null,
    customer_phone: row.customer_phone ? String(row.customer_phone) : null,
    table_or_token_label: row.table_or_token_label
      ? String(row.table_or_token_label)
      : null,
    dining_mode: diningMode,
    items,
    shift: null,
    cashier_name: meta.cashierName ?? null,
    notes: noteField ? String(noteField) : null,
    created_at: String(row.created_at || new Date().toISOString()),
  };
}

