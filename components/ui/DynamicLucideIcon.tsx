'use client';

import React, { useEffect, useState } from 'react';
import { Tag } from 'lucide-react';

export interface DynamicIconProps {
  name: string;
  className?: string;
  style?: React.CSSProperties;
  'aria-hidden'?: boolean | 'true' | 'false';
  size?: string | number;
  strokeWidth?: string | number;
}

type ResolvedIconComp = React.ComponentType<{
  className?: string;
  style?: React.CSSProperties;
  'aria-hidden'?: boolean | 'true' | 'false';
  size?: string | number;
  strokeWidth?: string | number;
}>;

type DynamicImportsMap = Record<
  string,
  () => Promise<{ default: ResolvedIconComp }>
>;

let dynamicImportsPromise: Promise<DynamicImportsMap> | null = null;
const resolvedIconCache = new Map<string, ResolvedIconComp | null>();

async function loadDynamicImportsMap(): Promise<DynamicImportsMap> {
  if (!dynamicImportsPromise) {
    dynamicImportsPromise = import('lucide-react/dynamic')
      .then((mod) => (mod.dynamicIconImports || {}) as unknown as DynamicImportsMap)
      .catch(() => ({}));
  }
  return dynamicImportsPromise;
}

export async function checkDynamicLucideIconExists(
  kebabName: string
): Promise<boolean> {
  if (!kebabName || !/^[a-z][a-z0-9-]*$/.test(kebabName)) return false;
  const map = await loadDynamicImportsMap();
  return Object.prototype.hasOwnProperty.call(map, kebabName);
}

/**
 * Lazy-loads any non-curated Lucide icon on demand via `lucide-react/dynamic`
 * without bloating initial public bundles. Gracefully falls back to `<Tag />`
 * while loading or if an unrecognized icon name is entered.
 */
export function DynamicLucideIcon({
  name,
  className,
  style,
  'aria-hidden': ariaHidden = true,
  size,
  strokeWidth,
}: DynamicIconProps) {
  const [resolved, setResolved] = useState<ResolvedIconComp | null>(() =>
    resolvedIconCache.has(name) ? (resolvedIconCache.get(name) ?? null) : null
  );

  useEffect(() => {
    if (!name) return;
    if (resolvedIconCache.has(name)) {
      queueMicrotask(() => setResolved(() => resolvedIconCache.get(name) ?? null));
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const map = await loadDynamicImportsMap();
        const loader = map[name];
        if (!loader) {
          resolvedIconCache.set(name, null);
          if (!cancelled) setResolved(null);
          return;
        }
        const mod = await loader();
        const Comp = mod?.default ?? null;
        resolvedIconCache.set(name, Comp);
        if (!cancelled) setResolved(() => Comp);
      } catch {
        resolvedIconCache.set(name, null);
        if (!cancelled) setResolved(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [name]);

  const Comp = resolved ?? Tag;
  return (
    <Comp
      className={className}
      style={style}
      aria-hidden={ariaHidden}
      size={size}
      strokeWidth={strokeWidth}
    />
  );
}

export default DynamicLucideIcon;
