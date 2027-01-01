'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, CheckCircle2, QrCode } from 'lucide-react';
import {
  ActionMenuDropdown,
  type ActionMenuItem,
} from '@/components/ui/ActionMenuDropdown';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import {
  ScrollableTabRail,
  type ScrollableTabItem,
} from '@/components/ui/ScrollableTabRail';

export interface MiniWorkspaceEntityOption {
  id: string;
  label: string;
  subtitle?: string;
  href: string;
}

export interface EntityMiniWorkspaceShellProps<T extends string> {
  entityKind: 'vehicle' | 'property' | 'business';
  entityId: string;
  title: string;
  subtitle: string;
  subtitleNode?: React.ReactNode;
  backHref: string;
  backLabel: string;
  thumbnailUrl?: string | null;
  fallbackIcon: React.ReactNode;
  isVerified?: boolean;
  statusLabel?: string | null;
  statusTone?: 'default' | 'accent' | 'warning';
  switcherOptions?: MiniWorkspaceEntityOption[];
  primaryAction?: React.ReactNode;
  onOpenQr?: () => void;
  qrLabel?: string;
  moreItems?: ActionMenuItem[];
  tabs: ReadonlyArray<ScrollableTabItem<T>>;
  activeTab: T;
  onTabChange: (tabId: T) => void;
  children: React.ReactNode;
}

export const LAST_ENTITY_STORAGE_KEY = 'dd_owner_last_entity';

export function EntityMiniWorkspaceShell<T extends string>({
  entityKind,
  entityId,
  title,
  subtitle,
  subtitleNode,
  backHref,
  backLabel,
  thumbnailUrl,
  fallbackIcon,
  isVerified = false,
  statusLabel,
  statusTone = 'default',
  switcherOptions = [],
  primaryAction,
  onOpenQr,
  qrLabel = 'QR Card',
  moreItems = [],
  tabs,
  activeTab,
  onTabChange,
  children,
}: EntityMiniWorkspaceShellProps<T>) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [switcherOpen, setSwitcherOpen] = useState(false);

  // Remember last opened mini-workspace for 1-tap Overview shortcut
  useEffect(() => {
    try {
      const payload = {
        kind: entityKind,
        id: entityId,
        title,
        subtitle,
        href: pathname,
        visitedAt: Date.now(),
      };
      window.localStorage.setItem(LAST_ENTITY_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Non-blocking storage error
    }
  }, [entityKind, entityId, title, subtitle, pathname]);

  const handleSelectTab = (nextId: T) => {
    onTabChange(nextId);
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', nextId);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const selectOptions: CustomSelectOption[] = switcherOptions.map((opt) => ({
    value: opt.id,
    label: opt.label,
    subtitle: opt.subtitle,
  }));

  const statusPillClass =
    statusTone === 'accent'
      ? 'border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
      : statusTone === 'warning'
        ? 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300'
        : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)]';

  return (
    <div
      data-testid={`mini-workspace-${entityKind}`}
      className="mx-auto w-full max-w-6xl px-3 sm:px-5 pt-3 sm:pt-5 pb-24 space-y-3.5 overflow-x-clip"
    >
      {/* Compact Single-Row Top Bar: ← Icon/Back + Quick Asset Switcher */}
      <div className="flex items-center gap-2 min-w-0">
        <Link
          href={backHref}
          data-testid="mini-workspace-back-link"
          aria-label={backLabel}
          title={backLabel}
          className="inline-flex h-11 min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 sm:px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" />
          <span className={switcherOptions.length >= 2 ? 'hidden sm:inline' : 'inline'}>
            {backLabel}
          </span>
        </Link>

        {switcherOptions.length >= 2 && (
          <div className="flex-1 min-w-0 sm:max-w-xs sm:ml-auto">
            <CustomSelectModal
              value={entityId}
              options={selectOptions}
              isOpen={switcherOpen}
              onOpenChange={setSwitcherOpen}
              onChange={(nextId) => {
                const match = switcherOptions.find((o) => o.id === nextId);
                if (match && match.id !== entityId) {
                  router.push(match.href);
                }
              }}
              placeholder="Switch asset..."
              hideLabel
              label={
                entityKind === 'vehicle'
                  ? 'Switch Vehicle'
                  : entityKind === 'property'
                    ? 'Switch Property'
                    : 'Switch Business'
              }
            />
          </div>
        )}
      </div>

      {/* Compact Top Entity Header Card */}
      <header
        data-testid="mini-workspace-header"
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 shadow-xs"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="h-14 w-14 sm:h-16 sm:w-16 shrink-0 overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] flex items-center justify-center">
              {thumbnailUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={thumbnailUrl}
                  alt={title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="text-[var(--ps-accent)]">{fallbackIcon}</div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {statusLabel && (
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusPillClass}`}
                  >
                    {statusLabel}
                  </span>
                )}
                {isVerified && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    Verified
                  </span>
                )}
              </div>
              <h1 className="text-base sm:text-lg font-extrabold text-[var(--ps-text)] leading-snug line-clamp-2 sm:truncate">
                {title}
              </h1>
              {subtitleNode ? (
                <div className="min-w-0">{subtitleNode}</div>
              ) : (
                <p className="text-xs text-[var(--ps-text-muted)] break-words">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {primaryAction}
            {onOpenQr && (
              <button
                type="button"
                onClick={onOpenQr}
                data-testid="mini-workspace-qr-btn"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer whitespace-nowrap"
              >
                <QrCode className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                <span>{qrLabel}</span>
              </button>
            )}
            {moreItems.length > 0 && (
              <ActionMenuDropdown
                triggerLabel="More"
                testId="mini-workspace-more-menu"
                items={moreItems}
              />
            )}
          </div>
        </div>
      </header>

      {/* Single-Row Scrollable Contextual Tab Rail */}
      <ScrollableTabRail<T>
        items={tabs}
        activeId={activeTab}
        onSelect={handleSelectTab}
        ariaLabel={`${title} workspace sections`}
        testId="mini-workspace-tabs"
      />

      {/* Active Tab Content */}
      <div className="min-w-0 space-y-4">{children}</div>
    </div>
  );
}
