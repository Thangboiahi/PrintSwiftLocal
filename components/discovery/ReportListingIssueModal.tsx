'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, LogIn } from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';

export type ListingIssueReasonKey =
  | 'wrong_map_pin_or_address'
  | 'permanently_closed_or_wrong_details'
  | 'suspected_fake_scam'
  | 'other';

const LISTING_ISSUE_REASONS: Array<{
  key: ListingIssueReasonKey;
  label: string;
  helper: string;
}> = [
  {
    key: 'wrong_map_pin_or_address',
    label: 'Wrong Map Pin or Address',
    helper: 'Map marker is misplaced or locality/street address is inaccurate.',
  },
  {
    key: 'permanently_closed_or_wrong_details',
    label: 'Permanently Closed or Wrong Details',
    helper: 'Business shut down, phone number invalid, or hours/pricing outdated.',
  },
  {
    key: 'suspected_fake_scam',
    label: 'Suspected Fake / Scam Listing',
    helper: 'Duplicate, impersonation, misleading claim, or suspicious activity.',
  },
  {
    key: 'other',
    label: 'Other Issue',
    helper: 'Any other inaccuracy or safety concern our Hub team should check.',
  },
];

export interface ReportListingIssueModalProps {
  open: boolean;
  onClose: () => void;
  listingId: string;
  listingTitle: string;
}

export function ReportListingIssueModal({
  open,
  onClose,
  listingId,
  listingTitle,
}: ReportListingIssueModalProps) {
  const { user, session } = useAuth();
  const activeUserId = user?.id || session?.user?.id || null;

  const [reason, setReason] = useState<ListingIssueReasonKey>('wrong_map_pin_or_address');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleClose = () => {
    setErrorMsg(null);
    setSubmitted(false);
    setNote('');
    setReason('wrong_map_pin_or_address');
    onClose();
  };

  const handleSubmit = async () => {
    if (submitted) {
      handleClose();
      return;
    }
    if (!activeUserId) {
      setErrorMsg('Please sign in to submit a listing issue report.');
      return;
    }
    if (!isSupabaseConfigured()) {
      setErrorMsg('Reporting is temporarily unavailable offline.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const { data, error } = await supabase.rpc('submit_listing_issue_report_i4', {
        p_listing_id: listingId,
        p_reason: reason,
        p_note: note.trim() || null,
      });
      if (error) {
        setErrorMsg(error.message || 'Could not submit report. Please try again.');
        return;
      }
      const res = (data || {}) as { ok?: boolean; error?: string };
      if (res.ok === false) {
        setErrorMsg(res.error || 'Could not submit report.');
        return;
      }
      setSubmitted(true);
      emitBadgesRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FormModal
      isOpen={open}
      onClose={handleClose}
      onSubmit={handleSubmit}
      title="Report an Issue"
      subtitle={`Flag inaccurate or suspicious details for ${listingTitle}`}
      maxWidthClassName="max-w-lg"
      isDirty={!submitted && note.trim().length > 0}
      isValid={Boolean(activeUserId) || submitted}
      isSubmitting={submitting}
      submitLabel={submitted ? 'Done' : 'Submit Report'}
      cancelLabel={submitted ? 'Close' : 'Cancel'}
      confirmSubmitTitle="Submit Listing Issue Report?"
      confirmSubmitDescription="Your report will be sent directly to Hub Moderation. You will receive a Bell notification once it is reviewed and resolved."
      confirmSubmitVariant="warning"
      successToastMessage={false}
    >
      {submitted ? (
        <div
          data-testid="report-listing-issue-success"
          className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 text-center space-y-2"
        >
          <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600 dark:text-emerald-400" />
          <p className="text-sm font-bold text-[var(--ps-text)]">
            Report sent to Hub Moderation
          </p>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Thank you for helping keep local listings accurate. We will send you a notification as soon as our team reviews and resolves this report.
          </p>
        </div>
      ) : !activeUserId ? (
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-5 text-center space-y-3">
          <p className="text-sm font-bold text-[var(--ps-text)]">
            Sign in to report a listing issue
          </p>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Signing in prevents spam reports and lets us notify you when Hub moderators resolve your flag.
          </p>
          <div className="pt-1">
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-bold text-[var(--ps-accent-fg)]"
            >
              <LogIn className="h-4 w-4" />
              <span>Sign In to Report</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="text-xs font-bold text-[var(--ps-text)]">
              What is the issue with this listing?
            </p>
            <div className="space-y-2">
              {LISTING_ISSUE_REASONS.map((item) => {
                const selected = reason === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-testid={`listing-issue-reason-${item.key}`}
                    onClick={() => setReason(item.key)}
                    className={`w-full min-h-[44px] rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-rose-500 bg-rose-500/10'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-[var(--ps-accent)]/60'
                    }`}
                  >
                    <p className="text-xs font-bold text-[var(--ps-text)]">
                      {item.label}
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      {item.helper}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="listing-issue-note"
              className="block text-xs font-bold text-[var(--ps-text)]"
            >
              Short Note{' '}
              <span className="font-normal text-[var(--ps-text-muted)]">
                (Optional)
              </span>
            </label>
            <textarea
              id="listing-issue-note"
              rows={3}
              maxLength={400}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Share any helpful details (e.g. correct landmark, new phone number, or why it looks suspicious)…"
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
          </div>

          {errorMsg && (
            <p
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300"
            >
              {errorMsg}
            </p>
          )}
        </div>
      )}
    </FormModal>
  );
}

export default ReportListingIssueModal;
