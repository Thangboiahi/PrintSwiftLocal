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

export interface CustomSelectOptionItem {
  value: string;
  label: string;
  /** Optional shorter label shown in the closed trigger */
  triggerLabel?: string;
  description?: string;
  badge?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  /** Optional extra keywords matched during search */
  keywords?: string;
}

export type CustomSelectOption = CustomSelectOptionItem;

export interface CustomSelectProps {
  options: CustomSelectOptionItem[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  label?: string;
  ariaLabel?: string;
  hideLabel?: boolean;
  id?: string;
  testId?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  /** Force search input on or off (defaults to auto when options.length >= 6) */
  searchable?: boolean;
  /** Allow clearing the current selection back to '' */
  clearable?: boolean;
  className?: string;
  triggerClassName?: string;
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
 * v30a — Portal-rendered, theme-aware custom select with smart viewport flip,
 * search filtering, icon/badge support, and full keyboard navigation.
 * Never clipped inside scrollable modals and never triggers native OS selects.
 */
export function CustomSelect({
  options,
  value,
  onChange,
  placeholder = 'Select an option…',
  searchPlaceholder = 'Search options…',
  emptyMessage = 'No matching options',
  label,
  ariaLabel,
  hideLabel = false,
  id,
  testId,
  disabled = false,
  size = 'md',
  searchable,
  clearable = false,
  className = '',
  triggerClassName = '',
}: CustomSelectProps) {
  const mounted = useHydrated();
  const autoId = useId();
  const triggerId = id || autoId;
  const listboxId = `${triggerId}-listbox`;

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const showSearch = searchable ?? options.length >= 6;

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const haystack = [
        opt.label,
        opt.triggerLabel || '',
        opt.value,
        opt.description || '',
        opt.badge || '',
        opt.keywords || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [options, query]);

  const computeCoords = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn || typeof window === 'undefined') return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN - PANEL_GAP;
    const spaceAbove = rect.top - VIEWPORT_MARGIN - PANEL_GAP;
    const preferredHeight = showSearch ? 320 : 280;

    const placement: 'bottom' | 'top' =
      spaceBelow >= 190 || spaceBelow >= spaceAbove ? 'bottom' : 'top';
    const availableSpace = placement === 'bottom' ? spaceBelow : spaceAbove;
    const maxHeight = Math.max(140, Math.min(preferredHeight, availableSpace));

    const minPanelWidth = Math.min(Math.max(rect.width, 220), vw - VIEWPORT_MARGIN * 2);
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.left, vw - minPanelWidth - VIEWPORT_MARGIN)
    );
    const top =
      placement === 'bottom'
        ? rect.bottom + PANEL_GAP
        : Math.max(VIEWPORT_MARGIN, rect.top - PANEL_GAP - maxHeight);

    setCoords({
      top,
      left,
      width: minPanelWidth,
      maxHeight,
      placement,
    });
  }, [showSearch]);

  const openDropdown = useCallback(() => {
    if (disabled) return;
    setQuery('');
    const currentIdx = Math.max(
      0,
      options.findIndex((o) => o.value === value && !o.disabled)
    );
    setHighlightedIndex(currentIdx);
    computeCoords();
    setIsOpen(true);
  }, [disabled, options, value, computeCoords]);

  const closeDropdown = useCallback(() => {
    setIsOpen(false);
    setQuery('');
  }, []);

  const handleSelect = useCallback(
    (opt: CustomSelectOptionItem) => {
      if (opt.disabled) return;
      onChange(opt.value);
      closeDropdown();
      triggerRef.current?.focus();
    },
    [onChange, closeDropdown]
  );

  // Reposition on viewport resize or any ancestor scroll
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

  // Focus search input when opening
  useEffect(() => {
    if (!isOpen || !showSearch) return;
    const t = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(t);
  }, [isOpen, showSearch]);

  // Close on outside click & Escape
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      closeDropdown();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeDropdown();
        triggerRef.current?.focus();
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
  }, [isOpen, closeDropdown]);

  const moveHighlight = useCallback(
    (delta: number) => {
      if (filteredOptions.length === 0) return;
      setHighlightedIndex((prev) => {
        let next = prev;
        for (let i = 0; i < filteredOptions.length; i += 1) {
          next = (next + delta + filteredOptions.length) % filteredOptions.length;
          if (!filteredOptions[next]?.disabled) return next;
        }
        return prev;
      });
    },
    [filteredOptions]
  );

  const handleKeyboardNav = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openDropdown();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveHighlight(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveHighlight(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      const firstEnabled = filteredOptions.findIndex((o) => !o.disabled);
      if (firstEnabled >= 0) setHighlightedIndex(firstEnabled);
    } else if (e.key === 'End') {
      e.preventDefault();
      for (let i = filteredOptions.length - 1; i >= 0; i -= 1) {
        if (!filteredOptions[i]?.disabled) {
          setHighlightedIndex(i);
          break;
        }
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredOptions[highlightedIndex];
      if (target && !target.disabled) {
        handleSelect(target);
      }
    } else if (e.key === 'Tab') {
      closeDropdown();
    }
  };

  const triggerText = selectedOption
    ? selectedOption.triggerLabel || selectedOption.label
    : placeholder;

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

      <div className="relative flex items-center">
        <button
          ref={triggerRef}
          id={triggerId}
          type="button"
          disabled={disabled}
          data-testid={testId || 'custom-select-trigger'}
          data-value={value}
          role="combobox"
          aria-controls={listboxId}
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          aria-label={ariaLabel || label || placeholder}
          onClick={() => (isOpen ? closeDropdown() : openDropdown())}
          onKeyDown={handleKeyboardNav}
          className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] ${
            size === 'sm' ? 'px-3 py-1.5 text-[11px]' : 'px-3.5 py-2 text-xs'
          } text-left font-semibold text-[var(--ps-text)] transition-colors hover:bg-[var(--ps-surface-alt)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer ${
            clearable && selectedOption ? 'pr-16' : ''
          } ${triggerClassName}`.trim()}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {selectedOption?.icon && (
              <span className="shrink-0 text-[var(--ps-accent)]">
                {selectedOption.icon}
              </span>
            )}
            <span
              className={`truncate ${
                selectedOption
                  ? 'text-[var(--ps-text)]'
                  : 'font-normal text-[var(--ps-text-muted)]'
              }`}
            >
              {triggerText}
            </span>
            {selectedOption?.badge && (
              <span className="shrink-0 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-text-muted)]">
                {selectedOption.badge}
              </span>
            )}
          </span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-[var(--ps-text-muted)] transition-transform duration-150 ${
              isOpen ? 'rotate-180 text-[var(--ps-accent)]' : ''
            }`}
          />
        </button>

        {clearable && selectedOption && !disabled && (
          <button
            type="button"
            aria-label="Clear selection"
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            className="absolute right-9 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {mounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isOpen && coords && (
              <motion.div
                ref={panelRef}
                id={listboxId}
                role="listbox"
                aria-label={ariaLabel || label || placeholder}
                data-testid={testId ? `${testId}-popover` : 'custom-select-popover'}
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
                onKeyDown={handleKeyboardNav}
                className="z-[140] flex flex-col overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
              >
                {showSearch && (
                  <div className="shrink-0 border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/80 p-2">
                    <div className="relative flex items-center">
                      <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                      <input
                        ref={searchInputRef}
                        type="text"
                        value={query}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setHighlightedIndex(0);
                        }}
                        placeholder={searchPlaceholder}
                        className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-8 pr-7 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                      {query && (
                        <button
                          type="button"
                          onClick={() => {
                            setQuery('');
                            setHighlightedIndex(0);
                            searchInputRef.current?.focus();
                          }}
                          aria-label="Clear search"
                          className="absolute right-1.5 flex h-6 w-6 items-center justify-center rounded-md text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex-1 overflow-y-auto overscroll-contain p-1.5 space-y-0.5">
                  {filteredOptions.length === 0 ? (
                    <div className="px-3 py-6 text-center text-xs text-[var(--ps-text-muted)]">
                      {emptyMessage}
                    </div>
                  ) : (
                    filteredOptions.map((opt, idx) => {
                      const isSelected = opt.value === value;
                      const isHighlighted = idx === highlightedIndex;
                      return (
                        <button
                          key={`${opt.value}-${idx}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={opt.disabled}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => handleSelect(opt)}
                          className={`flex min-h-[40px] w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
                            isSelected
                              ? 'bg-[var(--ps-accent)]/12 font-bold text-[var(--ps-accent)]'
                              : isHighlighted
                                ? 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                                : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                          }`}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            {opt.icon && (
                              <span className="shrink-0">{opt.icon}</span>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate">{opt.label}</span>
                                {opt.badge && (
                                  <span className="shrink-0 rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--ps-text-muted)]">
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
                          </div>
                          {isSelected && (
                            <Check className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                          )}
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

export default CustomSelect;
