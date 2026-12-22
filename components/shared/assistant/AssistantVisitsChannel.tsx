'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  Check,
  CheckCircle2,
  Home,
  Loader2,
  MessageCircle,
  Navigation,
  Phone,
  X,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { buildContextualWhatsAppUrl, normalizeWhatsAppPhone } from '@/lib/utils/whatsapp';
import { toast } from '@/components/ui/ToastProvider';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';

interface VisitRow {
  id: string;
  request_code: string;
  listing_id: string;
  requester_id: string;
  requester_name: string;
  requester_phone: string;
  preferred_date: string;
  preferred_slot: string;
  message: string | null;
  status: string;
  owner_note: string | null;
  contact_revealed: boolean;
  proposed_visit_at?: string | null;
  proposed_note?: string | null;
  decline_reason?: string | null;
  buyer_last_read_at?: string | null;
  owner_last_read_at?: string | null;
  created_at: string;
  updated_at: string;
  listing_title: string;
  listing_locality: string | null;
  listing_owner_id: string | null;
  listing_phone: string | null;
  listing_whatsapp: string | null;
  listing_lat: number | null;
  listing_lng: number | null;
}

export interface AssistantVisitsChannelProps {
  userId: string | null;
  activeHubName: string;
  onBadgesChanged: () => void;
  onCloseAssistant: () => void;
}

function formatVisitDateTime(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '';
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: isoOrDate.includes('T') ? 'numeric' : undefined,
    minute: isoOrDate.includes('T') ? '2-digit' : undefined,
    timeZone: 'Asia/Kolkata',
  });
}

function isVisitUnread(v: VisitRow, userId: string | null): boolean {
  if (!userId) return false;
  const isOwner = v.listing_owner_id === userId;
  const isBuyer = v.requester_id === userId;
  if (isOwner && v.status === 'requested' && !v.owner_last_read_at) return true;
  if (
    isBuyer &&
    ['reschedule_proposed', 'rescheduled', 'accepted', 'declined'].includes(v.status)
  ) {
    if (!v.buyer_last_read_at) return true;
    return Date.parse(v.updated_at) > Date.parse(v.buyer_last_read_at);
  }
  return false;
}

export function AssistantVisitsChannel({
  userId,
  activeHubName,
  onBadgesChanged,
  onCloseAssistant,
}: AssistantVisitsChannelProps) {
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'all' | 'buyer' | 'owner'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Owner inline reschedule / decline panels
  const [proposingId, setProposingId] = useState<string | null>(null);
  const [proposedDate, setProposedDate] = useState('');
  const [proposedTime, setProposedTime] = useState('11:00');
  const [proposedNote, setProposedNote] = useState('');

  const [decliningId, setDecliningId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState('');

  const loadVisits = useCallback(async () => {
    if (!isSupabaseConfigured() || !userId) {
      setVisits([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('property_visit_requests')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(40);

      if (error || !Array.isArray(data)) {
        setVisits([]);
        return;
      }

      const listingIds = Array.from(
        new Set(data.map((r) => String(r.listing_id || '')).filter(Boolean))
      );
      const listingMap = new Map<
        string,
        {
          title: string;
          locality: string | null;
          owner_id: string | null;
          phone: string | null;
          whatsapp: string | null;
          lat: number | null;
          lng: number | null;
        }
      >();

      if (listingIds.length > 0) {
        const { data: listingsData } = await supabase
          .from('listings')
          .select('id, title, locality, owner_id, contact_phone, phone, coordinates')
          .in('id', listingIds);
        if (Array.isArray(listingsData)) {
          for (const l of listingsData) {
            const coords = l.coordinates as { lat?: number; lng?: number } | null;
            const resolvedPhone = l.contact_phone
              ? String(l.contact_phone)
              : l.phone
                ? String(l.phone)
                : null;
            listingMap.set(String(l.id), {
              title: String(l.title || 'Property Listing'),
              locality: l.locality ? String(l.locality) : null,
              owner_id: l.owner_id ? String(l.owner_id) : null,
              phone: resolvedPhone,
              whatsapp: resolvedPhone,
              lat: typeof coords?.lat === 'number' ? coords.lat : null,
              lng: typeof coords?.lng === 'number' ? coords.lng : null,
            });
          }
        }
      }

      const mapped: VisitRow[] = data.map((r) => {
        const meta = listingMap.get(String(r.listing_id || ''));
        return {
          id: String(r.id),
          request_code: String(r.request_code || ''),
          listing_id: String(r.listing_id || ''),
          requester_id: String(r.requester_id || ''),
          requester_name: String(r.requester_name || 'Buyer'),
          requester_phone: String(r.requester_phone || ''),
          preferred_date: String(r.preferred_date || ''),
          preferred_slot: String(r.preferred_slot || 'morning'),
          message: r.message ? String(r.message) : null,
          status: String(r.status || 'requested'),
          owner_note: r.owner_note ? String(r.owner_note) : null,
          contact_revealed: Boolean(r.contact_revealed),
          proposed_visit_at: r.proposed_visit_at ? String(r.proposed_visit_at) : null,
          proposed_note: r.proposed_note ? String(r.proposed_note) : null,
          decline_reason: r.decline_reason ? String(r.decline_reason) : null,
          buyer_last_read_at: r.buyer_last_read_at ? String(r.buyer_last_read_at) : null,
          owner_last_read_at: r.owner_last_read_at ? String(r.owner_last_read_at) : null,
          created_at: String(r.created_at || new Date().toISOString()),
          updated_at: String(r.updated_at || r.created_at || new Date().toISOString()),
          listing_title: meta?.title || 'Property Listing',
          listing_locality: meta?.locality || null,
          listing_owner_id: meta?.owner_id || null,
          listing_phone: meta?.phone || null,
          listing_whatsapp: meta?.whatsapp || null,
          listing_lat: meta?.lat ?? null,
          listing_lng: meta?.lng ?? null,
        };
      });

      setVisits(mapped);

      // Mark viewed items read optimistically when the user opens the Visits channel
      const unreadIds = mapped.filter((v) => isVisitUnread(v, userId)).map((v) => v.id);
      if (unreadIds.length > 0) {
        const nowIso = new Date().toISOString();
        setVisits((prev) =>
          prev.map((v) =>
            unreadIds.includes(v.id)
              ? {
                  ...v,
                  buyer_last_read_at:
                    v.requester_id === userId ? nowIso : v.buyer_last_read_at,
                  owner_last_read_at:
                    v.listing_owner_id === userId ? nowIso : v.owner_last_read_at,
                }
              : v
          )
        );
        void Promise.allSettled(
          unreadIds.map((id) => supabase.rpc('mark_property_visit_read', { p_visit_id: id }))
        ).then(() => {
          onBadgesChanged();
          emitBadgesRefresh('visit_read');
        });
      }
    } finally {
      setIsLoading(false);
    }
  }, [userId, onBadgesChanged]);

  useEffect(() => {
    void loadVisits();
    if (!isSupabaseConfigured() || !userId) return;

    const channel = supabase
      .channel(`assistant-visits-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'property_visit_requests' },
        () => {
          void loadVisits();
          onBadgesChanged();
          emitBadgesRefresh('visit_realtime_change');
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, loadVisits, onBadgesChanged]);

  const handleOwnerAction = async (
    visit: VisitRow,
    action: 'approve' | 'propose_time' | 'decline'
  ) => {
    setBusyId(visit.id);
    try {
      let proposedIso: string | null = null;
      let note: string | null = null;

      if (action === 'propose_time') {
        if (!proposedDate) {
          toast.error('Please pick an alternate date.');
          setBusyId(null);
          return;
        }
        proposedIso = new Date(`${proposedDate}T${proposedTime || '11:00'}:00+05:30`).toISOString();
        note = proposedNote.trim() || null;
      } else if (action === 'decline') {
        note = declineReason.trim() || 'Not available for a site visit at this time.';
      }

      const { error } = await supabase.rpc('owner_respond_property_visit', {
        p_visit_id: visit.id,
        p_action: action,
        p_proposed_visit_at: proposedIso,
        p_note: note,
      });

      if (error) {
        // Fallback for pre-migration direct update by owner
        const nextStatus =
          action === 'approve'
            ? 'accepted'
            : action === 'propose_time'
              ? 'rescheduled'
              : 'declined';
        const fb = await supabase
          .from('property_visit_requests')
          .update({
            status: nextStatus,
            contact_revealed: action === 'approve' ? true : visit.contact_revealed,
            owner_note: note || visit.owner_note,
          })
          .eq('id', visit.id);
        if (fb.error) throw new Error(fb.error.message);
      }

      toast.success(
        action === 'approve'
          ? 'Visit approved — your contact phone is now unlocked for the buyer.'
          : action === 'propose_time'
            ? 'Alternate time proposed to the buyer.'
            : 'Site visit request declined.'
      );
      setProposingId(null);
      setProposedNote('');
      setDecliningId(null);
      setDeclineReason('');
      await loadVisits();
      onBadgesChanged();
      emitBadgesRefresh('visit_owner_updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update site visit.');
    } finally {
      setBusyId(null);
    }
  };

  const handleBuyerAction = async (
    visit: VisitRow,
    action: 'accept_proposed' | 'decline_proposed'
  ) => {
    setBusyId(visit.id);
    try {
      const { error } = await supabase.rpc('buyer_respond_property_visit', {
        p_visit_id: visit.id,
        p_action: action,
      });
      if (error) throw new Error(error.message);
      toast.success(
        action === 'accept_proposed'
          ? 'New time accepted — owner contact unlocked!'
          : 'Proposed time declined.'
      );
      await loadVisits();
      onBadgesChanged();
      emitBadgesRefresh('visit_buyer_updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to respond to visit.');
    } finally {
      setBusyId(null);
    }
  };

  const hasBuyerVisits = visits.some((v) => v.requester_id === userId);
  const hasOwnerVisits = visits.some((v) => v.listing_owner_id === userId);

  const visibleVisits = visits.filter((v) => {
    if (viewMode === 'buyer') return v.requester_id === userId;
    if (viewMode === 'owner') return v.listing_owner_id === userId;
    return true;
  });

  return (
    <div
      data-testid="assistant-visits-channel"
      className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3.5 space-y-3 bg-[var(--ps-bg)]/60"
      style={{ overscrollBehavior: 'contain' }}
      onWheel={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      {hasBuyerVisits && hasOwnerVisits && (
        <div className="flex items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1 text-[11px]">
          {(
            [
              { id: 'all', label: `All (${visits.length})` },
              { id: 'buyer', label: 'My Requests' },
              { id: 'owner', label: 'Incoming' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewMode(tab.id)}
              className={`min-h-[36px] flex-1 rounded-lg font-bold transition-colors cursor-pointer ${
                viewMode === tab.id
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {!userId ? (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 text-center space-y-2.5">
          <Home className="mx-auto h-6 w-6 text-[var(--ps-accent)]" />
          <p className="text-xs font-bold text-[var(--ps-text)]">
            Sign in to track Property Site Visits
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            See approval status, unlocked owner phones, and rescheduled visit times.
          </p>
          <Link
            href="/login"
            onClick={onCloseAssistant}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)]"
          >
            Sign In
          </Link>
        </div>
      ) : isLoading ? (
        <div className="space-y-2.5">
          <div className="h-24 rounded-2xl dd-shimmer" />
          <div className="h-24 rounded-2xl dd-shimmer" />
        </div>
      ) : visibleVisits.length === 0 ? (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 text-center space-y-2">
          <Home className="mx-auto h-6 w-6 text-[var(--ps-text-muted)]" />
          <p className="text-xs font-bold text-[var(--ps-text)]">No site visit requests yet</p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Request a site visit on any Real Estate listing to coordinate dates and unlock direct phone access.
          </p>
          <Link
            href="/explore?category=real_estate"
            onClick={onCloseAssistant}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
          >
            Browse Properties
          </Link>
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleVisits.map((visit) => {
            const isOwnerSide =
              visit.listing_owner_id === userId && visit.requester_id !== userId;
            const isApproved = visit.status === 'accepted';
            const isProposed =
              visit.status === 'reschedule_proposed' || visit.status === 'rescheduled';
            const isPending = visit.status === 'requested';
            const isDeclined = visit.status === 'declined';

            const unlockedPhone = (visit.listing_whatsapp || visit.listing_phone || '').trim();
            const waUrl =
              unlockedPhone && normalizeWhatsAppPhone(unlockedPhone)
                ? buildContextualWhatsAppUrl(unlockedPhone, {
                    type: 'listing_enquiry',
                    listingTitle: visit.listing_title,
                    locality: visit.listing_locality,
                    hub: activeHubName,
                    itemType: 'property',
                    customNote: `Regarding my approved site visit (${visit.request_code || visit.preferred_date}).`,
                  })
                : null;
            const directionsUrl =
              visit.listing_lat !== null && visit.listing_lng !== null
                ? `/explore?routeTo=${Number(visit.listing_lat).toFixed(6)},${Number(visit.listing_lng).toFixed(6)}&routeName=${encodeURIComponent(visit.listing_title || 'Site Visit')}&listing=${encodeURIComponent(visit.listing_id)}`
                : null;

            return (
              <article
                key={visit.id}
                data-testid={`assistant-visit-card-${visit.id}`}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2.5 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      href={`/listing/${encodeURIComponent(visit.listing_id)}`}
                      onClick={onCloseAssistant}
                      className="text-xs font-bold text-[var(--ps-text)] hover:text-[var(--ps-accent)] line-clamp-1"
                    >
                      {visit.listing_title}
                    </Link>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      {isOwnerSide
                        ? `Buyer: ${visit.requester_name} · ${visit.preferred_date} (${visit.preferred_slot})`
                        : `${visit.preferred_date} · ${visit.preferred_slot}${visit.listing_locality ? ` · ${visit.listing_locality}` : ''}`}
                    </p>
                  </div>

                  <span
                    className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-extrabold ${
                      isApproved
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : isProposed
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : isDeclined
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {isApproved
                      ? 'Approved — Phone Unlocked'
                      : isProposed
                        ? 'New Time Proposed'
                        : isPending
                          ? 'Pending'
                          : visit.status.replace('_', ' ')}
                  </span>
                </div>

                {visit.message && (
                  <p className="rounded-xl bg-[var(--ps-bg)] px-2.5 py-1.5 text-[11px] text-[var(--ps-text-muted)]">
                    &ldquo;{visit.message}&rdquo;
                  </p>
                )}

                {/* BUYER VIEW: Approved / Revealed -> 1-tap Call Owner / WhatsApp / Directions */}
                {!isOwnerSide && (isApproved || visit.contact_revealed) && (
                  <div className="space-y-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Owner contact unlocked{unlockedPhone ? `: ${unlockedPhone}` : ''}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {unlockedPhone && (
                        <a
                          href={`tel:${unlockedPhone.replace(/[^+\d]/g, '')}`}
                          data-testid={`call-owner-btn-${visit.id}`}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl bg-[var(--ps-surface)] border border-[var(--ps-border)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
                        >
                          <Phone className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>Call Owner</span>
                        </a>
                      )}
                      {waUrl && (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-600 px-2.5 text-[11px] font-bold text-white"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>WhatsApp</span>
                        </a>
                      )}
                      {directionsUrl && (
                        <a
                          href={directionsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl bg-[var(--ps-surface)] border border-[var(--ps-border)] px-2.5 text-[11px] font-bold text-[var(--ps-text)]"
                        >
                          <Navigation className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>Directions</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {/* BUYER VIEW: New Time Proposed -> Accept New Time / Decline */}
                {!isOwnerSide && isProposed && (
                  <div className="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/8 p-2.5">
                    <div className="flex items-start gap-1.5 text-[11px] text-sky-900 dark:text-sky-200">
                      <CalendarClock className="h-4 w-4 shrink-0 mt-0.5 text-sky-600" />
                      <div>
                        <div className="font-bold">
                          Proposed: {formatVisitDateTime(visit.proposed_visit_at) || 'Alternate slot'}
                        </div>
                        {(visit.proposed_note || visit.owner_note) && (
                          <div className="text-[11px] opacity-90">
                            {visit.proposed_note || visit.owner_note}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === visit.id}
                        onClick={() => void handleBuyerAction(visit, 'accept_proposed')}
                        data-testid={`visit-buyer-accept-${visit.id}`}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-600 px-3 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                      >
                        {busyId === visit.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        <span>Accept New Time</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === visit.id}
                        onClick={() => void handleBuyerAction(visit, 'decline_proposed')}
                        data-testid={`visit-buyer-decline-${visit.id}`}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-[11px] font-bold text-rose-700 dark:text-rose-300 cursor-pointer disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Decline</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* BUYER VIEW: Declined reason */}
                {!isOwnerSide && isDeclined && (visit.decline_reason || visit.owner_note) && (
                  <p className="rounded-xl border border-rose-500/25 bg-rose-500/8 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
                    Owner note: {visit.decline_reason || visit.owner_note}
                  </p>
                )}

                {/* OWNER VIEW: Incoming visit actions */}
                {isOwnerSide && (isPending || isProposed) && (
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === visit.id}
                        onClick={() => void handleOwnerAction(visit, 'approve')}
                        data-testid={`visit-owner-approve-${visit.id}`}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-600 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>Approve (unlocks phone)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDecliningId(null);
                          setProposingId((prev) => (prev === visit.id ? null : visit.id));
                          setProposedDate(visit.preferred_date || '');
                        }}
                        data-testid={`visit-owner-propose-btn-${visit.id}`}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/10 px-2.5 text-[11px] font-bold text-sky-700 dark:text-sky-300 cursor-pointer whitespace-nowrap"
                      >
                        <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                        <span>Suggest Another Time</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProposingId(null);
                          setDecliningId((prev) => (prev === visit.id ? null : visit.id));
                        }}
                        data-testid={`visit-owner-decline-btn-${visit.id}`}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/10 px-2.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 cursor-pointer whitespace-nowrap"
                      >
                        <X className="h-3.5 w-3.5 shrink-0" />
                        <span>Decline</span>
                      </button>
                    </div>

                    {proposingId === visit.id && (
                      <div className="rounded-xl border border-sky-500/30 bg-[var(--ps-bg)] p-2.5 space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <CustomDateTimeInput
                            mode="date"
                            value={proposedDate}
                            onChange={(val) => setProposedDate(val)}
                            label="Alternate Date"
                            placeholder="Select alternate date"
                            hideLabel
                            clearable={false}
                            testId={`proposed-date-${visit.id}`}
                          />
                          <CustomSelectModal
                            value={proposedTime}
                            onChange={(val) => setProposedTime(val)}
                            label="Alternate Time"
                            hideLabel
                            placeholder="Select time"
                            options={[
                              { value: '09:00', label: '09:00 AM' },
                              { value: '10:00', label: '10:00 AM' },
                              { value: '11:00', label: '11:00 AM' },
                              { value: '12:00', label: '12:00 PM' },
                              { value: '14:00', label: '02:00 PM' },
                              { value: '15:00', label: '03:00 PM' },
                              { value: '16:00', label: '04:00 PM' },
                              { value: '17:00', label: '05:00 PM' },
                              { value: '18:00', label: '06:00 PM' },
                            ]}
                          />
                        </div>
                        <input
                          type="text"
                          value={proposedNote}
                          onChange={(e) => setProposedNote(e.target.value)}
                          placeholder="Short note (e.g., Caretaker available at 4 PM)"
                          maxLength={240}
                          className="w-full min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                        />
                        <button
                          type="button"
                          disabled={busyId === visit.id || !proposedDate}
                          onClick={() => void handleOwnerAction(visit, 'propose_time')}
                          className="w-full min-h-[44px] rounded-xl bg-sky-600 text-xs font-bold text-white hover:bg-sky-700 cursor-pointer disabled:opacity-50"
                        >
                          Send Alternate Time Proposal
                        </button>
                      </div>
                    )}

                    {decliningId === visit.id && (
                      <div className="rounded-xl border border-rose-500/30 bg-[var(--ps-bg)] p-2.5 space-y-2">
                        <input
                          type="text"
                          value={declineReason}
                          onChange={(e) => setDeclineReason(e.target.value)}
                          placeholder="Short reason (e.g., Property under deal / unavailable)"
                          maxLength={240}
                          className="w-full min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                        />
                        <button
                          type="button"
                          disabled={busyId === visit.id}
                          onClick={() => void handleOwnerAction(visit, 'decline')}
                          className="w-full min-h-[44px] rounded-xl bg-rose-600 text-xs font-bold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                        >
                          Confirm Decline
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default AssistantVisitsChannel;
