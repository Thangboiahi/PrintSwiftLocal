'use client';

/**
 * /profile "My QR codes" (v40-S1): the Free Basic storefront QR of each published
 * listing the user owns, plus the scanner. Branded kits live in the workspace.
 */

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { QrCode } from 'lucide-react';

import { InlineQrCode } from '@/components/ui/InlineQrCode';
import { HeaderScanButton } from '@/components/scanner/HeaderScanButton';
import { supabase } from '@/lib/supabase/client';
import { buildScanUrl } from '@/lib/scanner/parse-scan-payload';

interface Row {
  id: string;
  title: string;
}

export function ProfileQrCodesCard({ userId }: { userId: string | null | undefined }) {
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void supabase
      .from('listings')
      .select('id, title')
      .eq('owner_id', userId)
      .in('status', ['published', 'approved'])
      .order('created_at', { ascending: false })
      .limit(6)
      .then(({ data }) => {
        if (alive) setRows(((data ?? []) as Row[]).filter((r) => r.id));
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  if (!userId) return null;
  const origin = process.env.NEXT_PUBLIC_SITE_URL || (typeof window !== 'undefined' ? window.location.origin : undefined);

  return (
    <section data-testid="profile-qr-codes-card" className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-extrabold text-[var(--ps-text)]">
          <QrCode className="h-4 w-4 text-[var(--ps-accent)]" /> My QR codes
        </h2>
        <HeaderScanButton className="border border-[var(--ps-border)]" />
      </div>
      {rows === null ? (
        <div className="h-24 rounded-xl dd-shimmer" />
      ) : rows.length === 0 ? (
        <p className="text-xs text-[var(--ps-text-muted)]">
          Booking passes and pickup codes appear in <Link href="/activity" className="font-bold underline">My Activity</Link>. Publish a listing to get its free storefront QR.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {rows.map((r) => (
            <a
              key={r.id}
              href={`/listing/${encodeURIComponent(r.id)}`}
              className="flex flex-col items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-white p-2 text-center"
              data-testid={`profile-qr-${r.id}`}
            >
              <InlineQrCode value={buildScanUrl({ kind: 'listing', listingId: r.id }, origin)} size={120} />
              <span className="line-clamp-2 text-[11px] font-bold text-slate-900">{r.title}</span>
            </a>
          ))}
        </div>
      )}
    </section>
  );
}

export default ProfileQrCodesCard;
