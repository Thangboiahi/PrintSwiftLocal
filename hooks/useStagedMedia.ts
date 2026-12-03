'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  compressImageWithPreset,
  type ImageCompressionPreset,
} from '@/lib/media/image-compressor';
import { compressAvatarToWebp } from '@/lib/media/pod-compressor';

export type StagedCompressionPreset =
  | 'avatar'
  | 'pod'
  | 'gallery'
  | 'panorama'
  | 'kyc'
  | 'none';

export interface StagedMediaItem {
  id: string;
  file: File;
  previewUrl: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface StagedUploadResult {
  url: string | null;
  storagePath: string | null;
  bucketId?: string | null;
}

export type StagedMediaUploaderFn = (
  preparedFile: File,
  item: StagedMediaItem,
  index: number
) => Promise<StagedUploadResult>;

export interface UseStagedMediaOptions {
  /** Compression preset applied right before upload inside `uploadAll`. Defaults to `'gallery'`. */
  preset?: StagedCompressionPreset;
  /** Maximum number of staged files. When `1`, staging a new file replaces the existing one. */
  maxFiles?: number;
  /** Optional Supabase access token forwarded to `/api/media/discard-temp` during rollback. */
  accessToken?: string | null;
  /** Optional custom cleanup callback invoked during `rollback()`. */
  onRollbackPaths?: (storagePaths: string[]) => Promise<void> | void;
}

export interface UploadToMediaApiOptions {
  entityType: string;
  entityId?: string | null;
  hubId?: string | null;
  accessToken?: string | null;
  retentionClass?: 'temp_draft' | 'ephemeral_ttl';
  mediaStatus?: 'pending_attach' | 'pending_verification';
  ttlDays?: number;
}

/**
 * Deletes pending temporary uploads tracked in `media_assets` across their real storage buckets.
 */
export async function discardStagedStoragePaths(
  storagePaths: string[],
  accessToken?: string | null
): Promise<void> {
  const cleaned = Array.from(
    new Set(
      storagePaths
        .filter((p): p is string => typeof p === 'string')
        .map((p) => p.trim().replace(/^\/+/, ''))
        .filter((p) => p.length > 0 && !p.includes('..'))
    )
  );
  if (cleaned.length === 0) return;

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    await fetch('/api/media/discard-temp', {
      method: 'POST',
      headers,
      body: JSON.stringify({ storagePaths: cleaned }),
    });
  } catch {
    // Non-blocking rollback best effort
  }
}

/**
 * Compresses a File/Blob using the chosen preset prior to submit-time upload.
 */
export async function prepareFileForUpload(
  fileOrBlob: File | Blob,
  preset: StagedCompressionPreset = 'gallery',
  fallbackName = 'upload.webp'
): Promise<File> {
  const asFile =
    fileOrBlob instanceof File
      ? fileOrBlob
      : new File([fileOrBlob], fallbackName, {
          type: fileOrBlob.type || 'image/webp',
        });

  if (preset === 'none') {
    return asFile;
  }

  const normalizedType = (asFile.type || '').toLowerCase();
  if (
    normalizedType === 'application/pdf' ||
    normalizedType === 'image/svg+xml' ||
    !normalizedType.startsWith('image/')
  ) {
    return asFile;
  }

  if (preset === 'avatar') {
    const compressed = await compressAvatarToWebp(asFile);
    return new File([compressed.blob], compressed.fileName, {
      type: compressed.mimeType,
    });
  }

  const mappedPreset: ImageCompressionPreset =
    preset === 'panorama' ? 'panorama360' : preset;
  const compressed = await compressImageWithPreset(asFile, mappedPreset);
  return compressed.file;
}

/**
 * Uploads a single prepared File through `/api/media/upload` so it is tracked in `media_assets`.
 */
export async function uploadFileViaMediaApi(
  file: File,
  options: UploadToMediaApiOptions
): Promise<StagedUploadResult> {
  const fd = new FormData();
  fd.append('file', file, file.name || `${options.entityType}-${Date.now()}.webp`);
  fd.append('entityType', options.entityType);
  if (options.entityId) fd.append('entityId', options.entityId);
  if (options.hubId) fd.append('hubId', options.hubId);
  if (options.retentionClass) fd.append('retentionClass', options.retentionClass);
  if (options.mediaStatus) fd.append('mediaStatus', options.mediaStatus);
  if (typeof options.ttlDays === 'number' && options.ttlDays > 0) {
    fd.append('ttlDays', String(options.ttlDays));
  }

  const headers: Record<string, string> = {};
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  const res = await fetch('/api/media/upload', {
    method: 'POST',
    headers,
    body: fd,
  });

  const json = (await res.json().catch(() => null)) as {
    success?: boolean;
    url?: string | null;
    path?: string | null;
    bucketId?: string | null;
    error?: string;
  } | null;

  if (!res.ok || !json?.success) {
    throw new Error(json?.error || 'Failed to upload media file.');
  }

  return {
    url: typeof json.url === 'string' ? json.url : null,
    storagePath: typeof json.path === 'string' ? json.path : null,
    bucketId: typeof json.bucketId === 'string' ? json.bucketId : null,
  };
}

function makeStagedId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `staged-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function revokeSafely(url: string | null | undefined) {
  if (!url || !url.startsWith('blob:')) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Ignore revoke errors
  }
}

/**
 * Reusable deferred media staging hook.
 * Keeps selected files in memory with `URL.createObjectURL` previews until final form submit,
 * compresses on upload via preset, tracks uploaded storage paths, and rolls them back on DB error.
 */
export function useStagedMedia(options: UseStagedMediaOptions = {}) {
  const {
    preset = 'gallery',
    maxFiles = 10,
    accessToken = null,
    onRollbackPaths,
  } = options;

  const [items, setItems] = useState<StagedMediaItem[]>([]);
  const [isUploading, setIsUploading] = useState(false);

  const itemsRef = useRef<StagedMediaItem[]>([]);
  itemsRef.current = items;

  const uploadedPathsRef = useRef<string[]>([]);
  const accessTokenRef = useRef<string | null | undefined>(accessToken);
  accessTokenRef.current = accessToken;
  const onRollbackRef = useRef(onRollbackPaths);
  onRollbackRef.current = onRollbackPaths;

  // Revoke any active object URLs on unmount
  useEffect(() => {
    return () => {
      for (const item of itemsRef.current) {
        revokeSafely(item.previewUrl);
      }
    };
  }, []);

  const stageFiles = useCallback(
    (
      input: FileList | Array<File | Blob> | File | Blob | null | undefined,
      stageOpts?: { replace?: boolean; fallbackName?: string }
    ): StagedMediaItem[] => {
      if (!input) return [];
      const rawList: Array<File | Blob> =
        input instanceof File || input instanceof Blob
          ? [input]
          : Array.from(input);

      if (rawList.length === 0) return [];

      const shouldReplace = stageOpts?.replace ?? maxFiles === 1;
      const availableSlots = shouldReplace
        ? maxFiles
        : Math.max(0, maxFiles - itemsRef.current.length);

      if (availableSlots <= 0) return [];

      const sliced = rawList.slice(0, availableSlots);
      const newlyStaged: StagedMediaItem[] = sliced.map((entry, idx) => {
        const file =
          entry instanceof File
            ? entry
            : new File(
                [entry],
                stageOpts?.fallbackName || `staged-${Date.now()}-${idx}.webp`,
                { type: entry.type || 'image/webp' }
              );
        const previewUrl = URL.createObjectURL(file);
        return {
          id: makeStagedId(),
          file,
          previewUrl,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
        };
      });

      setItems((prev) => {
        if (shouldReplace) {
          for (const old of prev) revokeSafely(old.previewUrl);
          return newlyStaged;
        }
        return [...prev, ...newlyStaged];
      });

      return newlyStaged;
    },
    [maxFiles]
  );

  const removeItem = useCallback((id: string) => {
    setItems((prev) => {
      const target = prev.find((it) => it.id === id);
      if (target) revokeSafely(target.previewUrl);
      return prev.filter((it) => it.id !== id);
    });
  }, []);

  const clearAll = useCallback(() => {
    setItems((prev) => {
      for (const it of prev) revokeSafely(it.previewUrl);
      return [];
    });
    uploadedPathsRef.current = [];
  }, []);

  const rollback = useCallback(
    async (extraPaths?: string[], overrideToken?: string | null) => {
      const combined = Array.from(
        new Set([
          ...uploadedPathsRef.current,
          ...(Array.isArray(extraPaths) ? extraPaths : []),
        ])
      ).filter((p) => typeof p === 'string' && p.trim().length > 0);

      uploadedPathsRef.current = [];
      if (combined.length === 0) return;

      if (onRollbackRef.current) {
        await onRollbackRef.current(combined);
      } else {
        await discardStagedStoragePaths(
          combined,
          overrideToken !== undefined ? overrideToken : accessTokenRef.current
        );
      }
    },
    []
  );

  const uploadAll = useCallback(
    async (
      uploaderOrOptions: StagedMediaUploaderFn | UploadToMediaApiOptions,
      uploadOpts?: { presetOverride?: StagedCompressionPreset }
    ): Promise<{
      urls: string[];
      storagePaths: string[];
      results: StagedUploadResult[];
    }> => {
      const current = itemsRef.current;
      if (current.length === 0) {
        return { urls: [], storagePaths: [], results: [] };
      }

      const activePreset = uploadOpts?.presetOverride ?? preset;
      const uploaderFn: StagedMediaUploaderFn =
        typeof uploaderOrOptions === 'function'
          ? uploaderOrOptions
          : (preparedFile) => uploadFileViaMediaApi(preparedFile, uploaderOrOptions);
      const batchAccessToken =
        typeof uploaderOrOptions === 'function'
          ? undefined
          : uploaderOrOptions.accessToken;
      const batchPaths: string[] = [];
      const urls: string[] = [];
      const results: StagedUploadResult[] = [];

      setIsUploading(true);
      try {
        for (let i = 0; i < current.length; i += 1) {
          const item = current[i];
          const preparedFile = await prepareFileForUpload(
            item.file,
            activePreset,
            item.fileName
          );
          const res = await uploaderFn(preparedFile, item, i);
          results.push(res);
          if (res.url) urls.push(res.url);
          if (res.storagePath) {
            batchPaths.push(res.storagePath);
            uploadedPathsRef.current = [...uploadedPathsRef.current, res.storagePath];
          }
        }
        return { urls, storagePaths: batchPaths, results };
      } catch (err) {
        // Auto-rollback any files already uploaded earlier in this same batch
        if (batchPaths.length > 0) {
          await rollback(batchPaths, batchAccessToken);
        }
        throw err;
      } finally {
        setIsUploading(false);
      }
    },
    [preset, rollback]
  );

  const resetUploadedTracking = useCallback(() => {
    uploadedPathsRef.current = [];
  }, []);

  return {
    items,
    hasItems: items.length > 0,
    isUploading,
    stageFiles,
    removeItem,
    clearAll,
    uploadAll,
    rollback,
    resetUploadedTracking,
  };
}
