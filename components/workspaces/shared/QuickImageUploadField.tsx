'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Trash2, Upload } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import {
  discardStagedStoragePaths,
  prepareFileForUpload,
  uploadFileViaMediaApi,
} from '@/hooks/useStagedMedia';

export type QuickImageEntityType =
  | 'product_image'
  | 'menu_item_image'
  | 'resource_photo'
  | 'banner_image'
  | 'listing_gallery';

export interface QuickImageUploadFieldProps {
  label: string;
  value: string;
  entityType: QuickImageEntityType;
  entityId?: string | null;
  hubId?: string | null;
  maxWidthPx?: number;
  aspectClass?: string;
  helperText?: string;
  /** Deferred-mode staged file held in parent form state until submit. */
  stagedFile?: File | null;
  /** When provided, selecting a file stages it locally with zero network upload until submit. */
  onStageFile?: (file: File | null) => void;
  /** Legacy callback (also invoked with `('', null)` when clearing an existing URL). */
  onUploaded?: (nextUrl: string, storagePath: string | null) => void;
}

export async function discardUploadedTempPaths(
  paths: string[],
  accessToken?: string | null
) {
  await discardStagedStoragePaths(paths, accessToken);
}

/**
 * Compresses and uploads a staged File via `/api/media/upload` at form submit time.
 */
export async function uploadQuickImageFile(
  file: File,
  options: {
    entityType: QuickImageEntityType;
    entityId?: string | null;
    hubId?: string | null;
    accessToken?: string | null;
  }
): Promise<{ url: string; storagePath: string | null }> {
  const prepared = await prepareFileForUpload(file, 'gallery', file.name);
  const res = await uploadFileViaMediaApi(prepared, {
    entityType: options.entityType,
    entityId: options.entityId,
    hubId: options.hubId,
    accessToken: options.accessToken,
  });
  if (!res.url) {
    throw new Error('Image uploaded without a public URL.');
  }
  return {
    url: res.url,
    storagePath: res.storagePath,
  };
}

export function QuickImageUploadField({
  label,
  value,
  entityType,
  entityId,
  hubId,
  aspectClass = 'w-20 h-20',
  helperText = 'Photo is uploaded when you save.',
  stagedFile = null,
  onStageFile,
  onUploaded,
}: QuickImageUploadFieldProps) {
  const { session } = useAuth();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lastTempPath, setLastTempPath] = useState<string | null>(null);
  const [stagedPreviewUrl, setStagedPreviewUrl] = useState<string>('');

  useEffect(() => {
    if (!stagedFile) {
      setStagedPreviewUrl('');
      return;
    }
    const objUrl = URL.createObjectURL(stagedFile);
    setStagedPreviewUrl(objUrl);
    return () => {
      URL.revokeObjectURL(objUrl);
    };
  }, [stagedFile]);

  const handleSelect = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorText('Choose a PNG, JPEG, or WebP image.');
      return;
    }
    setErrorText(null);

    // Deferred mode: stage locally in memory with zero network upload until form submit
    if (onStageFile) {
      onStageFile(file);
      return;
    }

    // Legacy fallback if a caller has not passed onStageFile
    setIsUploading(true);
    try {
      const uploaded = await uploadQuickImageFile(file, {
        entityType,
        entityId,
        hubId,
        accessToken: session?.access_token,
      });
      if (lastTempPath) {
        void discardUploadedTempPaths([lastTempPath], session?.access_token);
      }
      setLastTempPath(uploaded.storagePath);
      onUploaded?.(uploaded.url, uploaded.storagePath);
    } catch (err) {
      setErrorText(
        err instanceof Error ? err.message : 'Unable to upload photo.'
      );
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemove = () => {
    setErrorText(null);
    if (onStageFile) {
      onStageFile(null);
    }
    if (lastTempPath) {
      void discardUploadedTempPaths([lastTempPath], session?.access_token);
      setLastTempPath(null);
    }
    onUploaded?.('', null);
  };

  const displaySrc = stagedPreviewUrl || (value ? resolveRemoteMediaUrl(value) : '');

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
          {label}
        </span>
        {displaySrc && (
          <button
            type="button"
            onClick={handleRemove}
            className="inline-flex min-h-[44px] items-center gap-1 px-2 text-xs font-semibold text-rose-500 hover:underline cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Remove
          </button>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void handleSelect(f);
        }}
      />

      <div className="flex items-center gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
        <div
          className={`${aspectClass} rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden shrink-0 flex items-center justify-center`}
        >
          {displaySrc ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={displaySrc}
              alt={label}
              className="w-full h-full object-cover"
            />
          ) : (
            <Camera className="w-5 h-5 text-[var(--ps-text-muted)]" />
          )}
        </div>
        <div className="flex-1 min-w-0 space-y-1.5">
          <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
            {stagedFile
              ? `Ready to upload on save: ${stagedFile.name}`
              : value
                ? 'Saved photo · Replace anytime'
                : helperText}
          </p>
          <button
            type="button"
            disabled={isUploading}
            onClick={() => inputRef.current?.click()}
            className="min-h-[44px] px-3.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-[var(--ps-accent)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {isUploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>
              {isUploading
                ? 'Uploading…'
                : displaySrc
                  ? 'Replace Photo'
                  : 'Choose Photo'}
            </span>
          </button>
        </div>
      </div>

      {errorText && (
        <p className="text-[11px] text-rose-500 font-medium">{errorText}</p>
      )}
    </div>
  );
}
