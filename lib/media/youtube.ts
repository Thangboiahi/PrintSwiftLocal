/**
 * Safe YouTube URL parser, canonical normalizer, and privacy-enhanced embed helpers.
 * Enforces a strict hostname allowlist and exact 11-character video ID regex so
 * untrusted user inputs can never inject arbitrary iframe URLs or unsafe schemes.
 */

const YOUTUBE_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

const ALLOWED_YOUTUBE_HOSTS = new Set<string>([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/**
 * Strictly extracts an exact 11-character YouTube video ID from:
 * - https://www.youtube.com/watch?v=VIDEO_ID
 * - https://m.youtube.com/watch?v=VIDEO_ID
 * - https://youtu.be/VIDEO_ID
 * - https://www.youtube.com/shorts/VIDEO_ID
 * - https://www.youtube.com/embed/VIDEO_ID
 * - https://www.youtube-nocookie.com/embed/VIDEO_ID
 * - Bare 11-character video ID
 *
 * Rejects all non-YouTube domains, relative paths, and unsafe schemes (javascript:, data:, etc.).
 */
export function parseYouTubeVideoId(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Bare 11-character YouTube ID
  if (YOUTUBE_VIDEO_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  // Reject any explicit non-http(s) scheme early (e.g. javascript:, data:, vbscript:, file:)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }

  // Allow protocol-less YouTube URLs like "youtu.be/abc12345678" or "youtube.com/watch?v=..."
  const candidateUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  const pathSegments = parsed.pathname.split('/').filter(Boolean);

  let rawId: string | null = null;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    rawId = pathSegments[0] ?? null;
  } else {
    const first = (pathSegments[0] ?? '').toLowerCase();
    if (first === 'watch') {
      rawId = parsed.searchParams.get('v');
    } else if (first === 'shorts' || first === 'embed' || first === 'live' || first === 'v') {
      rawId = pathSegments[1] ?? null;
    } else if (parsed.searchParams.has('v')) {
      rawId = parsed.searchParams.get('v');
    }
  }

  if (!rawId) return null;
  const cleanId = rawId.trim();
  return YOUTUBE_VIDEO_ID_REGEX.test(cleanId) ? cleanId : null;
}

/**
 * Returns a canonical https://www.youtube.com/watch?v=VIDEO_ID URL, or null if invalid.
 */
export function normalizeYouTubeUrl(input: string | null | undefined): string | null {
  const id = parseYouTubeVideoId(input);
  if (!id) return null;
  return `https://www.youtube.com/watch?v=${id}`;
}

/**
 * Returns the privacy-enhanced youtube-nocookie.com embed URL for a verified video ID.
 */
export function getYouTubeEmbedUrl(videoId: string): string {
  const id = parseYouTubeVideoId(videoId);
  if (!id) return '';
  return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1`;
}

/**
 * Returns the standard YouTube hqdefault.jpg thumbnail URL for a verified video ID.
 */
export function getYouTubeThumbnailUrl(videoId: string): string {
  const id = parseYouTubeVideoId(videoId);
  if (!id) return '';
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

/**
 * Sanitizes and deduplicates an array of raw YouTube URLs into canonical URLs.
 */
export function extractValidYouTubeUrls(
  urls: readonly unknown[] | null | undefined,
  maxCount?: number | null
): string[] {
  if (!Array.isArray(urls) || urls.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of urls) {
    if (typeof raw !== 'string') continue;
    const normalized = normalizeYouTubeUrl(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (typeof maxCount === 'number' && maxCount >= 0 && out.length >= maxCount) {
      break;
    }
  }

  return out;
}
