'use client';

import React from 'react';
import { CarTaxiFront, Flame, Package } from 'lucide-react';
import type { PndServiceModeKey } from '@/lib/config/types';

/**
 * v28a — shared Pick N Drop mode controls (role-neutral, so the Hub Manager and
 * Superadmin chunks stay isolated from each other).
 */

export const PND_MODE_ICONS: Record<PndServiceModeKey, typeof Package> = {
  parcel: Package,
  passenger: CarTaxiFront,
  gas: Flame,
};

export function ModeSwitch({
  checked,
  onChange,
  disabled,
  label,
  testId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex h-11 min-w-[44px] items-center justify-center cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
          checked ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <span
          className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  );
}
