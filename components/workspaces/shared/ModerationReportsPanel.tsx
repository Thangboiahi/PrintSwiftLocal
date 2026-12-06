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
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { setAppStatus } from '@/lib/hooks/useAppStatus';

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
  suspected_fake_scam: 'Suspected Fake / Scam Listing',
  other: 'Other Issue',
};

const REVIEW_REASON_LABELS: Record<string, string> = {
  spam_fake: 'Spam / Fake',
  abusive_language: 'Abusive Language',
  wrong_business: 'Wrong Business',
};

export interface ModerationReportsPanelProps {
  /** Optional hub filter for Hub Managers; omit for global Superadmin view. */
  hubId?: string | null;
  onChanged?: () => void;
}

export function ModerationReportsPanel({
  hubId = null,
  onChanged,
}: ModerationReportsPanelProps) {
  const [subTab, setSubTab] = useState<'listing_issues' | 'review_reports'>('listing_issues');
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
          'id, review_id, listing_id, reason, details, status, reviewer_note, created_at, listings(id, title, hub_id), reviews(id, comment, rating)'
        )
        .order('created_at', { ascending: false })
        .limit(80);
      if (statusFilter === 'pending') {
        revQuery = revQuery.eq('status', 'pending');
      }

      const [issueRes, revRes] = await Promise.all([issueQuery, revQuery]);

      if (!issueRes.error && Array.isArray(issueRes.data)) {
        setIssueReports(
          (issueRes.data as Array<Record<string, unknown>>).map((row) => {
            const listingRaw = Array.isArray(row.listings)
              ? (row.listings[0] as Record<string, unknown> | undefined)
              : (row.listings as Record<string, unknown> | undefined);
            return {
              id: String(row.id || ''),
              listing_id: String(row.listing_id || ''),
              hub_id: typeof row.hub_id === 'string' ? row.hub_id : null,
              reporter_id: typeof row.reporter_id === 'string' ? row.reporter_id : null,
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
          })
        );
      }

      if (!revRes.error && Array.isArray(revRes.data)) {
        const mappedReviews: ReviewReportRow[] = [];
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
            listing_id: typeof row.listing_id === 'string' ? row.listing_id : null,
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
    } finally {
      setLoading(false);
    }
  }, [hubId, statusFilter]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleResolveListingIssue = async (
    reportId: string,
    status: 'resolved' | 'rejected'
  ) => {
    setBusyId(reportId);
    try {
      const { data, error } = await supabase.rpc('resolve_listing_issue_report_i4', {
        p_report_id: reportId,
        p_status: status,
        p_reviewer_note: (resolutionNotes[reportId] || '').trim() || null,
      });
      const res = (data || {}) as { ok?: boolean; error?: string };
      if (error || res.ok === false) {
        setAppStatus('error', error?.message || res.error || 'Could not update report.');
        return;
      }
      setAppStatus(
        'success',
        status === 'resolved'
          ? 'Issue marked resolved and submitter notified.'
          : 'Report rejected and submitter notified.'
      );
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
    setBusyId(report.id);
    try {
      if (action === 'remove_review') {
        await supabase.from('reviews').delete().eq('id', report.review_id);
      }
      const { error } = await supabase
        .from('review_reports')
        .update({
          status: action === 'remove_review' ? 'resolved' : 'dismissed',
          reviewer_note: (resolutionNotes[report.id] || '').trim() || null,
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', report.id);
      if (error) {
        setAppStatus('error', error.message || 'Could not resolve review report.');
        return;
      }
      setAppStatus(
        'success',
        action === 'remove_review'
          ? 'Flagged review removed and report resolved.'
          : 'Review report dismissed.'
      );
      emitBadgesRefresh();
      onChanged?.();
      await loadReports();
    } finally {
      setBusyId(null);
    }
  };

  const pendingIssuesCount = issueReports.filter((r) => r.status === 'pending').length;
  const pendingReviewsCount = reviewReports.filter((r) => r.status === 'pending').length;

  return (
    <section
      data-testid="moderation-reports-panel"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ps-text)]">
            <ShieldAlert className="h-4 w-4 text-rose-500" />
            <span>Community Issue &amp; Review Reports</span>
          </h3>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Resolving or rejecting a listing issue automatically notifies the submitter in their Bell inbox.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className={`min-h-[36px] rounded-lg px-2.5 cursor-pointer ${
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
              className={`min-h-[36px] rounded-lg px-2.5 cursor-pointer ${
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
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSubTab('listing_issues')}
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold cursor-pointer ${
            subTab === 'listing_issues'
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
          onClick={() => setSubTab('review_reports')}
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold cursor-pointer ${
            subTab === 'review_reports'
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
          }`}
        >
          <MessageSquareWarning className="h-3.5 w-3.5" />
          <span>Flagged Reviews</span>
          {pendingReviewsCount > 0 && (
            <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
              {pendingReviewsCount > 99 ? '99+' : pendingReviewsCount}
            </span>
          )}
        </button>
      </div>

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
      ) : subTab === 'listing_issues' ? (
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
                className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                        {LISTING_REASON_LABELS[rep.reason] || rep.reason}
                      </span>
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                        {rep.status}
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
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-accent)] hover:border-[var(--ps-accent)]"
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
                      placeholder="Optional note for submitter…"
                      className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === rep.id}
                        onClick={() => void handleResolveListingIssue(rep.id, 'resolved')}
                        className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Mark Resolved</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === rep.id}
                        onClick={() => void handleResolveListingIssue(rep.id, 'rejected')}
                        className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 text-xs font-bold text-rose-700 dark:text-rose-300 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                ) : rep.resolution_note ? (
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Moderator note: {rep.resolution_note}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        )
      ) : reviewReports.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
          No {statusFilter === 'pending' ? 'pending ' : ''}flagged reviews right now.
        </div>
      ) : (
        <div className="space-y-2.5">
          {reviewReports.map((rep) => (
            <div
              key={rep.id}
              data-testid={`review-report-${rep.id}`}
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                      {REVIEW_REASON_LABELS[rep.reason] || rep.reason}
                    </span>
                    <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                      {rep.status}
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
                    onClick={() => void handleResolveReviewReport(rep, 'remove_review')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-3.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Remove Review</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === rep.id}
                    onClick={() => void handleResolveReviewReport(rep, 'dismiss')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-bold text-[var(--ps-text)] cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Keep Review &amp; Dismiss</span>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default ModerationReportsPanel;
