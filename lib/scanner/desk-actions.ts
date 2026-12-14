'use client';

/**
 * Desk verification for scanned passes (v40-S1). Maps a parsed scan intent to the
 * matching SECURITY DEFINER RPC and returns a banner the scanner can show.
 * The server decides everything (operator rights, OTP hash, replay, balance);
 * this file only translates the response into words.
 */

import { supabase } from '@/lib/supabase/client';
import type { ScanIntent } from '@/lib/scanner/parse-scan-payload';
import type { ScanTone } from '@/lib/scanner/feedback';

export interface DeskFeedback {
  tone: ScanTone;
  title: string;
  detail?: string;
  keepOpen?: boolean;
  data?: Record<string, unknown>;
}

type Rpc = Record<string, unknown> & { ok?: boolean; code?: string; error?: string };

const inr = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '';
};

function errorFeedback(res: Rpc, fallback: string): DeskFeedback {
  const code = String(res.code || '');
  // v40-SIM1: a replayed pass is a refusal (red); balance / missing code are actionable (amber).
  const tone: ScanTone = code === 'balance_due' || code === 'otp_required' ? 'warning' : 'error';
  return { tone, title: String(res.error || fallback), detail: code ? `Code: ${code}` : undefined, data: res };
}

async function call(fn: string, args: Record<string, unknown>): Promise<Rpc> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, code: error.code || 'rpc_error', error: error.message };
  return (data ?? {}) as Rpc;
}

export interface DeskOptions {
  collectBalance?: boolean;
  /** When set, passes for other listings are refused client-side as a hint (server re-checks anyway). */
  otpOverride?: string | null;
}

/** v40-SIM1: vehicle seat / charter passes (VBK-…) board through verify_vehicle_checkin_qr. */
export async function verifyVehiclePass(code: string, otp: string | null, opts: DeskOptions = {}): Promise<DeskFeedback> {
  const res = await call('verify_vehicle_checkin_qr', {
    p_booking_code: code,
    p_otp: opts.otpOverride ?? otp,
    p_collect_balance: !!opts.collectBalance,
  });
  const seats = Array.isArray(res.seat_labels) && res.seat_labels.length ? ` · Seats ${(res.seat_labels as string[]).join(', ')}` : '';
  if (!res.ok) {
    if (res.code === 'balance_due') {
      return {
        tone: 'warning',
        title: `Collect ${inr(res.balance_due_inr)} balance at boarding`,
        detail: `${res.guest_name ?? 'Passenger'}${seats}`,
        keepOpen: true,
        data: res,
      };
    }
    return errorFeedback(res, 'Boarding refused');
  }
  const due = Number(res.balance_due_inr ?? 0);
  return {
    tone: 'success',
    title: due > 0 ? `Checked in · ${inr(due)} collected` : 'Valid · Paid',
    detail: `${res.guest_name ?? 'Passenger'}${seats} · ${code}`,
    data: res,
  };
}

/** v40-SIM2: restaurant table passes (DDT-…) seat the party; no code, operator-only. */
export async function verifyTablePass(code: string): Promise<DeskFeedback> {
  const res = await call('verify_table_reservation_qr', { p_reservation_code: code });
  const party = `${res.guest_name ?? 'Guest'} · party of ${res.party_size ?? '?'}`;
  if (!res.ok) {
    if (res.code === 'already_checked_in') return { tone: 'error', title: 'Already checked in', detail: party, data: res };
    return errorFeedback(res, 'Seating refused');
  }
  return { tone: 'success', title: 'Seated · reservation valid', detail: `${party} · ${code}`, data: res };
}

export async function verifyBookingPass(code: string, otp: string | null, opts: DeskOptions = {}): Promise<DeskFeedback> {
  if (/^VBK-/i.test(code)) return verifyVehiclePass(code, otp, opts);
  if (/^DDT-/i.test(code)) return verifyTablePass(code);
  const res = await call('verify_booking_checkin_qr', {
    p_booking_code: code,
    p_otp: opts.otpOverride ?? otp,
    p_collect_balance: !!opts.collectBalance,
  });
  if (!res.ok) {
    if (res.code === 'balance_due') {
      return {
        tone: 'warning',
        title: `Collect ${inr(res.balance_due_inr)} balance at check-in`,
        detail: `${res.guest_name ?? 'Guest'} · ${code}`,
        keepOpen: true,
        data: res,
      };
    }
    return errorFeedback(res, 'Check-in refused');
  }
  if (res.replay) {
    return { tone: 'error', title: 'Already checked in', detail: `${res.guest_name ?? 'Guest'} · ${code}`, data: res };
  }
  const due = Number(res.balance_due_inr ?? 0);
  return {
    tone: 'success',
    title: due > 0 ? `Checked in · ${inr(due)} collected` : 'Valid · Paid',
    detail: `${res.guest_name ?? 'Guest'} · ${code}`,
    data: res,
  };
}

export async function verifyEventTicket(code: string, otp: string | null, opts: DeskOptions = {}): Promise<DeskFeedback> {
  const res = await call('verify_event_ticket_gate_qr', { p_booking_code: code, p_otp: opts.otpOverride ?? otp });
  if (!res.ok) {
    if (res.code === 'already_admitted') {
      return { tone: 'error', title: 'Ticket already used', detail: `${res.guest_name ?? ''} ${code}`.trim(), data: res };
    }
    return errorFeedback(res, 'Entry refused');
  }
  return {
    tone: 'success',
    title: `Admit ${res.admit_count ?? 1}`,
    detail: `${res.guest_name ?? 'Guest'} · ${res.event_name ?? code}`,
    data: res,
  };
}

export async function verifySiteVisit(visitId: string, code: string | null): Promise<DeskFeedback> {
  const res = await call('verify_site_visit_checkin_qr', { p_visit_id: visitId, p_token_or_code: code ?? visitId });
  if (res.replay || res.code === 'already_checked_in') {
    return {
      tone: 'error',
      title: 'Visit already checked in',
      detail: `${String(res.listing_title ?? '')}${res.listing_title ? ' · ' : ''}Replay refused`,
      data: res,
    };
  }
  if (!res.ok) return errorFeedback(res, 'Visit check-in refused');
  return {
    tone: 'success',
    title: 'Buyer arrived',
    detail: String(res.listing_title ?? ''),
    data: res,
  };
}

/** Order collection pass: order id + pickup OTP. Finds which table the order lives in. */
export async function verifyOrderPass(orderId: string, otp: string | null, opts: DeskOptions = {}): Promise<DeskFeedback> {
  const pin = (opts.otpOverride ?? otp ?? '').trim();
  if (!pin) return { tone: 'warning', title: 'Ask for the 4-digit pickup code', detail: 'This pass QR has no code on it.' };
  for (const [table, type] of [
    ['shop_orders', 'shop_order'],
    ['restaurant_orders', 'restaurant_order'],
    ['print_orders', 'print_order'],
  ] as const) {
    const { data } = await supabase.from(table).select('id').eq('id', orderId).maybeSingle();
    if (!data) continue;
    const res =
      type === 'print_order'
        ? await call('verify_print_collection_otp', { p_order_id: orderId, p_otp: pin, p_direct_payment_confirmed: !!opts.collectBalance })
        : await call('verify_commerce_pickup_otp', {
            p_order_type: type,
            p_order_id: orderId,
            p_otp: pin,
            p_direct_payment_confirmed: !!opts.collectBalance,
          });
    if (res.ok === false || res.error) return errorFeedback(res, 'Handover refused');
    return { tone: 'success', title: 'Order handed over', detail: `#${orderId.slice(0, 8).toUpperCase()}`, data: res };
  }
  return { tone: 'error', title: 'Order not found for this desk', detail: 'Only the seller’s staff can hand it over.' };
}

export async function claimStaffInvite(token: string): Promise<DeskFeedback> {
  const res = await call('claim_staff_qr_invite', { p_token: token });
  if (!res.ok) return errorFeedback(res, 'Invite could not be used');
  return { tone: 'success', title: `You joined ${res.listing_title ?? 'the team'}`, detail: 'Your staff tools are now on your workspace.', data: res };
}

/** Dispatches any pass-type intent. Returns null for intents that are not desk passes. */
export async function verifyIntentAtDesk(intent: ScanIntent, opts: DeskOptions = {}): Promise<DeskFeedback | null> {
  switch (intent.kind) {
    case 'booking_pass':
      return verifyBookingPass(intent.bookingCode, intent.otp, opts);
    case 'event_ticket':
      return verifyEventTicket(intent.bookingCode, intent.otp, opts);
    case 'site_visit':
      return verifySiteVisit(intent.visitId, intent.code);
    case 'order_pass':
      return verifyOrderPass(intent.orderCode, intent.otp, opts);
    case 'staff_invite':
      return claimStaffInvite(intent.token);
    default:
      return null;
  }
}
