'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, CheckCircle2, ExternalLink, Loader2, Sparkles, XCircle } from 'lucide-react';
import { toast } from '@/components/ui/ToastProvider';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

interface HostedEventRow {
  id: string;
  title: string;
  venue_confirm_status: string;
  ticketing_mode: string | null;
  event_starts_at: string | null;
  host_listing_id: string;
  venue_title?: string;
}

export function HostedEventConsentCard({ listingIds }: { listingIds: string[] }) {
  const [events, setEvents] = useState<HostedEventRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured() || listingIds.length === 0) {
      setEvents([]);
      return;
    }
    const { data, error } = await supabase
      .from('bulletins')
      .select('id, title, venue_confirm_status, ticketing_mode, event_starts_at, host_listing_id, listings:host_listing_id(title)')
      .eq('category', 'event')
      .in('host_listing_id', listingIds)
      .in('venue_confirm_status', ['pending_venue_confirm', 'confirmed_by_venue'])
      .order('created_at', { ascending: false })
      .limit(12);

    if (error || !Array.isArray(data)) return;
    setEvents(
      (data as Array<Record<string, unknown>>).map((row) => {
        const lst = row.listings as { title?: string } | null;
        return {
          id: String(row.id),
          title: String(row.title || 'Community Event'),
          venue_confirm_status: String(row.venue_confirm_status || ''),
          ticketing_mode: row.ticketing_mode ? String(row.ticketing_mode) : null,
          event_starts_at: row.event_starts_at ? String(row.event_starts_at) : null,
          host_listing_id: String(row.host_listing_id || ''),
          venue_title: lst?.title || 'Your Venue',
        };
      })
    );
  }, [listingIds]);

  useEffect(() => {
    void load();
  }, [load]);

  const respond = async (eventId: string, action: 'confirm' | 'decline') => {
    setBusyId(eventId);
    try {
      const { error } = await supabase.rpc('venue_respond_hosted_event', {
        p_event_id: eventId,
        p_action: action,
      });
      if (error) {
        toast.error(error.message || 'Could not update hosted event.');
        return;
      }
      toast.success(
        action === 'confirm'
          ? 'Confirmed — event now appears on your venue page.'
          : 'Venue tag detached. Organizer event remains live.'
      );
      await load();
    } finally {
      setBusyId(null);
    }
  };

  if (events.length === 0) return null;

  const pending = events.filter((e) => e.venue_confirm_status === 'pending_venue_confirm');
  const confirmed = events.filter((e) => e.venue_confirm_status === 'confirmed_by_venue');

  return (
    <section
      data-testid="hosted-events-consent-card"
      className="rounded-2xl border border-violet-500/30 bg-[var(--ps-surface)] p-4 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-violet-600 dark:text-violet-400" />
          <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
            Hosted Events at Your Venue
          </h3>
        </div>
        {pending.length > 0 && (
          <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
            {pending.length} pending
          </span>
        )}
      </div>

      {pending.length > 0 && (
        <div className="space-y-2">
          {pending.map((ev) => (
            <div
              key={ev.id}
              data-testid={`hosted-event-request-${ev.id}`}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/8 p-3"
            >
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                  {ev.title}
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Organizer tagged <strong>{ev.venue_title}</strong>
                  {ev.event_starts_at
                    ? ` · ${new Date(ev.event_starts_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' })}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyId === ev.id}
                  onClick={() => void respond(ev.id, 'confirm')}
                  data-testid={`confirm-hosted-event-${ev.id}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                >
                  {busyId === ev.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>Confirm on My Page</span>
                </button>
                <button
                  type="button"
                  disabled={busyId === ev.id}
                  onClick={() => void respond(ev.id, 'decline')}
                  data-testid={`decline-hosted-event-${ev.id}`}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-rose-500 hover:text-rose-600 disabled:opacity-60 cursor-pointer"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>Decline</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {confirmed.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {confirmed.map((ev) => (
            <Link
              key={ev.id}
              href={`/bulletin?post=${encodeURIComponent(ev.id)}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs hover:border-[var(--ps-accent)] transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <CalendarDays className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div className="min-w-0">
                  <p className="font-bold text-[var(--ps-text)] truncate">{ev.title}</p>
                  <p className="text-[10px] text-[var(--ps-text-muted)]">
                    Confirmed on {ev.venue_title}
                  </p>
                </div>
              </div>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
