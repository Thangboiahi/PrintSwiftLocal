# v37d-part2 — Customer Bookings, Inter-City Bus, Pick N Drop Dispatch & Final Launch Verification

- **Run:** 2026-12-03T00:29:13.409Z against `http://127.0.0.1:3000` (headless Chromium, travel date 2026-12-04 IST)
- **Summary:** 5 PASS · 0 WARN · 0 FAIL
- **Personas:** customer `customer.lamka@sim.ddoodle.in`, driver `driver.pnd@sim.ddoodle.in` (separate browser context), owners `owner.turf@sim.ddoodle.in` / `owner.bus@sim.ddoodle.in` (RLS sessions), mediator `mediator.lamka@sim.ddoodle.in` (RLS session for mediator_* RPCs)
- **Method:** every customer booking, seat selection, ride request and driver accept/OTP/POD step runs through the real UI. The service key is used only for pre-flight seeding, DB assertions, payment-desk approval via `fulfill_payment_intent`, and cleanup.

## Pre-flight

- Elim Arena resource: patched {} (was advance 50% / deposit 50%); active bookings tomorrow before run: 0; entitlement true
- Lamka Express: seeded `Lamka → Imphal Morning AC` (per_seat 2D matrix, 12 seats, ₹450 front/window · ₹350 standard, 07:00, 1C+1D held) and `Lamka → Aizawl Sumo Express` (per_person, 10 seats, ₹600, 06:00)
- driver.pnd: kyc verified, online true, fleet `two_wheeler`, hub beee2391-297b-4ba6-8927-f216c4852055; patched {}
- Mediator sim persona: existing (`f505422c-ebe4-4ba9-8180-be5b057b0a45`)

## Flow Results

| Flow | Title | Status | Evidence |
| --- | --- | --- | --- |
| FLOW-D7 | Sports Turf Customer Booking (Elim Arena) | **PASS** | slot 06:00 AM – 07:00 AM rate ₹800 (UI ₹800:true), 50% deposit ₹400 shown:true, CTA "Lock Slot & Pay ₹412"; DB DDB-2612-1908 pending_payment/pending_manual_review adv ₹400 bal ₹400 total ₹812; intent PSL-858F4C pending_manual ₹412; RLS customer:true owner.turf:true; reload: slot disabled:true "Booked":true; DB overlap insert rejected:true; /activity Bookings card:true |
| FLOW-D8 | Inter-City Bus 2D Seat Matrix (Lamka → Imphal Morning AC) | **PASS** | card pill "10 / 12 Seats Left"; 1C/1D held+disabled:true/true; Driver cell:true; 1A "Seat 1A — ₹450"; CTA "Proceed to Pay ₹450"; DB DD-BUS-2F2A77 seats 1A ₹450 pending_payment; intent DD-PAY-793DCE pending_manual; reload 1A disabled:true "Seat 1A — Booked"; RLS customer:true owner.bus:true; My Tickets pass:true; /activity receipt:true; owner.bus notified:1 |
| FLOW-D9 | Inter-City Bus Per-Person Quota (Lamka → Aizawl Sumo Express) | **PASS** | stepper 2 pax; "₹600 × 2 = ₹1,200"; CTA "Proceed to Pay ₹1,200"; DB DD-BUS-C1F06D seat_count 2 ₹1200; availability 10 → 8; card pill "8 / 10 Seats Left":true; owner.bus RLS:true; My Tickets pass:true; /activity receipt:true |
| FLOW-D10 | Pick N Drop Live Dispatch (customer.lamka ↔ driver.pnd) | **PASS** | order PND-261203-02C07E fare ₹52 (UI ₹52) → payment_submitted:true; mediator verify → escrow_held; customer UI OTPs shown:true match vault:true; driver saw job & accepted → driver_assigned:true; pickup OTP → picked_up:true; dropoff OTP+POD → delivered_pending_confirm:true (POD object in private bucket:true pod-1796257692098.webp 1552B); driver badge:true; mediator release → completed:true; customer /activity "Completed":true; customer status notifications 7; driver "Trip Assigned" notified:true |
| FLOW-D11 | Notifications, Activity & Runtime Health Audit | **PASS** | approved 3 intents → turf confirmed/advance_escrow_held, bus confirmed; customer notifications this run 10 covering 4/4 codes; drawer shows 4; /activity alerts panel shows 4; turf card Confirmed:true; PnD card:true; pageErrors 0, HTTP 5xx 0, native dialogs 0, native controls 0 |

## Runtime Health

- Uncaught page errors: 0
- HTTP 5xx responses: 0
- Native browser dialogs: 0

## Bugs Fixed During This Pass

1. **Bus payment modal hidden under seat modal (UI blocker):** `UniversalPaymentModal` overlay was `z-[90]`, below the still-mounted `BusSeatBookingModal` backdrop (`z-[95]`), so the UTR input was unreachable and a click closed the bus modal. Raised to `z-[110]` (`components/payments/UniversalPaymentModal.tsx`; still below `CustomSelectModal` `z-[130]` and `ConfirmDialog` `z-[150]`).
2. **Turf customers never got status notifications:** `trg_fn_v22a_orders_and_bookings()` read `NEW.status`, but `resource_bookings` only has `booking_status`. Fixed in Migration #83 (`20261208_pass_v37d_part2_booking_dispatch_notification_fixes.sql`).
3. **Driver never got "Trip Assigned":** `trg_fn_v22a_logistics_and_escrow()` notified `delivery_orders.driver_id` (`drivers.id`) instead of `drivers.profile_id`. Fixed in Migration #83. Verified live: driver.pnd received the notification.
4. **Bus tickets had no notifications:** added `trg_v37d_notify_bus_ticket_bookings` (operator "New Bus Ticket", passenger status updates and activity log). Verified live: owner.bus notified on every ticket; the passenger got "Bus Ticket Confirmed".
5. **Elim Arena data drift:** `deposit_percent` was 100 while `advance_percent` was 50 (the v33a sync trigger never reconciles on INSERT because of the column DEFAULT). Reconciled to 50 in pre-flight.

## Remaining Launch Blockers / Follow-ups (not fixed in this pass)

- **P1 — Hold lapse after UTR submit (double-booking risk):** bus seat-map/booking RPCs and the turf availability/create path only hold `pending_payment` rows for 15 minutes. `submit-utr` leaves bus tickets and turf bookings in `pending_payment` until the payments desk approves. A slot or seat therefore reappears as free 15 minutes after the customer has paid. For turf, the v33a overlap trigger still counts every `pending_payment` row, so the slot shows as open but booking it fails with a generic 400. Holds should follow the linked `payment_intents.status = 'pending_manual'`.
- **P1 — `verify_bus_boarding_otp` accepts `pending_payment` tickets**, so an unpaid passenger can be boarded.
- **P1 — Plaintext turf check-in OTP is readable by the operator:** `resource_bookings.checkin_otp` is written by `/api/bookings/create` alongside the vaulted copy, which breaks the zero-trust OTP rule.
- **P2 — `/activity` does not list bus tickets** (only the `payment_intents` receipt). Tickets live under `/bookings?tab=my_tickets`.
- **P2 — Cosmetic:** the bus modal header and owner schedule card always show `/seat` even in per-person mode, and the InterCityBusTab empty-state link targets `/workspace/owner?tab=bookings_stays` (the owner tab is `bookings`).
- **Ops:** Pick N Drop requires a mediator (UPI verify, then escrow release) to reach `completed`. The driver path ends at `delivered_pending_confirm` by design. This pass added sim persona `mediator.lamka@sim.ddoodle.in` (kept). The dev server's cold compiles took up to ~100 s per route, so use a production build for launch-day load.

## Cleanup

- delivery-pods: removed 1 POD object(s) for 05c281f8-c1ae-41a4-9869-433a45693827
- payment_intents (pick_n_drop): deleted 1
- delivery_orders (+cascade secrets/events/transactions): deleted 1
- merchant_settlements: deleted 1
- vertical_order_customer_otps: deleted 1
- payment_intents (resource_booking): deleted 1
- resource_bookings: deleted 1
- payment_intents (bus_ticket): deleted 2
- bus_ticket_bookings: deleted 2
- bus_schedules: deleted 2
- bus_routes: deleted 2
- notifications (DDB-2612-1908): deleted 2
- notifications (DD-BUS-2F2A77): deleted 2
- notifications (DD-BUS-C1F06D): deleted 2
- notifications (PND-261203-02C07E): deleted 8

