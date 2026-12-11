# v40 Overnight Run — Morning Brief

_Autonomous run, 2026-12-10 → 2026-12-11. This file is the decision log during the run and becomes the final brief at Milestone 5._

## Decisions taken without asking (safest option consistent with AGENTS.md)

| # | Milestone | Decision | Why |
|---|---|---|---|
| D-01 | M1 | Pay-per bulletins inserted as `pending_payment` / `draft` skip the quota trigger; the quota is enforced by a new BEFORE UPDATE trigger when the row activates (`published` / `pending_review`). | The insert-time check rejected rows before payment; enforcing at activation keeps the cap without blocking checkout. |
| D-02 | M1 | Complimentary `civic_institution_free` subscription for civic reps runs 365 days (`ends_at` / `expires_at`). | `expires_at` is NOT NULL; a one-year term is the most conservative finite value and matches the "Free (annual)" civic copy. |
| D-03 | M1 | Advertiser follower list exposes only the follower's first name (new SECURITY DEFINER RPC `get_my_author_followers`). | Direct `user_follows` reads are blocked by RLS; first name only is the least-privilege view. |
| D-04 | M1 | Inter-city bus / charter booking recorded as BLOCKED, not automated. | No operator persona or `vehicle_listings` in the Lamka hub (same gap as Ch4). |
| D-05 | M1 | Pick N Drop create flow recorded as FAIL (P2) rather than worked around. | No stable UI entry on `/explore?mode=pick_n_drop`. |
| D-06 | M1 | Ch7: e2e listings' `feature_config` flags (`bookings`, `restaurant_food`, `pos_counter`) set to `true` in the DB so downstream flows could run past P1 C7-02/03. Not an app fix; the rows are removed by teardown. | Instruction: record new Ch7–8 bugs, fix them in M3. |
| D-07 | M1 | Ch8 refund paths recorded as P1 findings (no customer cancel/refund UI, no admin refund action). Not fixed in M1. | Same instruction; scheduled for M3. |
| D-08 | M3 | Customer self-cancel is allowed **only for unpaid orders**. Paid orders go through the Super Admin refund, which **requires a refund UTR**. | Lowest money-movement risk: no customer-triggered reversals of collected payments. |
| D-09 | M3 | Paid plans now switch on listing modules via the `sync_listing_modules_for_subscription` trigger + backfill (it only enables modules the plan grants and never disables any). | Fixes C7-02 at the source without overwriting owners' manual choices. |
| D-10 | M2 | The first Ch11 run was thrown away (the internet outage made every load fail). It was re-run as separate guest and role sweeps. | Results from the outage weren't valid. |
| D-11 | M4 | `PayPerCheckoutModal` does **not** get the credits toggle. Pay-per orders submit the UTR directly (`submit_pay_per_order`) with no `payment_intent`, and credits are applied atomically only to payment intents. | Avoids a second, unguarded redemption path. |
| D-12 | M4 | Ordering rule: **promo codes first, credits last.** `apply-promo` returns `409 CREDITS_ALREADY_APPLIED`; Razorpay `create-order` subtracts `credit_applied_inr`. | Recomputing a promo would otherwise silently wipe the applied credits. |
| D-13 | M4 | Credits can only be spent on **first-party** purposes (plans, post passes, boosts, pay-per), are **capped at 50%** of the amount, and can't be spent on merchant/shop orders. | Closed loop: DD oodle never owes cash to merchants for credits. |
| D-14 | M4 | Bonus-day cycle comes from the fresh subscription's paid span (≥360 d annual, 85–359 d quarterly), because `/pricing` quarterly/annual are price tiers of the same plan row. | The plan row alone can't tell monthly from quarterly. |
| D-15 | M4 | The caller check for `grant_founding_partner_status` moved into a thin wrapper, with the logic in `_grant_founding_partner_status_core` (service_role only). The stress spec caught that `current_user` inside `SECURITY DEFINER` is the owner, so the original "trusted context" check let **any signed-in user self-enroll**. Fixed live and in the migration file before commit. | Security: P0 caught pre-release by F1-4. |
| D-16 | M4 | **"Civic 12/4 cap" not implemented.** No spec exists in the repo, docs or prompt beyond the commit title. Inventing a quota rule for civic bulletins was judged riskier than leaving it out. | Needs a product definition (12 posts / 4 what? per month / per week?). |
| D-17 | M4 | Founding badge coverage: listing cards (so /explore, /marketplace, /bookings and every other card surface), listing detail hero, `/profile` credits card and the owner workspace overview. There's no separate badge in the /marketplace or /bookings page headers. | Those pages render listings via the same cards, so the badge already shows there. |
| D-19 | v40-P2 | **D-05 needed no app change.** `/explore?mode=pick_n_drop` opens Pick N Drop for guests and signed-in users on both viewports, and picking a hub in the first-visit welcome modal doesn't reset it. Mobile opens straight into the Pickup (A) pin picker (`pnd-picker-confirm-btn`); desktop shows the trip form (`pnd-create-order-btn`). The old Ch7 failure expected the desktop button on mobile. | Verified in a real browser; changing working navigation would only add risk. |
| D-20 | v40-P2 | **`#418` not reproducible; no code change.** 12 loads of `/workspace/advertiser` (mobile + desktop, with and without live notices) logged 0 hydration errors. The workspace body is `ssr:false` and the header bar's counts start from server props. | No root cause to fix; the spec now guards it. |
| D-21 | v40-P2 | Civic cap = **12 notices / calendar month, 8 live at once, 4 images each, 365-day complimentary term**, per institution and per rep. Admins and hub managers stay exempt, as in `enforce_bulletin_quota()`. | Matches the prompt's 12-8-4 spec and D-02. |
| D-18 | M4 | The program stays **enabled** with defaults (Lamka Launch Cohort, 25 slots, +30 d quarterly / +90 d annual, ₹150 welcome credits). 0 partners are enrolled after the stress-test cleanup. | Matches the M4 brief. Super Admin can switch it off in Plans → Founding Partner Program. |

## Final status (Milestone 5 — 2026-12-11)

### Milestone commits (all on `origin/main`)

| Milestone | Commit | Message |
|---|---|---|
| M1 | `e528dfd` | test(e2e): fix Ch6 bulletin blockers & complete Batch C Ch 6-8 |
| M2 | `5fac15e` | test(e2e): complete Batch D Ch 9-12, responsive audit & verified teardown |
| M3 | `b2a2eff` | fix(v40-q2): resolve all Ch 6-11 P0 and P1 audit findings |
| M4 | `9a374ae` | feat(v40-f1): Founding Partner program, closed-loop DD oodle Credits, prepaid bonus days & Civic 12/4 cap |
| M5 | _this commit_ | docs(v40): final morning brief |

Migrations applied via Supabase MCP:
- `20261223_…` (M1)
- `20261224_v40q2_ch6_11_fixes.sql`
- `20261225_v40f1_founding_partner_and_credits.sql`

### Scorecard (Ch 1–12 + F1)

| Ch | Area | Result |
|---|---|---|
| 01–02 | Superadmin setup, onboarding & KYC | PASS (v40q1 fixes verified) |
| 03–05 | Subscriptions/billing, partner CRUD, staff delegation | PASS (Batch B close-out) |
| 06 | Civic bulletins | PASS after the M1 blocker fixes |
| 07 | Orders & POS | PASS after C7-01/02/04 fixes. POS shift-close is a harness gap. |
| 08 | Refunds & settlements | Customer cancel, admin refund and receipts parity PASS. Settlement release BLOCKED (no settled balances in e2e data). |
| 09 | Social, explore, assistant | PASS. The draw toolbox is a harness gap. |
| 10 | Notifications, activity, settings, expiry | PASS after the C10-01 fix. The /activity By-Category hooks are a harness gap. Soft-expiry hide is BLOCKED by design. |
| 11 | Route matrix (240 loads, guest + 9 roles × 3 viewports × 2 themes) | PASS. 3 P2s (C11-01 to C11-03). |
| 12 | Teardown | PASS. 21/21 e2e users removed. MCP check: 0 e2e/f1stress auth users, profiles, orphan blobs, founding partners or ledger rows. The 89 seeded Lamka listings are kept. |
| F1 | Founding + Credits stress (5 tests) | **5/5 PASS**: slot cap under 5 parallel grants, whitelist/cap/idempotency, parallel-redeem race, release + tamper guards, bonus days. |

**Open P0/P1: none.**

### Remaining P2s
- C9-02: Filters button test id is misleading.
- C10-02: no Sangam option in `/settings`.
- C11-01: broken sample panorama images.
- C11-02: transient Maps load error.
- C11-03: transient driver access-check error.
- `#418` hydration warning on `/workspace/advertiser`.
- Mode B confirmation copy.
- Pick N Drop create entry point.
- `consume_bulletin_post_pass` is AFTER INSERT only.
- "Civic 12/4 cap" needs a spec (D-16).

### Manual Day-1 toggles (need a human)
1. **F-05 — Supabase Auth → Email → turn on "Confirm email".** Today anyone can register with an email they don't own.
2. **L-01 to L-04 — demo/orphan cleanup:**
   - delete `owner.allinone@sim.ddoodle.in` and its rows;
   - re-confirm 0 `.e2e@` users;
   - rotate `SIM_PASSWORD` on any remaining sim accounts;
   - purge the 11 orphan `media_assets` rows and blobs from 2026-12-02 / 12-09.

### Exit state
- `:3000` stopped (production server and orphan node process killed; no listener).
- Git clean on `main`, in sync with `origin/main`.
- Supabase clean of test data.
