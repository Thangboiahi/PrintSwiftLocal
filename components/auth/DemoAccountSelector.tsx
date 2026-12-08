'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';
import { useHydrated } from '@/hooks/useHydrated';

interface DemoAccountItem {
  id: string;
  roleBadge: string;
  name: string;
  email: string;
  group: string;
  summary: string;
}

interface DemoAccountsApiResponse {
  enabled: boolean;
  password: string | null;
  accounts: DemoAccountItem[];
}

export interface DemoAccountSelectorProps {
  selectedEmail?: string;
  onSelectPersona: (payload: {
    email: string;
    password: string;
    label: string;
    roleBadge: string;
  }) => void;
}

export function DemoAccountSelector({
  selectedEmail = '',
  onSelectPersona,
}: DemoAccountSelectorProps) {
  const hydrated = useHydrated();
  const [enabled, setEnabled] = useState(false);
  const [accounts, setAccounts] = useState<DemoAccountItem[]>([]);
  const [demoPassword, setDemoPassword] = useState<string | null>(null);

  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;

    fetch('/api/dev/demo-accounts', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: DemoAccountsApiResponse | null) => {
        if (cancelled || !payload || !payload.enabled || !payload.password) {
          if (!cancelled) {
            setEnabled(false);
            setAccounts([]);
            setDemoPassword(null);
          }
          return;
        }
        setAccounts(Array.isArray(payload.accounts) ? payload.accounts : []);
        setDemoPassword(payload.password);
        setEnabled(true);
      })
      .catch(() => {
        if (!cancelled) {
          setEnabled(false);
          setAccounts([]);
          setDemoPassword(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [hydrated]);

  const selectedPersona = useMemo(
    () =>
      accounts.find(
        (p) => p.email.toLowerCase() === selectedEmail.trim().toLowerCase()
      ) ?? null,
    [accounts, selectedEmail]
  );

  const selectOptions = useMemo<CustomSelectOption[]>(
    () =>
      accounts.map((acc) => {
        const displayLabel = acc.name
          ? `${acc.roleBadge} — ${acc.name}`
          : acc.roleBadge;
        return {
          value: acc.email,
          label: displayLabel,
          triggerLabel: displayLabel,
          description: `${acc.email} · ${acc.summary}`,
          group: acc.group,
        };
      }),
    [accounts]
  );

  if (!hydrated || !enabled || !demoPassword || accounts.length === 0) {
    return null;
  }

  return (
    <div
      data-testid="demo-account-selector"
      className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] dark:bg-amber-500/[0.08] p-3 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <FlaskConical
            className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
          <span className="truncate text-xs font-bold text-[var(--ps-text)]">
            Demo Mode · Quick-Fill ({accounts.length})
          </span>
        </span>
        <span className="shrink-0 rounded-md border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-200">
          STAGING
        </span>
      </div>

      <CustomSelectModal
        value={selectedPersona?.email || ''}
        onChange={(val) => {
          const found = accounts.find((p) => p.email === val);
          if (!found || !demoPassword) return;
          onSelectPersona({
            email: found.email,
            password: demoPassword,
            label: found.name,
            roleBadge: found.roleBadge,
          });
          toast.info('Credentials filled — tap Sign In');
        }}
        label={`Choose a test account (${accounts.length} personas)`}
        hideLabel
        placeholder="Choose a test account to fill email & password…"
        testId="demo-persona-select"
        options={selectOptions}
      />
    </div>
  );
}

export default DemoAccountSelector;
