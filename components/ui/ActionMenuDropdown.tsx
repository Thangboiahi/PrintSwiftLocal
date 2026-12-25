'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, MoreHorizontal, X } from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';

export interface ActionMenuItem {
  id: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  href?: string;
  external?: boolean;
  onClick?: () => void;
  variant?: 'default' | 'danger';
  badge?: string;
}

export function ActionMenuDropdown({
  triggerLabel = 'More',
  showDotsOnly = false,
  items,
  align = 'right',
  testId = 'action-menu-dropdown',
}: {
  triggerLabel?: string;
  showDotsOnly?: boolean;
  items: ActionMenuItem[];
  align?: 'left' | 'right';
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useModalLock(open && typeof window !== 'undefined' && window.innerWidth < 640, () =>
    setOpen(false)
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true });
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, [open]);

  if (items.length === 0) return null;

  const renderItem = (item: ActionMenuItem) => {
    const cls = `flex w-full min-h-[44px] items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
      item.variant === 'danger'
        ? 'text-rose-600 hover:bg-rose-500/10 dark:text-rose-400'
        : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
    }`;

    const content = (
      <>
        <span className="flex items-center gap-2.5 min-w-0">
          {item.icon && <span className="shrink-0 opacity-80">{item.icon}</span>}
          <span className="min-w-0">
            <span className="block truncate">{item.label}</span>
            {item.description && (
              <span className="block text-[10px] font-normal text-[var(--ps-text-muted)] truncate">
                {item.description}
              </span>
            )}
          </span>
        </span>
        {item.badge && (
          <span className="shrink-0 rounded-full bg-[var(--ps-accent-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
            {item.badge}
          </span>
        )}
      </>
    );

    if (item.href) {
      if (item.external) {
        return (
          <a
            key={item.id}
            href={item.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
            data-testid={`${testId}-item-${item.id}`}
            className={cls}
          >
            {content}
          </a>
        );
      }
      return (
        <Link
          key={item.id}
          href={item.href}
          onClick={() => setOpen(false)}
          data-testid={`${testId}-item-${item.id}`}
          className={cls}
        >
          {content}
        </Link>
      );
    }

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          setOpen(false);
          item.onClick?.();
        }}
        data-testid={`${testId}-item-${item.id}`}
        className={cls}
      >
        {content}
      </button>
    );
  };

  return (
    <div className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={triggerLabel}
        data-testid={`${testId}-trigger`}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 transition-colors cursor-pointer"
      >
        {showDotsOnly ? (
          <MoreHorizontal className="h-4 w-4" />
        ) : (
          <>
            <span>{triggerLabel}</span>
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </>
        )}
      </button>

      {/* Desktop popover */}
      <AnimatePresence>
        {open && (
          <motion.div
            ref={menuRef}
            role="menu"
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            data-testid={`${testId}-menu`}
            className={`hidden sm:block absolute top-full mt-1.5 z-[116] w-60 max-h-[65vh] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1.5 shadow-xl ${
              align === 'right' ? 'right-0' : 'left-0'
            }`}
          >
            {items.map(renderItem)}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile bottom sheet */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <div
                className="sm:hidden fixed inset-0 z-[116] flex items-end"
                role="dialog"
                aria-modal="true"
                aria-label={triggerLabel}
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setOpen(false)}
                  className="absolute inset-0 bg-slate-950/55 backdrop-blur-xs"
                />
                <motion.div
                  initial={{ y: 40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 40, opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className="relative z-10 w-full max-h-[75dvh] overflow-y-auto overscroll-contain rounded-t-3xl border-t border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-1 shadow-2xl"
                >
                  <div className="flex items-center justify-between border-b border-[var(--ps-border)] pb-2.5 mb-1.5">
                    <span className="text-sm font-extrabold text-[var(--ps-text)]">
                      {triggerLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="Close menu"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                  {items.map(renderItem)}
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
