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
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';

export interface CustomDateTimeInputProps {
  /** YYYY-MM-DD (mode="date") or YYYY-MM-DDTHH:mm (mode="datetime") */
  value: string;
  onChange: (value: string) => void;
  mode?: 'date' | 'datetime';
  label?: string;
  hideLabel?: boolean;
  placeholder?: string;
  id?: string;
  testId?: string;
  disabled?: boolean;
  clearable?: boolean;
  className?: string;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseValue(
  raw: string
): { year: number; month: number; day: number; hour: number; minute: number } | null {
  if (!raw || !raw.trim()) return null;
  const clean = raw.trim();
  const match = clean.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/
  );
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  if (
    !Number.isFinite(year) ||
    month < 0 ||
    month > 11 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  return {
    year,
    month,
    day,
    hour: Math.min(23, Math.max(0, hour)),
    minute: Math.min(59, Math.max(0, minute)),
  };
}

function formatOutput(
  parts: { year: number; month: number; day: number; hour: number; minute: number },
  mode: 'date' | 'datetime'
): string {
  const datePart = `${parts.year}-${pad2(parts.month + 1)}-${pad2(parts.day)}`;
  if (mode === 'date') return datePart;
  return `${datePart}T${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

function formatDisplay(
  parts: { year: number; month: number; day: number; hour: number; minute: number } | null,
  mode: 'date' | 'datetime'
): string {
  if (!parts) return '';
  const monthShort = MONTHS[parts.month]?.slice(0, 3) || '';
  const dateStr = `${pad2(parts.day)} ${monthShort} ${parts.year}`;
  if (mode === 'date') return dateStr;
  const ampm = parts.hour >= 12 ? 'PM' : 'AM';
  const h12 = parts.hour % 12 || 12;
  return `${dateStr}, ${pad2(h12)}:${pad2(parts.minute)} ${ampm}`;
}

interface PopoverCoords {
  top: number;
  left: number;
  width: number;
  placement: 'bottom' | 'top';
}

/**
 * v30a — Portal-rendered custom calendar + time picker popover replacing raw
 * unstyled native <input type="date"> / <input type="datetime-local"> chrome.
 */
export function CustomDateTimeInput({
  value,
  onChange,
  mode = 'datetime',
  label,
  hideLabel = false,
  placeholder,
  id,
  testId,
  disabled = false,
  clearable = true,
  className = '',
}: CustomDateTimeInputProps) {
  const mounted = useHydrated();
  const autoId = useId();
  const triggerId = id || autoId;

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const parsed = useMemo(() => parseValue(value), [value]);
  const [isOpen, setIsOpen] = useState(false);
  useModalLock(Boolean(isOpen));
  const [viewYear, setViewYear] = useState<number>(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => new Date().getMonth());
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const computeCoords = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn || typeof window === 'undefined') return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const panelWidth = Math.min(340, vw - 20);
    // Real rendered height (6-week grid, 44px cells); never taller than the screen.
    const panelHeight = Math.min(mode === 'datetime' ? 532 : 466, vh - 20);
    const spaceBelow = vh - rect.bottom - 12;
    const placement: 'bottom' | 'top' =
      spaceBelow >= panelHeight || spaceBelow >= rect.top ? 'bottom' : 'top';
    const top = Math.max(
      10,
      Math.min(
        placement === 'bottom' ? rect.bottom + 6 : rect.top - panelHeight - 6,
        vh - panelHeight - 10
      )
    );
    const left = Math.max(10, Math.min(rect.left, vw - panelWidth - 10));
    setCoords({ top, left, width: panelWidth, placement });
  }, [mode]);

  const openPicker = () => {
    if (disabled) return;
    const base = parsed || {
      year: new Date().getFullYear(),
      month: new Date().getMonth(),
    };
    setViewYear(base.year);
    setViewMonth(base.month);
    computeCoords();
    setIsOpen(true);
  };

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
        e.stopImmediatePropagation();
        setIsOpen(false);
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
  }, [isOpen]);

  const calendarDays = useMemo(() => {
    const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ day: number | null }> = [];
    for (let i = 0; i < firstWeekday; i += 1) cells.push({ day: null });
    for (let d = 1; d <= daysInMonth; d += 1) cells.push({ day: d });
    return cells;
  }, [viewYear, viewMonth]);

  const now = new Date();
  const todayY = now.getFullYear();
  const todayM = now.getMonth();
  const todayD = now.getDate();

  const currentParts = parsed || {
    year: todayY,
    month: todayM,
    day: todayD,
    hour: now.getHours(),
    minute: now.getMinutes(),
  };

  const selectDay = (day: number) => {
    const next = {
      ...currentParts,
      year: viewYear,
      month: viewMonth,
      day,
    };
    onChange(formatOutput(next, mode));
    if (mode === 'date') {
      setIsOpen(false);
    }
  };

  const updateTime = (deltaHour: number, deltaMinute: number) => {
    const totalMinutes =
      ((currentParts.hour * 60 + currentParts.minute + deltaHour * 60 + deltaMinute) %
        1440 +
        1440) %
      1440;
    const next = {
      ...currentParts,
      hour: Math.floor(totalMinutes / 60),
      minute: totalMinutes % 60,
    };
    onChange(formatOutput(next, 'datetime'));
  };

  const toggleAmPm = () => {
    const nextHour = (currentParts.hour + 12) % 24;
    onChange(formatOutput({ ...currentParts, hour: nextHour }, 'datetime'));
  };

  const selectNow = () => {
    const d = new Date();
    const next = {
      year: d.getFullYear(),
      month: d.getMonth(),
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
    };
    setViewYear(next.year);
    setViewMonth(next.month);
    onChange(formatOutput(next, mode));
    if (mode === 'date') setIsOpen(false);
  };

  const stepMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const displayText = formatDisplay(parsed, mode);
  const resolvedPlaceholder =
    placeholder || (mode === 'date' ? 'Select date…' : 'Select date & time…');

  const h12 = currentParts.hour % 12 || 12;
  const ampm = currentParts.hour >= 12 ? 'PM' : 'AM';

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
          data-testid={testId || 'custom-datetime-trigger'}
          aria-expanded={isOpen}
          aria-haspopup="dialog"
          onClick={() => (isOpen ? setIsOpen(false) : openPicker())}
          className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2 text-left text-xs font-medium text-[var(--ps-text)] transition-colors hover:bg-[var(--ps-surface-alt)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer ${
            clearable && parsed ? 'pr-10' : ''
          }`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Calendar className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <span
              className={`truncate ${
                displayText ? 'text-[var(--ps-text)]' : 'text-[var(--ps-text-muted)]'
              }`}
            >
              {displayText || resolvedPlaceholder}
            </span>
          </span>
        </button>

        {clearable && parsed && !disabled && (
          <button
            type="button"
            aria-label="Clear date"
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            className="absolute right-2 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer"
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
                role="dialog"
                aria-label={label || resolvedPlaceholder}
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
                  maxHeight: 'calc(100dvh - 20px)',
                }}
                onWheel={(e) => e.stopPropagation()}
                className="z-[140] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
              >
                {/* Month / Year Nav */}
                <div className="flex items-center justify-between border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/70 px-3 py-2.5">
                  <button
                    type="button"
                    aria-label="Previous month"
                    onClick={() => stepMonth(-1)}
                    className="flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <div className="text-xs font-bold text-[var(--ps-text)]">
                    {MONTHS[viewMonth]} {viewYear}
                  </div>
                  <button
                    type="button"
                    aria-label="Next month"
                    onClick={() => stepMonth(1)}
                    className="flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                {/* Calendar Grid */}
                <div className="p-3">
                  <div className="mb-1.5 grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                    {WEEKDAYS.map((w) => (
                      <span key={w}>{w}</span>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-1">
                    {calendarDays.map((cell, i) => {
                      if (!cell.day) {
                        return <span key={`empty-${i}`} className="h-8" />;
                      }
                      const isSelected =
                        parsed &&
                        parsed.year === viewYear &&
                        parsed.month === viewMonth &&
                        parsed.day === cell.day;
                      const isToday =
                        viewYear === todayY &&
                        viewMonth === todayM &&
                        cell.day === todayD;

                      return (
                        <button
                          key={cell.day}
                          type="button"
                          onClick={() => selectDay(cell.day!)}
                          className={`flex h-11 w-full items-center justify-center rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                              : isToday
                                ? 'border border-[var(--ps-accent)]/50 bg-[var(--ps-accent)]/10 text-[var(--ps-accent)]'
                                : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                          }`}
                        >
                          {cell.day}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Time Picker (datetime mode) */}
                {mode === 'datetime' && (
                  <div className="border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/50 px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        <Clock className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                        <span className="sr-only sm:not-sr-only">Time</span>
                      </span>

                      <div className="flex items-center gap-1.5">
                        {/* Hour stepper */}
                        <div className="flex items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)]">
                          <button
                            type="button"
                            aria-label="Decrease hour"
                            onClick={() => updateTime(-1, 0)}
                            className="min-h-[44px] min-w-[36px] px-1.5 text-xs font-bold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                          >
                            −
                          </button>
                          <span className="min-w-[24px] text-center font-mono text-xs font-bold text-[var(--ps-text)]">
                            {pad2(h12)}
                          </span>
                          <button
                            type="button"
                            aria-label="Increase hour"
                            onClick={() => updateTime(1, 0)}
                            className="min-h-[44px] min-w-[36px] px-1.5 text-xs font-bold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                          >
                            +
                          </button>
                        </div>

                        <span className="font-mono text-xs font-bold text-[var(--ps-text-muted)]">
                          :
                        </span>

                        {/* Minute stepper (5-min step) */}
                        <div className="flex items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)]">
                          <button
                            type="button"
                            aria-label="Decrease 5 minutes"
                            onClick={() => updateTime(0, -5)}
                            className="min-h-[44px] min-w-[36px] px-1.5 text-xs font-bold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                          >
                            −
                          </button>
                          <span className="min-w-[24px] text-center font-mono text-xs font-bold text-[var(--ps-text)]">
                            {pad2(currentParts.minute)}
                          </span>
                          <button
                            type="button"
                            aria-label="Increase 5 minutes"
                            onClick={() => updateTime(0, 5)}
                            className="min-h-[44px] min-w-[36px] px-1.5 text-xs font-bold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                          >
                            +
                          </button>
                        </div>

                        {/* AM / PM toggle */}
                        <button
                          type="button"
                          onClick={toggleAmPm}
                          className="min-h-[44px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 font-mono text-[11px] font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                        >
                          {ampm}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Footer Actions */}
                <div className="flex items-center justify-between gap-2 border-t border-[var(--ps-border)] px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={selectNow}
                      className="min-h-[44px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      {mode === 'date' ? 'Today' : 'Now'}
                    </button>
                    {clearable && parsed && (
                      <button
                        type="button"
                        onClick={() => {
                          onChange('');
                          setIsOpen(false);
                        }}
                        className="min-h-[44px] rounded-lg px-3 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    data-testid="custom-datetime-done-btn"
                    className="min-h-[44px] rounded-lg bg-[var(--ps-accent)] px-4 text-[11px] font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}

export default CustomDateTimeInput;
