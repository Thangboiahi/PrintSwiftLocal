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
| 02 | Partner onboarding, KYC, hub-manager + superadmin approvals, referrals | ✅ Pass (with findings) |
| 03 | Subscriptions, add-ons, promo codes, manual UPI, `/profile` ↔ `/workspace/owner` sync, slot-first Post Property pay-per | ⚠️ 76 checks pass · 7 fail · 1 blocked — **1 P0** |
| 04 | Partner CRUD across verticals, media, subscription-loophole negatives, cropper, suggestions, moderation | ⚠️ 24 steps pass · 4 fail · 9 blocked · 1 skip — **1 P0** |
| 05 | Staff delegation, operational actions, staff scope/RLS negatives | ⚠️ 6 steps pass · 1 fail · 2 blocked — RLS probes clean |
| 06–12 | Later batches | Not started |

---

## Chapters 01–02 — findings

| # | Sev | Finding | Where | State |
|---|---|---|---|---|
| F-01 | P1 | `/profile` plan card returned *permission denied* for every signed-in user: `select('*')` on `subscription_plans` (direct + `user_subscriptions` embed) hits the column-revoked `target_user_ids`. The same issue also broke the plan builder's `update().select()`. | `app/profile/page.tsx`, `components/workspaces/master-control/ComposablePlanBuilderSection.tsx` | **Fixed** `0f132bc` |
| F-02 | P1 | Command Center "Live Pay-Per Passes" was always 0: it filtered `pay_per_orders` on status `active` and column `expires_at`, neither of which exists. The pending count also used a nonexistent `pending_manual_review` status. | `components/workspaces/superadmin/CommandCenterOverview.tsx` | **Fixed** `0f132bc` |
| F-03 | P1 | Hub Manager "Pending Business Claims" read `business_claim_requests` (table does not exist; real table `listing_claim_requests`). | `components/workspaces/HubManagerWorkspace.tsx` | **Fixed** `0f132bc` |
| F-04 | P1 | **Rejecting a partner application hard-deletes the `partner_applications` row** (plus KYC files and `media_assets`) instead of keeping `status = 'rejected'`. The applicant's `/onboarding` view has a `rejected` state and the admin panel has a *Rejected* filter tab, but neither can ever show a row. The only trace left for the applicant is one notification. The route writes **no `audit_logs` row** on reject (or approve), so a rejection leaves no auditable record at all. The deletion is deliberate (`ATOMIC REJECTION HARD-DELETE` block), so a fix is a product decision: keep the row as `rejected`, purge only the KYC blobs (privacy), null out `kyc_documents`, and write an audit entry. | `app/api/onboarding/review/route.ts` (≈ L194–295), `components/onboarding/PartnerOnboardingClient.tsx`, `components/workspaces/governance/PartnerApplicationsPanel.tsx` | **Open** |
| F-05 | P2 | Email confirmation is disabled: anyone can register with an email they don't own. | Supabase Auth settings | Open |
| F-06 | P2 | Referral links are not auto-applied at signup; the code must be re-entered. | `/onboarding` signup flow | Open |
| F-07 | P2 | Promo-code active toggles have no accessible name (screen readers announce "switch"). | Superadmin promo codes panel | Open |

### Launch-cleanup flags

- **L-01** — Stale account `owner.allinone@sim.ddoodle.in` (left over from an earlier sim pass; it doesn't use the current `.e2e@` suffix, so the harness cleanup won't catch it). Delete it and its listings/subscriptions before final launch.
- **L-02** — Before launch, confirm that no `%.e2e@sim.ddoodle.in` auth users or `profiles`, and no `v40e2e`-tagged rows, remain.
- **L-03** — `SIM_PASSWORD` used to be hard-coded in the harness. It now comes from env only. Rotate the password on any remaining sim accounts.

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
