/**
 * First-Time Interactive Tutorials Registry & Storage Engine (Pass V6-B)
 *
 * Manages 5 guided 3–4 step page walkthroughs with:
 *  - Per-tour completion tracking (`dd_tutorials_completed`)
 *  - Permanent global opt-out (`dd_tutorials_disabled_permanently`)
 *  - Session-only temporary skip (`dd_tutorials_session_skipped`)
 *  - Synced reset with Pick N Drop crosshair picker guide (`dd_pnd_picker_tips_hidden`)
 */

export type TutorialTourId =
  | 'home'
  | 'explore'
  | 'bookings'
  | 'pick_n_drop'
  | 'activity'
  | 'workspace';

export interface TutorialStep {
  id: string;
  /** CSS selector targeting a `data-tour="..."` element on the page */
  targetSelector: string;
  title: string;
  description: string;
}

export interface TutorialTourDefinition {
  id: TutorialTourId;
  label: string;
  matchPath: (pathname: string, search?: string) => boolean;
  steps: TutorialStep[];
}

export const STORAGE_KEY_TUTORIALS_COMPLETED = 'dd_tutorials_completed';
export const STORAGE_KEY_TUTORIALS_DISMISSED = 'dd_tutorials_dismissed';
export const STORAGE_KEY_TUTORIALS_DISABLED =
  'dd_tutorials_disabled_permanently';
export const SESSION_KEY_TUTORIALS_SKIPPED = 'dd_tutorials_session_skipped';
export const STORAGE_KEY_PND_PICKER_TIPS_HIDDEN = 'dd_pnd_picker_tips_hidden';
export const TUTORIALS_STATE_CHANGED_EVENT = 'dd:tutorials-state-changed';

export const TUTORIAL_TOURS: TutorialTourDefinition[] = [
  {
    id: 'home',
    label: 'Home Launchpad',
    matchPath: (pathname) => pathname === '/',
    steps: [
      {
        id: 'home-hub',
        targetSelector: '[data-tour="home-hub-switcher"]',
        title: 'Switch Your Local Hub',
        description:
          'Tap the DD oodle emblem or hub selector anytime to jump between Churachandpur, Aizawl, and other active hubs.',
      },
      {
        id: 'home-search',
        targetSelector: '[data-tour="home-hero-search"]',
        title: 'Universal Instant Command Search',
        description:
          'Type anytime (or press ⌘K) to search features, places, items, dishes, helplines, rides, settings, and permitted workspace shortcuts live.',
      },
      {
        id: 'home-launcher',
        targetSelector: '[data-tour="home-service-launcher"]',
        title: '16-Tile Service & Shortcut Deck',
        description:
          'Filter by Daily & Orders, Explore & Book, Mobility & Civic, or Community & Earn—or tap Quick Jump chips with pre-applied filters.',
      },
      {
        id: 'home-menu',
        targetSelector: '[data-tour="home-nav-menu"]',
        title: 'Live Nav Badges & Menu',
        description:
          'Track live active orders, alerts, Invite & Referrals, and your operational Workspaces right from the top menu.',
      },
    ],
  },
  {
    id: 'explore',
    label: 'Explore Map',
    matchPath: (pathname) => pathname.startsWith('/explore'),
    steps: [
      {
        id: 'explore-categories',
        targetSelector: '[data-tour="explore-categories"]',
        title: 'Collapsible Smart Categories',
        description:
          'Tap any category pill to filter pins or browse subcategories while keeping the map spacious and clean.',
      },
      {
        id: 'explore-pins',
        targetSelector: '[data-tour="explore-map-canvas"]',
        title: 'Smart Pins & Zoom-to-Plot Polygons',
        description:
          'Tap logo/feature pins for previews, zoom past level 16 on Real Estate properties to morph pins into exact plot boundaries with Area + Price, or long-press anywhere on the map.',
      },
      {
        id: 'explore-pnd',
        targetSelector: '[data-tour="explore-pnd-handle"]',
        title: 'Unified Route, Directions & Pick N Drop Studio',
        description:
          'Open the unified Journey Studio to pick Point A & B, view live road Directions & ETA, and switch seamlessly to Pick N Drop booking in one tap.',
      },
      {
        id: 'explore-toolbox',
        targetSelector: '[data-tour="explore-toolbox"]',
        title: 'Map Presets & Toolbox',
        description:
          'Switch between Everyday Discovery, Clean & Simple, Property & Plots, and Pro Measure & Survey presets or toggle map layer tools.',
      },
    ],
  },
  {
    id: 'bookings',
    label: 'Scheduled Bookings Hub',
    matchPath: (pathname) =>
      pathname.startsWith('/bookings') || pathname.startsWith('/vehicles'),
    steps: [
      {
        id: 'bookings-tabs',
        targetSelector: '[data-tour="bookings-tabs"]',
        title: 'All Scheduled Bookings in One Hub',
        description:
          'Swipe seamlessly across Inter-Hub Bus & Shared Stands, Multi-Court Turfs, Multi-Floor Study Halls, Halls & Stays, Flexible Community Events, and Table Reservations.',
      },
      {
        id: 'bookings-filters',
        targetSelector: '[data-tour="bookings-filters"]',
        title: 'Quick Date, Locality & Price Filters',
        description:
          'Filter by Today, Tomorrow, This Weekend, or route & locality to pinpoint available departures, seats, and open slots fast.',
      },
      {
        id: 'bookings-cards',
        targetSelector: '[data-tour="bookings-cards"]',
        title: 'Instant Booking, In-App Route & QR Share',
        description:
          'Reserve seats or slots directly, tap Directions for an in-app Explore route (with Google Maps option), or share a QR-embedded WhatsApp card.',
      },
      {
        id: 'bookings-otp-escrow',
        targetSelector: '[data-tour="bookings-cards"]',
        title: 'Boarding & Check-In OTP Protection',
        description:
          'Online seats and slots stay Pending Payment until verified (or confirmed offline by the owner). Confirmed bookings unlock your 4-digit Boarding or Check-In OTP (5 attempts before a 15-minute lockout), protecting both customer and operator under Protected UPI.',
      },
    ],
  },
  {
    id: 'pick_n_drop',
    label: 'Pick N Drop',
    matchPath: (pathname, search = '') => {
      const cleanPath = (pathname || '/').split('?')[0] || '/';
      if (cleanPath.startsWith('/pick-n-drop')) return true;
      if (cleanPath.startsWith('/explore')) {
        const sp = new URLSearchParams(search);
        return (
          sp.get('mode') === 'pick_n_drop' ||
          sp.get('pnd') === '1' ||
          Boolean(sp.get('pickupListingId'))
        );
      }
      return false;
    },
    steps: [
      {
        id: 'pnd-mode',
        targetSelector: '[data-tour="pnd-service-mode"]',
        title: 'Choose Your Service Type',
        description:
          'Pick Parcel delivery, a quick Passenger Ride, or LPG Cylinder Exchange—fares calculate live by route distance.',
      },
      {
        id: 'pnd-picker',
        targetSelector: '[data-tour="pnd-map-picker"]',
        title: 'Unified Map Journey & Crosshair Picker',
        description:
          'Tap "Pin on Map" inside /explore?mode=pick_n_drop—center the crosshair or tap any listing to lock Pickup (A) & Dropoff (B) with live road route distance and ETA.',
      },
      {
        id: 'pnd-otps',
        targetSelector: '[data-tour="pnd-otp-info"]',
        title: 'Secure Sender & Recipient OTPs',
        description:
          'Every dispatch generates separate Pickup and Dropoff OTPs so handovers stay safe and verifiable.',
      },
    ],
  },
  {
    id: 'activity',
    label: 'Activity & Ledger',
    matchPath: (pathname) => pathname.startsWith('/activity'),
    steps: [
      {
        id: 'activity-tabs',
        targetSelector: '[data-tour="activity-tabs"]',
        title: 'Live Order & Booking Tabs',
        description:
          'Switch between Pick N Drop, Vehicle & Venue Bookings, Food & Shop Orders, Print Jobs, and Payment Receipts.',
      },
      {
        id: 'activity-otp',
        targetSelector: '[data-tour="activity-share-otp"]',
        title: 'One-Tap Share Dropoff OTP',
        description:
          'Send the recipient their Dropoff OTP via WhatsApp or your phone’s native share sheet in one tap.',
      },
      {
        id: 'activity-tracker',
        targetSelector: '[data-tour="activity-tracker"]',
        title: 'Receipts, Protected UPI & Full Tracking',
        description:
          'Track live milestones, 4-digit bus Boarding OTPs, and venue Check-In OTPs. Manual UPI UTRs are verified by Super Admins or permitted Hub Managers; Pick N Drop & vehicle Protected UPI (15% commission) is released by Mediators, Hub Managers, or Admins; only a Super Admin can issue refunds.',
      },
    ],
  },
  {
    id: 'workspace',
    label: 'Workspaces & Role Desks',
    matchPath: (pathname) => pathname.startsWith('/workspace'),
    steps: [
      {
        id: 'ws-hats',
        targetSelector: '[data-tour="workspace-hat-switcher"]',
        title: 'Operational Workspace Switcher',
        description:
          'Switch cleanly between your active business, staff, fleet, and management consoles from one top bar.',
      },
      {
        id: 'ws-nav-shell',
        targetSelector: '[data-testid="workspace-hat-role-guide-btn"]',
        title: 'Contextual Role Guide (?) & More Menu',
        description:
          'Tap "Role Guide" anytime for checklists covering Shared Stands, Bulk Departures, Multi-Court Turfs, 2D Study Desks, Flexible Events, Paid Offline & Two-Bucket Ledger, and In-App Directions. Secondary card actions live neatly inside each More ▾ menu.',
      },
      {
        id: 'ws-business',
        targetSelector: '[data-tour="workspace-business-selector"]',
        title: 'Active Business & Scope Selector',
        description:
          'Select which storefront, vehicle stand, or assigned hub you are operating to manage live orders, slots, catalogues, and moderation queues.',
      },
      {
        id: 'ws-quotas',
        targetSelector: '[data-tour="workspace-quota-meters"]',
        title: 'Plan Entitlements, Trials & Pay-Per Quotas',
        description:
          'Track Default Free baseline features, one-time free trials, active Pro quotas, staff seat limits, and soft-expired Pay-Per renewals in one place.',
      },
    ],
  },
];

function notifyTutorialChange(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(TUTORIALS_STATE_CHANGED_EVENT));
  } catch {
    // Ignore event dispatch failures
  }
}

export function resolveTourForPath(
  pathname: string,
  search = ''
): TutorialTourDefinition | null {
  const cleanPath = (pathname || '/').split('?')[0] || '/';
  const rawSearch =
    search || (pathname.includes('?') ? pathname.slice(pathname.indexOf('?')) : '');
  // Prioritize pick_n_drop walkthrough when Pick N Drop launch params are active on /explore
  if (cleanPath.startsWith('/explore')) {
    const sp = new URLSearchParams(rawSearch);
    if (
      sp.get('mode') === 'pick_n_drop' ||
      sp.get('pnd') === '1' ||
      Boolean(sp.get('pickupListingId'))
    ) {
      return TUTORIAL_TOURS.find((t) => t.id === 'pick_n_drop') || null;
    }
  }
  return TUTORIAL_TOURS.find((t) => t.matchPath(cleanPath, rawSearch)) || null;
}

export function readCompletedTutorials(): TutorialTourId[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_TUTORIALS_COMPLETED);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (id): id is TutorialTourId =>
        typeof id === 'string' &&
        TUTORIAL_TOURS.some((tour) => tour.id === id)
    );
  } catch {
    return [];
  }
}

export function markTutorialCompleted(tourId: TutorialTourId): void {
  if (typeof window === 'undefined') return;
  try {
    const current = new Set(readCompletedTutorials());
    current.add(tourId);
    window.localStorage.setItem(
      STORAGE_KEY_TUTORIALS_COMPLETED,
      JSON.stringify(Array.from(current))
    );
    notifyTutorialChange();
  } catch {
    // Ignore storage errors
  }
}

export function readTutorialsDisabledPermanently(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      window.localStorage.getItem(STORAGE_KEY_TUTORIALS_DISABLED) === 'true'
    );
  } catch {
    return false;
  }
}

export function writeTutorialsDisabledPermanently(disabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (disabled) {
      window.localStorage.setItem(STORAGE_KEY_TUTORIALS_DISABLED, 'true');
    } else {
      window.localStorage.removeItem(STORAGE_KEY_TUTORIALS_DISABLED);
    }
    notifyTutorialChange();
  } catch {
    // Ignore storage errors
  }
}

export function readSessionSkippedTutorials(): TutorialTourId[] {
  if (typeof window === 'undefined') return [];
  const merged = new Set<TutorialTourId>();
  try {
    const localRaw = window.localStorage.getItem(STORAGE_KEY_TUTORIALS_DISMISSED);
    if (localRaw) {
      const parsed = JSON.parse(localRaw) as unknown;
      if (Array.isArray(parsed)) {
        for (const id of parsed) {
          if (typeof id === 'string' && TUTORIAL_TOURS.some((tour) => tour.id === id)) {
            merged.add(id as TutorialTourId);
          }
        }
      }
    }
  } catch {
    // Ignore localStorage errors
  }
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY_TUTORIALS_SKIPPED);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const id of parsed) {
          if (typeof id === 'string' && TUTORIAL_TOURS.some((tour) => tour.id === id)) {
            merged.add(id as TutorialTourId);
          }
        }
      }
    }
  } catch {
    // Ignore sessionStorage errors
  }
  return Array.from(merged);
}

export function markTutorialSkippedForSession(tourId: TutorialTourId): void {
  if (typeof window === 'undefined') return;
  try {
    const current = new Set(readSessionSkippedTutorials());
    current.add(tourId);
    const serialized = JSON.stringify(Array.from(current));
    window.localStorage.setItem(STORAGE_KEY_TUTORIALS_DISMISSED, serialized);
    window.sessionStorage.setItem(SESSION_KEY_TUTORIALS_SKIPPED, serialized);
    notifyTutorialChange();
  } catch {
    // Ignore storage errors
  }
}

export function shouldAutoStartTour(tourId: TutorialTourId): boolean {
  if (readTutorialsDisabledPermanently()) return false;
  if (readCompletedTutorials().includes(tourId)) return false;
  if (readSessionSkippedTutorials().includes(tourId)) return false;
  return true;
}

export function resetAllTutorials(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY_TUTORIALS_COMPLETED);
    window.localStorage.removeItem(STORAGE_KEY_TUTORIALS_DISMISSED);
    window.localStorage.removeItem(STORAGE_KEY_TUTORIALS_DISABLED);
    window.localStorage.removeItem(STORAGE_KEY_PND_PICKER_TIPS_HIDDEN);
    window.sessionStorage.removeItem(SESSION_KEY_TUTORIALS_SKIPPED);
    notifyTutorialChange();
  } catch {
    // Ignore storage errors
  }
}
