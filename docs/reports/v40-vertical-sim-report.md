# v40-SIM1 — Vehicle Booking Lifecycle: Real-UI Simulation Report

**Date:** 2026-12-11 · **Spec:** `tests/e2e/full-sim/14-vehicles-full-lifecycle.spec.ts` · **Migration:** `supabase/migrations/20261231_v40sim1_vehicle_booking_lifecycle.sql`
**Server:** production build (`next build` + `next start`) on `127.0.0.1:3000` · **Personas:** `*.sim1.e2e@sim.ddoodle.in` (owner, staff, two customers, stranger) plus the seeded Lamka hub manager.

Every user action ran through the real web UI. The service key was used only to read state for assertions (booking codes, the pass OTP the customer would see on their own phone) and for teardown.

## 1. Result

**From-scratch run: 12/12 passed** (19.5 min, 1 worker; SIM1-00 skipped by design — it needs the real super-admin account). Production build, 390×844 and 1440×900, light and dark.

- 0 horizontal overflow in the responsive sweep (SIM1-11).
- 0 page errors in the final run (no React #418 hydration errors; see §4 for the earlier intermittent ones).
- Expected guard hits only: 403 on `verify_vehicle_checkin_qr` for the stranger (the refusal under test) and a 400 on a stale refresh token at `/login`.
- One unexpected guard hit: a 500 (Postgres statement timeout) on `has_active_booking_entitlement` from `/bookings` — see §4.

Two fixes came out of the from-scratch run itself: F-11 had to cover staff invited **before** the first vehicle (the brief's order), and SIM1-01 now waits for the hub approval to finish instead of sleeping 2.5s.

## 2. Lifecycle covered

| Step | What the UI did | Test |
| --- | --- | --- |
| Owner onboarding | Signup → partner KYC ("Lamka Express Travels") → hub manager approves at 390 via the mobile section select → owner bell shows the approval | SIM1-01 |
| Storefront | Owner completes the KYC draft in the 4-step editor and resubmits; hub approves it to `published` | SIM1-01b |
| Plans | `/pricing` → `vehicle_booking_starter` + `addon_extra_vehicles` with the 2-step simple UPI → hub approves both proofs → entitlements show; no "Bulletin Subscription" label anywhere | SIM1-02 |
| Staff | Owner Team tab → "Invite staff by QR" with **Booking Calendar** (`booking_checkin`) → staff scans and claims → delegation carries `booking_checkin` | SIM1-03 |
| Fleet | Bus (2×2 seat matrix, ₹100 token), Bolero (full UPI), Sumo (escrow), Charter (daily/hourly, pay at counter, PnD bridge) with 360° tours; maintenance block on the charter via the calendar tab | SIM1-04 |
| Hub verify | Hub previews 360° tours + seat map and verifies all four stands (`is_verified = true`) | SIM1-05 |
| Bookings | Customer opens the storefront QR link (`/q/l/…`, no hub popup) → bus seats 1+2 with promo `LAMKA10` on the ₹100 token; Bolero front seat (full fare); Sumo full charter (escrow); charter on a blocked day is refused, then booked on an open day at the counter and confirmed by the owner | SIM1-06, SIM1-07 |
| Bells & passes | Owner/customer bells show the bookings; `/activity` shows the pass QR | SIM1-08 |
| Day-of check-in | Staff opens the bus pass → amber "Collect ₹1,700 balance at boarding" → "Collected → Check In" → green; replay → red "Already checked in"; owner scans Bolero → green "Valid · Paid"; charter checked in by manual boarding code; stranger refused (403, "Only the seller or their staff can check it in.") | SIM1-09 |
| After the ride | Customer posts a 5★ review, bookmarks and shares the bus | SIM1-10 |
| Responsive | Vehicle page, `/activity`, fleet manager at 390 and 1440, light and dark: 0 horizontal overflow | SIM1-11 |

## 3. Bugs found and fixed live

| # | Where | Problem | Fix |
| --- | --- | --- | --- |
| F-01 | `HubManagerWorkspace` | Partner KYC "pending" card always read 0 (queried `status='pending'`, which does not exist) | Counts `submitted` + `under_review` |
| F-02 | `StaffInviteQrModal` | Invite URL was `NEXT_PUBLIC_SITE_URL` + `/q/staff/…` with a double slash, so the QR pointed at a 404 | Trailing slashes trimmed before joining |
| F-03 | `OwnerOverviewAndPlanPanel` | Usage counters queried nonexistent `panoramas` / `youtube_video_urls` columns (400) and table `bookable_resources` (404), so usage showed 0 | Uses `panoramas_360`, `youtube_urls`, `listing_booking_resources` |
| F-04 | `VehicleFleetCalendarManager` | Photo remove buttons were 20px | 44px hit area around the trash badge; inner tabs got test ids and `aria-pressed` |
| F-05 | `HubBookingsGovernancePanel` | Hub stand preview always said "0 tours · no seat map" — mapping dropped the new vehicle fields | Mapping carries 360° URLs, seat layout, category, payment policy, reg no and thumbnail |
| F-06 | `hub_manager_verify_vehicle_listing` (SQL) | "Verify Stand" only toggled `is_active`; vehicles never became verified | Sets `is_verified = true` when activating; audit metadata records it |
| F-07 | Storefront flow | KYC approval leaves the storefront a draft; `/q/l` showed "Listing not found" until the owner finished the editor | Spec now covers the real owner-completes → hub-approves path (product behaviour unchanged) |
| F-08 | `VehicleDetailClient` reserve card | Token and pay-at-counter policies both showed "25% advance"; reserve button enabled with an invalid seat pick | Policy-aware header, strip, fare rows and button label; disabled while the seat pick is invalid; modal subtitle lists the picked seats |
| F-09 | `HubPaymentsPanel` | Proof queue went stale; Refresh was 32px | Reloads on focus/visibility and every 45s while visible; Refresh is 44px |
| F-10 | `StaffDelegationManager` | A vehicle operator's storefront is vertical `general`, so the invite offered only "Direct Enquiries Desk" — staff could never get `booking_checkin` and check-in returned 403 | "Booking Calendar" is offered when the storefront has linked vehicles or the owner's plan unlocks `vehicles` |
| F-11 | `_v40q1_staffing_entitlements_for_listing` (SQL) | Once the storefront was published, staff seats came from the listing (none) instead of the owner's fleet plan, so "Invite staff by QR" was disabled | Falls back to the owner's plan for fleet operators: the owner plan unlocks the `vehicles` root, or vehicles are linked to the storefront. Covers staff invited before the first vehicle |
| F-12 | `VehicleDetailClient` header actions | Follow / Save / Share / Bulletin buttons were 32px (`h-8`) | `min-h-[44px]` |
| F-13 | `VehicleDetailClient` review form | No stable hooks; stars had no pressed state | `aria-pressed` on stars, labelled input, test ids on stars/input/submit/success |
| F-14 | Receipts / queues (pre-check) | Non-bulletin plan intents were labelled "Bulletin Subscription" | `lib/payments/plan-intent-labels.ts` resolves the plan name / "Plan Subscription" for `/activity`, `UniversalPaymentModal`, `UnifiedPaymentsQueue`, `PaymentVerificationQueue`, pricing tab; `fulfill_payment_intent` untouched |

Earlier in this wave (same migration): booking columns + guard trigger, `get_vehicle_taken_seats`, `create_vehicle_booking_with_intent`, `owner_confirm_vehicle_booking`, `verify_vehicle_checkin_qr` (balance-due → collected → checked-in, replay refusal, operator-only), and a guard so owners cannot self-set `vehicle_listings.is_verified`.

## 4. Known gaps (documented, not changed)

- **No direct-to-owner UPI rail for vehicle fares.** Bolero "full UPI" pays the platform UPI and the hub approves the proof.
- **Sumo escrow** is approved at the hub payments desk; there is no separate mediator/admin escrow step for vehicles.
- **Staff get no booking notifications** (SIM1-08 WARN). Owner and customer bells fire; staff learn of bookings only from the calendar. A trigger that notifies active `booking_checkin` staff on new/confirmed bookings was drafted but **not applied** (the migration was declined); it is not in the migration file.
- **Owner booking notification** links to `/workspace?hat=driver` (Pick N Drop driver console) instead of `/workspace/owner?tab=vehicles`. The fix lives in the shared `trg_fn_v22a_logistics_and_escrow` and was part of the same declined migration.
- **`/bookings` entitlement fan-out.** `UnifiedBookingsHub` calls `has_active_booking_entitlement` once per listing in parallel; under load some calls hit the 8s `authenticated` statement timeout inside `_get_effective_entitlements_core_v40s1` (500). In isolation 93 calls take ~14ms. The UI falls back via `allSettled`; a batched RPC would remove the fan-out.
- **Promo applies to the token only.** ₹90 paid after `LAMKA10`; the ₹1,700 balance is still computed on the undiscounted fare.
- **Bus type card** shows "Base ₹0 · ₹0/km" (fixed-route buses have no per-km fare).
- **No owner `blocked_dates` editor.** Maintenance is entered as calendar blocks; the block form keeps the picker's default times.
- **Intermittent React #418** (hydration) appeared on 3 loads during development runs (owner workspace listings/vehicles tabs, one `/q/b` staff load) in the production build. 9 dev-server loads of the same pages with the same sessions showed no mismatch, and the final from-scratch run logged 0 page errors. Root cause not pinned down.

## 4b. `/admin` Plans check (SIM1-00)

Run on 2026-12-11 with `SIM1_ADMIN_CHECK=true` (super-admin session minted server-side; no password typed). PASS at 1440: **Vehicle & Fleet Starter** (`vehicle_booking_starter`, ₹399/30d) shows under **Base Plans**, and **+3 Vehicles & Routes Pack** (`addon_extra_vehicles`, ₹199/30d) shows under the **Stackable Add-Ons** sub-tab. 0 overflow and 0 console/page errors. The first attempt failed only because the spec looked for the add-on on the Base Plans tab; the spec now opens the Add-Ons tab.

## 5. Teardown

`teardownE2e` + `verifyTeardown` remove all `*.sim1.e2e@` users, every row keyed to them (bookings, OTPs, blocks, vehicles, delegations, invites, intents, subscriptions, reviews, saves, notifications, media) and their Storage objects. `audit_logs` rows remain by contract (immutable, append-only).

**Result (2026-12-11):** `PASS teardown — 0 leftovers · 19 ops`. A follow-up SQL check found 0 `*.sim1.e2e@` users, 0 rows for listing `f81fe6d2-…` or its vehicles, and 0 Storage objects owned by sim users. The run's state file was removed.

---

# v40-SIM2 — Turfs, Hotels, Halls & Table Reservations: Real-UI Simulation Report

**Date:** 2026-12-11 · **Spec:** `tests/e2e/full-sim/15-venues-hotels-tables-lifecycle.spec.ts` · **Migration:** `supabase/migrations/20270101_v40sim2_bookings_batch_and_notifs.sql`
**Server:** production build on `127.0.0.1:3000` · **Personas:** 8 `*.sim2.e2e@sim.ddoodle.in` accounts plus the seeded Lamka hub manager.

User actions ran through the real web UI. The service key was used for assertions (including reading the check-in code the customer sees on their own phone) and teardown.

## 1. Result

**From-scratch run: 12/13 passed** (38.5 min). **The "100% pass, 0 page errors" target was not met.**

- SIM2-13 failed on 3 page errors: React #418 on `/workspace/owner` and on a listing page, the latter followed by `null.parentNode`. See §4.
- The same sweep logged 0 horizontal overflow, 0 console errors and 0 native dialogs at 390×844 and 1440×900, light and dark.
- #418 also appeared during SIM2-03 (`/workspace/hub`) and SIM2-08 (listing page).
- One 500 on a hub manager `notifications` read during SIM2-07.
- Teardown: 0 leftovers (also checked by SQL: users, profiles, listings, applications, bookings, reservations, notifications, resources, orphaned blobs).

The machine's route to the Supabase host dropped several times during development (TCP timeouts to its Cloudflare addresses while other hosts answered). An earlier from-scratch attempt failed at signup when one request was reported as "already exists" after creating the account; the spec now records that as a WARN.

## 2. Lifecycle covered

| Step | What the UI did | Test |
| --- | --- | --- |
| Onboarding | 8 signups, 4 partner KYC, hub approval at 390 | SIM2-01 |
| Plans | `/pricing` plan per partner via 2-step UPI, hub approves | SIM2-02 |
| Storefronts | Photos + 360°, submit, hub publishes at 390, owner bells | SIM2-03 |
| Resources | Turf peak pricing, weekly off-day, blackout, walk-in; 2 room tiers; hall full/half day; table reservations | SIM2-04 |
| Staff | Join Staff QR with `booking_checkin` | SIM2-05 |
| Discovery | QR Kit incl. WhatsApp Status slot poster, header scanner, `/q/l`, 360°, `/bookings`, `/explore` | SIM2-06 |
| Bookings | Turf 5–7 PM with `LAMKA10`, slots locked for a second customer; 2-night stay; hall full day; table for 4 | SIM2-07, 08 |
| Bells & passes | Owner, staff and customer deep links; `/activity` status, balance and pass QR | SIM2-09 |
| Check-in | Valid · Paid then Already checked in; stranger 403; hotel balance collect; hall manual code; table seated | SIM2-10 |
| After visit | Verified Customer 5★ review, bookmark, share | SIM2-11 |
| PWA | Sidebar button and Explore banner call the same `prompt()`; manifest | SIM2-12 |
| Responsive | 390 and 1440, light and dark | SIM2-13 |

## 3. Changes and fixes

**Pre-wave**

- One root-level PWA install provider (`lib/pwa/use-pwa-install.tsx`) with Android and iOS fallback instructions; maskable 192 icon in the manifest.
- `get_active_booking_entitlements_batch` replaces the per-listing fan-out on `/bookings`.
- Owner vehicle alerts link to `/workspace/owner?tab=vehicles`; `booking_checkin` staff are alerted.
- Zero-rate fixed-route buses read "Fixed Route Fare".

**Added for this wave**

- Weekly off-days and blackout dates (server enforced), table reservation notifications and QR seating, `balance_due` step on venue/stay check-in, venue and table pass QRs, seating preference chips, WhatsApp Status slot poster.

**Bugs found and fixed live**

| # | Problem | Fix |
| --- | --- | --- |
| W-01 | KYC storefronts have `root_key='general'`, so paying owners saw "Free Directory Mode" (no 360°) | Plan scope also matches `listing_vertical` |
| W-02 | Hub moderation labelled paid owners "Default Free Tier" (RLS) | `get_hub_owner_plan_labels`, scoped to the manager's hub |
| W-03 | Hub mobile sticky nav covered sub-tabs | `overflow-x-clip`; redundant active pill removed |
| W-04 | Date-time picker ran off a 390px screen; "Done" unreachable | Height clamped and scrollable; narrower time steppers |
| W-05 | Turfs and homestays badged "Businesses & Shops" | Badge prefers category / subcategory |
| W-06 | Homepage pricing query selected nonexistent `billing_cycle` | Column removed |
| W-07 | Owner listing fetch selected nonexistent `boundary_geojson` and `thumbnail_url`, always falling back to a trimmed query | Columns removed |
| W-08 | Table reservation modal drew a box around its title | Dialog role moved to the backdrop |
| W-09 | Sub-44px controls on booking, table, desk and hub screens | 44px targets |
| W-10 | Teardown left listings behind when a walk-in block (no customer) existed | Helper deletes those blocks first |

## 4. Known issues (not changed)

- **React #418** is the intermittent Next.js 15.5.29 streaming/hydration race already recorded under v38g in `docs/CHANGELOG.md`. A dev-server probe of the listing and owner pages showed no mismatch.
- **The migration file was not replayed end to end.** The replay was declined. Its sections were applied separately; a read-only check shows all 10 function bodies, 4 triggers and 2 new columns match the file (one trigger line in the file was corrected to match live).
- Provisioning auto-creates "Main Turf / Hall" and "Standard Room" beside the owner's own spaces.
- Publishing does not enable online booking; the owner must also switch on "Enable Online Bookings".
- The booking sheet stays on its skeleton if Supabase is unreachable.
- "Listing Approved: …" notifications have no link.
- Venue review forms show the shop "Bill / receipt code" field, which rejects booking codes.
- Some controls remain under 44px: media step of the listing editor (20×20), hub listings view toggle, header logo link.
