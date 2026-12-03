# v38a — Multi-Role UX, Uploads, Copy & Guides Audit Report

> **Sprint:** v38a. Read-only audit; no changes to `app/`, `components/`, `lib/`, `hooks/` or `supabase/`.
> **Date:** 2026-12-03 · **Base commit:** `bb00d83` · **Build:** Next.js 15.5 production (`next build` + `next start`, 49 routes, build green)
> **Artifacts:**
> - Sim runner: `scripts/run-v38a-multirole-sim.mjs`
> - Raw results (gitignored): `test-results/v38a/sim-results-run{1,2}.json`, `sim-results.json` and screenshots
>
> **Method:**
> - **Static sweep:** 7 dimensions, each checked against code and SQL by an adversarial verifier.
> - **Live sim:** Playwright with multiple simultaneous contexts against the hosted Supabase project `lkbuhtotufjxakmplbuy`.
> - **Teardown:** deterministic, with before/after count snapshots.
>
> **Teardown status:** the DB was verified back at baseline after every run (see §9).

> **⚠ Addendum: concurrent upstream commit `69d9df4`.** That commit ("update media/print management and refine UI", 87 files) landed on `main` while this report was being written. All line anchors refer to `bb00d83`. A spot re-check of `69d9df4` found:
> - **Fixed:** MEDIA-X1. `discard-temp` now receives `{ storagePaths }` through `hooks/useStagedMedia.ts`.
> - **Partly done:** a staged-upload hook now exists and is used by 10 components (Bulletin, Marketplace, Banners, BrandOffice, PlatformSettings, ListingEditor, Onboarding, Payment, QuickImageUploadField, AvatarCropUploader). `uploadImage()` is no longer called from Banners or Vehicle Fleet. Re-verify U1–U13 per surface; for example, `OwnerCommerceManager` still mounts `QuickImageUploadField` with `onUploaded`.
> - **Still open:**
>   - **MEDIA-X2 (P0):** `bindEntityMedia` still has no callers, so the purge-media risk to saved images remains.
>   - **L-03:** owner-action still uses `select('*')`.
>   - **L-04:** the print signed URL is still 3600 s.
>   - **All live DB findings (L-01, L-02, L-08) are unaffected.**

---

## 1. Executive Metrics

| Metric | Value |
|---|---|
| Verified static findings | **174**: P0 17, P1 59, P2 98 |
| Live-sim and DB findings | 13: P0 2, P1 7, P2 4 |
| Sim flows (run 2 + M3 rerun) | GUEST PASS · ADMIN PASS · M1 **FAIL** · M2 WARN · M3 WARN |
| Homepage mobile scroll (390×844) | **12,447 px = 14.7 screens**. Desktop 1440×900: 7,453 px (8.3 screens) |
| Sub-44px tap targets (10 guest routes, mobile) | **247**, of which 84 are on `/` |
| Horizontal overflow | none (0/10 routes) |
| Native `alert/confirm/prompt` dialogs | 0 |
| Console errors / page errors | 0 / 1 (React #418 hydration mismatch on `/workspace/owner?tab=shop_kitchen`) |
| Network ≥400 | run 1: 222 (burst cascade, §8 L-05). Run 2: 17 (all `enquiries` 400 and `translations` 404, §8 L-08/L-09) |
| Super-admin nav | 34 items, 0 duplicates, 13/13 links return 200 |
| Zero-trust OTP checks (M3) | host OTP leak **false** · secret-table requests from host/driver **0** ✅ |
| DB residue after teardown | **0** in every tracked table (§9) |

### Static findings by dimension

| Dimension | Total | P0 | P1 | P2 | Goes to sprint |
|---|---|---|---|---|---|
| Uploads / media lifecycle | 29 | 15 | 4 | 10 | **v38b** |
| Mobile bloat / duplicate UI | 24 | 2 | 7 | 15 | v38c |
| Copy / jargon / plurals | 26 | 0 | 20 | 6 | v38c |
| Data bugs (slug, category, count) | 11 | 0 | 5 | 6 | v38c |
| Schema fields never shown | 22 | 0 | 7 | 15 | v38c |
| Guides, help drawer, chatbot | 37 | 0 | 8 | 29 | v38d |
| Hygiene, notifications, settings | 25 | 0 | 8 | 17 | v38c / quick wins |

### Top-10 handoff matrix

| # | ID | Sev | One-line | Sprint |
|---|---|---|---|---|
| 1 | L-01 | P0 | Customers never get status-change notifications for shop, café or print orders | v38c (SQL) |
| 2 | L-02 | P0 | `activity_logs` is never written (uuid/text cast error swallowed) | v38c (SQL) |
| 3 | MEDIA-X2 | P0 | Daily `purge-media` cron deletes saved product, dish, vehicle and bulletin images | **v38b** |
| 4 | MEDIA-X1 | P0 | `discard-temp` key mismatch, so every discard does nothing | **v38b** |
| 5 | MEDIA-X3 | P0 | `uploadImage()` writes straight to the public bucket with no tracking row | **v38b** |
| 6 | L-03 | P1 | Owner-action API returns `pickup_otp_hash` to staff (offline brute-force) | v38c (API) |
| 7 | L-05 | P1 | About 6 concurrent sessions cause a 500 cascade (25P02) for about a minute | infra |
| 8 | L-06 | P1 | Staff and host desks don't update live; badges don't refresh | v38c |
| 9 | V38C-01/02 | P0 | Homepage is 14.7 screens on mobile | v38c |
| 10 | INV-01/CONTRA-01 | P1 | 4 help sources disagree on escrow and UTR rules | v38d |

---

## 2. Live Simulation — Flows & Exact Repros

**Personas:**
- customer `8f7808cd…`
- owner shop `67b33f86…`
- staff shop `22b21c25…` (delegated on Dorcas Mart)
- owner café `381725f6…`
- owner print `ee858a39…`
- owner turf `1a72e285…`
- owner bus `677061ad…`
- driver profile `61d4bc34…`
- super-admin (OAuth-only account)

All non-admin personas use the sim password from `SIM_PASSWORD`.

**How to run:**

```powershell
npm run build; npx next start -p 3000
```

```powershell
$env:ONLY='GUEST,M1,M2,M3,ADMIN'; node scripts/run-v38a-multirole-sim.mjs
```

### GUEST — PASS (mobile 390×844 + desktop 1440×900)

| Route | Scroll px | Screens | Small targets / interactive |
|---|---|---|---|
| `/` | 12,447 | **14.7** | 84 / 149 |
| `/explore` | 844 | 1.0 | 36 / 75 |
| `/marketplace` | 2,897 | 3.4 | 21 / 43 |
| `/bookings` | 1,322 | 1.6 | 13 / 45 |
| `/vehicles` | 1,013 | 1.2 | 19 / 36 |
| `/civic` | 844 | 1.0 | 8 / 23 |
| `/bulletin` | 844 | 1.0 | 11 / 24 |
| `/pricing` | 6,265 | 7.4 | 7 / 38 |
| `/guides` | 4,612 | 5.5 | 12 / 39 |
| `/settings` | 5,968 | 7.1 | 36 / 71 |

Sample sub-44px targets on `/`:
- 32×32: header logo, guest menu button
- 84×32: Sign In (`header-sign-in-btn`)
- 32px tall: all 6 hero pills (`landing-hero-print-digital-pill` and others)
- 61×24: promo-code copy chip
- 60×14: hub switcher pill (`hub-switcher-logo-pill`)

The super-admin top nav items are 38px tall: Home, Explore, Bookings, Shop & Food, Civic, Bulletin.

### M1 — Customer ↔ Shop Owner (desktop) ↔ Staff (mobile), Dorcas Mart — FAIL

**Repro:**
1. Customer orders 1× Local Rice (5kg) at Dorcas Mart, counter pickup. This creates order `DDS-2612-9090` with status `confirmed`.
2. Owner (desktop) is on `/workspace/owner?tab=shop_kitchen`. The order appears live without a reload ✅, but the badge stays at **52→52** and no toast appears.
3. Staff (mobile) is on `/workspace/staff?tab=shop_kitchen`. The order **does not** appear live; it shows only after a reload. The badge stays at **51→51**.
4. Staff sets the order to `packing` (API 200), then the owner sets it to `ready` (UI).
5. Customer checks `notifications`: **0 status alerts. Expected ≥2** (packing, ready). Checking the `activity_logs` rows: **[]**.
6. Customer opens the bell (`header-activity-btn`): the drawer has no order item, so there is no deep link to follow.

**Also observed:**
- The owner and staff alerts link to the generic `/workspace?hat=owner` / `?hat=staff`, not to the order.
- The packing API response body contained `pickup_otp_hash` (L-03).
- The owner tab loaded with React #418 (hydration mismatch).

### M2 — Customer ↔ Café (Zion Hill) ↔ Print (Lamka QuickPrint) — WARN

**Repro:**
1. Customer places café order `DDF-2612-4705`. The owner alert arrives live ✅.
2. The owner accepts in the UI, moving it to `preparing`. The customer gets **0 status alerts** (L-01).
3. Customer opens `/listing/14766c58…/print` and picks a 1-page PDF without submitting. **1 POST to `/api/print-orders/upload` fires immediately.** One `print_orders` row with status `draft` is created, the file goes into the `print-documents` bucket, and a `print_order_files` row is written. Closing the page leaves all three behind (MEDIA-U14 / L-04).
4. Customer submits custom digital request `PRT-261203-C0B646` (`awaiting_shop_quote`). The owner alert arrives live ✅.

### M3 — Customer ↔ Turf host / Bus operator ↔ Driver — WARN (rerun)

The run-2 failure was 4 simultaneous logins taking more than 90 s under DB pressure (L-05). On the rerun the logins were sequential.

**Repro:**
1. Customer books a turf slot at Elim Arena and submits a UTR. This creates `DDB-2612-7586` with status `pending_payment` / `pending_manual_review`.
2. Host on `/workspace/owner?tab=bookings`: the booking does **not** appear live; it shows after a reload. The host UI does not show the OTP label ✅.
3. The bus desk for Lamka Express rendered **empty text** in the bookings tab.
4. Customer `/activity?tab=vehicles` shows the booking under a tab labelled **"Bookings"**. The customer received 0 booking-status notifications.
5. Driver `/workspace/driver`: online toggle present, **0** requests to `delivery_order_secrets` or `vehicle_booking_otps` ✅.

### ADMIN — PASS

- Magic-link `verifyOtp` with SSR cookie injection lands on `/admin`.
- 34 nav items, no duplicate labels, 13/13 cross-links return 200.
- Tabs labelled Moderation, Alerts, Settings, Audit or Payment were **not found by label**. They need a manual check; they may be grouped under other names.

### Chatbot

- The launcher is visible at 44×44.
- The automated open did not reveal topic chips in headless mode.
- Static review confirms that free text opens WhatsApp (DISC-02).

---

## 3. P0 Findings

### Live / DB

**L-01 · P0 · Customers never get status-change notifications for shop, restaurant or print orders**
- **Root cause:** `trg_fn_v22a_orders_and_bookings` reads `NEW.status` / `NEW.booking_status`. The actual status columns are:
  - `shop_orders.order_status`
  - `restaurant_orders.kitchen_status`
  - `print_orders.quote_status` / `fulfillment_status`
  The "status changed" branch therefore never fires for these tables. Only the INSERT alert to operators works.
- **Repro:** see M1 steps 4–5 and M2 step 2. In both, the customer's status notifications stay at 0.
- **Fix (migration):** per table, use `COALESCE(to_jsonb(NEW)->>'order_status', ->>'kitchen_status', ->>'fulfillment_status', ->>'status', ->>'booking_status')` and compare the same expression on `OLD`. Then dispatch to `customer_id` with a deep `action_url` (`/activity?tab=orders&code=…`).

**L-02 · P0 · `activity_logs` is never written**
- **Root cause:** `_log_user_activity_v22a` inserts a text `p_entity_id` into the uuid column `entity_id`. The resulting `42804` error is swallowed by `EXCEPTION WHEN OTHERS`.
- **Repro:** `select count(*) from public.activity_logs;` returns **0** (re-checked live 2026-12-03). A rollback-only `DO` probe calling the helper raised `42804 column "entity_id" is of type uuid but expression is of type text`.
- **Fix:** cast with `NULLIF(p_entity_id,'')::uuid` inside a guarded block, or change the column to `text`. Make the exception handler `RAISE WARNING` instead of swallowing errors silently.

### Uploads (all go to v38b; full table in §4)
MEDIA-X1, MEDIA-X2, MEDIA-X3, MEDIA-U1 … U12.

### Homepage
- **V38C-01:** HubVerticalSpotlights renders 12 single-column 16:10 cards. Saves about 3,000 px.
- **V38C-02:** the duplicate "Four pillars" bento. Saves about 1,000 px.

---

## 4. v38b — Upload Lifecycle Table & `useStagedMedia` Plan

### 4.1 Systemic defects

| ID | Sev | Defect | Anchor |
|---|---|---|---|
| MEDIA-X1 | P0 | `discardUploadedTempPaths` posts `{paths}`, but the route reads only `storagePaths`, so it always returns `deletedCount: 0` | `components/workspaces/shared/QuickImageUploadField.tsx:85`, `app/api/media/discard-temp/route.ts:42-54` |
| MEDIA-X2 | P0 | `bindEntityMedia` (`lib/supabase/storage.ts:380`) has **no callers**. Rows are promoted only by listing or onboarding review. The daily `purge-media` cron (`vercel.json 45 2 * * *`, `purge-media/route.ts:67`) deletes expired `pending_attach` rows. Product, dish, resource, vehicle and print covers are lost after about 24 h, marketplace thumbnails and bulletin images after 30 days, and KYC documents after 48 h if unreviewed | `app/api/system/purge-media/route.ts:67` |
| MEDIA-X3 | P0 | `uploadImage()` uploads from the browser to the public `media` bucket with no `media_assets` row and no magic-byte check. Callers: BannersOffersTab, BrandOfficeLegalTab, PlatformSettingsConsole, VehicleFleetCalendarManager | `lib/supabase/storage.ts:188` |
| MEDIA-A1 | P2 | `/api/media/upload` trusts the caller's `entityId`: it is not ownership-checked and is used raw in the storage path | `app/api/media/upload/route.ts:437` |
| MEDIA-A2 | P2 | `pending_verification` rows are never swept | `purge-media/route.ts:67` |
| MEDIA-A3 | P2 | `complete-signup` sets the legacy `is_temporary` column (route currently unused) | `app/api/auth/complete-signup/route.ts:217` |

### 4.2 Per-uploader table

| ID | Sev | Surface | Trigger | Bucket | Discard on cancel | Bound after save | Anchor |
|---|---|---|---|---|---|---|---|
| U1 | P0 | Profile avatar | eager (crop apply) | avatars (public) | none | n/a (orphan on replace) | `app/profile/edit/page.tsx:686` |
| U2 | P0 | QuickImageUploadField (shared); its button is h-8 | eager (onChange) | media | broken (X1) | no | `…/QuickImageUploadField.tsx:129` |
| U3 | P0 | Menu dish photo (wrong entityType `listing_gallery`) | eager | media | broken | no | `OwnerCommerceManager.tsx:3821` |
| U4 | P0 | Shop product thumbnail | eager | media | broken | no | `OwnerCommerceManager.tsx:4226` |
| U5 | P0 | Booking resource / room cover | eager | media | broken | no | `OwnerBookingManager.tsx:2673` |
| U6 | P0 | Vehicle cover (storagePath discarded) | eager | media | impossible | no | `VehicleFleetCalendarManager.tsx:1478` |
| U7 | P0 | Vehicle gallery + 360° | eager via uploadImage | media | none (untracked) | no | `VehicleFleetCalendarManager.tsx:529` |
| U8 | P0 | Official PrintSwift cover/logo | eager | media | none | no (non-UUID ids) | `OfficialPrintSwiftManager.tsx:1064` |
| U9 | P0 | Banner image | eager via uploadImage | media | broken ×2 | n/a | `BannersOffersTab.tsx:916` |
| U10 | P0 | Brand raster logos (Master Control) | eager via uploadImage | media | none | n/a | `BrandOfficeLegalTab.tsx:117` |
| U11 | P0 | Brand logos (Super-Admin console) | eager via uploadImage | media | none | n/a | `PlatformSettingsConsole.tsx:475` |
| U12 | P0 | Marketplace thumbnail (30 d TTL) | eager | media | none | no | `MarketplaceCatalogueManager.tsx:548` |
| U13 | P1 | Bulletin images (30 d TTL) | eager | media | none | no | `BulletinComposerModal.tsx:960` |
| U14 | P1 | Customer print PDF; creates a server draft order and the signed URL lasts **3600 s** (AGENTS caps it at 60–300 s) | eager | print-documents (private) | local only | 24 h draft sweep | `PrintOrderClient.tsx:615`, `app/api/print-orders/upload/route.ts:162,204,276` |
| U15 | P1 | PickNDrop console POD (failed OTP leaves the file) | on verify | delivery-pods | none on failure | n/a | `PickNDropConsole.tsx:517` (orphaned file, see D1) |
| U16 | P1 | KYC docs (48 h `pending_attach`) | on submit ✅ | kyc-documents | none on failure | only at review | `PartnerOnboardingClient.tsx:774` |
| U17 | P2 | Listing logo/cover/gallery (**pattern to copy**) | deferred ✅ | media | no rollback | at review | `ListingEditorModal.tsx:1959` |
| U18 | P2 | Driver POD (**reference implementation**) | on verify ✅ | delivery-pods | rollback ✅ | n/a | `DriverOtpPodModal.tsx:182` |
| U19 | P2 | UPI receipt | on submit ✅ | payment-proofs | no rollback | 90 d TTL | `UniversalPaymentModal.tsx:813` |
| U20 | P2 | PnD UPI receipt | on submit ✅ | payment-proofs | no rollback | — | `lib/payments/submit-pnd-utr.ts:86` |
| U21 | P2 | AvatarCropUploader (unused) | eager | media | — | — | `components/auth/AvatarCropUploader.tsx:310` |
| U22/U23 | P2 | SVG pickers / CSV import (no storage) | — | none | — | — | n/a |

### 4.3 `useStagedMedia` plan

Implementation goes in `hooks/use-staged-media.ts`, with a presentational `<StagedImageField />` that replaces QuickImageUploadField's internals.

```ts
type StagedItem = { key: string; file?: File; previewUrl: string; remote?: { url: string; storagePath: string };
                    status: 'local' | 'uploading' | 'uploaded' | 'error'; markedForDeletion?: boolean };
useStagedMedia({ preset: 'product'|'dish'|'cover'|'logo'|'gallery'|'avatar'|'bulletin',
                 entityType, retentionClass?: 'temp_draft', max?: number, initial?: string[] })
→ { items, add(files), remove(key), reorder(from,to), isDirty,
    commit({ entityId }): Promise<{ urls: string[]; storagePaths: string[] }>,   // compress → /api/media/upload → returns paths
    bind({ entityId, entityType }): Promise<void>,                               // NEW POST /api/media/bind → bind_media_assets()
    rollback(): Promise<void>,                                                   // discard-temp with { storagePaths }
    reset(): void }                                                              // revoke object URLs, no network
```

**Lifecycle:**
1. Picking a file only compresses it and creates an object URL.
2. Submit runs `commit()`, then the DB write, then `bind()`.
3. On a DB error, call `rollback()`.
4. FormModal `onClose` and component unmount call `reset()`. Nothing was uploaded, so nothing needs discarding.
5. Replaced remote items are marked for deletion and sent to discard-temp only after a successful save.

**Sequenced work list:**
1. Fix the X1 key, and make the route accept both `paths` and `storagePaths`. This is a one-line hotfix.
2. Add `/api/media/bind`, which checks ownership and calls `bind_media_assets`.
3. Run a **one-off backfill** that promotes `media_assets` rows whose `public_url` is referenced by `marketplace_products`, `restaurant_menu_items`, `listing_booking_resources`, `vehicle_listings`, `bulletins` or `platform_settings`.
   - **Do this before the next 02:45 cron, or pause the cron.**
4. Build the hook and field, then migrate U2–U13 (U3 with entityType `menu_item_image`, U5 with `resource_photo`).
5. Retire `uploadImage` (X3) behind `/api/media/upload`, adding a `logo` preset.
6. Avatar (U1): stage, and upload on Save.
7. Print (U14): add a server-side delete on local Remove, and lower the signed URL to 300 s.
8. Add rollback-on-failure to U15/U16/U17/U19/U20. KYC uploads should use `pending_verification`.
9. Add a Playwright regression: pick a file, cancel, and assert 0 new `media_assets` rows.

---

## 5. v38c — Homepage Compaction, Bugs, Copy, Schema, Notifications

### 5.1 Homepage and duplicate UI (estimated savings at 375 px)

| ID | Sev | Section → Action | Est. px | Anchor |
|---|---|---|---|---|
| V38C-01 | P0 | HubVerticalSpotlights: 12 stacked cards → snap carousel or tabbed "Discover" | 3,000 | `components/home/LandingLaunchpadSections.tsx:1400` |
| V38C-02 | P0 | Four-pillar bento → delete | 1,000 | `components/home/LandingClient.tsx:1334` |
| V38C-05 | P1 | 4–5 business/pricing CTAs → one collapsible block | 1,300 | `LandingClient.tsx:2562` |
| V38C-04 | P1 | PnD fares + Scheduled Vehicles → one "Rides & Delivery" tab set | 900 | `LandingClient.tsx:1810` |
| V38C-06 | P1 | Trust band + Accessibility strip → one accordion | 750 | `LandingClient.tsx:2490` |
| V38C-03 | P1 | Featured Places + spotlights repeat listings; `paid_until` missing → merge and dedupe | 400 | `app/page.tsx:1014` |
| V38C-07 | P1 | Hero pills + KPI tiles repeat the launcher → delete pills, one chip row | 220 | `LandingClient.tsx:1212` |
| V38C-14 | P1 | Listing detail has 3 PnD CTAs pointing in opposite directions → keep the hero CTA only | 260 | `app/listing/[id]/page.tsx:1762` |
| V38C-18 | P1 | /settings and ThemeSettingsModal duplicate about 7 groups | — | `app/settings/page.tsx:1001` |
| V38C-08…24 | P2 | Launcher sub-blocks, footer, print shops, bulletins and vehicles grids, drawer duplicates, 3 nav lists (dead `navItems` prop), listing Directions duplicate, cross-link placeholders, double bottom padding, settings header card, OwnerBulletinsPanel in two tabs, ~200 px workspace chrome, unused HeroAutosuggestSearch (~440 lines), all-client homepage (4,807 lines, ~90 `motion.*`), legacy LocationPickerModal plus 10,509-line DiscoveryWorkspace | ~3,000 | see sweep IDs |

**Target:** about 7,000 px on mobile, roughly −45%.

### 5.2 Data bugs (slug, category, count)

| ID | Sev | Bug | Repro | Fix anchor |
|---|---|---|---|---|
| v38c-1 | P1 | **New Lamka slug split**: `new-lamka` (r1b) and `new_lamka` (v30c) rows both exist, and `/explore` filters with an empty localities list | Open `/explore?locality=new-lamka` and then `?locality=new_lamka`: the two show different and under-filtered results | `components/discovery/DiscoveryWorkspace.tsx:4929,5095`; migration to merge the rows |
| v38c-2 | P1 | **Lamka Express (bus) shown as "Turf / Hall" under "Book Turfs, Halls & Stays" / Sports**, because the homepage ignores `booking_mode` | Homepage venues section | `app/page.tsx:1014-1112`, `LandingLaunchpadSections.tsx:1576` |
| v38c-3 | P1 | **Bible Hill "FOR rent ₹0"**: the code reads `transaction_type`, but the trigger writes `deal_type`; a zero price is not guarded | Homepage "Featured Verified Properties" | `app/page.tsx:1128` |
| v38c-4 | P1 | **Nav "Bulletin 1" vs hero "Active Bulletins 0"**: the composer never sets `hub_id`/`target_hub_ids`/`is_global`, and the badge and KPI use different predicates | Header badge vs hero KPI on `/` | `components/bulletin/BulletinComposerModal.tsx:1038` |
| v38c-9 | P1 | `/explore` For Rent / Sale / Lease chips always return no results (same key bug as v38c-3) | `/explore?vertical=real_estate&attr=for_rent` | `lib/verticals/filter-catalog.ts:324` |
| v38c-5/6/7/8/10/11 | P2 | Dishes query limited before the hub filter; "Verified Places" KPI doesn't check verification; footer can show duplicate New Lamka chips; venue unit always `/hr`; `24x7_piped` vs CHECK `24x7`; share label always `/mo` | — | `app/page.tsx`, `lib/utils/share.ts:271` |

### 5.3 Copy table: jargon to plain language (P1 unless noted)

| ID | Surface | Current | Proposed |
|---|---|---|---|
| J1 | Homepage trust band (`LandingClient.tsx:2516`) | Asymmetric OTP Handovers / Mediator-Verified UPI Escrow / 48-Hour Private POD Audit | Secret handover codes / We hold your payment until delivery / Delivery photos deleted after 2 days |
| J2 | Visitor guide (`lib/guides/role-guides.ts:207`) | Asymmetric Zero-Trust OTPs; Google OAuth PKCE; (print-documents) (delivery-pods) | Your handover codes are private; Sign in with Google or email; Files deleted 2 days after pickup |
| J3/J3b | PnD order tracker (`OrderTrackerModal.tsx:750,1114`) | Asymmetric Handover OTPs · View POD · Refresh Signed Photo · escrow is frozen | Your handover codes · View delivery photo · Reload photo · Your payment is on hold while we review |
| J4 | Payment labels (`UniversalPaymentModal.tsx:41`) | Shop Order Escrow / DD oodle Escrow / Proceed to UPI Escrow | Shop order payment / DD oodle / Pay ₹X by UPI |
| J5 | UTR (`UniversalPaymentModal.tsx:1313`) | Enter **12-Digit** UTR (the validator accepts 8–32 characters) | Paste your UPI transaction ID (UTR), with a "Where do I find this?" hint |
| J6 | /settings (`app/settings/page.tsx:980`) | Root rem: 16px · Realtime Bell · SLA · non-PII | Text size: Medium · Notifications · Safety alerts always on |
| J7 | Homepage (`LandingClient.tsx:2877`) | Adjustable root UI scaling | Make text bigger or smaller |
| J8 | Assistant (`AssistantWidget.tsx:200`) | <=250KB WebP POD · paid_until · raw URLs | The driver takes a delivery photo (deleted after 2 days) |
| J9 | Search (`UniversalAppSearch.tsx:573`) | Vertical / Hub badges | Service / Bookings |
| J10 | Map legend (`FloatingMapToolbar.tsx:1594`) | Real Estate (Price Pill) | Property (price shown on pin) |
| J11 | Locality pickers (`SuggestLocalityModal.tsx:321`) | Main Area (L1) / Sub-Locality (L2) | Town area / veng or colony inside it |
| J12 | Owner/staff (`OwnerStaffWorkspace.tsx:1172`) | Permission denied by Row-Level Security (RLS) | Only the listing owner can do this |
| J16 | `messages/en.json:7`, `paite.json:7` | PrintSwift Local | DD oodle |
| J17 | /explore error (`DiscoveryWorkspace.tsx:2010`) | raw `err.message` / "…from Supabase." | We couldn't load places right now. Please try again. |
| L1 | Shop naming (`Header.tsx:197` + 7 others) | Shop & Food / Marketplace & Food / Marketplace / Local Marketplace / Shops … | One name, defined in `lib/routes.ts` |
| P1–P4 | Plurals | Apply filters (1 results) · 1 sheets · 1 pages · Document 1 (1 pages) · 1 seats left | Add a shared `pluralize()` helper |
| P2-tier | J13/J14/J15/L2/P5/P6 | Escrow on print cards; Superadmin/Pay-Per/entitlement; RLS/RPC names on admin and driver screens; inconsistent category names; 1 items/1 days | Plain-language rewrite |

### 5.4 Schema fields saved but never shown

| ID | Sev | Field | Public surface missing | Anchor |
|---|---|---|---|---|
| MSF-01 | P1 | `restaurant_menu_items.image_url` | Public menu has no dish photos | `components/verticals/restaurants/RestaurantMenuClient.tsx:766` |
| MSF-02 | P1 | `marketplace_products.thumbnail_url`, `image_urls` | `/listing/[id]` storefront | `app/listing/[id]/page.tsx:626` |
| MSF-03 | P1 | `listings.whatsapp` | Hero uses `contact_phone` for WhatsApp | `app/listing/[id]/page.tsx:1146,1209` |
| MSF-04 | P1 | `public_profiles.bio`, `username` | `/user/[id]` shows a **fake phone (+91 98620 11223) and email** | `app/user/[id]/page.tsx:61,140-149` |
| MSF-06 | P1 | `peak_end_hour` | Client pricing ignores it (SQL doesn't), so quotes differ | `lib/bookings/pricing-engine.ts:89` |
| MSF-07 | P1 | Driver vehicle editor: photos, reg no, seats, features, hubs, WhatsApp | Driver hat form | `components/workspaces/driver/DriverVehiclesAndCharters.tsx:299` |
| MSF-21 | P1 | `listings.phone` is a stale one-time copy of `contact_phone` but is read first | marketplace, POS, bus tab, real-estate reveal | `supabase/migrations/20261119_phase58_marketplace.sql:8` |
| MSF-05/08–20/22 | P2 | Bulletin venue pin, `available_seats`, `house_rules`, `area_value/unit`, bus driver_phone **exposed to anon via `select *`** (MSF-11), service_details, pickup_instructions, FSSAI no., bulk-discount tiers, spice/portion, variant note, logo/tagline, website, turf surface/floodlights, `operator_whatsapp/reg_no` | various | see sweep |

### 5.5 Notifications, activity, sidebar, settings

| ID | Sev | Issue | Anchor |
|---|---|---|---|
| L-01 | **P0** | Status-change notifications never reach customers (§3) | trigger `trg_fn_v22a_orders_and_bookings` |
| L-02 | **P0** | `activity_logs` never written (§3) | `_log_user_activity_v22a` |
| L-06 | P1 | Staff desk and turf host desk not live; owner/staff badge does not update after a new alert; no toast | `useLiveNavBadges`, desk subscriptions |
| L-07 | P1 | Operator alerts link to the generic `/workspace?hat=owner`, not the order; the customer booking alert goes to `/activity?tab=vehicles`, labelled "Bookings" | `_notify_listing_operators_v22a` |
| N1 | P1 | Titles show raw status ("Pick N Drop Delivered Pending Confirm") | `supabase/migrations/20261208_pass_v37d_part2_…sql:203` |
| N2 | P1 | `/activity` reads `?tab` only on mount, so bell links do nothing when already on the page | `components/discovery/ActivityPanel.tsx:557` |
| S1 | P1 | Two separate theme preset systems (`minimal_neutral…` vs `neutral/ocean/forest/slate/clay`) | `components/shared/ThemeSettingsModal.tsx:348` |
| R1 | P1 | OG image `/icons/icon-512x512.png` is missing (referenced by 13 metadata files) | `app/layout.tsx:55` |
| N3–N9, S2, R2 | P2 | `/profile?tab=payments` and `/messages?enquiry=` params ignored; bell vs drawer count drift; double mark-read; 3 realtime subscriptions to `notifications`; stale "Actionable Alerts" copy; 34–36 px drawer controls; raw UUIDs in ActivityFeed; un-confirmed 32 px Reset; orphaned SuperAdminPanel | see sweep |

---

## 6. v38d — Role Guide Map & `lib/guides/registry.ts`

### 6.1 Coverage matrix

| Role | /guides | Help drawer | Chatbot | Main gap |
|---|---|---|---|---|
| Visitor / customer | ✅ | ❌ (no public entry) | ✅, but contradicts guides | CONTRA-01, ADD-01 broken `/marketplace?tab=print` |
| Owner (shop) | ✅ (wrong 4-step editor) | ✅ | ✅ | CONTRA-02 |
| Café / restaurant | partial | generic owner | ❌ operator content | MATRIX-03 |
| Print shop | partial | generic | customer only | MATRIX-04 |
| Staff | ✅ | ✅ | ✅ | **POS: nothing anywhere** (GAP-01, P1) |
| Driver / bus operator | ✅ (no bus) | ✅ | no bus content | **GAP-03 (P1): no boarding OTP or turf check-in help** |
| Mediator | ✅ | ✅ | contradiction | seed FAQ says super-admin verifies UTRs |
| Hub manager | ✅ | ✅ | wrong route prompt | CONTRA-03 |
| Advertiser | ✅ | ✅ | ✅ | hardcoded ₹79/7 d |
| Super admin | ✅ | 3 triggers on /admin | owner topic first | DISC-03 |
| Turf / venue / stay host | mentions only | generic owner | ❌ | MATRIX-11 |
| Sub-admins (6 roles) | visitor fallback | super_admin via header, visitor via sidebar | visitor | GAP-04, DISC-03 |
| Real-estate agent | maps to staff | generic | customer only | GAP-02 |

### 6.2 P1 guide findings

| ID | Issue | Anchor |
|---|---|---|
| INV-01 | 4 help sources (`role-guides.ts`, `DETERMINISTIC_FAQ_TOPICS`, route prompts, `helpbot_faqs`) plus a separate `tutorial-registry.ts` | `lib/guides/role-guides.ts:81` |
| CONTRA-01 | Seed FAQ: escrow released to the driver and UTR checked by the super-admin; guides: the mediator does both | `supabase/migrations/20261119_phase64a_…sql:305,315` |
| CONTRA-02 | Guide describes a "4-step" editor and "+ Create New Listing"; the code has 3 steps and "+ New Listing" | `role-guides.ts:314` |
| CONTRA-03 | Chatbot's first chip is the owner "create listing" topic on every workspace and admin page | `AssistantWidget.tsx:305` |
| DISC-02 | **Typed questions always `window.open` WhatsApp with name, phone or email prefilled in the URL**, even when an FAQ matched | `AssistantWidget.tsx:1094` |
| DISC-03 | Admins and sub-admins get different guides from the header and the sidebar | `WorkspaceRouteHeaderBar.tsx:158` |
| GAP-01 | No POS help on any surface | `PosWorkspaceRouteClient.tsx:70` |
| GAP-03 | Bus boarding OTP, turf check-in and tickets/passes not covered | `role-guides.ts:573` |

The P2 items (DISC-01/04/05/06, DUP-01..04, GAP-02/04/05/06, UX-01, DOC-01, ADD-01..03, MATRIX-*) are listed in the sweep.

### 6.3 Registry architecture

```ts
// lib/guides/registry.ts
export type GuideRole = (typeof CANONICAL_HATS)[number];            // derived from one const in lib/auth/hats.ts (incl. mediator, sub-admins)
export type GuideSurface = 'guides' | 'drawer' | 'chatbot' | 'tour';
export interface GuideEntry {
  id: string;                         // stable, e.g. 'owner.listing.create'
  roles: GuideRole[];  surfaces: GuideSurface[];
  verticals?: ('shop'|'restaurant'|'print'|'pos'|'turf_venue'|'stay'|'bus_vehicle'|'real_estate'|'pnd')[];
  routes?: string[];                  // ranking hints: '/workspace/pos', '/explore?mode=pick_n_drop'
  kind: 'workflow' | 'faq' | 'checklist' | 'tour_step';
  title: string; body: string; steps?: string[];
  deepLink?: { href: string; params?: Record<string,string> }; // typed → test checks app/**/page.tsx + param contract
  priority?: number; since?: string; i18nKey?: string;
}
export const GUIDE_ENTRIES: GuideEntry[];
export function selectEntries(ctx: { allowedRoles: GuideRole[]; activeHat?: GuideRole; pathname: string;
                                     search: URLSearchParams; surface: GuideSurface }): GuideEntry[];
// lib/guides/useGuideRoleContext.ts — single hook/provider:
//   get_user_operational_hats + verified isSuperAdmin → allowedRoles, activeHat (from pathname/?hat=)
```

**Migration path:**
1. Move `role-guides.ts` content into `GUIDE_ENTRIES` and fix the CONTRA items while doing so.
2. Point `/guides`, `WorkspaceHelpDrawer` (one trigger per workspace, which removes DISC-06) and `AssistantWidget` at `selectEntries`. This also deletes `DETERMINISTIC_FAQ_TOPICS` and the hardcoded route prompts.
3. Use `helpbot_faqs` only as overrides keyed by `registry_id`, with `roles[]`, `surfaces[]` and `hub_id` columns. Keep one admin editor.
4. Have `tutorial-registry.ts` steps reference entry ids.
5. Change the chatbot to answer in the app first, with WhatsApp as an explicit button and no PII in the prefill.
6. Add entries for POS, bus, turf host, café operator, print operator, real-estate agent and sub-admins.
7. Add a vitest/node:test check that every `deepLink` resolves.

---

## 7. Quick Wins & Repo Hygiene

| ID | Sev | Action |
|---|---|---|
| H2 | P1 | `git rm --cached tsconfig.tsbuildinfo` and add `*.tsbuildinfo` to `.gitignore` |
| H3 | P1 | `git rm bun.lock` (npm is canonical) |
| H6 | P1 | ESLint ignores: add `.claude/**`, `test-results/**`, `coverage/**` (today it lints the worktree copies) |
| D1 | P1 | Delete about 9,000 lines of orphaned code, including `PickNDropConsole.tsx` and `UnifiedPaymentsQueue.tsx`, which write escrow tables directly from the browser |
| H1 | P2 | `git rm qa-*.png` at the root (6 files, about 2.6 MB) and add a gitignore entry |
| H4/H5/H8 | P2 | Remove the root `favicon.ico`, `metadata.json`, `firebase-applet-config.json`, `tailwind.config.ts`, `.eslintrc.json`, `@google/genai` and `firebase-tools`; rename the package from `ai-studio-applet` |
| H7 | P2 | `.gitignore`: add `next-env.d.ts`, `.vercel`, `/out`, `playwright-report/`. `next-env.d.ts` flips between `.next-dev` and `.next` on every build (it is dirty right now) |
| D2 | P2 | Migrate the 9 `ConfirmActionModal` consumers to `ConfirmDialog` |
| T1 | P2 | Add `"test"` to package.json to run the ~1,500 lines of `node:test` tests (`lib/rules.test.ts` and others) |
| X1-hotfix | P0 | One line in `QuickImageUploadField.tsx:85`: send `{ storagePaths }` (do this together with v38b) |

---

## 8. Live DB / Runtime Findings (with repros)

| ID | Sev | Finding | Repro / evidence |
|---|---|---|---|
| L-01 | **P0** | Customer status notifications are never emitted | §3. M1: `DDS-2612-9090` packing→ready gave 0 alerts. M2: `DDF-2612-4705` accepted→preparing gave 0 |
| L-02 | **P0** | `activity_logs` is always empty | `select count(*) from public.activity_logs` returns 0; the probe raised 42804 |
| L-03 | P1 | `POST /api/commerce/shop-orders/[id]/owner-action` returns the full row including **`pickup_otp_hash`**, an unsalted SHA-256 of a short numeric OTP, to staff and owners. That allows an offline brute-force in under 1 s, which bypasses the zero-trust OTP design | Staff calls the pack action; the response JSON contains `order.pickup_otp_hash` (captured in sim-results-run2 `handoffs.M1.packApi.body`). **Fix:** use an explicit select list; salt and pepper the hash, or move it to a secrets table |
| L-04 | P1 | Print upload runs on file select: it creates a draft `print_orders` row, stores the file in `print-documents` and writes `print_order_files` before submit, and issues a 3600 s signed URL | M2 step 3. `app/api/print-orders/upload/route.ts:162,204,276` |
| L-05 | P1 | Concurrency collapse. About 6 concurrent sessions led to 8 `statement timeout`s, then about 367 `25P02 current transaction is aborted` errors across PostgREST for about 1 min (10:07 UTC). 4 concurrent logins took more than 90 s | pg_stat_statements: realtime WAL polling (505k calls, max 9.2 s), `get_my_actionable_badges` (2,876 calls, max 5.5 s), schema-cache introspection (546 calls, mean 1.1 s); `max_connections=60`. **Fix:** cut the 3 notification subscriptions to 1 (N6), debounce or cache badge RPCs, and review the pool size and the realtime publication table list |
| L-06 | P1 | Desks and badges are not live | M1 staff `live=false`, badge 51→51; owner badge 52→52; no toast. M3 turf host `live=false` |
| L-07 | P1 | Operator alert `action_url` is generic; the customer booking tab is mislabelled | `"/workspace?hat=owner"`; `/activity?tab=vehicles` is labelled "Bookings" |
| L-08 | P1 | **`enquiries` select uses the missing column `sender_contact`, causing a 400 on every owner/staff/customer page that loads enquiries.** The live columns are `sender_phone` and `sender_email` | Network log: `400 GET /rest/v1/enquiries?select=…sender_contact…` on `/workspace/owner?tab=shop_kitchen`, `/workspace/staff`, `/workspace/owner?tab=bookings`. Referencing files: `OwnerStaffWorkspace.tsx`, `OwnerEnquiriesAndReviewsPanel.tsx`, `ActivityPanel.tsx`, `EnquiryForm.tsx`, `app/messages/page.tsx`. The trigger in `00011_notifications_activity.sql:89` also references `NEW.sender_contact` |
| L-09 | P2 | `public.translations` does not exist live (migration `00012_i18n_translations.sql` not applied or dropped), so `/settings` gets a 404 | `select to_regclass('public.translations')` returns NULL. `lib/supabase/translations.ts:211` |
| L-10 | P2 | React #418 hydration mismatch on `/workspace/owner?tab=shop_kitchen` (likely `inferRoleGuideFromShell` reading `window` during render, ADD-03) | pageErrors in run 2 |
| L-11 | P2 | Bus operator bookings desk renders empty for Lamka Express | M3 `busDeskText=""` |
| L-12 | P2 | `?tab=shop_kitchen` tab is not reachable by its visible label (no stable testid) | M1 `ownerTabClicked=false` |
| L-13 | P2 | Super-admin tabs for Moderation, Alerts, Settings, Audit and Payment were not found by label (needs a manual IA check) | ADMIN `tabVisits` |

---

## 9. Teardown Verification

The sim snapshots row counts before and after each run for these tables:
- `notifications` (8 personas)
- `activity_logs`
- `shop_orders`, `restaurant_orders`, `print_orders`
- `resource_bookings`
- `payment_intents`
- `vertical_order_customer_otps`
- total `print_order_files`
- SKU-RICE-01 stock

**Run 2 teardown actions:**
- removed 1 `print-documents` object
- deleted rows: `print_order_events` 2, `print_order_files` 1, `vertical_order_customer_otps` 3, `shop_orders` 1, `restaurant_orders` 1, `print_orders` 2
- deleted 5 operator notifications
- restored stock to 20/20

The result was `teardownVerified: true` with `teardownDiffs: []`. The M3 rerun also gave `teardownVerified: true`.

**Run 1 leftover:** one owner notification ("New Shop Order (DDS-2612-8504)") was left behind and deleted manually. The script now retries reads.

**Independent post-run SQL check (2026-12-03):**
- 0 sim residue in notifications, activity_logs, shop, restaurant and print orders, print_order_files, resource_bookings, payment_intents, vertical_order_customer_otps and `print-documents` objects
- 0 draft `print_orders` created in the last 24 h
- SKU-RICE-01 stock at 20/20

**Server:** the background `next start` was stopped, and port 3000 is free.

---

## 10. Greenlight Recommendation

1. **Hotfix now:** X1 discard key, plus pausing or guarding `purge-media`. **Also run the MEDIA-X2 backfill before the next 02:45 UTC cron**, because saved images are being deleted every day.
2. **SQL pass:** L-01, L-02, L-08 (`sender_contact`), and L-03 (strip `pickup_otp_hash` from API responses).
3. **v38b:** `useStagedMedia` and migration of all uploaders (§4).
4. **v38c:** homepage compaction, data bugs, copy, schema fields, notifications (§5).
5. **v38d:** guides registry (§6).
