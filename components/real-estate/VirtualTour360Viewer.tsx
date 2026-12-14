'use client';

/**
 * DD oodle — v40r: CloudPano-style Mobile-First 360° Virtual Tour Viewer.
 *
 * ALWAYS import through `VirtualTour360Lazy` (next/dynamic, ssr:false) so Photo Sphere Viewer
 * + three.js never land in public initial bundles. PSV modules are additionally `import()`-ed
 * inside the mount effect, so this chunk stays tiny until a tour actually opens.
 *
 * - WebGL equirectangular rendering (PSV core) with inertial drag & pinch zoom.
 * - VirtualTourPlugin (manual / 2D) renders glowing portal pins for `scene_link` hotspots and
 *   animates a zoom-into-portal → fade → arrive at `target_yaw`/`target_pitch` transition.
 * - MarkersPlugin renders compact `info` pins that open floating callout cards.
 * - GyroscopePlugin look-around (iOS `DeviceOrientationEvent.requestPermission()` handled).
 * - Graceful no-WebGL fallback: drag-scroll panorama strip + clickable hotspot buttons.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Expand,
  Hand,
  Info,
  Loader2,
  Minimize,
  Pause,
  Play,
  X,
} from 'lucide-react';
import '@photo-sphere-viewer/core/index.css';
import '@photo-sphere-viewer/markers-plugin/index.css';
import '@photo-sphere-viewer/virtual-tour-plugin/index.css';
import { useModalLock } from '@/hooks/useModalLock';
import {
  clampPitch,
  clampYaw,
  degToRad,
  getPrimarySceneId,
  radToDeg,
  type PanoramaHotspot,
  type PanoramaScene,
} from '@/lib/real-estate/virtual-tour';

export interface VirtualTourPick {
  sceneId: string;
  yaw: number;
  pitch: number;
}

export interface VirtualTour360ViewerProps {
  scenes: PanoramaScene[];
  title?: string;
  /** Initial scene (defaults to the primary scene). */
  startSceneId?: string | null;
  /** 'inline' embeds with a tap-to-interact guard; 'immersive' fills its parent (modals). */
  variant?: 'inline' | 'immersive';
  className?: string;
  /** Inline height (CSS). */
  height?: string;
  /** Close button (immersive modals). */
  onClose?: () => void;
  onSceneChange?: (sceneId: string) => void;
  /** Editor: when true, taps drop a pick instead of navigating. */
  placementMode?: boolean;
  onPick?: (pick: VirtualTourPick) => void;
  /** Editor: highlight a hotspot id. */
  highlightHotspotId?: string | null;
  onHotspotSelect?: (sceneId: string, hotspotId: string) => void;
  /** Hide HUD chrome (editor uses its own). */
  minimalHud?: boolean;
  /** Used by tests / headless to force the fallback renderer. */
  forceFallback?: boolean;
}

type PsvViewer = import('@photo-sphere-viewer/core').Viewer;

/**
 * The PSV stylesheets ship in the lazy chunk's CSS file, which can apply a frame or two
 * after the JS resolves. PSV reads `--psv-*-loaded` (and loader sizes) at construction,
 * so wait until all three sheets are live (max ~3 s) before creating the viewer.
 */
function waitForPsvStyles(el: HTMLElement, timeoutMs = 3000): Promise<void> {
  // The `--psv-*-loaded` vars are declared on `.psv-container`, so probe with a hidden one.
  const probe = document.createElement('div');
  probe.className = 'psv-container';
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
  el.appendChild(probe);
  const ready = () => {
    const cs = getComputedStyle(probe);
    return ['core', 'markers-plugin', 'virtual-tour-plugin'].every(
      (n) => cs.getPropertyValue(`--psv-${n}-loaded`).trim() === 'true'
    );
  };
  const started = performance.now();
  return new Promise((resolve) => {
    const tick = () => {
      if (ready() || performance.now() - started > timeoutMs) {
        probe.remove();
        resolve();
      } else requestAnimationFrame(tick);
    };
    tick();
  });
}
type PsvTourPlugin = import('@photo-sphere-viewer/virtual-tour-plugin').VirtualTourPlugin;
type PsvMarkersPlugin = import('@photo-sphere-viewer/markers-plugin').MarkersPlugin;
type PsvGyroPlugin = import('@photo-sphere-viewer/gyroscope-plugin').GyroscopePlugin;
type PsvTourNode = import('@photo-sphere-viewer/virtual-tour-plugin').VirtualTourNode;
type PsvTourLink = import('@photo-sphere-viewer/virtual-tour-plugin').VirtualTourLink;

const DEFAULT_ZOOM = 45;

function detectWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl')
    );
  } catch {
    return false;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'
  );
}

function buildPortalElement(link: PsvTourLink): HTMLElement {
  const label = String((link.data as { label?: string } | undefined)?.label || 'Go');
  const hsId = String((link.data as { hotspotId?: string } | undefined)?.hotspotId || '');
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'dd-vt-portal';
  el.setAttribute('aria-label', label);
  el.setAttribute('data-testid', 'vt-scene-link');
  el.setAttribute('data-target-scene', link.nodeId);
  if (hsId) el.setAttribute('data-hotspot-id', hsId);
  el.innerHTML = `<span class="dd-vt-portal__ring"></span><span class="dd-vt-portal__core"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg></span><span class="dd-vt-portal__label">${escapeHtml(label)}</span>`;
  return el;
}

function infoMarkerHtml(h: PanoramaHotspot, highlighted: boolean): string {
  return `<button type="button" class="dd-vt-info${highlighted ? ' is-active' : ''}" data-testid="vt-info-pin" aria-label="${escapeHtml(h.label)}"><span class="dd-vt-info__dot">i</span><span class="dd-vt-info__label">${escapeHtml(h.label)}</span></button>`;
}

function toNodes(scenes: PanoramaScene[], highlightId: string | null): PsvTourNode[] {
  return scenes.map((s) => {
    const seenTargets = new Set<string>();
    const links: PsvTourLink[] = [];
    for (const h of s.hotspots) {
      if (h.type !== 'scene_link' || !h.target_scene_id || seenTargets.has(h.target_scene_id)) continue;
      if (!scenes.some((x) => x.id === h.target_scene_id)) continue;
      seenTargets.add(h.target_scene_id);
      links.push({
        nodeId: h.target_scene_id,
        position: { yaw: degToRad(h.yaw), pitch: degToRad(h.pitch) },
        data: {
          hotspotId: h.id,
          label: h.label,
          targetYaw: h.target_yaw,
          targetPitch: h.target_pitch,
        },
      });
    }
    return {
      id: s.id,
      panorama: s.image_url,
      name: s.title,
      thumbnail: s.thumb_url || s.image_url,
      links,
      markers: s.hotspots
        .filter((h) => h.type === 'info')
        .map((h) => ({
          id: `info:${h.id}`,
          position: { yaw: degToRad(h.yaw), pitch: degToRad(h.pitch) },
          html: infoMarkerHtml(h, highlightId === h.id),
          anchor: 'center center',
          data: { hotspotId: h.id },
        })),
      data: { defaultYaw: s.default_yaw ?? 0, defaultPitch: s.default_pitch ?? 0 },
    } satisfies PsvTourNode;
  });
}

export function VirtualTour360Viewer({
  scenes,
  title,
  startSceneId,
  variant = 'inline',
  className = '',
  height = 'clamp(260px, 56vw, 520px)',
  onClose,
  onSceneChange,
  placementMode = false,
  onPick,
  highlightHotspotId = null,
  onHotspotSelect,
  minimalHud = false,
  forceFallback = false,
}: VirtualTour360ViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<PsvViewer | null>(null);
  const tourRef = useRef<PsvTourPlugin | null>(null);
  const markersRef = useRef<PsvMarkersPlugin | null>(null);
  const gyroRef = useRef<PsvGyroPlugin | null>(null);
  const autoPanRaf = useRef<number | null>(null);
  const placementRef = useRef(placementMode);
  const onPickRef = useRef(onPick);
  const onSceneChangeRef = useRef(onSceneChange);
  const onHotspotSelectRef = useRef(onHotspotSelect);
  const scenesRef = useRef(scenes);

  const initialSceneId = useMemo(
    () =>
      (startSceneId && scenes.some((s) => s.id === startSceneId) ? startSceneId : getPrimarySceneId(scenes)) ||
      '',
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [startSceneId]
  );
  const [activeSceneId, setActiveSceneId] = useState<string>(initialSceneId);
  const [mode, setMode] = useState<'pending' | 'webgl' | 'fallback'>('pending');
  const [isLoading, setIsLoading] = useState(true);
  const [isInteractive, setIsInteractive] = useState(variant === 'immersive');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [autoPan, setAutoPan] = useState(false);
  const [gyroSupported, setGyroSupported] = useState(false);
  const [gyroOn, setGyroOn] = useState(false);
  const [stripOpen, setStripOpen] = useState(variant === 'immersive');
  const [callout, setCallout] = useState<PanoramaHotspot | null>(null);
  const [hudNote, setHudNote] = useState<string | null>(null);

  useEffect(() => {
    placementRef.current = placementMode;
    onPickRef.current = onPick;
    onSceneChangeRef.current = onSceneChange;
    onHotspotSelectRef.current = onHotspotSelect;
    scenesRef.current = scenes;
  });

  const activeIndex = Math.max(0, scenes.findIndex((s) => s.id === activeSceneId));
  const activeScene = scenes[activeIndex] || null;
  const isSample = Boolean(activeScene?.is_sample);

  useModalLock(isFullscreen, () => setIsFullscreen(false));

  const flashNote = useCallback((msg: string) => {
    setHudNote(msg);
    window.setTimeout(() => setHudNote((cur) => (cur === msg ? null : cur)), 2600);
  }, []);

  // ── Mount PSV (or fallback) ────────────────────────────────────────────────
  const sceneKey = scenes.map((s) => `${s.id}|${s.image_url}`).join(',');
  useEffect(() => {
    const container = containerRef.current;
    if (!container || scenes.length === 0) return;
    if (forceFallback || !detectWebGL()) {
      setMode('fallback');
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    let viewer: PsvViewer | null = null;
    (async () => {
      try {
        const [{ Viewer }, { VirtualTourPlugin }, { MarkersPlugin }, { GyroscopePlugin }] = await Promise.all([
          import('@photo-sphere-viewer/core'),
          import('@photo-sphere-viewer/virtual-tour-plugin'),
          import('@photo-sphere-viewer/markers-plugin'),
          import('@photo-sphere-viewer/gyroscope-plugin'),
        ]);
        if (cancelled) return;
        await waitForPsvStyles(container);
        if (cancelled) return;
        const nodes = toNodes(scenesRef.current, highlightHotspotId);
        viewer = new Viewer({
          container,
          navbar: false,
          loadingTxt: '',
          defaultZoomLvl: DEFAULT_ZOOM,
          moveInertia: true,
          mousewheel: variant === 'immersive',
          mousewheelCtrlKey: variant !== 'immersive',
          touchmoveTwoFingers: false,
          keyboard: variant === 'immersive' ? 'always' : 'fullscreen',
          plugins: [
            [MarkersPlugin, {}],
            [
              VirtualTourPlugin,
              {
                positionMode: 'manual',
                renderMode: '2d',
                nodes,
                startNodeId: initialSceneId || nodes[0]?.id,
                preload: true,
                showLinkTooltip: false,
                arrowStyle: { element: buildPortalElement, size: { width: 64, height: 64 } },
                transitionOptions: (toNode: PsvTourNode, _from?: PsvTourNode, fromLink?: PsvTourLink) => {
                  const d = (fromLink?.data || {}) as { targetYaw?: number; targetPitch?: number };
                  const nd = (toNode.data || {}) as { defaultYaw?: number; defaultPitch?: number };
                  const yaw = typeof d.targetYaw === 'number' ? d.targetYaw : nd.defaultYaw ?? 0;
                  const pitch = typeof d.targetPitch === 'number' ? d.targetPitch : nd.defaultPitch ?? 0;
                  return {
                    showLoader: true,
                    effect: 'fade',
                    speed: 1100,
                    rotation: true,
                    rotateTo: { yaw: degToRad(yaw), pitch: degToRad(pitch) },
                    zoomTo: DEFAULT_ZOOM,
                  };
                },
              },
            ],
            [GyroscopePlugin, { touchmove: true, moveMode: 'smooth' }],
          ],
        });
        viewerRef.current = viewer;
        const tour = viewer.getPlugin(VirtualTourPlugin) as PsvTourPlugin;
        const markers = viewer.getPlugin(MarkersPlugin) as PsvMarkersPlugin;
        const gyro = viewer.getPlugin(GyroscopePlugin) as PsvGyroPlugin;
        tourRef.current = tour;
        markersRef.current = markers;
        gyroRef.current = gyro;

        gyro
          .isSupported()
          .then((ok) => !cancelled && setGyroSupported(Boolean(ok)))
          .catch(() => undefined);

        viewer.addEventListener('ready', () => !cancelled && setIsLoading(false), { once: true });
        viewer.addEventListener('panorama-loaded', () => !cancelled && setIsLoading(false));
        tour.addEventListener('node-changed', ({ node }) => {
          if (cancelled) return;
          setActiveSceneId(node.id);
          setCallout(null);
          setIsLoading(false);
          container.setAttribute('data-active-scene', node.id);
          onSceneChangeRef.current?.(node.id);
        });
        markers.addEventListener('select-marker', ({ marker }) => {
          const hsId = String((marker.data as { hotspotId?: string } | undefined)?.hotspotId || '');
          const sceneId = tour.getCurrentNode()?.id;
          const scene = scenesRef.current.find((s) => s.id === sceneId);
          const hs = scene?.hotspots.find((h) => h.id === hsId) || null;
          if (sceneId && hsId) onHotspotSelectRef.current?.(sceneId, hsId);
          if (!placementRef.current) setCallout(hs);
        });
        viewer.addEventListener('click', ({ data }) => {
          if (!placementRef.current || data.rightclick) return;
          const sceneId = tour.getCurrentNode()?.id;
          if (!sceneId) return;
          onPickRef.current?.({
            sceneId,
            yaw: clampYaw(radToDeg(data.yaw)),
            pitch: clampPitch(radToDeg(data.pitch)),
          });
        });
        container.setAttribute('data-active-scene', initialSceneId || nodes[0]?.id || '');
        setMode('webgl');
      } catch {
        if (!cancelled) {
          setMode('fallback');
          setIsLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      if (autoPanRaf.current) cancelAnimationFrame(autoPanRaf.current);
      autoPanRaf.current = null;
      try {
        viewer?.destroy();
      } catch {
        /* noop */
      }
      viewerRef.current = null;
      tourRef.current = null;
      markersRef.current = null;
      gyroRef.current = null;
    };
    // Re-mount only when the set of scene images changes; hotspot edits use updateNode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneKey, forceFallback, variant]);

  // ── Live hotspot / title edits (editor) without remounting WebGL ────────────
  const hotspotKey = JSON.stringify(scenes.map((s) => [s.id, s.title, s.hotspots])) + `|${highlightHotspotId || ''}`;
  useEffect(() => {
    const tour = tourRef.current;
    if (!tour || mode !== 'webgl') return;
    try {
      const nodes = toNodes(scenes, highlightHotspotId);
      nodes.forEach((n) => tour.updateNode({ id: n.id, name: n.name, links: n.links, markers: n.markers }));
    } catch {
      /* node may be mid-transition; next edit re-syncs */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hotspotKey, mode]);

  // ── Controlled scene switching (thumb strip / editor) ──────────────────────
  const goToScene = useCallback(
    (sceneId: string, arrive?: { yaw?: number; pitch?: number }) => {
      setCallout(null);
      if (mode === 'webgl' && tourRef.current) {
        const scene = scenesRef.current.find((s) => s.id === sceneId);
        if (tourRef.current.getCurrentNode()?.id === sceneId) return;
        setIsLoading(true);
        void tourRef.current
          .setCurrentNode(sceneId, {
            effect: 'fade',
            speed: 900,
            rotation: false,
            showLoader: true,
            rotateTo: {
              yaw: degToRad(arrive?.yaw ?? scene?.default_yaw ?? 0),
              pitch: degToRad(arrive?.pitch ?? scene?.default_pitch ?? 0),
            },
            zoomTo: DEFAULT_ZOOM,
          })
          .catch(() => setIsLoading(false));
      } else {
        setActiveSceneId(sceneId);
        onSceneChangeRef.current?.(sceneId);
      }
    },
    [mode]
  );

  // Follow external `startSceneId` changes (editor scene list) after mount.
  const lastStartRef = useRef(startSceneId);
  useEffect(() => {
    if (!startSceneId || startSceneId === lastStartRef.current) return;
    lastStartRef.current = startSceneId;
    if (startSceneId !== activeSceneId && scenesRef.current.some((s) => s.id === startSceneId)) {
      goToScene(startSceneId);
    }
  }, [startSceneId, activeSceneId, goToScene]);

  // ── Auto-Pan (gentle 60fps yaw drift; stops on any user grab) ──────────────
  useEffect(() => {
    if (!autoPan || mode !== 'webgl') return;
    let last = performance.now();
    const tick = (now: number) => {
      const v = viewerRef.current;
      if (v) {
        const dt = Math.min(64, now - last);
        const pos = v.getPosition();
        v.rotate({ yaw: pos.yaw + dt * 0.00012, pitch: pos.pitch * 0.995 });
      }
      last = now;
      autoPanRaf.current = requestAnimationFrame(tick);
    };
    autoPanRaf.current = requestAnimationFrame(tick);
    const stop = () => setAutoPan(false);
    const el = containerRef.current;
    el?.addEventListener('pointerdown', stop, { passive: true });
    return () => {
      if (autoPanRaf.current) cancelAnimationFrame(autoPanRaf.current);
      autoPanRaf.current = null;
      el?.removeEventListener('pointerdown', stop);
    };
  }, [autoPan, mode]);

  const toggleGyro = useCallback(async () => {
    const gyro = gyroRef.current;
    if (!gyro) return;
    if (gyro.isEnabled()) {
      gyro.stop();
      setGyroOn(false);
      return;
    }
    try {
      const DOE = (typeof window !== 'undefined' ? window.DeviceOrientationEvent : undefined) as
        | (typeof DeviceOrientationEvent & { requestPermission?: () => Promise<'granted' | 'denied'> })
        | undefined;
      if (DOE && typeof DOE.requestPermission === 'function') {
        const res = await DOE.requestPermission();
        if (res !== 'granted') {
          flashNote('Motion access denied — enable it in Settings › Safari');
          return;
        }
      }
      setAutoPan(false);
      await gyro.start('smooth');
      setGyroOn(true);
    } catch {
      flashNote('Gyroscope unavailable on this device');
    }
  }, [flashNote]);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((v) => !v);
    setIsInteractive(true);
  }, []);

  useEffect(() => {
    // PSV listens to container size; nudge after layout change.
    const id = window.setTimeout(() => viewerRef.current?.autoSize(), 60);
    return () => window.clearTimeout(id);
  }, [isFullscreen]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  if (scenes.length === 0) return null;

  const immersive = variant === 'immersive' || isFullscreen;
  const shellClass = isFullscreen
    ? 'fixed inset-0 z-[96] bg-black'
    : variant === 'immersive'
      ? 'relative h-full w-full bg-black'
      : 'relative w-full overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-black';

  return (
    <div
      ref={shellRef}
      className={`dd-vt ${shellClass} ${placementMode ? 'dd-vt--placing' : ''} ${className}`}
      style={!immersive ? { height } : undefined}
      data-testid="virtual-tour-viewer"
      data-render-mode={mode}
      data-active-scene={activeSceneId}
    >
      <style>{VT_CSS}</style>

      {/* Render surface (isolated at z-[1] so PSV markers/arrows stay below vt-activate and HUD) */}
      <div
        ref={containerRef}
        className="absolute inset-0 z-[1] overflow-hidden"
        style={{ touchAction: isInteractive ? 'none' : 'pan-y', display: mode === 'fallback' ? 'none' : 'block' }}
      />

      {mode === 'fallback' && activeScene && (
        <FallbackPanorama
          scene={activeScene}
          scenes={scenes}
          placementMode={placementMode}
          onPick={(yaw, pitch) => onPick?.({ sceneId: activeScene.id, yaw, pitch })}
          onLink={(h) => goToScene(h.target_scene_id || '', { yaw: h.target_yaw, pitch: h.target_pitch })}
          onInfo={(h) => {
            onHotspotSelect?.(activeScene.id, h.id);
            if (!placementMode) setCallout(h);
          }}
          highlightHotspotId={highlightHotspotId}
        />
      )}

      {isLoading && (
        <div className="pointer-events-none absolute inset-0 z-[2] grid place-items-center">
          <div className="dd-shimmer absolute inset-0 opacity-30" />
          <Loader2 className="relative h-7 w-7 animate-spin text-white/80" aria-hidden />
        </div>
      )}

      {/* Tap-to-interact guard (inline only) so mobile page scroll never gets trapped */}
      {!isInteractive && !immersive && (
        <button
          type="button"
          onClick={() => setIsInteractive(true)}
          className={`absolute inset-0 z-[3] flex justify-center bg-gradient-to-t from-black/55 via-black/15 to-transparent cursor-pointer ${
            scenes.length > 1 && !minimalHud ? 'items-center pb-4' : 'items-end pb-14'
          }`}
          style={{ touchAction: 'pan-y' }}
          data-testid="vt-activate"
          aria-label="Tap to explore the 360° tour"
        >
          <span className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-white/95 px-4 text-sm font-bold text-neutral-900 shadow-lg">
            <Hand className="h-4 w-4" aria-hidden /> Tap to explore 360°
          </span>
        </button>
      )}

      {/* ── Floating HUD ── */}
      {!minimalHud && (
        <>
          <div className="pointer-events-none absolute left-3 top-3 z-[4] flex max-w-[calc(100%-10.5rem)] flex-wrap items-center gap-1.5">
            <span
              className="pointer-events-auto inline-flex min-h-[32px] max-w-full items-center gap-1.5 truncate rounded-full bg-black/60 px-3 text-xs font-bold text-white backdrop-blur-md"
              data-testid="vt-scene-pill"
            >
              <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="truncate">
                {activeScene?.title || title || '360° Tour'} · {activeIndex + 1}/{scenes.length}
              </span>
            </span>
            {isSample && (
              <span className="inline-flex min-h-[28px] items-center rounded-full bg-amber-400/95 px-2.5 text-[11px] font-extrabold text-amber-950">
                Sample 360° Tour
              </span>
            )}
          </div>

          <div className="absolute right-3 top-3 z-[4] flex items-center gap-1.5">
            {mode === 'webgl' && (
              <HudButton
                label={autoPan ? 'Stop auto-pan' : 'Auto-pan'}
                active={autoPan}
                onClick={() => {
                  setIsInteractive(true);
                  setAutoPan((v) => !v);
                }}
              >
                {autoPan ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </HudButton>
            )}
            {mode === 'webgl' && gyroSupported && (
              <HudButton label={gyroOn ? 'Stop look-around' : 'Gyroscope look-around'} active={gyroOn} onClick={() => void toggleGyro()}>
                <Compass className="h-4 w-4" />
              </HudButton>
            )}
            <HudButton label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={toggleFullscreen}>
              {isFullscreen ? <Minimize className="h-4 w-4" /> : <Expand className="h-4 w-4" />}
            </HudButton>
            {onClose && !isFullscreen && (
              <HudButton label="Close tour" onClick={onClose}>
                <X className="h-4 w-4" />
              </HudButton>
            )}
          </div>

          {scenes.length > 1 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[4] px-2 pb-2">
              <div className="mx-auto flex max-w-full flex-col items-center">
                <button
                  type="button"
                  onClick={() => setStripOpen((v) => !v)}
                  className="pointer-events-auto mb-1 inline-flex min-h-[44px] items-center gap-1 rounded-full bg-black/60 px-3.5 text-[11px] font-bold text-white backdrop-blur-md cursor-pointer"
                  aria-expanded={stripOpen}
                >
                  {stripOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
                  {stripOpen ? 'Hide scenes' : `${scenes.length} scenes`}
                </button>
                <AnimatePresence initial={false}>
                  {stripOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 12 }}
                      transition={{ duration: 0.18 }}
                      className="pointer-events-auto flex max-w-full gap-2 overflow-x-auto overscroll-contain rounded-2xl bg-black/45 p-1.5 backdrop-blur-md [scrollbar-width:none]"
                      data-testid="vt-scene-strip"
                    >
                      {scenes.map((s, i) => {
                        const active = s.id === activeSceneId;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setIsInteractive(true);
                              goToScene(s.id);
                            }}
                            className={`relative h-12 w-20 shrink-0 overflow-hidden rounded-xl border-2 transition ${
                              active ? 'border-white' : 'border-transparent opacity-80 hover:opacity-100'
                            }`}
                            aria-label={`Go to ${s.title}`}
                            aria-current={active ? 'true' : undefined}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={s.thumb_url || s.image_url}
                              alt=""
                              className="h-full w-full object-cover"
                              style={{ objectPosition: `${50 + ((s.default_yaw ?? 0) / 360) * 100}% 50%` }}
                              loading="lazy"
                              decoding="async"
                            />
                            <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-1 text-[10px] font-bold text-white">
                              {i + 1}. {s.title}
                            </span>
                          </button>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          )}
        </>
      )}

      <AnimatePresence>
        {hudNote && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="absolute left-1/2 top-14 z-[5] -translate-x-1/2 rounded-full bg-black/75 px-3 py-1.5 text-xs font-semibold text-white"
            role="status"
          >
            {hudNote}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Info pin callout */}
      <AnimatePresence>
        {callout && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.16 }}
            className="absolute inset-x-3 bottom-24 z-[6] mx-auto max-w-sm rounded-2xl border border-white/15 bg-neutral-950/90 p-3.5 text-white shadow-2xl backdrop-blur-md"
            role="dialog"
            aria-label={callout.label}
            data-testid="vt-info-callout"
          >
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-sky-400/20 text-sky-300">
                <Info className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-extrabold leading-tight">{callout.label}</p>
                {callout.description && (
                  <p className="mt-1 text-xs leading-relaxed text-white/80">{callout.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setCallout(null)}
                className="-m-1.5 grid h-11 w-11 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/10"
                aria-label="Close note"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function HudButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={`grid h-11 w-11 place-items-center rounded-full backdrop-blur-md transition active:scale-95 ${
        active ? 'bg-white text-neutral-900' : 'bg-black/55 text-white hover:bg-black/70'
      }`}
    >
      {children}
    </button>
  );
}

/** No-WebGL fallback: native horizontal drag-scroll over the equirectangular strip. */
function FallbackPanorama({
  scene,
  scenes,
  placementMode,
  onPick,
  onLink,
  onInfo,
  highlightHotspotId,
}: {
  scene: PanoramaScene;
  scenes: PanoramaScene[];
  placementMode: boolean;
  onPick: (yaw: number, pitch: number) => void;
  onLink: (h: PanoramaHotspot) => void;
  onInfo: (h: PanoramaHotspot) => void;
  highlightHotspotId: string | null;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Centre on default yaw.
    const strip = el.scrollWidth;
    const x = ((clampYaw(scene.default_yaw ?? 0) + 180) / 360) * strip - el.clientWidth / 2;
    el.scrollLeft = Math.max(0, x);
  }, [scene.id, scene.default_yaw]);

  return (
    <div
      ref={scrollRef}
      className="absolute inset-0 z-[1] overflow-x-auto overflow-y-hidden overscroll-contain [scrollbar-width:none]"
      data-testid="vt-fallback"
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, left: scrollRef.current?.scrollLeft || 0, moved: false };
      }}
      onPointerMove={(e) => {
        if (!drag.current || !scrollRef.current || e.pointerType === 'touch') return;
        const dx = e.clientX - drag.current.x;
        if (Math.abs(dx) > 3) drag.current.moved = true;
        scrollRef.current.scrollLeft = drag.current.left - dx;
      }}
      onPointerUp={() => {
        setTimeout(() => (drag.current = null), 0);
      }}
    >
      <div
        className="relative h-full"
        style={{ aspectRatio: '2 / 1', cursor: placementMode ? 'crosshair' : 'grab' }}
        onClick={(e) => {
          if (!placementMode || drag.current?.moved) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const fx = (e.clientX - rect.left) / rect.width;
          const fy = (e.clientY - rect.top) / rect.height;
          onPick(clampYaw(fx * 360 - 180), clampPitch(90 - fy * 180));
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={scene.image_url} alt={scene.title} className="h-full w-full select-none object-fill" draggable={false} />
        {scene.hotspots.map((h) => {
          const left = `${((h.yaw + 180) / 360) * 100}%`;
          const top = `${((90 - h.pitch) / 180) * 100}%`;
          const target = scenes.find((s) => s.id === h.target_scene_id);
          if (h.type === 'scene_link' && !target) return null;
          return (
            <button
              key={h.id}
              type="button"
              className={h.type === 'info' ? `dd-vt-info absolute${highlightHotspotId === h.id ? ' is-active' : ''}` : 'dd-vt-portal absolute'}
              style={{ left, top, transform: 'translate(-50%, -50%)', width: h.type === 'info' ? undefined : 64, height: h.type === 'info' ? undefined : 64 }}
              data-testid={h.type === 'info' ? 'vt-info-pin' : 'vt-scene-link'}
              data-target-scene={h.target_scene_id}
              data-hotspot-id={h.id}
              aria-label={h.label}
              onClick={(e) => {
                e.stopPropagation();
                if (h.type === 'info') onInfo(h);
                else if (!placementMode) onLink(h);
              }}
            >
              {h.type === 'info' ? (
                <>
                  <span className="dd-vt-info__dot">i</span>
                  <span className="dd-vt-info__label">{h.label}</span>
                </>
              ) : (
                <>
                  <span className="dd-vt-portal__ring" />
                  <span className="dd-vt-portal__core">
                    <ChevronUp className="h-5 w-5" strokeWidth={3} />
                  </span>
                  <span className="dd-vt-portal__label">{h.label}</span>
                </>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const VT_CSS = `
.dd-vt .psv-container{background:#000}
.dd-vt .psv-loader-container{display:none}
.dd-vt--placing .psv-virtual-tour-link,.dd-vt--placing .dd-vt-portal{pointer-events:none!important;opacity:.55}
.dd-vt--placing .psv-canvas-container{cursor:crosshair}
.dd-vt-portal{position:relative;display:grid;place-items:center;border:0;background:transparent;padding:0;cursor:pointer;color:#fff;-webkit-tap-highlight-color:transparent}
.dd-vt-portal__ring{position:absolute;inset:6px;border-radius:9999px;border:2px solid rgba(255,255,255,.9);box-shadow:0 0 18px 4px rgba(56,189,248,.65),inset 0 0 14px rgba(56,189,248,.5);background:radial-gradient(circle,rgba(56,189,248,.28) 0%,rgba(56,189,248,.06) 62%,transparent 70%);animation:ddVtPulse 1.9s ease-in-out infinite}
.dd-vt-portal__core{position:relative;display:grid;place-items:center;width:36px;height:36px;border-radius:9999px;background:rgba(255,255,255,.96);color:#0c4a6e;box-shadow:0 6px 18px rgba(0,0,0,.45);transition:transform .18s ease}
.dd-vt-portal:hover .dd-vt-portal__core,.dd-vt-portal:focus-visible .dd-vt-portal__core{transform:scale(1.12)}
.dd-vt-portal__label{position:absolute;top:100%;left:50%;transform:translateX(-50%);margin-top:2px;white-space:nowrap;border-radius:9999px;background:rgba(0,0,0,.72);padding:3px 9px;font:700 11px/1.2 system-ui,sans-serif;color:#fff;pointer-events:none}
.dd-vt-info{display:inline-flex;align-items:center;gap:6px;min-height:32px;border:0;border-radius:9999px;background:rgba(15,23,42,.82);padding:3px 10px 3px 3px;color:#fff;font:700 11px/1.2 system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.4);backdrop-filter:blur(6px);white-space:nowrap}
.dd-vt-info.is-active{outline:2px solid #fbbf24;outline-offset:2px}
.dd-vt-info__dot{display:grid;place-items:center;width:26px;height:26px;border-radius:9999px;background:#38bdf8;color:#082f49;font:800 14px/1 Georgia,serif}
@keyframes ddVtPulse{0%,100%{transform:scale(.92);opacity:.85}50%{transform:scale(1.08);opacity:1}}
@media (prefers-reduced-motion:reduce){.dd-vt-portal__ring{animation:none}}
`;

export default VirtualTour360Viewer;
