# DD oodle — System Bible (Canonical Current-State Source of Truth)

> **Status:** Ground-truth architectural, database, security, route, and UX specification as of **Pass v23b** (Batch 6 Final Architectural Sprint — Strict Workspace Route/Bundle Isolation, Clean Mount/Unmount Teardown, Public Bundle Purity, DB Indexes & 62/62 Audit Closure; see **§9–§14**).
> **Repo Verification Scope:** `app/` (**34** page routes incl. `/workspace/{owner,staff,driver,mediator,hub,advertiser}` & `/admin`, **55** API routes incl. `/api/payments/refund`, `/api/contact`, `/auth/callback`), `middleware.ts`, `components/`, `lib/`, `public/`, `vercel.json` (3 purge crons), and `supabase/` (**66** SQL migrations + `seed_demo_content.sql` + `functions/notify-owner`).
> **Companion Docs:** [`AGENTS.md`](../AGENTS.md) (always-on engineering laws) · [`docs/CHANGELOG.md`](CHANGELOG.md) (sprint history + ordered migration manifest) · [`docs/AUDIT_FORMS_AND_ROLES.md`](AUDIT_FORMS_AND_ROLES.md) (verified 62/62 closed P0/P1/P2 audit items).

---

## Table of Contents

1. [Platform Overview, Verticals, ADR Summary & Tech Stack](#1-platform-overview-verticals-adr-summary--tech-stack)
2. [Canonical Database Schema](#2-canonical-database-schema)
3. [RLS Policies & `SECURITY DEFINER` RPC Registry](#3-rls-policies--security-definer-rpc-registry)
4. [3-Level Fixed-Root Category Taxonomy (`v16b`) & User-Suggested Leaves (`v17a`)](#4-3-level-fixed-root-category-taxonomy-v16b--user-suggested-leaves-v17a)
5. [Unified Monetization Engine (`v17b`, `v17c`, `v20a`)](#5-unified-monetization-engine-v17b-v17c-v20a)
6. [Role & Hat Permissions Matrix (All 8 Roles)](#6-role--hat-permissions-matrix-all-8-roles)
7. [Complete App Route Map, Workspace Architecture & Shared UX Primitives](#7-complete-app-route-map-workspace-architecture--shared-ux-primitives)
8. [Offline PWA, Privacy-Safe Telemetry, Env Security & Operations Contract](#8-offline-pwa-privacy-safe-telemetry-env-security--operations-contract)
9. [v21a Security Baseline (Batch 1 P0 Closure)](#9-v21a-security-baseline-batch-1-p0-closure)
10. [v21b Role Solidification & Hub Manager Decoupling (Batch 2 P1 Closure)](#10-v21b-role-solidification--hub-manager-decoupling-batch-2-p1-closure)
11. [v22a Unified Notifications & Activity Engine (Batch 3 P2-01 Closure)](#11-v22a-unified-notifications--activity-engine-batch-3-p2-01-closure)
12. [v22b Public Pages Reflection, Routing, Back-Button & WhatsApp OpenGraph Cards (Batch 4 P2 Closure)](#12-v22b-public-pages-reflection-routing-back-button--whatsapp-opengraph-cards-batch-4-p2-closure)
13. [v23a All-Role Interactive Guides, Contextual Workspace Help (`?`) & Assistant Knowledge Sync (Batch 5 P2-14 Closure)](#13-v23a-all-role-interactive-guides-contextual-workspace-help---assistant-knowledge-sync-batch-5-p2-14-closure)
14. [v23b Strict Workspace Route/Bundle Isolation, Public Bundle Purity, DB Indexes & Dead-Code Cleanup (Batch 6 Final P2 Closure)](#14-v23b-strict-workspace-routebundle-isolation-public-bundle-purity-db-indexes--dead-code-cleanup-batch-6-final-p2-closure)
15. [v24a Production Stabilization Pass](#15-v24a-production-stabilization-pass-admin-unblock-single-superadmin-role-gated-guides-self-clearing-live-badges--google-oauth-account-merge)
16. [v25a–v25c Listing Experience & Auth Cookie Stabilization](#16-v25a-v25c-listing-experience--auth-cookie-stabilization)
17. [v26a–v28b Stabilization, Polish, Fleet-Mode CRUD & Shop Inventory](#17-v26a-critical-functional--db-stabilization-and-v26b-uiux-polish)

---

## 1. Platform Overview, Verticals, ADR Summary & Tech Stack

**DD oodle** (rebranded from *PrintSwift Local* in Phase 72 / commit `e8906f9`) is a multi-hub local super-app built initially for **Churachandpur (Lamka), Manipur** and architected for multi-city hub expansion (e.g., Aizawl, Imphal).

### 1.1 Active Platform Verticals & Domains
1. **8 Polymorphic Listing Verticals (`public.listings.listing_vertical`):**
   - `general` — General local businesses & trades/services
   - `shop_catalogue` — Retail shops & kirana with 0%-commission basket ordering + Pick N Drop link
   - `restaurant_food` — Restaurants, cafés & bakeries with menu variants/add-ons, table reservations & kitchen queue
   - `print_digital` — Digital print, Xerox & CSC centers with server-verified PDF pages, encrypted private `print-documents`, dual-rail escrow & Official PrintSwift first-party governance
   - `real_estate` — Land plots, rentals, sales & PG/hostels with Terra Draw boundary polygons, Manipur Sangam/acre/sq.ft conversion, Patta/road/water trust fields, privacy pin & site visit requests
   - `hotel_stay` — Hotels, homestays & lodges with multi-room booking calendars & Check-In OTP
   - `booking_venue` — Sports turfs, futsal courts & community halls with atomic `FOR UPDATE` slot locking
   - `public_civic` — Emergency helplines, hospitals, schools, govt offices & banks (with offline PWA caching & public correction reports)
2. **Marketplace (`public.marketplace_products`):** Cross-shop local product catalogue synced to parent `listings`.
3. **Community Bulletin (`public.bulletins`):** Local notices, jobs, events (with venue coordinates), YouTube video announcements & ads.
4. **Pick N Drop (`public.delivery_orders`):** Intra-hub parcel, passenger ride & LPG gas logistics across 5 fleet tiers with manual UPI/Razorpay escrow, asymmetric 6-digit OTP vaults & private 48h WebP Proof-of-Delivery (`delivery-pods`).
5. **Scheduled Vehicles & Inter-Hub Charters (`public.vehicle_listings` / `vehicle_bookings`):** Per-seat & full-vehicle scheduled reservations with conflict-free date/seat locking and asymmetric OTP handover.

### 1.2 Backend Architecture Decision Record (Phase 2 Summary)
DD oodle selected **Supabase (PostgreSQL + PostGIS + Storage + RLS)** over Firebase/Firestore because local super-app discovery and real estate plots require native `GEOGRAPHY(Point, 4326)` / `GIST` viewport bounding-box & `ST_DWithin` queries, relational integrity across 8 verticals, atomic `FOR UPDATE` slot/job locking, and declarative row-level security across multi-tenant owners, delegated staff, drivers, hub managers, and admins without client over-fetching or N+1 rule reads. **Note:** No PostgreSQL `CREATE TYPE ... AS ENUM` types are used; all enumerations are `text` columns constrained by `CHECK (...)` clauses.

### 1.3 Verified Tech Stack (`package.json`)
| Layer | Packages & Versions |
| :--- | :--- |
| **Framework & Language** | `next` `^15.4.9` (App Router), `react` `^19.2.1`, `react-dom` `^19.2.1`, `typescript` `5.9.3` |
| **Styling & Motion** | `tailwindcss` `4.1.11`, `@tailwindcss/postcss` `4.1.11`, `@tailwindcss/typography` `^0.5.19`, `clsx`, `tailwind-merge`, `class-variance-authority`, `framer-motion` `^14.14.0`, `motion` `^12.23.24`, `lucide-react` `^0.553.0` |
| **Backend & Auth** | `@supabase/supabase-js` `^2.119.0`, `@supabase/ssr` `^0.12.7` (PKCE OAuth + SSR cookies) |
| **Maps & Geometry** | `@vis.gl/react-google-maps` `^1.10.2`, `@googlemaps/markerclusterer` `^2.6.2`, `terra-draw` `^1.39.0`, `terra-draw-google-maps-adapter` `^1.7.0`, `@turf/turf` `^7.4.0` |
| **Editors, DnD, Charts, i18n, AI & Comms** | `@tiptap/react` + StarterKit `^3.34.0`, `@dnd-kit/core` `^6.3.1` + `@dnd-kit/sortable` `^10.0.0`, `recharts` `^3.11.1`, `next-intl` `^4.15.1`, `@google/genai` `^2.4.0`, `resend` `^6.38.1`, `xlsx` `^0.18.5`, `@hookform/resolvers` `^5.2.1` |
| **Tooling** | `eslint` `9.39.1`, `eslint-config-next` `16.0.8`, `playwright` `^1.65.0`, `firebase-tools` `^15.0.0` |

---

## 2. Canonical Database Schema

> There are **88 active tables** in `public` across **61** migrations (`00001` through `v20b`). `public.driver_profiles` was merged into `public.drivers` and dropped in `v14b:114`. Non-existent phantom names sometimes mentioned in older notes (`marketplace_items`, `pick_n_drop_orders`, `scheduled_vehicles`, `payment_transactions`, `hubs`) do **not** exist.

### 2.1 Critical Table Contracts (Exact Verified Columns)

#### `public.audit_logs` (`00005_sync_frontend_fields.sql:380` + `20261124_pass_v15a_superadmin_foundation.sql:20-95`)
Immutable append-only governance ledger. **Exact 13 live columns:**

| # | Column | Type | Nullability / Default | Notes |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` | — |
| 2 | `timestamp` | `timestamptz` | nullable, `DEFAULT now()` | From `00005` (preserved alongside `created_at`) |
| 3 | `actor_id` | `uuid` | nullable | Migrated `text → uuid` in `v15a:58-84`; no FK |
| 4 | `actor_name` | `text` | nullable | From `00005` |
| 5 | `actor_role` | `text` | nullable | Added/ensured in `00005` & `v15a:33` |
| 6 | `workspace` | `text` | nullable | From `00005` (`'mediator'`, `'driver'`, `'superadmin'`, etc.) |
| 7 | `action` | `text` | `NOT NULL` | Action key |
| 8 | `target_id` | `text` | nullable | Always cast UUIDs to `text` (`::text`) |
| 9 | `target_name` | `text` | nullable | From `00005` |
| 10 | `details` | `text` | nullable | Human-readable summary (never pass raw `jsonb`) |
| 11 | `target_table` | `text` | nullable | Added in `v15a:34` (**never** use `entity_type`/`entity_id`) |
| 12 | `metadata` | `jsonb` | `NOT NULL DEFAULT '{}'::jsonb` | Structured audit JSON payload (`v15a:36`) |
| 13 | `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Backfilled from `"timestamp"` (`v15a:37-56`) |

- **Trigger:** `trg_audit_logs_immutable` (`BEFORE UPDATE OR DELETE`) calls `guard_audit_logs_immutable()`, raising `42501` unconditionally even for `service_role`.
- **Indexes:** `idx_audit_logs_created_at_desc`, `idx_audit_logs_target_table_created`, `idx_audit_logs_action`. *(Note: Missing `hub_id` column and missing `(actor_id, workspace, created_at DESC)` index — see `AUDIT_FORMS_AND_ROLES.md`.)*

#### `public.profiles` (Latest additions in `v20b:15-20`, `v17b:63`, `pass_v6a:130`, `phase66a:315`)
- `id uuid PK → auth.users(id)`, `email text`, `full_name text`, `username text UNIQUE` (case-insensitive index), `role text CHECK IN ('visitor','driver','staff','owner','hub_manager','mediator','admin','super_admin')` (`v21a` adds `mediator`), `phone text`, `whatsapp text`, `bio text`, `avatar_url text`, `social_links jsonb NOT NULL DEFAULT '{}'::jsonb`, `preferred_locality text`, `onboarding_completed_at timestamptz` *(Note: timestamp, NOT boolean `onboarding_completed`)*, `map_settings jsonb`, `default_hub_id uuid → service_hubs`, `home_hub_id uuid → service_hubs`, `default_locality_id uuid → hub_localities`, `referral_code text UNIQUE`, `referred_by_user_id uuid → profiles`, `referral_applied_at timestamptz`, `trial_used_at timestamptz`.
- **Triggers:** `trg_enforce_profile_role_governance` (`00015`/`v14a`, `v21a`: elevates only when the **auth.users** email is allowlisted), `trg_guard_immutable_superadmin` (`v15a`/`v21a`), `trg_audit_profile_role_change` (`v15a`), `trg_guard_profile_sensitive_columns_v20b` (`v21a`: `SECURITY INVOKER`, trusts definer-context RPCs such as `start_plan_trial`), plus `auth.users` sync `trg_handle_new_user_v20b` (`v20b:102`).
- **Read access (`v21a`):** `SELECT` is row-scoped (`profiles_scoped_select_v21a`: own row, admins, mediators/hub managers, owners → their delegated staff). Public names/avatars come from the **`public.public_profiles`** view (`id, username, full_name, name, avatar_url, bio, role, default_hub_id`) — `lib/supabase/public-profiles.ts`.

#### `public.delivery_orders` & `public.delivery_order_secrets` (`phase60:58-114`, `phase60c`, `phase66a`, `phase74a`, `v19a`, `v19b`)
- `delivery_orders`: `id`, `order_code UNIQUE`, `customer_id`, `mediator_id`, `driver_id → drivers(id)`, `vehicle_id`, `vehicle_type_id`, `hub_id → service_hubs(id)`, `service_mode`/`delivery_mode`, `trip_type CHECK ('one_way','two_way')`, `container_type`, `declared_value_inr`, `prohibited_items_waiver`, `pickup_address`, `pickup_landmark`, `pickup_point geography(Point,4326)`, `sender_phone`, `dropoff_address`, `dropoff_landmark`, `dropoff_point geography(Point,4326)`, `recipient_name`, `recipient_phone`, `instructions text`, `distance_km`, `quoted_fare_inr`, `commission_inr`, `driver_payout_inr`, `status CHECK ('awaiting_payment','payment_submitted','escrow_held','driver_assigned','picked_up','in_transit','delivered_pending_confirm','return_in_transit','completed','cancelled','disputed')`, `driver_substatus`, `escrow_required`, `payment_verified_at`, `pod_storage_path`, `pod_uploaded_at`, `pod_purge_at`, `pod_purged_at`, `linked_print_order_id`, `linked_shop_order_id`, `linked_restaurant_order_id`, `is_food_order`. *(No `pickup_lat`, `pickup_lng`, `dropoff_lat`, `dropoff_lng`, or `notes` columns exist!)*
- `delivery_order_secrets`: `order_id PK → delivery_orders`, `pickup_otp text`, `dropoff_otp text`, `return_otp text`, `failed_attempts int`, `locked_until timestamptz`, `pickup_verified_at timestamptz`, `dropoff_verified_at timestamptz`, `return_verified_at timestamptz`, `updated_at timestamptz` (`v21a`). `SELECT` is **customer-only** (`delivery_order_secrets_customer_select_v21a`); mediators and drivers never read OTPs.
- `delivery_orders.pod_purged_at` & `vehicle_bookings.pod_purged_at` (`v21a`) record 48h POD purges.

### 2.2 Complete Active Tables Inventory (91 Tables by Domain)

> **`v21a` additions:** `contact_messages` (Contact Us inbox, service-role inserts via `/api/contact`), `vehicle_reviews` (rider reviews, one per user per vehicle), `vertical_order_customer_otps` (customer-only vault for print/shop/restaurant/booking display OTPs). Schema notes corrected by v21a testing: `pay_per_orders` has **no** `order_code`; `subscription_plans` has **no** `auto_verify` column (auto-verify lives in `entitlements`).

| Domain | Table | PK & Key FKs / Constraints | Key Triggers | `hub_id`? |
| :--- | :--- | :--- | :--- | :--- |
| **Auth & Governance (11)** | `profiles` | `id → auth.users`; `role CHECK (7 roles)` | `trg_enforce_profile_role_governance`, `trg_guard_immutable_superadmin`, `trg_audit_profile_role_change`, `trg_guard_profile_sensitive_columns_v20b` | `default_hub_id`, `home_hub_id` |
| | `email_otps` | `id`; `email, otp, expires_at, used` | — | No |
| | `staff_delegations` | `id`; `listing_id → listings`, `owner_id/granted_by_owner_id/staff_id → profiles`, `vertical_scopes jsonb`, `permissions jsonb`, `status CHECK ('active','suspended_parent_closed','revoked')`; partial UNIQUE `(listing_id, staff_id) WHERE status='active'` | `trg_enforce_and_audit_staff_delegation_v18a` | No |
| | `verification_requests` | `id`; `listing_id`, `owner_id`, `status` | — | No |
| | `moderation_cases` | `id`; `target_type`, `target_id`, `status` | — | No |
| | `audit_logs` | `id`; immutable 13 columns | `trg_audit_logs_immutable` | No |
| | `app_settings` | `key PK`; `value jsonb` (legacy toggles e.g. `show_sample_data`) | — | No |
| | `platform_settings` | `key PK`; `value jsonb` (`app_identity`, `office_and_contact`, `payment_config`, `operations_config`, `pricing_surcharges`, `legal_pages`, `onboarding_and_referrals`, `homepage_builder_config`, `monetization_config`, `shop_inventory_defaults`) | `trg_audit_platform_settings_changes` | No |
| | `translations` | `id`; `UNIQUE(lang, key)` | `trg_translations_updated_at` | No |
| | `dynamic_field_definitions` | `id`; `category`, `field_key`, `options jsonb` | — | No |
| | `app_analytics_events` | `id`; `event_type CHECK (11 values)` (note API allows 10 client types), `session_id`, `user_id`, `metadata jsonb`, `created_at` | `pg_cron` 90d purge | No |
| **Multi-Hub & Taxonomy (11)** | `service_hubs` | `id`; `slug UNIQUE`, `center_point geography(Point,4326)`, `status CHECK ('active','coming_soon','paused')`, `office_contact jsonb`, `module_switches jsonb` | `trg_service_hubs_center_point`, `trg_guard_service_hub_manager_update` | PK `id` |
| | `hub_managers` | `id`; `hub_id → service_hubs`, `profile_id → profiles`; `UNIQUE(hub_id, profile_id)`; `can_confirm_manual_payments`, `can_edit_rates`, `is_active` | — | Yes |
| | `hub_requests` | `id`; `user_id → profiles`, `status CHECK ('open','reviewed','planned','launched')` | — | No |
| | `hub_vehicle_rates` | `id`; `UNIQUE(hub_id, vehicle_type_id)` | — | Yes |
| | `categories` | `id`; `entity_type CHECK ('listing','product','bulletin','vehicle')`, `parent_id → categories`, `root_key`, `depth CHECK (1..3)`, `is_system_root`, `path_slugs text[]`, `review_status CHECK ('official','pending_review','rejected','merged')`, `suggested_by`, `merged_into_id`; `UNIQUE(entity_type, slug)` | `trg_categories_v16b_guard`, `trg_categories_v16b_cascade`, `trg_audit_categories_changes`, `trg_categories_sync_icon_columns` | No |
| | `category_suggestions` | `id`; legacy `phase67a` queue (`status CHECK ('pending','promoted','rejected')`) | `trg_category_suggestions_normalize` | Yes |
| | `hub_localities` | `id`; `UNIQUE(hub_id, slug)`, `aliases text[]`, `point geography(Point,4326)`, `source`, `status` | `trg_hub_localities_sync_point` | Yes |
| | `app_categories` | `slug PK`; legacy flat CMS categories | `trg_app_categories_updated_at` | No |
| | `app_localities` | `slug PK`; legacy flat CMS localities | `trg_app_localities_updated_at` | No |
| | `popular_localities` | `id`; `slug UNIQUE`, `lat/lng`, `default_zoom`, `is_featured` | `trg_audit_popular_localities_changes` | No |
| | `helpbot_faqs` | `id`; `keywords text[]`, `deep_link_url` | `trg_helpbot_faqs_updated_at` | No |
| **Core Listings & Legacy (11)** | `listings` | `id`; `owner_id → profiles`, `hub_id → service_hubs`, `category_id → categories`, `root_key`, `locality_id → hub_localities`, `listing_vertical CHECK (8 roots)`, `vertical_summary jsonb`, `lifecycle_status CHECK ('active','paused','draining','archived_by_owner','custody_admin')`, `paid_until`, `is_featured`, `featured_order`, `is_verified`, `is_official_printswift`, `is_civic_record`, `panoramas_360 jsonb` *(No `thumbnail_url` column!)* | `trg_guard_civic_listings_mutation`, `trg_cascade_listing_hub_id_to_products`, `trg_audit_listings_featured_v15c`, `trg_listings_sync_root_key_v16b`, `trg_apply_listing_auto_verify_v17b`, `trg_guard_listing_quota_v18a`, `trg_guard_staff_listing_mutations_v18a` | Yes |
| | `business_listings`, `service_listings`, `real_estate_listings`, `public_interest_listings`, `sports_listings`, `catalogue_products` | Legacy `00002`/`00005` 1:1 sub-tables (`→ listings`) | — | No |
| | `listing_media` | `id`; `listing_id → listings`, `media_url`, `media_type`, `sort_order` | — | No |
| | `media_assets` | `id`; `storage_path UNIQUE`, `entity_type CHECK`, `retention_class`, `status`, `expires_at`, `purged_at` *(Note `00017` vs `pass_r1a` replay hazard)* | — | Yes |
| | `reviews` | `id`; `listing_id → listings`, `user_id`, `rating CHECK (1..5)`, `owner_reply`, `status` | — | No |
| | `enquiries` | `id`; `listing_id → listings`, `sender_id/user_id`, `sender_name`, `sender_contact`, `sender_phone`, `sender_email`, `message`, `owner_reply`, `status` | `trg_notify_owner_on_new_enquiry` | No |
| **Marketplace, Bulletins & CMS (14)** | `marketplace_products` | `id`; `listing_id → listings`, `owner_id → profiles`, `hub_id`, `category_id`, `price/price_inr`, `is_published`, `stock_quantity`, `track_inventory`, `sku`, `in_stock`, `stock_count`, `paid_until`, `is_active` | `trg_sync_shop_summary_from_products`, `trg_guard_marketplace_quota_v18a`, `trg_v28b_enforce_shop_inventory_limits`, `trg_marketplace_products_sync_hub_id` | Yes |
| | `bulletins` | `id`; `author_id → profiles`, `hub_id`, `linked_listing_id → listings`, `category_id`, `status CHECK ('published','archived','removed_by_admin')`, `youtube_video_id`, `venue_label`, `venue_lat`, `venue_lng`, `expires_at`, `paid_until` | `trg_enforce_bulletin_quota`, `trg_bulletins_auto_verify_v17b`, `trg_bulletins_audit` | Yes |
| | `bulletin_reports`, `bulletin_audit_logs` | `id`; `bulletin_id → bulletins` | — | No |
| | `bulletin_post_passes` | `id`; `user_id → profiles`, `price_inr/amount_inr`, `upi_utr_ref` *(no unique index)*, `status` | — | No |
| | `user_saved_items`, `user_follows`, `user_interests` | Polymorphic bookmark (`listing`/`product`/`bulletin`/`vehicle`), follows & interests | — | `user_interests` only |
| | `app_announcements`, `app_banners` | `id`; `hub_id` (nullable = global), `paid_until` (`app_banners`) | — | Yes |
| | `homepage_containers`, `homepage_items` | `id`; `container_key UNIQUE`, `layout_type CHECK (8 types)`, `container_id → homepage_containers`, `section`, `route_key`, `query_params jsonb` | `trg_audit_homepage_containers_v15d`, `trg_audit_homepage_items_changes` | No |
| | `featured_slots`, `featured_requests` | `id`; `hub_id`, `requester_id → profiles`, `slot_section`, `entity_type`, `entity_id`, `duration_days`, `quoted_fee_inr`, `status CHECK ('submitted','under_review','approved','rejected','expired')` (`pass_v9a`) | — | Yes |
| **Notifications, Referrals & KYC (4)** | `notifications` | `id`; `user_id`, `recipient_id`, `recipient_role`, `title`, `message`, `type NOT NULL`, `read`, `is_read`, `link_listing_id`, `action_url`, `metadata jsonb` | — | No |
| | `activity_logs` | `id`; `user_id`, `action_type`, `entity_id`, `entity_title`, `metadata jsonb` | — | No |
| | `referrals` | `id`; `referrer_id`, `referred_user_id`, `hub_id`, `referral_type CHECK (4)`, `status CHECK (4)`, `reward_credit_inr` | `trg_referrals_updated_at` | Yes |
| | `partner_applications` | `id`; `applicant_id → profiles`, `hub_id`, `application_type CHECK (4)`, `kyc_documents jsonb`, `status CHECK (5)` | `trg_guard_partner_application_writes`, `trg_audit_partner_application_review` *(broken)*, `trg_partner_approval_auto_trial_v17b` | Yes |
| **Monetization & Payments (8)** | `subscription_plans` | `id`; `slug UNIQUE`, `is_default_free`, `trial_days CHECK (0..365)`, `auto_verify`, `max_staff CHECK (>=-1)`, `target_scope CHECK ('all_users','selected_users')`, `target_user_ids uuid[]`, `entitlements jsonb`, `allowed_category_ids uuid[]`, `allowed_root_keys text[]` | `trg_subscription_plans_v15b_sync`, `trg_audit_subscription_plans_v15b`, `trg_guard_default_free_plan_v17b` | No |
| | `subscription_plan_prices` | `id`; `plan_id → subscription_plans`, `billing_period CHECK (6)`, `duration_days`, `price_inr` | `trg_audit_subscription_plan_prices_v15b` | No |
| | `user_subscriptions` | `id`; `user_id → profiles`, `plan_id`, `price_id`, `listing_id`, `status CHECK ('active','pending_payment','expired','cancelled','paused_listing_archived','trialing')`, `starts_at`, `expires_at`, `ends_at`, `is_trial`, `entitlement_overrides jsonb` | `trg_user_subscriptions_v15b_sync`, `trg_audit_user_subscriptions_v15b` | No |
| | `payment_feature_policies` | `id`; `scope_key UNIQUE`, `allow_manual_upi`, `allow_razorpay`, `allow_cash_counter`, `allow_direct_shop_upi`, `manual_upi_id`, `category_overrides jsonb` | `trg_audit_payment_feature_policies_v15b` | No |
| | `payment_intents` | `id`; `intent_code UNIQUE`, `user_id`, `hub_id`, `purpose CHECK (18 purposes)`, `provider CHECK ('manual_upi','razorpay')`, `status CHECK (6)`; partial UNIQUE active UTR index (`v19a:160`) | `trg_guard_payment_intent_user_update` | Yes |
| | `promo_codes` | `id`; `code UNIQUE`, `hub_id`, `discount_type CHECK ('flat','percent')`, `applies_to text[]` | — | Yes |
| | `pay_per_pricing_configs` | `id`; `module_key UNIQUE CHECK (4)`, `pricing_mode CHECK (3)`, `min_cap_inr numeric(10,2)`, `max_cap_inr numeric(10,2)`, `area_tiers jsonb`, `duration_options jsonb`, `addons jsonb` | `trg_audit_pay_per_pricing_configs_v17c` | No |
| | `pay_per_orders` | `id`; `order_code UNIQUE`, `user_id → auth.users`, `module_key`, `target_table CHECK (4)`, `target_id`, `paid_until`, `status CHECK ('pending_verification','paid','rejected','refunded')`, `review_notes`; partial UNIQUE active UTR index (`v17c:304`) | `trg_pay_per_orders_updated_at` | No |
| **Logistics & Charters (11)** | `vehicle_types` | `id`; `slug UNIQUE` (`cycle_rickshaw`, `two_wheeler`, `e_rickshaw`, `mini_van`, `pickup_truck`), `base_fare_inr`, `per_km_rate_inr`, `two_way_multiplier` | `trg_audit_vehicle_types_v15c` | No |
| | `drivers` | `id`; `profile_id UNIQUE → profiles`, `hub_id`, `vehicle_type`, `vehicle_reg_no`, `license_no`, `kyc_status CHECK ('pending','verified','suspended')`, `is_online`, `is_active` | `trg_guard_canonical_drivers_writes` | Yes |
| | `vehicles` | `id`; `driver_id → drivers`, `vehicle_type_id`, `hub_id`, `is_available`, `current_location` | `trg_vehicles_updated_at` | Yes |
| | `delivery_orders`, `delivery_order_secrets` | See §2.1 above | — | `delivery_orders` Yes |
| | `delivery_transactions` | `id`; `order_id → delivery_orders`, `hub_id`, `tx_type`, `upi_utr_ref`, `payment_proof_path`; partial UNIQUE active UTR index (`v19a:168`) | — | Yes |
| | `delivery_order_events` | `id`; `order_id → delivery_orders`, append-only event log | — | No |
| | `vehicle_listings` | `id`; `owner_id`, `driver_id`, `vehicle_type_id`, `origin_hub_id → service_hubs`, `destination_hub_ids uuid[]`, `stand_point geography(Point,4326)`, `booking_mode`, `total_seats`, `fixed_routes jsonb`, `is_active` *(No `hub_id` column!)* | `trg_vehicle_listings_stand_point` | `origin_hub_id` |
| | `vehicle_availability_blocks` | `id`; `vehicle_listing_id`, `start_time`, `end_time` | — | No |
| | `vehicle_bookings`, `vehicle_booking_otps` | `vehicle_bookings`: `booking_code UNIQUE`, `vehicle_listing_id`, `customer_id`, `driver_id`, `hub_id`, `booking_mode`, `status`, `escrow_status`, `pod_storage_path`, `pod_purge_at`; `vehicle_booking_otps`: `booking_id PK`, `pickup_otp`, `dropoff_otp`, `return_otp`, `updated_at` | `trg_vehicle_bookings_updated_at` | `vehicle_bookings` Yes |
| **Vertical Suites (19)** | **Print (`phase71a`/`v12a`)**: `listing_print_profiles`, `print_orders`, `print_order_files`, `print_order_events`, `merchant_settlements` | `listing_print_profiles`: `rate_card`, `pricing_matrix`, `is_official_printswift`, `is_first_party_printswift`; `print_order_files`: masked keys, 48h purge; `print_order_events`: append-only; `merchant_settlements`: 4 vertical sources (`locked`/`eligible`/`settled`/`reversed`) | `trg_listing_print_profiles_sync_guard`, `trg_guard_official_printswift_listings_mutation` | Yes (except `files`/`events`) |
| | **Civic (`phase72a`)**: `listing_civic_profiles`, `civic_correction_reports` | `department_type CHECK (7)`, `is_24x7`, `helplines jsonb`, `document_checklists jsonb`, `live_civic_alert`; reports `status CHECK ('pending','approved','rejected')` | `trg_before_upsert_listing_civic_profile`, `trg_sync_civic_profile_to_listing_summary` | Yes |
| | **Bookings & Hotels (`phase73a`)**: `listing_hotel_profiles`, `listing_booking_resources`, `resource_bookings` | `booking_unit CHECK (6)`, `resource_bookings`: `start_at`/`end_at`, `checkin_otp_hash`, `checkin_otp_display_for_customer` | `trg_guard_listing_hotel_profile_writes`, `trg_sync_booking_summary_*` | Yes |
| | **Shops & Restaurants (`phase74a`)**: `listing_shop_profiles`, `shop_orders`, `listing_restaurant_profiles`, `restaurant_menu_items`, `restaurant_orders`, `restaurant_table_reservations` | `listing_restaurant_profiles.allow_table_booking` *(NOT `accepts_table_reservations`)*; `restaurant_menu_items.category_name` & `diet_type` *(NOT `category`/`dietary_type`)*; `table_reservations.party_size CHECK (1..30)` | `trg_guard_*_privileged`, `trg_sync_shop_summary_*`, `trg_sync_restaurant_summary_*` | Yes |
| | **Real Estate (`phase75a`)**: `listing_real_estate_profiles`, `property_visit_requests` | `deal_type CHECK (4)`, `property_type CHECK (5)`, `patta_status`, `show_exact_pin`, `contact_reveal_policy`, `availability_status CHECK (4)`, `freshness_expires_at`, `verified_boost_expires_at` | `trg_guard_real_estate_profile_privileged`, `trg_sync_real_estate_vertical_summary` | Yes |

### 2.3 Supabase Storage Buckets & Purge Posture

| Bucket ID | Provisioned In | Public? | Ceiling | Allowed MIME Types | Storage RLS & Access | Purge Mechanism |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`delivery-pods`** | `phase60:22`, `v19b:1474` | **Private** (`false`) | `5 MB` | `image/jpeg`, `image/png`, `image/webp` | Driver `INSERT` strictly requires `is_driver_assigned_to_pod_path(name, auth.uid())`; `SELECT` restricted to customer, assigned driver, mediator/admin. | 48h TTL for `delivery_orders` **and** `vehicle_bookings` (`v21a`), never while `disputed`/`frozen_dispute` (`purge_expired_delivery_pods()`, `/api/pick-n-drop/purge-pods`; Vercel cron `15 */6 * * *`). |
| **`print-documents`** | `phase71a:68` | **Private** (`false`) | `25 MB` | `application/pdf`, `image/jpeg`, `image/png`, `image/webp` | Zero client `SELECT` policies; server `service_role` upload (`/api/print-orders/upload`) & 5-min signed URLs (`/api/print-orders/[id]/files/[fileId]/signed-url`). | 48h TTL via `/api/print-orders/purge-expired` (cron `30 */6 * * *`) and `/api/system/purge-media` (cron `45 2 * * *`, `v21a` fixed `'print-vault'` → `'print-documents'`). |
| **`payment-proofs`** | `v21a` | **Private** (`false`) | `5 MB` | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` | Uploads only via authenticated `/api/media/upload` (`entityType=payment_utr_proof`, magic-byte sniffed) into `<uid>/…`; `SELECT` = owner folder or mediator/admin; mediators open 120s signed URLs. | `media_assets` `ephemeral_ttl` (90 days). |
| **`kyc-documents`** | `pass_v6a:58` | **Private** (`false`) | `10 MB` | `application/pdf`, `image/jpeg`, `image/png`, `image/webp` | Zero client `SELECT` policies; server upload (`/api/media/upload`) & 120s signed URLs (`/api/onboarding/kyc-signed-url`). | Deleted on rejection via `/api/onboarding/review`. |
| **`avatars`** | `v14b:1203`, `v20b:183` | **Public** (`true`) | `2 MB` *(v20b)* | `image/webp`, `image/jpeg`, `image/png` | Public `SELECT`; owner-only `INSERT/UPDATE/DELETE` strictly scoped to `name LIKE (auth.uid()::text || '/%')`. | Replaced in place / owner delete. |
| **`media`** | Runtime (`app/api/media/upload`) | **Public** (`true`) | `10 MB` (`v21a`) | JPEG/PNG/WebP/GIF only (magic-byte sniffed, `v21a`) | **Authenticated** uploads only via `service_role` (`/api/media/upload`), tracked in `media_assets`; `delivery_pod`/`print_document` rejected (private pipelines). | `/api/media/discard-temp` & `/api/system/purge-media`. |
| **`listing-images`**, **`bulletin-images`** | Legacy runtime clients | **Public** (`true`) | App-enforced | Legacy direct uploads (`storage.ts:uploadImage`, `BulletinComposerModal`) | Used by unmigrated callers; target consolidation into `media` / private buckets for receipts. | Manual / unpurged (tracked in audit). |

---

## 3. RLS Policies & `SECURITY DEFINER` RPC Registry

DD oodle defined **91 active non-trigger `SECURITY DEFINER` functions** at v20b; **v21a** adds the RPCs listed in **§9.3** and re-issues/locks the grants listed in **§9.4**. `SECURITY INVOKER` functions: `generate_6digit_otp()`, `is_monetized_item_publicly_visible(timestamptz)`, plus v21a trusted-context trigger guards (`guard_profile_sensitive_columns_v20b`, `guard_payment_intent_user_update`, `guard_vertical_order_customer_writes_v21a`, `guard_requester_cancel_only_v21a`, `guard_review_reply_only_v21a`). *(Known RLS, grant, trigger, and replay defects discovered during the code/SQL audit are cataloged in [`docs/AUDIT_FORMS_AND_ROLES.md` §B.1](AUDIT_FORMS_AND_ROLES.md).)*

### 3.1 Auth, Roles, Permissions & Ownership Helpers (20 RPCs)
| Function Signature | Latest Def | Auth Gate / Behavior | Mutates |
| :--- | :--- | :--- | :--- |
| `is_super_admin()` / `is_super_admin(p_uid uuid)` | `phase72a:27` / `phase65a:10` | `profiles.role = 'super_admin'` | None |
| `is_pnd_admin(p_uid uuid)` | `phase63a:30` | `role IN ('admin','super_admin')` | None |
| `is_pnd_mediator(p_uid uuid)` | `v19a:33` | `role IN ('super_admin','admin','hub_manager','mediator')` OR active `hub_managers` | None |
| `is_hub_manager_for(p_hub_id uuid)` | `phase72a:42` | `is_super_admin()` OR active `hub_managers(profile_id=auth.uid(), hub_id)` | None |
| `can_confirm_hub_payment(p_hub_id uuid)` / `can_edit_hub_rates(p_hub_id uuid)` | `phase66a:602,625` | `is_super_admin()` OR `hub_managers` boolean flags | None |
| `can_manage_civic_hub(p_hub_id uuid)` | `phase72a:277` | `super_admin`/`admin`/`hub_manager` OR civic staff with `manage_civic` | None |
| `is_listing_owner(target_listing_id uuid)` / `is_delegated_staff(target_listing_id uuid)` | `00010:11,26` | Owner / legacy `staff_delegations` | None |
| `is_active_listing_staff(p_listing_id uuid, p_user_id uuid DEFAULT auth.uid(), p_permission text DEFAULT NULL)` | `v18a:75` | Active `staff_delegations` (`status='active'`) + optional permission | None |
| `is_print_operator_for(p_listing_id uuid)` / `is_official_printswift_listing(p_listing_id uuid)` | `phase71a:699` / `v12a:30` | Owner, active staff, or `super_admin` (if first-party) | None |
| `is_booking_operator_for(p_listing_id uuid)` / `is_commerce_operator_for(p_listing_id uuid)` / `is_real_estate_operator_for(p_listing_id uuid)` | `phase73a:554` / `phase74a:683` / `phase75a:298` | `service_role`, `super_admin`, owner, or active staff | None |
| `is_vehicle_listing_manager(p_listing_id uuid, p_uid uuid)` | `phase63a:433` | Owner, linked `drivers.profile_id`, or `is_pnd_admin` | None |
| `is_driver_assigned_to_pod_path(p_object_name text, p_uid uuid DEFAULT auth.uid())` | `v19b:1515` | Verifies POD path belongs to `delivery_orders` / `vehicle_bookings` assigned to driver | None |
| `upsert_email_otp(p_email text, p_otp text, p_expires_at timestamptz)` / `verify_email_otp(p_email text, p_otp text, p_consume boolean DEFAULT false)` | `00016:50,71` | Legacy Resend email OTP store — **`service_role` only** (`v21a` revoked PUBLIC/anon/authenticated) | `email_otps` |
| `staff_has_listing_grant(p_listing_id uuid, p_permission text DEFAULT NULL, p_scope text DEFAULT NULL, p_user_id uuid DEFAULT auth.uid())` | `v21a` | Active delegation + parent `lifecycle_status IN ('active','draining')` + `permissions` key + `vertical_scopes` (legacy object/array shapes and `print_ops`/`booking_desk`/`kitchen_shop`/`visit_desk` aliases) | None |
| `is_hardcoded_super_admin_email(text)` / `_v21a_is_hardcoded_super_admin_user(uuid)` | `v24a` | SQL allowlist mirrored by `lib/auth/super-admin.ts` (`thangboiahi@gmail.com` only) | None |

### 3.2 SuperAdmin, Audit, Telemetry, Taxonomy & Localities (16 RPCs)
| Function Signature | Latest Def | Auth Gate / Behavior | Mutates |
| :--- | :--- | :--- | :--- |
| `write_audit_log(p_actor_id uuid, p_actor_role text, p_action text, p_target_table text, p_target_id text, p_metadata jsonb DEFAULT '{}')` | `v15a:142` | `service_role` or `is_pnd_admin(auth.uid())` | `audit_logs` |
| `superadmin_set_user_role(p_target_user_id uuid, p_new_role text)` | `v15a:299` | `is_super_admin()` only; blocks mutating immutable `super_admin` | `profiles`, `audit_logs` |
| `get_command_center_metrics(p_days integer DEFAULT 30)` | `v15f:77` | `is_pnd_admin(auth.uid())` | None |
| `purge_old_app_analytics_events(p_retention_days integer DEFAULT 90)` | `v15f:470` | `service_role` or `is_super_admin()` | `app_analytics_events`, `audit_logs` |
| `search_users_by_username(p_query text, p_limit integer DEFAULT 8)` | `v13a:81` | `auth.uid() IS NOT NULL`; returns public handle fields only | None |
| `detect_nearest_hub(p_lat double precision, p_lng double precision)` | `phase66a:653` | Public PostGIS `ST_Distance` lookup | None |
| `get_category_subtree_ids(p_category_id uuid)` / `get_category_descendant_ids(p_category_id uuid)` | `phase67a:970` / `v16b:860` | Public recursive category tree resolution | None |
| `category_matches_plan_scope(p_category_id uuid, p_allowed_category_ids uuid[], p_allowed_root_keys text[])` | `v16b:881` | Public plan-to-category scope matcher | None |
| `suggest_leaf_category(p_parent_id uuid, p_name text)` | `v17a:84` | `auth.uid() IS NOT NULL`; L2 parent only, 5/24h rate limit, dedupe | `categories`, `audit_logs` |
| `review_suggested_category(p_category_id uuid, p_action text, p_display_name text DEFAULT NULL, p_slug text DEFAULT NULL, p_icon_key text DEFAULT NULL, p_accent_color text DEFAULT NULL, p_parent_id uuid DEFAULT NULL, p_review_notes text DEFAULT NULL)` | `v17a:307` | `is_super_admin()` | `categories`, `audit_logs` |
| `merge_suggested_category(p_source_id uuid, p_target_id uuid, p_review_notes text DEFAULT NULL)` | `v17a:502` | `is_super_admin()` | `categories`, `listings`, `marketplace_products`, `bulletins`, `audit_logs` |
| `search_hub_localities(p_hub_id uuid, p_query text DEFAULT '', p_limit integer DEFAULT 10)` | `phase67a:995` | Public `pg_trgm` fuzzy search | None |
| `submit_or_resolve_locality(p_hub_id uuid, p_name text, p_lat double precision DEFAULT NULL, p_lng double precision DEFAULT NULL, p_source text DEFAULT 'user_submitted')` | `phase67a:1131` | `auth.uid() IS NOT NULL` or `service_role` | `hub_localities` |
| `merge_locality_into_canonical(p_source_id uuid, p_target_id uuid)` | `phase67a:1271` | `service_role` or `is_hub_manager_for(hub_id)` | `hub_localities`, `listings`, `vehicle_listings`, `profiles`, `user_interests` |
| `promote_category_suggestion(p_suggestion_id uuid, p_display_name text, p_parent_id uuid, p_icon text DEFAULT 'Tag', p_color text DEFAULT '#2563EB')` | `phase67a:1416` | `service_role` or `is_super_admin()` (legacy queue) | `category_suggestions`, `categories` |

### 3.3 Monetization, Entitlements, Subscriptions, Pay-Per & Payments (18 RPCs)
| Function Signature | Latest Def | Auth Gate / Behavior | Mutates |
| :--- | :--- | :--- | :--- |
| `get_effective_entitlements(p_user_id uuid, p_listing_id uuid DEFAULT NULL)` | `v17b:916` | Public; merges active/trialing plans + default free fallback | None |
| `get_listing_public_capabilities(p_listing_id uuid)` | `v17b:1435` | Public; privacy-safe customer-facing capability flags | None |
| `start_plan_trial(p_plan_id uuid)` | `v17b:563` | Authenticated; enforces `trial_used_at IS NULL` & targeting | `user_subscriptions`, `profiles`, `audit_logs` |
| `reset_user_trial_eligibility(p_user_id uuid)` | `v17b:735` | `is_super_admin()` | `profiles`, `audit_logs` |
| `superadmin_override_user_subscription(p_user_id uuid, p_plan_id uuid, p_starts_at timestamptz, p_expires_at timestamptz, p_status text, p_subscription_id uuid DEFAULT NULL)` | `phase64a:822` | `is_super_admin(auth.uid())` | `user_subscriptions` |
| `resolve_effective_payment_methods(p_scope_key text, p_listing_id uuid DEFAULT NULL)` | `v16b:1448` | Public; intersects `payment_feature_policies` with category overrides | None |
| `calculate_pay_per_quote(p_module_key text, p_duration_days integer, p_property_price_inr numeric DEFAULT NULL, p_area_value numeric DEFAULT NULL, p_area_unit text DEFAULT 'sqft', p_addon_ids text[] DEFAULT '{}')` | `v17c:366` | Public Manipur Sangam/acre/sq.m/sq.ft + price-band calculator | None |
| `submit_pay_per_order(p_module_key text, p_target_table text, p_target_id uuid, p_duration_days integer, p_payment_method text, p_upi_utr_ref text DEFAULT NULL, p_property_price_inr numeric DEFAULT NULL, p_area_value numeric DEFAULT NULL, p_area_unit text DEFAULT 'sqft', p_addon_ids text[] DEFAULT '{}')` | `v17c:556` | Authenticated + owns `target_id` | `pay_per_orders`, `audit_logs` |
| `review_pay_per_order(p_order_id uuid, p_decision text, p_notes text DEFAULT NULL)` | `v17c:772` | `is_pnd_admin(auth.uid())` | `pay_per_orders`, target table, `audit_logs` |
| `fulfill_payment_intent(p_intent_id uuid, p_provider_payment_id text DEFAULT NULL, p_provider text DEFAULT NULL)` | `phase75a:438` | `service_role`, `is_super_admin()`, or `can_confirm_hub_payment(hub_id)` | `payment_intents`, `promo_codes`, domain targets, `merchant_settlements` |
| `refund_payment_intent(p_intent_id uuid, p_refund_utr text, p_notes text DEFAULT NULL)` | `phase63a:980` | `service_role` or `is_pnd_admin(auth.uid())` | `payment_intents`, domain targets |
| `validate_and_apply_promo(p_intent_id uuid, p_code text)` | `phase64a:682` | `auth.uid() = intent.user_id` | `payment_intents` |
| `has_active_print_entitlement(p_listing_id uuid)` | `v12a:53` | Public; delegates to `is_official_printswift_listing` + `get_effective_entitlements` | None |
| `has_active_booking_entitlement(p_listing_id uuid, p_vertical text)` | `pass_r1a:369` | Public; delegates to `get_effective_entitlements` | None |
| `has_active_commerce_entitlement(p_listing_id uuid, p_vertical text)` | `phase74a:624` | *(Overwrote `pass_r1a:394` due to filename sort — see audit)* | None |
| `has_active_real_estate_pro(p_listing_id uuid)` | `phase75a:343` | *(Overwrote `pass_r1a:419` due to filename sort — see audit)* | None |
| `get_owner_workspace_summary(p_target_owner_id uuid DEFAULT NULL)` | `v18a:675` | Self or `is_super_admin()` | None |
| `get_advertiser_workspace_summary()` | `v20a:195` | `auth.uid() IS NOT NULL` | None |

### 3.4 Pick N Drop, Vehicle Bookings, Mediator & Driver Suite (19 RPCs)
| Function Signature | Latest Def | Auth Gate / Behavior | Mutates |
| :--- | :--- | :--- | :--- |
| `create_vehicle_booking_with_intent(...)` (9 params) | `v14b:717` | Authenticated; row locks, creates booking + OTP vault + intent | `vehicle_bookings`, `vehicle_booking_otps`, `payment_intents` |
| `verify_vehicle_booking_otp(p_booking_id uuid, p_stage text, p_otp text)` | `v14b:931` | Legacy manager/mediator OTP verifier | `vehicle_booking_otps`, `vehicle_bookings` |
| `verify_delivery_otp(p_order_id uuid, p_stage text, p_otp text, p_pod_path text DEFAULT NULL)` | `v19a:207` | Legacy driver/mediator verifier (5-attempt lockout) | `delivery_order_secrets`, `delivery_orders`, `delivery_order_events`, `audit_logs` |
| `mediator_confirm_delivery(p_order_id uuid)` | `phase60:795` | Legacy `is_pnd_mediator` delivery confirm + 85/15 split | `delivery_orders`, `delivery_transactions`, `delivery_order_events` |
| `get_mediator_otp_milestones(p_order_ids uuid[] DEFAULT '{}', p_booking_ids uuid[] DEFAULT '{}')` | `v19a:496` | `is_pnd_mediator(auth.uid())`; booleans/timestamps ONLY | None |
| `_log_mediator_audit_v19a(...)` / `_log_driver_audit_v19b(...)` | `v19a:576` / `v19b:82` | `service_role` internal audit writers | `audit_logs` |
| `mediator_verify_upi_payment(p_booking_id uuid, p_decision text, p_notes text DEFAULT NULL)` | `v19a:635` | `is_pnd_mediator(auth.uid())`; approves/rejects UPI across PnD & vehicles | `delivery_orders`/`vehicle_bookings`, `payment_intents`, `delivery_transactions`, `delivery_order_events`, `audit_logs` |
| `mediator_dispatch_driver(p_booking_id uuid, p_driver_id uuid, p_reason text DEFAULT NULL)` | `v19a:1015` | `is_pnd_mediator(auth.uid())`; assigns/reassigns verified driver | `delivery_orders`/`vehicle_bookings`, `delivery_order_events`, `audit_logs` |
| `mediator_resolve_escrow_payout(p_booking_id uuid, p_action text, p_reason text DEFAULT NULL)` | `v19a:1245` | `is_pnd_mediator(auth.uid())`; release / freeze dispute / refund | `delivery_orders`/`vehicle_bookings`, `delivery_transactions`, `payment_intents`, `delivery_order_events`, `audit_logs` |
| `_canonical_fleet_slug_v19b(p_raw text)` | `v19b:146` | Pure fleet slug normalizer | None |
| `driver_update_vehicle_status(p_is_available boolean, p_lat double precision DEFAULT NULL, p_lng double precision DEFAULT NULL)` | `phase61a:244` (`v19b:119` overload) | Verified driver (`drivers.profile_id = auth.uid()`) | `vehicles`, `drivers` |
| `driver_accept_job(p_booking_id uuid)` | `v19b:171` | Verified online driver matching hub + fleet (`FOR UPDATE`) | `delivery_orders`/`vehicle_bookings`, `delivery_order_events`, `audit_logs` |
| `driver_verify_handover_otp(p_booking_id uuid, p_stage text, p_otp_input text, p_pod_storage_path text DEFAULT NULL)` | `v19b:444` | Assigned driver only; 5-attempt lockout; checks POD path regex | `delivery_order_secrets`, `vehicle_booking_otps`, `delivery_orders`/`vehicle_bookings`, `delivery_order_events`, `audit_logs` |
| `driver_update_trip_status(p_booking_id uuid, p_status text, p_reason text DEFAULT NULL)` | `v19b:853` | Assigned driver only | `delivery_orders`/`vehicle_bookings`, `delivery_order_events`, `audit_logs` |
| `get_driver_payout_summary()` / `get_driver_available_jobs()` / `get_driver_trip_otp_milestones(...)` | `v19b:1121,1299,1396` | Verified/assigned driver only; zero plaintext OTPs returned | None |
| `purge_expired_delivery_pods()` | `v14b:1150` | `service_role` or `is_super_admin()` (`pg_cron` 6h job) | `delivery_orders`, `storage.objects` |

### 3.5 Vertical Suites, Lifecycle, Media, Referrals & Banners (18 RPCs)
| Function Signature | Latest Def | Auth Gate / Behavior | Mutates |
| :--- | :--- | :--- | :--- |
| `get_my_print_collection_otp(p_order_id uuid)` / `verify_print_collection_otp(p_order_id uuid, p_otp text, p_direct_payment_confirmed boolean DEFAULT false)` | `phase71a:749,778` | Customer read / `is_print_operator_for(listing_id)` verify | `print_orders`, `merchant_settlements`, `print_order_events` |
| `create_atomic_resource_booking(...)` (22 params) / `verify_booking_checkin_otp(p_booking_id uuid, p_otp text, p_balance_collected boolean DEFAULT false)` | `phase73a:596,793` | Atomic `FOR UPDATE` slot lock / `is_booking_operator_for` OTP | `resource_bookings`, `merchant_settlements` |
| `verify_commerce_pickup_otp(p_order_type text, p_order_id uuid, p_otp text, p_direct_payment_confirmed boolean DEFAULT false)` | `phase74a:728` | `is_commerce_operator_for(listing_id)` | `shop_orders`/`restaurant_orders`, `merchant_settlements` |
| `confirm_property_freshness(p_listing_id uuid, p_availability_status text DEFAULT 'available')` | `phase75a:391` | `is_real_estate_operator_for(listing_id)` | `listing_real_estate_profiles` |
| `refresh_listing_booking_vertical_summary(uuid)` / `refresh_listing_shop_vertical_summary(uuid)` / `refresh_listing_restaurant_vertical_summary(uuid)` | `phase73a:189` / `phase74a:460,540` | Trigger/sync helpers | `listings.vertical_summary` |
| `bind_media_assets(p_storage_paths text[], p_entity_type text, p_entity_id uuid, p_retention_class text DEFAULT 'permanent_bound', p_ttl_hours integer DEFAULT NULL)` | `pass_r1a:665` | Binds/schedules temp media cleanup | `media_assets` |
| `cleanup_temporary_media_assets(hours_old integer DEFAULT 24)` | `00017:38` | Marks expired temp assets | `media_assets` |
| `archive_business_listing(p_listing_id uuid, p_reason text DEFAULT NULL)` | `pass_r1a:719` | `service_role`, `is_super_admin()`, or owner | `listings`, `staff_delegations`, `notifications`, `user_subscriptions`, `media_assets` |
| `transfer_business_ownership(p_listing_id uuid, p_new_owner_id uuid, p_reactivate_staff boolean DEFAULT false, p_transfer_subscriptions boolean DEFAULT true)` | `pass_r1a:864` | `service_role` or `is_super_admin()` | `listings`, `staff_delegations`, `user_subscriptions` |
| `get_user_operational_hats(p_user_id uuid)` | `v14b:191` | Aggregates role, listings, vehicles, `staff_delegations`, `drivers`, `hub_managers` | None |
| `review_partner_application(p_application_id uuid, p_new_status text, p_reviewer_notes text DEFAULT NULL)` | `v14b:294` | `service_role`, `is_super_admin()`, or `is_hub_manager_for(hub_id)` | `partner_applications`, `drivers`, `listings`, `referrals`, `notifications` |
| `ensure_user_referral_code(p_user_id uuid DEFAULT auth.uid())` / `apply_referral_code(p_code text, p_referral_type text DEFAULT 'user_signup', p_hub_id uuid DEFAULT NULL)` | `pass_v6a:408,472` | Generates `DD-XXXXXX` / records qualified referral | `profiles`, `referrals` |
| `track_banner_metric(p_banner_id uuid, p_metric text)` | `phase65a:137` | Public impressions/clicks incrementer | `app_banners` |

### 3.6 Surviving RLS Highlights
- **`listings` (`v18a`, `v20a`, `phase66a`, `v12a`):** Public `SELECT` requires `status = 'published' AND is_monetized_item_publicly_visible(paid_until)` (`v20a:179`); owners, `is_active_listing_staff(id)`, `hub_managers`, and admins read/update within role bounds; staff cannot delete listings or set `owner_id`/`paid_until`/`lifecycle_status`; non-superadmin cannot mutate `is_official_printswift`.
- **`marketplace_products` / `bulletins` / `app_banners` (`v20a:101-160`, `v18a:606`):** Public `SELECT` filtered by `is_monetized_item_publicly_visible(paid_until)` (plus `bulletins.status = 'published' AND (expires_at IS NULL OR expires_at > now())`); active delegated staff with permission manage `marketplace_products`.
- **`staff_delegations` & `enquiries` (`v18a:259-480`):** Enforces `status = 'active'` and server-side `max_staff` limit via `trg_enforce_and_audit_staff_delegation_v18a`.
- **`delivery_orders`, `vehicle_bookings`, `payment_intents` (`v19a`, `v19b`):** Drivers have strict read-only access to assigned rows and must transition state exclusively through `v19b` RPCs; `delivery-pods` storage inserts require `is_driver_assigned_to_pod_path()`.
- **`audit_logs` (`v15a`, `v19a`):** `SELECT` allowed only for `is_pnd_admin` or mediator's own `workspace='mediator'` rows; zero client `INSERT`/`UPDATE`/`DELETE` policies.

---

## 4. 3-Level Fixed-Root Category Taxonomy (`v16b`) & User-Suggested Leaves (`v17a`)

### 4.1 11 Immutable Level-1 System Roots (`20261125_pass_v16b_three_level_category_taxonomy.sql:86-178`)
Depth uses **`1..3`** (`CHECK (depth BETWEEN 1 AND 3)`): **L1 (`depth=1`, `is_system_root=true`)** → **L2 (`depth=2`)** → **L3 (`depth=3` leaf)**.

| # | `entity_type` | `slug` / `root_key` | `display_name` | `icon_key` | `accent_color` | `sort_order` | Platform Mapping |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `listing` | `general` | General Business & Services | `briefcase` | `#2563EB` | 10 | `listings.listing_vertical = 'general'` |
| 2 | `listing` | `shop_catalogue` | Retail & Local Shop Catalogue | `shopping-bag` | `#0D9488` | 20 | `listings.listing_vertical = 'shop_catalogue'` |
| 3 | `listing` | `restaurant_food` | Restaurants, Cafés & Bakeries | `utensils` | `#EA580C` | 30 | `listings.listing_vertical = 'restaurant_food'` |
| 4 | `listing` | `print_digital` | Print, Copy & Digital Services | `printer` | `#4F46E5` | 40 | `listings.listing_vertical = 'print_digital'` |
| 5 | `listing` | `real_estate` | Real Estate & Land Plots | `home` | `#D97706` | 50 | `listings.listing_vertical = 'real_estate'` |
| 6 | `listing` | `hotel_stay` | Hotels, Homestays & Lodging | `bed-double` | `#0284C7` | 60 | `listings.listing_vertical = 'hotel_stay'` |
| 7 | `listing` | `booking_venue` | Sports & Venue Bookings | `trophy` | `#16A34A` | 70 | `listings.listing_vertical = 'booking_venue'` |
| 8 | `listing` | `public_civic` | Public & Civic Institutions | `landmark` | `#7C3AED` | 80 | `listings.listing_vertical = 'public_civic'` |
| 9 | `product` | `marketplace` | Marketplace & Shop Products | `store` | `#059669` | 10 | `marketplace_products` |
| 10 | `bulletin` | `bulletin` | Community Bulletins & Notices | `megaphone` | `#E11D48` | 10 | `bulletins` |
| 11 | `vehicle` | `vehicles` | Fleet & Vehicle Rentals | `car` | `#0891B2` | 10 | `vehicle_listings` |

- **Actual Triggers (`v16b:620-795`):**
  - `trg_categories_v16b_guard` (`guard_and_maintain_categories_v16b`): Blocks deletes and structural mutations (`slug`, `root_key`, `entity_type`, `parent_id`, `depth`, `is_system_root`) on `is_system_root = true` rows across **all** sessions, blocks creating new L1 roots, enforces `depth <= 3`, computes `root_key` & `path_slugs`, and prevents cycles.
  - `trg_categories_v16b_cascade` (`cascade_category_descendants_v16b`): Cascades `depth`, `root_key`, and `path_slugs` updates down to L2/L3 descendants.
  - `trg_listings_sync_root_key_v16b` (`sync_listing_root_key_v16b`): Syncs `listings.root_key` (and `listing_vertical` if `'general'`) from `categories.root_key` on `category_id` / `listing_vertical` writes.

### 4.2 User-Suggested L3 Leaf Categories (`20261125_pass_v17a_user_suggested_leaf_categories.sql`)
- Extends `public.categories` with `review_status CHECK ('official','pending_review','rejected','merged')`, `suggested_by`, `suggested_at`, `reviewed_by`, `reviewed_at`, `review_notes`, `merged_into_id` + indexes `idx_categories_pending_review` and `idx_categories_suggested_by`.
- **Owner/User Flow:** `suggest_leaf_category(p_parent_id, p_name)` verifies an active `official` **L2** parent, enforces a **5 suggestions per user per 24h** rate limit, deduplicates matching siblings, and inserts an inactive `pending_review` L3 leaf returning `{ status, message, category }`.
- **Superadmin Triage (`SuggestedCategoriesReview.tsx`):** `review_suggested_category(...)` (`approve` / `reject`, optional edits to name/slug/icon/color/parent) or `merge_suggested_category(...)` (re-links `listings`, `marketplace_products`, and `bulletins` `category_id` to target leaf, marks source `merged`, and writes `audit_logs`).

---

## 5. Unified Monetization Engine (`v17b`, `v17c`, `v20a`)

### 5.1 Subscription Engine (`20261125_pass_v17b_unified_subscriptions_and_customer_gates.sql`)
- **Single Immutable Default Free Tier:** `subscription_plans.is_default_free = true` (partial UNIQUE index `idx_subscription_plans_single_default_free`) guarded by `trg_guard_default_free_plan_v17b` (`BEFORE UPDATE OR DELETE`). `get_effective_entitlements()` falls back to `default_free_tier` whenever an owner/user has no active paid or trial subscription.
- **One-Time Trial Lock:** `subscription_plans.trial_days` (`0..365`) + `profiles.trial_used_at`. Users activate a trial once via `start_plan_trial(p_plan_id)` (status `'trialing'`, `is_trial = true`); only `super_admin` may reset via `reset_user_trial_eligibility(p_user_id)`. Partner approval trigger `trg_partner_approval_auto_trial_v17b` auto-starts eligible trials.
- **Targeted VIP Plans:** `target_scope CHECK ('all_users','selected_users')`, `target_user_ids uuid[]` (GIN-indexed `idx_subscription_plans_target_user_ids_gin`).
- **Staff Cap & Auto-Verify:** `subscription_plans.max_staff` (`-1` = unlimited) enforced server-side by `trg_enforce_and_audit_staff_delegation_v18a`. `auto_verify = true` promotes `listings.is_verified = true` / `status = 'published'` (`trg_apply_listing_auto_verify_v17b`) and auto-publishes bulletins (`trg_bulletins_auto_verify_v17b`).
- **Privacy-Safe Customer Gates:** Public surfaces query `get_listing_public_capabilities(p_listing_id)` rather than exposing owner billing rows, gating `can_accept_print_orders`, `can_accept_bookings`, `can_accept_shop_orders`, `can_accept_food_orders`, `can_accept_table_reservations`, `can_receive_enquiries`, and `is_verified_partner`.

### 5.2 Pay-Per Monetization, Manipur Land Units & UTR Replay Guard (`v17c`, `v19a`)
- **4 Pay-Per Modules (`pay_per_pricing_configs`):**
  1. `bulletin_post` (`flat_duration`, default ₹79) → `bulletins`
  2. `marketplace_item` (`flat_duration`, default ₹49) → `marketplace_products`
  3. `real_estate_listing` (`price_percentage` / `area_tier`, `min_cap_inr`/`max_cap_inr` `numeric(10,2)`) → `listings`
  4. `banner_ad` (`flat_duration`, default ₹199) → `app_banners`
- **Manipur Land Area Conversions (`calculate_pay_per_quote` `v17c:366`):** Converts `sqft`, `sqm` (`1 sq.m = 10.7639104 sq.ft`), `acre` (`1 acre = 43,560 sq.ft`), and **Manipur `sangam` (`1 sangam = 10,890 sq.ft = 0.25 acre`)** cleanly into `sq.ft` before evaluating `area_tiers` (`{ min_sqft, max_sqft, surcharge_inr }`) and price slabs (`{ min_inr, max_inr, surcharge_inr }`).
- **UTR Replay Protection (Partial UNIQUE Indexes on `upper(trim(upi_utr_ref))`):**
  - `pay_per_orders`: `idx_pay_per_orders_unique_active_utr` (`v17c:304`, `WHERE status IN ('pending_verification', 'paid')`)
  - `payment_intents`: `idx_payment_intents_unique_active_utr_v19a` (`v19a:160`, `WHERE status NOT IN ('failed','expired','refunded')`)
  - `delivery_transactions`: `idx_delivery_transactions_unique_active_utr_v19a` (`v19a:168`, `WHERE tx_type = 'escrow_hold'`)
  - *(Audit gap: `bulletin_post_passes.upi_utr_ref` still lacks a unique index — see `AUDIT_FORMS_AND_ROLES.md`.)*
- **Dual-Rail Payment Policy Resolver:** `payment_feature_policies` (`v15b:945`) intersected with category overrides via `resolve_effective_payment_methods(scope_key, listing_id)` (`v16b:1448`), paired with global Razorpay + Manual UPI kill switches in `platform_settings.payment_config`.

### 5.3 Soft-Expiry Visibility Parity (`20261126_pass_v20a_advertiser_and_public_expiry_parity.sql`)
- `public.is_monetized_item_publicly_visible(p_paid_until timestamptz)` returns `true` when `p_paid_until IS NULL OR p_paid_until > now()`.
- Enforced at RLS `SELECT` on `bulletins`, `marketplace_products`, `app_banners`, and `listings` (`*_public_or_owner_select_v20a`), while owners/admins retain workspace visibility to renew via `PayPerCheckoutModal`.

---

## 6. Role & Hat Permissions Matrix (All 8 Roles)

### 6.1 Canonical `profiles.role` & Multi-Hat Resolution
- **DB `profiles_role_check` (`v21a`):** `('visitor', 'driver', 'staff', 'owner', 'hub_manager', 'mediator', 'admin', 'super_admin')`. `mediator` is assignable via `superadmin_set_user_role` / `UsersDriversManagersTab`; `advertiser` remains a workspace **hat** (derived from bulletin activity), not a DB role.
- **Multi-Hat Entry (`/workspace?hat=...` in `WorkspaceHatShell.tsx`):** Reads `get_user_operational_hats(userId)` + active `staff_delegations` + `drivers` + `hub_managers` and normalizes `?hat=`: `business → owner`, `admin → master_control`, `bulletin(s) → advertiser`, `dispatch_mediator → mediator`.

| # | Role / Hat | Primary Surface / `?hat=` | Core Capabilities | Strict Boundaries |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Visitor / Customer** | Public routes (`/`, `/explore`, `/marketplace`, `/bookings`, `/vehicles`, `/bulletin`, `/civic`, `/listing/[id]`, `/activity`, `/saved`, `/profile`, `/settings`, `/onboarding`) | Browse hub-scoped public content, submit enquiries/reviews/corrections, place shop/food/print/booking/vehicle/PnD orders, pay via Razorpay or UPI UTR, view own OTPs offline (`pwa-store.ts`), apply for Partner KYC. | Zero admin/workspace access unless delegated or approved; sees active/unexpired `paid_until` items only. |
| 2 | **Business Owner** | `/workspace?hat=owner` (`OwnerStaffWorkspace`) | Create/edit listings across all 7 non-civic L1 roots (`ListingEditorModal`), suggest L3 leaves, manage Print/Commerce/Bookings/Real Estate desks, manage catalogue, reply enquiries & reviews, delegate staff up to `max_staff`, start trial / subscribe / pay-per. | Cannot create/edit `public_civic` or `is_official_printswift` listings; cannot self-verify or bypass subscription/pay-per gates. |
| 3 | **Delegated Staff** | `/workspace?hat=staff` (`StaffWorkspace` → `OwnerStaffWorkspace`) | Operate assigned listings (`staff_delegations.status = 'active'`) within granted `vertical_scopes` & `permissions` (edit details, media, catalogue, enquiries, live print/kitchen/booking/visit queues). | Blocked from deleting listings, transferring `owner_id`, archiving parent business, spoofing `paid_until`, managing `staff_delegations`, or changing billing/subscriptions. |
| 4 | **Local Driver** | `/workspace?hat=driver` (`DriverWorkspace`) | Toggle online/offline + GPS (`driver_update_vehicle_status`), claim funded PnD jobs (`driver_accept_job` `FOR UPDATE`), update trip milestone (`driver_update_trip_status`), verify asymmetric handover OTP + upload WebP POD (`driver_verify_handover_otp` → `delivery-pods`), manage own `vehicle_listings`, view payout ledger. | **Zero `SELECT` access** to `delivery_order_secrets` or `vehicle_booking_otps`; must pass KYC (`kyc_verified && is_active`) before claiming jobs; path-confined storage uploads. |
| 5 | **Dispatch Mediator** | `/workspace?hat=mediator` (`MediatorWorkspace`) | Verify/reject pending UPI UTRs (`mediator_verify_upi_payment`), dispatch/reassign verified drivers (`mediator_dispatch_driver`), inspect private 48h POD via 60s signed URLs, release escrow / freeze dispute / refund (`mediator_resolve_escrow_payout`), view own `audit_logs`. | **Zero access** to plaintext OTPs in UI **and DB** (`v21a` revoked mediator `SELECT` on `delivery_order_secrets`/`vehicle_booking_otps` and mediator OTP verification). Dedicated `mediator` role + admins act platform-wide; hub managers are hub-scoped inside all 3 mediator RPCs (`_v21a_assert_dispatch_hub_scope`). Escrow state machine blocks double payout and refund-after-payout. Legacy `PickNDropConsole` / `UnifiedPaymentsQueue` are unmounted (`MediatorDeskRedirectCard`). |
| 6 | **Hub Manager** | `/workspace?hat=hub_manager` (`HubManagerWorkspace`) | **Zone-scoped governance (`hub_managers` matched on `profile_id` + `hub_id`):** verify local listings (`/api/listings/review`), review local Partner/Driver KYC (`/api/onboarding/review`), moderate local bulletins/civic/print/real-estate/featured slots, manage `hub_localities` & `hub_vehicle_rates` (`can_edit_rates`), confirm local UPI (`can_confirm_manual_payments`). | Restricted strictly to assigned `hub_id`(s); cannot grant `super_admin`, alter global L1/L2 taxonomy, edit global payment gateways/homepage containers, or mutate Official PrintSwift beyond hub policies. |
| 7 | **Advertiser** | `/workspace?hat=advertiser` (`AdvertiserWorkspace`) | Compose & manage bulletins (`BulletinComposerModal`: announcements, jobs, events with venue pin, YouTube notices), purchase Pay-Per passes (`PayPerCheckoutModal`), activate trial / bulletin plans, track `paid_until` expiry & spend. | Subject to `bulletins_status_check`, quota triggers, and `paid_until` visibility parity. |
| 8 | **Superadmin** | `/workspace?hat=master_control` (`/admin` redirects here) (`AdminWorkspace` + `SuperAdminPanel` + `MasterControlConsole`) | Global command center telemetry (`get_command_center_metrics`), `HomepageBuilder`, canonical 3-level `CategoryBuilder` & suggested leaf approve/merge, `SubscriptionPlansBuilder`, `SubscribersManager`, `PaymentMethodsMatrix`, `PayPerMonetizationStudio`, `ServiceHubs` & `hub_managers` assignment, Official PrintSwift, `merchant_settlements`, `AuditLogsViewer`, role assignment (`superadmin_set_user_role`). | Hardcoded dual-lock (`isVerifiedSuperAdmin`: email allowlist + `role = 'super_admin'`). Immutable `super_admin` profiles cannot be demoted/deleted via client RPCs. |

### 6.2 Hub Manager Scope: Current Overlap vs. Target Scaled Separation
- **Current Overlap:** `AdminWorkspace` currently mounts redundant local moderation panels (`listings`, `AdminBulletinManager`, `PickNDropConsole`, `UnifiedPaymentsQueue`, `UsersDriversManagersTab` driver KYC, `CivicDirectoryManager`) alongside global Superadmin builders, while several tables (`pay_per_orders`, `audit_logs`, `popular_localities`, `categories.suggested_by`, `bulletin_post_passes`, `bulletin_reports`, `user_subscriptions`, `notifications`) lack `hub_id` columns and `v19a` mediator RPCs lack `is_hub_manager_for(hub_id)` checks.
- **Target Scaled Separation:**
  - **Hub Manager (`hub_id`-scoped execution):** Local listing verification, local bulletin & report moderation, local driver/partner KYC & fleet verification, Stage-1 local suggested-leaf category triage (`suggested_hub_id`), local civic/stand/`hub_localities` curation, Tier-1 local PnD/payment dispatch & disputes.
  - **Superadmin (global platform & cross-hub escalation):** `service_hubs` & `hub_managers` provisioning, global Brand/Legal/Payment/Kill Switches, `HomepageBuilder`, canonical Taxonomy promotion/merge (`CategoryBuilder`), Subscription/Pay-Per pricing studio, `merchant_settlements` payouts, global media purge, Tier-2 escalated disputes, and global `AuditLogsViewer`.

---

## 7. Complete App Route Map, Workspace Architecture & Shared UX Primitives

### 7.1 App Router Page Map (`app/**/page.tsx` — **28 Files** + **4** Redirects + Auth Callback)
- **Public Discovery & Verticals (11):** `/` (`app/page.tsx`), `/explore`, `/marketplace`, `/bookings`, `/vehicles`, `/vehicles/[id]`, `/bulletin`, `/civic`, `/listing/[id]`, `/listing/[id]/book`, `/listing/[id]/print`
- **Redirect Page Route (1):** `/pick-n-drop` (`app/pick-n-drop/page.tsx` — Server Component forwarding all query params + `mode=pick_n_drop` → `/explore`)
- **User & Role Operations (9):** `/workspace` (`WorkspaceHatShell` supporting `owner`, `staff`, `driver`, `mediator`, `advertiser`, `hub_manager`, `master_control`), `/onboarding`, `/activity`, `/saved`, `/messages`, `/profile`, `/profile/edit`, `/user/[id]`, `/settings`
- **Auth, Info & Legal (7):** `/login`, `/signup`, `/about`, `/contact`, `/legal/privacy`, `/legal/refund-policy`, `/legal/terms`
- **Config Redirects (`next.config.ts:91-114`):** `/admin` → `/workspace?hat=master_control` · `/driver` → `/workspace?hat=driver` · `/activities` → `/activity` · `/bookmarks` → `/saved`
- **Auth Callback (`app/auth/callback/route.ts`):** `@supabase/ssr` PKCE `exchangeCodeForSession` + onboarding redirect check (`sanitizeRelativeNextPath`).
- **Metadata / Crawlers:** `app/robots.ts`, `app/sitemap.ts`. *(No root `error.tsx` / `not-found.tsx`.)*

### 7.2 API Route Inventory (`app/api/**/route.ts` — **54 Routes**)

> **`v21a`:** new `POST /api/contact` (validated, honeypot, per-IP + per-email rate limit, service-role insert into `contact_messages`). `/api/media/upload` now requires auth for every upload, MIME allow-lists + magic-byte sniffing + size caps, and stores UTR receipts in the private `payment-proofs` bucket. `/api/payments/submit-utr` fans out to all 18 payment purposes. `/api/auth/set-view-role` rejects unauthenticated callers (401). `/api/system/purge-media` accepts `GET` for Vercel Cron.
| Domain (Count) | Route Paths |
| :--- | :--- |
| **Admin / Config / Dev / Telemetry (7)** | `/api/admin/payment-env-status`, `/api/admin/revalidate-homepage`, `/api/config/public`, `/api/dev/seed-test-accounts`, `/api/seed`, `/api/system/purge-media`, `/api/telemetry/track` |
| **Auth & Profile (7)** | `/api/auth/complete-signup`, `/api/auth/reset-password`, `/api/auth/send-otp`, `/api/auth/set-view-role`, `/api/auth/upload-avatar`, `/api/auth/verify-otp`, `/api/profile/update-map-settings` |
| **Bookings (4)** | `/api/bookings/availability`, `/api/bookings/create`, `/api/bookings/[id]/owner-action`, `/api/bookings/walk-in-block` |
| **Commerce (5)** | `/api/commerce/restaurant-orders/create`, `/api/commerce/restaurant-orders/[id]/kitchen-action`, `/api/commerce/shop-orders/create`, `/api/commerce/shop-orders/[id]/owner-action`, `/api/commerce/table-reservations` |
| **Real Estate (3)** | `/api/real-estate/boost/create-intent`, `/api/real-estate/freshness`, `/api/real-estate/visit-requests` |
| **Directory / Civic / Hubs / Media / Onboarding (12)** | `/api/categories/suggest`, `/api/civic/manage`, `/api/civic/report-correction`, `/api/hubs/detect`, `/api/hubs/request-city`, `/api/listings/review`, `/api/localities/resolve`, `/api/localities/suggest`, `/api/media/discard-temp`, `/api/media/upload`, `/api/onboarding/kyc-signed-url`, `/api/onboarding/review` |
| **Payments (5)** | `/api/payments/create-intent`, `/api/payments/submit-utr`, `/api/payments/razorpay/create-order`, `/api/payments/razorpay/verify`, `/api/payments/razorpay/webhook` |
| **Pick N Drop (3)** | `/api/pick-n-drop/orders`, `/api/pick-n-drop/purge-pods`, `/api/pick-n-drop/quote` |
| **Print Orders (7)** | `/api/print-orders/create`, `/api/print-orders/quote`, `/api/print-orders/upload`, `/api/print-orders/purge-expired`, `/api/print-orders/[id]/shop-action`, `/api/print-orders/[id]/request-delivery`, `/api/print-orders/[id]/files/[fileId]/signed-url` |

### 7.3 Design System (`app/globals.css`) & Shared UX Primitives
- **CSS Variables:**
  - Surface/Text/Accent: `--ps-bg`, `--ps-surface`, `--ps-surface-alt`, `--ps-border`, `--ps-text`, `--ps-text-muted`, `--ps-accent`, `--ps-accent-fg`, `--ps-accent-soft`, `--ps-ring` across 5 `[data-theme-preset]` palettes (`neutral`, `ocean`, `forest`, `slate`, `clay`) + `.dark`.
  - Dynamic HSL & Scale: `--ui-scale` (`16px`), `--color-primary` / `--color-primary-foreground` / `--color-secondary` / `--color-accent`, `--btn-primary-bg` / `--btn-primary-fg`, `--app-header-height`, `--header-visible-height`.
  - Z-Index Ladder: `--z-map: 10`, `--z-map-controls: 30`, `--z-explore-sheet: 35`, `--z-subnav: 40`, `--z-chrome: 50`, `--z-assistant: 55`, `--z-dropdown: 70`, `--z-drawer: 80`, `--z-modal: 85`, `--z-modal-top: 90`, `--z-select-confirm: 95`, `--z-toast: 100` (with `FormModal` at `z-[100]`, `ConfirmDialog` at `z-[120]`).
  - Orientation-Locked Nav: Portrait → `.nav-bottom-responsive`; Landscape `< 840px` → `.nav-vertical-responsive`; Landscape `>= 840px` → `.nav-top-responsive`.
- **8 Canonical Shared UX Primitives:**
  1. `components/ui/FormModal.tsx` — Portaled modal with Hints drawer, dirty-close `<ConfirmDialog />`, pre-submit confirmation, and `useFormModalValidation()` (`submitAttempted`).
  2. `components/ui/ConfirmDialog.tsx` — Portaled `info | warning | danger` confirmation dialog + `useConfirmDialogState()`.
  3. `components/ui/PhoneInput.tsx` (wrapping `PhoneInputWithCountry.tsx`) — `+91`-default E.164 input across 11 countries with `CustomSelectModal` country picker & `isValidCountryPhone`.
  4. `components/maps/MapCoordinatePicker.tsx` — Unified Google Maps `point` (6-decimal crosshair, GPS, locality snap, manual lat/lng) & `polygon` (`terra-draw` + `@turf/turf` geodesic area/Sangam/centroid sync) picker.
  5. `components/workspaces/shared/WorkspaceNavShell.tsx` — Mobile horizontal tab strips (`< 768px`), Tablet collapsed sticky rail (`768–1023px`), Desktop expanded sticky rail (`>= 1024px`), `min-h-[44px]`.
  6. `components/ui/SortablePreview.tsx` — Touch-safe `@dnd-kit` drag-and-drop (`PointerSensor` 6px, `TouchSensor` 180ms, `KeyboardSensor`) + mobile Up/Down buttons.
  7. `components/ui/AttributeHintsPopover.tsx` — 4-tab clickable chip reference (`Presets`, `Routes & Params`, `Verticals & Attrs`, `Categories`).
  8. `components/ui/IconPicker.tsx` — Curated searchable 102-icon Lucide picker backed by `lib/icons/registry.ts`.

---

## 8. Offline PWA, Privacy-Safe Telemetry, Env Security & Operations Contract

### 8.1 Offline PWA & Service Worker (`v20b`)
- **IndexedDB (`lib/offline/pwa-store.ts`, DB `ddoodle_offline_pwa_v1`):**
  1. `civic_emergency_cache`: Caches up to **120** `OfflineCivicRecord` helplines under `churachandpur_civic_v1` with IST `syncedAt`.
  2. `customer_active_otps`: Caches up to **20** active `pick_n_drop` / `vehicle_booking` customer OTPs (auto-prunes completed/cancelled/expired/refunded; purged on sign-out; never read by Driver/Mediator).
- **Service Worker (`public/sw.js`, `ddoodle-pwa-v3`):** Precaches 7 core shell/civic/profile routes; applies `CacheFirst` (30d, 100 entries) to Supabase public media & `/_next/static/*`, `NetworkFirst` to HTML navigations (offline fallback `/civic`, `/profile`, `/`), and strictly bypasses `/auth/callback` & `/api/*`.
- **UI (`components/shared/OfflineBanner.tsx`):** Registers `/sw.js`, surfaces offline helpline/OTP shortcuts, and handles Chromium install + iOS A2HS modal.

### 8.2 Privacy-Safe Telemetry (`v15f`)
- **Client (`lib/analytics/track.ts`):** Emits 10 allowlisted `AppAnalyticsEventType` events (`page_view`, `listing_click`, `shortcut_click`, `search_query`, `whatsapp_click`, `enquiry_submit`, `pnd_quote`, `booking_create`, `escrow_verified`, `bulletin_view`) via `navigator.sendBeacon('/api/telemetry/track', ...)`.
- **Server (`app/api/telemetry/track/route.ts`):** Enforces `4096 B` cap, strict event/device allowlists, regex email/phone PII redaction, server SHA-256 `session_hash`, server-verified JWT `user_id`, inserts via `service_role` into `app_analytics_events` (90d `pg_cron` retention), returns non-fatal HTTP `202`.

### 8.3 Environment Variables & Security Contract
- **Declared in `.env.example` (25 vars):** `GEMINI_API_KEY`, `APP_URL`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, `GOOGLE_MAPS_PLATFORM_KEY`, `GOOGLE_MAPS_SERVER_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID`, `NEXT_PUBLIC_GOOGLE_MAPS_LIGHT_MAP_ID`, `NEXT_PUBLIC_GOOGLE_MAPS_DARK_MAP_ID`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `CRON_SECRET`, `PICK_N_DROP_PURGE_SECRET`, `PICK_N_DROP_UPI_ID`, `PICK_N_DROP_UPI_NAME`, `PLATFORM_UPI_ID`, `PLATFORM_UPI_PAYEE_NAME`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_ENABLE_DEMO_AUTH` (`"false"`), `SEED_SECRET`.
- **Additional Code-Referenced Vars:** `SUPER_ADMIN_EMAILS` (server-only in `lib/auth/super-admin.ts`; note `NEXT_PUBLIC_SUPER_ADMIN_EMAILS` does **not** exist), `NEXT_PUBLIC_DEV_TEST_PASSWORD`, `NEXT_PUBLIC_SITE_URL`, `PRINT_PURGE_SECRET`, `SUPABASE_URL`, `GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `GOOGLE_MAPS_MAP_ID`, `TWILIO_ACCOUNT_SID`/`TWILIO_AUTH_TOKEN`/`TWILIO_FROM_NUMBER` (Deno Edge Function).
- **`lib/env.ts` Guard:** Non-fatal build audit (`auditPublicEnv()`/`enforceBuildEnv()`) logs a `console.warn` on missing public keys; `isDemoAuthEnabled()` strictly checks `NEXT_PUBLIC_ENABLE_DEMO_AUTH.trim() === 'true'`; `sanitizeRelativeNextPath()` blocks open redirects.

### 8.4 Production Deployment Checklist (Consolidated & Reconciled from `DEPLOYMENT_CHECKLIST.md`)
1. **Vercel Domain & Env Vars:** Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (+ light/dark Map IDs), `APP_URL` / `NEXT_PUBLIC_SITE_URL`, `RAZORPAY_*`, `RESEND_*`, `CRON_SECRET`, `PICK_N_DROP_PURGE_SECRET`, `PRINT_PURGE_SECRET`, and enforce **`NEXT_PUBLIC_ENABLE_DEMO_AUTH=false`**.
2. **Google Cloud Console:** Restrict browser key HTTP referrers strictly to production domain + `localhost:3000` (`Maps JavaScript API`, `Places API`, `Directions API`, `Geolocation API`); restrict `GOOGLE_MAPS_SERVER_KEY` by server IP/API; configure billing alerts.
3. **Supabase Auth, SQL & Storage:**
   - Configure **Authentication → URL Configuration** Site URL & PKCE Redirect URL (`https://<domain>/auth/callback` + `https://<domain>/**`); enable Google OAuth provider.
   - Apply all **61** SQL migrations in `supabase/migrations/` in chronological order (`00001` → `v20b`) — paying attention to known alphabetical filename hazards documented in `docs/CHANGELOG.md`.
   - Confirm RLS enabled on all 88 tables, `pg_cron` enabled for `ddoodle_purge_expired_delivery_pods_48h` (`0 */6 * * *`) & `90d` analytics purge, and external scheduler / `vercel.json` cron hitting `/api/pick-n-drop/purge-pods`, `/api/print-orders/purge-expired`, and `/api/system/purge-media`.
   - Confirm buckets `delivery-pods` (5 MB private), `print-documents` (25 MB private), `kyc-documents` (10 MB private), `avatars` (2 MB public), and `media`.
4. **Pre-Launch Checks:** `npx tsc --noEmit`, `npx eslint .`, `npm run build`, `node --test lib/rules.test.ts`, and verify OpenGraph social sharing cards.

### 8.5 Supabase Automated Verification Webhook (`notify-owner`, Preserved from `WEBHOOK_SETUP.md`)
`supabase/functions/notify-owner/index.ts` sends automated SMS/WhatsApp notifications when `public.listings.status` transitions to `'published'` or `'rejected'`:
1. **Deploy Edge Function:** `supabase functions deploy notify-owner`
2. **Set Secrets (runs in `twilio-mock` preview mode if unset):**
   `supabase secrets set TWILIO_ACCOUNT_SID="..." TWILIO_AUTH_TOKEN="..." TWILIO_FROM_NUMBER="whatsapp:+14155238886"`
3. **Configure Supabase Database Webhook:** **Database → Webhooks → Create new hook** (`notify_owner_on_listing_moderation`) on `public.listings` (`UPDATE` events only) → Edge Function `notify-owner` (`POST`) with headers `Content-Type: application/json` and `Authorization: Bearer <YOUR_SUPABASE_SERVICE_ROLE_KEY>`. Transitions outside `'published'` / `'rejected'` safely return `{ skipped: true }`.

### 8.6 Preserved Legacy Identifiers, Storage Keys & CustomEvents (Do Not Rename)
- **DB Legacy Identifiers:** `listing_print_profiles.is_first_party_printswift`, `listing_print_profiles.is_official_printswift`, `is_official_printswift_listing(uuid)`, `guard_official_printswift_listings_mutation()`, `print_order_events` role `'printswift_operator'`.
- **`localStorage` / `sessionStorage` Keys:** `printswift_local_auth_session_v1`, `printswift_local_demo_state_v1`, `printswift_local_drawn_shapes_v1`, `printswift_local_theme_v1`, `printswift_local_map_style_v1`, `printswift_local_map_cloud_config_v1`, `printswift_local_split_pct_v1`, `printswift_local_custom_default_center_v1`, `printswift_local_simple_mode_v1`, `printswift_local_real_estate_mode_v1`, `printswift_local_app_settings_v1`, `printswift_platform_settings_v1`, `printswift_ota_translations_v1`, `printswift_local_locale_v1`, `printswift_unified_settings_v1`, `printswift_local_map_settings_prompt_dismissed_v1`, `printswift_active_hub_slug_v1`, `printswift_saved_interests_v1`, `printswift_dismissed_announcements_v1`, `printswift_banner_imp_` (prefix), `printswift-local-otp-secret` (fallback constant), `dd_listing_draft_*`, `ddoodle_ios_install_dismissed_v1`, `ddoodle_telemetry_sid_v1`, `dd_view_as_role`, `view_as_role`, `psl_view_as_role`, `psl_preview_hub_slug`.
- **DOM CustomEvents:** `printswift:map-settings-updated`, `printswift:app-settings-updated`, `printswift:platform-settings-updated`, `printswift:profile-updated`, `printswift:locale-changed`, `printswift:notifications-updated`, `printswift:translations-updated`, `printswift:reset-demo-data`, `printswift:focus-map-listing`, `printswift:unmount-overlays`, `printswift:pnd-orders-updated`, `printswift:app-config-updated`, `printswift:hub-switched`, `printswift:open-workspace-enquiries`.

---

## 9. v21a Security Baseline (Batch 1 P0 Closure)

> Source: `supabase/migrations/20261126_pass_v21a_p0_security_rls_and_schema_fixes.sql` (280 idempotent statements, wrapped in one transaction; verified by replaying all 62 migrations on Postgres 17 + PostGIS (PGlite), re-running v21a twice with 0 failures, and 38 role-impersonated behavioural checks). Functions marked "[v21a] Re-issued" are byte-for-byte copies of the latest live definition with explicitly commented patches.

### 9.1 Data Exposure Rules
- **`profiles`:** no anonymous reads; authenticated reads are row-scoped (own row, `is_pnd_admin`, `is_pnd_mediator`, owner → delegated staff via `_v21a_owner_can_view_staff_profile`). Public bylines/search use **`public_profiles`**. `app/user/[id]` never renders email/phone; `/vehicles/[id]` shows the vehicle's `contact_phone`/`operator_phone`, never the owner's private profile phone.
- **`subscription_plans`:** column `target_user_ids` is not selectable by `anon`/`authenticated` (column-level grants; `select('*')` is denied). Clients use **`get_visible_subscription_plans()`** (visible plans + `is_targeted_for_me`, never the array) and Superadmin screens use **`superadmin_list_subscription_plans()`**. Targeting checks inside RLS use `_v21a_plan_targets_user(plan_id, user_id)`. *(New columns added to `subscription_plans` later must be granted explicitly.)*
- **Vertical order OTPs:** `*_otp_display_for_customer` columns on `print_orders`/`shop_orders`/`restaurant_orders`/`resource_bookings` are always blanked by `vault_vertical_order_customer_otp_v21a`; the plaintext lives in `vertical_order_customer_otps` (customer-only RLS; `get_my_vertical_order_otp`, `get_my_print_collection_otp`). API create routes return the OTP in their response body; `ActivityPanel` hydrates from the vault.
- **Real estate contact:** `/listing/[id]` strips owner phone/email from the server payload unless `contact_reveal_policy = 'direct_call'` or the viewer's visit is `accepted` + `contact_revealed`.
- **`media_assets`:** the `00017` public `USING (true)` read policy is dropped.

### 9.2 Write-Path Locks
- Customers can no longer `INSERT` vertical orders/requests directly (`print_orders`, `shop_orders`, `restaurant_orders`, `restaurant_table_reservations`, `property_visit_requests`); `resource_bookings` inserts are operator-only; `pay_per_orders` inserts only via `submit_pay_per_order`. All creation goes through service-role API routes/RPCs.
- Customer `UPDATE` on `print_orders` cannot touch money/settlement/identity columns (`guard_vertical_order_customer_writes_v21a`); requesters may only cancel reservations/site visits (`guard_requester_cancel_only_v21a`).
- Delegated staff: listing `UPDATE` needs `can_edit_details`/`can_manage_media`; enquiries need `can_reply_enquiries` or the `enquiries` scope; catalogue inserts need `can_manage_catalogue` (stock/price updates also via `kitchen_shop_stock`); `listing_media` needs `can_manage_media`; review replies need `can_reply_reviews` (reply-only trigger). Staff cannot change `payment_mode`, `listing_vertical`, `root_key`, `hub_id`, verification flags, or any vertical `payment_policy` (shop UPI). Vertical operator helpers require the matching scope (`print_queue`, `booking_checkin`, `kitchen_shop_stock`, `property_visits`) and a live parent listing.
- Reviews require auth (`user_id DEFAULT auth.uid()`), no forged owner replies, no self-reviews; `featured_requests` inserts must be `submitted` with no reviewer fields (withdraw via `withdraw_featured_request`).
- `bind_media_assets` binds only the caller's own uploads to entities the caller may manage (`_v21a_can_manage_media_entity`).
- `create_vehicle_booking_with_intent` ignores the client fare: it recomputes from the vehicle's rates using `p_pricing_key` (`route:N`, `rate:hourly|daily|per_km`) and `p_estimated_km` (5–2000), and stamps `hub_id` on the booking and payment intent. The old 9-arg overload was dropped.

### 9.3 New RPCs (v21a)
`get_driver_active_orders()`, `get_visible_subscription_plans()`, `superadmin_list_subscription_plans()`, `get_my_vertical_order_otp(text, uuid)`, `emit_notification(uuid, text, text, text, text, jsonb, uuid)` (self, or admin/mediator → others; in-app relative `action_url` only), `withdraw_featured_request(uuid, text)`, `customer_request_cancellation(uuid, text)` (unpaid → cancel; UPI proof still unverified (`payment_submitted` / `pending_payment_confirm`) → status kept, cancellation note + `refund_requested` flagged in the mediator verification queue, duplicate requests blocked; funded → `disputed` refund request for the mediator), `get_pnd_dispatch_sla_breaches(integer DEFAULT 15)` (hub-scoped >15-minute unclaimed funded jobs), `lookup_user_for_delegation(text)` and `get_vehicle_booking_contacts(uuid[])` (v21a-r2: narrow owner lookups that replace direct reads of the row-scoped `profiles` table), plus helpers `staff_has_listing_grant`, `_staff_*`, `_v21a_*`.

### 9.4 Repaired / Re-issued Functions
`get_driver_available_jobs` (PostGIS lat/lng + `instructions`), `driver_update_trip_status` (unpaid release → `awaiting_payment`), `verify_delivery_otp` (assigned driver only), `mediator_verify_upi_payment` / `mediator_dispatch_driver` / `mediator_resolve_escrow_payout` (hub scope + escrow guards: refund/release require a verified payment — `payment_verified_at`, funded escrow status or succeeded intent — and release requires an assigned driver; vehicle refunds require verified or held escrow), `get_effective_entitlements` (resolves listing owner, lifetime subs, category scope), `has_active_{print,booking,commerce}_entitlement` + `has_active_real_estate_pro` (composable, owner-resolved, legacy `plan_scope` honoured), `review_pay_per_order` (exactly-once), `get_owner_workspace_summary` (real quota keys), `get_user_operational_hats` (IDOR guard), `superadmin_set_user_role` (`mediator`), `write_audit_log` (fills `actor_name`/`workspace`/`details`/`target_name`), `audit_partner_application_review`, `audit_listings_featured_v15c`, `guard_immutable_superadmin`, `enforce_profile_role_governance`, `guard_profile_sensitive_columns_v20b`, `guard_payment_intent_user_update` (trusted RPC context), `apply_bulletin_auto_verify_v17b` (never publishes unpaid drafts), `handle_new_enquiry_notification`, `purge_expired_delivery_pods`, `bind_media_assets`, `create_vehicle_booking_with_intent`, `is_{print,booking,commerce,real_estate}_operator_for`, `guard_staff_listing_mutations_v18a`. All public functions that call pgcrypto/PostGIS now pin `search_path` including `extensions` (fixes `verify_commerce_pickup_otp`, `generate_6digit_otp`).

### 9.5 Grants
`upsert_email_otp`, `verify_email_otp`, `create_atomic_resource_booking`, `cleanup_temporary_media_assets`, and internal `_v21a_*`/`_staff_*` helpers are `service_role`-only (helpers called from definer code). `staff_has_listing_grant`, `_v21a_is_hardcoded_super_admin_user`, `_v21a_owner_can_view_staff_profile` stay executable by `authenticated` (RLS/invoker triggers); `_v21a_plan_targets_user` by `anon`+`authenticated` (plan RLS).

### 9.6 Constraints & Indexes
`bulletins_status_check` adds `pending_payment`, `draft`, `pending_review`; `featured_requests` adds `expired`, `withdrawn`; unique `idx_bulletin_post_passes_active_utr_unique_v21a` on `upper(trim(upi_utr_ref))` for `pending_verification`/`available`/`used`; `notifications.type` defaults to `'system'` and `recipient_role` is nullable.

### 9.7 Known Follow-ups (Not in v21a)
- A full **fresh replay** of the historical chain still fails in older files unrelated to v21a/v21b (e.g., `00014_mega_seed` vs `reviews.author_name`, duplicate `profiles_role_check` adds in `phase61a`/`phase66a`, `phase72a` syntax at line 927, `r1b` seed ordering). v21a fixes the two replay hazards named in P0-21 (`00011`, `pass_r1a`) and both v21a/v21b are idempotent; a squashed baseline is recommended for new environments.
- `package-lock.json` was regenerated and synced in `v21b` (`npm install --package-lock-only` / `npm install`) so `npm ci` works cleanly.

---

## 10. v21b Role Solidification & Hub Manager Decoupling (Batch 2 P1 Closure)

> Source: `supabase/migrations/20261127_pass_v21b_p1_role_solidification_and_hub_manager.sql` (idempotent transaction-wrapped migration closing `P1-01..P1-20`).

### 10.1 Super-Admin & Hub Manager Decoupling
- **DB/Server-Authoritative Super-Admin (`v21b`):** Personal email addresses were removed from client-bundled TypeScript (`lib/auth/super-admin.ts`, `lib/auth/dev-test-accounts.ts`, `lib/validators.ts`, `lib/role-override.ts`, `lib/auth.ts`, `Header.tsx`, `app/profile/page.tsx`, `RoleToggleModal.tsx`). Super-Admin privilege is verified against `profiles.role === 'super_admin' || profiles.is_super_admin === true`, with optional server-only `process.env.SUPER_ADMIN_EMAILS` cross-check in `lib/auth-server.ts` / API routes.
- **Hub Manager Scoping (`P1-08`):** Added hub-scoped triage RPCs and RLS decoupling in `HubManagerWorkspace.tsx` & SQL (`hub_triage_suggested_category`, `hub_manager_verify_vehicle_listing`, `hub_manager_moderate_bulletin`, `escalated_disputes`), allowing Hub Managers to moderate local listings, suggested leaf categories, bulletins, vehicle stands, driver KYC, and escalated disputes strictly within their assigned `hub_id` (`audit_logs.workspace = 'hub_manager'`).

### 10.2 Media Compression, UTR Guard & Form Compliance (`P1-01..P1-20`)
- **Universal WebP Media Pipeline (`P1-04`):** Added `lib/media/image-compressor.ts` alongside `lib/media/pod-compressor.ts` so every client image upload (avatars `<= 150 KB`, PODs `<= 250 KB`, listing galleries / marketplace products / bulletin flyers `<= 350 KB`, 360° panoramas high-res bounded WebP) compresses before hitting `/api/media/upload`.
- **Canonical UTR Normalization & Replay Guard:** Added `lib/payments/utr.ts` (`normalizeUpiUtr`, `isValidUpiUtr`) across `OrderTrackerModal.tsx`, `UniversalPaymentModal.tsx`, `PayPerCheckoutModal.tsx`, and `/api/payments/submit-utr` alongside DB partial unique replay indexes.
- **Listing Verticals, Real Estate, Fleet & Bookings:**
  - `listings.service_details` & `listingVerticalProfiles.ts` partial-update guards (`P1-01`); `listing_real_estate_profiles` explicit `area_unit` (`sangam` / `sqft` / `sqm` / `acre`), `area_value`, and normalized `boundary_geojson` (`P1-02`); strict owner vs staff field locks inside `ListingEditorModal.tsx` (`P1-03`).
  - Driver `<FormModal />` + `<ConfirmDialog />` refactor (`P1-05`), `partner_applications.license_no` + 5-tier Churachandpur fleet activation (`P1-06`, `P1-07`: `Scooty`, `Cycle Rickshaw`, `E-Rickshaw`, `Mini Van`, `Pickup Truck` without Aizawl re-injection), and `preserve_upi_verified_v21b` / `guard_bulletin_youtube_entitlement_v21b` triggers (`P1-14`, `P1-15`).
  - Enquiry reply persistence via `reply_to_enquiry` + review flagging via `flag_listing_review` (`P1-12`), IST `reservedFor` formatting + E.164 phone checks (`P1-17`), `effectiveHandoverMode` / `'both'` `booking_mode` / owner-scoped enquiries & `trialing` subscriptions (`P1-18`), and `?hub=` query-param preservation (`P1-11`).

---

## 11. v22a Unified Notifications & Activity Engine (Batch 3 P2-01 Closure)

> Source: `supabase/migrations/20261127_pass_v22a_notifications_and_activity_engine.sql` (idempotent transaction-wrapped migration closing `P2-01` and `v21a` Decision #6).

### 11.1 Schema & Per-Category Mute Preferences
- **`public.notifications` Enrichment:** Added `category` (`'orders_bookings' | 'logistics_escrow' | 'enquiries_reviews' | 'moderation_kyc' | 'billing_trials' | 'team_staff' | 'system'`), `priority` (`'low' | 'normal' | 'high' | 'urgent'`), and `role_scope` (`'visitor' | 'owner' | 'staff' | 'driver' | 'mediator' | 'hub_manager' | 'advertiser' | 'super_admin'`) with CHECK constraints, composite index `idx_notifications_user_unread_category_created (user_id, is_read, category, created_at DESC)`, and `trg_v22a_sync_notification_row` preventing client tampering with ownership or content on `UPDATE`.
- **`public.profiles.notification_preferences`:** JSONB object (`push_enabled`, `email_enabled`, `orders_bookings`, `logistics_escrow`, `enquiries_reviews`, `moderation_kyc`, `billing_trials`, `team_staff`) synced directly with `/settings#notifications`.
- **Strict RLS & Realtime Publication:** `public.notifications` allows only `SELECT` and `UPDATE` where `user_id = auth.uid()` (zero client `INSERT` policy — only DB triggers and `SECURITY DEFINER` RPCs emit notifications). Both `public.notifications` and `public.property_visit_requests` are registered in `supabase_realtime`.

### 11.2 Unified Dispatcher, Triggers & Activity Feed RPCs
- **`_dispatch_notification_v22a(...)` & `emit_notification(...)`:** Internal `SECURITY DEFINER` dispatcher checks `profiles.notification_preferences` (skipping muted non-urgent categories while **always** delivering `'urgent'` safety, escrow, handover OTP, and SLA alerts), enforces relative in-app `action_url` (`^/` and not `^//`), and inserts into `public.notifications`. `emit_notification` delegates to `_dispatch_notification_v22a` while maintaining backward compatibility with 7-arg and 10-arg callers.
- **`mark_notifications_read(p_notification_ids uuid[] DEFAULT NULL, p_category text DEFAULT NULL)`:** `SECURITY DEFINER` RPC (`GRANT EXECUTE TO authenticated`) marking single, batch, or category-filtered notifications read for `auth.uid()`.
- **5 Core Role Handoff Trigger Groups (`AFTER INSERT OR UPDATE`):**
  1. *Orders, Bookings & Print:* `shop_orders`, `restaurant_orders`, `resource_bookings`, `print_orders` (`trg_fn_v22a_orders_and_bookings`).
  2. *Enquiries, Reviews & Property Visits:* `enquiries`, `reviews`, `property_visit_requests` (`trg_fn_v22a_enquiries_reviews_visits`, emitting instant `'Site Visit Approved — Owner Contact Unlocked!'` alert + Realtime refresh closing `v21a` Decision #6).
  3. *Pick N Drop & Vehicle Escrow:* `delivery_orders`, `vehicle_bookings` (`trg_fn_v22a_logistics_and_escrow`).
  4. *Moderation, Partner KYC & Suggested Leaves:* `listings`, `bulletins`, `partner_applications`, `categories` (`trg_fn_v22a_moderation_and_kyc`).
  5. *Billing, Pay-Per & Staff Delegation:* `pay_per_orders`, `user_subscriptions`, `staff_delegations` (`trg_fn_v22a_billing_and_team`).
- **`get_my_activity_feed(p_limit int DEFAULT 30, p_workspace text DEFAULT NULL)`:** `SECURITY DEFINER` RPC merging the caller's `public.activity_logs` and caller-authored `public.audit_logs` (using the exact 13-column `audit_logs` contract) in reverse chronological order without leaking other users' records.

### 11.3 Frontend Bell Inbox, Realtime Contact Reveal & Settings Wiring
- **`NotificationBell.tsx` + `NotificationInboxDrawer.tsx` (mounted in `Header.tsx`):** 44px+ touch target Bell trigger with live unread count pill subscribed via Supabase Realtime (`INSERT` & `UPDATE` on `notifications:user_id=eq.<uid>`), category filter chips (`All`, `Orders`, `Logistics & Escrow`, `Enquiries`, `Moderation`, `Billing`, `Team`), `Unread` toggle, `.dd-shimmer` skeleton loader, pulsing `'urgent'` priority indicator, relative IST timestamp (`Asia/Kolkata`), 1-tap deep-link navigation (auto-marking read), and category-aware **"Mark all read"**.
- **Live Real Estate Visit Contact Unlock (`RealEstateDetailClient.tsx` & `ActivityPanel.tsx`):** Subscribes via `useRealtimeTableRefresh('property_visit_requests', ...)` so owner acceptance immediately unlocks the `"Call Owner"` button without manual page reload.

---

## 12. v22b Public Pages Reflection, Routing, Back-Button & WhatsApp OpenGraph Cards (Batch 4 P2 Closure)

> Closes `P2-02`, `P2-03`, `P2-04`, `P2-08`, `P2-09`, `P2-10`, and `P2-12` in [`docs/AUDIT_FORMS_AND_ROLES.md`](AUDIT_FORMS_AND_ROLES.md).

### 12.1 LIFO Android Back-Button (`popstate`) & Body Scroll-Lock (`P2-03`)
- **`hooks/useModalLock.ts`:** Implements a centralized LIFO `modalBackStack` that pushes `{ __ddModalId: id }` onto `window.history.state` when any modal/drawer opens and intercepts browser/Android hardware `popstate` events to close the top-most active overlay instead of navigating away from the current page. When closed programmatically (X button, backdrop click, or Escape key), it pops the synthetic history entry cleanly via `window.history.back()`.
- **Universal Overlay Coverage:** Wired across `FormModal`, `ConfirmDialog`, `CustomSelectModal`, `AuthModal`, `ShareSheetModal`, `UniversalPaymentModal`, `GetFeaturedModal`, `OrderTrackerModal`, `CivicSummaryModal`, `NotificationInboxDrawer`, `Header` hamburger drawer, `UniversalAppSearch` mobile overlay, and the `/bulletin` detail modal.

### 12.2 Homepage Routing, Hamburger Drawer Hats & Public Deep-Link Parity (`P2-08`, `P2-09`, `P2-12`)
- **Zero Map Chrome on `/`:** `Header.tsx` mounts `#unified-header-discovery-slot` strictly when `isExploreUnifiedControlsVisible` (`pathname === '/explore'`), keeping the `/` landing DOM completely free of map controls or hidden discovery slots.
- **Canonical Deep Links & Onboarding CTAs:**
  - `List Your Business` routes directly to `/onboarding?track=business`; `Apply as Advertiser` routes guests to `/login?next=%2Fonboarding%3Ftrack%3Dadvertiser` (or `/workspace?hat=advertiser` for active advertisers).
  - Landing Featured Places cards link directly to `/listing/[id]`, Marketplace product cards link to `/listing/[listingId]` (with `/marketplace?hub=...&q=...` fallback), and Bulletin cards + `UniversalAppSearch` results link to `/bulletin?hub=...&post=[id]` (auto-opening the detail modal on `/bulletin` via `?post=` query param hydration).
  - `Header.tsx` mobile drawer includes `Advertiser Desk` (`/workspace?hat=advertiser`), `Dispatch Mediator Desk` (`/workspace?hat=mediator`), and `Apply as Bulletin Advertiser` (`/onboarding?track=advertiser`) with strict `min-h-[44px]` / `h-11 w-11` touch targets, and Landing footer navigation includes `/bookings`, `/vehicles`, `/pick-n-drop`, and `/civic`.
  - Removed redundant `<AppProvider>` wrappers from `app/profile/page.tsx`, `app/profile/edit/page.tsx`, and `app/settings/page.tsx`.

### 12.3 Public Soft-Expiry (`paid_until` & `expires_at`) & Dynamic WhatsApp OpenGraph Share Cards (`P2-02`, `P2-04`)
- **Soft-Expiry & Lifecycle Filtering (`P2-04`):** Enforced `paid_until IS NULL OR paid_until > now()`, `expires_at`, and `lifecycle_status = 'active'` across `app/page.tsx`, `LandingClient.tsx`, `lib/supabase/listings.ts` (`fetchPublishedListings`), `app/marketplace/page.tsx` (products, restaurant dishes & print shops), `UnifiedBookingsHub.tsx`, `VehiclesDirectoryClient.tsx`, `app/vehicles/[id]/page.tsx`, `UniversalAppSearch.tsx`, and `app/sitemap.ts` (including `/explore`, `/marketplace`, `/bookings`, `/vehicles`, `/bulletin`, `/civic`, and active `vehicle_listings`).
- **WhatsApp & Social OpenGraph Cards (`P2-02`):** Configured `metadataBase` and `/icons/icon-512x512.png` OpenGraph/Twitter card defaults in `app/layout.tsx`, guaranteed brand image fallback on `app/listing/[id]/page.tsx`, added dynamic `generateMetadata` on `app/vehicles/[id]/page.tsx` (vehicle title, fare summary, stand locality, and primary image), and exported server-side `openGraph` + `twitter` (`summary_large_image`) metadata across `/`, `/explore`, `/vehicles`, `/civic`, `/bookings`, `/marketplace`, `/bulletin`, `/about`, and `/contact`.

---

## 13. v23a All-Role Interactive Guides, Contextual Workspace Help (`?`) & Assistant Knowledge Sync (Batch 5 P2-14 Closure)

> Closes `P2-14` in [`docs/AUDIT_FORMS_AND_ROLES.md`](AUDIT_FORMS_AND_ROLES.md).

### 13.1 Single Canonical 8-Role Guide Registry (`lib/guides/role-guides.ts`)
- **Zero-Import Public Isolation:** `lib/guides/role-guides.ts` is a pure-data TypeScript module with **zero** imports from `components/workspaces/**` or `components/admin/**` so public routes (`/guides`, `AssistantWidget`) stay completely decoupled from workspace bundles.
- **Complete 8-Role Coverage:** Documents real, verified DD oodle workflows (`quickChecklist`, `workflows[]`, `rulesAndSafety[]`, `faqs[]`) for:
  1. `visitor` — Visitor & Customer (`/explore`, `/marketplace`, `/bookings`, `/vehicles`, `/bulletin`, `/civic`, offline active OTPs & post-UPI cancel/refund flow).
  2. `owner` — Business Owner (`/workspace?hat=owner`, 4-step `<ListingEditorModal />`, Sangam/Sq.Ft/Sq.M/Acre Real Estate polygons & Realtime site-visit contact reveal, L3 leaf suggestions, Default Free Tier + one-time trial + Pay-Per + Pro subscriptions, `@username` staff delegation).
  3. `staff` — Delegated Staff (`/workspace?hat=staff`, strictly scoped to owner-granted `permissions` and `vertical_scopes` across live orders, print jobs, room/venue check-ins, enquiries, and property visits; blocked from billing/UPI/ownership changes).
  4. `driver` — Pick N Drop & Fleet Driver (`/workspace?hat=driver`, online toggle, `driver_accept_job`, zero-secret `driver_verify_handover_otp` with 5-attempt lockout, `<= 250 KB` WebP POD upload to private 48h `delivery-pods`, and vehicle charter management).
  5. `mediator` — Dispatch Mediator (`/workspace?hat=mediator`, UTR verification against active replay indexes, driver assignment & >15m SLA breach monitoring, zero-secret milestone view, and `mediator_resolve_escrow_payout` release/refund/freeze).
  6. `hub_manager` — Hub Manager (`/workspace?hat=hub_manager`, hub-scoped via `is_hub_manager_for(hub_id)` & `hub_managers.profile_id` across partner KYC review with 120s signed URLs, listing/vehicle/bulletin moderation, suggested leaf triage via `hub_triage_suggested_category`, featured slots, Official PrintSwift counter, and `escalated_disputes`).
  7. `advertiser` — Advertiser & Seller (`/workspace?hat=advertiser`, bulletin flyers, marketplace items, Homepage/Explore featured requests via `GetFeaturedModal` & `withdraw_featured_request`, and `paid_until` soft-expiry renewals).
  8. `super_admin` — Super-Admin (`/admin` & `/workspace?hat=master_control`, dual-locked `is_super_admin()`, Homepage Container Studio, 11-root L1/L2/L3 Category Taxonomy & canonical leaf merges, Subscription Plans & Pay-Per Studio, Payment Feature Policies, Multi-Hub & Fleet Rate Matrix, Role Promotions via `superadmin_set_user_role`, and immutable 13-column `audit_logs`).

### 13.2 Interactive Public Role Guides Hub (`app/guides/page.tsx` + `app/guides/layout.tsx`)
- **Deep-Linkable & Role-Aware:** Supports `?role=<role_id>` and `?q=<search>`, defaulting to the signed-in user's active role (or `visitor` for guests) with a `"Your Role"` highlight badge on the horizontal 44px+ Role Switcher Strip.
- **Interactive Checklists & Expandable Workflows:** Persists per-role Quick-Start Checklist completion in `localStorage` (`ddoodle_role_guide_checklist_v23a`, showing `"X of Y completed"` progress + 1-tap Reset), renders expandable step-by-step workflow cards with numbered flow badges (`Step 1 -> Step 2 -> ...`) and 44px+ deep-link CTAs, highlights security/escrow guardrails, and provides instant search across either the active role or all 8 roles.
- **SSR OpenGraph & Entry Links:** Exported server-rendered OpenGraph & Twitter share card metadata in `app/guides/layout.tsx` and wired `/guides` links into `Header.tsx` drawer, `LandingClient.tsx` footer, `app/onboarding/page.tsx`, `app/profile/page.tsx`, `app/about/page.tsx`, and `app/sitemap.ts`.

### 13.3 Contextual In-Workspace Help Drawer & Assistant Sync (`components/guides/WorkspaceHelpDrawer.tsx`, `AssistantWidget.tsx`)
- **`<WorkspaceHelpDrawer />` & `<WorkspaceHelpButton />`:** Mounted in `WorkspaceNavShell.tsx`, `SuperadminNavShell.tsx`, and `WorkspaceHatShell.tsx`. Clicking the 44px+ `Role Guide` (`?`) button opens a themed slide-over drawer wired with `useModalLock(isOpen, onClose)` (supporting Escape key, body scroll lock, and Android hardware Back-button dismissal) displaying the active workspace hat's interactive checklist, top workflows, escrow/security rules, FAQs, and a direct link to `/guides?role=<active_hat>`.
- **Assistant & Tutorial Sync:** `components/shared/AssistantWidget.tsx` pulls role-aware quick-prompt chips, workflows, and FAQs directly from `lib/guides/role-guides.ts` (replacing outdated prototype copy), and `lib/tutorials/tutorial-registry.ts` aligns its `'workspace'` tour steps with the 8-role Hat Switcher and contextual `Role Guide` (`?`) drawer trigger.

---

## 14. v23b Strict Workspace Route/Bundle Isolation, Public Bundle Purity, DB Indexes & Dead-Code Cleanup (Batch 6 Final P2 Closure)

> Closes `P2-05`, `P2-06`, `P2-07`, `P2-11`, and `P2-13` in [`docs/AUDIT_FORMS_AND_ROLES.md`](AUDIT_FORMS_AND_ROLES.md), completing **62/62** audit items (`28/28 P0`, `20/20 P1`, `14/14 P2`).

### 14.1 Physical `/workspace/<hat>` & `/admin` Route Splitting & Server-Side Role Guards (`P2-05`)
- **Eliminated Monolithic `WorkspaceHatShell.tsx`:** Removed `components/workspaces/WorkspaceHatShell.tsx` and split every role workspace into its own isolated App Router route segment:
  - `/workspace/owner` (`app/workspace/owner/page.tsx` → `OwnerWorkspaceRouteClient.tsx` → `dynamic(() => import('@/components/workspaces/OwnerStaffWorkspace'))`)
  - `/workspace/staff` (`app/workspace/staff/page.tsx` → `StaffWorkspaceRouteClient.tsx` → `dynamic(() => import('@/components/workspaces/StaffWorkspace'))`)
  - `/workspace/driver` (`app/workspace/driver/page.tsx` → `DriverWorkspaceRouteClient.tsx` → `dynamic(() => import('@/components/workspaces/driver/DriverWorkspace'))`)
  - `/workspace/mediator` (`app/workspace/mediator/page.tsx` → `MediatorWorkspaceRouteClient.tsx` → `dynamic(() => import('@/components/workspaces/mediator/MediatorWorkspace'))`)
  - `/workspace/hub` (`app/workspace/hub/page.tsx` → `HubWorkspaceRouteClient.tsx` → `dynamic(() => import('@/components/workspaces/HubManagerWorkspace'))`)
  - `/workspace/advertiser` (`app/workspace/advertiser/page.tsx` → `AdvertiserWorkspaceRouteClient.tsx` → `dynamic(() => import('@/components/workspaces/advertiser/AdvertiserWorkspace'))`)
  - `/admin` (`app/admin/page.tsx` → `AdminWorkspaceRouteClient.tsx` → `dynamic(() => import('@/components/workspaces/AdminWorkspace'))`)
- **Edge & Server Role Guards (`middleware.ts` & `lib/auth/workspace-guard.ts`):**
  - `middleware.ts` protects `/admin/:path*` and `/workspace/:path*`, redirecting unauthenticated visitors without a Supabase session cookie (`sb-access-token` synced by `lib/auth.ts` or `@supabase/ssr` `sb-*-auth-token`) to `/login?next=<encoded_path>`.
  - `requireWorkspaceAccess(allowedHats, nextPath)` resolves the authenticated user on the server via `get_user_operational_hats` + `isVerifiedSuperAdmin()`, redirecting unauthenticated requests to `/login?next=...` and unauthorized hats to `/workspace?denied=<hat>`.
- **Zero-Workspace-Import `/workspace` Dispatcher & `<WorkspaceRouteHeaderBar />`:**
  - `app/workspace/page.tsx` is a pure Server Component with **zero** imports from `components/workspaces/**` or `components/admin/**`. Legacy `?hat=<hat>` query links redirect server-side (`?hat=owner` → `/workspace/owner`, `?hat=hub_manager` → `/workspace/hub`, `?hat=super_admin|admin|master_control` → `/admin`), while visiting `/workspace` renders the lightweight Workspace Hat Launcher.
  - `components/workspaces/shared/WorkspaceRouteHeaderBar.tsx` renders 44px+ Next.js `<Link>` tabs across the caller's authorized hats so switching hats performs a clean App Router route transition that unmounts the previous workspace and tears down its Realtime channels and intervals.

### 14.2 Public Visitor Bundle Purity & Sub-Tab Dynamic Chunking (`P2-05`, `P2-06`, `P2-07`)
- **Public Route Isolation:**
  - `components/AppShell.tsx` loads `DiscoveryWorkspace` and `CategoryDetailView` via `next/dynamic(..., { ssr: false })` strictly on `/explore`, and prunes ~450 lines of dead legacy internal SPA views (`saved`, `activity`, `workspace`, `profile` 12-role demo switcher, and reset modal).
  - `app/bulletin/page.tsx` loads `BulletinComposerModal` via `next/dynamic(..., { ssr: false })` only when `isComposerOpen` is true (keeping `MapCoordinatePicker` & `terra-draw` out of initial `/bulletin` visitor loads).
  - `components/home/LandingClient.tsx` loads `GetFeaturedModal` via `next/dynamic(..., { ssr: false })` only when `featuredModalOpen` is true.
- **Intra-Workspace Dynamic Chunking & Deduplication (`P2-05`, `P2-06`):**
  - `MasterControlConsole.tsx` (16 sub-tabs), `AdminWorkspace.tsx` (13 sub-tabs), `HubManagerWorkspace.tsx` (8 governance panels), and `OwnerStaffWorkspace.tsx` (10 vertical managers + `ListingEditorModal`) load all sub-tab modules via `next/dynamic(..., { ssr: false })` with `.dd-shimmer` skeletal loaders.
  - `AdminWorkspace.tsx` consolidates `users_roles` onto the single live Supabase Role & Team Manager (`MasterControlConsole controlledSubTab="users_drivers_managers"`), `subscription_plans` onto `SubscriptionPlansBuilder`, and `categories_icons` onto the 3-level `CategoryBuilder`, eliminating all dead Zustand-only prototype blocks (`verificationRequests`, `moderationCases`, `dynamicFields`, `geographic` stub, and duplicate `settings` stub).
- **15 Dead/Duplicate Files Removed (`P2-07`, `P2-13`):** Deleted `components/real-estate/PanoramaViewer360.tsx` (unified into `components/verticals/Panorama360Viewer.tsx`), `components/workspaces/ListingEditor.tsx`, `components/workspaces/OwnerWorkspace.tsx`, `components/workspaces/OwnerEntitlementBanner.tsx`, `components/auth/PhoneCountryInput.tsx`, `components/layout/BottomNav.tsx`, `components/discovery/InteractiveVectorMap.tsx`, `components/assistant/AssistantWidget.tsx`, `components/ui/BrandLogoStatus.tsx`, `components/bulletin/BulletinEditor.tsx`, `components/workspaces/superadmin/ComingSoonBuilderCard.tsx`, `components/workspaces/master-control/NestedCategoriesTab.tsx`, `components/workspaces/shared/MapCoordinatePicker.tsx`, `components/shared/MediaUploader.tsx`, and `components/shared/NotificationDropdown.tsx`.

### 14.3 Composite Indexes, Hosted-Supabase `REVOKE FROM PUBLIC` Sweep & Refund API (`P2-11`)
- **Migration #66 (`supabase/migrations/20261127_pass_v23b_indexes_revoke_and_refund_hygiene.sql`):**
  - Adds `idx_audit_logs_actor_workspace_created_v23b` on `public.audit_logs (actor_id, workspace, created_at DESC)` and `idx_pay_per_orders_target_status_v23b` on `public.pay_per_orders (target_table, target_id, status)`.
  - Upgrades `public.mediator_resolve_escrow_payout(p_booking_id uuid, p_action text, p_reason text DEFAULT NULL, p_refund_utr_ref text DEFAULT NULL)` to persist manual UPI / Razorpay refund UTR references across `delivery_transactions.gateway_payload`, `payment_intents.refund_notes`, `delivery_order_events.payload`, and `audit_logs.metadata`.
  - Executes a hosted-Supabase safe `DO $$` loop over `pg_proc` revoking `PUBLIC` execute on all app-owned `SECURITY DEFINER` functions in `public` (filtering out extension-owned functions via `pg_depend.deptype = 'e'` and `pg_has_role(current_user, p.proowner, 'MEMBER')` per `AGENTS.md` §3.8).
- **Escrow Refund Endpoint (`POST /api/payments/refund`):** Validates caller JWT, optionally initiates an automated Razorpay refund when `razorpayPaymentId` + server Razorpay credentials are present, and delegates settlement & audit logging to `public.mediator_resolve_escrow_payout`.

### 14.4 Legacy `00002` / `00005` Sub-Tables Deprecation & Archive Roadmap (`P2-13`)
- **Live Canonical Vertical Profile Tables (Phases 71a–75a):** All live reads and writes use `public.listing_print_profiles` (`71a`), `public.listing_civic_profiles` (`72a`), `public.listing_hotel_profiles` & `public.listing_booking_resources` (`73a`), `public.listing_shop_profiles` & `public.listing_restaurant_profiles` (`74a`), and `public.listing_real_estate_profiles` (`75a`), alongside `public.listings.service_details` (`v21b`) for `general` listings.
- **Deprecated Early-Prototype Tables (`00002_create_full_schema.sql` & `00005_sync_frontend_fields.sql`):**
  - Early 1:1 sub-tables from `00002` (`real_estate_listings`, `business_listings`, `service_listings`, `public_interest_listings`) and prototype moderation queues from `00005` (`verification_requests`, `moderation_cases`) have **zero** active frontend or RPC writers as of `v23b` (following deletion of `ListingEditor.tsx` and the Zustand prototype blocks in `AdminWorkspace.tsx`).
  - **Safe Archive Policy:** Tables remain untouched in historical migrations `00002`/`00005` so sequential migration replay (`00001` → `v23b`) stays 100% deterministic; no new code or queries may reference them.

---

## 15. v24a Production Stabilization Pass (`/admin` Unblock, Single Superadmin, Role-Gated Guides, Self-Clearing Live Badges & Google OAuth Account Merge)

> Source: `supabase/migrations/20261128_pass_v24a_single_superadmin_google_merge_and_badges.sql` (Migration #67).

### 15.1 Single Hardcoded Primary Superadmin & `/admin` Bootstrap Stabilization
- **Primary Superadmin Allowlist (`thangboiahi@gmail.com` ONLY):** Scrubbed `homeautomation.dd@gmail.com` from `lib/auth/super-admin.ts`, `lib/auth.ts`, `lib/auth/workspace-guard.ts`, `docs/SYSTEM_BIBLE.md`, and DB helper `public.is_hardcoded_super_admin_email(p_email text)` via Migration #67 (idempotently demoting any legacy secondary superadmin profile to `visitor` with an `audit_logs` entry and keeping `enforce_profile_role_governance()` safe for direct SQL migrations).
- **Fixed `/admin` Loading Hang:**
  - `lib/auth/workspace-guard.ts` and `lib/auth.ts` no longer select nonexistent `profiles.is_super_admin` as a broken query dependency, resolving superadmin privileges cleanly via `profiles.role` + `isVerifiedSuperAdmin()`.
  - `MasterControlConsole.tsx` fixes the `!isSupabaseConfigured` function-reference truthy bug (now invokes `!isSupabaseConfigured()`), wraps bootstrap fetches in `try/catch/finally`, and exposes an inline error + **Retry** button.
  - `AdminWorkspace.tsx` wraps `actualDbRole` and bootstrap fetches (`Promise.allSettled` + `finally`) with an inline `role="alert"` Retry banner and memoizes `localPendingCounts` passed to `<CommandCenterOverview />` to eliminate continuous child re-render/reload loops.

### 15.2 Strictly Role-Gated Interactive Guides & Assistant (`lib/guides/role-guides.ts`)
- **Role-Scoped Guide Resolution (`getAllowedGuideRoles(userContext)`):**
  - Visitors / non-privileged users see **only** `'visitor'` guides (plus `'advertiser'` if they have active bulletins/advertiser context); operational roles (`owner`, `staff`, `driver`, `mediator`, `hub_manager`, `advertiser`) see **only** `'visitor'` + their own granted operational hats; only `super_admin` sees all 8 roles.
  - Applied across `app/guides/page.tsx` (silent `?role=` clamping + role-filtered search + single-role switcher suppression), `components/guides/WorkspaceHelpDrawer.tsx` (`authorizedRoles` prop + `useAuth()` clamping fallback), `components/shared/AssistantWidget.tsx` (`getAssistantTopicsForAllowedRoles` + scoped welcome text), `Header.tsx` (hides `"8 Roles"` badge for non-superadmins), and `lib/tutorials/tutorial-registry.ts`.

### 15.3 Unified Self-Clearing Live Badges (`get_my_actionable_badges()` & `dd:badges:refresh`)
- **Server-Side Unresolved Counter RPC (`public.get_my_actionable_badges()`):** `SECURITY DEFINER` RPC (`REVOKE FROM PUBLIC, anon`, `GRANT TO authenticated`) computing strictly unresolved/in-flight counts scoped to `auth.uid()` and granted roles (`notifications`, `activity_active`, `bookings_customer`, `owner_orders`, `owner_bookings`, `owner_print`, `owner_enquiries`, `advertiser_actionable`, `driver_actionable`, `mediator_actionable`, `hub_moderation`, `admin_actionable`, and `admin_breakdown`).
- **Event Bus & Real-Time Self-Clearing (`lib/badges/badge-bus.ts` + `lib/hooks/useLiveNavBadges.ts`):**
  - Coordinates instant cross-component refreshes via `dd:badges:refresh` (`emitBadgesRefresh`), `storage`, and Supabase Realtime listeners.
  - Auto-clears badges on mutation resolution across `lib/supabase/notifications.ts`, `lib/hooks/useAppStatus.ts` (`setAppStatus('success')`), `AdminWorkspace.tsx`, `HubManagerWorkspace.tsx`, `OwnerStaffWorkspace.tsx`, `AdvertiserWorkspace.tsx`, `DriverWorkspace.tsx`, `PayPerMonetizationStudio.tsx`, `app/bulletin/page.tsx` (`dd_last_seen_bulletin_at` on view), and `ShopStorefrontClient.tsx` / `RestaurantMenuClient.tsx` (`dd_cart_count` synced live and cleared on order submission).
  - Removed static total-row counts (such as total users/listings/logs) from `AdminWorkspace.tsx`, `HubManagerWorkspace.tsx`, `OwnerStaffWorkspace.tsx`, and `AdvertiserWorkspace.tsx`; badges render only when actionable counts `> 0`.

### 15.4 Google OAuth ↔ Existing Email/Password Account Merge & Identity Linking
- **Trigger Hardening (`public.handle_new_user_v20b`):** `AFTER INSERT OR UPDATE OF raw_user_meta_data, email ON auth.users` uses `ON CONFLICT (id) DO UPDATE`, preserves existing `role`, `username`, `phone`, `preferred_locality`, `onboarding_completed_at`, and `trial_used_at`, fills empty `full_name`/`avatar_url`/`email` only, and handles `unique_violation` cleanly.
- **Callback & UI Linking (`app/auth/callback/route.ts`, `AuthModal.tsx`, `app/profile/edit/page.tsx`):**
  - `/auth/callback` inserts a minimal `profiles` row only when absent, routes returning users straight to `safeNext` without re-onboarding, and maps `access_denied` / `identity_already_exists` errors cleanly.
  - `AuthModal.tsx` clarifies same-email Google sign-in and displays granular OAuth/conflict errors.
  - `app/profile/edit/page.tsx` (`#security`) inspects `supabase.auth.getUserIdentities()` to show **"Google Connected"** (+ linked Google email) or a 44px+ **"Connect Google Account"** action using `supabase.auth.linkIdentity({ provider: 'google', ... })`.

---

## 16. v24b & v24c OAuth Origin Resolution, Real-Time Badges & Listing Cards / Mini-Map / Detail Page Renovation

### 16.1 Proxy-Safe OAuth Origin Resolution, Password Setup & Live Badge Broadcast (`v24b`)
- **Proxy-Safe Public Origin (`lib/auth/resolve-public-origin.ts` & `app/auth/callback/route.ts`):** Resolves `x-forwarded-proto` + `x-forwarded-host` (filtering out internal `0.0.0.0` / `127.0.0.1` container bindings) before falling back to `NEXT_PUBLIC_SITE_URL`, preventing `0.0.0.0:3000` redirect failures behind reverse proxies.
- **Google OAuth Optional Password Setup (`app/onboarding/page.tsx`):** Google-only sign-ups (`?oauth=google`) see an optional password + confirm-password section (`PASSWORD_REGEX` validated) inside `/onboarding` step 1 so users can enable email+password login alongside Google OAuth in a single pass.
- **Cross-Tab Real-Time Badge Sync (`lib/badges/badge-bus.ts` & `lib/hooks/useLiveNavBadges.ts`):** Combines `window` CustomEvents (`dd:badges:refresh`), `BroadcastChannel('dd_live_badges_v24b')`, `localStorage`, and debounced Supabase Realtime subscriptions across operational tables (`enquiries`, `shop_orders`, `restaurant_orders`, `print_orders`, `resource_bookings`, `delivery_orders`, `vehicle_bookings`, `property_visit_requests`, `pay_per_orders`, `partner_applications`).

### 16.2 Shared Interactive Mini-Map, Vertical-Synced Cards, Rich Share Cards & Detail Page (`v24c`)
- **Shared Interactive Mini-Map (`components/maps/ListingLocationMap.tsx`):**
  - **Marker Mode:** Renders the listing's exact pin (or ~120m approximate privacy circle when `showExactPin === false`), locality pill, live GPS/anchor distance badge, 1-tap **"Get Directions"** button (Google Maps deep link), and **"Explore Map"** link.
  - **Polygon Mode (Real Estate):** Automatically normalizes `boundaryPolygon` / GeoJSON `boundary_geojson` vertices, renders the themed parcel polygon on Google Maps (with auto-fit bounds) or vector SVG fallback, and displays formatted Manipur *Sangam* / sq.ft / Acre area + **Patta Verified** overlay badge.
- **Renovated Listing Cards, Vertical Map Cards & Summary Modals (`components/discovery/**`, `components/verticals/**`):**
  - `ListingCard.tsx` and `SelectedListingCard.tsx` feature owner avatar fallback (`onError` → owner initials badge), thumbnail distance pill, verified badge, rating pill, vertical-aware metadata chips (`shop_catalogue`, `restaurant_food`, `print_digital`, `booking_venue`, `hotel_stay`, `real_estate`, `public_civic`, `general`), and a unified 44px+ bottom action row (**Share**, **Save/Bookmark**, **Locate**, **Pick N Drop**, and **1-tap vertical primary CTA**).
  - Updated all 6 vertical map cards (`ShopMapCard`, `RestaurantMapCard`, `BookingMapCard`, `HotelMapCard`, `RealEstateMapCard`, `CivicMapCard`) and all summary modals (`SummaryModalRegistry`, `ShopSummaryModal`, `RestaurantSummaryModal`, `BookingSummaryModal`, `RealEstateSummaryModal`) with `useModalLock` Android Back-button dismissal, `.dd-shimmer` loaders, 44px+ controls, rich Share triggers, and embedded `<ListingLocationMap compact />`.
- **Rich Share Preview Card (`components/ui/ShareSheetModal.tsx`, `components/ui/ShareButton.tsx`, `lib/utils/share.ts`):**
  - Pre-fills a visual **Share Preview Card** (`data-testid="share-preview-card"`) showing cover image thumbnail (or monogram fallback), verified badge, vertical/category badge, rating pill, title, locality, price badge, and URL strip, paired with 44px+ 1-tap **WhatsApp Share**, **Copy Link**, **More Apps** (`navigator.share`), **SMS**, and **QR Code** actions.
- **Renovated Listing Detail Page (`app/listing/[id]/page.tsx` & `components/listing/ListingDetailHeroClient.tsx`):**
  - Swipeable **Photo Gallery** with thumbnail strip, counter, prev/next controls, fullscreen lightbox (`useModalLock`), and dedicated **360° Panorama Viewer** tab (`<Panorama360Viewer />`) when panorama scenes exist.
  - Accessible 44px+ **Action Bar** (Call, WhatsApp, Directions, Pick N Drop, Save, and rich **Share**), vertical-synced interactive modules with safe profile fallbacks, embedded `<ListingLocationMap />`, and an **Organic Cross-Linking** hub connecting related Marketplace items, Owner's active Bulletins (`/bulletin?post=...`), Pick N Drop dispatch, and `/explore?vertical=...&category=...` breadcrumbs.

### 16.3 Sprint `v25a` End-to-End Listing Experience Renovation
- **Dynamic Theme-Aware Shared Map (`components/maps/ListingLocationMap.tsx` & `components/maps/ListingLocationMapDynamic.tsx`):**
  - Dynamic `ssr: false` wrapper (`DynamicListingLocationMap`) with `.dd-shimmer` fallback used across all expanded Summary Modals, `/listing/[id]`, `/vehicles/[id]`, and `/bulletin` detail modals.
  - Reactively tracks dark/light mode (`MutationObserver` + Google Maps `colorScheme`), renders vertical-themed pin visuals across all 8 verticals + `vehicle` + `bulletin`, live GPS/anchor distance via `useAppStore().customDefaultCenter`, 44px+ Zoom In / Zoom Out / Recenter controls, Real Estate GeoJSON/polygon `google.maps.Polygon` + `map.fitBounds()` auto-fit with *Sangam*/sq.ft/Acre & Patta pills, and 1-tap **Get Directions**.
- **Zero-Overlap Listing Cards & Selected Map Cards (`ListingCard.tsx`, `SelectedListingCard.tsx`, `LandingLaunchpadSections.tsx`, `app/marketplace/page.tsx`, `UnifiedBookingsHub.tsx`):**
  - Universal `360°` badge detection across all verticals (`panoramas_360`, `listingMedia`, `realEstateDetails`), thumbnail Verified overlay, `line-clamp-2` titles, resilient `onError` avatar initials fallback, vertical highlights (`Express 30m`, `Open Now`, `Pure Veg`, `Plot Map`, `Patta`, `24×7 Helpline`), `flex-wrap` mobile action bars, and rich `<ShareButton />` / `openShareSheet` triggers everywhere.
  - `SelectedListingCard` adds direct **Details** (`/listing/[id]`) link alongside primary vertical CTA and **Summary**.
- **Unified Expanded Summary Modals (`components/verticals/SummaryMediaStrip.tsx`, `SummaryModalRegistry.tsx`, `BookingSummaryModal.tsx`, `HotelSummaryModal.tsx`, `ShopSummaryModal.tsx`, `RestaurantSummaryModal.tsx`, `RealEstateSummaryModal.tsx`, `CivicSummaryModal.tsx`):**
  - Shared `<SummaryMediaStrip />` renders a compact swipeable photo strip + conditional `360° Tour` deep-link (`/listing/[id]#media-360`) and returns `null` cleanly when absent.
  - All 7 summary modals embed `<DynamicListingLocationMap compact />`, enforce 44px+ touch targets, `.dd-shimmer` skeletons, `useModalLock`, capability-aware CTAs (`resolveListingLiveCapabilities`), rich `openShareSheet`, and clear **Open Full Page →** navigation.
- **Full Item Detail Page & Fullscreen Lightbox (`app/listing/[id]/page.tsx` & `components/listing/ListingDetailHeroClient.tsx`):**
  - `ListingDetailHeroClient` wires **Share** to `<ShareSheetModal />` (replacing raw `navigator.share`), adds a portaled **Fullscreen Lightbox Modal** (`useModalLock`, Escape & Left/Right arrow navigation, 44px+ controls), supports `#media-360` deep-linking, and guards `ownerAvatar` with an initials fallback.
  - `/listing/[id]` renders clickable L1 → L2 → L3 breadcrumbs on mobile and desktop, wraps `<DynamicListingLocationMap listingVertical={effectiveRootKey} />` in a **Location, Hours & Logistics** card with operating hours, address, Directions, and pre-filled **Book Pick N Drop**, and adds a **Nearby & Similar Listings** strip honoring `paid_until` soft-expiry.

### 16.4 Sprint `v25b` Critical Foundation Stabilization
- **Unified `@supabase/ssr` Auth Storage & Account-Switch Hygiene (`lib/supabase/client.ts`, `middleware.ts`, `lib/auth-server.ts`, `lib/auth.ts`, `components/AppShell.tsx`, `components/auth/AuthModal.tsx`):**
  - Switched browser Supabase client to singleton `createBrowserClient` (`@supabase/ssr`) so client sign-in/OAuth/refresh/sign-out share identical `sb-*` HTTP cookies with `middleware.ts`, `app/auth/callback/route.ts`, `lib/auth-server.ts`, and `lib/auth/workspace-guard.ts`.
  - Added `clearLegacySupabaseLocalStorage()` invoked on login/signup/OAuth/sign-out/account-switch, scoped `printswift:optimistic-profile` strictly to `userId`, eliminated cross-account `...prev` state bleed in `lib/auth.ts`, and triggered `router.refresh()` on `printswift:auth-changed` + `window.location.replace('/')` on `SIGNED_OUT`.
- **Non-Blocking Workspace Transitions & Timeout Recovery (`app/loading.tsx`, `app/workspace/loading.tsx`, `app/admin/loading.tsx`, `components/ui/AppBrandLoader.tsx`, `lib/auth/workspace-guard.ts`, `components/workspaces/DriverWorkspace.tsx`):**
  - Switched root `app/loading.tsx` to non-blocking `inline` mode, lowered fullscreen loader `z-index` below Header, added 4.5s/5s delayed escape controls (**Retry**, **Go to Home**, **Explore Map**), added dedicated `.dd-shimmer` skeletons for `/workspace/*` and `/admin`, bounded `workspace-guard.ts` auth & DB queries to 5s timeouts, wrapped all 7 workspace route clients in `<GlobalErrorBoundary />`, and fixed `!isSupabaseConfigured()` in `DriverWorkspace.tsx`.
- **Hydration & Dynamic Loader Hardening (`components/navigation/Header.tsx`, `components/navigation/BottomNav.tsx`, `components/maps/ListingLocationMapDynamic.tsx`, `components/AppShell.tsx`):**
  - Gated all client-only auth/role/badge/explore-slot attributes in `Header` (`data-unified-header="true"`) and `BottomNav` behind `useHydrated()` (`isMounted`) so SSR HTML and initial client render match deterministically.
  - Wrapped `DynamicListingLocationMap` in a plain client component returning `{ default: mod.ListingLocationMap }` and normalized `AppShell` `dynamic(...)` loaders (`DiscoveryWorkspace`, `CategoryDetailView`) to `{ default: ... }` to eliminate `Cannot read properties of undefined (reading 'call')` errors.
  - Removed leftover `isCenterUtility` from `BottomNav` so all 5 mobile tabs (`Home`, `Explore`, `Bookings`, `Shop & Food`, `Bulletin`) share identical flat inactive styling and highlight only the active route.
- **Universal Error Boundaries (`app/error.tsx`, `app/global-error.tsx`, `components/shared/GlobalErrorBoundary.tsx`):**
  - Added Phase 45 route & root error boundaries with 44px+ **Try Again**, **Go to Home**, and **Explore Map** recovery controls.
- **Turfs & Sports in `/bookings` Hub (`app/bookings/page.tsx`, `components/bookings/UnifiedBookingsHub.tsx`):**
  - Broadened the published/active listings query to include `sports` / turf / futsal / football / badminton / arena listings alongside `booking_venue`, added a dedicated **"Turfs & Sports"** (`turfs`) tab, and preserved Turfs without pre-seeded `listing_booking_resources` via an instant **"Book / Enquire →"** (`/listing/[id]#enquire`) fallback alongside live slot booking (`/listing/[id]/book`).

### 16.5 Sprint `v25c` Sleek End-to-End Listing Experience Renovation
- **Unified Auto-Scrolling Photo Gallery + Lightbox + 360° Slot (`components/discovery/ListingMediaGallery.tsx`):**
  - Shared across all Expand Summary sheets and `/listing/[id]` (`ListingDetailHeroClient.tsx`).
  - Features 4s auto-scroll when `images.length > 1` (respecting `useReducedMotion()`), instant pause on hover/touch/manual interaction/lightbox/360°, touch swipe support, 44px+ prev/next controls, dot indicators, `"1 / N"` counter, per-URL `onError` removal + themed artwork fallback when no photos load, portaled Fullscreen Lightbox wired with `useModalLock`, and a seamless `"360° View"` pill dynamically loading `<Panorama360Viewer />` (omitted when no 360° scenes exist).
- **Guaranteed Real Estate Polygon Rendering (`components/maps/ListingLocationMap.tsx`, `lib/supabase/listings.ts`, `lib/types.ts`):**
  - Propagates `listings.boundary_geojson` onto `Listing` alongside `listing_real_estate_profiles.boundary_geojson`, `vertical_summary.boundary_geojson`, and `boundaryPolygon` (`secondaryBoundaryGeoJson` prop).
  - Normalizes GeoJSON `Polygon`, `MultiPolygon` (all outer rings), `Feature`, `FeatureCollection`, `{ lat, lng }[]`, `[lng, lat][]`, stringified JSON, and WKT `POLYGON((...))`, renders polygons unconditionally whenever valid rings exist (even when `showExactPin === false`), reliably fits bounds on mount/`idle`/modal refit, displays the Manipur *Sangam*/sq.ft + Patta Verified overlay badge, includes `internalUsageAttributionIds`, and pairs 1-tap **Pick N Drop** alongside **Directions**.
- **Unified Expand Summary Sheet Across All 8 Verticals (`components/discovery/ListingSummarySheetShell.tsx` + `components/verticals/**`):**
  - Consolidates `RealEstateSummaryModal`, `HotelSummaryModal`, `BookingSummaryModal`, `RestaurantSummaryModal`, `ShopSummaryModal`, `CivicSummaryModal`, and `SummaryModalRegistry` (`print_digital`, `general`) onto one Phase 45 bottom-sheet/drawer shell with `useModalLock`, full-bleed rounded `<ListingMediaGallery />`, floating Save/Share/Close controls, tight identity/specs header, embedded `<DynamicListingLocationMap compact />`, and sticky bottom CTA footer (`44px+` touch targets + safe-area padding).
- **Zero-Clutter Cards, Renovated `/listing/[id]` & Hardened `<ShareSheetModal />`:**
  - Refined `ListingCard` (inline distance pill, URL-keyed resilient avatar fallback, enriched Share payload), `SelectedListingCard` (full-width title row on 360px phones + 2-row 44px+ bottom actions), `LandingClient` (Phase 45 tokens + compact `<ShareButton />` on Featured & Marketplace cards), `UnifiedBookingsHub` (resilient thumbnail `onError` fallback), `/listing/[id]` (`ListingDetailHeroClient` powered by `<ListingMediaGallery />` + responsive 2-column desktop overview card + guaranteed polygon prop), and `ShareSheetModal` (URL-keyed `failedImageUrl` recovery + safe-area padding).

## 17. v26a Critical Functional & DB Stabilization and v26b UI/UX Polish

### 17.1 Sprint `v26a` — Critical Functional & DB Stabilization
- **Migration `20261129_pass_v26a_fix_staff_column_and_superadmin_lock.sql`:** `public.staff_delegations` stores the delegated user in **`staff_id`** (never `staff_user_id`). `_notify_listing_operators_v22a` (AFTER INSERT/UPDATE triggers on `shop_orders`, `restaurant_orders`, `resource_bookings`, `print_orders`, `enquiries`, `reviews`, `property_visit_requests`) and `trg_fn_v22a_billing_and_team` now read `staff_id`, fixing the checkout crash `column sd.staff_user_id does not exist`. `is_hardcoded_super_admin_email()` allows **`thangboiahi@gmail.com` only**; `homeautomation.dd@gmail.com` is demoted to `visitor`. `profiles.is_super_admin` is a **generated** column (`role = 'super_admin'`) and must never be written directly. The demotion runs with every enabled `enforce_profile_role_governance` trigger temporarily disabled and then re-enabled inside the same transaction; the function itself is unchanged.
- **Full sign-out:** `POST /api/auth/signout` (`app/api/auth/signout/route.ts`) calls `supabase.auth.signOut()` on an `@supabase/ssr` server client and expires every `sb-*` cookie plus `view_as_role` / `dd_view_as_role` / `psl_view_as_role` / `preview_hub_slug` / `active_hub_slug` in both `SameSite=Lax` and `SameSite=None; Secure; Partitioned` forms. `useAuth().signOut()` (`lib/auth.ts` + `lib/auth/full-signout.ts`) runs `signOut({ scope: 'local' })`, calls the server route, wipes the auth/profile/role/OTP storage keys (UI preferences are kept), then calls `window.location.replace('/')`.
- **Print orders (`components/print-orders/PrintOrderClient.tsx`):** the live `FileList` is copied to an array before `input.value = ''` is reset (this was why uploads did nothing). Photos accept `image/*` plus HEIC/HEIF. An always-visible **Print Settings** panel (Color/B&W, Single/Duplex, A4/A3, Copies, Pages All/Custom, Spiral Binding, Lamination, Staple, Special Instructions) applies to every attached file and drives the live quote. Staple and the instructions are sent as `customerInstructions`.
- **Pick N Drop (`DiscoveryWorkspace`):** tapping a listing pin, or confirming the crosshair within ~30 m of a marker, locks that listing in as Point A/B. `X` resets A, B, the route and the parcel prefill (`handleResetAndClosePickNDrop`). Launches from a listing, product or detail page prefill Point A and focus Point B. The minimized sheet is 76 px, the expanded body has `pb-24`, and the panel distance matches the map pill.
- **Global toasts & forms:** `components/ui/ToastProvider.tsx` (mounted in `AppShell`) + `showToast({ type, message })` (4s auto-dismiss, `×`). `FormModal` sets a `bypassDirtyGuardRef` on submit and auto-toasts success/error (`successToastMessage`). `ListingEditorModal` uses `Save & Next` / `Submit`. Its backdrop closes only on a direct tap (`e.target === e.currentTarget`), which fixes the false "Leave Listing Form?" prompt caused by nested confirm clicks bubbling to the backdrop.

### 17.2 Sprint `v26b` — UI/UX Polish, Summary Overhaul, Avatar Cropper & Hard Scroll Lock
- **Universal hard scroll lock (`lib/ui/scroll-lock.ts`):** a ref-counted `acquireScrollLock()` captures `scrollY` and locks `<html>` + `<body>` (`overflow: hidden; overscroll-behavior: none; position: fixed; top: -scrollY; width: 100%`). The exact `scrollY` is restored only when the **last** stacked overlay releases. `useModalLock` uses it; its LIFO Android Back-button stack is unchanged. `<GlobalOverlayScrollGuard />` (mounted in `AppShell`) holds one lock while any `[aria-modal="true"]` or `[data-scroll-lock="true"]` element exists, covering overlays that don't call `useModalLock`. `app/globals.css` adds `overscroll-behavior: contain` to every scroll container inside a modal.
- **Quick Summary sheet (`ListingSummarySheetShell`):** a sticky translucent **icon-only** top bar (Directions · Pick N Drop · Bookmark · Share · Close, 44px, `aria-label`/`title`). The embedded mini-map is **removed** from all 7 summary modals; polygons stay on the main map and `/listing/[id]`. The body has the compact auto-scrolling gallery, title, Verified badge, `locality · distance`, rating, and icon feature pills derived from `opening_hours`, `payment_mode`, `custom_tags`, `customFields` and `subcategory` (`deriveListingFeaturePills`). Below that is **one** shortcut row (`shortcuts` prop + auto Call / WhatsApp / Full Details, de-duplicated by key); the old footer and quick-action rows are gone.
- **Explore cards:** distance is shown inside each card beside the locality (`CardDistanceContext` + `<CardLocalityWithDistance />`); the floating "N m from selected" pill is removed. Civic cards keep **one** action row (Call · Share · Bookmark · Focus). The Reload icon moved into the `Visible Map Area (N)` / `N Listings` header bars (`ListingFeed` `hideReloadBar` + `reloadSignal`). Map pins show the vertical/category icon until the logo loads, and keep it if the logo fails.
- **Profile avatar:** `components/profile/AvatarCropModal.tsx` is a circular crop frame with drag-to-pan, a 1×–3× zoom slider and mouse-wheel zoom. **Apply & Compress** draws a 512×512 canvas → WebP and runs it through `compressAvatarToWebp` (≤150 KB). The avatar section is laid out horizontally. `CustomSelectModal` has a `hideLabel` prop, used to drop the duplicate Preferred Locality label. Other fixes: the double asterisk on Mobile Number, the country-code button is wider (124px / 132px floating), and the onboarding symbol rule now spans both columns.
- **Polish:** tutorial popovers have a fixed width (`w-72 sm:w-80 max-w-[90vw]`; desktop width is no longer measured). The assistant launcher is anchored at `bottom-20 right-4 md:bottom-6 md:right-6` and is no longer draggable. The mobile announcement bar drops the promo code and CTA to a second row so the marquee gets the full width. `/settings` has a solid sticky sub-bar. Copy changes: `Explore Localities:`, a dynamic `User Guide` / `Role Guides` label, and the shorter `Dispatch Desk` / `Hub Desk` / `Role Guides` quick-launch labels. The referral share card uses the sharer's real initials (`SharePayload.monogram`). `<GoogleGIcon />` replaces the Chrome icon on Google sign-in buttons.

### 17.3 Sprint `v27a` — Profile Save Fix, Staff Opt-In, Google Unlink, Role Visibility & PnD / Vehicle Fixes
- **Profile save:** `profiles.is_super_admin` is `GENERATED ALWAYS AS (role = 'super_admin') STORED`. Postgres computes generated columns after BEFORE-row triggers, so `NEW.is_super_admin` is NULL inside them. `guard_profile_sensitive_columns_v20b()` therefore now skips that column when `pg_attribute.attgenerated <> ''` (it follows the guarded `role`). Client profile payloads only ever send editable fields. `enforce_profile_role_governance()` is unchanged.
- **Staff opt-in:** `staff_delegations.status` ∈ `pending | active | declined | suspended | suspended_parent_closed | revoked | frozen_by_transfer | inactive` (default `pending`), plus `invited_at`, `responded_at` and `accepted_at`. Pre-v27a rows were backfilled as accepted. `trg_a00_v27a_staff_invite_gate` (SECURITY INVOKER, fires before the v18a quota/audit trigger) forces client inserts to `pending`. It also turns any owner activation of a never-accepted / declined / revoked row into a fresh invite; only a previously accepted row (e.g. suspended) can be re-activated by the owner. The invitee answers through `respond_to_staff_delegation(p_delegation_id, 'accept'|'decline')` (SECURITY DEFINER; verifies `staff_id = auth.uid()`, re-checks seat quota, notifies the owner, audits). `get_my_pending_staff_invites()` lists pending invites. Every access path (`is_active_listing_staff`, `get_my_workspace_hats`, server helpers, notification fan-out) already requires `status = 'active'`.
- **Role visibility:** `getDisplayRoleLabel(role)` / `isSpecialRole(role)` in `lib/roles.ts` return a label only for super_admin, admin, hub_manager, mediator, driver, owner/business_owner, advertiser and staff. It is used by `/profile`, the `Header` dropdown, `/workspace`, the owner/staff workspace header and `/user/[id]`. Restriction copy no longer names the role.
- **Google unlink:** `/profile/edit` → Password & Security shows **Unlink Google** when a `google` identity exists. It is enabled only when an `email` identity also exists (≥2 identities). Otherwise an inline guard and a toast ask the user to set a password first. It confirms via `<ConfirmDialog />` and then calls `supabase.auth.unlinkIdentity()`.
- **Pick N Drop:** `DraggablePickNDropHandle` is a 44px icon-only circle while inactive. While active it shows `stageLabel` (`Pin Pickup (A)` / `Pin Dropoff (B)` / `Route Ready · ₹fare` via `PickNDropPanel.onActiveFareChange`) plus `×` (full reset). Contextual launches (`pickupListingId`, `pickupLat/Lng`, `itemTitle`, in-page `onStartPickNDrop`) reset the previous B, route, fare, notes, attached item and tier, prefill A, and focus an empty B. The saved-draft dropoff is never resurrected. `findListingUnderCrosshair` / `applyPndListingSnap` ignore listings within 15 m of A while picking B. The duplicate `km · min road` row in the panel is removed (the map reference badge keeps it), and the PnD mobile sheet has a single collapse/expand toggle.
- **Vehicle routes:** `normalizeVehicleFixedRoutes()` (`lib/payments/types.ts`) maps `origin|from|source…`, `destination|to|dest…`, `route_name`/`label` ("A → B"), `fare_inr|fare_per_seat_inr|fare…` and `duration_label|duration_hours`. Array order is preserved so `route:<idx>` keys still match `create_vehicle_booking` pricing.

### 17.4 Sprint `v27b` — Unified Detail/Summary Renovation, 2-Row Mobile Ad Bar, Draggable Chatbot & Mobile Fixes
- **Single listing detail template:** `/listing/[id]` is the ONLY detail page. Order: `PageSubNavPill` (back + breadcrumb, optional Manage) → closed/cross-hub notices → `ListingDetailHeroClient` (`ListingMediaGallery` with no overlay badge stack → identity header: category pill, Verified, rating, title once, locality/address via `stripRawCoordinates()` in `lib/utils/location-text.ts`, price only when `/[1-9]/` → one action strip Call · WhatsApp · Pick N Drop · Directions · Save · Share → "Listed by" owner line) → About → vertical module → category sections → `ListingLocationMap` (shows locality text, never `lat° N, lng° E`) → cross-links → reviews → enquiry. `deriveListingPriceLabel()` drops labels without a non-zero amount. The legacy `components/listings/CategoryDetailView.tsx` and unused `components/real-estate/PropertyBoundaryMap.tsx` are deleted. `AppShell.handleOpenFullDetailPage` now `router.push('/listing/[id]')`, and the owner/admin "preview" actions open `/listing/[id]` in a new tab.
- **Quick Summary:** the sticky icon-only top bar (Directions · Pick N Drop unless `hidePickNDrop` · Bookmark · Share · ×) is unchanged. The shortcut row now wraps (`flex-wrap`, 2-up on phones) so `Full Details` never clips. Civic: the top `Call +91 …` shortcut is dropped whenever Quick-Dial Helplines lists numbers. `deriveListingFeaturePills` omits `UPI Accepted` on `public_civic` unless `customFields.civic_paid_service` is set.
- **Announcement bar:** fixed height on every slide, `h-[64px]` mobile (two 30px rows: full-width marquee, then badge · promo copy chip · CTA ↗ · n/N · ×) and `sm:h-[42px]` single row. Row-2 groups use `sm:contents` + `sm:order-*`. AppShell keeps measuring the fixed top chrome (Header + Offline + Announcement) into `--app-header-height` / `--header-visible-height`, which the route spacer and sticky sub-navs use, so a constant bar height removes the slide-to-slide jumps that clipped page headings.
- **Assistant launcher:** a framer-motion `drag` `motion.div` (`useMotionValue` x/y). On release it springs (`stiffness 420, damping 32`) to the nearest of 4 corners: left/right 16px, top = max(120px, header + 16px), bottom = viewport − 84px (mobile BottomNav) or − 24px (md+) − 44px. Movement under 6px counts as a tap and opens the assistant; a real drag swallows the trailing click. The corner is persisted in `localStorage` (`ddoodle_assistant_corner_v27b`) and re-clamped on resize / orientation change. It is hidden while modals or the PnD drawer are open (unchanged).
- **Share cards:** `SharePayload.useBrandLogo` renders the official `<DDoodleLogo variant="icon" />` on a high-contrast tile. `ReferralCard` invites always set it (no initials or photos).
- **Page polish:** `/bookings` — the personal-reservations pill reads `My Bookings · N`; tab counts and the `all` filter only include tab groups that are actually shown, so `All (N)` = the sum of the visible tabs; vehicle stand names strip a trailing "Stand" before appending it. `/vehicles/[id]` — the sub-nav is `relative sm:sticky` (no overlap on phones), the root is `pb-28`, and the lg fare column sticks below the header. `/bulletin` — the mobile toolbar is Row 1 search + refresh, Row 2 Plans & Trials · Console (advertiser/owner/business_owner/admin/super_admin/hub_manager only) · `+ Post`.

### 17.5 Sprint `v28a` — Console CRUD Repair, Universal Floating Toasts, Hub Manager Desktop Layout & Fleet-Mode CRUD
- **Zero-row write law:** every client `.update()` / `.upsert()` / `.delete()` that targets one row MUST go through `guardWrite(query.select(), label)` (`lib/supabase/write-guard.ts`). It keeps the result shape (`if (error) throw error;` is unchanged) but returns `WriteBlockedError` ("Update blocked or record not found") when RLS or a stale id produced 0 rows. Bulk/legitimately-empty writes (e.g. clearing `is_default` on other hubs, delete-then-insert) stay unguarded. Server routes under `app/api/**` use the service-role client and are not affected by RLS zero-rows.
- **Feedback law:** `components/ui/ToastProvider.tsx` is the ONLY CRUD feedback channel — fixed `z-[9999]`, top-center on phones / top-right on `sm+`, `success` · `error` · `warning` · `info`, auto-dismiss 4s (errors 4.5s), hover/focus pause, `×`, 1.2s dedupe. Use `showToast()`, `toast.success/error/warning/info()`, or the legacy-compatible setters `useToastNotice()` (`{type, text}`) and `useToastMessage(type)` (string) from `lib/hooks/useToastNotice.ts`. Never render inline "Saved" / notice banners that push content; keep only field-level validation text under inputs. `FormModal` already toasts its success / thrown errors.
- **Pick N Drop availability model:** global `pnd_service_modes(mode, label, is_enabled, disabled_reason)` (super_admin) → hub `service_hubs.pnd_enabled_modes text[]` (hub manager) → class `vehicle_types.supported_modes` + `is_active` (super_admin) → hub rate `hub_vehicle_rates.is_enabled_in_hub` + `enabled_modes text[]` (NULL = inherit; hub manager). `fetchPublicAppConfig` exposes `pndModes: PndModeAvailability[]` (`enabled`, `unavailable_reason: global | hub | no_vehicle`) and per-class `enabled_modes` on `hubVehicleRates`; `PickNDropPanel` disables unavailable mode tabs, auto-selects the first available mode, lists only classes serving the mode (seed fallbacks only when the live fleet is empty) and blocks submit; `POST /api/pick-n-drop/orders` re-validates via `checkPndAvailability()` (`lib/pick-n-drop/availability.ts`, 409 on violation).
- **Hub fare guard:** `trg_guard_hub_vehicle_rate_pricing_v28a` lets any active hub manager INSERT/UPDATE their hub's `hub_vehicle_rates` availability and modes, but fare columns (`base_fare_inr`, `per_km_rate_inr`, `wait_per_10min_inr`, `free_wait_minutes`, `two_way_multiplier`, `surcharges_override`) require `can_edit_hub_rates(hub_id)`; inserts by non-rate-editors inherit the global class fares. Client sessions only (`current_user IN (authenticated, anon)`).
- **Config RLS:** every config table that exists carries `<table>_superadmin_all_v28a` (`FOR ALL TO authenticated USING/WITH CHECK is_super_admin()`). Hub managers get v28a SELECT/INSERT/UPDATE on `hub_vehicle_rates`, `hub_localities`, their own `service_hubs` row (column deny-list still enforced by `guard_service_hub_manager_update`) and non-global `app_announcements` whose every `target_hub_ids` entry they manage.
- **Consoles:** `/admin` → Multi-Hub Ops tabs: Service Hubs (create/edit, Pause/Activate, Delete non-default), **Hub Localities** (`HubLocalitiesAdminManager`: per hub name/slug/`MapCoordinatePicker` pin/sort/active/status, delete), Hub Managers, **Vehicle Classes & Modes** (`FleetClassesAndModesManager`: global mode switches + class create/edit/toggle/delete with icon, weight, modes, base/per-km/wait/free-wait/round-trip), Hub Rate Cards, Expansion Requests. Plans: `max_marketplace_items` is labelled "Max Published Products (Shop / Restaurant)". `/workspace/hub` renders inside `WorkspaceNavShell` (groups: Hub Operations · Moderation Queues · Verticals · Growth & Governance; lg+ sticky header with hub badge + Refresh / View Hub Map) and adds **Fleet Modes & Classes** (`components/workspaces/hub/HubFleetModesPanel.tsx`; shared switches in `components/workspaces/shared/PndModeControls.tsx` keep hub and superadmin chunks isolated).

### 17.6 Sprint `v28b` — Shop Catalogue Inventory (1× Publish / 2× Vault) & Zero-Data Resilience
- **Inventory model (`public.marketplace_products`):** `is_published boolean NOT NULL DEFAULT false` (live on storefront / `/marketplace` / search), `stock_quantity integer NOT NULL DEFAULT 0` (≥ 0), `sku text` (unique per listing, case-insensitive), `track_inventory boolean NOT NULL DEFAULT true`. `is_active = false` means **archived**. When tracking, the trigger mirrors `stock_quantity` into legacy `stock_count` and `in_stock` (`in_stock = stock_quantity > 0`); a legacy `in_stock`-only toggle switches the product to manual stock, a legacy `stock_count` write flows into `stock_quantity`.
- **Limits:** L = `get_listing_product_publish_limit(listing_id)` → listing owner's `get_effective_entitlements(owner, listing)->max_marketplace_items` (NULL ⇒ 9999 unlimited; > 0 ⇒ that value) else `platform_settings.shop_inventory_defaults.default_publish_limit` (/admin → Plans → "Default Shop Publish Limit") else 10. `enforce_shop_inventory_limits()` (`trg_v28b_enforce_shop_inventory_limits`, BEFORE INSERT/UPDATE, `SECURITY DEFINER`, `pg_advisory_xact_lock` per listing) checks the caller JWT role via `COALESCE(NULLIF(auth.jwt() ->> 'role', ''), NULLIF(current_setting('request.jwt.claim.role', true), ''), '')` (rather than `current_user`, which resolves to the function owner under `SECURITY DEFINER`) so `authenticated`/`anon` client sessions enforce limits while non-client/service contexts and `is_super_admin()` bypass; it rejects transitions that ADD to a count: **Inventory** (non-archived) > 2L → "Inventory limit reached (max 2× your publish limit). Archive or delete an item to add more."; **Published** (published, non-archived, not under an active Pay-Per `paid_until`) > L → "Publish limit reached (X/L published). Unpublish another product first or upgrade your plan." `get_listing_inventory_usage(listing_id)` returns `{publish_limit, inventory_limit, published_count, inventory_count}` to owners / staff / hub managers / super admin. Client mirror: `lib/marketplace/inventory.ts`.
- **Visibility:** `marketplace_products_public_published_select_v28b` (published AND not archived AND inside any Pay-Per window) for everyone; `marketplace_products_operator_select_v28b` lets owners, active listing staff, hub managers, super admins and PnD admins read the whole inventory. Public readers explicitly filter `is_published = true` / `is_published !== false` across `/marketplace`, `/listing/[id]`, `ShopSummaryModal`, landing, search, and Saved (covering owners browsing public storefronts and service-role routes), and `POST /api/commerce/shop-orders/create` treats unpublished or tracked-at-0 items as unavailable.
- **Inventory & Publishing Desk (`MarketplaceCatalogueManager`, owner + staff):** per-shop meters `Published X / L` and `Total Inventory Y / 2L`; tabs All Inventory · Published (Live) · Unpublished (Vault) · Low / Out of Stock (· Pay-Per · Archived); per product: Publish switch (blocked with a toast at L/L), stock − / + stepper for tracked items, SKU / Live / In Vault / stock badges, Edit, Archive, Delete (ConfirmDialog). Add/Edit modal: SKU, stock quantity, Track stock, and "Publish now" vs "Save to Inventory Vault" showing free slots. Before the v28b migration the desk falls back to the legacy quota behaviour.
- **Zero-data law:** public pages never pad counts or show sample content when tables are empty. Landing counters render the real number (including `0`), empty featured places show "Freshly launched in {hub} — List your business" (`/onboarding`), ratings without data are hidden (0), seed Pick N Drop classes appear only when a hub has no configured fleet. Directory empty states (`/marketplace`, `/bulletin`, `/vehicles`, `/civic`, `/bookings`) distinguish "no filter match" (Reset Filters) from "nothing yet" (next-step CTA).
- **Pre-launch wipe (`supabase/scripts/wipe_for_real_data_test.sql`, manual only):** commented dry-run row counts → single transaction that aborts unless `thangboiahi@gmail.com` exists, disables USER triggers on wiped tables (FK triggers stay on), detaches preserved config rows from wiped rows, deletes in repeated FK-safe passes, deletes all other `auth.users`, re-asserts the super admin, re-enables triggers → verification queries. Preserves hubs, localities, categories, platform/app settings, homepage containers/items, announcements, banners, FAQs, plans/prices, payment policies, promo codes, translations, Pick N Drop classes/modes/rates and `audit_logs`; extension tables untouched; Storage files are not deleted.

### 17.7 Sprints `v29a`–`v29e` — Superadmin Console 5-Tab Unification & Preview-First Governance
- **Shared Console Primitives (`v29a`):**
  - `<ScrollableTabRail />` (`components/workspaces/superadmin/ScrollableTabRail.tsx`): single-row non-wrapping horizontal tab rail with subtle edge fade gradients, left/right scroll buttons, active auto-scroll-into-view, and `44px+` touch targets across `SuperadminNavShell` and all 5 unified builder tabs.
  - Compact `< lg` mobile workspace switcher dropdown in `WorkspaceRouteHeaderBar` (`Workspace: <Active> ▾`).
  - Hybrid `<IconPicker />` + lazy `<DynamicLucideIcon />` (`lucide-react/dynamic` on-demand) supporting curated icons, arbitrary Lucide names (kebab/PascalCase), and short emojis with zero initial public bundle bloat.
- **Unified 5-Tab Platform Builders Architecture (`AdminWorkspace.tsx` + `components/workspaces/superadmin/**`):**
  1. **`Homepage & Promos` (`homepage_builder`, `v29a`):** `Homepage Sections` (`HomepageBuilder mode="homepage_only"`), preview-first `Announcements & Banners` (`BannersOffersTab` with drag-and-drop + `<FormModal />` mobile preview), and modal-driven `Featured Slots` (`FeaturedPlacementsPanel`).
  2. **`Hubs & Logistics` (`hubs_logistics`, `v29b` / `v30b`):** `HubsAndLogisticsConsole` with 4 single-row sub-tabs — `Service Hubs & Localities` (`HubsAndLocalitiesSubTab`: Hub CRUD w/ `<MapCoordinatePicker />`, Managers/Requests modals, `@dnd-kit` locality ordering, `Popular`/`Active` switches synced across `hub_localities`/`popular_localities`/`app_localities`), `Vehicle Classes & Modes` (`FleetClassesAndModesManager` global blueprints + `platform_settings.pnd_mode_icons`), `Hub Fleet Rates & Availability` (`HubFleetRatesSubTab`: modal-driven rate & per-hub mode cards + Copy Rates from Hub), and `Locality Suggestions` (`LocalitySuggestionsSubTab`, `v30b`: pending badge queue with Approve & Create → `hub_localities` + optional `popular_localities` sync, Reject modal, and `<ConfirmDialog />` delete).
  3. **`Taxonomy & Fields` (`categories_icons`, `v29c`):** `TaxonomyAndFieldsConsole` with 3 sub-tabs — `Categories (L1–L3)` (`CategoryBuilder` + `CategoryTreeRows` with search/filters, `@dnd-kit` sorting, quick `Active` toggles, and `app_categories` legacy sync), `Dynamic Fields` (`DynamicFieldsManager` + `useModalLock` `<CategoryFieldsDrawer />` slide-over + Migration #72), and `Category Suggestions` (`SuggestedCategoriesReview` unifying `categories.review_status` & `category_suggestions`).
  4. **`Monetization & Billing` (`monetization_billing`, `v29d`):** `MonetizationAndBillingConsole` with 4 sub-tabs — `Subscription Plans` (`SubscriptionPlansBuilder` + preview-first `ShopInventoryDefaultsCard` for 1× Publish / 2× Vault defaults), `Pay-Per Slabs` (`PayPerMonetizationStudio` with preview cards, slide-over slab editor/quote simulator, and UTR verification drawer), `Payment Policies` (`PaymentMethodsMatrix` with preview cards + `Gateway & UPI Keys` slide-over drawer), and `Promo Codes` (`PromoCodesManager` with entity-level `TargetingScopeSelector`).
  5. **`System & Support` (`system_support`, `v29e`):** `SystemAndSupportConsole` with 4 lazy-loaded sub-tabs — `Platform & App Settings` (`PlatformSettingsConsole`: 6 categorized preview cards + 6 `<FormModal />` editors for Brand/Logos/SVG sanitizer, Legal Markdown CMS, District Office & Contact w/ `<MapCoordinatePicker />` & `<PhoneInput />`, 11 Vertical Kill Switches, Geofence/Search UX chips, Raw Key-Value store, plus read-only UPI/Escrow & Shop Inventory cross-link card jumping to Tab 4), `HelpBot FAQs` (`HelpbotFaqsManager`: `@dnd-kit` drag-and-drop + Up/Down ordering, quick `Active` switch, `<FormModal />` keyword chip builder, `<ConfirmDialog />` delete), `Translations` (`TranslationsManager`: preview-first EN/Paite/Meitei card grid, Namespace & Completeness filters, Load More pagination, `<FormModal />` editor, graceful local JSON fallback), and `Audit & Health` (`AuditAndHealthSubTab` diagnostic strip with 48h POD Purge + `Media & Custody` slide-over drawer wrapping `LooseEndsAndMediaTab`, paired with mobile-friendly card-based `AuditLogsViewer` with `.range()` pagination and `useModalLock` JSON Slide-Over Drawer + 1-tap Copy JSON).
- **Deep-Link & Guardrail Parity:** Legacy `?tab=` aliases (`settings`, `brand`, `hubs_brand`, `helpbot`, `faqs`, `translations`, `localization`, `audit_logs`, `system_health`, `diagnostics`, `subscription_plans`, `pay_per_monetization`, `payment_methods`, `promo_codes`, `localities`, `locality_suggestions`, `fleet_rates`, `dynamic_fields`, `category_suggestions`, etc.) route cleanly into the exact consolidated tab & sub-tab. Every mutation across all 5 tabs uses `guardWrite(...select())` + floating `<ToastProvider />`, `useModalLock`, `<FormModal />`, `<ConfirmDialog />`, `<CustomSelect />`, `<CustomMultiSelect />`, `<CustomDateTimeInput />`, `text-[var(--ps-accent-fg)]` high-contrast CTAs, and `framer-motion` (zero `'motion/react'`, zero native browser popups/selects).

### 17.8 Sprint `v30b` — Suggested Localities & Entity-Targeted Promos, Announcements, Banners & Featured Slots
- **Migration #73 (`20261130_pass_v30b_locality_suggestions_and_targeted_promos.sql`):**
  - Creates `public.locality_suggestions` (mirrors `category_suggestions`: `hub_id`, `suggested_name`, `slug_hint`, `landmark_notes`, `latitude`, `longitude`, `suggested_by`, `status` ∈ `pending | approved | rejected`, `reviewed_by`, `reviewed_at`, `review_note`, `created_locality_id`, timestamps) with `normalize_locality_suggestion_v30b()` trigger and RLS (authenticated users insert own pending & view own; Super Admins and hub-scoped `is_hub_manager_for(hub_id)` managers view/update/delete).
  - Adds `target_scope` (`all | hubs | categories | listings | products`, CHECK-constrained), `target_hub_ids uuid[]`, `target_category_ids uuid[]`, `target_listing_ids uuid[]`, `target_product_ids uuid[]` + 4 GIN indexes to `promo_codes`, `app_announcements`, `app_banners`, and `featured_slots`, backfilling legacy non-global rows to `target_scope = 'hubs'`.
  - Upgrades `public.validate_and_apply_promo(uuid, text)` (`SECURITY DEFINER`, `REVOKE EXECUTE FROM PUBLIC`, JWT role via `auth.jwt() ->> 'role'`, never `current_user`) to resolve linked order/booking/listing/product/category ancestor context and reject out-of-scope promo redemptions server-side.
- **Feature A — Suggested Localities End-to-End:**
  - Reusable `<SuggestLocalityModal />` (`components/shared/SuggestLocalityModal.tsx`) surfaced alongside locality pickers in `/onboarding`, `/profile/edit`, `PartnerOnboardingClient`, and `ListingEditorModal` via **"Can't find your locality? Suggest one"**, allowing authenticated users to propose a neighborhood with hub `<CustomSelect />`, optional `<MapCoordinatePicker />` pin, and landmark notes.
  - Managed in `Hubs & Logistics → Locality Suggestions` (`LocalitySuggestionsSubTab.tsx`, 4th sub-tab with live pending badge) with status/hub filters, `Approve & Create` pre-filled modal (writes `hub_localities`, optional `popular_localities` sync, marks suggestion `approved` + links `created_locality_id`), `Reject` modal, and `<ConfirmDialog />` delete.
- **Feature B — Entity-Targeted Promos, Announcements, Banners & Ads:**
  - Pure targeting engine `lib/targeting/matchTargetScope.ts` (`matchTargetScope`, `normalizeTargetScope`, `buildTargetingDbColumns`, `validateTargetingDraft`, `getTargetMismatchMessage`, `formatTargetScopeSummary`) + client context hook `lib/targeting/useActiveTargetContext.ts`.
  - Shared `<TargetingScopeSelector />` + `<TargetScopeBadge />` (`components/workspaces/superadmin/TargetingScopeSelector.tsx`) backed by live Supabase rows (`service_hubs`, `categories`, `listings`, `marketplace_products`) with graceful 0-row empty states and removable `Removed item` badges for deleted IDs — wired into `PromoCodesManager`, `BannersOffersTab` (including live mobile mini preview), and `FeaturedPlacementsPanel`.
  - **Strict Runtime Enforcement:**
    - **Promo checkout:** `lib/payments/promo-validation.ts` + authenticated `POST /api/payments/apply-promo` (ownership + status + expiry + wildcard-safe lookup + `matchTargetScope`) wired into `UniversalPaymentModal`; `POST /api/commerce/shop-orders/create` and `POST /api/commerce/restaurant-orders/create` enforce `validatePromoCodeAgainstContext` server-side across both escrow and direct payment rails.
    - **Announcements, Banners & Featured Slots:** `GlobalAnnouncementBar`, `PromoBannerSlot` (including scoped storefront slot on `/listing/[id]` with `requireScopedTarget`), and `app/page.tsx` (`featured_slots`) strictly filter active records through `matchTargetScope` against the active hub, category hierarchy, listing, and product context.

### 17.9 Sprint `v30c` — 2-Level Nested Localities (`Hub → L1 Area → L2 Sub-Locality`), Unified Geography Tree & Full-App Integration
- **Migration #74 (`20261130_pass_v30c_nested_localities_2level.sql`):**
  - Upgrades `public.hub_localities` to a strict 2-level hierarchy: `parent_locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL`, `depth smallint GENERATED ALWAYS AS (CASE WHEN parent_locality_id IS NULL THEN 1 ELSE 2 END) STORED`, `is_popular`, `is_active`, `sort_order`, `latitude`, `longitude`, composite/partial hierarchy indexes, and `trg_hub_localities_enforce_2level` (`enforce_hub_localities_2level_v30c()`) prohibiting self-parenting, cross-hub parents, depth > 2 (attaching to an L2 row), demoting a parent that already has L2 children, or moving a parent across hubs without cascading its L2 children.
  - Creates `public.expand_locality_ids(p_locality_id uuid) RETURNS uuid[]` (`STABLE`) returning `p_locality_id` plus all L2 child IDs.
  - Upgrades `public.locality_suggestions` with `parent_locality_id` and `suggested_level` (`1 | 2`) + `trg_locality_suggestions_normalize_v30c`.
  - Adds `locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL` + indexes on `listings`, `profiles`, `bulletins`, and `vehicle_listings` (with automatic backfill from text locality names), and widens `promo_codes`, `app_announcements`, `app_banners`, and `featured_slots` with `target_locality_ids uuid[]` (GIN-indexed) and `target_scope` CHECK including `'localities'`.
- **Canonical Geography Tree & Unified `<LocalityTreeSelect />`:**
  - `lib/geography/localityTree.ts`: authoritative 2-level helpers (`normalizeLocalityNodes`, `buildHubLocalityTree`, `findLocalityNode`, `formatLocalityBreadcrumb` → `"Dorcas Veng, New Lamka"`, `expandLocalityMatchSet`, `matchesLocalityFilter` with L1→L2 roll-up, `matchesLocalityKeyword` so searching `"New Lamka"` matches records in `"Dorcas Veng"`, and `resolveLocalityCoordinates` with smart zoom `13` Hub / `14.5` L1 / `16` L2).
  - Retires legacy `app_localities` and `popular_localities` readers across `lib/config/server.ts`, `app/page.tsx`, and `HomepageBuilder.tsx` so `public.hub_localities` is the single locality source of truth across the entire app.
  - `components/ui/LocalityTreeSelect.tsx`: portal-rendered (`z-[98]`), `useModalLock`-protected, theme-aware hierarchical selector with L1 Area bold headers (`+N sub-areas`), indented `↳ L2 Sub-Locality` rows, instant search across L1 & L2, optional `"All <Hub>"` filter item, and footer CTA opening `<SuggestLocalityModal />`.
- **Superadmin & Hub Manager 3-Tier Tree (`Hub → L1 Area → L2 Sub-Locality`):**
  - `HubsAndLocalitiesSubTab.tsx`: unified expandable 3-tier tree with top search, Hub filter, L1/L2 level filter, Status filter, `Expand All` / `Collapse All`, `+ Area (L1)` on Hub cards, `+ Sub-Locality` on L1 Area rows, `@dnd-kit` drag-and-drop + Up/Down sorting within L1 and within each L1's L2 children, `Popular` & `Active` switches, and promotion/re-parenting in the Edit modal.
  - Reused in `/workspace/hub` (`HubManagerWorkspace.tsx` → `Localities`) scoped to the hub manager's assigned Hub(s) alongside hub-scoped `LocalitySuggestionsSubTab` (supporting L1 and L2 suggestion approval with pre-filled `parent_locality_id`).
- **Full-App 2-Level Wiring:**
  - `/explore` (`DiscoveryWorkspace`, `FilterDrawerModal`, `FilterBar`), `/bookings` (`UnifiedBookingsHub`), `/marketplace`, `/bulletin`, `/civic`, `/vehicles`, and `UniversalAppSearch` support 2-level L1→L2 roll-up filtering, 1-tap L2 Sub-Locality drill-down chips on `/explore`, `resolveLocalityCoordinates` map camera centering/zoom, parent L1 keyword matching (`matchesLocalityKeyword`), and `"Dorcas Veng, New Lamka"` breadcrumb display (`CardLocalityWithDistance`, `SelectedListingCard`, `ListingDetailHeroClient`).
  - Creation & edit flows (`/onboarding`, `/profile/edit`, `ListingEditorModal`, `BulletinComposerModal`, `DriverVehiclesAndCharters`, `PickNDropPanel`) use 2-level `<LocalityCombobox />` / `<LocalityTreeSelect />` and persist `locality_id`.
  - `routeParamRegistry.ts` (`HomepageBuilder`) and `TargetingScopeSelector.tsx` + `matchTargetScope.ts` + `useActiveTargetContext.ts` support 2-level locality options and `target_scope = 'localities'` (`target_locality_ids`) with automatic L1→L2 roll-up.

### 17.10 Sprint `v31a` — Multi-Vertical Listing Wizard Renovation, Real Estate Boundary Editor Fix, Storage-Safe Media Cropping/Caps, Mizo Language & Chatbot Edge-Snap
- **Multi-Vertical Listing Wizard (`ListingEditorModal.tsx` & `ListingVerticalFieldsSection.tsx`):**
  - Compact mobile-first sticky header leaving ≥68% vertical viewport height, inline completion progress pill, clickable `N required left ⌄` missing-fields popover, 3-step `<ScrollableTabRail />`, `<LocalityTreeSelect />` + `"Suggest a Locality"` in Step 1, compact **Owner Plan Strip** in Steps 2/3, and a clean sticky footer that removes `Save & Next →` on final Step 3 in favor of `← Back` + `Submit for Verification` (and `Publish Live (Admin)`).
  - Deduped all 8 vertical field setups (single authoritative `Print & Digital Hub` card, multi-select `<LocalityTreeSelect />` service area chips, tag chip builder for `Key Highlights`).
- **Standardized Aspect-Ratio Cropping & Subscription Media Caps (`ListingMediaEditor.tsx`):**
  - Enforces `1:1` Logo (≤256×256 WebP ≤80KB), `16:9` Cover (≤1280×720 WebP ≤180KB), `4:3` Gallery (≤1200×900 WebP ≤180KB with sequential pre-stage Crop & Zoom modals), and `2:1` 360° Views (≤2048×1024 WebP ≤350KB) plus plan quantity caps (`max_gallery_photos` & `max_360_views`: Free `4/0`, Starter `8/2`, Pro `12/5`, Admin `15/8`).
- **Full-Screen Precision Map & Boundary Editor (`MapCoordinatePicker.tsx`), Mizo (`lus`) & Edge-Snapping Assistant (`AssistantWidget.tsx`):**
  - `summaryOnly={true}` inline summary card in Step 1 opening a full-screen `100dvh` Precision Map & Boundary Editor modal with `Cancel` / green-white `✓ Done`, `<LocalityTreeSelect />` jump (`resolveLocalityCoordinates`), ≥60% mobile map height, floating bottom polygon action pill, and strict `Draw` / `Edit Vertices` state machine.
  - Replaced Manipuri (`mni`) with Mizo (`lus` — `Mizo (Mizo ṭawng)`) across `/messages/lus.json`, `/settings`, `useSettings`, `lib/supabase/translations.ts`, and `TranslationsManager.tsx`.
  - Upgraded `AssistantWidget.tsx` with horizontal edge-snapping (`left` or `right`, 12px inset) on any safe vertical Y position persisted in `localStorage`.

### 17.11 Sprint `v31b` — Ad/Banner Spacing & Entity Linking, Universal Share-to-Bulletin, Retire Separate Bulletin Subscriptions & Public Pricing Comparisons
- **Migration #75 (`20261201_pass_v31b_entity_links_bulletin_shares_and_pricing.sql`):**
  - Adds structured entity destination columns (`linked_entity_type`, `linked_listing_id`, `linked_product_id`, `linked_bulletin_id`) to `app_announcements`, `app_banners`, and `featured_slots`, and (`linked_entity_type`, `linked_listing_id`, `linked_product_id`, `linked_banner_id`, `linked_url`, `locality_id`) + indexes on `bulletins`.
  - Upgrades `subscription_plans` with `is_featured boolean NOT NULL DEFAULT false`, `is_public_comparison boolean NOT NULL DEFAULT true`, `monthly_bulletin_posts integer NOT NULL DEFAULT 0`, `max_gallery_photos integer NOT NULL DEFAULT 4`, and `max_360_views integer NOT NULL DEFAULT 0`, backfills `entitlements`, retires standalone bulletin-only plans (`is_active = false, is_public_comparison = false, is_featured = false`) while migrating active subscriber entitlements, and updates `get_effective_entitlements(uuid, uuid)`.
- **Ad/Banner Spacing, Entity Linking & Cross-Post to Bulletin (`FormModal.tsx`, `StructuredDestinationLinker.tsx`, `BannersOffersTab.tsx`, `FeaturedPlacementsPanel.tsx`):**
  - `FormModal.tsx` footer stacks status above a 2-column `gap-3` button grid on `< sm` viewports and uses `gap-3 px-5 py-2.5` on `>= sm`.
  - `<StructuredDestinationLinker />` lets Superadmins link announcements, banners, and featured slots directly to an App Route, Published Listing (`/listing/<id>`), Published Product (`/listing/<shop_id>?product=<id>`), Community Bulletin (`/bulletin?post=<id>`), or External URL, with an **"Also publish to Community Bulletin"** switch and 1-tap `Post to Bulletin` / `Sync Bulletin` action on banner cards.
- **Universal Subscription-Gated `<ShareToBulletinModal />` (`components/shared/ShareToBulletinModal.tsx`):**
  - Wired into `ShareSheetModal`, `/listing/[id]` (`ListingDetailHeroClient`), `/workspace/owner` (`OwnerListingsPortfolioPanel` & `MarketplaceCatalogueManager`), and `/vehicles/[id]` (`VehicleDetailClient`), enforcing monthly bulletin quotas (`monthly_bulletin_posts`) with direct **Use Pay-Per Bulletin Pass** or **Upgrade Plan (`/pricing`)** paths when quota is 0.
  - `/bulletin` and homepage bulletin cards render embedded linked entity preview chips (`View Listing →`, `View Product →`, `View Offer →`).
- **Unified Business Plans & Public Pricing Comparison (`/pricing`):**
  - Retired separate bulletin-only subscription plans across `/bulletin`, `BulletinComposerModal`, `AdvertiserWorkspace`, `SubscriptionPlansBuilder`, and `POST /api/payments/create-intent` (which also resolves `billingCycle` overrides from `subscription_plan_prices`).
  - Dedicated `/pricing` page (`app/pricing/page.tsx` & `PricingComparisonClient.tsx`) with Billing cycle toggle (`Monthly` / `Quarterly` / `Yearly` + live % savings badges), Role filter pills via `ScrollableTabRail`, responsive plan cards, Side-by-Side Feature Comparison Matrix, and direct checkout/trial CTAs, paired with the conditional **"Grow Your Business on DD oodle"** featured plans strip on `/`.

### 17.12 Sprint `v32a` — `v31b` Closeout, Playwright Simulation Fixes & Full-Platform Gap Audit
- **API & Hub Hydration Fixes:**
  - `app/api/config/public/route.ts` now returns `pndModes: config.pndModes` so `AppConfigProvider` and `PickNDropPanel` immediately receive live hub Pick N Drop mode availability.
  - `lib/config/types.ts` aligns `DEFAULT_SERVICE_HUB.id` to `'fallback-churachandpur'` and exports `isRealHubUuid(id)` (applied in `components/home/LandingClient.tsx` `resyncForHub()`), eliminating 20+ initial-mount HTTP 400 non-UUID PostgREST queries across `/`, `/bulletin`, `/bookings`, `/civic`, `/marketplace`, `/explore`, and `PickNDropPanel`.
  - `components/verticals/civic/CivicDirectoryPageClient.tsx` switches `listing_civic_profiles` join to `listings!inner(*)`, fixing the `/civic` HTTP 400 PostgREST error caused by nonexistent legacy column names (`phone`, `whatsapp_number`, `owner_name`, `tags`, `featured`, `verified`).
- **2-Level Geography Deduplication & Slug Resilience (`lib/geography/localityTree.ts`):**
  - `normalizeLocalityNodes()` merges same-hub legacy hyphen vs `v30c` underscore duplicates (e.g., `new-lamka` vs `new_lamka`, `hiangtam-lamka` vs `hiangtam_lamka`) into the richest canonical node while preserving merged `alternate_ids` / `alternate_slugs` and registering both hyphenated and underscored slug variants in `bySlug` and `expandLocalityMatchSet()`.
- **Zero Native Form Controls Platform-Wide:**
  - Replaced the last native `<select>` in `components/monetization/PayPerCheckoutModal.tsx` with `<CustomSelectModal />`.
  - Replaced all 14 remaining native `<input type="date">` / `<input type="datetime-local">` controls across `BulletinComposerModal.tsx`, `HotelSummaryModal.tsx`, `RealEstateDetailClient.tsx`, `RestaurantMenuClient.tsx`, `BookingFlowClient.tsx`, `VehicleDetailClient.tsx`, `OwnerBookingManager.tsx`, and `VehicleFleetCalendarManager.tsx` with portal-rendered `<CustomDateTimeInput />`.
- **Superadmin Console Polish:**
  - Added English / Mizo (`lus`) / Paite language selector (`lang:<locale>` keyword tagging) to `HelpbotFaqsManager.tsx` (zero schema migration required) and updated stale `/bulletin?plans=1` hint copy in `SubscriptionPlansBuilder.tsx` to `/pricing`.

### 17.13 Sprint `v33a` — Phase 2 (`/bookings`): Sports Turf Hourly Slot Booking & Inter-City Bus / Counter Ticketing
- **Migration #76 (`20261202_pass_v33a_bookings_turf_and_intercity_bus.sql`):**
  - Upgrades `public.listing_booking_resources` with `resource_type`, `surface_type`, `team_size_label`, `base_hourly_rate_inr`, `peak_hourly_rate_inr`, `peak_end_hour`, `deposit_percent`, and `floodlight_included`; upgrades `public.resource_bookings` with `team_name`, `player_count`, `slot_label`, `deposit_paid_inr`, `balance_due_inr`, and `checkin_otp`.
  - Creates `public.bus_routes`, `public.bus_schedules`, and `public.bus_ticket_bookings` with strict owner/staff/customer RLS, widens `payment_intents` (`purpose = 'bus_ticket'`, `bus_ticket_booking_id`), seeds the `bus_ticket` `payment_feature_policies` row, and installs `trg_bus_ticket_confirm_on_intent_paid_v33a`.
  - Adds 5 zero-trust `SECURITY DEFINER` RPCs (all using `auth.jwt() ->> 'role'`, `REVOKE EXECUTE FROM PUBLIC`, and hosted-Supabase-safe ownership): `get_bus_schedule_seat_map`, `get_bus_schedules_seat_counts`, `create_bus_ticket_booking` (atomic `FOR UPDATE` schedule locking + **15-minute `pending_payment` seat-hold expiry**), `toggle_bus_schedule_blocked_seats`, and `verify_bus_boarding_otp`.
- **Payments, Promos & Activity Parity:**
  - Wired `bus_ticket` into `lib/payments/types.ts`, `lib/payments/resolver.ts`, `lib/payments/promo-validation.ts`, `UniversalPaymentModal.tsx`, `ActivityPanel.tsx`, `PaymentMethodsMatrix.tsx`, and `PromoCodesManager.tsx`.
- **Public `/bookings` Hub (`app/bookings/page.tsx`, `UnifiedBookingsHub.tsx`):**
  - Upgraded top tabs to `<ScrollableTabRail />` with deep-link support (`?tab=buses`, `?tab=my_tickets`), turf surface & travel-date filters, and explicit `Off-Peak` vs `Peak` slot badges + Team Name / Player Count inputs in `BookingFlowClient.tsx` (`POST /api/bookings/create`).
  - Added `InterCityBusTab.tsx` (Origin/Destination/Coach Type `<CustomSelectModal />`, Travel Date `<CustomDateTimeInput />`, Boarding Locality `<LocalityTreeSelect />`), `BusSeatBookingModal.tsx` (interactive cabin seat engine `lib/bookings/bus-types.ts`, `useModalLock`, `UniversalPaymentModal`, digital `DD-BUS-XXXXXX` Boarding Pass), and `MyTicketsPassesTab.tsx` (digital bus passes + turf bookings with 4-digit OTPs).
- **Owner & Delegated Staff Desk (`OwnerBookingManager.tsx`, `OwnerBusRoutesManager.tsx`):**
  - Replaced inline sub-tabs with `<ScrollableTabRail />`, added `v33a` turf pitch fields (`resource_type`, `surface_type`, `team_size_label`, `peak_end_hour`, `floodlight_included`) to the resource modal, and exposed `Bus Routes & Schedules` (`OwnerBusRoutesManager.tsx`) to both owners and delegated counter staff for route CRUD (tied to 2-level Lamka localities), daily schedule publishing, ref-counted `useModalLock` offline counter seat blocking, walk-in counter ticket issuance (`booking_source = 'counter_walkin'`), and 4-digit Boarding OTP verification.

### 17.14 Sprint `v34a` & `v34b` — Unified Multi-Vertical Point-of-Sale (POS) System
- **Migration #77 (`20261203_pass_v34a_unified_pos_system.sql`):**
  - Creates `public.pos_register_shifts` (partial unique index ensuring at most one `open` register shift per `listing_id`, `can_operate_pos_listing_v34a` owner/staff/admin RLS) and extends `shop_orders`, `restaurant_orders` (widening `fulfillment_mode` to include `dine_in`), and `print_orders` with counter POS columns (`order_source`, `pos_receipt_code`, `pos_payment_method`, `pos_cash_inr`, `pos_digital_inr`, `pos_discount_inr`, `pos_tax_inr`, `pos_shift_id`, `cashier_user_id`, `customer_name`, `customer_phone`, `table_or_token_label`) and indexes.
  - Adds atomic `SECURITY DEFINER` RPC `create_pos_counter_sale(...)` (JWT role check, `REVOKE EXECUTE FROM PUBLIC`, row-level `FOR UPDATE` locking on `marketplace_products` to validate & deduct `stock_quantity`/`stock_count`, `DD-POS-XXXXXX` receipt issuance across Shop/Restaurant/Print, open register shift accumulation, exact `change_due_inr` computation, and immutable `audit_logs` write).
- **Full-Screen `/workspace/pos` Billing Terminal (`app/workspace/pos/page.tsx`, `PosWorkspaceRouteClient.tsx`, `PosTerminalClient.tsx`):**
  - Server-authenticated route with lazy-loaded (`next/dynamic({ ssr: false })`) POS client preserving `v23b` public bundle isolation.
  - Split-pane terminal with Business Switcher (`<CustomSelect />`), Vertical Mode `<ScrollableTabRail />` (`Retail Shop` with vault-draft toggle & stock caps, `Restaurant & Café` with Dine-In/Takeaway + Table/Token, `Print Desk` with fast print job calculator & presets), `+ Custom Item` `<FormModal />`, sticky desktop cart & `useModalLock` mobile Cart Sheet, flat/`%` discounts + GST toggles, and ref-counted `useModalLock` Payment Tender Modal (`Cash`, dynamic `UPI QR`, `Card`, auto-balancing `Split`).
- **80mm Thermal & WhatsApp Receipts (`PosReceiptModal.tsx`, `lib/pos/types.ts`, `app/globals.css`):**
  - Ref-counted `useModalLock` modal auto-opened from `PosTerminalClient`'s `onSaleCompleted` callback and re-openable from any POS order/receipt row via `buildPosReceiptFromOrderRow()`.
  - Crisp 80mm thermal receipt preview (`DD-POS-XXXXXX`, business name/locality/phone, timestamp, cashier, dining/table/token, customer details, itemized lines, subtotal/discount/GST/total, payment breakdown, cash tendered & change returned), `Print 80mm Receipt` (`body[data-pos-receipt-printing="true"]` `@media print` isolation), `Share via WhatsApp` (`https://wa.me/91...`), `Copy Text`, and `New Sale` focusing the catalog search bar.
- **Cash Register Shift Reconciliation & Recent POS Receipts (`PosShiftModal.tsx`, `PosRecentReceiptsDrawer.tsx`):**
  - `PosShiftModal` handles Open Shift (float presets + note → verified `.insert().select().single()`), Close & Reconcile Shift (Opening Cash, Cash/UPI/Card sales, Expected Drawer Cash, Total Receipts, `Actual Cash Counted` input, live Over/Short variance pill, `<ConfirmDialog />` confirmation → verified `.update().select().single()`), and recent closed shifts history strip.
  - `PosRecentReceiptsDrawer` slides over with `useModalLock`, merges `order_source = 'pos_counter'` records across `shop_orders`, `restaurant_orders`, and `print_orders`, supports search + `<ScrollableTabRail />` payment filters, and offers 1-tap `View / Reprint Receipt`.
- **Workspace Switcher, Owner/Staff Desk & Order Lists (`WorkspaceRouteHeaderBar.tsx`, `app/workspace/page.tsx`, `OwnerStaffWorkspace.tsx`, `OwnerPosLauncherPanel.tsx`, `OwnerCommerceManager.tsx`, `OwnerPrintManager.tsx`):**
  - Prominent `POS Counter` quick-launch link in `WorkspaceRouteHeaderBar` (desktop + mobile switcher) and `/workspace` launcher for `owner`, `staff`, and `master_control` hats.
  - Lazy-loaded `POS Counter` tab (`OwnerPosLauncherPanel`) in `/workspace/owner` and `/workspace/staff` with 1-tap full-screen launch per mode, live shift status, and direct Shift/Receipts drawers.
  - `OwnerCommerceManager` (Shop & Restaurant orders) and `OwnerPrintManager` (Print queue) surface `POS Counter` badges, payment method pills, walk-in customer labels, and 1-tap `Receipt` buttons opening `PosReceiptModal`.

### 17.15 Sprint `v35a` — Console Sticky-Nav Fix, Explore Map Top-Left Controls, Precision Polygon & Map-Type Fix, Daywise Opening Hours & Subscription Feature Gating
- **Migration #78 (`20261204_pass_v35a_daywise_hours_and_booking_modes.sql`):**
  - Adds `public.listings.daywise_hours jsonb NOT NULL DEFAULT '{}'::jsonb` + `public.listing_hour_suggestions` (with `can_manage_listing_hours_v35a(uuid)` helper and least-privilege RLS allowing authenticated users to submit timing suggestions and owners/staff/admins/hub managers to review/approve).
  - Adds `can_post_bulletin`, `can_accept_bookings`, `can_use_seat_builder`, and `max_bookable_resources` to `public.subscription_plans`, backfills sensible defaults for Free vs Paid/Pro/Transport plans, re-applies column-level `GRANT SELECT` (excluding `target_user_ids`), and refreshes `superadmin_list_subscription_plans()`.
  - Adds `public.listings.booking_mode` (`'none' | 'slot_hourly' | 'day_hall' | 'nightly_stay' | 'per_seat_matrix' | 'per_person' | 'appointment_slot'`) and `booking_enabled` with non-destructive backfill and audit log entry.
- **Console Side Tab vs. Sticky Nav Fix (`Header.tsx`, `AppShell.tsx`, `WorkspaceNavShell.tsx`, `SuperadminNavShell.tsx`, `MasterControlConsole.tsx`):**
  - Added `dd:console-nav-interact` 750ms scroll-reveal suppression, `data-console-nav="true"` / `data-console-drawer="true"` capture-scroll exclusions in `Header.tsx`, `data-console-drawer-open` z-index coordination in `AppShell.tsx`, and `--header-visible-height` sticky offsets across all workspace shells (`SuperadminNavShell`, `WorkspaceNavShell` [Owner, Staff, Hub Manager, Driver, Mediator, Advertiser], `MasterControlConsole`).
- **Explore Map Top-Left Default Controls (`lib/map/floating-dock.ts`, `DraggablePickNDropHandle.tsx`, `FloatingMapToolbar.tsx`):**
  - Anchored Pick N Drop launcher and Map Settings / Filters gear cleanly at the top-left corner (`minTopOffset` safely below header bar inside `mapOverlayFrameRef`) with Map Settings/Filters collapsed by default on initial load (`v9` storage key).
- **Precision Map Polygon Editor & Map Type Switcher (`components/maps/MapCoordinatePicker.tsx`):**
  - Replaced TerraDraw inside `MapInstanceController` with a single persistent native `google.maps.Polygon` ref toggling `setEditable` / `setDraggable` in place without clearing vertices on `Draw` ↔ `Edit Vertices` switch; added `Satellite · Hybrid · Map` toolbar toggle (auto-switching `hybrid` in Land Boundary mode and `roadmap` in Center Pin mode); gave the bottom floating draw pill `right-14` clearance over Google zoom buttons and aligned the crosshair pin tip accurately on target lat/lng.
- **Daywise Opening Hours & Listing Step 2/3 Cleanup (`lib/hours/daywise.ts`, `DaywiseHoursEditor.tsx`, `DaywiseHoursSheet.tsx`, `app/listing/[id]/page.tsx`, `lib/verticals/filter-catalog.ts`, `DiscoveryWorkspace.tsx`, `ListingEditorModal.tsx`, `ListingVerticalFieldsSection.tsx`, `listingVerticalProfiles.ts`):**
  - Shipped `DaywiseHoursEditor` (presets `Mon–Sat 9 AM – 6 PM`, `Daily 8 AM – 9 PM`, `24×7`, per-day `MON`–`SUN` Open/Closed toggle, `<CustomSelect />` times, 1-tap `Copy Mon to Tue–Sat`) replacing Step 3's single hours text field, plus single-row non-wrapping Step 3 modal footer buttons.
  - Shipped `DaywiseHoursSheet` on `/listing/[id]` with live IST status (`Asia/Kolkata`), expandable 7-day table highlighting `Today`, and ref-counted `useModalLock` `"Suggest New Timings"` modal writing to `public.listing_hour_suggestions`.
  - Wired `/explore?openNow=true` (and `open_now` filter) to evaluate `daywise_hours` in `Asia/Kolkata`.
  - Upgraded Turf/Venue Step 2 `Opening Hour`/`Closing Hour` to formatted `<CustomSelectModal />` (`06:00 AM`–`11:00 PM`) + `Peak Hourly Rate (₹)` & `Deposit %`, and upgraded Restaurant Step 2 `Cuisines` to interactive chips with custom add/remove.
- **Subscription Feature Gating (`SubscriptionPlansBuilder.tsx`, `ShareToBulletinModal.tsx`, `OwnerBookingManager.tsx`):**
  - Exposed `Can Post to Community Bulletin`, `Online Booking Engine`, `2D Seat Matrix Builder`, and `Max Bookable Resources` in `SubscriptionPlansBuilder` and synced them across `ShareToBulletinModal` and `OwnerBookingManager` (resource quota cap + 2D Seat Matrix Builder / Inter-City Bus upgrade gate linking to `/pricing`).

### 17.16 Sprint `v35b` — 2D Matrix Vehicle Seat Builder & Ecosystem-Wide Universal Booking Modal
- **Migration #79 (`20261205_pass_v35b_2d_seat_matrix_and_universal_bookings.sql`):**
  - Upgrades `public.bus_routes` with `seat_pricing_mode` (`per_seat` vs `per_person`), `seat_matrix_rows` (default 10), `seat_matrix_cols` (default 5), and `seat_matrix` (jsonb array of cells with `{ row, col, seat_id, label, cell_type, price_inr, tier_label }`).
  - Upgrades `public.bus_schedules` with `seat_pricing_mode` and `seat_matrix_override`.
  - Upgrades `get_bus_schedule_seat_map` to return `seat_pricing_mode`, `seat_matrix_rows`, `seat_matrix_cols`, and resolved `seat_matrix` (merging route blueprint and schedule overrides).
  - Upgrades `create_bus_ticket_booking` to support both `per_seat` mode (strictly validating selected seats against the active 2D matrix, rejecting driver/pathway/empty cells, and charging individual per-seat prices) and `per_person` open seating mode (generating unique collision-safe seat identifiers e.g. `PAX-<suffix>-1`, `PAX-<suffix>-2`, incrementing booked seat count against total capacity, and charging uniform base fare).
  - Audits operations with immutable `audit_logs` records.
- **Visual 2D Matrix Vehicle Seat Builder (`SeatMatrixBuilder.tsx`, `OwnerBusRoutesManager.tsx`, `lib/bookings/bus-types.ts`):**
  - Interactive grid editor for bus/transport operators supporting configurable rows (1..20) and columns (2..8), quick presets (`2+2 Luxury Coach`, `2+1 Sleeper / Semi-Sleeper`, `Winger / Cruiser 10-seater`, `Bolero / Sumo 9-seater`), cell types (`seat`, `pathway`, `driver`, `empty`), per-seat price & tier label (`Premium`, `Standard`, `Front Row`, `Sleeper Lower`, `Sleeper Upper`), bulk row/column tools, live seat count and revenue preview.
  - Gated by `can_use_seat_builder` subscription entitlement (direct `/pricing` upgrade prompt for lower plans), while keeping uniform `Per-Person (Open Seating)` accessible on all plans.
- **Upgraded Customer Bus Seat Selection Modal (`BusSeatBookingModal.tsx`, `InterCityBusTab.tsx`):**
  - Dynamically renders interactive 2D cabin layout with exact driver cabin, pathway alignment, per-seat tier badges, live price calculation, multi-seat selection, and boarding/dropoff points, or compact quantity counter with price calculation when schedule operates in `per_person` mode.
  - Seamless handoff to `<UniversalPaymentModal />` for escrow payment and digital boarding pass generation.
- **Listing Wizard & Owner Booking Mode Management (`ListingEditorModal.tsx`, `OwnerBookingManager.tsx`):**
  - Step 2 in Listing Wizard includes the Universal Booking Mode configuration card (`Online Booking Engine` toggle + booking mode selector across `slot_hourly`, `day_hall`, `nightly_stay`, `per_seat_matrix`, `per_person`, `appointment_slot`), gated by `can_accept_bookings`.
  - `OwnerBookingManager.tsx` exposes the dedicated `Bus Routes & Schedules` tab to listing operators with active transport/seat builder entitlements and allows configuring default booking modes in the `Setup & Policies` tab.
- **Universal Booking Modal (`components/bookings/UniversalBookingModal.tsx`):**
  - Single ref-counted `useModalLock` booking gateway supporting all 6 modes (`slot_hourly`, `day_hall`, `nightly_stay`, `per_seat_matrix`, `per_person`, `appointment_slot`), automatic entity detail and pricing hydration, date/time pickers (`<CustomDateTimeInput />`), guest/participant counters, deposit & balance computation, promo code application, `<UniversalPaymentModal />` escrow checkout, and 4-digit Check-In OTP confirmation.
- **Ecosystem-Wide Public Surfaces Integration:**
  - `/listing/[id]` (`ListingDetailHeroClient.tsx`, `app/listing/[id]/page.tsx`): Primary action strip and sticky bottom CTA feature "Book Now" / "Reserve Slot" / "Book Seat" opening `UniversalBookingModal`.
  - `/explore` (`SelectedListingCard.tsx`): Selected listing drawer card features contextual "Book Now" CTA when `booking_enabled` is true.
  - `/vehicles/[id]` (`VehicleDetailClient.tsx`): Subnav and booking card feature "Book Seat / Schedule" opening `UniversalBookingModal`.
  - `/bulletin` (`app/bulletin/page.tsx`): Linked entity chips and modal detail footer include "Book Now →" opening `UniversalBookingModal`.
  
### 17.17 Sprint `v36a` — POS Hardware Integration (Global HID Barcode Scanner, Silent ESC/POS Thermal Printing + RJ11 Cash Drawer Kick, and Customer-Facing Second Display)
- **Global HID Barcode Scanner & Web Audio Feedback (`lib/pos/barcodeScanner.ts`, `components/workspaces/pos/PosTerminalClient.tsx`):**
  - Global keyboard-wedge scanner hook (`usePosBarcodeScanner`) detecting rapid alphanumeric/dash keystroke bursts (`interKeyDelay <= 45ms`, `>=4` chars, terminated by `Enter` or `Tab`) anywhere in `/workspace/pos` without requiring manual search bar focus.
  - Matches barcodes against product SKU or catalog ID with instant 1-tap addition or quantity increment; warns with amber toast if item is out of stock.
  - Built-in Web Audio API synthesizer for crisp acoustic feedback:
    - `success`: 1760Hz double pip on item scan.
    - `alert`: 330Hz sawtooth buzz on out-of-stock scan.
    - `unknown`: 440Hz gentle tone opening the `+ Custom Item` form modal pre-filled with the scanned barcode.
  - Sound mute toggle with localStorage persistence (`dd_pos_sound_muted`) and top action bar indicator pill (`Scanner Ready` / `Scanner Off`).
- **Silent ESC/POS Thermal Printing & RJ11 Cash Drawer Kick (`lib/pos/escposPrinter.ts`, `components/workspaces/pos/PosHardwareModal.tsx`):**
  - Pure TypeScript ESC/POS thermal command encoder supporting both 80mm (48 columns) and 58mm (32 columns) paper formats with text alignment, bold headings, tabular line items, totals breakdown, and clean paper feed & partial cut (`GS V 66 0`).
  - RJ11 cash drawer kick pulse command (`ESC p 0 25 250` — pin 2, 50ms on, 500ms off) fired directly to hardware solenoids.
  - 4 connection drivers:
    1. `browser_print`: Universal styled `@media print` sheet.
    2. `bluetooth_escpos`: WebBluetooth API (`navigator.bluetooth.requestDevice` with serial/printer service UUIDs e.g. `000018f0-...`).
    3. `usb_escpos`: WebUSB API (`navigator.usb.requestDevice` with printer class `0x07` or vendor filters).
    4. `rawbt_intent`: Android RawBT print intent URI (`intent:base64#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`).
  - Configurable automation flags: `autoPrintReceipt` (automatically dispatches thermal print upon completed sale) and `autoOpenDrawerOnCash` (automatically kicks cash drawer on cash or split cash tenders).
  - `PosHardwareModal`: Ref-counted `useModalLock` settings dialog with connection mode selection, paper width toggle (80mm vs 58mm), auto-print / auto-drawer toggles, Test Slip print, and manual Kick Drawer test.
- **Hardware Integration across POS Modals (`PosReceiptModal.tsx`, `PosShiftModal.tsx`):**
  - `PosReceiptModal`: Added "Print Thermal" (invoking ESC/POS driver based on hardware preferences) and "Open Drawer" alongside existing "Print Slip" (browser) and WhatsApp sharing.
  - `PosShiftModal`: Added "Open Drawer" action in the cash counting & reconciliation section to allow cashiers to open the physical till during float checks or shift closing.
- **Customer-Facing Second Display (`lib/pos/displayChannel.ts`, `app/workspace/pos/display/page.tsx`, `components/workspaces/pos/PosCustomerDisplayClient.tsx`):**
  - Dedicated fullscreen route `/workspace/pos/display?listingId=...` for dual-screen POS terminals, external HDMI monitors, or secondary counter tablets.
  - Real-time cross-window synchronization via `BroadcastChannel('dd_pos_display_' + listingId)` with `localStorage` event fallback.
  - 3 dynamic display states:
    1. `idle`: Clean welcome screen with store branding, locality, and optional static store UPI QR.
    2. `cart_update`: Live scrolling line items, item counts, subtotal, discount, GST, and bold final total, paired with dynamic live-amount UPI QR for contactless customer scanning.
    3. `sale_completed`: Prominent celebration screen showing "Payment Successful", receipt code (`DD-POS-XXXXXX`), total paid, payment method, change returned (if cash), and 8-second countdown progress bar auto-returning to idle.
  - 1-tap "Customer Screen" launch button (`<a target="_blank">`) in `/workspace/pos` header bar.

### 17.18 Sprint `v36b` — Landscape Layout & Navbar Hardening, Auth-Restricted Consoles, Icon-Only POS/Guide Buttons, Modal Scroll-Lock Hardening & Subscription `can_use_pos` Gating
- **SQL Migration (`20261206_pass_v36b_pos_entitlement_and_ui_fixes.sql`):**
  - Adds `can_use_pos boolean NOT NULL DEFAULT false` to `public.subscription_plans`, backfills `can_use_pos = true` for active paid non-addon plans while preserving `is_default_free = true` as `false`, re-applies column-level `GRANT SELECT` excluding `target_user_ids`, refreshes `superadmin_list_subscription_plans()` with `auth.uid()` & `auth.jwt() ->> 'role'` checks, and logs an immutable `audit_logs` entry.
- **Mobile Landscape & Navigation Breakpoint Hardening (`app/globals.css`, `app/bulletin/page.tsx`, `components/navigation/Header.tsx`, `components/shared/AssistantWidget.tsx`):**
  - Raises `.nav-vertical-responsive` (`max-width: 1023px`) and `.nav-top-responsive` (`min-width: 1024px`) so mobile landscape viewports (`768px–1023px`) retain the left vertical icon rail without overflowing the top desktop navbar.
  - Upgrades `/bulletin` header & grid wrappers (`lg:flex-row lg:items-end`, `min-w-0`) for clean mobile-landscape proportions and removes the public `/bulletin` toolbar Console shortcut (`bulletin-advertiser-console-link`).
  - Centers `desktop-global-nav` with `flex-1 justify-center` & responsive padding, and keeps `AssistantWidget` anchored bottom-right (`yRatio: 1`) clearing the landscape left nav rail.
- **Strict Authenticated Console & Activity Isolation (`components/navigation/Header.tsx`, `components/guides/WorkspaceHelpDrawer.tsx`, `WorkspaceRouteHeaderBar.tsx`):**
  - Removes the top-bar `<Activity />` pulse button (`header-activity-link-btn`), strictly gates `effectiveRole`, `resolvedRealRole`, `canAccessAdmin`, and all `has*Hat` / `hasAnyWorkspaceHat` flags on `isAuthenticated`, and renders `'User Guide & Help'` for signed-out visitors.
  - Converts workspace `POS Counter` (`workspace-pos-quick-launch-btn`) and `Role Guide` (`workspace-hat-role-guide-btn`, `WorkspaceHelpButton compact`) into crisp `44×44` icon-only buttons (`w-11 min-w-[44px] h-11`) while expanding the mobile `Workspace: <Label>` switcher (`flex-1 min-w-0 max-w-xs justify-between`).
- **Reflective `can_use_pos` Subscription Entitlement & Consistency Audit (`lib/subscriptions/entitlements.ts`, `SubscriptionPlansBuilder.tsx`, `/pricing`, `/`, `/workspace/pos`, `OwnerPosLauncherPanel.tsx`, `OwnerStaffWorkspace.tsx`, `ListingEditorModal.tsx`):**
  - Adds `resolveOwnerCapabilities()` & `useOwnerCapabilities()` in `lib/subscriptions/entitlements.ts` (evaluating active `user_subscriptions -> subscription_plans`, `entitlement_overrides`, `is_default_free` fallback, listing `owner_id` delegation inheritance, and Superadmin bypass).
  - Exposes `Point of Sale (POS) Counter` (`can_use_pos`) in `SubscriptionPlansBuilder.tsx`, `/pricing` (`app/pricing/page.tsx` + `PricingComparisonClient.tsx`), and `/` featured plan cards (`app/page.tsx` + `LandingClient.tsx`).
  - Enforces `can_use_pos` across `app/workspace/pos/page.tsx` (SSR check + `PosWorkspaceRouteClient`), `PosTerminalClient.tsx`, `OwnerPosLauncherPanel.tsx`, `OwnerStaffWorkspace.tsx`, and `WorkspaceRouteHeaderBar.tsx` (showing an amber `<Lock />` dot when locked and rendering the **POS Upgrade Gate Card** → `/pricing` when `false`, with Staff owner-contact guidance and Superadmin bypass).
  - Audits `can_accept_bookings` and `can_use_seat_builder` inside `ListingEditorModal.tsx` Online Booking Mode toggles alongside `ShareToBulletinModal.tsx` (`can_post_bulletin`) and `OwnerBookingManager.tsx` / `SeatMatrixBuilder.tsx`.
- **Modal Scroll-Bleed Hardening (`app/globals.css`, `Header.tsx`, `UniversalBookingModal.tsx`, `UniversalPaymentModal.tsx`):**
  - Adds `html[data-modal-open='true'] { overscroll-behavior: none !important; }`, short-circuits `Header.tsx` scroll listeners whenever `document.documentElement.dataset.modalOpen === 'true'`, and enforces `overscroll-none` / `touch-none` backdrops with `overscroll-contain touch-pan-y` inner bodies across `UniversalBookingModal` and `UniversalPaymentModal`.

### 17.19 Sprint `v37a` — Full-Platform Verification & End-to-End Simulation Sweep
- **3-Viewport Live Headless Chromium Sweep (`390×844` Portrait, `844×390` Landscape, `1280×800` Desktop):**
  - Verified all 8 public routes (`/`, `/explore`, `/marketplace`, `/bookings`, `/bulletin`, `/civic`, `/vehicles`, `/pricing`) and auth redirect (`/workspace/pos` → `/login?next=%2Fworkspace%2Fpos`) with **0** horizontal overflow, **0** HTTP ≥400 / PostgREST errors, **0** page errors, and **0** console errors.
  - Verified zero unauthenticated Console/Workspace triggers or `'Role Guides'` labels on `/`, `/explore`, and `/bulletin`; verified landscape `/bulletin` heading layout (`"Lamka Community Bulletin"`, `height: 32px, width: 728px`) with zero nav clipping; verified `/explore` `draggable-pnd-map-handle` & collapsed `floating-map-toolbar` cleanly positioned in the top-left of the map container across all 3 viewports; and verified `data-modal-open="true"` scroll-lock isolation.
- **Code & Schema Wiring Audit (`v33a`–`v36b`) & Guardrails:**
  - Confirmed **0** `'motion/react'` imports (`'framer-motion'` only), **0** native `<select>` or native date/time inputs, **0** `window.alert`/`confirm`/`prompt`, intact `v23b` public bundle isolation, and complete schema/UI wiring across `SubscriptionPlansBuilder`, `PosTerminalClient` (+ HID barcode scanner, ESC/POS thermal & RJ11 drawer kick, `/workspace/pos/display` customer screen, `can_use_pos` upgrade gate), `SeatMatrixBuilder` / `OwnerBusRoutesManager` / `BusSeatBookingModal` / `UniversalBookingModal`, `MapCoordinatePicker` persistent `Polygon` & `Satellite · Hybrid · Map`, and `DaywiseHoursEditor` / `DaywiseHoursSheet`.
- **Audit Fixes Applied:**
  - `components/navigation/Header.tsx`: fixed Escape key handler excluding `[data-testid="header-workspace-dropdown-menu"]`, gated drawer title (`'Menu & Workspaces'` vs `'Menu & Guides'`) on `hydratedAuthenticated && hasAnyWorkspaceHat`, and switched drawer exit transition to `140ms–160ms` tween for deterministic Escape unmount.
  - `components/hub/HubWelcomeModal.tsx`: wired ref-counted `useModalLock(isOpen, handleClose)`, `overscroll-none` / `overscroll-contain` scroll-bleed guards, and `140ms` tween exit.
  - `components/home/LandingClient.tsx` & `components/shared/AssistantWidget.tsx`: aligned public footer/assistant labels to `'User Guide & Help'` / `'User Guide'` when unauthenticated or single-role.

