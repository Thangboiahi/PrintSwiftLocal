'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, History } from 'lucide-react';
import { LAST_ENTITY_STORAGE_KEY } from '@/components/workspaces/owner/EntityMiniWorkspaceShell';

interface LastEntityRecord {
  kind: 'vehicle' | 'property' | 'business';
  id: string;
  title: string;
  subtitle?: string;
  href: string;
}

export function LastOpenedEntityShortcut() {
  const [last, setLast] = useState<LastEntityRecord | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(LAST_ENTITY_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as LastEntityRecord;
      if (parsed?.href?.startsWith('/workspace/owner/') && parsed?.title) {
        setLast(parsed);
      }
    } catch {
      // Ignore corrupt localStorage entry
    }
  }, []);

  if (!last) return null;

  return (
    <Link
      href={last.href}
      data-testid="owner-continue-last-entity"
      className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/8 px-4 py-3 text-xs hover:bg-[var(--ps-accent)]/12 transition-colors"
    >
      <span className="inline-flex items-center gap-2 min-w-0">
        <History className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
        <span className="truncate">
          <span className="font-semibold text-[var(--ps-text-muted)]">Continue: </span>
          <strong className="font-extrabold text-[var(--ps-text)]">{last.title}</strong>
        </span>
      </span>
      <ArrowRight className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
    </Link>
  );
}
