# DD oodle — Pass `v37c-part2` Interactive UI Verification Report

- **Run Timestamp:** 2026-12-02T06:42:33.203Z
- **Target Base URL:** `http://127.0.0.1:3000`
- **Summary:** 10 PASS · 1 WARN · 0 FAIL
- **Uncaught Page Errors:** 0
- **HTTP 5xx Responses:** 0

## Step Results

| Step | Flow | Status | Details |
| :--- | :--- | :---: | :--- |
| `FLOW-1` | Superadmin Approvals & Listing Readiness | **WARN** | Published 7/8 listings, Dorcas L2=false, Turf+Bus booking_enabled=true, Vehicles active=true |
| `FLOW-2A-owner.free` | POS Upgrade Gate (owner.free) | **PASS** | pos-upgrade-gate-card=true, pricingHref=/pricing |
| `FLOW-2A-agent.realestate` | POS Upgrade Gate (agent.realestate) | **PASS** | pos-upgrade-gate-card=true, pricingHref=/pricing |
| `FLOW-2B` | Dorcas Mart POS Shift Open + HID Scan + Cash Sale + BroadcastChannel Display | **PASS** | ownerCashTotal=₹320, displaySyncedCart=true, displayShowedThanks=true |
| `FLOW-2C` | Delegated Staff Split Cash+UPI POS Sale | **PASS** | staff.shop completed Split sale ₹320 (Cash ₹160 + UPI ₹160) |
| `FLOW-2D` | Shift Close (Exact ₹0) + Stock Decrement + POS Badge + Bulletin Share | **PASS** | variance="Cash Drawer VarianceExact ₹0", stockDelta=2, posBadge=true, bulletinPosted=false |
| `FLOW-2F` | Print Desk POS Counter Sale | **PASS** | Recorded Print Desk POS sale |
| `FLOW-3` | Real Estate Precision Map (Hybrid + Starter Box + Edit Vertices + Persist) | **PASS** | polygonStillVisible=true, boundaryGeojsonSaved=true, area_sq_ft=17462 |
| `FLOW-4` | Sports Turf Rates & Walk-In Slot Block | **PASS** | Base=₹800, Peak=₹1200, Deposit=50%, blocks=1 |
| `FLOW-5` | Inter-City Bus 2D Seat Matrix + Per-Person Route + Counter Block & Walk-In Ticket | **PASS** | routes=12, schedules=5, tickets=3, blocked1C1D=true, walkIn1B=true |
| `FLOW-6` | Driver Online Toggle (driver.pnd) | **PASS** | drivers.is_online=true, kyc_status=verified |

## Post-Run Cleanup

- bus_ticket_bookings: deleted 1 row(s) created by this run
- bus_schedules: deleted 1 row(s) created by this run
- bus_routes: deleted 2 row(s) created by this run
- resource_bookings: deleted 0 row(s) created by this run

