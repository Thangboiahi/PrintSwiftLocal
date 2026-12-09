'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Flag,
  Info,
  Landmark,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Megaphone,
  Printer,
  Save,
  ShieldCheck,
  Store,
  ToggleLeft,
  ToggleRight,
  Truck,
  UserCheck,
} from 'lucide-react';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { PhoneInput } from '@/components/ui/PhoneInput';
import { toast } from '@/components/ui/ToastProvider';
import {
  CONSOLIDATED_VERTICAL_SWITCHES,
  type ConsolidatedVerticalSwitch,
  type ModuleSwitchKey,
} from '@/lib/config/service-switches';
import type {
  ModuleSwitchItem,
  OfficeAndContactConfig,
  OperationsConfig,
  ServiceHubRecord,
} from '@/lib/config/types';
import type { HubManagerSectionId } from '@/components/workspaces/hub-manager/HubManagerNavShell';

export interface HubOverviewMetrics {
  pendingListingsCount: number;
  pendingPartnerKycCount: number;
  pendingBusinessClaimsCount: number;
  openReportsCount: number;
  pendingCivicCorrectionsCount: number;
  pendingLocalitiesCount: number;
  activePndOrdersCount: number;
  publishedBusinessesCount: number;
  activeOnlineDriversCount: number;
  liveBulletinsCount: number;
  activePrintAndBookingOrdersCount: number;
}

export interface HubOverviewPanelProps {
  selectedHub: ServiceHubRecord;
  metrics: HubOverviewMetrics;
  canConfirmManualPayments: boolean;
  moduleSwitchesDraft: Record<ModuleSwitchKey, ModuleSwitchItem>;
  onChangeModuleSwitchesDraft: React.Dispatch<
    React.SetStateAction<Record<ModuleSwitchKey, ModuleSwitchItem>>
  >;
  onSaveModuleSwitches: () => Promise<void>;
  isSavingSwitches: boolean;
  officeContactDraft: Partial<OfficeAndContactConfig>;
  onChangeOfficeContactDraft: React.Dispatch<
    React.SetStateAction<Partial<OfficeAndContactConfig>>
  >;
  onSaveOfficeContact: (e: React.FormEvent) => Promise<void>;
  isSavingContact: boolean;
  onNavigateSection: (
    sectionId: HubManagerSectionId,
    subTabHint?: string
  ) => void;
}

function isHubVerticalEnabled(
  draft: Record<ModuleSwitchKey, ModuleSwitchItem>,
  vertical: ConsolidatedVerticalSwitch
): boolean {
  return vertical.keys.every((k) => draft[k]?.enabled !== false);
}

function getHubVerticalPauseMessage(
  draft: Record<ModuleSwitchKey, ModuleSwitchItem>,
  vertical: ConsolidatedVerticalSwitch
): string {
  for (const k of vertical.keys) {
    const msg = draft[k]?.pause_message;
    if (typeof msg === 'string' && msg.trim().length > 0) return msg;
  }
  return draft[vertical.keys[0]]?.pause_message || '';
}

export function HubOverviewPanel({
  selectedHub,
  metrics,
  canConfirmManualPayments,
  moduleSwitchesDraft,
  onChangeModuleSwitchesDraft,
  onSaveModuleSwitches,
  isSavingSwitches,
  officeContactDraft,
  onChangeOfficeContactDraft,
  onSaveOfficeContact,
  isSavingContact,
  onNavigateSection,
}: HubOverviewPanelProps) {
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const [switchesTouched, setSwitchesTouched] = useState(false);

  const handleToggleConsolidatedService = async (
    vertical: ConsolidatedVerticalSwitch
  ) => {
    const currentlyEnabled = isHubVerticalEnabled(
      moduleSwitchesDraft,
      vertical
    );
    const nextEnabled = !currentlyEnabled;

    if (!nextEnabled) {
      const ok = await confirm({
        title: `Pause ${vertical.title} in ${selectedHub.name}?`,
        description: `Pausing "${vertical.title}" affects only ${selectedHub.name} — other hubs stay unaffected. Visitors in ${selectedHub.name} will see your optional pause notice once you save changes.`,
        confirmLabel: `Pause in ${selectedHub.name}`,
        cancelLabel: 'Keep Active',
        variant: 'warning',
      });
      if (!ok) return;
    }

    onChangeModuleSwitchesDraft((prev) => {
      const next = { ...prev };
      for (const key of vertical.keys) {
        next[key] = {
          ...next[key],
          enabled: nextEnabled,
        };
      }
      return next;
    });
    setSwitchesTouched(true);
  };

  const handlePauseMessageChange = (
    vertical: ConsolidatedVerticalSwitch,
    message: string
  ) => {
    onChangeModuleSwitchesDraft((prev) => {
      const next = { ...prev };
      for (const key of vertical.keys) {
        next[key] = {
          ...next[key],
          pause_message: message,
        };
      }
      return next;
    });
    setSwitchesTouched(true);
  };

  const handleSaveSwitchesClick = async () => {
    await onSaveModuleSwitches();
    setSwitchesTouched(false);
    toast.success(`Saved local service switches for ${selectedHub.name}.`);
  };

  const handleSaveContactSubmit = async (e: React.FormEvent) => {
    await onSaveOfficeContact(e);
    toast.success(`Saved branch contact & hours for ${selectedHub.name}.`);
  };

  const attentionCards = useMemo(
    () => [
      {
        id: 'pending-listings',
        label: 'Pending Listings',
        count: metrics.pendingListingsCount,
        icon: Store,
        section: 'listings' as HubManagerSectionId,
        subTab: 'listings',
        tone:
          metrics.pendingListingsCount > 0
            ? 'border-amber-500/35 bg-amber-500/8 text-amber-800 dark:text-amber-200'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]',
      },
      {
        id: 'pending-partner-kyc',
        label: 'Pending Partner KYC',
        count: metrics.pendingPartnerKycCount,
        icon: UserCheck,
        section: 'partners' as HubManagerSectionId,
        subTab: undefined,
        tone:
          metrics.pendingPartnerKycCount > 0
            ? 'border-sky-500/35 bg-sky-500/8 text-sky-800 dark:text-sky-200'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]',
      },
      {
        id: 'pending-business-claims',
        label: 'Pending Business Claims',
        count: metrics.pendingBusinessClaimsCount,
        icon: ShieldCheck,
        section: 'listings' as HubManagerSectionId,
        subTab: 'claims',
        tone:
          metrics.pendingBusinessClaimsCount > 0
            ? 'border-violet-500/35 bg-violet-500/8 text-violet-800 dark:text-violet-200'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]',
      },
      {
        id: 'open-reports',
        label: 'Open Issue & Bulletin Reports',
        count: metrics.openReportsCount,
        icon: Flag,
        section: 'bulletins' as HubManagerSectionId,
        subTab: 'listing_issues',
        tone:
          metrics.openReportsCount > 0
            ? 'border-rose-500/35 bg-rose-500/8 text-rose-800 dark:text-rose-200'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]',
      },
      {
        id: 'pending-localities',
        label: 'Pending Locality Names',
        count: metrics.pendingLocalitiesCount,
        icon: MapPin,
        section: 'localities' as HubManagerSectionId,
        subTab: undefined,
        tone:
          metrics.pendingLocalitiesCount > 0
            ? 'border-amber-500/35 bg-amber-500/8 text-amber-800 dark:text-amber-200'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]',
      },
      {
        id: 'active-pnd-orders',
        label: 'Active Pick N Drop Orders',
        count: metrics.activePndOrdersCount,
        icon: Truck,
        section: 'pnd_fleet' as HubManagerSectionId,
        subTab: undefined,
        tone:
          metrics.activePndOrdersCount > 0
            ? 'border-emerald-500/35 bg-emerald-500/8 text-emerald-800 dark:text-emerald-200'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]',
      },
      {
        id: 'pending-civic-corrections',
        label: 'Pending Civic Corrections',
        count: metrics.pendingCivicCorrectionsCount,
        icon: Landmark,
        section: 'civic' as HubManagerSectionId,
        subTab: 'corrections',
        tone:
          metrics.pendingCivicCorrectionsCount > 0
            ? 'border-indigo-500/35 bg-indigo-500/8 text-indigo-800 dark:text-indigo-200'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]',
      },
    ],
    [metrics]
  );

  return (
    <div
      data-testid="hub-manager-panel-overview"
      className="space-y-4 w-full min-w-0 max-w-full overflow-x-hidden"
    >
      {confirmDialog}

      {/* 1. Needs Attention Strip (Clickable Quick-Jump Cards) */}
      <section
        aria-label="Needs Attention"
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 space-y-2.5 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
            <h2 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
              Needs Attention in {selectedHub.name}
            </h2>
          </div>
          <span className="text-[11px] font-medium text-[var(--ps-text-muted)]">
            Click any card to open its moderation or dispatch queue
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
          {attentionCards.map((card) => {
            const CardIcon = card.icon;
            return (
              <button
                key={card.id}
                type="button"
                data-testid={`hub-attention-card-${card.id}`}
                onClick={() => onNavigateSection(card.section, card.subTab)}
                className={`group flex flex-col justify-between rounded-xl border p-2.5 text-left transition-all hover:border-[var(--ps-accent)] cursor-pointer min-w-0 ${card.tone}`}
              >
                <div className="flex items-center justify-between gap-1.5 w-full">
                  <CardIcon className="h-4 w-4 shrink-0 opacity-85" />
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-50 group-hover:translate-x-0.5 group-hover:opacity-100 transition-all" />
                </div>
                <div className="mt-2 min-w-0">
                  <p className="font-mono text-lg sm:text-xl font-black tabular-nums leading-tight">
                    {card.count}
                  </p>
                  <p className="text-[11px] font-bold leading-snug truncate mt-0.5">
                    {card.label}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Hub Health KPI Grid (2-col mobile / 4-col desktop + Payment Authority Badge) */}
      <section
        aria-label="Hub Health KPIs"
        className="space-y-2.5"
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 shadow-xs space-y-1">
            <div className="flex items-center justify-between gap-1.5 text-xs text-[var(--ps-text-muted)]">
              <span className="font-bold truncate">Published Businesses</span>
              <Store className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
            </div>
            <p
              data-testid="hub-kpi-published-businesses"
              className="font-mono text-xl font-black text-[var(--ps-text)] tabular-nums"
            >
              {metrics.publishedBusinessesCount}
            </p>
            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
              Verified &amp; live in {selectedHub.name}
            </p>
          </div>

          <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 shadow-xs space-y-1">
            <div className="flex items-center justify-between gap-1.5 text-xs text-[var(--ps-text-muted)]">
              <span className="font-bold truncate">Active Online Drivers</span>
              <Truck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            </div>
            <p
              data-testid="hub-kpi-online-drivers"
              className="font-mono text-xl font-black text-[var(--ps-text)] tabular-nums"
            >
              {metrics.activeOnlineDriversCount}
            </p>
            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
              Across the 5 Pick N Drop fleet tiers
            </p>
          </div>

          <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 shadow-xs space-y-1">
            <div className="flex items-center justify-between gap-1.5 text-xs text-[var(--ps-text-muted)]">
              <span className="font-bold truncate">Live Community Bulletins</span>
              <Megaphone className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
            </div>
            <p
              data-testid="hub-kpi-live-bulletins"
              className="font-mono text-xl font-black text-[var(--ps-text)] tabular-nums"
            >
              {metrics.liveBulletinsCount}
            </p>
            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
              Active announcements in {selectedHub.name}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigateSection('verticals')}
            className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 shadow-xs space-y-1 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-1.5 text-xs text-[var(--ps-text-muted)]">
              <span className="font-bold truncate">
                Active Print &amp; Booking Orders
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <Printer className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <Calendar className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              </div>
            </div>
            <p
              data-testid="hub-kpi-active-print-booking-orders"
              className="font-mono text-xl font-black text-[var(--ps-text)] tabular-nums"
            >
              {metrics.activePrintAndBookingOrdersCount}
            </p>
            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
              In-progress orders in Verticals Desk
            </p>
          </button>
        </div>

        {/* Payment Authority Badge Strip */}
        <div
          data-testid="hub-payment-authority-strip"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 text-xs"
        >
          <div className="flex items-center gap-2 min-w-0">
            {canConfirmManualPayments ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
            )}
            <span className="font-bold text-[var(--ps-text)]">
              Hub Payment Authority:
            </span>
            <span
              data-testid="hub-payment-authority-badge"
              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                canConfirmManualPayments
                  ? 'border-emerald-500/30 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                  : 'border-amber-500/30 bg-amber-500/12 text-amber-800 dark:text-amber-200'
              }`}
            >
              {canConfirmManualPayments
                ? 'Manual Payment Approval Enabled'
                : 'Read-Only View'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigateSection('payments')}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
          >
            <span>Open Hub Payments</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>

      {/* 3 & 4. Local Service Switches Card + Local Branch Contact & Hours Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Local Service Switches Card (7 Consolidated Verticals) */}
        <section
          data-testid="hub-local-service-switches-card"
          className="lg:col-span-7 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-xs space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                Local Service Switches ({selectedHub.name})
              </h2>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Control which of the 7 platform services are open to visitors in {selectedHub.name}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSaveSwitchesClick()}
              disabled={isSavingSwitches}
              data-testid="hub-save-module-switches-btn"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer shrink-0"
            >
              {isSavingSwitches ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>
                {switchesTouched ? 'Save Switch Changes' : 'Save Switches'}
              </span>
            </button>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-sky-500/30 bg-sky-500/8 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
            <Info className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            <span className="font-semibold">
              Pausing a service here affects only {selectedHub.name} — other hubs stay unaffected.
            </span>
          </div>

          <div className="space-y-2">
            {CONSOLIDATED_VERTICAL_SWITCHES.map((vertical) => {
              const enabled = isHubVerticalEnabled(
                moduleSwitchesDraft,
                vertical
              );
              const pauseMessage = getHubVerticalPauseMessage(
                moduleSwitchesDraft,
                vertical
              );

              return (
                <div
                  key={vertical.id}
                  data-testid={`hub-service-switch-row-${vertical.id}`}
                  className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-extrabold text-[var(--ps-text)]">
                          {vertical.title}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                            enabled
                              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {enabled ? 'Active' : `Paused in ${selectedHub.name}`}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)] line-clamp-1 mt-0.5">
                        {vertical.description}
                      </p>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      data-testid={`hub-service-toggle-${vertical.id}`}
                      onClick={() =>
                        void handleToggleConsolidatedService(vertical)
                      }
                      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                        enabled
                          ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {enabled ? (
                        <ToggleRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <ToggleLeft className="h-4 w-4" />
                      )}
                      <span>{enabled ? 'Live' : 'Paused'}</span>
                    </button>
                  </div>

                  <input
                    type="text"
                    value={pauseMessage}
                    onChange={(e) =>
                      handlePauseMessageChange(vertical, e.target.value)
                    }
                    placeholder={`Optional notice for ${selectedHub.name} visitors...`}
                    data-testid={`hub-service-pause-msg-${vertical.id}`}
                    className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  />
                </div>
              );
            })}
          </div>
        </section>

        {/* Local Branch Contact & Hours Card */}
        <form
          onSubmit={(e) => void handleSaveContactSubmit(e)}
          data-testid="hub-local-branch-contact-card"
          className="lg:col-span-5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-xs space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                Local Branch Contact &amp; Hours
              </h2>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Shown in the footer, help desk, and order receipts for {selectedHub.name}.
              </p>
            </div>
            <button
              type="submit"
              disabled={isSavingContact}
              data-testid="hub-save-office-contact-btn"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer shrink-0"
            >
              {isSavingContact ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>Save Contact</span>
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="hub-branch-address"
                className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text)] mb-1"
              >
                <Building2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Branch Office Address</span>
              </label>
              <input
                id="hub-branch-address"
                type="text"
                value={officeContactDraft.address || ''}
                onChange={(e) =>
                  onChangeOfficeContactDraft((prev) => ({
                    ...prev,
                    address: e.target.value,
                  }))
                }
                data-testid="hub-office-address-input"
                placeholder={`e.g. Tedim Road, ${selectedHub.name}`}
                className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              <PhoneInput
                label="Branch Support Phone"
                variant="sm"
                value={officeContactDraft.phone || ''}
                onChange={(val) =>
                  onChangeOfficeContactDraft((prev) => ({
                    ...prev,
                    phone: val,
                  }))
                }
                testId="hub-office-phone-input"
              />

              <PhoneInput
                label="Branch WhatsApp Number"
                variant="sm"
                value={officeContactDraft.whatsapp || ''}
                onChange={(val) =>
                  onChangeOfficeContactDraft((prev) => ({
                    ...prev,
                    whatsapp: val,
                  }))
                }
                testId="hub-office-whatsapp-input"
              />
            </div>

            <div>
              <label
                htmlFor="hub-branch-email"
                className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text)] mb-1"
              >
                <Mail className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Support Email</span>
              </label>
              <input
                id="hub-branch-email"
                type="email"
                value={officeContactDraft.email || ''}
                onChange={(e) =>
                  onChangeOfficeContactDraft((prev) => ({
                    ...prev,
                    email: e.target.value,
                  }))
                }
                data-testid="hub-office-email-input"
                placeholder="support@ddoodle.in"
                className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>

            <div>
              <label
                htmlFor="hub-branch-hours"
                className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text)] mb-1"
              >
                <Clock className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Operating Hours</span>
              </label>
              <input
                id="hub-branch-hours"
                type="text"
                value={officeContactDraft.operating_hours || ''}
                onChange={(e) =>
                  onChangeOfficeContactDraft((prev) => ({
                    ...prev,
                    operating_hours: e.target.value,
                  }))
                }
                data-testid="hub-office-hours-input"
                placeholder="Mon–Sat, 8:00 AM – 8:00 PM"
                className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

export default HubOverviewPanel;
