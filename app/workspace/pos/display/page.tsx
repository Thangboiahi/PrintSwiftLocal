import React from 'react';
import type { Metadata } from 'next';
import { createClient } from '@supabase/supabase-js';
import { getPublicSupabaseConfig } from '@/lib/env';
import { isUuid } from '@/lib/payments/types';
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

  if (listingId && isUuid(listingId)) {
    try {
      const { url, anonKey } = getPublicSupabaseConfig();
      if (url && anonKey) {
        const supabase = createClient(url, anonKey, {
          auth: { persistSession: false },
        });

        const [listingRes, shopProfRes] = await Promise.all([
          supabase
            .from('listings')
            .select('id, title, locality')
            .eq('id', listingId)
            .maybeSingle(),
          supabase
            .from('listing_shop_profiles')
            .select('shop_upi_id')
            .eq('listing_id', listingId)
            .maybeSingle(),
        ]);

        if (listingRes.data) {
          initialListingTitle = listingRes.data.title || initialListingTitle;
          initialLocality = listingRes.data.locality || initialLocality;
        }
        if (shopProfRes.data?.shop_upi_id) {
          initialUpiId = String(shopProfRes.data.shop_upi_id);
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
