'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ExternalLink,
  LifeBuoy,
  Lightbulb,
  Loader2,
  MapPin,
  Send,
} from 'lucide-react';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { toast } from '@/components/ui/ToastProvider';

interface SupportTicketRow {
  id: string;
  ticket_code: string | null;
  submission_type: 'support' | 'suggestion';
  topic: string;
  message: string;
  status: string;
  admin_reply: string | null;
  admin_notes: string | null;
  admin_replied_at: string | null;
  user_last_read_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AssistantSupportChannelProps {
  userId: string | null;
  userDisplayName: string;
  userEmail?: string | null;
  activeHubId?: string | null;
  activeHubName: string;
  currentPath: string;
  initialMode?: 'support' | 'suggestion';
  onBadgesChanged: () => void;
  onCloseAssistant: () => void;
}

const SUPPORT_TOPICS = [
  { value: 'App Bug or Technical Issue', label: 'App Bug or Technical Issue' },
  { value: 'Payments, UPI & Refunds', label: 'Payments, UPI & Refunds' },
  { value: 'Account & Login Help', label: 'Account & Login Help' },
  { value: 'Listing Verification & Support', label: 'Listing Verification & Support' },
  { value: 'Pick N Drop & Vehicle Bookings', label: 'Pick N Drop & Vehicle Bookings' },
  { value: 'Report Map Coordinate or Boundary Issue', label: 'Map Coordinate / Boundary Issue' },
];

const SUGGESTION_TOPICS = [
  { value: 'Feature Idea or Suggestion', label: 'Feature Idea or Suggestion' },
  { value: 'New Locality or Category Request', label: 'New Locality or Category Request' },
  { value: 'Design & Experience Feedback', label: 'Design & Experience Feedback' },
];

function isTicketUnread(row: SupportTicketRow): boolean {
  const replyText = (row.admin_reply || '').trim();
  if (!replyText && row.status !== 'resolved') return false;
  const eventTime = row.admin_replied_at || row.updated_at;
  if (!row.user_last_read_at) return true;
  return Date.parse(eventTime) > Date.parse(row.user_last_read_at);
}

export function AssistantSupportChannel({
  userId,
  userDisplayName,
  userEmail,
  activeHubId,
  activeHubName,
  currentPath,
  initialMode = 'support',
  onBadgesChanged,
  onCloseAssistant,
}: AssistantSupportChannelProps) {
  const [mode, setMode] = useState<'support' | 'suggestion'>(initialMode);
  const [name, setName] = useState(userDisplayName || '');
  const [email, setEmail] = useState(userEmail || '');
  const [topic, setTopic] = useState(
    initialMode === 'suggestion'
      ? SUGGESTION_TOPICS[0].value
      : SUPPORT_TOPICS[0].value
  );
  const [message, setMessage] = useState('');
  const [attachContext, setAttachContext] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [createdTicket, setCreatedTicket] = useState<{
    code: string;
    mode: 'support' | 'suggestion';
  } | null>(null);

  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [isLoadingTickets, setIsLoadingTickets] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setTopic(
      initialMode === 'suggestion'
        ? SUGGESTION_TOPICS[0].value
        : SUPPORT_TOPICS[0].value
    );
  }, [initialMode]);

  useEffect(() => {
    if (userDisplayName && !name) setName(userDisplayName);
  }, [userDisplayName, name]);

  useEffect(() => {
    if (userEmail && !email) setEmail(userEmail);
  }, [userEmail, email]);

  const loadMyTickets = useCallback(async () => {
    if (!isSupabaseConfigured() || !userId) {
      setTickets([]);
      return;
    }
    setIsLoadingTickets(true);
    try {
      const { data, error } = await supabase
        .from('contact_messages')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(20);
      if (error || !Array.isArray(data)) {
        setTickets([]);
        return;
      }
      const mapped: SupportTicketRow[] = data.map((r) => ({
        id: String(r.id),
        ticket_code: r.ticket_code
          ? String(r.ticket_code)
          : `SUP-${String(r.id).replace(/-/g, '').slice(0, 4).toUpperCase()}`,
        submission_type: r.submission_type === 'suggestion' ? 'suggestion' : 'support',
        topic: String(r.topic || 'Support'),
        message: String(r.message || ''),
        status: String(r.status || 'new'),
        admin_reply: r.admin_reply ? String(r.admin_reply) : null,
        admin_notes: r.admin_notes ? String(r.admin_notes) : null,
        admin_replied_at: r.admin_replied_at ? String(r.admin_replied_at) : null,
        user_last_read_at: r.user_last_read_at ? String(r.user_last_read_at) : null,
        created_at: String(r.created_at || new Date().toISOString()),
        updated_at: String(r.updated_at || r.created_at || new Date().toISOString()),
      }));
      setTickets(mapped);
    } finally {
      setIsLoadingTickets(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadMyTickets();
  }, [loadMyTickets]);

  const handleMarkTicketRead = async (ticket: SupportTicketRow) => {
    if (!isTicketUnread(ticket)) return;
    const nowIso = new Date().toISOString();
    setTickets((prev) =>
      prev.map((t) => (t.id === ticket.id ? { ...t, user_last_read_at: nowIso } : t))
    );
    try {
      await supabase.rpc('mark_contact_message_read', { p_message_id: ticket.id });
    } catch {
      // Safe fallback
    }
    onBadgesChanged();
    emitBadgesRefresh('support_read');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const trimmedMsg = message.trim();

    if (trimmedName.length < 2) {
      toast.error('Please enter your name.');
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) {
      toast.error('Please enter a valid email address.');
      return;
    }
    if (trimmedMsg.length < 10) {
      toast.error('Please write at least 10 characters so our team can help.');
      return;
    }

    setIsSending(true);
    try {
      let authHeader: Record<string, string> = {};
      if (isSupabaseConfigured()) {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        if (token) {
          authHeader = { Authorization: `Bearer ${token}` };
        }
      }

      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeader,
        },
        body: JSON.stringify({
          name: trimmedName,
          email: trimmedEmail,
          topic,
          message: trimmedMsg,
          hubId: activeHubId || null,
          submissionType: mode,
          hubContext: attachContext ? activeHubName : null,
          pagePath: attachContext ? currentPath : null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        ticketCode?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'Unable to submit right now.');
      }

      setCreatedTicket({
        code: json.ticketCode || (mode === 'suggestion' ? 'IDEA-NEW' : 'SUP-NEW'),
        mode,
      });
      setMessage('');
      toast.success(
        mode === 'suggestion'
          ? 'Suggestion submitted! Thank you for helping improve DD oodle.'
          : `Support ticket ${json.ticketCode || ''} created.`
      );
      await loadMyTickets();
      onBadgesChanged();
      emitBadgesRefresh('support_created');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setIsSending(false);
    }
  };

  const contextPreview = `${activeHubName} · ${currentPath || '/'}`;

  return (
    <div
      data-testid="assistant-support-channel"
      className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3.5 space-y-3 bg-[var(--ps-bg)]/60"
      style={{ overscrollBehavior: 'contain' }}
      onWheel={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      {/* 2-Mode Switcher: Support Ticket vs Suggestion */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMode('support');
            setTopic(SUPPORT_TOPICS[0].value);
            setCreatedTicket(null);
          }}
          data-testid="assistant-support-mode-btn"
          className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-[11px] font-bold transition-colors cursor-pointer ${
            mode === 'support'
              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
              : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
          }`}
        >
          <LifeBuoy className="h-3.5 w-3.5 shrink-0" />
          <span>Report a Problem</span>
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMode('suggestion');
            setTopic(SUGGESTION_TOPICS[0].value);
            setCreatedTicket(null);
          }}
          data-testid="assistant-suggestion-mode-btn"
          className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-[11px] font-bold transition-colors cursor-pointer ${
            mode === 'suggestion'
              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
              : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
          }`}
        >
          <Lightbulb className="h-3.5 w-3.5 shrink-0" />
          <span>Share an Idea</span>
        </button>
      </div>

      {createdTicket && (
        <div
          role="status"
          data-testid="assistant-support-ticket-created"
          className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1 text-xs"
        >
          <div className="flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              {createdTicket.mode === 'suggestion'
                ? 'Suggestion Received'
                : `Ticket ${createdTicket.code} Created`}
            </span>
          </div>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            {createdTicket.mode === 'suggestion'
              ? `Logged under ${createdTicket.code} for product review.`
              : 'Our team will update your ticket right inside this channel.'}
          </p>
        </div>
      )}

      {/* Composer Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2.5"
      >
        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            maxLength={120}
            className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
          />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            maxLength={254}
            className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
          />
        </div>

        <div
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <CustomSelectModal
            id="assistant-support-topic"
            testId="assistant-support-topic-select"
            label={mode === 'suggestion' ? 'Suggestion Category' : 'Issue Category'}
            value={topic}
            onChange={setTopic}
            options={mode === 'suggestion' ? SUGGESTION_TOPICS : SUPPORT_TOPICS}
          />
        </div>

        <textarea
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={4000}
          placeholder={
            mode === 'suggestion'
              ? 'Share a feature idea, missing locality, or way we can make DD oodle better...'
              : 'Describe the issue, UTR/payment code, or steps that caused the bug...'
          }
          className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
        />

        {/* Auto-attach page/hub context toggle (ON by default) */}
        <button
          type="button"
          role="switch"
          aria-checked={attachContext}
          onClick={() => setAttachContext((prev) => !prev)}
          data-testid="assistant-support-context-toggle"
          className="w-full min-h-[44px] flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1.5 text-left cursor-pointer"
        >
          <span className="flex items-center gap-1.5 min-w-0 text-[11px] text-[var(--ps-text-muted)]">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
            <span className="truncate">
              Attach page context:{' '}
              <strong className="text-[var(--ps-text)]">{contextPreview}</strong>
            </span>
          </span>
          <span
            className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
              attachContext ? 'bg-[var(--ps-accent)]' : 'bg-[var(--ps-border)]'
            }`}
          >
            <span
              className={`h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                attachContext ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </span>
        </button>

        <button
          type="submit"
          disabled={isSending}
          data-testid="assistant-support-submit-btn"
          className="w-full inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-bold text-[var(--btn-primary-fg,var(--ps-accent-fg))] hover:opacity-95 disabled:opacity-50 cursor-pointer"
        >
          {isSending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
          <span>
            {isSending
              ? 'Submitting...'
              : mode === 'suggestion'
                ? 'Submit Suggestion'
                : 'Create Support Ticket'}
          </span>
        </button>
      </form>

      {/* Ticket & Suggestion History (with Admin Replies) */}
      {userId && (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Your Recent Tickets &amp; Ideas
            </span>
            <Link
              href="/contact"
              onClick={onCloseAssistant}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-accent)] hover:underline"
            >
              <span>Contact Page</span>
              <ExternalLink className="h-3 w-3" />
            </Link>
          </div>

          {isLoadingTickets ? (
            <div className="h-16 rounded-2xl dd-shimmer" />
          ) : tickets.length === 0 ? (
            <p className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2.5 text-[11px] text-[var(--ps-text-muted)]">
              Your submitted support tickets and ideas will appear here with live status updates.
            </p>
          ) : (
            tickets.map((t) => {
              const unread = isTicketUnread(t);
              return (
                <div
                  key={t.id}
                  onClick={() => void handleMarkTicketRead(t)}
                  data-testid={`assistant-support-ticket-${t.id}`}
                  className={`rounded-2xl border bg-[var(--ps-surface)] p-3 space-y-1.5 cursor-pointer transition-colors ${
                    unread
                      ? 'border-[var(--ps-accent)]/60 shadow-xs'
                      : 'border-[var(--ps-border)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {unread && <span className="h-2 w-2 rounded-full bg-rose-500 shrink-0" />}
                      <span className="font-mono text-[11px] font-extrabold text-[var(--ps-accent)]">
                        {t.ticket_code}
                      </span>
                      <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[9px] font-bold uppercase text-[var(--ps-text-muted)]">
                        {t.submission_type === 'suggestion' ? 'Idea' : 'Support'}
                      </span>
                    </div>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${
                        t.status === 'resolved'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : t.status === 'in_progress'
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {t.status.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="text-[11px] font-semibold text-[var(--ps-text)]">{t.topic}</div>
                  <p className="text-[11px] text-[var(--ps-text-muted)] line-clamp-2">
                    {t.message}
                  </p>
                  {t.admin_reply && (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-2.5 py-1.5 text-[11px] text-[var(--ps-text)]">
                      <span className="font-bold text-emerald-700 dark:text-emerald-300 block text-[10px]">
                        Support Team Reply
                      </span>
                      <span>{t.admin_reply}</span>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

export default AssistantSupportChannel;
