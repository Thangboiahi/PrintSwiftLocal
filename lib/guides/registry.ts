/**
 * Unified DD oodle Guides Knowledge Registry (Sprint v38d)
 *
 * Single source of truth for:
 *  - `/guides` (full interactive 8-role + RBAC internal-ops guide hub)
 *  - `<WorkspaceHelpDrawer />` (context-aware slide-over help in workspaces)
 *  - `<AssistantWidget />` (floating help chatbot with embedded guide cards)
 *
 * IMPORTANT (v23b Bundle Isolation):
 *  Pure types, plain-English content, and deterministic helpers ONLY.
 *  ZERO imports from `components/workspaces/**` or `components/admin/**`.
 */

export type PublicOperationalGuideRoleId =
  | 'customer'
  | 'shop_cafe_owner'
  | 'staff_pos'
  | 'print_shop'
  | 'venue_property_host'
  | 'bus_vehicle_operator'
  | 'pnd_driver'
  | 'bulletin_publisher';

export type InternalOpsGuideRoleId =
  | 'mediator'
  | 'hub_manager'
  | 'super_admin';

export type GuideRoleId =
  | PublicOperationalGuideRoleId
  | InternalOpsGuideRoleId;

export type LegacyRoleGuideId =
  | 'visitor'
  | 'owner'
  | 'staff'
  | 'driver'
  | 'mediator'
  | 'hub_manager'
  | 'advertiser'
  | 'super_admin';

export type GuideVisibility = 'public_operational' | 'internal_ops';

export interface GuideChecklistItem {
  id: string;
  label: string;
  detail: string;
  ctaLabel?: string;
  ctaHref?: string;
}

export interface GuideArticle {
  id: string;
  roleId: GuideRoleId;
  title: string;
  shortHint: string;
  category: string;
  flowBadges: string[];
  summary: string;
  steps: string[];
  proTip?: string;
  caution?: string;
  ctaLabel: string;
  ctaHref: string;
  routePrefixes: string[];
  keywords: string[];
}

export interface GuideRule {
  id: string;
  title: string;
  badge: string;
  description: string;
}

export interface GuideFaq {
  id: string;
  question: string;
  answer: string;
  keywords: string[];
  deepLinkUrl?: string;
  deepLinkLabel?: string;
}

export interface GuideRoleDefinition {
  id: GuideRoleId;
  visibility: GuideVisibility;
  title: string;
  shortTitle: string;
  tagline: string;
  audienceBadge: string;
  entryHref: string;
  entryLabel: string;
  keywords: string[];
  quickChecklist: GuideChecklistItem[];
  articles: GuideArticle[];
  rulesAndSafety: GuideRule[];
  faqs: GuideFaq[];
}

export interface GuideUserContext {
  isAuthenticated?: boolean;
  email?: string | null;
  role?: string | null;
  realRole?: string | null;
  isSuperAdmin?: boolean;
  hasOwnerHat?: boolean;
  hasStaffHat?: boolean;
  hasDriverHat?: boolean;
  hasMediatorHat?: boolean;
  hasHubManagerHat?: boolean;
  hasAdvertiserHat?: boolean;
  ownedListingsCount?: number;
  ownedVehiclesCount?: number;
  staffDelegationsCount?: number;
  managedHubsCount?: number;
  bulletinsCount?: number;
  driverActive?: boolean;
}

export interface GuideSearchResult {
  kind: 'article' | 'faq';
  id: string;
  roleId: GuideRoleId;
  roleShortTitle: string;
  visibility: GuideVisibility;
  score: number;
  title: string;
  shortHint: string;
  summary: string;
  steps?: string[];
  proTip?: string;
  caution?: string;
  ctaLabel: string;
  ctaHref: string;
  guideDeepLinkUrl: string;
  article?: GuideArticle;
  faq?: GuideFaq;
}

export const PUBLIC_OPERATIONAL_GUIDE_ORDER: readonly PublicOperationalGuideRoleId[] =
  [
    'customer',
    'shop_cafe_owner',
    'staff_pos',
    'print_shop',
    'venue_property_host',
    'bus_vehicle_operator',
    'pnd_driver',
    'bulletin_publisher',
  ] as const;

export const INTERNAL_OPS_GUIDE_ORDER: readonly InternalOpsGuideRoleId[] = [
  'mediator',
  'hub_manager',
  'super_admin',
] as const;

export const ALL_GUIDE_ROLE_ORDER: readonly GuideRoleId[] = [
  ...PUBLIC_OPERATIONAL_GUIDE_ORDER,
  ...INTERNAL_OPS_GUIDE_ORDER,
] as const;

export const GUIDE_REGISTRY_MAP: Record<GuideRoleId, GuideRoleDefinition> = {
  /* --------------------------------------------------------------------------
   * 1. CUSTOMER (Public Operational)
   * ------------------------------------------------------------------------ */
  customer: {
    id: 'customer',
    visibility: 'public_operational',
    title: 'Customer Guide',
    shortTitle: 'Customer',
    tagline:
      'Find trusted local shops in Lamka, order food and printouts, book turf slots or bus seats, send Pick N Drop parcels, and keep emergency numbers handy offline.',
    audienceBadge: 'Everyday Users',
    entryHref: '/explore',
    entryLabel: 'Open Explore Map',
    keywords: [
      'customer',
      'visitor',
      'lamka',
      'explore',
      'shop',
      'food',
      'print',
      'xerox',
      'pick n drop',
      'bus',
      'turf',
      'futsal',
      'lpg',
      'otp',
      'sangam',
    ],
    quickChecklist: [
      {
        id: 'cust-chk-1',
        label: 'Sign in with Google or Email and finish your profile',
        detail:
          'Add your +91 phone number and neighborhood in Lamka so shops, cafes, and drivers can reach you quickly.',
        ctaLabel: 'Open Profile Setup',
        ctaHref: '/onboarding',
      },
      {
        id: 'cust-chk-2',
        label: 'Browse shops, eateries, and land plots on the map',
        detail:
          'Filter by category, area, or Open Now on Explore. Zoom close on land listings to see plot shapes in Sangam, Sq.Ft, or Acre.',
        ctaLabel: 'Open Explore Map',
        ctaHref: '/explore',
      },
      {
        id: 'cust-chk-3',
        label: 'Know where to find your private pickup and drop codes',
        detail:
          'All your pickup, dropoff, print collection, and bus boarding codes appear inside My Orders & Activity—and stay saved on your phone even if network drops.',
        ctaLabel: 'Open My Orders & Activity',
        ctaHref: '/activity',
      },
      {
        id: 'cust-chk-4',
        label: 'Save 24x7 local emergency helplines for offline access',
        detail:
          'Open the Emergency & Public Helplines page once so verified hospital, ambulance, police, and power numbers stay available offline.',
        ctaLabel: 'Open Helplines',
        ctaHref: '/civic',
      },
    ],
    articles: [
      {
        id: 'cust-explore-shop-food',
        roleId: 'customer',
        title: 'Explore the Map & Order from Local Shops and Cafes',
        shortHint: 'Shops & Food',
        category: 'Explore & Shopping',
        flowBadges: ['Find Place', 'Add to Basket', 'Pick Up or Deliver', 'Track Live'],
        summary:
          'Discover verified businesses across Lamka and place food or grocery orders directly with local owners.',
        steps: [
          'Open Explore to browse places on the map, or open Shop & Food to view live store catalogues and cafe menus.',
          'Filter by neighborhood (such as New Lamka, Rengkai, or Tuibong), category, or Open Now to see places ready right now.',
          'Add items to your basket, choose self-pickup or Pick N Drop doorstep delivery, and pick Counter Pay or UPI.',
          'Follow live order progress in My Orders & Activity and show your collection code when picking up.',
        ],
        proTip:
          'Press and hold anywhere on the Explore map to copy a location pin or start a Pick N Drop trip from that exact spot.',
        ctaLabel: 'Browse Shop & Food',
        ctaHref: '/marketplace',
        routePrefixes: ['/', '/explore', '/marketplace', '/listing'],
        keywords: [
          'lamka',
          'explore',
          'map',
          'shop',
          'food',
          'cafe',
          'restaurant',
          'grocery',
          'menu',
          'order',
          'open now',
          'basket',
          'new lamka',
        ],
      },
      {
        id: 'cust-print-upload',
        roleId: 'customer',
        title: 'Upload PDFs to Print Hub (Private & Auto-Deleted in 48h)',
        shortHint: 'Print & Xerox',
        category: 'Print Hub',
        flowBadges: ['Upload PDF', 'Pick Print Options', 'Pay & Print', '48h Auto-Delete'],
        summary:
          'Send documents or phone photos straight to a nearby print shop without sharing files over personal chat apps.',
        steps: [
          'Open Shop & Food and switch to Print Shops, or open any verified print shop listing and tap Upload & Order Print.',
          'Attach your PDF or images, then select black-and-white or color, single or double-sided, copies, and binding.',
          'Review the instant price estimate (or request a custom quote for special jobs) and confirm your order.',
          'Show your private 6-digit collection code at the counter when collecting, or attach a Pick N Drop rider for doorstep delivery.',
        ],
        proTip:
          'Your files are stored privately, shared with your selected print shop only via temporary links, and automatically deleted 48 hours after pickup.',
        ctaLabel: 'Find a Print Shop',
        ctaHref: '/marketplace?tab=print',
        routePrefixes: ['/marketplace', '/listing', '/activity'],
        keywords: [
          'print',
          'xerox',
          'photocopy',
          'pdf',
          'upload',
          'document',
          'binding',
          'lamination',
          '48h',
          'privacy',
          'delete',
          'collection code',
        ],
      },
      {
        id: 'cust-venues-stays-deposits',
        roleId: 'customer',
        title: 'Book Turfs, Halls, Stays & Pay Advance Deposits',
        shortHint: 'Turf & Stays',
        category: 'Bookings',
        flowBadges: ['Pick Date & Slot', 'Check Deposit', 'Pay & Confirm', 'Check-In OTP'],
        summary:
          'Reserve futsal turfs, community halls, homestays, and hotel rooms with clear slot pricing, Protected UPI booking payments, and private Check-In OTPs.',
        steps: [
          'Open Bookings to browse verified futsal turfs, event halls, and local stays in your town.',
          'Pick your date and available time slot (or check-in and check-out dates for rooms).',
          'Review the total price and advance deposit required to lock the slot. For Protected UPI bookings, your payment stays safely held until you check in.',
          'At arrival, read your private Check-In OTP from My Orders & Activity so the host or staff can mark you Checked In (your Protected UPI booking automatically completes check-in verification; up to 5 attempts are allowed before a 15-minute lockout).',
        ],
        caution:
          'Hosts and staff cannot reset or overwrite your Check-In OTP. Keep it private until arrival, and check the venue cancellation note before confirming.',
        ctaLabel: 'Browse Bookings',
        ctaHref: '/bookings',
        routePrefixes: ['/bookings', '/listing', '/activity'],
        keywords: [
          'turf',
          'futsal',
          'hall',
          'hotel',
          'homestay',
          'stay',
          'room',
          'booking',
          'slot',
          'deposit',
          'advance',
          'check-in',
          'otp',
          'protected payment',
          'protected upi',
        ],
      },
      {
        id: 'cust-bus-seat-map',
        roleId: 'customer',
        title: 'Bus Ticket Booking, Confirmation & 4-Digit Boarding OTP',
        shortHint: 'Bus Seats & Boarding',
        category: 'Buses & Travel',
        flowBadges: ['Tap Seats on Map', 'Pending Payment', 'Confirmed Ticket', '4-Digit Boarding OTP'],
        summary:
          'Book individual seats on scheduled Lamka–Imphal or inter-town buses, Wingers, and Boleros, and board cleanly once confirmed.',
        steps: [
          'Open Buses & Vehicles, select your route and travel date, and tap available seats directly on the visual 2D seat map (or choose Full Vehicle Charter).',
          'After submitting payment, your ticket stays in Pending Payment until payment is approved, which flips the ticket to Confirmed automatically.',
          'Only Confirmed tickets can board—unpaid or pending tickets are rejected at boarding.',
          'At the boarding point, open My Orders & Activity (or your Profile offline copy) and share your platform-generated 4-digit Boarding OTP so the bus owner or staff marks your ticket Boarded.',
        ],
        proTip:
          'Your 4-digit Boarding OTP stays saved offline on your phone inside your Profile so weak signal at the bus stand will not hold you up.',
        caution:
          'Bus owners and staff cannot generate or overwrite your Boarding OTP. Never travel to the stand assuming an unapproved Pending Payment ticket will board.',
        ctaLabel: 'Browse Buses & Vehicles',
        ctaHref: '/vehicles',
        routePrefixes: ['/vehicles', '/bookings', '/activity'],
        keywords: [
          'bus',
          'seat map',
          'seat',
          'winger',
          'bolero',
          'sumo',
          'charter',
          'travel',
          'ticket',
          'pending payment',
          'confirmed',
          'boarded',
          '4-digit',
          'boarding otp',
          'boarding code',
          'otp',
          'imphal',
          'lamka',
        ],
      },
      {
        id: 'cust-pnd-delivery',
        roleId: 'customer',
        title: 'Book Pick N Drop (Parcels, Rides & LPG) with Safe Codes',
        shortHint: 'Pick N Drop',
        category: 'Deliveries & Rides',
        flowBadges: ['Pin Pickup & Drop', 'Choose Vehicle', 'UPI Payment', 'Safe Codes'],
        summary:
          'Send parcels, refill LPG cylinders, or book quick local rides across 5 vehicle sizes with protected payment and pickup/drop codes.',
        steps: [
          'Open Pick N Drop and set your Pickup pin (Point A) and Dropoff pin (Point B) on the map.',
          'Select the service mode (Parcel, Local Ride, or LPG Refill) and choose from 5 local vehicle sizes (Cycle Rickshaw, Scooty, E-Rickshaw, Mini Van, or Pickup Truck).',
          'Pay via UPI and enter your 12-digit transaction reference so Dispatch Mediators, Hub Managers, or Admins can verify payment and assign a verified rider.',
          'Give the Pickup code when handing over the item, and share the Dropoff code ONLY after the rider arrives at the destination.',
        ],
        caution:
          'Never share your Dropoff code over the phone before delivery arrives—entering that code marks the delivery complete.',
        ctaLabel: 'Open Pick N Drop',
        ctaHref: '/explore?mode=pick_n_drop',
        routePrefixes: ['/pick-n-drop', '/explore', '/activity'],
        keywords: [
          'pick n drop',
          'pnd',
          'parcel',
          'delivery',
          'ride',
          'lpg',
          'gas',
          'scooty',
          'rickshaw',
          'bolero',
          'pickup code',
          'dropoff code',
          'otp',
          'upi',
          'utr',
        ],
      },
      {
        id: 'cust-saved-follow-area',
        roleId: 'customer',
        title: 'Saved Bookmarks, Following Shops, My Area & WhatsApp Share',
        shortHint: 'Saved & My Area',
        category: 'Personalize & Share',
        flowBadges: ['Save Anything', 'Auto-Sync on Sign In', 'Follow & My Area', 'Share to WhatsApp'],
        summary:
          'Bookmark favorite places, dishes, shop items, vehicles, and notices—plus filter Explore and Bulletin by your favorite neighborhoods or followed shops.',
        steps: [
          'Tap the bookmark icon on any place, product, dish, vehicle, or bulletin post to save it inside your Saved page with live open/closed and stock badges.',
          'Browsing as a guest? Anything you bookmark before signing in merges into your account automatically the moment you sign in.',
          'Tap Follow on a favorite shop or cafe to get alerts about new offers and filter Explore or Community Bulletin using the Following chip.',
          'Pick 1 to 3 favorite neighborhoods in Settings (My Area) for 1-tap neighborhood filtering, and tap Share on any card to send a clean link directly on WhatsApp.',
        ],
        proTip:
          'Turn on the My Area filter on Explore or Bulletin to see only shops, events, and updates in your everyday neighborhoods.',
        ctaLabel: 'Open Saved',
        ctaHref: '/saved',
        routePrefixes: ['/saved', '/explore', '/bulletin', '/settings'],
        keywords: [
          'saved',
          'bookmarks',
          'guest merge',
          'follow',
          'following',
          'alerts',
          'my area',
          'favorite localities',
          'neighborhood',
          'whatsapp share',
          'share',
        ],
      },
      {
        id: 'cust-offers-policies-referrals',
        roleId: 'customer',
        title: 'Checkout Offers, Store Policies, Protected UPI & Referrals',
        shortHint: 'Offers & Referrals',
        category: 'Savings & Trust',
        flowBadges: ['Available Offers', 'Clear Policies', 'Protected UPI', 'Invite Friends'],
        summary:
          'Save money with 1-tap checkout promos, review every shop’s payment and refund rules before paying, and earn milestone rewards by inviting friends.',
        steps: [
          'Before confirming checkout, open Available Offers to apply active shop discounts or promo codes in a single tap.',
          'Check the clear Payment, Cancellation & Refund policy shown on the item or checkout screen—and look for the Protected UPI badge when your protected payment is held safely until handover.',
          'Open your Profile page to find your personal referral code and tap Share Invite Link on WhatsApp to invite friends or local shop owners.',
          'Track every friend’s progress (Signed Up → First Completed Order or Partner Launch) right inside your Profile Invite & Track card.',
        ],
        ctaLabel: 'View Invite & Track',
        ctaHref: '/profile',
        routePrefixes: ['/profile', '/marketplace', '/bookings', '/listing'],
        keywords: [
          'offers',
          'available offers',
          'promo',
          'discount',
          'coupon',
          'policy',
          'refund policy',
          'cancellation policy',
          'protected payment',
          'protected upi',
          'referral',
          'invite',
          'milestones',
          'rewards',
        ],
      },
      {
        id: 'cust-assistant-reviews-reports',
        roleId: 'customer',
        title: '4-Channel Pocket Hub, Verified Reviews & Reporting Listings',
        shortHint: 'Pocket Hub & Reviews',
        category: 'Help & Community Trust',
        flowBadges: ['Guides · Enquiries · Visits · Support', 'Verified Reviews', '4-Reason Report'],
        summary:
          'Message shops, track property visits, send support ideas, leave honest customer reviews, and flag outdated listings in seconds.',
        steps: [
          'Tap the floating Pocket Hub button on any page to switch between 4 channels: Guides (instant answers), Enquiries (shop chats), Visits (property visit requests), and Support & Ideas (help tickets or feature suggestions).',
          'After visiting or ordering from a business, scroll to Customer Reviews on the listing page to post a star rating and note—you can edit your own review anytime.',
          'Spot a shop that moved, closed down, or has the wrong phone number? Tap Report Issue on the listing and choose from 4 simple reasons: Permanently Closed, Wrong Location, Wrong Phone / Info, or Spam / Duplicate.',
          'Need human help right away? Tap Message Support on WhatsApp inside Pocket Hub to open a direct support chat.',
        ],
        ctaLabel: 'Browse Local Places',
        ctaHref: '/explore',
        routePrefixes: ['/explore', '/listing', '/contact', '/guides'],
        keywords: [
          'pocket hub',
          'chatbot',
          'assistant',
          'enquiries',
          'visits',
          'support',
          'ideas',
          'reviews',
          'rating',
          'verified review',
          'report',
          'flag',
          'wrong phone',
          'closed',
        ],
      },
      {
        id: 'cust-offline-install',
        roleId: 'customer',
        title: 'Install DD oodle App & View Your Offline Passbook',
        shortHint: 'Install & Offline',
        category: 'App & Offline Access',
        flowBadges: ['Install to Home Screen', 'Fast Mobile Load', 'Offline Orders & Codes'],
        summary:
          'Add DD oodle straight to your phone home screen with no app store download needed, and view saved orders and handover codes even when mobile signal drops.',
        steps: [
          'Open Settings (or tap Install App when prompted) to add DD oodle to your Android or iPhone home screen like a native app.',
          'On iPhone Safari, tap the Share icon and choose Add to Home Screen.',
          'Open My Orders & Activity while connected so your active bookings, tickets, and pickup/dropoff codes stay saved in your Offline Passbook.',
          'Even in low-network areas around town, you can still open your Activity Passbook to show your confirmed booking details and codes at the counter or bus stand.',
        ],
        ctaLabel: 'Install App in Settings',
        ctaHref: '/settings',
        routePrefixes: ['/settings', '/activity', '/profile'],
        keywords: [
          'install',
          'app',
          'home screen',
          'pwa',
          'offline',
          'passbook',
          'no internet',
          'low signal',
          'codes',
        ],
      },
    ],
    rulesAndSafety: [
      {
        id: 'cust-rule-codes',
        title: 'Your Handover & Boarding Codes Stay Private',
        badge: 'Customer Only',
        description:
          'Drivers, dispatchers, venue hosts, and bus operators cannot view, generate, or overwrite your private OTPs. Only share each code face-to-face when that step happens.',
      },
      {
        id: 'cust-rule-48h',
        title: '48-Hour Automatic Privacy Deletion',
        badge: 'Private Storage',
        description:
          'Uploaded print files and delivery confirmation photos are stored privately and automatically deleted 48 hours after completion.',
      },
      {
        id: 'cust-rule-cancel',
        title: 'Simple Cancellations & Super Admin Refunds',
        badge: 'Protected UPI',
        description:
          'Unpaid orders cancel immediately in My Orders & Activity. If you already paid by UPI, tap Request Refund—our team verifies handover status and only a Super Admin can issue refunds.',
      },
    ],
    faqs: [
      {
        id: 'cust-faq-directions-qr',
        question: 'How do in-app map directions and QR WhatsApp share cards work?',
        answer:
          'Every Directions button opens the route directly inside Explore with your origin, destination pin, and route line—plus a switch to Pick N Drop or Open in Google Maps. Every Share button shows a branded DD oodle QR card you can send on WhatsApp or download as PNG.',
        keywords: ['directions', 'map', 'route', 'google maps', 'share', 'whatsapp', 'qr', 'qr card'],
        deepLinkUrl: '/explore',
        deepLinkLabel: 'Open Explore Map',
      },
      {
        id: 'cust-faq-live-navigation',
        question: 'How does Turn-by-Turn Live Navigation work inside Explore?',
        answer:
          'Open any route in Explore and tap Start Navigation. You get a full-screen driving, 2-wheeler, or walking HUD with large turn arrows, live ETA and distance, voice guidance (with mute), Heading-Up / North-Up compass toggle, Screen Wake Lock, automatic rerouting if you drift off course, and a quick Google Maps external fallback.',
        keywords: ['live navigation', 'turn by turn', 'navigate', 'start navigation', 'directions', 'voice', 'heading up'],
        deepLinkUrl: '/explore',
        deepLinkLabel: 'Open Explore Map',
      },
      {
        id: 'cust-faq-live-tracking',
        question: 'How do I track live deliveries, intercity buses, or booked vehicles?',
        answer:
          'Once a rider accepts your Pick N Drop order, a bus departs, or a charter vehicle starts your trip, tap Track Live inside Activity, My Tickets & Passes, or your Order Tracker. You can watch the vehicle move live on the map with ETA, upcoming bus stops, and a hill-network freshness indicator. For parcels, tap Share Live ETA to send a private read-only link—live location automatically stops the moment the trip completes.',
        keywords: ['track live', 'live tracking', 'eta', 'bus location', 'rider location', 'share live eta', 'privacy'],
        deepLinkUrl: '/explore?tab=activity',
        deepLinkLabel: 'Open My Orders & Activity',
      },
      {
        id: 'cust-faq-study-hall',
        question: 'How do multi-floor study hall 2D desk bookings work?',
        answer:
          'Open any study hall on Bookings to pick a floor or room, view amenities (AC, Wi-Fi, power), and choose your exact desk on the interactive 2D map. Day, weekly, and monthly passes automatically block duplicate bookings for that desk.',
        keywords: ['study hall', 'desk', '2d', 'seat map', 'reading room', 'monthly pass'],
        deepLinkUrl: '/bookings',
        deepLinkLabel: 'Browse Study Halls',
      },
      {
        id: 'cust-faq-otp',
        question: 'Where do I find my pickup, dropoff, print, venue check-in, or 4-digit bus boarding OTP?',
        answer:
          'Open My Orders & Activity to see the active OTP on your confirmed order, booking, or ticket. If your mobile data is weak, open your Profile page to view your offline-saved codes.',
        keywords: ['otp', 'code', 'pickup', 'dropoff', 'boarding', 'check-in', 'offline', 'activity'],
        deepLinkUrl: '/activity',
        deepLinkLabel: 'Open My Orders & Activity',
      },
      {
        id: 'cust-faq-bus-boarding',
        question: 'Why does my bus ticket say Pending Payment and when can I board?',
        answer:
          'New bus tickets stay in Pending Payment until payment is approved, which flips the ticket to Confirmed automatically. Only Confirmed tickets can board—unpaid tickets are rejected. At boarding, share your platform-generated 4-digit Boarding OTP so the bus owner or staff marks your ticket Boarded.',
        keywords: ['bus', 'ticket', 'pending payment', 'confirmed', 'boarded', 'boarding otp', '4-digit'],
        deepLinkUrl: '/activity',
        deepLinkLabel: 'Check Ticket Status',
      },
      {
        id: 'cust-faq-realestate',
        question: 'How do I see land plot sizes in Sangam and contact the owner?',
        answer:
          'Open Explore, filter by Real Estate, and zoom in close to see the drawn plot outline and size in Sangam, Sq.Ft, or Acre. If the owner keeps their number private until approval, tap Request Site Visit—their Call button unlocks as soon as they accept.',
        keywords: ['sangam', 'plot', 'land', 'real estate', 'site visit', 'phone', 'owner'],
        deepLinkUrl: '/explore',
        deepLinkLabel: 'Explore Properties',
      },
      {
        id: 'cust-faq-refund',
        question: 'What if I need to cancel a Pick N Drop, venue, or bus booking after paying by UPI?',
        answer:
          'Open the booking inside My Orders & Activity and tap Cancel / Request Refund. Dispatch Mediators or Hub Managers verify trip or booking status and escalate the request, while only a Super Admin can issue refunds.',
        keywords: ['cancel', 'refund', 'upi', 'utr', 'booking', 'pick n drop', 'super admin'],
        deepLinkUrl: '/activity',
        deepLinkLabel: 'Track & Manage Orders',
      },
      {
        id: 'cust-faq-saved-merge',
        question: 'Will I lose my Saved bookmarks if I saved places before signing in?',
        answer:
          'No! Everything you bookmark as a guest (places, dishes, products, vehicles, and notices) merges automatically into your Saved list as soon as you sign in.',
        keywords: ['saved', 'bookmarks', 'guest', 'merge', 'sign in', 'lost'],
        deepLinkUrl: '/saved',
        deepLinkLabel: 'Open Saved',
      },
      {
        id: 'cust-faq-referrals',
        question: 'How do Referrals and Milestone Rewards work?',
        answer:
          'Share your personal invite link from your Profile page on WhatsApp. As your friends sign up and complete their first order—or launch a verified business—each milestone lights up automatically on your Profile Invite & Track card.',
        keywords: ['referral', 'invite', 'reward', 'milestone', 'whatsapp', 'profile'],
        deepLinkUrl: '/profile',
        deepLinkLabel: 'Open Invite & Track',
      },
      {
        id: 'cust-faq-offline',
        question: 'Can I still view my order or bus ticket if my mobile data drops?',
        answer:
          'Yes. Active orders, bookings, and handover codes saved in your Activity Passbook stay readable even when your network is weak or offline. Installing DD oodle to your home screen makes reopening it even faster.',
        keywords: ['offline', 'passbook', 'install', 'app', 'signal', 'network', 'codes'],
        deepLinkUrl: '/activity',
        deepLinkLabel: 'Open Activity Passbook',
      },
    ],
  },

  /* --------------------------------------------------------------------------
   * 2. SHOP & CAFE OWNER (Public Operational)
   * ------------------------------------------------------------------------ */
  shop_cafe_owner: {
    id: 'shop_cafe_owner',
    visibility: 'public_operational',
    title: 'Shop & Cafe Owner Guide',
    shortTitle: 'Shop & Cafe Owner',
    tagline:
      'Set up your local storefront or restaurant, keep hours and menus fresh, manage incoming orders, unlock the POS counter, and invite trusted staff.',
    audienceBadge: 'Merchants & Eateries',
    entryHref: '/workspace/owner',
    entryLabel: 'Open Owner Workspace',
    keywords: [
      'owner',
      'shop',
      'cafe',
      'restaurant',
      'merchant',
      'storefront',
      'menu',
      'catalogue',
      'hours',
      'table booking',
      'pos',
      'staff',
      'plan',
      'lamka',
    ],
    quickChecklist: [
      {
        id: 'owner-chk-1',
        label: 'Create your business listing with exact map pin and hours',
        detail:
          'Add your shop name, neighborhood, +91 phone, opening hours for each day of the week, and clear photos.',
        ctaLabel: 'Open Owner Workspace',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'owner-chk-2',
        label: 'Add products or cafe dishes with prices and stock',
        detail:
          'Build your live catalogue or food menu so customers can browse and order directly from Shop & Food.',
        ctaLabel: 'Manage Storefront',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'owner-chk-3',
        label: 'Choose your payment options and dine-in settings',
        detail:
          'Turn on Counter Pay or Direct Shop UPI, and toggle table booking if you run a cafe or restaurant.',
        ctaLabel: 'Configure Shop Settings',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'owner-chk-4',
        label: 'Invite counter or kitchen staff with tailored access',
        detail:
          'Delegate order handling or POS billing to your team without sharing your owner login.',
        ctaLabel: 'Manage Team',
        ctaHref: '/workspace/owner',
      },
    ],
    articles: [
      {
        id: 'owner-storefront-hours',
        roleId: 'shop_cafe_owner',
        title: 'Storefront Setup, Daily Opening Hours & Live Status',
        shortHint: 'Store Setup',
        category: 'Storefront Setup',
        flowBadges: ['Core Details', 'Pin Location', 'Daywise Hours', 'Go Live'],
        summary:
          'Launch a verified shop or cafe profile so local customers know exactly where you are and when you are open.',
        steps: [
          'Open your Owner Workspace and tap New Listing to enter your shop name, category, neighborhood, and contact number.',
          'Pin your exact storefront entrance on the map so Pick N Drop riders and walk-in customers find you without calling for directions.',
          'Set day-by-day opening and closing hours (or mark Sunday closed) so the Open Now badge updates automatically.',
          'Upload a bright cover banner and storefront photos, then submit for quick local verification.',
        ],
        proTip:
          'Need a quick break during the day? Use the temporary pause switch in your workspace to stop new incoming orders without editing your weekly schedule.',
        ctaLabel: 'Open Owner Workspace',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/onboarding'],
        keywords: [
          'storefront',
          'setup',
          'hours',
          'opening hours',
          'open now',
          'listing',
          'create business',
          'shop',
          'cafe',
          'lamka',
        ],
      },
      {
        id: 'owner-menu-catalogue',
        roleId: 'shop_cafe_owner',
        title: 'Live Menu, Product Catalogue & Table Booking Toggle',
        shortHint: 'Menu & Items',
        category: 'Catalogue & Dining',
        flowBadges: ['Add Items', 'Set Prices', 'Stock & Veg Tags', 'Table Bookings'],
        summary:
          'Keep your shop shelves and restaurant menu up to date so shoppers only order what is actually available.',
        steps: [
          'Open your listing inside Owner Workspace and go to the Products or Restaurant Menu tab.',
          'Add item names, categories, prices in rupees, veg/non-veg tags (for food), and clean photos.',
          'Mark sold-out items unavailable with one tap so customers never order out-of-stock dishes or goods.',
          'If you host dine-in guests, turn on the Table Booking option and set your seating capacity so customers can reserve tables ahead.',
        ],
        ctaLabel: 'Manage Menu & Stock',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/marketplace'],
        keywords: [
          'menu',
          'catalogue',
          'products',
          'dishes',
          'food',
          'cafe',
          'restaurant',
          'dine-in',
          'table booking',
          'stock',
        ],
      },
      {
        id: 'owner-live-orders-pos',
        roleId: 'shop_cafe_owner',
        title: 'Handling Live Online Orders, POS Access & Plans',
        shortHint: 'Orders & Plans',
        category: 'Orders & Billing',
        flowBadges: ['Accept Order', 'Prepare', 'Handover', 'Plans & Trials'],
        summary:
          'Track online orders from acceptance to handover and unlock the built-in POS counter desk for walk-in billing.',
        steps: [
          'Check the Shop & Kitchen Desk in your Owner Workspace whenever a new online order alert arrives.',
          'Accept the order, update status as Preparing and Ready, and verify the customer collection code at pickup (or hand off to the assigned Pick N Drop rider).',
          'For walk-in billing with Cash, UPI, Card, or Split payment, open POS Counter—walk-in POS sales deduct inventory directly with no OTP and no escrow.',
          'Every owner starts free; check Plans & Billing in your workspace to start a one-time free trial or upgrade to a Pro plan that includes full POS access.',
        ],
        caution:
          'If a paid plan expires, your business data stays safe—extra items simply pause from public feeds until you renew.',
        ctaLabel: 'Open POS & Billing',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/workspace/pos', '/pricing'],
        keywords: [
          'orders',
          'pos',
          'billing',
          'counter',
          'plan',
          'pricing',
          'trial',
          'upgrade',
          'subscription',
          'entitlement',
        ],
      },
      {
        id: 'owner-pos-counter-sales',
        roleId: 'shop_cafe_owner',
        title: 'POS Counter Sales (Walk-In Cash, UPI, Card & Split)',
        shortHint: 'POS Counter Sales',
        category: 'POS Counter',
        flowBadges: ['Open POS Counter', 'Add Items or Scan', 'Cash / UPI / Card / Split', 'Auto Stock Deduction'],
        summary:
          'Ring up walk-in shop and restaurant sales directly from the POS counter desk with instant order completion and live stock deduction.',
        steps: [
          'Authorized shop or restaurant owners (and delegated counter staff) open the POS Counter desk inside their workspace.',
          'Tap catalogue items, restaurant dishes, or scan product barcodes to add walk-in purchases to the bill.',
          'Collect payment via Cash, UPI, Card, or Split payment across methods and confirm the sale.',
          'The POS automatically records a completed order and deducts live inventory stock immediately.',
        ],
        caution:
          'No OTP and no escrow are used for in-person POS counter sales—every walk-in sale completes directly at the counter.',
        ctaLabel: 'Open POS Counter',
        ctaHref: '/workspace/pos',
        routePrefixes: ['/workspace/pos', '/workspace/owner', '/workspace/staff'],
        keywords: [
          'pos',
          'pos counter',
          'counter sales',
          'walk-in',
          'cash',
          'upi',
          'card',
          'split',
          'inventory',
          'stock',
          'no otp',
          'no escrow',
          'restaurant',
          'shop',
        ],
      },
      {
        id: 'owner-staff-delegation',
        roleId: 'shop_cafe_owner',
        title: 'Delegating Counter & Kitchen Duties to Staff',
        shortHint: 'Add Staff',
        category: 'Team Access',
        flowBadges: ['Invite by Email', 'Pick Permissions', 'Staff Accepts', 'Revoke Anytime'],
        summary:
          'Give employees their own Staff Desk login so they can run the counter or kitchen while your billing and account settings stay protected.',
        steps: [
          'Open the Team & Staff section inside your Owner Workspace.',
          'Enter your staff member’s email address and pick the exact business and permissions they need (such as managing orders, updating stock, running the POS counter, handling booking check-ins, or replying to customer reviews).',
          'Your staff member accepts the invite in one tap from their notification bell or Staff Desk, and they can also leave a shop team cleanly anytime if they change jobs.',
          'Pause or remove a staff member’s access anytime in one tap—changes apply immediately.',
        ],
        ctaLabel: 'Manage Team Access',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/workspace/staff'],
        keywords: [
          'staff',
          'team',
          'invite',
          'accept invite',
          'leave team',
          'delegation',
          'permissions',
          'employee',
          'cashier',
          'kitchen',
        ],
      },
      {
        id: 'owner-pause-reviews-claim',
        roleId: 'shop_cafe_owner',
        title: '1-Tap Shop Pause, Review Manager & Claiming a Business',
        shortHint: 'Pause, Reviews & Claim',
        category: 'Daily Operations',
        flowBadges: ['Master Shop Pause', 'Reply to Reviews', 'Claim Business'],
        summary:
          'Pause incoming orders in one tap during rush hours, reply professionally to customer reviews, or claim an existing storefront already on the map.',
        steps: [
          'Busy in the kitchen or stepping out briefly? Flip the Open / Paused status switch on your storefront (with optional 30-minute, 1-hour, or rest-of-day timers) so customers see a clear Paused badge and cannot place orders you cannot fulfill.',
          'Open the Reviews tab in Owner Workspace (Review Manager) to read verified customer ratings, post public owner replies, or flag abusive/fake reviews for moderation.',
          'Already see your shop on DD oodle before creating an account? Open the listing page and tap Claim This Business—submit simple ownership proof so your Hub Manager can hand over full control to you.',
        ],
        proTip:
          'Replying warmly to customer reviews builds local trust and encourages repeat orders.',
        ctaLabel: 'Open Review Manager',
        ctaHref: '/workspace/owner?tab=reviews',
        routePrefixes: ['/workspace/owner', '/listing'],
        keywords: [
          'pause',
          'shop pause',
          'closed',
          'busy',
          'open closed',
          'reviews',
          'review manager',
          'reply review',
          'claim',
          'claim business',
          'ownership',
        ],
      },
      {
        id: 'owner-offers-policies',
        roleId: 'shop_cafe_owner',
        title: 'Running Checkout Offers & Setting Clear Store Policies',
        shortHint: 'Offers & Policies',
        category: 'Promotions & Trust',
        flowBadges: ['Create Offer', 'Shows in Checkout', 'Clear Refund Rules'],
        summary:
          'Attract repeat shoppers with discounts that surface automatically under Available Offers at checkout, and set clear cancellation and refund expectations.',
        steps: [
          'Open Offers & Promos in Owner Workspace to set percentage or flat rupee discounts with a start/end date and optional minimum bill.',
          'Active offers appear automatically inside the customer’s Available Offers drawer at checkout—no complicated codes needed.',
          'Set a default Store Payment, Cancellation & Refund policy (or customize rules on individual items/services) so customers always know what to expect before ordering.',
        ],
        ctaLabel: 'Open Owner Workspace',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/pricing'],
        keywords: [
          'offer',
          'promo',
          'discount',
          'available offers',
          'policy',
          'refund policy',
          'cancellation',
          'payment policy',
        ],
      },
    ],
    rulesAndSafety: [
      {
        id: 'owner-rule-commission',
        title: '0% Commission on Direct Shop & POS Sales',
        badge: 'Keep 100%',
        description:
          'Walk-in POS counter sales (Cash, UPI, Card, or Split) and direct shop orders use zero OTP and zero escrow—DD oodle never takes a cut from your store or menu sales.',
      },
      {
        id: 'owner-rule-plan',
        title: 'Safe Renewal Without Data Loss',
        badge: 'No Lost Work',
        description:
          'If a trial or paid plan ends, your listings, menu items, and history stay safely saved in your workspace and go live again the moment you renew.',
      },
    ],
    faqs: [
      {
        id: 'owner-faq-pos',
        question: 'How do POS Counter walk-in sales handle OTPs, escrow, and stock?',
        answer:
          'POS Counter sales support Cash, UPI, Card, or Split payments, automatically record a completed order, and deduct live inventory stock right away. No OTP and no escrow are used for in-person POS sales.',
        keywords: ['pos', 'otp', 'escrow', 'cash', 'upi', 'card', 'split', 'stock', 'counter'],
        deepLinkUrl: '/workspace/pos',
        deepLinkLabel: 'Open POS Counter',
      },
      {
        id: 'owner-faq-staff',
        question: 'Can my cashier or cook manage orders without seeing my billing settings?',
        answer:
          'Yes. Invite them from the Team section in Owner Workspace and choose only the permissions they need. Only owners can edit plans, payouts, or delete listings.',
        keywords: ['staff', 'cashier', 'cook', 'permissions', 'billing'],
        deepLinkUrl: '/workspace/owner',
        deepLinkLabel: 'Open Owner Workspace',
      },
    ],
  },

  /* --------------------------------------------------------------------------
   * 3. STAFF & POS OPERATOR (Public Operational)
   * ------------------------------------------------------------------------ */
  staff_pos: {
    id: 'staff_pos',
    visibility: 'public_operational',
    title: 'Staff & POS Operator Guide',
    shortTitle: 'Staff & POS',
    tagline:
      'Run the shop counter, restaurant desk, or venue check-ins smoothly—ring up Cash, UPI, Card, or Split POS sales, reconcile shifts, and handle orders accurately.',
    audienceBadge: 'Cashiers & Counter Staff',
    entryHref: '/workspace/staff',
    entryLabel: 'Open Staff Desk',
    keywords: [
      'staff',
      'pos',
      'pos counter',
      'shift',
      'cash',
      'upi',
      'card',
      'split payment',
      'barcode',
      'scanner',
      'kitchen',
      'counter',
      'handoff',
      'receipt',
      'no otp',
      'no escrow',
    ],
    quickChecklist: [
      {
        id: 'staff-chk-1',
        label: 'Accept your shop invitation from Notifications',
        detail:
          'Once the owner invites your email, tap Accept in your notification bell to unlock your Staff Desk.',
        ctaLabel: 'Open Staff Desk',
        ctaHref: '/workspace/staff',
      },
      {
        id: 'staff-chk-2',
        label: 'Open your POS shift with the starting cash float',
        detail:
          'Count the cash in the drawer at the start of your shift and enter the opening amount before ringing up walk-in sales.',
        ctaLabel: 'Open POS Counter',
        ctaHref: '/workspace/pos',
      },
      {
        id: 'staff-chk-3',
        label: 'Ring up Cash, UPI, Card, or Split counter sales',
        detail:
          'Use a barcode scanner or item grid at the POS counter—completed walk-in sales deduct stock automatically with no OTP and no escrow.',
        ctaLabel: 'Launch POS Counter',
        ctaHref: '/workspace/pos',
      },
      {
        id: 'staff-chk-4',
        label: 'Reconcile and close your shift at day end',
        detail:
          'Enter the final cash count when finishing your shift so the owner sees an exact summary of cash, UPI, card, and total sales.',
        ctaLabel: 'Open Staff Desk',
        ctaHref: '/workspace/staff',
      },
    ],
    articles: [
      {
        id: 'staff-pos-counter-sales',
        roleId: 'staff_pos',
        title: 'POS Counter Sales (Cash, UPI, Card & Split Billing)',
        shortHint: 'POS Counter Sales',
        category: 'POS Counter',
        flowBadges: ['Open POS Desk', 'Select or Scan Items', 'Cash / UPI / Card / Split', 'Instant Stock Update'],
        summary:
          'Authorized shop and restaurant staff ring up walk-in sales directly from the POS counter desk with automatic order logging and stock deduction.',
        steps: [
          'Open the POS Counter desk for your authorized shop or restaurant inside Staff Desk.',
          'Add walk-in items by tapping dishes/products or scanning barcodes—customer displays update live.',
          'Select Cash, UPI, Card, or Split payment (dividing the bill across payment modes) and confirm checkout.',
          'The sale automatically records a completed order and deducts live inventory stock immediately.',
        ],
        caution:
          'No OTP and no escrow are used for in-person POS counter sales. Only online deliveries, bus tickets, and venue/hotel bookings use OTP verification.',
        ctaLabel: 'Launch POS Counter',
        ctaHref: '/workspace/pos',
        routePrefixes: ['/workspace/pos', '/workspace/pos/display', '/workspace/staff'],
        keywords: [
          'pos',
          'pos counter',
          'counter',
          'walk-in',
          'cash',
          'upi',
          'card',
          'split',
          'inventory',
          'stock',
          'no otp',
          'no escrow',
          'restaurant',
          'shop',
        ],
      },
      {
        id: 'staff-pos-shift',
        roleId: 'staff_pos',
        title: 'Opening & Closing POS Shifts and Cash Reconciliation',
        shortHint: 'POS Shifts',
        category: 'Shift Management',
        flowBadges: ['Count Float', 'Open Shift', 'Ring Sales', 'Close & Verify'],
        summary:
          'Keep every rupee accounted for from morning opening to evening closing with clean shift summaries.',
        steps: [
          'Open the POS Counter from your Staff Desk and select the shop you are working at.',
          'Tap Open Shift and enter the exact starting cash in your drawer (for example, ₹1,000 in change).',
          'At the end of your shift, tap Close Shift, count the physical cash in the drawer, and enter the closing amount.',
          'Review the expected vs counted cash summary and add a short handover note for the owner or next cashier.',
        ],
        proTip:
          'Always close your shift before handing the counter to another staff member so each cashier’s cash drawer stays clearly separated.',
        ctaLabel: 'Open POS Counter',
        ctaHref: '/workspace/pos',
        routePrefixes: ['/workspace/pos', '/workspace/staff'],
        keywords: [
          'pos',
          'shift',
          'open shift',
          'close shift',
          'cash',
          'drawer',
          'float',
          'reconcile',
          'cashier',
        ],
      },
      {
        id: 'staff-pos-barcode-split',
        roleId: 'staff_pos',
        title: 'Barcode Scanning, Customer Display & Split Checkout',
        shortHint: 'Scan & Bill',
        category: 'Counter Checkout',
        flowBadges: ['Scan or Tap Item', 'Review Cart', 'Cash / UPI / Card / Split', 'Print Receipt'],
        summary:
          'Check out walk-in shoppers quickly using a barcode scanner or touch grid, including Card and Split Cash + UPI payments.',
        steps: [
          'Scan any product barcode with your USB/Bluetooth scanner (or search by product name/SKU) to add it instantly to the cart.',
          'Adjust quantities or apply an authorized item discount if needed; connected customer displays update live.',
          'Tap Checkout and choose Cash, UPI, Card, or Split Payment (entering each portion so the total matches).',
          'Confirm the sale to record a completed order and deduct shop stock automatically—no OTP or escrow is needed.',
        ],
        ctaLabel: 'Launch POS Counter',
        ctaHref: '/workspace/pos',
        routePrefixes: ['/workspace/pos', '/workspace/pos/display'],
        keywords: [
          'barcode',
          'scanner',
          'sku',
          'pos',
          'split',
          'cash',
          'upi',
          'card',
          'checkout',
          'receipt',
          'customer display',
        ],
      },
      {
        id: 'staff-kitchen-handoff-paused',
        roleId: 'staff_pos',
        title: 'Kitchen/Pickup Handoffs & Handling Shop-Closed Pause States',
        shortHint: 'Order Handoff',
        category: 'Fulfillment',
        flowBadges: ['Check Queue', 'Mark Ready', 'Verify Code', 'Pause Status'],
        summary:
          'Move online shop and kitchen orders cleanly from prep to pickup and understand what happens if the owner pauses the shop.',
        steps: [
          'Accept your shop team invitation from Notifications (or your Staff Desk banner) to start working—if you ever switch jobs, you can tap Leave Team cleanly anytime.',
          'Open your Staff Desk to view incoming online orders for your assigned shop or cafe, and move each order from Accepted → Preparing → Ready for Pickup.',
          'Ask walk-in customers or Pick N Drop riders for the handover code before releasing the bag, and reply to customer reviews if the owner granted you review access.',
          'If the owner pauses the shop or their business plan needs renewal, your Staff Desk shows a calm paused notice—no work is lost and access resumes automatically once reopened or renewed.',
        ],
        caution:
          'Only actions granted by the shop owner appear in your desk. Ask the owner if you need extra permissions like editing prices, booking check-ins, or replying to reviews.',
        ctaLabel: 'Open Staff Desk',
        ctaHref: '/workspace/staff',
        routePrefixes: ['/workspace/staff'],
        keywords: [
          'kitchen',
          'pickup',
          'handoff',
          'order',
          'ready',
          'paused',
          'closed',
          'accept invite',
          'leave team',
          'plan renewal',
          'staff desk',
        ],
      },
    ],
    rulesAndSafety: [
      {
        id: 'staff-rule-scope',
        title: 'Scoped to Assigned Businesses Only',
        badge: 'Role Safe',
        description:
          'You only see orders, stock, booking check-ins, and POS shifts for businesses where the owner invited you. Owner billing and deletion controls stay locked.',
      },
      {
        id: 'staff-rule-pause',
        title: 'Automatic Pause When Store Is Closed or Plan Expires',
        badge: 'Owner Controlled',
        description:
          'If an owner pauses their shop or their business plan needs renewal, staff actions pause cleanly with a clear notice until the store reopens or renews.',
      },
    ],
    faqs: [
      {
        id: 'staff-faq-paused',
        question: 'Why does my Staff Desk say the shop is paused or waiting for plan renewal?',
        answer:
          'This means the shop owner has temporarily paused orders, closed the listing, or needs to renew their business plan. Your staff profile stays intact and resumes automatically as soon as the owner reopens or renews.',
        keywords: ['paused', 'closed', 'disabled', 'staff', 'plan', 'renewal'],
        deepLinkUrl: '/workspace/staff',
        deepLinkLabel: 'Open Staff Desk',
      },
      {
        id: 'staff-faq-leave',
        question: 'How do I accept a staff invitation or leave a shop team?',
        answer:
          'When an owner invites your email, tap Accept in your notification bell or Staff Desk banner. If you no longer work at that shop, open your Staff Desk team card and tap Leave Team anytime.',
        keywords: ['invite', 'accept', 'leave', 'quit', 'team', 'staff'],
        deepLinkUrl: '/workspace/staff',
        deepLinkLabel: 'Open Staff Desk',
      },
      {
        id: 'staff-faq-split',
        question: 'Which payment modes work at the POS Counter, and do walk-in sales need an OTP?',
        answer:
          'The POS Counter supports Cash, UPI, Card, and Split payments. Confirming the sale records a completed order and deducts live inventory stock immediately—no OTP and no escrow apply to in-person POS sales.',
        keywords: ['split', 'cash', 'upi', 'card', 'pos', 'payment', 'otp', 'escrow'],
        deepLinkUrl: '/workspace/pos',
        deepLinkLabel: 'Open POS Counter',
      },
    ],
  },

  /* --------------------------------------------------------------------------
   * 4. PRINT SHOP (Public Operational)
   * ------------------------------------------------------------------------ */
  print_shop: {
    id: 'print_shop',
    visibility: 'public_operational',
    title: 'Print Shop Guide',
    shortTitle: 'Print Shop',
    tagline:
      'Set transparent paper and binding rates, handle instant and custom print quotes, download customer PDFs safely, and release orders with collection codes or riders.',
    audienceBadge: 'Print & Xerox Centers',
    entryHref: '/workspace/owner',
    entryLabel: 'Open Print Desk',
    keywords: [
      'print',
      'xerox',
      'photocopy',
      'pdf',
      'binding',
      'lamination',
      'quote',
      'rates',
      '48h',
      'collection code',
      'pick n drop',
      'lamka',
    ],
    quickChecklist: [
      {
        id: 'print-chk-1',
        label: 'Enable Print Orders and set per-page rates',
        detail:
          'Enter your black-and-white, color, duplex, spiral binding, and lamination prices along with typical turnaround time.',
        ctaLabel: 'Open Print Settings',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'print-chk-2',
        label: 'Turn on Instant Orders and Custom Quotes',
        detail:
          'Let standard PDF jobs auto-price while keeping custom quotes ready for posters, flex prints, or bulk thesis binding.',
        ctaLabel: 'Configure Print Menu',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'print-chk-3',
        label: 'Follow the 48-hour private file rule',
        detail:
          'Download customer PDFs only through the temporary secure link inside the order card—files auto-delete 48 hours after pickup.',
        ctaLabel: 'Open Print Queue',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'print-chk-4',
        label: 'Use the Busy Pause toggle during peak rush',
        detail:
          'Temporarily pause online print uploads if your machines are booked out, then resume in one tap when clear.',
        ctaLabel: 'Manage Print Desk',
        ctaHref: '/workspace/owner',
      },
    ],
    articles: [
      {
        id: 'print-rates-turnaround',
        roleId: 'print_shop',
        title: 'Configuring Paper, Binding & Turnaround Rates',
        shortHint: 'Print Rates',
        category: 'Pricing Setup',
        flowBadges: ['Enable Print Desk', 'Set Paper Rates', 'Add Binding', 'Turnaround Badge'],
        summary:
          'Publish clear per-page prices so students and offices in Lamka see accurate totals before uploading.',
        steps: [
          'Open your print center listing in Owner Workspace and open the Print Shop settings tab.',
          'Set prices for A4 black-and-white, A4 color, double-sided printing, spiral/hard binding, and lamination.',
          'Pick your realistic turnaround badge (such as Express 30 min, Same Day, or Next Day) and add any minimum order note.',
          'Save your rates—your shop will immediately display live starting prices on the Print Hub spotlight and Shop & Food.',
        ],
        ctaLabel: 'Edit Print Rates',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/marketplace'],
        keywords: [
          'print',
          'xerox',
          'rates',
          'price',
          'paper',
          'a4',
          'color',
          'binding',
          'lamination',
          'turnaround',
        ],
      },
      {
        id: 'print-orders-quotes-privacy',
        roleId: 'print_shop',
        title: 'Instant vs Custom Print Quotes & 48h Private File Links',
        shortHint: 'Print Queue',
        category: 'Order Processing',
        flowBadges: ['Review Job', 'Send Quote if Custom', 'Download Secure PDF', '48h Auto-Delete'],
        summary:
          'Process standard PDF uploads right away, send quick quotes for custom jobs, and protect customer privacy.',
        steps: [
          'Open your Print Orders queue in Owner Workspace (or Staff Desk) to see new instant orders and custom quote requests.',
          'For custom jobs (like glossy brochures or large-format prints), enter your price and note to send a quote for customer approval.',
          'Tap Download Document to open a short-lived private link to the customer’s PDF—never forward customer files over personal messaging apps.',
          'Mark the job Printing and then Ready for Pickup so the customer is notified immediately. Uploaded files are erased automatically 48 hours after collection.',
        ],
        caution:
          'Customer document links expire quickly for privacy—if a link expires before you print, simply tap Download Document again from the order card.',
        ctaLabel: 'Open Print Queue',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/workspace/staff', '/listing'],
        keywords: [
          'print order',
          'quote',
          'custom quote',
          'pdf',
          'download',
          'private',
          '48h',
          'auto-delete',
          'xerox',
        ],
      },
      {
        id: 'print-collection-vs-pnd',
        roleId: 'print_shop',
        title: 'Counter Collection Codes vs Pick N Drop Delivery Dispatch',
        shortHint: 'Print Handover',
        category: 'Handover & Delivery',
        flowBadges: ['Mark Ready', 'Counter Code', 'Or Rider Pickup', 'Completed'],
        summary:
          'Release printed documents safely to walk-in customers or hand them to a verified Pick N Drop rider.',
        steps: [
          'Once printing and binding are complete, pack the documents neatly and tap Ready for Pickup.',
          'For counter pickup, ask the customer for their 6-digit collection code and verify it in the order card before handing over the printouts.',
          'For doorstep delivery orders, confirm the Pick N Drop rider’s job ID and hand over the sealed packet—the customer confirms final receipt with their dropoff code.',
        ],
        ctaLabel: 'Manage Print Handovers',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/workspace/staff'],
        keywords: [
          'collection code',
          'otp',
          'pickup',
          'handover',
          'pick n drop',
          'delivery',
          'print',
        ],
      },
    ],
    rulesAndSafety: [
      {
        id: 'print-rule-privacy',
        title: 'Private Customer Files & 48-Hour Auto-Delete',
        badge: 'Zero Clutter',
        description:
          'Customer IDs, resumes, and exam papers stay inside private storage and delete automatically 48 hours after pickup—no leftover files on public servers.',
      },
      {
        id: 'print-rule-busy',
        title: 'One-Tap Rush Pause',
        badge: 'Stay On Time',
        description:
          'Use the Busy / Pause Print Orders toggle whenever your printer is down or overloaded so customers never wait on unfulfilled jobs.',
      },
    ],
    faqs: [
      {
        id: 'print-faq-expired',
        question: 'My customer’s PDF download link stopped working—what should I do?',
        answer:
          'For privacy, each download link stays active for a few minutes. Tap Download Document on the order card again to generate a fresh link. Links remain available until 48 hours after the order is collected.',
        keywords: ['pdf', 'link', 'expired', 'download', '48h', 'print'],
        deepLinkUrl: '/workspace/owner',
        deepLinkLabel: 'Open Print Desk',
      },
      {
        id: 'print-faq-pause',
        question: 'Can I pause online print orders when power is out or paper runs low?',
        answer:
          'Yes. Toggle Accepting Print Orders off in your Print Shop settings—your listing stays visible on the map with a temporarily paused note until you switch it back on.',
        keywords: ['pause', 'busy', 'power', 'offline', 'print'],
        deepLinkUrl: '/workspace/owner',
        deepLinkLabel: 'Open Print Settings',
      },
    ],
  },

  /* --------------------------------------------------------------------------
   * 5. TURF, STAY & PROPERTY HOST (Public Operational)
   * ------------------------------------------------------------------------ */
  venue_property_host: {
    id: 'venue_property_host',
    visibility: 'public_operational',
    title: 'Turf, Stay & Property Host Guide',
    shortTitle: 'Turf, Stay & Property',
    tagline:
      'Manage futsal turfs, event halls, homestays, and real estate listings—set hourly slots, blackout dates, deposits, Sangam land boundaries, and site visits.',
    audienceBadge: 'Venues, Stays & Real Estate',
    entryHref: '/workspace/owner',
    entryLabel: 'Open Host Workspace',
    keywords: [
      'turf',
      'futsal',
      'hall',
      'hotel',
      'stay',
      'homestay',
      'booking',
      'slots',
      'blackout',
      'deposit',
      'real estate',
      'property',
      'plot',
      'land',
      'sangam',
      'acre',
      'sqft',
      'site visit',
      'lamka',
    ],
    quickChecklist: [
      {
        id: 'host-chk-1',
        label: 'Set up your venue slots or room types with clear pricing',
        detail:
          'Define hourly turf slots, full-day hall rates, or nightly room tariffs plus your advance deposit percentage.',
        ctaLabel: 'Open Bookings Setup',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'host-chk-2',
        label: 'Block out maintenance or offline-booked dates',
        detail:
          'Add blackout dates or manually block slots so online customers never double-book a slot already reserved in person.',
        ctaLabel: 'Manage Calendar',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'host-chk-3',
        label: 'Draw accurate land plot boundaries on the map',
        detail:
          'Trace plot corners directly on the satellite map so buyers instantly see the size in Sangam, Sq.Ft, or Acre.',
        ctaLabel: 'Open Property Editor',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'host-chk-4',
        label: 'Review site-visit requests promptly',
        detail:
          'Approve genuine buyer visit requests in one tap to share your contact number only with serious prospects.',
        ctaLabel: 'View Enquiries',
        ctaHref: '/workspace/owner',
      },
    ],
    articles: [
      {
        id: 'host-venue-slots-deposits',
        roleId: 'venue_property_host',
        title: 'Creating Turf, Hall & Stay Slots, Blackout Dates & Deposits',
        shortHint: 'Slots & Deposits',
        category: 'Venues & Stays',
        flowBadges: ['Add Resource', 'Set Hours & Price', 'Deposit %', 'Confirm Bookings'],
        summary:
          'Turn your futsal turf, banquet hall, or guest rooms into an organized online booking calendar.',
        steps: [
          'Open your venue or stay listing in Owner Workspace and open the Bookings & Resources tab.',
          'Add each bookable pitch, hall, or room type with its hourly or nightly price and optional advance deposit percentage.',
          'Use Blackout Dates whenever you have maintenance, tournaments, or walk-in reservations so those slots stay unavailable online.',
          'Review incoming bookings and check guests in with their private Check-In OTP—escrow bookings move from Locked to Eligible automatically upon check-in.',
        ],
        proTip:
          'Setting a 20%–30% advance deposit sharply reduces last-minute no-shows for evening futsal slots and weekend stays.',
        ctaLabel: 'Manage Venue Slots',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/bookings'],
        keywords: [
          'turf',
          'futsal',
          'hall',
          'stay',
          'hotel',
          'homestay',
          'slots',
          'blackout',
          'deposit',
          'booking',
          'calendar',
        ],
      },
      {
        id: 'host-venue-checkin',
        roleId: 'venue_property_host',
        title: 'Turf & Venue Host Check-In (Check-In OTP & Escrow Unlock)',
        shortHint: 'Host Check-In',
        category: 'Check-In & Settlement',
        flowBadges: ['Guest Arrives', 'Enter Check-In OTP', '5-Attempt Guard', 'Escrow Eligible'],
        summary:
          'Check arriving guests in with their private Check-In OTP to mark bookings Checked In and automatically unlock venue or hotel booking escrow.',
        steps: [
          'When the customer arrives at your turf, hall, or stay, open the booking inside Bookings & Stays Desk (or Staff Bookings & Walk-Ins).',
          'Ask the customer for their private Check-In OTP and enter it to mark the booking Checked In.',
          'Up to 5 attempts are allowed before a 15-minute lockout triggers for security—ask the customer to double-check their digits before trying again.',
          'If you mark any remaining balance as collected at the venue, payment updates to direct-paid confirmed; for escrow bookings, settlement moves from Locked → Eligible automatically upon OTP check-in.',
        ],
        caution:
          'Operators and staff cannot reset or overwrite the customer’s Check-In OTP. Never guess digits—have the guest open My Orders & Activity to read their code.',
        ctaLabel: 'Open Bookings Desk',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/workspace/staff', '/bookings'],
        keywords: [
          'turf',
          'venue',
          'hall',
          'hotel',
          'stay',
          'bookings',
          'stays',
          'walk-ins',
          'check-in',
          'checkin',
          'checked in',
          'otp',
          '5 attempts',
          '15-minute',
          'lockout',
          'locked',
          'eligible',
          'escrow',
          'balance',
          'direct-confirmed',
          'host',
          'staff',
        ],
      },
      {
        id: 'host-property-polygons-sangam',
        roleId: 'venue_property_host',
        title: 'Drawing Land Plot Boundaries with Sangam, Sq.Ft & Acre Units',
        shortHint: 'Plot Boundaries',
        category: 'Real Estate',
        flowBadges: ['Switch to Satellite', 'Trace Corners', 'Auto-Calculate Sangam', 'Publish'],
        summary:
          'Show buyers the exact shape, road frontage, and size of your land or rental property on the map.',
        steps: [
          'Create or edit a Real Estate listing in Owner Workspace and choose whether it is For Sale or For Rent (plus price, or leave as Price on Request if negotiable).',
          'Open the map boundary tool, switch to Satellite view, and tap each corner of the land plot to trace its exact outline.',
          'Check the automatic area readout—DD oodle converts the boundary cleanly between Manipur Sangam, Square Feet, Acres, and Square Metres.',
          'Add clear daylight photos of the road approach and surroundings, then publish your listing.',
        ],
        proTip:
          'Zooming past level 16 on Explore automatically displays your drawn plot boundary with its price tag right on the map.',
        ctaLabel: 'Edit Property Listings',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/explore', '/listing'],
        keywords: [
          'real estate',
          'property',
          'land',
          'plot',
          'boundary',
          'polygon',
          'sangam',
          'acre',
          'sqft',
          'for sale',
          'for rent',
          'lamka',
        ],
      },
      {
        id: 'host-enquiries-site-visits',
        roleId: 'venue_property_host',
        title: 'Handling Property Enquiries & Site-Visit Approvals',
        shortHint: 'Site Visits',
        category: 'Buyer Enquiries',
        flowBadges: ['Privacy Setting', 'Receive Request', 'Approve Visit', 'Contact Unlocks'],
        summary:
          'Avoid spam calls by letting buyers request a scheduled site visit before your phone number is revealed.',
        steps: [
          'In your property settings, choose whether your phone number is shown publicly or revealed only after you approve a site visit.',
          'When a buyer requests a visit date and time, you receive an instant alert in your notification bell and Owner Workspace.',
          'Review the buyer’s note and tap Approve Visit (or suggest another time).',
          'The moment you approve, the buyer gets notified and your Call / WhatsApp contact unlocks for them automatically.',
        ],
        ctaLabel: 'Review Visit Requests',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/activity'],
        keywords: [
          'site visit',
          'enquiry',
          'enquiries',
          'real estate',
          'contact',
          'privacy',
          'approve',
          'buyer',
        ],
      },
    ],
    rulesAndSafety: [
      {
        id: 'host-rule-checkin-otp',
        title: 'Check-In OTP, 15-Minute Lockout & Automatic Escrow Unlock',
        badge: 'Locked → Eligible',
        description:
          'Operators cannot reset or overwrite a customer’s Check-In OTP. Up to 5 attempts are allowed before a 15-minute lockout triggers. Once verified, escrow bookings move from Locked → Eligible automatically, and remaining balances marked collected at the venue update to direct-paid confirmed.',
      },
      {
        id: 'host-rule-privacy',
        title: 'Contact Privacy Until Visit Approval',
        badge: 'Less Spam',
        description:
          'Turn on Reveal After Visit Approval on any property listing so only buyers you approve can see your direct phone number.',
      },
      {
        id: 'host-rule-doublebook',
        title: 'Prevent Double Bookings',
        badge: 'Live Calendar',
        description:
          'Always record walk-in or phone bookings as blocked slots right away so online guests only see truly free times.',
      },
    ],
    faqs: [
      {
        id: 'host-faq-paid-offline',
        question: 'How do I confirm a booking paid offline and use the Two-Bucket Ledger?',
        answer:
          'Use Walk-In / Phone Block to lock single or recurring slots in 2 taps (Cash, Direct UPI, External/Paper are optional). Only the Business Owner—never delegated staff—can click Paid Offline on a pending online booking, cancelling stale online proofs and keeping Direct & Offline totals separate from Protected UPI settlements.',
        keywords: ['paid offline', 'offline', 'walk-in', 'two bucket', 'ledger', 'cash', 'direct upi', 'recurring'],
        deepLinkUrl: '/guides',
        deepLinkLabel: 'Read Host Guide',
      },
      {
        id: 'host-faq-escrow-otp',
        question: 'When does venue or hotel Protected UPI payout unlock, and what happens if Check-In OTP attempts fail?',
        answer:
          'Venue and hotel Protected UPI payout moves from Locked → Eligible automatically as soon as you or your staff verify the customer’s Check-In OTP (marking the booking Checked In). If you mark any remaining balance collected at the venue, payment updates to direct-paid confirmed. Up to 5 OTP attempts are allowed before a 15-minute security lockout, and operators cannot reset or overwrite the customer’s OTP.',
        keywords: ['escrow', 'locked', 'eligible', 'check-in', 'otp', '5 attempts', '15-minute', 'lockout', 'direct-paid confirmed'],
        deepLinkUrl: '/workspace/owner',
        deepLinkLabel: 'Open Bookings Desk',
      },
      {
        id: 'host-faq-sangam',
        question: 'How does DD oodle calculate Sangam from my map drawing?',
        answer:
          'When you trace the corners of your plot on the map, DD oodle measures the exact ground area and automatically displays it in Manipur Sangam, Square Feet, Acres, or Square Metres based on each viewer’s preference.',
        keywords: ['sangam', 'acre', 'sqft', 'area', 'plot', 'land', 'polygon'],
        deepLinkUrl: '/workspace/owner',
        deepLinkLabel: 'Open Property Editor',
      },
      {
        id: 'host-faq-blackout',
        question: 'How do I block a futsal turf slot that a regular team booked over the phone?',
        answer:
          'Open your venue’s Bookings tab in Owner Workspace, pick the date and slot, and mark it blocked or add a blackout date. It disappears from public booking immediately.',
        keywords: ['blackout', 'block', 'turf', 'futsal', 'slot', 'double booking'],
        deepLinkUrl: '/workspace/owner',
        deepLinkLabel: 'Manage Venue Slots',
      },
    ],
  },

  /* --------------------------------------------------------------------------
   * 6. BUS & VEHICLE OPERATOR (Public Operational)
   * ------------------------------------------------------------------------ */
  bus_vehicle_operator: {
    id: 'bus_vehicle_operator',
    visibility: 'public_operational',
    title: 'Bus & Vehicle Operator Guide',
    shortTitle: 'Bus & Vehicle',
    tagline:
      'List scheduled buses, Wingers, Boleros, and charter vehicles—design visual 2D seat maps, set routes and fares, and check passengers in with boarding codes.',
    audienceBadge: 'Transport & Fleet Owners',
    entryHref: '/workspace/owner',
    entryLabel: 'Open Fleet Desk',
    keywords: [
      'bus',
      'vehicle',
      'winger',
      'bolero',
      'sumo',
      'taxi',
      'charter',
      'seat map',
      '2d seat',
      'sleeper',
      'seater',
      'aisle',
      'route',
      'schedule',
      'manifest',
      'boarding code',
      'lamka',
      'imphal',
    ],
    quickChecklist: [
      {
        id: 'bus-chk-1',
        label: 'Add your vehicle details, origin hub, and route stops',
        detail:
          'Enter your vehicle model, registration number, boarding point in Lamka, destination town, and key stops along the route.',
        ctaLabel: 'Add Vehicle',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'bus-chk-2',
        label: 'Design your 2D Seat Map layout',
        detail:
          'Arrange driver position, aisles, seater rows, or sleeper berths so passengers can tap their exact preferred seat.',
        ctaLabel: 'Open Seat Map Builder',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'bus-chk-3',
        label: 'Set per-seat fare and optional full-vehicle charter rate',
        detail:
          'Offer individual ticket booking for daily departures, full-vehicle charter pricing for family trips, or both.',
        ctaLabel: 'Configure Fares',
        ctaHref: '/workspace/owner',
      },
      {
        id: 'bus-chk-4',
        label: 'Board Confirmed (paid) passengers with their 4-digit Boarding OTP',
        detail:
          'Open the passenger manifest before departure—unpaid tickets are refused, and entering each Confirmed passenger’s platform-generated 4-digit Boarding OTP marks their seat Boarded.',
        ctaLabel: 'View Trips & Manifest',
        ctaHref: '/workspace/owner',
      },
    ],
    articles: [
      {
        id: 'bus-routes-stops',
        roleId: 'bus_vehicle_operator',
        title: 'Creating Routes, Stops & Departure Schedules',
        shortHint: 'Bus Routes',
        category: 'Routes & Timing',
        flowBadges: ['Origin & Destination', 'Add Stops', 'Departure Days', 'Publish Trip'],
        summary:
          'Set up recurring Lamka–Imphal or inter-district routes with clear pickup points and departure times.',
        steps: [
          'Open Owner Workspace → Vehicles & Fleet and tap Add Vehicle or Bus Route.',
          'Select your origin hub (such as Churachandpur / Lamka), destination town, boarding stand, and intermediate pickup stops.',
          'Set your departure time, estimated arrival time, and active days of the week.',
          'Upload clean photos of your vehicle exterior and seats so travellers book with confidence.',
        ],
        ctaLabel: 'Manage Bus Routes',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/vehicles'],
        keywords: [
          'bus',
          'route',
          'stops',
          'schedule',
          'departure',
          'lamka',
          'imphal',
          'winger',
          'bolero',
          'sumo',
        ],
      },
      {
        id: 'bus-2d-seat-matrix',
        roleId: 'bus_vehicle_operator',
        title: 'Building the 2D Seat Map & Per-Seat vs Charter Pricing',
        shortHint: '2D Seat Map',
        category: 'Seat Map & Fares',
        flowBadges: ['Pick Rows & Columns', 'Mark Aisles & Sleeper', 'Set Seat Fare', 'Optional Charter'],
        summary:
          'Match your real bus or Winger seating chart so passengers never argue over window or front seats.',
        steps: [
          'Inside your vehicle editor, open the 2D Seat Map builder and pick your row and column count (for example, 2x2 seater, 2x1 sleeper, or 10-seat Winger).',
          'Tap cells to label them as Seater, Sleeper, Aisle gap, Driver seat, or Ladies/Reserved seat, and assign seat numbers.',
          'Set the per-seat ticket fare (with optional higher price for front or sleeper seats) and optionally enable Full Vehicle Charter with a flat trip rate.',
          'Save the layout—travellers on Buses & Vehicles immediately see live green (available) and grey (booked) seats.',
        ],
        proTip:
          'If you sell tickets at a physical counter too, block those seat numbers in your manifest right away so online passengers cannot pick the same seat.',
        ctaLabel: 'Open Seat Map Builder',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/vehicles'],
        keywords: [
          'seat map',
          '2d',
          'matrix',
          'seater',
          'sleeper',
          'aisle',
          'per-seat',
          'charter',
          'fare',
          'bus',
          'winger',
          'bolero',
        ],
      },
      {
        id: 'bus-manifest-boarding-otp',
        roleId: 'bus_vehicle_operator',
        title: 'Bus Ticket Boarding (Confirmed Status & 4-Digit Boarding OTP)',
        shortHint: 'Bus Ticket Boarding',
        category: 'Departure Operations',
        flowBadges: ['Pending Payment', 'Auto-Confirmed', '4-Digit Boarding OTP', 'Ticket Boarded'],
        summary:
          'Verify Confirmed (paid) bus passengers at departure using their platform-generated 4-digit Boarding OTP—unpaid tickets are refused.',
        steps: [
          'New ticket bookings remain in Pending Payment until payment is approved, which flips the ticket to Confirmed automatically.',
          'Before departure, open the Vehicles & Schedule manifest in Owner Workspace (or Staff Desk)—only Confirmed (paid) tickets can board, and unpaid tickets are refused.',
          'At boarding, ask each Confirmed passenger for their platform-generated 4-digit Boarding OTP and enter it to mark the seat Boarded.',
          'Prepaid UPI vehicle payments are verified and escrow payouts released by Dispatch Mediators, Hub Managers, or Admins (with a 15% platform commission).',
        ],
        caution:
          'Boarding OTPs are generated only by the platform—bus owners and staff cannot generate or overwrite a passenger’s 4-digit Boarding OTP. Never let an unpaid Pending Payment ticket board.',
        ctaLabel: 'Open Passenger Manifest',
        ctaHref: '/workspace/owner',
        routePrefixes: ['/workspace/owner', '/workspace/staff', '/vehicles', '/bookings'],
        keywords: [
          'manifest',
          'passenger',
          'ticket',
          'boarding',
          'boarding otp',
          'boarding code',
          'pending payment',
          'confirmed',
          'boarded',
          'unpaid',
          '4-digit',
          'otp',
          'check-in',
          'bus',
          'vehicles',
          'schedule',
          'departure',
          'escrow',
          '15%',
        ],
      },
    ],
    rulesAndSafety: [
      {
        id: 'bus-rule-seats',
        title: 'Live Seat Locks & Confirmed-Only Boarding',
        badge: 'Auto-Synced',
        description:
          'Tickets stay in Pending Payment until payment is approved, which automatically flips them to Confirmed. Only Confirmed (paid) tickets can board; unpaid tickets are refused.',
      },
      {
        id: 'bus-rule-verify',
        title: '4-Digit Boarding OTP & Vehicle Protected UPI',
        badge: '15% Commission',
        description:
          'OTPs are generated only by the platform and cannot be overwritten by operators. Verifying the 4-digit Boarding OTP marks the seat Boarded, while prepaid vehicle UPI payments and escrow payouts are verified and released by Dispatch Mediators, Hub Managers, or Admins (15% platform commission).',
      },
    ],
    faqs: [
      {
        id: 'bus-faq-shared-stand',
        question: 'How do shared vehicle stands, booking counters, and bulk schedules work?',
        answer:
          'Choose Independent Pin, Public Stand (e.g. Tuibong Stand, Lamka Bazar Stand — each with its own live /stand/[slug] departure page & QR poster), or a verified Booking Counter (turn on "Acts as a Ticket / Travel Booking Counter" in My Businesses). Return legs can override their own origin stand or counter. Use Bulk Generate for multi-time recurring schedules, settle partner cash via owner-confirmed Mark Settled, and print 58mm/80mm thermal ticket stubs with boarding QR codes.',
        keywords: ['shared stand', 'stand', 'tuibong', 'booking counter', 'bulk', 'schedule', 'waypoints', 'return leg'],
        deepLinkUrl: '/explore?vertical=vehicle_fleet',
        deepLinkLabel: 'Explore Vehicle Stands',
      },
      {
        id: 'bus-faq-boarding-otp',
        question: 'Can a bus owner or staff create a boarding OTP or board an unpaid ticket?',
        answer:
          'No. Tickets stay in Pending Payment until payment is approved (flipping automatically to Confirmed). Only Confirmed (paid) tickets can board, unpaid tickets are refused, and OTPs are generated only by the platform so operators cannot overwrite the passenger’s 4-digit Boarding OTP.',
        keywords: ['boarding otp', '4-digit', 'pending payment', 'confirmed', 'boarded', 'unpaid', 'bus'],
        deepLinkUrl: '/workspace/owner',
        deepLinkLabel: 'Open Passenger Manifest',
      },
      {
        id: 'bus-faq-charter',
        question: 'Can I offer both per-seat tickets and full-vehicle hire for my Bolero or Winger?',
        answer:
          'Yes. Enable per-seat booking with your 2D seat map for daily scheduled runs, and also set a Full Vehicle Charter price so families or groups can hire the entire vehicle.',
        keywords: ['bolero', 'winger', 'charter', 'per-seat', 'hire', 'vehicle'],
        deepLinkUrl: '/workspace/owner',
        deepLinkLabel: 'Open Fleet Settings',
      },
      {
        id: 'bus-faq-layout',
        question: 'How do I add an aisle or sleeper berth on the 2D Seat Map?',
        answer:
          'Open the Seat Map Builder in your vehicle editor and tap any grid square to cycle between Seater, Sleeper, Aisle space, or Blocked seat before saving.',
        keywords: ['seat map', 'aisle', 'sleeper', 'seater', '2d', 'bus'],
        deepLinkUrl: '/workspace/owner',
        deepLinkLabel: 'Open Seat Map Builder',
      },
    ],
  },

  /* --------------------------------------------------------------------------
   * 7. PICK N DROP DRIVER (Public Operational)
   * ------------------------------------------------------------------------ */
  pnd_driver: {
    id: 'pnd_driver',
    visibility: 'public_operational',
    title: 'Pick N Drop Driver Guide',
    shortTitle: 'Pick N Drop Driver',
    tagline:
      'Go online with your verified vehicle, accept local parcel, ride, or LPG jobs in Lamka, complete code-verified handovers with delivery photos, and track payouts.',
    audienceBadge: 'Riders & Drivers',
    entryHref: '/workspace/driver',
    entryLabel: 'Open Driver Desk',
    keywords: [
      'driver',
      'rider',
      'pick n drop',
      'pnd',
      'scooty',
      'rickshaw',
      'bolero',
      'van',
      'pickup truck',
      'delivery',
      'lpg',
      'otp',
      'pickup code',
      'dropoff code',
      'photo',
      'payout',
      'lamka',
    ],
    quickChecklist: [
      {
        id: 'drv-chk-1',
        label: 'Complete Driver ID verification and vehicle tier approval',
        detail:
          'Submit your license, ID, and vehicle details (Cycle Rickshaw, Scooty, E-Rickshaw, Mini Van, or Pickup Truck) during onboarding.',
        ctaLabel: 'Driver Onboarding',
        ctaHref: '/onboarding?track=driver',
      },
      {
        id: 'drv-chk-2',
        label: 'Toggle Online only when ready to take jobs',
        detail:
          'Switch yourself Online in Driver Desk when available and Offline during breaks so dispatchers only send jobs you can accept.',
        ctaLabel: 'Open Driver Desk',
        ctaHref: '/workspace/driver',
      },
      {
        id: 'drv-chk-3',
        label: 'Verify Pickup code first, then Dropoff code + photo',
        detail:
          'Always ask the sender for the Pickup code at collection and the recipient for the Dropoff code on arrival.',
        ctaLabel: 'View Active Jobs',
        ctaHref: '/workspace/driver',
      },
      {
        id: 'drv-chk-4',
        label: 'Check your completed trips and payout history',
        detail:
          'Track every finished delivery and expected settlement timeline right inside your Driver Desk.',
        ctaLabel: 'View Earnings',
        ctaHref: '/workspace/driver',
      },
    ],
    articles: [
      {
        id: 'drv-tiers-online',
        roleId: 'pnd_driver',
        title: '5 Vehicle Tiers, Going Online & Accepting Jobs',
        shortHint: 'Go Online',
        category: 'Getting Jobs',
        flowBadges: ['ID Approved', 'Toggle Online', 'Review Route & Fare', 'Accept Job'],
        summary:
          'Start receiving local parcel, passenger, and LPG refill deliveries matched to your vehicle size.',
        steps: [
          'Open Driver Desk once your Driver ID and vehicle tier (Cycle Rickshaw, Scooty, E-Rickshaw, Mini Van, or Pickup Truck) are approved.',
          'Flip the Online / Available switch at the top of your desk when you are ready to drive.',
          'When a job appears, check the Pickup pin, Dropoff pin, item note (such as Parcel or LPG cylinder), and payout fare.',
          'Tap Accept Job to lock the trip and open turn-by-turn directions to the pickup point.',
        ],
        proTip:
          'Keep your phone location enabled and switch Offline before meals or fuel stops to keep a high acceptance rating.',
        ctaLabel: 'Open Driver Desk',
        ctaHref: '/workspace/driver',
        routePrefixes: ['/workspace/driver', '/onboarding'],
        keywords: [
          'driver',
          'rider',
          'online',
          'offline',
          'accept',
          'scooty',
          'rickshaw',
          'mini van',
          'pickup truck',
          'vehicle tier',
          'lpg',
        ],
      },
      {
        id: 'drv-handover-codes-photo',
        roleId: 'pnd_driver',
        title: 'Pickup Code → Delivery → Dropoff Code & Private Photo',
        shortHint: 'Handover Flow',
        category: 'Trip Execution',
        flowBadges: ['Enter Pickup Code', 'Drive to Drop', 'Enter Dropoff Code', 'Take Delivery Photo'],
        summary:
          'Complete every delivery safely with step-by-step code verification and a quick private delivery photo.',
        steps: [
          'Arrive at Pickup (Point A), inspect the parcel or greet the passenger, and ask the customer for their Pickup code.',
          'Enter the Pickup code in your Driver Desk to start the trip and head to Dropoff (Point B).',
          'On arrival at Dropoff, hand over the parcel, ask the recipient for the Dropoff code, and enter it to confirm delivery.',
          'Snap a quick private delivery photo when prompted—the app compresses it automatically and deletes it after 48 hours for customer privacy.',
        ],
        caution:
          'Never guess codes! Entering the wrong code 5 times locks verification on that trip for security and requires the local Dispatch Desk to step in.',
        ctaLabel: 'Open Active Trip',
        ctaHref: '/workspace/driver',
        routePrefixes: ['/workspace/driver'],
        keywords: [
          'pickup code',
          'dropoff code',
          'otp',
          'delivery photo',
          'pod',
          '5 attempts',
          'lockout',
          'handover',
          'driver',
        ],
      },
      {
        id: 'drv-payouts-support',
        roleId: 'pnd_driver',
        title: 'Earnings Summary, Payout Timeline & Dispatch Help',
        shortHint: 'Driver Payouts',
        category: 'Earnings & Support',
        flowBadges: ['Trip Completed', 'Earnings Logged', 'Payout Cycle', 'Dispatch Help'],
        summary:
          'Understand when your completed trip earnings are settled and what to do if a customer is unreachable.',
        steps: [
          'As soon as the Dropoff code is verified, the trip moves to Completed and your driver earning is added to your Driver Desk ledger.',
          'Keep your verified UPI ID or bank payout details up to date in your driver profile so settlements arrive on schedule.',
          'If a customer does not answer at dropoff or a code gets locked after 5 failed tries, tap Contact Dispatch right from the trip card rather than leaving the parcel unattended.',
        ],
        ctaLabel: 'View Earnings & Trips',
        ctaHref: '/workspace/driver',
        routePrefixes: ['/workspace/driver'],
        keywords: [
          'payout',
          'earnings',
          'settlement',
          'upi',
          'money',
          'unreachable',
          'dispatch',
          'driver',
        ],
      },
    ],
    rulesAndSafety: [
      {
        id: 'drv-rule-lockout',
        title: '5-Attempt Code Security Lock',
        badge: 'Do Not Guess',
        description:
          'Always read the exact code directly from the customer. Five wrong attempts lock code entry on that order until Dispatch reviews it.',
      },
      {
        id: 'drv-rule-photo',
        title: 'Private Delivery Photos (Auto-Deleted in 48h)',
        badge: 'Customer Privacy',
        description:
          'Take delivery photos strictly inside the Driver Desk app—never save customer addresses or parcel photos in your personal phone gallery.',
      },
    ],
    faqs: [
      {
        id: 'drv-faq-lock',
        question: 'What happens if I enter the wrong Pickup or Dropoff code 5 times?',
        answer:
          'For safety, code entry locks after 5 wrong tries. Double-check the digits with the customer first, and if locked, tap Contact Dispatch so the mediator can verify the handover and unlock or resolve the trip.',
        keywords: ['5 attempts', 'wrong code', 'locked', 'otp', 'driver', 'dispatch'],
        deepLinkUrl: '/workspace/driver',
        deepLinkLabel: 'Open Driver Desk',
      },
      {
        id: 'drv-faq-tier',
        question: 'Which vehicles are eligible for Pick N Drop in Lamka?',
        answer:
          'DD oodle supports 5 local vehicle tiers: Cycle Rickshaw, Scooty / Bike, E-Rickshaw / Auto, Mini Van, and Pickup Truck / Bolero Pickup.',
        keywords: ['vehicle', 'tier', 'scooty', 'rickshaw', 'bolero', 'pickup', 'lamka'],
        deepLinkUrl: '/onboarding?track=driver',
        deepLinkLabel: 'Apply as Driver',
      },
    ],
  },

  /* --------------------------------------------------------------------------
   * 8. BULLETIN PUBLISHER (Public Operational)
   * ------------------------------------------------------------------------ */
  bulletin_publisher: {
    id: 'bulletin_publisher',
    visibility: 'public_operational',
    title: 'Bulletin Publisher Guide',
    shortTitle: 'Bulletin Publisher',
    tagline:
      'Share local notices, job openings, sales, and community events across Lamka—attach flyers, embed YouTube videos, pick town visibility, and boost reach.',
    audienceBadge: 'Notices, Events & Ads',
    entryHref: '/workspace/advertiser',
    entryLabel: 'Open Advertiser Desk',
    keywords: [
      'bulletin',
      'notice',
      'event',
      'job',
      'announcement',
      'flyer',
      'poster',
      'youtube',
      'boost',
      'renew',
      'advertiser',
      'lamka',
    ],
    quickChecklist: [
      {
        id: 'bul-chk-1',
        label: 'Choose the right notice category and clear headline',
        detail:
          'Pick Jobs, Events, Classifieds, Lost & Found, or Local Offers so readers find your post right away.',
        ctaLabel: 'Browse Bulletin Board',
        ctaHref: '/bulletin',
      },
      {
        id: 'bul-chk-2',
        label: 'Prepare up to 4 sharp flyers or photos',
        detail:
          'Clear vertical or square posters look great on mobile feeds and load fast on local networks.',
        ctaLabel: 'Open Advertiser Desk',
        ctaHref: '/workspace/advertiser',
      },
      {
        id: 'bul-chk-3',
        label: 'Pick your town/hub visibility before publishing',
        detail:
          'Target your local town hub (such as Churachandpur / Lamka) so your notice shows up in the right community feed.',
        ctaLabel: 'Create Bulletin',
        ctaHref: '/workspace/advertiser',
      },
      {
        id: 'bul-chk-4',
        label: 'Renew or boost active notices anytime',
        detail:
          'Expired posts stay saved in your Advertiser Desk so you can renew or pin them again in one tap.',
        ctaLabel: 'Manage My Bulletins',
        ctaHref: '/workspace/advertiser',
      },
    ],
    articles: [
      {
        id: 'bul-post-free-vs-boosted',
        roleId: 'bulletin_publisher',
        title: 'Posting Free vs Boosted Notices, Jobs & Events',
        shortHint: 'Post Notice',
        category: 'Publishing',
        flowBadges: ['Write Notice', 'Choose Free or Boost', 'Select Town Hub', 'Publish'],
        summary:
          'Reach thousands of local readers with free community posts or pinned boosted notices for major announcements.',
        steps: [
          'Open the Community Bulletin page (or your Advertiser Desk) and tap Post Notice.',
          'Choose a category (Jobs, Events, Offers, Community, or Classifieds), write a concise title and details, and add your contact button if needed.',
          'Select which town hub should see your notice, then choose a Free standard listing or a Boosted / Pinned pass for top placement.',
          'Submit your post—once approved, it appears live on the Bulletin feed and Home highlights.',
        ],
        ctaLabel: 'Open Bulletin Board',
        ctaHref: '/bulletin',
        routePrefixes: ['/bulletin', '/workspace/advertiser'],
        keywords: [
          'bulletin',
          'post',
          'notice',
          'free',
          'boost',
          'pinned',
          'job',
          'event',
          'offer',
          'lamka',
        ],
      },
      {
        id: 'bul-flyers-youtube-visibility',
        roleId: 'bulletin_publisher',
        title: 'Attaching Up to 4 Flyers, YouTube Videos & Renewing Posts',
        shortHint: 'Flyers & YouTube',
        category: 'Media & Renewal',
        flowBadges: ['Add Up to 4 Flyers', 'Optional YouTube Link', 'Track Views', '1-Tap Renew'],
        summary:
          'Make your announcements stand out with multi-image flyers and embedded YouTube clips, and easily renew ended posts.',
        steps: [
          'Inside the bulletin editor, attach up to 4 poster images or event photos—drag them to set which flyer shows first.',
          'Want to include a promo clip, church program invite, or event teaser? Paste a YouTube video link (available on eligible boosted passes) to embed a playable preview.',
          'After publishing, track views and clicks inside your Advertiser Desk.',
          'When a notice reaches its end date, it automatically hides from public feeds without deleting your copy or photos—tap Renew in your desk to bring it back live.',
        ],
        proTip:
          'Put key dates, venue names, and phone numbers in the text body as well as the flyer so people searching the Bulletin find your post.',
        ctaLabel: 'Open Advertiser Desk',
        ctaHref: '/workspace/advertiser',
        routePrefixes: ['/workspace/advertiser', '/bulletin'],
        keywords: [
          'flyer',
          'poster',
          'image',
          'youtube',
          'video',
          'renew',
          'expired',
          'visibility',
          'hub',
          'bulletin',
        ],
      },
    ],
    rulesAndSafety: [
      {
        id: 'bul-rule-honest',
        title: 'Verified Community Content Only',
        badge: 'Safe Feed',
        description:
          'Keep notices accurate, respectful, and relevant to your selected town hub. Misleading ads or spam are removed by local moderators.',
      },
      {
        id: 'bul-rule-renew',
        title: 'Expired Posts Are Never Lost',
        badge: 'Easy Renewal',
        description:
          'When a notice expires, it quietly leaves the public feed while staying saved in your Advertiser Desk ready for 1-tap renewal.',
      },
    ],
    faqs: [
      {
        id: 'bul-faq-flexible-events',
        question: 'How do Advertisers & Organizers run flexible ticketed events without owning a venue?',
        answer:
          'Create an event from your Advertiser & Organizer Desk using a booked hall, a soft-linked listed venue (with 1-tap Venue Owner confirmation), or an open ground. Pick Free at Gate, External Ticket Link, or Native DD oodle Tickets—log offline paper/counter sales and invite temporary gate scanner volunteers with zero billing access.',
        keywords: ['organizer', 'event', 'flexible', 'ticket', 'volunteer', 'gate scanner', 'venue', 'advertiser', 'offline sale'],
        deepLinkUrl: '/bookings?tab=events',
        deepLinkLabel: 'Browse Community Events',
      },
      {
        id: 'bul-faq-images',
        question: 'How many flyers or photos can I attach to a Bulletin post?',
        answer:
          'You can attach up to 4 flyers or photos per notice and reorder them so the most important poster appears first.',
        keywords: ['flyer', 'photos', 'images', '4', 'bulletin', 'poster'],
        deepLinkUrl: '/workspace/advertiser',
        deepLinkLabel: 'Open Advertiser Desk',
      },
      {
        id: 'bul-faq-expired',
        question: 'Where did my expired Bulletin post go? Can I repost it without retyping?',
        answer:
          'Open your Advertiser Desk and filter by Expired posts. Your text and flyers stay saved—tap Renew to publish it again immediately.',
        keywords: ['expired', 'renew', 'repost', 'bulletin', 'disappeared'],
        deepLinkUrl: '/workspace/advertiser',
        deepLinkLabel: 'View My Bulletins',
      },
    ],
  },

  /* --------------------------------------------------------------------------
   * 9. DISPATCH DESK / MEDIATOR (Internal Ops — RBAC Gated)
   * ------------------------------------------------------------------------ */
  mediator: {
    id: 'mediator',
    visibility: 'internal_ops',
    title: 'Dispatch Desk Guide',
    shortTitle: 'Dispatch Desk',
    tagline:
      'Verify Pick N Drop and vehicle prepaid UPI payments, assign online verified drivers, release Pick N Drop & vehicle escrow payouts (15% platform commission), resolve code lockouts, and escalate refund requests to a Super Admin.',
    audienceBadge: 'Internal Operations',
    entryHref: '/workspace/mediator',
    entryLabel: 'Open Dispatch Desk',
    keywords: [
      'dispatch',
      'mediator',
      'upi',
      'utr',
      'escrow',
      '15%',
      'commission',
      'assign driver',
      'refund',
      'dispute',
      'lockout',
      'pick n drop',
      'vehicle',
    ],
    quickChecklist: [
      {
        id: 'med-chk-1',
        label: 'Check Pick N Drop & Vehicle Pending UPI payments first',
        detail:
          'Match every 12-digit UTR reference against the settlement account before approving Pick N Drop or vehicle escrow orders for dispatch.',
        ctaLabel: 'Open Dispatch Desk',
        ctaHref: '/workspace/mediator',
      },
      {
        id: 'med-chk-2',
        label: 'Assign nearby online drivers matching the vehicle tier',
        detail:
          'Pick an available driver whose vehicle matches the requested tier (Scooty, Rickshaw, Mini Van, or Pickup Truck) and release escrow payouts (15% commission) once completed.',
        ctaLabel: 'View Dispatch Queue',
        ctaHref: '/workspace/mediator',
      },
      {
        id: 'med-chk-3',
        label: 'Escalate cancellation & refund requests to Super Admin',
        detail:
          'Verify whether pickup or boarding occurred and log clear dispute notes—only a Super Admin can issue refunds.',
        ctaLabel: 'Review Flagged Trips',
        ctaHref: '/workspace/mediator',
      },
    ],
    articles: [
      {
        id: 'med-upi-assign',
        roleId: 'mediator',
        title: 'Verifying Pick N Drop & Vehicle Protected UPI & Releasing Payouts',
        shortHint: 'Escrow & Dispatch',
        category: 'Payment & Dispatch',
        flowBadges: ['Check UTR Proof', 'Confirm Escrow Payment', 'Assign Driver', 'Release Payout (15% Fee)'],
        summary:
          'Approve prepaid UPI payments for Pick N Drop and scheduled vehicle bookings, assign drivers, and release escrow payouts with the 15% platform commission.',
        steps: [
          'Open Dispatch Desk and inspect incoming Pick N Drop and vehicle bookings marked Payment Submitted.',
          'Verify the customer’s 12-digit UTR reference against your settlement account—duplicate UTR reuse is blocked automatically.',
          'Approve prepaid UPI payment to release Pick N Drop jobs for driver assignment (and flip paid bus tickets from Pending Payment → Confirmed automatically).',
          'After confirmed completion, release the Pick N Drop or vehicle escrow payout cleanly (Dispatch Mediators, Hub Managers, or Admins handle escrow releases with a 15% platform commission).',
        ],
        caution:
          'Standard UPI / UTR plan or feature payments are verified only by Super Admins or Hub Managers with manual payment permission for that hub—never approve unconfirmed credits.',
        ctaLabel: 'Open Dispatch Desk',
        ctaHref: '/workspace/mediator',
        routePrefixes: ['/workspace/mediator'],
        keywords: ['mediator', 'dispatch', 'upi', 'utr', 'escrow', '15%', 'payout', 'verify', 'assign driver', 'vehicle'],
      },
      {
        id: 'med-disputes-refunds',
        roleId: 'mediator',
        title: 'Resolving Code Lockouts & Escalating Refund Requests',
        shortHint: 'Disputes & Escalations',
        category: 'Dispute Resolution',
        flowBadges: ['Review Flagged Trip', 'Call Both Parties', 'Log Handover Note', 'Escalate Refund to Super Admin'],
        summary:
          'Step in calmly when a driver hits the 5-attempt code lock or a customer requests a cancellation refund, and escalate refunds to a Super Admin.',
        steps: [
          'Open the Flagged / Refund Requests filter inside Dispatch Desk.',
          'Check trip milestones, timestamps, and any private delivery photo submitted by the driver.',
          'Contact the customer and driver to confirm actual handover status, record your resolution note, and escalate valid refund requests to a Super Admin.',
        ],
        caution:
          'Only a Super Admin can issue refunds. Mediators log verified handover facts and escalate refund approvals rather than issuing refunds directly.',
        ctaLabel: 'Open Flagged Queue',
        ctaHref: '/workspace/mediator',
        routePrefixes: ['/workspace/mediator'],
        keywords: ['dispute', 'refund', 'cancel', 'lockout', '5 attempts', 'mediator', 'super admin'],
      },
    ],
    rulesAndSafety: [
      {
        id: 'med-rule-blind-otp',
        title: 'Zero-Access to Customer Codes',
        badge: 'Privacy Boundary',
        description:
          'Dispatchers see whether Pickup and Dropoff steps are complete, never the raw customer codes. This keeps handovers tamper-proof.',
      },
      {
        id: 'med-rule-refunds',
        title: 'Pick N Drop & Vehicle Escrow vs Super Admin Refunds',
        badge: 'Escrow Rules',
        description:
          'Dispatch Mediators, Hub Managers, and Admins verify Pick N Drop and vehicle prepaid UPI payments and release escrow payouts (15% commission), while only a Super Admin can issue refunds.',
      },
      {
        id: 'med-rule-audit',
        title: 'Every Decision Is Logged',
        badge: 'Accountable',
        description:
          'All Protected UPI approvals, payout releases, driver reassignments, and refund escalations are recorded permanently with your name and reason.',
      },
    ],
    faqs: [
      {
        id: 'med-faq-otp',
        question: 'Can I view a customer’s handover code or issue a refund from Dispatch Desk?',
        answer:
          'No—handover codes stay private to the customer, and only a Super Admin can issue refunds. In Dispatch Desk you verify Pick N Drop and vehicle prepaid UPI payments, release escrow payouts (15% platform commission), resolve locked handovers, and log notes to escalate refunds to a Super Admin.',
        keywords: ['otp', 'code', 'mediator', 'dispatch', 'locked', 'refund', 'escrow', 'super admin'],
        deepLinkUrl: '/workspace/mediator',
        deepLinkLabel: 'Open Dispatch Desk',
      },
    ],
  },

  /* --------------------------------------------------------------------------
   * 10. HUB MANAGER (Internal Ops — RBAC Gated)
   * ------------------------------------------------------------------------ */
  hub_manager: {
    id: 'hub_manager',
    visibility: 'internal_ops',
    title: 'Hub Manager Guide',
    shortTitle: 'Hub Manager',
    tagline:
      'Oversee your assigned town hub—approve local businesses, driver IDs, and bulletins, handle hub-permitted UTR & escrow checks, and maintain emergency helplines.',
    audienceBadge: 'Town Hub Operations',
    entryHref: '/workspace/hub',
    entryLabel: 'Open Hub Manager',
    keywords: [
      'hub manager',
      'hub',
      'moderation',
      'approval',
      'kyc',
      'utr',
      'upi',
      'escrow',
      '15%',
      'payments',
      'civic',
      'helplines',
      'localities',
      'lamka',
    ],
    quickChecklist: [
      {
        id: 'hub-chk-1',
        label: 'Clear pending local business and bulletin approvals',
        detail:
          'Verify shop details, map pins, and photos within your assigned town hub before publishing them live.',
        ctaLabel: 'Open Hub Manager',
        ctaHref: '/workspace/hub',
      },
      {
        id: 'hub-chk-2',
        label: 'Review Driver ID applications for your hub',
        detail:
          'Inspect uploaded license and vehicle documents via private expiring links before activating new drivers.',
        ctaLabel: 'Review Driver IDs',
        ctaHref: '/workspace/hub',
      },
      {
        id: 'hub-chk-3',
        label: 'Verify permitted hub UTRs & release PND/vehicle escrow',
        detail:
          'If granted manual payment confirmation permission for your hub, approve or reject standard UTRs; release Pick N Drop & vehicle escrow payouts (15% commission) and escalate refunds to a Super Admin.',
        ctaLabel: 'Open Hub Payments',
        ctaHref: '/workspace/hub',
      },
      {
        id: 'hub-chk-4',
        label: 'Keep local Emergency & Civic Helplines accurate',
        detail:
          'Update hospital, ambulance, police, and utility phone numbers so residents always have reliable offline contacts.',
        ctaLabel: 'Manage Helplines',
        ctaHref: '/workspace/hub',
      },
    ],
    articles: [
      {
        id: 'hub-approvals-kyc',
        roleId: 'hub_manager',
        title: 'Approving Local Listings, Bulletins & Driver ID Checks',
        shortHint: 'Hub Approvals',
        category: 'Moderation',
        flowBadges: ['Inspect Submission', 'Check Pin & Photos', 'Approve or Request Fix', 'Live in Hub'],
        summary:
          'Maintain high trust in your town directory by verifying businesses, drivers, and community notices quickly.',
        steps: [
          'Open Hub Manager and select your assigned town hub.',
          'Review pending Businesses, Vehicles, and Bulletins—confirm the locality, phone number, category, and map pin are genuine.',
          'For Driver ID checks, inspect documents via the secure viewer and approve only complete, readable submissions.',
          'If something is missing, send a polite rejection note telling the partner exactly what to fix and resubmit.',
        ],
        ctaLabel: 'Open Hub Approvals',
        ctaHref: '/workspace/hub',
        routePrefixes: ['/workspace/hub'],
        keywords: ['hub manager', 'approve', 'listing', 'bulletin', 'kyc', 'driver id', 'moderation'],
      },
      {
        id: 'hub-utr-escrow-governance',
        roleId: 'hub_manager',
        title: 'Hub UPI / UTR Verification & Pick N Drop / Vehicle Escrow',
        shortHint: 'Payments & Escrow',
        category: 'Hub Payments',
        flowBadges: ['Check Permission', 'Verify UTR', 'Release Escrow (15% Fee)', 'Super Admin Refunds'],
        summary:
          'Understand when Hub Managers verify standard UTR submissions, release Pick N Drop & vehicle escrow payouts, and when to escalate refunds.',
        steps: [
          'Standard UPI / UTR verification: Only Super Admins—or a Hub Manager with manual payment confirmation permission for that hub—can verify, approve, or reject submitted UTRs.',
          'Pick N Drop & Vehicle Protected UPI: Hub Managers (along with Dispatch Mediators and Admins) verify prepaid UPI payments and release Protected UPI payouts with the 15% platform commission.',
          'Venue & hotel booking escrow moves from Locked → Eligible automatically when the host verifies the customer’s Check-In OTP.',
          'For customer cancellation refunds, record the hub’s verification note and escalate to a Super Admin—only a Super Admin can issue refunds.',
        ],
        caution:
          'Hub Managers without manual payment confirmation permission cannot approve or reject standard UTRs, and Hub Managers cannot issue refunds directly.',
        ctaLabel: 'Open Hub Payments',
        ctaHref: '/workspace/hub',
        routePrefixes: ['/workspace/hub'],
        keywords: ['payments', 'utr', 'upi', 'escrow', '15%', 'refund', 'hub manager', 'permission', 'pick n drop', 'vehicle'],
      },
      {
        id: 'hub-civic-alerts',
        roleId: 'hub_manager',
        title: 'Managing Emergency Helplines & Local Civic Alerts',
        shortHint: 'Civic & Alerts',
        category: 'Community Safety',
        flowBadges: ['Verify Numbers', 'Publish Helplines', 'Post Urgent Alert', 'Clear When Resolved'],
        summary:
          'Keep critical hospital, fire, police, and utility contacts verified and post timely town-wide alerts when needed.',
        steps: [
          'Open the Civic Directory tab inside Hub Manager to add or verify emergency and public utility contacts for your town.',
          'Use Civic Alerts sparingly for urgent local updates (such as road closures, power shutdowns, or emergency notices).',
          'Archive or update alerts promptly once normal service resumes so the homepage stays accurate.',
        ],
        ctaLabel: 'Manage Civic Directory',
        ctaHref: '/workspace/hub',
        routePrefixes: ['/workspace/hub', '/civic'],
        keywords: ['civic', 'helpline', 'emergency', 'alert', 'hospital', 'police', 'hub manager'],
      },
    ],
    rulesAndSafety: [
      {
        id: 'hub-rule-scope',
        title: 'Scoped Strictly to Your Assigned Hub',
        badge: 'Hub Boundary',
        description:
          'Hub Managers moderate businesses, bulletins, and drivers within their assigned town hubs only. Standard UTR checks require manual payment confirmation permission for that hub, and global plans stay in Admin Console.',
      },
      {
        id: 'hub-rule-refunds',
        title: 'Escrow Releases vs Super Admin-Only Refunds',
        badge: 'Refund Policy',
        description:
          'Hub Managers (with Mediators and Admins) verify Pick N Drop & vehicle Protected UPI and release payouts (15% commission), while only a Super Admin can issue refunds.',
      },
    ],
    faqs: [
      {
        id: 'hub-faq-payments-refunds',
        question: 'Which UPI payments can a Hub Manager approve, and can a Hub Manager issue refunds?',
        answer:
          'A Hub Manager with manual payment confirmation permission for their hub can verify, approve, or reject standard UTR submissions for that hub, and Hub Managers can also verify prepaid UPI and release escrow payouts for Pick N Drop and vehicle bookings (15% commission). However, only a Super Admin can issue refunds.',
        keywords: ['utr', 'upi', 'refund', 'escrow', 'permission', 'hub manager', 'super admin'],
        deepLinkUrl: '/workspace/hub',
        deepLinkLabel: 'Open Hub Payments',
      },
      {
        id: 'hub-faq-global',
        question: 'Can a Hub Manager change global pricing plans or platform-wide categories?',
        answer:
          'No. Pricing plans, global category merges, refunds, and new town hubs are managed exclusively in Admin Console to keep platform rules consistent across all hubs.',
        keywords: ['pricing', 'plans', 'categories', 'hub manager', 'global'],
        deepLinkUrl: '/workspace/hub',
        deepLinkLabel: 'Open Hub Manager',
      },
    ],
  },

  /* --------------------------------------------------------------------------
   * 11. ADMIN CONSOLE / SUPER ADMIN (Internal Ops — RBAC Gated)
   * ------------------------------------------------------------------------ */
  super_admin: {
    id: 'super_admin',
    visibility: 'internal_ops',
    title: 'Admin Console Guide',
    shortTitle: 'Admin Console',
    tagline:
      'Govern platform-wide town hubs, category trees, subscription plans, UTR approvals, exclusive refund authority, user role promotions, and permanent audit logs.',
    audienceBadge: 'Platform Governance',
    entryHref: '/admin',
    entryLabel: 'Open Admin Console',
    keywords: [
      'admin',
      'super admin',
      'console',
      'plans',
      'pricing',
      'hubs',
      'categories',
      'taxonomy',
      'homepage',
      'utr',
      'upi',
      'escrow',
      'refund',
      'audit',
      'roles',
    ],
    quickChecklist: [
      {
        id: 'adm-chk-1',
        label: 'Monitor global hubs, localities, and category structure',
        detail:
          'Add new towns, organize neighborhood trees, and review suggested subcategories cleanly.',
        ctaLabel: 'Open Admin Console',
        ctaHref: '/admin',
      },
      {
        id: 'adm-chk-2',
        label: 'Verify standard UTRs & process refunds (Super Admin only)',
        detail:
          'Approve or reject standard UPI / UTR submissions (or delegate per-hub payment permission to a Hub Manager), release escrow payouts, and issue all customer refunds.',
        ctaLabel: 'Open Payments & Refunds',
        ctaHref: '/admin',
      },
      {
        id: 'adm-chk-3',
        label: 'Use View-As Role Switcher for safe UI verification',
        detail:
          'Preview any role view without altering database permissions, and review the append-only audit trail regularly.',
        ctaLabel: 'Open Governance',
        ctaHref: '/admin',
      },
    ],
    articles: [
      {
        id: 'adm-utr-escrow-refunds',
        roleId: 'super_admin',
        title: 'UPI / UTR Verification, Escrow Releases & Exclusive Refund Authority',
        shortHint: 'UTR, Escrow & Refunds',
        category: 'Payments & Refunds',
        flowBadges: ['Verify UTR', 'Monitor Escrow', '15% PND/Vehicle Split', 'Super Admin Refunds'],
        summary:
          'Authoritative settlement rules across standard UPI UTRs, Pick N Drop / vehicle escrow, venue check-in escrow, and customer refunds.',
        steps: [
          'Standard UPI / UTR verification: UTR submissions are verified, approved, or rejected by a Super Admin, or by a Hub Manager granted manual payment confirmation permission for that hub.',
          'Pick N Drop & Vehicle Protected UPI: Prepaid UPI payments are verified and Protected UPI payouts are released by Dispatch Mediators, Hub Managers, or Admins (15% platform commission).',
          'Venue & Hotel booking escrow: Moves from Locked → Eligible automatically as soon as the host or staff verifies the customer’s Check-In OTP.',
          'Refunds: Only a Super Admin can issue refunds—review mediator or hub escalation notes in Admin Console before issuing any refund.',
        ],
        caution:
          'Never grant manual payment confirmation permission lightly—UTR approvals and Super Admin refunds are permanently recorded in the append-only audit log.',
        ctaLabel: 'Open Payments & Refunds',
        ctaHref: '/admin',
        routePrefixes: ['/admin'],
        keywords: ['utr', 'upi', 'escrow', 'refund', '15%', 'eligible', 'locked', 'payments', 'super admin', 'hub manager'],
      },
      {
        id: 'adm-hubs-taxonomy-plans',
        roleId: 'super_admin',
        title: 'Managing Town Hubs, Categories, Homepage & Pricing Plans',
        shortHint: 'Platform Config',
        category: 'Global Controls',
        flowBadges: ['Town Hubs', 'Category Tree', 'Plans & Trials', 'Homepage Layout'],
        summary:
          'Configure global building blocks that power every town hub without needing code deployments.',
        steps: [
          'Open Admin Console to launch new town hubs, configure local language recommendations, and maintain the neighborhood hierarchy.',
          'Review merchant-suggested subcategories and merge or approve them into the clean 3-level category tree.',
          'Configure Default Free and Pro plan quotas, free-trial windows, and Pay-Per passes in Plans & Monetization.',
          'Arrange featured homepage banners, shortcuts, and Helpbot FAQ overrides safely from the Branding & Content tabs.',
        ],
        ctaLabel: 'Open Admin Console',
        ctaHref: '/admin',
        routePrefixes: ['/admin'],
        keywords: ['admin', 'hubs', 'categories', 'plans', 'pricing', 'homepage', 'faq'],
      },
      {
        id: 'adm-roles-audit',
        roleId: 'super_admin',
        title: 'Role Promotions, Hub Assignments & Permanent Audit Logs',
        shortHint: 'Roles & Audit',
        category: 'Security & Governance',
        flowBadges: ['Verify Account', 'Assign Role or Hub', 'Review Audit Trail'],
        summary:
          'Promote trusted operators to Dispatch Desk or Hub Manager and track every sensitive governance action.',
        steps: [
          'Open Users & Roles in Admin Console to promote verified accounts to Dispatch Mediator or assign Hub Managers to specific towns (and toggle per-hub payment verification permission when needed).',
          'Use the Audit Log viewer to inspect every approval, payment verification, refund, plan change, and role update across the platform.',
          'Test customer or partner screens using the View-As switcher in the header menu without changing real user roles.',
        ],
        ctaLabel: 'Open Users & Audit',
        ctaHref: '/admin',
        routePrefixes: ['/admin'],
        keywords: ['roles', 'promote', 'hub manager', 'mediator', 'audit', 'logs', 'admin'],
      },
    ],
    rulesAndSafety: [
      {
        id: 'adm-rule-refunds',
        title: 'Only a Super Admin Can Issue Refunds',
        badge: 'Exclusive Authority',
        description:
          'Dispatch Mediators and Hub Managers can review disputes and release Pick N Drop or vehicle escrow payouts, but refund issuance is strictly restricted to Super Admins.',
      },
      {
        id: 'adm-rule-immutable',
        title: 'Immutable Audit Trail & Protected Super-Admin',
        badge: 'Tamper-Proof',
        description:
          'Audit logs are strictly append-only and primary super-admin accounts are protected at both the database and app layers.',
      },
    ],
    faqs: [
      {
        id: 'adm-faq-refund-utr',
        question: 'Who can verify UTRs, release escrow payouts, and issue refunds?',
        answer:
          'Standard UPI / UTR submissions are verified/approved or rejected by a Super Admin or a Hub Manager with manual payment confirmation permission for that hub. Pick N Drop and vehicle prepaid Protected UPI (15% commission) is verified and released by Dispatch Mediators, Hub Managers, or Admins. Venue and hotel Protected UPI moves Locked → Eligible automatically when the host verifies Check-In OTP. Only a Super Admin can issue refunds.',
        keywords: ['utr', 'escrow', 'refund', '15%', 'super admin', 'hub manager', 'mediator'],
        deepLinkUrl: '/admin',
        deepLinkLabel: 'Open Payments & Refunds',
      },
      {
        id: 'adm-faq-free',
        question: 'Can the Default Free plan be deleted?',
        answer:
          'No—one active Default Free plan is permanently required as the safe fallback baseline for every new or downgraded merchant.',
        keywords: ['default free', 'plan', 'delete', 'admin', 'pricing'],
        deepLinkUrl: '/admin',
        deepLinkLabel: 'Open Plans & Billing',
      },
    ],
  },
};

/**
 * Resolves any new GuideRoleId or legacy hat/role alias to a canonical GuideRoleId.
 */
export function resolveGuideRoleId(roleOrHat?: string | null): GuideRoleId {
  const normalized = String(roleOrHat || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  switch (normalized) {
    case 'customer':
    case 'visitor':
    case 'guest':
    case 'user':
    case 'buyer':
      return 'customer';

    case 'shop_cafe_owner':
    case 'owner':
    case 'merchant':
    case 'shop_owner':
    case 'cafe_owner':
    case 'restaurant_owner':
    case 'business':
    case 'business_owner':
      return 'shop_cafe_owner';

    case 'staff_pos':
    case 'staff':
    case 'pos':
    case 'cashier':
    case 'operator':
      return 'staff_pos';

    case 'print_shop':
    case 'print':
    case 'print_pro':
    case 'xerox':
      return 'print_shop';

    case 'venue_property_host':
    case 'venue':
    case 'turf':
    case 'stay':
    case 'hotel':
    case 'real_estate':
    case 'property':
    case 'host':
      return 'venue_property_host';

    case 'bus_vehicle_operator':
    case 'bus':
    case 'vehicle':
    case 'fleet':
    case 'transport':
    case 'travel':
      return 'bus_vehicle_operator';

    case 'pnd_driver':
    case 'driver':
    case 'rider':
    case 'courier':
    case 'delivery':
      return 'pnd_driver';

    case 'bulletin_publisher':
    case 'advertiser':
    case 'bulletin':
    case 'publisher':
      return 'bulletin_publisher';

    case 'mediator':
    case 'dispatch':
    case 'dispatcher':
      return 'mediator';

    case 'hub_manager':
    case 'hub':
    case 'hub_admin':
      return 'hub_manager';

    case 'super_admin':
    case 'superadmin':
    case 'admin':
    case 'master_control':
      return 'super_admin';

    default:
      return 'customer';
  }
}

export function getGuideById(roleOrHat?: string | null): GuideRoleDefinition {
  return GUIDE_REGISTRY_MAP[resolveGuideRoleId(roleOrHat)];
}

/**
 * Strictly RBAC-gated resolver for the 3 internal_ops roles (`mediator`, `hub_manager`, `super_admin`).
 * Signed-out visitors and standard partners ALWAYS receive `[]`.
 */
export function getAllowedInternalGuideRoles(
  userContext?: GuideUserContext | null
): InternalOpsGuideRoleId[] {
  if (!userContext) return [];

  const role = String(userContext.role || '').trim().toLowerCase();
  const realRole = String(userContext.realRole || '').trim().toLowerCase();
  const isSuper =
    Boolean(userContext.isSuperAdmin) ||
    role === 'super_admin' ||
    role === 'superadmin' ||
    realRole === 'super_admin' ||
    realRole === 'superadmin';

  if (isSuper) {
    return [...INTERNAL_OPS_GUIDE_ORDER];
  }

  const isAdmin = role === 'admin' || realRole === 'admin';
  if (isAdmin) {
    return ['mediator', 'hub_manager'];
  }

  const hasSession =
    Boolean(userContext.isAuthenticated) ||
    Boolean(role && role !== 'visitor' && role !== 'customer') ||
    Boolean(realRole && realRole !== 'visitor' && realRole !== 'customer');

  if (!hasSession) return [];

  const hasHubManager =
    Boolean(userContext.hasHubManagerHat) ||
    role === 'hub_manager' ||
    realRole === 'hub_manager' ||
    (userContext.managedHubsCount ?? 0) > 0;

  const hasMediator =
    Boolean(userContext.hasMediatorHat) ||
    role === 'mediator' ||
    realRole === 'mediator' ||
    hasHubManager;

  const allowed: InternalOpsGuideRoleId[] = [];
  if (hasMediator) allowed.push('mediator');
  if (hasHubManager) allowed.push('hub_manager');
  return allowed;
}

/**
 * Returns ALL visible guide roles for `/guides` & Chatbot:
 *  - All 8 `public_operational` roles (visible to everyone)
 *  - Plus only the RBAC-authorized `internal_ops` roles for the signed-in operator
 */
export function getVisibleGuideRoles(
  userContext?: GuideUserContext | null
): GuideRoleId[] {
  return [
    ...PUBLIC_OPERATIONAL_GUIDE_ORDER,
    ...getAllowedInternalGuideRoles(userContext),
  ];
}

/**
 * Resolves the best default/highlighted role tab for the signed-in user.
 */
export function resolvePrimaryUserGuideRole(
  userContext?: GuideUserContext | null
): GuideRoleId {
  if (!userContext) return 'customer';

  const internal = getAllowedInternalGuideRoles(userContext);
  if (internal.includes('super_admin')) return 'super_admin';
  if (internal.includes('hub_manager')) return 'hub_manager';
  if (internal.includes('mediator')) return 'mediator';

  const explicitRole = String(userContext.role || userContext.realRole || '')
    .trim()
    .toLowerCase();
  if (explicitRole && explicitRole !== 'visitor' && explicitRole !== 'customer') {
    const resolved = resolveGuideRoleId(explicitRole);
    const visible = getVisibleGuideRoles(userContext);
    if (visible.includes(resolved)) return resolved;
  }

  if (
    userContext.hasOwnerHat ||
    (userContext.ownedListingsCount ?? 0) > 0
  ) {
    return 'shop_cafe_owner';
  }
  if ((userContext.ownedVehiclesCount ?? 0) > 0) {
    return 'bus_vehicle_operator';
  }
  if (
    userContext.hasStaffHat ||
    (userContext.staffDelegationsCount ?? 0) > 0
  ) {
    return 'staff_pos';
  }
  if (userContext.hasDriverHat || userContext.driverActive) {
    return 'pnd_driver';
  }
  if (userContext.hasAdvertiserHat || (userContext.bulletinsCount ?? 0) > 0) {
    return 'bulletin_publisher';
  }

  return 'customer';
}

export function buildGuideArticleHref(
  roleId: GuideRoleId,
  articleId?: string | null
): string {
  const base = `/guides?role=${encodeURIComponent(roleId)}`;
  if (!articleId) return base;
  return `${base}&article=${encodeURIComponent(articleId)}`;
}

/**
 * Ranks articles for `<WorkspaceHelpDrawer />` using current `pathname` and optional `activeTab`
 * so the most relevant workflow rises to the top instead of blindly slicing `.slice(0, 3)`.
 */
export function getArticlesRankedForContext(
  roleOrHat: string | null | undefined,
  options?: {
    pathname?: string | null;
    activeTab?: string | null;
    includeRelatedOwnerVerticals?: boolean;
  }
): GuideArticle[] {
  const primaryRoleId = resolveGuideRoleId(roleOrHat);
  const path = String(options?.pathname || '').trim().toLowerCase();
  const tab = String(options?.activeTab || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ');
  const tabStopWords = new Set([
    'desk',
    'suite',
    'queue',
    'all',
    'and',
    'the',
    'for',
    'overview',
  ]);
  const tabTokens = tab
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !tabStopWords.has(t));

  // Owners & staff manage Shops, Print Shops, Venues/Properties, and Buses under `/workspace/owner` & `/workspace/staff`
  const candidateRoles: GuideRoleId[] = [primaryRoleId];
  if (
    options?.includeRelatedOwnerVerticals !== false &&
    (primaryRoleId === 'shop_cafe_owner' || primaryRoleId === 'staff_pos')
  ) {
    candidateRoles.push(
      'print_shop',
      'venue_property_host',
      'bus_vehicle_operator'
    );
  }

  const scored: Array<{ article: GuideArticle; score: number; index: number }> = [];
  let idx = 0;

  for (const rId of candidateRoles) {
    const guide = GUIDE_REGISTRY_MAP[rId];
    const isPrimary = rId === primaryRoleId;
    for (const article of guide.articles) {
      let score = isPrimary ? 10 : 0;

      if (path) {
        for (const prefix of article.routePrefixes) {
          const p = prefix.toLowerCase();
          if (p === '/') {
            if (path === '/') score += 6;
          } else if (path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`)) {
            score += 18 + Math.min(p.length, 16);
          } else if (path.startsWith(p)) {
            score += 12;
          }
        }
      }

      if (tabTokens.length > 0) {
        const hay = `${article.title} ${article.category} ${article.shortHint} ${article.keywords.join(' ')}`.toLowerCase();
        for (const tok of tabTokens) {
          if (article.keywords.some((k) => k.toLowerCase().includes(tok))) {
            score += 24;
          } else if (hay.includes(tok)) {
            score += 14;
          }
        }
      } else if (
        !isPrimary &&
        (article.id === 'host-venue-checkin' ||
          article.id === 'bus-manifest-boarding-otp' ||
          article.id === 'print-orders-quotes-privacy')
      ) {
        // Surface key cross-vertical operational desks in the drawer when no specific tab is active
        score += 4;
      }

      scored.push({ article, score, index: idx++ });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.article);
}

/**
 * Returns route-matched guide articles for the current page (used by AssistantWidget Quick Hints).
 */
export function getContextualGuideArticlesForRoute(
  pathname: string,
  allowedRoles: readonly GuideRoleId[],
  limit = 6
): GuideArticle[] {
  const path = String(pathname || '/').trim().toLowerCase();
  const visibleSet = new Set<GuideRoleId>(
    allowedRoles.length > 0 ? allowedRoles : PUBLIC_OPERATIONAL_GUIDE_ORDER
  );

  const scored: Array<{ article: GuideArticle; score: number; idx: number }> = [];
  let idx = 0;

  for (const rId of ALL_GUIDE_ROLE_ORDER) {
    if (!visibleSet.has(rId)) continue;
    const guide = GUIDE_REGISTRY_MAP[rId];
    for (const article of guide.articles) {
      let score = 0;
      for (const prefix of article.routePrefixes) {
        const p = prefix.toLowerCase();
        if (p === '/') {
          if (path === '/') score = Math.max(score, 8);
        } else if (path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`)) {
          score = Math.max(score, 25 + Math.min(p.length, 20));
        } else if (path.startsWith(p)) {
          score = Math.max(score, 15);
        }
      }
      if (score > 0) {
        scored.push({ article, score, idx: idx++ });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, limit).map((s) => s.article);
}

/**
 * Deterministic plain-English search across all authorized guide articles & FAQs.
 */
export function searchGuideRegistry(
  query: string,
  options?: {
    allowedRoles?: readonly GuideRoleId[];
    preferredRoleId?: GuideRoleId | string | null;
    pathname?: string | null;
    limit?: number;
  }
): GuideSearchResult[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];

  const allowedList: GuideRoleId[] =
    options?.allowedRoles && options.allowedRoles.length > 0
      ? ALL_GUIDE_ROLE_ORDER.filter((id) => options.allowedRoles!.includes(id))
      : [...PUBLIC_OPERATIONAL_GUIDE_ORDER];

  const preferredRole = options?.preferredRoleId
    ? resolveGuideRoleId(options.preferredRoleId)
    : null;
  const path = String(options?.pathname || '').trim().toLowerCase();
  const queryTokens = normalized
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);

  const results: GuideSearchResult[] = [];

  for (const roleId of allowedList) {
    const guide = GUIDE_REGISTRY_MAP[roleId];
    const roleBonus = preferredRole && roleId === preferredRole ? 4 : 0;
    const roleMetaText = `${guide.title} ${guide.shortTitle} ${guide.tagline} ${guide.keywords.join(' ')}`.toLowerCase();

    for (const article of guide.articles) {
      let score = 0;
      const titleLower = article.title.toLowerCase();
      const shortLower = article.shortHint.toLowerCase();
      const summaryLower = article.summary.toLowerCase();
      const stepsLower = article.steps.join(' ').toLowerCase();

      if (titleLower === normalized || shortLower === normalized) {
        score += 120;
      } else if (titleLower.includes(normalized)) {
        score += 45;
      }

      for (const kw of article.keywords) {
        const kwLower = kw.toLowerCase();
        if (!kwLower) continue;
        if (normalized.includes(kwLower)) {
          score += kwLower.length * 4;
        } else if (
          queryTokens.some((tok) => kwLower.includes(tok) || tok.includes(kwLower))
        ) {
          score += 7;
        }
      }

      for (const tok of queryTokens) {
        if (titleLower.includes(tok)) score += tok.length * 3;
        if (summaryLower.includes(tok)) score += Math.min(tok.length * 2, 8);
        if (stepsLower.includes(tok)) score += Math.min(tok.length, 4);
        if (roleMetaText.includes(tok)) score += 3;
      }

      if (score > 0) {
        if (path) {
          const routeMatch = article.routePrefixes.some((prefix) => {
            const p = prefix.toLowerCase();
            return p === '/' ? path === '/' : path.startsWith(p);
          });
          if (routeMatch) score += 6;
        }
        score += roleBonus;

        results.push({
          kind: 'article',
          id: article.id,
          roleId,
          roleShortTitle: guide.shortTitle,
          visibility: guide.visibility,
          score,
          title: article.title,
          shortHint: article.shortHint,
          summary: article.summary,
          steps: article.steps,
          proTip: article.proTip,
          caution: article.caution,
          ctaLabel: article.ctaLabel,
          ctaHref: article.ctaHref,
          guideDeepLinkUrl: buildGuideArticleHref(roleId, article.id),
          article,
        });
      }
    }

    for (const faq of guide.faqs) {
      let score = 0;
      const qLower = faq.question.toLowerCase();
      const aLower = faq.answer.toLowerCase();

      if (qLower === normalized) {
        score += 110;
      } else if (qLower.includes(normalized)) {
        score += 40;
      }

      for (const kw of faq.keywords) {
        const kwLower = kw.toLowerCase();
        if (!kwLower) continue;
        if (normalized.includes(kwLower)) {
          score += kwLower.length * 3.5;
        } else if (
          queryTokens.some((tok) => kwLower.includes(tok) || tok.includes(kwLower))
        ) {
          score += 6;
        }
      }

      for (const tok of queryTokens) {
        if (qLower.includes(tok)) score += tok.length * 2.5;
        if (aLower.includes(tok)) score += Math.min(tok.length, 4);
      }

      if (score > 0) {
        score += roleBonus;
        results.push({
          kind: 'faq',
          id: faq.id,
          roleId,
          roleShortTitle: guide.shortTitle,
          visibility: guide.visibility,
          score,
          title: faq.question,
          shortHint: guide.shortTitle,
          summary: faq.answer,
          ctaLabel: faq.deepLinkLabel || guide.entryLabel,
          ctaHref: faq.deepLinkUrl || guide.entryHref,
          guideDeepLinkUrl: buildGuideArticleHref(roleId),
          faq,
        });
      }
    }
  }

  results.sort((a, b) => b.score - a.score);
  const limit = options?.limit ?? 12;
  return results.slice(0, limit);
}

/* --------------------------------------------------------------------------
 * Checklist Persistence Helpers (Device LocalStorage)
 * ------------------------------------------------------------------------ */

export const GUIDE_CHECKLIST_STORAGE_KEY = 'ddoodle_role_guide_checklist_v23a';

export function readGuideChecklistProgress(
  roleOrHat: GuideRoleId | string
): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  const roleId = resolveGuideRoleId(roleOrHat);
  try {
    const raw = window.localStorage.getItem(GUIDE_CHECKLIST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Record<string, boolean>>;
    return parsed?.[roleId] && typeof parsed[roleId] === 'object'
      ? parsed[roleId]
      : {};
  } catch {
    return {};
  }
}

export function toggleGuideChecklistItem(
  roleOrHat: GuideRoleId | string,
  itemId: string
): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  const roleId = resolveGuideRoleId(roleOrHat);
  try {
    const raw = window.localStorage.getItem(GUIDE_CHECKLIST_STORAGE_KEY);
    const parsed = raw
      ? (JSON.parse(raw) as Record<string, Record<string, boolean>>)
      : {};
    const currentRoleMap =
      parsed?.[roleId] && typeof parsed[roleId] === 'object'
        ? { ...parsed[roleId] }
        : {};
    currentRoleMap[itemId] = !currentRoleMap[itemId];
    const nextAll = { ...parsed, [roleId]: currentRoleMap };
    window.localStorage.setItem(
      GUIDE_CHECKLIST_STORAGE_KEY,
      JSON.stringify(nextAll)
    );
    return currentRoleMap;
  } catch {
    return {};
  }
}

export function resetGuideChecklistProgress(
  roleOrHat: GuideRoleId | string
): void {
  if (typeof window === 'undefined') return;
  const roleId = resolveGuideRoleId(roleOrHat);
  try {
    const raw = window.localStorage.getItem(GUIDE_CHECKLIST_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, Record<string, boolean>>;
    delete parsed[roleId];
    window.localStorage.setItem(
      GUIDE_CHECKLIST_STORAGE_KEY,
      JSON.stringify(parsed)
    );
  } catch {
    // Ignore storage errors
  }
}
