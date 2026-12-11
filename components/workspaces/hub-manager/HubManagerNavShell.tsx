'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Eye,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { WorkspaceHelpButton } from '@/components/guides/WorkspaceHelpDrawer';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import type { ServiceHubRecord } from '@/lib/config/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export type HubManagerSectionId =
  | 'overview'
  | 'listings'
  | 'partners'
  | 'bulletins'
  | 'civic'
  | 'pnd_fleet'
  | 'verticals'
  | 'localities'
  | 'payments';

export interface HubManagerNavItem {
  id: HubManagerSectionId;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
  badge?: string | number;
  hidden?: boolean;
}

export interface HubManagerNavGroup {
  id: string;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
  items: HubManagerNavItem[];
}

export interface HubManagerNavShellProps {
  groups: HubManagerNavGroup[];
  activeId: HubManagerSectionId;
  onSelect: (id: HubManagerSectionId) => void;
  selectedHub: ServiceHubRecord;
  accessibleHubs: ServiceHubRecord[];
  onSelectHub: (hub: ServiceHubRecord) => void;
  canSwitchHub: boolean;
  isPreviewMode?: boolean;
  headerActionsSlot?: React.ReactNode;
  children: React.ReactNode;
}

function sumGroupBadge(group: HubManagerNavGroup): number {
  return group.items.reduce((acc, item) => {
    const n = typeof item.badge === 'number' ? item.badge : 0;
    return acc + (Number.isFinite(n) && n > 0 ? n : 0);
  }, 0);
}

export function HubManagerNavShell({
  groups,
  activeId,
  onSelect,
  selectedHub,
  accessibleHubs,
  onSelectHub,
  canSwitchHub,
  isPreviewMode = false,
  headerActionsSlot,
  children,
}: HubManagerNavShellProps) {
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' && typeof window !== 'undefined') {
        window.location.replace('/');
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const [isDesktopCollapsed, setIsDesktopCollapsed] = useState(false);

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(
    () =>
      Object.fromEntries(groups.map((g) => [g.id, true])) as Record<
        string,
        boolean
      >
  );

  const visibleGroups = useMemo(
    () =>
      groups
        .map((g) => ({
          ...g,
          items: g.items.filter((it) => !it.hidden),
        }))
        .filter((g) => g.items.length > 0),
    [groups]
  );

  const activeGroup =
    visibleGroups.find((g) => g.items.some((it) => it.id === activeId)) ??
    visibleGroups[0];
  const activeItem =
    activeGroup?.items.find((it) => it.id === activeId) ??
    activeGroup?.items[0];
  const activeContext = { group: activeGroup, item: activeItem };

  const urgentItems = useMemo(
    () =>
      visibleGroups.flatMap((group) =>
        group.items.flatMap((item) => {
          const count = typeof item.badge === 'number' ? item.badge : Number(item.badge);
          return Number.isFinite(count) && count > 0
            ? [{ id: item.id, label: item.label, count }]
            : [];
        })
      ),
    [visibleGroups]
  );

  const notifyConsoleNavInteract = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('dd:console-nav-interact'));
    }
  };

  const toggleGroup = (groupId: string) => {
    notifyConsoleNavInteract();
    setExpandedGroups((prev) => ({
      ...prev,
      [groupId]: prev[groupId] === false,
    }));
  };

  const handleSelectItem = (itemId: HubManagerSectionId) => {
    notifyConsoleNavInteract();
    onSelect(itemId);
  };

  const hubOptions = useMemo(
    () =>
      accessibleHubs.map((hub) => ({
        value: hub.id,
        label: `Active Hub: ${hub.name}`,
        description: `${hub.state} · Regional Service Hub`,
      })),
    [accessibleHubs]
  );

  const renderHubPillOrSelector = (compactMobile = false) => {
    if (canSwitchHub && accessibleHubs.length > 1) {
      return (
        <div
          data-testid={
            compactMobile
              ? 'hub-manager-mobile-hub-switcher'
              : 'hub-manager-header-hub-switcher'
          }
          className={compactMobile ? 'w-44 shrink-0' : 'w-56 shrink-0'}
        >
          <CustomSelectModal
            options={hubOptions}
            value={selectedHub.id}
            onChange={(hubId) => {
              const target = accessibleHubs.find((h) => h.id === hubId);
              if (target) onSelectHub(target);
            }}
            label="Select Assigned Hub"
            hideLabel
            placeholder={`Active Hub: ${selectedHub.name}`}
            testId={
              compactMobile
                ? 'hub-manager-mobile-hub-select'
                : 'hub-manager-hub-select'
            }
            className={
              compactMobile
                ? '[&>button]:min-h-[44px] [&>button]:h-11 [&>button]:py-1 [&>button]:text-xs [&>button]:font-bold'
                : '[&>button]:min-h-[32px] [&>button]:h-8 [&>button]:py-1 [&>button]:text-xs [&>button]:font-bold'
            }
          />
        </div>
      );
    }

    return (
      <span
        data-testid="hub-manager-scoped-hub-pill"
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold text-[var(--ps-text)]"
      >
        <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
        <span className="truncate">
          {selectedHub.name} Hub · Scoped Access
        </span>
      </span>
    );
  };

  return (
    <div className="w-full max-w-full overflow-x-hidden text-[var(--ps-text)]">
      {/* MOBILE / TABLET (< lg): Single Compact Sticky Top Strip with Active Hub Pill + Unified Breadcrumb Selector */}
      <div
        data-testid="hub-manager-mobile-top-strip"
        data-console-nav="true"
        className="lg:hidden sticky top-[var(--header-visible-height,0px)] z-[35] mb-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-sm p-2.5 shadow-xs space-y-2 transition-[top] duration-200"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {renderHubPillOrSelector(true)}
            {isPreviewMode && (
              <span
                data-testid="hub-manager-mobile-preview-badge"
                className="inline-flex items-center gap-1 rounded-md bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-700 dark:text-purple-300 shrink-0"
              >
                <Eye className="h-2.5 w-2.5" />
                <span>Preview</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {headerActionsSlot}
            <WorkspaceHelpButton
              roleId="hub_manager"
              activeTab={activeContext.item?.label || activeId}
              compact
              testId="hub-manager-mobile-help-btn"
            />
          </div>
        </div>

        <div className="w-full min-w-0">
          <CustomSelectModal
            value={activeId}
            onChange={(itemId) =>
              handleSelectItem(itemId as HubManagerSectionId)
            }
            label="Navigate Hub Console"
            hideLabel
            placeholder={
              activeContext.group && activeContext.item
                ? `${activeContext.group.shortLabel || activeContext.group.label} › ${activeContext.item.label}`
                : 'Select section'
            }
            testId="hub-manager-mobile-section-select"
            className="[&>button]:min-h-[44px] [&>button]:h-11 [&>button]:py-1.5 [&>button]:text-xs [&>button]:font-bold"
            options={visibleGroups.flatMap((group) =>
              group.items.map((item) => {
                const hasBadge =
                  item.badge !== undefined &&
                  item.badge !== '' &&
                  item.badge !== 0;
                const groupPrefix = group.shortLabel || group.label;
                return {
                  value: item.id,
                  label: `${groupPrefix} › ${item.label}${hasBadge ? ` (${item.badge})` : ''}`,
                  group: group.label,
                };
              })
            )}
          />
        </div>

        {/* v40-U1: urgent-count pills — one tap to the queues that need attention */}
        {urgentItems.length > 0 && (
          <div
            role="group"
            aria-label="Needs attention"
            data-testid="hub-manager-mobile-urgent-pills"
            className="-mx-0.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-x-contain px-0.5"
          >
            {urgentItems.map((item) => {
              const isActive = item.id === activeId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectItem(item.id)}
                  aria-pressed={isActive}
                  data-testid={`hub-manager-urgent-pill-${item.id}`}
                  className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                    isActive
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                  }`}
                >
                  <span className="max-w-[9.5rem] truncate">{item.label}</span>
                  <span
                    className={`inline-flex min-w-[1.25rem] h-5 items-center justify-center rounded-full px-1.5 text-[10px] tabular-nums ${
                      isActive
                        ? 'bg-[var(--ps-accent-fg)]/20 text-[var(--ps-accent-fg)]'
                        : 'bg-rose-500 text-white'
                    }`}
                  >
                    {item.count > 99 ? '99+' : item.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* DESKTOP (lg+): Top Context Header Bar */}
      <div
        data-testid="hub-manager-desktop-header"
        className="hidden lg:flex items-center justify-between gap-3 mb-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-2.5 shadow-xs"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs">
            <Building2 className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base font-extrabold tracking-tight text-[var(--ps-text)] truncate">
                {selectedHub.name} Hub Console
              </h1>
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <MapPin className="h-2.5 w-2.5 text-[var(--ps-accent)]" />
                {selectedHub.state}
              </span>
              {isPreviewMode && (
                <span
                  data-testid="hub-manager-preview-badge"
                  className="inline-flex items-center gap-1 rounded-md bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-700 dark:text-purple-300"
                >
                  <Eye className="h-2.5 w-2.5" />
                  <span>Superadmin Hub View</span>
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
              Regional moderation, local service switches, Pick N Drop fleet, and hub operations for {selectedHub.name}.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {renderHubPillOrSelector(false)}
          {headerActionsSlot}
        </div>
      </div>

      {/* MAIN LAYOUT: Fixed Desktop Sidebar (w-60 shrink-0) + Fluid Main Pane (flex-1 min-w-0 max-w-full overflow-x-hidden) */}
      <div className="flex w-full min-w-0 max-w-full items-start gap-4 overflow-x-hidden">
        <aside
          data-testid="hub-manager-desktop-sidebar"
          data-console-nav="true"
          aria-label="Hub Manager navigation"
          className={`hidden lg:flex sticky top-[calc(var(--header-visible-height,0px)+0.75rem)] max-h-[calc(100dvh-var(--header-visible-height,0px)-1.5rem)] z-[30] flex-col shrink-0 self-start overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-xs transition-[width] duration-200 ${
            isDesktopCollapsed ? 'w-16' : 'w-60'
          }`}
        >
          {/* Sidebar Header */}
          <div
            className={`flex items-center gap-2 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] ${
              isDesktopCollapsed
                ? 'justify-center px-2 py-2.5'
                : 'justify-between px-3 py-2.5'
            }`}
          >
            {!isDesktopCollapsed && (
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] truncate">
                  {selectedHub.name} Desk
                </div>
                {activeContext.item && (
                  <div className="text-xs font-bold text-[var(--ps-text)] truncate">
                    {activeContext.item.label}
                  </div>
                )}
              </div>
            )}
            <div className="flex items-center gap-1 shrink-0">
              {!isDesktopCollapsed && (
                <WorkspaceHelpButton
                  roleId="hub_manager"
                  activeTab={activeContext.item?.label || activeId}
                  compact
                  testId="hub-manager-sidebar-help-btn"
                />
              )}
              <button
                type="button"
                onClick={() => {
                  notifyConsoleNavInteract();
                  setIsDesktopCollapsed((prev) => !prev);
                }}
                aria-label={
                  isDesktopCollapsed
                    ? 'Expand Hub Manager navigation'
                    : 'Collapse Hub Manager navigation'
                }
                title={
                  isDesktopCollapsed
                    ? 'Expand navigation'
                    : 'Collapse navigation'
                }
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
              >
                {isDesktopCollapsed ? (
                  <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {/* Scrollable Nav Groups */}
          <div
            className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${
              isDesktopCollapsed ? 'px-2 py-2' : 'px-2.5 py-2.5'
            }`}
          >
            <nav
              className={`space-y-2 ${
                isDesktopCollapsed ? 'flex flex-col items-center' : ''
              }`}
            >
              {visibleGroups.map((group) => {
                const GroupIcon = group.icon;
                const isGroupActive = activeContext.group?.id === group.id;
                const isExpanded = expandedGroups[group.id] !== false;
                const totalBadge = sumGroupBadge(group);

                if (isDesktopCollapsed) {
                  return (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => {
                        if (!isGroupActive && group.items[0]) {
                          handleSelectItem(group.items[0].id);
                        }
                        if (group.items.length > 1) {
                          setIsDesktopCollapsed(false);
                        }
                      }}
                      title={group.label}
                      aria-label={group.label}
                      className={`relative inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                        isGroupActive
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                          : 'border-transparent text-[var(--ps-text-muted)] hover:border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <GroupIcon className="h-4 w-4" aria-hidden="true" />
                      {totalBadge > 0 && (
                        <span
                          aria-hidden="true"
                          className="absolute right-1 top-1 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-[var(--ps-surface)]"
                        />
                      )}
                    </button>
                  );
                }

                return (
                  <div key={group.id} className="space-y-1">
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.id)}
                      aria-expanded={isExpanded}
                      className={`flex w-full h-8 items-center justify-between gap-2 rounded-lg px-2 text-left text-[10.5px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                        isGroupActive
                          ? 'bg-[var(--ps-surface-alt)]/70 text-[var(--ps-text)]'
                          : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <GroupIcon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isGroupActive
                              ? 'text-[var(--ps-accent)]'
                              : 'text-[var(--ps-text-muted)]'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{group.label}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 shrink-0">
                        {!isExpanded && totalBadge > 0 && (
                          <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--ps-text-muted)]">
                            {totalBadge}
                          </span>
                        )}
                        {isExpanded ? (
                          <ChevronDown
                            className="h-3.5 w-3.5 text-[var(--ps-text-muted)]"
                            aria-hidden="true"
                          />
                        ) : (
                          <ChevronRight
                            className="h-3.5 w-3.5 text-[var(--ps-text-muted)]"
                            aria-hidden="true"
                          />
                        )}
                      </span>
                    </button>

                    {isExpanded && (
                      <div className="space-y-0.5 border-l border-[var(--ps-border)] ml-2 pl-2">
                        {group.items.map((item) => {
                          const ItemIcon = item.icon;
                          const isItemActive = item.id === activeId;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              data-testid={`hub-manager-nav-item-${item.id}`}
                              onClick={() => handleSelectItem(item.id)}
                              aria-current={isItemActive ? 'page' : undefined}
                              className={`flex w-full h-9 items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs font-semibold transition-colors cursor-pointer ${
                                isItemActive
                                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                                  : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <ItemIcon
                                  className="h-3.5 w-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span className="truncate">{item.label}</span>
                              </span>
                              {item.badge !== undefined &&
                                item.badge !== '' &&
                                item.badge !== 0 && (
                                  <span
                                    className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                                      isItemActive
                                        ? 'bg-[var(--ps-accent-fg)]/20 text-[var(--ps-accent-fg)]'
                                        : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                                    }`}
                                  >
                                    {item.badge}
                                  </span>
                                )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Active Workspace Pane */}
        <div className="flex-1 min-w-0 max-w-full overflow-x-hidden">
          {children}
        </div>
      </div>
    </div>
  );
}

export default HubManagerNavShell;
