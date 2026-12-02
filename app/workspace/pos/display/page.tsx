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

        const [listingRes, shopProfRes, restProfRes, printProfRes] = await Promise.all([
          supabase
            .from('listings')
            .select('id, title, locality')
            .eq('id', listingId)
            .maybeSingle(),
          supabase
            .from('listing_shop_profiles')
            .select('payment_policy')
            .eq('listing_id', listingId)
            .maybeSingle(),
          supabase
            .from('listing_restaurant_profiles')
            .select('payment_policy')
            .eq('listing_id', listingId)
            .maybeSingle(),
          supabase
            .from('listing_print_profiles')
            .select('payment_policy')
            .eq('listing_id', listingId)
            .maybeSingle(),
        ]);

        if (listingRes.data) {
          initialListingTitle = listingRes.data.title || initialListingTitle;
          initialLocality = listingRes.data.locality || initialLocality;
        }
        const candidatePolicies = [
          shopProfRes.data?.payment_policy,
          restProfRes.data?.payment_policy,
          printProfRes.data?.payment_policy,
        ];
        for (const rawPolicy of candidatePolicies) {
          if (rawPolicy && typeof rawPolicy === 'object' && !Array.isArray(rawPolicy)) {
            const upi = (rawPolicy as Record<string, unknown>).shop_upi_id;
            if (typeof upi === 'string' && upi.trim()) {
              initialUpiId = upi.trim();
              break;
            }
          }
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
