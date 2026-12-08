'use client';

import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Play, Video, Youtube } from 'lucide-react';
import {
  getYouTubeEmbedUrl,
  getYouTubeThumbnailUrl,
  parseYouTubeVideoId,
} from '@/lib/media/youtube';

export interface YouTubeFacadePlayerProps {
  /** Single YouTube URL or 11-character video ID. */
  url?: string | null;
  /** Multiple YouTube URLs for a showcase gallery strip. */
  urls?: readonly (string | null | undefined)[] | null;
  /** Accessible label prefix for the video player. */
  title?: string;
  /** Optional wrapper class name. */
  className?: string;
  /** Compact mode for tighter modal/card placements. */
  compact?: boolean;
}

interface ParsedVideoItem {
  id: string;
  thumbnailUrl: string;
  embedUrl: string;
}

/**
 * Zero-cost click-to-play 16:9 YouTube facade.
 * NEVER mounts an <iframe> on initial render; renders the lightweight YouTube thumbnail
 * and high-contrast Play trigger, then mounts youtube-nocookie.com iframe ONLY on click.
 */
export function YouTubeFacadePlayer({
  url,
  urls,
  title = 'Showcase video',
  className = '',
  compact = false,
}: YouTubeFacadePlayerProps) {
  const videos = useMemo<ParsedVideoItem[]>(() => {
    const rawInputs: Array<string | null | undefined> = [];
    if (Array.isArray(urls) && urls.length > 0) {
      rawInputs.push(...urls);
    } else if (url) {
      rawInputs.push(url);
    }

    const seen = new Set<string>();
    const list: ParsedVideoItem[] = [];
    for (const candidate of rawInputs) {
      const id = parseYouTubeVideoId(candidate);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      list.push({
        id,
        thumbnailUrl: getYouTubeThumbnailUrl(id),
        embedUrl: getYouTubeEmbedUrl(id),
      });
    }
    return list;
  }, [url, urls]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});

  if (videos.length === 0) return null;

  const safeIndex = activeIndex < videos.length ? activeIndex : 0;
  const activeVideo = videos[safeIndex];
  const isPlaying = playingId === activeVideo.id;
  const thumbFailed = Boolean(failedThumbIds[activeVideo.id]);

  const handleSelectVideo = (index: number) => {
    setActiveIndex(index);
    setPlayingId(null);
  };

  return (
    <div className={`space-y-2.5 ${className}`.trim()}>
      {/* 16:9 Primary Facade / Active Player */}
      <div
        className="relative w-full aspect-video overflow-hidden rounded-xl border bg-black"
        style={{ borderColor: 'var(--ps-border)' }}
      >
        {isPlaying ? (
          <iframe
            key={activeVideo.id}
            src={activeVideo.embedUrl}
            title={`${title}${videos.length > 1 ? ` ${safeIndex + 1}` : ''}`}
            className="absolute inset-0 h-full w-full border-0"
            loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <button
            type="button"
            onClick={() => setPlayingId(activeVideo.id)}
            aria-label={`Play ${title}${videos.length > 1 ? ` ${safeIndex + 1}` : ''}`}
            className="group relative flex h-full w-full items-center justify-center overflow-hidden text-left focus:outline-none focus-visible:ring-2"
            style={{ ['--tw-ring-color' as string]: 'var(--ps-ring)' }}
          >
            {!thumbFailed ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={activeVideo.thumbnailUrl}
                alt={`${title} thumbnail`}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() =>
                  setFailedThumbIds((prev) => ({ ...prev, [activeVideo.id]: true }))
                }
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
              />
            ) : (
              <div
                className="flex h-full w-full flex-col items-center justify-center gap-2"
                style={{
                  backgroundColor: 'var(--ps-surface-alt)',
                  color: 'var(--ps-text-muted)',
                }}
              >
                <Video className="h-8 w-8 opacity-60" />
                <span className="text-xs font-medium">YouTube Video</span>
              </div>
            )}

            {/* Subtle dark scrim for guaranteed Play button contrast */}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-black/20 to-black/25 transition-opacity group-hover:from-black/75" />

            {/* Subtle YouTube badge */}
            <div className="pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/75 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
              <Youtube className="h-3.5 w-3.5 text-red-500" />
              <span>YouTube</span>
              {videos.length > 1 && (
                <span className="text-white/75">
                  · {safeIndex + 1}/{videos.length}
                </span>
              )}
            </div>

            {/* High-contrast Play button */}
            <motion.span
              whileHover={{ scale: 1.07 }}
              whileTap={{ scale: 0.95 }}
              className={`relative z-10 inline-flex items-center justify-center rounded-full bg-red-600 text-white shadow-xl ring-4 ring-white/25 transition-colors group-hover:bg-red-500 ${
                compact ? 'h-12 w-12' : 'h-14 w-14 sm:h-16 sm:w-16'
              }`}
            >
              <Play className={`${compact ? 'h-5 w-5' : 'h-6 w-6 sm:h-7 sm:w-7'} ml-0.5 fill-current`} />
            </motion.span>

            <span className="pointer-events-none absolute bottom-3 left-3 right-3 flex items-center justify-between text-xs font-medium text-white/95">
              <span className="truncate">Tap to play video</span>
              <span className="shrink-0 rounded-md bg-black/60 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/85">
                HD
              </span>
            </span>
          </button>
        )}
      </div>

      {/* Multi-video thumbnail strip */}
      {videos.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {videos.map((vid, idx) => {
            const isSelected = idx === safeIndex;
            const isItemThumbFailed = Boolean(failedThumbIds[vid.id]);
            return (
              <button
                key={vid.id}
                type="button"
                onClick={() => handleSelectVideo(idx)}
                aria-label={`Select video ${idx + 1} of ${videos.length}`}
                aria-pressed={isSelected}
                className={`group relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border-2 transition-all focus:outline-none ${
                  isSelected ? 'opacity-100 shadow-sm' : 'opacity-70 hover:opacity-100'
                }`}
                style={{
                  borderColor: isSelected ? 'var(--ps-accent)' : 'var(--ps-border)',
                  backgroundColor: 'var(--ps-surface-alt)',
                }}
              >
                {!isItemThumbFailed ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={vid.thumbnailUrl}
                    alt={`${title} thumbnail ${idx + 1}`}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedThumbIds((prev) => ({ ...prev, [vid.id]: true }))
                    }
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <Video className="h-4 w-4 opacity-50" />
                  </div>
                )}
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
                  <Play className="h-4 w-4 fill-white text-white drop-shadow" />
                </span>
                <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[9px] font-bold text-white">
                  #{idx + 1}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
