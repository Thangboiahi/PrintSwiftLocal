'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Building2,
  Calendar,
  ExternalLink,
  MessageSquare,
  Printer,
  QrCode,
  Share2,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Ticket,
  Users,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import type { OwnedListingSummary } from '@/lib/auth/owner-entity-guard';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { EntityMiniWorkspaceShell } from '@/components/workspaces/owner/EntityMiniWorkspaceShell';
import { ListingFeatureSwitchboardModal } from '@/components/workspaces/owner/ListingFeatureSwitchboardModal';
import { PartnerVehiclesBoard } from '@/components/vehicles/PartnerVehiclesBoard';
import { ShareSheetModal } from '@/components/ui/ShareSheetModal';
import { QrKitStudioModal } from '@/components/scanner/QrKitStudioModal';
import type { ScrollableTabItem } from '@/components/ui/ScrollableTabRail';
import type { Listing } from '@/lib/types';

type BusinessMiniTab =
  | 'overview'
  | 'catalogue'
  | 'menu'
  | 'print'
  | 'bookings'
  | 'counter'
  | 'team';

export interface BusinessMiniWorkspaceClientProps {
  listing: OwnedListingSummary;
  siblingListings: Array<{
    id: string;
    title: string;
    locality: string | null;
    listing_vertical: string | null;
  }>;
}

export function BusinessMiniWorkspaceClient({
  listing,
  siblingListings,
}: BusinessMiniWorkspaceClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const fc = (listing.feature_config || {}) as Record<string, unknown>;
  const vertical = String(listing.listing_vertical || '').toLowerCase();

  const hasCatalogue =
    vertical === 'shop_catalogue' || Boolean(fc.catalogue_enabled || fc.shop_enabled);
  const hasMenu =
    vertical === 'restaurant_food' || Boolean(fc.menu_enabled || fc.restaurant_enabled);
  const hasPrint =
    vertical === 'print_digital' || Boolean(fc.print_enabled);
  const hasBookings =
    vertical === 'booking_venue' ||
    vertical === 'hotel_stay' ||
    Boolean(fc.booking_enabled || fc.venue_booking_enabled || fc.table_booking_enabled);
  const hasCounter = Boolean(listing.is_booking_counter);
  const hasPos = Boolean(fc.pos_enabled || hasCatalogue || hasMenu);

  const tabs = useMemo<ReadonlyArray<ScrollableTabItem<BusinessMiniTab>>>(() => {
    const list: ScrollableTabItem<BusinessMiniTab>[] = [
      { id: 'overview', label: 'Overview', icon: Store, testId: 'biz-tab-overview' },
    ];
    if (hasCatalogue) {
      list.push({ id: 'catalogue', label: 'Catalogue', icon: ShoppingBag, testId: 'biz-tab-catalogue' });
    }
    if (hasMenu) {
      list.push({ id: 'menu', label: 'Menu & Tables', icon: UtensilsCrossed, testId: 'biz-tab-menu' });
    }
    if (hasPrint) {
      list.push({ id: 'print', label: 'Print Queue', icon: Printer, testId: 'biz-tab-print' });
    }
    if (hasBookings) {
      list.push({ id: 'bookings', label: 'Bookings & Stays', icon: Calendar, testId: 'biz-tab-bookings' });
    }
    if (hasCounter) {
      list.push({ id: 'counter', label: 'Counter Board', icon: Ticket, testId: 'biz-tab-counter' });
    }
    list.push({ id: 'team', label: 'Team, Money & Edit', icon: Wallet, testId: 'biz-tab-team' });
    return list;
  }, [hasCatalogue, hasMenu, hasPrint, hasBookings, hasCounter]);

  const rawTab = searchParams.get('tab') as BusinessMiniTab | null;
  const [activeTab, setActiveTab] = useState<BusinessMiniTab>(
    rawTab && tabs.some((t) => t.id === rawTab) ? rawTab : 'overview'
  );
  const [switchboardOpen, setSwitchboardOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [enquiryCount, setEnquiryCount] = useState(0);
  const [reviewCount, setReviewCount] = useState(0);

  const loadPulse = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    const [enqRes, revRes] = await Promise.all([
      supabase.from('enquiries').select('id', { count: 'exact', head: true }).eq('listing_id', listing.id),
      supabase.from('reviews').select('id', { count: 'exact', head: true }).eq('listing_id', listing.id),
    ]);
    setEnquiryCount(enqRes.count ?? 0);
    setReviewCount(revRes.count ?? 0);
  }, [listing.id]);

  useEffect(() => {
    void loadPulse();
  }, [loadPulse]);

  const listingForSwitchboard = useMemo(
    () =>
      ({
        id: listing.id,
        ownerId: listing.owner_id,
        title: listing.title,
        category: (listing.category || 'business') as Listing['category'],
        listing_vertical: listing.listing_vertical || undefined,
        feature_config: listing.feature_config || undefined,
      }) as unknown as Listing,
    [listing]
  );

  const publicUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/listing/${listing.id}`
      : `/listing/${listing.id}`;

  const capabilityPills = [
    { label: 'Catalogue', active: hasCatalogue },
    { label: 'Menu & Tables', active: hasMenu },
    { label: 'Print Queue', active: hasPrint },
    { label: 'Bookings', active: hasBookings },
    { label: 'Counter Board', active: hasCounter },
    { label: 'Counter POS', active: hasPos },
  ];

  const verticalLabelMap: Record<string, string> = {
    shop_catalogue: 'Shop & Catalogue',
    restaurant_food: 'Restaurant & Café',
    print_digital: 'Print & Digital',
    booking_venue: 'Bookings & Venue',
    local_service: 'Local Service',
    business: 'Local Business',
  };
  const rawVertical = String(listing.listing_vertical || listing.category || 'business');
  const subtitleParts = [
    listing.locality || 'Lamka',
    verticalLabelMap[rawVertical] || rawVertical.replace(/_/g, ' '),
  ];

  return (
    <>
      <EntityMiniWorkspaceShell<BusinessMiniTab>
        entityKind="business"
        entityId={listing.id}
        title={listing.title}
        subtitle={subtitleParts.join(' · ')}
        backHref="/workspace/owner?tab=listings"
        backLabel="All Businesses"
        thumbnailUrl={listing.thumbnail_url || listing.images?.[0] || null}
        fallbackIcon={<Building2 className="h-7 w-7" />}
        isVerified={listing.is_verified}
        statusLabel={listing.status === 'published' ? 'Published' : listing.status || 'Draft'}
        statusTone={listing.status === 'published' ? 'accent' : 'warning'}
        switcherOptions={siblingListings.map((s) => ({
          id: s.id,
          label: s.title,
          subtitle: s.locality || 'Lamka',
          href: `/workspace/owner/listings/${s.id}`,
        }))}
        primaryAction={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSwitchboardOpen(true)}
              data-testid="biz-open-features-btn"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Features</span>
            </button>
            {hasPos && (
              <Link
                href={`/workspace/pos?listingId=${encodeURIComponent(listing.id)}`}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] whitespace-nowrap"
              >
                <span>Open POS →</span>
              </Link>
            )}
          </div>
        }
        onOpenQr={() => setQrOpen(true)}
        qrLabel="QR Kit"
        moreItems={[
          {
            id: 'public-page',
            label: 'View Public Page',
            icon: <ExternalLink className="h-4 w-4" />,
            onClick: () => window.location.assign(`/listing/${listing.id}`),
          },
          {
            id: 'share',
            label: 'Share Business Link',
            icon: <Share2 className="h-4 w-4" />,
            onClick: () => setShareOpen(true),
          },
        ]}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      >
        {/* OVERVIEW */}
        {activeTab === 'overview' && (
          <div data-testid="biz-panel-overview" className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-1">
                <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">Enquiries</span>
                <p className="text-xl font-black text-[var(--ps-text)] tabular-nums">{enquiryCount}</p>
              </div>
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-1">
                <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">Reviews</span>
                <p className="text-xl font-black text-[var(--ps-text)] tabular-nums">{reviewCount}</p>
              </div>
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-1">
                <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">Enabled Modules</span>
                <p className="text-xl font-black text-[var(--ps-text)] tabular-nums">
                  {capabilityPills.filter((p) => p.active).length}
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-1">
                <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">Status</span>
                <p className="text-sm font-extrabold text-[var(--ps-text)] capitalize">
                  {listing.status || 'Draft'}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                  Business Capabilities
                </h2>
                <button
                  type="button"
                  onClick={() => setSwitchboardOpen(true)}
                  className="text-xs font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                >
                  Configure Features →
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {capabilityPills.map((cap) => (
                  <span
                    key={cap.label}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                      cap.active
                        ? 'border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        cap.active ? 'bg-emerald-500' : 'bg-[var(--ps-border)]'
                      }`}
                    />
                    {cap.label}: {cap.active ? 'Live' : 'Off'}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <MessageSquare className="h-4 w-4 text-[var(--ps-accent)]" />
                <div>
                  <p className="text-xs font-extrabold text-[var(--ps-text)]">
                    Enquiries &amp; Customer Reviews
                  </p>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Reply to customer messages and reviews from your portfolio hub.
                  </p>
                </div>
              </div>
              <Link
                href="/workspace/owner?tab=enquiries"
                className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
              >
                Open Inbox →
              </Link>
            </div>
          </div>
        )}

        {/* CAPABILITY-SPECIFIC TABS */}
        {activeTab === 'catalogue' && hasCatalogue && (
          <div
            data-testid="biz-panel-catalogue"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-3"
          >
            <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
              Shop Catalogue &amp; SKU Stock
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)]">
              Manage published products (1×), vault items (2×), and barcode SKUs for {listing.title}.
            </p>
            <div className="flex flex-wrap gap-2">
              <Link
                href="/workspace/owner?tab=shop"
                className="inline-flex min-h-[44px] items-center rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)]"
              >
                Open Catalogue Manager →
              </Link>
              <Link
                href={`/workspace/pos?listingId=${encodeURIComponent(listing.id)}`}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)]"
              >
                Open Counter POS
              </Link>
            </div>
          </div>
        )}

        {activeTab === 'menu' && hasMenu && (
          <div
            data-testid="biz-panel-menu"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-3"
          >
            <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
              Menu, Kitchen Orders &amp; Table Reservations
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)]">
              Manage dishes, dine-in QR tables, and live kitchen prep queue for {listing.title}.
            </p>
            <Link
              href="/workspace/owner?tab=restaurant"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)]"
            >
              Open Menu &amp; Kitchen Queue →
            </Link>
          </div>
        )}

        {activeTab === 'print' && hasPrint && (
          <div
            data-testid="biz-panel-print"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-3"
          >
            <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
              Print Orders &amp; Rate Card
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)]">
              Process incoming PDF print jobs, rate tiers, and collection QR handovers for {listing.title}.
            </p>
            <Link
              href="/workspace/owner?tab=print"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)]"
            >
              Open Print Queue →
            </Link>
          </div>
        )}

        {activeTab === 'bookings' && hasBookings && (
          <div
            data-testid="biz-panel-bookings"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-3"
          >
            <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
              Venue Slots, Rooms &amp; Check-In QR
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)]">
              Manage slot grids, nightly stay inventory, and check-in scans for {listing.title}.
            </p>
            <Link
              href="/workspace/owner?tab=bookings"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)]"
            >
              Open Bookings Manager →
            </Link>
          </div>
        )}

        {activeTab === 'counter' && hasCounter && (
          <div data-testid="biz-panel-counter">
            <PartnerVehiclesBoard counterListingIds={[listing.id]} />
          </div>
        )}

        {/* TEAM, MONEY & EDIT */}
        {activeTab === 'team' && (
          <div data-testid="biz-panel-team" className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-2.5">
              <h2 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                <Users className="h-4 w-4 text-[var(--ps-accent)]" />
                Staff &amp; Delegation
              </h2>
              <p className="text-xs text-[var(--ps-text-muted)]">
                Invite counter staff, kitchen managers, or print desk operators scoped to {listing.title}.
              </p>
              <Link
                href="/workspace/owner?tab=staff"
                className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
              >
                Manage Staff →
              </Link>
            </div>
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-2.5">
              <h2 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                <QrCode className="h-4 w-4 text-[var(--ps-accent)]" />
                Edit Details &amp; QR Kit Studio
              </h2>
              <p className="text-xs text-[var(--ps-text-muted)]">
                Update opening hours, cover photos, and print tabletop or counter QR posters.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setQrOpen(true)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer"
                >
                  <QrCode className="h-4 w-4" />
                  <span>Open QR Kit</span>
                </button>
                <Link
                  href="/workspace/owner?tab=listings"
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)]"
                >
                  Edit Business
                </Link>
              </div>
            </div>
          </div>
        )}
      </EntityMiniWorkspaceShell>

      <ListingFeatureSwitchboardModal
        isOpen={switchboardOpen}
        listing={listingForSwitchboard}
        onClose={() => setSwitchboardOpen(false)}
        onSaved={() => {
          router.refresh();
        }}
      />

      <ShareSheetModal
        isOpen={shareOpen}
        onClose={() => setShareOpen(false)}
        payload={{
          title: listing.title,
          text: subtitleParts.join(' · '),
          url: publicUrl,
          whatsappMessage: `${listing.title} — ${publicUrl}`,
          imageUrl: listing.thumbnail_url || listing.images?.[0] || null,
          categoryLabel: 'Local Business',
          verticalBadge: 'Business',
          locality: listing.locality || null,
          priceLabel: null,
          rating: null,
          isVerified: listing.is_verified,
          subtitle: subtitleParts.join(' · '),
          monogram: null,
          useBrandLogo: false,
          bulletinEntity: null,
        }}
      />

      {qrOpen && (
        <QrKitStudioModal
          open
          listing={{
            id: listing.id,
            title: listing.title,
            vertical: listing.listing_vertical || 'shop_catalogue',
          }}
          brandedUnlocked={true}
          entitlementLoading={false}
          onUpgrade={() => window.location.assign('/pricing')}
          onClose={() => setQrOpen(false)}
        />
      )}
    </>
  );
}
