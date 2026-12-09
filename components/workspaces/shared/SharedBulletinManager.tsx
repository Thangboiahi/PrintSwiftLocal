'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Crown,
  Edit3,
  ExternalLink,
  EyeOff,
  LayoutGrid,
  Link2,
  List,
  MapPin,
  Megaphone,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react';
import {
  BulletinComposerModal,
  BULLETIN_CATEGORY_OPTIONS,
  extractPlainTextFromContent,
  type EditableBulletinRecord,
} from '@/components/bulletin/BulletinComposerModal';
import { YouTubeFacadePlayer } from '@/components/media/YouTubeFacadePlayer';
import { PayPerCheckoutModal } from '@/components/monetization/PayPerCheckoutModal';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { useAuth } from '@/lib/auth';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import type { Listing } from '@/lib/types';

export type SharedBulletinFilterTab =
  | 'all'
  | 'published'
  | 'pending'
  | 'pinned'
  | 'expired'
  | 'archived';

export interface SharedBulletinRow {
  id: string;
  author_id: string;
  linked_listing_id: string | null;
  category: string;
  title: string;
  content_json: Record<string, unknown> | string | null;
  excerpt: string | null;
  image_urls: string[];
  youtube_video_id: string | null;
  contact_channels: {
    phone?: string;
    whatsapp?: string;
    email?: string;
    website?: string;
    venue?: {
      label?: string;
      lat?: number;
      lng?: number;
    };
  } | null;
  status: string;
  is_pinned: boolean;
  is_verified: boolean;
  expires_at: string | null;
  paid_until: string | null;
  created_at: string;
  updated_at: string | null;
  venue_label: string | null;
  venue_lat: number | null;
  venue_lng: number | null;
  locality: string | null;
}

export interface SharedBulletinQuotaState {
  planId: string;
  planName: string;
  planSlug: string;
  status: string;
  isTrial: boolean;
  endsAt: string | null;
  monthlyUsed: number;
  monthlyLimit: number;
  activeUsed: number;
  activeLimit: number;
  maxImagesPerPost: number;
  allowYoutube: boolean;
  autoVerifyBulletins: boolean;
  availablePasses: number;
}

export interface LinkedCivicInstitutionSummary {
  id: string;
  title: string;
  locality?: string | null;
  department_type?: string | null;
}

export interface SharedBulletinManagerProps {
  mode: 'advertiser' | 'owner' | 'staff';
  listings?: Listing[];
  linkedCivicInstitutions?: LinkedCivicInstitutionSummary[];
  externalComposerOpen?: boolean;
  onExternalComposerClose?: () => void;
  onDataChanged?: () => void;
}

function getCategoryLabel(cat: string): string {
  const match = BULLETIN_CATEGORY_OPTIONS.find(
    (c) => c.value === cat.toLowerCase()
  );
  if (match) return match.label;
  if (cat.toLowerCase() === 'advertisement') return 'Advertisement';
  return cat.charAt(0).toUpperCase() + cat.slice(1);
}

function computeDaysRemaining(isoDate: string | null | undefined, nowMs: number): number | null {
  if (!isoDate) return null;
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) return null;
  return Math.ceil((ts - nowMs) / 86400000);
}

const EMPTY_LISTINGS: Listing[] = [];

export function SharedBulletinManager({
  mode,
  listings = EMPTY_LISTINGS,
  linkedCivicInstitutions,
  externalComposerOpen = false,
  onExternalComposerClose,
  onDataChanged,
}: SharedBulletinManagerProps) {
  const { user, role } = useAuth();
  const { activeHub } = useAppConfig();
  const showToast = useToastNotice();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [bulletins, setBulletins] = useState<SharedBulletinRow[]>([]);
  const [ownedListings, setOwnedListings] = useState<
    Array<{ id: string; title: string; locality?: string | null }>
  >([]);
  const [selfLinkedInstitutions, setSelfLinkedInstitutions] = useState<
    LinkedCivicInstitutionSummary[]
  >([]);
  const [quota, setQuota] = useState<SharedBulletinQuotaState>({
    planId: '',
    planName: 'Default Free Tier',
    planSlug: 'default-free-tier',
    status: 'default_free',
    isTrial: false,
    endsAt: null,
    monthlyUsed: 0,
    monthlyLimit: 0,
    activeUsed: 0,
    activeLimit: 0,
    maxImagesPerPost: 0,
    allowYoutube: false,
    autoVerifyBulletins: false,
    availablePasses: 0,
  });

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<SharedBulletinFilterTab>('all');
  const [viewLayout, setViewLayout] = useState<'cards' | 'table'>('cards');
  const [expandedVideoId, setExpandedVideoId] = useState<string | null>(null);

  // Composer & Pay-Per modal state
  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [composerInitialMode, setComposerInitialMode] = useState<
    'compose' | 'plans'
  >('compose');
  const [editingBulletin, setEditingBulletin] =
    useState<EditableBulletinRecord | null>(null);
  const [payPerTarget, setPayPerTarget] = useState<{
    id: string;
    title: string;
    hasYouTube: boolean;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const isPrivileged = role === 'admin' || role === 'super_admin';
  const userId = user?.id ?? null;
  const listingsRef = useRef<Listing[]>(listings);
  const onDataChangedRef = useRef(onDataChanged);
  const hasLoadedOnceRef = useRef(false);
  const activeFetchIdRef = useRef(0);

  useEffect(() => {
    listingsRef.current = listings;
  }, [listings]);

  useEffect(() => {
    onDataChangedRef.current = onDataChanged;
  }, [onDataChanged]);

  const hasPassedInstitutions = Boolean(linkedCivicInstitutions);

  const loadBulletinData = useCallback(async () => {
    const fetchId = ++activeFetchIdRef.current;

    if (!userId || !isSupabaseConfigured()) {
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }

    if (!hasLoadedOnceRef.current) {
      setIsLoading(true);
    } else {
      setIsRefreshing(true);
    }
    setLoadError(null);

    try {
      const passedListings = listingsRef.current;
      const [bulRes, summaryRes, passesRes, ownListingsRes, civicRepRes] =
        await Promise.allSettled([
          supabase
            .from('bulletins')
            .select(
              'id, author_id, linked_listing_id, category, title, content_json, excerpt, image_urls, youtube_video_id, contact_channels, status, is_pinned, is_verified, expires_at, paid_until, created_at, updated_at, venue_label, venue_lat, venue_lng'
            )
            .eq('author_id', userId)
            .order('created_at', { ascending: false }),
          supabase.rpc('get_advertiser_workspace_summary'),
          supabase
            .from('bulletin_post_passes')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .eq('status', 'available')
            .is('used_bulletin_id', null),
          passedListings.length > 0
            ? Promise.resolve({
                data: passedListings.map((l) => ({
                  id: l.id,
                  title: l.title,
                  locality: l.locality,
                })),
                error: null,
              })
            : supabase
                .from('listings')
                .select('id, title, locality')
                .eq('owner_id', userId)
                .in('status', ['published', 'approved'])
                .order('created_at', { ascending: false })
                .limit(30),
          hasPassedInstitutions
            ? Promise.resolve({ data: null, error: null })
            : supabase
                .from('listing_civic_profiles')
                .select('listing_id, department_type, listings!inner(id, title, locality)')
                .contains('authorized_publisher_ids', [userId]),
        ]);

      if (fetchId !== activeFetchIdRef.current) return;

      if (bulRes.status === 'fulfilled' && bulRes.value.error) {
        setLoadError(bulRes.value.error.message || 'Unable to load bulletins.');
      } else if (bulRes.status === 'rejected') {
        setLoadError(
          bulRes.reason instanceof Error
            ? bulRes.reason.message
            : 'Unable to load bulletins.'
        );
      }

      const rawRows =
        bulRes.status === 'fulfilled' && Array.isArray(bulRes.value.data)
          ? (bulRes.value.data as Array<Record<string, unknown>>)
          : [];

      const mappedRows: SharedBulletinRow[] = rawRows.map((r) => ({
        id: String(r.id || ''),
        author_id: String(r.author_id || ''),
        linked_listing_id:
          typeof r.linked_listing_id === 'string' ? r.linked_listing_id : null,
        category: String(r.category || 'announcement'),
        title: String(r.title || 'Untitled Notice'),
        content_json:
          r.content_json && typeof r.content_json === 'object'
            ? (r.content_json as Record<string, unknown>)
            : typeof r.content_json === 'string'
              ? r.content_json
              : null,
        excerpt: typeof r.excerpt === 'string' ? r.excerpt : null,
        image_urls: Array.isArray(r.image_urls)
          ? (r.image_urls as string[]).filter(Boolean)
          : [],
        youtube_video_id:
          typeof r.youtube_video_id === 'string' ? r.youtube_video_id : null,
        contact_channels:
          r.contact_channels && typeof r.contact_channels === 'object'
            ? (r.contact_channels as SharedBulletinRow['contact_channels'])
            : null,
        status: String(r.status || 'published'),
        is_pinned: Boolean(r.is_pinned),
        is_verified: Boolean(r.is_verified),
        expires_at: typeof r.expires_at === 'string' ? r.expires_at : null,
        paid_until: typeof r.paid_until === 'string' ? r.paid_until : null,
        created_at: String(r.created_at || new Date().toISOString()),
        updated_at: typeof r.updated_at === 'string' ? r.updated_at : null,
        venue_label: typeof r.venue_label === 'string' ? r.venue_label : null,
        venue_lat:
          typeof r.venue_lat === 'number' && Number.isFinite(r.venue_lat)
            ? r.venue_lat
            : null,
        venue_lng:
          typeof r.venue_lng === 'number' && Number.isFinite(r.venue_lng)
            ? r.venue_lng
            : null,
        locality: typeof r.locality === 'string' ? r.locality : null,
      }));

      setBulletins(mappedRows);

      if (
        ownListingsRes.status === 'fulfilled' &&
        Array.isArray(ownListingsRes.value.data)
      ) {
        setOwnedListings(
          ownListingsRes.value.data as Array<{
            id: string;
            title: string;
            locality?: string | null;
          }>
        );
      }

      if (
        !hasPassedInstitutions &&
        civicRepRes.status === 'fulfilled' &&
        !civicRepRes.value.error &&
        Array.isArray(civicRepRes.value.data)
      ) {
        const mappedInst: LinkedCivicInstitutionSummary[] = [];
        for (const r of civicRepRes.value.data as Array<Record<string, unknown>>) {
          const joined = Array.isArray(r.listings)
            ? (r.listings[0] as Record<string, unknown> | undefined)
            : (r.listings as Record<string, unknown> | null);
          const id = String(joined?.id || r.listing_id || '');
          const instTitle = String(joined?.title || '').trim();
          if (id && instTitle) {
            mappedInst.push({
              id,
              title: instTitle,
              locality:
                typeof joined?.locality === 'string' ? joined.locality : null,
              department_type:
                typeof r.department_type === 'string' ? r.department_type : null,
            });
          }
        }
        setSelfLinkedInstitutions(mappedInst);
      }

      const passCount =
        passesRes.status === 'fulfilled' &&
        typeof passesRes.value.count === 'number'
          ? passesRes.value.count
          : 0;

      const startOfMonth = new Date();
      startOfMonth.setDate(1);
      startOfMonth.setHours(0, 0, 0, 0);
      const computedMonthlyUsed = mappedRows.filter(
        (b) => new Date(b.created_at) >= startOfMonth
      ).length;
      const nowMs = Date.now();
      const computedActiveUsed = mappedRows.filter((b) => {
        if (b.status !== 'published') return false;
        const expMs = b.expires_at ? new Date(b.expires_at).getTime() : null;
        const paidMs = b.paid_until ? new Date(b.paid_until).getTime() : null;
        if (expMs !== null && Number.isFinite(expMs) && expMs < nowMs) {
          return false;
        }
        if (paidMs !== null && Number.isFinite(paidMs) && paidMs < nowMs) {
          return false;
        }
        return true;
      }).length;

      if (
        summaryRes.status === 'fulfilled' &&
        !summaryRes.value.error &&
        summaryRes.value.data &&
        typeof summaryRes.value.data === 'object'
      ) {
        const raw = summaryRes.value.data as Record<string, unknown>;
        const sub = (raw.active_subscription || {}) as Record<string, unknown>;
        const q = (raw.quota_usage || {}) as Record<string, unknown>;

        setQuota({
          planId: String(sub.plan_id || ''),
          planName: String(sub.plan_name || 'Default Free Tier'),
          planSlug: String(sub.plan_slug || 'default-free-tier'),
          status: String(sub.status || 'default_free'),
          isTrial: Boolean(sub.is_trial),
          endsAt: typeof sub.ends_at === 'string' ? sub.ends_at : null,
          monthlyUsed: Number(q.monthly_used ?? computedMonthlyUsed),
          monthlyLimit: Number(q.monthly_limit ?? 0),
          activeUsed: Number(q.active_used ?? computedActiveUsed),
          activeLimit: Number(q.active_limit ?? 0),
          maxImagesPerPost: Math.max(0, Number(q.max_images_per_post ?? 0)),
          allowYoutube: Boolean(q.allow_youtube),
          autoVerifyBulletins: Boolean(raw.auto_verify_bulletins),
          availablePasses: passCount,
        });
      } else {
        // Direct subscription fallback
        const { data: subRow } = await supabase
          .from('user_subscriptions')
          .select(
            'id, plan_id, status, ends_at, expires_at, subscription_plans(slug, name, title, max_active_bulletins, max_monthly_posts, monthly_bulletin_posts, can_post_bulletin, max_images_per_post, allow_youtube, entitlements)'
          )
          .eq('user_id', userId)
          .in('status', ['active', 'trialing'])
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        const planJoin = (
          subRow as {
            subscription_plans?:
              | Record<string, unknown>
              | Array<Record<string, unknown>>
              | null;
          } | null
        )?.subscription_plans;
        const plan = Array.isArray(planJoin) ? planJoin[0] : planJoin;

        if (subRow && plan) {
          const ent = (plan.entitlements || {}) as Record<string, unknown>;
          const canPost = plan.can_post_bulletin !== false;
          const mLimit = canPost
            ? Number(plan.monthly_bulletin_posts ?? plan.max_monthly_posts ?? 0)
            : 0;
          const aLimit = canPost
            ? Number(plan.max_active_bulletins ?? 0)
            : 0;
          setQuota({
            planId: String((subRow as Record<string, unknown>).plan_id || ''),
            planName: String(plan.title || plan.name || 'Active Plan'),
            planSlug: String(plan.slug || 'active'),
            status: String((subRow as Record<string, unknown>).status || 'active'),
            isTrial: (subRow as Record<string, unknown>).status === 'trialing',
            endsAt:
              typeof (subRow as Record<string, unknown>).ends_at === 'string'
                ? String((subRow as Record<string, unknown>).ends_at)
                : typeof (subRow as Record<string, unknown>).expires_at === 'string'
                  ? String((subRow as Record<string, unknown>).expires_at)
                  : null,
            monthlyUsed: computedMonthlyUsed,
            monthlyLimit: mLimit,
            activeUsed: computedActiveUsed,
            activeLimit: aLimit,
            maxImagesPerPost: Math.max(0, Number(plan.max_images_per_post ?? 3)),
            allowYoutube: Boolean(plan.allow_youtube),
            autoVerifyBulletins: Boolean(ent.auto_verify_bulletins),
            availablePasses: passCount,
          });
        } else {
          setQuota({
            planId: '',
            planName: 'Default Free Tier',
            planSlug: 'default-free-tier',
            status: 'default_free',
            isTrial: false,
            endsAt: null,
            monthlyUsed: computedMonthlyUsed,
            monthlyLimit: 0,
            activeUsed: computedActiveUsed,
            activeLimit: 0,
            maxImagesPerPost: 0,
            allowYoutube: false,
            autoVerifyBulletins: false,
            availablePasses: passCount,
          });
        }
      }

      hasLoadedOnceRef.current = true;
    } catch (err) {
      if (fetchId === activeFetchIdRef.current) {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Unable to load bulletin data right now.'
        );
      }
    } finally {
      if (fetchId === activeFetchIdRef.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [userId, hasPassedInstitutions]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) {
        void loadBulletinData();
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      activeFetchIdRef.current += 1;
    };
  }, [loadBulletinData]);

  useEffect(() => {
    if (externalComposerOpen) {
      setEditingBulletin(null);
      setComposerInitialMode('compose');
      setIsComposerOpen(true);
    }
  }, [externalComposerOpen]);

  const resolvedLinkedInstitutions =
    linkedCivicInstitutions ?? selfLinkedInstitutions;

  const listingTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of listings) {
      if (l.id && l.title) map.set(l.id, l.title);
    }
    for (const l of ownedListings) {
      if (l.id && l.title) map.set(l.id, l.title);
    }
    for (const inst of resolvedLinkedInstitutions) {
      if (inst.id && inst.title) map.set(inst.id, inst.title);
    }
    return map;
  }, [listings, ownedListings, resolvedLinkedInstitutions]);

  const nowMs = Date.now();

  const classifyBulletin = useCallback(
    (b: SharedBulletinRow) => {
      const expDays = computeDaysRemaining(b.expires_at, nowMs);
      const paidDays = computeDaysRemaining(b.paid_until, nowMs);
      const isExpiredByDate =
        (expDays !== null && expDays <= 0) ||
        (paidDays !== null && paidDays <= 0);
      const isArchived =
        b.status === 'archived' || b.status === 'removed_by_admin';
      const isPending =
        b.status === 'pending' ||
        b.status === 'pending_review' ||
        b.status === 'pending_payment' ||
        b.status === 'draft';
      const isLivePublished =
        b.status === 'published' && !isExpiredByDate && !isArchived;
      const isExpiringSoon =
        isLivePublished &&
        ((paidDays !== null && paidDays > 0 && paidDays <= 3) ||
          (expDays !== null && expDays > 0 && expDays <= 3));
      const isPayPer = Boolean(b.paid_until);

      return {
        expDays,
        paidDays,
        isExpiredByDate,
        isArchived,
        isPending,
        isLivePublished,
        isExpiringSoon,
        isPayPer,
      };
    },
    [nowMs]
  );

  const kpiStats = useMemo(() => {
    let activePublished = 0;
    let pendingCount = 0;
    let expiringSoonCount = 0;
    let expiredCount = 0;
    let pinnedCount = 0;
    let archivedCount = 0;

    for (const b of bulletins) {
      const c = classifyBulletin(b);
      if (c.isLivePublished) activePublished += 1;
      if (c.isPending) pendingCount += 1;
      if (c.isExpiringSoon) expiringSoonCount += 1;
      if (c.isExpiredByDate && !c.isArchived) expiredCount += 1;
      if (b.is_pinned && !c.isArchived) pinnedCount += 1;
      if (c.isArchived) archivedCount += 1;
    }

    return {
      activePublished,
      pendingCount,
      expiringSoonCount,
      expiredCount,
      pinnedCount,
      archivedCount,
    };
  }, [bulletins, classifyBulletin]);

  const filteredBulletins = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bulletins.filter((b) => {
      const c = classifyBulletin(b);
      if (filterTab === 'published' && !c.isLivePublished) return false;
      if (filterTab === 'pending' && !c.isPending) return false;
      if (filterTab === 'pinned' && (!b.is_pinned || c.isArchived)) return false;
      if (filterTab === 'expired' && (!c.isExpiredByDate || c.isArchived))
        return false;
      if (filterTab === 'archived' && !c.isArchived) return false;

      if (!q) return true;
      const bodyStr = extractPlainTextFromContent(b.content_json, b.excerpt);
      const linkedName = b.linked_listing_id
        ? listingTitleById.get(b.linked_listing_id) || ''
        : '';
      return (
        b.title.toLowerCase().includes(q) ||
        b.category.toLowerCase().includes(q) ||
        bodyStr.toLowerCase().includes(q) ||
        (b.venue_label || '').toLowerCase().includes(q) ||
        linkedName.toLowerCase().includes(q)
      );
    });
  }, [bulletins, classifyBulletin, filterTab, searchQuery, listingTitleById]);

  const handleOpenCreate = (initialMode: 'compose' | 'plans' = 'compose') => {
    setEditingBulletin(null);
    setComposerInitialMode(initialMode);
    setIsComposerOpen(true);
  };

  const handleOpenEdit = (b: SharedBulletinRow) => {
    setEditingBulletin({
      id: b.id,
      title: b.title,
      category: b.category,
      content_json: b.content_json,
      excerpt: b.excerpt,
      image_urls: b.image_urls,
      youtube_video_id: b.youtube_video_id,
      contact_channels: b.contact_channels,
      linked_listing_id: b.linked_listing_id,
      expires_at: b.expires_at,
      paid_until: b.paid_until,
      status: b.status,
      venue_label: b.venue_label,
      venue_lat: b.venue_lat,
      venue_lng: b.venue_lng,
    });
    setComposerInitialMode('compose');
    setIsComposerOpen(true);
  };

  const handleArchiveToggle = async (b: SharedBulletinRow) => {
    if (!user?.id) return;
    const isCurrentlyArchived = b.status === 'archived';
    const nextStatus = isCurrentlyArchived ? 'published' : 'archived';

    const ok = await confirm({
      title: isCurrentlyArchived
        ? `Restore "${b.title}" to Bulletin Board?`
        : `Archive "${b.title}"?`,
      description: isCurrentlyArchived
        ? 'Restoring this notice makes it visible on the public Bulletin Board again (if within its display window).'
        : 'Archiving hides this notice from the public Bulletin Board while keeping it in your history.',
      confirmLabel: isCurrentlyArchived ? 'Restore Notice' : 'Archive Notice',
      cancelLabel: 'Cancel',
      variant: isCurrentlyArchived ? 'info' : 'warning',
    });
    if (!ok) return;

    setBusyId(b.id);
    try {
      const { error } = await guardWrite(
        supabase
          .from('bulletins')
          .update({
            status: nextStatus,
            updated_at: new Date().toISOString(),
          })
          .eq('id', b.id)
          .eq('author_id', user.id)
          .select('id'),
        'Bulletins'
      );
      if (error) throw new Error(error.message);

      showToast({
        title: isCurrentlyArchived ? 'Notice restored' : 'Notice archived',
        text: `"${b.title}" is now ${nextStatus}.`,
        type: 'success',
      });
      await loadBulletinData();
      onDataChangedRef.current?.();
    } catch (err) {
      showToast({
        title: 'Could not update notice status',
        text:
          err instanceof Error ? err.message : 'Please try again in a moment.',
        type: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteBulletin = async (b: SharedBulletinRow) => {
    if (!user?.id) return;
    const ok = await confirm({
      title: `Permanently delete "${b.title}"?`,
      description:
        'This community notice and its attached metrics will be permanently removed from the bulletin board.',
      impactSummary: [
        `Notice: ${b.title}`,
        `Category: ${getCategoryLabel(b.category)}`,
      ],
      confirmLabel: 'Delete Permanently',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyId(b.id);
    try {
      const { error } = await supabase
        .from('bulletins')
        .delete()
        .eq('id', b.id)
        .eq('author_id', user.id);
      if (error) throw new Error(error.message);

      showToast({
        title: 'Bulletin deleted',
        text: `"${b.title}" was removed.`,
        type: 'success',
      });
      await loadBulletinData();
      onDataChangedRef.current?.();
    } catch (err) {
      showToast({
        title: 'Could not delete bulletin',
        text:
          err instanceof Error ? err.message : 'Please try again in a moment.',
        type: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const monthlyRemaining = isPrivileged
    ? null
    : Math.max(0, quota.monthlyLimit - quota.monthlyUsed);
  const activeRemaining = isPrivileged
    ? null
    : Math.max(0, quota.activeLimit - quota.activeUsed);

  return (
    <div
      data-testid={`shared-bulletin-manager-${mode}`}
      className="w-full max-w-full min-w-0 space-y-4 overflow-x-hidden"
    >
      {/* Top Plan & Action Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--ps-accent)]">
              <Crown className="h-3.5 w-3.5" />
              <span>
                {resolvedLinkedInstitutions.length > 0 && quota.monthlyLimit === 0
                  ? 'Official Institutional Access (Free · ₹0)'
                  : quota.planName}
              </span>
            </span>
            {quota.isTrial && (
              <span className="rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                Free Trial Active
              </span>
            )}
            {(quota.autoVerifyBulletins || resolvedLinkedInstitutions.length > 0) && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                <span>
                  {resolvedLinkedInstitutions.length > 0 && !quota.autoVerifyBulletins
                    ? 'Institutional Rep'
                    : 'Auto-Verified Notices'}
                </span>
              </span>
            )}
            <span className="text-[11px] text-[var(--ps-text-muted)]">
              Up to{' '}
              {isPrivileged
                ? 8
                : resolvedLinkedInstitutions.length > 0
                  ? Math.max(6, quota.maxImagesPerPost)
                  : quota.maxImagesPerPost}{' '}
              image
              {(isPrivileged
                ? 8
                : resolvedLinkedInstitutions.length > 0
                  ? Math.max(6, quota.maxImagesPerPost)
                  : quota.maxImagesPerPost) === 1
                ? ''
                : 's'}
              /post
              {isPrivileged ||
              quota.allowYoutube ||
              resolvedLinkedInstitutions.length > 0
                ? ' · YouTube video notices enabled'
                : ' · YouTube embeds require plan upgrade'}
            </span>
          </div>
          <p className="text-xs text-[var(--ps-text-muted)]">
            {isPrivileged
              ? 'Unlimited administrative bulletin publishing across all local hubs.'
              : resolvedLinkedInstitutions.length > 0 && quota.monthlyLimit === 0
                ? `Representing ${resolvedLinkedInstitutions.map((i) => i.title).join(', ')} — submit official bulletins for free (₹0) with Hub Manager review.`
                : quota.monthlyLimit > 0
                  ? `Included in ${quota.planName} · ${monthlyRemaining} of ${quota.monthlyLimit} monthly posts left · up to ${quota.activeLimit} active at once.`
                  : 'No monthly bulletin quota on your current plan — publish anytime with a Pay-Per Notice pass or upgrade to an Advertiser / Business plan.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href={
              mode === 'advertiser'
                ? '/pricing?role=advertiser'
                : '/pricing?role=owner'
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>Compare Plans</span>
          </Link>
          <button
            type="button"
            data-testid="shared-bulletin-open-composer-btn"
            onClick={() => handleOpenCreate('compose')}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Publish Bulletin</span>
          </button>
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ps-text-muted)]">
            <span>Active Published</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold tabular-nums text-[var(--ps-text)]">
              {kpiStats.activePublished}
            </span>
            <span className="text-xs text-[var(--ps-text-muted)] tabular-nums">
              / {isPrivileged ? '∞' : quota.activeLimit} limit
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
            {activeRemaining === null
              ? 'Unlimited active slots'
              : `${activeRemaining} active slot${activeRemaining === 1 ? '' : 's'} free`}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ps-text-muted)]">
            <span>Monthly Quota Used</span>
            <Megaphone className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold tabular-nums text-[var(--ps-text)]">
              {quota.monthlyUsed}
            </span>
            <span className="text-xs text-[var(--ps-text-muted)] tabular-nums">
              / {isPrivileged ? '∞' : quota.monthlyLimit} this month
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
            {monthlyRemaining === null
              ? 'Unlimited monthly posts'
              : `${monthlyRemaining} post${monthlyRemaining === 1 ? '' : 's'} remaining`}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ps-text-muted)]">
            <span>Pending Review / Pay</span>
            <Clock className="h-3.5 w-3.5 text-amber-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold tabular-nums text-[var(--ps-text)]">
              {kpiStats.pendingCount}
            </span>
            <span className="text-xs text-[var(--ps-text-muted)]">
              awaiting action
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
            {kpiStats.pendingCount > 0
              ? 'Complete payment or awaiting moderation'
              : 'All notices clear'}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ps-text-muted)]">
            <span>Expiring Soon / Passes</span>
            <CreditCard className="h-3.5 w-3.5 text-sky-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold tabular-nums text-[var(--ps-text)]">
              {kpiStats.expiringSoonCount}
            </span>
            <span className="text-xs text-[var(--ps-text-muted)]">
              expiring ≤ 3d
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
            {quota.availablePasses} unused post pass
            {quota.availablePasses === 1 ? '' : 'es'} in wallet
          </p>
        </div>
      </div>

      {/* Search, Filter Pills & Layout Switcher */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All', count: bulletins.length },
              {
                id: 'published',
                label: 'Published',
                count: kpiStats.activePublished,
              },
              {
                id: 'pending',
                label: 'Pending Review',
                count: kpiStats.pendingCount,
              },
              { id: 'pinned', label: 'Pinned', count: kpiStats.pinnedCount },
              {
                id: 'expired',
                label: 'Expired (Hidden)',
                count: kpiStats.expiredCount,
              },
              {
                id: 'archived',
                label: 'Draft / Archived',
                count: kpiStats.archivedCount,
              },
            ] as Array<{
              id: SharedBulletinFilterTab;
              label: string;
              count: number;
            }>
          ).map((tab) => {
            const active = filterTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded px-1.5 py-0.2 text-[10px] tabular-nums ${
                    active
                      ? 'bg-black/20 text-white'
                      : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 md:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search notices, venue..."
              className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
          </div>

          <div className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
            <button
              type="button"
              onClick={() => setViewLayout('cards')}
              title="Card Grid View"
              className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                viewLayout === 'cards'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewLayout('table')}
              title="Compact Table View"
              className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                viewLayout === 'table'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => void loadBulletinData()}
            title="Refresh bulletins"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing || isLoading ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          <span className="font-semibold">{loadError}</span>
          <button
            type="button"
            onClick={() => void loadBulletinData()}
            className="inline-flex h-7 items-center rounded-lg border border-rose-500/40 bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-rose-700 dark:text-rose-200 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Notices Feed / Table */}
      {isLoading && bulletins.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="dd-shimmer h-44 rounded-2xl" />
          ))}
        </div>
      ) : filteredBulletins.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]">
            <Megaphone className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-[var(--ps-text)]">
              {bulletins.length === 0
                ? 'No community bulletins published yet'
                : 'No bulletins match your current filter'}
            </h3>
            <p className="mx-auto max-w-md text-xs text-[var(--ps-text-muted)]">
              {bulletins.length === 0
                ? `Publish announcements, job openings, local events, or seasonal promotions for ${activeHub?.name || 'Churachandpur'} readers.`
                : 'Try clearing your search query or switching to the All filter tab.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {bulletins.length === 0 ? (
              <button
                type="button"
                onClick={() => handleOpenCreate('compose')}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Publish Your First Bulletin</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setFilterTab('all');
                  setSearchQuery('');
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
              >
                <span>Reset Filters</span>
              </button>
            )}
          </div>
        </div>
      ) : viewLayout === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredBulletins.map((b) => {
            const c = classifyBulletin(b);
            const bodyPreview = extractPlainTextFromContent(
              b.content_json,
              b.excerpt
            );
            const thumbUrl = b.image_urls[0] || null;
            const linkedBusinessTitle = b.linked_listing_id
              ? listingTitleById.get(b.linked_listing_id) || null
              : null;
            const venueOrLocality =
              b.venue_label ||
              b.contact_channels?.venue?.label ||
              b.locality ||
              activeHub?.name ||
              'Churachandpur';
            const isVideoExpanded = expandedVideoId === b.id;

            return (
              <article
                key={b.id}
                data-testid={`shared-bulletin-card-${b.id}`}
                className="flex flex-col justify-between rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs transition-colors hover:border-[var(--ps-accent)]/40 space-y-3"
              >
                <div className="space-y-2.5">
                  {/* Top Badges Row */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text)]">
                        {getCategoryLabel(b.category)}
                      </span>
                      {b.is_pinned && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                          <Pin className="h-3 w-3" />
                          <span>Pinned</span>
                        </span>
                      )}
                      {b.is_verified && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                          <ShieldCheck className="h-3 w-3" />
                          <span>Verified</span>
                        </span>
                      )}
                    </div>

                    {/* Billing Source / Live Visibility Badge */}
                    {c.isArchived ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-slate-400/35 bg-slate-500/10 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                        <Archive className="h-3 w-3" />
                        <span>Archived</span>
                      </span>
                    ) : c.isExpiredByDate ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/12 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                        <EyeOff className="h-3 w-3" />
                        <span>Expired — Hidden Publicly</span>
                      </span>
                    ) : b.status === 'pending_payment' ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-200">
                        <AlertCircle className="h-3 w-3" />
                        <span>Pending Pay-Per Checkout</span>
                      </span>
                    ) : c.isPending ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                        <Clock className="h-3 w-3" />
                        <span>Pending Review</span>
                      </span>
                    ) : c.isPayPer ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                          c.isExpiringSoon
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                            : 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300'
                        }`}
                      >
                        <CreditCard className="h-3 w-3" />
                        <span>
                          Pay-Per · {c.paidDays ?? c.expDays ?? 0}d left
                        </span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        <Crown className="h-3 w-3" />
                        <span>
                          Included in Plan
                          {c.expDays !== null && c.expDays > 0
                            ? ` · ${c.expDays}d left`
                            : ''}
                        </span>
                      </span>
                    )}
                  </div>

                  {/* Main Content Row with Optional Thumbnail */}
                  <div className="flex items-start gap-3">
                    {thumbUrl && (
                      <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={thumbUrl}
                          alt={b.title}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                        {b.image_urls.length > 1 && (
                          <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[9px] font-bold text-white">
                            +{b.image_urls.length - 1}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-1">
                      <h3 className="text-sm font-bold text-[var(--ps-text)] line-clamp-1">
                        {b.title}
                      </h3>
                      <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2">
                        {bodyPreview || 'No additional description text.'}
                      </p>
                    </div>
                  </div>

                  {/* Meta Chips: Locality/Venue, Linked Business, YouTube */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ps-bg)] px-2 py-0.5 border border-[var(--ps-border)]">
                      <MapPin className="h-3 w-3 text-[var(--ps-accent)] shrink-0" />
                      <span className="truncate max-w-[170px]">
                        {venueOrLocality}
                      </span>
                    </span>

                    {linkedBusinessTitle && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
                        <Link2 className="h-3 w-3 shrink-0" />
                        <span className="truncate max-w-[160px]">
                          {linkedBusinessTitle}
                        </span>
                      </span>
                    )}

                    {b.youtube_video_id && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedVideoId((prev) =>
                            prev === b.id ? null : b.id
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                      >
                        <Video className="h-3 w-3 shrink-0" />
                        <span>
                          {isVideoExpanded ? 'Hide Video' : 'Preview Video'}
                        </span>
                      </button>
                    )}

                    <span className="inline-flex items-center gap-1 text-[10px]">
                      <Calendar className="h-3 w-3" />
                      <span>
                        {new Date(b.created_at).toLocaleDateString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </span>
                    </span>
                  </div>

                  {isVideoExpanded && b.youtube_video_id && (
                    <div className="pt-1">
                      <YouTubeFacadePlayer
                        url={b.youtube_video_id}
                        title={b.title}
                        compact
                      />
                    </div>
                  )}
                </div>

                {/* Card Actions Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(b)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                      <span>Edit</span>
                    </button>

                    {(c.isExpiredByDate ||
                      c.isExpiringSoon ||
                      b.status === 'pending_payment') && (
                      <button
                        type="button"
                        onClick={() =>
                          setPayPerTarget({
                            id: b.id,
                            title: b.title,
                            hasYouTube: Boolean(b.youtube_video_id),
                          })
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                      >
                        <CreditCard className="h-3.5 w-3.5" />
                        <span>
                          {b.status === 'pending_payment'
                            ? 'Complete Pay-Per'
                            : 'Renew Pay-Per'}
                        </span>
                      </button>
                    )}

                    <Link
                      href={`/bulletin?highlight=${encodeURIComponent(b.id)}`}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
                    >
                      <span>Board</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busyId === b.id}
                      onClick={() => void handleArchiveToggle(b)}
                      title={
                        c.isArchived ? 'Restore Notice' : 'Archive Notice'
                      }
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] disabled:opacity-50 cursor-pointer"
                    >
                      {c.isArchived ? (
                        <>
                          <RotateCcw className="h-3.5 w-3.5 text-emerald-500" />
                          <span>Restore</span>
                        </>
                      ) : (
                        <>
                          <Archive className="h-3.5 w-3.5" />
                          <span>Archive</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === b.id}
                      onClick={() => void handleDeleteBulletin(b)}
                      title="Delete Notice"
                      aria-label={`Delete ${b.title}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* Clean Bounded Table Toggle View */
        <div className="w-full max-w-full overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xs">
          <div className="w-full max-w-full overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  <th className="py-2.5 pl-4 pr-3">Notice</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5">Hub / Locality</th>
                  <th className="px-3 py-2.5">Billing &amp; Visibility</th>
                  <th className="px-3 py-2.5">Linked Business</th>
                  <th className="py-2.5 pl-3 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ps-border)]">
                {filteredBulletins.map((b) => {
                  const c = classifyBulletin(b);
                  const thumbUrl = b.image_urls[0] || null;
                  const linkedBusinessTitle = b.linked_listing_id
                    ? listingTitleById.get(b.linked_listing_id) || null
                    : null;
                  const venueOrLocality =
                    b.venue_label ||
                    b.contact_channels?.venue?.label ||
                    b.locality ||
                    activeHub?.name ||
                    'Churachandpur';

                  return (
                    <tr
                      key={b.id}
                      className="hover:bg-[var(--ps-surface-alt)]/40 transition-colors"
                    >
                      <td className="py-2.5 pl-4 pr-3 max-w-[260px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {thumbUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={thumbUrl}
                              alt={b.title}
                              className="h-9 w-9 shrink-0 rounded-lg object-cover border border-[var(--ps-border)]"
                            />
                          ) : (
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                              <Megaphone className="h-4 w-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-bold text-[var(--ps-text)] truncate">
                              {b.title}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-[var(--ps-text-muted)]">
                              <span>
                                {new Date(b.created_at).toLocaleDateString(
                                  'en-IN',
                                  {
                                    day: '2-digit',
                                    month: 'short',
                                  }
                                )}
                              </span>
                              {b.youtube_video_id && (
                                <span className="inline-flex items-center gap-0.5 text-rose-500 font-semibold">
                                  <Video className="h-2.5 w-2.5" />
                                  <span>YouTube</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold">
                          {getCategoryLabel(b.category)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 max-w-[160px] truncate text-[var(--ps-text-muted)]">
                        {venueOrLocality}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {c.isArchived ? (
                          <span className="rounded-md border border-slate-400/35 bg-slate-500/10 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                            Archived
                          </span>
                        ) : c.isExpiredByDate ? (
                          <span className="rounded-md border border-rose-500/35 bg-rose-500/12 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                            Expired — Hidden Publicly
                          </span>
                        ) : b.status === 'pending_payment' ? (
                          <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-200">
                            Pending Payment
                          </span>
                        ) : c.isPayPer ? (
                          <span className="rounded-md border border-sky-500/35 bg-sky-500/12 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                            Pay-Per · {c.paidDays ?? c.expDays ?? 0}d left
                          </span>
                        ) : (
                          <span className="rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                            Included in Plan
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 max-w-[150px] truncate text-[var(--ps-text-muted)]">
                        {linkedBusinessTitle || '—'}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(b)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 cursor-pointer"
                          >
                            <Edit3 className="h-3 w-3 text-[var(--ps-accent)]" />
                            <span>Edit</span>
                          </button>
                          {(c.isExpiredByDate ||
                            c.isExpiringSoon ||
                            b.status === 'pending_payment') && (
                            <button
                              type="button"
                              onClick={() =>
                                setPayPerTarget({
                                  id: b.id,
                                  title: b.title,
                                  hasYouTube: Boolean(b.youtube_video_id),
                                })
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 text-[11px] font-bold text-amber-800 dark:text-amber-200 cursor-pointer"
                            >
                              <CreditCard className="h-3 w-3" />
                              <span>Renew</span>
                            </button>
                          )}
                          <Link
                            href={`/bulletin?highlight=${encodeURIComponent(b.id)}`}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </Link>
                          <button
                            type="button"
                            disabled={busyId === b.id}
                            onClick={() => void handleArchiveToggle(b)}
                            className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                          >
                            {c.isArchived ? 'Restore' : 'Archive'}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === b.id}
                            onClick={() => void handleDeleteBulletin(b)}
                            aria-label={`Delete ${b.title}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Expiring / Expired Renewal Banner */}
      {(kpiStats.expiringSoonCount > 0 || kpiStats.expiredCount > 0) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-[var(--ps-text)]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">
                {kpiStats.expiredCount > 0
                  ? `${kpiStats.expiredCount} notice${kpiStats.expiredCount === 1 ? ' is' : 's are'} expired and hidden from the public board.`
                  : `${kpiStats.expiringSoonCount} notice${kpiStats.expiringSoonCount === 1 ? ' is' : 's are'} expiring within 3 days.`}
              </span>{' '}
              <span className="text-[var(--ps-text-muted)]">
                Renew any notice with a Pay-Per pass or upgrade to an Advertiser subscription to keep your announcements live.
              </span>
            </div>
          </div>
          <Link
            href={
              mode === 'advertiser'
                ? '/pricing?role=advertiser'
                : '/pricing?role=owner'
            }
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-accent)]/40 bg-[var(--ps-surface)] px-2.5 text-xs font-bold text-[var(--ps-accent)]"
          >
            <span>View Advertiser Plans</span>
            <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      )}

      {/* Unified Plan-Gated Bulletin Composer Modal */}
      <BulletinComposerModal
        isOpen={isComposerOpen}
        onClose={() => {
          setIsComposerOpen(false);
          setEditingBulletin(null);
          onExternalComposerClose?.();
        }}
        initialMode={composerInitialMode}
        workspaceMode={mode}
        editingBulletin={editingBulletin}
        onPublished={() => {
          void loadBulletinData();
          onDataChangedRef.current?.();
        }}
      />

      {/* Pay-Per Renewal / Checkout Modal */}
      {payPerTarget && (
        <PayPerCheckoutModal
          open={Boolean(payPerTarget)}
          onClose={() => setPayPerTarget(null)}
          moduleKey="bulletin_post"
          targetTable="bulletins"
          targetId={payPerTarget.id}
          targetTitle={payPerTarget.title}
          initialAddonIds={payPerTarget.hasYouTube ? ['video_boost'] : []}
          onSuccess={() => {
            setPayPerTarget(null);
            void loadBulletinData();
            onDataChangedRef.current?.();
          }}
        />
      )}

      {confirmDialog}
    </div>
  );
}

export default SharedBulletinManager;
