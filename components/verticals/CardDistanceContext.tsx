'use client';

import { createContext, useContext } from 'react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { formatLocalityBreadcrumb } from '@/lib/geography/localityTree';

/**
 * v26b / v30c — compact inline distance for Explore cards (`Dorcas Veng, New Lamka · 379 m`).
 * `MapCardRegistry` provides the short label; every card renders it beside
 * the 2-level locality breadcrumb via `<CardLocalityWithDistance />` instead of a floating pill.
 */
export const CardDistanceContext = createContext<string | null>(null);

export function useCardDistanceLabel(): string | null {
  return useContext(CardDistanceContext);
}

export function formatCompactDistance(km: number | null | undefined): string | null {
  if (typeof km !== 'number' || !Number.isFinite(km)) return null;
  return km < 1 ? `${Math.max(10, Math.round(km * 1000))} m` : `${km.toFixed(1)} km`;
}

export function CardLocalityWithDistance({ locality }: { locality: string }) {
  const distance = useCardDistanceLabel();
  const { hubLocalities } = useAppConfig();
  const displayLocality =
    formatLocalityBreadcrumb(locality, hubLocalities) || locality;
  return (
    <span className="truncate font-medium">
      {displayLocality}
      {distance && (
        <span
          data-testid="card-inline-distance"
          className="font-semibold tabular-nums text-[var(--ps-text)]"
        >
          {' '}
          · {distance}
        </span>
      )}
    </span>
  );
}

