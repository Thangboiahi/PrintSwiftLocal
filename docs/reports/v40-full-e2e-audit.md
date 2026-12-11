# v40 Full Multi-Role E2E Audit

Living report for the `tests/e2e/full-sim` Playwright simulation (Churachandpur / Lamka hub).
Appended chapter by chapter. Severity: **P0** blocker/data loss/security, **P1** broken core flow, **P2** degraded/UX/a11y.

Harness: `tests/e2e/full-sim` (run with `npx playwright test -c tests/e2e/full-sim/playwright.config.ts`, `ONLY_CH=01,02`).
Requires in `.env.local`: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SIM_PASSWORD`, `SUPER_ADMIN_EMAILS`.
Test accounts use the `*.e2e@sim.ddoodle.in` suffix and the `v40e2e` run tag.

---

## Status at a glance

| Chapter | Scope | Status |
|---|---|---|
| 01 | Superadmin setup (hub manager, mediator, promo code) | ✅ Pass |
| 02 | Partner onboarding, KYC, hub-manager + superadmin approvals, referrals | ✅ Pass (with findings) — v40q2: starting-plan assignment verified |
| 03 | Subscriptions, add-ons, promo codes, manual UPI, `/profile` ↔ `/workspace/owner` sync, slot-first Post Property pay-per | ✅ v40q1: all steps pass (C3-01/02/03 + new C3-05 fixed) |
| 04 | Partner CRUD across verticals, media, subscription-loophole negatives, cropper, suggestions, moderation | ✅ v40q2: 40 pass · 0 fail · 1 skip (bus / charter, no persona) |
| 05 | Staff delegation, operational actions, staff scope/RLS negatives | ✅ v40q2: 12 pass · 0 fail (stock step now runs on the live Quick Stock UI) |
| 06 | Civic offices, live alerts, quick-dial, Lane A/B bulletins, Official badge, commercial bulletins, correction reports | ✅ v40c2: 29 pass · 0 fail (3 blockers fixed) |
| 07 | Shop / food / print / bookings / POS / real-estate order flows | ⚠️ 13 flows pass · 1 fail (PnD, no hooks) · 3 blocked (escrow UPI, table booking, bus/charter); 3 P1 + 3 P2 logged |
| 08 | Cancel / refund, settlement release, `/activity` ↔ DB parity | ⚠️ parity passes; refund paths missing (2 P1); settlement release blocked (no eligible escrow settlement) |
| 09–12 | Later batches | Not started |

---

## Chapters 01–02 — findings

| # | Sev | Finding | Where | State |
|---|---|---|---|---|
| F-01 | P1 | `/profile` plan card returned *permission denied* for every signed-in user: `select('*')` on `subscription_plans` (direct + `user_subscriptions` embed) hits the column-revoked `target_user_ids`. The same issue also broke the plan builder's `update().select()`. | `app/profile/page.tsx`, `components/workspaces/master-control/ComposablePlanBuilderSection.tsx` | **Fixed** `0f132bc` |
| F-02 | P1 | Command Center "Live Pay-Per Passes" was always 0: it filtered `pay_per_orders` on status `active` and column `expires_at`, neither of which exists. The pending count also used a nonexistent `pending_manual_review` status. | `components/workspaces/superadmin/CommandCenterOverview.tsx` | **Fixed** `0f132bc` |
| F-03 | P1 | Hub Manager "Pending Business Claims" read `business_claim_requests` (table does not exist; real table `listing_claim_requests`). | `components/workspaces/HubManagerWorkspace.tsx` | **Fixed** `0f132bc` |
| F-04 | P1 | **Rejecting a partner application hard-deletes the `partner_applications` row** (plus KYC files and `media_assets`) instead of keeping `status = 'rejected'`. The applicant's `/onboarding` view has a `rejected` state and the admin panel has a *Rejected* filter tab, but neither can ever show a row. The only trace left for the applicant is one notification. The route writes **no `audit_logs` row** on reject (or approve), so a rejection leaves no auditable record at all. The deletion is deliberate (`ATOMIC REJECTION HARD-DELETE` block), so a fix is a product decision: keep the row as `rejected`, purge only the KYC blobs (privacy), null out `kyc_documents`, and write an audit entry. | `app/api/onboarding/review/route.ts` (≈ L194–295), `components/onboarding/PartnerOnboardingClient.tsx`, `components/workspaces/governance/PartnerApplicationsPanel.tsx` | **Fixed** v40q1 (row kept + KYC purge + audit) |
| F-05 | P2 | Email confirmation is disabled: anyone can register with an email they don't own. | Supabase Auth settings | Open |
| F-06 | P2 | Referral links are not auto-applied at signup; the code must be re-entered. | `/onboarding` signup flow | **Fixed** v40q1 (auto-apply) |
| F-07 | P2 | Promo-code active toggles have no accessible name (screen readers announce "switch"). | Superadmin promo codes panel | **Fixed** v40q1 (aria-labels) |

### Launch-cleanup flags

- **L-01** — Stale account `owner.allinone@sim.ddoodle.in` (left over from an earlier sim pass; it doesn't use the current `.e2e@` suffix, so the harness cleanup won't catch it). Delete it and its listings/subscriptions before final launch.
- **L-02** — Before launch, confirm that no `%.e2e@sim.ddoodle.in` auth users or `profiles`, and no `v40e2e`-tagged rows, remain.
- **L-03** — `SIM_PASSWORD` used to be hard-coded in the harness. It now comes from env only. Rotate the password on any remaining sim accounts.

---

## v40q1 — P0/P1 fix pass & targeted re-verification (2026-12-10)

Fixes landed in one idempotent migration, `supabase/migrations/20261219_v40q1_audit_p0_p1_fixes.sql`, applied live in three steps:
- `v40q1` (C4-01, C3-01, C5-01, C4-10)
- `v40q1b_payper_platform_fee_policy_scope` (C3-02)
- `v40q1c_listings_insert_partner_gate` (C4-12)

App-code fixes shipped alongside. Chapters 00–05 were re-run against a fresh production build (`next start -H 127.0.0.1 -p 3000`), then `90-teardown`.

Notes:
- **Filename.** The migration is `20261219_…`, not the `20261210_…` the brief named. It has to sort after `20261218_v40n1…`, which it patches.
- **C3-02 is a product decision**, approved by the owner. The Property Pass and real-estate pay-per are owner→platform fees, so they now obey the `subscriptions` payment policy. The `real_estate` policy (UPI disabled by a super_admin on 2026-12-07) still governs buyer→property payments only.
- **`search_users_by_username`** uses `home_hub_id` only as an output alias of `p.default_hub_id`. That is not a bug, so it was left untouched to keep its return type stable.

### Fix Verification Table

| ID | Sev | Fix | Re-verification (2026-12-10) | Result |
|---|---|---|---|---|
| F-04 | P1 | `/api/onboarding/review` reject keeps the row as `rejected`: KYC blobs and `media_assets` purged, `kyc_documents = []`, real `reviewer_id` stamped, `audit_logs` row with an actor (also written for approve and request-changes). | Ch2: `DDA-2612-07A3` kept, `kyc_documents=[]`, reviewer and `reviewed_at` set, `partner_application.review_rejected` audit row with the superadmin actor, 0 KYC media left. The applicant reapplied and was re-rejected. | ✅ Verified |
| C3-01 | P0 | `populate_pay_per_order_hub_id_v21b` / `suggest_leaf_category` read `profiles.default_hub_id`. | Ch3: Post Property pay-per → slot-unlock checkout → UTR submitted, with no `home_hub_id` error. | ✅ Verified |
| C3-02 | P1 | `submit_pay_per_order` / `submit_property_slot_pass` and `PayPerCheckoutModal` use the `subscriptions` policy scope for real-estate platform fees. | Ch3: the pass checkout offers Manual UPI; UTR submitted (`pending_verification`). | ✅ Verified |
| C3-03 | P1 | `HubPaymentsPanel` reads `payment_proof_path` (signed URL). | Ch3: the hub manager approved PSL-4CFC59 and PSL-E9F9A8 in Payments › Payment Proofs. | ✅ Verified |
| C3-05 (new) | P0 | The superadmin Pay-Per **Approve & Activate / Reject** sent `p_rejection_reason`, but the live `review_pay_per_order(p_order_id, p_decision, p_notes)` takes `p_notes`, so every review 404'd. Hidden in Batch B behind C3-01/C3-02. | Ch3 rerun: approve → `status=paid, pass_status=available`; owner sees **Pass Ready (1)** and the pass-bound editor; `/profile` lists the pass. | ✅ Verified |
| C4-01 | P0 | The guard treats `featured_order = 0` (column default) as "not featured". | Ch4: 6 storefronts created and submitted (Shop, Restaurant, Booking, Hotel, All-in-One, Expiry), plus the For Rent property via a plan slot. owner.shop now holds 2 storefronts (base + add-on). Free owner still capped. | ✅ Verified |
| C4-12 (new) | **P0** | **Any authenticated user could INSERT listings.** The owner policy only checked `owner_id = auth.uid()`. This was masked until C4-01 because the guard rejected every non-admin insert. The new `can_create_owned_listing(uid)` gate allows role owner/admin/super_admin or an approved `business_owner` application; hub managers keep their own hub policy. | Ch4 probe as the KYC-rejected visitor (a `draft` insert, which isn't cap-counted, so only RLS can refuse it): `new row violates row-level security policy for table "listings"`, 0 rows. MCP: owner.shop/owner.print → true; owner.rejected, driver, staff.shop, referred customer → false. | ✅ Verified |
| C4-02 | P1 | Listing reject / request-changes collect the reason inside `ConfirmDialog` (`confirm-dialog-reason`). Bulk actions supported. | Ch4: the superadmin rejected the owner.expiry listing with a note. By route design it returns to `draft` carrying `change_request_note`, and its media was hard-deleted (listing media 1→0). The spec's owner-wide media count (KYC/receipt rows) was corrected. | ✅ Verified |
| C4-03 | P1 | `LocalityTreeSelect` portal raised to `z-[115]/[120]` above `FormModal`. | Ch4: the For Rent property picked its locality in the wizard, with no occlusion finding. The promoted Veng is selectable in the Explore filter. | ✅ Verified |
| C4-04 | P1 | (1) `resolveEffectiveFeature` honours module grants (`print_online_orders` ← `print_order.enabled`). (2) **Root cause:** after a draft's type switched (General → Print), the editor kept using *listing-scoped* entitlements resolved for the stored `general` root key (free baseline). It now uses owner-level entitlements whenever the form's type differs from the stored one; the DB binding trigger still re-validates on save. | Recheck as owner.print: editor → "Online Print Ordering" switch rendered, `aria-checked=true`. | ✅ Verified |
| C5-01 | P1 | Invite and accept run the same staffing gate; draft/pending listings inherit the owner's staffing entitlement. | Ch5: ownerShop → staffShop and ownerPrint → staffPrint invited → **Accept Role** → `active`. Delegated Print Queue opens. Suspend → immediate UI + RLS lockout. All 6 staff RLS negatives held. The stock edit is **blocked** by the Ch4 add-product step (pre-existing, below). | ✅ Verified (stock step blocked) |
| C4-05 / C4-06 | P1 | `isFreeDirectoryMode` hard-locks every paid toggle. The storefront cap counts an existing draft ("Finish Your Draft First"). | Ch4: Free Directory Mode notice, paid engines locked, 1-photo cap. Free owner blocked from a 2nd storefront. | ✅ Verified |
| C4-07 / C4-08 | P2 | The Live Preview Escape listener is capture-phase (`stopImmediatePropagation`); `FormModal` / the editor skip handled Escapes. | Ch4: no Escape leave-guard or stuck-preview findings across 6 editor runs. | ✅ Verified |
| C4-09 | P2 | Summary modals skip the `'draft'` preview id (`isUuid`); the driver hat reads `drivers.profile_id` (`driver_profiles` doesn't exist). | Ch4 guard log: no `listing_id=eq.draft` or `driver_profiles` requests. | ✅ Verified |
| C4-10 | P2 | `notifications` INSERT policy mirrors `emit_notification()`; badge RPC EXECUTE re-asserted; client RPCs wait for a session (`lib/supabase/authed-rpc.ts`). | No `permission denied` for hats/badges in the run's guard log. | ✅ Verified |
| C4-11 | P2 | Removed nonexistent `subscription_plans` columns (`max_real_estate_listings`, `max_marketplace_items`) from `app/page.tsx`, `app/pricing/page.tsx`, **`PricingComparisonClient`** and **`PayPerMonetizationStudio`** (whose free-tier snapshot had never loaded; it now reads `entitlements`). | Fixed after this run's Ch3 guard log; build green. | ✅ Fixed (not re-run) |
| C3-04 | P2 | Purpose-mismatch promo refusals name the service the code is valid for. | Code-reviewed. Plans and add-ons share the `bulletin_subscription` purpose, so the original sequence can't be reproduced. | ✅ Fixed (message) |
| F-06 | P2 | A pending `?ref=` is captured on `/onboarding` and auto-applied once per user after sign-in (`AppShell`). | Ch2: referred signup → `referred_by_user_id` set and referral ledger row created. | ✅ Verified |
| F-07 | P2 | aria-labels on all icon-only promo switches (including the schedule switch). The Ch1 spec now checks names instead of recording the finding unconditionally. | Code-verified; Ch1 not re-run. | ✅ Fixed |

### Other observations from this run (not fixed in v40q1)

- **Ch2 — Approve + Assign Starting Plan** (owner.allinone → Merchant All-in-One): the application is approved, but no `user_subscriptions` row is created. It also failed in both earlier runs. **P1, open.**
- **Ch2 transient:** the first Ch2 pass hit Postgres `canceling statement due to statement timeout` (09:53–09:54 UTC), so the applications panel stuck on skeletons and `get_my_actionable_badges` returned 500. A targeted rerun passed. Hosted-DB load, not code.
- **Ch4 failures carried from Batch B** (unchanged):
  - The For Sale plot doesn't persist `show_exact_pin=false` / `after_visit_accept` (the polygon isn't saved either).
  - The owner.shop availability modal has no Save control.
  - `marketplace-add-product-btn` is not visible (so there are no products and the Ch5 stock step is blocked).
  - The hub-manager `listings` nav item times out.
  - The 30-day freshness and Mark Sold rows can't be found.
- **Ch4 new:**
  - The hub manager's approval of the ownerShop listing left it `pending_verification`. The other 6 approvals passed.
  - Two price-band steps disagree: one refused ₹99 crore, the other accepted it, so the pass price ceiling needs a direct check.
- **KYC-rejected visitor sees the owner hat** while they own any listing (`get_user_operational_hats` counts owned listings). It appeared here only because of the pre-C4-12 leaked probe row, which teardown removed. With C4-12 in place a visitor can't create that row.
- **Guard-log noise worth a ticket:**
  - `listings?select=…panoramas…` 400.
  - `bookable_resources` HEAD 404 (the table is `listing_booking_resources`).
  - `merchant_settlements` 400.
  - `/pos` RSC 404.
- **`review_partner_application` audit rows** carry a NULL `actor_id` and `actor_role` `hub_manager`/`system` even when a super_admin acts. The route's own `partner_application.review_*` row now records the real actor.
- **Pay-Per "Approve & Activate"** has no confirmation step (P2, AGENTS.md ConfirmDialog law).

### Teardown (v40q1 run)

`90-teardown.spec.ts` PASS. It removed 21 e2e users, 36 `kyc-documents` + 11 `payment-proofs` + 10 `media` objects, and the tagged globals.
Read-only MCP check: e2e `auth.users` 0, `profiles` 0, `v40e2e` listings 0, orphan applications 0, tagged promo codes / categories / hub localities 0, orphan Storage objects 0. The only remainder is the 11 pre-existing L-04 `media_assets` rows (2026-12-02 / 12-09), which predate this run.

---

## v40q2 — Batch B close-out (2026-12-10)

Targeted re-runs (`STEP_ONLY`) of the starting-plan step and every step still red after v40q1, against local production builds, followed by `90-teardown`. No SQL change was needed.

### Final Batch B scorecard

| Chapter | Pass | Fail | Skip |
|---|---|---|---|
| 02 Onboarding & KYC | 35 | 0 | 0 |
| 03 Subscriptions & billing | 35 | 0 | 0 |
| 04 Partner CRUD & moderation | 40 | 0 | 1 |
| 05 Staff delegation | 12 | 0 | 0 |

How to read it:
- Counts are user-facing steps, taking each step's latest meaningful result across the v40q1 full run and the v40q2 targeted re-runs. It is **not** one uninterrupted end-to-end run on the final commit.
- Ch3 is carried from v40q1. One Ch3 prerequisite replayed in v40q2 (Hub Manager payment approval) logged FAIL because the harness read the intent before the approval landed; the database showed `succeeded` moments later. That harness check was not changed.
- Two steps were **rewritten to match the live UI**, so they no longer test what their v40q1 titles said (see "Inventory Vault" below).

### App bugs fixed

| ID | Sev | Bug | Fix | Verified |
|---|---|---|---|---|
| Q2-01 | P1 | **Mark Sold / Rented never updated the property profile.** The portfolio panel wrote `sold` / `under_negotiation`, which `listing_real_estate_profiles.availability_status` rejects by CHECK, and the error was ignored. The listing archived while its profile still said `available`. | `OwnerListingsPortfolioPanel` maps to `sold_rented` / `under_offer` and surfaces the error. | Ch4: both Mark Sold steps end with `availability_status=sold_rented`. A read-only check found 0 existing rows needing a backfill. The `under_offer` mapping was not exercised. |
| Q2-02 | P1 | A For Sale plot with a fractional area (1.5 Sangam = 40837.5 sq ft) failed the profile upsert on the INTEGER `area_sqft`, leaving the listing half-saved (privacy flags and polygon lost). | Round in `listingVerticalProfiles.ts` and `OwnerRealEstateManager.tsx`; the exact figure stays in `area_value`. | Ch4: polygon, flags, `area_sqft=40838`, `area_value=1.5`. |
| Q2-03 | P2 | A failed starting-plan assignment was swallowed and the approval toast still read as success. | `PartnerApplicationsPanel` reports it as an error and says to assign from the Account Plan Strip. | Code review and build; the failure path was not forced. |

### Not app bugs (harness fixes, test code only)

- **Starting plan:** assignment had worked in all three earlier runs (`manual_subscription_assigned` audit rows). The spec read `user_subscriptions` about 2 s before the insert; it now polls.
- Approval and sale-property checks now wait for the status, and read privacy / polygon from `listing_real_estate_profiles`.
- Availability toggle is 1-tap by design. Mobile property cards must be expanded, under the Properties tab. Hub approval of properties uses a desktop viewport.
- Pay-per price band: the live real-estate configs have no price bands ("Any price"), so accepting ₹99 crore was correct. The step sets a ceiling on the e2e pass, and the server then refuses.

### Open (found, not fixed)

- ~~Inventory Vault is unreachable~~ — resolved in v40q3: the Vault and +/- steppers are on the Shop desk and `MarketplaceCatalogueManager` is deleted.
- P2: a Shop Catalogue Starter subscriber sees the "Shop & Food Orders Desk Locked" card.
- P2: the partner reject dialog and toast still say "Permanently Delete" / "removed", although v40q1 keeps the row.
- P2: Pay-Per "Approve & Activate" has no confirmation step.
- P2: `app/page.tsx` selects the nonexistent `subscription_plan_prices.billing_cycle` (400).
- P2: property save is not atomic (listing and profile are written separately).

### Teardown (v40q2)

`90-teardown.spec.ts` PASS. Read-only MCP check afterwards: e2e `auth.users` / `profiles` 0, `v40e2e` listings 0, orphan listings / applications / subscriptions / payment intents 0, payment intents / pay-per orders / media rows / Storage objects created 2026-12-10: 0, tagged promo codes 0. The 11 pre-existing L-04 `media_assets` rows remain.

---

## Batch B (Chapters 03–05) — 2026-12-10

Run on the desktop against the hosted project: a local production build (`next start -H 127.0.0.1 -p 3000`), the Supabase MCP for read-only verification, and `.env.local`.
All checks come from the harness ledger (`test-results/v40-full-sim/ledger.jsonl`) plus DB/log evidence that I re-checked by hand through the Supabase MCP.
App code and SQL were **not** modified. Only harness selector and flow bugs were fixed between attempts; every app bug is recorded below.

### Scorecard

| Chapter | Pass | Fail | Blocked | Skip | Notes |
|---|---|---|---|---|---|
| 03 Subscriptions & billing | 76 checks (45 DB + 31 UI flow) | 7 (5 flow + 2 DB) | 1 | – | The pay-per counter path dies on a P0 (C3-01). All 11 manual-UPI intents were approved and activated correctly. |
| 04 Partner CRUD & moderation | 24 steps | 4 | 9 | 1 | 7 of the 9 blocked steps are downstream of P0 C4-01 (owners can't create new listings) or Ch3 P0 C3-01. |
| 05 Staff delegation | 6 steps | 1 | 2 | – | All 6 staff-JWT RLS negative probes held (no leak). Both blocked steps are downstream of C4-01 / C5-01. |

Counting note: Ch3 is counted per check (flow + dbcheck lines). Ch4 and Ch5 are counted per user-facing step, using the best outcome across attempts. A step that passed in an earlier attempt and was reused on a rerun counts as a pass once.

### New findings — Chapter 3

| # | Sev | Finding | Where | Evidence |
|---|---|---|---|---|
| C3-01 | **P0** | **Post Property pay-per (counter desk) crashes with `column "home_hub_id" does not exist`.** `profiles` only has `default_hub_id`, but the live functions `populate_pay_per_order_hub_id_v21b` (trigger on `pay_per_orders`), `suggest_leaf_category` and `search_users_by_username` still reference `profiles.home_hub_id`. Every pay-per property pass fails at insert, so the whole Ch4 pay-per property track is blocked. (`suggest_leaf_category` worked in Ch4, so its reference is on a branch that wasn't exercised.) | Live DB functions (migrations defining them) | Ch3 ledger, alert text; `pg_proc` grep |
| C3-02 | P1 | The property-pass checkout offers no UPI/UTR option, only "Pay at counter desk". Every subscription checkout does offer manual UPI. | Post Property pay-per checkout | Ch3 ledger + screenshot |
| C3-03 | P1 | The Hub Manager "Payment Proofs" panel selects the nonexistent `payment_intents.proof_image_url`, so a hub manager can't approve manual UPI (PSL-BE2F6D, PSL-B742CD). The superadmin approved them instead. | `HubPaymentsPanel` | PostgREST 400 in Ch3 |
| C3-04 | P2 | The promo minimum-order refusal message was inconsistent: the first attempt gave a generic refusal, and later attempts said "Minimum order of ₹200 is required". | Promo apply on checkout | Ch3 ledger |

Ch3 passes:
- Promo `E2EPCT15` applies correctly: ₹100 off ₹809 and ₹59.85 off ₹399, and it is refused below its ₹200 minimum.
- 11 manual-UPI intents reached `pending_manual` with a UTR and a **private** receipt: PSL-BE2F6D ₹709, B57558 ₹149, F69727 ₹199, B742CD ₹339.15, F15036 ₹2880, 1C7B9B ₹399, 944FA2 ₹1349, 55E110 ₹299, 69C5D6 ₹999, CBB6DC ₹499, AF5B28 ₹99.
- UTR replay is refused.
- The superadmin approved all 11, and subscriptions activated with the correct durations.
- Stacked add-ons are additive (max_listings=2, max_real_estate_listings=10, max_staff=6).
- `/profile` ↔ `/workspace/owner` plan parity held for 5 owners, POS lock included.

### New findings — Chapters 4–5

| # | Sev | Finding | Where | Evidence |
|---|---|---|---|---|
| C4-01 | **P0** | **Owners cannot create any new listing (storefront or property).** The `listings.featured_order` column defaults to `0`, and `guard_listing_plan_and_admin_fields` rejects any non-admin insert where `NEW.featured_order IS NOT NULL` (42501 "Only authorized administrators or internal lifecycle RPCs can set paid_until, featured status…"). `POST /rest/v1/listings` returns 403. **The editor shows no error and just stays open.** Only listings that started as Ch2 onboarding drafts could be submitted. This blocks ownerShop's 2nd storefront despite its paid Extra Storefront add-on, and both real-estate plan-slot posts. It is also the real cause of the Ch3 "Free tier 2nd storefront" symptom. | DB trigger `guard_listing_plan_and_admin_fields` vs column default; `ListingEditorModal.tsx` insert (~L2447–2495), `PropertyEditorModal.tsx` | Postgres logs 07:02, 07:07, 08:16, 08:22, 08:56:57, 08:57:21 UTC |
| C4-02 | P1 | **The superadmin cannot reject (or request changes on) a pending listing.** `handleModerateListing` requires `decisionNotes[listingId]` of at least 4 chars, but `setDecisionNotes` is only wired to the claim-request inputs. The pending-listing cards, `ModerationControls` and the "Reject Selected" bulk action have no note input, so every reject ends at "Please enter a reviewer reason note…". | `components/workspaces/AdminWorkspace.tsx` (~L1576, ~L2586, ~L2905), `components/shared/ModerationControls.tsx` | `shots/04_admin_reject_note_required.png` |
| C4-03 | P1 | **In the Property wizard, the Locality / Area picker opens *behind* the wizard.** `LocalityTreeSelect` portals to `<body>` at `z-[97]/[98]`, and `FormModal` sits at `z-[100]`. The picker mounts (chevron flips) but is fully covered, so owners can't change the pre-filled locality. | `components/ui/LocalityTreeSelect.tsx` (~L382) vs `components/ui/FormModal.tsx` (~L238); used in `PropertyEditorModal.tsx` ~L1929 | `shots/04_property_locality_picker_hidden.png` |
| C5-01 | P1 | **A staff invite to a draft listing can be sent but never accepted.** Owner-level entitlements say staffing is on (seat meter "0 / 1"), so the invite is allowed. On accept, `enforce_and_audit_staff_delegation_v18a` calls `get_effective_entitlements(owner, listing_id)`, which returns `staffing.enabled=false` for a draft listing. The staff member gets "Delegated staff seats are not enabled on your current subscription plan…" (`respond_staff_invite` 400 P0001). The invite dead-ends with a misleading message. The same owner/plan works for a published listing (staffPrint). | DB `enforce_and_audit_staff_delegation_v18a` / `get_effective_entitlements`; staff invite target picker | `ch5-run.attempt3.log`; MCP entitlement comparison |
| C4-04 | P1 | **The Print & Digital Starter subscriber sees "Online Print Ordering" and "Express 30m Badge" as *Locked — Requires Print Pro Plan*.** The `print_digital_starter` plan has `features.print_online_orders=true` and the subscription is active. Meanwhile `listing_print_profiles.is_accepting_orders` was saved as `true` anyway, so the UI and the DB disagree. | `ListingVerticalFieldsSection.tsx` `isEntitled` / `canUseFeature` (~L492) | `shots/04_print_online_ordering_locked.png` |
| C4-05 | P1 | Free Directory Mode exposes a paid engine toggle on the Restaurant setup step (1 toggle rendered alongside 2 locked cards). | `ListingVerticalFieldsSection.tsx` | Ch4 attempt 1–2 ledger |
| C4-06 | P1 | A Free-tier owner at quota whose only listing is a **draft** is still offered Submit, with no cap banner, because drafts don't count toward the cap. Once that listing is pending or published, the cap banner shows and the 2nd storefront is refused correctly. | Owner listings quota UI | Ch4 ledger |
| C4-07 | P2 | Escape on the listing Live Preview also triggers the editor's "Leave Listing Form?" guard (ownerRest, ownerHotel, ownerAllInOne, ownerExpiry, ownerBooking). Escape should close only the topmost overlay. | `ListingEditorModal.tsx` / `ConsoleLivePreviewModal.tsx` | Ch4 ledger |
| C4-08 | P2 | Escape sometimes doesn't close the Live Preview at all (ownerBooking). It closes only via its X button. | `ConsoleLivePreviewModal.tsx` | Ch4 attempt 4 |
| C4-09 | P2 | The owner workspace fires queries with a literal `listing_id=eq.draft` (400 on `marketplace_products` / `listing_shop_profiles`), and owners get 404 on `driver_profiles`. | Owner workspace data hooks | Harness network guard |
| C4-10 | P2 | Postgres logs show `permission denied for function get_user_operational_hats / get_my_actionable_badges / get_assistant_channel_badges`, plus a `notifications` RLS violation, during normal owner sessions. | RPC grants | Supabase Postgres logs |
| C4-11 | P2 | SSR's public plan-comparison query asks `subscription_plans` for columns that 400, then retries with a narrower select (repeatedly in edge logs). That costs a wasted round-trip on every render. | Public pricing/plan comparison loader | Supabase edge logs (`GET … subscription_plans … 400 | node`) |

Observations to verify (not yet counted as findings):
- ownerRest and ownerHotel accepted 1 of 2 gallery photos at create, while ownerAllInOne accepted 2. This is probably the per-plan `max_gallery_photos`, but it hasn't been confirmed against each plan.
- Media rows next to published listings include several `active / ephemeral_ttl` rows besides the `permanent_bound` cover, left over from repeated attempts. Teardown removed them; worth checking that `discard-temp` / TTL purge catches them in normal use.

Ch4 passes:
- Free Directory Mode notice, 1-photo cap and 0 uploads before Submit.
- Free owner blocked from a 2nd storefront (with a pending listing).
- A staged-then-cancelled draft left **0 uploads / 0 media rows**.
- 6 storefronts submitted with **0 pre-submit uploads**.
- General Store hides print tools.
- The full print rate card persisted (all 9 rates and all 8 capabilities in `listing_print_profiles`).
- An L3 category and Veng suggestion was submitted → the superadmin approved and promoted both → they are publicly readable and appear in the Explore locality filter.
- A KYC-rejected owner is gated out of the owner workspace.
- The hub manager published 6 listings, with media promoted to `permanent_bound`.
- Editing a published listing with crop + 90° rotate: no `origOffsetX` crash, gallery 2→3, still published.
- A dish was added (`restaurant_menu_items`).
- A turf space and a room type were created (`listing_booking_resources`; verified via MCP after the harness's table name was fixed).

Ch4 skipped:
- Inter-City Bus seat map / Charter CRUD. No bus/charter operator persona exists, so this goes to Batch C.

Ch5 passes:
- ownerShop and ownerPrint invited staff by email (seat meter 0/1, rows `pending`).
- staffPrint accepted via **Accept Role** on the `/workspace` hub → delegation `active` → the delegated Print Queue opens.
- Staff-JWT RLS probes (anon key + password, never service-role) held on all 6: delete listing, self-insert delegation (42501), revoke other staff, update another owner's listing, read owner `payment_intents`, cancel owner subscription.
- Staff on `/workspace/owner` is redirected (`?denied=owner`) with no invite, delete or plan controls.

Ch5 blocked:
- staffShop stock edit: no product could exist because of C4-01.
- Owner suspends staffShop: the delegation never became active because of C5-01.

### Harness fixes made during Batch B (test code only)

- `helpers/ui.ts`: if Chromium crashes, relaunch a fresh browser for the next actor.
- `04`:
  - Rerun safety: reuse listings already submitted; avoid a double resubmit after Save & Update.
  - Handle the Escape → leave-guard and stuck-preview cases (and record them as P2).
  - Use the exact `e.g. 1.5` placeholder.
  - Query categories by `display_name`.
  - Verify print rates in `listing_print_profiles`, not `listings`.
  - Approve suggestions through FormModal submit + its pre-submit ConfirmDialog.
  - Open the Restaurant "Menu & Sold-Out" and Bookings "Rooms & Rules / Turf Pitches & Rates" sub-tabs before adding items.
  - Use `listing_booking_resources`, not `bookable_resources`.
  - Make the rotate-edit gallery check relative to the prior photo count.
  - Wait for the property confirm dialog (`role="dialog"`, "Review Form").
  - Detect the occluded locality picker (records C4-03, then closes it programmatically and keeps the default).
  - Detect the reject-note dead end (records C4-02).
- `05`:
  - Accept invites via the `/workspace` hub's **Accept Role** (`staff-invite-accept-<id>`).
  - Log the accept RPC response and record C5-01.
  - Guard the suspended-staff RLS probe when no product exists.
  - Rerun safety for existing delegations.
- Run logs: `ch4-run.attempt2..6.log`, `ch4-run.log` (attempt 4), `ch5-run.attempt1..3.log`, `ch5-run.log`.

### Launch blockers carried forward

1. **C4-01** (P0): new listings can't be created by owners at all. Fix the guard so it treats the column default (`featured_order = 0`) as "not set", or stop the default from tripping it.
2. **C3-01** (P0): replace `profiles.home_hub_id` with `default_hub_id` in the three live functions.
3. P1s that break core admin and owner flows: C4-02 (no listing reject), C4-03 (property locality), C5-01 (dead-end staff invites), C3-02/C3-03 (UPI for passes, hub-manager proofs), C4-04 (print entitlement lock).

### Teardown & verification (2026-12-10)

`90-teardown.spec.ts` PASS. It removed 21 `*.e2e@sim.ddoodle.in` users with their rows and blobs, plus the tagged globals (1 promo code, 3 locality suggestions, 1 category, 1 hub locality).
Independent read-only check through the Supabase MCP afterwards. Every item below is **0**:
- `auth.users` / `profiles` e2e
- `v40e2e` listings, including the 9 Ch2 drafts
- listings / `payment_intents` / `pay_per_orders` / `user_subscriptions` / `staff_delegations` orphaned from a deleted user
- `pending_manual` payment intents
- tagged categories / hub localities / locality suggestions / promo codes / menu items / booking resources
- Storage objects created on 2026-12-10

- **L-04** — There are 11 older `media_assets` rows whose uploader no longer exists, from earlier sim passes, with their blobs still present: 9 `kyc-documents` and 1 `payment-proofs` from 2026-12-02, and 1 `media` from 2026-12-09. They weren't created by this run and weren't deleted. Purge them (rows + private blobs) before launch.

---

## Batch C (Chapters 06–08) — 2026-12-11

Run on the production build (`npm run build` + `next start -H 127.0.0.1 -p 3000`). Specs: `06-civic-bulletins.spec.ts`, `07-orders-and-pos.spec.ts`, `08-refunds-settlements.spec.ts`.

### Ch6 blockers fixed (v40c2)

| ID | Problem | Fix |
|---|---|---|
| C6-01 (P0) | `enforce_bulletin_quota()` joined `hub_managers.user_id` (column is `profile_id`), so every civic-rep bulletin insert failed. | Migration `20261223_v40c2_bulletin_quota_fix.sql`: `hm.profile_id`; civic-rep caps now read from the `civic_institution_free` plan row (12 posts/month, 8 active, 4 images; fallback 12/8/4); counts exclude the row being written. |
| C6-02 (P0) | Pay-per bulletins are inserted as `pending_payment`, and the quota trigger rejected them before payment. | Same migration: `pending_payment` / `draft` inserts skip the quota; a new `trg_enforce_bulletin_quota_on_activate` (BEFORE UPDATE OF status) enforces it when the row moves to `published` / `pending_review`. Non-author updates (hub approval) are not re-checked. |
| C6-03 (P1) | Composer sent category `'ad'`; the DB check allows only `'advertisement'` → HTTP 400. | `BulletinComposerModal.tsx` uses `'advertisement'` and maps legacy `'ad'` on load. |
| C6-04 (P1) | `/workspace/advertiser` selected `bulletin_post_passes.expires_at` (doesn't exist) and read `user_follows` directly (RLS → 400). | Passes select uses `duration_days`; followers come from the new SECURITY DEFINER RPC `get_my_author_followers(p_limit)` (first name only). |
| C6-05 (P1) | Civic-rep complimentary `civic_institution_free` grant never inserted (`expires_at` is NOT NULL and was omitted). | `app/api/civic/manage/route.ts` sets `ends_at` / `expires_at` = now + 365 d and logs insert errors. |

Ch6 result: **29 pass · 0 fail · 0 blocked**. Covered: civic office add/edit, live alert, quick-dial, Lane A (hub-reviewed) and Lane B, civic-rep ₹0 desk + Official notice → HM approval → `/bulletin` Official badge → `/explore?civic=<id>` (alert, 0 Full Details), `/listing/<civicId>` redirect, subscription and pay-per commercial bulletins (publish → edit → delete), correction report.

### Chapter 07 — findings

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| C7-01 | **P1** | Owner workspace resolves entitlements against `accessibleListings[0]`. When an owner has a **draft** second storefront (e.g. from the extra-storefront add-on), every desk is evaluated against the draft, which has no plan slot → "Shop & Food Orders Desk Locked" on a paid Shop plan. This is the root cause of the earlier P2 "desk locked" note. | `OwnerStaffWorkspace.tsx:1550` (`entitlementListingId`); `get_effective_entitlements(owner, draft)` → `shop_basket_checkout=false`, `(owner, published)` → `true`. |
| C7-02 | **P1** | New booking / hotel / restaurant listings are saved with module flags off: `checkPlanEntitlement('bookings')` only reads `features.table_bookings`, never `booking_slots`, so the editor forces `feature_config.bookings=false`. The public page still offers booking; `/api/bookings/create` then returns 403 `BOOKING_FEATURE_TOGGLED_OFF` (same for food: `COMMERCE_FEATURE_TOGGLED_OFF`). | `lib/listings/resolve-capabilities.ts:568`; `ListingEditorModal.tsx:1607`. Turf/Homestay/Hill Kitchen rows had `bookings=false` / `restaurant_food=false`. |
| C7-03 | **P1** | `feature_config` flags are frozen at save time: buying the Counter POS add-on later does not set `pos_counter` on the existing storefront, so `/workspace/pos?listing=<store>` falls back to another listing (here the empty draft). | Corner Store `feature_config.pos_counter=false` while `addon_counter_pos` is active. |
| C7-04 | P2 | Commerce desk storefront picker ignores `?listing=` and defaults to the first listing (the draft). | `OwnerCommerceManager.tsx:1973`. |
| C7-05 | P2 | Print Mode B: the quote request is saved (`print_orders.quote_status=awaiting_shop_quote`), but `print-custom-confirmation` never renders and the form clears. Suspect: an auth-state flip resets `customConfirmation` (`PrintOrderClient.tsx:512`). | 3 Mode B rows created; no confirmation card. |
| C7-06 | P2 | Pick N Drop create flow on `/explore?mode=pick_n_drop` has no stable entry (`pnd-create-order-btn` not rendered). Not automated. | Ch7 FAIL. |

Ch7 flow results (after harness fixes and re-running failed steps):
- **Pass:**
  - inventory meters + stock stepper (10 → 11);
  - counter shop order → Start Packing → Mark Ready → pickup OTP → `completed`;
  - restaurant takeaway → kitchen completion with OTP;
  - instant print (4-page PDF + photo, ₹8);
  - print file privacy: `staff.print` 200 / `hubmgr` 403;
  - Mode B quote saved;
  - turf slot booking and hotel room booking (`pending_payment`, booking pass code shown);
  - POS walk-in sale decrements stock (10 → 9);
  - real-estate public page (360° tour, Nearby Essentials, layout switcher).
- **Fail:** Pick N Drop (C7-06).
- **Blocked:**
  - Protected Online Pay (store policy offers counter only);
  - table reservation (`allow_table_booking` off, same family as C7-02);
  - inter-city bus / charter (no operator persona or vehicle listings, same gap as Ch4).
- **Harness gap:** the POS shift-close dbcheck did not observe `closed` (the Z-report confirm dialog is not driven); the sale itself passed.

Harness-only data actions, logged for transparency: `feature_config.bookings` / `restaurant_food` / `pos_counter` were set to `true` on the e2e Turf, Homestay, Hill Kitchen and Corner Store rows so the downstream flows could run past C7-02/03. A stale open POS shift on the draft store was closed. All of these rows are removed by teardown.

Harness fixes (test code only):
- owner desks open `?listing=<published id>` and pick the storefront explicitly;
- the "Switch cart to …?" dialog is accepted;
- dish quantity is raised to meet `min_order_inr`;
- the pickup OTP is read from the OTP element, not a regex that matched the order code;
- "Counter Cash/UPI Collected" is ticked before Verify Code;
- the POS adds via the product card's **Add** button.

Observation: one seeded real-estate page matched a 10-digit phone pattern before a visit was accepted (`New Lamka Sunrise Enclave`). It may be a plot or price number. Re-check in Ch11 / M3.

### Chapter 08 — findings

| ID | Sev | Finding |
|---|---|---|
| C8-01 | **P1** | Customers cannot cancel an order or request a refund for shop, food, print or booking orders: `/activity` lists them with no Cancel / Request Refund action. Only Pick N Drop (`OrderTrackerModal`) supports it, although `lib/guides/registry.ts` tells customers to "tap Request Refund". |
| C8-02 | **P1** | No live refund action in any admin console: `POST /api/payments/refund` (`refund_payment_intent`) has no UI caller. `UnifiedPaymentsQueue`, the only caller, has been unmounted since v21a; `PaymentVerificationQueue` only displays refunds. |
| C8-03 | P2 | Hub `HubPaymentsPanel` selects nonexistent `merchant_settlements` columns (`order_id`, `net_payout_inr`, `settlement_status`, `payout_utr_ref`; real: `print_order_id`/…, `net_payable_inr`, `status`, `payout_reference`) → HTTP 400; the hub settlements list is always empty. |

- **Pass:** `/activity` receipts ⊇ DB intents; payments ledger parity: 2/2 `payment_intents` listed.
- **Blocked:** settlement release — no e2e escrow settlement reaches `eligible` (all Ch7 orders used counter rails; escrow UPI blocked by store policy).

### Other Ch6–8 observations (open)

- P2: `/workspace/advertiser` queries `bulletin_comments` / `bulletin_reactions`, which don't exist → two 404s per load.
- P2: hub bulletin moderation selects `bulletin_reports.details` (doesn't exist) → 400 (`HubModerationPanels.tsx:1928`).
- P2: React #418 (hydration, HTML text mismatch) seen once on `/workspace/advertiser` (payper advertiser, prod build); not reproducible on plain load. Earlier sighting on `/workspace/hub` did not recur.
- Note: `consume_bulletin_post_pass` is AFTER INSERT only, so a pay-per bulletin activated via the new UPDATE path does not consume a pass. The existing paid-order flow is unaffected; review in M3.

---

## Batch D (Chapters 09–12) — 2026-12-11

### Chapter 09 — social, explore, search, assistant

- **Pass:**
  - Follow (`user_follows` row + "Following");
  - Save (`user_saved_items` + `/saved`);
  - Share sheet;
  - Report an Issue (`listing_issue_reports` pending);
  - `/explore` search;
  - filters tray (Verified chip applies and resets);
  - 4★ review (`reviews` row, `moderation_status=approved`; the composer lives under the listing's **Reviews** tab);
  - Ctrl+K universal search;
  - guest AssistantWidget (mobile) open / answer / close.
- **Fail (harness gap):** draw & measure toolbox — `map-toolbar-draw-btn` not reachable from the default `/explore` desktop layout within 15 s.

| ID | Sev | Finding |
|---|---|---|
| C9-02 | P2 | Desktop "Filters" button (`desktop-open-filter-modal-btn`) toggles an inline tray, not `FilterDrawerModal`; the test id is misleading. Cosmetic. |

### Chapter 10 — notifications, activity, settings, avatar, guards, expiry

- **Pass:**
  - bell → Mark all read (unread 11 → 0 in DB);
  - Sangam math (3552 sq.ft → 0.13 Sangam at 27,225);
  - guest 307 → `/login?next=` for `/workspace/owner`, `/workspace/hub` and `/admin`;
  - guest Follow is stored locally and merged on sign-in (by design, no DB write);
  - guest `/activity` sign-in prompt;
  - expiry banner + Renew link at ≤ 3 days.
- **Blocked:** soft-expiry public hide — `owner.expiry` has no published listing (Ch4 rejects it by design).
- **Fail:**
  - `/activity` By Category section hooks not observed (the same data passes the Ch8 receipt-parity checks; harness gap);
  - avatar upload (`profiles.avatar_url` stayed null after the crop flow; see C10-03).

| ID | Sev | Finding |
|---|---|---|
| C10-01 | **P1** | Area-unit preference is lost on reload: `useSettings.updateAreaUnit` PATCHes `profiles.area_unit`, which does not exist, and the profile hydration resets the unit to m². |
| C10-02 | P2 | `/settings` area-unit picker has no **Sangam** option, although real-estate cards show Sangam (27,225 sq.ft). |
| C10-03 | P2 | Avatar crop / save flow on `/profile/edit` did not update `profiles.avatar_url` under automation; needs a manual re-check in M3. |

### Chapter 11 — route matrix & responsive audit

Re-run after the internet outage invalidated the first attempt. The guest and role sweeps ran separately on the production build.
- **Guest:** 24 public and dynamic routes × mobile/tablet/desktop × light/dark = **144 loads, PASS**.
- **Roles:** 9 role sweeps (customer, shop owner, hub manager, driver, mediator, staff, advertiser, super admin) = **96 loads, PASS**.
- **Matrices:**
  - `test-results/v40-full-sim/ch11-route-matrix.guest.json`
  - `test-results/v40-full-sim/ch11-route-matrix.roles.json`
- No horizontal overflow and no hydration errors in either sweep.

| ID | Sev | Finding |
|---|---|---|
| C11-01 | P2 | Broken sample panorama `<img>`s on guest `/` (`media/samples/panoramas/lamka-*.webp` return 404). These are demo-seed assets, not app code. Re-upload them or drop them from the seed. |
| C11-02 | P2 | `/workspace` (shop owner, desktop) logged "Google Maps JavaScript API could not load" once. The Maps key or network was transient under automation, and the page still rendered. |
| C11-03 | P2 | `/workspace/driver` hit a single Server Components error: `Workspace access check is temporarily unavailable` (a transient Supabase read in the access guard). The next load passed. |

### Chapter 12 — teardown

Recorded in the v40-Q2 section below and in `docs/reports/v40-morning-brief.md`, after the final re-runs.

## v40-Q2 — Ch 6–11 P0/P1 fix pass (2026-12-11)

The SQL is in `supabase/migrations/20261224_v40q2_ch6_11_fixes.sql` (applied). Steps were re-run on the production build.

| ID | Sev | Fix | Re-run |
|---|---|---|---|
| C7-01 | P1 | Owner workspace entitlement resolves from `primaryEntitlementListing`, not the first listing. | PASS |
| C7-02 | P1 | `resolve-capabilities` honours booking / restaurant / POS flags from the plan modules. A new `sync_listing_modules_for_subscription` trigger plus backfill keeps the listing modules in step with paid plans. | PASS (no more DB pokes needed) |
| C7-04 | P1 | The Shop desk receives `activeListingId`. | PASS |
| C8-01 | P1 | Customer cancel for unpaid orders: `POST /api/commerce/orders/customer-cancel` and `CustomerCancelOrderButton` in `/activity`. | PASS (DDS-2612-7493) |
| C8-02 | P1 | Super Admin refund action (`refund_payment_intent`, refund UTR required) in `PaymentVerificationQueue`. | PASS (PSL-C88076 → refunded) |
| C10-01 | P1 | `profiles.area_unit` column added; the store restores it on reload. | PASS |
| C10-03 | P2 | Avatar save. | PASS on re-run (the earlier miss was harness timing) |
| — | P2 | Hub moderation / payments / advertiser panels queried columns that don't exist (`details`, the settlement columns, reactions/comments). They now use the real columns. | PASS (no 400s in the Ch11 sweep) |

**Still open (P2 or harness gaps):**
- Ch8 settlement release: BLOCKED (there are no settled merchant balances to release in the e2e data).
- `/activity` By-Category hooks, the map toolbox draw button and POS shift-close: harness selectors, not app bugs.
- C10-02: no Sangam option in `/settings`.
- C9-02: the Filters button's test id.
- `#418` hydration warning on `/workspace/advertiser`.
- Mode B confirmation copy.
- Pick N Drop create entry.
- `consume_bulletin_post_pass` fires AFTER INSERT only.
- C11-01 to C11-03.

## v40-S1 — Universal POS & QR Scanner (2026-12-11)

Spec `tests/e2e/full-sim/13-qr-scanner-suite.spec.ts` ran against the production build (`next start`) with throwaway `*.qr.e2e@sim.ddoodle.in` accounts. **7/7 PASS.**

| ID | Check | Result |
|---|---|---|
| S1-01 | `/q` deep links: listing, table=3, promo stash, anon pass landing | PASS |
| S1-02 | Header scanner: gallery decode of a generated QR PNG → `/listing`; HID wedge EAN-13 `8901234560013` → `/explore?q=` | PASS |
| S1-03 | Event gate RPC: `wrong_otp` → `admitted` → `already_admitted`; stranger 42501; plaintext OTP vaulted | PASS |
| S1-04 | Staff QR invite claimed in the UI (390×844) → new gate staff admits a ticket; token single-use | PASS |
| S1-05 | Verified Counter receipt check rejects an unknown receipt (`not_found`) | PASS |
| S1-06 | Responsive 390×844 / 1440×900 × light / dark: pass landing + scanner sheet, 0 overflow, 44px targets | PASS |
| S1-07 | Bundle isolation: no scanner code on `/` and `/explore`; wasm fetched only from `/wasm/zxing_reader.wasm` | PASS |

**Teardown:** 0 e2e auth users, profiles, listings, tickets, resources or staff QR invites left (checked in `afterAll` and again by SQL).

**Findings (open):**
- S1-F1 (P2): `create_staff_qr_invite` does not check the plan's staff-seat limit, so an owner on a plan with no seats can print an invite that fails at claim time ("Delegated staff seats are not enabled…"). The claim error is clear, but the check should move to invite creation.
- S1-F2 (P2): a brand-new user who opens a `/q/...` link after signing up sees the one-time hub welcome modal over the pass landing. It works, but it is one extra tap.
- S1-F3 (P2, design): `trg_fn_reviews_guard_and_stamp_i4` still uses `current_user` to tell client from trusted writes (the D-15 pattern). The v40-S1 code uses the JWT role, but this older trigger was not changed.
- First Load JS: `/` 546 → 550 kB and shared 125 → 126 kB against the pre-Milestone-A build; that baseline also predates v40-F1/P2, so the delta is not all v40-S1. The scanner libraries themselves add 0 bytes to `/` and `/explore` (S1-07 + manifest scan); the header button stub is the only always-loaded piece.

## v40-S1b — Scanner closeout (2026-12-11)

Migration `20261228_v40s1b_scanner_closeout.sql` applied. Spec 13 extended to 13 tests and run against the production build: **13/13 PASS.**

| ID | Check | Result |
|---|---|---|
| S1-08 | S1-F1: full and no-seat owners get `P0001` from `create_staff_qr_invite`; a free seat allows it; "Show Join Staff QR" disabled with `1 / 1 seats used` | PASS |
| S1-09 | S1-F2: brand-new visitor on `/q/*` listing, table and pass links sees no hub popup; hub remembered; plain `/explore` still asks | PASS |
| S1-10 | S1-F3: forged `verified_purchase_source` / `verified_receipt_code` dropped; a real POS receipt shows "Verified Counter Buyer"; report, flag and reply still work | PASS |
| S1-11 | `inventory_sku_scan`: barcode fills SKU, quick check +1/+5/+10 on Starter and All-in-One, staff restock, locked on Free Tier | PASS |
| S1-12 | `pos_barcode_billing`: false → locked pill and HID wedge ignored; true → camera button and wedge add | PASS |
| S1-13 | Homepage plan cards show the QR/scanner perks of 7 featured plans; 390 and 1440 px, 0 overflow, 0 console/page errors | PASS |

**Closed:** S1-F1, S1-F2, S1-F3.

**Found and fixed during this run:**
- S1-F4 (P1, from v40-S1): staff who joined by QR saw only the enquiries desk. `claim_staff_qr_invite` stores `vertical_scopes` as a `{scope: true}` map and the Staff Desk read only lists. Fixed in the client (`parseStaffScopes` in `lib/supabase/delegations.ts`); the server permission check already accepted both shapes.
- Homepage plan cards cut the QR perks off after six items. They now have their own chip row.

**Open (P2):** when an existing staff member claims a QR invite again, `claim_staff_qr_invite` replaces their earlier scope list with the invite scopes.

**Teardown:** 0 e2e auth users, profiles, listings, products, tickets, staff QR invites, delegations, orphan rows or new storage objects (checked by SQL).

## v40-S1c — Repeat staff invite merges desks (2026-12-11)

Migration `20261229_v40s1c_staff_qr_scope_union.sql` applied and replayed. Spec 13: **14/14 PASS**.

| ID | Check | Result |
|---|---|---|
| S1-14 | Active staff added by name (list) and by QR (map) keep Desk A and gain Desk B; permissions merge; seats stay 3 / 3; a revoked member rejoins with the new invite only | PASS |

**Closes** the open P2 from v40-S1b. Correction to that note: QR-joined staff already kept their desks. The overwrite affected desks stored as a list (staff added by name) and permissions.

**Also fixed:** a revoked, declined or departed member no longer gets their old desks back by claiming a new invite. A still-pending invite by name is likewise replaced by the QR invite.

**Unchanged by design (S1-F1):** with all seats used, the owner cannot create a new invite, even one meant for existing staff. Edit that member's desks in the Team tab instead.

**Run note:** the first run stopped at S1-12 when the workspace access check timed out against Supabase and the POS page showed its retry screen; the full re-run passed 14/14.

**Teardown:** 0 e2e auth users, profiles, listings, products, tickets, staff QR invites, delegations, orphan subscriptions or new storage objects.
