'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Loader2,
  MessageCircle,
  MessageSquare,
  Send,
  X,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import type { AssistantItemContext } from '@/lib/assistant/assistant-bus';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { buildContextualWhatsAppUrl, normalizeWhatsAppPhone } from '@/lib/utils/whatsapp';
import { toast } from '@/components/ui/ToastProvider';

interface ReplyThreadEntry {
  id: string;
  sender_role: 'customer' | 'owner';
  sender_id?: string | null;
  sender_name: string;
  message: string;
  created_at: string;
}

interface EnquiryRow {
  id: string;
  listing_id: string;
  listing_title: string | null;
  sender_id: string | null;
  owner_id: string | null;
  sender_name: string;
  sender_phone: string | null;
  sender_email: string | null;
  message: string;
  owner_reply: string | null;
  replied_at: string | null;
  status: string;
  created_at: string;
  reply_thread?: ReplyThreadEntry[] | null;
  item_context?: Partial<AssistantItemContext> | null;
  customer_last_read_at?: string | null;
  owner_last_read_at?: string | null;
  resolved_at?: string | null;
  listing_phone?: string | null;
  listing_whatsapp?: string | null;
  listing_locality?: string | null;
}

export interface AssistantEnquiriesChannelProps {
  userId: string | null;
  userDisplayName: string;
  userPhone?: string | null;
  userEmail?: string | null;
  activeHubName: string;
  attachedContext: AssistantItemContext | null;
  onClearAttachedContext: () => void;
  focusEnquiryId?: string | null;
  onBadgesChanged: () => void;
  onCloseAssistant: () => void;
}

function normalizeThread(row: EnquiryRow): ReplyThreadEntry[] {
  if (Array.isArray(row.reply_thread) && row.reply_thread.length > 0) {
    return row.reply_thread;
  }
  const entries: ReplyThreadEntry[] = [
    {
      id: `${row.id}-init`,
      sender_role: 'customer',
      sender_id: row.sender_id,
      sender_name: row.sender_name || 'Customer',
      message: row.message,
      created_at: row.created_at,
    },
  ];
  if (row.owner_reply?.trim()) {
    entries.push({
      id: `${row.id}-owner`,
      sender_role: 'owner',
      sender_id: row.owner_id,
      sender_name: row.listing_title || 'Business',
      message: row.owner_reply.trim(),
      created_at: row.replied_at || row.created_at,
    });
  }
  return entries;
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

function isRowUnreadForUser(row: EnquiryRow, userId: string | null): boolean {
  if (!userId) return false;
  const st = String(row.status || 'new').toLowerCase();
  if (st === 'resolved' || st === 'archived') return false;
  const isOwner = row.owner_id === userId;
  const isSender = row.sender_id === userId;
  if (isOwner && (st === 'new' || st === 'open') && !row.owner_last_read_at) {
    return true;
  }
  if (isSender && row.replied_at) {
    if (!row.customer_last_read_at) return true;
    return Date.parse(row.replied_at) > Date.parse(row.customer_last_read_at);
  }
  return false;
}

export function AssistantEnquiriesChannel({
  userId,
  userDisplayName,
  userPhone,
  userEmail,
  activeHubName,
  attachedContext,
  onClearAttachedContext,
  focusEnquiryId,
  onBadgesChanged,
  onCloseAssistant,
}: AssistantEnquiriesChannelProps) {
  const [rows, setRows] = useState<EnquiryRow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [expandedId, setExpandedId] = useState<string | null>(focusEnquiryId || null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Pre-attached composer state
  const [newName, setNewName] = useState(userDisplayName || '');
  const [newContact, setNewContact] = useState(userPhone || userEmail || '');
  const [newMessage, setNewMessage] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  useEffect(() => {
    if (userDisplayName && !newName) setNewName(userDisplayName);
  }, [userDisplayName, newName]);

  useEffect(() => {
    if ((userPhone || userEmail) && !newContact) {
      setNewContact(userPhone || userEmail || '');
    }
  }, [userPhone, userEmail, newContact]);

  useEffect(() => {
    if (focusEnquiryId) {
      setExpandedId(focusEnquiryId);
    }
  }, [focusEnquiryId]);

  const loadEnquiries = useCallback(async () => {
    if (!isSupabaseConfigured() || !userId) {
      setRows([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('enquiries')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(40);

      if (error || !Array.isArray(data)) {
        setRows([]);
        return;
      }

      const listingIds = Array.from(
        new Set(data.map((r) => String(r.listing_id || '')).filter(Boolean))
      );

      const listingMeta = new Map<
        string,
        { title?: string; locality?: string; phone?: string; whatsapp?: string; owner_id?: string }
      >();

      if (listingIds.length > 0) {
        const { data: listingsData } = await supabase
          .from('listings')
          .select('id, title, locality, contact_phone, phone, owner_id')
          .in('id', listingIds);
        if (Array.isArray(listingsData)) {
          for (const l of listingsData) {
            const resolvedPhone = l.contact_phone
              ? String(l.contact_phone)
              : l.phone
                ? String(l.phone)
                : undefined;
            listingMeta.set(String(l.id), {
              title: l.title ? String(l.title) : undefined,
              locality: l.locality ? String(l.locality) : undefined,
              phone: resolvedPhone,
              whatsapp: resolvedPhone,
              owner_id: l.owner_id ? String(l.owner_id) : undefined,
            });
          }
        }
      }

      const mapped: EnquiryRow[] = data.map((r) => {
        const meta = listingMeta.get(String(r.listing_id || ''));
        return {
          id: String(r.id),
          listing_id: String(r.listing_id || ''),
          listing_title: String(r.listing_title || meta?.title || 'Local Listing'),
          sender_id: r.sender_id ? String(r.sender_id) : null,
          owner_id: r.owner_id ? String(r.owner_id) : meta?.owner_id || null,
          sender_name: String(r.sender_name || 'Visitor'),
          sender_phone: r.sender_phone ? String(r.sender_phone) : null,
          sender_email: r.sender_email ? String(r.sender_email) : null,
          message: String(r.message || ''),
          owner_reply: r.owner_reply ? String(r.owner_reply) : null,
          replied_at: r.replied_at ? String(r.replied_at) : null,
          status: String(r.status || 'new'),
          created_at: String(r.created_at || new Date().toISOString()),
          reply_thread: Array.isArray(r.reply_thread)
            ? (r.reply_thread as ReplyThreadEntry[])
            : null,
          item_context:
            r.item_context && typeof r.item_context === 'object'
              ? (r.item_context as Partial<AssistantItemContext>)
              : null,
          customer_last_read_at: r.customer_last_read_at
            ? String(r.customer_last_read_at)
            : null,
          owner_last_read_at: r.owner_last_read_at ? String(r.owner_last_read_at) : null,
          resolved_at: r.resolved_at ? String(r.resolved_at) : null,
          listing_phone: meta?.phone || null,
          listing_whatsapp: meta?.whatsapp || null,
          listing_locality: meta?.locality || null,
        };
      });

      setRows(mapped);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadEnquiries();
  }, [loadEnquiries]);

  const handleExpandRow = useCallback(
    async (row: EnquiryRow) => {
      const next = expandedId === row.id ? null : row.id;
      setExpandedId(next);
      if (next && isRowUnreadForUser(row, userId)) {
        const nowIso = new Date().toISOString();
        setRows((prev) =>
          prev.map((item) =>
            item.id === row.id
              ? {
                  ...item,
                  owner_last_read_at:
                    item.owner_id === userId ? nowIso : item.owner_last_read_at,
                  customer_last_read_at:
                    item.sender_id === userId ? nowIso : item.customer_last_read_at,
                }
              : item
          )
        );
        try {
          await supabase.rpc('mark_enquiry_read', { p_enquiry_id: row.id });
        } catch {
          // Graceful fallback if migration not yet applied
        }
        onBadgesChanged();
        emitBadgesRefresh('enquiry_read');
      }
    },
    [expandedId, userId, onBadgesChanged]
  );

  const handleSubmitAttachedEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attachedContext || isCreating) return;
    const trimmedMsg = newMessage.trim();
    const trimmedName = newName.trim() || 'DD oodle Visitor';
    const trimmedContact = newContact.trim();
    if (!trimmedMsg) {
      toast.error('Write a short message first.');
      return;
    }
    if (!trimmedContact) {
      toast.error('Enter your phone number or email so the business can reply.');
      return;
    }
    const isEmail = trimmedContact.includes('@');
    setIsCreating(true);
    try {
      const fullPayload: Record<string, unknown> = {
        listing_id: attachedContext.listingId,
        sender_name: trimmedName,
        sender_phone: isEmail ? null : trimmedContact,
        sender_email: isEmail ? trimmedContact : null,
        message: attachedContext.itemName
          ? `[Re: ${attachedContext.itemName}${attachedContext.priceLabel ? ` · ${attachedContext.priceLabel}` : ''}] ${trimmedMsg}`
          : trimmedMsg,
        source: 'Pocket Hub',
        item_context: {
          listingId: attachedContext.listingId,
          listingTitle: attachedContext.listingTitle,
          itemName: attachedContext.itemName || null,
          itemType: attachedContext.itemType || 'listing',
          priceLabel: attachedContext.priceLabel || null,
          locality: attachedContext.locality || null,
        },
      };

      let insertErr = (await supabase.from('enquiries').insert(fullPayload)).error;
      if (insertErr && insertErr.code === '42703') {
        delete fullPayload.item_context;
        insertErr = (await supabase.from('enquiries').insert(fullPayload)).error;
      }
      if (insertErr) {
        throw new Error(insertErr.message);
      }
      toast.success(`Enquiry sent to ${attachedContext.listingTitle}.`);
      setNewMessage('');
      onClearAttachedContext();
      await loadEnquiries();
      onBadgesChanged();
      emitBadgesRefresh('enquiry_created');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to send enquiry.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleSendFollowUp = async (row: EnquiryRow, markResolved: boolean) => {
    const draft = (replyDrafts[row.id] || '').trim();
    if (!markResolved && !draft) return;
    setBusyId(row.id);
    try {
      const { data, error } = await supabase.rpc('append_enquiry_reply', {
        p_enquiry_id: row.id,
        p_message: draft,
        p_mark_resolved: markResolved,
      });

      if (error) {
        // Fallback for pre-migration environments when owner replies
        if (row.owner_id === userId) {
          const fallbackRes = await supabase.rpc('reply_to_enquiry', {
            p_enquiry_id: row.id,
            p_reply_text: draft || 'Marked resolved.',
            p_status: markResolved ? 'resolved' : 'replied',
          });
          if (fallbackRes.error) {
            throw new Error(fallbackRes.error.message);
          }
        } else {
          throw new Error(error.message);
        }
      }

      const payload = (data && typeof data === 'object' ? data : {}) as {
        status?: string;
        reply_thread?: ReplyThreadEntry[];
      };
      const nowIso = new Date().toISOString();
      setRows((prev) =>
        prev.map((item) => {
          if (item.id !== row.id) return item;
          const nextThread: ReplyThreadEntry[] = Array.isArray(payload.reply_thread)
            ? payload.reply_thread
            : draft
              ? [
                  ...normalizeThread(item),
                  {
                    id: `local-${Date.now()}`,
                    sender_role:
                      item.owner_id === userId
                        ? ('owner' as const)
                        : ('customer' as const),
                    sender_id: userId,
                    sender_name: userDisplayName || 'You',
                    message: draft,
                    created_at: nowIso,
                  },
                ]
              : normalizeThread(item);
          return {
            ...item,
            status:
              payload.status ||
              (markResolved
                ? 'resolved'
                : item.owner_id === userId
                  ? 'replied'
                  : 'open'),
            reply_thread: nextThread,
            owner_last_read_at:
              item.owner_id === userId ? nowIso : item.owner_last_read_at,
            customer_last_read_at:
              item.sender_id === userId ? nowIso : item.customer_last_read_at,
            resolved_at: markResolved ? nowIso : item.resolved_at,
          };
        })
      );
      setReplyDrafts((prev) => ({ ...prev, [row.id]: '' }));
      toast.success(markResolved ? 'Enquiry marked resolved.' : 'Reply sent.');
      onBadgesChanged();
      emitBadgesRefresh('enquiry_updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to send reply.');
    } finally {
      setBusyId(null);
    }
  };

  const attachedWhatsAppUrl = useMemo(() => {
    if (!attachedContext) return null;
    const rawPhone = attachedContext.whatsappPhone || attachedContext.contactPhone || '';
    if (!normalizeWhatsAppPhone(rawPhone)) return null;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return buildContextualWhatsAppUrl(rawPhone, {
      type: 'listing_enquiry',
      listingTitle: attachedContext.listingTitle,
      locality: attachedContext.locality,
      hub: activeHubName,
      itemName: attachedContext.itemName,
      itemType: attachedContext.itemType,
      priceLabel: attachedContext.priceLabel,
      url:
        attachedContext.url ||
        (origin ? `${origin}/listing/${encodeURIComponent(attachedContext.listingId)}` : null),
      customNote: newMessage.trim() || null,
    });
  }, [attachedContext, activeHubName, newMessage]);

  return (
    <div
      data-testid="assistant-enquiries-channel"
      className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3.5 space-y-3 bg-[var(--ps-bg)]/60"
      style={{ overscrollBehavior: 'contain' }}
      onWheel={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      {/* Pre-attached listing/item enquiry composer */}
      {attachedContext && (
        <form
          onSubmit={handleSubmitAttachedEnquiry}
          data-testid="assistant-attached-enquiry-composer"
          className="rounded-2xl border border-[var(--ps-accent)]/40 bg-[var(--ps-surface)] p-3 space-y-2.5 shadow-xs"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent)]">
                New Enquiry Attached
              </div>
              <div className="text-xs font-bold text-[var(--ps-text)] truncate">
                {attachedContext.listingTitle}
              </div>
              {(attachedContext.itemName || attachedContext.locality) && (
                <div className="text-[11px] text-[var(--ps-text-muted)] truncate">
                  {[
                    attachedContext.itemName,
                    attachedContext.priceLabel,
                    attachedContext.locality,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClearAttachedContext}
              aria-label="Detach item"
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Your name"
              className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
            <input
              type="text"
              value={newContact}
              onChange={(e) => setNewContact(e.target.value)}
              placeholder="Phone or email"
              className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>

          <textarea
            rows={2}
            value={newMessage}
            onChange={(e) => setNewMessage(e.target.value)}
            placeholder="Ask about price, stock, timings, or availability..."
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={isCreating || !newMessage.trim()}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-3 text-xs font-bold text-[var(--btn-primary-fg,var(--ps-accent-fg))] disabled:opacity-50 cursor-pointer"
            >
              {isCreating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>Send Enquiry</span>
            </button>
            {attachedWhatsAppUrl && (
              <a
                href={attachedWhatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>WhatsApp</span>
              </a>
            )}
          </div>
        </form>
      )}

      {!userId ? (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 text-center space-y-2.5">
          <MessageSquare className="mx-auto h-6 w-6 text-[var(--ps-accent)]" />
          <p className="text-xs font-bold text-[var(--ps-text)]">
            Sign in to view your Q&amp;A threads
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Track replies from local shops, venues, and property owners right here.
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
          <div className="h-20 rounded-2xl dd-shimmer" />
          <div className="h-20 rounded-2xl dd-shimmer" />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 text-center space-y-2">
          <MessageSquare className="mx-auto h-6 w-6 text-[var(--ps-text-muted)]" />
          <p className="text-xs font-bold text-[var(--ps-text)]">No enquiries yet</p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Tap Enquire on any listing, product, or property to start a quick thread here.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {rows.map((row) => {
            const thread = normalizeThread(row);
            const isExpanded = expandedId === row.id;
            const unread = isRowUnreadForUser(row, userId);
            const isResolved = row.status.toLowerCase() === 'resolved';
            const isOwnerSide = row.owner_id === userId && row.sender_id !== userId;
            const waTarget = isOwnerSide
              ? row.sender_phone || ''
              : row.listing_whatsapp || row.listing_phone || '';
            const waUrl = normalizeWhatsAppPhone(waTarget)
              ? buildContextualWhatsAppUrl(waTarget, {
                  type: 'listing_enquiry',
                  listingTitle: row.listing_title || 'Local Listing',
                  locality: row.listing_locality || row.item_context?.locality || null,
                  hub: activeHubName,
                  itemName: row.item_context?.itemName || null,
                  priceLabel: row.item_context?.priceLabel || null,
                  url:
                    typeof window !== 'undefined'
                      ? `${window.location.origin}/listing/${encodeURIComponent(row.listing_id)}`
                      : null,
                })
              : null;

            return (
              <article
                key={row.id}
                data-testid={`assistant-enquiry-card-${row.id}`}
                className={`rounded-2xl border bg-[var(--ps-surface)] overflow-hidden transition-colors ${
                  unread
                    ? 'border-[var(--ps-accent)]/60 shadow-xs'
                    : 'border-[var(--ps-border)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleExpandRow(row)}
                  className="w-full min-h-[44px] p-3 text-left flex items-start justify-between gap-2 hover:bg-[var(--ps-surface-alt)]/50 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {unread && (
                        <span className="h-2 w-2 rounded-full bg-rose-500 shrink-0" />
                      )}
                      <span className="text-xs font-bold text-[var(--ps-text)] truncate max-w-[200px]">
                        {isOwnerSide
                          ? `${row.sender_name} · ${row.listing_title}`
                          : row.listing_title}
                      </span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${
                          isResolved
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : row.status === 'replied'
                              ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {isResolved ? 'Resolved' : row.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--ps-text-muted)] line-clamp-1">
                      {thread[thread.length - 1]?.message || row.message}
                    </p>
                    <div className="flex items-center gap-1.5 text-[10px] text-[var(--ps-text-muted)]">
                      <Clock className="h-2.5 w-2.5" />
                      <span>{formatShortTime(thread[thread.length - 1]?.created_at || row.created_at)}</span>
                      <span>· {thread.length} {thread.length === 1 ? 'msg' : 'msgs'}</span>
                    </div>
                  </div>
                  {isExpanded ? (
                    <ChevronUp className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)] mt-1" />
                  ) : (
                    <ChevronDown className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)] mt-1" />
                  )}
                </button>

                {isExpanded && (
                  <div className="border-t border-[var(--ps-border)] p-3 space-y-2.5 bg-[var(--ps-bg)]/50">
                    {row.item_context?.itemName && (
                      <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1.5 text-[11px] text-[var(--ps-text-muted)]">
                        Item: <strong className="text-[var(--ps-text)]">{row.item_context.itemName}</strong>
                        {row.item_context.priceLabel ? ` · ${row.item_context.priceLabel}` : ''}
                      </div>
                    )}

                    {/* Multi-turn Q&A thread */}
                    <div className="space-y-1.5 max-h-48 overflow-y-auto overscroll-contain pr-0.5">
                      {thread.map((entry) => {
                        const isMine =
                          (entry.sender_id && entry.sender_id === userId) ||
                          (entry.sender_role === 'owner' && isOwnerSide) ||
                          (entry.sender_role === 'customer' && !isOwnerSide);
                        return (
                          <div
                            key={entry.id}
                            className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[88%] rounded-xl px-2.5 py-1.5 text-[11px] leading-relaxed ${
                                isMine
                                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                  : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                              }`}
                            >
                              <div className="text-[9px] font-bold opacity-80 mb-0.5">
                                {entry.sender_name} · {formatShortTime(entry.created_at)}
                              </div>
                              <p className="whitespace-pre-wrap break-words">{entry.message}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Follow-up reply composer */}
                    {!isResolved && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={replyDrafts[row.id] || ''}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({ ...prev, [row.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              void handleSendFollowUp(row, false);
                            }
                          }}
                          placeholder="Write a follow-up reply..."
                          className="min-h-[44px] flex-1 min-w-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                        />
                        <button
                          type="button"
                          disabled={busyId === row.id || !(replyDrafts[row.id] || '').trim()}
                          onClick={() => void handleSendFollowUp(row, false)}
                          aria-label="Send reply"
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] disabled:opacity-40 cursor-pointer shrink-0"
                        >
                          {busyId === row.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    )}

                    {/* Action strip: Continue on WhatsApp + Mark Resolved + Open Listing */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {waUrl && (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid={`assistant-enquiry-wa-${row.id}`}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-700 whitespace-nowrap"
                        >
                          <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>Continue on WhatsApp</span>
                        </a>
                      )}
                      {!isResolved && (
                        <button
                          type="button"
                          disabled={busyId === row.id}
                          onClick={() => void handleSendFollowUp(row, true)}
                          data-testid={`assistant-enquiry-resolve-${row.id}`}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 cursor-pointer whitespace-nowrap"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Mark Resolved</span>
                        </button>
                      )}
                      <Link
                        href={`/listing/${encodeURIComponent(row.listing_id)}`}
                        onClick={onCloseAssistant}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Listing</span>
                      </Link>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {userId && (
        <div className="pt-1 text-center">
          <Link
            href="/messages"
            onClick={onCloseAssistant}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-accent)] hover:underline"
          >
            <span>Open full Messages page</span>
            <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      )}
    </div>
  );
}

export default AssistantEnquiriesChannel;
