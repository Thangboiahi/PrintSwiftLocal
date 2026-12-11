'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  Flag,
  LayoutGrid,
  List as ListIcon,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Megaphone,
  MessageSquareWarning,
  PauseCircle,
  Phone,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Store,
  User,
  X,
  XCircle,
  Youtube,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import dynamic from 'next/dynamic';

// v40r: Patta/NOC, road specs, 360° preview & satellite polygon check (lazy chunk)
const RealEstateModerationChecks = dynamic(
  () =>
    import('@/components/workspaces/real-estate/RealEstateModerationChecks').then(
      (m) => m.RealEstateModerationChecks
    ),
  { ssr: false }
);
import { ResponsiveTableScroll } from '@/components/ui/ResponsiveTableWrapper';
import { toast } from '@/components/ui/ToastProvider';
import { PartnerApplicationsPanel } from '@/components/workspaces/governance/PartnerApplicationsPanel';
import { ModerationReportsPanel } from '@/components/workspaces/shared/ModerationReportsPanel';
import { isRealHubUuid, type ServiceHubRecord } from '@/lib/config/types';
import { formatDbEnumLabel } from '@/lib/formatters/enum-labels';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

// ============================================================================
// 1. HUB LISTINGS & OWNERSHIP CLAIMS PANEL
// ============================================================================

export type HubListingStatusFilter =
  | 'all'
  | 'pending_review'
  | 'published'
  | 'paused_plan_limit'
  | 'archived';

export type HubListingVerticalFilter =
  | 'all'
  | 'shop_catalogue'
  | 'restaurant_food'
  | 'print_digital'
  | 'booking_venue'
  | 'hotel_stay'
  | 'real_estate'
  | 'general';

export type HubListingBillingFilter =
  | 'all'
  | 'paid_plan'
  | 'free_tier'
  | 'pay_per_active';

interface EnrichedHubListingRecord {
  id: string;
  hub_id: string;
  owner_id: string | null;
  title: string;
  category: string;
  subcategory: string | null;
  locality: string;
  status: string;
  listing_vertical: string;
  contact_phone: string | null;
  is_sample: boolean;
  paid_until: string | null;
  paused_reason: string | null;
  created_at: string;
  ownerResolvedName: string;
  billingKind: 'paid_plan' | 'free_tier' | 'pay_per_active';
  billingBadgeLabel: string;
  isPlanLimitPaused: boolean;
  capabilities: string[];
}

interface HubOwnershipClaimRecord {
  id: string;
  listing_id: string;
  hub_id: string | null;
  claimant_id: string;
  claimant_name: string;
  claimant_phone: string;
  claimant_email: string | null;
  claimant_role: string;
  proof_note: string | null;
  proof_document_url: string | null;
  proof_storage_path: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  review_note: string | null;
  created_at: string;
  listingTitle: string;
  listingLocality: string;
  listingVertical: string;
}

export interface HubListingsAndClaimsPanelProps {
  selectedHub: ServiceHubRecord;
  initialSubTab?: 'listings' | 'claims';
  onOpenListingOnMap?: (listingId?: string) => void;
  onCountsChange?: (counts: {
    pendingListings: number;
    pendingClaims: number;
  }) => void;
  onDataChanged?: () => void;
}

function normalizeListingVerticalKey(
  rawVertical: unknown,
  rawCategory: unknown
): Exclude<HubListingVerticalFilter, 'all'> {
  const v = String(rawVertical || '').trim().toLowerCase();
  if (
    v === 'shop_catalogue' ||
    v === 'restaurant_food' ||
    v === 'print_digital' ||
    v === 'booking_venue' ||
    v === 'hotel_stay' ||
    v === 'real_estate'
  ) {
    return v;
  }
  const cat = String(rawCategory || '').trim().toLowerCase();
  if (cat.includes('shop') || cat.includes('retail') || cat.includes('store')) {
    return 'shop_catalogue';
  }
  if (
    cat.includes('restaurant') ||
    cat.includes('cafe') ||
    cat.includes('food') ||
    cat.includes('bakery')
  ) {
    return 'restaurant_food';
  }
  if (cat.includes('print') || cat.includes('xerox')) {
    return 'print_digital';
  }
  if (cat.includes('hotel') || cat.includes('stay') || cat.includes('lodge')) {
    return 'hotel_stay';
  }
  if (
    cat.includes('turf') ||
    cat.includes('venue') ||
    cat.includes('hall') ||
    cat.includes('sport')
  ) {
    return 'booking_venue';
  }
  if (
    cat.includes('real_estate') ||
    cat.includes('property') ||
    cat.includes('land') ||
    cat.includes('rent')
  ) {
    return 'real_estate';
  }
  return 'general';
}

function formatVerticalLabel(
  vertical: Exclude<HubListingVerticalFilter, 'all'>
): string {
  switch (vertical) {
    case 'shop_catalogue':
      return 'Shops';
    case 'restaurant_food':
      return 'Food & Dining';
    case 'print_digital':
      return 'Print & Digital';
    case 'booking_venue':
      return 'Bookings & Venues';
    case 'hotel_stay':
      return 'Hotels & Stays';
    case 'real_estate':
      return 'Real Estate';
    default:
      return 'General';
  }
}

export function HubListingsAndClaimsPanel({
  selectedHub,
  initialSubTab = 'listings',
  onOpenListingOnMap,
  onCountsChange,
  onDataChanged,
}: HubListingsAndClaimsPanelProps) {
  const isHydrated = useHydrated();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [activeSubTab, setActiveSubTab] = useState<'listings' | 'claims'>(
    initialSubTab
  );
  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);

  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] =
    useState<HubListingStatusFilter>('all');
  const [verticalFilter, setVerticalFilter] =
    useState<HubListingVerticalFilter>('all');
  const [billingFilter, setBillingFilter] =
    useState<HubListingBillingFilter>('all');

  const [listings, setListings] = useState<EnrichedHubListingRecord[]>([]);
  const [claims, setClaims] = useState<HubOwnershipClaimRecord[]>([]);
  const [claimStatusFilter, setClaimStatusFilter] = useState<
    'pending' | 'approved' | 'rejected' | 'all'
  >('pending');
  const [claimSearchQuery, setClaimSearchQuery] = useState('');
  const [claimNotesById, setClaimNotesById] = useState<Record<string, string>>(
    {}
  );
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Listing Moderation Reason Modal State (Approve / Request Changes / Pause)
  const [moderationModal, setModerationModal] = useState<{
    listing: EnrichedHubListingRecord;
    action: 'approve' | 'request_changes' | 'pause';
    reason: string;
    touched: boolean;
  } | null>(null);

  // Ownership Claim In-App Proof Preview Modal State
  const [claimProofPreview, setClaimProofPreview] = useState<{
    claimTitle: string;
    signedUrl: string;
    isPdf: boolean;
  } | null>(null);
  const [loadingProofClaimId, setLoadingProofClaimId] = useState<string | null>(
    null
  );

  useModalLock(
    Boolean(moderationModal || claimProofPreview),
    () => {
      if (claimProofPreview) {
        setClaimProofPreview(null);
      } else if (moderationModal && !busyId) {
        setModerationModal(null);
      }
    }
  );

  const loadListingsAndClaims = useCallback(async () => {
    const hubId = selectedHub?.id;
    if (!hubId || !isRealHubUuid(hubId) || !isSupabaseConfigured()) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [listingsRes, claimsRes] = await Promise.all([
        Promise.resolve(
          supabase
            .from('listings')
            .select('*')
            .eq('hub_id', hubId)
            .order('created_at', { ascending: false })
            .limit(150)
        ).catch(() => ({ data: [], error: null })),
        Promise.resolve(
          supabase
            .from('listing_claim_requests')
            .select(
              'id, listing_id, hub_id, claimant_id, claimant_name, claimant_phone, claimant_email, claimant_role, proof_note, proof_document_url, proof_storage_path, status, review_note, created_at, listings(id, title, locality, listing_vertical)'
            )
            .eq('hub_id', hubId)
            .order('created_at', { ascending: false })
            .limit(100)
        ).catch(() => ({ data: [], error: null })),
      ]);

      const rawListings = Array.isArray(listingsRes.data)
        ? (listingsRes.data as Array<Record<string, unknown>>)
        : [];

      const ownerIds = Array.from(
        new Set(
          rawListings
            .map((r) => (typeof r.owner_id === 'string' ? r.owner_id : null))
            .filter((id): id is string => Boolean(id))
        )
      );

      const profileNameById = new Map<string, string>();
      const activePlanByUserId = new Map<
        string,
        {
          planName: string;
          isDefaultFree: boolean;
          features: Record<string, unknown>;
          allowYoutube: boolean;
        }
      >();

      if (ownerIds.length > 0) {
        const [profilesRes, subsRes] = await Promise.all([
          Promise.resolve(
            supabase
              .from('profiles')
              .select('id, full_name, email, phone')
              .in('id', ownerIds)
          ).catch(() => ({ data: [], error: null })),
          Promise.resolve(
            supabase
              .from('user_subscriptions')
              .select(
                'user_id, status, ends_at, subscription_plans(name, title, slug, is_default_free, allow_listing_youtube, entitlements)'
              )
              .in('user_id', ownerIds)
              .in('status', ['active', 'trialing'])
          ).catch(() => ({ data: [], error: null })),
        ]);

        if (Array.isArray(profilesRes.data)) {
          for (const p of profilesRes.data as Array<Record<string, unknown>>) {
            const pid = String(p.id || '');
            const fullName = String(p.full_name || '').trim();
            const fallbackEmail = String(p.email || '').split('@')[0]?.trim();
            if (pid && (fullName || fallbackEmail)) {
              profileNameById.set(pid, fullName || fallbackEmail || '');
            }
          }
        }

        if (Array.isArray(subsRes.data)) {
          const nowMs = Date.now();
          for (const s of subsRes.data as Array<Record<string, unknown>>) {
            const uid = String(s.user_id || '');
            if (!uid) continue;
            const endsAt = typeof s.ends_at === 'string' ? s.ends_at : null;
            if (
              endsAt &&
              Number.isFinite(Date.parse(endsAt)) &&
              Date.parse(endsAt) < nowMs
            ) {
              continue;
            }
            const planJoin = Array.isArray(s.subscription_plans)
              ? (s.subscription_plans[0] as Record<string, unknown> | undefined)
              : (s.subscription_plans as Record<string, unknown> | undefined);
            if (!planJoin) continue;
            const planName = String(
              planJoin.title || planJoin.name || 'Active Plan'
            );
            const isDefaultFree =
              planJoin.is_default_free === true ||
              String(planJoin.slug || '') === 'default_free_tier';
            const entObj =
              planJoin.entitlements &&
              typeof planJoin.entitlements === 'object' &&
              !Array.isArray(planJoin.entitlements)
                ? (planJoin.entitlements as Record<string, unknown>)
                : {};
            const featObj =
              entObj.features &&
              typeof entObj.features === 'object' &&
              !Array.isArray(entObj.features)
                ? (entObj.features as Record<string, unknown>)
                : entObj;
            const allowYoutube =
              planJoin.allow_listing_youtube === true ||
              featObj.listing_youtube_embeds === true;

            const existing = activePlanByUserId.get(uid);
            if (!existing || (existing.isDefaultFree && !isDefaultFree)) {
              activePlanByUserId.set(uid, {
                planName,
                isDefaultFree,
                features: featObj,
                allowYoutube,
              });
            }
          }
        }
      }

      const nowMs = Date.now();
      const mappedListings: EnrichedHubListingRecord[] = rawListings.map(
        (row) => {
          const id = String(row.id || '');
          const ownerId =
            typeof row.owner_id === 'string' ? row.owner_id : null;
          const rawOwnerName = String(row.owner_name || '').trim();
          const scrubbedRawOwner =
            rawOwnerName &&
            !/verified owner/i.test(rawOwnerName) &&
            !/unverified/i.test(rawOwnerName)
              ? rawOwnerName
              : '';
          const ownerResolvedName =
            (ownerId && profileNameById.get(ownerId)) ||
            scrubbedRawOwner ||
            (ownerId ? 'Registered Merchant' : 'Unclaimed Listing');

          const title = String(row.title || 'Untitled Listing');
          const isSample =
            row.is_sample === true || /^\s*\[SAMPLE\]/i.test(title);
          const paidUntil =
            typeof row.paid_until === 'string' ? row.paid_until : null;
          const paidPassDaysLeft =
            paidUntil &&
            Number.isFinite(Date.parse(paidUntil)) &&
            Date.parse(paidUntil) > nowMs
              ? Math.max(
                  1,
                  Math.ceil(
                    (Date.parse(paidUntil) - nowMs) / (1000 * 60 * 60 * 24)
                  )
                )
              : 0;

          const pausedReason =
            typeof row.paused_reason === 'string' ? row.paused_reason : null;
          const status = String(row.status || 'draft');
          const isPlanLimitPaused =
            status === 'paused' ||
            status === 'paused_by_system' ||
            Boolean(pausedReason && /plan|limit|quota|downgrade/i.test(pausedReason));

          const subInfo = ownerId ? activePlanByUserId.get(ownerId) : undefined;
          let billingKind: 'paid_plan' | 'free_tier' | 'pay_per_active' =
            'free_tier';
          let billingBadgeLabel = 'Default Free Tier';

          if (isPlanLimitPaused) {
            billingBadgeLabel = 'Paused — Plan Limit';
          } else if (paidPassDaysLeft > 0) {
            billingKind = 'pay_per_active';
            billingBadgeLabel = `Pay-Per · ${paidPassDaysLeft}d left`;
          } else if (subInfo && !subInfo.isDefaultFree) {
            billingKind = 'paid_plan';
            billingBadgeLabel = subInfo.planName;
          } else if (subInfo?.planName) {
            billingKind = 'free_tier';
            billingBadgeLabel = subInfo.planName;
          }

          const vertical = normalizeListingVerticalKey(
            row.listing_vertical,
            row.category
          );
          const featureCfg =
            row.feature_config &&
            typeof row.feature_config === 'object' &&
            !Array.isArray(row.feature_config)
              ? (row.feature_config as Record<string, unknown>)
              : {};

          const capabilities: string[] = [];
          if (
            vertical === 'shop_catalogue' ||
            featureCfg.shop_enabled === true
          ) {
            capabilities.push('Shop');
          }
          if (
            vertical === 'restaurant_food' ||
            featureCfg.menu_enabled === true
          ) {
            capabilities.push('Menu');
          }
          if (
            vertical === 'print_digital' ||
            featureCfg.print_enabled === true
          ) {
            capabilities.push('Print');
          }
          if (
            vertical === 'booking_venue' ||
            vertical === 'hotel_stay' ||
            row.booking_enabled === true
          ) {
            capabilities.push('Bookings');
          }
          if (
            subInfo?.features?.can_use_pos === true ||
            featureCfg.pos_enabled === true
          ) {
            capabilities.push('POS');
          }
          if (
            featureCfg.pnd_enabled === true ||
            subInfo?.features?.pnd_dispatch === true
          ) {
            capabilities.push('Pick N Drop');
          }
          const youtubeUrls = Array.isArray(row.youtube_urls)
            ? row.youtube_urls
            : [];
          if (subInfo?.allowYoutube || youtubeUrls.length > 0) {
            capabilities.push('YouTube');
          }

          return {
            id,
            hub_id: String(row.hub_id || hubId),
            owner_id: ownerId,
            title,
            category: String(row.category || 'General'),
            subcategory:
              typeof row.subcategory === 'string' ? row.subcategory : null,
            locality: String(row.locality || selectedHub.name),
            status,
            listing_vertical: vertical,
            contact_phone:
              typeof row.contact_phone === 'string' ? row.contact_phone : null,
            is_sample: isSample,
            paid_until: paidUntil,
            paused_reason: pausedReason,
            created_at: String(row.created_at || ''),
            ownerResolvedName,
            billingKind,
            billingBadgeLabel,
            isPlanLimitPaused,
            capabilities,
          };
        }
      );

      const mappedClaims: HubOwnershipClaimRecord[] = Array.isArray(
        claimsRes.data
      )
        ? (claimsRes.data as Array<Record<string, unknown>>).map((r) => {
            const joined = Array.isArray(r.listings)
              ? (r.listings[0] as Record<string, unknown> | undefined)
              : (r.listings as Record<string, unknown> | undefined);
            return {
              id: String(r.id || ''),
              listing_id: String(r.listing_id || ''),
              hub_id: r.hub_id ? String(r.hub_id) : null,
              claimant_id: String(r.claimant_id || ''),
              claimant_name: String(r.claimant_name || 'Applicant'),
              claimant_phone: String(r.claimant_phone || ''),
              claimant_email: r.claimant_email
                ? String(r.claimant_email)
                : null,
              claimant_role: String(r.claimant_role || 'Owner'),
              proof_note: r.proof_note ? String(r.proof_note) : null,
              proof_document_url: r.proof_document_url
                ? String(r.proof_document_url)
                : null,
              proof_storage_path: r.proof_storage_path
                ? String(r.proof_storage_path)
                : null,
              status: String(
                r.status || 'pending'
              ) as HubOwnershipClaimRecord['status'],
              review_note: r.review_note ? String(r.review_note) : null,
              created_at: String(r.created_at || ''),
              listingTitle: String(joined?.title || 'Business Listing'),
              listingLocality: String(joined?.locality || selectedHub.name),
              listingVertical: String(joined?.listing_vertical || 'general'),
            };
          })
        : [];

      setListings(mappedListings);
      setClaims(mappedClaims);

      const pendingListingsCount = mappedListings.filter(
        (l) =>
          l.status === 'pending' ||
          l.status === 'pending_verification' ||
          l.status === 'draft'
      ).length;
      const pendingClaimsCount = mappedClaims.filter(
        (c) => c.status === 'pending'
      ).length;

      onCountsChange?.({
        pendingListings: pendingListingsCount,
        pendingClaims: pendingClaimsCount,
      });
    } finally {
      setLoading(false);
    }
  }, [selectedHub?.id, selectedHub?.name, onCountsChange]);

  useEffect(() => {
    void loadListingsAndClaims();
  }, [loadListingsAndClaims]);

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return listings.filter((item) => {
      if (statusFilter === 'pending_review') {
        if (
          item.status !== 'pending' &&
          item.status !== 'pending_verification' &&
          item.status !== 'draft'
        ) {
          return false;
        }
      } else if (statusFilter === 'published') {
        if (item.status !== 'published' || item.isPlanLimitPaused) return false;
      } else if (statusFilter === 'paused_plan_limit') {
        if (!item.isPlanLimitPaused) return false;
      } else if (statusFilter === 'archived') {
        if (item.status !== 'archived') return false;
      }

      if (
        verticalFilter !== 'all' &&
        item.listing_vertical !== verticalFilter
      ) {
        return false;
      }

      if (billingFilter !== 'all' && item.billingKind !== billingFilter) {
        return false;
      }

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.ownerResolvedName.toLowerCase().includes(q) ||
        item.locality.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [listings, searchQuery, statusFilter, verticalFilter, billingFilter]);

  const filteredClaims = useMemo(() => {
    const q = claimSearchQuery.trim().toLowerCase();
    return claims.filter((c) => {
      if (claimStatusFilter !== 'all' && c.status !== claimStatusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.listingTitle.toLowerCase().includes(q) ||
        c.claimant_name.toLowerCase().includes(q) ||
        c.claimant_phone.toLowerCase().includes(q) ||
        c.listingLocality.toLowerCase().includes(q)
      );
    });
  }, [claims, claimStatusFilter, claimSearchQuery]);

  const pendingClaimsCount = useMemo(
    () => claims.filter((c) => c.status === 'pending').length,
    [claims]
  );

  const handleConfirmModerationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moderationModal) return;
    const { listing, action, reason } = moderationModal;
    const cleanReason = reason.trim();

    if (action !== 'approve' && cleanReason.length < 3) {
      setModerationModal((prev) => (prev ? { ...prev, touched: true } : null));
      return;
    }

    setBusyId(listing.id);
    try {
      const nextStatus =
        action === 'approve'
          ? 'published'
          : action === 'request_changes'
            ? 'draft'
            : 'archived';

      if (action === 'approve') {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (session?.access_token) {
          headers.Authorization = `Bearer ${session.access_token}`;
        }
        const res = await fetch('/api/listings/review', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            listingId: listing.id,
            action: 'approve',
            reviewerNotes: cleanReason || `Approved in ${selectedHub.name} Hub.`,
          }),
        });
        if (!res.ok) {
          await guardWrite(
            supabase
              .from('listings')
              .update({
                status: 'published',
                is_verified: true,
                updated_at: new Date().toISOString(),
              })
              .eq('id', listing.id)
              .eq('hub_id', selectedHub.id)
              .select(),
            'Listings'
          );
        }
      } else {
        const { error } = await guardWrite(
          supabase
            .from('listings')
            .update({
              status: nextStatus,
              updated_at: new Date().toISOString(),
            })
            .eq('id', listing.id)
            .eq('hub_id', selectedHub.id)
            .select(),
          'Listings'
        );
        if (error) throw new Error(error.message);
      }

      if (listing.owner_id) {
        const notificationTitle =
          action === 'approve'
            ? `Listing Approved: ${listing.title}`
            : action === 'request_changes'
              ? `Changes Requested: ${listing.title}`
              : `Listing Paused: ${listing.title}`;
        const notificationBody =
          action === 'approve'
            ? `Your listing "${listing.title}" is now approved and live in ${selectedHub.name}.${cleanReason ? ` Note: ${cleanReason}` : ''}`
            : `Hub Manager update for "${listing.title}" in ${selectedHub.name}: ${cleanReason}`;

        await supabase
          .from('notifications')
          .insert({
            user_id: listing.owner_id,
            title: notificationTitle,
            message: notificationBody,
            is_read: false,
          })
          .then(
            () => undefined,
            () => undefined
          );
      }

      setModerationModal(null);
      emitBadgesRefresh('hub_listing_moderation');
      toast.success(
        action === 'approve'
          ? `Approved "${listing.title}" and notified owner.`
          : action === 'request_changes'
            ? `Sent change request to ${listing.ownerResolvedName}.`
            : `Paused "${listing.title}" and notified owner.`
      );
      await loadListingsAndClaims();
      onDataChanged?.();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not update listing status.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenClaimProofPreview = async (claim: HubOwnershipClaimRecord) => {
    setLoadingProofClaimId(claim.id);
    try {
      let resolvedUrl: string | null = null;
      if (claim.proof_storage_path) {
        const { data, error } = await supabase.storage
          .from('kyc-documents')
          .createSignedUrl(claim.proof_storage_path, 120);
        if (!error && data?.signedUrl) {
          resolvedUrl = data.signedUrl;
        }
      }
      if (!resolvedUrl && claim.proof_document_url) {
        resolvedUrl = claim.proof_document_url;
      }

      if (!resolvedUrl) {
        toast.info('No verification file is attached to this claim.');
        return;
      }

      const isPdf = /\.pdf(\?|$)/i.test(resolvedUrl);
      setClaimProofPreview({
        claimTitle: `${claim.listingTitle} — ${claim.claimant_name}`,
        signedUrl: resolvedUrl,
        isPdf,
      });
    } catch {
      toast.error('Unable to open verification proof preview.');
    } finally {
      setLoadingProofClaimId(null);
    }
  };

  const handleClaimDecision = async (
    claim: HubOwnershipClaimRecord,
    decision: 'approve' | 'reject'
  ) => {
    const note = (claimNotesById[claim.id] || '').trim();
    if (decision === 'reject' && !note) {
      toast.error('Please enter a reason before rejecting this ownership claim.');
      return;
    }

    const ok = await confirm({
      title:
        decision === 'approve'
          ? `Approve Ownership Claim for "${claim.listingTitle}"?`
          : `Reject Ownership Claim for "${claim.listingTitle}"?`,
      description:
        decision === 'approve'
          ? `Transfers "${claim.listingTitle}" in ${selectedHub.name} to ${claim.claimant_name} (${claim.claimant_phone}) and sends an owner confirmation notification.`
          : `Marks the claim from ${claim.claimant_name} as rejected and sends them your review note.`,
      confirmLabel:
        decision === 'approve' ? 'Approve & Transfer' : 'Reject Claim',
      variant: decision === 'approve' ? 'info' : 'danger',
    });
    if (!ok) return;

    setBusyId(claim.id);
    try {
      const { error } = await supabase.rpc('review_listing_claim_request_c2', {
        p_claim_id: claim.id,
        p_decision: decision,
        p_review_note: note || null,
      });
      if (error) throw new Error(error.message);

      toast.success(
        decision === 'approve'
          ? `Approved ownership claim for "${claim.listingTitle}".`
          : `Rejected ownership claim for "${claim.listingTitle}".`
      );
      emitBadgesRefresh('hub_claim_reviewed');
      await loadListingsAndClaims();
      onDataChanged?.();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to process claim decision.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      data-testid="hub-manager-panel-listings"
      className="space-y-4 w-full min-w-0 max-w-full overflow-x-hidden"
    >
      {confirmDialog}

      {/* Top 2-Pill Switcher: Hub Listings · Ownership Claims (N) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="hub-moderation-subtab-listings"
            onClick={() => setActiveSubTab('listings')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors cursor-pointer ${
              activeSubTab === 'listings'
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <Store className="h-3.5 w-3.5" />
            <span>Hub Listings ({listings.length})</span>
          </button>

          <button
            type="button"
            data-testid="hub-moderation-subtab-claims"
            onClick={() => setActiveSubTab('claims')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors cursor-pointer ${
              activeSubTab === 'claims'
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Ownership Claims ({pendingClaimsCount})</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {activeSubTab === 'listings' && (
            <div className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                aria-label="Card view"
                data-testid="hub-listings-view-cards"
                className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-bold cursor-pointer ${
                  viewMode === 'cards'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Cards</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Table view"
                data-testid="hub-listings-view-table"
                className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-bold cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <ListIcon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Table</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void loadListingsAndClaims()}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {activeSubTab === 'listings' ? (
        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-xs space-y-3.5">
          {/* Search + Status + Business Type + Billing Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${selectedHub.name} businesses or owners…`}
                data-testid="hub-listings-search-input"
                className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>

            <CustomSelectModal
              value={statusFilter}
              onChange={(val) =>
                setStatusFilter(val as HubListingStatusFilter)
              }
              label="Filter by Status"
              hideLabel
              testId="hub-listings-status-filter"
              className="[&>button]:min-h-[36px] [&>button]:h-9 [&>button]:py-1.5 [&>button]:text-xs"
              options={[
                { value: 'all', label: 'Status: All' },
                { value: 'pending_review', label: 'Status: Pending Review' },
                { value: 'published', label: 'Status: Published' },
                {
                  value: 'paused_plan_limit',
                  label: 'Status: Paused (Plan Limit)',
                },
                { value: 'archived', label: 'Status: Archived' },
              ]}
            />

            <CustomSelectModal
              value={verticalFilter}
              onChange={(val) =>
                setVerticalFilter(val as HubListingVerticalFilter)
              }
              label="Filter by Business Type"
              hideLabel
              testId="hub-listings-vertical-filter"
              className="[&>button]:min-h-[36px] [&>button]:h-9 [&>button]:py-1.5 [&>button]:text-xs"
              options={[
                { value: 'all', label: 'Business Type: All' },
                { value: 'shop_catalogue', label: 'Business Type: Shops' },
                { value: 'restaurant_food', label: 'Business Type: Food' },
                { value: 'print_digital', label: 'Business Type: Print' },
                { value: 'booking_venue', label: 'Business Type: Bookings' },
                { value: 'hotel_stay', label: 'Business Type: Stays' },
                { value: 'real_estate', label: 'Business Type: Real Estate' },
                { value: 'general', label: 'Business Type: General' },
              ]}
            />

            <CustomSelectModal
              value={billingFilter}
              onChange={(val) =>
                setBillingFilter(val as HubListingBillingFilter)
              }
              label="Filter by Billing"
              hideLabel
              testId="hub-listings-billing-filter"
              className="[&>button]:min-h-[36px] [&>button]:h-9 [&>button]:py-1.5 [&>button]:text-xs"
              options={[
                { value: 'all', label: 'Billing: All' },
                { value: 'paid_plan', label: 'Billing: Paid Plan' },
                { value: 'free_tier', label: 'Billing: Free Tier' },
                { value: 'pay_per_active', label: 'Billing: Pay-Per Active' },
              ]}
            />
          </div>

          {loading ? (
            <div className="space-y-2.5 py-2">
              <div className="dd-shimmer h-24 w-full rounded-xl border border-[var(--ps-border)]" />
              <div className="dd-shimmer h-24 w-full rounded-xl border border-[var(--ps-border)]" />
            </div>
          ) : filteredListings.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No businesses match your current filters in {selectedHub.name}.
            </div>
          ) : viewMode === 'table' ? (
            <ResponsiveTableScroll stackOnMobile>
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[10.5px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <th className="py-2.5 px-3">Business &amp; Locality</th>
                    <th className="py-2.5 px-3">Owner</th>
                    <th className="py-2.5 px-3">Plan / Billing</th>
                    <th className="py-2.5 px-3">Active Capabilities</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ps-border)]">
                  {filteredListings.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-[var(--ps-surface-alt)]/50"
                    >
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/listing/${encodeURIComponent(item.id)}`}
                            className="font-bold text-[var(--ps-text)] hover:underline"
                          >
                            {item.title}
                          </Link>
                          {item.is_sample && (
                            <span className="rounded border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                              Sample
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          {item.locality} ·{' '}
                          {formatVerticalLabel(
                            item.listing_vertical as Exclude<
                              HubListingVerticalFilter,
                              'all'
                            >
                          )}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-[var(--ps-text)]">
                        {item.ownerResolvedName}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${
                            item.isPlanLimitPaused
                              ? 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                              : item.billingKind === 'paid_plan'
                                ? 'border-emerald-500/30 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                                : item.billingKind === 'pay_per_active'
                                  ? 'border-sky-500/30 bg-sky-500/12 text-sky-800 dark:text-sky-200'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {item.billingBadgeLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1">
                          {item.capabilities.length === 0 ? (
                            <span className="text-[11px] text-[var(--ps-text-muted)]">
                              Directory
                            </span>
                          ) : (
                            item.capabilities.map((cap) => (
                              <span
                                key={cap}
                                className="inline-flex items-center gap-0.5 rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text)]"
                              >
                                {cap === 'YouTube' && (
                                  <Youtube className="h-2.5 w-2.5 text-rose-500" />
                                )}
                                {cap}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                            item.status === 'published'
                              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : item.status === 'archived'
                                ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                : 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {formatDbEnumLabel(item.status, 'Pending')}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {item.status !== 'published' && (
                            <button
                              type="button"
                              onClick={() =>
                                setModerationModal({
                                  listing: item,
                                  action: 'approve',
                                  reason: '',
                                  touched: false,
                                })
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>Approve</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setModerationModal({
                                listing: item,
                                action: 'request_changes',
                                reason: '',
                                touched: false,
                              })
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 text-xs font-bold text-amber-800 dark:text-amber-200 cursor-pointer"
                          >
                            <span>Request Changes</span>
                          </button>
                          {item.status !== 'archived' && (
                            <button
                              type="button"
                              onClick={() =>
                                setModerationModal({
                                  listing: item,
                                  action: 'pause',
                                  reason: '',
                                  touched: false,
                                })
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-xs font-bold text-rose-700 dark:text-rose-300 cursor-pointer"
                            >
                              <span>Pause</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResponsiveTableScroll>
          ) : (
            <div className="divide-y divide-[var(--ps-border)] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
              {filteredListings.map((item) => (
                <div
                  key={item.id}
                  data-testid={`hub-listing-card-${item.id}`}
                  className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3.5"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link
                        href={`/listing/${encodeURIComponent(item.id)}`}
                        className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)] hover:underline truncate"
                      >
                        {item.title}
                      </Link>

                      <span
                        className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          item.status === 'published'
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : item.status === 'archived'
                              ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                              : 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {formatDbEnumLabel(item.status, 'Pending')}
                      </span>

                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${
                          item.isPlanLimitPaused
                            ? 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                            : item.billingKind === 'paid_plan'
                              ? 'border-emerald-500/30 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                              : item.billingKind === 'pay_per_active'
                                ? 'border-sky-500/30 bg-sky-500/12 text-sky-800 dark:text-sky-200'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {item.billingBadgeLabel}
                      </span>

                      {item.is_sample && (
                        <span className="inline-flex items-center rounded border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                          Sample
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--ps-text-muted)]">
                      <span className="inline-flex items-center gap-1 font-semibold text-[var(--ps-text)]">
                        <User className="h-3 w-3 text-[var(--ps-accent)]" />
                        <span>Owner: {item.ownerResolvedName}</span>
                      </span>
                      <span>
                        {item.locality} ·{' '}
                        {formatVerticalLabel(
                          item.listing_vertical as Exclude<
                            HubListingVerticalFilter,
                            'all'
                          >
                        )}
                      </span>
                      {item.contact_phone && <span>{item.contact_phone}</span>}
                    </div>

                    {item.capabilities.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        {item.capabilities.map((cap) => (
                          <span
                            key={cap}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]"
                          >
                            {cap === 'YouTube' && (
                              <Youtube className="h-3 w-3 text-rose-500" />
                            )}
                            <span>{cap}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {item.listing_vertical === 'real_estate' && (
                      <RealEstateModerationChecks
                        listingId={item.id}
                        listingTitle={item.title}
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {onOpenListingOnMap && (
                      <button
                        type="button"
                        onClick={() => onOpenListingOnMap(item.id)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                      >
                        <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                        <span>Map</span>
                      </button>
                    )}

                    {item.status !== 'published' && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() =>
                          setModerationModal({
                            listing: item,
                            action: 'approve',
                            reason: '',
                            touched: false,
                          })
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>Approve</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() =>
                        setModerationModal({
                          listing: item,
                          action: 'request_changes',
                          reason: '',
                          touched: false,
                        })
                      }
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
                    >
                      <AlertCircle className="h-3.5 w-3.5" />
                      <span>Request Changes</span>
                    </button>

                    {item.status !== 'archived' && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() =>
                          setModerationModal({
                            listing: item,
                            action: 'pause',
                            reason: '',
                            touched: false,
                          })
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                      >
                        <PauseCircle className="h-3.5 w-3.5" />
                        <span>Pause</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        /* Ownership Claims Sub-Tab (Scoped strictly to selectedHub.id, in-app proof preview modal) */
        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-xs space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'pending', label: 'Pending' },
                  { id: 'approved', label: 'Approved' },
                  { id: 'rejected', label: 'Rejected' },
                  { id: 'all', label: 'All Claims' },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setClaimStatusFilter(pill.id)}
                  className={`inline-flex h-8 items-center rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                    claimStatusFilter === pill.id
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="relative sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
              <input
                type="text"
                value={claimSearchQuery}
                onChange={(e) => setClaimSearchQuery(e.target.value)}
                placeholder="Search business or applicant…"
                className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-3 text-xs text-[var(--ps-text)]"
              />
            </div>
          </div>

          {filteredClaims.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No ownership claims match this filter in {selectedHub.name}.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredClaims.map((claim) => {
                const isPending = claim.status === 'pending';
                const hasProof = Boolean(
                  claim.proof_storage_path || claim.proof_document_url
                );
                const noteDraft = claimNotesById[claim.id] || '';

                return (
                  <div
                    key={claim.id}
                    data-testid={`hub-ownership-claim-${claim.id}`}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/listing/${encodeURIComponent(claim.listing_id)}`}
                            className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)] hover:underline inline-flex items-center gap-1"
                          >
                            <Building2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                            <span>{claim.listingTitle}</span>
                          </Link>
                          <span className="rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                            {formatDbEnumLabel(claim.status, 'Pending')}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                          {claim.listingLocality} · Requested by{' '}
                          <strong className="text-[var(--ps-text)]">
                            {claim.claimant_name}
                          </strong>{' '}
                          ({claim.claimant_role})
                        </p>
                      </div>

                      {hasProof && (
                        <button
                          type="button"
                          disabled={loadingProofClaimId === claim.id}
                          onClick={() => void handleOpenClaimProofPreview(claim)}
                          data-testid={`hub-claim-preview-proof-${claim.id}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-2.5 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/15 cursor-pointer"
                        >
                          {loadingProofClaimId === claim.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                          <span>Preview Verification Proof</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                      <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-2 flex items-center gap-2">
                        <Phone className="h-3.5 w-3.5 text-[var(--ps-text-muted)] shrink-0" />
                        <span className="font-semibold text-[var(--ps-text)] truncate">
                          {claim.claimant_phone || 'No phone'}
                        </span>
                      </div>
                      <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-2 flex items-center gap-2">
                        <Mail className="h-3.5 w-3.5 text-[var(--ps-text-muted)] shrink-0" />
                        <span className="font-semibold text-[var(--ps-text)] truncate">
                          {claim.claimant_email || 'No email'}
                        </span>
                      </div>
                      <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-2 flex items-center gap-2">
                        <FileText className="h-3.5 w-3.5 text-[var(--ps-text-muted)] shrink-0" />
                        <span className="text-[var(--ps-text-muted)] truncate">
                          {claim.proof_note || 'No additional applicant note'}
                        </span>
                      </div>
                    </div>

                    {isPending && (
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={noteDraft}
                          onChange={(e) =>
                            setClaimNotesById((prev) => ({
                              ...prev,
                              [claim.id]: e.target.value,
                            }))
                          }
                          placeholder="Reason / verification note (required for reject)…"
                          className="h-8 flex-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busyId === claim.id}
                            onClick={() =>
                              void handleClaimDecision(claim, 'approve')
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === claim.id}
                            onClick={() =>
                              void handleClaimDecision(claim, 'reject')
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Listing Status Change Confirmation Modal with Mandatory Reason */}
      {isHydrated &&
        moderationModal &&
        createPortal(
          <div
            onClick={() => !busyId && setModerationModal(null)}
            data-scroll-lock="true"
            className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs overscroll-contain"
          >
            <form
              role="dialog"
              aria-modal="true"
              onSubmit={(e) => void handleConfirmModerationSubmit(e)}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-4 shadow-2xl text-xs"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-2.5">
                <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                  {moderationModal.action === 'approve'
                    ? `Approve "${moderationModal.listing.title}"?`
                    : moderationModal.action === 'request_changes'
                      ? `Request Changes for "${moderationModal.listing.title}"`
                      : `Pause "${moderationModal.listing.title}" in ${selectedHub.name}`}
                </h3>
                <button
                  type="button"
                  onClick={() => setModerationModal(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-xs text-[var(--ps-text-muted)]">
                {moderationModal.action === 'approve'
                  ? `Publishes this business in ${selectedHub.name} and sends an approval notification to ${moderationModal.listing.ownerResolvedName}.`
                  : `Sends your feedback directly to ${moderationModal.listing.ownerResolvedName}'s notification inbox.`}
              </p>

              <div className="space-y-1.5">
                <label
                  htmlFor="hub-listing-mod-reason"
                  className="block text-xs font-bold text-[var(--ps-text)]"
                >
                  {moderationModal.action === 'approve'
                    ? 'Optional Reviewer Note for Owner'
                    : 'Reason for Owner *'}
                </label>
                <textarea
                  id="hub-listing-mod-reason"
                  rows={3}
                  value={moderationModal.reason}
                  onChange={(e) =>
                    setModerationModal((prev) =>
                      prev
                        ? { ...prev, reason: e.target.value, touched: true }
                        : null
                    )
                  }
                  placeholder={
                    moderationModal.action === 'approve'
                      ? 'Optional welcome or verification note…'
                      : 'Explain clearly what needs to be updated…'
                  }
                  className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
                {moderationModal.touched &&
                  moderationModal.action !== 'approve' &&
                  moderationModal.reason.trim().length < 3 && (
                    <p className="text-[11px] font-semibold text-rose-600">
                      Please provide a brief reason (at least 3 characters) so the owner knows what to fix.
                    </p>
                  )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModerationModal(null)}
                  className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Boolean(busyId)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50 ${
                    moderationModal.action === 'approve'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : moderationModal.action === 'request_changes'
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {busyId && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>
                    {moderationModal.action === 'approve'
                      ? 'Confirm & Approve'
                      : moderationModal.action === 'request_changes'
                        ? 'Send Change Request'
                        : 'Pause Business'}
                  </span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Ownership Claim In-App Proof Preview Modal */}
      {isHydrated &&
        claimProofPreview &&
        createPortal(
          <div
            onClick={() => setClaimProofPreview(null)}
            data-scroll-lock="true"
            className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-slate-950/75 p-0 sm:p-4 backdrop-blur-xs overscroll-contain"
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl max-h-[88vh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-2.5">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-extrabold text-[var(--ps-text)]">
                    Verification Proof · {claimProofPreview.claimTitle}
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)] flex items-center gap-1">
                    <Lock className="h-3 w-3" />
                    <span>Private · Link expires in 2 mins</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setClaimProofPreview(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {claimProofPreview.isPdf ? (
                <iframe
                  src={claimProofPreview.signedUrl}
                  title={claimProofPreview.claimTitle}
                  className="h-96 w-full rounded-xl border border-[var(--ps-border)] bg-white"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={claimProofPreview.signedUrl}
                  alt={claimProofPreview.claimTitle}
                  referrerPolicy="no-referrer"
                  className="max-h-96 w-full rounded-xl border border-[var(--ps-border)] bg-black/5 object-contain"
                />
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

// ============================================================================
// 2. HUB PARTNER KYC PANEL (Strictly Scoped to selectedHub.id, Zero Manual Plan Assign for Hub Managers)
// ============================================================================

export interface HubPartnerKycPanelProps {
  selectedHub: ServiceHubRecord;
  hubs: ServiceHubRecord[];
  isVerifiedSuperAdmin: boolean;
  onPendingCountChange?: (count: number) => void;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

export function HubPartnerKycPanel({
  selectedHub,
  hubs,
  isVerifiedSuperAdmin,
  onPendingCountChange,
  onNotice,
}: HubPartnerKycPanelProps) {
  return (
    <div
      data-testid="hub-manager-panel-partners"
      className="space-y-4 w-full min-w-0 max-w-full overflow-x-hidden"
    >
      <PartnerApplicationsPanel
        hubId={selectedHub.id}
        hubs={hubs}
        isSuperAdmin={isVerifiedSuperAdmin}
        onPendingCountChange={onPendingCountChange}
        onNotice={onNotice}
      />
    </div>
  );
}

// ============================================================================
// 3. HUB BULLETINS & REPORTS PANEL (3-Pill Switcher: Hub Bulletins · Listing Issue Reports · Bulletin & Review Reports)
// ============================================================================

interface EnrichedHubBulletinRecord {
  id: string;
  hub_id: string;
  author_id: string | null;
  authorName: string;
  title: string;
  excerpt: string;
  content: string;
  category: string;
  status: string;
  is_pinned: boolean;
  linked_listing_id: string | null;
  linkedListingTitle: string | null;
  linked_product_id: string | null;
  linkedProductTitle: string | null;
  expires_at: string | null;
  created_at: string;
  billingBadgeLabel: string;
  isPayPerPass: boolean;
}

interface HubBulletinReportRecord {
  id: string;
  bulletin_id: string;
  reporter_id: string | null;
  reason: string;
  details: string | null;
  status: string;
  created_at: string;
  bulletinTitle: string;
  bulletinCategory: string;
}

export interface HubBulletinsAndReportsPanelProps {
  selectedHub: ServiceHubRecord;
  initialSubTab?:
    | 'hub_bulletins'
    | 'listing_issues'
    | 'bulletin_review_reports';
  onCountsChange?: (counts: {
    liveBulletins: number;
    openReports: number;
  }) => void;
  onDataChanged?: () => void;
}

export function HubBulletinsAndReportsPanel({
  selectedHub,
  initialSubTab = 'hub_bulletins',
  onCountsChange,
  onDataChanged,
}: HubBulletinsAndReportsPanelProps) {
  const isHydrated = useHydrated();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [activeSubTab, setActiveSubTab] = useState<
    'hub_bulletins' | 'listing_issues' | 'bulletin_review_reports'
  >(initialSubTab);

  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);

  const [bulletins, setBulletins] = useState<EnrichedHubBulletinRecord[]>([]);
  const [bulletinReports, setBulletinReports] = useState<
    HubBulletinReportRecord[]
  >([]);
  const [moderationCounts, setModerationCounts] = useState({
    pendingIssues: 0,
    pendingReviews: 0,
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [previewBulletin, setPreviewBulletin] =
    useState<EnrichedHubBulletinRecord | null>(null);
  const [removeBulletinModal, setRemoveBulletinModal] = useState<{
    bulletin: EnrichedHubBulletinRecord;
    reason: string;
    touched: boolean;
  } | null>(null);

  useModalLock(
    Boolean(previewBulletin || removeBulletinModal),
    () => {
      if (previewBulletin) {
        setPreviewBulletin(null);
      } else if (removeBulletinModal && !busyId) {
        setRemoveBulletinModal(null);
      }
    }
  );

  const loadHubBulletins = useCallback(async () => {
    const hubId = selectedHub.id;
    if (!hubId || !isRealHubUuid(hubId) || !isSupabaseConfigured()) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const { data: rawRows } = await Promise.resolve(
        supabase
          .from('bulletins')
          .select('*')
          .eq('hub_id', hubId)
          .order('created_at', { ascending: false })
          .limit(120)
      ).catch(() => ({ data: [] }));

      const list = Array.isArray(rawRows)
        ? (rawRows as Array<Record<string, unknown>>)
        : [];

      const authorIds = Array.from(
        new Set(
          list
            .map((r) => (typeof r.author_id === 'string' ? r.author_id : null))
            .filter((id): id is string => Boolean(id))
        )
      );
      const listingIds = Array.from(
        new Set(
          list
            .map((r) =>
              typeof r.linked_listing_id === 'string'
                ? r.linked_listing_id
                : null
            )
            .filter((id): id is string => Boolean(id))
        )
      );
      const productIds = Array.from(
        new Set(
          list
            .map((r) =>
              typeof r.linked_product_id === 'string'
                ? r.linked_product_id
                : null
            )
            .filter((id): id is string => Boolean(id))
        )
      );
      const bulletinIds = list
        .map((r) => String(r.id || ''))
        .filter(Boolean);

      const [profilesRes, listingsRes, productsRes, reportsRes] =
        await Promise.all([
          authorIds.length > 0
            ? Promise.resolve(
                supabase
                  .from('profiles')
                  .select('id, full_name, email')
                  .in('id', authorIds)
              ).catch(() => ({ data: [] }))
            : Promise.resolve({ data: [] }),
          listingIds.length > 0
            ? Promise.resolve(
                supabase
                  .from('listings')
                  .select('id, title')
                  .in('id', listingIds)
              ).catch(() => ({ data: [] }))
            : Promise.resolve({ data: [] }),
          productIds.length > 0
            ? Promise.resolve(
                supabase
                  .from('marketplace_products')
                  .select('id, title')
                  .in('id', productIds)
              ).catch(() => ({ data: [] }))
            : Promise.resolve({ data: [] }),
          bulletinIds.length > 0
            ? Promise.resolve(
                supabase
                  .from('bulletin_reports')
                  .select(
                    'id, bulletin_id, reporter_id, reason, status, created_at'
                  )
                  .in('bulletin_id', bulletinIds)
                  .order('created_at', { ascending: false })
              ).catch(() => ({ data: [] }))
            : Promise.resolve({ data: [] }),
        ]);

      const authorById = new Map<string, string>();
      if (Array.isArray(profilesRes.data)) {
        for (const p of profilesRes.data as Array<Record<string, unknown>>) {
          const id = String(p.id || '');
          const name =
            String(p.full_name || '').trim() ||
            String(p.email || '').split('@')[0] ||
            'Community Member';
          if (id) authorById.set(id, name);
        }
      }

      const listingTitleById = new Map<string, string>();
      if (Array.isArray(listingsRes.data)) {
        for (const l of listingsRes.data as Array<Record<string, unknown>>) {
          listingTitleById.set(String(l.id || ''), String(l.title || 'Business'));
        }
      }

      const productTitleById = new Map<string, string>();
      if (Array.isArray(productsRes.data)) {
        for (const p of productsRes.data as Array<Record<string, unknown>>) {
          productTitleById.set(String(p.id || ''), String(p.title || 'Item'));
        }
      }

      const nowMs = Date.now();
      const mappedBulletins: EnrichedHubBulletinRecord[] = list.map((r) => {
        const id = String(r.id || '');
        const authorId =
          typeof r.author_id === 'string' ? r.author_id : null;
        const authorName =
          (authorId && authorById.get(authorId)) ||
          (typeof r.author_name === 'string' && r.author_name.trim()) ||
          'Community Member';
        const linkedListingId =
          typeof r.linked_listing_id === 'string' ? r.linked_listing_id : null;
        const linkedProductId =
          typeof r.linked_product_id === 'string' ? r.linked_product_id : null;

        const paidUntil =
          typeof r.paid_until === 'string'
            ? r.paid_until
            : typeof r.expires_at === 'string'
              ? r.expires_at
              : null;
        const hasPassId = Boolean(r.pass_id || r.pay_per_order_id);
        const daysLeft =
          paidUntil &&
          Number.isFinite(Date.parse(paidUntil)) &&
          Date.parse(paidUntil) > nowMs
            ? Math.max(
                1,
                Math.ceil(
                  (Date.parse(paidUntil) - nowMs) / (1000 * 60 * 60 * 24)
                )
              )
            : 0;

        const isPayPerPass = hasPassId || ( !linkedListingId && daysLeft > 0 );
        const billingBadgeLabel = isPayPerPass
          ? daysLeft > 0
            ? `Pay-Per Pass · ${daysLeft}d left`
            : 'Pay-Per Pass'
          : 'Included in Plan';

        return {
          id,
          hub_id: String(r.hub_id || hubId),
          author_id: authorId,
          authorName,
          title: String(r.title || 'Community Bulletin'),
          excerpt: String(r.excerpt || r.body || ''),
          content: String(r.content || r.body || r.excerpt || ''),
          category: String(r.category || 'notice'),
          status: String(r.status || 'published'),
          is_pinned: r.is_pinned === true,
          linked_listing_id: linkedListingId,
          linkedListingTitle: linkedListingId
            ? listingTitleById.get(linkedListingId) || 'Linked Business'
            : null,
          linked_product_id: linkedProductId,
          linkedProductTitle: linkedProductId
            ? productTitleById.get(linkedProductId) || 'Linked Product'
            : null,
          expires_at:
            typeof r.expires_at === 'string' ? r.expires_at : null,
          created_at: String(r.created_at || ''),
          billingBadgeLabel,
          isPayPerPass,
        };
      });

      const bulletinMap = new Map(mappedBulletins.map((b) => [b.id, b]));
      const mappedReports: HubBulletinReportRecord[] = Array.isArray(
        reportsRes.data
      )
        ? (reportsRes.data as Array<Record<string, unknown>>).map((rep) => {
            const bid = String(rep.bulletin_id || '');
            const parent = bulletinMap.get(bid);
            return {
              id: String(rep.id || ''),
              bulletin_id: bid,
              reporter_id:
                typeof rep.reporter_id === 'string' ? rep.reporter_id : null,
              reason: String(rep.reason || 'inappropriate'),
              details:
                typeof rep.details === 'string' ? rep.details : null,
              status: String(rep.status || 'pending'),
              created_at: String(rep.created_at || ''),
              bulletinTitle: parent?.title || 'Hub Bulletin',
              bulletinCategory: parent?.category || 'notice',
            };
          })
        : [];

      setBulletins(mappedBulletins);
      setBulletinReports(mappedReports);
    } finally {
      setLoading(false);
    }
  }, [selectedHub.id]);

  useEffect(() => {
    void loadHubBulletins();
  }, [loadHubBulletins]);

  const openBulletinReportsCount = useMemo(
    () =>
      bulletinReports.filter(
        (r) => r.status === 'pending' || r.status === 'open'
      ).length,
    [bulletinReports]
  );

  const liveBulletinsCount = useMemo(
    () => bulletins.filter((b) => b.status === 'published').length,
    [bulletins]
  );

  useEffect(() => {
    onCountsChange?.({
      liveBulletins: liveBulletinsCount,
      openReports:
        moderationCounts.pendingIssues +
        moderationCounts.pendingReviews +
        openBulletinReportsCount,
    });
  }, [
    liveBulletinsCount,
    moderationCounts.pendingIssues,
    moderationCounts.pendingReviews,
    openBulletinReportsCount,
    onCountsChange,
  ]);

  const filteredBulletins = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return bulletins;
    return bulletins.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.authorName.toLowerCase().includes(q) ||
        b.category.toLowerCase().includes(q) ||
        (b.linkedListingTitle || '').toLowerCase().includes(q)
    );
  }, [bulletins, searchQuery]);

  const handleApproveBulletin = async (b: EnrichedHubBulletinRecord) => {
    setBusyId(b.id);
    try {
      const { error } = await supabase.rpc('hub_manager_moderate_bulletin', {
        p_bulletin_id: b.id,
        p_status: 'published',
        p_notes: `Approved in ${selectedHub.name} Hub.`,
      });
      if (error) {
        await guardWrite(
          supabase
            .from('bulletins')
            .update({ status: 'published' })
            .eq('id', b.id)
            .eq('hub_id', selectedHub.id)
            .select(),
          'Bulletins'
        );
      }
      toast.success(`Approved bulletin "${b.title}".`);
      await loadHubBulletins();
      onDataChanged?.();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to approve bulletin.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePinBulletin = async (b: EnrichedHubBulletinRecord) => {
    const nextPinned = !b.is_pinned;
    setBusyId(b.id);
    try {
      const { error } = await guardWrite(
        supabase
          .from('bulletins')
          .update({ is_pinned: nextPinned })
          .eq('id', b.id)
          .eq('hub_id', selectedHub.id)
          .select(),
        'Bulletins'
      );
      if (error) throw new Error(error.message);
      setBulletins((prev) =>
        prev.map((item) =>
          item.id === b.id ? { ...item, is_pinned: nextPinned } : item
        )
      );
      toast.success(
        nextPinned
          ? `Pinned "${b.title}" to the top of ${selectedHub.name} bulletins.`
          : `Unpinned "${b.title}".`
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not update pin status.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmRemoveBulletin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!removeBulletinModal) return;
    const { bulletin, reason } = removeBulletinModal;
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      setRemoveBulletinModal((prev) =>
        prev ? { ...prev, touched: true } : null
      );
      return;
    }

    setBusyId(bulletin.id);
    try {
      const { error } = await supabase.rpc('hub_manager_moderate_bulletin', {
        p_bulletin_id: bulletin.id,
        p_status: 'rejected',
        p_notes: cleanReason,
      });
      if (error) {
        await guardWrite(
          supabase
            .from('bulletins')
            .update({ status: 'rejected' })
            .eq('id', bulletin.id)
            .eq('hub_id', selectedHub.id)
            .select(),
          'Bulletins'
        );
      }

      if (bulletin.author_id) {
        await supabase
          .from('notifications')
          .insert({
            user_id: bulletin.author_id,
            title: `Bulletin Removed: ${bulletin.title}`,
            message: `Your bulletin "${bulletin.title}" in ${selectedHub.name} was removed by the Hub Manager. Reason: ${cleanReason}`,
            is_read: false,
          })
          .then(
            () => undefined,
            () => undefined
          );
      }

      setRemoveBulletinModal(null);
      toast.success(`Removed "${bulletin.title}" and notified the author.`);
      await loadHubBulletins();
      onDataChanged?.();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to remove bulletin.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveBulletinReport = async (
    rep: HubBulletinReportRecord,
    action: 'resolve' | 'dismiss' | 'remove_content'
  ) => {
    const ok = await confirm({
      title:
        action === 'remove_content'
          ? `Remove Bulletin "${rep.bulletinTitle}"?`
          : action === 'resolve'
            ? `Mark Report on "${rep.bulletinTitle}" Resolved?`
            : `Dismiss Report on "${rep.bulletinTitle}"?`,
      description:
        action === 'remove_content'
          ? 'Removes the reported bulletin from the hub feed and notifies the reporter.'
          : 'Updates the report status and sends a clean notification to the member who reported it.',
      confirmLabel:
        action === 'remove_content'
          ? 'Remove Content'
          : action === 'resolve'
            ? 'Mark Resolved'
            : 'Dismiss',
      variant: action === 'remove_content' ? 'danger' : 'info',
    });
    if (!ok) return;

    setBusyId(rep.id);
    try {
      if (action === 'remove_content') {
        await supabase.rpc('hub_manager_moderate_bulletin', {
          p_bulletin_id: rep.bulletin_id,
          p_status: 'rejected',
          p_notes: `Removed from hub report queue (${rep.reason})`,
        });
      }

      await guardWrite(
        supabase
          .from('bulletin_reports')
          .update({
            status: action === 'dismiss' ? 'dismissed' : 'resolved',
          })
          .eq('id', rep.id)
          .select(),
        'Bulletin reports'
      );

      if (rep.reporter_id) {
        await supabase
          .from('notifications')
          .insert({
            user_id: rep.reporter_id,
            title:
              action === 'dismiss'
                ? 'Bulletin Report Closed'
                : 'Bulletin Report Resolved',
            message:
              action === 'remove_content'
                ? `Thank you for reporting. The bulletin "${rep.bulletinTitle}" has been removed.`
                : `Our ${selectedHub.name} Hub team reviewed your report on "${rep.bulletinTitle}" and updated the ticket.`,
            is_read: false,
          })
          .then(
            () => undefined,
            () => undefined
          );
      }

      toast.success(
        action === 'remove_content'
          ? 'Removed reported bulletin and notified reporter.'
          : action === 'resolve'
            ? 'Report marked resolved and reporter notified.'
            : 'Report dismissed.'
      );
      emitBadgesRefresh('hub_bulletin_report_resolve');
      await loadHubBulletins();
      onDataChanged?.();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to update bulletin report.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const combinedBulletinAndReviewReportsCount =
    openBulletinReportsCount + moderationCounts.pendingReviews;

  return (
    <div
      data-testid="hub-manager-panel-bulletins"
      className="space-y-4 w-full min-w-0 max-w-full overflow-x-hidden"
    >
      {confirmDialog}

      {/* Top 3-Pill Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="hub-bulletins-subtab-posts"
            onClick={() => setActiveSubTab('hub_bulletins')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors cursor-pointer ${
              activeSubTab === 'hub_bulletins'
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <Megaphone className="h-3.5 w-3.5" />
            <span>Hub Bulletins ({bulletins.length})</span>
          </button>

          <button
            type="button"
            data-testid="hub-bulletins-subtab-listing-issues"
            onClick={() => setActiveSubTab('listing_issues')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors cursor-pointer ${
              activeSubTab === 'listing_issues'
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <Flag className="h-3.5 w-3.5" />
            <span>
              Listing Issue Reports ({moderationCounts.pendingIssues})
            </span>
          </button>

          <button
            type="button"
            data-testid="hub-bulletins-subtab-bulletin-review-reports"
            onClick={() => setActiveSubTab('bulletin_review_reports')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors cursor-pointer ${
              activeSubTab === 'bulletin_review_reports'
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <MessageSquareWarning className="h-3.5 w-3.5" />
            <span>
              Bulletin &amp; Review Reports ({combinedBulletinAndReviewReportsCount})
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadHubBulletins()}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* SUB-TAB 1: Hub Bulletins */}
      {activeSubTab === 'hub_bulletins' && (
        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-xs space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                Community Bulletins in {selectedHub.name}
              </h2>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Review local announcements, pin important district notices, or remove policy-violating posts.
              </p>
            </div>
            <div className="relative sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search bulletin title or author…"
                className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-3 text-xs text-[var(--ps-text)]"
              />
            </div>
          </div>

          {loading ? (
            <div className="space-y-2.5 py-2">
              <div className="dd-shimmer h-20 w-full rounded-xl border border-[var(--ps-border)]" />
              <div className="dd-shimmer h-20 w-full rounded-xl border border-[var(--ps-border)]" />
            </div>
          ) : filteredBulletins.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No community bulletins found in {selectedHub.name}.
            </div>
          ) : (
            <div className="divide-y divide-[var(--ps-border)] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
              {filteredBulletins.map((b) => (
                <div
                  key={b.id}
                  data-testid={`hub-bulletin-row-${b.id}`}
                  className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3.5"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {b.is_pinned && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                          <Pin className="h-2.5 w-2.5" />
                          <span>Pinned</span>
                        </span>
                      )}
                      <span className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)] truncate">
                        {b.title}
                      </span>
                      <span className="rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                        {formatDbEnumLabel(b.category, 'Notice')}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                          b.isPayPerPass
                            ? 'border-sky-500/30 bg-sky-500/12 text-sky-800 dark:text-sky-200'
                            : 'border-emerald-500/30 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                        }`}
                      >
                        {b.billingBadgeLabel}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          b.status === 'published'
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : b.status === 'rejected'
                              ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                              : 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {formatDbEnumLabel(b.status, 'Published')}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ps-text-muted)]">
                      <span className="font-semibold text-[var(--ps-text)]">
                        Author: {b.authorName}
                      </span>
                      {b.linkedListingTitle && (
                        <span className="inline-flex items-center gap-1 rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                          <Store className="h-2.5 w-2.5 text-[var(--ps-accent)]" />
                          <span>{b.linkedListingTitle}</span>
                        </span>
                      )}
                      {b.linkedProductTitle && (
                        <span className="inline-flex items-center gap-1 rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                          <span>Item: {b.linkedProductTitle}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewBulletin(b)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Preview</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyId === b.id}
                      onClick={() => void handleTogglePinBulletin(b)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer disabled:opacity-50"
                    >
                      {b.is_pinned ? (
                        <>
                          <PinOff className="h-3.5 w-3.5 text-amber-600" />
                          <span>Unpin</span>
                        </>
                      ) : (
                        <>
                          <Pin className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>Pin</span>
                        </>
                      )}
                    </button>

                    {b.status !== 'published' && (
                      <button
                        type="button"
                        disabled={busyId === b.id}
                        onClick={() => void handleApproveBulletin(b)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>Approve</span>
                      </button>
                    )}

                    {b.status !== 'rejected' && (
                      <button
                        type="button"
                        disabled={busyId === b.id}
                        onClick={() =>
                          setRemoveBulletinModal({
                            bulletin: b,
                            reason: '',
                            touched: false,
                          })
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 2 & 3: Listing Issue Reports + Bulletin & Review Reports */}
      <div className={activeSubTab === 'hub_bulletins' ? 'hidden' : 'space-y-4'}>
        {activeSubTab === 'bulletin_review_reports' && (
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-xs space-y-3">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ps-text)]">
                <ShieldAlert className="h-4 w-4 text-rose-500" />
                <span>
                  Community Bulletin Reports in {selectedHub.name} (
                  {bulletinReports.length})
                </span>
              </h3>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Mark reports resolved, dismiss false flags, or remove offending bulletin content.
              </p>
            </div>

            {bulletinReports.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
                No community bulletin reports in {selectedHub.name}.
              </div>
            ) : (
              <div className="space-y-2.5">
                {bulletinReports.map((rep) => (
                  <div
                    key={rep.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-[var(--ps-text)]">
                          {rep.bulletinTitle}
                        </span>
                        <span className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                          {formatDbEnumLabel(rep.reason, 'Reported')}
                        </span>
                        <span className="rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                          {formatDbEnumLabel(rep.status, 'Pending')}
                        </span>
                      </div>
                      {rep.details && (
                        <p className="text-xs text-[var(--ps-text-muted)]">
                          {rep.details}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === rep.id}
                        onClick={() =>
                          void handleResolveBulletinReport(rep, 'resolve')
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Mark Resolved</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === rep.id}
                        onClick={() =>
                          void handleResolveBulletinReport(rep, 'dismiss')
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] cursor-pointer disabled:opacity-50"
                      >
                        <span>Dismiss</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === rep.id}
                        onClick={() =>
                          void handleResolveBulletinReport(
                            rep,
                            'remove_content'
                          )
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-rose-600 px-2.5 text-xs font-bold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Remove Content</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        <ModerationReportsPanel
          hubId={selectedHub.id}
          controlledSubTab={
            activeSubTab === 'listing_issues'
              ? 'listing_issues'
              : 'review_reports'
          }
          hideSubTabs
          onCountsChange={setModerationCounts}
          onChanged={() => {
            void loadHubBulletins();
            onDataChanged?.();
          }}
        />
      </div>

      {/* Bulletin Preview Modal */}
      {isHydrated &&
        previewBulletin &&
        createPortal(
          <div
            onClick={() => setPreviewBulletin(null)}
            data-scroll-lock="true"
            className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs overscroll-contain"
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[88vh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-3 shadow-2xl text-xs"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-2.5">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                    {previewBulletin.title}
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    By {previewBulletin.authorName} ·{' '}
                    {formatDbEnumLabel(previewBulletin.category, 'Notice')} ·{' '}
                    {previewBulletin.billingBadgeLabel}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewBulletin(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="whitespace-pre-wrap leading-relaxed text-[var(--ps-text)]">
                {previewBulletin.content ||
                  previewBulletin.excerpt ||
                  'No bulletin body provided.'}
              </p>
            </div>
          </div>,
          document.body
        )}

      {/* Remove Bulletin Confirmation Modal with Reason + Author Notification */}
      {isHydrated &&
        removeBulletinModal &&
        createPortal(
          <div
            onClick={() => !busyId && setRemoveBulletinModal(null)}
            data-scroll-lock="true"
            className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs overscroll-contain"
          >
            <form
              role="dialog"
              aria-modal="true"
              onSubmit={(e) => void handleConfirmRemoveBulletin(e)}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-4 shadow-2xl text-xs"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-2.5">
                <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                  Remove Bulletin &ldquo;{removeBulletinModal.bulletin.title}&rdquo;?
                </h3>
                <button
                  type="button"
                  onClick={() => setRemoveBulletinModal(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-xs text-[var(--ps-text-muted)]">
                Removes this bulletin from {selectedHub.name} and sends your removal reason to {removeBulletinModal.bulletin.authorName}.
              </p>

              <div className="space-y-1.5">
                <label
                  htmlFor="hub-remove-bulletin-reason"
                  className="block text-xs font-bold text-[var(--ps-text)]"
                >
                  Removal Reason *
                </label>
                <textarea
                  id="hub-remove-bulletin-reason"
                  rows={3}
                  value={removeBulletinModal.reason}
                  onChange={(e) =>
                    setRemoveBulletinModal((prev) =>
                      prev
                        ? { ...prev, reason: e.target.value, touched: true }
                        : null
                    )
                  }
                  placeholder="Explain why this bulletin was removed…"
                  className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
                {removeBulletinModal.touched &&
                  removeBulletinModal.reason.trim().length < 3 && (
                    <p className="text-[11px] font-semibold text-rose-600">
                      Please enter a brief reason (at least 3 characters).
                    </p>
                  )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRemoveBulletinModal(null)}
                  className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Boolean(busyId)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-3.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                >
                  {busyId && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Remove Bulletin</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
}
