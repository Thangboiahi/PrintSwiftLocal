'use client';

import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';

export interface CustomMultiSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface CustomMultiSelectProps {
  options: CustomMultiSelectOption[];
  values: string[];
  onChange: (nextValues: string[]) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  label?: string;
  hideLabel?: boolean;
  id?: string;
  testId?: string;
  disabled?: boolean;
  /** Maximum chips shown in the trigger before collapsing into "+N more" */
  maxVisibleChips?: number;
  className?: string;
}

interface PopoverCoords {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
}

const VIEWPORT_MARGIN = 10;
const PANEL_GAP = 6;

/**
 * v30a — Portal-rendered searchable multi-select with selected chips,
 * Select All / Clear controls, smart viewport flip, and zero scroll clipping.
 */
export function CustomMultiSelect({
  options,
  values,
  onChange,
  placeholder = 'Select options…',
  searchPlaceholder = 'Search options…',
  emptyMessage = 'No matching options',
  label,
  hideLabel = false,
  id,
  testId,
  disabled = false,
  maxVisibleChips = 4,
  className = '',
}: CustomMultiSelectProps) {
  const mounted = useHydrated();
  const autoId = useId();
  const triggerId = id || autoId;

  const triggerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const selectedSet = useMemo(() => new Set(values), [values]);

  const selectedOptions = useMemo(() => {
    const byValue = new Map(options.map((o) => [o.value, o]));
    return values.map(
      (v) =>
        byValue.get(v) || {
          value: v,
          label: v,
        }
    );
  }, [options, values]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const hay = [opt.label, opt.value, opt.description || '', opt.badge || '']
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  const computeCoords = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN - PANEL_GAP;
    const spaceAbove = rect.top - VIEWPORT_MARGIN - PANEL_GAP;
    const preferredHeight = 330;

    const placement: 'bottom' | 'top' =
      spaceBelow >= 200 || spaceBelow >= spaceAbove ? 'bottom' : 'top';
    const availableSpace = placement === 'bottom' ? spaceBelow : spaceAbove;
    const maxHeight = Math.max(150, Math.min(preferredHeight, availableSpace));
    const width = Math.min(Math.max(rect.width, 240), vw - VIEWPORT_MARGIN * 2);
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.left, vw - width - VIEWPORT_MARGIN)
    );
    const top =
      placement === 'bottom'
        ? rect.bottom + PANEL_GAP
        : Math.max(VIEWPORT_MARGIN, rect.top - PANEL_GAP - maxHeight);

    setCoords({ top, left, width, maxHeight, placement });
  }, []);

  const toggleOpen = useCallback(() => {
    if (disabled) return;
    setIsOpen((prev) => {
      const next = !prev;
      if (next) {
        setQuery('');
        computeCoords();
      }
      return next;
    });
  }, [disabled, computeCoords]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    computeCoords();
    const onReposition = () => computeCoords();
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [isOpen, computeCoords]);

  useEffect(() => {
    if (!isOpen) return;
    const t = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(t);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('touchstart', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('touchstart', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [isOpen]);

  const toggleValue = (val: string) => {
    if (selectedSet.has(val)) {
      onChange(values.filter((v) => v !== val));
    } else {
      onChange([...values, val]);
    }
  };

  const selectAllFiltered = () => {
    const merged = new Set(values);
    for (const opt of filteredOptions) {
      if (!opt.disabled) merged.add(opt.value);
    }
    onChange(Array.from(merged));
  };

  const clearAll = () => {
    onChange([]);
  };

  const visibleChips = selectedOptions.slice(0, maxVisibleChips);
  const extraCount = Math.max(0, selectedOptions.length - visibleChips.length);

  return (
    <div className={`w-full ${className}`.trim()}>
      {label && !hideLabel && (
        <label
          htmlFor={triggerId}
          className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]"
        >
          {label}
        </label>
      )}

      <div
        ref={triggerRef}
        id={triggerId}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        data-testid={testId || 'custom-multi-select-trigger'}
        onClick={toggleOpen}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleOpen();
          }
        }}
        className={`flex min-h-[44px] w-full flex-wrap items-center justify-between gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1.5 text-xs text-[var(--ps-text)] transition-colors hover:bg-[var(--ps-surface-alt)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)] ${
          disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
        }`}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {selectedOptions.length === 0 ? (
            <span className="px-0.5 text-[var(--ps-text-muted)]">
              {placeholder}
            </span>
          ) : (
            <>
              {visibleChips.map((chip) => (
                <span
                  key={chip.value}
                  className="inline-flex max-w-[180px] items-center gap-1 rounded-lg border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2 py-1 text-[11px] font-semibold text-[var(--ps-accent)]"
                >
                  <span className="truncate">{chip.label}</span>
                  {!disabled && (
                    <button
                      type="button"
                      aria-label={`Remove ${chip.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleValue(chip.value);
                      }}
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-[var(--ps-accent)]/20 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
              {extraCount > 0 && (
                <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  +{extraCount} more
                </span>
              )}
            </>
          )}
        </div>

        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--ps-text-muted)] transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-[var(--ps-accent)]' : ''
          }`}
        />
      </div>

      {mounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isOpen && coords && (
              <motion.div
                ref={panelRef}
                role="listbox"
                aria-multiselectable="true"
                aria-label={label || placeholder}
                initial={{
                  opacity: 0,
                  y: coords.placement === 'bottom' ? -4 : 4,
                  scale: 0.985,
                }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{
                  opacity: 0,
                  y: coords.placement === 'bottom' ? -4 : 4,
                  scale: 0.985,
                }}
                transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                style={{
                  position: 'fixed',
                  top: coords.top,
                  left: coords.left,
                  width: coords.width,
                  maxHeight: coords.maxHeight,
                }}
                onWheel={(e) => e.stopPropagation()}
                className="z-[140] flex flex-col overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
              >
                <div className="shrink-0 space-y-2 border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/80 p-2">
                  <div className="relative flex items-center">
                    <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={searchPlaceholder}
                      className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-8 pr-7 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => setQuery('')}
                        aria-label="Clear search"
                        className="absolute right-1.5 flex h-6 w-6 items-center justify-center rounded-md text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-between px-0.5 text-[11px]">
                    <span className="text-[var(--ps-text-muted)]">
                      {values.length} selected
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={selectAllFiltered}
                        className="font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
                      >
                        Select all
                      </button>
                      {values.length > 0 && (
                        <button
                          type="button"
                          onClick={clearAll}
                          className="font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto overscroll-contain p-1.5 space-y-0.5">
                  {filteredOptions.length === 0 ? (
                    <div className="px-3 py-6 text-center text-xs text-[var(--ps-text-muted)]">
                      {emptyMessage}
                    </div>
                  ) : (
                    filteredOptions.map((opt) => {
                      const isSelected = selectedSet.has(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={opt.disabled}
                          onClick={() => toggleValue(opt.value)}
                          className={`flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
                            isSelected
                              ? 'bg-[var(--ps-accent)]/10 font-semibold text-[var(--ps-text)]'
                              : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                          }`}
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                              isSelected
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                            }`}
                          >
                            {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                          </span>
                          {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate">{opt.label}</span>
                              {opt.badge && (
                                <span className="shrink-0 rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ps-text-muted)]">
                                  {opt.badge}
                                </span>
                              )}
                            </div>
                            {opt.description && (
                              <p className="mt-0.5 truncate text-[11px] font-normal text-[var(--ps-text-muted)]">
                                {opt.description}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}

export default CustomMultiSelect;
