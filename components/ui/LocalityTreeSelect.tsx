'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  ChevronDown,
  CornerDownRight,
  Globe,
  MapPin,
  PlusCircle,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { SuggestLocalityModal } from '@/components/shared/SuggestLocalityModal';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import {
  buildHubLocalityTree,
  findLocalityNode,
  formatLocalityBreadcrumb,
  normalizeLocalityNodes,
  type LocalityInputItem,
  type LocalityNode,
} from '@/lib/geography/localityTree';

export interface LocalityTreeSelectProps {
  /** Selected value (can be locality ID, slug, display_name, or 'all' / '') */
  value: string;
  /** Emits the selected value string (controlled by `valueMode`) and resolved `LocalityNode | null` */
  onChange: (value: string, node: LocalityNode | null) => void;
  /** Which field of `LocalityNode` to emit as `value` in `onChange`. Defaults to `'display_name'`. */
  valueMode?: 'id' | 'slug' | 'display_name' | 'name';
  /** Alias for `valueMode` */
  valueFormat?: 'id' | 'slug' | 'display_name' | 'name';
  /** Optional explicit locality dataset; defaults to `useAppConfig().hubLocalities` */
  localities?: readonly LocalityInputItem[] | null;
  /** Optional explicit hub ID filter; defaults to activeHub.id unless `groupByHub` is true */
  hubId?: string | null;
  /** Optional explicit hub display name */
  hubName?: string | null;
  /** Group localities by Service Hub (`Hub -> L1 -> L2`) */
  groupByHub?: boolean;
  /** Include an "All Localities" / "All <Hub>" reset option at the top (ideal for discovery filters) */
  includeAllOption?: boolean;
  /** Custom value for the "All" option (defaults to `'all'` or `''` based on caller's initial value) */
  allOptionValue?: string;
  /** Custom label for the "All" option (defaults to `"All Localities"` or `"All <Hub>"`) */
  allOptionLabel?: string;
  /** Show footer CTA "Can't find your locality? Suggest one" opening `SuggestLocalityModal` */
  showSuggestCta?: boolean;
  /** Alias for `showSuggestCta` */
  allowSuggestLocality?: boolean;
  /** Compact trigger styling */
  compact?: boolean;
  placeholder?: string;
  label?: string;
  hideLabel?: boolean;
  disabled?: boolean;
  id?: string;
  testId?: string;
  className?: string;
  triggerClassName?: string;
  /** Show leading MapPin icon inside the trigger button */
  showPinIcon?: boolean;
}

/**
 * Sprint v30c — Canonical 2-Level Hierarchical Locality Selector (`Hub → L1 Area → L2 Sub-Locality`)
 *
 * - Portal-rendered at `z-[120]` (backdrop `z-[115]`) so it stacks above FormModal (`z-[100]`), ZERO native `<select>`.
 * - Ref-counted `useModalLock` for scroll lock + Escape/Android hardware back handling.
 * - Visual indentation for L2 sub-localities (`New Lamka` → `↳ Dorcas Veng`).
 * - Instant search matching both parent Area and child Sub-Locality names/aliases.
 * - Optional footer CTA opening `<SuggestLocalityModal />`.
 */
export function LocalityTreeSelect({
  value,
  onChange,
  valueMode,
  valueFormat,
  localities: propLocalities,
  hubId,
  hubName,
  groupByHub = false,
  includeAllOption = false,
  allOptionValue,
  allOptionLabel,
  showSuggestCta,
  allowSuggestLocality,
  compact: _compact = false,
  placeholder = 'Select locality or veng...',
  label,
  hideLabel = false,
  disabled = false,
  id,
  testId,
  className = '',
  triggerClassName = '',
  showPinIcon = true,
}: LocalityTreeSelectProps) {
  const effectiveValueMode = valueMode || valueFormat || 'display_name';
  const effectiveShowSuggestCta =
    showSuggestCta !== undefined
      ? showSuggestCta
      : allowSuggestLocality !== undefined
        ? allowSuggestLocality
        : true;
  void _compact;
  void effectiveShowSuggestCta;
  const isMounted = useHydrated();
  const { hubs, activeHub, hubLocalities, localities: configLocalities } =
    useAppConfig();

  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestModalOpen, setSuggestModalOpen] = useState(false);
  const [suggestDefaultParentId, setSuggestDefaultParentId] = useState<
    string | null
  >(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useModalLock(isOpen, () => setIsOpen(false));

  const effectiveHubId = useMemo(() => {
    if (groupByHub) return null;
    if (hubId !== undefined) return hubId;
    return activeHub?.id || null;
  }, [groupByHub, hubId, activeHub?.id]);

  const effectiveHubName = useMemo(() => {
    if (hubName && hubName.trim()) return hubName.trim();
    if (effectiveHubId) {
      const matched = hubs.find((h) => h.id === effectiveHubId);
      if (matched) return matched.name;
    }
    return activeHub?.name || 'Local Hub';
  }, [hubName, effectiveHubId, hubs, activeHub?.name]);

  const sourceLocalities = useMemo<readonly LocalityInputItem[]>(() => {
    if (Array.isArray(propLocalities) && propLocalities.length > 0) {
      return propLocalities;
    }
    if (Array.isArray(hubLocalities) && hubLocalities.length > 0) {
      return hubLocalities;
    }
    return configLocalities || [];
  }, [propLocalities, hubLocalities, configLocalities]);

  const resolvedAllValue = useMemo(() => {
    if (allOptionValue !== undefined) return allOptionValue;
    return value === '' ? '' : 'all';
  }, [allOptionValue, value]);

  const resolvedAllLabel = useMemo(() => {
    if (allOptionLabel) return allOptionLabel;
    return effectiveHubName ? `All ${effectiveHubName}` : 'All Localities';
  }, [allOptionLabel, effectiveHubName]);

  const selectedNode = useMemo(() => {
    if (!value || value.toLowerCase() === 'all') return null;
    return findLocalityNode(value, sourceLocalities, {
      hubId: effectiveHubId,
      includeInactive: true,
    });
  }, [value, sourceLocalities, effectiveHubId]);

  const isAllSelected =
    includeAllOption &&
    (!value ||
      value.toLowerCase() === 'all' ||
      value === resolvedAllValue);

  const triggerText = useMemo(() => {
    if (isAllSelected) return resolvedAllLabel;
    if (selectedNode) return selectedNode.breadcrumb;
    if (value && value.toLowerCase() !== 'all') {
      return formatLocalityBreadcrumb(value, sourceLocalities);
    }
    return placeholder;
  }, [
    isAllSelected,
    resolvedAllLabel,
    selectedNode,
    value,
    sourceLocalities,
    placeholder,
  ]);

  // Build grouped Hub -> L1 -> L2 tree
  const hubGroups = useMemo(() => {
    const targetHubs =
      groupByHub && hubs.length > 0
        ? hubs
        : [
            hubs.find((h) => h.id === effectiveHubId) ||
              activeHub || {
                id: effectiveHubId || 'default',
                slug: 'default',
                name: effectiveHubName,
              },
          ];

    if (!groupByHub) {
      const { l1Areas, allNodes } = normalizeLocalityNodes(sourceLocalities, {
        hubId: effectiveHubId,
      });
      return [
        {
          hub: targetHubs[0],
          l1Areas,
          allNodes,
          totalAreasCount: l1Areas.length,
          totalSubLocalitiesCount: allNodes.length - l1Areas.length,
        },
      ];
    }

    return buildHubLocalityTree(targetHubs, sourceLocalities);
  }, [
    groupByHub,
    hubs,
    effectiveHubId,
    activeHub,
    effectiveHubName,
    sourceLocalities,
  ]);

  // Filter tree by searchQuery (matching L1 Area name/aliases OR L2 Sub-Locality name/aliases)
  const filteredHubGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return hubGroups;

    return hubGroups
      .map((group) => {
        const hubMatch = group.hub.name.toLowerCase().includes(q);
        const filteredL1: Array<{
          l1: LocalityNode;
          visibleChildren: LocalityNode[];
          l1MatchesDirectly: boolean;
        }> = [];

        for (const l1 of group.l1Areas) {
          const l1Matches =
            hubMatch ||
            l1.display_name.toLowerCase().includes(q) ||
            l1.slug.toLowerCase().includes(q) ||
            l1.aliases.some((a) => a.toLowerCase().includes(q));

          const matchingChildren = l1.children.filter(
            (l2) =>
              l2.display_name.toLowerCase().includes(q) ||
              l2.breadcrumb.toLowerCase().includes(q) ||
              l2.slug.toLowerCase().includes(q) ||
              l2.aliases.some((a) => a.toLowerCase().includes(q))
          );

          if (l1Matches) {
            // If parent L1 matches (e.g. "New Lamka"), show L1 AND all its L2 children (or matching ones if user typed a more specific child)
            filteredL1.push({
              l1,
              visibleChildren:
                matchingChildren.length > 0 &&
                !l1.display_name.toLowerCase().includes(q)
                  ? matchingChildren
                  : l1.children,
              l1MatchesDirectly: true,
            });
          } else if (matchingChildren.length > 0) {
            filteredL1.push({
              l1,
              visibleChildren: matchingChildren,
              l1MatchesDirectly: false,
            });
          }
        }

        return {
          ...group,
          filteredL1,
        };
      })
      .filter((g) => g.filteredL1.length > 0);
  }, [hubGroups, searchQuery]);

  useEffect(() => {
    if (!isOpen) {
      setSearchQuery('');
      return;
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const emitNodeSelection = (node: LocalityNode | null) => {
    if (!node) {
      onChange(resolvedAllValue, null);
      setIsOpen(false);
      return;
    }
    const outVal =
      effectiveValueMode === 'id'
        ? node.id
        : effectiveValueMode === 'slug'
          ? node.slug
          : node.display_name;
    onChange(outVal, node);
    setIsOpen(false);
  };

  const isNodeSelected = (node: LocalityNode): boolean => {
    if (!selectedNode) return false;
    return selectedNode.id === node.id;
  };

  return (
    <div className={`w-full ${className}`.trim()}>
      {label && !hideLabel && (
        <label
          htmlFor={id}
          className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]"
        >
          {label}
        </label>
      )}

      <button
        id={id}
        type="button"
        disabled={disabled}
        data-testid={testId || 'locality-tree-select-trigger'}
        data-value={value}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={label || placeholder}
        onClick={() => {
          if (!disabled) setIsOpen(true);
        }}
        className={`w-full ${
          _compact ? 'h-8 sm:h-9 px-2.5' : 'h-9 px-3'
        } flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-medium text-[var(--ps-text)] transition-colors hover:bg-[var(--ps-surface-alt)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${triggerClassName}`.trim()}
      >
        <span className="min-w-0 flex items-center gap-2 truncate text-left">
          {showPinIcon && (
            <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
          )}
          <span
            className={`truncate ${
              selectedNode || isAllSelected || (value && value !== 'all')
                ? 'text-[var(--ps-text)]'
                : 'text-[var(--ps-text-muted)]'
            }`}
          >
            {triggerText}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--ps-text-muted)] transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isMounted &&
        createPortal(
          <AnimatePresence>
            {isOpen && (
              <>
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  onClick={() => setIsOpen(false)}
                  className="fixed inset-0 z-[115] bg-black/60 backdrop-blur-xs"
                  aria-hidden="true"
                />

                <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 pointer-events-none">
                  <motion.div
                    role="dialog"
                    aria-modal="true"
                    aria-label={label || placeholder}
                    initial={{ opacity: 0, scale: 0.96, y: 8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: 8 }}
                    transition={{ type: 'spring', damping: 26, stiffness: 340 }}
                    className="pointer-events-auto flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
                  >
                    {/* Header */}
                    <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-4 py-3.5">
                      <div className="min-w-0 flex items-center gap-2">
                        <MapPin className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                        <div className="min-w-0">
                          <h3 className="truncate text-sm font-bold text-[var(--ps-text)]">
                            {label || `Select Locality · ${effectiveHubName}`}
                          </h3>
                          <p className="truncate text-[11px] text-[var(--ps-text-muted)]">
                            Choose a Main Area (L1) or specific Veng / Sub-Locality (L2)
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsOpen(false)}
                        aria-label="Close locality selector"
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Instant Search Bar */}
                    <div className="border-b border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/40 px-3.5 py-2.5">
                      <div className="relative flex items-center">
                        <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                        <input
                          ref={searchInputRef}
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search area or veng (e.g. New Lamka, Dorcas Veng)..."
                          className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-9 text-xs font-medium text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            aria-label="Clear search"
                            className="absolute right-2 inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Scrollable 2-Level Hierarchy List */}
                    <div className="flex-1 overflow-y-auto overscroll-contain p-2 space-y-1.5">
                      {includeAllOption && !searchQuery.trim() && (
                        <button
                          type="button"
                          onClick={() => emitNodeSelection(null)}
                          className={`w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                            isAllSelected
                              ? 'bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] font-bold'
                              : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] font-semibold'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Globe className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                            <div className="min-w-0">
                              <div className="text-xs truncate">
                                {resolvedAllLabel}
                              </div>
                              <div className="text-[10px] font-normal text-[var(--ps-text-muted)]">
                                Show everything across all areas &amp; sub-localities
                              </div>
                            </div>
                          </div>
                          {isAllSelected && (
                            <Check className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                          )}
                        </button>
                      )}

                      {filteredHubGroups.length === 0 ? (
                        <div className="px-4 py-8 text-center space-y-2">
                          <p className="text-xs font-semibold text-[var(--ps-text)]">
                            No matching area or sub-locality found
                          </p>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            {searchQuery.trim()
                              ? `No locality matched "${searchQuery.trim()}".`
                              : 'No verified localities configured for this hub yet.'}
                          </p>
                          {showSuggestCta && (
                            <button
                              type="button"
                              onClick={() => {
                                setSuggestDefaultParentId(null);
                                setIsOpen(false);
                                setSuggestModalOpen(true);
                              }}
                              className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 cursor-pointer"
                            >
                              <PlusCircle className="h-3.5 w-3.5" />
                              <span>
                                Suggest &ldquo;{searchQuery.trim() || 'New Locality'}&rdquo;
                              </span>
                            </button>
                          )}
                        </div>
                      ) : (
                        filteredHubGroups.map((group) => {
                          const items: Array<{
                            l1: LocalityNode;
                            visibleChildren: LocalityNode[];
                            l1MatchesDirectly: boolean;
                          }> =
                            'filteredL1' in group && Array.isArray(group.filteredL1)
                              ? group.filteredL1
                              : group.l1Areas.map((l1) => ({
                                  l1,
                                  visibleChildren: l1.children,
                                  l1MatchesDirectly: true,
                                }));

                          return (
                            <div key={group.hub.id} className="space-y-1">
                              {groupByHub && (
                                <div className="sticky top-0 z-10 flex items-center justify-between rounded-lg bg-[var(--ps-surface-alt)]/90 backdrop-blur-xs px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                  <span>{group.hub.name}</span>
                                  <span>
                                    {group.totalAreasCount} Areas ·{' '}
                                    {group.totalSubLocalitiesCount} Vengs
                                  </span>
                                </div>
                              )}

                              {items.map(({ l1, visibleChildren }) => {
                                const l1Selected = isNodeSelected(l1);
                                return (
                                  <div
                                    key={l1.id}
                                    className="rounded-xl border border-[var(--ps-border)]/60 bg-[var(--ps-bg)]/40 overflow-hidden"
                                  >
                                    {/* L1 Main Area Row */}
                                    <button
                                      type="button"
                                      onClick={() => emitNodeSelection(l1)}
                                      className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                                        l1Selected
                                          ? 'bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] font-bold'
                                          : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] font-semibold'
                                      }`}
                                    >
                                      <div className="min-w-0 flex items-center gap-2">
                                        <span className="inline-flex h-5 items-center rounded-md bg-emerald-500/12 px-1.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
                                          L1
                                        </span>
                                        <span className="truncate text-xs">
                                          {l1.display_name}
                                        </span>
                                        {l1.is_popular && (
                                          <Sparkles
                                            className="h-3 w-3 shrink-0 text-amber-500"
                                            aria-label="Popular Area"
                                          />
                                        )}
                                      </div>

                                      <div className="flex items-center gap-2 shrink-0">
                                        {l1.children.length > 0 && (
                                          <span className="rounded-full bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-medium text-[var(--ps-text-muted)]">
                                            {includeAllOption
                                              ? `All · ${l1.children.length} vengs`
                                              : `${l1.children.length} vengs`}
                                          </span>
                                        )}
                                        {l1Selected && (
                                          <Check className="h-4 w-4 text-[var(--ps-accent)]" />
                                        )}
                                      </div>
                                    </button>

                                    {/* Indented L2 Sub-Localities */}
                                    {visibleChildren.length > 0 && (
                                      <div className="border-t border-[var(--ps-border)]/50 bg-[var(--ps-surface)]/70 divide-y divide-[var(--ps-border)]/30">
                                        {visibleChildren.map((l2) => {
                                          const l2Selected = isNodeSelected(l2);
                                          return (
                                            <button
                                              key={l2.id}
                                              type="button"
                                              onClick={() => emitNodeSelection(l2)}
                                              className={`w-full min-h-[44px] flex items-center justify-between gap-2 pl-7 pr-3.5 py-2 text-left transition-colors cursor-pointer ${
                                                l2Selected
                                                  ? 'bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] font-bold'
                                                  : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] font-medium'
                                              }`}
                                            >
                                              <div className="min-w-0 flex items-center gap-2">
                                                <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
                                                <div className="min-w-0">
                                                  <div className="flex items-center gap-1.5">
                                                    <span className="truncate text-xs">
                                                      {l2.display_name}
                                                    </span>
                                                    {l2.is_popular && (
                                                      <Sparkles className="h-3 w-3 shrink-0 text-amber-500" />
                                                    )}
                                                  </div>
                                                  <div className="truncate text-[10px] text-[var(--ps-text-muted)]">
                                                    {l2.breadcrumb}
                                                  </div>
                                                </div>
                                              </div>

                                              <div className="flex items-center gap-1.5 shrink-0">
                                                <span className="rounded bg-indigo-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-indigo-600 dark:text-indigo-300">
                                                  L2
                                                </span>
                                                {l2Selected && (
                                                  <Check className="h-4 w-4 text-[var(--ps-accent)]" />
                                                )}
                                              </div>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Optional Footer CTA: Suggest a missing locality */}
                    {showSuggestCta && (
                      <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 px-3.5 py-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSuggestDefaultParentId(
                              selectedNode?.depth === 1
                                ? selectedNode.id
                                : selectedNode?.parent_locality_id || null
                            );
                            setIsOpen(false);
                            setSuggestModalOpen(true);
                          }}
                          className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-xs font-semibold text-[var(--ps-accent)] hover:bg-[var(--ps-bg)] transition-colors cursor-pointer"
                        >
                          <PlusCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>Can&apos;t find your locality? Suggest one</span>
                        </button>
                      </div>
                    )}
                  </motion.div>
                </div>
              </>
            )}
          </AnimatePresence>,
          document.body
        )}

      {showSuggestCta && (
        <SuggestLocalityModal
          open={suggestModalOpen}
          onClose={() => setSuggestModalOpen(false)}
          defaultHubId={effectiveHubId}
          defaultParentLocalityId={suggestDefaultParentId}
          initialName={searchQuery.trim()}
        />
      )}
    </div>
  );
}

export default LocalityTreeSelect;
