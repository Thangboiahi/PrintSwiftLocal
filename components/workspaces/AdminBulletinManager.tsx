'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  Flag,
  Link2,
  Loader2,
  MapPin,
  Newspaper,
  Package,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Store,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { FormModal } from '@/components/ui/FormModal';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { useModalLock } from '@/hooks/useModalLock';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import { guardWrite } from '@/lib/supabase/write-guard';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import type { UserAccount } from '@/lib/types';

export interface AdminBulletinManagerProps {
  fallbackUsers?: UserAccount[];
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

type BulletinStatusFilter =
  | 'all'
  | 'pending'
  | 'published'
  | 'pinned'
  | 'pay_per'
  | 'expired'
  | 'removed';

interface BulletinQueueItem {
  id: string;
  author_id: string;
  authorName: string;
  authorEmail: string;
  hub_id: string | null;
  hubName: string | null;
  locality_id: string | null;
  localityName: string | null;
  linked_listing_id: string | null;
  linkedListingTitle: string | null;
  linked_product_id: string | null;
  linkedProductTitle: string | null;
  category: string;
  title: string;
  excerpt: string | null;
  image_urls: string[];
  status: string;
  is_pinned: boolean;
  paid_until: string | null;
  expires_at: string | null;
  created_at: string;
}

interface OpenReportItem {
  id: string;
  bulletin_id: string;
  reason: string;
  status: string;
  created_at: string;
  bulletinTitle: string;
  bulletinCategory: string;
  bulletinStatus: string;
  bulletinAuthorId: string | null;
  authorName: string;
  reporterName: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  announcement: 'Announcement',
  job: 'Job Opening',
  advertisement: 'Promotion',
  notice: 'Local Notice',
  event: 'Event',
};

function formatCategoryLabel(raw: string): string {
  const key = raw.trim().toLowerCase();
  if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key];
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function getDaysRemaining(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const diff = ms - Date.now();
  if (diff <= 0) return 0;
  return Math.max(1, Math.ceil(diff / 86400000));
}

function isBulletinExpired(b: BulletinQueueItem): boolean {
  if (b.status === 'archived') return true;
  if (b.expires_at) {
    const exp = Date.parse(b.expires_at);
    if (Number.isFinite(exp) && exp <= Date.now()) return true;
  }
  if (b.paid_until) {
    const paidMs = Date.parse(b.paid_until);
    if (Number.isFinite(paidMs) && paidMs <= Date.now() && !b.expires_at) {
      return true;
    }
  }
  return false;
}

function isPayPerActive(b: BulletinQueueItem): boolean {
  if (!b.paid_until) return false;
  const ms = Date.parse(b.paid_until);
  return Number.isFinite(ms) && ms > Date.now();
}

function isBulletinPending(b: BulletinQueueItem): boolean {
  return (
    b.status === 'pending_review' ||
    b.status === 'pending_payment' ||
    b.status === 'draft'
  );
}

function getBulletinStatusMeta(b: BulletinQueueItem): {
  label: string;
  cls: string;
} {
  if (b.status === 'removed_by_admin') {
    return {
      label: 'Removed',
      cls: 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300',
    };
  }
  if (b.status === 'pending_review') {
    return {
      label: 'Pending Review',
      cls: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
    };
  }
  if (b.status === 'pending_payment') {
    return {
      label: 'Awaiting Payment',
      cls: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
    };
  }
  if (b.status === 'draft') {
    return {
      label: 'Draft',
      cls: 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]',
    };
  }
  if (isBulletinExpired(b)) {
    return {
      label: 'Expired',
      cls: 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]',
    };
  }
  if (b.is_pinned) {
    return {
      label: 'Pinned',
      cls: 'border-violet-500/35 bg-violet-500/12 text-violet-700 dark:text-violet-300',
    };
  }
  return {
    label: 'Published',
    cls: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  };
}

function formatShortDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function AdminBulletinManager({
  onNotice,
}: AdminBulletinManagerProps) {
  const { user: authUser, role: syncedAuthRole } = useAuth();
  const { setStatus, clearStatus } = useAppStatus();
  const showToast = useToastNotice();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      showToast({ type, text });
      onNotice?.({ type, text });
    },
    [onNotice, showToast]
  );

  const [viewMode, setViewMode] = useState<'posts' | 'reports'>('posts');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [bulletins, setBulletins] = useState<BulletinQueueItem[]>([]);
  const [openReports, setOpenReports] = useState<OpenReportItem[]>([]);

  // Post filters
  const [postSearch, setPostSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<BulletinStatusFilter>('all');

  // Report filters
  const [reportSearch, setReportSearch] = useState('');
  const [reportCategoryFilter, setReportCategoryFilter] = useState<string>('all');

  // Busy & modal states
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewBulletin, setPreviewBulletin] =
    useState<BulletinQueueItem | null>(null);
  const [removeTarget, setRemoveTarget] = useState<
    | { kind: 'post'; bulletin: BulletinQueueItem }
    | { kind: 'report'; report: OpenReportItem }
    | null
  >(null);
  const [removeReason, setRemoveReason] = useState('');
  const [removeReasonTouched, setRemoveReasonTouched] = useState(false);

  const closePreview = useCallback(() => setPreviewBulletin(null), []);
  useModalLock(Boolean(previewBulletin), closePreview);

  const normalizedRole = (syncedAuthRole || '').toLowerCase();
  const isAuthorizedAdmin =
    !authUser ||
    normalizedRole === 'admin' ||
    normalizedRole === 'super_admin';

  const sendAuthorNotification = useCallback(
    async (authorId: string | null | undefined, title: string, message: string) => {
      if (!authorId || !isSupabaseConfigured()) return;
      try {
        await supabase.from('notifications').insert({
          user_id: authorId,
          title,
          message,
          is_read: false,
        });
      } catch {
        // Non-blocking notification insert
      }
    },
    []
  );

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    setStatus('fetching_listings', 'Loading community bulletins');

    try {
      if (!isSupabaseConfigured()) {
        setBulletins([]);
        setOpenReports([]);
        return;
      }

      const [bulletinsRes, reportsRes] = await Promise.all([
        supabase
          .from('bulletins')
          .select(
            'id, author_id, hub_id, locality_id, linked_listing_id, linked_product_id, category, title, excerpt, image_urls, status, is_pinned, paid_until, expires_at, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(120),
        supabase
          .from('bulletin_reports')
          .select('id, bulletin_id, reporter_id, reason, status, created_at')
          .eq('status', 'open')
          .order('created_at', { ascending: false })
          .limit(60),
      ]);

      if (bulletinsRes.error) {
        setLoadError(
          bulletinsRes.error.message || 'Could not load community bulletins.'
        );
      }

      const rawBulletins = Array.isArray(bulletinsRes.data)
        ? (bulletinsRes.data as Array<Record<string, unknown>>)
        : [];
      const rawReports = Array.isArray(reportsRes.data)
        ? (reportsRes.data as Array<Record<string, unknown>>)
        : [];

      // Collect unique IDs for clean batch enrichment
      const profileIds = new Set<string>();
      const hubIds = new Set<string>();
      const localityIds = new Set<string>();
      const listingIds = new Set<string>();
      const productIds = new Set<string>();
      const reportBulletinIds = new Set<string>();

      for (const b of rawBulletins) {
        if (typeof b.author_id === 'string' && b.author_id) profileIds.add(b.author_id);
        if (typeof b.hub_id === 'string' && b.hub_id) hubIds.add(b.hub_id);
        if (typeof b.locality_id === 'string' && b.locality_id) localityIds.add(b.locality_id);
        if (typeof b.linked_listing_id === 'string' && b.linked_listing_id) {
          listingIds.add(b.linked_listing_id);
        }
        if (typeof b.linked_product_id === 'string' && b.linked_product_id) {
          productIds.add(b.linked_product_id);
        }
      }
      for (const r of rawReports) {
        if (typeof r.reporter_id === 'string' && r.reporter_id) {
          profileIds.add(r.reporter_id);
        }
        if (typeof r.bulletin_id === 'string' && r.bulletin_id) {
          reportBulletinIds.add(r.bulletin_id);
        }
      }

      // Fetch any reported bulletins that were outside the latest 120 posts
      const loadedBulletinIds = new Set(
        rawBulletins.map((b) => String(b.id || ''))
      );
      const missingReportBulletinIds = Array.from(reportBulletinIds).filter(
        (id) => !loadedBulletinIds.has(id)
      );

      const [
        extraBulletinsRes,
        hubsRes,
        localitiesRes,
        listingsRes,
        productsRes,
      ] = await Promise.all([
        missingReportBulletinIds.length > 0
          ? supabase
              .from('bulletins')
              .select('id, author_id, title, category, status')
              .in('id', missingReportBulletinIds)
          : Promise.resolve({ data: [], error: null }),
        hubIds.size > 0
          ? supabase
              .from('service_hubs')
              .select('id, name')
              .in('id', Array.from(hubIds))
          : Promise.resolve({ data: [], error: null }),
        localityIds.size > 0
          ? supabase
              .from('hub_localities')
              .select('id, name')
              .in('id', Array.from(localityIds))
          : Promise.resolve({ data: [], error: null }),
        listingIds.size > 0
          ? supabase
              .from('listings')
              .select('id, title')
              .in('id', Array.from(listingIds))
          : Promise.resolve({ data: [], error: null }),
        productIds.size > 0
          ? supabase
              .from('marketplace_products')
              .select('id, title')
              .in('id', Array.from(productIds))
          : Promise.resolve({ data: [], error: null }),
      ]);

      const extraBulletins = Array.isArray(extraBulletinsRes.data)
        ? (extraBulletinsRes.data as Array<Record<string, unknown>>)
        : [];
      for (const eb of extraBulletins) {
        if (typeof eb.author_id === 'string' && eb.author_id) {
          profileIds.add(eb.author_id);
        }
      }

      const profilesRes =
        profileIds.size > 0
          ? await supabase
              .from('profiles')
              .select('id, full_name, email')
              .in('id', Array.from(profileIds))
          : { data: [], error: null };

      const profileMap = new Map<string, { name: string; email: string }>();
      for (const p of (profilesRes.data ?? []) as Array<Record<string, unknown>>) {
        const id = String(p.id || '');
        if (!id) continue;
        const email = String(p.email || '');
        const fullName = String(p.full_name || '').trim();
        profileMap.set(id, {
          name: fullName || (email ? email.split('@')[0] : 'Community Member'),
          email,
        });
      }

      const hubMap = new Map<string, string>();
      for (const h of (hubsRes.data ?? []) as Array<Record<string, unknown>>) {
        if (h.id && h.name) hubMap.set(String(h.id), String(h.name));
      }

      const localityMap = new Map<string, string>();
      for (const l of (localitiesRes.data ?? []) as Array<Record<string, unknown>>) {
        if (l.id && l.name) localityMap.set(String(l.id), String(l.name));
      }

      const listingMap = new Map<string, string>();
      for (const ls of (listingsRes.data ?? []) as Array<Record<string, unknown>>) {
        if (ls.id && ls.title) listingMap.set(String(ls.id), String(ls.title));
      }

      const productMap = new Map<string, string>();
      for (const pr of (productsRes.data ?? []) as Array<Record<string, unknown>>) {
        if (pr.id && pr.title) productMap.set(String(pr.id), String(pr.title));
      }

      const mappedBulletins: BulletinQueueItem[] = rawBulletins.map((b) => {
        const authorId = String(b.author_id || '');
        const prof = profileMap.get(authorId);
        const hubId = typeof b.hub_id === 'string' ? b.hub_id : null;
        const localityId = typeof b.locality_id === 'string' ? b.locality_id : null;
        const linkedListingId =
          typeof b.linked_listing_id === 'string' ? b.linked_listing_id : null;
        const linkedProductId =
          typeof b.linked_product_id === 'string' ? b.linked_product_id : null;
        const imgs = Array.isArray(b.image_urls)
          ? (b.image_urls as unknown[])
              .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
              .map((u) => resolveRemoteMediaUrl(u))
              .filter(Boolean)
          : [];

        return {
          id: String(b.id || ''),
          author_id: authorId,
          authorName: prof?.name || 'Community Member',
          authorEmail: prof?.email || '',
          hub_id: hubId,
          hubName: hubId ? hubMap.get(hubId) || null : null,
          locality_id: localityId,
          localityName: localityId ? localityMap.get(localityId) || null : null,
          linked_listing_id: linkedListingId,
          linkedListingTitle: linkedListingId
            ? listingMap.get(linkedListingId) || null
            : null,
          linked_product_id: linkedProductId,
          linkedProductTitle: linkedProductId
            ? productMap.get(linkedProductId) || null
            : null,
          category: String(b.category || 'notice'),
          title: String(b.title || 'Untitled Post'),
          excerpt: typeof b.excerpt === 'string' ? b.excerpt : null,
          image_urls: imgs,
          status: String(b.status || 'published'),
          is_pinned: Boolean(b.is_pinned),
          paid_until: typeof b.paid_until === 'string' ? b.paid_until : null,
          expires_at: typeof b.expires_at === 'string' ? b.expires_at : null,
          created_at: String(b.created_at || new Date().toISOString()),
        };
      });

      const bulletinLookup = new Map<
        string,
        {
          title: string;
          category: string;
          status: string;
          author_id: string | null;
        }
      >();
      for (const b of mappedBulletins) {
        bulletinLookup.set(b.id, {
          title: b.title,
          category: b.category,
          status: b.status,
          author_id: b.author_id || null,
        });
      }
      for (const eb of extraBulletins) {
        const id = String(eb.id || '');
        if (!id || bulletinLookup.has(id)) continue;
        bulletinLookup.set(id, {
          title: String(eb.title || 'Bulletin Post'),
          category: String(eb.category || 'notice'),
          status: String(eb.status || 'published'),
          author_id: typeof eb.author_id === 'string' ? eb.author_id : null,
        });
      }

      const mappedReports: OpenReportItem[] = rawReports.map((r) => {
        const bid = String(r.bulletin_id || '');
        const bInfo = bulletinLookup.get(bid);
        const authorProf = bInfo?.author_id
          ? profileMap.get(bInfo.author_id)
          : undefined;
        const repId = typeof r.reporter_id === 'string' ? r.reporter_id : '';
        const repProf = repId ? profileMap.get(repId) : undefined;
        return {
          id: String(r.id || ''),
          bulletin_id: bid,
          reason: String(r.reason || 'Flagged by community member'),
          status: String(r.status || 'open'),
          created_at: String(r.created_at || new Date().toISOString()),
          bulletinTitle: bInfo?.title || 'Unavailable Post',
          bulletinCategory: bInfo?.category || 'notice',
          bulletinStatus: bInfo?.status || 'published',
          bulletinAuthorId: bInfo?.author_id ?? null,
          authorName: authorProf?.name || 'Community Member',
          reporterName: repProf?.name || 'Community Member',
        };
      });

      setBulletins(mappedBulletins);
      setOpenReports(mappedReports);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Unable to load community bulletins right now.'
      );
    } finally {
      setIsLoading(false);
      clearStatus();
    }
  }, [setStatus, clearStatus]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const statusCounts = useMemo(() => {
    let pending = 0;
    let published = 0;
    let pinned = 0;
    let payPer = 0;
    let expired = 0;
    let removed = 0;
    for (const b of bulletins) {
      if (b.status === 'removed_by_admin') {
        removed += 1;
      } else if (isBulletinPending(b)) {
        pending += 1;
      } else if (isBulletinExpired(b)) {
        expired += 1;
      } else if (b.status === 'published') {
        published += 1;
      }
      if (b.is_pinned && b.status !== 'removed_by_admin') pinned += 1;
      if (isPayPerActive(b) && b.status !== 'removed_by_admin') payPer += 1;
    }
    return {
      all: bulletins.length,
      pending,
      published,
      pinned,
      pay_per: payPer,
      expired,
      removed,
    };
  }, [bulletins]);

  const filteredBulletins = useMemo(() => {
    const q = postSearch.trim().toLowerCase();
    return bulletins.filter((b) => {
      if (statusFilter === 'pending' && !isBulletinPending(b)) return false;
      if (
        statusFilter === 'published' &&
        (b.status !== 'published' || isBulletinExpired(b))
      ) {
        return false;
      }
      if (
        statusFilter === 'pinned' &&
        (!b.is_pinned || b.status === 'removed_by_admin')
      ) {
        return false;
      }
      if (
        statusFilter === 'pay_per' &&
        (!isPayPerActive(b) || b.status === 'removed_by_admin')
      ) {
        return false;
      }
      if (
        statusFilter === 'expired' &&
        (!isBulletinExpired(b) || b.status === 'removed_by_admin')
      ) {
        return false;
      }
      if (statusFilter === 'removed' && b.status !== 'removed_by_admin') {
        return false;
      }

      if (!q) return true;
      const haystack = [
        b.title,
        b.authorName,
        b.category,
        formatCategoryLabel(b.category),
        b.hubName || '',
        b.localityName || '',
        b.linkedListingTitle || '',
        b.linkedProductTitle || '',
        b.excerpt || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [bulletins, postSearch, statusFilter]);

  const reportCategories = useMemo(
    () =>
      Array.from(
        new Set(openReports.map((r) => r.bulletinCategory).filter(Boolean))
      ),
    [openReports]
  );

  const filteredReports = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    return openReports.filter((r) => {
      if (
        reportCategoryFilter !== 'all' &&
        r.bulletinCategory !== reportCategoryFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        r.bulletinTitle.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        r.authorName.toLowerCase().includes(q) ||
        r.reporterName.toLowerCase().includes(q) ||
        formatCategoryLabel(r.bulletinCategory).toLowerCase().includes(q)
      );
    });
  }, [openReports, reportSearch, reportCategoryFilter]);

  const handleApprovePublish = async (item: BulletinQueueItem) => {
    if (busyId) return;
    const ok = await confirm({
      title: `Publish "${item.title}"?`,
      description:
        'Approves this community bulletin post so visitors can see it on the Bulletin board right away.',
      impactSummary: [
        `Author: ${item.authorName}`,
        `Category: ${formatCategoryLabel(item.category)}`,
      ],
      confirmLabel: 'Approve & Publish',
      variant: 'info',
    });
    if (!ok) return;

    setBusyId(item.id);
    setStatus('saving', 'Publishing bulletin post');
    try {
      const { error } = await guardWrite(
        supabase
          .from('bulletins')
          .update({ status: 'published', updated_at: new Date().toISOString() })
          .eq('id', item.id)
          .select('id'),
        'Bulletins'
      );
      if (error) {
        throw new Error(error.message || 'Could not publish bulletin post.');
      }

      await sendAuthorNotification(
        item.author_id,
        'Bulletin Post Published',
        `Your bulletin "${item.title}" has been approved and is now live.`
      );

      setBulletins((prev) =>
        prev.map((b) => (b.id === item.id ? { ...b, status: 'published' } : b))
      );
      setPreviewBulletin((prev) =>
        prev && prev.id === item.id ? { ...prev, status: 'published' } : prev
      );
      emitBadgesRefresh('bulletin_approved');
      setStatus('success', 'Bulletin published');
      notify('success', `Published "${item.title}" and notified ${item.authorName}.`);
    } catch (err) {
      setStatus('error', 'Publish failed');
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to publish bulletin post.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePin = async (item: BulletinQueueItem) => {
    if (busyId) return;
    const nextPinned = !item.is_pinned;
    setBusyId(item.id);
    setStatus('saving', nextPinned ? 'Pinning post' : 'Unpinning post');
    try {
      const { error } = await guardWrite(
        supabase
          .from('bulletins')
          .update({
            is_pinned: nextPinned,
            updated_at: new Date().toISOString(),
          })
          .eq('id', item.id)
          .select('id'),
        'Bulletins'
      );
      if (error) {
        throw new Error(error.message || 'Could not update pin state.');
      }
      setBulletins((prev) =>
        prev.map((b) =>
          b.id === item.id ? { ...b, is_pinned: nextPinned } : b
        )
      );
      setPreviewBulletin((prev) =>
        prev && prev.id === item.id ? { ...prev, is_pinned: nextPinned } : prev
      );
      setStatus('success', nextPinned ? 'Post pinned' : 'Post unpinned');
      notify(
        'success',
        nextPinned
          ? `Pinned "${item.title}" to the top of the board.`
          : `Unpinned "${item.title}".`
      );
    } catch (err) {
      setStatus('error', 'Pin update failed');
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to update pin status.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDismissReport = async (report: OpenReportItem) => {
    if (busyId) return;
    const ok = await confirm({
      title: `Dismiss Report on "${report.bulletinTitle}"?`,
      description:
        'Closes this report and keeps the community bulletin post visible.',
      impactSummary: [
        `Post: ${report.bulletinTitle}`,
        `Reported by: ${report.reporterName}`,
        `Reason: "${report.reason}"`,
      ],
      confirmLabel: 'Dismiss Report',
      variant: 'info',
    });
    if (!ok) return;

    setBusyId(report.id);
    setStatus('saving', 'Dismissing report');
    try {
      const { error } = await guardWrite(
        supabase
          .from('bulletin_reports')
          .update({ status: 'dismissed' })
          .eq('id', report.id)
          .select('id'),
        'Bulletin reports'
      );
      if (error) {
        throw new Error(error.message || 'Could not dismiss report.');
      }
      setOpenReports((prev) => prev.filter((r) => r.id !== report.id));
      emitBadgesRefresh('bulletin_report_dismissed');
      setStatus('success', 'Report dismissed');
      notify('info', `Dismissed report for "${report.bulletinTitle}".`);
    } catch (err) {
      setStatus('error', 'Dismiss failed');
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to dismiss report.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmRemove = async () => {
    const cleanReason = removeReason.trim();
    if (!removeTarget || cleanReason.length < 4 || busyId) return;

    const bulletinId =
      removeTarget.kind === 'post'
        ? removeTarget.bulletin.id
        : removeTarget.report.bulletin_id;
    const bulletinTitle =
      removeTarget.kind === 'post'
        ? removeTarget.bulletin.title
        : removeTarget.report.bulletinTitle;
    const authorId =
      removeTarget.kind === 'post'
        ? removeTarget.bulletin.author_id
        : removeTarget.report.bulletinAuthorId;

    setBusyId(bulletinId);
    setStatus('saving', 'Removing bulletin post');

    try {
      const { error: bulletinErr } = await guardWrite(
        supabase
          .from('bulletins')
          .update({
            status: 'removed_by_admin',
            is_pinned: false,
            updated_at: new Date().toISOString(),
          })
          .eq('id', bulletinId)
          .select('id'),
        'Bulletins'
      );
      if (bulletinErr) {
        throw new Error(
          bulletinErr.message || 'Could not remove bulletin post.'
        );
      }

      // Close any open reports tied to this post
      await supabase
        .from('bulletin_reports')
        .update({ status: 'reviewed' })
        .eq('bulletin_id', bulletinId)
        .eq('status', 'open');

      // Best-effort audit entry
      await supabase
        .from('bulletin_audit_logs')
        .insert({
          bulletin_id: bulletinId,
          actor_id: authUser?.id || null,
          action: 'removed_by_admin',
          snapshot: {
            reason: cleanReason,
            report_id:
              removeTarget.kind === 'report' ? removeTarget.report.id : null,
          },
        })
        .then(() => undefined, () => undefined);

      // Notify post author in their Bell inbox
      await sendAuthorNotification(
        authorId,
        'Bulletin Post Removed',
        `Your bulletin "${bulletinTitle}" was removed by a moderator. Reason: ${cleanReason}`
      );

      setBulletins((prev) =>
        prev.map((b) =>
          b.id === bulletinId
            ? { ...b, status: 'removed_by_admin', is_pinned: false }
            : b
        )
      );
      setOpenReports((prev) => prev.filter((r) => r.bulletin_id !== bulletinId));
      setPreviewBulletin((prev) =>
        prev && prev.id === bulletinId
          ? { ...prev, status: 'removed_by_admin', is_pinned: false }
          : prev
      );
      setRemoveTarget(null);
      setRemoveReason('');
      setRemoveReasonTouched(false);
      emitBadgesRefresh('bulletin_removed');
      setStatus('success', 'Bulletin removed');
      notify(
        'success',
        `Removed "${bulletinTitle}" and notified the author.`
      );
    } catch (err) {
      setStatus('error', 'Removal failed');
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to remove bulletin post.'
      );
    } finally {
      setBusyId(null);
    }
  };

  if (!isAuthorizedAdmin) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center space-y-2">
        <ShieldAlert className="w-6 h-6 text-rose-500 mx-auto" />
        <p className="text-sm font-bold text-rose-700 dark:text-rose-300">
          Admin privileges are required to moderate Community Bulletins.
        </p>
      </div>
    );
  }

  const removeReasonError =
    removeReasonTouched && removeReason.trim().length < 4
      ? 'Enter a short reason for the author (at least 4 characters).'
      : null;

  return (
    <div
      data-testid="admin-bulletin-manager"
      className="space-y-4 min-w-0 max-w-full overflow-x-clip"
    >
      {/* Top Compact Switcher & Refresh */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
              <Newspaper className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
              <span>Community Bulletins Moderation</span>
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)] mt-0.5">
              Review community posts, pin important local updates, and resolve flagged reports.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 2-pill switcher */}
            <div className="inline-flex items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('posts')}
                data-testid="bulletins-tab-posts"
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                  viewMode === 'posts'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <Newspaper className="h-3.5 w-3.5" />
                <span>Bulletin Posts</span>
                <span className="rounded-full bg-black/10 dark:bg-white/15 px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                  {bulletins.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('reports')}
                data-testid="bulletins-tab-reports"
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                  viewMode === 'reports'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <Flag className="h-3.5 w-3.5" />
                <span>Open Reports</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    openReports.length > 0
                      ? 'bg-rose-600 text-white'
                      : 'bg-black/10 dark:bg-white/15'
                  }`}
                >
                  {openReports.length}
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void loadData()}
              disabled={isLoading}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {loadError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{loadError}</span>
          </div>
        )}

        {/* Toolbar for Posts */}
        {viewMode === 'posts' ? (
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="h-3.5 w-3.5 text-[var(--ps-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={postSearch}
                  onChange={(e) => setPostSearch(e.target.value)}
                  placeholder="Search by title, author, category, or locality…"
                  data-testid="bulletins-search-input"
                  className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>
              <span className="inline-flex h-8 items-center self-start sm:self-auto rounded-lg bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-semibold text-[var(--ps-text-muted)] tabular-nums shrink-0">
                {filteredBulletins.length === bulletins.length
                  ? `${bulletins.length} post${bulletins.length === 1 ? '' : 's'}`
                  : `${filteredBulletins.length} of ${bulletins.length} posts`}
              </span>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 max-w-full">
              {(
                [
                  { id: 'all', label: 'All', count: statusCounts.all },
                  { id: 'pending', label: 'Pending', count: statusCounts.pending },
                  { id: 'published', label: 'Published', count: statusCounts.published },
                  { id: 'pinned', label: 'Pinned', count: statusCounts.pinned },
                  { id: 'pay_per', label: 'Pay-Per Active', count: statusCounts.pay_per },
                  { id: 'expired', label: 'Expired', count: statusCounts.expired },
                  { id: 'removed', label: 'Removed', count: statusCounts.removed },
                ] as const
              ).map((pill) => {
                const active = statusFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setStatusFilter(pill.id)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <span>{pill.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold tabular-nums ${
                        active
                          ? 'bg-white/20 text-[var(--ps-accent-fg)]'
                          : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          /* Toolbar for Open Reports */
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="h-3.5 w-3.5 text-[var(--ps-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={reportSearch}
                  onChange={(e) => setReportSearch(e.target.value)}
                  placeholder="Search reports by post title, author, or reason…"
                  data-testid="bulletin-reports-search-input"
                  className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>
              <span className="inline-flex h-8 items-center self-start sm:self-auto rounded-lg bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-semibold text-[var(--ps-text-muted)] tabular-nums shrink-0">
                {filteredReports.length} open report
                {filteredReports.length === 1 ? '' : 's'}
              </span>
            </div>

            {reportCategories.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setReportCategoryFilter('all')}
                  className={`inline-flex h-8 items-center rounded-lg border px-2.5 text-xs font-semibold cursor-pointer ${
                    reportCategoryFilter === 'all'
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  All Categories
                </button>
                {reportCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setReportCategoryFilter(cat)}
                    className={`inline-flex h-8 items-center rounded-lg border px-2.5 text-xs font-semibold cursor-pointer ${
                      reportCategoryFilter === cat
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    {formatCategoryLabel(cat)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* BODY: BULLETIN POSTS QUEUE */}
      {viewMode === 'posts' ? (
        isLoading ? (
          <div
            className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3"
            aria-busy="true"
            aria-label="Loading community bulletins"
          >
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="dd-shimmer h-4 w-36 rounded-md" />
                  <div className="dd-shimmer h-5 w-16 rounded-full" />
                </div>
                <div className="dd-shimmer h-3 w-48 rounded-md" />
                <div className="flex gap-1.5">
                  <div className="dd-shimmer h-5 w-24 rounded-md" />
                  <div className="dd-shimmer h-5 w-28 rounded-md" />
                </div>
                <div className="dd-shimmer h-8 w-full rounded-xl" />
              </div>
            ))}
          </div>
        ) : filteredBulletins.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
            <Newspaper className="h-6 w-6 text-[var(--ps-text-muted)] mx-auto" />
            <p className="text-xs font-bold text-[var(--ps-text)]">
              {bulletins.length === 0
                ? 'No community bulletins posted yet'
                : 'No bulletins match your search or status filter'}
            </p>
            {(postSearch.trim() || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setPostSearch('');
                  setStatusFilter('all');
                }}
                className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredBulletins.map((item) => {
              const statusMeta = getBulletinStatusMeta(item);
              const payPerDays = isPayPerActive(item)
                ? getDaysRemaining(item.paid_until)
                : null;
              const isPending = isBulletinPending(item);
              const isRemoved = item.status === 'removed_by_admin';
              const isBusy = busyId === item.id;
              const locationLabel = [item.hubName, item.localityName]
                .filter(Boolean)
                .join(' · ');

              return (
                <article
                  key={item.id}
                  data-testid={`admin-bulletin-card-${item.id}`}
                  className="min-w-0 flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5"
                >
                  <div className="space-y-2 min-w-0">
                    {/* Row 1: Title + Status Pill */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-bold text-[var(--ps-text)] leading-snug line-clamp-2 break-words">
                          {item.title}
                        </h3>
                        <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)] truncate">
                          By <strong className="text-[var(--ps-text)]">{item.authorName}</strong>
                          {' · '}
                          {formatShortDate(item.created_at)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${statusMeta.cls}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    {/* Excerpt */}
                    {item.excerpt && (
                      <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2 break-words">
                        {item.excerpt}
                      </p>
                    )}

                    {/* Metadata Chips */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                        {formatCategoryLabel(item.category)}
                      </span>

                      {/* Billing Source Badge */}
                      {payPerDays !== null ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/12 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                          <Sparkles className="h-3 w-3 shrink-0" />
                          <span>Pay-Per Pass · {payPerDays}d left</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                          Included in Plan
                        </span>
                      )}

                      {locationLabel && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] text-[var(--ps-text-muted)] max-w-full">
                          <MapPin className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" />
                          <span className="truncate">{locationLabel}</span>
                        </span>
                      )}

                      {item.linkedListingTitle && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 max-w-full">
                          <Store className="h-3 w-3 shrink-0" />
                          <span className="truncate">{item.linkedListingTitle}</span>
                        </span>
                      )}

                      {item.linkedProductTitle && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300 max-w-full">
                          <Package className="h-3 w-3 shrink-0" />
                          <span className="truncate">{item.linkedProductTitle}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Card Footer Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-[var(--ps-border)]/70">
                    {isPending && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleApprovePublish(item)}
                        data-testid={`approve-bulletin-btn-${item.id}`}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        <span>Publish</span>
                      </button>
                    )}

                    {!isRemoved && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleTogglePin(item)}
                        data-testid={`pin-bulletin-btn-${item.id}`}
                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
                          item.is_pinned
                            ? 'border-violet-500/35 bg-violet-500/12 text-violet-700 dark:text-violet-300'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                        }`}
                      >
                        {item.is_pinned ? (
                          <>
                            <PinOff className="h-3.5 w-3.5" />
                            <span>Unpin</span>
                          </>
                        ) : (
                          <>
                            <Pin className="h-3.5 w-3.5" />
                            <span>Pin</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setPreviewBulletin(item)}
                      data-testid={`preview-bulletin-btn-${item.id}`}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Preview</span>
                    </button>

                    {!isRemoved && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setRemoveReason('');
                          setRemoveReasonTouched(false);
                          setRemoveTarget({ kind: 'post', bulletin: item });
                        }}
                        data-testid={`remove-bulletin-post-btn-${item.id}`}
                        className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : (
        /* BODY: OPEN BULLETIN REPORTS */
        <section className="space-y-3">
          {isLoading ? (
            <div className="space-y-2.5" aria-busy="true">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-2"
                >
                  <div className="dd-shimmer h-4 w-48 rounded-md" />
                  <div className="dd-shimmer h-3 w-full rounded-md" />
                </div>
              ))}
            </div>
          ) : openReports.length === 0 ? (
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
              <CheckCircle2 className="h-6 w-6 text-emerald-500 mx-auto" />
              <p className="text-xs font-bold text-[var(--ps-text)]">
                All clear — no open bulletin reports
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Community reports submitted on Bulletin posts will appear here for quick review.
              </p>
            </div>
          ) : filteredReports.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center text-xs text-[var(--ps-text-muted)] space-y-2">
              <p>No open reports match your current search or filter.</p>
              <button
                type="button"
                onClick={() => {
                  setReportSearch('');
                  setReportCategoryFilter('all');
                }}
                className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredReports.map((report) => {
                const isBusy = busyId === report.id || busyId === report.bulletin_id;
                return (
                  <div
                    key={report.id}
                    data-testid={`admin-bulletin-report-${report.id}`}
                    className="min-w-0 flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-rose-500/12 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                              {formatCategoryLabel(report.bulletinCategory)}
                            </span>
                            <span className="text-[11px] text-[var(--ps-text-muted)]">
                              by{' '}
                              <strong className="text-[var(--ps-text)]">
                                {report.authorName}
                              </strong>
                            </span>
                          </div>
                          <h4 className="text-sm font-bold text-[var(--ps-text)] leading-snug break-words">
                            {report.bulletinTitle}
                          </h4>
                        </div>
                        <span className="text-[11px] text-[var(--ps-text-muted)] whitespace-nowrap shrink-0">
                          {formatShortDate(report.created_at)}
                        </span>
                      </div>

                      <div className="rounded-xl border border-rose-500/20 bg-rose-500/6 px-3 py-2 text-xs text-[var(--ps-text)]">
                        <span className="font-semibold text-rose-700 dark:text-rose-300">
                          Reported by {report.reporterName}:{' '}
                        </span>
                        <span>{report.reason}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--ps-border)]/70">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDismissReport(report)}
                        data-testid={`dismiss-report-btn-${report.id}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                        <span>Dismiss Report</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setRemoveReason('');
                          setRemoveReasonTouched(false);
                          setRemoveTarget({ kind: 'report', report });
                        }}
                        data-testid={`remove-bulletin-btn-${report.id}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-3 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        <span>Remove Post &amp; Resolve</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Preview Bulletin Modal */}
      <AnimatePresence>
        {previewBulletin && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label={`Preview ${previewBulletin.title}`}
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-5"
            onClick={closePreview}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[88dvh] flex flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
            >
              <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold">
                      {formatCategoryLabel(previewBulletin.category)}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${getBulletinStatusMeta(previewBulletin).cls}`}
                    >
                      {getBulletinStatusMeta(previewBulletin).label}
                    </span>
                  </div>
                  <h3 className="mt-1 text-sm font-extrabold text-[var(--ps-text)] break-words">
                    {previewBulletin.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={closePreview}
                  aria-label="Close preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ps-text-muted)]">
                  <span>
                    Author:{' '}
                    <strong className="text-[var(--ps-text)]">
                      {previewBulletin.authorName}
                    </strong>
                  </span>
                  <span>Posted {formatShortDate(previewBulletin.created_at)}</span>
                  {previewBulletin.expires_at && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      Expires {formatShortDate(previewBulletin.expires_at)}
                    </span>
                  )}
                </div>

                {previewBulletin.image_urls.length > 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    {previewBulletin.image_urls.slice(0, 4).map((url, idx) => (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        key={`${url}-${idx}`}
                        src={url}
                        alt={`${previewBulletin.title} photo ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="h-36 w-full rounded-xl border border-[var(--ps-border)] object-cover bg-[var(--ps-bg)]"
                      />
                    ))}
                  </div>
                )}

                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] whitespace-pre-wrap break-words">
                  {previewBulletin.excerpt || 'No additional description provided.'}
                </div>

                {(previewBulletin.linkedListingTitle ||
                  previewBulletin.linkedProductTitle) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Link2 className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                    {previewBulletin.linkedListingTitle && (
                      <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
                        Business: {previewBulletin.linkedListingTitle}
                      </span>
                    )}
                    {previewBulletin.linkedProductTitle && (
                      <span className="rounded-lg border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 font-semibold text-violet-700 dark:text-violet-300">
                        Product: {previewBulletin.linkedProductTitle}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--ps-border)] px-4 py-2.5 bg-[var(--ps-surface)]">
                {isBulletinPending(previewBulletin) && (
                  <button
                    type="button"
                    disabled={busyId === previewBulletin.id}
                    onClick={() => void handleApprovePublish(previewBulletin)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 text-xs font-bold text-white cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Approve &amp; Publish</span>
                  </button>
                )}
                {previewBulletin.status !== 'removed_by_admin' && (
                  <button
                    type="button"
                    disabled={busyId === previewBulletin.id}
                    onClick={() => {
                      const target = previewBulletin;
                      setPreviewBulletin(null);
                      setRemoveReason('');
                      setRemoveReasonTouched(false);
                      setRemoveTarget({ kind: 'post', bulletin: target });
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-3 text-xs font-bold text-white cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove Post</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={closePreview}
                  className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Guarded Remove Modal (requires reason + confirms via ConfirmDialog) */}
      <FormModal
        isOpen={Boolean(removeTarget)}
        title={
          removeTarget?.kind === 'post'
            ? `Remove "${removeTarget.bulletin.title}"`
            : `Remove "${removeTarget?.report.bulletinTitle || 'Post'}" & Resolve Report`
        }
        subtitle="The post will be hidden from the Community Bulletin and the author will receive your reason in their notification inbox."
        cautions={[
          'Removing this post immediately hides it from visitors and closes any open reports on it.',
        ]}
        isDirty={removeReason.trim().length > 0}
        isValid={removeReason.trim().length >= 4}
        validationSummary={[
          removeReason.trim().length < 4
            ? 'Enter a short reason for removing this post (at least 4 characters).'
            : '',
        ]}
        submitLabel="Remove Post"
        confirmSubmitTitle="Confirm Post Removal?"
        confirmSubmitDescription="Hides this bulletin post from visitors, closes linked open reports, and notifies the author."
        confirmSubmitImpact={[
          `Reason sent to author: "${removeReason.trim()}"`,
        ]}
        confirmSubmitVariant="danger"
        isSubmitting={Boolean(busyId)}
        maxWidthClassName="max-w-lg"
        onSubmit={handleConfirmRemove}
        onClose={() => {
          setRemoveTarget(null);
          setRemoveReason('');
          setRemoveReasonTouched(false);
        }}
      >
        <div className="space-y-2">
          <label
            htmlFor="bulletin-remove-reason"
            className="block text-xs font-semibold text-[var(--ps-text)]"
          >
            Reason for Removal *
          </label>
          <textarea
            id="bulletin-remove-reason"
            rows={3}
            value={removeReason}
            onChange={(e) => {
              setRemoveReason(e.target.value);
              if (!removeReasonTouched) setRemoveReasonTouched(true);
            }}
            onBlur={() => setRemoveReasonTouched(true)}
            placeholder="e.g., Duplicate promotional post, off-topic content, or misleading contact information"
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
          />
          {removeReasonError && (
            <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
              {removeReasonError}
            </p>
          )}
        </div>
      </FormModal>

      {confirmDialog}
    </div>
  );
}

export default AdminBulletinManager;
