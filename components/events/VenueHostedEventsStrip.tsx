import React from 'react';
import Link from 'next/link';
import { CalendarDays, ExternalLink, Ticket } from 'lucide-react';
import { createServerSupabaseReadClient } from '@/lib/pick-n-drop/fare';

export async function VenueHostedEventsStrip({ listingId }: { listingId: string }) {
  const db = createServerSupabaseReadClient();
  if (!db) return null;

  const { data } = await db
    .from('bulletins')
    .select('id, title, excerpt, ticketing_mode, event_starts_at, image_urls')
    .eq('category', 'event')
    .eq('status', 'published')
    .eq('host_listing_id', listingId)
    .eq('venue_confirm_status', 'confirmed_by_venue')
    .order('event_starts_at', { ascending: true, nullsFirst: false })
    .limit(6);

  const events = (data || []) as Array<{
    id: string;
    title: string;
    excerpt?: string | null;
    ticketing_mode?: string | null;
    event_starts_at?: string | null;
  }>;

  if (events.length === 0) return null;

  return (
    <section
      data-testid="venue-hosted-events-section"
      className="rounded-2xl border border-violet-500/25 bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-violet-600 dark:text-violet-400" />
          <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
            Upcoming Events Hosted Here
          </h2>
        </div>
        <span className="rounded-full bg-violet-500/12 px-2.5 py-0.5 text-[11px] font-bold text-violet-700 dark:text-violet-300">
          {events.length}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {events.map((ev) => {
          const modeLabel =
            ev.ticketing_mode === 'native_ddoodle'
              ? 'DD oodle Tickets'
              : ev.ticketing_mode === 'external_link'
                ? 'External Tickets'
                : 'Open Entry';
          return (
            <Link
              key={ev.id}
              href={`/bulletin?post=${encodeURIComponent(ev.id)}`}
              className="group flex flex-col justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 hover:border-violet-500/60 transition-colors"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-md bg-violet-500/12 px-2 py-0.5 text-[10px] font-bold uppercase text-violet-700 dark:text-violet-300">
                    <Ticket className="h-3 w-3" />
                    {modeLabel}
                  </span>
                  {ev.event_starts_at && (
                    <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      {new Date(ev.event_starts_at).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        timeZone: 'Asia/Kolkata',
                      })}
                    </span>
                  )}
                </div>
                <p className="text-sm font-extrabold text-[var(--ps-text)] group-hover:text-violet-700 dark:group-hover:text-violet-300 line-clamp-2">
                  {ev.title}
                </p>
                {ev.excerpt && (
                  <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2">
                    {ev.excerpt}
                  </p>
                )}
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ps-accent)]">
                View Event &amp; Passes
                <ExternalLink className="h-3 w-3" />
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
