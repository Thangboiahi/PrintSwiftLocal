import React from 'react';
import type { Metadata } from 'next';
import { createClient } from '@supabase/supabase-js';
import { getPublicSupabaseConfig } from '@/lib/env';
import { PosCustomerDisplayClient } from '@/components/workspaces/pos/PosCustomerDisplayClient';

export const metadata: Metadata = {
  title: 'Customer Display · DD oodle POS Counter',
  description: 'Real-time customer-facing checkout screen and UPI payment display.',
};

export default async function PosCustomerDisplayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawId = params?.listingId || params?.listing;
  const listingId =
    typeof rawId === 'string' && rawId.trim() ? rawId.trim() : '';

  let initialListingTitle = 'DD oodle Counter POS';
  let initialLocality = 'Churachandpur';
  let initialUpiId: string | null = null;

  if (listingId) {
    try {
      const { url, anonKey } = getPublicSupabaseConfig();
      if (url && anonKey) {
        const supabase = createClient(url, anonKey, {
          auth: { persistSession: false },
        });

        const { data: listing } = await supabase
          .from('listings')
          .select('id, title, locality, upi_id')
          .eq('id', listingId)
          .maybeSingle();

        if (listing) {
          initialListingTitle = listing.title || initialListingTitle;
          initialLocality = listing.locality || initialLocality;
          initialUpiId = listing.upi_id || null;
        }
      }
    } catch {
      // Fallback to client-side broadcast hydration
    }
  }

  return (
    <PosCustomerDisplayClient
      initialListingId={listingId}
      initialListingTitle={initialListingTitle}
      initialLocality={initialLocality}
      initialUpiId={initialUpiId}
    />
  );
}
