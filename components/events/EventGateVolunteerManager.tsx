'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Plus, QrCode, ShieldCheck, Trash2, UserPlus, Users, XCircle } from 'lucide-react';
import {
  OfflinePaymentStrip,
  type OfflinePaymentValue,
} from '@/components/payments/OfflinePaymentStrip';
import { FormModal } from '@/components/ui/FormModal';
import { ActionMenuDropdown } from '@/components/ui/ActionMenuDropdown';
import { toast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

interface EventRow {
  id: string;
  title: string;
  total_sold: number;
  total_checked_in: number;
  total_capacity: number;
}

interface EventTierRow {
  id: string;
  name: string;
  price_inr: number;
  capacity: number;
  sold_count: number;
}

interface VolunteerRow {
  id: string;
  staff_id: string;
  staff_name: string | null;
  staff_email: string | null;
  status: string;
}

export function EventGateVolunteerManager({ mode = 'organizer' }: { mode?: 'organizer' | 'gate' }) {
  const { user } = useAuth();
  const [events, setEvents] = useState<EventRow[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [volunteers, setVolunteers] = useState<VolunteerRow[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviting, setInviting] = useState(false);

  // Gate scanner state
  const [ticketCode, setTicketCode] = useState('');
  const [gateOtp, setGateOtp] = useState('');
  const [checkingIn, setCheckingIn] = useState(false);
  const [gateResult, setGateResult] = useState<{ ok: boolean; msg: string } | null>(null);
  // v41e: Offline / Counter event ticket logger
  const [tiers, setTiers] = useState<EventTierRow[]>([]);
  const [showOfflineLogger, setShowOfflineLogger] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [offlineTierId, setOfflineTierId] = useState('');
  const [offlineQty, setOfflineQty] = useState('1');
  const [offlineGuest, setOfflineGuest] = useState('');
  const [offlinePay, setOfflinePay] = useState<OfflinePaymentValue>({
    method: 'cash',
    amountPaid: '',
    externalRef: '',
    notes: '',
  });
  const [loggingOffline, setLoggingOffline] = useState(false);
  const [offlinePassMsg, setOfflinePassMsg] = useState<string | null>(null);

  const userId = user?.id;

  const loadEvents = useCallback(async () => {
    if (!userId || !isSupabaseConfigured()) return;
    let raw: Array<{ id: string; title: string }> = [];

    if (mode === 'organizer') {
      const { data } = await supabase
        .from('bulletins')
        .select('id, title')
        .eq('author_id', userId)
        .eq('category', 'event')
        .order('created_at', { ascending: false })
        .limit(20);
      raw = (data || []) as Array<{ id: string; title: string }>;
    } else {
      const { data } = await supabase
        .from('staff_delegations')
        .select('event_id, bulletins:event_id(id, title)')
        .eq('staff_id', userId)
        .not('event_id', 'is', null)
        .eq('status', 'active');
      raw = ((data || []) as Array<{ bulletins?: { id?: string; title?: string } | null }>)
        .filter((r) => r.bulletins?.id)
        .map((r) => ({ id: String(r.bulletins!.id), title: String(r.bulletins!.title || 'Event') }));
    }

    const enriched: EventRow[] = await Promise.all(
      raw.map(async (ev) => {
        const { data: stats } = await supabase.rpc('get_event_gate_stats', { p_event_id: ev.id });
        const s = (stats || {}) as { total_sold?: number; total_checked_in?: number; total_capacity?: number };
        return {
          id: ev.id,
          title: ev.title,
          total_sold: Number(s.total_sold || 0),
          total_checked_in: Number(s.total_checked_in || 0),
          total_capacity: Number(s.total_capacity || 0),
        };
      })
    );
    setEvents(enriched);
    setSelectedEventId((prev) => prev || enriched[0]?.id || '');
  }, [userId, mode]);

  const loadVolunteers = useCallback(async (evId: string) => {
    if (!evId || mode !== 'organizer') {
      setVolunteers([]);
      return;
    }
    const { data } = await supabase
      .from('staff_delegations')
      .select('id, staff_id, staff_name, staff_email, status')
      .eq('event_id', evId)
      .in('status', ['pending', 'pending_acceptance', 'active'])
      .order('granted_at', { ascending: false });
    setVolunteers((data || []) as VolunteerRow[]);
  }, [mode]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    if (selectedEventId) void loadVolunteers(selectedEventId);
  }, [selectedEventId, loadVolunteers]);

  const loadTiers = useCallback(async (evId: string) => {
    if (!evId) return;
    const { data } = await supabase
      .from('event_ticket_tiers')
      .select('id, name, price_inr, capacity, sold_count')
      .eq('event_id', evId)
      .eq('is_active', true)
      .order('sort_order');
    const rows = (data || []) as EventTierRow[];
    setTiers(rows);
    setOfflineTierId((prev) => (rows.some((r) => r.id === prev) ? prev : rows[0]?.id || ''));
  }, []);

  useEffect(() => {
    if (selectedEventId) void loadTiers(selectedEventId);
  }, [selectedEventId, loadTiers]);

  const handleLogOfflineTicket = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedEventId || !offlineTierId) return;
    setLoggingOffline(true);
    setOfflinePassMsg(null);
    try {
      const qty = Math.max(1, Math.min(20, Number(offlineQty) || 1));
      const { data, error } = await supabase.rpc('log_offline_event_tickets', {
        p_event_id: selectedEventId,
        p_tier_id: offlineTierId,
        p_qty: qty,
        p_method: offlinePay.method,
        p_amount_paid_inr:
          offlinePay.method === 'just_block' || offlinePay.method === 'unpaid_due' || offlinePay.method === 'comp_free'
            ? 0
            : Math.max(0, Number(offlinePay.amountPaid) || 0),
        p_external_ref: offlinePay.externalRef.trim() || null,
        p_attendee_name: offlineGuest.trim() || 'Counter Guest',
        p_attendee_phone: null,
        p_notes: offlinePay.notes.trim() || null,
      });
      if (error) {
        toast.error(error.message || 'Could not log offline tickets.');
        return;
      }
      const res = (data || {}) as { ticket_code?: string; otp_display?: string; remaining_capacity?: number };
      const msg = `Logged ${qty}× · Code ${res.ticket_code} · OTP ${res.otp_display} (${res.remaining_capacity ?? '?'} left)`;
      setOfflinePassMsg(msg);
      toast.success(msg);
      setOfflineGuest('');
      setOfflineQty('1');
      setShowOfflineLogger(false);
      await Promise.all([loadEvents(), loadTiers(selectedEventId)]);
    } finally {
      setLoggingOffline(false);
    }
  };

  const handleInvite = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedEventId || !inviteEmail.trim() || !user?.id) return;
    setInviting(true);
    try {
      const { data: prof } = await supabase
        .from('profiles')
        .select('id, full_name, email')
        .ilike('email', inviteEmail.trim())
        .maybeSingle();

      if (!prof?.id) {
        toast.error('No registered DD oodle account found with that email.');
        return;
      }

      const { error } = await supabase.from('staff_delegations').insert({
        event_id: selectedEventId,
        owner_id: user.id,
        granted_by_owner_id: user.id,
        staff_id: prof.id,
        staff_name: prof.full_name || inviteEmail.trim(),
        staff_email: prof.email || inviteEmail.trim(),
        status: 'pending_acceptance',
        vertical_scopes: ['event_gate_scanner'],
      });
      if (error) {
        toast.error(error.message || 'Could not invite volunteer.');
        return;
      }
      toast.success('Gate volunteer invite sent!');
      setInviteEmail('');
      setShowInviteModal(false);
      await loadVolunteers(selectedEventId);
    } finally {
      setInviting(false);
    }
  };

  const handleRemove = async (delId: string) => {
    const { error } = await supabase.from('staff_delegations').delete().eq('id', delId);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success('Volunteer removed.');
    await loadVolunteers(selectedEventId);
  };

  const handleGateCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketCode.trim() || gateOtp.trim().length < 4) return;
    setCheckingIn(true);
    setGateResult(null);
    try {
      const { data, error } = await supabase.rpc('verify_event_ticket_checkin', {
        p_ticket_code: ticketCode.trim().toUpperCase(),
        p_otp: gateOtp.trim(),
      });
      if (error) {
        setGateResult({ ok: false, msg: error.message });
        return;
      }
      const res = (data || {}) as { ok?: boolean; code?: string; error?: string; attendee_name?: string; qty?: number; tier_name?: string };
      if (res.ok) {
        setGateResult({
          ok: true,
          msg: `Admitted: ${res.attendee_name || 'Guest'} (${res.qty || 1} × ${res.tier_name || 'Pass'})`,
        });
        setTicketCode('');
        setGateOtp('');
        await loadEvents();
      } else {
        setGateResult({ ok: false, msg: res.error || 'Ticket could not be admitted.' });
      }
    } finally {
      setCheckingIn(false);
    }
  };

  if (events.length === 0) return null;
  const activeEvent = events.find((e) => e.id === selectedEventId) || events[0];

  return (
    <section
      data-testid={mode === 'gate' ? 'event-gate-scanner-desk' : 'event-gate-volunteer-manager'}
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <QrCode className="h-4 w-4 text-[var(--ps-accent)]" />
          <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
            {mode === 'gate' ? 'Event Gate Check-In' : 'Event Gate & Volunteers'}
          </h3>
        </div>
        {activeEvent && (
          <span
            data-testid="event-gate-headcount-pill"
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"
          >
            <Users className="h-3.5 w-3.5" />
            {activeEvent.total_checked_in} / {activeEvent.total_sold} checked in
            {activeEvent.total_capacity > 0 ? ` (cap ${activeEvent.total_capacity})` : ''}
          </span>
        )}
      </div>

      {events.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {events.map((ev) => (
            <button
              key={ev.id}
              type="button"
              onClick={() => setSelectedEventId(ev.id)}
              className={`min-h-[36px] rounded-full px-3 text-xs font-bold border transition cursor-pointer ${
                ev.id === activeEvent.id
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
              }`}
            >
              {ev.title}
            </button>
          ))}
        </div>
      )}

      {/* Gate Verification Form (available to both Organizers and Gate Volunteers) */}
      <form onSubmit={(e) => void handleGateCheckin(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <input
          type="text"
          value={ticketCode}
          onChange={(e) => setTicketCode(e.target.value.toUpperCase())}
          placeholder="Ticket Code (EVT-...)"
          data-testid="event-gate-ticket-input"
          className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
        />
        <input
          type="text"
          inputMode="numeric"
          maxLength={4}
          value={gateOtp}
          onChange={(e) => setGateOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
          placeholder="4-digit Gate OTP"
          data-testid="event-gate-otp-input"
          className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs tracking-widest text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
        />
        <button
          type="submit"
          disabled={checkingIn || !ticketCode.trim() || gateOtp.length < 4}
          data-testid="event-gate-admit-btn"
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))] disabled:opacity-60 cursor-pointer"
        >
          {checkingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
          <span>Verify &amp; Admit</span>
        </button>
      </form>

      {gateResult && (
        <div
          data-testid="event-gate-result"
          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${
            gateResult.ok
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {gateResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
          <span>{gateResult.msg}</span>
        </div>
      )}

      {/* Organizer-only Volunteer Invites & Offline / Counter Ticket Logger (Modal-first) */}
      {mode === 'organizer' && (
        <div className="border-t border-[var(--ps-border)] pt-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
              {tiers.map((t) => (
                <span
                  key={t.id}
                  data-testid={`event-tier-cap-${t.id}`}
                  className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1"
                >
                  {t.name}: {Math.max(0, t.capacity - t.sold_count)}/{t.capacity} left
                </span>
              ))}
              {offlinePassMsg && (
                <span
                  data-testid="evt-offline-result"
                  className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"
                >
                  {offlinePassMsg}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {tiers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowOfflineLogger(true)}
                  data-testid="toggle-offline-event-ticket-logger"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-3.5 text-xs font-bold text-[var(--btn-primary-fg,var(--ps-accent-fg))] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Log Counter Sale</span>
                </button>
              )}
              <ActionMenuDropdown
                triggerLabel="More"
                testId="event-gate-more-menu"
                items={[
                  {
                    id: 'invite-volunteer',
                    label: 'Invite Gate Volunteer',
                    description: 'Check-in only (zero billing access)',
                    icon: <UserPlus className="h-3.5 w-3.5" />,
                    onClick: () => setShowInviteModal(true),
                  },
                  ...(tiers.length > 0
                    ? [
                        {
                          id: 'log-offline',
                          label: 'Log Offline / Paper Ticket',
                          description: 'Syncs capacity immediately',
                          icon: <Plus className="h-3.5 w-3.5" />,
                          onClick: () => setShowOfflineLogger(true),
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          </div>

          {volunteers.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {volunteers.map((v) => (
                <span
                  key={v.id}
                  className="inline-flex items-center gap-2 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1.5 text-[11px] font-semibold text-[var(--ps-text)]"
                >
                  <span>{v.staff_name || v.staff_email}</span>
                  <span className="rounded bg-violet-500/12 px-1.5 py-0.5 text-[9px] font-bold uppercase text-violet-700 dark:text-violet-300">
                    {v.status === 'active' ? 'Gate Active' : 'Pending'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRemove(v.id)}
                    aria-label="Remove volunteer"
                    className="text-[var(--ps-text-muted)] hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* Modal: Log Offline / Counter Sale */}
          <FormModal
            isOpen={showOfflineLogger}
            title="Log Offline / Counter Sale"
            subtitle={activeEvent ? `${activeEvent.title} · Decrements live tier capacity immediately.` : undefined}
            isDirty={Boolean(offlineGuest.trim() || offlineQty !== '1' || offlinePay.externalRef.trim())}
            isValid={Boolean(offlineTierId)}
            isSubmitting={loggingOffline}
            submitLabel="Log Counter Sale"
            onSubmit={handleLogOfflineTicket}
            onClose={() => setShowOfflineLogger(false)}
            maxWidthClassName="max-w-lg"
          >
            <div data-testid="offline-event-ticket-form" className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {tiers.map((t) => {
                  const active = t.id === offlineTierId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setOfflineTierId(t.id);
                        setOfflinePay((prev) => ({
                          ...prev,
                          amountPaid: String(Math.round(Number(t.price_inr || 0) * (Math.max(1, Number(offlineQty) || 1)))),
                        }));
                      }}
                      className={`min-h-[40px] rounded-full border px-3 text-xs font-bold cursor-pointer ${
                        active
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                      }`}
                    >
                      {t.name} (₹{Number(t.price_inr || 0)})
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={offlineQty}
                  onChange={(e) => setOfflineQty(e.target.value)}
                  placeholder="Qty"
                  aria-label="Ticket quantity"
                  className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-mono text-[var(--ps-text)]"
                />
                <input
                  type="text"
                  value={offlineGuest}
                  onChange={(e) => setOfflineGuest(e.target.value)}
                  placeholder="Guest / Paper ref name"
                  aria-label="Guest or paper reference name"
                  className="col-span-2 min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
                />
              </div>
              <OfflinePaymentStrip
                value={offlinePay}
                onChange={setOfflinePay}
                defaultAmount={Math.round(
                  Number(tiers.find((t) => t.id === offlineTierId)?.price_inr || 0) *
                    Math.max(1, Number(offlineQty) || 1)
                )}
                compact
                testIdPrefix="evt-offline"
              />
            </div>
          </FormModal>

          {/* Modal: Invite Gate Volunteer */}
          <FormModal
            isOpen={showInviteModal}
            title="Invite Gate Volunteer"
            subtitle="Volunteers get strictly check-in scanner access — zero billing, pricing, or delete rights."
            isDirty={Boolean(inviteEmail.trim())}
            isValid={inviteEmail.trim().includes('@')}
            isSubmitting={inviting}
            submitLabel="Send Invite"
            onSubmit={handleInvite}
            onClose={() => setShowInviteModal(false)}
            maxWidthClassName="max-w-md"
          >
            <div className="space-y-2">
              <label
                htmlFor="event-volunteer-email-modal-input"
                className="block text-xs font-bold text-[var(--ps-text)]"
              >
                Volunteer DD oodle Email
              </label>
              <input
                id="event-volunteer-email-modal-input"
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="volunteer@example.com"
                data-testid="event-volunteer-email-input"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>
          </FormModal>
        </div>
      )}
    </section>
  );
}
