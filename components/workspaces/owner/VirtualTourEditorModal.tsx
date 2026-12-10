'use client';

/**
 * DD oodle — v40r: Visual tap-to-place 360° Virtual Tour editor (owner workspace).
 *
 * - Upload up to `maxScenes` equirectangular images (validated ≈2:1, compressed client-side to
 *   WebP ≤ 3072×1536). Nothing is uploaded here: images are staged as blobs and only pushed
 *   through `/api/media/upload` by PropertyEditorModal's final submit (useStagedMedia contract).
 * - Rename / reorder (SortablePreview) / pick primary scene.
 * - "Place Clickable Hotspots": tap inside the live 360° scene to drop a pin at exact (yaw, pitch),
 *   then choose "Link to Another Scene" (+ 1-tap auto return link) or "Info Pin".
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DndContext, closestCenter, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable';
import {
  Crosshair,
  Eye,
  ImagePlus,
  Info,
  Link2,
  Loader2,
  MapPin,
  Pencil,
  Star,
  Trash2,
} from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import {
  DragHandleButton,
  MobileOrderButtons,
  SortablePreviewItem,
  useTouchSafeSensors,
} from '@/components/ui/SortablePreview';
import { VirtualTour360Lazy, type VirtualTourPick } from '@/components/real-estate/VirtualTour360Lazy';
import type { StagedMediaItem, StagedPanorama360View } from '@/components/workspaces/shared/ListingMediaEditor';
import { showToast } from '@/components/ui/ToastProvider';
import {
  MAX_PANORAMA_EDGE_HEIGHT,
  MAX_PANORAMA_EDGE_WIDTH,
  addReturnLink,
  clampPitch,
  clampYaw,
  isApproxEquirectangular,
  makeTourId,
  sanitizeTour,
  type PanoramaHotspot,
  type PanoramaScene,
} from '@/lib/real-estate/virtual-tour';

export interface VirtualTourDraft {
  scenes: PanoramaScene[];
  staged: StagedPanorama360View[];
}

export interface VirtualTourEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  value: VirtualTourDraft;
  onApply: (next: VirtualTourDraft) => void;
  maxScenes: number;
  listingTitle?: string;
}

interface HotspotDraft {
  sceneId: string;
  editingId: string | null;
  type: 'scene_link' | 'info';
  yaw: number;
  pitch: number;
  label: string;
  description: string;
  targetSceneId: string;
  autoReturn: boolean;
}

function readImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read this image.'));
    img.src = src;
  });
}

async function compressPanorama(file: File): Promise<StagedMediaItem> {
  const url = URL.createObjectURL(file);
  try {
    const img = await readImage(url);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!isApproxEquirectangular(w, h)) {
      throw new Error(
        `"${file.name}" is ${w}×${h}. 360° photos must be equirectangular (about 2:1, e.g. 4096×2048).`
      );
    }
    const scale = Math.min(1, MAX_PANORAMA_EDGE_WIDTH / w, MAX_PANORAMA_EDGE_HEIGHT / h);
    const outW = Math.max(2, Math.round(w * scale));
    const outH = Math.max(1, Math.round(outW / 2));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable in this browser.');
    ctx.drawImage(img, 0, 0, outW, outH);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('WebP encoding failed.'))), 'image/webp', 0.8)
    );
    return {
      blob,
      previewUrl: URL.createObjectURL(blob),
      width: outW,
      height: outH,
      sizeBytes: blob.size,
      mimeType: 'image/webp',
      isStagedNew: true,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const inputCls =
  'w-full min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)] focus:ring-2 focus:ring-[var(--ps-ring)]';

export function VirtualTourEditorModal({
  isOpen,
  onClose,
  value,
  onApply,
  maxScenes,
  listingTitle,
}: VirtualTourEditorModalProps) {
  const [scenes, setScenes] = useState<PanoramaScene[]>(value.scenes);
  const [staged, setStaged] = useState<StagedPanorama360View[]>(value.staged);
  const [activeSceneId, setActiveSceneId] = useState<string | null>(value.scenes[0]?.id ?? null);
  const [isDirty, setIsDirty] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState<HotspotDraft | null>(null);
  const [draftTouched, setDraftTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ kind: 'scene' | 'hotspot'; sceneId: string; hotspotId?: string } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const sensors = useTouchSafeSensors();

  // Re-hydrate each time the modal opens.
  useEffect(() => {
    if (!isOpen) return;
    setScenes(value.scenes);
    setStaged(value.staged);
    setActiveSceneId(value.scenes.find((s) => s.is_primary)?.id ?? value.scenes[0]?.id ?? null);
    setIsDirty(false);
    setPlacing(false);
    setDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const activeScene = scenes.find((s) => s.id === activeSceneId) || null;
  const remaining = Math.max(0, maxScenes - scenes.length);

  const mutate = useCallback((fn: (prev: PanoramaScene[]) => PanoramaScene[]) => {
    setScenes((prev) => sanitizeTour(fn(prev)));
    setIsDirty(true);
  }, []);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files).slice(0, remaining);
    if (files.length > remaining) {
      showToast({ type: 'warning', message: `Your plan allows ${maxScenes} 360° scene(s). Extra files were skipped.` });
    }
    setBusy(true);
    const newScenes: PanoramaScene[] = [];
    const newStaged: StagedPanorama360View[] = [];
    for (const file of list) {
      try {
        const item = await compressPanorama(file);
        const id = makeTourId('scn');
        const title = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').slice(0, 40) || 'New Scene';
        newStaged.push({ id, label: title, item, aspectRatioLabel: '2:1' });
        newScenes.push({
          id,
          title,
          image_url: item.previewUrl,
          sort_order: 999,
          is_primary: false,
          hotspots: [],
        });
      } catch (err) {
        showToast({ type: 'error', message: err instanceof Error ? err.message : 'Could not process image.' });
      }
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = '';
    if (newScenes.length === 0) return;
    setStaged((prev) => [...prev, ...newStaged]);
    mutate((prev) => [...prev, ...newScenes.map((s, i) => ({ ...s, sort_order: prev.length + i }))]);
    setActiveSceneId((cur) => cur ?? newScenes[0].id);
  };

  const renameScene = (id: string, title: string) => {
    setScenes((prev) => prev.map((s) => (s.id === id ? { ...s, title } : s)));
    setStaged((prev) => prev.map((v) => (v.id === id ? { ...v, label: title } : v)));
    setIsDirty(true);
  };

  const setPrimary = (id: string) =>
    mutate((prev) => prev.map((s) => ({ ...s, is_primary: s.id === id })));

  const moveScene = (from: number, to: number) =>
    mutate((prev) => arrayMove(prev, from, to).map((s, i) => ({ ...s, sort_order: i })));

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = scenes.findIndex((s) => s.id === e.active.id);
    const to = scenes.findIndex((s) => s.id === e.over!.id);
    if (from >= 0 && to >= 0) moveScene(from, to);
  };

  const deleteConfirmed = () => {
    if (!pendingDelete) return;
    const { kind, sceneId, hotspotId } = pendingDelete;
    if (kind === 'scene') {
      const v = staged.find((x) => x.id === sceneId);
      if (v?.item.isStagedNew && v.item.previewUrl.startsWith('blob:')) URL.revokeObjectURL(v.item.previewUrl);
      setStaged((prev) => prev.filter((x) => x.id !== sceneId));
      mutate((prev) => prev.filter((s) => s.id !== sceneId));
      setActiveSceneId((cur) => (cur === sceneId ? scenes.find((s) => s.id !== sceneId)?.id ?? null : cur));
    } else if (hotspotId) {
      mutate((prev) =>
        prev.map((s) => (s.id === sceneId ? { ...s, hotspots: s.hotspots.filter((h) => h.id !== hotspotId) } : s))
      );
      if (draft?.editingId === hotspotId) setDraft(null);
    }
    setPendingDelete(null);
  };

  const onPick = useCallback(
    (pick: VirtualTourPick) => {
      const others = scenes.filter((s) => s.id !== pick.sceneId);
      setDraftTouched(false);
      setDraft({
        sceneId: pick.sceneId,
        editingId: null,
        type: others.length > 0 ? 'scene_link' : 'info',
        yaw: pick.yaw,
        pitch: pick.pitch,
        label: others[0] ? `Go to ${others[0].title}` : '',
        description: '',
        targetSceneId: others[0]?.id ?? '',
        autoReturn: true,
      });
    },
    [scenes]
  );

  const editHotspot = (sceneId: string, h: PanoramaHotspot) => {
    setDraftTouched(false);
    setDraft({
      sceneId,
      editingId: h.id,
      type: h.type,
      yaw: h.yaw,
      pitch: h.pitch,
      label: h.label,
      description: h.description || '',
      targetSceneId: h.target_scene_id || '',
      autoReturn: false,
    });
  };

  const draftErrors = useMemo(() => {
    if (!draft) return [] as string[];
    const errs: string[] = [];
    if (!draft.label.trim()) errs.push('Add a short label.');
    if (draft.type === 'scene_link' && !draft.targetSceneId) errs.push('Pick the scene this portal opens.');
    return errs;
  }, [draft]);

  const saveDraft = () => {
    setDraftTouched(true);
    if (!draft || draftErrors.length > 0) return;
    const hotspot: PanoramaHotspot = {
      id: draft.editingId || makeTourId('hs'),
      type: draft.type,
      yaw: clampYaw(draft.yaw),
      pitch: clampPitch(draft.pitch),
      label: draft.label.trim().slice(0, 60),
      ...(draft.type === 'scene_link'
        ? { target_scene_id: draft.targetSceneId, target_yaw: 0, target_pitch: 0 }
        : {}),
      ...(draft.type === 'info' && draft.description.trim()
        ? { description: draft.description.trim().slice(0, 240) }
        : {}),
    };
    mutate((prev) => {
      let next = prev.map((s) =>
        s.id === draft.sceneId
          ? {
              ...s,
              hotspots: draft.editingId
                ? s.hotspots.map((h) => (h.id === draft.editingId ? hotspot : h))
                : [
                    // one portal per target scene keeps navigation unambiguous
                    ...s.hotspots.filter(
                      (h) => !(hotspot.type === 'scene_link' && h.type === 'scene_link' && h.target_scene_id === hotspot.target_scene_id)
                    ),
                    hotspot,
                  ],
            }
          : s
      );
      if (draft.type === 'scene_link' && draft.autoReturn) {
        next = addReturnLink(next, draft.sceneId, hotspot);
      }
      return next;
    });
    showToast({
      type: 'success',
      message:
        draft.type === 'scene_link' && draft.autoReturn
          ? 'Portal placed + return link added in the target scene.'
          : 'Hotspot saved.',
    });
    setDraft(null);
  };

  const targetOptions = scenes
    .filter((s) => s.id !== draft?.sceneId)
    .map((s) => ({ value: s.id, label: s.title }));

  const validationSummary =
    scenes.length > 0 && scenes.some((s) => !s.title.trim()) ? ['Every scene needs a name.'] : [];

  return (
    <>
      <FormModal
        isOpen={isOpen}
        title="360° Virtual Tour Editor"
        subtitle={listingTitle ? `For “${listingTitle}”` : 'Link rooms together with clickable portals'}
        hints={[
          'Upload equirectangular 360° photos (2:1). They are compressed to WebP ≤ 3072×1536 and only uploaded when you publish the property.',
          'Tap “Place Clickable Hotspots”, then tap the doorway or floor where visitors should walk next.',
          'Tick “Auto-add return link” so visitors can walk back the way they came.',
        ]}
        isDirty={isDirty}
        isValid={validationSummary.length === 0}
        validationSummary={validationSummary}
        submitLabel="Apply Tour"
        confirmSubmitTitle="Apply 360° tour changes?"
        confirmSubmitDescription="Scenes and hotspots are kept in this property draft and go live when you submit the property."
        maxWidthClassName="max-w-5xl"
        successToastMessage="Tour updated in your property draft."
        onSubmit={() => {
          onApply({ scenes: sanitizeTour(scenes), staged });
          onClose();
        }}
        onClose={onClose}
      >
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]" data-testid="vt-editor">
          {/* ── Live scene workspace ── */}
          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!activeScene}
                onClick={() => {
                  setPlacing((v) => !v);
                  setDraft(null);
                }}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 text-sm font-bold transition disabled:opacity-40 ${
                  placing
                    ? 'bg-amber-400 text-amber-950'
                    : 'bg-[var(--btn-primary-bg,var(--ps-accent))] text-[var(--btn-primary-fg,var(--ps-accent-fg))]'
                }`}
                data-testid="vt-place-toggle"
              >
                {placing ? <Eye className="h-4 w-4" /> : <Crosshair className="h-4 w-4" />}
                {placing ? 'Done Placing · Preview Tour' : 'Place Clickable Hotspots'}
              </button>
              {placing && (
                <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                  Tap anywhere in the scene to drop a pin.
                </span>
              )}
            </div>

            <div className="relative h-[46vh] min-h-[260px] overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-black">
              {activeScene ? (
                <VirtualTour360Lazy
                  key={scenes.map((s) => s.id + s.image_url).join('|')}
                  scenes={scenes}
                  startSceneId={activeScene.id}
                  variant="immersive"
                  placementMode={placing}
                  onPick={onPick}
                  onSceneChange={(id) => setActiveSceneId(id)}
                  highlightHotspotId={draft?.editingId ?? null}
                  onHotspotSelect={(sceneId, hsId) => {
                    if (!placing) return;
                    const h = scenes.find((s) => s.id === sceneId)?.hotspots.find((x) => x.id === hsId);
                    if (h) editHotspot(sceneId, h);
                  }}
                />
              ) : (
                <div className="grid h-full place-items-center p-6 text-center text-sm text-white/70">
                  Upload your first 360° photo to start building the tour.
                </div>
              )}
            </div>

            {/* Hotspot draft panel (inline, keeps one modal layer) */}
            {draft && (
              <div className="space-y-3 rounded-2xl border border-[var(--ps-accent)]/50 bg-[var(--ps-surface-alt)] p-3.5" data-testid="vt-hotspot-draft">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold text-[var(--ps-text)]">
                    {draft.editingId ? 'Edit hotspot' : 'New hotspot'}
                    <span className="ml-2 text-xs font-medium text-[var(--ps-text-muted)]">
                      yaw {draft.yaw.toFixed(1)}° · pitch {draft.pitch.toFixed(1)}°
                    </span>
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(['scene_link', 'info'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      disabled={t === 'scene_link' && targetOptions.length === 0}
                      onClick={() => setDraft((d) => (d ? { ...d, type: t } : d))}
                      className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border text-sm font-bold transition disabled:opacity-40 ${
                        draft.type === t
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                      }`}
                    >
                      {t === 'scene_link' ? <Link2 className="h-4 w-4" /> : <Info className="h-4 w-4" />}
                      {t === 'scene_link' ? 'Link to Another Scene' : 'Info Pin'}
                    </button>
                  ))}
                </div>
                {draft.type === 'scene_link' && (
                  <>
                    <CustomSelectModal
                      label="Opens scene *"
                      options={targetOptions}
                      value={draft.targetSceneId}
                      onChange={(v) =>
                        setDraft((d) =>
                          d
                            ? {
                                ...d,
                                targetSceneId: v,
                                label:
                                  !d.label || d.label.startsWith('Go to ')
                                    ? `Go to ${scenes.find((s) => s.id === v)?.title || ''}`
                                    : d.label,
                              }
                            : d
                        )
                      }
                    />
                    {!draft.editingId && (
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm font-semibold text-[var(--ps-text)]">
                        <input
                          type="checkbox"
                          className="h-5 w-5 accent-[var(--ps-accent)]"
                          checked={draft.autoReturn}
                          onChange={(e) => setDraft((d) => (d ? { ...d, autoReturn: e.target.checked } : d))}
                          data-testid="vt-auto-return"
                        />
                        Auto-add return link in target scene
                      </label>
                    )}
                  </>
                )}
                <div>
                  <label className="mb-1 block text-xs font-bold text-[var(--ps-text-muted)]">Label *</label>
                  <input
                    className={inputCls}
                    value={draft.label}
                    maxLength={60}
                    placeholder={draft.type === 'info' ? 'e.g. New modular kitchen' : 'e.g. Go to Kitchen'}
                    onChange={(e) => setDraft((d) => (d ? { ...d, label: e.target.value } : d))}
                    onBlur={() => setDraftTouched(true)}
                  />
                </div>
                {draft.type === 'info' && (
                  <div>
                    <label className="mb-1 block text-xs font-bold text-[var(--ps-text-muted)]">Short note</label>
                    <textarea
                      className={`${inputCls} min-h-[72px] py-2`}
                      value={draft.description}
                      maxLength={240}
                      placeholder="e.g. 24×7 PHED water + 1000 L overhead tank."
                      onChange={(e) => setDraft((d) => (d ? { ...d, description: e.target.value } : d))}
                    />
                  </div>
                )}
                {draftTouched && draftErrors.length > 0 && (
                  <p className="text-xs font-semibold text-red-600 dark:text-red-400">{draftErrors.join(' ')}</p>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDraft(null)}
                    className="min-h-[44px] rounded-xl border border-[var(--ps-border)] px-4 text-sm font-semibold text-[var(--ps-text)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={saveDraft}
                    className="min-h-[44px] rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-sm font-bold text-[var(--btn-primary-fg,var(--ps-accent-fg))]"
                    data-testid="vt-hotspot-save"
                  >
                    Save Hotspot
                  </button>
                </div>
              </div>
            )}

            {activeScene && activeScene.hotspots.length > 0 && (
              <ul className="space-y-1.5" aria-label="Hotspots in this scene">
                {activeScene.hotspots.map((h) => (
                  <li
                    key={h.id}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-1.5"
                  >
                    {h.type === 'scene_link' ? (
                      <Link2 className="h-4 w-4 shrink-0 text-sky-500" />
                    ) : (
                      <Info className="h-4 w-4 shrink-0 text-amber-500" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--ps-text)]">
                      {h.label}
                      {h.type === 'scene_link' && (
                        <span className="ml-1.5 text-xs font-medium text-[var(--ps-text-muted)]">
                          → {scenes.find((s) => s.id === h.target_scene_id)?.title}
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPlacing(true);
                        editHotspot(activeScene.id, h);
                      }}
                      className="grid h-11 w-11 place-items-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]"
                      aria-label={`Edit ${h.label}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete({ kind: 'hotspot', sceneId: activeScene.id, hotspotId: h.id })}
                      className="grid h-11 w-11 place-items-center rounded-xl text-red-500 hover:bg-red-500/10"
                      aria-label={`Delete ${h.label}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ── Scene list ── */}
          <aside className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-[var(--ps-text)]">
                Scenes <span className="text-[var(--ps-text-muted)]">{scenes.length}/{maxScenes}</span>
              </p>
              <button
                type="button"
                disabled={remaining === 0 || busy}
                onClick={() => fileRef.current?.click()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm font-bold text-[var(--ps-text)] disabled:opacity-40"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                Add 360°
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={(e) => void handleFiles(e.target.files)}
                data-testid="vt-file-input"
              />
            </div>

            {scenes.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--ps-border)] p-4 text-xs text-[var(--ps-text-muted)]">
                No scenes yet. Shoot with any 360° camera or your phone&apos;s Panorama/Photo Sphere mode.
              </p>
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                <SortableContext items={scenes.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                  <div className="max-h-[52vh] space-y-2 overflow-y-auto overscroll-contain pr-0.5">
                    {scenes.map((s, idx) => {
                      const active = s.id === activeSceneId;
                      return (
                        <SortablePreviewItem key={s.id} id={s.id} dragLabel={`Reorder ${s.title}`}>
                          {({ dragHandleProps }) => (
                            <div
                              className={`rounded-2xl border p-2 transition ${
                                active ? 'border-[var(--ps-accent)] bg-[var(--ps-surface-alt)]' : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <DragHandleButton handleProps={dragHandleProps} compact />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveSceneId(s.id);
                                    setDraft(null);
                                  }}
                                  className="relative h-11 w-20 shrink-0 overflow-hidden rounded-lg"
                                  aria-label={`Open ${s.title}`}
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={s.thumb_url || s.image_url} alt="" className="h-full w-full object-cover" />
                                  {s.is_primary && (
                                    <span className="absolute left-0.5 top-0.5 rounded bg-amber-400 px-1 text-[9px] font-extrabold text-amber-950">
                                      START
                                    </span>
                                  )}
                                </button>
                                <input
                                  className={`${inputCls} min-h-[40px] text-xs font-semibold`}
                                  value={s.title}
                                  maxLength={40}
                                  aria-label={`Scene ${idx + 1} name`}
                                  onChange={(e) => renameScene(s.id, e.target.value)}
                                />
                              </div>
                              <div className="mt-1.5 flex items-center justify-between gap-1">
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                                  <MapPin className="h-3 w-3" /> {s.hotspots.length} hotspot{s.hotspots.length === 1 ? '' : 's'}
                                </span>
                                <div className="flex items-center gap-1">
                                  <MobileOrderButtons
                                    canMoveUp={idx > 0}
                                    canMoveDown={idx < scenes.length - 1}
                                    onMoveUp={() => moveScene(idx, idx - 1)}
                                    onMoveDown={() => moveScene(idx, idx + 1)}
                                    itemLabel={s.title}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setPrimary(s.id)}
                                    aria-label={`Make ${s.title} the starting scene`}
                                    aria-pressed={s.is_primary}
                                    className={`grid h-10 w-10 place-items-center rounded-xl border border-[var(--ps-border)] ${
                                      s.is_primary ? 'bg-amber-400 text-amber-950' : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                    }`}
                                  >
                                    <Star className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPendingDelete({ kind: 'scene', sceneId: s.id })}
                                    aria-label={`Remove ${s.title}`}
                                    className="grid h-10 w-10 place-items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-red-500"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </SortablePreviewItem>
                      );
                    })}
                  </div>
                </SortableContext>
              </DndContext>
            )}
          </aside>
        </div>
      </FormModal>

      <ConfirmDialog
        isOpen={Boolean(pendingDelete)}
        title={pendingDelete?.kind === 'scene' ? 'Remove this 360° scene?' : 'Delete this hotspot?'}
        description={
          pendingDelete?.kind === 'scene'
            ? 'The scene and every portal pointing to it are removed from this draft.'
            : 'Visitors will no longer see this pin.'
        }
        variant="danger"
        confirmLabel="Remove"
        onConfirm={deleteConfirmed}
        onCancel={() => setPendingDelete(null)}
      />
    </>
  );
}

export default VirtualTourEditorModal;
