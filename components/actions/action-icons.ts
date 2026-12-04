import { createElement } from 'react';
import {
  BedDouble,
  Bus,
  CalendarDays,
  Home,
  Landmark,
  MessageCircle,
  Package,
  Phone,
  Printer,
  ShoppingBag,
  Truck,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import type {
  ListingActionIconKey,
  UniversalActionKind,
  UniversalActionTarget,
} from '@/lib/discovery/listing-actions';
import { resolveBookingActionLabel } from '@/lib/discovery/listing-actions';

/** lucide icon for each `resolveListingPrimaryAction().iconKey`. */
export const LISTING_ACTION_ICONS: Record<ListingActionIconKey, LucideIcon> = {
  calendar: CalendarDays,
  bed: BedDouble,
  bus: Bus,
  printer: Printer,
  utensils: UtensilsCrossed,
  'shopping-bag': ShoppingBag,
  home: Home,
  message: MessageCircle,
  phone: Phone,
  landmark: Landmark,
  truck: Truck,
};

const KIND_ICONS: Record<UniversalActionKind, LucideIcon> = {
  pnd: Package,
  booking: CalendarDays,
  print: Printer,
  restaurant: UtensilsCrossed,
  shop: ShoppingBag,
  visit: Home,
  enquiry: MessageCircle,
};

/** Header icon for an open action host. */
export function getUniversalActionIcon(target: UniversalActionTarget): LucideIcon {
  if (target.kind === 'booking') {
    return LISTING_ACTION_ICONS[
      resolveBookingActionLabel(target.listingVertical, target.initialMode).iconKey
    ];
  }
  return KIND_ICONS[target.kind];
}

/** Short subtitle for the host header / collapsed pill. */
export function getUniversalActionSubtitle(target: UniversalActionTarget): string {
  switch (target.kind) {
    case 'booking':
      return resolveBookingActionLabel(target.listingVertical, target.initialMode).label;
    case 'print':
      return 'Order Print';
    case 'restaurant':
      return target.initialView === 'reserve' ? 'Book Table' : 'Menu & Order';
    case 'shop':
      return 'Shop & Order';
    case 'visit':
      return 'Request Site Visit';
    case 'enquiry':
      return 'Send Enquiry';
    case 'pnd':
    default:
      return 'Pick N Drop';
  }
}

/** Renders the header icon for an action target (static component — lint-safe). */
export function UniversalActionGlyph({
  target,
  className,
}: {
  target: UniversalActionTarget;
  className?: string;
}) {
  return createElement(getUniversalActionIcon(target), {
    className,
    'aria-hidden': true,
  });
}
