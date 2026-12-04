-- =============================================================================
-- Pass v38f — Sync helpbot_faqs (4th help source) with guide/tutorial ground truth
-- Source of truth: lib/guides/registry.ts, lib/guides/role-guides.ts,
--                  lib/tutorials/tutorial-registry.ts (commit cd4acc8)
-- Rules aligned:
--   * Manual UPI UTRs approved/rejected by Super Admin or an authorized Hub
--     Manager (hub_managers.can_confirm_manual_payments = true). Only a Super
--     Admin issues refunds.
--   * Pick N Drop & vehicle prepaid UPI verification + escrow payouts (15%
--     platform commission) handled by Dispatch Mediators, Hub Managers, Admins.
--   * Venue/hotel escrow moves Locked -> Eligible automatically on Check-In OTP.
--   * POS Counter sales: no OTP, no escrow.
--   * Bus boarding: Confirmed (paid) tickets only + platform 4-digit OTP.
--   * Turf/venue Check-In OTP: 5 attempts, then 15-minute lockout.
-- Idempotent: UPDATE by fixed id + INSERT ... ON CONFLICT (id) DO UPDATE.
-- =============================================================================
BEGIN;

-- Existing row: Pick N Drop OTPs + escrow release
UPDATE public.helpbot_faqs SET
  answer = 'Every Pick N Drop order generates two private platform OTPs: a Pickup OTP you share with the driver only at handover, and a Delivery OTP the recipient shares only after inspecting the parcel or LPG cylinder. Drivers cannot see or reset these codes. Prepaid UPI payments are verified, and escrow payouts released after confirmed completion, by Dispatch Mediators, Hub Managers, or Admins (15% platform commission).',
  keywords = ARRAY['otp','pick n drop','delivery','parcel','lpg','escrow','driver','mediator','payout','15%','commission']
WHERE id = 'a6400000-0000-4000-8000-000000000002';

-- Existing row: Manual UPI / Razorpay
UPDATE public.helpbot_faqs SET
  answer = 'At checkout you can pay by Manual UPI (1-tap UPI app link or QR code, then enter your 12-digit UTR) or by Razorpay when online gateway payments are enabled. Manual UPI UTRs are approved or rejected by a Super Admin or an authorized Hub Manager with manual payment confirmation permission. Pick N Drop and vehicle prepaid UPI payments are verified by Dispatch Mediators, Hub Managers, or Admins. Only a Super Admin can issue refunds.',
  keywords = ARRAY['upi','utr','razorpay','payment','qr','verify','approve','reject','hub manager','super admin','refund','pay']
WHERE id = 'a6400000-0000-4000-8000-000000000003';

-- Existing row: POS + bookings overview
UPDATE public.helpbot_faqs SET
  answer = 'Subscribed Lamka merchants run walk-in POS Counter shifts (Cash, UPI, Card, or Split) with 80mm thermal receipts; POS sales complete directly with no OTP and no escrow. Online turf, homestay/hotel, and inter-city bus seat bookings use instant conflict protection, promo codes, and private platform OTPs (Check-In OTP for venues, 4-digit Boarding OTP for buses).',
  keywords = ARRAY['lang:en','pos','bookings','turf','bus','seat','receipt','no otp','no escrow']
WHERE id = 'e66c6b95-8b56-436c-b1db-114f055d4246';

INSERT INTO public.helpbot_faqs (id, category, question, answer, keywords, deep_link_url, sort_order, is_active)
VALUES
  ('a6400000-0000-4000-8000-000000000101', 'Payments',
   'Who approves my manual UPI payment (UTR) and who can issue refunds?',
   'Manual UPI UTRs are approved or rejected by a Super Admin or by an authorized Hub Manager whose account has manual payment confirmation permission. Hub Managers without that permission cannot approve or reject standard UTRs. If you need to cancel after paying, open the booking in My Orders & Activity and tap Cancel / Request Refund — Dispatch Mediators or Hub Managers verify status and escalate, but only a Super Admin can issue refunds.',
   ARRAY['utr','manual upi','approve','reject','hub manager','super admin','refund','cancel'],
   '/profile', 31, true),
  ('a6400000-0000-4000-8000-000000000102', 'Pick N Drop',
   'Who verifies Pick N Drop and vehicle UPI payments and releases escrow payouts?',
   'Prepaid UPI payments for Pick N Drop and scheduled vehicle bookings are verified, and escrow payouts released after confirmed completion, by Dispatch Mediators, Hub Managers, or Admins. A 15% platform commission applies to Pick N Drop and vehicle escrow payouts.',
   ARRAY['pick n drop','vehicle','upi','escrow','payout','mediator','hub manager','15%','commission'],
   '/pick-n-drop', 21, true),
  ('a6400000-0000-4000-8000-000000000103', 'Shop Owners',
   'Do POS Counter sales use OTPs or escrow?',
   'No. In-person POS Counter sales (Cash, UPI, Card, or Split) complete directly at the counter, record a completed order, and deduct live inventory immediately — no OTP and no escrow. Only online deliveries, bus tickets, and venue/hotel bookings use OTP verification.',
   ARRAY['pos','counter','walk-in','no otp','no escrow','inventory','receipt','split'],
   '/workspace/pos', 61, true),
  ('a6400000-0000-4000-8000-000000000104', 'Bus',
   'How does bus boarding work, and can a Pending Payment ticket board?',
   'New bus tickets stay in Pending Payment until payment is approved, which flips them to Confirmed. Only Confirmed (paid) tickets can board — unpaid or pending tickets are refused. At the boarding point, share your platform-generated 4-digit Boarding OTP from My Orders & Activity (saved offline in your Profile) so the bus owner or staff marks your seat Boarded. Operators cannot generate or overwrite your Boarding OTP.',
   ARRAY['bus','ticket','boarding','boarding otp','4-digit','confirmed','pending payment','boarded'],
   '/bookings', 71, true),
  ('a6400000-0000-4000-8000-000000000105', 'Bookings',
   'How does turf or venue Check-In OTP work, and what if the code is entered wrong?',
   'At arrival, read your private Check-In OTP from My Orders & Activity so the host or staff can mark you Checked In. Up to 5 attempts are allowed before a 15-minute lockout triggers. Hosts and staff cannot reset or overwrite your Check-In OTP.',
   ARRAY['turf','venue','check-in','otp','5 attempts','15-minute','lockout','hotel'],
   '/bookings', 72, true),
  ('a6400000-0000-4000-8000-000000000106', 'Bookings',
   'When does venue or hotel booking escrow unlock?',
   'Venue and hotel booking escrow stays Locked until check-in, then moves from Locked to Eligible automatically as soon as the host or staff verify the customer''s Check-In OTP (marking the booking Checked In). Any remaining balance marked collected at the venue updates the payment to direct-paid confirmed.',
   ARRAY['escrow','locked','eligible','check-in','otp','venue','hotel','unlock'],
   '/bookings', 73, true)
ON CONFLICT (id) DO UPDATE SET
  category = EXCLUDED.category,
  question = EXCLUDED.question,
  answer = EXCLUDED.answer,
  keywords = EXCLUDED.keywords,
  deep_link_url = EXCLUDED.deep_link_url,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active;

COMMIT;
