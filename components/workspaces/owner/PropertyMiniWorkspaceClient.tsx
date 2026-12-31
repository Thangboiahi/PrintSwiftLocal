'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  CalendarCheck,
  CheckCircle2,
  Compass,
  ExternalLink,
  Home,
  MapPin,
  MessageSquare,
  QrCode,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  View,
} from 'lucide-react';
import type { OwnedListingSummary } from '@/lib/auth/owner-entity-guard';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { EntityMiniWorkspaceShell } from '@/components/workspaces/owner/EntityMiniWorkspaceShell';
import { ShareSheetModal } from '@/components/ui/ShareSheetModal';
import { QrKitStudioModal } from '@/components/scanner/QrKitStudioModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import type { ScrollableTabItem } from '@/components/ui/ScrollableTabRail';

type PropertyMiniTab = 'overview' | 'map360' | 'visits' | 'details';

interface VisitRow {
  id: string;
  visitor_name: string | null;
  preferred_date: string | null;
  preferred_slot: string | null;
  status: string;
  notes: string | null;
}

interface EnquiryRow {
  id: string;
  sender_name: string | null;
  message: string | null;
  status: string | null;
  created_at: string;
}

function formatInrShort(val: number | null): string {
  if (!val || val <= 0) return 'Price on request';
  if (val >= 10000000) return `₹${(val / 10000000).toFixed(2).replace(/\.00$/, '')} Cr`;
  if (val >= 100000) return `₹${(val / 100000).toFixed(1).replace(/\.0$/, '')}L`;
  return `₹${Math.round(val).toLocaleString('en-IN')}`;
}

export interface PropertyMiniWorkspaceClientProps {
  listing: OwnedListingSummary;
  siblingListings: Array<{
    id: string;
    title: string;
    locality: string | null;
    listing_vertical: string | null;
  }>;
}

export function PropertyMiniWorkspaceClient({
  listing,
  siblingListings,
}: PropertyMiniWorkspaceClientProps) {
  const searchParams = useSearchParams();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const tabs = useMemo<ReadonlyArray<ScrollableTabItem<PropertyMiniTab>>>(
    () => [
      { id: 'overview', label: 'Overview & Status', icon: Home, testId: 'prop-tab-overview' },
      { id: 'map360', label: 'Map Polygon & 360°', icon: Compass, testId: 'prop-tab-map360' },
      { id: 'visits', label: 'Site Visits & Leads', icon: CalendarCheck, testId: 'prop-tab-visits' },
      { id: 'details', label: 'Details & QR Signboard', icon: QrCode, testId: 'prop-tab-details' },
    ],
    []
  );

  const rawTab = searchParams.get('tab') as PropertyMiniTab | null;
  const [activeTab, setActiveTab] = useState<PropertyMiniTab>(
    rawTab && tabs.some((t) => t.id === rawTab) ? rawTab : 'overview'
  );
  const [propStatus, setPropStatus] = useState<string>(listing.property_status || 'available');
  const [confirmedAt, setConfirmedAt] = useState<string | null>(listing.freshness_confirmed_at);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [enquiries, setEnquiries] = useState<EnquiryRow[]>([]);
  const [loadingLeads, setLoadingLeads] = useState(true);

  const loadLeads = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setLoadingLeads(false);
      return;
    }
    setLoadingLeads(true);
    try {
      const [visitRes, enqRes] = await Promise.all([
        supabase
          .from('property_visit_requests')
          .select('id, requester_name, preferred_date, preferred_slot, status, message')
          .eq('listing_id', listing.id)
          .order('created_at', { ascending: false })
          .limit(30),
        supabase
          .from('enquiries')
          .select('id, sender_name, message, status, created_at')
          .eq('listing_id', listing.id)
          .order('created_at', { ascending: false })
          .limit(30),
      ]);
      setVisits(
        ((visitRes.data || []) as Array<Record<string, unknown>>).map((v) => ({
          id: String(v.id),
          visitor_name: v.requester_name ? String(v.requester_name) : null,
          preferred_date: v.preferred_date ? String(v.preferred_date) : null,
          preferred_slot: v.preferred_slot ? String(v.preferred_slot) : null,
          status: String(v.status || 'pending'),
          notes: v.message ? String(v.message) : null,
        }))
      );
      setEnquiries(
        ((enqRes.data || []) as Array<Record<string, unknown>>).map((e) => ({
          id: String(e.id),
          sender_name: e.sender_name ? String(e.sender_name) : null,
          message: e.message ? String(e.message) : null,
          status: e.status ? String(e.status) : null,
          created_at: String(e.created_at || ''),
        }))
      );
    } finally {
      setLoadingLeads(false);
    }
  }, [listing.id]);

  useEffect(() => {
    void loadLeads();
  }, [loadLeads]);

  const handleLifecycleChange = async (next: 'available' | 'under_negotiation' | 'sold') => {
    if (next === propStatus) return;
    if (next === 'sold') {
      const ok = await confirm({
        title: 'Mark property as Sold / Rented?',
        description: 'Public visitors will see this listing as closed until you reopen it.',
        confirmLabel: 'Mark Sold / Rented',
        cancelLabel: 'Cancel',
        variant: 'danger',
      });
      if (!ok) return;
    }
    setUpdatingStatus(true);
    try {
      const apiStatus =
        next === 'under_negotiation'
          ? 'under_offer'
          : next === 'sold'
            ? 'sold_rented'
            : 'available';
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const res = await fetch('/api/real-estate/freshness', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ listingId: listing.id, availabilityStatus: apiStatus }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Unable to update status.');
      setPropStatus(next);
      toast.success(
        next === 'available'
          ? 'Property marked Available.'
          : next === 'under_negotiation'
            ? 'Property marked Under Negotiation.'
            : 'Property marked Sold / Rented.'
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update status.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleConfirmFreshness = async () => {
    setUpdatingStatus(true);
    try {
      const nowIso = new Date().toISOString();
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const res = await fetch('/api/real-estate/freshness', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ listingId: listing.id, availabilityStatus: 'available' }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not confirm freshness.');
      setConfirmedAt(nowIso);
      setPropStatus('available');
      toast.success('Freshness confirmed (+30 days).');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not confirm freshness.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const freshnessDaysLeft = useMemo(() => {
    if (!confirmedAt) return 30;
    const elapsed = (Date.now() - new Date(confirmedAt).getTime()) / (1000 * 60 * 60 * 24);
    return Math.max(0, Math.round(30 - elapsed));
  }, [confirmedAt]);

  const hasPolygon = Boolean(listing.boundary_geojson);
  const panoramaList = useMemo(() => {
    const out: string[] = [];
    if (listing.panorama_url) out.push(listing.panorama_url);
    if (Array.isArray(listing.panorama_360_urls)) {
      for (const u of listing.panorama_360_urls) {
        if (typeof u === 'string' && u.trim() && !out.includes(u.trim())) out.push(u.trim());
      }
    }
    return out;
  }, [listing.panorama_url, listing.panorama_360_urls]);

  const priceText = formatInrShort(listing.price_inr);
  const subtitleParts = [listing.locality || 'Lamka', priceText, listing.property_type || 'Property'];
  const publicUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/listing/${listing.id}`
      : `/listing/${listing.id}`;

  return (
    <>
      <EntityMiniWorkspaceShell<PropertyMiniTab>
        entityKind="property"
        entityId={listing.id}
        title={listing.title}
        subtitle={subtitleParts.join(' · ')}
        backHref="/workspace/owner?tab=properties"
        backLabel="All Properties"
        thumbnailUrl={listing.thumbnail_url || listing.images?.[0] || null}
        fallbackIcon={<Home className="h-7 w-7" />}
        isVerified={listing.is_verified}
        statusLabel={
          propStatus === 'sold'
            ? 'Sold / Rented'
            : propStatus === 'under_negotiation'
              ? 'Under Negotiation'
              : 'Available'
        }
        statusTone={
          propStatus === 'available'
            ? 'accent'
            : propStatus === 'under_negotiation'
              ? 'warning'
              : 'default'
        }
        switcherOptions={siblingListings.map((s) => ({
          id: s.id,
          label: s.title,
          subtitle: s.locality || 'Lamka',
          href: `/workspace/owner/properties/${s.id}`,
        }))}
        primaryAction={
          <Link
            href="/workspace/owner?tab=properties"
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-extrabold text-[var(--btn-primary-fg)] whitespace-nowrap"
          >
            Edit Property
          </Link>
        }
        onOpenQr={() => setQrOpen(true)}
        qrLabel="Flex-Board QR"
        moreItems={[
          {
            id: 'public-page',
            label: 'View Public Page',
            icon: <ExternalLink className="h-4 w-4" />,
            onClick: () => window.location.assign(`/listing/${listing.id}`),
          },
          {
            id: 'share',
            label: 'Share Property Link',
            icon: <Share2 className="h-4 w-4" />,
            onClick: () => setShareOpen(true),
          },
        ]}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      >
        {/* TAB 1: OVERVIEW & STATUS */}
        {activeTab === 'overview' && (
          <div data-testid="prop-panel-overview" className="space-y-4">
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                Property Lifecycle Status
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    { id: 'available', label: 'Available' },
                    { id: 'under_negotiation', label: 'Under Negotiation' },
                    { id: 'sold', label: 'Mark Sold / Rented' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={updatingStatus}
                    data-testid={`prop-status-btn-${opt.id}`}
                    onClick={() => void handleLifecycleChange(opt.id)}
                    className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 ${
                      propStatus === opt.id
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
                    <Sparkles className="h-4 w-4 text-[var(--ps-accent)]" />
                    30-Day Freshness Check
                  </span>
                  <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)] tabular-nums">
                    {freshnessDaysLeft} days left
                  </span>
                </div>
                <p className="text-xs text-[var(--ps-text-muted)]">
                  Keep this property active and boosted in Lamka search results by confirming availability once a month.
                </p>
                <button
                  type="button"
                  disabled={updatingStatus}
                  onClick={() => void handleConfirmFreshness()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Confirm Still Available (+30d)</span>
                </button>
              </div>

              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-2">
                <span className="text-xs font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-[var(--ps-accent)]" />
                  Key Specs
                </span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
                    <span className="block text-[10px] text-[var(--ps-text-muted)]">Price</span>
                    <strong className="font-mono text-[var(--ps-text)]">{priceText}</strong>
                  </div>
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
                    <span className="block text-[10px] text-[var(--ps-text-muted)]">Area</span>
                    <strong className="font-mono text-[var(--ps-text)]">
                      {listing.property_area_sqft
                        ? `${Math.round(listing.property_area_sqft).toLocaleString('en-IN')} sq.ft`
                        : '—'}
                    </strong>
                  </div>
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
                    <span className="block text-[10px] text-[var(--ps-text-muted)]">Patta</span>
                    <strong className="text-[var(--ps-text)] capitalize">
                      {listing.patta_status
                        ? listing.patta_status.replace(/_/g, ' ')
                        : 'Unspecified'}
                    </strong>
                  </div>
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
                    <span className="block text-[10px] text-[var(--ps-text-muted)]">Listing Mode</span>
                    <strong className="text-[var(--ps-text)]">
                      {listing.paid_until ? 'Active Paid / Boost' : 'Standard Plan'}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: MAP POLYGON & 360° */}
        {activeTab === 'map360' && (
          <div data-testid="prop-panel-map360" className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-[var(--ps-accent)]" />
                  Plot Boundary Polygon
                </h2>
                <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                  {hasPolygon ? 'Boundary Mapped' : 'Point Pin Only'}
                </span>
              </div>
              <p className="text-xs text-[var(--ps-text-muted)]">
                {listing.lat != null && listing.lng != null
                  ? `Visual center pin: ${listing.lat.toFixed(5)}, ${listing.lng.toFixed(5)}`
                  : 'No plot coordinates saved yet.'}
              </p>
              <Link
                href={`/explore`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
              >
                <Compass className="h-4 w-4 text-[var(--ps-accent)]" />
                <span>Open on Explore Map</span>
              </Link>
            </div>

            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                  <View className="h-4 w-4 text-[var(--ps-accent)]" />
                  360° Virtual Tour
                </h2>
                <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                  {panoramaList.length} scene{panoramaList.length === 1 ? '' : 's'}
                </span>
              </div>
              <p className="text-xs text-[var(--ps-text-muted)]">
                {panoramaList.length > 0
                  ? 'Buyers can spin through your 360° panoramas directly on the public listing page.'
                  : 'Add 360° panoramas from the Property Editor to boost buyer trust.'}
              </p>
              <Link
                href={`/listing/${listing.id}`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Preview Public 360° View</span>
              </Link>
            </div>
          </div>
        )}

        {/* TAB 3: SITE VISITS & LEADS */}
        {activeTab === 'visits' && (
          <div data-testid="prop-panel-visits" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <h2 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                <CalendarCheck className="h-4 w-4 text-[var(--ps-accent)]" />
                Site Visit Requests ({visits.length})
              </h2>
              {loadingLeads ? (
                <div className="dd-shimmer h-24 rounded-xl border border-[var(--ps-border)]" />
              ) : visits.length === 0 ? (
                <p className="text-xs text-[var(--ps-text-muted)] py-4 text-center">
                  No site visit requests yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {visits.map((v) => (
                    <div
                      key={v.id}
                      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-[var(--ps-text)]">
                          {v.visitor_name || 'Prospective Buyer'}
                        </strong>
                        <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold capitalize text-[var(--ps-text-muted)]">
                          {v.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        {[v.preferred_date, v.preferred_slot].filter(Boolean).join(' · ') || 'Flexible timing'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <h2 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                <MessageSquare className="h-4 w-4 text-[var(--ps-accent)]" />
                Enquiries ({enquiries.length})
              </h2>
              {loadingLeads ? (
                <div className="dd-shimmer h-24 rounded-xl border border-[var(--ps-border)]" />
              ) : enquiries.length === 0 ? (
                <p className="text-xs text-[var(--ps-text-muted)] py-4 text-center">
                  No buyer enquiries yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {enquiries.map((e) => (
                    <div
                      key={e.id}
                      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs space-y-1"
                    >
                      <strong className="text-[var(--ps-text)]">
                        {e.sender_name || 'Buyer'}
                      </strong>
                      <p className="text-[11px] text-[var(--ps-text-muted)] line-clamp-2">
                        {e.message || 'Interested in this property.'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: DETAILS & QR SIGNBOARD */}
        {activeTab === 'details' && (
          <div data-testid="prop-panel-details" className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
            <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
              Flex-Board QR Signboard &amp; Gallery
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)]">
              Print a scannable Flex-Board QR poster for your gate or plot signboard so passers-by jump straight into your 360° tour and plot boundary.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setQrOpen(true)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer"
              >
                <QrCode className="h-4 w-4" />
                <span>Print Flex-Board QR</span>
              </button>
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
              >
                <Share2 className="h-4 w-4 text-[var(--ps-accent)]" />
                <span>Share Link</span>
              </button>
              <Link
                href="/workspace/owner?tab=properties"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)]"
              >
                <CheckCircle2 className="h-4 w-4 text-[var(--ps-accent)]" />
                <span>Edit Full Specs</span>
              </Link>
            </div>
          </div>
        )}
      </EntityMiniWorkspaceShell>

      {confirmDialog}

      <ShareSheetModal
        isOpen={shareOpen}
        onClose={() => setShareOpen(false)}
        payload={{
          title: listing.title,
          text: subtitleParts.join(' · '),
          url: publicUrl,
          whatsappMessage: `${listing.title} (${priceText}) — ${publicUrl}`,
          imageUrl: listing.thumbnail_url || listing.images?.[0] || null,
          categoryLabel: 'Real Estate',
          verticalBadge: 'Property',
          locality: listing.locality || null,
          priceLabel: priceText,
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
            vertical: 'real_estate',
          }}
          brandedUnlocked={true}
          entitlementLoading={false}
          initialTemplate="colony_layout"
          onUpgrade={() => window.location.assign('/pricing')}
          onClose={() => setQrOpen(false)}
        />
      )}
    </>
  );
}
