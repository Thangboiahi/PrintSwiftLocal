import React from 'react';
import Link from 'next/link';
import { Bus, ExternalLink } from 'lucide-react';
import { createServerSupabaseReadClient } from '@/lib/pick-n-drop/fare';

export async function CounterDeparturesSection({ listingId }: { listingId: string }) {
  const db = createServerSupabaseReadClient();
  if (!db) return null;

  const { data } = await db
    .from('vehicle_listings')
    .select('id, title, vehicle_category, booking_mode, rate_daily_inr, total_seats, stand_locality')
    .eq('counter_listing_id', listingId)
    .eq('counter_link_status', 'confirmed_by_counter')
    .eq('is_active', true)
    .order('title', { ascending: true })
    .limit(16);

  const vehicles = (data || []) as Array<{
    id: string;
    title: string;
    vehicle_category?: string | null;
    booking_mode?: string | null;
    rate_daily_inr?: number | null;
    total_seats?: number | null;
    stand_locality?: string | null;
  }>;

  if (vehicles.length === 0) return null;

  return (
    <section
      data-testid="counter-departures-section"
      className="rounded-2xl border border-sky-500/25 bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bus className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
            Departures &amp; Vehicles Operating Here
          </h2>
        </div>
        <span className="rounded-full bg-sky-500/12 px-2.5 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-300">
          {vehicles.length}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {vehicles.map((v) => (
          <Link
            key={v.id}
            href={`/vehicles/${encodeURIComponent(v.id)}`}
            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 hover:border-sky-500/60 transition-colors"
          >
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                {v.title}
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                {(v.vehicle_category || 'vehicle').replace(/_/g, ' ')}
                {v.total_seats ? ` · ${v.total_seats} seats` : ''}
                {v.rate_daily_inr ? ` · ₹${Number(v.rate_daily_inr).toLocaleString('en-IN')}/day` : ''}
              </p>
            </div>
            <ExternalLink className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)]" />
          </Link>
        ))}
      </div>
    </section>
  );
}
