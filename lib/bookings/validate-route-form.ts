/**
 * v42e — Pure TypeScript validator for the 3-step Scheduled Route modal.
 */

import type { BusRouteWaypoint, SeatMatrixCell, SeatPricingMode } from '@/lib/bookings/bus-types';

export type RouteModalStepId = 'route' | 'stops' | 'seats';

export const ROUTE_MODAL_STEPS: ReadonlyArray<{
  id: RouteModalStepId;
  index: number;
  label: string;
  shortLabel: string;
}> = [
  { id: 'route', index: 0, label: '1. Route & Fares', shortLabel: 'Route' },
  { id: 'stops', index: 1, label: '2. Stops & Waypoints', shortLabel: 'Stops' },
  { id: 'seats', index: 2, label: '3. Seats & Pricing', shortLabel: 'Seats' },
];

export type RouteSeatConfigMode = 'inherit_vehicle' | 'custom_matrix' | 'per_person';

export interface RouteFormValidationInput {
  routeName: string;
  originCity: string;
  destinationCity: string;
  baseFareInr: string;
  durationHours: string;
  durationMins: string;
  waypoints: BusRouteWaypoint[];
  seatConfigMode: RouteSeatConfigMode;
  pricingMode: SeatPricingMode;
  seatCells: SeatMatrixCell[];
  totalSeats: string;
  hasSeatBuilderAccess: boolean;
}

export interface RouteFormValidationResult {
  fieldErrors: Record<string, string>;
  stepErrors: Record<RouteModalStepId, string[]>;
  allErrors: string[];
  firstInvalidStep: RouteModalStepId | null;
}

export function validateRouteForm(
  input: RouteFormValidationInput
): RouteFormValidationResult {
  const fieldErrors: Record<string, string> = {};
  const stepErrors: Record<RouteModalStepId, string[]> = {
    route: [],
    stops: [],
    seats: [],
  };

  const push = (step: RouteModalStepId, field: string, msg: string) => {
    if (!fieldErrors[field]) fieldErrors[field] = msg;
    stepErrors[step].push(msg);
  };

  // --- Step 1: Route & Fares ---
  const origin = input.originCity.trim();
  const dest = input.destinationCity.trim();
  if (!origin) {
    push('route', 'originCity', 'Select or enter an origin city / stop.');
  }
  if (!dest) {
    push('route', 'destinationCity', 'Select or enter a destination city / stop.');
  }
  if (origin && dest && origin.toLowerCase() === dest.toLowerCase()) {
    push('route', 'destinationCity', 'Destination must be different from Origin.');
  }
  if (input.routeName.trim().length < 2) {
    push('route', 'routeName', 'Route title must be at least 2 characters.');
  }
  const fare = Number(input.baseFareInr);
  if (!input.baseFareInr.trim() || !Number.isFinite(fare) || fare <= 0) {
    push('route', 'baseFareInr', 'Base fare must be greater than ₹0.');
  }
  const hrs = Number(input.durationHours || 0);
  const mins = Number(input.durationMins || 0);
  const totalMins = Math.round(hrs * 60 + mins);
  if (
    !Number.isFinite(hrs) ||
    !Number.isFinite(mins) ||
    hrs < 0 ||
    mins < 0 ||
    mins > 59 ||
    totalMins < 15
  ) {
    push('route', 'duration', 'Enter a valid duration (at least 15 mins; minutes 0–59).');
  }

  // --- Step 2: Stops & Waypoints ---
  const seenStops = new Set<string>();
  let prevOffset = -1;
  for (let i = 0; i < input.waypoints.length; i += 1) {
    const wp = input.waypoints[i];
    const name = (wp.stop_name || '').trim();
    if (!name) {
      push('stops', `wp-${i}-name`, `Waypoint #${i + 1} needs a stop name.`);
      continue;
    }
    const key = name.toLowerCase();
    if (seenStops.has(key)) {
      push('stops', `wp-${i}-name`, `Duplicate stop name "${name}".`);
    }
    seenStops.add(key);

    const off = Number(wp.offset_mins);
    if (!Number.isFinite(off) || off <= 0) {
      push('stops', `wp-${i}-offset`, `"${name}" +Mins must be greater than 0.`);
    } else if (totalMins >= 15 && off >= totalMins) {
      push(
        'stops',
        `wp-${i}-offset`,
        `"${name}" (+${off}m) must be less than total trip duration (${totalMins}m).`
      );
    } else if (prevOffset > 0 && off <= prevOffset) {
      push(
        'stops',
        `wp-${i}-offset`,
        `"${name}" (+${off}m) should be later than the previous stop (+${prevOffset}m).`
      );
    }
    if (Number.isFinite(off) && off > 0) prevOffset = off;

    if (
      wp.segment_fare_from_origin_inr !== null &&
      wp.segment_fare_from_origin_inr !== undefined
    ) {
      const seg = Number(wp.segment_fare_from_origin_inr);
      if (!Number.isFinite(seg) || seg < 0) {
        push('stops', `wp-${i}-fare`, `"${name}" segment fare cannot be negative.`);
      }
    }
  }

  // --- Step 3: Seats & Pricing ---
  if (
    input.seatConfigMode === 'per_person' ||
    input.pricingMode === 'per_person' ||
    !input.hasSeatBuilderAccess
  ) {
    const cap = Number(input.totalSeats);
    if (!Number.isFinite(cap) || cap < 1 || cap > 80) {
      push('seats', 'totalSeats', 'Total seats must be between 1 and 80.');
    }
  } else {
    const seatCells = input.seatCells.filter((c) => c.cell_type === 'seat');
    const driverCells = input.seatCells.filter((c) => c.cell_type === 'driver');
    if (seatCells.length < 1) {
      push('seats', 'seatMatrix', 'Add at least 1 passenger seat to the map.');
    }
    if (driverCells.length > 1) {
      push('seats', 'seatMatrix', 'Only 1 Driver cell is allowed in the seat map.');
    }
    const seenLabels = new Set<string>();
    const dupes = new Set<string>();
    let hasEmpty = false;
    for (const c of seatCells) {
      const lbl = (c.seat_label || '').trim();
      if (!lbl) {
        hasEmpty = true;
        continue;
      }
      const k = lbl.toLowerCase();
      if (seenLabels.has(k)) dupes.add(lbl);
      seenLabels.add(k);
    }
    if (hasEmpty) {
      push('seats', 'seatMatrix', 'Every marked seat must have a label.');
    }
    if (dupes.size > 0) {
      push(
        'seats',
        'seatMatrix',
        `Duplicate seat label(s): ${Array.from(dupes).join(', ')}.`
      );
    }
  }

  const allErrors = [
    ...stepErrors.route,
    ...stepErrors.stops,
    ...stepErrors.seats,
  ];
  const firstInvalidStep =
    stepErrors.route.length > 0
      ? 'route'
      : stepErrors.stops.length > 0
        ? 'stops'
        : stepErrors.seats.length > 0
          ? 'seats'
          : null;

  return { fieldErrors, stepErrors, allErrors, firstInvalidStep };
}
