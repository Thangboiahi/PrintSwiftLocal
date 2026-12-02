# v37d-part1 — Customer Discovery, Commerce, Print, Real Estate & Bulletin (Live Local Playwright)

- **Run:** 2026-12-02T11:32:13.134Z against `http://127.0.0.1:3000` (headless Chromium)
- **Summary:** 6 PASS · 0 WARN · 0 FAIL
- **Customer persona:** `customer.lamka@sim.ddoodle.in` (`8f7808cd-8151-4f19-9c4a-2102c6b06296`), locality Dorcas Veng, onboarding completed
- **Method:** every customer action through the real UI; service key used only for pre-flight, DB assertions and cleanup; owner/agent visibility asserted via persona-scoped RLS sessions.

## Pre-flight

- `SKU-RICE-01` (Local Rice (5kg)): original stock_quantity=20, stock_count=20 → topped up to 20
- Dorcas Mart L2 locality: already linked (`d890159b-a82f-432a-a997-7c92955ab8b9`, depth 2)
- listing_shop_profiles: existing (ensured open); listing_restaurant_profiles: existing (ensured open); listing_print_profiles: existing (ensured open)
- Zion Hill menu: seeded 0, active items 2
- Entitlements: {"shop":true,"food":true,"print":true}
- Live published bulletins: 1 (target `b6ba020b-f860-43ba-b077-4c5a1bb9919b`)

## Flow Results

| Flow | Title | Status | Evidence |
| --- | --- | --- | --- |
| FLOW-D1 | Guest Discovery & Map | **PASS** | home: guestMenu=1, hamburger=0, consoleText=0; explore: markers~10, listingCards=4; search "Dorcas": dorcasCard=0, cards=0; dorcasTextMatches=2; locality filter "Dorcas Veng" options=1: cards=0, activeBadge=1; dorcasVisibleUnderFilter=true; realEstate chip=1, polygonLabel=true, bibleHillCard=0; pageErrors=0, http5xx=0 |
| FLOW-D2 | Marketplace Checkout (Dorcas Mart, Pay at Counter) | **PASS** | order DDS-2612-9605 rail=direct_counter status=confirmed total=₹320; stock 20->19 decremented=true; RLS customerSees=true, owner.shoppro sees=true, /activity shows code=true, nativeControls=0 |
| FLOW-D3 | Café Food Order (Zion Hill) | **PASS** | /activity shows code=true; order DDF-2612-6306 rail=direct_counter kitchen=new_order total=₹135 items=1; owner.cafe sees=true, nativeControls=0 |
| FLOW-D4 | Print & Digital Custom Request (Lamka QuickPrint) | **PASS** | /activity print card=true; service="Graphic & Banner DesignPosters, flex banners, invitations, cards & layouts" order PRT-261202-6F39A7 job_mode=custom_digital slug=graphic_banner_design quote_status=awaiting_shop_quote; owner.print sees=true, tagged=true, nativeControls=0 |
| FLOW-D5 | Real Estate Detail & Site-Visit Lead (Bible Hill) | **PASS** | map=true, polygonBadge=1, areaBadge=1, areaText=true; visit DDV-2612-3537 2026-12-03/morning status=requested; agent.realestate sees=true; trackUi=true; nativeControls=0 |
| FLOW-D6 | Bulletin Feed & Bookmark | **PASS** | feed cards=2; save aria "Save bulletin" -> "Remove bulletin from saved"; user_saved_items row=true |

## Runtime Health

- Uncaught page errors: 0
- HTTP 5xx responses: 0
- Native browser dialogs: 0

## Cleanup

- vertical_order_customer_otps: deleted 3
- print_order_files: deleted 0
- merchant_settlements: deleted 0
- merchant_settlements: deleted 0
- shop_orders: deleted 1
- restaurant_orders: deleted 1
- print_orders: deleted 1
- payment_intents: deleted 0
- vertical_order_customer_otps: deleted 0
- property_visit_requests: deleted 1
- enquiries: deleted 0
- user_saved_items: deleted 1
- bulletin_reports: deleted 0
- SKU-RICE-01 stock_quantity restored to pre-run baseline 20

