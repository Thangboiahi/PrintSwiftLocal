# v37d-part2 — Customer Bookings, Inter-City Bus, Pick N Drop Dispatch & Final Launch Verification

- **Run:** 2026-12-03T05:12:45.218Z against `http://127.0.0.1:3000` (headless Chromium, travel date 2026-12-04 IST)
- **Summary:** 7 PASS · 0 WARN · 0 FAIL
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
| FLOW-D7 | Sports Turf Customer Booking (Elim Arena) | **PASS** | slot 06:00 AM – 07:00 AM rate ₹800 (UI ₹800:true), 50% deposit ₹400 shown:true, CTA "Lock Slot & Pay ₹412"; DB DDB-2612-1142 pending_payment/pending_manual_review adv ₹400 bal ₹400 total ₹812; intent PSL-D4BC7D pending_manual ₹412; RLS customer:true owner.turf:true; reload: slot disabled:true "Booked":true; DB overlap insert rejected:true; /activity Bookings card:true |
| FLOW-D8 | Inter-City Bus 2D Seat Matrix (Lamka → Imphal Morning AC) | **PASS** | card pill "10 / 12 Seats Left"; 1C/1D held+disabled:true/true; Driver cell:true; 1A "Seat 1A — ₹450"; CTA "Proceed to Pay ₹450"; DB DD-BUS-179D5C seats 1A ₹450 pending_payment; intent DD-PAY-CEC50A pending_manual; reload 1A disabled:true "Seat 1A — Booked"; RLS customer:true owner.bus:true; My Tickets pass:true; /activity receipt:true; owner.bus notified:1 |
| FLOW-D9 | Inter-City Bus Per-Person Quota (Lamka → Aizawl Sumo Express) | **PASS** | stepper 2 pax; "₹600 × 2 = ₹1,200"; CTA "Proceed to Pay ₹1,200"; DB DD-BUS-444175 seat_count 2 ₹1200; availability 10 → 8; card pill "8 / 10 Seats Left":true; owner.bus RLS:true; My Tickets pass:true; /activity receipt:true |
| FLOW-D12 | Payment-Hold Integrity (UTR under review outlives 15-min window; abandoned holds lapse) | **PASS** | turf UTR-under-review booking aged 20m: API isAvailable=false, UI Booked+disabled:true, DB overlap rejected:true; bus aged 20m: 1A still disabled in UI:true; Aizawl quota still 8 (expected 8):true; turf abandoned hold (no UTR, 20m old) on 07:00 AM – 08:00 AM: UI/API free again:true; overlap trigger no longer blocks:true; bus abandoned hold: quota 8 → 7 while fresh → 8 after 20m:true |
| FLOW-D10 | Pick N Drop Live Dispatch (customer.lamka ↔ driver.pnd) | **PASS** | order PND-261203-DC7468 fare ₹52 (UI ₹52) → payment_submitted:true; mediator verify → escrow_held; customer UI OTPs shown:true match vault:true; driver saw job & accepted → driver_assigned:true; pickup OTP → picked_up:true; dropoff OTP+POD → delivered_pending_confirm:true (POD object in private bucket:true pod-1796274604291.webp 1678B); driver badge:true; mediator release → completed:true; customer /activity "Completed":true; customer status notifications 7; driver "Trip Assigned" notified:true |
| FLOW-D11 | Notifications, Activity & Runtime Health Audit | **PASS** | approved 3 intents → turf confirmed/advance_escrow_held, bus confirmed; customer notifications this run 10 covering 4/4 codes; drawer shows 4; /activity alerts panel shows 4; turf card Confirmed:true; PnD card:true; pageErrors 0, HTTP 5xx 0, native dialogs 0, native controls 0 |
| FLOW-D13 | OTP & Boarding Integrity (unpaid cannot board; operator cannot read turf OTP or write booking state directly) | **PASS** | turf row has no OTP/plaintext/hash:true; private verifier secret present:true; vaulted:true; owner.turf cannot read verifier secret:true; owner.turf cannot re-seed OTP:true; owner.turf direct status/payment/settlement PATCH rejected:true; no fake "Checked In" notification:true; owner.turf can still edit notes:true; owner.turf sees row w/o OTP:true; owner.turf vault rows 0:true; customer vault read:true; My Tickets card shows OTP:true; bus row has no boarding_otp:true; bus OTP vaulted for passenger:true; bus verifier secret present:true; owner.bus reads ticket w/o boarding_otp:true; owner.bus cannot read boarding secret:true; owner.bus vault rows 0:true; owner.bus cannot re-seed boarding OTP:true; My Tickets bus pass shows OTP:true; unpaid pending_payment board rejected:true; wrong turf OTP rejected (4 attempts left):true; locked secret refuses correct OTP:true; owner-action check-in with customer OTP → 200/checked_in:true; owner-action mark_completed → 200/completed:true; owner-action mark_no_show → 200/no_show:true; owner-action cancel_booking → 200/cancelled:true; wrong bus OTP rejected (4 attempts left):true; confirmed ticket boards → boarded:true; board response omits OTP:true |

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
6. **Double-booking after UTR submit (v37d-part2b):** turf/bus holds lapsed 15 minutes after checkout even when the UTR was already submitted (booking stays `pending_payment` until the payments desk approves), while the turf overlap trigger kept abandoned holds forever. Migration #84 (`20261208_pass_v37d_part2b_payment_hold_integrity.sql`) + `isActiveOccupancyBooking()` / `/api/bookings/availability` now hold while fresh **or** while the proof is `pending_manual`; rejection releases. Verified by FLOW-D12.
7. **Unpaid passengers could board (v37d-part2c):** `verify_bus_boarding_otp` accepted `pending_payment` tickets. Migration #85 (`20261208_pass_v37d_part2c_otp_and_boarding_integrity.sql`) now requires `confirmed` and gives unpaid tickets a clear "Payment not yet confirmed" error. It also strips `boarding_otp` from the RPC response, and the `OwnerBusRoutesManager` manifest offers **Board** only for confirmed tickets. Verified by FLOW-D13.
8. **Operator could learn the turf check-in OTP (v37d-part2c):** there were three leaks. (a) The plaintext sat in `resource_bookings.checkin_otp`, which the operator can read. (b) `checkin_otp_hash` was an unsalted SHA-256 of a 4-digit code that the operator could also read, so 9,000 guesses brute-forced it offline. (c) `verify_booking_checkin_otp` had no attempt limit. Migration #85 adds a private `resource_booking_checkin_secrets` table (RLS on, no policies, no grants) for the verifier hash and attempt counter. Trigger `trg_vault_resource_booking_checkin_otp_v37d` moves the plaintext into the customer-only `vertical_order_customer_otps` vault, derives the hash from the plaintext, and NULLs `checkin_otp`, `checkin_otp_hash` and `checkin_otp_display_for_customer` on the row. On UPDATE it refuses OTP writes from client roles: operators hold an UPDATE policy on `resource_bookings` and could otherwise plant a code of their choosing. Deriving the hash this way also repairs `create_turf_slot_booking`'s md5 hash, which the verifier could never match. Legacy rows are backfilled. The verifier now enforces a **5-attempt / 15-minute lockout**: a wrong OTP returns `{ok:false, attempts_remaining}` instead of raising, so the counter persists, and `/api/bookings/[id]/owner-action` maps it to 400, or 429 while locked. My Tickets reads the OTP from the vault. Verified by FLOW-D13: the operator sees no OTP, hash or secret; the customer card shows the OTP; a wrong attempt leaves 4; a locked secret refuses even the right OTP; the operator cannot plant their own OTP; and the owner checks in with the OTP the customer gives.
9. **Operator could board a passenger without them present (v37d-part2e):** the bus boarding OTP sat in plaintext in `bus_ticket_bookings.boarding_otp`, which the operator can read, and `verify_bus_boarding_otp` compared plaintext with no attempt limit. Migration #87 (`20261208_pass_v37d_part2e_bus_boarding_otp_vault.sql`) adds a private `bus_ticket_boarding_secrets` table (RLS on, no policies, no grants) for the sha256 verifier and attempt counter, and lets the customer-only `vertical_order_customer_otps` vault hold `bus_ticket_bookings`. Trigger `trg_vault_bus_ticket_boarding_otp_v37d` vaults the plaintext under the passenger, stores the hash and NULLs `boarding_otp`. On UPDATE it refuses OTP writes from client roles, because the operator's ALL policy would otherwise let them plant a code. `create_bus_ticket_booking` returns the OTP only in its response to the caller (the online passenger, or the counter clerk issuing a walk-in ticket). The verifier enforces a **5-attempt / 15-minute lockout** and returns `{ok:false, attempts_remaining}` on a wrong OTP; the confirmed-only rule is kept. My Tickets and the boarding pass read from the vault, and the owner **Board** flow shows the attempts left. Verified by FLOW-D13: owner.bus sees no OTP, secret or vault row and cannot plant an OTP; My Tickets shows the OTP; a wrong OTP leaves 4; and the confirmed ticket boards with the real OTP.
10. **Operators could write booking state directly (v37d-part2d, pre-existing P1):** the "Operators can update resource bookings" RLS policy had no column limits, so an operator could PATCH `booking_status=checked_in` (and `payment_status`/`settlement_status`/`checked_in_at`/amounts) via PostgREST, skipping the OTP RPC and faking the customer’s "Checked In" notification. Escrow was never at risk. Migration #86 (`20261208_pass_v37d_part2d_resource_booking_status_guard.sql`) adds `trg_resource_bookings_client_guard_v37d`: for `authenticated`/`anon` sessions only `notes`, `guest_name`, `guest_phone`, `team_name`, `player_count` and `slot_label` (plus `settlement_status` for super_admin) may change. Definer RPCs and the service-role routes are unaffected. Verified by FLOW-D13: six forged owner PATCHes are rejected with no fake notification, notes stay editable, and owner-action check-in (OTP), mark_completed, no-show and cancel all succeed.

## Remaining Launch Blockers / Follow-ups (not fixed in this pass)

- **P2 — Turf check-in does not require payment approval:** `verify_booking_checkin_otp` only rejects `cancelled`/`no_show`/`completed`, so a `pending_payment` escrow booking can be checked in before the payments desk approves the advance. Decide whether that is intended for the balance-at-venue model.
- **P2 — `/activity` does not list bus tickets** (only the `payment_intents` receipt). Tickets live under `/bookings?tab=my_tickets`.
- **P2 — Cosmetic:** the bus modal header and owner schedule card always show `/seat` even in per-person mode, and the InterCityBusTab empty-state link targets `/workspace/owner?tab=bookings_stays` (the owner tab is `bookings`).
- **Ops:** Pick N Drop requires a mediator (UPI verify, then escrow release) to reach `completed`. The driver path ends at `delivered_pending_confirm` by design. This pass added sim persona `mediator.lamka@sim.ddoodle.in` (kept). The dev server's cold compiles took up to ~100 s per route, so use a production build for launch-day load.


## Cleanup

- delivery-pods: removed 1 POD object(s) for eaf7fa82-d487-4dc2-85d1-0253d2bde706
- payment_intents (pick_n_drop): deleted 1
- delivery_orders (+cascade secrets/events/transactions): deleted 1
- merchant_settlements: deleted 1
- vertical_order_customer_otps: deleted 1
- payment_intents (resource_booking): deleted 1
- resource_bookings: deleted 3
- payment_intents (bus_ticket): deleted 2
- vertical_order_customer_otps (bus): deleted 2
- bus_ticket_bookings (+cascade boarding secrets): deleted 2
- bus_schedules: deleted 2
- bus_routes: deleted 2
- notifications (DDB-2612-1142): deleted 4
- notifications (DD-BUS-179D5C): deleted 3
- notifications (DD-BUS-444175): ERROR TypeError: fetch failed
- notifications (PND-261203-DC7468): deleted 8

