'use client';

import React from 'react';
import {
  UnifiedBookingFlow,
  type UnifiedBookingListingSummary,
} from '@/components/bookings/UnifiedBookingFlow';
import type {
  ListingBookingResource,
  ListingHotelProfile,
  ResourceVertical,
} from '@/lib/bookings/types';

export type BookingListingSummary = UnifiedBookingListingSummary;

export interface BookingFlowClientProps {
  listing: BookingListingSummary;
  vertical: ResourceVertical;
  resources: ListingBookingResource[];
  hotelProfile: ListingHotelProfile | null;
  hasActiveEntitlement: boolean;
  isModuleEnabled: boolean;
  hubPauseMessage: string | null;
  initialCheckIn?: string;
  initialCheckOut?: string;
}

/**
 * Compatibility wrapper delegating to the unified booking flow component.
 */
export function BookingFlowClient({
  listing,
  vertical,
  resources,
  hotelProfile,
  hasActiveEntitlement,
  isModuleEnabled,
  hubPauseMessage,
  initialCheckIn,
  initialCheckOut,
}: BookingFlowClientProps) {
  return (
    <UnifiedBookingFlow
      listing={listing}
      listingId={listing.id}
      listingVertical={vertical}
      resources={resources}
      hotelProfile={hotelProfile}
      hasActiveEntitlement={hasActiveEntitlement}
      isModuleEnabled={isModuleEnabled}
      hubPauseMessage={hubPauseMessage}
      initialCheckIn={initialCheckIn}
      initialCheckOut={initialCheckOut}
    />
  );
}

export default BookingFlowClient;
