/**
 * v42d — Pure TypeScript Per-Step & Pre-Submit Validator for the 4-Step Vehicle Modal.
 */

import type { SeatLayout } from '@/lib/vehicles/seat-matrix';
import type { VehiclePaymentPolicy } from '@/lib/vehicles/vehicle-options';

export type VehicleModalStepId = 'basics' | 'stand' | 'fares' | 'media';

export const VEHICLE_MODAL_STEPS: ReadonlyArray<{
  id: VehicleModalStepId;
  index: number;
  label: string;
  shortLabel: string;
}> = [
  { id: 'basics', index: 0, label: '1. Basics', shortLabel: 'Basics' },
  { id: 'stand', index: 1, label: '2. Stand', shortLabel: 'Stand' },
  { id: 'fares', index: 2, label: '3. Fares & Seats', shortLabel: 'Fares' },
  { id: 'media', index: 3, label: '4. Media & Features', shortLabel: 'Media' },
];

export interface VehicleFormValidationInput {
  // Step 1: Basics
  hasCategory: boolean;
  requiresSubcategory: boolean;
  hasSubcategory: boolean;
  title: string;
  operatorPhone: string;
  operatorWhatsapp: string;
  sameAsPhone: boolean;
  // Step 2: Stand
  standMode: 'independent' | 'public_stand' | 'booking_counter';
  transportStandId: string;
  counterListingId: string;
  standLocality: string;
  lat: string;
  lng: string;
  // Step 3: Fares & Seats
  unifiedMode: 'intercity_scheduled' | 'local_charter' | 'both';
  paymentPolicy: VehiclePaymentPolicy;
  fixedTokenInr: string;
  advancePercent: string;
  seatLayout: SeatLayout | null;
  seatBuilderActive: boolean;
  rateHourly: string;
  rateDaily: string;
  ratePerKm: string;
  fixedRoutes: Array<{ fare_inr: number; full_vehicle_fare_inr?: number }>;
  // Step 4: Media & Features
  galleryCount: number;
  maxGalleryPhotos: number;
  panoramaCount: number;
  max360Views: number;
  invalidPanoramaUrls: number;
}

export interface VehicleFormValidationResult {
  fieldErrors: Record<string, string>;
  stepErrors: Record<VehicleModalStepId, string[]>;
  allErrors: string[];
  firstInvalidStep: VehicleModalStepId | null;
}

function isValidIndianMobile10(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return /^[6-9]\d{9}$/.test(digits.slice(2));
  }
  return /^[6-9]\d{9}$/.test(digits);
}

export function validateVehicleForm(
  input: VehicleFormValidationInput
): VehicleFormValidationResult {
  const fieldErrors: Record<string, string> = {};
  const stepErrors: Record<VehicleModalStepId, string[]> = {
    basics: [],
    stand: [],
    fares: [],
    media: [],
  };

  const push = (step: VehicleModalStepId, field: string, msg: string) => {
    if (!fieldErrors[field]) fieldErrors[field] = msg;
    stepErrors[step].push(msg);
  };

  // --- Step 1: Basics ---
  if (!input.hasCategory) {
    push('basics', 'category', 'Please select a vehicle category.');
  }
  if (input.requiresSubcategory && !input.hasSubcategory) {
    push('basics', 'subcategory', 'Please select a vehicle subcategory.');
  }
  if (input.title.trim().length < 3) {
    push('basics', 'title', 'Listing title must be at least 3 characters.');
  }
  if (!input.operatorPhone.trim()) {
    push('basics', 'operatorPhone', 'Operator phone number is required.');
  } else if (!isValidIndianMobile10(input.operatorPhone)) {
    push('basics', 'operatorPhone', 'Enter a valid 10-digit Indian mobile number.');
  }
  if (!input.sameAsPhone && input.operatorWhatsapp.trim()) {
    if (!isValidIndianMobile10(input.operatorWhatsapp)) {
      push('basics', 'operatorWhatsapp', 'Enter a valid 10-digit WhatsApp number.');
    }
  }

  // --- Step 2: Stand & Hubs ---
  if (input.standMode === 'public_stand') {
    if (!input.transportStandId.trim()) {
      push('stand', 'transportStandId', 'Select a public stand for this vehicle.');
    }
  } else if (input.standMode === 'booking_counter') {
    if (!input.counterListingId.trim()) {
      push('stand', 'counterListingId', 'Select a booking counter / agency.');
    }
  } else {
    if (input.standLocality.trim().length < 2) {
      push('stand', 'standLocality', 'Stand locality must be at least 2 characters.');
    }
    const latNum = Number(input.lat);
    const lngNum = Number(input.lng);
    if (
      !Number.isFinite(latNum) ||
      !Number.isFinite(lngNum) ||
      Math.abs(latNum) > 90 ||
      Math.abs(lngNum) > 180 ||
      (latNum === 0 && lngNum === 0)
    ) {
      push('stand', 'coords', 'Pin valid stand coordinates on the map.');
    }
  }

  // --- Step 3: Fares & Seats ---
  if (input.paymentPolicy === 'fixed_token_plus_cash') {
    const tok = Number(input.fixedTokenInr);
    if (!input.fixedTokenInr.trim() || !Number.isFinite(tok) || tok <= 0) {
      push('fares', 'fixedTokenInr', 'Fixed token amount must be greater than ₹0.');
    }
  }
  if (input.paymentPolicy === 'percentage_escrow') {
    const pct = Number(input.advancePercent);
    if (!input.advancePercent.trim() || !Number.isFinite(pct) || pct < 5 || pct > 100) {
      push('fares', 'advancePercent', 'Advance percentage must be between 5% and 100%.');
    }
  }

  // Validate Seat Matrix when active (Intercity Scheduled or Both)
  if (input.seatBuilderActive && input.seatLayout) {
    const seatCells = input.seatLayout.cells.filter((c) => c.kind === 'seat');
    const driverCells = input.seatLayout.cells.filter((c) => c.kind === 'driver');
    if (seatCells.length < 1) {
      push('fares', 'seatMatrix', 'Add at least 1 passenger seat in the 2D matrix.');
    }
    if (driverCells.length > 1) {
      push('fares', 'seatMatrix', 'Only 1 Driver cell is allowed in the seat matrix.');
    }
    const seen = new Set<string>();
    const dupes = new Set<string>();
    let hasEmpty = false;
    for (const sc of seatCells) {
      const lbl = (sc.label || '').trim();
      if (!lbl) {
        hasEmpty = true;
        continue;
      }
      const key = lbl.toLowerCase();
      if (seen.has(key)) dupes.add(lbl);
      seen.add(key);
    }
    if (hasEmpty) {
      push('fares', 'seatMatrix', 'Every marked seat must have a non-empty name.');
    }
    if (dupes.size > 0) {
      push(
        'fares',
        'seatMatrix',
        `Duplicate seat name(s): ${Array.from(dupes).join(', ')}. Each seat must be unique.`
      );
    }
  }

  // Validate negative numeric rates
  for (const [k, raw, label] of [
    ['rateHourly', input.rateHourly, 'Hourly rate'],
    ['rateDaily', input.rateDaily, 'Daily charter rate'],
    ['ratePerKm', input.ratePerKm, 'Per-km rate'],
  ] as const) {
    if (raw.trim() !== '') {
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0) {
        push('fares', k, `${label} cannot be negative.`);
      }
    }
  }

  if (input.unifiedMode === 'local_charter' || input.unifiedMode === 'both') {
    const hasHourly = input.rateHourly.trim() !== '' && Number(input.rateHourly) > 0;
    const hasDaily = input.rateDaily.trim() !== '' && Number(input.rateDaily) > 0;
    const hasPerKm = input.ratePerKm.trim() !== '' && Number(input.ratePerKm) > 0;
    const hasRoute = input.fixedRoutes.some(
      (r) => Number(r.fare_inr) > 0 || Number(r.full_vehicle_fare_inr || 0) > 0
    );
    if (!hasHourly && !hasDaily && !hasPerKm && !hasRoute) {
      push(
        'fares',
        'rates',
        'Enter at least one positive fare (Hourly, Daily, Per-Km, or a Fixed Route).'
      );
    }
  }

  // --- Step 4: Media & Features ---
  if (input.maxGalleryPhotos > 0 && input.galleryCount > input.maxGalleryPhotos) {
    push(
      'media',
      'gallery',
      `Photo limit exceeded (${input.galleryCount} / ${input.maxGalleryPhotos}). Remove extra photos.`
    );
  }
  if (input.max360Views >= 0 && input.panoramaCount > input.max360Views) {
    push(
      'media',
      'panoramas',
      `360° tour limit exceeded (${input.panoramaCount} / ${input.max360Views}).`
    );
  }
  if (input.invalidPanoramaUrls > 0) {
    push('media', 'panoramas', 'Remove any empty or invalid 360° scene entries.');
  }

  const allErrors = [
    ...stepErrors.basics,
    ...stepErrors.stand,
    ...stepErrors.fares,
    ...stepErrors.media,
  ];

  const firstInvalidStep =
    stepErrors.basics.length > 0
      ? 'basics'
      : stepErrors.stand.length > 0
        ? 'stand'
        : stepErrors.fares.length > 0
          ? 'fares'
          : stepErrors.media.length > 0
            ? 'media'
            : null;

  return { fieldErrors, stepErrors, allErrors, firstInvalidStep };
}
