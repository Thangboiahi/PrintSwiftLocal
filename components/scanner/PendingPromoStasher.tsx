'use client';

import { useEffect } from 'react';

/** v40-S1: /q/promo/<code> → /pricing?promo=<code>. Keeps the code for the next checkout. */
export function PendingPromoStasher({ code }: { code: string | null }) {
  useEffect(() => {
    if (!code || !/^[A-Z0-9_-]{3,32}$/.test(code)) return;
    try {
      window.sessionStorage.setItem('dd_pending_promo', code);
    } catch {
      // storage blocked
    }
  }, [code]);
  if (!code) return null;
  return (
    <div
      data-testid="pricing-pending-promo"
      className="mx-auto mt-3 w-full max-w-3xl rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-bold text-emerald-800 dark:text-emerald-200"
    >
      Promo <span className="font-mono">{code}</span> saved — it will be filled in at checkout.
    </div>
  );
}

export default PendingPromoStasher;
