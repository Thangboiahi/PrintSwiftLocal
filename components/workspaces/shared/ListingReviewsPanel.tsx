'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Eye,
  MapPin,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ConsoleLivePreviewModal } from '@/components/workspaces/shared/ConsoleLivePreviewModal';
import {
  InspectPinModal,
  type InspectPinTarget,
} from '@/components/workspaces/shared/InspectPinModal';
import { useAuth } from '@/lib/auth';
import { formatDbEnumLabel } from '@/lib/formatters/enum-labels';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import type { Listing, ListingCategory, ListingStatus } from '@/lib/types';

interface ReviewQueueItem {
  id: string;
  title: string;
  hub_id: string | null;
  owner_id: string | null;
  owner_name: string | null;
  listing_vertical: string;
  category?: string | null;
  subcategory: string;
  locality: string;
  address?: string | null;
  short_description?: string | null;
  description?: string | null;
  contact_phone?: string | null;
  whatsapp?: string | null;
  opening_hours?: string | null;
  status: string;
  lifecycle_status?: string | null;
  is_verified: boolean;
  logo_url: string | null;
  cover_image: string | null;
  gallery_images?: string[] | null;
  lat?: number | null;
  lng?: number | null;
  coordinates?: { lat?: number; lng?: number } | null;
  boundary_geojson?: unknown;
  vertical_summary?: Record<string, unknown> | null;
  change_request_note: string | null;
  updated_at: string | null;
}

function isListingPubliclyActive(item: ReviewQueueItem): boolean {
  const lifecycle = (item.lifecycle_status || '').toLowerCase();
  const status = (item.status || '').toLowerCase();
  if (lifecycle) {
    return lifecycle === 'active' && status === 'published';
  }
  return status === 'published';
}

function extractItemCoordinates(
  item: ReviewQueueItem
): { lat: number; lng: number } | null {
  const lat =
    typeof item.lat === 'number'
      ? item.lat
      : typeof item.coordinates?.lat === 'number'
        ? item.coordinates.lat
        : NaN;
  const lng =
    typeof item.lng === 'number'
      ? item.lng
      : typeof item.coordinates?.lng === 'number'
        ? item.coordinates.lng
        : NaN;
  if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
    return { lat, lng };
  }
  return null;
}

function toPreviewListing(item: ReviewQueueItem): Listing {
  const coords = extractItemCoordinates(item) || { lat: 24.3335, lng: 93.6797 };
  const cover = resolveRemoteMediaUrl(item.cover_image || item.logo_url || '');
  const logo = resolveRemoteMediaUrl(item.logo_url || '');
  const gallery = Array.isArray(item.gallery_images)
    ? item.gallery_images
        .map((url) => resolveRemoteMediaUrl(url))
        .filter(Boolean)
    : [];
  const nowIso = item.updated_at || new Date().toISOString();
  return {
    id: item.id,
    hub_id: item.hub_id ?? null,
    title: item.title,
    category: (item.category || 'print_services') as ListingCategory,
    subcategory: item.subcategory || 'General',
    shortDescription: item.short_description || item.description || '',
    description: item.description || item.short_description || '',
    locality: item.locality || 'Churachandpur',
    address: item.address || item.locality || 'Churachandpur',
    coordinates: coords,
    assignedStaffIds: [],
    contactPhone: item.contact_phone || '',
    contactEmail: '',
    whatsapp: item.whatsapp || undefined,
    opening_hours: item.opening_hours || undefined,
    rating: 0,
    reviewCount: 0,
    viewsCount: 0,
    mapImpressionsCount: 0,
    detailVisitsCount: 0,
    followsCount: 0,
    enquiriesCount: 0,
    directionClicksCount: 0,
    verificationStatus: item.is_verified ? 'verified_demo' : 'pending_review',
    is_verified: item.is_verified,
    status: (item.status || 'pending_verification') as ListingStatus,
    lifecycle_status: item.lifecycle_status ?? null,
    listing_vertical: (item.listing_vertical || 'general') as Listing['listing_vertical'],
    vertical_summary: item.vertical_summary ?? undefined,
    boundary_geojson:
      item.boundary_geojson ??
      item.vertical_summary?.boundary_geojson ??
      undefined,
    ownerId: item.owner_id || '',
    ownerName: item.owner_name || 'Partner',
    logo_url: logo || undefined,
    coverImage: cover || '',
    galleryImages: gallery,
    changeRequestNote: item.change_request_note || undefined,
    updatedAt: nowIso,
    createdAt: nowIso,
    versionHistory: [],
  };
}

export interface ListingReviewsPanelProps {
  hubId?: string | null;
  onReviewCompleted?: () => void;
}

export function ListingReviewsPanel({
  hubId,
  onReviewCompleted,
}: ListingReviewsPanelProps) {
  const { session } = useAuth();
  const { setStatus } = useAppStatus();

  const [items, setItems] = useState<ReviewQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'queue' | 'all_unverified'>(
    'queue'
  );
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const setNotice = useToastNotice();
  const [pendingConfirm, setPendingConfirm] = useState<{
    item: ReviewQueueItem;
    action: 'approve' | 'request_changes' | 'reject';
  } | null>(null);
  const [noteErrorId, setNoteErrorId] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [previewListing, setPreviewListing] = useState<Listing | null>(null);
  const [inspectPinTarget, setInspectPinTarget] =
    useState<InspectPinTarget | null>(null);

  const requestModerationAction = (
    item: ReviewQueueItem,
    action: 'approve' | 'request_changes' | 'reject'
  ) => {
    const trimmedNote = (notesById[item.id] || '').trim();
    if ((action === 'reject' || action === 'request_changes') && !trimmedNote) {
      setNoteErrorId(item.id);
      setNotice({
        type: 'err',
        text:
          action === 'reject'
            ? `Enter a rejection reason for "${item.title}" before rejecting.`
            : `Enter a change-request note for "${item.title}" before requesting changes.`,
      });
      return;
    }
    setNoteErrorId(null);
    setNotice(null);
    setPendingConfirm({ item, action });
  };

  const loadQueue = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      let query = supabase
        .from('listings')
        .select(
          'id, title, hub_id, owner_id, owner_name, listing_vertical, category, subcategory, locality, address, short_description, description, contact_phone, whatsapp, opening_hours, status, lifecycle_status, is_verified, logo_url, cover_image, gallery_images, lat, lng, coordinates, vertical_summary, change_request_note, updated_at'
        )
        .order('updated_at', { ascending: false })
        .limit(60);

      if (hubId) {
        query = query.eq('hub_id', hubId);
      }
      if (statusFilter === 'queue') {
        query = query.in('status', [
          'pending_verification',
          'pending',
          'submitted',
          'changes_requested',
        ]);
      } else {
        query = query.eq('is_verified', false);
      }

      const { data, error } = await query;
      if (error) throw new Error(error.message);
      setItems((data || []) as ReviewQueueItem[]);
    } catch (err) {
      setNotice({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to load listing verification queue.',
      });
    } finally {
      setLoading(false);
    }
  }, [hubId, statusFilter, setNotice]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void loadQueue();
      }
    });
    return () => {
      active = false;
    };
  }, [loadQueue]);

  const executeReviewConfirmed = async () => {
    if (!pendingConfirm || isProcessing) return;
    setIsProcessing(true);
    setStatus('saving');
    setNotice(null);

    try {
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
          listingId: pendingConfirm.item.id,
          action: pendingConfirm.action,
          reviewerNotes: notesById[pendingConfirm.item.id] || '',
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        deletedFilesCount?: number;
      } | null;

      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'Listing moderation failed.');
      }

      setStatus('success');
      setNotice({
        type: 'ok',
        text:
          pendingConfirm.action === 'approve'
            ? `Approved "${pendingConfirm.item.title}" and promoted uploaded media to permanent storage.`
            : pendingConfirm.action === 'reject'
            ? `Rejected "${pendingConfirm.item.title}". ${
                json.deletedFilesCount || 0
              } unapproved media file(s) hard-deleted and owner notified.`
            : `Requested changes for "${pendingConfirm.item.title}" and notified owner.`,
      });
      setPendingConfirm(null);
      await loadQueue();
      onReviewCompleted?.();
    } catch (err) {
      setStatus('error');
      setNotice({
        type: 'err',
        text:
          err instanceof Error ? err.message : 'Failed to process review.',
      });
      setPendingConfirm(null);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h3 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--ps-accent)]" />
            Listing Verification &amp; Media Approval Queue
          </h3>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Approving promotes pending 14-day media into permanent storage.
            Rejecting hard-deletes unapproved Storage objects and notifies the
            owner.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setStatusFilter('queue')}
            className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              statusFilter === 'queue'
                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                : 'bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[var(--ps-text-muted)]'
            }`}
          >
            Pending Review
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('all_unverified')}
            className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              statusFilter === 'all_unverified'
                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                : 'bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[var(--ps-text-muted)]'
            }`}
          >
            All Unverified
          </button>
          <button
            type="button"
            onClick={() => void loadQueue()}
            disabled={loading}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--ps-bg)] border border-[var(--ps-border)] text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            Refresh
          </button>
        </div>
      </div>


      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading listing verification queue">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
            >
              <div className="flex items-start gap-3">
                <div className="dd-shimmer h-12 w-12 rounded-xl shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="dd-shimmer h-4 w-48 rounded-md" />
                  <div className="dd-shimmer h-3 w-64 rounded-md" />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="dd-shimmer h-11 flex-1 min-w-[200px] rounded-xl" />
                <div className="dd-shimmer h-11 w-24 rounded-xl" />
                <div className="dd-shimmer h-11 w-32 rounded-xl" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
          No listings awaiting verification right now.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const thumb = resolveRemoteMediaUrl(
              item.logo_url || item.cover_image || ''
            );
            return (
              <div
                key={item.id}
                className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] overflow-hidden shrink-0 flex items-center justify-center">
                      {thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumb}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <MapPin className="w-5 h-5 text-[var(--ps-text-muted)]" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[var(--ps-text)] truncate">
                          {item.title}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]">
                          {formatDbEnumLabel(item.listing_vertical, 'General')}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-300">
                          {formatDbEnumLabel(item.status, 'Pending')}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                        {item.subcategory} • {item.locality} • Owner:{' '}
                        {item.owner_name || 'Partner'}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {isListingPubliclyActive(item) ? (
                          <a
                            href={`/explore?listing=${encodeURIComponent(item.id)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-accent)] hover:border-[var(--ps-accent)] transition-colors"
                          >
                            <span>Inspect on Explore</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewListing(toPreviewListing(item))
                              }
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Preview Draft</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setInspectPinTarget({
                                  id: item.id,
                                  title: item.title,
                                  locality: item.locality,
                                  address: item.address,
                                  coordinates: extractItemCoordinates(item),
                                  boundaryGeoJson:
                                    item.boundary_geojson ??
                                    item.vertical_summary?.boundary_geojson,
                                  listingVertical: item.listing_vertical,
                                  status: item.status,
                                  lifecycleStatus: item.lifecycle_status,
                                })
                              }
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                              <span>Inspect Pin</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    value={notesById[item.id] || ''}
                    onChange={(e) => {
                      if (noteErrorId === item.id) setNoteErrorId(null);
                      setNotesById((prev) => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }));
                    }}
                    placeholder="Reviewer note (required for Request Changes / Reject)..."
                    className={`min-h-[44px] flex-1 px-3 py-2 rounded-xl bg-[var(--ps-bg)] border text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)] ${
                      noteErrorId === item.id
                        ? 'border-rose-500 ring-1 ring-rose-500/40'
                        : 'border-[var(--ps-border)]'
                    }`}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => requestModerationAction(item, 'approve')}
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        requestModerationAction(item, 'request_changes')
                      }
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-bold cursor-pointer"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Request Changes
                    </button>
                    <button
                      type="button"
                      onClick={() => requestModerationAction(item, 'reject')}
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject &amp; Purge Media
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(pendingConfirm)}
        variant={
          pendingConfirm?.action === 'reject'
            ? 'danger'
            : pendingConfirm?.action === 'request_changes'
              ? 'warning'
              : 'info'
        }
        title={
          pendingConfirm?.action === 'approve'
            ? `Approve "${pendingConfirm.item.title}"?`
            : pendingConfirm?.action === 'reject'
            ? `Reject "${pendingConfirm?.item.title}" & Purge Pending Media?`
            : `Request Changes for "${pendingConfirm?.item.title}"?`
        }
        description={
          pendingConfirm?.action === 'approve'
            ? 'Sets listing verified & published and promotes its temporary 14-day media uploads into permanent storage.'
            : pendingConfirm?.action === 'reject'
            ? 'Hard-deletes unapproved uploaded files from Supabase Storage & media_assets, scrubs URLs, and notifies the owner.'
            : 'Sends your feedback note to the listing owner so they can update and resubmit.'
        }
        caution={
          pendingConfirm?.action === 'reject'
            ? 'Pending media files will be permanently deleted from Storage.'
            : undefined
        }
        impactSummary={
          pendingConfirm
            ? [
                `Listing: ${pendingConfirm.item.title}`,
                `Vertical: ${(pendingConfirm.item.listing_vertical || 'general').replace(/_/g, ' ')} · ${pendingConfirm.item.locality}`,
                ...(notesById[pendingConfirm.item.id]?.trim()
                  ? [`Reviewer note: "${notesById[pendingConfirm.item.id].trim()}"`]
                  : []),
              ]
            : undefined
        }
        confirmLabel={
          pendingConfirm?.action === 'approve'
            ? 'Confirm Approval'
            : pendingConfirm?.action === 'reject'
            ? 'Confirm Reject & Delete Media'
            : 'Send Request'
        }
        loading={isProcessing}
        onConfirm={() => void executeReviewConfirmed()}
        onCancel={() => {
          if (!isProcessing) setPendingConfirm(null);
        }}
      />

      <ConsoleLivePreviewModal
        target={
          previewListing
            ? {
                kind: 'listing',
                listing: previewListing,
                isDraft: true,
                subtitle: previewListing.title,
              }
            : null
        }
        onClose={() => setPreviewListing(null)}
      />

      <InspectPinModal
        target={inspectPinTarget}
        onClose={() => setInspectPinTarget(null)}
      />
    </div>
  );
}
