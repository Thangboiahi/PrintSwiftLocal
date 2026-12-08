'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Lock, Play, Plus, Sparkles, Trash2, Video, X, Youtube } from 'lucide-react';
import {
  getYouTubeThumbnailUrl,
  normalizeYouTubeUrl,
  parseYouTubeVideoId,
} from '@/lib/media/youtube';

interface BaseYouTubeInputProps {
  /** Whether the current owner/listing plan entitles YouTube embeds. */
  entitled: boolean;
  /** True while entitlements are still loading from Supabase. */
  entitlementLoading?: boolean;
  /** Optional custom section heading. */
  label?: string;
  /** Optional helper description. */
  helperText?: string;
  /** Disable interactions while parent form is submitting. */
  disabled?: boolean;
}

export interface MultiYouTubeUrlInputProps extends BaseYouTubeInputProps {
  mode: 'multi';
  urls: string[];
  onChange: (nextUrls: string[]) => void;
  /** Maximum videos allowed per listing. Pass null for Unlimited. */
  maxVideos: number | null;
}

export interface SingleYouTubeUrlInputProps extends BaseYouTubeInputProps {
  mode: 'single';
  url: string;
  onChange: (nextUrl: string) => void;
}

export type YouTubeUrlInputSectionProps =
  | MultiYouTubeUrlInputProps
  | SingleYouTubeUrlInputProps;

/**
 * Reusable entitlement-gated YouTube embed input widget for Listing, Property,
 * Shop Product, and Menu Dish editors.
 *
 * CRITICAL PRESERVATION LAW:
 * When `entitled` is false (e.g. Free plan or downgraded account), this widget
 * NEVER clears or overwrites previously saved YouTube URLs — it simply locks
 * editing and links smoothly to `/pricing`.
 */
export function YouTubeUrlInputSection(props: YouTubeUrlInputSectionProps) {
  const {
    entitled,
    entitlementLoading = false,
    disabled = false,
  } = props;

  const isMulti = props.mode === 'multi';
  const defaultLabel = isMulti
    ? 'YouTube Showcase Videos'
    : 'Product / Dish YouTube Video Link';
  const defaultHelper = isMulti
    ? 'Paste YouTube links (watch, youtu.be, Shorts, or Embed) to showcase your storefront or property.'
    : 'Optional: paste 1 YouTube link (watch, youtu.be, or Shorts) to demo this item.';

  const label = props.label ?? defaultLabel;
  const helperText = props.helperText ?? defaultHelper;

  // Local input draft for multi-video mode
  const [draftInput, setDraftInput] = useState('');
  const [multiError, setMultiError] = useState<string | null>(null);

  // Validation state for single-video mode (shown only after blur or change)
  const [singleTouched, setSingleTouched] = useState(false);

  const existingSavedCount = useMemo(() => {
    if (props.mode === 'multi') {
      return props.urls.filter((u) => Boolean(parseYouTubeVideoId(u))).length;
    }
    return parseYouTubeVideoId(props.url) ? 1 : 0;
  }, [props]);

  if (entitlementLoading) {
    return (
      <div
        className="rounded-xl border p-3.5"
        style={{
          borderColor: 'var(--ps-border)',
          backgroundColor: 'var(--ps-surface-alt)',
        }}
      >
        <div className="flex items-center gap-2 text-xs font-medium" style={{ color: 'var(--ps-text-muted)' }}>
          <Youtube className="h-4 w-4 text-red-500 opacity-70" />
          <span>Checking YouTube video embed access…</span>
        </div>
      </div>
    );
  }

  if (!entitled) {
    return (
      <div
        className="rounded-xl border p-3.5"
        style={{
          borderColor: 'var(--ps-border)',
          backgroundColor: 'var(--ps-surface-alt)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <span
              className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
              style={{
                borderColor: 'var(--ps-border)',
                backgroundColor: 'var(--ps-surface)',
                color: 'var(--ps-text-muted)',
              }}
            >
              <Lock className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold" style={{ color: 'var(--ps-text)' }}>
                {label}
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed" style={{ color: 'var(--ps-text-muted)' }}>
                Upgrade your plan to embed showcase YouTube videos for visitors.
                {existingSavedCount > 0 && (
                  <span className="ml-1 font-medium" style={{ color: 'var(--ps-text)' }}>
                    ({existingSavedCount} saved {existingSavedCount === 1 ? 'link is' : 'links are'} safely preserved and will re-appear after upgrading.)
                  </span>
                )}
              </p>
            </div>
          </div>

          <Link
            href="/pricing"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--btn-primary-bg, var(--ps-accent))',
              color: 'var(--btn-primary-fg, var(--ps-accent-fg))',
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Upgrade Plan to Embed YouTube Videos</span>
          </Link>
        </div>
      </div>
    );
  }

  // ── MULTI-VIDEO MODE (Listings & Properties) ──
  if (props.mode === 'multi') {
    const { urls, onChange, maxVideos } = props;
    const isUnlimited = maxVideos === null || maxVideos < 0;
    const effectiveLimit = isUnlimited ? null : Math.max(0, maxVideos);
    const atLimit = effectiveLimit !== null && urls.length >= effectiveLimit;

    const handleAddVideo = () => {
      const trimmed = draftInput.trim();
      if (!trimmed) {
        setMultiError('Paste a valid YouTube link first.');
        return;
      }
      const normalized = normalizeYouTubeUrl(trimmed);
      if (!normalized) {
        setMultiError('Enter a valid YouTube URL (youtube.com, youtu.be, or Shorts).');
        return;
      }
      if (urls.includes(normalized)) {
        setMultiError('This YouTube video is already added.');
        return;
      }
      if (effectiveLimit !== null && urls.length >= effectiveLimit) {
        setMultiError(
          `Your current plan allows up to ${effectiveLimit} YouTube ${effectiveLimit === 1 ? 'video' : 'videos'} per listing.`
        );
        return;
      }
      onChange([...urls, normalized]);
      setDraftInput('');
      setMultiError(null);
    };

    const handleRemoveVideo = (indexToRemove: number) => {
      onChange(urls.filter((_, idx) => idx !== indexToRemove));
      setMultiError(null);
    };

    return (
      <div
        className="space-y-3 rounded-xl border p-3.5"
        style={{
          borderColor: 'var(--ps-border)',
          backgroundColor: 'var(--ps-surface)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Youtube className="h-4 w-4 text-red-500" />
            <span className="text-xs font-semibold" style={{ color: 'var(--ps-text)' }}>
              {label}
            </span>
          </div>
          <span
            className="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold"
            style={{
              borderColor: 'var(--ps-border)',
              backgroundColor: 'var(--ps-surface-alt)',
              color: 'var(--ps-text-muted)',
            }}
          >
            {urls.length} / {isUnlimited ? '∞ Unlimited' : effectiveLimit}
          </span>
        </div>

        <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ps-text-muted)' }}>
          {helperText}
        </p>

        {/* Add URL bar */}
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="url"
            value={draftInput}
            disabled={disabled || atLimit}
            onChange={(e) => {
              setDraftInput(e.target.value);
              if (multiError) setMultiError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddVideo();
              }
            }}
            placeholder={
              atLimit
                ? 'Plan video limit reached'
                : 'https://www.youtube.com/watch?v=... or youtu.be/...'
            }
            className="h-9 flex-1 rounded-lg border px-3 text-xs outline-none transition-colors disabled:cursor-not-allowed disabled:opacity-60"
            style={{
              borderColor: multiError ? '#ef4444' : 'var(--ps-border)',
              backgroundColor: 'var(--ps-surface-alt)',
              color: 'var(--ps-text)',
            }}
          />
          <button
            type="button"
            onClick={handleAddVideo}
            disabled={disabled || atLimit || !draftInput.trim()}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: 'var(--btn-primary-bg, var(--ps-accent))',
              color: 'var(--btn-primary-fg, var(--ps-accent-fg))',
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Video</span>
          </button>
        </div>

        {multiError && (
          <p className="text-[11px] font-medium text-red-500">{multiError}</p>
        )}

        {/* Live thumbnail preview strip */}
        {urls.length > 0 && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {urls.map((rawUrl, idx) => {
              const videoId = parseYouTubeVideoId(rawUrl);
              const thumbUrl = videoId ? getYouTubeThumbnailUrl(videoId) : '';
              return (
                <div
                  key={`${rawUrl}-${idx}`}
                  className="flex items-center gap-2.5 rounded-lg border p-2"
                  style={{
                    borderColor: 'var(--ps-border)',
                    backgroundColor: 'var(--ps-surface-alt)',
                  }}
                >
                  <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-md bg-black">
                    {thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={thumbUrl}
                        alt={`YouTube video ${idx + 1}`}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-white/60">
                        <Video className="h-4 w-4" />
                      </div>
                    )}
                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
                      <Play className="h-3.5 w-3.5 fill-white text-white" />
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className="truncate text-[11px] font-semibold"
                      style={{ color: 'var(--ps-text)' }}
                    >
                      Video #{idx + 1}
                    </p>
                    <p
                      className="truncate text-[10px]"
                      style={{ color: 'var(--ps-text-muted)' }}
                    >
                      {videoId ? `youtube.com/watch?v=${videoId}` : rawUrl}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleRemoveVideo(idx)}
                    aria-label={`Remove YouTube video ${idx + 1}`}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-red-500 transition-colors hover:bg-red-500/10 disabled:opacity-50"
                    style={{ borderColor: 'var(--ps-border)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ── SINGLE-VIDEO MODE (Shop Products & Menu Dishes) ──
  const { url, onChange } = props;
  const trimmedSingle = url.trim();
  const parsedSingleId = parseYouTubeVideoId(trimmedSingle);
  const singleError =
    singleTouched && trimmedSingle.length > 0 && !parsedSingleId
      ? 'Enter a valid YouTube link (youtube.com, youtu.be, or Shorts).'
      : null;

  return (
    <div
      className="space-y-2.5 rounded-xl border p-3"
      style={{
        borderColor: 'var(--ps-border)',
        backgroundColor: 'var(--ps-surface)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Youtube className="h-4 w-4 text-red-500" />
          <span className="text-xs font-semibold" style={{ color: 'var(--ps-text)' }}>
            {label}
          </span>
        </div>
        <span className="text-[10px] font-medium" style={{ color: 'var(--ps-text-muted)' }}>
          Optional · 1 video
        </span>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="url"
          value={url}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.value);
            if (!singleTouched) setSingleTouched(true);
          }}
          onBlur={() => {
            setSingleTouched(true);
            const normalized = normalizeYouTubeUrl(url);
            if (normalized && normalized !== url) {
              onChange(normalized);
            }
          }}
          placeholder="https://www.youtube.com/watch?v=... or youtu.be/..."
          className="h-9 flex-1 rounded-lg border px-3 text-xs outline-none transition-colors disabled:opacity-60"
          style={{
            borderColor: singleError ? '#ef4444' : 'var(--ps-border)',
            backgroundColor: 'var(--ps-surface-alt)',
            color: 'var(--ps-text)',
          }}
        />
        {trimmedSingle.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              onChange('');
              setSingleTouched(false);
            }}
            aria-label="Clear YouTube link"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50"
            style={{
              borderColor: 'var(--ps-border)',
              color: 'var(--ps-text-muted)',
            }}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {singleError ? (
        <p className="text-[11px] font-medium text-red-500">{singleError}</p>
      ) : (
        <p className="text-[11px]" style={{ color: 'var(--ps-text-muted)' }}>
          {helperText}
        </p>
      )}

      {parsedSingleId && (
        <div
          className="flex items-center gap-2.5 rounded-lg border p-2"
          style={{
            borderColor: 'var(--ps-border)',
            backgroundColor: 'var(--ps-surface-alt)',
          }}
        >
          <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-md bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={getYouTubeThumbnailUrl(parsedSingleId)}
              alt="YouTube preview thumbnail"
              loading="lazy"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
              <Play className="h-3.5 w-3.5 fill-white text-white" />
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold" style={{ color: 'var(--ps-text)' }}>
              Valid YouTube video linked
            </p>
            <p className="truncate text-[10px]" style={{ color: 'var(--ps-text-muted)' }}>
              https://www.youtube.com/watch?v={parsedSingleId}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
