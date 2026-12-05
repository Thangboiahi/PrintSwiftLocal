'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { WorkspaceTableToolbar } from '@/components/ui/ResponsiveTableWrapper';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { toast } from '@/components/ui/ToastProvider';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { isRealHubUuid } from '@/lib/config/types';

interface ClaimRequestRow {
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

export interface BusinessClaimsQueuePanelProps {
  hubId?: string | null;
  onClaimProcessed?: () => void;
}

export function BusinessClaimsQueuePanel({
  hubId,
  onClaimProcessed,
}: BusinessClaimsQueuePanelProps) {
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [claims, setClaims] = useState<ClaimRequestRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<
    'pending' | 'approved' | 'rejected' | 'all'
  >('pending');
  const [search, setSearch] = useState('');
  const [notesByClaimId, setNotesByClaimId] = useState<Record<string, string>>(
    {}
  );
  const [busyClaimId, setBusyClaimId] = useState<string | null>(null);
  const [signedProofUrls, setSignedProofUrls] = useState<
    Record<string, string>
  >({});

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
        // Gracefully handle pre-migration state
        if (/relation .* does not exist/i.test(error.message)) {
          setClaims([]);
          return;
        }
        throw new Error(error.message);
      }

      const mapped: ClaimRequestRow[] = (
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
          claimant_name: String(r.claimant_name || 'Applicant'),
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
          status: (String(r.status || 'pending') as ClaimRequestRow['status']),
          review_note: r.review_note ? String(r.review_note) : null,
          created_at: String(r.created_at || ''),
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

  const handleOpenProof = async (claim: ClaimRequestRow) => {
    if (signedProofUrls[claim.id]) return;
    if (claim.proof_storage_path) {
      const { data, error } = await supabase.storage
        .from('kyc-documents')
        .createSignedUrl(claim.proof_storage_path, 180);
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
      toast.info('No attached proof file is available for this claim.');
    }
  };

  const handleDecision = async (
    claim: ClaimRequestRow,
    decision: 'approve' | 'reject'
  ) => {
    const note = (notesByClaimId[claim.id] || '').trim();
    if (decision === 'reject' && !note) {
      toast.error('Please enter a brief rejection note before rejecting.');
      return;
    }

    const ok = await confirm({
      title:
        decision === 'approve'
          ? `Approve Ownership Claim for "${claim.listingTitle}"?`
          : `Reject Claim for "${claim.listingTitle}"?`,
      description:
        decision === 'approve'
          ? `Ownership of "${claim.listingTitle}" will transfer immediately to ${claim.claimant_name} (${claim.claimant_phone}).`
          : `The claim from ${claim.claimant_name} will be marked rejected and the listing will remain unclaimed.`,
      impactSummary:
        decision === 'approve'
          ? [
              `New Owner: ${claim.claimant_name} (${claim.claimant_role})`,
              'Sets listings.is_unclaimed = false and claim_status = claimed',
              'Promotes visitor account to Owner role & notifies claimant',
              'Logged permanently to public.audit_logs',
            ]
          : [
              `Claimant: ${claim.claimant_name}`,
              `Review note: ${note}`,
              'Logged permanently to public.audit_logs',
            ],
      confirmLabel:
        decision === 'approve' ? 'Approve & Transfer' : 'Reject Claim',
      variant: decision === 'approve' ? 'info' : 'danger',
    });
    if (!ok) return;

    setBusyClaimId(claim.id);
    setAppStatus(
      'saving',
      decision === 'approve'
        ? 'Approving claim & transferring ownership…'
        : 'Rejecting claim…'
    );
    try {
      const { error } = await supabase.rpc('review_listing_claim_request_c2', {
        p_claim_id: claim.id,
        p_decision: decision,
        p_review_note: note || null,
      });
      if (error) throw new Error(error.message);

      toast.success(
        decision === 'approve'
          ? `Ownership of "${claim.listingTitle}" transferred to ${claim.claimant_name}.`
          : `Claim for "${claim.listingTitle}" rejected.`
      );
      setAppStatus('success', 'Business claim updated');
      void loadClaims();
      onClaimProcessed?.();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to review claim.';
      toast.error(msg);
      setAppStatus('error', msg);
    } finally {
      setBusyClaimId(null);
    }
  };

  const pendingCount = useMemo(
    () => claims.filter((c) => c.status === 'pending').length,
    [claims]
  );

  const filteredClaims = useMemo(() => {
    const q = search.trim().toLowerCase();
    return claims.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return `${c.listingTitle} ${c.listingLocality} ${c.claimant_name} ${c.claimant_phone}`
        .toLowerCase()
        .includes(q);
    });
  }, [claims, statusFilter, search]);

  return (
    <section
      data-testid="business-claims-queue-panel"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
            <Building2 className="h-4 w-4 text-[var(--ps-accent)]" />
            <span>Business Ownership Claims Queue</span>
            {pendingCount > 0 && (
              <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                {pendingCount} Pending
              </span>
            )}
          </h3>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Verify claimants before transferring ownership of unclaimed local
            business listings.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadClaims()}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* Status Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'pending', label: `Pending (${pendingCount})` },
            { id: 'approved', label: 'Approved' },
            { id: 'rejected', label: 'Rejected' },
            { id: 'all', label: `All (${claims.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`inline-flex min-h-[44px] items-center rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer ${
              statusFilter === tab.id
                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <WorkspaceTableToolbar
        searchQuery={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search by business name, locality, claimant name, or phone…"
        hasActiveFilters={Boolean(search)}
        onResetFilters={() => setSearch('')}
      />

      {isLoading ? (
        <div className="space-y-2.5">
          <div className="dd-shimmer h-28 w-full rounded-xl border border-[var(--ps-border)]" />
          <div className="dd-shimmer h-28 w-full rounded-xl border border-[var(--ps-border)]" />
        </div>
      ) : filteredClaims.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] py-8 text-center text-[var(--ps-text-muted)]">
          No {statusFilter === 'all' ? '' : statusFilter} business ownership
          claims found.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredClaims.map((claim) => {
            const isBusy = busyClaimId === claim.id;
            const proofLink = signedProofUrls[claim.id];

            return (
              <article
                key={claim.id}
                data-testid={`claim-request-card-${claim.id}`}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/listing/${encodeURIComponent(claim.listing_id)}`}
                        className="text-sm font-extrabold text-[var(--ps-text)] hover:text-[var(--ps-accent)] inline-flex items-center gap-1"
                      >
                        <span>{claim.listingTitle}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </Link>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                          claim.status === 'approved'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : claim.status === 'rejected'
                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {claim.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      {claim.listingLocality || 'Hub Listing'} · Submitted{' '}
                      {new Date(claim.created_at).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </p>
                  </div>

                  <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[10.5px] font-bold capitalize text-[var(--ps-text-muted)]">
                    Role: {claim.claimant_role.replace(/_/g, ' ')}
                  </span>
                </div>

                {/* Claimant Contact & Proof Note */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                  <div className="space-y-1">
                    <p className="font-bold text-[var(--ps-text)]">
                      {claim.claimant_name}
                    </p>
                    <p className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
                      <Phone className="h-3 w-3 shrink-0" />
                      <a
                        href={`tel:${claim.claimant_phone}`}
                        className="font-mono hover:text-[var(--ps-accent)]"
                      >
                        {claim.claimant_phone}
                      </a>
                    </p>
                    {claim.claimant_email && (
                      <p className="flex items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
                        <Mail className="h-3 w-3 shrink-0" />
                        <span className="truncate">{claim.claimant_email}</span>
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Verification Note
                    </p>
                    <p className="text-[11.5px] text-[var(--ps-text)]">
                      {claim.proof_note || 'No additional note provided.'}
                    </p>
                    {(claim.proof_storage_path || claim.proof_document_url) && (
                      <div>
                        {proofLink ? (
                          <a
                            href={proofLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ps-accent)] hover:underline"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>Open Signed Proof File (3m link) →</span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleOpenProof(claim)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-bold text-[var(--ps-accent)] cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>Load Proof Document</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Review Controls */}
                {claim.status === 'pending' ? (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={notesByClaimId[claim.id] || ''}
                      onChange={(e) =>
                        setNotesByClaimId((prev) => ({
                          ...prev,
                          [claim.id]: e.target.value,
                        }))
                      }
                      placeholder="Optional approval note / required rejection reason…"
                      className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDecision(claim, 'approve')}
                        data-testid={`approve-claim-btn-${claim.id}`}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 text-xs font-extrabold text-white disabled:opacity-55 cursor-pointer"
                      >
                        {isBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4" />
                        )}
                        <span>Approve &amp; Transfer</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDecision(claim, 'reject')}
                        data-testid={`reject-claim-btn-${claim.id}`}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/18 disabled:opacity-55 cursor-pointer"
                      >
                        <XCircle className="h-4 w-4" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  claim.review_note && (
                    <p className="flex items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                      <span>Review note: {claim.review_note}</span>
                    </p>
                  )
                )}
              </article>
            );
          })}
        </div>
      )}

      {confirmDialog}
    </section>
  );
}

export default BusinessClaimsQueuePanel;
