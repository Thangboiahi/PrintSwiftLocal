'use client';

import React, { useMemo, useState } from 'react';
import {
  Compass,
  Expand,
  ImagePlus,
  Loader2,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { VirtualTour360Lazy } from '@/components/real-estate/VirtualTour360Lazy';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import { useModalLock } from '@/hooks/useModalLock';
import type { PanoramaScene } from '@/lib/real-estate/virtual-tour';

export interface VehiclePanoramaSceneItem {
  id: string;
  url: string;
  title: string;
  isStaged?: boolean;
  stagedId?: string;
}

export interface Vehicle360PreviewPanelProps {
  scenes: VehiclePanoramaSceneItem[];
  maxScenes: number;
  isUploading?: boolean;
  onSelectFiles: (files: FileList | null) => void;
  onRenameScene: (id: string, nextTitle: string) => void;
  onSetPrimary: (id: string) => void;
  onRemoveScene: (scene: VehiclePanoramaSceneItem) => void;
}

/**
 * v42d — Real Interactive 360° Interior Tour Manager & Live Preview.
 * Uses the exact same lazy Photo Sphere Viewer (`VirtualTour360Lazy`) shown on
 * public `/vehicles/[id]` & `/listing/[id]` pages. Zero raw file-path inputs.
 */
export function Vehicle360PreviewPanel({
  scenes,
  maxScenes,
  isUploading = false,
  onSelectFiles,
  onRenameScene,
  onSetPrimary,
  onRemoveScene,
}: Vehicle360PreviewPanelProps) {
  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

  useModalLock(fullscreenOpen);

  React.useEffect(() => {
    if (!fullscreenOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setFullscreenOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenOpen]);

  const viewerScenes: PanoramaScene[] = useMemo(
    () =>
      scenes
        .filter((s) => Boolean(s.url && s.url.trim()))
        .map((s, idx) => {
          const resolved = s.isStaged ? s.url : resolveRemoteMediaUrl(s.url);
          return {
            id: s.id,
            image_url: resolved,
            thumb_url: resolved,
            title: s.title.trim() || `Interior View ${idx + 1}`,
            is_primary: idx === 0,
            default_yaw: 0,
            default_pitch: 0,
            sort_order: idx,
            hotspots: [],
          };
        }),
    [scenes]
  );

  const selectedId =
    activeSceneId && viewerScenes.some((s) => s.id === activeSceneId)
      ? activeSceneId
      : viewerScenes[0]?.id ?? null;

  const atLimit = maxScenes >= 0 && scenes.length >= maxScenes;

  return (
    <div
      data-testid="vehicle-360-preview-panel"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Compass className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
          <span className="text-xs font-extrabold text-[var(--ps-text)]">
            360° Interior Tours ({scenes.length} / {maxScenes})
          </span>
        </div>

        <label
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors ${
            atLimit
              ? 'cursor-not-allowed border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] opacity-60'
              : 'cursor-pointer bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95'
          }`}
        >
          {isUploading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ImagePlus className="h-3.5 w-3.5" />
          )}
          <span>{atLimit ? 'Quota Full' : '+ Upload 360° Photo'}</span>
          <input
            type="file"
            data-testid="fleet-panorama-file-input"
            accept="image/jpeg,image/png,image/webp"
            disabled={atLimit}
            className="hidden"
            onChange={(e) => {
              onSelectFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {/* Live Interactive Photo Sphere Viewer Preview */}
      {viewerScenes.length > 0 ? (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">
              Live 360° Interior Preview (drag to look around, pinch/scroll to zoom)
            </span>
            <button
              type="button"
              onClick={() => setFullscreenOpen(true)}
              data-testid="vehicle-360-expand-btn"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <Expand className="h-3.5 w-3.5" />
              <span>Fullscreen</span>
            </button>
          </div>

          <div
            data-testid="vehicle-360-live-container"
            className="relative h-[240px] sm:h-[280px] w-full overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-slate-950"
          >
            <VirtualTour360Lazy
              key={`${viewerScenes.map((s) => s.image_url).join('|')}-${selectedId}`}
              scenes={viewerScenes}
              startSceneId={selectedId}
              variant="inline"
              height="100%"
              onSceneChange={setActiveSceneId}
            />
          </div>

          {/* Visual Scene Cards */}
          <div
            data-testid="fleet-saved-panoramas"
            className="grid grid-cols-1 sm:grid-cols-2 gap-2"
          >
            {scenes.map((scene, idx) => {
              const isPrimary = idx === 0;
              return (
                <div
                  key={scene.id}
                  className={`flex items-center gap-2.5 rounded-xl border p-2 transition-colors ${
                    selectedId === scene.id
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/6'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveSceneId(scene.id)}
                    className="relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-[var(--ps-border)] bg-slate-900 cursor-pointer"
                    title="Preview this 360° scene"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={scene.isStaged ? scene.url : resolveRemoteMediaUrl(scene.url)}
                      alt={scene.title || `360° Scene ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                    {isPrimary && (
                      <span className="absolute left-0.5 top-0.5 rounded bg-emerald-600 px-1 py-0.5 text-[9px] font-bold text-white">
                        Primary
                      </span>
                    )}
                    {scene.isStaged && (
                      <span className="absolute bottom-0.5 right-0.5 rounded bg-sky-600 px-1 py-0.5 text-[9px] font-bold text-white">
                        New
                      </span>
                    )}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <input
                      type="text"
                      value={scene.title}
                      maxLength={40}
                      onChange={(e) => onRenameScene(scene.id, e.target.value)}
                      placeholder={`Cabin View ${idx + 1}`}
                      aria-label={`Scene ${idx + 1} title`}
                      className="min-h-[34px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-bold text-[var(--ps-text)]"
                    />
                    <div className="flex items-center gap-1.5">
                      {!isPrimary && (
                        <button
                          type="button"
                          onClick={() => onSetPrimary(scene.id)}
                          className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[10px] font-bold text-[var(--ps-text)] hover:border-emerald-500 cursor-pointer"
                        >
                          <Star className="h-3 w-3 text-amber-500" />
                          <span>Set Primary</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveScene(scene)}
                        aria-label={`Remove 360° scene ${idx + 1}`}
                        className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 text-[10px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-6 text-center space-y-1">
          <Compass className="h-6 w-6 mx-auto text-[var(--ps-text-muted)]" />
          <p className="text-xs font-bold text-[var(--ps-text)]">
            No 360° interior panoramas yet
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Upload a 2:1 equirectangular cabin photo so passengers can inspect seating and legroom interactively.
          </p>
        </div>
      )}

      {/* Fullscreen Interactive 360° Modal */}
      {fullscreenOpen && viewerScenes.length > 0 && (
        <div
          className="fixed inset-0 z-[130] flex flex-col bg-black/95"
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen 360° interior preview"
        >
          <div className="flex items-center justify-between px-4 py-3 text-white bg-black/60 backdrop-blur-md">
            <span className="text-sm font-extrabold">360° Interior Preview</span>
            <button
              type="button"
              onClick={() => setFullscreenOpen(false)}
              aria-label="Close fullscreen 360° preview"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <VirtualTour360Lazy
              scenes={viewerScenes}
              startSceneId={selectedId}
              variant="immersive"
              height="100%"
              onClose={() => setFullscreenOpen(false)}
              onSceneChange={setActiveSceneId}
            />
          </div>
        </div>
      )}
    </div>
  );
}
