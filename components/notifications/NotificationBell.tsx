'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell } from 'lucide-react';
import {
  NotificationInboxDrawer,
  type NotificationInboxDrawerProps,
} from '@/components/notifications/NotificationInboxDrawer';
import { useModalLock } from '@/hooks/useModalLock';

export { NotificationInboxDrawer };
export {
  NotificationInboxDrawer as NotificationDropdown,
  type NotificationInboxDrawerProps as NotificationDropdownProps,
};

export interface NotificationBellProps
  extends Partial<NotificationInboxDrawerProps> {
  unreadCount?: number;
  isOpen?: boolean;
  onOpenChange?: (nextOpen: boolean) => void;
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

export function NotificationBell({
  notifications = [],
  unreadCount = 0,
  isLoading = false,
  hasPartnerOrAdminHat = false,
  isOpen: controlledIsOpen,
  onOpenChange,
  onMarkRead,
  onMarkAllRead,
  onViewAllActivity,
  onClose,
  containerRef,
}: NotificationBellProps) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const [canPortal, setCanPortal] = useState(false);
  const isOpen =
    typeof controlledIsOpen === 'boolean' ? controlledIsOpen : internalIsOpen;

  useEffect(() => {
    queueMicrotask(() => setCanPortal(true));
  }, []);

  // v40-U1: lock background scroll while the inbox sheet is open.
  useModalLock(isOpen);

  const setOpen = (next: boolean) => {
    if (typeof controlledIsOpen !== 'boolean') {
      setInternalIsOpen(next);
    }
    onOpenChange?.(next);
  };

  const closeInbox = () => {
    setOpen(false);
    onClose?.();
  };

  const hasUrgentUnread = notifications.some(
    (n) => !n.is_read && n.priority === 'urgent'
  );

  // v40-U1: the inbox is portaled to <body>. The app header lives inside a
  // transformed (framer-motion y) + backdrop-blurred container, which makes
  // `position: fixed` descendants header-relative — on 390px phones the sheet
  // collapsed into the 48px header strip and was clipped off-screen.
  const inbox = isOpen ? (
    <>
      <button
        type="button"
        aria-label="Close notifications"
        data-testid="header-notification-backdrop"
        data-notification-inbox-root="true"
        onClick={closeInbox}
        className="sm:hidden fixed inset-0 z-[74] bg-slate-950/45 backdrop-blur-[2px] cursor-default"
      />
      <NotificationInboxDrawer
        notifications={notifications}
        isLoading={isLoading}
        hasPartnerOrAdminHat={hasPartnerOrAdminHat}
        onMarkRead={onMarkRead}
        onMarkAllRead={onMarkAllRead}
        onViewAllActivity={onViewAllActivity}
        onClose={closeInbox}
      />
    </>
  ) : null;

  return (
    <div ref={containerRef} className="relative flex items-center">
      <button
        type="button"
        onClick={() => setOpen(!isOpen)}
        title="Notifications"
        aria-label={
          unreadCount > 0
            ? `Open Notifications (${unreadCount} unread)`
            : 'Open Notifications'
        }
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        data-testid="header-activity-btn"
        className="group h-11 w-11 -mx-1.5 relative flex items-center justify-center rounded-full cursor-pointer shrink-0 focus-visible:outline-none"
      >
        <span
          className={`w-8 h-8 relative flex items-center justify-center rounded-full border transition-colors group-focus-visible:ring-2 group-focus-visible:ring-[var(--ps-ring)] ${
            isOpen
              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)]'
              : 'bg-[var(--ps-bg)] border-[var(--ps-border)] text-[var(--ps-text)] group-hover:bg-[var(--ps-surface-alt)]'
          }`}
        >
          <Bell className="w-4 h-4" />
          {unreadCount > 0 && (
            <span
              data-testid="header-unread-badge"
              className={`absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full text-white text-[9px] font-extrabold flex items-center justify-center tabular-nums ring-2 ring-[var(--ps-surface)] bg-rose-600 ${
                hasUrgentUnread ? 'animate-pulse' : ''
              }`}
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </span>
      </button>

      {inbox && canPortal && typeof document !== 'undefined'
        ? createPortal(inbox, document.body)
        : null}
    </div>
  );
}

export default NotificationBell;
