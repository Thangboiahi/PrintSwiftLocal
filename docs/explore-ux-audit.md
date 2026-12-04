# `/explore` UX Audit — Real-User Simulation (2026-12-04)

> **Pass type:** read-only audit. No app source or SQL was changed.
> **Build under test:** existing `.next` production build (Next.js 15.5.29) served by `node server.js` on `127.0.0.1:3000` (stopped cleanly afterwards). The build predates HEAD `83d7096` by ~1 min; that commit only touched auth/seed/SQL files, none on the `/explore` path.
> **Harness:** Playwright Chromium (headless), guest session, Lamka hub (7 live listings: 1 shop, 2 booking venues incl. 1 bus, 1 generic shop, 1 print, 1 real-estate plot, 1 restaurant; 0 hotels; 0 civic).
> **Viewports:** Mobile Portrait `390×844` (mP) · Mobile Landscape `844×390` (mL) · Tablet `768×1024` (Tab) · Desktop `1440×900` (Desk). `isMobile/hasTouch` emulated on the first three.
> **Method:** 11 homepage deep links × 4 viewports, then per-viewport flows (search → vertical → sort → Clear All → reload, map pan, sheet/sidebar states, fullscreen ↔ navigate away/back, card → summary → primary CTA for every vertical, marker → selected card, Pick N Drop, booking HUD, Settings → Explore round-trip). Overlaps were measured from live bounding boxes of the overlay layers, not eyeballed.
> **Out of scope:** the known React `#418` streaming quirk (not investigated).

Severity: **P0** breaks a core flow or blocks the screen · **P1** wrong result, dead end or a primary control obstructed · **P2** friction, inconsistency or clutter.

---

## 0. Pass 3 Verification Status (2026-12-04)

> Final gate after Pass 1 (`7690b88`) and the scroll/modal follow-up (`27686c9`). Production build on `127.0.0.1:3000` (`next start`), headless Chromium, guest, Churachandpur/Lamka hub, the same 4 viewports. One hardened 4-viewport sweep (all navigations `domcontentloaded`, 8 s per-action timeout, 4-min cap; finished in 104 s, 0 page errors), one targeted re-check of the unverified items, and a mP/Tab fix-verification probe.

**Fixed in Pass 3**
- **P0 (new, same class as L1):** the first-visit *"Set your default map area"* toast (`explore-set-location-toast`, `fixed bottom-20 left-4 z-40`) sat on the collapsed/partial sheet's size controls and the first card CTAs on mP/Tab. It intercepted taps until dismissed. On the bottom-sheet layout it now anchors below the app top chrome and map top edge, and hides while the sheet is expanded (`DiscoveryWorkspace.tsx`). Verified: all 3 sheet controls are 44×44 and tappable with the toast showing, and print/food/visit CTAs open the inline host.
- **P1 (F2 regression):** with `?openNow=true` as the only filter, the badge counted it but no chip rendered, because `hasActiveFilterChips` omitted `openNowOnly` (`FilterBar.tsx`). Fixed. The chip now renders and is removable on 4/4 viewports, and Clear All clears the chip and the URL on 4/4.

| Item | mP | mL | Tab | Desk | Notes |
|---|---|---|---|---|---|
| **L1/L5** sheet size controls ≥44 px, unobstructed, no Assistant hijack | ✅ | n/a (split) | ✅ | n/a (split) | after the toast fix |
| **FAB clearance**: PnD *Confirm Pickup* / list CTAs / *Bulletin* / sidebar CTAs | ✅ | ✅ | ✅ | ✅ | the FAB is hidden while the action host, summary and PnD panel are open. Otherwise it docks clear: mP 334,418 and Tab 712,506 overlap none of the 7 visible list CTAs (sheet partial); Tab *Bulletin* tab 614,973 148×51 is clear (L10 resolved) |
| **F1** print card: a single *Order Print* CTA, no legacy strip | ✅ | ✅ | ✅ | ✅ | |
| **F2** `?openNow` chip + badge + remove + Clear All | ✅ | ✅ | ✅ | ✅ | fixed this pass |
| **F3** `?attr=for_rent` → infers `real_estate`, no ghost count | ✅ | ✅ | ✅ | ✅ | 0 non-real-estate cards when the badge > 0 |
| **F4** civic empty state ("Public services for Lamka are being added."), no map loop link | ✅ | ✅ | ✅ | ✅ | |
| **F5** Settings Simple Mode toggle 44×44, centred; hides draw/measure on `/explore` | ✅ | ✅ | ✅ | ✅ | |
| **F6** card body tap → summary modal | ✅ | ✅ | ✅ | ✅ | |
| **F7** summary primary → inline `UniversalAction` drawer (sticky `← Back` 67×44, title, `×` 44×44, scrollTop 0), no modal on `/explore`; close restores the sheet state | ✅ | ✅ | ✅ | ✅ | |
| **F7** fullscreen → `ExploreActionFullscreenHud` | ✅ | ✅ side-docked 360×366 | ✅ | ✅ | |
| **F7** outside `/explore` → `UniversalActionModal` (`/listing/:id?action=print`) | ✅ | ✅ | ✅ | ✅ | close 44×44 |
| **F13** filter tray collapsed on load and after deep-link navigation | ✅ | ✅ | ✅ | ✅ | |
| **L7** landscape summary: compact hero (~147 px band), title + primary CTA above the fold | n/a | ✅ | n/a | n/a | the hero is compact, not a two-column layout |
| **L22** desktop summary clear of `app-top-chrome` | n/a | n/a | n/a | ✅ | topbar y 163 > chrome bottom 150 |
| Landscape side-by-side split (map 452 + sidebar 306) | n/a | ✅ | n/a | n/a | |
| Zero horizontal overflow: `/explore`, Print, Shop, Food, Booking, Site Visit embedded flows | ✅ | ✅ | ✅ | ✅ | doc + host body `scrollWidth` |

**Base-map POI pins: "hide them always" (user decision).** The dead *Base Map POI Icons* switch (`map-layer-base-poi-toggle`) is removed from `FloatingMapToolbar` and `DiscoveryWorkspace`. `clickableIcons={false}` is kept, and `pointOfInterest` is set to `label.visible: false` in both the NEUTRAL and MIDNIGHT variants in `lib/map-cloud-styles.ts`. **Code done (dead switch removed); pending user action:** a valid Cloud Map ID with a POI-off style is still needed. The app currently falls back to `DEMO_MAP_ID` because the `.env` Map IDs aren't recognised for this API key's project (`store.tsx:516-548`). mapId resolution is unchanged.

**Selected-card and sidebar-action probe (mL 844×390, Desk 1440×900).** With `?focusListing=<id>` and the sidebar expanded, **no floating selected card renders, by design**. `resolveSelectedListingOverlayLayout` returns `shouldRenderFloatingOverlay=false` when the desktop panel is open (`lib/rules.test.ts` `desktopExpanded` / `mobileLandscapeExpanded`), so L23 "card over sidebar list" cannot occur. The selected listing is centred, and its sidebar card carries the primary CTA. The sidebar action host is covered by the F7 rows above: `desktop-sidebar-action-title`, `← Back` 67×44, `×` 44×44, scrollTop 0 and zero overflow for Print, Shop, Food, Booking and Site Visit. Collapse (`desktop-sidebar-collapse-btn`) and re-expand (`desktop-sidebar-expand-edge-btn`) both work on mL and Desk. The collapsed state has no overlapping *map-overlay* control pairs. The only overlaps are in the top chrome: the logo link with `hub-switcher-logo-pill` (63×10), and on Desk the `desktop-toggle-category-wrap-btn` sitting on the last category chip (32×32). The topmost element is the intended control in both cases, so both are logged as P2 (L24).

Still open (P2, unchanged by Pass 3): F9 label harmonisation outside the shared resolver, F10, F12 (needs a physical device), F14–F16, L12, L14–L16, L18 (the welcome modal lingers ~1 frame after *select*), L19, L24 (top-chrome overlaps above). The toast's own dismiss `×` is still below 44 px (P2).

---

## 1. Confirmed Functional & Layout Bugs

### 1A. Cross-viewport functional bugs

| # | Sev | Bug | Evidence (simulated) | Root cause (source) |
|---|-----|-----|----------------------|---------------------|
| F1 | **P1** | **Print card shows two contradictory CTAs.** "Lamka QuickPrint & Bindery" shows an `Order Print →` strip linking to `/listing/:id/print`, while the card's big primary button says **Enquire** and links to `/listing/:id`. Its `data-testid` is `order-print-listing-*`, so tests think it is "Order Print". | All 4 viewports, list and `?vertical=print_digital` | `ListingCard.tsx:167` works out the vertical from `listing_vertical`/`category` only, ignoring `printProfile`. `MapCardRegistry.tsx:57` uses `resolveListingVertical(item, printProfile)`. Different results put the card in `default → Enquire` (`ListingCard.tsx:318-322`), while the testid branch (`:723-725`) keys on `isAcceptingPrintOnline`. |
| F2 | **P1** | **`?openNow=true` applies a hidden filter that can't be cleared.** No chip, no badge count, no toggle. Clear All doesn't reset it, so it lasts until the next full load without the param. | mP/Tab: badge `null`, no "Open now" text anywhere | `setOpenNowOnly(true)` is called only from the URL parser (`DiscoveryWorkspace.tsx:3884`). There's no UI setter and no `setOpenNowOnly(false)` anywhere. It's also left out of `mobileUnifiedBadgeCount` (`:7550-7553`). |
| F3 | **P1** | **`?attr=for_rent` with no vertical does nothing, but still counts as an active filter.** The badge shows **1** while all 7 listings (shop, restaurant, turf…) still appear. | All 4 viewports: count 7, badge "1" | The attribute check only runs when `selectedVertical !== 'all'` (`DiscoveryWorkspace.tsx:5176`), but the badge adds `activeVerticalAttributes.length` without checking (`:7553`). There's no attr → vertical inference (`for_rent` → `real_estate`). |
| F4 | **P1** | **Civic dead-end loop.** `?vertical=civic_public` (alias → `public_civic`) returns "0 Listings — *No listings found in this area. Try zooming out*". The map still shows red hospital POIs (Google base layer), so the empty state looks wrong. `/civic` shows the same empty state, and its only exit, **"Open Civic Services on Map →"** (`CivicDirectoryPageClient.tsx:755`), loops straight back to the empty Explore view. | 4/4 viewports + `/civic` | The hub has no `listing_civic_profiles` data. The Explore empty-state copy is generic, and "Search Entire Directory" can't help because civic records don't exist at any scope. |
| F5 | **P1** | **Simple Mode can't be reached from Settings.** `/settings` has no Simple Mode control. `useSettings().updateSimpleMode` (`lib/hooks/useSettings.ts:566`) is never called anywhere, and `useSimpleMode()` is only *read* (`DiscoveryWorkspace.tsx:2045`, `FloatingMapToolbar.tsx:228`). A user can't turn it on or off. | Settings scan on all 4 viewports | Missing UI wiring. |
| F6 | **P1** | **Tapping a card does different things depending on its vertical.** Vertical cards (shop/restaurant/venue/real-estate) open the **Summary sheet**. Generic `ListingCard`s (Free Retail Shop, the print shop) instead **inline-highlight** with a floating `SelectedListingCard`. One gesture, two outcomes. | mP/mL/Tab/Desk | `MapCardRegistry` passes `onOpenSummary` to vertical cards but `onExpandDetails` plus inline highlight to `ListingCard`. |
| F7 | **P1** | **Booking opens a different surface depending on where you tap it.** List-card *Book Slot* → inline `UnifiedBookingFlow` in the sheet/sidebar (`onBook`). Summary *Book Slot* → `onStartInlineBooking` (same inline flow). Fullscreen → `BookingFullscreenHud`. But `BookingMapCard`/`HotelMapCard` **each mount their own fallback `UnifiedBookingModal`** (`BookingMapCard.tsx:306-315`, `HotelMapCard.tsx` equivalent), as do `BookingSummaryModal.tsx:315` and `HotelSummaryModal.tsx:270`. That's 4 parallel booking hosts. | Code + mP flow (inline flow opened, no modal) | Duplicated hosts; see §2. |
| F8 | **P1** | **The Food / Shop / Print / Site-visit CTAs all leave the map.** Every one does a full page load to `/listing/:id`, `/listing/:id/print` or `/listing/:id#request-visit`, losing map position, filters and sheet state. Restaurant needs a **second tap** (`View Menu`) on the detail page to reach the menu. | All viewports: `restaurant:cta → /listing/fae6…`, `shop:cta → /listing/2f64…`, `realestate:cta → …#request-visit` | Only booking and Pick N Drop have in-map hosts. |
| F9 | **P2** | **The same action has different labels and targets on each surface.** Restaurant: card `Menu & Order`/`Book Table` → `/listing/:id`; summary `View Menu`/`Order Menu` → `/listing/:id` and `Book Table` → `#reserve-table`; selected card `View Menu` → `?tab=menu`. Shop: `Browse Shop` / `Browse Shop & Order` / `Browse Catalogue` (`?tab=catalogue`). Real estate: `Request Visit` (card → `#request-visit`, summary → detail page with **no anchor**, `RealEstateSummaryModal.tsx:213-219`) vs `Request Site Visit` (selected card). The card's *Book Table* lands at the top of the page, not on `#reserve-table`. | CTA inventory captured from the DOM | Four independent resolvers: `ListingCard.primaryCta` (`:236-324`), the vertical `*MapCard`s, the `*SummaryModal`s, and `getListingVerticalConfig` (`lib/verticals/listing-vertical-config.ts:520-590`). Only the last is canonical. |
| F10 | **P2** | **`?mode=pick_n_drop&serviceType=gas` doesn't show the Gas/LPG mode during the pin stage on mP.** No "Gas/LPG" text, and the HUD service chips aren't mounted until fullscreen. The user can't tell the gas intent was carried over. (mL did render the text.) | mP `pnd gas: text=false` | The service selector only appears after pins are confirmed or in the fullscreen HUD. |
| F11 | **P2** | **The Civic summary's "Find Print & Digital Shops →" uses the legacy `?category=printing_digital_services`** instead of the canonical `?vertical=print_digital`, so it filters by sub-category, not by vertical. | `CivicSummaryModal.tsx:703` | Stale deep link. |
| F12 | **P2** | **Panning in "Visible Map Area" scope never re-counted or offered "Search this area"** (count stayed 7, `search-this-area-btn` never appeared) on touch-emulated mP/mL/Tab. Needs a re-check on a real device. | `pan: before 7 → after 7` | Possibly a touch-drag emulation limit. Flagged, not confirmed as a product bug. |
| F13 | **P2** | **The filter tray's expanded state survives navigation and reload.** After a user opens the tray once, every later deep link opens with the tray covering **~45 % of mP** and **~60 % of mL**. "Clear Filters" resets the chips but leaves the tray open. | mP/mL/Tab screenshots after the filter step | `updateDiscoveryCollapsed` is persisted and never auto-collapses on navigation, deep link or Clear. |
| F14 | **P2** | **The restaurant detail hero labels a café as "Businesses & Shops".** | `/listing/fae63eb5…` screenshot | The root category label is used instead of the vertical label. |
| F15 | **P2** | **The `theme_preset` palette doesn't reach vertical CTAs.** With Warm Clay + Dark applied (synced correctly: `data-theme-preset="clay"`, `--ps-accent` clay), the vertical cards keep hard-coded `bg-sky/emerald/orange/violet-600` primary buttons, so a themed app shows four unrelated button colours. | `x-explore-themed.png` | Tailwind colour literals in `*MapCard.tsx` CTAs. |
| F16 | **P2** | **The Summary hero placeholder has low contrast:** dark title text on a dark teal gradient (`Elim Arena…` is barely legible) in both light and dark themes. | mP/mL summary screenshots | Placeholder gradient plus `--ps-text` on the image layer. |

Verified working (no bug): every `?vertical=` value filters to the right card type and count; `?locality=new_lamka` sets the header selector to "New Lamka" (3 results); search `turf` + venue narrows 2 → 1; Clear All empties the search and returns to `/explore` (URL params dropped, and reload doesn't re-apply them); fullscreen toggles `document.fullscreenElement`, hides the bottom nav, and resets cleanly after navigating away and back; Back from `/listing/:id` restores the prior Explore URL; Dark + Warm Clay + Satellite from `/settings` apply on `/explore` with no horizontal overflow; no runtime page errors on `/explore`.

### 1B. Layout / overlap bugs by viewport

Overlaps come from measured bounding-box intersections (> 4 px both axes) between overlay layers.

| # | Sev | Viewport | Bug | Measured |
|---|-----|----------|-----|----------|
| L1 | **P0** | mP | **The Assistant FAB covers the bottom-sheet size control** (`▾ — ▴`) when the sheet is collapsed. Tapping "partial" or "expand" **opens the Assistant panel instead**, which then covers the whole screen. The user can't re-expand the list except by dragging the handle. | `assistant-docked-tab × sheet controls`; the click was intercepted (Playwright timeout) and `assistant-widget-panel` opened |
| L2 | **P1** | mP | **The FAB sits on the Pick N Drop `Confirm Pickup (A)` button** (bottom-right corner of the primary CTA). | `mP-L10.png` |
| L3 | **P1** | mP | **The FAB overlaps the list cards' right edge**: the venue price pill, the Locate icon, and the right side of *Enquire*/*Browse Shop*. | `assistant-docked-tab × mobile-listing-bottom-sheet 44×44` on every deep link |
| L4 | **P1** | mP | **The PnD pin-hint tooltip covers the "Pin Pickup (A) ✕" pill**, hiding the only close control for PnD mode until the hint is dismissed. | `mP-L10.png` |
| L5 | **P1** | mP | **Sheet size controls are 16×16 px**, far below the 44 px law. | `sheet-collapse/partial/expand-btn (16x16)` |
| L6 | **P1** | mL | **Expanded filter tray + header + announcement bar leave ~110–140 px of map** in landscape. With the tray open, the map is a thin strip and the sidebar shows less than one card. | `mL-M-sidebar-collapsed.png` |
| L7 | **P1** | mL | **The Summary sheet is all hero image.** The 300 px media hero fills the 390 px modal, so title, price and actions are all below the fold. | `mL-V-booking-summary.png` |
| L8 | **P1** | mL | **The FAB overlaps the sidebar's primary CTA** (`Browse Shop` cut off) and, with the sidebar collapsed, overlaps the **map toolbar and PnD handle** (`44×23`, `44×11`). | res2-mL |
| L9 | **P1** | mL | **The fullscreen Booking HUD covers ~80 % of the map**, and the selected-listing strip peeks out underneath it at bottom-left (two stacked surfaces). | `mL-B-booking-fs.png` |
| L10 | **P1** | Tab | **The FAB overlaps the bottom nav "Bulletin" tab** (`44×32`) and the sheet edge on every Explore state. | res-tab, all 11 links |
| L11 | **P1** | Tab | **The expanded sheet hides its own header and controls.** Once expanded under the open filter tray, the "7 Listings" row and `▾ — ▴` controls aren't visible, so there's no visible way back to the map except the tray's Map/List toggle. | `tab-M-sheet-expand-btn.png` |
| L12 | **P2** | Tab | **The 2-column grid is uneven.** The print card's `Order Print →` strip sits *outside* the card, so the left column runs out of step with the right. Vertical cards have different heights (Booking 180 px vs Shop 170 px vs Generic 200 px). | `tab-M-sheet-expand-btn.png` |
| L13 | **P1** | Desk | **The FAB overlaps the right sidebar's results list** (`44×44`) over card CTAs and Save icons when scrolling. | res-desk, all links |
| L14 | **P2** | Desk | **The toolbar has two adjacent "Map" buttons**: the search-scope `Map / All` toggle inside the search input, then the view-mode `Map / List` toggle. The search input is squeezed to ~120 px ("Search shops"). | `desk-00-base.png` |
| L15 | **P2** | Desk | **The category strip shows zero-count chips** ("Vehicles & Rentals (0)") and is a *category* taxonomy, while homepage deep links use the *vertical* taxonomy. The two chip systems never highlight each other. | `desk-00-base.png` |
| L16 | **P2** | Desk/mL | **The sidebar header repeats itself:** "Visible Map Area (7)" plus a separate "Map Area" scope badge on the same row. | `desk-00-base.png` |
| L17 | **P2** | All | **Booking and hotel cards have 28×28 Locate and Save icons** (top-right) below the 44 px law, and they **duplicate** the 44 px Locate and Save buttons in the card footer. | `smallCount` scan |
| L18 | **P2** | mL/Tab | **The Hub-welcome modal reappears after "Continue"** on the very first landscape/tablet load (dismiss had to be retried). Deep-link content renders blurred behind it. | `mL-00-base.png`, `tab-00-base.png` |
| L20 | **P1** | mP/Tab | **Inline booking opens with no visible venue title or Back/Close header.** The flow opens scrolled straight to "2. SELECT DATE & TIME SLOT(S)", and the header sits under the persisted filter tray and announcement bar. Past (disabled) slots fill the top of the grid. Users can't tell what they're booking or how to leave without the hardware Back button. | `mP-B-booking-open.png`, `tab-B-booking-open.png` |
| L21 | **P2** | Tab | **The 2-column sheet grid shows the same "Save venue" / "Locate" controls twice per booking and hotel card** (CTA scan: `Locate, Save, Share, Save, Locate, Book Slot`), so screen readers and keyboard users tab through six controls to reach one CTA. | `res2-tab.json › ctaLabels` |
| L22 | **P1** | Desk | **The Summary sheet's top bar slides under `app-top-chrome`** (overlap 510×19 to 510×45 px on the Booking, Shop and Restaurant summaries), clipping the title row and close control. The PnD map-handle shell also overlaps that top bar (44×22 to 44×44). | `res2-desk.json › V-*-summary:ov` |
| L23 | **P2** | Desk | **The print listing opens no summary on desktop.** Clicking it selects the card instead, and the `selected-listing-card` floats over the sidebar results list (379×53 overlap). The print vertical is the only one without a desktop summary path. Past booking slots also fill the first 4 rows of the desktop slot grid. | `desk-V-print-summary.png`, `desk-B-booking-open.png` |
| L19 | **P2** | All | **`map-top-right-utility-stack` and `map-extracted-fullscreen-btn` occupy the same box** (the fullscreen button is nested in the stack yet registered as its own floating layer), so the stack misreports as a 40×40 self-overlap. This is a hygiene issue, not visible. | every state |

### 1C. Environment / console (non-blocking)
- `Google Maps: Unable to fetch configuration for mapId DEMO_MAP_ID`. The map runs without a valid Map ID, so Advanced Markers and cloud styling are disabled in this build.
- Guest navigation to `/activity` and `/profile` RSC-prefetches `/login`. The middleware redirect resolved to `http://localhost:3000/login` while the app was served from `127.0.0.1`, which caused CORS failures and a full-page fallback (`getPublicOrigin`, `lib/env.ts:263`). This is local-host-only, but it's worth a guard.

---

## 2. Reusable Flow Extraction Map → `UniversalActionHost`

### 2.1 The template already exists: Booking
Booking is already an in-map, viewport-aware host. Generalise it instead of building something new:

| Piece | Location | Role |
|---|---|---|
| Host state | `DiscoveryWorkspace.tsx:5769` `handleOpenExploreBooking(target)` → `setActiveBookingTarget`, `setPanelMode('booking')` | Single entry; mutual exclusion (clears PnD, selection, summary, draw tools); picks the surface by state (`isFullscreenMap` → HUD, `isSplitScreen` → sidebar, else sheet `expanded`). |
| Summary → host bridge | `DiscoveryWorkspace.tsx:5837-5866` `summarySheetActions` via `ListingSummarySheetActionsContext` (`ListingSummarySheetShell.tsx:52`) | Lets any `*SummaryModal` start an in-map flow. |
| Sheet / sidebar mounts | `DiscoveryWorkspace.tsx:10286` (mobile sheet) and `:10693` (desktop sidebar) `<UnifiedBookingFlow embeddedInModal compactSingleColumn …/>` | Inline surfaces with back/close (`mobile-sheet-booking-back-btn`, `desktop-sidebar-booking-back-btn`). |
| Fullscreen mount | `DiscoveryWorkspace.tsx:9214` `<BookingFullscreenHud …/>` (`BookingFullscreenHud.tsx` props: `listingId, listingTitle, listingVertical, initialMode, initialResourceId, initialScheduleId, initialCheckIn, initialCheckOut, defaultExpanded, expandSignal, isSuppressed, onClose, onBooked, onExpandedChange, onLiveSummaryChange`) | Collapsible HUD with a live quote. |
| PnD sibling | `DiscoveryWorkspace.tsx:9162` `<PickNDropFullscreenHud/>` + URL hydration `:3633-4050` | Second in-map host; follows the same exclusion pattern. |

### 2.2 Proposed contract
```ts
type UniversalActionKind = 'book' | 'print' | 'food' | 'shop' | 'visit' | 'enquiry' | 'pnd';
interface UniversalActionTarget {
  kind: UniversalActionKind;
  listing: Pick<Listing,'id'|'title'|'locality'|'coordinates'|'contactPhone'|'listing_vertical'|'booking_mode'>;
  intent?: { // per-kind deep-link prefill
    resourceId?: string; checkIn?: string; checkOut?: string; scheduleId?: string; // book
    reserveTable?: boolean;                                                         // food
    productId?: string; qty?: number;                                               // shop
  };
}
// ListingSummarySheetActions gains: onStartAction(target: UniversalActionTarget)
// DiscoveryWorkspace: activeBookingTarget → activeActionTarget; panelMode 'booking' → 'action'
```
`<UniversalActionHost target surface="sheet|sidebar|hud" onClose onDone/>` switches on `kind` and renders one of the bodies below. It reuses the three existing mount points (sheet `:10286`, sidebar `:10693`, HUD `:9214`, with `BookingFullscreenHud` renamed or generalised to `ActionFullscreenHud`).

### 2.3 Bodies to plug in (exact sources and props)

| Kind | Body component (source) | Required props | Data it needs that today only comes from the server page | Client loader to add or reuse |
|---|---|---|---|---|
| **book** | `UnifiedBookingFlow` (`components/bookings/UnifiedBookingFlow.tsx`, 2.8k lines) | `listingId, listingTitle, listingVertical, initialMode, initialResourceId, initialScheduleId, initialCheckIn, initialCheckOut, embeddedInModal, compactSingleColumn, onClose, onBooked, onResolvedMetaChange, onLiveSummaryChange` | none (self-fetching) | already in place |
| **print** | `PrintOrderClient` (`components/print-orders/PrintOrderClient.tsx`, 3.5k lines; mounted at `app/listing/[id]/print/page.tsx:347`) | `listing: PrintShopListingSummary, profile: ListingPrintProfile \| null, hasActiveEntitlement, isPrintModuleEnabled, hubPauseMessage` | `fetchPrintPageServerData()` (`app/listing/[id]/print/page.tsx:28`) | Move it to `lib/print-orders/load-print-context.ts` (shared server + client), or add `GET /api/listings/:id/action-context?kind=print`. Add an `embedded`/`compact` prop (the page chrome is assumed today). Uploads must keep the private `print-documents` bucket + signed-URL path. |
| **food** | `RestaurantMenuClient` (`components/verticals/restaurants/RestaurantMenuClient.tsx`, 1.4k lines; mounted at `app/listing/[id]/page.tsx:1388`) | `listingId, listingTitle, listingLocality, listingLat, listingLng, contactPhone, profile: ListingRestaurantProfile, menuItems: RestaurantMenuItem[], hasActiveEntitlement, isModuleEnabled, canPayUpi, canPayManual, canDispatchPnd, canBookTable, escrowRequired` | profile + menu (already fetched client-side by `RestaurantSummaryModal.tsx:84-91`), entitlement (`has_active_commerce_entitlement` RPC), `can_*` from `fetchListingPublicCapabilities()` (`lib/subscriptions/public-capabilities.ts:102`) | Lift the summary-modal fetch into `useRestaurantActionContext(listingId)`. Table reservation is the `#reserve-table` block (`RestaurantMenuClient.tsx:546`), so expose `initialView: 'menu' \| 'reserve'`. |
| **shop** | `ShopStorefrontClient` (`components/verticals/shops/ShopStorefrontClient.tsx`, 1.1k lines; mounted at `page.tsx:1357`) | `listingId, listingTitle, listingLocality, listingLat, listingLng, contactPhone, profile: ListingShopProfile, products: StorefrontProductItem[], hasActiveEntitlement, isModuleEnabled, canPayUpi, canPayManual, canDispatchPnd, escrowRequired` | shop profile + products (already fetched by `ShopSummaryModal.tsx:57-64`), entitlement and capabilities as for food | `useShopActionContext(listingId)`. The floating cart bar (`shop-floating-cart-bar`) must dock *above* the host footer, not `fixed` to the viewport. |
| **visit** | `RealEstateDetailClient` (`components/verticals/real-estate/RealEstateDetailClient.tsx:51`; mounted at `page.tsx:1419`) | `listingId, listingTitle, listingLocality, contactPhone, profile: ListingRealEstateProfile, existingVisitRequest: PropertyVisitRequest \| null, isModuleEnabled` | profile (fetched by `RealEstateSummaryModal.tsx:73`), `existingVisitRequest` (auth-scoped read) | Split out a `SiteVisitRequestForm` from `RealEstateDetailClient` (the spec sheet stays on the detail page) so the host renders only the form. |
| **enquiry** | `EnquiryForm` (`components/discovery/EnquiryForm.tsx`; mounted at `page.tsx:2396`) | `listingId, listingTitle` | none | Ready now. Use it as the fallback `kind` for `general` and for print shops that aren't accepting orders. |
| **pnd** | existing PnD panel / `PickNDropFullscreenHud` | n/a | n/a | Keep it as is; just route the card/summary truck buttons through `onStartAction({kind:'pnd'})` instead of `<Link href="/explore?mode=pick_n_drop&pickupListingId=…">` (a self-navigation that re-runs URL hydration). |

### 2.4 Single CTA resolver
Make `getListingVerticalConfig(listing,{printProfile}).primaryCta` (`lib/verticals/listing-vertical-config.ts`) the **only** resolver, returning `{kind: UniversalActionKind, label}`. Delete the parallel switches in `ListingCard.tsx:236-324`, the hard-coded `<Link>`s in `RestaurantMapCard.tsx:284`, `ShopMapCard.tsx:268`, `RealEstateMapCard.tsx:424`, the `Order Print →` strip in `MapCardRegistry.tsx:125-133`, and the `shortcuts[0]` literals in the four `*SummaryModal`s. That fixes F1, F6, F8 and F9 in one change.

---

## 3. Redundant Pages & Buttons to Consolidate

### 3.1 Pages / routes

| Redundant | Today | Safe target |
|---|---|---|
| `/vehicles` | Renders `UnifiedBookingsHub initialTab="vehicles"`, the same component as `/bookings` (`app/vehicles/page.tsx:54`) | `308 → /bookings?tab=vehicles` (keep `q`, `type`). `/vehicles/[id]` stays. |
| `/listing/:id/book` | Already a redirect to `/listing/:id?…` (`app/listing/[id]/book/page.tsx:39`), yet `listing-vertical-config.ts:549` still *emits* it as the `book_slot` href | Emit `onStartAction({kind:'book'})` in-map and `/listing/:id?tab=slots` off-map. Keep the redirect for old links. |
| `/listing/:id/print` (as a destination from Explore) | Full page, the only way to order a print | Keep for SEO and shared links; Explore CTAs → `UniversalActionHost kind:'print'`. |
| `/pick-n-drop` | Redirect to `/explore?…` (`app/pick-n-drop/page.tsx:29`) | Keep as is (alias). Make sure no in-app link targets it. |
| `/civic` → "Open Civic Services on Map" | Loops into the empty `?vertical=public_civic` (F4) | Hide the link when the civic count is 0; otherwise → `/explore?vertical=public_civic&layer=civic`. |
| `/bookings?tab=buses` vs Explore bus card (`Lamka Express Travels`, `booking_venue` + `per_seat_matrix`) | Two ways to buy the same seat | Explore *Book Seat* → host `kind:'book'` with `initialScheduleId`; the `/bookings` buses tab stays as the "my tickets / browse all routes" listing. |
| Listing detail page duplicate back links | 3× `Explore → /explore` plus 2 different `Map →` links (`?vertical=…&focusLat=…` and `?listing=:id`) | One `← Map` → `/explore?focusListing=:id` (canonical key; `listing=`/`focusLat` stay parse-only aliases). |
| `?category=printing_digital_services` (Civic summary) | Legacy deep link | `/explore?vertical=print_digital`. |

### 3.2 Buttons / controls

| Surface | Redundant control | Action |
|---|---|---|
| `BookingMapCard`, `HotelMapCard` | Top-right 28 px **Locate** + **Save** *and* footer 44 px **Locate** + **Save** (`BookingMapCard.tsx:143-165` vs `:249-280`) | Drop the top-right pair. |
| Print card (`MapCardRegistry` strip + `ListingCard`) | `Order Print →` strip link **and** `Enquire` primary | One primary `Order Print` (or `Enquire` when not accepting); remove the strip link and keep the badges. |
| `ShopMapCard` | Green "Pick N Drop" pill looks tappable but isn't (`ShopMapCard.tsx:207-211`) | Make it the PnD action (icon button like `ListingCard`) or restyle it as a plain text badge. |
| Vertical cards vs `ListingCard` | Truck (PnD) icon only on generic cards; vertical cards have none, but their summary does | One consistent footer: `Share · Save · Locate · [PnD if canDispatchPnd] · Primary`. |
| Summary sheet top bar | Icon-only Directions / PnD / Save / Share / Recenter (5 unlabeled glyphs) **plus** Call / WhatsApp / Full Details shortcuts | Collapse to `Directions · Save · Share · ⋯` and fold PnD + Recenter into the overflow; label at ≥ sm. |
| Desktop toolbar | Search-scope `Map / All` toggle next to view-mode `Map / List` | Move scope into the sidebar header (already shows "Visible Map Area"); keep one *Map/List*. |
| Sidebar header | "Visible Map Area (7)" + "Map Area" badge | Keep one. |
| Restaurant card → detail → `View Menu` | Two taps to reach the menu | Host `kind:'food'` (or at least deep-link `?tab=menu`, which the page already honours, `page.tsx:286`). |
| Three nav rails on mL | Left vertical nav rail + top header menu + filter tray | Accept the rail; auto-collapse the tray in landscape (see §4). |

---

## 4. Card & Orientation Improvement Checklist

**Cards**
- [x] One CTA resolver (`getListingVerticalConfig`) for list card, map-pin selected card and summary (§2.4), with identical label + action everywhere.
- [x] Same tap semantics for every card: body → Summary sheet; primary → `UniversalActionHost`. Retire the inline-highlight path for generic `ListingCard`s, or give it to all cards.
- [ ] Footer row order fixed: `Share · Save · Locate · [PnD] · Primary` at 44 px. Remove the duplicate top-right 28 px icons (L17).
- [ ] Keep vertical badges and strips *inside* the card box (print strip, L12) so grid rows align. Give cards a fixed min-height per breakpoint.
- [ ] Primary CTA colour from `--btn-primary-bg` / `--ps-accent` with a vertical tint only on the badge (F15).
- [ ] Non-interactive pills (`Pick N Drop`, `4 Items`) must not look like buttons.
- [ ] Summary hero: cap at `min(40vh, 220px)`, and `120px` in landscape; fix the placeholder title contrast (F16).

**Assistant FAB (the single biggest overlap source)**
- [x] Hide the FAB when any of these is open: bottom sheet `collapsed` (it sits on the size control), PnD panel, booking/action host, Summary sheet, fullscreen HUD.
- [ ] Otherwise dock it with `bottom: calc(var(--bottom-nav-h) + var(--sheet-peek-h) + 12px)` on mP/Tab, and `right: sidebarWidth + 12px` on mL/Desk, so it clears the sidebar list (L3, L8, L10, L13).

**Mobile Portrait (390×844)**
- [x] Sheet size controls → 44 px targets; move them left of centre, away from the FAB lane (L1, L5).
- [x] Auto-collapse the filter tray on deep link, on Clear, and after a chip tap; don't persist the "expanded" state across sessions (F13).
- [ ] The PnD hint tooltip must not cover the `Pin Pickup ✕` pill; anchor it under the pill (L4).
- [ ] Show the PnD service mode (Parcel/Ride/Gas) as a chip in the pin stage (F10).

**Mobile Landscape (844×390)**
- [ ] Collapse the announcement bar to an icon and merge the header + search rows when `height < 480` (~138 px of chrome today).
- [ ] Filter tray as a right-side drawer, not a top push-down (L6).
- [ ] Sidebar ≥ 1 full card visible; the FAB must not overlap it (L8).
- [ ] Fullscreen action HUD max-height 70 % with the selected strip hidden while it's open (L9).
- [ ] Summary sheet two-column (media left 40 %, details right) (L7).

**Tablet (768×1024)**
- [x] The FAB must not overlap the bottom nav (L10).
- [ ] The expanded sheet keeps its header and size controls sticky under the tray (L11).
- [ ] Consider the split layout (sidebar) from 768 px wide in portrait instead of the phone bottom-sheet; the 2-col grid works better in a sidebar.

**Desktop (1440×900)**
- [ ] One search-scope control (L14); widen the search input to ≥ 280 px.
- [ ] Unify the category strip and vertical pills into one chip system; hide zero-count chips (L15).
- [ ] Sidebar header: a single "N in view" label (L16).

**Filters & deep links**
- [x] `openNow`: add a visible "Open now" chip; include it in the badge and Clear All (F2).
- [x] `attr` without `vertical`: infer the vertical from an attr → vertical map (`for_rent`, `patta_verified` → `real_estate`; `pure_veg` → `restaurant_food`; `hourly_turf` → `booking_venue`) or drop and un-count it (F3).
- [x] Empty-state copy per vertical; for civic with 0 records show "Public services for this hub are being added" + *Suggest*, not "zoom out" (F4).
- [x] Settings: add a Simple Mode toggle wired to `updateSimpleMode` (F5).
- [ ] Re-test "Visible Map Area" pan → *Search this area* on a physical device (F12).
