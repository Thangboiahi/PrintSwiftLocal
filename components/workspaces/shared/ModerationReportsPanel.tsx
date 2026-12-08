'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ExternalLink,
  Flag,
  MessageSquareWarning,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { formatDbEnumLabel } from '@/lib/formatters/enum-labels';

interface ListingIssueReportRow {
  id: string;
  listing_id: string;
  hub_id: string | null;
  reporter_id: string | null;
  reason: string;
  note: string | null;
  status: string;
  resolution_note: string | null;
  created_at: string;
  listingTitle: string;
  listingLocality: string;
}

interface ReviewReportRow {
  id: string;
  review_id: string;
  listing_id: string | null;
  reporter_id: string | null;
  reason: string;
  note: string | null;
  status: string;
  created_at: string;
  listingTitle: string;
  reviewComment: string;
  reviewRating: number;
}

const LISTING_REASON_LABELS: Record<string, string> = {
  wrong_map_pin_or_address: 'Wrong Map Pin or Address',
  permanently_closed_or_wrong_details: 'Permanently Closed or Wrong Details',
  suspected_fake_scam: 'Suspected Fake or Misleading Listing',
  other: 'Other Issue',
};

const REVIEW_REASON_LABELS: Record<string, string> = {
  spam_fake: 'Spam or Fake Review',
  abusive_language: 'Abusive Language',
  wrong_business: 'Wrong Business',
};

export interface ModerationReportsPanelProps {
  /** Optional hub filter for Hub Managers; omit for global Superadmin view. */
  hubId?: string | null;
  /** Optional externally controlled sub-tab (used inside unified Approvals & Reports bar). */
  controlledSubTab?: 'listing_issues' | 'review_reports';
  /** Hide internal Listing Issues / Review Reports pills when parent renders unified pills. */
  hideSubTabs?: boolean;
  onCountsChange?: (counts: {
    pendingIssues: number;
    pendingReviews: number;
  }) => void;
  onChanged?: () => void;
}

export function ModerationReportsPanel({
  hubId = null,
  controlledSubTab,
  hideSubTabs = false,
  onCountsChange,
  onChanged,
}: ModerationReportsPanelProps) {
  const showToast = useToastNotice();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [internalSubTab, setInternalSubTab] = useState<
    'listing_issues' | 'review_reports'
  >(controlledSubTab || 'listing_issues');
  const activeSubTab = controlledSubTab ?? internalSubTab;

  const [statusFilter, setStatusFilter] = useState<'pending' | 'all'>('pending');
  const [issueReports, setIssueReports] = useState<ListingIssueReportRow[]>([]);
  const [reviewReports, setReviewReports] = useState<ReviewReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});

  const loadReports = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      let issueQuery = supabase
        .from('listing_issue_reports')
        .select(
          'id, listing_id, hub_id, reporter_id, reason, note, status, reviewer_note, created_at, listings(id, title, locality)'
        )
        .order('created_at', { ascending: false })
        .limit(80);
      if (hubId) {
        issueQuery = issueQuery.eq('hub_id', hubId);
      }
      if (statusFilter === 'pending') {
        issueQuery = issueQuery.eq('status', 'pending');
      }

      let revQuery = supabase
        .from('review_reports')
        .select(
          'id, review_id, listing_id, reporter_id, reason, details, status, reviewer_note, created_at, listings(id, title, hub_id), reviews(id, comment, rating)'
        )
        .order('created_at', { ascending: false })
        .limit(80);
      if (statusFilter === 'pending') {
        revQuery = revQuery.eq('status', 'pending');
      }

      const [issueRes, revRes] = await Promise.all([issueQuery, revQuery]);

      let nextIssues: ListingIssueReportRow[] = [];
      if (!issueRes.error && Array.isArray(issueRes.data)) {
        nextIssues = (issueRes.data as Array<Record<string, unknown>>).map(
          (row) => {
            const listingRaw = Array.isArray(row.listings)
              ? (row.listings[0] as Record<string, unknown> | undefined)
              : (row.listings as Record<string, unknown> | undefined);
            return {
              id: String(row.id || ''),
              listing_id: String(row.listing_id || ''),
              hub_id: typeof row.hub_id === 'string' ? row.hub_id : null,
              reporter_id:
                typeof row.reporter_id === 'string' ? row.reporter_id : null,
              reason: String(row.reason || 'other'),
              note: typeof row.note === 'string' ? row.note : null,
              status: String(row.status || 'pending'),
              resolution_note:
                typeof row.reviewer_note === 'string'
                  ? row.reviewer_note
                  : typeof row.resolution_note === 'string'
                    ? row.resolution_note
                    : null,
              created_at: String(row.created_at || ''),
              listingTitle: String(listingRaw?.title || 'Local Listing'),
              listingLocality: String(listingRaw?.locality || ''),
            };
          }
        );
        setIssueReports(nextIssues);
      }

      const mappedReviews: ReviewReportRow[] = [];
      if (!revRes.error && Array.isArray(revRes.data)) {
        for (const row of revRes.data as Array<Record<string, unknown>>) {
          const listingRaw = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);
          if (hubId && listingRaw?.hub_id && String(listingRaw.hub_id) !== hubId) {
            continue;
          }
          const revRaw = Array.isArray(row.reviews)
            ? (row.reviews[0] as Record<string, unknown> | undefined)
            : (row.reviews as Record<string, unknown> | undefined);
          mappedReviews.push({
            id: String(row.id || ''),
            review_id: String(row.review_id || ''),
            listing_id:
              typeof row.listing_id === 'string' ? row.listing_id : null,
            reporter_id:
              typeof row.reporter_id === 'string' ? row.reporter_id : null,
            reason: String(row.reason || 'spam_fake'),
            note:
              typeof row.details === 'string'
                ? row.details
                : typeof row.note === 'string'
                  ? row.note
                  : null,
            status: String(row.status || 'pending'),
            created_at: String(row.created_at || ''),
            listingTitle: String(listingRaw?.title || 'Local Listing'),
            reviewComment: String(revRaw?.comment || ''),
            reviewRating: Number(revRaw?.rating || 0),
          });
        }
        setReviewReports(mappedReviews);
      }

      onCountsChange?.({
        pendingIssues: nextIssues.filter((r) => r.status === 'pending').length,
        pendingReviews: mappedReviews.filter((r) => r.status === 'pending').length,
      });
    } finally {
      setLoading(false);
    }
  }, [hubId, statusFilter, onCountsChange]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleResolveListingIssue = async (
    rep: ListingIssueReportRow,
    status: 'resolved' | 'rejected'
  ) => {
    const note = (resolutionNotes[rep.id] || '').trim();
    const ok = await confirm({
      title:
        status === 'resolved'
          ? `Resolve Issue on "${rep.listingTitle}"?`
          : `Dismiss Report on "${rep.listingTitle}"?`,
      description:
        status === 'resolved'
          ? 'Marks this listing issue as resolved and notifies the member who reported it.'
          : 'Closes this report without changes and notifies the member who submitted it.',
      impactSummary: [
        `Listing: ${rep.listingTitle}`,
        `Issue: ${LISTING_REASON_LABELS[rep.reason] || formatDbEnumLabel(rep.reason, 'Issue')}`,
        ...(note ? [`Note: "${note}"`] : []),
      ],
      confirmLabel: status === 'resolved' ? 'Resolve Issue' : 'Dismiss',
      variant: status === 'resolved' ? 'info' : 'warning',
    });
    if (!ok) return;

    setBusyId(rep.id);
    try {
      const { data, error } = await supabase.rpc('resolve_listing_issue_report_i4', {
        p_report_id: rep.id,
        p_status: status,
        p_reviewer_note: note || null,
      });
      const res = (data || {}) as { ok?: boolean; error?: string };
      if (error || res.ok === false) {
        const msg = error?.message || res.error || 'Could not update report.';
        setAppStatus('error', msg);
        showToast({ type: 'error', text: msg });
        return;
      }
      const msg =
        status === 'resolved'
          ? 'Listing issue resolved and submitter notified.'
          : 'Listing issue report dismissed and submitter notified.';
      setAppStatus('success', msg);
      showToast({ type: 'success', text: msg });
      emitBadgesRefresh();
      onChanged?.();
      await loadReports();
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveReviewReport = async (
    report: ReviewReportRow,
    action: 'dismiss' | 'remove_review'
  ) => {
    const ok = await confirm({
      title:
        action === 'remove_review'
          ? `Remove Flagged Review on "${report.listingTitle}"?`
          : `Dismiss Review Report on "${report.listingTitle}"?`,
      description:
        action === 'remove_review'
          ? 'Permanently removes this flagged customer review and closes the report.'
          : 'Keeps the review visible on the business page and marks this report dismissed.',
      caution:
        action === 'remove_review'
          ? 'Removed reviews cannot be restored.'
          : undefined,
      confirmLabel: action === 'remove_review' ? 'Remove Review' : 'Dismiss',
      variant: action === 'remove_review' ? 'danger' : 'info',
    });
    if (!ok) return;

    setBusyId(report.id);
    try {
      if (action === 'remove_review') {
        await supabase.from('reviews').delete().eq('id', report.review_id);
      }
      const note = (resolutionNotes[report.id] || '').trim();
      const { error } = await supabase
        .from('review_reports')
        .update({
          status: action === 'remove_review' ? 'resolved' : 'dismissed',
          reviewer_note: note || null,
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', report.id);
      if (error) {
        const msg = error.message || 'Could not update review report.';
        setAppStatus('error', msg);
        showToast({ type: 'error', text: msg });
        return;
      }

      // Notify reporter cleanly in their Bell inbox
      if (report.reporter_id) {
        await supabase
          .from('notifications')
          .insert({
            user_id: report.reporter_id,
            title:
              action === 'remove_review'
                ? 'Reported Review Removed'
                : 'Review Report Closed',
            message:
              action === 'remove_review'
                ? `Thank you for reporting. The flagged review on "${report.listingTitle}" has been removed.`
                : `We reviewed your report on "${report.listingTitle}" and closed the ticket.`,
            is_read: false,
          })
          .then(() => undefined, () => undefined);
      }

      const msg =
        action === 'remove_review'
          ? 'Flagged review removed and reporter notified.'
          : 'Review report dismissed.';
      setAppStatus('success', msg);
      showToast({
        type: action === 'remove_review' ? 'success' : 'info',
        text: msg,
      });
      emitBadgesRefresh();
      onChanged?.();
      await loadReports();
    } finally {
      setBusyId(null);
    }
  };

  const pendingIssuesCount = issueReports.filter(
    (r) => r.status === 'pending'
  ).length;
  const pendingReviewsCount = reviewReports.filter(
    (r) => r.status === 'pending'
  ).length;

  return (
    <section
      data-testid="moderation-reports-panel"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ps-text)]">
            <ShieldAlert className="h-4 w-4 text-rose-500" />
            <span>
              {activeSubTab === 'listing_issues'
                ? 'Listing Issue Reports'
                : 'Flagged Review Reports'}
            </span>
          </h3>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Resolving or dismissing a report automatically sends an update to the member’s notification inbox.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className={`h-7 rounded-md px-2.5 cursor-pointer ${
                statusFilter === 'pending'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              Pending
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`h-7 rounded-md px-2.5 cursor-pointer ${
                statusFilter === 'all'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              All
            </button>
          </div>
          <button
            type="button"
            onClick={() => void loadReports()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Standalone Sub-tabs (hidden when parent renders unified pills) */}
      {!hideSubTabs && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setInternalSubTab('listing_issues')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold cursor-pointer ${
              activeSubTab === 'listing_issues'
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
            }`}
          >
            <Flag className="h-3.5 w-3.5" />
            <span>Listing Issues</span>
            {pendingIssuesCount > 0 && (
              <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                {pendingIssuesCount > 99 ? '99+' : pendingIssuesCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setInternalSubTab('review_reports')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold cursor-pointer ${
              activeSubTab === 'review_reports'
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
            }`}
          >
            <MessageSquareWarning className="h-3.5 w-3.5" />
            <span>Review Reports</span>
            {pendingReviewsCount > 0 && (
              <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                {pendingReviewsCount > 99 ? '99+' : pendingReviewsCount}
              </span>
            )}
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-2" aria-busy="true">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2"
            >
              <div className="dd-shimmer h-3.5 w-48 rounded" />
              <div className="dd-shimmer h-3 w-full rounded" />
            </div>
          ))}
        </div>
      ) : activeSubTab === 'listing_issues' ? (
        issueReports.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
            No {statusFilter === 'pending' ? 'pending ' : ''}listing issue reports right now.
          </div>
        ) : (
          <div className="space-y-2.5">
            {issueReports.map((rep) => (
              <div
                key={rep.id}
                data-testid={`listing-issue-report-${rep.id}`}
                className="min-w-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                        {LISTING_REASON_LABELS[rep.reason] ||
                          formatDbEnumLabel(rep.reason, 'Other Issue')}
                      </span>
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                        {formatDbEnumLabel(rep.status, 'Pending')}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-bold text-[var(--ps-text)]">
                        {rep.listingTitle}
                      </p>
                      {rep.listingLocality && (
                        <span className="text-[11px] text-[var(--ps-text-muted)]">
                          · {rep.listingLocality}
                        </span>
                      )}
                    </div>
                    {rep.note && (
                      <p className="text-xs text-[var(--ps-text)]">{rep.note}</p>
                    )}
                  </div>
                  <Link
                    href={`/listing/${encodeURIComponent(rep.listing_id)}`}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-accent)] hover:border-[var(--ps-accent)]"
                  >
                    <span>Inspect</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                </div>

                {rep.status === 'pending' ? (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={resolutionNotes[rep.id] || ''}
                      onChange={(e) =>
                        setResolutionNotes((prev) => ({
                          ...prev,
                          [rep.id]: e.target.value,
                        }))
                      }
                      placeholder="Optional note for reporter…"
                      className="h-8 flex-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === rep.id}
                        onClick={() =>
                          void handleResolveListingIssue(rep, 'resolved')
                        }
                        className="inline-flex h-8 flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Resolve Issue</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === rep.id}
                        onClick={() =>
                          void handleResolveListingIssue(rep, 'rejected')
                        }
                        className="inline-flex h-8 flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 dark:text-rose-300 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Dismiss</span>
                      </button>
                    </div>
                  </div>
                ) : rep.resolution_note ? (
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Team note: {rep.resolution_note}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        )
      ) : reviewReports.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
          No {statusFilter === 'pending' ? 'pending ' : ''}review reports right now.
        </div>
      ) : (
        <div className="space-y-2.5">
          {reviewReports.map((rep) => (
            <div
              key={rep.id}
              data-testid={`review-report-${rep.id}`}
              className="min-w-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                      {REVIEW_REASON_LABELS[rep.reason] ||
                        formatDbEnumLabel(rep.reason, 'Flagged Review')}
                    </span>
                    <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                      {formatDbEnumLabel(rep.status, 'Pending')}
                    </span>
                    {rep.reviewRating > 0 && (
                      <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                        ★ {rep.reviewRating}/5
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-bold text-[var(--ps-text)]">
                    {rep.listingTitle}
                  </p>
                  {rep.reviewComment && (
                    <p className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1.5 text-xs italic text-[var(--ps-text)]">
                      &ldquo;{rep.reviewComment}&rdquo;
                    </p>
                  )}
                  {rep.note && (
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Reporter note: {rep.note}
                    </p>
                  )}
                </div>
              </div>

              {rep.status === 'pending' && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyId === rep.id}
                    onClick={() =>
                      void handleResolveReviewReport(rep, 'remove_review')
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-3 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Remove Review</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === rep.id}
                    onClick={() =>
                      void handleResolveReviewReport(rep, 'dismiss')
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Dismiss</span>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {confirmDialog}
    </section>
  );
}

export default ModerationReportsPanel;
