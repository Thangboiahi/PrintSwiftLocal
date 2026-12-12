'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  CornerDownRight,
  Flag,
  Loader2,
  LogIn,
  MessageSquareQuote,
  Pencil,
  Send,
  ShieldCheck,
  Star,
  Trash2,
  User,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { ReviewListSkeleton } from '@/components/shared/Skeletons';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormModal } from '@/components/ui/FormModal';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { useAuth } from '@/lib/auth';

export interface SupabaseReviewRow {
  id: string;
  listing_id: string;
  user_id?: string | null;
  target_owner_id?: string | null;
  reviewer_name?: string | null;
  author_name?: string | null;
  rating: number;
  comment?: string | null;
  owner_reply?: string | null;
  is_verified_customer?: boolean | null;
  verified_purchase_source?: string | null;
  is_flagged?: boolean | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ReviewSectionProps {
  listingId: string;
  listingTitle?: string;
  listingVertical?: string | null;
  isCivicRecord?: boolean;
  ownerId?: string | null;
  ownerName?: string | null;
}

type ReviewReportReason = 'spam_fake' | 'abusive_language' | 'wrong_business';

const REVIEW_REPORT_REASONS: ReadonlyArray<{
  value: ReviewReportReason;
  label: string;
  hint: string;
}> = [
  {
    value: 'spam_fake',
    label: 'Spam / Fake',
    hint: 'Bot, promotional spam, or fabricated feedback',
  },
  {
    value: 'abusive_language',
    label: 'Abusive Language',
    hint: 'Harassment, hate speech, or offensive content',
  },
  {
    value: 'wrong_business',
    label: 'Wrong Business',
    hint: 'Clearly about a different shop, venue, or property',
  },
];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ReviewSection({
  listingId,
  listingTitle,
  listingVertical = null,
  isCivicRecord = false,
  ownerId = null,
  ownerName = null,
}: ReviewSectionProps) {
  const isCivic = listingVertical === 'public_civic' || isCivicRecord === true;
  const isRealEstate = listingVertical === 'real_estate';
  // Receipt codes only exist for POS-capable verticals; hide the field elsewhere.
  const isPosCapableVertical =
    listingVertical === 'shop_catalogue' ||
    listingVertical === 'restaurant_food' ||
    listingVertical === 'print_digital';
  const validOwnerId =
    ownerId && UUID_RE.test(ownerId.trim()) ? ownerId.trim() : null;

  const [reviews, setReviews] = useState<SupabaseReviewRow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [verifiedOnly, setVerifiedOnly] = useState<boolean>(false);

  // Auth state (read-only for signed-out visitors)
  const { user: authUser, fullName: authFullName } = useAuth();
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [profileDisplayName, setProfileDisplayName] = useState<string>('');
  const resolvedUserId = currentUserId || authUser?.id || null;
  const resolvedProfileName = (profileDisplayName || authFullName || '').trim();

  // Composer / Edit state
  const [isEditingExisting, setIsEditingExisting] = useState<boolean>(false);
  const [reviewerName, setReviewerName] = useState('');
  const [rating, setRating] = useState<number>(5);
  const [hoveredStar, setHoveredStar] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  // v40-S1: Verified Counter Buyer — bill code from the POS receipt (?rc= from the review QR).
  const [receiptCode, setReceiptCode] = useState('');
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rc = new URLSearchParams(window.location.search).get('rc');
    if (rc && /^[A-Za-z0-9-]{4,40}$/.test(rc.trim())) setReceiptCode(rc.trim().toUpperCase());
  }, []);
  const [touched, setTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  // Delete confirmation state
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Report review modal state
  const [reportTarget, setReportTarget] = useState<SupabaseReviewRow | null>(
    null
  );
  const [reportReason, setReportReason] =
    useState<ReviewReportReason>('spam_fake');
  const [reportDetails, setReportDetails] = useState('');
  const [isReporting, setIsReporting] = useState(false);
  const [reportedIds, setReportedIds] = useState<Record<string, boolean>>({});
  const [reportFeedback, setReportFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let active = true;

    const hydrateAuth = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!active) return;
        const uid = session?.user?.id ?? null;
        setCurrentUserId(uid);
        if (uid) {
          const metaName =
            (session?.user?.user_metadata?.full_name as string | undefined) ||
            (session?.user?.user_metadata?.name as string | undefined) ||
            '';
          if (metaName.trim()) {
            setProfileDisplayName(metaName.trim());
            setReviewerName((prev) => (prev.trim() ? prev : metaName.trim()));
          }
          const { data: prof } = await supabase
            .from('profiles')
            .select('full_name')
            .eq('id', uid)
            .maybeSingle();
          if (active && prof?.full_name && String(prof.full_name).trim()) {
            const pName = String(prof.full_name).trim();
            setProfileDisplayName(pName);
            setReviewerName((prev) => (prev.trim() ? prev : pName));
          }
        }
      } catch {
        // non-blocking
      }
    };

    void hydrateAuth();
    const { data: sub } = supabase.auth.onAuthStateChange((_ev, session) => {
      if (!active) return;
      const uid = session?.user?.id ?? null;
      setCurrentUserId(uid);
      const metaName =
        (session?.user?.user_metadata?.full_name as string | undefined) ||
        (session?.user?.user_metadata?.name as string | undefined) ||
        '';
      if (uid && metaName.trim()) {
        setProfileDisplayName((prev) => prev || metaName.trim());
        setReviewerName((prev) => (prev.trim() ? prev : metaName.trim()));
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const loadReviews = useCallback(async () => {
    if (isCivic || !listingId) {
      setIsLoading(false);
      return;
    }

    if (!isSupabaseConfigured()) {
      setReviews([]);
      setIsLoading(false);
      return;
    }

    try {
      // On Real Estate listings, aggregate reviews attached to the listed agency / owner
      // so buyer trust carries across the agent/owner's portfolio even after a plot sells.
      let data: unknown[] | null = null;
      let errMsg: string | null = null;

      if (isRealEstate && validOwnerId) {
        const res = await supabase
          .from('reviews')
          .select('*')
          .or(`listing_id.eq.${listingId},target_owner_id.eq.${validOwnerId}`)
          .order('created_at', { ascending: false })
          .limit(100);
        if (res.error) {
          // Graceful fallback if target_owner_id migration hasn't been applied yet
          const fallbackRes = await supabase
            .from('reviews')
            .select('*')
            .eq('listing_id', listingId)
            .order('created_at', { ascending: false })
            .limit(100);
          if (fallbackRes.error) {
            errMsg = fallbackRes.error.message;
          } else {
            data = fallbackRes.data;
          }
        } else {
          data = res.data;
        }
      } else {
        const res = await supabase
          .from('reviews')
          .select('*')
          .eq('listing_id', listingId)
          .order('created_at', { ascending: false })
          .limit(100);
        if (res.error) {
          errMsg = res.error.message;
        } else {
          data = res.data;
        }
      }

      if (errMsg) {
        throw new Error(errMsg);
      }

      const dbReviews = Array.isArray(data) ? (data as SupabaseReviewRow[]) : [];
      setReviews(dbReviews);
      setFetchError(null);
    } catch (err) {
      setFetchError(
        err instanceof Error ? err.message : 'Unable to load reviews.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [isCivic, isRealEstate, listingId, validOwnerId]);

  useEffect(() => {
    let active = true;
    async function initReviews() {
      await Promise.resolve();
      if (!active) return;
      await loadReviews();
    }
    void initReviews();
    return () => {
      active = false;
    };
  }, [loadReviews]);

  const myExistingReview = useMemo(
    () =>
      resolvedUserId
        ? reviews.find(
            (r) => r.user_id === resolvedUserId && r.listing_id === listingId
          ) ?? null
        : null,
    [resolvedUserId, listingId, reviews]
  );

  const isOwnListing = Boolean(
    resolvedUserId && validOwnerId && resolvedUserId === validOwnerId
  );

  const verifiedCount = useMemo(
    () => reviews.filter((r) => Boolean(r.is_verified_customer)).length,
    [reviews]
  );

  const visibleReviews = useMemo(() => {
    if (!verifiedOnly) return reviews;
    return reviews.filter((r) => Boolean(r.is_verified_customer));
  }, [reviews, verifiedOnly]);

  const averageRating = useMemo(() => {
    if (reviews.length === 0) return 0;
    const total = reviews.reduce(
      (sum, r) => sum + (Number(r.rating) || 0),
      0
    );
    return Number((total / reviews.length).toFixed(1));
  }, [reviews]);

  const starBreakdown = useMemo(() => {
    const counts: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    for (const r of reviews) {
      const clamped = Math.min(5, Math.max(1, Math.round(Number(r.rating) || 5)));
      counts[clamped] = (counts[clamped] || 0) + 1;
    }
    const total = Math.max(1, reviews.length);
    return [5, 4, 3, 2, 1].map((star) => ({
      star,
      count: counts[star] || 0,
      pct: Math.round(((counts[star] || 0) / total) * 100),
    }));
  }, [reviews]);

  const startEditOwnReview = (rev: SupabaseReviewRow) => {
    setIsEditingExisting(true);
    setReviewerName(
      rev.reviewer_name || rev.author_name || resolvedProfileName || ''
    );
    setRating(Math.min(5, Math.max(1, Number(rev.rating) || 5)));
    setComment(rev.comment || '');
    setTouched(false);
    setSubmitAttempted(false);
    setSubmitError(null);
    setSubmitSuccess(null);
  };

  const handleSubmitReview = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setSubmitError(null);
    setSubmitSuccess(null);

    let activeUid = resolvedUserId;
    if (!activeUid && isSupabaseConfigured()) {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        activeUid = sessionData.session?.user?.id ?? null;
        if (!activeUid) {
          const { data: userData } = await supabase.auth.getUser();
          activeUid = userData.user?.id ?? null;
        }
        if (activeUid) {
          setCurrentUserId(activeUid);
        }
      } catch {
        // non-blocking
      }
    }

    if (!activeUid) {
      setSubmitError('Please sign in to post a review.');
      return;
    }
    if (validOwnerId && activeUid === validOwnerId) {
      setSubmitError('Business owners cannot review their own listing.');
      return;
    }

    const trimmedName = (reviewerName || resolvedProfileName).trim();
    const trimmedComment = comment.trim();

    if (!trimmedName || !trimmedComment) {
      setSubmitError('Please enter your name and write a brief review comment.');
      return;
    }

    if (rating < 1 || rating > 5) {
      setSubmitError('Please select a star rating between 1 and 5.');
      return;
    }

    setIsSubmitting(true);

    try {
      if (!isSupabaseConfigured()) {
        throw new Error('Backend is not configured right now.');
      }

      const cleanReceipt = receiptCode.trim().toUpperCase();
      if (cleanReceipt) {
        const { data: vRes, error: vErr } = await supabase.rpc('submit_verified_counter_review', {
          p_listing_id: listingId,
          p_rating: rating,
          p_comment: trimmedComment,
          p_reviewer_name: trimmedName,
          p_receipt_code: cleanReceipt,
        });
        const v = (vRes ?? {}) as { ok?: boolean; error?: string; review_id?: string };
        if (vErr || !v.ok) {
          throw new Error(vErr?.message || v.error || 'That bill code could not be verified.');
        }
      }

      // Prefer Phase I-4 atomic 1-review-per-user upsert RPC (server computes is_verified_customer)
      const { data: rpcRow, error: rpcErr } = cleanReceipt
        ? await supabase.from('reviews').select('*').eq('listing_id', listingId).eq('user_id', activeUid).maybeSingle()
        : await supabase.rpc(
        'upsert_my_listing_review_i4',
        {
          p_listing_id: listingId,
          p_rating: rating,
          p_comment: trimmedComment,
          p_reviewer_name: trimmedName,
        }
      );

      let savedRow: SupabaseReviewRow | null = null;
      const rawRpc = Array.isArray(rpcRow) ? (rpcRow[0] ?? null) : rpcRow;
      const isRpcMissing = Boolean(
        rpcErr &&
          (rpcErr.code === 'PGRST202' ||
            rpcErr.code === '42883' ||
            /upsert_my_listing_review_i4/i.test(rpcErr.message || ''))
      );

      if (!rpcErr && rawRpc && typeof rawRpc === 'object') {
        savedRow = rawRpc as SupabaseReviewRow;
      } else if (rpcErr && !isRpcMissing) {
        throw new Error(rpcErr.message);
      } else if (myExistingReview) {
        // Pre-migration fallback update
        const { data, error } = await supabase
          .from('reviews')
          .update({
            reviewer_name: trimmedName,
            author_name: trimmedName,
            rating,
            comment: trimmedComment,
          })
          .eq('id', myExistingReview.id)
          .select('*')
          .maybeSingle();
        if (error) throw new Error(error.message);
        savedRow = (data as SupabaseReviewRow | null) ?? null;
      } else {
        // Pre-migration fallback insert (with user_id for RLS WITH CHECK and 23505 upsert fallback)
        const { data, error } = await supabase
          .from('reviews')
          .insert({
            listing_id: listingId,
            user_id: activeUid,
            reviewer_name: trimmedName,
            author_name: trimmedName,
            rating,
            comment: trimmedComment,
            target_owner_id: validOwnerId,
          })
          .select('*')
          .maybeSingle();
        if (error) {
          if (error.code === '23505') {
            const { data: updatedData, error: updateErr } = await supabase
              .from('reviews')
              .update({
                reviewer_name: trimmedName,
                author_name: trimmedName,
                rating,
                comment: trimmedComment,
              })
              .eq('listing_id', listingId)
              .eq('user_id', activeUid)
              .select('*')
              .maybeSingle();
            if (updateErr) throw new Error(updateErr.message);
            savedRow = (updatedData as SupabaseReviewRow | null) ?? null;
          } else {
            throw new Error(
              /row-level security/i.test(error.message)
                ? 'Business owners cannot review their own listing.'
                : error.message
            );
          }
        } else {
          savedRow = (data as SupabaseReviewRow | null) ?? null;
        }
      }

      if (!savedRow) {
        const { data: fetchedMine } = await supabase
          .from('reviews')
          .select('*')
          .eq('listing_id', listingId)
          .eq('user_id', activeUid)
          .maybeSingle();
        if (fetchedMine) {
          savedRow = fetchedMine as SupabaseReviewRow;
        }
      }

      if (savedRow) {
        setReviews((prev) => [
          savedRow!,
          ...prev.filter((r) => r.id !== savedRow!.id),
        ]);
      } else {
        await loadReviews();
      }

      setIsEditingExisting(false);
      setTouched(false);
      setSubmitAttempted(false);
      setSubmitSuccess(
        myExistingReview
          ? 'Your review has been updated.'
          : 'Thank you! Your review has been published.'
      );
      emitBadgesRefresh();
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to submit your review right now. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDeleteOwnReview = async () => {
    if (!deleteTargetId || isDeleting) return;
    setIsDeleting(true);
    try {
      const { error } = await supabase
        .from('reviews')
        .delete()
        .eq('id', deleteTargetId);
      if (error) throw new Error(error.message);
      setReviews((prev) => prev.filter((r) => r.id !== deleteTargetId));
      setDeleteTargetId(null);
      setIsEditingExisting(false);
      setComment('');
      setRating(5);
      setSubmitSuccess('Your review was deleted.');
      emitBadgesRefresh();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Could not delete review.'
      );
      setDeleteTargetId(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSubmitReviewReport = async () => {
    if (!reportTarget || isReporting) return;
    setIsReporting(true);
    setReportFeedback(null);
    try {
      const { error } = await supabase.rpc('report_review_i4', {
        p_review_id: reportTarget.id,
        p_reason: reportReason,
        p_details: reportDetails.trim() || null,
      });
      if (error) {
        // Pre-migration fallback
        const fb = await supabase.rpc('flag_listing_review', {
          p_review_id: reportTarget.id,
          p_reason: `${reportReason}${reportDetails.trim() ? `: ${reportDetails.trim()}` : ''}`,
        });
        if (fb.error) throw new Error(error.message);
      }
      setReportedIds((prev) => ({ ...prev, [reportTarget.id]: true }));
      setReportFeedback(
        'Thank you — this review has been sent to our moderation team for verification.'
      );
      setReportTarget(null);
      setReportDetails('');
      setReportReason('spam_fake');
      emitBadgesRefresh();
    } catch (err) {
      setReportFeedback(
        err instanceof Error ? err.message : 'Unable to submit report right now.'
      );
    } finally {
      setIsReporting(false);
    }
  };

  // Civic / public listings never display community reviews
  if (isCivic) {
    return null;
  }

  const showComposer =
    Boolean(resolvedUserId) &&
    !isOwnListing &&
    (!myExistingReview || isEditingExisting);

  return (
    <section
      id="reviews"
      data-testid="listing-review-section"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-6 shadow-xs space-y-6"
    >
      {/* Header & Star Breakdown */}
      <div className="space-y-4 border-b border-[var(--ps-border)] pb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <MessageSquareQuote className="h-5 w-5 text-amber-500" />
              <h2 className="text-base font-bold text-[var(--ps-text)]">
                {isRealEstate
                  ? 'Agency & Owner Reviews'
                  : 'Community Reviews & Ratings'}
              </h2>
            </div>
            <p className="text-xs text-[var(--ps-text-muted)]">
              {isRealEstate
                ? `Verified buyer & tenant feedback across ${ownerName || 'this agent / owner'}'s property listings`
                : listingTitle
                  ? `Public feedback and owner responses for ${listingTitle}`
                  : 'Verified customer reviews and business replies'}
            </p>
          </div>

          {/* Average Rating Summary */}
          <div
            data-testid="review-average-summary"
            className="flex items-center gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-2.5"
          >
            <div className="flex items-center gap-1 text-amber-500">
              <Star className="h-5 w-5 fill-amber-400 text-amber-500" />
              <span className="text-lg font-extrabold text-[var(--ps-text)] tabular-nums">
                {reviews.length > 0 ? averageRating.toFixed(1) : '—'}
              </span>
            </div>
            <div className="text-xs text-[var(--ps-text-muted)] border-l border-[var(--ps-border)] pl-3">
              <div className="font-bold text-[var(--ps-text)]">
                {reviews.length} {reviews.length === 1 ? 'Review' : 'Reviews'}
              </div>
              <div className="text-[11px]">
                {verifiedCount > 0
                  ? `${verifiedCount} Verified Customer${verifiedCount === 1 ? '' : 's'}`
                  : 'Community Rating'}
              </div>
            </div>
          </div>
        </div>

        {/* 5★ to 1★ Star Breakdown Bar */}
        {reviews.length > 0 && (
          <div
            data-testid="review-star-breakdown"
            className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 sm:grid-cols-5 sm:gap-3"
          >
            {starBreakdown.map((row) => (
              <div key={row.star} className="flex items-center gap-2 text-[11px]">
                <span className="inline-flex w-8 shrink-0 items-center gap-0.5 font-bold text-[var(--ps-text)] tabular-nums">
                  {row.star}
                  <Star className="h-3 w-3 fill-amber-400 text-amber-500" />
                </span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--ps-surface-alt)]">
                  <div
                    className="h-full rounded-full bg-amber-400 transition-all"
                    style={{ width: `${row.pct}%` }}
                  />
                </div>
                <span className="w-7 shrink-0 text-right font-mono text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                  {row.count}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Verified Only filter chip (shown whenever verified reviews exist) */}
        {verifiedCount > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setVerifiedOnly(false)}
              className={`min-h-[44px] inline-flex items-center rounded-xl border px-3.5 text-xs font-bold transition cursor-pointer ${
                !verifiedOnly
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              All Reviews ({reviews.length})
            </button>
            <button
              type="button"
              data-testid="reviews-verified-only-chip"
              onClick={() => setVerifiedOnly((prev) => !prev)}
              className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition cursor-pointer ${
                verifiedOnly
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Verified Only ({verifiedCount})</span>
            </button>
          </div>
        )}
      </div>

      {reportFeedback && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-medium text-emerald-700 dark:text-emerald-300"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{reportFeedback}</span>
        </div>
      )}

      {/* Reviews List */}
      <div className="space-y-4">
        {isLoading ? (
          <ReviewListSkeleton count={2} />
        ) : fetchError ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{fetchError}</span>
          </div>
        ) : visibleReviews.length === 0 ? (
          <div
            data-testid="reviews-empty-state"
            className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]"
          >
            {verifiedOnly
              ? 'No verified customer reviews yet.'
              : 'No reviews yet for this listing. Share your experience once you have visited or ordered!'}
          </div>
        ) : (
          <div className="space-y-3" data-testid="reviews-list">
            {visibleReviews.map((rev) => {
              const displayName =
                rev.reviewer_name || rev.author_name || 'Community Member';
              const starCount = Math.min(5, Math.max(1, Number(rev.rating) || 5));
              const isMine = Boolean(resolvedUserId && rev.user_id === resolvedUserId);
              const isVerifiedCustomer = Boolean(rev.is_verified_customer);
              const isAlreadyReported = Boolean(reportedIds[rev.id]);
              const formattedDate = rev.created_at
                ? new Date(rev.created_at).toLocaleDateString('en-IN', {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                    timeZone: 'Asia/Kolkata',
                  })
                : 'Recently';

              return (
                <article
                  key={rev.id}
                  data-testid={`review-card-${rev.id}`}
                  className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--ps-surface-alt)] text-[var(--ps-accent)] font-bold">
                        <User className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-[var(--ps-text)] truncate">
                            {displayName}
                          </span>
                          {isVerifiedCustomer && (
                            <span
                              data-testid={`review-verified-badge-${rev.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"
                            >
                              <ShieldCheck className="h-3 w-3 shrink-0" />
                              <span>{rev.verified_purchase_source === 'pos_counter' ? 'Verified Counter Buyer' : 'Verified Customer'}</span>
                            </span>
                          )}
                          {isMine && (
                            <span className="rounded-md bg-[var(--ps-accent)]/12 px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                              Your Review
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-[var(--ps-text-muted)]">
                          {formattedDate}
                          {isRealEstate && rev.listing_id !== listingId
                            ? ' · Agency Portfolio Review'
                            : ''}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div
                        className="flex items-center gap-0.5"
                        aria-label={`Rated ${starCount} out of 5 stars`}
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star
                            key={n}
                            className={`h-3.5 w-3.5 ${
                              n <= starCount
                                ? 'fill-amber-400 text-amber-500'
                                : 'text-slate-300 dark:text-slate-700'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  {rev.comment && (
                    <p className="text-xs leading-relaxed text-[var(--ps-text)]">
                      {rev.comment}
                    </p>
                  )}

                  {/* Owner Reply Block */}
                  {rev.owner_reply && (
                    <div
                      data-testid={`owner-reply-${rev.id}`}
                      className="mt-2 rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-surface)] p-3.5 pl-4 space-y-1"
                    >
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-accent)]">
                        <CornerDownRight className="h-3.5 w-3.5 shrink-0" />
                        <span>Listing Owner Response</span>
                      </div>
                      <p className="text-xs leading-relaxed text-[var(--ps-text)]">
                        {rev.owner_reply}
                      </p>
                    </div>
                  )}

                  {/* Footer Actions: Edit/Delete for own review, subtle Report for others */}
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {isMine ? (
                      <>
                        <button
                          type="button"
                          onClick={() => startEditOwnReview(rev)}
                          data-testid={`review-edit-btn-${rev.id}`}
                          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-[11px] font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTargetId(rev.id)}
                          data-testid={`review-delete-btn-${rev.id}`}
                          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/8 px-3 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete</span>
                        </button>
                      </>
                    ) : resolvedUserId ? (
                      <button
                        type="button"
                        disabled={isAlreadyReported}
                        onClick={() => {
                          setReportTarget(rev);
                          setReportReason('spam_fake');
                          setReportDetails('');
                        }}
                        data-testid={`review-report-btn-${rev.id}`}
                        className="min-h-[44px] inline-flex items-center gap-1 rounded-xl px-2.5 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] disabled:opacity-50 cursor-pointer"
                      >
                        <Flag className="h-3 w-3" />
                        <span>{isAlreadyReported ? 'Reported' : 'Report'}</span>
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Review Composer / Signed-Out Read-Only Prompt */}
      <div className="border-t border-[var(--ps-border)] pt-5">
        {!resolvedUserId ? (
          <div
            data-testid="review-signin-prompt"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4"
          >
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-[var(--ps-text)]">
                Sign in to write a review
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Verified orders, bookings, and approved site visits automatically earn a Verified Customer badge.
              </p>
            </div>
            <Link
              href={`/login?next=${encodeURIComponent(`/listing/${listingId}#reviews`)}`}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Sign in to write a review</span>
            </Link>
          </div>
        ) : isOwnListing ? (
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 text-xs text-[var(--ps-text-muted)]">
            You manage this listing. Owners and staff can publish official replies from the Reviews Manager tab in your Workspace.
          </div>
        ) : !showComposer && myExistingReview ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-4">
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-[var(--ps-text)]">
                You&apos;ve reviewed this listing ({myExistingReview.rating}/5 ★)
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Each account can keep 1 review per listing and update it anytime.
              </p>
            </div>
            <button
              type="button"
              onClick={() => startEditOwnReview(myExistingReview)}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit My Review</span>
            </button>
          </div>
        ) : (
          <>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[var(--ps-text)]">
                {myExistingReview ? 'Edit Your Review' : 'Write a Review'}
              </h3>
              {isEditingExisting && (
                <button
                  type="button"
                  onClick={() => setIsEditingExisting(false)}
                  className="min-h-[44px] rounded-xl px-3 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <form
              onSubmit={handleSubmitReview}
              className="space-y-4 text-xs"
              noValidate
            >
              {submitAttempted && submitError && (
                <div
                  role="alert"
                  data-testid="review-submit-error"
                  className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs font-medium text-rose-700 dark:text-rose-300"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              {submitSuccess && (
                <div
                  role="status"
                  data-testid="review-submit-success"
                  className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{submitSuccess}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="review-reviewer-name"
                    className="block font-bold text-[var(--ps-text)]"
                  >
                    Your Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="review-reviewer-name"
                    type="text"
                    required
                    value={reviewerName}
                    onChange={(e) => {
                      setReviewerName(e.target.value);
                      setTouched(true);
                    }}
                    onBlur={() => setTouched(true)}
                    placeholder="e.g., Lunminlal Kipgen"
                    disabled={isSubmitting}
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)] disabled:opacity-60"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block font-bold text-[var(--ps-text)]">
                    Star Rating (1–5) <span className="text-rose-500">*</span>
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Select a star rating from 1 to 5"
                    className="flex items-center gap-1.5"
                  >
                    {[1, 2, 3, 4, 5].map((starValue) => {
                      const activeValue = hoveredStar ?? rating;
                      const isFilled = starValue <= activeValue;
                      return (
                        <button
                          key={starValue}
                          type="button"
                          role="radio"
                          aria-checked={rating === starValue}
                          aria-label={`Rate ${starValue} star${starValue > 1 ? 's' : ''}`}
                          data-testid={`review-star-btn-${starValue}`}
                          onClick={() => setRating(starValue)}
                          onMouseEnter={() => setHoveredStar(starValue)}
                          onMouseLeave={() => setHoveredStar(null)}
                          disabled={isSubmitting}
                          className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] transition hover:border-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] cursor-pointer"
                        >
                          <Star
                            className={`h-4 w-4 transition-colors ${
                              isFilled
                                ? 'fill-amber-400 text-amber-500'
                                : 'text-slate-300 dark:text-slate-600'
                            }`}
                          />
                        </button>
                      );
                    })}
                    <span className="ml-1.5 text-xs font-bold text-[var(--ps-text)] tabular-nums">
                      {rating} / 5
                    </span>
                  </div>
                </div>
              </div>

              {isPosCapableVertical && (
              <div className="space-y-1.5">
                <label htmlFor="review-receipt-code" className="block font-bold text-[var(--ps-text)]">
                  Bill / receipt code <span className="font-normal text-[var(--ps-text-muted)]">(optional — earns a Verified Counter Buyer badge)</span>
                </label>
                <input
                  id="review-receipt-code"
                  value={receiptCode}
                  onChange={(e) => setReceiptCode(e.target.value.toUpperCase().slice(0, 40))}
                  placeholder="e.g. RCPT-8F2K1A"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={isSubmitting}
                  data-testid="review-receipt-code-input"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 font-mono text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)] disabled:opacity-60"
                />
              </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="review-comment"
                  className="block font-bold text-[var(--ps-text)]"
                >
                  Your Review <span className="text-rose-500">*</span>
                </label>
                <textarea
                  id="review-comment"
                  rows={3}
                  required
                  value={comment}
                  onChange={(e) => {
                    setComment(e.target.value);
                    setTouched(true);
                  }}
                  onBlur={() => setTouched(true)}
                  placeholder="Share details about your visit, service quality, or responsiveness..."
                  disabled={isSubmitting}
                  className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)] disabled:opacity-60"
                />
                {touched && !comment.trim() && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    Please write a short comment before publishing.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end pt-1">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  data-testid="review-submit-btn"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] px-5 py-2.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] disabled:opacity-60 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Saving Review...</span>
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      <span>
                        {myExistingReview ? 'Update Review' : 'Submit Review'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </>
        )}
      </div>

      {/* Delete Own Review Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(deleteTargetId)}
        variant="danger"
        title="Delete your review?"
        description="Your rating and comment will be permanently removed from this listing."
        confirmLabel="Delete Review"
        loading={isDeleting}
        onConfirm={() => void handleConfirmDeleteOwnReview()}
        onCancel={() => {
          if (!isDeleting) setDeleteTargetId(null);
        }}
      />

      {/* Report Review Modal */}
      <FormModal
        isOpen={Boolean(reportTarget)}
        title="Report Review"
        subtitle="Send this review to DD oodle Moderation. Honest negative reviews are never silently removed."
        isDirty={Boolean(reportDetails.trim())}
        isValid={Boolean(reportReason)}
        submitLabel="Submit Report"
        isSubmitting={isReporting}
        onSubmit={() => void handleSubmitReviewReport()}
        onClose={() => {
          if (!isReporting) setReportTarget(null);
        }}
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <span className="block text-xs font-bold text-[var(--ps-text)]">
              Why are you reporting this review?
            </span>
            <div className="space-y-2">
              {REVIEW_REPORT_REASONS.map((opt) => {
                const selected = reportReason === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setReportReason(opt.value)}
                    className={`min-h-[44px] w-full rounded-xl border p-3 text-left transition cursor-pointer ${
                      selected
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-[var(--ps-accent)]/50'
                    }`}
                  >
                    <p className="text-xs font-bold text-[var(--ps-text)]">
                      {opt.label}
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      {opt.hint}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="review-report-note"
              className="block text-xs font-bold text-[var(--ps-text)]"
            >
              Additional context (optional)
            </label>
            <textarea
              id="review-report-note"
              rows={3}
              maxLength={500}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Add any helpful detail for our moderators..."
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
          </div>
        </div>
      </FormModal>
    </section>
  );
}

export default ReviewSection;
