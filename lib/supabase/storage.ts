import {
  compressImageWithPreset,
  type ImageCompressionPreset,
} from '@/lib/media/image-compressor';
import { supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

export const MEDIA_BUCKET = 'media';
export const MAX_MEDIA_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB max
export const ALLOWED_MEDIA_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AllowedMediaMimeType = (typeof ALLOWED_MEDIA_MIME_TYPES)[number];

export interface MediaUploadResult {
  path: string;
  publicUrl: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Validates that a file is within the 5MB size limit and matches allowed MIME types
 * (`image/jpeg`, `image/png`, `image/webp`).
 */
export function validateMediaFile(file: File): void {
  if (!file) {
    throw new Error('No file provided for upload.');
  }

  if (
    !ALLOWED_MEDIA_MIME_TYPES.includes(file.type as AllowedMediaMimeType)
  ) {
    throw new Error(
      `Unsupported file format "${
        file.type || 'unknown'
      }". Only JPEG (image/jpeg), PNG (image/png), and WebP (image/webp) images are accepted.`
    );
  }

  if (file.size > MAX_MEDIA_FILE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    throw new Error(
      `File size (${sizeMb} MB) exceeds the 5 MB maximum upload limit.`
    );
  }
}

function buildStorageObjectPath(
  folder:
    | 'listings'
    | 'panoramas'
    | 'profiles'
    | 'avatars'
    | 'bulletins'
    | 'payments'
    | 'banners',
  entityId: string,
  fileName: string
): string {
  const safeEntityId = (entityId || 'unassigned').replace(
    /[^a-zA-Z0-9_-]/g,
    '-'
  );
  const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${folder}/${safeEntityId}/${Date.now()}-${sanitizedFileName}`;
}

/**
 * Converts any legacy local static placeholder image path into a valid remote
 * Supabase Storage public URL (or clean remote URL) so `listings` and `profiles`
 * exclusively use remote media URLs.
 */
export function resolveRemoteMediaUrl(rawUrl?: string | null): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';

  // Already a remote URL or data/blob URI
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }

  // v40-P2 (C11-01): assets shipped in /public (sample panoramas, icons) are
  // served by Next.js itself — never rewrite them into Storage URLs (404).
  if (/^\/(samples|icons|map-styles|wasm)\//.test(trimmed)) {
    return trimmed;
  }

  // Convert relative bucket paths or local static placeholder paths to remote Supabase Storage URLs
  const cleanObjectPath = trimmed
    .replace(/^\/+/, '')
    .replace(/^public\//, '')
    .replace(/^media\//, '');

  if (!cleanObjectPath) return '';

  const { data } = supabase.storage
    .from(MEDIA_BUCKET)
    .getPublicUrl(cleanObjectPath);

  return data?.publicUrl || '';
}

/**
 * Custom Next.js `<Image>` loader that routes Supabase Storage public URLs directly
 * through the Service Worker `CacheFirst` interceptor (`supabase-media-cache-v1`),
 * while preserving standard Next.js `/_next/image` optimization for external hosts.
 */
export function supabaseMediaImageLoader({
  src,
  width,
  quality,
}: {
  src: string;
  width: number;
  quality?: number;
}): string {
  const resolved = resolveRemoteMediaUrl(src);
  if (!resolved) return '';
  if (resolved.startsWith('data:') || resolved.startsWith('blob:')) {
    return resolved;
  }
  if (/\.supabase\.(co|in)\/storage\/v1\/object\/public\//i.test(resolved)) {
    return resolved;
  }
  const q = quality || 75;
  return `/_next/image?url=${encodeURIComponent(resolved)}&w=${width}&q=${q}`;
}

export interface UploadImageOptions {
  folder?:
    | 'listings'
    | 'profiles'
    | 'avatars'
    | 'panoramas'
    | 'bulletins'
    | 'payments'
    | 'banners';
  entityId?: string;
  listingId?: string;
  profileId?: string;
  persistToTable?: 'listings' | 'profiles';
  compressionPreset?: ImageCompressionPreset;
}

/**
 * Universal Supabase Storage upload utility (`uploadImage`).
 * Compresses raster images client-side to bounded WebP (`<=350KB` gallery /
 * `<=1500KB` 360° / `<=150KB` avatar), validates size & MIME, uploads to
 * Supabase `media` bucket, and optionally binds cover/avatar columns.
 */
export async function uploadImage(
  file: File,
  options: UploadImageOptions = {}
): Promise<MediaUploadResult> {
  const folder =
    options.folder ||
    (options.persistToTable === 'profiles' || options.profileId
      ? 'profiles'
      : 'listings');

  const preset: ImageCompressionPreset =
    options.compressionPreset ||
    (folder === 'panoramas'
      ? 'panorama360'
      : folder === 'profiles' || folder === 'avatars'
        ? 'avatar'
        : folder === 'payments'
          ? 'pod'
          : 'gallery');

  let uploadFile = file;
  if (typeof window !== 'undefined' && file.type.startsWith('image/') && file.type !== 'image/svg+xml') {
    const compressed = await compressImageWithPreset(file, preset);
    uploadFile = compressed.file;
  }

  validateMediaFile(uploadFile);

  const targetId =
    options.entityId || options.listingId || options.profileId || 'draft';

  const objectPath = buildStorageObjectPath(folder, targetId, uploadFile.name);
  const { data, error } = await supabase.storage
    .from(MEDIA_BUCKET)
    .upload(objectPath, uploadFile, {
      contentType: uploadFile.type,
      upsert: false,
    });

  if (error) {
    throw new Error(error.message);
  }

  const uploadedPath = data?.path || objectPath;
  const { data: publicUrlData } = supabase.storage
    .from(MEDIA_BUCKET)
    .getPublicUrl(uploadedPath);

  const publicUrl = publicUrlData.publicUrl;

  if (
    (options.persistToTable === 'profiles' || options.profileId) &&
    targetId !== 'draft'
  ) {
    const cleanProfileId = (options.profileId || targetId).replace(
      /^avatar-/,
      ''
    );
    await guardWrite(supabase
      .from('profiles')
      .update({
        avatar_url: publicUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', cleanProfileId).select(), 'Profiles');
  } else if (
    options.persistToTable === 'listings' &&
    targetId &&
    targetId !== 'draft'
  ) {
    await guardWrite(supabase
      .from('listings')
      .update({
        cover_image: publicUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetId).select(), 'Listings');
  }

  return {
    path: uploadedPath,
    publicUrl,
    mimeType: uploadFile.type,
    sizeBytes: uploadFile.size,
  };
}

/**
 * Uploads a standard listing image (`cover` or `gallery`) to the Supabase `media` bucket
 * after validating MIME type and the 5MB size limit.
 */
export async function uploadListingImage(
  file: File,
  listingId = 'draft'
): Promise<MediaUploadResult> {
  const isAvatarUpload = listingId.startsWith('avatar-');
  return uploadImage(file, {
    folder: isAvatarUpload ? 'profiles' : 'listings',
    entityId: listingId,
    profileId: isAvatarUpload ? listingId.replace(/^avatar-/, '') : undefined,
    persistToTable: isAvatarUpload ? 'profiles' : undefined,
  });
}

/**
 * Uploads a 360° equirectangular panorama image to the Supabase `media` bucket
 * after validating MIME type and the 5MB size limit.
 */
export async function uploadPanorama(
  file: File,
  listingId = 'draft'
): Promise<MediaUploadResult> {
  return uploadImage(file, {
    folder: 'panoramas',
    entityId: listingId,
    listingId,
  });
}

// =============================================================================
// Private Proof of Delivery (POD) Storage Helpers (Phase 60-A)
// =============================================================================

export const DELIVERY_PODS_BUCKET = 'delivery-pods';
export const POD_SIGNED_URL_TTL_SECONDS = 300; // 5 minutes

export interface DeliveryPodUploadResult {
  path: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Uploads a Proof of Delivery (POD) image to the private `delivery-pods` bucket.
 * Strictly returns the private object storage path ONLY (never a public URL).
 */
export async function uploadDeliveryPod(
  orderId: string,
  file: File
): Promise<DeliveryPodUploadResult> {
  let uploadFile = file;
  if (typeof window !== 'undefined' && file.type.startsWith('image/')) {
    const compressed = await compressImageWithPreset(file, 'pod');
    uploadFile = compressed.file;
  }
  validateMediaFile(uploadFile);

  const safeOrderId = (orderId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-');
  if (!safeOrderId) {
    throw new Error('A valid orderId is required to upload a POD photo.');
  }

  const sanitizedFileName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const objectPath = `orders/${safeOrderId}/${Date.now()}-${sanitizedFileName}`;

  const { data, error } = await supabase.storage
    .from(DELIVERY_PODS_BUCKET)
    .upload(objectPath, uploadFile, {
      contentType: uploadFile.type,
      upsert: false,
    });

  if (error) {
    throw new Error(error.message);
  }

  return {
    path: data?.path || objectPath,
    mimeType: uploadFile.type,
    sizeBytes: uploadFile.size,
  };
}

/**
 * Generates a short-lived (5-minute) signed URL for an authorized viewer
 * to inspect a private Proof of Delivery image stored in `delivery-pods`.
 */
export async function getSignedPodUrl(
  storagePath: string,
  expiresInSeconds: number = POD_SIGNED_URL_TTL_SECONDS
): Promise<string> {
  const cleanPath = (storagePath || '').trim().replace(/^\/+/, '');
  if (!cleanPath) {
    throw new Error('A valid POD storage path is required.');
  }

  const ttl = Math.min(Math.max(30, Math.floor(expiresInSeconds)), 300);

  const { data, error } = await supabase.storage
    .from(DELIVERY_PODS_BUCKET)
    .createSignedUrl(cleanPath, ttl);

  if (error || !data?.signedUrl) {
    throw new Error(
      error?.message || 'Failed to generate a temporary signed URL for POD.'
    );
  }

  return data.signedUrl;
}


export type BindableMediaEntityType =
  | 'avatar'
  | 'listing_cover'
  | 'listing_gallery'
  | 'product_image'
  | 'menu_item_image'
  | 'resource_photo'
  | 'vehicle_photo'
  | 'bulletin_media'
  | 'print_document'
  | 'delivery_pod'
  | 'payment_utr_proof'
  | 'civic_report_proof'
  | 'kyc_document'
  | 'banner_image';

/** Fixed media_assets entity id for platform brand logos (`app_identity` has no uuid row). */
export const APP_IDENTITY_MEDIA_ENTITY_ID = '00000000-0000-4000-8000-00000000a1d0';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MediaRetentionClass =
  | 'permanent_bound'
  | 'ephemeral_ttl'
  | 'temp_draft';

/**
 * Binds uploaded storage paths to an entity via the `bind_media_assets` RPC,
 * automatically marking any replaced assets for zero-orphan cleanup.
 */
export async function bindEntityMedia(
  paths: string[],
  entityType: BindableMediaEntityType,
  entityId: string,
  retentionClass: MediaRetentionClass = 'permanent_bound',
  ttlHours?: number
): Promise<void> {
  const cleanPaths = paths.map((p) => p.trim()).filter(Boolean);
  if (!entityId || !UUID_PATTERN.test(entityId)) return;
  try {
    const { error } = await supabase.rpc('bind_media_assets', {
      p_storage_paths: cleanPaths,
      p_entity_type: entityType,
      p_entity_id: entityId,
      p_retention_class: retentionClass,
      p_ttl_hours: ttlHours ?? null,
    });
    if (error) {
      console.warn(`bindEntityMedia(${entityType}) failed:`, error.message);
    }
  } catch (err) {
    // Non-blocking: the entity row is already saved; log so a missed bind is visible.
    console.warn(`bindEntityMedia(${entityType}) failed:`, err);
  }
}

/**
 * v38b (MEDIA-X2): call after a single-image entity row is saved so the upload is
 * promoted from `pending_attach` (purged by `/api/system/purge-media`) to
 * `permanent_bound`, and any image it replaced is marked for deletion.
 * - `uploadedPath` set: binds the new upload.
 * - `cleared` true (image removed, no new upload): marks the old bound image for deletion.
 * - otherwise (image unchanged): no-op, so the existing bound image is kept.
 */
export async function bindSavedEntityImage(
  entityType: BindableMediaEntityType,
  entityId: string | null | undefined,
  uploadedPath: string | null | undefined,
  cleared = false
): Promise<void> {
  if (!entityId) return;
  if (uploadedPath) {
    await bindEntityMedia([uploadedPath], entityType, entityId);
  } else if (cleared) {
    await bindEntityMedia([], entityType, entityId);
  }
}

/**
 * Derives the `media` bucket storage path from a public Supabase Storage URL
 * (`…/storage/v1/object/public/media/<path>`). Returns null for other URLs.
 */
export function mediaStoragePathFromPublicUrl(
  url: string | null | undefined
): string | null {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${MEDIA_BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx < 0) return null;
  const path = url.slice(idx + marker.length).split('?')[0];
  try {
    return decodeURIComponent(path) || null;
  } catch {
    return path || null;
  }
}
