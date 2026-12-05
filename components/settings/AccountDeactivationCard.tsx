'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { toast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { purgeCustomerOfflineOtps } from '@/lib/offline/pwa-store';

interface DeactivationBlocker {
  code: string;
  label: string;
  count: number;
  detail: string;
}

interface DeactivationRpcResult {
  ok?: boolean;
  blocked?: boolean;
  blockers?: DeactivationBlocker[];
  custody_listings_count?: number;
  suspended_staff_count?: number;
}

function purgeLocalClientCaches() {
  if (typeof window === 'undefined') return;
  try {
    void purgeCustomerOfflineOtps();
  } catch {
    // non-blocking
  }
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (
        k.startsWith('ddoodle_') ||
        k.startsWith('printswift_') ||
        k.startsWith('pnd_') ||
        k.includes('cart') ||
        k.includes('optimistic_profile')
      ) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // non-blocking
  }
}

export function AccountDeactivationCard() {
  const router = useRouter();
  const isHydrated = useHydrated();
  const { user, signOut } = useAuth();

  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [reason, setReason] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [blockers, setBlockers] = useState<DeactivationBlocker[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleClose = () => {
    if (isSubmitting) return;
    setIsOpen(false);
  };

  useModalLock(isOpen, handleClose);

  if (!user) {
    return null;
  }

  const userEmail = (user.email || '').trim().toLowerCase();
  const normalizedConfirm = confirmText.trim();
  const isConfirmMatch =
    normalizedConfirm === 'DELETE' ||
    (Boolean(userEmail) && normalizedConfirm.toLowerCase() === userEmail);

  const openWizard = () => {
    setStep(1);
    setReason('');
    setConfirmText('');
    setBlockers([]);
    setErrorMsg(null);
    setIsOpen(true);
  };

  const handleSubmitDeactivation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConfirmMatch) return;
    if (!isSupabaseConfigured()) {
      setErrorMsg('Live database connection is not configured.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);
    setBlockers([]);

    try {
      const { data, error } = await supabase.rpc(
        'request_account_deactivation',
        {
          p_reason: reason.trim() || null,
        }
      );

      if (error) {
        throw new Error(error.message);
      }

      const payload = (data || {}) as DeactivationRpcResult;
      if (payload.blocked || !payload.ok) {
        const list = Array.isArray(payload.blockers) ? payload.blockers : [];
        setBlockers(list);
        setErrorMsg(
          list.length > 0
            ? 'Your account cannot be deactivated until the active items below are settled or completed.'
            : 'Account deactivation was blocked by an active obligation.'
        );
        return;
      }

      purgeLocalClientCaches();
      setIsOpen(false);
      toast.success(
        'Your account has been deactivated and local caches were cleared.'
      );
      await signOut();
      router.push('/');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to deactivate your account right now.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <div
        id="deactivate-account"
        data-testid="account-deactivation-card"
        className="rounded-xl border border-rose-500/30 bg-rose-500/[0.04] p-4 space-y-3 scroll-mt-24"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400">
              <ShieldAlert className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 space-y-0.5">
              <h3 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                Deactivate / Delete Account
              </h3>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Close your DD oodle account safely. Active paid orders, upcoming
                bookings, open disputes, and pending payouts are checked
                automatically before deactivation.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={openWizard}
            data-testid="open-deactivate-account-btn"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-700 transition-colors cursor-pointer shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Deactivate Account</span>
          </button>
        </div>
      </div>

      {isHydrated &&
        isOpen &&
        createPortal(
          <AnimatePresence>
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="deactivate-account-modal-title"
              data-testid="deactivate-account-modal"
              onClick={handleClose}
              className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs p-0 sm:p-4"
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
                    <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/12 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                      Step {step} of 2 · Account Lifecycle
                    </span>
                    <h2
                      id="deactivate-account-modal-title"
                      className="mt-1 text-base font-black text-[var(--ps-text)]"
                    >
                      Deactivate Your DD oodle Account
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={handleClose}
                    aria-label="Close account deactivation modal"
                    className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-4 text-xs">
                  {step === 1 ? (
                    <>
                      <div className="rounded-xl border border-amber-500/35 bg-amber-500/8 p-3.5 space-y-2">
                        <p className="font-extrabold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                          <AlertTriangle className="h-4 w-4 shrink-0" />
                          <span>Before you deactivate, here is what happens:</span>
                        </p>
                        <ul className="space-y-1.5 text-[11.5px] text-[var(--ps-text-muted)] list-disc pl-4">
                          <li>
                            We automatically verify that you have zero in-flight
                            orders, upcoming paid bookings, open disputes, or
                            unsettled payouts.
                          </li>
                          <li>
                            Any active business listings you own are safely
                            archived into Super-Admin custody (without losing
                            historical order or receipt records).
                          </li>
                          <li>
                            Linked staff delegations are suspended cleanly and
                            your offline caches on this device are purged.
                          </li>
                        </ul>
                      </div>

                      <div>
                        <label
                          htmlFor="deactivation-reason"
                          className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]"
                        >
                          Optional Reason (helps us improve DD oodle)
                        </label>
                        <textarea
                          id="deactivation-reason"
                          rows={3}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          placeholder="e.g. Moving out of town, closing my shop, or taking a break..."
                          className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                      </div>
                    </>
                  ) : (
                    <form
                      id="confirm-deactivation-form"
                      onSubmit={(e) => void handleSubmitDeactivation(e)}
                      className="space-y-4"
                    >
                      <div className="rounded-xl border border-rose-500/35 bg-rose-500/8 p-3.5 space-y-1.5">
                        <p className="font-extrabold text-rose-800 dark:text-rose-200">
                          Final Confirmation Required
                        </p>
                        <p className="text-[11.5px] text-[var(--ps-text-muted)]">
                          Type{' '}
                          <code className="rounded bg-[var(--ps-surface)] px-1.5 py-0.5 font-mono font-bold text-rose-700 dark:text-rose-300">
                            DELETE
                          </code>
                          {userEmail ? (
                            <>
                              {' '}
                              or your email{' '}
                              <code className="rounded bg-[var(--ps-surface)] px-1.5 py-0.5 font-mono font-bold text-[var(--ps-text)]">
                                {userEmail}
                              </code>
                            </>
                          ) : null}{' '}
                          below to verify and proceed.
                        </p>
                      </div>

                      <div>
                        <label
                          htmlFor="confirm-delete-input"
                          className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]"
                        >
                          Confirmation Phrase *
                        </label>
                        <input
                          id="confirm-delete-input"
                          type="text"
                          value={confirmText}
                          onChange={(e) => setConfirmText(e.target.value)}
                          placeholder="Type DELETE"
                          autoComplete="off"
                          data-testid="confirm-deactivation-input"
                          className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs font-bold text-[var(--ps-text)] focus:border-rose-500 focus:outline-none"
                        />
                      </div>

                      {errorMsg && (
                        <div
                          role="alert"
                          data-testid="deactivation-error-banner"
                          className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 space-y-2.5"
                        >
                          <p className="font-bold text-rose-700 dark:text-rose-300 flex items-start gap-1.5">
                            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                            <span>{errorMsg}</span>
                          </p>

                          {blockers.length > 0 && (
                            <ul className="space-y-1.5">
                              {blockers.map((b) => (
                                <li
                                  key={b.code}
                                  className="rounded-lg border border-rose-500/25 bg-[var(--ps-surface)] px-3 py-2"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold text-[var(--ps-text)]">
                                      {b.label}
                                    </span>
                                    <span className="rounded-md bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-rose-700 dark:text-rose-300">
                                      {b.count} active
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                                    {b.detail}
                                  </p>
                                </li>
                              ))}
                            </ul>
                          )}

                          {blockers.length > 0 && (
                            <Link
                              href="/activity"
                              onClick={handleClose}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)]"
                            >
                              <span>Open My Activity to Resolve</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Link>
                          )}
                        </div>
                      )}
                    </form>
                  )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-between gap-2 border-t border-[var(--ps-border)] px-5 py-3.5">
                  {step === 2 ? (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => setStep(1)}
                      className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                    >
                      Back
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleClose}
                      className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}

                  {step === 1 ? (
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      data-testid="deactivate-next-step-btn"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-5 text-xs font-extrabold text-white cursor-pointer"
                    >
                      <span>Continue to Verification</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      form="confirm-deactivation-form"
                      disabled={!isConfirmMatch || isSubmitting}
                      data-testid="confirm-deactivate-account-btn"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-5 text-xs font-extrabold text-white disabled:opacity-50 cursor-pointer"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Checking &amp; Deactivating…</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-4 w-4" />
                          <span>Deactivate Account</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </motion.div>
            </div>
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}

export default AccountDeactivationCard;
