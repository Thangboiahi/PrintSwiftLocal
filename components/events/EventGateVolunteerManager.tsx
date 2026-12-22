'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, QrCode, ShieldCheck, Trash2, UserPlus, Users, XCircle } from 'lucide-react';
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
      .order('created_at', { ascending: false });
    setVolunteers((data || []) as VolunteerRow[]);
  }, [mode]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    if (selectedEventId) void loadVolunteers(selectedEventId);
  }, [selectedEventId, loadVolunteers]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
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

      {/* Organizer-only Volunteer Invites */}
      {mode === 'organizer' && (
        <div className="border-t border-[var(--ps-border)] pt-3 space-y-2.5">
          <form onSubmit={(e) => void handleInvite(e)} className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="Invite gate volunteer by email (no billing access)"
              data-testid="event-volunteer-email-input"
              className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
            <button
              type="submit"
              disabled={inviting || !inviteEmail.trim()}
              data-testid="event-volunteer-invite-btn"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-60 cursor-pointer"
            >
              {inviting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
              <span>Invite Volunteer</span>
            </button>
          </form>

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
        </div>
      )}
    </section>
  );
}
