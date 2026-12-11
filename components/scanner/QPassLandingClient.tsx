'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, AlertTriangle, XCircle, Loader2, QrCode, ShieldCheck, Wallet } from 'lucide-react';

import { supabase } from '@/lib/supabase/client';
import { SCAN_INTENT_LABELS, intentToAppPath, type ScanIntent } from '@/lib/scanner/parse-scan-payload';
import { verifyIntentAtDesk, type DeskFeedback } from '@/lib/scanner/desk-actions';

const TONE = {
  success: { cls: 'bg-emerald-600 text-white', Icon: CheckCircle2 },
  warning: { cls: 'bg-amber-500 text-slate-950', Icon: AlertTriangle },
  error: { cls: 'bg-rose-600 text-white', Icon: XCircle },
} as const;

function passCode(intent: ScanIntent): string {
  switch (intent.kind) {
    case 'booking_pass':
    case 'event_ticket':
      return intent.bookingCode;
    case 'site_visit':
      return intent.code || intent.visitId.slice(0, 8).toUpperCase();
    case 'order_pass':
      return `#${intent.orderCode.slice(0, 8).toUpperCase()}`;
    default:
      return '';
  }
}

export function QPassLandingClient({ intent }: { intent: ScanIntent }) {
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DeskFeedback | null>(null);
  const [collectBalance, setCollectBalance] = useState(false);
  const [manualCode, setManualCode] = useState('');

  useEffect(() => {
    let alive = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (alive) setUserId(data.user?.id ?? null);
    });
    return () => {
      alive = false;
    };
  }, []);

  const isStaffInvite = intent.kind === 'staff_invite';
  const selfPath = intentToAppPath(intent) ?? '/';
  const label =
    intent.kind === 'booking_pass' && intent.bookingCode.startsWith('DDT-')
      ? 'Table reservation pass'
      : SCAN_INTENT_LABELS[intent.kind];
  // Table reservation passes carry no money and no code.
  const isTablePass = intent.kind === 'booking_pass' && intent.bookingCode.startsWith('DDT-');
  const canCollect = !isTablePass && (intent.kind === 'booking_pass' || intent.kind === 'order_pass');

  const needsCode =
    !isTablePass &&
    (intent.kind === 'booking_pass' || intent.kind === 'order_pass' || intent.kind === 'event_ticket') &&
    !intent.otp;
  const balanceDue = result?.data?.code === 'balance_due';

  const run = async (override?: { collect?: boolean }) => {
    setBusy(true);
    try {
      const fb = await verifyIntentAtDesk(intent, {
        collectBalance: override?.collect ?? collectBalance,
        otpOverride: needsCode ? manualCode.replace(/\D/g, '') || null : undefined,
      });
      if (!fb) return;
      const forbidden = /forbidden|not allowed|only .*operator|42501/i.test(`${fb.title} ${fb.detail ?? ''}`);
      setResult(
        forbidden && !isStaffInvite
          ? { tone: 'warning', title: 'Show this QR to the venue staff', detail: 'Only the seller or their staff can check it in.' }
          : fb
      );
    } finally {
      setBusy(false);
    }
  };

  const tone = result ? TONE[result.tone] : null;

  return (
    <main className="mx-auto flex min-h-[70dvh] w-full max-w-md flex-col gap-4 px-4 py-8" data-testid="q-pass-landing" data-intent={intent.kind}>
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 text-[var(--ps-text)] shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
            {isStaffInvite ? <ShieldCheck className="h-6 w-6" /> : <QrCode className="h-6 w-6" />}
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">DD oodle QR</p>
            <h1 className="text-lg font-extrabold leading-tight">{label}</h1>
          </div>
        </div>
        {passCode(intent) && (
          <p className="mt-4 rounded-xl bg-[var(--ps-surface-alt)] px-3 py-2 text-center font-mono text-xl font-black tracking-widest" data-testid="q-pass-code">
            {passCode(intent)}
          </p>
        )}
        <p className="mt-3 text-sm text-[var(--ps-text-muted)]">
          {isStaffInvite
            ? 'You were invited to help run a listing. Joining adds the allowed desk tools to your workspace. The invite works once and expires 15 minutes after it was made.'
            : 'Guests: show this screen at the counter or gate. Staff: tap verify to check it in on your account.'}
        </p>

        {userId === undefined ? (
          <div className="mt-4 h-11 rounded-xl dd-shimmer" />
        ) : userId === null ? (
          <Link
            href={`/login?next=${encodeURIComponent(selfPath)}`}
            className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-sm font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))]"
            data-testid="q-pass-login-btn"
          >
            {isStaffInvite ? 'Sign in to join' : 'Staff sign in to verify'}
          </Link>
        ) : (
          <div className="mt-4 space-y-2">
            {needsCode && (
              <label className="block space-y-1">
                <span className="text-xs font-bold text-[var(--ps-text-muted)]">Check-in / pickup code from the customer</span>
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-center font-mono text-lg font-black tracking-[0.4em] text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  data-testid="q-pass-manual-code-input"
                  aria-label="Customer code"
                />
              </label>
            )}
            {canCollect && (
              <button
                type="button"
                role="switch"
                aria-checked={collectBalance}
                onClick={() => setCollectBalance((v) => !v)}
                className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-[var(--ps-border)] px-3 text-sm font-semibold cursor-pointer"
                data-testid="q-pass-collect-toggle"
              >
                <span className="flex items-center gap-2">
                  <Wallet className="h-4 w-4" /> Balance collected at desk
                </span>
                <span className={`h-6 w-11 rounded-full p-0.5 transition-colors ${collectBalance ? 'bg-emerald-500' : 'bg-[var(--ps-border)]'}`}>
                  <span className={`block h-5 w-5 rounded-full bg-white transition-transform ${collectBalance ? 'translate-x-5' : ''}`} />
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void run()}
              disabled={busy}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-sm font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))] disabled:opacity-60 cursor-pointer"
              data-testid="q-pass-verify-btn"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {isStaffInvite ? 'Join the team' : intent.kind === 'event_ticket' ? 'Admit at gate' : 'Verify & check in'}
            </button>
          </div>
        )}

        {result && tone && (
          <div className={`mt-4 flex items-start gap-2.5 rounded-xl px-3 py-2.5 ${tone.cls}`} data-testid="q-pass-result" data-tone={result.tone} role="status">
            <tone.Icon className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="text-sm font-extrabold">{result.title}</p>
              {result.detail && <p className="text-xs opacity-90">{result.detail}</p>}
            </div>
          </div>
        )}
        {balanceDue && (
          <button
            type="button"
            onClick={() => {
              setCollectBalance(true);
              void run({ collect: true });
            }}
            disabled={busy}
            className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white disabled:opacity-60 cursor-pointer"
            data-testid="q-pass-collected-checkin-btn"
          >
            <Wallet className="h-4 w-4" /> Cash/UPI Collected → Check In
          </button>
        )}
        {result?.tone === 'success' && isStaffInvite && (
          <Link href="/workspace" className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[var(--ps-border)] text-sm font-bold" data-testid="q-pass-workspace-link">
            Open my workspace
          </Link>
        )}
      </div>
    </main>
  );
}

export default QPassLandingClient;
