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
