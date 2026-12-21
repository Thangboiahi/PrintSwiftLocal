import type {
  PaymentFeaturePolicyRow,
  PaymentPolicyScopeType,
} from '@/lib/payments/resolver';

export interface CanonicalPaymentPolicyCatalogItem {
  scope_key: string;
  scope_type: PaymentPolicyScopeType;
  default_label: string;
  group_label: 'Platform Services' | 'Business Types';
  icon_name: string;
  description: string;
  defaults: {
    upi_enabled: boolean;
    manual_enabled: boolean;
    escrow_required: boolean;
    allow_listing_override: boolean;
  };
}

export const CANONICAL_PAYMENT_POLICY_CATALOG: CanonicalPaymentPolicyCatalogItem[] =
  [
    // Platform Services (scope_type: 'feature')
    {
      scope_key: 'pnd',
      scope_type: 'feature',
      default_label: 'Pick N Drop Deliveries & Rides',
      group_label: 'Platform Services',
      icon_name: 'truck',
      description: 'Parcel deliveries, errands, and on-demand driver trips',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: true,
        allow_listing_override: false,
      },
    },
    {
      scope_key: 'vehicles',
      scope_type: 'feature',
      default_label: 'Scheduled Vehicles & Charters',
      group_label: 'Platform Services',
      icon_name: 'car',
      description: 'Taxis, winger/sumo seats, and private vehicle charters',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: true,
        allow_listing_override: false,
      },
    },
    {
      scope_key: 'vehicle_booking',
      scope_type: 'feature',
      default_label: 'Vehicle & Fleet Charter Bookings',
      group_label: 'Platform Services',
      icon_name: 'car',
      description: 'Charter taxis, hill Boleros, hourly/daily rentals & seat holds',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: true,
        allow_listing_override: true,
      },
    },
    {
      scope_key: 'bus_ticket',
      scope_type: 'feature',
      default_label: 'Inter-City Bus & Counter Tickets',
      group_label: 'Platform Services',
      icon_name: 'bus',
      description: 'Express bus routes, seat layouts, and counter bookings',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: true,
        allow_listing_override: true,
      },
    },
    {
      scope_key: 'print_order',
      scope_type: 'feature',
      default_label: 'Print Hub & Document Printing',
      group_label: 'Platform Services',
      icon_name: 'printer',
      description: 'Online document uploads and instant print job checkout',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: true,
      },
    },
    {
      scope_key: 'marketplace',
      scope_type: 'feature',
      default_label: 'Shop & Food Marketplace',
      group_label: 'Platform Services',
      icon_name: 'shopping-bag',
      description: 'Retail basket orders, food ordering, and single-item passes',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: true,
      },
    },
    {
      scope_key: 'bulletin',
      scope_type: 'feature',
      default_label: 'Community Bulletins & Paid Posts',
      group_label: 'Platform Services',
      icon_name: 'megaphone',
      description: 'Paid community notices, announcements, and event flyers',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: false,
      },
    },
    {
      scope_key: 'subscriptions',
      scope_type: 'feature',
      default_label: 'Partner Plans & Add-On Packs',
      group_label: 'Platform Services',
      icon_name: 'badge-percent',
      description: 'Business subscription plans and extra capacity add-on packs',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: false,
      },
    },

    // Business Types (scope_type: 'listing_type')
    {
      scope_key: 'shop_catalogue',
      scope_type: 'listing_type',
      default_label: 'Shops & Retail Stores',
      group_label: 'Business Types',
      icon_name: 'shopping-cart',
      description: 'Local retail stores, boutiques, electronics, and groceries',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: true,
      },
    },
    {
      scope_key: 'restaurant_food',
      scope_type: 'listing_type',
      default_label: 'Restaurants, Cafés & Bakeries',
      group_label: 'Business Types',
      icon_name: 'utensils',
      description: 'Food menus, table bookings, and takeaway orders',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: true,
      },
    },
    {
      scope_key: 'print_digital',
      scope_type: 'listing_type',
      default_label: 'Print & Digital Shops',
      group_label: 'Business Types',
      icon_name: 'printer',
      description: 'Photo studios, offset printers, and cyber cafés',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: true,
      },
    },
    {
      scope_key: 'booking_venue',
      scope_type: 'listing_type',
      default_label: 'Turfs, Halls & Bookable Venues',
      group_label: 'Business Types',
      icon_name: 'calendar',
      description: 'Sports turfs, community halls, clinics, and salons',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: true,
      },
    },
    {
      scope_key: 'hotel_stay',
      scope_type: 'listing_type',
      default_label: 'Hotels, Lodges & Homestays',
      group_label: 'Business Types',
      icon_name: 'bed',
      description: 'Nightly room stays, guest houses, and resorts',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: true,
      },
    },
    {
      scope_key: 'real_estate',
      scope_type: 'listing_type',
      default_label: 'Real Estate & Property Listings',
      group_label: 'Business Types',
      icon_name: 'landmark',
      description: 'Land plots, houses for sale, and rental properties',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: true,
      },
    },
    {
      scope_key: 'general',
      scope_type: 'listing_type',
      default_label: 'General Local Businesses & Services',
      group_label: 'Business Types',
      icon_name: 'store',
      description: 'Local professionals, repair shops, and service directories',
      defaults: {
        upi_enabled: true,
        manual_enabled: true,
        escrow_required: false,
        allow_listing_override: true,
      },
    },
  ];

export function findCatalogItemByKey(
  scopeKey: string
): CanonicalPaymentPolicyCatalogItem | undefined {
  const clean = scopeKey.trim().toLowerCase();
  return CANONICAL_PAYMENT_POLICY_CATALOG.find((c) => c.scope_key === clean);
}

export function summarizePaymentPolicyPlainEnglish(
  policy: Pick<
    PaymentFeaturePolicyRow,
    'upi_enabled' | 'manual_enabled' | 'escrow_required' | 'allow_listing_override'
  >
): string {
  const onlinePart = policy.upi_enabled
    ? policy.escrow_required
      ? 'pay online (Protected UPI Hold)'
      : 'pay online'
    : null;
  const cashPart = policy.manual_enabled
    ? 'pay in cash or directly to the business'
    : null;

  let paymentSentence = '';
  if (onlinePart && cashPart) {
    paymentSentence = `Customers can ${onlinePart} or ${cashPart}.`;
  } else if (onlinePart) {
    paymentSentence = `Customers can ${onlinePart} only (cash/direct payment is turned off).`;
  } else if (cashPart) {
    paymentSentence = `Customers can ${cashPart} only (online payment is turned off).`;
  } else {
    paymentSentence =
      'All payment options are currently turned off — customers cannot complete orders until at least one option is enabled.';
  }

  const ownerSentence = policy.allow_listing_override
    ? 'Business owners can customize this per store.'
    : 'This setting is fixed for all businesses in this category.';

  return `${paymentSentence} ${ownerSentence}`;
}
