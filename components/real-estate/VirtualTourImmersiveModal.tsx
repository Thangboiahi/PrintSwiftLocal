'use client';

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { VirtualTour360Lazy } from '@/components/real-estate/VirtualTour360Lazy';
import type { PanoramaScene } from '@/lib/real-estate/virtual-tour';

export interface VirtualTourImmersiveModalProps {
  open: boolean;
  scenes: PanoramaScene[];
  title?: string;
  startSceneId?: string | null;
  onClose: () => void;
}

/**
 * v40r: Full-screen immersive 360° tour (portal, scroll-locked, Escape + Android back).
 * The heavy viewer is lazy-loaded via VirtualTour360Lazy only when opened.
 */
export function VirtualTourImmersiveModal({
  open,
  scenes,
  title,
  startSceneId,
  onClose,
}: VirtualTourImmersiveModalProps) {
  const hydrated = useHydrated();
  useModalLock(open, onClose);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!hydrated || !open || scenes.length === 0) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title ? `360° tour of ${title}` : '360° tour'}
      data-testid="virtual-tour-immersive-modal"
      className="fixed inset-0 z-[96] overscroll-contain bg-black"
    >
      <VirtualTour360Lazy
        scenes={scenes}
        title={title}
        startSceneId={startSceneId ?? undefined}
        variant="immersive"
        onClose={onClose}
        className="h-full w-full"
      />
    </div>,
    document.body
  );
}

export default VirtualTourImmersiveModal;
