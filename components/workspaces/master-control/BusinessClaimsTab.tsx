'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  User,
  XCircle,
} from 'lucide-react';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import { isRealHubUuid } from '@/lib/config/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export interface BusinessClaimRecord {
  id: string;
  listing_id: string;
  hub_id: string | null;
  claimant_id: string;
  claimant_name: string;
  claimant_phone: string;
  claimant_email: string | null;
  claimant_role: string;
  proof_note: string | null;
  proof_document_url: string | null;
  proof_storage_path: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  review_note: string | null;
  created_at: string;
  reviewed_at: string | null;
  listingTitle: string;
  listingLocality: string;
  listingVertical: string;
}

export interface BusinessClaimsTabProps {
  hubId?: string | null;
  onClaimProcessed?: () => void;
}

type ClaimStatusFilter = 'pending' | 'approved' | 'rejected' | 'all';

export function BusinessClaimsTab({
  hubId,
  onClaimProcessed,
}: BusinessClaimsTabProps) {
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [claims, setClaims] = useState<BusinessClaimRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] =
    useState<ClaimStatusFilter>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [notesByClaimId, setNotesByClaimId] = useState<Record<string, string>>(
    {}
  );
  const [busyClaimId, setBusyClaimId] = useState<string | null>(null);
  const [signedProofUrls, setSignedProofUrls] = useState<
    Record<string, string>
  >({});
  const [fetchingProofId, setFetchingProofId] = useState<string | null>(null);

  const loadClaims = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      let query = supabase
        .from('listing_claim_requests')
        .select(
          'id, listing_id, hub_id, claimant_id, claimant_name, claimant_phone, claimant_email, claimant_role, proof_note, proof_document_url, proof_storage_path, status, review_note, created_at, reviewed_at, listings(id, title, locality, listing_vertical)'
        )
        .order('created_at', { ascending: false })
        .limit(100);

      if (hubId && isRealHubUuid(hubId)) {
        query = query.eq('hub_id', hubId);
      }

      const { data, error } = await query;
      if (error) {
        if (/relation .* does not exist/i.test(error.message)) {
          setClaims([]);
          return;
        }
        throw new Error(error.message);
      }

      const mapped: BusinessClaimRecord[] = (
        (data || []) as Array<Record<string, unknown>>
      ).map((r) => {
        const joined = Array.isArray(r.listings)
          ? (r.listings[0] as Record<string, unknown> | undefined)
          : (r.listings as Record<string, unknown> | undefined);

        return {
          id: String(r.id || ''),
          listing_id: String(r.listing_id || ''),
          hub_id: r.hub_id ? String(r.hub_id) : null,
          claimant_id: String(r.claimant_id || ''),
          claimant_name: String(r.claimant_name || 'Claimant'),
          claimant_phone: String(r.claimant_phone || ''),
          claimant_email: r.claimant_email ? String(r.claimant_email) : null,
          claimant_role: String(r.claimant_role || 'owner'),
          proof_note: r.proof_note ? String(r.proof_note) : null,
          proof_document_url: r.proof_document_url
            ? String(r.proof_document_url)
            : null,
          proof_storage_path: r.proof_storage_path
            ? String(r.proof_storage_path)
            : null,
          status: String(r.status || 'pending') as BusinessClaimRecord['status'],
          review_note: r.review_note ? String(r.review_note) : null,
          created_at: String(r.created_at || new Date().toISOString()),
          reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
          listingTitle: String(joined?.title || 'Business Listing'),
          listingLocality: String(joined?.locality || ''),
          listingVertical: String(joined?.listing_vertical || 'general'),
        };
      });

      setClaims(mapped);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to load business ownership claims.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [hubId]);

  useEffect(() => {
    void loadClaims();
  }, [loadClaims]);

  const handleResolveProofUrl = async (claim: BusinessClaimRecord) => {
    if (signedProofUrls[claim.id]) return;
    setFetchingProofId(claim.id);
    try {
      if (claim.proof_storage_path) {
        const { data, error } = await supabase.storage
          .from('kyc-documents')
          .createSignedUrl(claim.proof_storage_path, 300);
        if (!error && data?.signedUrl) {
          setSignedProofUrls((prev) => ({
            ...prev,
            [claim.id]: data.signedUrl,
          }));
          return;
        }
      }
      if (claim.proof_document_url) {
        setSignedProofUrls((prev) => ({
          ...prev,
          [claim.id]: claim.proof_document_url!,
        }));
      } else {
        toast.info('No proof document attached with this claim.');
      }
    } catch {
      toast.error('Could not generate proof access link.');
    } finally {
      setFetchingProofId(null);
    }
  };

  const handleDecision = async (
    claim: BusinessClaimRecord,
    decision: 'approve' | 'reject'
  ) => {
    const note = (notesByClaimId[claim.id] || '').trim();
    if (decision === 'reject' && !note) {
      toast.error('Please enter a brief review note before rejecting.');
      return;
    }

    const ok = await confirm({
      title:
        decision === 'approve'
          ? `Approve Ownership Claim for "${claim.listingTitle}"?`
          : `Reject Ownership Claim for "${claim.listingTitle}"?`,
      description:
        decision === 'approve'
          ? `Ownership of "${claim.listingTitle}" will be transferred immediately to ${claim.claimant_name} (${claim.claimant_phone}). Any other pending claims for this listing will be closed.`
          : `The claim from ${claim.claimant_name} will be marked rejected and the listing will remain unclaimed.`,
      impactSummary:
        decision === 'approve'
          ? [
              `New Owner: ${claim.claimant_name} (${claim.claimant_role})`,
              'Updates listing claim_status to claimed & assigns owner_id',
              'Sends in-app confirmation notification to claimant',
              'Permanent immutable audit log recorded',
            ]
          : [
              `Applicant: ${claim.claimant_name}`,
              `Rejection note: ${note}`,
              'Sends status notification to applicant',
            ],
      confirmLabel:
        decision === 'approve' ? 'Approve & Transfer' : 'Reject Claim',
      variant: decision === 'approve' ? 'info' : 'danger',
    });

    if (!ok) return;

    setBusyClaimId(claim.id);
    try {
      const { error } = await supabase.rpc('review_listing_claim_request_c2', {
        p_claim_id: claim.id,
        p_decision: decision,
        p_review_note: note || null,
      });

      if (error) {
        throw new Error(error.message);
      }

      toast.success(
        decision === 'approve'
          ? `Ownership of "${claim.listingTitle}" transferred to ${claim.claimant_name}.`
          : `Claim for "${claim.listingTitle}" rejected.`
      );

      void loadClaims();
      onClaimProcessed?.();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to process claim review.'
      );
    } finally {
      setBusyClaimId(null);
    }
  };

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const c of claims) {
      if (c.status === 'pending') pending += 1;
      else if (c.status === 'approved') approved += 1;
      else if (c.status === 'rejected') rejected += 1;
    }
    return {
      all: claims.length,
      pending,
      approved,
      rejected,
    };
  }, [claims]);

  const filteredClaims = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return claims.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (q) {
        const matchTitle = c.listingTitle.toLowerCase().includes(q);
        const matchName = c.claimant_name.toLowerCase().includes(q);
        const matchPhone = c.claimant_phone.includes(q);
        const matchEmail = (c.claimant_email || '').toLowerCase().includes(q);
        const matchLocality = c.listingLocality.toLowerCase().includes(q);
        if (
          !matchTitle &&
          !matchName &&
          !matchPhone &&
          !matchEmail &&
          !matchLocality
        ) {
          return false;
        }
      }
      return true;
    });
  }, [claims, statusFilter, searchQuery]);

  return (
    <div className="space-y-4">
      {confirmDialog}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[var(--ps-accent)]" />
            <h2 className="text-base font-bold text-[var(--ps-text)]">
              Business Ownership Claims
            </h2>
          </div>
          <p className="text-xs text-[var(--ps-text-muted)] mt-0.5">
            Review and adjudicate business ownership verification requests submitted by merchants.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadClaims()}
          disabled={isLoading}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-xs font-semibold text-[var(--ps-text)] transition hover:bg-[var(--ps-surface)] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
          />
          Refresh
        </button>
      </div>

      {/* Filter pills & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'pending', label: 'Pending', count: counts.pending },
              { id: 'approved', label: 'Approved', count: counts.approved },
              { id: 'rejected', label: 'Rejected', count: counts.rejected },
              { id: 'all', label: 'All', count: counts.all },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatusFilter(pill.id)}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition cursor-pointer ${
                statusFilter === pill.id
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-sm'
                  : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <span>{pill.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  statusFilter === pill.id
                    ? 'bg-black/20 text-white'
                    : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                }`}
              >
                {pill.count}
              </span>
            </button>
          ))}
        </div>

        <div className="relative min-w-[240px] max-w-sm w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ps-text-muted)] pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search business, applicant, phone…"
            className="w-full min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--ps-ring)]"
          />
        </div>
      </div>

      {/* Claims List */}
      {isLoading ? (
        <div className="space-y-3 py-4">
          <div className="dd-shimmer h-32 w-full rounded-2xl border border-[var(--ps-border)]" />
          <div className="dd-shimmer h-32 w-full rounded-2xl border border-[var(--ps-border)]" />
        </div>
      ) : filteredClaims.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center">
          <Building2 className="mx-auto h-8 w-8 text-[var(--ps-text-muted)] opacity-60 mb-2" />
          <p className="text-sm font-semibold text-[var(--ps-text)]">
            No business ownership claims found
          </p>
          <p className="text-xs text-[var(--ps-text-muted)] mt-1">
            {searchQuery || statusFilter !== 'pending'
              ? 'Try adjusting your filters or search keywords.'
              : 'New claim requests submitted by business operators will appear here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredClaims.map((claim) => {
            const isBusy = busyClaimId === claim.id;
            const isPending = claim.status === 'pending';
            const noteDraft = notesByClaimId[claim.id] ?? '';
            const resolvedProof = signedProofUrls[claim.id];
            const hasProof = Boolean(
              claim.proof_document_url || claim.proof_storage_path
            );

            return (
              <div
                key={claim.id}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 shadow-xs space-y-3.5"
              >
                {/* Top row: Business info & status */}
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/listing/${claim.listing_id}`}
                        className="text-sm font-bold text-[var(--ps-text)] hover:underline inline-flex items-center gap-1"
                      >
                        <Building2 className="h-4 w-4 text-[var(--ps-accent)]" />
                        <span>{claim.listingTitle}</span>
                        <ExternalLink className="h-3 w-3 opacity-60" />
                      </Link>
                      <span className="rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--ps-text-muted)] border border-[var(--ps-border)]">
                        {claim.listingVertical}
                      </span>
                    </div>

                    {claim.listingLocality && (
                      <p className="text-xs text-[var(--ps-text-muted)]">
                        Locality: {claim.listingLocality}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold capitalize ${
                        claim.status === 'approved'
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : claim.status === 'rejected'
                          ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {claim.status === 'approved' ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : claim.status === 'rejected' ? (
                        <XCircle className="h-3.5 w-3.5" />
                      ) : (
                        <Clock className="h-3.5 w-3.5" />
                      )}
                      {claim.status}
                    </span>
                    <span className="text-[11px] text-[var(--ps-text-muted)]">
                      {new Date(claim.created_at).toLocaleDateString()}
                    </span>
                  </div>
                </div>

                {/* Claimant Details Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 text-xs">
                  <div className="flex items-center gap-2 rounded-xl bg-[var(--ps-surface-alt)]/60 p-2.5 border border-[var(--ps-border)]">
                    <User className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[10px] text-[var(--ps-text-muted)] uppercase tracking-wider font-semibold">
                        Claimant & Role
                      </div>
                      <div className="font-semibold text-[var(--ps-text)] truncate">
                        {claim.claimant_name}{' '}
                        <span className="text-[11px] font-normal text-[var(--ps-text-muted)]">
                          ({claim.claimant_role})
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 rounded-xl bg-[var(--ps-surface-alt)]/60 p-2.5 border border-[var(--ps-border)]">
                    <Phone className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[10px] text-[var(--ps-text-muted)] uppercase tracking-wider font-semibold">
                        Contact Phone
                      </div>
                      <div className="font-semibold text-[var(--ps-text)] truncate">
                        {claim.claimant_phone || 'None provided'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 rounded-xl bg-[var(--ps-surface-alt)]/60 p-2.5 border border-[var(--ps-border)] sm:col-span-2 md:col-span-1">
                    <Mail className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[10px] text-[var(--ps-text-muted)] uppercase tracking-wider font-semibold">
                        Email Address
                      </div>
                      <div className="font-semibold text-[var(--ps-text)] truncate">
                        {claim.claimant_email || 'None on file'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Proof statement & Link */}
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/40 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ps-text-muted)] flex items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5" />
                      Verification Proof & Notes
                    </div>

                    {hasProof && (
                      <div>
                        {resolvedProof ? (
                          <a
                            href={resolvedProof}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 border border-sky-500/20 px-3 text-xs font-semibold hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            View Attached Document
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleResolveProofUrl(claim)}
                            disabled={fetchingProofId === claim.id}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-medium text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                          >
                            {fetchingProofId === claim.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <FileText className="h-3 w-3" />
                            )}
                            Load Secure Proof Link
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-[var(--ps-text)] whitespace-pre-wrap leading-relaxed">
                    {claim.proof_note || 'No additional proof notes provided by applicant.'}
                  </p>
                </div>

                {/* Existing review note if non-pending */}
                {claim.review_note && (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3 text-xs">
                    <span className="font-semibold text-[var(--ps-text)]">
                      Adjudication Note:{' '}
                    </span>
                    <span className="text-[var(--ps-text-muted)]">
                      {claim.review_note}
                    </span>
                  </div>
                )}

                {/* Review note input & Action buttons for pending claims */}
                {isPending && (
                  <div className="pt-2 border-t border-[var(--ps-border)] space-y-2">
                    <label
                      htmlFor={`note-${claim.id}`}
                      className="block text-xs font-semibold text-[var(--ps-text)]"
                    >
                      Review Decision Note{' '}
                      <span className="font-normal text-[var(--ps-text-muted)]">
                        (Required for rejection; optional for approval)
                      </span>
                    </label>
                    <input
                      id={`note-${claim.id}`}
                      type="text"
                      value={noteDraft}
                      onChange={(e) =>
                        setNotesByClaimId((prev) => ({
                          ...prev,
                          [claim.id]: e.target.value,
                        }))
                      }
                      placeholder="e.g. Verified via shop board photo and trade license…"
                      className="w-full min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--ps-ring)]"
                    />

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDecision(claim, 'reject')}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-50 dark:bg-rose-950/20 px-4 text-xs font-semibold text-rose-700 dark:text-rose-300 transition hover:bg-rose-100 cursor-pointer disabled:opacity-40"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        Reject Claim
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDecision(claim, 'approve')}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-semibold text-[var(--ps-accent-fg)] transition shadow-sm cursor-pointer disabled:opacity-40"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ShieldCheck className="h-3.5 w-3.5" />
                        )}
                        Approve Claim
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default BusinessClaimsTab;
