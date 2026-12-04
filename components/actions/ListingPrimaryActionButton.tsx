'use client';

/**
 * ListingPrimaryActionButton — the ONE primary CTA button every card / summary uses.
 * Label + icon + flow come from `resolveListingPrimaryAction`; the click always calls
 * `useUniversalAction().startAction(...)` (Explore drawer / fullscreen HUD / modal).
 */

import React, { useMemo } from 'react';
import type { Listing } from '@/lib/types';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import {
  resolveListingPrimaryAction,
  toUniversalActionTarget,
  type ListingPrimaryAction,
} from '@/lib/discovery/listing-actions';
import { LISTING_ACTION_ICONS } from '@/components/actions/action-icons';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';

export interface ListingPrimaryActionButtonProps {
  listing: Listing;
  printProfile?: PrintProfileBadgeSummary | null;
  /** Pre-resolved action (skips resolving again). */
  action?: ListingPrimaryAction;
  className: string;
  iconClassName?: string;
  /** Booking override (e.g. Explore centres the map before opening the drawer). */
  onBook?: () => void;
  /** Civic records without a phone → typically "open summary". */
  onCivicFallback?: () => void;
  /** Called after the action was started (e.g. close a summary sheet). */
  onStarted?: () => void;
  testId?: string;
  labelOverride?: string;
}

export function ListingPrimaryActionButton({
  listing,
  printProfile = null,
  action: actionProp,
  className,
  iconClassName = 'h-4 w-4 shrink-0',
  onBook,
  onCivicFallback,
  onStarted,
  testId,
  labelOverride,
}: ListingPrimaryActionButtonProps) {
  const { startAction } = useUniversalAction();
  const action = useMemo(
    () => actionProp ?? resolveListingPrimaryAction(listing, { printProfile }),
    [actionProp, listing, printProfile]
  );
  const Icon = LISTING_ACTION_ICONS[action.iconKey];
  const label = labelOverride ?? action.label;

  if (action.telHref) {
    return (
      <a
        href={action.telHref}
        onClick={(e) => e.stopPropagation()}
        data-testid={testId ?? action.testId}
        data-action-kind={action.kind}
        className={className}
      >
        <Icon className={iconClassName} aria-hidden="true" />
        <span>{label}</span>
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (action.kind === 'civic') {
          onCivicFallback?.();
          return;
        }
        if (action.kind === 'booking' && onBook) {
          onBook();
          onStarted?.();
          return;
        }
        const target = toUniversalActionTarget(listing, action);
        if (target) {
          startAction(target);
          onStarted?.();
        }
      }}
      data-testid={testId ?? action.testId}
      data-action-kind={action.kind}
      className={`${className} cursor-pointer`}
    >
      <Icon className={iconClassName} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

export default ListingPrimaryActionButton;
