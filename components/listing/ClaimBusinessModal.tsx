'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  FileCheck2,
  Loader2,
  LogIn,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import {
  useStagedMedia,
  discardStagedStoragePaths,
} from '@/hooks/useStagedMedia';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import {
  PhoneInput,
  isValidCountryPhone,
  normalizePhoneToE164,
} from '@/components/ui/PhoneInput';
import { toast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export interface ClaimBusinessBannerAndModalProps {
  listingId: string;
  listingTitle: string;
  hubId?: string | null;
  ownerId?: string | null;
  isUnclaimed?: boolean | null;
  claimStatus?: string | null;
  isCivicRecord?: boolean;
}

const CLAIMANT_ROLE_OPTIONS: CustomSelectOption[] = [
  {
    value: 'owner',
    label: 'Business Owner / Proprietor',
    description: 'Primary legal owner of this business',
  },
  {
    value: 'co_owner',
    label: 'Co-Owner / Partner',
    description: 'Joint owner or registered partner',
  },
  {
    value: 'manager',
    label: 'Authorized Manager',
    description: 'Store or branch manager authorized by the owner',
  },
  {
    value: 'representative',
    label: 'Authorized Representative',
    description: 'Official spokesperson or family representative',
  },
];

export function ClaimBusinessBannerAndModal({
  listingId,
  listingTitle,
  hubId,
  ownerId,
  isUnclaimed,
  claimStatus,
  isCivicRecord = false,
}: ClaimBusinessBannerAndModalProps) {
  const isHydrated = useHydrated();
  const { user, fullName } = useAuth();

  const [isOpen, setIsOpen] = useState(false);
  const [claimSubmitted, setClaimSubmitted] = useState(false);

  const [claimantName, setClaimantName] = useState(fullName || '');
  const [claimantPhone, setClaimantPhone] = useState('');
  const [claimantEmail, setClaimantEmail] = useState(user?.email || '');
  const [claimantRole, setClaimantRole] = useState('owner');
  const [proofNote, setProofNote] = useState('');

  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const stagedProof = useStagedMedia({ preset: 'kyc', maxFiles: 1 });

  const handleClose = () => {
    if (isSubmitting) return;
    setIsOpen(false);
  };

  useModalLock(isOpen, handleClose);

  const normalizedClaimStatus = (claimStatus || '').toLowerCase();
  const isEligibleUnclaimed =
    !isCivicRecord &&
    (Boolean(isUnclaimed) ||
      normalizedClaimStatus === 'unclaimed' ||
      normalizedClaimStatus === 'claim_pending' ||
      !ownerId);

  const isAlreadyOwner = Boolean(user?.id && ownerId && user.id === ownerId);

  const fieldErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (claimantName.trim().length < 2) {
      errs.claimantName = 'Enter your full name (at least 2 characters).';
    }
    if (!claimantPhone.trim() || !isValidCountryPhone(claimantPhone)) {
      errs.claimantPhone = 'Enter a valid +91 / E.164 contact phone number.';
    }
    if (
      claimantEmail.trim() &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claimantEmail.trim())
    ) {
      errs.claimantEmail = 'Enter a valid email address or leave it blank.';
    }
    if (proofNote.trim().length < 10) {
      errs.proofNote =
        'Share a short note (10+ characters) explaining how we can verify your ownership.';
    }
    return errs;
  }, [claimantName, claimantPhone, claimantEmail, proofNote]);

  const showError = (key: string) =>
    Boolean((touched[key] || submitAttempted) && fieldErrors[key]);

  if (!isEligibleUnclaimed || isAlreadyOwner) {
    return null;
  }

  const openModal = () => {
    setClaimantName((prev) => prev || fullName || '');
    setClaimantEmail((prev) => prev || user?.email || '');
    setSubmitError(null);
    setSubmitAttempted(false);
    setTouched({});
    setIsOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setSubmitError(null);

    if (Object.keys(fieldErrors).length > 0) {
      return;
    }

    if (!isSupabaseConfigured()) {
      setSubmitError('Live database connection is not configured.');
      return;
    }

    setIsSubmitting(true);
    let uploadedPaths: string[] = [];
    let sessionToken: string | undefined;

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      sessionToken = session?.access_token;

      let proofUrl: string | null = null;
      let proofStoragePath: string | null = null;

      if (stagedProof.items.length > 0) {
        const uploaded = await stagedProof.uploadAll({
          entityType: 'kyc_document',
          entityId: listingId,
          hubId: hubId || undefined,
          retentionClass: 'ephemeral_ttl',
          ttlDays: 30,
          accessToken: sessionToken,
        });
        uploadedPaths = uploaded.storagePaths;
        proofUrl = uploaded.urls[0] || null;
        proofStoragePath = uploaded.storagePaths[0] || null;
      }

      const { error } = await supabase.rpc('submit_listing_claim_request_c2', {
        p_listing_id: listingId,
        p_claimant_name: claimantName.trim(),
        p_claimant_phone: normalizePhoneToE164(claimantPhone),
        p_claimant_email: claimantEmail.trim() || null,
        p_claimant_role: claimantRole || 'owner',
        p_proof_note: proofNote.trim(),
        p_proof_document_url: proofUrl,
        p_proof_storage_path: proofStoragePath,
      });

      if (error) {
        if (uploadedPaths.length > 0) {
          await discardStagedStoragePaths(uploadedPaths, sessionToken);
        }
        throw new Error(error.message);
      }

      stagedProof.clearAll();
      setClaimSubmitted(true);
      toast.success('Ownership claim submitted for Hub verification!');
    } catch (err) {
      if (uploadedPaths.length > 0) {
        await discardStagedStoragePaths(uploadedPaths, sessionToken);
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to submit your business claim right now.';
      setSubmitError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <section
        data-testid="claim-business-banner"
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
            <Building2 className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-[var(--ps-text)]">
              {claimSubmitted
                ? 'Ownership claim submitted'
                : normalizedClaimStatus === 'claim_pending'
                  ? 'Ownership verification in progress'
                  : 'Own this business? Claim it'}
            </p>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              {claimSubmitted
                ? 'Our local Hub Manager will verify your details and unlock your Owner Workspace.'
                : 'Verify your ownership to edit timings, respond to reviews, and enable online orders or bookings.'}
            </p>
          </div>
        </div>

        {claimSubmitted ? (
          <span className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            <span>Claim Pending Review</span>
          </span>
        ) : (
          <button
            type="button"
            onClick={openModal}
            data-testid="open-claim-business-btn"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-4 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/18 transition-colors cursor-pointer shrink-0"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>Claim Business</span>
          </button>
        )}
      </section>

      {isHydrated &&
        isOpen &&
        createPortal(
          <AnimatePresence>
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="claim-business-modal-title"
              data-testid="claim-business-modal"
              onClick={handleClose}
              className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
            >
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.98 }}
                transition={{ duration: 0.18 }}
                onClick={(e) => e.stopPropagation()}
                className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] px-5 py-4">
                  <div className="min-w-0">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent)]">
                      Business Verification
                    </p>
                    <h2
                      id="claim-business-modal-title"
                      className="text-base font-black text-[var(--ps-text)] truncate"
                    >
                      Claim {listingTitle}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={handleClose}
                    aria-label="Close claim business modal"
                    className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4">
                  {!user ? (
                    <div className="space-y-4 py-4 text-center">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                        <LogIn className="h-6 w-6" />
                      </div>
                      <div className="space-y-1">
                        <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                          Sign in to claim this business
                        </h3>
                        <p className="text-xs text-[var(--ps-text-muted)]">
                          Once verified by your Hub Manager, ownership of{' '}
                          <strong className="text-[var(--ps-text)]">
                            {listingTitle}
                          </strong>{' '}
                          will be linked directly to your DD oodle account.
                        </p>
                      </div>
                      <div className="flex justify-center gap-2 pt-1">
                        <Link
                          href={`/login?next=${encodeURIComponent(`/listing/${listingId}`)}`}
                          onClick={handleClose}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-extrabold text-[var(--ps-accent-fg)]"
                        >
                          <LogIn className="h-4 w-4" />
                          <span>Sign In / Register</span>
                        </Link>
                      </div>
                    </div>
                  ) : claimSubmitted ? (
                    <div className="space-y-3 py-4 text-center">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="h-6 w-6" />
                      </div>
                      <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                        Claim Request Received
                      </h3>
                      <p className="text-xs text-[var(--ps-text-muted)]">
                        Your verification details for{' '}
                        <strong className="text-[var(--ps-text)]">
                          {listingTitle}
                        </strong>{' '}
                        have been queued for our Hub Manager. We will notify you
                        as soon as ownership is transferred.
                      </p>
                      <button
                        type="button"
                        onClick={handleClose}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-extrabold text-[var(--ps-accent-fg)] cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                  ) : (
                    <form
                      id="claim-business-form"
                      onSubmit={(e) => void handleSubmit(e)}
                      className="space-y-3.5 text-xs"
                      noValidate
                    >
                      <div>
                        <label
                          htmlFor="claim-name-input"
                          className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]"
                        >
                          Your Full Name *
                        </label>
                        <input
                          id="claim-name-input"
                          type="text"
                          value={claimantName}
                          onChange={(e) => setClaimantName(e.target.value)}
                          onBlur={() =>
                            setTouched((prev) => ({
                              ...prev,
                              claimantName: true,
                            }))
                          }
                          placeholder="e.g. Thangboi Haokip"
                          className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-medium text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                        {showError('claimantName') && (
                          <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            {fieldErrors.claimantName}
                          </p>
                        )}
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]">
                          Verification Phone Number *
                        </label>
                        <PhoneInput
                          value={claimantPhone}
                          onChange={(val) => {
                            setClaimantPhone(val);
                            setTouched((prev) => ({
                              ...prev,
                              claimantPhone: true,
                            }));
                          }}
                          placeholder="98620 00000"
                        />
                        {showError('claimantPhone') && (
                          <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            {fieldErrors.claimantPhone}
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]">
                            Your Role *
                          </label>
                          <CustomSelectModal
                            label="Select Your Role"
                            hideLabel
                            value={claimantRole}
                            options={CLAIMANT_ROLE_OPTIONS}
                            onChange={setClaimantRole}
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="claim-email-input"
                            className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]"
                          >
                            Contact Email (Optional)
                          </label>
                          <input
                            id="claim-email-input"
                            type="email"
                            value={claimantEmail}
                            onChange={(e) => setClaimantEmail(e.target.value)}
                            onBlur={() =>
                              setTouched((prev) => ({
                                ...prev,
                                claimantEmail: true,
                              }))
                            }
                            placeholder="owner@example.com"
                            className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-medium text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                          />
                          {showError('claimantEmail') && (
                            <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              {fieldErrors.claimantEmail}
                            </p>
                          )}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="claim-proof-note"
                          className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]"
                        >
                          Ownership Details / Verification Note *
                        </label>
                        <textarea
                          id="claim-proof-note"
                          rows={3}
                          value={proofNote}
                          onChange={(e) => setProofNote(e.target.value)}
                          onBlur={() =>
                            setTouched((prev) => ({
                              ...prev,
                              proofNote: true,
                            }))
                          }
                          placeholder="Mention your trade license, signboard photo, shop phone match, or best time for a quick verification call..."
                          className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs font-medium text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                        {showError('proofNote') && (
                          <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            {fieldErrors.proofNote}
                          </p>
                        )}
                      </div>

                      {/* Optional Proof Attachment (Deferred until Submit — stored in private kyc-documents bucket) */}
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-bold text-[var(--ps-text-muted)]">
                          Ownership Proof Photo (Optional — Trade License / Shop
                          Board / Visiting Card)
                        </label>
                        {stagedProof.items.length > 0 ? (
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/8 px-3 py-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <FileCheck2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              <span className="truncate font-semibold text-[var(--ps-text)]">
                                {stagedProof.items[0].file.name} (staged)
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => stagedProof.clearAll()}
                              aria-label="Remove staged proof"
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <label className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] transition-colors">
                            <Upload className="h-4 w-4" />
                            <span>
                              Attach Proof Image (uploaded securely on submit)
                            </span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              className="sr-only"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  stagedProof.clearAll();
                                  stagedProof.stageFiles([file]);
                                }
                                e.currentTarget.value = '';
                              }}
                            />
                          </label>
                        )}
                      </div>

                      {submitAttempted &&
                        (Object.keys(fieldErrors).length > 0 ||
                          submitError) && (
                          <div
                            role="alert"
                            className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
                          >
                            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                            <span>
                              {submitError ||
                                'Please complete the highlighted required fields above.'}
                            </span>
                          </div>
                        )}
                    </form>
                  )}
                </div>

                {/* Sticky Footer */}
                {user && !claimSubmitted && (
                  <div className="flex items-center justify-end gap-2 border-t border-[var(--ps-border)] px-5 py-3.5">
                    <button
                      type="button"
                      onClick={handleClose}
                      disabled={isSubmitting}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      form="claim-business-form"
                      disabled={isSubmitting}
                      data-testid="submit-claim-business-btn"
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-extrabold text-[var(--ps-accent-fg)] disabled:opacity-55 cursor-pointer"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Submitting…</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-4 w-4" />
                          <span>Submit Claim</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </motion.div>
            </div>
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}

export default ClaimBusinessBannerAndModal;
