/**
 * Shared plain-English status label formatter for customer account pages
 * and partner/driver workspaces (v38c-part3).
 *
 * Pure constants & helper only — zero workspace/admin imports (v23b safe).
 */

const HUMAN_STATUS_LABELS: Record<string, string> = {
  // Payment & verification states
  awaiting_payment: 'Awaiting Payment',
  pending_payment: 'Awaiting Payment',
  pending_payment_confirm: 'Confirming Payment',
  pending_manual: 'Payment Under Review',
  pending_mediator_verification: 'Payment Under Review',
  payment_submitted: 'Payment Submitted',
  payment_verified: 'Payment Confirmed',
  paid: 'Paid',
  succeeded: 'Paid',
  escrow_held: 'Payment Held',
  escrow_funded: 'Prepaid',
  platform_escrow: 'Protected Payment',
  released: 'Paid Out',
  refunded: 'Refunded',
  partially_refunded: 'Partially Refunded',
  disputed: 'Under Review',
  failed: 'Failed',

  // Booking & reservation states
  soft_hold: 'Slot Held',
  pending: 'Pending',
  pending_review: 'Under Review',
  pending_approval: 'Awaiting Approval',
  confirmed: 'Confirmed',
  checked_in: 'Checked In',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  rejected: 'Declined',
  expired: 'Expired',
  no_show: 'No Show',

  // Pick N Drop & delivery states
  driver_assigned: 'Driver Assigned',
  accepted: 'Driver Assigned',
  en_route_pickup: 'Heading to Pickup',
  pickup_verified: 'Picked Up',
  in_transit: 'On the Way',
  return_in_transit: 'Returning to Pickup',
  dropoff_verified: 'Delivered',
  out_for_delivery: 'Out for Delivery',

  // Print & commerce order states
  pending_quote: 'Awaiting Quote',
  quote_requested: 'Quote Requested',
  quote_sent: 'Quote Ready',
  quote_accepted: 'Quote Accepted',
  quote_declined: 'Quote Declined',
  preparing: 'Preparing',
  printing: 'Printing',
  ready: 'Ready',
  ready_for_pickup: 'Ready for Pickup',
  picked_up: 'Picked Up',
  delivered: 'Delivered',

  // Catalogue & bulletin states
  draft: 'Draft',
  live: 'Live',
  published: 'Live',
  unpublished: 'Hidden',
  archived: 'Archived',
  paused: 'Paused',
  active: 'Active',
};

/**
 * Converts a raw database status enum (e.g. `pending_mediator_verification`, `soft_hold`)
 * into a warm, human-readable label.
 */
export function formatHumanStatus(rawStatus?: string | null): string {
  if (!rawStatus) return 'Pending';
  const normalized = rawStatus.trim().toLowerCase();
  if (!normalized) return 'Pending';
  const mapped = HUMAN_STATUS_LABELS[normalized];
  if (mapped) return mapped;
  return normalized
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}
