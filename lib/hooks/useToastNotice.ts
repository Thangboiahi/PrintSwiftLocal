'use client';

import { useCallback } from 'react';
import { showToast } from '@/components/ui/ToastProvider';

/**
 * v28a — drop-in replacement for the legacy inline-banner state pattern
 *
 *   const [notice, setNotice] = useState<{ type; text } | null>(null);
 *   {notice && <div className="…banner…">{notice.text}</div>}
 *
 * becomes
 *
 *   const setNotice = useToastNotice();
 *
 * Every call routes to the global floating `ToastProvider` (never a
 * layout-shifting inline block). `null` / empty text is a no-op, so existing
 * `setNotice(null)` clean-up calls keep working unchanged.
 */
export interface ToastNoticeInput {
  type?: string | null;
  tone?: string | null;
  text?: string | null;
  message?: string | null;
  title?: string | null;
}

export type ToastNoticeSetter = (notice: ToastNoticeInput | null | undefined) => void;

export function emitToastNotice(notice: ToastNoticeInput | null | undefined): void {
  if (!notice) return;
  const message = String(notice.text ?? notice.message ?? '').trim();
  if (!message) return;
  showToast({
    type: (notice.type ?? notice.tone ?? 'info') as never,
    message,
    title: notice.title ?? undefined,
  });
}

export function useToastNotice(): ToastNoticeSetter {
  return useCallback((notice) => emitToastNotice(notice), []);
}

export default useToastNotice;

/**
 * v28a — string-state variant for legacy `const [successMessage, setSuccessMessage] =
 * useState<string | null>(null)` inline success banners. `null` / '' is a no-op.
 */
export type ToastMessageSetter = (message: string | null | undefined) => void;

export function useToastMessage(type: 'success' | 'error' | 'warning' | 'info' = 'success'): ToastMessageSetter {
  return useCallback(
    (message) => {
      const text = String(message ?? '').trim();
      if (text) showToast({ type, message: text });
    },
    [type]
  );
}
