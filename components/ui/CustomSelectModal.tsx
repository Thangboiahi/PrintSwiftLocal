'use client';

import React, { useState, useEffect } from 'react';
import { useHydrated } from '@/hooks/useHydrated';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, X } from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';


export interface CustomSelectOption {
  value: string;
  label: string;
  /** Optional concise label rendered inside the closed trigger button */
  triggerLabel?: string;
  description?: string;
  /** Optional section header label rendered above contiguous options in the same group */
  group?: string;
}

export interface CustomSelectModalProps {
  options: CustomSelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  id?: string;
  testId?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  /** v26b: keep `label` for the sheet title / aria but don't render it visibly (parent renders its own label) */
  hideLabel?: boolean;
  /** v42n: optional controlled mode so callers can render a custom compact trigger button */
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}

/**
 * Phase 51-B: Universal Framer Motion Select Component
 * Replaces native HTML <select> elements with an interactive trigger button
 * and a responsive Framer Motion bottom sheet (anchored bottom on mobile, centered on desktop).
 */
export function CustomSelectModal({
  options,
  value,
  onChange,
  placeholder = 'Select an option',
  label,
  id,
  testId,
  disabled = false,
  className = '',
  triggerClassName = '',
  hideLabel = false,
  isOpen: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: CustomSelectModalProps) {
  const isMounted = useHydrated();
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setIsOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };

  useModalLock(isOpen, () => setIsOpen(false));

  const selectedOption = options.find((opt) => opt.value === value) || null;
  const triggerText = selectedOption
    ? selectedOption.triggerLabel || selectedOption.label
    : placeholder;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const handleSelectOption = (nextValue: string) => {
    onChange(nextValue);
    setIsOpen(false);
  };

  return (
    <div className={hideTrigger ? '' : `w-full ${className}`.trim()}>
      {!hideTrigger && label && !hideLabel && (
        <label
          htmlFor={id}
          className="block text-xs font-semibold text-[var(--ps-text)] mb-1.5"
        >
          {label}
        </label>
      )}

      {/* Interactive Trigger Button mimicking a select input */}
      {!hideTrigger && (
      <button
        id={id}
        type="button"
        disabled={disabled}
        data-testid={testId || 'custom-select-trigger'}
        data-value={value}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={label || placeholder}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) setIsOpen(true);
        }}
        className={`w-full min-h-[44px] flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--ps-text)] transition-colors hover:bg-[var(--ps-surface-alt)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${triggerClassName}`.trim()}
      >
        <span
          className={`truncate text-left ${
            selectedOption ? 'text-[var(--ps-text)]' : 'text-[var(--ps-text-muted)]'
          }`}
        >
          {triggerText}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--ps-text-muted)] transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>
      )}{/* Universal Centered Modal (Portaled to document.body at z-[1200] backdrop / z-[1210] dialog — strictly above AuthModal & all drawers) */}
      {isMounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isOpen && (
              <motion.div
                data-custom-select-portal="true"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={(e) => {
                  e.stopPropagation();
                  setIsOpen(false);
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                data-testid={testId ? `${testId}-backdrop` : 'custom-select-backdrop'}
                onWheel={(e) => e.preventDefault()}
                className="fixed inset-0 z-[1200] pointer-events-auto flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 touch-none overscroll-none"
              >
                <motion.div
                  role="dialog"
                  aria-modal="true"
                  aria-label={label || placeholder}
                  data-custom-select-portal="true"
                  data-portal-modal="true"
                  data-testid={testId ? `${testId}-modal` : 'custom-select-modal'}
                  initial={{ opacity: 0, y: 16, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 16, scale: 0.96 }}
                  transition={{ type: 'spring', damping: 26, stiffness: 320 }}
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onWheel={(e) => e.stopPropagation()}
                  className="relative z-[1210] pointer-events-auto w-full max-w-sm max-h-[80dvh] overflow-hidden bg-[var(--ps-surface)] text-[var(--ps-text)] rounded-2xl shadow-2xl border border-[var(--ps-border)] flex flex-col"
                >
              {/* Sticky Header */}
              <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 py-3.5 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] shrink-0">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[var(--ps-text)] truncate">
                    {label || placeholder}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsOpen(false);
                  }}
                  aria-label="Close selection modal"
                  data-testid="custom-select-close-btn"
                  className="min-w-[44px] min-h-[44px] -mr-1.5 inline-flex items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Sleek Radio-Group List */}
              <div
                role="radiogroup"
                aria-label={label || placeholder}
                className="p-3 space-y-1.5 overflow-y-auto overscroll-contain flex-1"
              >
                {options.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const prevGroup = idx > 0 ? options[idx - 1]?.group : undefined;
                  const showGroupHeader = Boolean(opt.group && opt.group !== prevGroup);
                  return (
                    <React.Fragment key={opt.value}>
                      {showGroupHeader && (
                        <div
                          className={`px-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] ${
                            idx === 0 ? 'pt-0.5' : 'pt-3'
                          }`}
                        >
                          {opt.group}
                        </div>
                      )}
                      <button
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        data-testid={`custom-select-option-${opt.value}`}
                        onMouseDown={(e) => e.stopPropagation()}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelectOption(opt.value);
                        }}
                        className={`w-full min-h-[44px] flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-accent)] font-bold'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] font-medium'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          {/* Radio indicator circle */}
                          <span
                            className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                              isSelected
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-transparent'
                            }`}
                          >
                            {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs sm:text-sm truncate">
                              {opt.label}
                            </div>
                            {opt.description && (
                              <div className="text-[11px] text-[var(--ps-text-muted)] truncate mt-0.5 font-normal">
                                {opt.description}
                              </div>
                            )}
                          </div>
                        </div>
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}

export default CustomSelectModal;
