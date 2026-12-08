'use client';

import React, { useMemo } from 'react';
import { FlaskConical } from 'lucide-react';
import { CustomSelectModal, type CustomSelectOption } from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';
import { useHydrated } from '@/hooks/useHydrated';

interface SeededDemoPersona {
  id: string;
  roleBadge: string;
  name: string;
  email: string;
  group: string;
  summary: string;
}

const DEMO_FALLBACK_PASSWORD =
  process.env.NEXT_PUBLIC_DEV_TEST_PASSWORD || 'LamkaSim#2026!';

// Live seeded @sim.ddoodle.in pilot accounts (docs/reports/v37_sim_manifest.json)
const SEEDED_PILOT_PERSONAS: SeededDemoPersona[] = [
  {
    id: 'customer',
    roleBadge: 'Customer',
    name: 'Lamka Customer',
    email: 'customer.lamka@sim.ddoodle.in',
    group: 'Public',
    summary: 'Browse directory, shop, food, print, bookings & Pick N Drop',
  },
  {
    id: 'owner_shop',
    roleBadge: 'Shop Owner',
    name: 'Dorcas Mart',
    email: 'owner.shoppro@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Retail storefront, inventory, Counter POS & orders',
  },
  {
    id: 'owner_cafe',
    roleBadge: 'Café Owner',
    name: 'Zion Café',
    email: 'owner.cafe@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Food menu, kitchen orders & table bookings',
  },
  {
    id: 'owner_print',
    roleBadge: 'Print Shop Owner',
    name: 'Lamka QuickPrint',
    email: 'owner.print@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Document print queue, custom quotes & pickup handovers',
  },
  {
    id: 'owner_turf',
    roleBadge: 'Turf / Venue Owner',
    name: 'Elim Arena',
    email: 'owner.turf@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Hourly slot calendar, advance deposits & check-in verification',
  },
  {
    id: 'owner_bus',
    roleBadge: 'Travel Operator',
    name: 'Lamka Express',
    email: 'owner.bus@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Inter-city routes, seat layouts & boarding verification',
  },
  {
    id: 'agent_re',
    roleBadge: 'Real Estate Agent',
    name: 'Bible Hill Estates',
    email: 'agent.realestate@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Plot boundaries, 360° views & property visit requests',
  },
  {
    id: 'owner_free',
    roleBadge: 'Free Tier Owner',
    name: 'Ngaihte General Stores',
    email: 'owner.free@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Default Free Tier merchant account for upgrade testing',
  },
  {
    id: 'staff_shop',
    roleBadge: 'Delegated Staff',
    name: 'Dorcas Counter Staff',
    email: 'staff.shop@sim.ddoodle.in',
    group: 'Staff & Logistics',
    summary: 'Counter operator with delegated storefront permissions',
  },
  {
    id: 'driver_pnd',
    roleBadge: 'Pick N Drop Driver',
    name: 'Lamka Delivery Rider',
    email: 'driver.pnd@sim.ddoodle.in',
    group: 'Staff & Logistics',
    summary: 'Verified two-wheeler driver for parcel & ride dispatch',
  },
  {
    id: 'mediator',
    roleBadge: 'Dispatch Mediator',
    name: 'Lamka Hub Mediator',
    email: 'mediator.lamka@sim.ddoodle.in',
    group: 'Staff & Logistics',
    summary: 'Hub dispatch coordinator & manual payment verification desk',
  },
];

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

  const selectedPersona = useMemo(
    () =>
      SEEDED_PILOT_PERSONAS.find(
        (p) => p.email.toLowerCase() === selectedEmail.trim().toLowerCase()
      ) ?? null,
    [selectedEmail]
  );

  const selectOptions = useMemo<CustomSelectOption[]>(
    () =>
      SEEDED_PILOT_PERSONAS.map((acc) => ({
        value: acc.email,
        label: `${acc.roleBadge} — ${acc.name}`,
        triggerLabel: `${acc.roleBadge} — ${acc.name}`,
        description: `${acc.email} · ${acc.summary}`,
      })),
    []
  );

  if (!hydrated) return null;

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
            Demo Mode · Quick-Fill
          </span>
        </span>
        <span className="shrink-0 rounded-md border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-200">
          STAGING
        </span>
      </div>

      <CustomSelectModal
        value={selectedPersona?.email || ''}
        onChange={(val) => {
          const found = SEEDED_PILOT_PERSONAS.find((p) => p.email === val);
          if (!found) return;
          onSelectPersona({
            email: found.email,
            password: DEMO_FALLBACK_PASSWORD,
            label: found.name,
            roleBadge: found.roleBadge,
          });
          toast.info('Credentials filled — tap Sign In');
        }}
        label="Choose a test account"
        hideLabel
        placeholder="Choose a test account to fill email & password…"
        testId="demo-persona-select"
        options={selectOptions}
      />
    </div>
  );
}

export default DemoAccountSelector;
