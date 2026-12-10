import { NextRequest, NextResponse } from 'next/server';
import {
  adjustTrackedShopStock,
  authenticateCommerceRequest,
  CommerceApiError,
  stripOperatorSecrets,
} from '@/lib/commerce/server-helpers';
import { isUuid } from '@/lib/payments/types';

/**
 * v40-Q2 (C8-01): customer self-cancel for Shop and Food orders.
 *
 * Only the order's own customer may cancel, and only while no money has
 * changed hands (payment_status = 'unpaid') and the store has not started
 * fulfilment. Paid orders must go through the store or DD oodle Treasury
 * (super-admin refund), so money never moves without a human check.
 */

const SHOP_CANCELLABLE = ['pending_payment', 'confirmed'];
const FOOD_CANCELLABLE = ['pending_payment', 'new_order'];

export async function POST(req: NextRequest) {
  try {
    const actor = await authenticateCommerceRequest(req);
    if (!actor) {
      return NextResponse.json(
        { error: 'Sign in to cancel an order.' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => null)) as {
      kind?: unknown;
      orderId?: unknown;
      reason?: unknown;
    } | null;
    const kind = String(body?.kind ?? '').trim();
    const orderId = String(body?.orderId ?? '').trim();
    const reason = String(body?.reason ?? '').trim();

    if (kind !== 'shop' && kind !== 'food') {
      return NextResponse.json({ error: 'kind must be shop or food.' }, { status: 400 });
    }
    if (!isUuid(orderId)) {
      return NextResponse.json({ error: 'Valid order id is required.' }, { status: 400 });
    }
    if (reason.length < 5) {
      return NextResponse.json(
        { error: 'Please give a cancellation reason (at least 5 characters).' },
        { status: 400 }
      );
    }

    const table = kind === 'shop' ? 'shop_orders' : 'restaurant_orders';
    const statusCol = kind === 'shop' ? 'order_status' : 'kitchen_status';
    const cancellable = kind === 'shop' ? SHOP_CANCELLABLE : FOOD_CANCELLABLE;

    const { data: orderRow, error: orderErr } = await actor.supabaseAdmin
      .from(table)
      .select('*')
      .eq('id', orderId)
      .maybeSingle();
    if (orderErr || !orderRow) {
      return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    }
    if (String(orderRow.customer_id || '') !== actor.userId) {
      return NextResponse.json(
        { error: 'You can only cancel your own orders.' },
        { status: 403 }
      );
    }
    if (String(orderRow.payment_status || '') !== 'unpaid') {
      return NextResponse.json(
        {
          error:
            'This order is already paid or under payment review. Ask the store to cancel it; DD oodle Treasury issues the refund.',
          code: 'ORDER_PAID_USE_REFUND',
        },
        { status: 409 }
      );
    }
    const current = String(orderRow[statusCol] || '');
    if (!cancellable.includes(current)) {
      return NextResponse.json(
        {
          error: 'The store has already started this order, so it can no longer be cancelled here.',
          code: 'ORDER_NOT_CANCELLABLE',
        },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, unknown> = {
      [statusCol]: 'cancelled',
      updated_at: nowIso,
    };
    if (String(orderRow.settlement_status) === 'locked') {
      updatePayload.settlement_status = 'reversed';
    }

    // Compare-and-set on the status we validated, so a concurrent store
    // action (e.g. Start Packing) wins cleanly.
    const { data: updatedRows, error: updateErr } = await actor.supabaseAdmin
      .from(table)
      .update(updatePayload)
      .eq('id', orderId)
      .eq(statusCol, current)
      .eq('payment_status', 'unpaid')
      .select('*');
    if (updateErr) {
      return NextResponse.json(
        { error: updateErr.message || 'Failed to cancel order.' },
        { status: 500 }
      );
    }
    const updated = Array.isArray(updatedRows) ? updatedRows[0] : null;
    if (!updated) {
      return NextResponse.json(
        { error: 'The order changed while cancelling. Refresh and try again.' },
        { status: 409 }
      );
    }

    const settlementKey = kind === 'shop' ? 'shop_order_id' : 'restaurant_order_id';
    await actor.supabaseAdmin
      .from('merchant_settlements')
      .update({ status: 'reversed', updated_at: nowIso })
      .eq(settlementKey, orderId)
      .in('status', ['locked', 'eligible']);

    if (kind === 'shop') {
      const snapshot = Array.isArray(orderRow.items_snapshot)
        ? (orderRow.items_snapshot as Array<{ product_id: string; qty: number }>)
        : [];
      await adjustTrackedShopStock(actor.supabaseAdmin, snapshot, 1);
    }

    await actor.supabaseAdmin.from('audit_logs').insert({
      timestamp: nowIso,
      actor_id: actor.userId,
      actor_name: actor.profile.full_name || 'Customer',
      actor_role: actor.actualRole || 'customer',
      workspace: 'activity',
      action: 'customer_cancel_order',
      target_id: String(orderId),
      target_name: String(orderRow.order_code || orderId),
      details: `Customer cancelled unpaid ${kind} order: ${reason}`,
      target_table: table,
      metadata: { kind, previous_status: current, reason, listing_id: orderRow.listing_id ?? null },
    });

    return NextResponse.json({ ok: true, order: stripOperatorSecrets(updated) });
  } catch (err) {
    if (err instanceof CommerceApiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unexpected error while cancelling.' },
      { status: 500 }
    );
  }
}
