# Pass v37b — Dead-Code Cleanup & Live Lamka Superadmin Platform Setup Report

**Date:** 2026-12-06  
**Environment:** Next.js `15.4.9` (App Router) + Supabase PostgreSQL (`lkbuhtotufjxakmplbuy`) + Headless Chromium (Playwright + `/browser`)  
**Superadmin Operator:** `thangboiahi@gmail.com` (`is_super_admin = true`, authenticated via real `@supabase/ssr` cookies)  
**Primary Hub Configured:** **Churachandpur (`Lamka`, slug `churachandpur`, ID `beee2391-297b-4ba6-8927-f216c4852055`)**

---

## 1. Dead-Code Removal & Build / Guardrail Verification

### 1.1 Zero-Importer Files Removed (`17` Total)
Verified zero static or dynamic importers across `app/`, `components/`, `lib/`, and `hooks/` via `git grep`, then deleted cleanly:

- **13 Orphaned Components / Hooks:**
  1. `components/listings/CategoryDetailView.tsx`
  2. `components/real-estate/PropertyBoundaryMap.tsx`
  3. `components/vehicles/VehiclesDirectoryClient.tsx`
  4. `components/workspaces/SuperAdminPanel.tsx`
  5. `components/workspaces/PickNDropConsole.tsx`
  6. `components/workspaces/UnifiedPaymentsQueue.tsx`
  7. `components/workspaces/superadmin/HubLocalitiesAdminManager.tsx`
  8. `components/auth/AvatarCropUploader.tsx`
  9. `components/verticals/SummaryMediaStrip.tsx`
  10. `components/workspaces/ArchiveBusinessModal.tsx`
  11. `components/map/MapWorkspace.tsx`
  12. `components/ui/ClientOnly.tsx`
  13. `hooks/use-mobile.ts`
- **4 Dead Legacy OTP Auth API Routes:**
  14. `app/api/auth/send-otp/route.ts`
  15. `app/api/auth/verify-otp/route.ts`
  16. `app/api/auth/complete-signup/route.ts`
  17. `app/api/auth/reset-password/route.ts`
- **Preserved Routes:** `app/listing/[id]/book/page.tsx` (`/listing/[id]/book`) and `app/messages/page.tsx` (`/messages`) remain intact.

### 1.2 Verification & Guardrail Scans
| Check | Scope | Result |
| :--- | :--- | :--- |
| TypeScript (`npx tsc --noEmit`) | Entire repo (post-edits) | **PASS** (`0` errors) |
| ESLint (`npx eslint ...`) | All 12 modified `.ts`/`.tsx` files | **PASS** (`0` errors, `0` warnings) |
| Production Build (`npm run build`) | Next.js `15.5.29` full app (`45/45` static pages) | **PASS** (`0` errors) |
| Native `<select>` scan | `app/`, `components/`, `lib/`, `hooks/` | **PASS** (`0` occurrences) |
| Native `date` / `datetime-local` scan | `app/`, `components/`, `lib/`, `hooks/` | **PASS** (`0` occurrences) |
| `'motion/react'` import scan | `app/`, `components/`, `lib/`, `hooks/` | **PASS** (`0` occurrences — `framer-motion` only) |
| Native browser popup scan | `window.alert/confirm/prompt` | **PASS** (`0` occurrences — `ToastProvider` & `<ConfirmDialog />` only) |

---

## 2. Live Lamka Superadmin Configuration Inventory

All Step 2 data mutations were performed through the live `/admin` React forms, `<FormModal />` dialogs, `<CustomSelectModal />` / `<CustomMultiSelect />` pickers, `<IconPicker />`, and `<ConfirmDialog />` confirmations, then independently verified via read-only PostgreSQL SQL against `lkbuhtotufjxakmplbuy`:

### 2.1 Tab 2 — `Hubs & Logistics`
- **Active Hub:** `Lamka` (`slug: churachandpur`).
- **L1 Areas (`9` active):** `Central Lamka` (`central_lamka`), `New Lamka` (`new_lamka`), `Tuibong` (`tuibong`), `Rengkai` (`rengkai`), `Hiangtam Lamka` (`hiangtam_lamka` — promoted from L2 to L1 via Locality Edit modal), `Zenhang Lamka` (`zenhang-lamka`), `Bungmual` (`bungmual`), `Pearsonmun` (`pearsonmun`), `Lamka Bazar` (`lamka-bazar`).
- **L2 Sub-Localities (`15` active):**
  - Under `New Lamka`: `Dorcas Veng`, `Elim Veng`, `Hebron Veng`, `College Veng`, `Vengnuam`, `Khominthang` *(created live via `+ Sub-Locality` modal with preserved underscore slug)*.
  - Under `Tuibong`: `Zion Veng`, `Bethel Veng`, `Tuibong Bazar`, `Kanaan Veng`.
  - Under `Rengkai`: `Bible Hill`, `Muolvaiphei`, `Mission Veng`.
  - Under `Central Lamka`: `Chiengkonpang`, `Mission Road`.
- **Merged / Deactivated Legacy Duplicates (`2`):** `new-lamka`, `hiangtam-lamka` (`is_active = false`, `status = 'merged'`).
- **Vehicle Classes & Modes:** Verified `5` vehicle class cards and `6` global mode cards with **`0` numeric pricing inputs** on `Vehicle Classes & Modes`; saved `5` `hub_vehicle_rates` cards (`Parcel`, `Passenger`, `Gas`) for Lamka under `Hub Fleet Rates & Availability`.

### 2.2 Tab 3 — `Taxonomy & Fields`
- **Category Tree (`54` active categories total):** `11` L1 System Roots, `26` L2 Categories, `17` L3 Sub-Categories.
- Verified `Fleet & Vehicle Rentals` under `Fleet & Vehicles` vertical scope, and configured L2 **`Inter-City Bus & Transport`** (`slug: inter-city-bus-transport`) under `Sports & Venue Bookings` (`root_key = booking_venue`, `entity_type = listing`) with Hybrid `<IconPicker />` (`bus`) so Inter-City Bus listings unlock `OwnerBookingManager` → `Bus Routes & Schedules` in `v37c`.
- **Dynamic Field Definitions (`6` created via UI modal):**
  1. `Patta Type` (`real_estate`, `select`, `filterable = true`)
  2. `Approach Road Width (ft)` (`real_estate`, `number`, `filterable = false`)
  3. `Binding Options` (`print_digital`, `multiselect`, `filterable = true`)
  4. `Pitch Surface` (`sports_turfs_arenas`, `select`, `filterable = true`)
  5. `Floodlights` (`sports_turfs_arenas`, `boolean`, `filterable = true`)
  6. `Coach Comfort` (`inter-city-bus-transport`, `select`, `filterable = true`)

### 2.3 Tab 4 — `Monetization & Billing`
- **Subscription Plans (`10` active plans aligned via `PlanEditorModal`):**
  - **Featured on Homepage (`is_featured = true`, `3`):** `default-free-tier` (`₹0`), `catalogue_pro_monthly` (`₹499`), `merchant_all_in_one_monthly` (`₹1,499`).
  - **Core Public Comparison (`is_public_comparison = true`, `8`):** the `3` featured plans plus `print_pro_monthly` (`₹499`), `booking_pro_monthly` (`₹599`), `restaurant_pro_monthly` (`₹699`), `agent_pro_monthly` (`₹799`), `stay_pro_monthly` (`₹799`).
  - **Hidden Add-Ons / Boosts (`is_public_comparison = false`, `2`):** `addon_staff_seats_5` (`₹199`), `real_estate_boost_30d` (`₹299`).
  - **Aligned Gates Verified in Postgres:** `can_use_pos = true` across the 6 merchant/print/booking/restaurant/stay/bundle Pro tiers (`false` on Free, Agent Pro, and Add-Ons); `can_use_seat_builder = true` on `booking_pro_monthly` & `merchant_all_in_one_monthly`; `can_accept_bookings = true` on Booking/Restaurant/Agent/Stay/Bundle (`max_bookable_resources`: `10`/`10`/`0`/`15`/`20`).
- **Shop Inventory Defaults:** Verified & saved `default_publish_limit = 10` (`1×` Publish = `10`, `2×` Inventory Vault = `20`).
- **Pay-Per Slabs & Payment Policies (`18` policies total):** Verified `bus_ticket` and `print_order`, plus updated/aligned `resource_booking` (`escrow = true`), `shop_order`, `restaurant_order`, and `pick_n_drop` (`escrow = true`, `allow_listing_override = false`).
- **Promo Codes (`4` active total, `3` new created in `v37b`):**
  1. `LAMKA10`: `10%` off, cap `₹200`, min `₹100`, all 16 modules, `target_scope = 'all'`.
  2. `NEWLAMKA50`: Flat `₹50` off, min `₹100`, all 16 modules, `target_scope = 'localities'` targeting L1 `New Lamka` (`51fdbc54-8fb8-45dd-8033-50440da51278`).
  3. `TURF20`: `20%` off, cap `₹300`, min `₹100`, scoped strictly to `resource_booking` & `bus_ticket`, `target_scope = 'all'`.
  *(Pre-existing `LAMKA50` also active.)*

### 2.4 Tab 1 — `Homepage & Promos`
- **Quick Jump Chips (`9` active):** Added `New Lamka Hub` (`/explore?locality=new_lamka`) and `Dorcas Veng` (`/explore?locality=dorcas_veng`) using schema-synced `routeParamRegistry` selectors.
- **Announcement Strip:** Published `Lamka Launch` strip highlighting `LAMKA10` (`"Lamka Launch: Use code LAMKA10 for 10% off up to ₹200 across Churachandpur!"`, `is_active = true`).
- **Promotional Banner + Community Bulletin Cross-Post:** Configured **`New Lamka Neighbourhood Special — Flat ₹50 Off`** (`id: 421844e7-a5e3-41f4-803c-1adbd551c36a`, `promo_code: NEWLAMKA50`, `target_url: /explore?locality=new_lamka`) with **"Also publish to Community Bulletin"** enabled, creating pinned/published `public.bulletins` card `b6ba020b-f860-43ba-b077-4c5a1bb9919b` (`category = 'advertisement'`, `linked_entity_type = 'banner'`).

### 2.5 Tab 5 — `System & Support`, Responsive `/admin` & Guest Public Verification
- **Brand, Legal & Lamka District Office:** Confirmed `"DD oodle"` branding and `0` legacy `"PrintSwift Local"` strings across Brand Identity, Legal CMS, and HelpBot FAQs; saved Lamka District Office (`Central Lamka, Churachandpur, Manipur 795128`, lat `24.3333`, lng `93.6833`, phone/WhatsApp `+918219134836`).
- **HelpBot FAQs (`8` active):** Created `2` new FAQs via UI modal:
  1. English (`lang:en`, `bookings` -> `/bookings`): POS counter billing & online turf/stay/bus bookings.
  2. Mizo (`lang:lus`, `pick_n_drop` -> `/pick-n-drop`): Lamka Pick N Drop 6-digit OTP escrow & online bookings.
- **Audit Logs (`324` total rows / `66` recent `super_admin` actions):** Verified `Audit & Health` renders cards cleanly across `16` distinct config actions and opens the JSON detail drawer.
- **Responsive `/admin` Spot Checks:** `0px` horizontal overflow (`scrollWidth === innerWidth`) and `0` console, page, or HTTP `>= 400` errors at `1280×800` desktop, `390×844` mobile portrait, and `844×390` mobile landscape.
- **Guest `/browser` Inspection (`/` & `/pricing`, verified via `BROWSER_HOST_FACTS`):**
  - `/` rendered `"DD oodle"` branding, Quick Jump chips (`New Lamka Hub`, `Dorcas Veng`), `LAMKA10` announcement, `NEWLAMKA50` promo banner, and **`0` Admin / Workspace Console triggers** visible to unauthenticated visitors.
  - `/pricing` rendered all **`8` core public plans** cleanly and hid both add-ons (`+5 Staff Seats Add-On`, `Real Estate 30-Day Verified Boost`), with **`0` HTTP `>= 400` errors**.
  - *Note on Homepage Featured Plans (`/`):* SSR anon PostgREST query on `app/page.tsx` returns all `3` featured plans (`default-free-tier`, `catalogue_pro_monthly`, `merchant_all_in_one_monthly`), while Section 6B `[data-testid="landing-featured-plans-strip"]` uses Framer Motion `initial="hidden" whileInView="visible"` (`opacity: 0` until scrolled into view, so at initial scroll position it did not count as visible cards during top-of-page DOM inspection).

---

## 3. Bugs & Friction Points Found & Fixed Live

| # | Surface / File | Issue Found Live | Root Fix Applied |
| :- | :--- | :--- | :--- |
| 1 | `PromoCodesManager.tsx`, `BannersOffersTab.tsx`, `FeaturedPlacementsPanel.tsx` | Missing `target_locality_ids` plumbing (`NEWLAMKA50` L1 locality scoping) & UUID locality badge labels | Wired `target_locality_ids` across drafts, validation, payloads, fallback strips, `<TargetingScopeSelector />`, and `hub_localities` lookup |
| 2 | `HubsAndLocalitiesSubTab.tsx` | Inserting `Khominthang` failed with `hub_localities_source_check` violation (`'admin_seed'`); underscore slugs stripped | Switched insert payload `source` to `'admin'` and added `slugifyLocality()` preserving underscores |
| 3 | `lib/pick-n-drop/fare.ts`, `app/api/media/upload/route.ts` | Modern 41-char `sb_secret_...` key sent as `Authorization: Bearer sb_secret_...` failed Supabase JWT checks | Added `createSupabaseSecretKeyFetch(apiKey)` stripping `Authorization` Bearer and authenticating via `apikey` |
| 4 | `AssistantWidget.tsx` | HTTP `400` on `bulletins?select=id&owner_id=eq.<uuid>` on every `/admin` & app load | Fixed query column `.eq('owner_id', userId)` -> `.eq('author_id', userId)` |
| 5 | `lib/hooks/useLiveNavBadges.ts` | Missing `get_my_actionable_badges()` triggered HTTP `404` on auth load, falling back with `'visitor-guest'` placeholder ID causing `8` HTTP `400` UUID errors | Added `UUID_RE` validation before querying Supabase UUID columns and restored `public.get_my_actionable_badges()` in Migration #81 |
| 6 | `BannersOffersTab.tsx`, `ShareToBulletinModal.tsx`, `BulletinContentRenderer.tsx`, `BulletinComposerModal.tsx` | Checking **"Also publish to Community Bulletin"** returned HTTP `400`: sent invalid `category: 'Offers'` (`bulletins_category_check`) plus nonexistent `content`/`author_name`/`image_url`/`location` columns (and invalid `status: 'pending'` in `ShareToBulletinModal`) | Extracted shared `buildTiptapDocFromPlainText()` to `BulletinContentRenderer.tsx`; updated payloads to `content_json`, `excerpt`, `image_urls`, `locality`, `contact_channels`, `'advertisement'`/`'announcement'`, and `'pending_review'` |
| 7 | `HubWelcomeModal.tsx` | Dismiss button (`32×32`) & Detect GPS button (`36px` tall) violated `44px+` touch target rule | Enlarged to `h-11 w-11 min-h-[44px] min-w-[44px]` and `min-h-[44px] py-2.5` |
| 8 | `20261206_pass_v37b_superadmin_audit_triggers.sql` | Direct Superadmin edits on 10 config tables lacked uniform audit triggers | Installed `log_superadmin_config_audit_v37b()` triggers across all 10 config tables (skipping banner counter increments) |

> **Security Advisory Noted (Not Auto-Altered):** Hosted Supabase security advisor flags `public.spatial_ref_sys` with RLS disabled; this PostGIS system table is owned by `supabase_admin` and must not be altered from app migrations per `AGENTS.md` §3.8.

---

## 4. UX & Workflow Improvement Ideas Spotted During `/admin` Operation

1. **`SubscriptionPlansBuilder` Save Concurrency & Free-Addon Photo Cap:** `handleSavePlan` calls `setModalDraft(null)` before `await loadData()` completes while `isSaving` stays `true`; awaiting `loadData()` (or disabling card Edit buttons while refreshing) avoids rapid sequential modal saves overlapping. Also `plan-max-gallery-photos-input` clamps `onChange` to `min = 1`, preventing an operator from dialing gallery photos down to `0` on non-listing add-ons without database defaults.
2. **Duplicate Announcement Guard in `BannersOffersTab`:** Publishing an announcement strip with an identical `promo_code` / `message` succeeds repeatedly without warning (`LAMKA10` created twice across retries and cleaned via UI/tracked); warning on matching active `(promo_code, message)` would reduce accidental duplicates.
3. **Cross-Scope Search in `CategoryBuilder`:** When searching for categories belonging to `Vehicles` (`Fleet & Vehicle Rentals`) while the `Directory Listings` scope tab is active, a `"Matches in other vertical tabs"` hint or toggle would prevent operators from assuming categories are missing.
4. **Homepage Below-Fold Scroll Visibility (`LandingClient.tsx`):** `[data-testid="landing-featured-plans-strip"]` uses Framer Motion `initial="hidden" whileInView="visible"`; rendering featured plan cards visible immediately (`initial={false}` or higher viewport threshold) improves instant visual/screen-reader/Playwright discoverability before scrolling.

---

## 5. Readiness Status for Pass `v37c` (Multi-Role Signups, Subscriptions & Supply-Side CRUD)

- **Geospatial & Fleet Foundation Ready:** Lamka hub, `9` L1 Areas, `15` L2 Sub-Localities (`New Lamka` → `6` Vengs incl. `Dorcas Veng` & `Khominthang`), merged duplicates, `5` Vehicle Classes, and Lamka fleet rates are live.
- **Vertical Schema & Booking Unlock Ready:** `Inter-City Bus & Transport` is nested under `booking_venue` (unlocking `OwnerBookingManager` → `Bus Routes & Schedules`), and all `6` Dynamic Fields (`Patta Type`, `Approach Road Width (ft)`, `Binding Options`, `Pitch Surface`, `Floodlights`, `Coach Comfort`) are active for listing forms and `/explore` filters.
- **Commerce, POS, Escrow & Promo Gates Ready:** All `10` subscription plans have verified `can_use_pos`, `can_use_seat_builder`, `can_accept_bookings`, `can_post_bulletin`, and resource/media/vault limits; all feature `payment_feature_policies` (`bus_ticket`, `resource_booking`, `shop_order`, `restaurant_order`, `print_order`, `pick_n_drop`) and test promo codes (`LAMKA10`, `NEWLAMKA50` L1-scoped for L2 `Dorcas Veng` roll-up testing, `TURF20`) are active; **ready to execute Pass `v37c`.**
