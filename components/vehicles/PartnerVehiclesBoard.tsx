'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Banknote,
  Bus,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plus,
  Radio,
  Search,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import { useModalLock } from '@/hooks/useModalLock';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { buildLiveTrackingUrl } from '@/lib/map/live-navigation';

interface PartnerVehicleRow {
  id: string;
  title: string;
  vehicle_category: string | null;
  vehicle_reg_no?: string | null;
  counter_listing_id: string;
  counter_link_status: string;
  allow_counter_staff_ops: boolean;
  total_seats: number | null;
  counter_title?: string;
  is_route_override?: boolean;
}

interface PartnerCashSummaryRow {
  counter_listing_id: string;
  vehicle_owner_id: string;
  vehicle_owner_name: string;
  gross_collected_inr: number;
  commission_inr: number;
  net_owed_to_owner_inr: number;
  unsettled_count: number;
  settled_total_inr: number;
}

interface LiveScheduleBadge {
  vehicle_listing_id: string;
  schedule_id: string;
  active_stage: string | null;
  next_stop_name: string | null;
  eta_mins: number | null;
}

interface TodayCollectionRow {
  label: string;
  cashInr: number;
  upiInr: number;
  count: number;
}

export function PartnerVehiclesBoard({
  counterListingIds,
  isStaffMode = false,
  showVehicleOwnerSummary = false,
}: {
  counterListingIds: string[];
  isStaffMode?: boolean;
  showVehicleOwnerSummary?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [vehicles, setVehicles] = useState<PartnerVehicleRow[]>([]);
  const [cashSummaries, setCashSummaries] = useState<PartnerCashSummaryRow[]>([]);
  const [todayCollections, setTodayCollections] = useState<TodayCollectionRow[]>([]);
  const [liveByVehicle, setLiveByVehicle] = useState<Record<string, LiveScheduleBadge>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Settle confirmation (Vehicle Owner / Admin only)
  const [settleTarget, setSettleTarget] = useState<PartnerCashSummaryRow | null>(null);
  const [settleBusy, setSettleBusy] = useState(false);

  // Two-way + Invite Vehicle modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteSearch, setInviteSearch] = useState('');
  const [inviteResults, setInviteResults] = useState<
    Array<{ id: string; title: string; vehicle_reg_no: string | null; vehicle_category: string | null }>
  >([]);
  const [inviteSearching, setInviteSearching] = useState(false);
  const [inviteBusyId, setInviteBusyId] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useModalLock(inviteOpen, () => setInviteOpen(false));

  useEffect(() => {
    if (!inviteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setInviteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [inviteOpen]);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured() || (counterListingIds.length === 0 && !showVehicleOwnerSummary)) {
      setVehicles([]);
      setCashSummaries([]);
      setTodayCollections([]);
      setLiveByVehicle({});
      return;
    }

    const { data: userRes } = await supabase.auth.getUser();
    const uid = userRes?.user?.id ?? null;
    setCurrentUserId(uid);

    const hasCounters = counterListingIds.length > 0;
    const [vehRes, routeRes, cashRes, todayRes] = await Promise.all([
      hasCounters
        ? supabase
            .from('vehicle_listings')
            .select(
              'id, title, vehicle_category, vehicle_reg_no, counter_listing_id, counter_link_status, allow_counter_staff_ops, total_seats, listings:counter_listing_id(title)'
            )
            .in('counter_listing_id', counterListingIds)
            .in('counter_link_status', ['pending_counter_confirm', 'confirmed_by_counter'])
            .eq('is_active', true)
            .order('title')
        : Promise.resolve({ data: [] }),
      hasCounters
        ? supabase
            .from('bus_routes')
            .select(
              'id, route_name, origin_counter_listing_id, allow_origin_counter_staff_ops, total_seats, vehicle_listing_id'
            )
            .in('origin_counter_listing_id', counterListingIds)
            .eq('is_active', true)
        : Promise.resolve({ data: [] }),
      !isStaffMode
        ? supabase.rpc('get_counter_cash_summary', {
            p_counter_listing_id: hasCounters ? counterListingIds[0] : null,
          })
        : Promise.resolve({ data: null, error: null }),
      hasCounters
        ? (() => {
            const todayStart = new Date();
            todayStart.setHours(0, 0, 0, 0);
            return supabase
              .from('bus_ticket_bookings')
              .select('total_fare_inr, offline_payment_method, sold_by_counter_listing_id')
              .in('sold_by_counter_listing_id', counterListingIds)
              .gte('created_at', todayStart.toISOString())
              .limit(100);
          })()
        : Promise.resolve({ data: [] }),
    ]);

    const seenVeh = new Set<string>();
    const rows: PartnerVehicleRow[] = [];

    if (Array.isArray(vehRes.data)) {
      for (const row of vehRes.data as Array<Record<string, unknown>>) {
        const cl = row.listings as { title?: string } | null;
        const vid = String(row.id);
        seenVeh.add(vid);
        rows.push({
          id: vid,
          title: String(row.title || 'Vehicle'),
          vehicle_category: row.vehicle_category ? String(row.vehicle_category) : null,
          vehicle_reg_no: row.vehicle_reg_no ? String(row.vehicle_reg_no) : null,
          counter_listing_id: String(row.counter_listing_id || ''),
          counter_link_status: String(row.counter_link_status || ''),
          allow_counter_staff_ops: Boolean(row.allow_counter_staff_ops),
          total_seats: row.total_seats != null ? Number(row.total_seats) : null,
          counter_title: cl?.title || 'Your Counter',
        });
      }
    }

    if (Array.isArray(routeRes.data)) {
      for (const rt of routeRes.data as Array<Record<string, unknown>>) {
        const vid = rt.vehicle_listing_id ? String(rt.vehicle_listing_id) : '';
        if (vid && seenVeh.has(vid)) continue;
        rows.push({
          id: vid || String(rt.id),
          title: String(rt.route_name || 'Route Leg'),
          vehicle_category: 'route_override',
          counter_listing_id: String(rt.origin_counter_listing_id || ''),
          counter_link_status: 'confirmed_by_counter',
          allow_counter_staff_ops: Boolean(rt.allow_origin_counter_staff_ops),
          total_seats: rt.total_seats != null ? Number(rt.total_seats) : null,
          counter_title: 'Your Counter (Return Leg)',
          is_route_override: true,
        });
      }
    }
    setVehicles(rows);

    const cashData = cashRes.data as { ok?: boolean; partners?: PartnerCashSummaryRow[] } | null;
    if (cashData?.ok && Array.isArray(cashData.partners)) {
      setCashSummaries(cashData.partners);
    } else {
      setCashSummaries([]);
    }

    if (Array.isArray(todayRes.data) && todayRes.data.length > 0) {
      let cashInr = 0;
      let upiInr = 0;
      for (const b of todayRes.data as Array<Record<string, unknown>>) {
        const amt = Number(b.total_fare_inr || 0);
        const method = String(b.offline_payment_method || '').toLowerCase();
        if (method.includes('upi') || method.includes('online')) upiInr += amt;
        else cashInr += amt;
      }
      setTodayCollections([
        {
          label: 'Counter Desk Today',
          cashInr,
          upiInr,
          count: todayRes.data.length,
        },
      ]);
    } else {
      setTodayCollections([]);
    }

    // Check active broadcasting departures for confirmed vehicles
    const confirmedIds = rows
      .filter((r) => r.counter_link_status === 'confirmed_by_counter' && !r.is_route_override)
      .map((r) => r.id);
    if (confirmedIds.length === 0) {
      setLiveByVehicle({});
      return;
    }
    const { data: schRows } = await supabase
      .from('bus_schedules')
      .select('id, vehicle_listing_id')
      .in('vehicle_listing_id', confirmedIds)
      .in('status', ['scheduled', 'boarding', 'departed']);
    if (!Array.isArray(schRows) || schRows.length === 0) {
      setLiveByVehicle({});
      return;
    }
    const schIds = schRows.map((s) => String((s as { id: string }).id));
    const schToVeh = new Map<string, string>();
    schRows.forEach((s) => {
      const sr = s as { id: string; vehicle_listing_id: string };
      schToVeh.set(sr.id, sr.vehicle_listing_id);
    });
    const { data: liveRes } = await supabase.rpc('get_live_status_for_schedules', {
      p_schedule_ids: schIds,
    });
    const map: Record<string, LiveScheduleBadge> = {};
    if (Array.isArray(liveRes)) {
      liveRes.forEach((item) => {
        const lr = item as {
          schedule_id?: string;
          active_stage?: string | null;
          next_stop_name?: string | null;
          eta_mins?: number | null;
        };
        if (!lr.schedule_id) return;
        const vid = schToVeh.get(lr.schedule_id);
        if (!vid) return;
        map[vid] = {
          vehicle_listing_id: vid,
          schedule_id: lr.schedule_id,
          active_stage: lr.active_stage ?? null,
          next_stop_name: lr.next_stop_name ?? null,
          eta_mins: lr.eta_mins ?? null,
        };
      });
    }
    setLiveByVehicle(map);
  }, [counterListingIds, showVehicleOwnerSummary]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 20_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const searchInviteVehicles = useCallback(async (query: string) => {
    const q = query.trim();
    if (!q || q.length < 2) {
      setInviteResults([]);
      return;
    }
    setInviteSearching(true);
    try {
      const { data } = await supabase
        .from('vehicle_listings')
        .select('id, title, vehicle_reg_no, vehicle_category')
        .eq('is_active', true)
        .or(`title.ilike.%${q}%,vehicle_reg_no.ilike.%${q}%`)
        .limit(10);
      setInviteResults(
        (data || []) as Array<{
          id: string;
          title: string;
          vehicle_reg_no: string | null;
          vehicle_category: string | null;
        }>
      );
    } finally {
      setInviteSearching(false);
    }
  }, []);

  useEffect(() => {
    if (!inviteOpen) return;
    const t = window.setTimeout(() => void searchInviteVehicles(inviteSearch), 250);
    return () => window.clearTimeout(t);
  }, [inviteOpen, inviteSearch, searchInviteVehicles]);

  const sendInvite = async (vehicleId: string) => {
    const counterId = counterListingIds[0];
    if (!counterId) return;
    setInviteBusyId(vehicleId);
    try {
      const { error } = await supabase.rpc('counter_invite_vehicle_link', {
        p_counter_listing_id: counterId,
        p_vehicle_listing_id: vehicleId,
      });
      if (error) {
        toast.error(error.message || 'Could not send invite.');
        return;
      }
      toast.success('Invite sent! Waiting for the vehicle owner to accept.');
      setInviteOpen(false);
      setInviteSearch('');
      setInviteResults([]);
      await load();
    } finally {
      setInviteBusyId(null);
    }
  };

  const respond = async (vehicleId: string, action: 'confirm' | 'decline') => {
    setBusyId(vehicleId);
    try {
      const { error } = await supabase.rpc('counter_respond_partner_vehicle', {
        p_vehicle_listing_id: vehicleId,
        p_action: action,
      });
      if (error) {
        toast.error(error.message || 'Action failed.');
        return;
      }
      toast.success(
        action === 'confirm'
          ? 'Vehicle confirmed on your Counter Departures Board.'
          : 'Partner vehicle request declined.'
      );
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const handleSettle = async () => {
    if (!settleTarget) return;
    setSettleBusy(true);
    try {
      const { data, error } = await supabase.rpc('settle_counter_partner_cash', {
        p_counter_listing_id: settleTarget.counter_listing_id,
        p_vehicle_owner_id: settleTarget.vehicle_owner_id,
        p_booking_ids: null,
        p_ref: `SETTLED-${new Date().toISOString().slice(0, 10)}`,
      });
      if (error) {
        toast.error(error.message || 'Only the vehicle owner or admin can confirm cash settlement.');
        return;
      }
      const res = data as { settled_count?: number; settled_net_inr?: number } | null;
      toast.success(
        `Marked ${res?.settled_count ?? 0} ticket(s) settled (₹${Number(
          res?.settled_net_inr ?? 0
        ).toLocaleString('en-IN')}).`
      );
      setSettleTarget(null);
      await load();
    } finally {
      setSettleBusy(false);
    }
  };

  if (counterListingIds.length === 0 && (!showVehicleOwnerSummary || cashSummaries.length === 0)) {
    return null;
  }

  const hasCounters = counterListingIds.length > 0;
  if (
    isStaffMode &&
    vehicles.length === 0 &&
    todayCollections.length === 0 &&
    cashSummaries.length === 0
  ) {
    return null;
  }

  const pending = vehicles.filter((v) => v.counter_link_status === 'pending_counter_confirm');
  const confirmed = vehicles.filter((v) => v.counter_link_status === 'confirmed_by_counter');
  const totalGross = cashSummaries.reduce((acc, r) => acc + Number(r.gross_collected_inr || 0), 0);
  const totalComm = cashSummaries.reduce((acc, r) => acc + Number(r.commission_inr || 0), 0);
  const totalOwed = cashSummaries.reduce((acc, r) => acc + Number(r.net_owed_to_owner_inr || 0), 0);
  const totalUnsettled = cashSummaries.reduce((acc, r) => acc + Number(r.unsettled_count || 0), 0);

  return (
    <section
      data-testid="partner-vehicles-board"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bus className="h-4 w-4 text-[var(--ps-accent)]" />
          <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
            {hasCounters ? 'Counter Departures Board' : 'Partner Counter Cash & Commission'}
          </h3>
          {hasCounters && (
            <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--ps-text)]">
              {confirmed.length} linked
            </span>
          )}
        </div>
        {!isStaffMode && hasCounters && (
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            data-testid="counter-invite-vehicle-btn"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>Invite Vehicle</span>
          </button>
        )}
      </div>

      {/* v42j: Today's Counter Collection mini-bar */}
      {todayCollections.length > 0 && (
        <div
          data-testid="todays-counter-collection-bar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px]"
        >
          <span className="inline-flex items-center gap-1.5 font-extrabold text-[var(--ps-text)]">
            <Banknote className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>Today&apos;s Counter Collection</span>
          </span>
          <div className="flex flex-wrap items-center gap-3 font-bold tabular-nums">
            <span className="text-[var(--ps-text)]">
              Cash: ₹{todayCollections[0].cashInr.toLocaleString('en-IN')}
            </span>
            <span className="text-[var(--ps-text)]">
              Direct UPI: ₹{todayCollections[0].upiInr.toLocaleString('en-IN')}
            </span>
            <span className="text-[var(--ps-text-muted)]">
              ({todayCollections[0].count} tickets)
            </span>
          </div>
        </div>
      )}

      {/* v42j: Partner Cash & Commission strip */}
      {cashSummaries.length > 0 && (
        <div
          data-testid="partner-cash-commission-strip"
          className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            {hasCounters ? (
              <p className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
                <Wallet className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Partner Cash &amp; Commission</span>
              </p>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text-muted)]">
                <Wallet className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Summary across partner counters</span>
              </span>
            )}
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold tabular-nums text-[var(--ps-text-muted)]">
              <span>Gross ₹{totalGross.toLocaleString('en-IN')}</span>
              <span>· Comm. ₹{totalComm.toLocaleString('en-IN')}</span>
              <span className="text-[var(--ps-text)]">
                · Net Owed ₹{totalOwed.toLocaleString('en-IN')} ({totalUnsettled})
              </span>
            </div>
          </div>
          <div className="space-y-1.5">
            {cashSummaries.map((row) => (
              <div
                key={`${row.counter_listing_id}-${row.vehicle_owner_id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-[11px]"
              >
                <div className="min-w-0">
                  <p className="font-bold text-[var(--ps-text)] truncate">
                    {row.vehicle_owner_name}
                  </p>
                  <p className="text-[var(--ps-text-muted)] tabular-nums">
                    Gross ₹{Number(row.gross_collected_inr).toLocaleString('en-IN')} · Comm ₹
                    {Number(row.commission_inr).toLocaleString('en-IN')} · Unsettled:{' '}
                    {row.unsettled_count}
                  </p>
                </div>
                {!isStaffMode &&
                  row.unsettled_count > 0 &&
                  currentUserId === row.vehicle_owner_id && (
                    <button
                      type="button"
                      onClick={() => setSettleTarget(row)}
                      data-testid={`mark-settled-btn-${row.vehicle_owner_id}`}
                      className="inline-flex min-h-[44px] items-center rounded-lg bg-[var(--ps-accent)] px-3.5 text-[11px] font-extrabold text-[var(--ps-accent-fg)] cursor-pointer"
                    >
                      Mark Settled
                    </button>
                  )}
              </div>
            ))}
          </div>
        </div>
      )}

      {!isStaffMode && pending.length > 0 && (
        <div className="space-y-2">
          {pending.map((v) => (
            <div
              key={v.id}
              data-testid={`partner-vehicle-request-${v.id}`}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/8 p-3"
            >
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                  {v.title}
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Pending link with <strong>{v.counter_title}</strong>
                  {v.allow_counter_staff_ops ? ' · Staff seat/boarding ops enabled' : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyId === v.id}
                  onClick={() => void respond(v.id, 'confirm')}
                  data-testid={`confirm-partner-vehicle-${v.id}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] disabled:opacity-60 cursor-pointer"
                >
                  {busyId === v.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>Confirm Partner</span>
                </button>
                <button
                  type="button"
                  disabled={busyId === v.id}
                  onClick={() => void respond(v.id, 'decline')}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>Decline</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {hasCounters && confirmed.length === 0 && pending.length === 0 && (
        <p className="text-xs text-[var(--ps-text-muted)] py-2">
          No partner vehicles linked yet. Invite an operator by vehicle title or registration number.
        </p>
      )}

      {confirmed.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {confirmed.map((v) => {
            const live = liveByVehicle[v.id];
            return (
              <div
                key={`${v.id}-${v.is_route_override ? 'rt' : 'vh'}`}
                className="flex flex-col gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs"
              >
                <Link
                  href={`/vehicles/${encodeURIComponent(v.id)}`}
                  className="flex items-center justify-between gap-2 hover:text-[var(--ps-accent)] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-[var(--ps-text)] truncate">{v.title}</p>
                    <p className="text-[10px] text-[var(--ps-text-muted)]">
                      {v.is_route_override
                        ? 'Return / Route Leg'
                        : (v.vehicle_category || 'vehicle').replace(/_/g, ' ')}
                      {v.vehicle_reg_no ? ` · ${v.vehicle_reg_no}` : ''}
                      {v.total_seats ? ` · ${v.total_seats} seats` : ''}
                      {v.allow_counter_staff_ops ? ' · Staff Ops OK' : ' · View Only'}
                    </p>
                  </div>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
                </Link>
                {live && (
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--ps-border)]">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)]/12 border border-[var(--ps-accent)]/35 px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)] truncate">
                      <Radio className="w-3 h-3 animate-pulse shrink-0" />
                      <span>
                        Live{live.next_stop_name ? ` · Approaching ${live.next_stop_name}` : ' · Approaching'}
                      </span>
                    </span>
                    <Link
                      href={buildLiveTrackingUrl('bus', live.schedule_id)}
                      className="shrink-0 text-[11px] font-extrabold text-[var(--ps-accent)] hover:underline"
                    >
                      View on Map →
                    </Link>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Owner-only cash settlement ConfirmDialog */}
      <ConfirmDialog
        isOpen={Boolean(settleTarget)}
        title="Confirm Partner Cash Settlement"
        description={
          settleTarget
            ? `Mark ${settleTarget.unsettled_count} ticket(s) for ${settleTarget.vehicle_owner_name} totaling ₹${Number(
                settleTarget.net_owed_to_owner_inr
              ).toLocaleString('en-IN')} net owed as settled? Only the vehicle owner or admin can confirm receipt.`
            : ''
        }
        confirmLabel={settleBusy ? 'Settling…' : 'Mark Settled'}
        variant="warning"
        onConfirm={() => void handleSettle()}
        onCancel={() => setSettleTarget(null)}
      />

      {/* Two-Way + Invite Vehicle Modal */}
      {mounted &&
        createPortal(
          <AnimatePresence>
            {inviteOpen && (
              <div
                className="fixed inset-0 z-[116] flex items-end sm:items-center justify-center p-0 sm:p-4"
                data-testid="counter-invite-vehicle-modal"
                role="dialog"
                aria-modal="true"
                aria-label="Invite Partner Vehicle"
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setInviteOpen(false)}
                  className="absolute inset-0 bg-black/60 backdrop-blur-xs"
                />
                <motion.div
                  initial={{ opacity: 0, y: 20, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 20, scale: 0.98 }}
                  className="relative z-10 flex w-full max-w-md max-h-[80dvh] flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
                >
                  <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-4 py-3">
                    <h4 className="text-sm font-extrabold text-[var(--ps-text)]">
                      Invite Partner Vehicle
                    </h4>
                    <button
                      type="button"
                      onClick={() => setInviteOpen(false)}
                      aria-label="Close invite vehicle modal"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="p-4 space-y-3 overflow-y-auto overscroll-contain">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
                      <input
                        type="text"
                        value={inviteSearch}
                        onChange={(e) => setInviteSearch(e.target.value)}
                        placeholder="Search by vehicle name or reg. no. (e.g. MN-02)..."
                        data-testid="counter-invite-search-input"
                        className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs font-medium text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>
                    {inviteSearching && (
                      <div className="flex items-center justify-center py-4 text-xs text-[var(--ps-text-muted)]">
                        <Loader2 className="h-4 w-4 animate-spin mr-2" /> Searching vehicles…
                      </div>
                    )}
                    {!inviteSearching && inviteSearch.trim().length >= 2 && inviteResults.length === 0 && (
                      <p className="text-center text-xs text-[var(--ps-text-muted)] py-4">
                        No matching active vehicles found.
                      </p>
                    )}
                    <div className="space-y-2">
                      {inviteResults.map((v) => (
                        <div
                          key={v.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                              {v.title}
                            </p>
                            <p className="text-[10px] text-[var(--ps-text-muted)]">
                              {v.vehicle_reg_no || 'No reg. no.'}
                              {v.vehicle_category ? ` · ${v.vehicle_category.replace(/_/g, ' ')}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={inviteBusyId === v.id}
                            onClick={() => void sendInvite(v.id)}
                            className="inline-flex min-h-[40px] shrink-0 items-center rounded-lg bg-[var(--ps-accent)] px-3 text-[11px] font-extrabold text-[var(--ps-accent-fg)] disabled:opacity-60 cursor-pointer"
                          >
                            {inviteBusyId === v.id ? 'Sending…' : 'Send Invite'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </section>
  );
}
