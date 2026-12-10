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
| 03 | Subscriptions, add-ons, promo codes, manual UPI, `/profile` ↔ `/workspace/owner` sync, slot-first Post Property pay-per | ⛔ Not run: no DB access in the cloud session (see Batch B) |
| 04 | Partner CRUD across verticals, media, subscription-loophole negatives, cropper, suggestions, moderation | ⛔ Not run (same blocker) |
| 05 | Staff delegation, operational actions, staff scope/RLS negatives | ⛔ Not run (same blocker) |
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

**Not executed.** This run happened in a Claude Code cloud container:

- There is no `.env.local`, so no Supabase URL, anon key, service-role key or `SIM_PASSWORD`. The app can't boot against the real project, and the harness exits at `helpers/env.ts`.
- The Supabase connector on this account can only see other projects (`dd-teck`, `DD-oodle-School-OS`, `CardGen`), not PrintSwift.
- The desktop folder `PrintSwiftLocal` on `DDTHANG` is listed under Remote Control but not offered to cloud sessions, so the run couldn't be moved to the machine that has the credentials.

As a result, the **pre-run leftover-row check (`%.e2e@sim.ddoodle.in`) was also not performed**, and Batch B created no test rows (nothing to clean up).

Recommended way to run Batch B: run it from a Claude Code session on the desktop (where `.env.local` and the dev server live). Alternatively, let cloud sessions use the `PrintSwiftLocal` folder (Claude desktop app → Settings → Claude Code → Remote Control) and resume here.
Injecting the service-role key as a cloud network secret is **not** recommended: the proxy would add it to every request to the Supabase host, including the app's own anon/user requests. That would bypass RLS and invalidate the Chapter 5 scope probes.
