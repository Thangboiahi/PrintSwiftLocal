# v39 — DD oodle Full-App Human Simulation & Inter-Role Audit

> **Mode:** strictly read-only on application code (`app/`, `components/`, `lib/`, `hooks/`, `public/`, `messages/`, `supabase/`). The only files written were `scripts/run-v39-full-human-sim.mjs` and this report.
> **Target:** production build (`next start -p 3000`, BUILD_EXIT=0, TSC_EXIT=0) at `http://127.0.0.1:3000` against live Supabase `lkbuhtotufjxakmplbuy`.
> **Date:** 2026-12-05. **Runs:**
> - Initial full run (parallel lanes), 11:26Z.
> - Targeted single-threaded re-runs: T2/T3/GUEST, then T4 ×2, then T2.
> - Recovery teardown sweep.
> - Static sweep, plus a 13-auditor static pass. The auditor findings are marked **(static)**; the security ones were re-verified live below.
> **Teardown:** every run ended with `teardownVerified: true`. The post-run snapshot of all 19 baseline tables equals the baseline. Spot SQL also returns 0 sim reviews, notifications, bulletins and shop orders, and Dorcas Mart is open again. Port 3000 has been stopped.

---

## 1. Executive Scorecard

| Area | Result |
|---|---|
| Flows simulated (latest status per flow) | **21 PASS · 7 WARN · 8 FAIL (app) · 4 sim-inconclusive** |
| Routes × viewports × themes | 29 routes × 4 combos = 116 renders. **0 HTTP 5xx pages, 0 error boundaries, 0 horizontal overflow, 0 hydration mismatches on public routes** |
| Console noise (initial run) | 562 console errors: 240× `administrative.sublocality`, 238× "map without valid Map ID", 80× custom-style warnings, 1 CORS, 1 RSC render |
| Network failures (initial run) | 43: 400s on missing columns; 500s from statement timeouts |
| Live DB schema drift | **9 nonexistent columns referenced** (5 more than the 4 already known). 11 SQL functions INSERT into nonexistent `notifications.action_link` |
| Security (live-verified) | **4 P0**: anon password reset, anon profile/role write, open `media` bucket, refund before auth. **2 P1**: anon referral rewards, anon audit-log forgery |
| Native popups / native `<select>` | 0 / 0 (two `window.open` calls in the mediator queue) |
| Prod headers | No HSTS, no `X-Frame-Options`, no `Permissions-Policy`. `X-Powered-By: Next.js` exposed. CSP is `frame-ancestors` only and allows `http://localhost:*` |
| Teardown | ✅ Baseline equals the post-teardown snapshot on every run (including a recovery sweep after one run was killed by its timeout) |

**Verdict: NOT launch-ready.** Two DB-level P0 classes block a launch:
- Anonymous account takeover via `reset_verified_password`.
- Silent or hard notification failures from `action_link`, including **bulletin publishing failing outright for any business that has followers**.

Both are SQL-only fixes.

---

## 2. Live DB Schema Parity (read-only)

| # | Drift (from `postgres_logs`, last 24h) | Hits | Callers (file:line) | Effect |
|---|---|---|---|---|
| D1 | `vehicle_listings.paid_until` does not exist | **318** | `app/page.tsx:400-409`, `app/sitemap.ts:95-98`, `app/vehicles/[id]/page.tsx:70,197`, `app/saved/page.tsx:473`, `components/bookings/UnifiedBookingsHub.tsx:435`, `components/discovery/DiscoveryWorkspace.tsx:2400`, `app/profile/page.tsx:581` | Home vehicles rail, sitemap and vehicle detail fall back or drop silently. Every home load costs 2+ failing round-trips |
| D2 | `subscription_plans.addon_type` does not exist | 34 | `lib/subscriptions/entitlements.ts:704` (embedded via `user_subscriptions`, 22×), `app/pricing/page.tsx:37`, `components/pricing/PricingComparisonClient.tsx:556`, `app/workspace/pos/page.tsx:325`, `lib/print-orders/server-helpers.ts:466` | Every owner/staff entitlement load does a failing first query and then a retry. Add-on cards on /pricing fall back to seeds |
| D3 | `listings.whatsapp_number` does not exist | 9 | `components/shared/assistant/AssistantEnquiriesChannel.tsx:196`, `components/shared/assistant/AssistantVisitsChannel.tsx:143` | **The whole listing lookup fails**, so Pocket Hub Enquiries and Visits lose listing title, phone and WhatsApp. This is the root cause of **T5-ENQ whatsapp=0** and **T5-VISIT `tel:` link = 0** |
| D4 | `listings.boundary_geojson` does not exist | 9 | `app/listing/[id]/page.tsx:1090-1092` (select path) | Real-estate secondary boundary is never drawn |
| D5 | `listings.vertical` does not exist | 1 | listing select (legacy key; use `listing_vertical`) | Fallback path |
| D6 | `partner_applications.user_id` (pa.user_id) | 3 | `supabase/migrations/20261207_phase_i2_referrals_offers_and_policies.sql:127-131` (`get_my_referral_milestones`) and `:~349` (`trg_fn_referral_on_partner_approved` uses `NEW.user_id`) | **Invite & Track always errors (42703). Partner approval itself raises inside the trigger (static auditor P0)**. Fix: use `applicant_id` |
| D7 | `notifications.action_link` does not exist (column is `action_url`) | n/a (swallowed) | 11 functions: `notify_followers_on_bulletin_publish` (`20261206_phase_i1…sql:211,226`), `respond_staff_invite` / `leave_staff_assignment` (`20261209_phase_c1…sql:464,619`), `process_referral_auto_reward` (`20261207…sql:279`), `reply_to_review_i4` + 4 I-4 resolution triggers (`20261208_phase_i4…sql:506,1070,1129,1220,1319,1426`), `review_listing_claim_request_c2`, `transfer_listing_ownership_c2` (`20261210_phase_c2…sql:405,460,656,692`) | Most calls are wrapped in `EXCEPTION WHEN OTHERS`, so the notification silently disappears (T3-STAFF ownerNotif=0, T5-ISSUE notif=[]). **The follower-alert path is not wrapped: publishing a bulletin for a followed listing raises `column "action_link" … does not exist` and rolls back the bulletin (reproduced live in T2-FOLLOW)** |
| D8 | Statement timeouts | 7 | `bulletins` SELECT policy `bulletins_public_or_owner_select_v20a` calls `is_monetized_item_publicly_visible()` and `is_active_listing_staff(…, auth.uid())` per row, with unwrapped `auth.uid()` | The 500s on `HEAD /bulletins`, `user_subscriptions` and `rpc/get_effective_entitlements` under the parallel crawl load. `get_effective_entitlements('1a72e285…')` returns correctly when called alone; the 500 is contention, not logic. Explains the owner.turf `tab=listings` 500s and the `tab=overview` SSR error boundary |
| D9 | Sim-script only | — | `media_assets.owner_id` and `"body"` in the logs came from **the sim teardown itself** (fixed to `uploaded_by`). Not an app bug | — |

Additional live facts:
- `bulletins_category_check` only allows `announcement|job|advertisement|notice|event`. The UI never offers "offer"; the sim used it by mistake and that has been fixed.
- `staff_delegations` is **not** in `supabase_realtime`. The staff-invite card refreshes by polling or focus only.

---

## 3. Route & Viewport Health Matrix (production build)

Legend:

| Code | Meaning |
|---|---|
| `OK` | Clean |
| `LCn` | n text nodes with contrast < 2.2 |
| `NETn` | n failing XHRs on this render |
| `BRAND` | Stale "PrintSwift" text visible; all instances trace to the official print listing title (R-14) |
| `OVF` | Horizontal overflow (none found) |
| `EB` | Error boundary (none on public routes) |

Mobile is 390×844 (touch, isMobile). Desktop is 1440×900.

| Route | Mobile Light | Mobile Dark | Desktop Light | Desktop Dark | Load ms (M-L) | Height (screens) | <44px targets |
|---|---|---|---|---|---|---|---|
| `/` | BRAND | BRAND | LC1 BRAND | LC1 BRAND | 8716 | **6.9** | 45 |
| `/explore` | LC7 BRAND | LC7 BRAND | LC7 BRAND NET3 | LC7 BRAND | **11333** | 1 | 22 |
| `/explore?mode=pick_n_drop` | LC3 NET2 | LC3 NET2 | LC6 NET3 | LC6 NET5 | 6919 | 1 | 23 |
| `/marketplace` | OK | OK | NET1 | NET2 | 4179 | 2.7 | 15 |
| `/bookings` | OK | OK | OK | OK | 6016 | 1.5 | 12 |
| `/vehicles` | LC1 | LC1 | LC1 | LC1 | 5976 | 1.2 | 17 |
| `/civic` | OK | OK | NET1 | OK | 4391 | 1 | 6 |
| `/bulletin` | NET3 | NET1 | NET1 | NET1 | 4737 | 1 | 10 |
| `/pricing` | NET1 | NET3 | NET1 | NET1 | 6235 | **15.2** | 6 |
| `/guides` | NET2 | NET2 | OK | NET1 | 5195 | 6.3 | 6 |
| `/saved` | NET1 | OK | OK | OK | 3737 | 1 | 6 |
| `/about` | NET1 | NET2 | OK | OK | 3814 | 2.2 | 17 |
| `/contact` | LC1 | LC1 | LC1 | LC1 | 3823 | 1.8 | 14 |
| `/settings` | LC2 | LC2 | LC2 NET1 | LC2 | 4938 | 7.5 | 18 |
| `/login` | OK | OK | OK | NET1 | 4309 | 1.2 | 8 |
| `/signup` | NET1 | OK | OK | OK | 3722 | 1.2 | 7 |
| `/legal/terms` | OK | NET1 | OK | OK | 3689 | 1 | 13 |
| `/legal/privacy` | OK | OK | OK | OK | 3818 | 1 | 13 |
| `/legal/refund-policy` | OK | OK | OK | OK | 3636 | 1 | 13 |
| `/activity` | OK | OK | OK | OK | 3733 | 1 | 10 |
| `/pick-n-drop` (legacy, 200) | LC3 NET3 | LC3 NET1 | LC6 | LC6 | 7139 | 1 | 23 |
| `/listing/dorcasMart` | NET3 | NET5 | OK | OK | **24290** | 3.7 | 18 |
| `/listing/zionCafe` | LC4 BRAND | LC4 BRAND | LC4 BRAND | LC4 BRAND | 6083 | 3.8 | 32 |
| `/listing/quickPrint` | BRAND | BRAND | BRAND | BRAND | 8862 | 4.6 | 20 |
| `/listing/officialPrint` | LC1 BRAND | LC1 BRAND | LC1 BRAND | LC1 BRAND | 7825 | 5.7 | 21 |
| `/listing/bibleHill` | LC3 BRAND NET1 | LC3 BRAND | LC3 BRAND | LC3 BRAND | 7910 | 4.2 | 18 |
| `/listing/elimArena` | LC1 BRAND NET2 | LC1 BRAND NET1 | LC1 BRAND NET2 | LC1 BRAND NET2 | **30936** | 3.5 | 18 |
| `/listing/lamkaExpress` | BRAND | BRAND NET2 | BRAND NET2 | BRAND NET2 | 5677 | 3.2 | 18 |
| `/listing/ngaihteFree` | OK | OK | NET6 | NET1 | 4088 | 1.2 | 8 |

Protected routes (9/9) redirect guests to `/login?next=…`: `/workspace`, `/workspace/{owner,staff,driver,mediator,hub,advertiser,pos}`, `/admin`.

The "<44px" column counts sub-44px interactive elements, mostly header icon buttons (32px) and inline links. Each one is a law-2 violation (P3 batch).

---

## 4. Flow Results (latest status, with run of record)

| ID | Flow | Status | Evidence / note |
|---|---|---|---|
| G-PROT | Protected routes block guests | PASS | 9/9 |
| G-REV | Guest reviews read-only | PASS | — |
| G-BKM | Guest bookmark (localStorage) | PASS | — |
| G-SHARE | Share sheet (WhatsApp + Copy + logo, Esc closes) | PASS | — |
| G-SEARCH | ⌘K never leaks admin/partner shortcuts to guests | PASS | — |
| G-BOT | Chatbot guest-safe channels | PASS | "Escrow" jargon in the refund answer (P3). Second pass crashed the Chromium page (`Page crashed`), so a memory probe is advised |
| G-REF / G-LOCK / G-HOME-H / G-EXPLORE-PILLS | Referral capture, scroll lock, home height, Explore pills | PASS | Home is 6.9 screens tall. Pills selector is weak (0 counted) |
| G-CART | Guest cart and single-shop guard | WARN | Cart persisted. The second-shop guard was not reachable because the 2nd shop has no Add |
| G-PRINTHUB | Official print hub branding | **FAIL** | h1 "PrintSwift", picsum cover (R-14) |
| G-CIVIC | Civic page | WARN | No published civic records to exercise |
| T1-PLANS | Plans visible | PASS | — |
| T1-ONBOARD | /onboarding tracks for existing owner | **FAIL** | 0 of 3 tracks shown for owner.cafe. Referral RPC 42703 (D6) |
| T1-ADMIN | Admin console sections | WARN | Brand, Localities, Categories, Plans, Treasury, Reports and Claims not found by label. 27/48 console errors on the Explore and Civic tabs (map style) |
| T2-MERGE | Guest bookmarks and cart merge on sign-in | sim-inconclusive → **app OK** | Teardown removed 1 merged `user_saved_items` row and `/saved` showed it. The sim polled a different item id. The user cart was created and the guest cart cleared |
| T2-FOLLOW | Follow, then bulletin, then bell and Following chip | **FAIL (P0)** | Bulletin insert raises `column "action_link" … does not exist` (D7) |
| T2-MYAREA | My Area pills | WARN | Selection deliberately not persisted |
| T3-PAUSE | Master Temporarily-Closed (owner and staff) | PASS | Banner shown, Add disabled, server rejects orders, staff can reopen |
| T3-MEDIA | Deferred media (no upload before Submit) | PASS | Listing editor (4 file inputs) and bulletin composer (1): 0 uploads before submit |
| T3-STAFF | Staff two-way consent | **FAIL** | Owner "requested active" is forced to pending (correct). Accept and leave work. **Owner gets 0 notifications** (D7) |
| T3-CLAIM | Claim banner and admin claims queue | **FAIL** | No unclaimed listing renders the banner. There is no admin Claims panel |
| T4-POLICY | Checkout policy and non-escrow gate | PASS | **No Available Offers picker in shop checkout** (R-12) |
| T4-DEACT | Deactivation blocked by in-flight order | PASS | — |
| T4-SHOP | Shop order: packing → ready → pickup OTP → completed, stock decremented | PASS | Wrong OTP returns 400 "Invalid Pickup OTP". Right OTP completes. Stock 16→15→restored. Owner and staff live under ~7s |
| T4-PASSBOOK | /activity Active vs Past & Closed | WARN | The order moves to Past & Closed and the rate prompt shows. **No Reorder button** |
| T4-REVIEW | Verified review, 1 per user, report | sim-inconclusive | `upsert_my_listing_review_i4` works as the customer (probed in a rolled-back txn). The UI submit was not driven to completion |
| T4-REVMGR | Owner Review Manager | WARN | Panel not found in the owner workspace |
| T4-OFFLINE | Offline banner, cached /civic, PWA | WARN | Banner OK. **SW registrations = 0 on the prod build. /civic not available offline** (R-20) |
| T4-OTP | Driver and Mediator cannot read OTP secrets | PASS | 0 rows or 42501 on every secret table |
| T4-PND-BRIDGE | Pick N Drop from shop (Point B empty) and legacy route | PASS | — |
| T4-QR | Counter QR poster | sim-inconclusive | The sim used owner.turf, which has no commerce or print manager. The poster exists in `OwnerCommerceManager.tsx:1819` / `CounterQrPosterModal.tsx` (see R-19 for print issues) |
| T4-PRINT-PRIV | print-documents private | PASS | — |
| T5-BOT-CH / T5-ENQ | Bot channels, enquiries | PASS | WhatsApp link 0 (D3) |
| T5-VISIT | Property visit, FAB badge, `tel:` | **FAIL** | The UI request did not create a row; the API path did (201). FAB badge did not change. `tel:` = 0 (D3) |
| T5-SUPPORT | Support and Idea tickets reach admin | **FAIL** | SUP-/IDEA- tickets are created, but **no admin reader exists** (R-08) |
| T5-ISSUE | Listing issue report → resolve → notify | **FAIL** | Resolves OK, notification dropped (D7) |
| T5-BELL | Bell chips per role | sim-inconclusive | The selector captured notification items. Chips seen: All, Orders, Deliveries & Rides, Enquiries, Unread. No partner leak observed |

**Not exercised (no sim flow exists yet; stated honestly):** café order lifecycle, table reservation, print instant and custom orders, turf/venue and bus booking, Bulletin "Book Now", and live PND mediator↔driver handover. These are listed as Batch-B test debt.

---

## 5. Defect Ledger (P0–P3)

Columns: **ID · Sev · Roles · Viewport · Location · Repro → Observed vs Expected · Root cause · Fix**. "Live" means verified against the live DB or prod build in this audit. "Static" means auditor-reported and code-read only.

### P0 — blockers

| ID | Roles | Location | Observed vs expected · root cause · fix |
|---|---|---|---|
| **S-01** (live) | anyone | `public.reset_verified_password(p_email, p_new_password)`; caller `app/api/auth/reset-password/route.ts:84-91` | The function is SECURITY DEFINER, **EXECUTE is granted to `anon`**, and the body has no token or OTP check: it sets `encrypted_password` for any email. Expected: only the service role may call it. **Fix:** `REVOKE EXECUTE … FROM anon, authenticated` (own-function only, per AGENTS §3.8) and call it only via the server admin client after server-side OTP verification. The static audit also says the OTP is recoverable from `verificationToken` (`reset-password` / `complete-signup` routes), so the token design needs to be re-checked as well. **Not exercised against real users** |
| **S-02** (live) | anyone | `upsert_verified_profile`, `create_verified_user_and_profile` | Granted to anon. They confirm email and upsert a profile for any `p_user_id`. Fix: same REVOKE, server-only |
| **S-03** (live) | anyone | storage policies `media_public_insert` / `media_public_update` (role `public`, only `bucket_id='media'`) and `media_authenticated_delete` | Anon can upload and overwrite any object; any signed-in user can delete any object. Fix: restrict INSERT/UPDATE/DELETE to `authenticated` with `owner = auth.uid()` or a path prefix of `auth.uid()`, and add a MIME/size allow-list |
| **S-04** (code-verified) | anyone with Razorpay keys configured | `app/api/payments/refund/route.ts:26-34` then `:65-101` | The route only checks that a `Bearer` string exists, then issues a real Razorpay refund. Caller identity and role are checked later, inside the RPC. Fix: `auth.getUser(token)` plus a role check **before** line 65 |
| **D-07a** (live) | owners, followers | `20261206_phase_i1_interactions_and_follow_alerts.sql:211,226` | Publishing a bulletin for a listing that has followers raises 42703 and **rolls back the publish**. Fix: idempotent migration re-creating the function with `action_url`, wrapped in a guarded block |
| **D-06** (static + live 42703) | applicants, admins | `20261207_phase_i2…sql:~349` `trg_fn_referral_on_partner_approved` uses `NEW.user_id` | Partner approval fails. Fix: `NEW.applicant_id`, and `pa.applicant_id` at `:127-131` |
| **M-01** (live console) | all, Explore and maps | `lib/map/styles/dd-oodle-map-{light,dark}.json:312-326` (`administrative.sublocality`); `components/discovery/DiscoveryWorkspace.tsx:10162`, `components/maps/MapCoordinatePicker.tsx:883`, `components/real-estate/PropertyBoundaryMap.tsx:425` pass `mapId={useClientStyles ? undefined : …}` | 240× InvalidValueError and 238× "no valid Map ID". With client styles on, `mapId` is undefined, so **AdvancedMarker pins cannot render** (static P0). Fix: delete the invalid `administrative.sublocality` style entries (use `administrative.neighborhood`). Always pass a real Map ID and move styling to cloud-based map styles, or use legacy `Marker` when client styles are on. Also fix `NEXT_PUBLIC_GOOGLE_MAPS_LIGHT_MAP_ID`, which holds an API key, not a Map ID (static P3) |

### P1 — functional breakage

| ID | Roles | Location | Issue → Fix |
|---|---|---|---|
| D-07b | owner, staff, claimant, reviewer | 10 other `action_link` functions (D7 table) | Notifications silently dropped → swap to `action_url` in one idempotent migration |
| D-01 | all | callers listed in D1 | `vehicle_listings.paid_until` is missing → either add the column (consistent with v20a monetization law) or drop it from selects and filters. **Decide which is canonical**: AGENTS §3.6 expects `is_monetized_item_publicly_visible(paid_until)` on every public surface |
| D-02 | owner, staff, POS | `lib/subscriptions/entitlements.ts:704` etc. | `addon_type` is missing → drop it from selects and derive from `entitlements` or `slug`, or add the column |
| D-03 | customer, owner | `AssistantEnquiriesChannel.tsx:196`, `AssistantVisitsChannel.tsx:143` | `whatsapp_number` kills the listing lookup → select `contact_phone` only and derive the WhatsApp link from it. This restores `tel:` and WhatsApp |
| D-08 | owner | RLS `bulletins_public_or_owner_select_v20a`; `user_subscriptions_*` | Statement timeouts cause 500s on `/workspace/owner?tab=listings|overview` → wrap `auth.uid()` as `(select auth.uid())`, index `bulletins(status, expires_at)` and `(linked_listing_id)`, mark helper fns `STABLE` |
| S-05 (live) | anyone | `process_referral_auto_reward` (anon EXECUTE) | Referral rewards and subscription days can be forged → REVOKE from anon/authenticated, trigger-only |
| S-06 (live) | anyone | `_log_driver_audit_v19b`, `_log_mediator_audit_v19a` (anon EXECUTE) | Forged immutable `audit_logs` rows → REVOKE, internal-only |
| R-08 | admin, customer | only reader of `contact_messages` is `components/shared/assistant/AssistantSupportChannel.tsx:124` (customer's own) | **No admin Support/Ideas queue exists anywhere** (grep: 0 readers in `components/workspaces`, `app/admin`, `app/api/admin`) → add an admin panel plus a reply RPC |
| R-09 | customer → owner | `AssistantVisitsChannel.tsx` request form | UI visit request created no row (API 201 works). FAB badge does not move on propose → wire the submit to `/api/…visit` and subscribe `property_visit_requests` |
| R-10 | owner | `app/onboarding/page.tsx:521-526` | Existing owners see none of the 3 tracks (business, driver, advertiser) → show the tracks and mark owned hats as "Active" instead of hiding them |
| R-11 | guest/owner/admin | `components/listing/ClaimBusinessModal.tsx:107-112,140`; no admin Claims panel | The banner needs `is_unclaimed`, `claim_status='unclaimed'`, or `!ownerId`. Seeded listings all have owners, so it never renders. Admin has no claims queue UI → add a Claims panel to master-control |
| R-12 | customer | `components/payments/AvailableOffersPicker.tsx` is only mounted in `UniversalPaymentModal.tsx:1136` | Shop and restaurant cart checkout has no offers picker → mount it in the shop checkout drawer |
| R-13 | admin | admin master-control | Brand, Localities, Categories, Plans, Treasury, Reports and Claims not found by visible label; Explore and Civic tabs throw 27/48 console errors (map style M-01) |
| R-19 (static) | owner | `CounterQrPosterModal.tsx` | "Print A5" prints on an 80mm thermal page with the app behind the modal → `@media print` isolate plus `@page { size: A5 }` |
| R-20 | all | PWA | Prod build reports 0 SW registrations; /civic is not available offline; no navigation fallback (static) → register the SW in prod and add an offline fallback route |
| R-21 (static, high-value) | — | see auditor list | <ul><li>Shop owner-action has no transition guard (double restock)</li><li>Drivers can write `avg_rating`</li><li>Owner/staff can set `reviews.moderation_status`: static **P0**, verify next</li><li>Moderation Reports and Flagged Reviews panels use wrong columns and params</li><li>Deactivated users can sign back in</li><li>Bus boarding OTP RPC is the stale version</li><li>Driver Online toggle calls a nonexistent RPC</li></ul> |

### P2 — degraded UX / hygiene

| ID | Location | Issue → Fix |
|---|---|---|
| R-14 | `listings.id=4fd6e29f…` title "PrintSwift"; `components/workspaces/print/OfficialPrintSwiftManager.tsx:195,228` | Live h1 "PrintSwift" plus a `picsum.photos` cover on 8 routes → data fix: retitle to "DD oodle Express Print Hub — Lamka" and use the DD oodle logo/cover asset instead of picsum |
| R-15 | `components/auth/AuthModal.tsx:693` | `auth-email-submit-btn` rendered twice (strict-mode duplicate). React #418 hydration error on `/login?next=/workspace/driver` → render a single form instance and gate client-only text behind `useEffect` |
| R-16 | `/workspace/pos` RSC redirect | Cross-origin RSC fetch `127.0.0.1` → `localhost:3000/login`. `NEXT_PUBLIC_SITE_URL=http://localhost:3000` while browsing on 127.0.0.1. Env-only on localhost, but make `workspace-guard` redirects relative (already relative at `lib/auth/workspace-guard.ts:635`) and check the env fallback in `lib/env.ts:311-353` |
| R-17 | `MediatorVerificationQueue.tsx:104,116` | `window.open` after `await` → popup blocked on mobile. Open a blank window synchronously, then set its location |
| R-18 | `public/assets/aistudio/Paste_November_07__2026_-_9_51AM_f0d9dd82` + screenshot | Internal prompt and a personal screenshot are publicly served → remove from `public/` |
| R-22 | `AssistantVisitsChannel.tsx:620,626` | Native date/time inputs (law 3 spirit) → custom pickers |
| R-23 | headers (`next.config.*`) | Add HSTS, `X-Frame-Options: DENY` (or CSP `frame-ancestors 'self'` without `localhost:*` in prod), `Permissions-Policy`, and `poweredByHeader: false` |
| R-24 | `T4-PASSBOOK` | No Reorder button in Past & Closed |
| R-25 | static | Follow alerts filed as `system` and not mutable; Following chip hides follow-alert posts; failed save shows the opposite toast |
| R-26 | `PickNDropConsole.tsx:517` | Orphan POD blob on each rejected OTP → upload after OTP success, or call `discard-temp` on failure |

### P3 — polish

| ID | Issue |
|---|---|
| R-30 | Low-contrast nodes: `/explore` (7), `/listing/zionCafe` (4), `/explore?mode=pick_n_drop` desktop (6), `/settings` (2). These mostly come from muted-on-surface chips; use `--ps-text-muted` only on `--ps-bg` |
| R-31 | Sub-44px targets on every route (header icon buttons 32px, hub pill 14px tall, Bulletin "Book Now", Follow buttons 20–24px) |
| R-32 | Heavy routes: `/listing/elimArena` 30.9s and `/listing/dorcasMart` 24.3s first load under crawl; `/explore` 11.3s. Page heights: `/pricing` 15.2 screens, home 6.9 |
| R-33 | `lib/store.tsx:29` statically imports `lib/supabase/admin.ts` into the client graph (no secret leaked: bundle-leak grep = 0) |
| R-34 | Chatbot refund answer uses "Escrow" jargon |
| R-35 | Stale "PrintSwift Local" only in comments and seed data (`lib/seed-data.ts:501,599,665,939`, `lib/payments/qr-code.ts:2`) |

### Sim-script quirks (not app bugs; all fixed in `scripts/run-v39-full-human-sim.mjs`)

| Quirk | Fix |
|---|---|
| Login strict-mode violation on the duplicate submit button | `.first()` (but see R-15) |
| T4 OTP used `verify_pickup_otp` and a 6-digit code | Now `verify_otp_handover` with a 4-digit code (route `owner-action/route.ts:46,93`) |
| G-CART ran during T3-PAUSE | All lanes are now strictly sequential |
| T3-MEDIA never opened editors | Now uses testids and walks the wizard `Next` |
| Review form never filled the required `#review-reviewer-name` | Now fills it and uses `review-star-btn-5` |
| T2 bulletin used an invalid category `offer` | Now `announcement` |
| Teardown deleted `media_assets` by a nonexistent `owner_id` | Now `uploaded_by` |
| Recovery | `RUN_STARTED_AT` + `BASELINE_FROM` + `RESULTS_FILE` env for an interrupted-run sweep |
| T2-MERGE asserted a different item id | Merge actually works |
| T4-QR used owner.turf | Needs owner.shoppro |

---

## 6. Suggested Execution Batches

### Batch A — DB/SQL, Maps, 500s (ship first; mostly one migration + one maps PR)

1. **Security REVOKE migration.** Use the AGENTS §3.8-safe `DO $$` loop with the extension/ownership guard. Covers `reset_verified_password`, `upsert_verified_profile`, `create_verified_user_and_profile`, `process_referral_auto_reward`, `_log_*_audit_*`, and the remaining ~20 anon-granted RPCs (S-01, S-02, S-05, S-06).
2. **`media` bucket policy rewrite** (S-03).
3. **Refund route auth-first** (S-04).
4. **`action_link` → `action_url`** in all 11 functions, idempotent `CREATE OR REPLACE` (D-07a/b).
5. **`applicant_id` fix** in `get_my_referral_milestones` and the partner-approved trigger (D-06).
6. **Column drift:** decide on `vehicle_listings.paid_until` and `subscription_plans.addon_type` (add the columns or strip the selects); strip `listings.whatsapp_number`, `boundary_geojson` and `vertical` from selects (D-01 to D-05).
7. **RLS perf:** `(select auth.uid())`, `STABLE` helpers, bulletins indexes (D-08).
8. **Maps:**
   - remove `administrative.sublocality`
   - fix the Map ID env
   - always pass `mapId` or fall back to the legacy `Marker` (M-01)

**Verify:** replay the migration twice (idempotent). Then `ONLY=T2,T3,T4,T5 node scripts/run-v39-full-human-sim.mjs` should show T2-FOLLOW, T3-STAFF and T5-ISSUE notifications PASS, and the `postgres_logs` `does not exist` count should be 0.

### Batch B — P1 functional and UI wiring

- Admin Support/Ideas queue + reply (R-08)
- Admin Claims panel + claim-banner eligibility (R-11)
- Visits submit + realtime FAB badge (R-09)
- Onboarding tracks for existing hats (R-10)
- Offers picker in shop checkout (R-12)
- Passbook Reorder (R-24)
- Owner Review Manager (T4-REVMGR)
- QR poster print isolation (R-19)
- Shop transition guard
- `reviews.moderation_status` write guard and driver rating guard (R-21)
- PWA SW in prod + offline fallback (R-20)
- **Sim debt:** add café, table, print, turf/bus, Book Now and PND live flows to the v39 script

### Batch C — Theme, contrast, polish + Phase L-1 launch plumbing

- Contrast fixes (R-30)
- 44px targets (R-31)
- Brand data fix for the official print hub (R-14)
- Login duplicate form / #418 (R-15)
- `window.open` (R-17)
- Remove `public/assets/aistudio/*` (R-18)
- Native date inputs (R-22)
- Chatbot copy (R-34)
- Route weight (R-32)
- **L-1 plumbing:**
  - prod security headers + `poweredByHeader:false` (R-23)
  - `NEXT_PUBLIC_SITE_URL` per environment (R-16)
  - real legal pages (static: currently one-sentence stubs)
  - PNG app icons `/icons/icon-192x192.png` / `512` (static)
  - a hub_manager sim persona so Hub-Manager 403 paths become testable

---

## 7. Teardown Proof

| Run | runStartedAt | Flows | teardownVerified |
|---|---|---|---|
| Initial full (parallel) | 2026-12-05T11:26:50Z | 19 P / 3 W / 14 F | ✅ true |
| Targeted T2/T3/GUEST (killed by 590s timeout) | ~15:46Z | 3 W / 9 P / 6 F (partial) | ↳ recovered below |
| Recovery sweep (`RUN_STARTED_AT=15:26:19Z`, `BASELINE_FROM=sim-results.json`) | 15:26:19Z | — | ✅ true (deleted 1 orphan notification) |
| T4 #1 | 16:07:06Z | 6 P / 3 W / 2 F | ✅ true |
| T4 #2 | 16:14:32Z | 6 P / 3 W / 2 F | ✅ true |
| T2 | 16:11:35Z | 0 P / 1 W / 2 F | ✅ true |

The final spot SQL returns:

| Check | Value |
|---|---|
| `reviews LIKE 'v39-sim%'` | 0 |
| sim notifications | 0 |
| sim bulletins | 0 |
| shop_orders since 15:00Z | 0 |
| Dorcas `is_temporarily_closed` | false |
| `SKU-RICE-01` stock | 16/16 |

The one live write probe (`upsert_my_listing_review_i4` as the customer) ran inside a `DO` block that ended in `RAISE`, so it rolled back.

Artifacts:
- `test-results/v39/sim-results*.json`
- `test-results/v39/shots/`
- `docs/reports/v39_static_sweep.log`
