'use client';

import React from 'react';
import {
  UnifiedBookingModal,
  type UnifiedBookingModalProps,
} from '@/components/bookings/UnifiedBookingModal';

export type UniversalBookingModalProps = UnifiedBookingModalProps;

/**
 * Compatibility wrapper preserving all existing UniversalBookingModal imports
 * while rendering the upgraded UnifiedBookingModal + UnifiedBookingFlow.
 */
export function UniversalBookingModal(props: UniversalBookingModalProps) {
  return <UnifiedBookingModal {...props} />;
}

export default UniversalBookingModal;
