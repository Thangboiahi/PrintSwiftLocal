import React from 'react';
import { Award } from 'lucide-react';
import { formatFoundingNumber } from '@/lib/founding-partner';

interface FoundingPartnerBadgeProps {
  number?: number | null;
  cohort?: string | null;
  /** `chip` = inline pill with label; `dot` = icon-only marker for dense cards. */
  variant?: 'chip' | 'dot';
  className?: string;
}

/**
 * v40-F1: public "Founding Partner" marker. Server-safe (no hooks) so it renders
 * inside SSR listing pages and client cards alike. Data comes from the
 * `listings.is_founding_partner` mirror (synced from profiles by trigger).
 */
export default function FoundingPartnerBadge({
  number,
  cohort,
  variant = 'chip',
  className = '',
}: FoundingPartnerBadgeProps) {
  const label = `Founding Partner${number ? ` ${formatFoundingNumber(number)}` : ''}`;
  const title = cohort ? `${label} · ${cohort}` : label;

  if (variant === 'dot') {
    return (
      <span
        title={title}
        aria-label={title}
        data-testid="founding-partner-badge"
        className={`inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-white shadow-xs ring-2 ring-[var(--ps-surface)] ${className}`}
      >
        <Award className="h-3 w-3" aria-hidden="true" />
      </span>
    );
  }

  return (
    <span
      title={title}
      data-testid="founding-partner-badge"
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300 ${className}`}
    >
      <Award className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}
