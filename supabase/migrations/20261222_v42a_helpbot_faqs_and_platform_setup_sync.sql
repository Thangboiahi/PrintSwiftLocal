-- ============================================================================
-- Sprint v42a: Helpbot FAQs, Subscription Plan Highlights & Event Ticket Policy
-- Idempotent & atomic. Zero extension functions touched.
-- ============================================================================
BEGIN;

-- 1. Add missing event_ticket payment_feature_policy
INSERT INTO public.payment_feature_policies (
  scope_key, scope_type, label, upi_enabled, manual_enabled, escrow_required, allow_listing_override
) VALUES (
  'event_ticket', 'feature', 'Community Event Tickets & Passes', true, true, true, false
)
ON CONFLICT (scope_key) DO UPDATE SET
  label = EXCLUDED.label,
  upi_enabled = true,
  manual_enabled = true,
  escrow_required = true;

-- 2. Refresh subscription_plans highlight bullets to reflect all v40v–v41e capabilities
UPDATE public.subscription_plans
SET highlights = ARRAY[
  '1 storefront with 4 bookable turfs, courts, halls or study desks',
  'Multi-court tiered pricing bands, recurring series & WhatsApp Status posters',
  '2D Study Hall desk builder, Protected UPI & Direct/Offline ledger',
  '1 staff seat & 2 monthly community bulletins',
  '8 gallery photos, 1 360° view & 1 YouTube video per listing'
]
WHERE slug = 'booking_starter';

UPDATE public.subscription_plans
SET highlights = ARRAY[
  '4 standalone vehicles or fixed routes (Bus, Bolero, Sumo, Taxi, Rental)',
  '2D Seat Matrix, ordered waypoints, 1-tap return legs & bulk 7/14/30d schedules',
  'Shared Public Stands, opt-in Booking Counters & Counter QR Check-In',
  '2 staff seats for boarding desks, 8 gallery photos & 2 360° tours per vehicle'
]
WHERE slug = 'vehicle_booking_starter';

UPDATE public.subscription_plans
SET highlights = ARRAY[
  '10 monthly bulletin & event posts (up to 5 active at once)',
  'Flexible Events: Host at listed venues, booked halls, or open grounds',
  'Info / External Link / Native DD oodle Tickets + offline counter sales',
  'Temporary Gate Volunteer check-in invites & YouTube embeds (7-day trial)'
]
WHERE slug = 'advertiser_bulletin_starter';

-- 3. Upsert crisp, plain-English Helpbot FAQs covering every v40v–v42a feature
DELETE FROM public.helpbot_faqs
WHERE category IN ('v42a_stands', 'v42a_turfs', 'v42a_study', 'v42a_events', 'v42a_offline', 'v42a_directions', 'v42a_share', 'v42a_print', 'v42a_civic', 'v42a_waypoints');

INSERT INTO public.helpbot_faqs (category, question, answer, keywords, deep_link_url, sort_order, is_active) VALUES
(
  'v42a_stands',
  'How do shared vehicle stands work?',
  'Operators can keep an Independent Pin, join a shared Public Stand (like Tuibong Stand or Lamka Bazar Stand), or link to an opt-in Booking Counter. When 2 or more vehicles share a stand, Explore groups them into one clean pin—tap it to compare vehicles, fares, and depart times.',
  ARRAY['stand','shared stand','tuibong','counter','vehicle','taxi','sumo','bolero','pin'],
  '/explore?vertical=vehicle_fleet',
  101,
  true
),
(
  'v42a_waypoints',
  'How do intercity bus waypoints and return legs work?',
  'Vehicles on corridors like Lamka to Aizawl or Imphal list ordered intermediate stops (e.g., Moirang, Sairang, Lengpui). Pick your exact boarding and dropping stop to see the segment fare. Operators can generate return legs and bulk 7/14/30-day departures in one tap.',
  ARRAY['bus','waypoint','stop','return leg','bulk schedule','aizawl','imphal','segment fare'],
  '/bookings?tab=buses',
  102,
  true
),
(
  'v42a_turfs',
  'How do multi-court turf bookings and recurring slots work?',
  'Sports arenas list individual pitches or courts with tiered hourly pricing (morning, afternoon, prime evening), weekly off-days, and add-ons. You can book a single hour or repeat weekly—conflict dates are skipped automatically and checked in via QR or 4-digit OTP.',
  ARRAY['turf','futsal','court','badminton','volleyball','recurring','weekly','booking'],
  '/bookings?tab=turfs',
  103,
  true
),
(
  'v42a_study',
  'How do multi-floor study hall 2D desk bookings work?',
  'Open any study hall on Bookings to switch between floors or rooms, inspect amenities (AC, Wi-Fi, power plugs), and pick your exact desk on the interactive 2D map. Day, weekly, and monthly passes prevent duplicate desk bookings automatically.',
  ARRAY['study hall','desk','seat map','2d','library','monthly pass','reading room'],
  '/bookings',
  104,
  true
),
(
  'v42a_events',
  'How do flexible community events work between Organizers and Venue Owners?',
  'Advertisers & Organizers can publish events without owning a storefront—hosted at a booked hall, a soft-linked venue (with 1-tap Venue Owner confirmation), or an open ground. Choose Free at Gate, External Ticket Link, or Native DD oodle Tickets with QR Gate Passes and volunteer scanners.',
  ARRAY['event','organizer','ticket','rsvp','venue','volunteer','gate scanner','advertiser'],
  '/bookings?tab=events',
  105,
  true
),
(
  'v42a_offline',
  'How do I confirm a booking paid offline or log a walk-in?',
  'Use Walk-In / Phone Block to lock a single or recurring slot in 2 taps—payment method (Cash, Direct UPI, External/Paper) is optional. Only the Business Owner (never delegated staff) can mark a pending online booking "Paid Offline", which cancels stale online proofs and separates Direct & Offline totals from Protected UPI settlements.',
  ARRAY['paid offline','walk-in','cash','direct upi','two bucket','ledger','offline','block'],
  '/guides',
  106,
  true
),
(
  'v42a_directions',
  'How do in-app map directions work?',
  'Every Directions button opens the live route right inside Explore with your origin, destination pin, and route line. From the Route Dock, you can switch straight to Pick N Drop with the same pins or tap "Open in Google Maps" for hands-free road navigation.',
  ARRAY['directions','navigate','map','route','google maps','explore','pick n drop'],
  '/explore',
  107,
  true
),
(
  'v42a_share',
  'How do QR-embedded WhatsApp share cards work?',
  'Tap Share on any shop, vehicle, event, or civic office to preview a branded DD oodle card with a scannable QR code. Send directly on WhatsApp or download the PNG for Status/Stories—anyone can scan to open that exact page immediately.',
  ARRAY['share','whatsapp','qr','qr card','png','status','poster'],
  '/explore',
  108,
  true
),
(
  'v42a_print',
  'How does the Print & Digital 48-hour private vault work?',
  'Uploaded PDFs and documents are verified server-side for page count, stored strictly in a private encrypted bucket (blind to Mediators and Hub Managers), accessible only to your chosen print shop via short-lived links, and automatically purged 48 hours after collection or cancellation.',
  ARRAY['print','pdf','vault','private','48h','purge','xerox','document'],
  '/guides',
  109,
  true
),
(
  'v42a_civic',
  'Is the Civic & Emergency Directory free of ads?',
  'Yes. Hospitals, police, fire stations, government offices, schools, and helplines carry zero ads, zero paywalls, and zero shopping clutter. They work offline, show live expiring civic alerts and document checklists, and offer 1-tap emergency dialing plus "Follow Official Notices".',
  ARRAY['civic','hospital','police','emergency','helpline','offline','checklist','ad-free'],
  '/civic',
  110,
  true
);

COMMIT;
