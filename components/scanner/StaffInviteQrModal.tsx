'use client';

/**
 * Staff invite by QR (v40-S1). The owner picks the desks, the server mints a
 * single-use 15-minute token (create_staff_qr_invite) and the new teammate scans
 * it from their own phone to join (/q/staff/<token> → claim_staff_qr_invite).
 */

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import { Check, Loader2, RefreshCw, ShieldCheck, X } from 'lucide-react';

import { useModalLock } from '@/hooks/useModalLock';
import { supabase } from '@/lib/supabase/client';

export interface StaffInviteScopeOption {
  key: string;
  label: string;
}

export interface StaffInviteQrModalProps {
  open: boolean;
  onClose: () => void;
  listingId: string;
  listingTitle?: string;
  scopeOptions: StaffInviteScopeOption[];
  scopesLoading?: boolean;
}

interface Minted {
  url: string;
  png: string;
  expiresAt: string;
}

export function StaffInviteQrModal({ open, onClose, listingId, listingTitle, scopeOptions, scopesLoading = false }: StaffInviteQrModalProps) {
  useModalLock(open, onClose);
  const [scopes, setScopes] = useState<string[]>(() => {
    const prefer = scopeOptions.find((o) => o.key === 'property_visits')?.key ?? scopeOptions[0]?.key;
    return prefer ? [prefer] : ['enquiries'];
  });
  const [minted, setMinted] = useState<Minted | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const scopeKeysSig = scopeOptions.map((o) => o.key).join('|');

  useEffect(() => {
    if (!open || scopesLoading) return;
    const valid = new Set(scopeOptions.map((o) => o.key));
    if (valid.size === 0) return;
    setScopes((prev) => {
      const kept = prev.filter((k) => valid.has(k));
      if (kept.length > 0) return kept;
      const prefer = scopeOptions.find((o) => o.key === 'property_visits')?.key ?? scopeOptions[0].key;
      return [prefer];
    });
    // Only re-sync when the modal opens, loading finishes, or the set of available scope keys changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scopesLoading, scopeKeysSig]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearInterval(t);
    };
  }, [open, onClose]);

  const mint = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc('create_staff_qr_invite', {
        p_listing_id: listingId,
        p_vertical_scopes: scopes,
        p_permissions: null,
      });
      const res = (data ?? {}) as { ok?: boolean; claim_path?: string; expires_at?: string; error?: string };
      if (rpcError || !res.ok || !res.claim_path) {
        setError(rpcError?.message || res.error || 'Could not create the invite.');
        return;
      }
      const url = `${(process.env.NEXT_PUBLIC_SITE_URL || window.location.origin).replace(/\/+$/, '')}${res.claim_path}`;
      const png = await QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 2, width: 560 });
      setMinted({ url, png, expiresAt: String(res.expires_at) });
    } finally {
      setBusy(false);
    }
  };

  if (typeof document === 'undefined') return null;
  const secondsLeft = minted ? Math.max(0, Math.round((new Date(minted.expiresAt).getTime() - now) / 1000)) : 0;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[150] flex items-end justify-center sm:items-center sm:p-4 overscroll-contain" role="dialog" aria-modal="true" aria-label="Invite staff by QR" data-testid="staff-invite-qr-modal">
          <motion.div className="absolute inset-0 bg-slate-950/65 backdrop-blur-xs touch-none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            className="relative flex max-h-[94dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl sm:rounded-2xl"
          >
            <div className="flex items-center gap-3 border-b border-[var(--ps-border)] px-4 py-2.5">
              <ShieldCheck className="h-5 w-5 text-[var(--ps-accent)]" />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-extrabold">Invite staff by QR</h2>
                {listingTitle && <p className="truncate text-[11px] text-[var(--ps-text-muted)]">{listingTitle}</p>}
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--ps-surface-alt)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain p-4">
              {!minted ? (
                <>
                  <p className="text-xs text-[var(--ps-text-muted)]">Pick what this person may do. They scan the code with their own phone and sign in to join.</p>
                  <div className="space-y-1.5">
                    {scopesLoading ? (
                      <>
                        <div className="h-11 rounded-xl dd-shimmer" data-testid="staff-invite-qr-scopes-loading" />
                        <div className="h-11 rounded-xl dd-shimmer" />
                      </>
                    ) : (
                      scopeOptions.map((opt) => {
                        const on = scopes.includes(opt.key);
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            role="checkbox"
                            aria-checked={on}
                            onClick={() => setScopes((prev) => (on ? prev.filter((k) => k !== opt.key) : [...prev, opt.key]))}
                            data-testid={`staff-invite-qr-scope-${opt.key}`}
                            className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3 text-left text-sm font-semibold cursor-pointer ${
                              on ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10' : 'border-[var(--ps-border)]'
                            }`}
                          >
                            {opt.label}
                            {on && <Check className="h-4 w-4 text-[var(--ps-accent)]" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                  {error && <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300" role="alert">{error}</p>}
                  <button
                    type="button"
                    disabled={busy || scopesLoading || scopes.length === 0}
                    onClick={() => void mint()}
                    data-testid="staff-invite-qr-create-btn"
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] text-sm font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))] disabled:opacity-60 cursor-pointer"
                  >
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />} Show invite QR
                  </button>
                </>
              ) : (
                <div className="text-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={minted.png} alt="Staff invite QR" className="mx-auto w-64 rounded-xl border border-[var(--ps-border)] bg-white" data-testid="staff-invite-qr-image" />
                  <p className="mt-2 break-all font-mono text-[10px] text-[var(--ps-text-muted)]" data-testid="staff-invite-qr-url">{minted.url}</p>
                  <p className={`mt-2 text-sm font-extrabold ${secondsLeft > 0 ? '' : 'text-rose-600'}`} data-testid="staff-invite-qr-timer">
                    {secondsLeft > 0 ? `Expires in ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')} · single use` : 'Expired'}
                  </p>
                  <button type="button" onClick={() => setMinted(null)} className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] px-4 text-xs font-bold cursor-pointer">
                    <RefreshCw className="h-4 w-4" /> New invite
                  </button>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export default StaffInviteQrModal;
