'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Globe,
  LifeBuoy,
  Lightbulb,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
  Send,
  User,
} from 'lucide-react';
import { toast } from '@/components/ui/ToastProvider';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export interface ContactMessageRecord {
  id: string;
  user_id: string | null;
  hub_id: string | null;
  name: string;
  email: string;
  topic: string;
  message: string;
  status: string;
  submission_type: 'support' | 'suggestion';
  ticket_code: string | null;
  page_path: string | null;
  hub_context: string | null;
  admin_reply: string | null;
  admin_replied_at: string | null;
  created_at: string;
  updated_at: string;
  sender_phone?: string | null;
}

type TypeFilter = 'all' | 'support' | 'suggestion';
type StatusFilter = 'all' | 'new' | 'in_progress' | 'replied' | 'resolved';

export function SupportAndIdeasTab() {
  const [messages, setMessages] = useState<ContactMessageRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const loadMessages = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      let data: Array<Record<string, unknown>> | null = null;
      let error: { message: string } | null = null;

      const attemptWithProfile = await supabase
        .from('contact_messages')
        .select('*, profiles:user_id(phone, full_name, email)')
        .order('created_at', { ascending: false })
        .limit(100);

      if (attemptWithProfile.error) {
        const fallback = await supabase
          .from('contact_messages')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100);
        data = fallback.data as Array<Record<string, unknown>> | null;
        error = fallback.error;
      } else {
        data = attemptWithProfile.data as Array<Record<string, unknown>> | null;
      }

      if (error) {
        throw new Error(error.message);
      }

      const rows: ContactMessageRecord[] = (data || []).map((r) => {
        const profile = Array.isArray(r.profiles)
          ? (r.profiles[0] as Record<string, unknown> | undefined)
          : (r.profiles as Record<string, unknown> | undefined);

        const subType =
          String(r.submission_type || '').toLowerCase() === 'suggestion'
            ? 'suggestion'
            : 'support';

        const codeFallback =
          subType === 'suggestion'
            ? `IDEA-${String(r.id || '').replace(/-/g, '').slice(0, 4).toUpperCase()}`
            : `SUP-${String(r.id || '').replace(/-/g, '').slice(0, 4).toUpperCase()}`;

        return {
          id: String(r.id || ''),
          user_id: r.user_id ? String(r.user_id) : null,
          hub_id: r.hub_id ? String(r.hub_id) : null,
          name: String(r.name || profile?.full_name || 'Anonymous'),
          email: String(r.email || profile?.email || ''),
          topic: String(r.topic || 'General'),
          message: String(r.message || ''),
          status: String(r.status || 'new').toLowerCase(),
          submission_type: subType,
          ticket_code: r.ticket_code ? String(r.ticket_code) : codeFallback,
          page_path: r.page_path ? String(r.page_path) : null,
          hub_context: r.hub_context ? String(r.hub_context) : null,
          admin_reply: r.admin_reply ? String(r.admin_reply) : null,
          admin_replied_at: r.admin_replied_at
            ? String(r.admin_replied_at)
            : null,
          created_at: String(r.created_at || new Date().toISOString()),
          updated_at: String(
            r.updated_at || r.created_at || new Date().toISOString()
          ),
          sender_phone: profile?.phone ? String(profile.phone) : null,
        };
      });

      setMessages(rows);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Unable to load support & feedback messages.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  const handleSendReply = async (
    messageId: string,
    targetStatus: 'replied' | 'resolved'
  ) => {
    const text = (replyDrafts[messageId] || '').trim();
    if (!text || text.length < 2) {
      toast.error('Please enter a reply of at least 2 characters.');
      return;
    }

    setSubmittingId(messageId);
    try {
      const { data, error } = await supabase.rpc(
        'admin_reply_contact_message_v39b',
        {
          p_message_id: messageId,
          p_reply_text: text,
          p_status: targetStatus,
        }
      );

      if (error) {
        throw new Error(error.message);
      }

      toast.success(
        targetStatus === 'resolved'
          ? 'Reply sent and ticket marked resolved.'
          : 'Reply sent successfully.'
      );

      setReplyDrafts((prev) => {
        const next = { ...prev };
        delete next[messageId];
        return next;
      });

      const res = data as { admin_reply?: string; status?: string } | null;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                admin_reply: res?.admin_reply || text,
                status: res?.status || targetStatus,
                admin_replied_at: new Date().toISOString(),
              }
            : m
        )
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to submit admin reply.'
      );
    } finally {
      setSubmittingId(null);
    }
  };

  const counts = useMemo(() => {
    let support = 0;
    let suggestion = 0;
    for (const m of messages) {
      if (m.submission_type === 'suggestion') {
        suggestion += 1;
      } else {
        support += 1;
      }
    }
    return {
      all: messages.length,
      support,
      suggestion,
    };
  }, [messages]);

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return messages.filter((m) => {
      if (typeFilter !== 'all' && m.submission_type !== typeFilter) {
        return false;
      }
      if (statusFilter !== 'all') {
        if (statusFilter === 'replied' && m.status !== 'replied') return false;
        if (statusFilter === 'resolved' && m.status !== 'resolved' && m.status !== 'closed') return false;
        if (statusFilter === 'new' && m.status !== 'new') return false;
        if (statusFilter === 'in_progress' && m.status !== 'in_progress') return false;
      }
      if (q) {
        const matchCode = (m.ticket_code || '').toLowerCase().includes(q);
        const matchName = m.name.toLowerCase().includes(q);
        const matchEmail = m.email.toLowerCase().includes(q);
        const matchTopic = m.topic.toLowerCase().includes(q);
        const matchMsg = m.message.toLowerCase().includes(q);
        const matchPhone = (m.sender_phone || '').includes(q);
        if (
          !matchCode &&
          !matchName &&
          !matchEmail &&
          !matchTopic &&
          !matchMsg &&
          !matchPhone
        ) {
          return false;
        }
      }
      return true;
    });
  }, [messages, typeFilter, statusFilter, searchQuery]);

  return (
    <div className="space-y-4">
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div>
          <div className="flex items-center gap-2">
            <LifeBuoy className="h-5 w-5 text-[var(--ps-accent)]" />
            <h2 className="text-base font-bold text-[var(--ps-text)]">
              Support & Ideas Inbox
            </h2>
          </div>
          <p className="text-xs text-[var(--ps-text-muted)] mt-0.5">
            Manage user support inquiries and community feedback with direct notification-linked replies.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadMessages()}
          disabled={isLoading}
          className="inline-flex h-8 sm:h-9 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-xs font-semibold text-[var(--ps-text)] transition hover:bg-[var(--ps-surface)] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
          />
          Refresh
        </button>
      </div>

      {/* Top 3 Type Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setTypeFilter('all')}
          className={`inline-flex h-8 sm:h-9 items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition cursor-pointer ${
            typeFilter === 'all'
              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-sm'
              : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
          }`}
        >
          <span>All Messages</span>
          <span
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
              typeFilter === 'all'
                ? 'bg-black/20 text-white'
                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
            }`}
          >
            {counts.all}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setTypeFilter('support')}
          className={`inline-flex h-8 sm:h-9 items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition cursor-pointer ${
            typeFilter === 'support'
              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-sm'
              : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
          }`}
        >
          <LifeBuoy className="h-3.5 w-3.5" />
          <span>Support Tickets (SUP-)</span>
          <span
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
              typeFilter === 'support'
                ? 'bg-black/20 text-white'
                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
            }`}
          >
            {counts.support}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setTypeFilter('suggestion')}
          className={`inline-flex h-8 sm:h-9 items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition cursor-pointer ${
            typeFilter === 'suggestion'
              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-sm'
              : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
          }`}
        >
          <Lightbulb className="h-3.5 w-3.5" />
          <span>Suggestions (IDEA-)</span>
          <span
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
              typeFilter === 'suggestion'
                ? 'bg-black/20 text-white'
                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
            }`}
          >
            {counts.suggestion}
          </span>
        </button>
      </div>

      {/* Status pills & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All Status' },
              { id: 'new', label: 'New' },
              { id: 'in_progress', label: 'In Progress' },
              { id: 'replied', label: 'Replied' },
              { id: 'resolved', label: 'Resolved' },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatusFilter(pill.id)}
              className={`inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-medium transition cursor-pointer ${
                statusFilter === pill.id
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] font-semibold'
                  : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-0 sm:min-w-[240px] max-w-sm w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ps-text-muted)] pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search code, sender, email, msg…"
            className="w-full h-9 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--ps-ring)]"
          />
        </div>
      </div>

      {/* Messages List */}
      {isLoading ? (
        <div className="space-y-3 py-4">
          <div className="dd-shimmer h-32 w-full rounded-2xl border border-[var(--ps-border)]" />
          <div className="dd-shimmer h-32 w-full rounded-2xl border border-[var(--ps-border)]" />
          <div className="dd-shimmer h-32 w-full rounded-2xl border border-[var(--ps-border)]" />
        </div>
      ) : filteredMessages.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center">
          <MessageSquare className="mx-auto h-8 w-8 text-[var(--ps-text-muted)] opacity-60 mb-2" />
          <p className="text-sm font-semibold text-[var(--ps-text)]">
            No contact messages found
          </p>
          <p className="text-xs text-[var(--ps-text-muted)] mt-1">
            {searchQuery || typeFilter !== 'all' || statusFilter !== 'all'
              ? 'Try relaxing your filters or search keywords.'
              : 'User support requests and feature suggestions will appear here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredMessages.map((item) => {
            const isSubmitting = submittingId === item.id;
            const draft = replyDrafts[item.id] ?? '';

            return (
              <div
                key={item.id}
                className="min-w-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-3.5 shadow-xs space-y-3"
              >
                {/* Header row: Ticket Code, Type Badge, Status Badge, Timestamp */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[var(--ps-text)] bg-[var(--ps-surface-alt)] px-2.5 py-1 rounded-md border border-[var(--ps-border)]">
                      {item.ticket_code || 'TICKET'}
                    </span>

                    {item.submission_type === 'suggestion' ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        <Lightbulb className="h-3 w-3" />
                        Suggestion
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                        <LifeBuoy className="h-3 w-3" />
                        Support Ticket
                      </span>
                    )}

                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${
                        item.status === 'resolved' || item.status === 'closed'
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : item.status === 'replied'
                          ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300'
                          : item.status === 'in_progress'
                          ? 'bg-purple-500/10 text-purple-700 dark:text-purple-300'
                          : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      <Clock className="h-3 w-3" />
                      {item.status.replace(/_/g, ' ')}
                    </span>
                  </div>

                  <span className="text-[11px] text-[var(--ps-text-muted)]">
                    {new Date(item.created_at).toLocaleString()}
                  </span>
                </div>

                {/* Sender info row */}
                <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--ps-text-muted)]">
                  <div className="flex items-center gap-1 font-medium text-[var(--ps-text)]">
                    <User className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                    <span>{item.name}</span>
                  </div>

                  {item.email && (
                    <div className="flex items-center gap-1">
                      <Mail className="h-3.5 w-3.5" />
                      <span>{item.email}</span>
                    </div>
                  )}

                  {item.sender_phone && (
                    <div className="flex items-center gap-1">
                      <Phone className="h-3.5 w-3.5" />
                      <span>{item.sender_phone}</span>
                    </div>
                  )}
                </div>

                {/* Context chips */}
                {(item.page_path || item.hub_context) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {item.hub_context && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[11px] text-[var(--ps-text-muted)] border border-[var(--ps-border)]">
                        <Globe className="h-3 w-3" />
                        Hub: {item.hub_context}
                      </span>
                    )}
                    {item.page_path && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[11px] text-[var(--ps-text-muted)] border border-[var(--ps-border)]">
                        <MapPin className="h-3 w-3" />
                        Page: {item.page_path}
                      </span>
                    )}
                  </div>
                )}

                {/* Topic & Original Message */}
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 p-3 space-y-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Topic: {item.topic}
                  </div>
                  <p className="text-xs text-[var(--ps-text)] whitespace-pre-wrap leading-relaxed">
                    {item.message}
                  </p>
                </div>

                {/* Existing Admin Reply if any */}
                {item.admin_reply && (
                  <div className="rounded-xl border border-sky-500/20 bg-sky-50/50 dark:bg-sky-950/20 p-3 space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                      <span className="flex items-center gap-1">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Latest Admin Reply
                      </span>
                      {item.admin_replied_at && (
                        <span className="text-[10px] font-normal text-[var(--ps-text-muted)]">
                          {new Date(item.admin_replied_at).toLocaleString()}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--ps-text)] whitespace-pre-wrap leading-relaxed">
                      {item.admin_reply}
                    </p>
                  </div>
                )}

                {/* Inline Reply Form */}
                <div className="pt-1 space-y-2">
                  <label
                    htmlFor={`reply-${item.id}`}
                    className="block text-xs font-semibold text-[var(--ps-text)]"
                  >
                    {item.admin_reply ? 'Update or Append Reply' : 'Send Official Reply'}
                  </label>
                  <textarea
                    id={`reply-${item.id}`}
                    rows={2}
                    value={draft}
                    onChange={(e) =>
                      setReplyDrafts((prev) => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }))
                    }
                    placeholder="Write a clear, helpful response to the user…"
                    className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--ps-ring)] resize-y min-h-[64px]"
                  />

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isSubmitting || !draft.trim()}
                      onClick={() => void handleSendReply(item.id, 'replied')}
                      className="inline-flex h-8 sm:h-9 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3.5 text-xs font-semibold text-[var(--ps-text)] transition hover:bg-[var(--ps-surface)] cursor-pointer disabled:opacity-40"
                    >
                      {isSubmitting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      Send Reply
                    </button>

                    <button
                      type="button"
                      disabled={isSubmitting || !draft.trim()}
                      onClick={() => void handleSendReply(item.id, 'resolved')}
                      className="inline-flex h-8 sm:h-9 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3.5 text-xs font-semibold text-[var(--ps-accent-fg)] transition shadow-sm cursor-pointer disabled:opacity-40"
                    >
                      {isSubmitting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      Reply & Resolve
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default SupportAndIdeasTab;
