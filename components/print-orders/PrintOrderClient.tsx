'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  FileUp,
  Image as ImageIcon,
  Info,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Minus,
  Package,
  Phone,
  Plus,
  Printer,
  QrCode,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Trash2,
  Truck,
  Upload,
  Wallet,
} from 'lucide-react';
import { CrossHubBanner } from '@/components/hub/CrossHubBanner';
import { PageSubNavPill } from '@/components/navigation/PageSubNavPill';
import {
  InlineDocumentPreview,
  inspectPdfFileClient,
} from '@/components/print/InlineDocumentPreview';
import { PrintPndDeliveryPicker } from '@/components/print/PrintPndDeliveryPicker';
import { UniversalPaymentModal } from '@/components/payments/UniversalPaymentModal';
import { CheckoutPolicyAcceptance } from '@/components/commerce/CheckoutPolicyAcceptance';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { generateQrCodeDataUrl } from '@/lib/payments/qr-code';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import { convertImagesToPdfFile } from '@/lib/print-orders/client-photo-to-pdf';
import {
  bakeImagesTurnToPdf,
  bakePdfTurnToPdf,
} from '@/lib/print-orders/pdf-baker';
import {
  calculatePrintQuote,
  formatSelectedPageNumbers,
  resolveSelectedPageNumbers,
} from '@/lib/print-orders/quote-engine';
import type {
  ListingPrintProfile,
  PagesPerSheetOption,
  PrintCapabilities,
  PrintColorMode,
  PrintFileOptions,
  PrintHandoverMode,
  PrintImageFitMode,
  PrintJobMode,
  PrintLayoutMode,
  PrintOrder,
  PrintOrderFile,
  PrintPageCropRect,
  PrintPaperSize,
  PrintPaymentRail,
  PrintPndDeliveryPreview,
  PrintQuoteSnapshot,
  PrintTurnType,
  PrintTurnaroundBadge,
} from '@/lib/print-orders/types';
import { useAuth } from '@/lib/store';
import { supabase } from '@/lib/supabase/client';

export interface PrintShopListingSummary {
  id: string;
  title: string;
  locality: string;
  address: string | null;
  hub_id: string | null;
  phone: string | null;
  whatsapp: string | null;
  lat: number | null;
  lng: number | null;
}

export interface PrintOrderClientProps {
  listing: PrintShopListingSummary;
  profile: ListingPrintProfile | null;
  hasActiveEntitlement: boolean;
  isPrintModuleEnabled: boolean;
  hubPauseMessage: string | null;
  /** Compact embedded mode inside Explore drawer, Fullscreen HUD, or UniversalActionModal. */
  embedded?: boolean;
}

interface LocalFileConfig {
  color_mode: PrintColorMode;
  duplex: boolean;
  paper_size: PrintPaperSize;
  page_range: string;
  pages_per_sheet: PagesPerSheetOption;
  layout_mode: PrintLayoutMode;
  fit_mode: PrintImageFitMode;
  copies: number;
  binding: boolean;
  lamination: boolean;
  staple: boolean;
  file_note: string;
}

interface LocalUploadPreview {
  localUrl: string | null;
  signedUrl: string | null;
  originalFileName: string;
  mimeType: string;
  fileSizeBytes: number;
  detectedPages: number;
  turnType?: PrintTurnType;
  isFromPhotos: boolean;
  sourcePhotoUrls: string[];
  sourcePhotoFiles: File[];
  sourcePhotoRotations: number[];
  pageRotations?: Record<number, number>;
  pageCrops?: Record<number, PrintPageCropRect>;
}

interface StagedLocalFilePreview {
  tempId: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  isImage: boolean;
  objectUrl: string;
  detectedPages: number | null;
}

async function estimateClientPdfPageCount(file: File): Promise<number> {
  try {
    const buffer = await file.arrayBuffer();
    const text = new TextDecoder('latin1').decode(buffer);
    const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
    if (matches && matches.length > 0) {
      return matches.length;
    }
  } catch {
    // Fall back to 1 page if client-side inspection fails
  }
  return 1;
}

interface ShopDirectUpiDetails {
  upiId: string;
  payeeName: string;
  amountInr: number;
  orderCode: string;
  upiUri: string;
  verified: boolean;
}

interface SubmittedInstantConfirmation {
  order: PrintOrder;
  collectionOtp: string;
  paymentRail: PrintPaymentRail;
  shopUpi: ShopDirectUpiDetails | null;
  escrowPaid?: boolean;
}

const CUSTOM_DIGITAL_SERVICES = [
  {
    value: 'graphic_banner_design',
    label: 'Graphic & Banner Design',
    description: 'Posters, flex banners, invitations, cards & layouts',
  },
  {
    value: 'online_form_exam_assistance',
    label: 'Online Form & Exam Assistance',
    description: 'Scholarship, exam, government & admission portal filing',
  },
  {
    value: 'typing_formatting',
    label: 'Typing & Formatting',
    description: 'Project reports, thesis formatting, resumes & letters',
  },
  {
    value: 'file_conversion_dtp',
    label: 'File Conversion & DTP',
    description: 'PDF editing, desktop publishing & multi-language DTP',
  },
  {
    value: 'scanning_document_prep',
    label: 'Scanning & Document Prep',
    description: 'High-DPI scans, PDF merging & size-optimized uploads',
  },
];

const TURNAROUND_META: Record<
  PrintTurnaroundBadge,
  { label: string; cls: string }
> = {
  express_30m: {
    label: 'Express ~30m',
    cls: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  same_day: {
    label: 'Same-Day',
    cls: 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300',
  },
  next_day: {
    label: 'Next-Day',
    cls: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
};

const CAPABILITY_LABELS: Array<{
  key: keyof PrintCapabilities;
  label: string;
}> = [
  { key: 'bw_a4', label: 'B&W A4 Print' },
  { key: 'color_a4', label: 'Color A4 Print' },
  { key: 'duplex', label: 'Double-Sided (Duplex)' },
  { key: 'a3_large', label: 'A3 Large Format' },
  { key: 'spiral_binding', label: 'Spiral Binding' },
  { key: 'lamination', label: 'Lamination' },
  { key: 'custom_digital_jobs', label: 'Custom Digital & Design' },
  { key: 'sealed_envelope', label: 'Sealed Privacy Envelope' },
];

function formatInr(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return `₹${num.toLocaleString('en-IN', {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatResumeTime(iso: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

function isCapabilitySupported(
  profile: ListingPrintProfile | null,
  key: keyof PrintCapabilities
): boolean {
  if (!profile) return false;
  if (!profile.capabilities[key]) return false;
  if (profile.verified_capabilities[key] === false) return false;
  return true;
}

function createDefaultFileConfig(): LocalFileConfig {
  return {
    color_mode: 'bw',
    duplex: false,
    paper_size: 'A4',
    page_range: 'all',
    pages_per_sheet: 1,
    layout_mode: 'standard',
    fit_mode: 'fit',
    copies: 1,
    binding: false,
    lamination: false,
    staple: false,
    file_note: '',
  };
}

export function PrintOrderClient({
  listing,
  profile,
  hasActiveEntitlement,
  isPrintModuleEnabled,
  hubPauseMessage,
  embedded = false,
}: PrintOrderClientProps) {
  const { user: authUser, session: activeSession } = useAuth();
  const { paymentConfig } = useAppConfig();
  const { setActionDirty } = useUniversalAction();
  const isAuthenticated = Boolean(authUser?.id || activeSession?.user?.id);

  // Determine mode availability
  const canCustomDigital = isCapabilitySupported(profile, 'custom_digital_jobs');
  const canColor = isCapabilitySupported(profile, 'color_a4');
  const canDuplex = isCapabilitySupported(profile, 'duplex');
  const canA3 = isCapabilitySupported(profile, 'a3_large');
  const canSpiralBinding = isCapabilitySupported(profile, 'spiral_binding');
  const canLamination = isCapabilitySupported(profile, 'lamination');
  const canSealedEnvelope = isCapabilitySupported(profile, 'sealed_envelope');

  const [nowMs, setNowMs] = useState<number>(0);
  const busyUntilIso = profile?.busy_until ?? null;
  const isBusyPaused = Boolean(
    nowMs > 0 &&
      busyUntilIso &&
      Number.isFinite(new Date(busyUntilIso).getTime()) &&
      new Date(busyUntilIso).getTime() > nowMs
  );

  const isOfficialPrintSwift = Boolean(
    profile?.is_official_printswift || profile?.is_first_party_printswift
  );
  const supportsPickNDropDelivery = profile?.supports_pick_n_drop !== false;

  const isPreLaunchPreview = Boolean(
    profile && isOfficialPrintSwift && !profile.is_accepting_orders
  );
  const isTemporarilyPaused = Boolean(
    profile && !isPreLaunchPreview && (!profile.is_accepting_orders || isBusyPaused)
  );
  const isOrderable = Boolean(
    isPrintModuleEnabled &&
      (hasActiveEntitlement || isOfficialPrintSwift) &&
      profile &&
      !isPreLaunchPreview &&
      !isTemporarilyPaused
  );

  // Mode tab state (honors ?mode=custom_digital deep link post-hydration)
  const [jobMode, setJobMode] = useState<PrintJobMode>('instant_print');

  useEffect(() => {
    queueMicrotask(() => {
      setNowMs(Date.now());
      if (typeof window !== 'undefined' && canCustomDigital) {
        const modeParam = new URLSearchParams(window.location.search)
          .get('mode')
          ?.trim()
          .toLowerCase();
        if (modeParam === 'custom_digital') {
          setJobMode('custom_digital');
        }
      }
    });
  }, [canCustomDigital]);

  // Tab A (Instant Print) state
  const [instantOrderId, setInstantOrderId] = useState<string | null>(null);
  const [instantFiles, setInstantFiles] = useState<PrintOrderFile[]>([]);
  const [fileConfigs, setFileConfigs] = useState<Record<string, LocalFileConfig>>(
    {}
  );
  const [instantInstructions, setInstantInstructions] = useState<string>('');
  const [handoverMode, setHandoverMode] =
    useState<PrintHandoverMode>('walk_in_pickup');
  const [sealedEnvelope, setSealedEnvelope] = useState<boolean>(false);
  const [pndDeliveryPreview, setPndDeliveryPreview] =
    useState<PrintPndDeliveryPreview | null>(null);
  const [updatingPhotoBatchIds, setUpdatingPhotoBatchIds] = useState<
    Record<string, boolean>
  >({});
  const checkoutAsideRef = useRef<HTMLElement | null>(null);

  // Upload state & immediate client-side / post-upload previews
  const [isStitchingPhotos, setIsStitchingPhotos] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState<string | null>(
    null
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [stagedInstantPreviews, setStagedInstantPreviews] = useState<
    StagedLocalFilePreview[]
  >([]);
  const [filePreviewMap, setFilePreviewMap] = useState<
    Record<string, LocalUploadPreview>
  >({});
  const [expandedPreviewIds, setExpandedPreviewIds] = useState<
    Record<string, boolean>
  >({});
  const [touchedRangeIds, setTouchedRangeIds] = useState<
    Record<string, boolean>
  >({});
  const [appliedAllFileId, setAppliedAllFileId] = useState<string | null>(null);

  // Quote & payment state
  const [isQuoting, setIsQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteSnapshot, setQuoteSnapshot] = useState<PrintQuoteSnapshot | null>(
    null
  );
  const [allowedRails, setAllowedRails] = useState<PrintPaymentRail[]>([]);
  const [forcedEscrow, setForcedEscrow] = useState<boolean>(false);
  const [forcedEscrowReason, setForcedEscrowReason] = useState<string | null>(
    null
  );
  const [selectedRail, setSelectedRail] =
    useState<PrintPaymentRail>('platform_escrow');
  const [listingRefundPolicy, setListingRefundPolicy] = useState<string | null>(
    null
  );
  const [policyAccepted, setPolicyAccepted] = useState(false);

  useEffect(() => {
    let active = true;
    void supabase
      .from('listings')
      .select('payment_refund_policy')
      .eq('id', listing.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!active || !data) return;
        const val = (data as { payment_refund_policy?: string | null })
          .payment_refund_policy;
        if (typeof val === 'string') setListingRefundPolicy(val);
      });
    return () => {
      active = false;
    };
  }, [listing.id]);

  // Submission & modal state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [instantConfirmation, setInstantConfirmation] =
    useState<SubmittedInstantConfirmation | null>(null);
  const [pendingEscrowOrder, setPendingEscrowOrder] = useState<{
    order: PrintOrder;
    collectionOtp: string;
  } | null>(null);
  const [activePaymentIntent, setActivePaymentIntent] =
    useState<PaymentIntentRecord | null>(null);
  const [escrowUpiOverride, setEscrowUpiOverride] = useState<{
    upiId?: string;
    payeeName?: string;
  }>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Tab B (Custom Digital) state
  const [customServiceSlug, setCustomServiceSlug] = useState<string>(
    CUSTOM_DIGITAL_SERVICES[0].value
  );
  const [customInstructions, setCustomInstructions] = useState<string>('');
  const [customOrderId, setCustomOrderId] = useState<string | null>(null);
  const [customFiles, setCustomFiles] = useState<PrintOrderFile[]>([]);
  const [stagedCustomPreviews, setStagedCustomPreviews] = useState<
    StagedLocalFilePreview[]
  >([]);
  const [customFilePreviewMap, setCustomFilePreviewMap] = useState<
    Record<string, LocalUploadPreview>
  >({});
  const [expandedCustomPreviewIds, setExpandedCustomPreviewIds] = useState<
    Record<string, boolean>
  >({});
  const [isUploadingCustom, setIsUploadingCustom] = useState(false);
  const [customUploadError, setCustomUploadError] = useState<string | null>(null);
  const [isSubmittingCustom, setIsSubmittingCustom] = useState(false);
  const [customSubmitError, setCustomSubmitError] = useState<string | null>(null);
  const [customConfirmation, setCustomConfirmation] = useState<PrintOrder | null>(
    null
  );

  const isPrintDirty =
    (!instantConfirmation &&
      (instantFiles.length > 0 ||
        stagedInstantPreviews.length > 0 ||
        instantInstructions.trim().length > 0 ||
        sealedEnvelope ||
        Boolean(pendingEscrowOrder))) ||
    (!customConfirmation &&
      (customFiles.length > 0 ||
        stagedCustomPreviews.length > 0 ||
        customInstructions.trim().length > 0));

  useEffect(() => {
    setActionDirty(isPrintDirty);
    return () => setActionDirty(false);
  }, [isPrintDirty, setActionDirty]);

  // In-place auth sync: clear guest auth prompts on sign-in (preserving locally staged files & quote),
  // and clear user-private server drafts/confirmations on sign-out without page reload.
  const prevPrintAuthRef = useRef<boolean>(isAuthenticated);
  useEffect(() => {
    const wasAuthenticated = prevPrintAuthRef.current;
    prevPrintAuthRef.current = isAuthenticated;

    if (isAuthenticated && !wasAuthenticated) {
      setUploadError((prev) => (prev && /sign in/i.test(prev) ? null : prev));
      setSubmitError((prev) => (prev && /sign in/i.test(prev) ? null : prev));
      setCustomUploadError((prev) => (prev && /sign in/i.test(prev) ? null : prev));
      setCustomSubmitError((prev) => (prev && /sign in/i.test(prev) ? null : prev));
    } else if (!isAuthenticated && wasAuthenticated) {
      setInstantConfirmation(null);
      setCustomConfirmation(null);
      setPendingEscrowOrder(null);
      setActivePaymentIntent(null);
      setInstantOrderId(null);
      setCustomOrderId(null);
      setInstantFiles((prev) => prev.filter((f) => !f.storage_object_key));
      setCustomFiles((prev) => prev.filter((f) => !f.storage_object_key));
    }
  }, [isAuthenticated]);

  const openInPlaceAuthModal = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('printswift:open-auth-modal'));
    }
  }, []);

  // File input refs, staged local blobs, & object URL registry for leak-free revocation
  const unifiedFileInputRef = useRef<HTMLInputElement | null>(null);
  const appendPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const appendPhotoTargetIdRef = useRef<string | null>(null);
  const customFileInputRef = useRef<HTMLInputElement | null>(null);
  const stagedInstantBlobsRef = useRef<Record<string, File>>({});
  const stagedCustomBlobsRef = useRef<Record<string, File>>({});
  const createdObjectUrlsRef = useRef<Set<string>>(new Set());

  const createTrackedObjectUrl = useCallback((blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    createdObjectUrlsRef.current.add(url);
    return url;
  }, []);

  const revokeTrackedObjectUrls = useCallback((urls: Array<string | null | undefined>) => {
    for (const url of urls) {
      if (!url || !url.startsWith('blob:')) continue;
      if (createdObjectUrlsRef.current.has(url)) {
        URL.revokeObjectURL(url);
        createdObjectUrlsRef.current.delete(url);
      }
    }
  }, []);

  useEffect(() => {
    const registry = createdObjectUrlsRef.current;
    return () => {
      registry.forEach((url) => URL.revokeObjectURL(url));
      registry.clear();
    };
  }, []);

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }, []);

  const discardDraftPrintOrder = useCallback(
    async (draftOrderId: string | null, token: string | null) => {
      if (!draftOrderId || !token) return;
      try {
        await fetch('/api/print-orders/upload', {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ orderId: draftOrderId }),
        });
      } catch {
        // Non-blocking cleanup best effort
      }
    },
    []
  );

  const copyText = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  }, []);

  // Stage files locally for Instant Print (supports multiple PDFs + multi-photo auto-stitching; ZERO upload until submit)
  const handleInstantFilesSelected = useCallback(
    async (fileList: FileList | File[] | null) => {
      if (!fileList || fileList.length === 0) return;
      setUploadError(null);
      setSubmitError(null);

      const rawFiles = Array.from(fileList);
      const imageFiles: File[] = [];
      const pdfFiles: File[] = [];
      const unsupportedNames: string[] = [];

      for (const file of rawFiles) {
        const mime = (file.type || '').toLowerCase();
        const lowerName = file.name.toLowerCase();
        if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
          pdfFiles.push(file);
        } else if (
          mime === 'image/jpeg' ||
          mime === 'image/png' ||
          mime === 'image/webp' ||
          mime === 'image/heic' ||
          mime === 'image/heif' ||
          (mime.startsWith('image/') && mime !== 'image/svg+xml') ||
          /\.(jpe?g|png|webp|heic|heif)$/i.test(lowerName)
        ) {
          imageFiles.push(file);
        } else {
          unsupportedNames.push(file.name);
        }
      }

      if (unsupportedNames.length > 0 && pdfFiles.length === 0 && imageFiles.length === 0) {
        setUploadError(
          `Unsupported file format (${unsupportedNames[0]}). Please choose PDF documents or JPEG/PNG/WebP photos.`
        );
        return;
      }

      const maxMb = Math.min(25, Math.max(1, Number(profile?.max_file_size_mb || 25)));
      const maxBytes = maxMb * 1024 * 1024;
      const oversized = [...pdfFiles, ...imageFiles].find((f) => f.size > maxBytes);
      if (oversized) {
        setUploadError(
          `"${oversized.name}" exceeds this shop's ${maxMb} MB file limit.`
        );
        return;
      }

      // Inspect PDFs client-side via pdfjs-dist first (catches password encryption & exact page count)
      const immediateStaged: StagedLocalFilePreview[] = [];
      const pdfLocalPreviews = new Map<File, { objectUrl: string; detectedPages: number }>();
      const validPdfFiles: File[] = [];
      const photoLocalUrls: string[] = [];

      for (const pdf of pdfFiles) {
        const inspected = await inspectPdfFileClient(pdf);
        if (inspected.isEncrypted) {
          setUploadError(
            inspected.error ||
              `"${pdf.name}" is password-protected. Please unlock it and re-upload.`
          );
          continue;
        }
        const detectedPages =
          inspected.pageCount ?? (await estimateClientPdfPageCount(pdf));
        const objectUrl = createTrackedObjectUrl(pdf);
        validPdfFiles.push(pdf);
        pdfLocalPreviews.set(pdf, { objectUrl, detectedPages });
        immediateStaged.push({
          tempId: `staged-pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: pdf.name,
          fileSizeBytes: pdf.size,
          mimeType: pdf.type || 'application/pdf',
          isImage: false,
          objectUrl,
          detectedPages,
        });
      }

      if (validPdfFiles.length === 0 && imageFiles.length === 0) {
        return;
      }

      for (const img of imageFiles) {
        const objectUrl = createTrackedObjectUrl(img);
        photoLocalUrls.push(objectUrl);
        immediateStaged.push({
          tempId: `staged-img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: img.name,
          fileSizeBytes: img.size,
          mimeType: img.type || 'image/jpeg',
          isImage: true,
          objectUrl,
          detectedPages: 1,
        });
      }

      if (immediateStaged.length > 0) {
        setStagedInstantPreviews(immediateStaged);
      }

      const preparedItems: Array<{
        file: File;
        localUrl: string;
        originalFileName: string;
        detectedPages: number;
        turnType: PrintTurnType;
        isFromPhotos: boolean;
        sourcePhotoUrls: string[];
        sourcePhotoFiles: File[];
        sourcePhotoRotations: number[];
      }> = validPdfFiles.map((pdf) => {
        const meta = pdfLocalPreviews.get(pdf);
        return {
          file: pdf,
          localUrl: meta?.objectUrl || createTrackedObjectUrl(pdf),
          originalFileName: pdf.name,
          detectedPages: meta?.detectedPages ?? 1,
          turnType: 'pdf',
          isFromPhotos: false,
          sourcePhotoUrls: [],
          sourcePhotoFiles: [],
          sourcePhotoRotations: [],
        };
      });

      try {
        if (imageFiles.length === 1) {
          // Single Image turn — instant clean preview without photo-batch chrome; baked via pdf-lib on submit
          const singleImg = imageFiles[0];
          const singleUrl = photoLocalUrls[0] || createTrackedObjectUrl(singleImg);
          preparedItems.push({
            file: singleImg,
            localUrl: singleUrl,
            originalFileName: singleImg.name,
            detectedPages: 1,
            turnType: 'single_image',
            isFromPhotos: true,
            sourcePhotoUrls: [singleUrl],
            sourcePhotoFiles: [singleImg],
            sourcePhotoRotations: [0],
          });
        } else if (imageFiles.length >= 2) {
          // Multi-Photo Batch turn — instant preview of all photos; baked into print-ready PDF via pdf-lib on submit
          const initialRotations = imageFiles.map(() => 0);
          const totalSizeBytes = imageFiles.reduce((sum, f) => sum + f.size, 0);
          const placeholderFile = new File([imageFiles[0]], `photos-batch-${Date.now()}.pdf`, {
            type: 'application/pdf',
          });
          Object.defineProperty(placeholderFile, 'size', {
            value: totalSizeBytes,
            configurable: true,
          });
          preparedItems.push({
            file: placeholderFile,
            localUrl: photoLocalUrls[0],
            originalFileName: `${imageFiles.length} Photos (${imageFiles[0].name})`,
            detectedPages: imageFiles.length,
            turnType: 'photo_batch',
            isFromPhotos: true,
            sourcePhotoUrls: photoLocalUrls,
            sourcePhotoFiles: imageFiles,
            sourcePhotoRotations: initialRotations,
          });
        }

        if (preparedItems.length === 0) return;

        const nowIso = new Date().toISOString();
        const baseIdx = instantFiles.length;
        const newRecords: PrintOrderFile[] = [];
        const newConfigs: Record<string, LocalFileConfig> = {};
        const newPreviews: Record<string, LocalUploadPreview> = {};
        const newExpanded: Record<string, boolean> = {};

        preparedItems.forEach((item, idx) => {
          const localId = `local-print-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`;
          stagedInstantBlobsRef.current[localId] = item.file;
          const pageWord = item.detectedPages === 1 ? 'page' : 'pages';
          const totalSize =
            item.turnType === 'photo_batch'
              ? item.sourcePhotoFiles.reduce((s, f) => s + f.size, 0)
              : item.file.size;
          const record: PrintOrderFile = {
            id: localId,
            print_order_id: instantOrderId || 'pending-draft',
            storage_object_key: '',
            display_label_masked:
              item.turnType === 'single_image'
                ? `Photo ${baseIdx + idx + 1}`
                : `Document ${baseIdx + idx + 1} (${item.detectedPages} ${pageWord})`,
            mime_type:
              item.turnType === 'single_image'
                ? item.file.type || 'image/jpeg'
                : 'application/pdf',
            file_size_bytes: totalSize,
            server_verified_pages: item.detectedPages,
            print_options: {},
            purge_status: 'active',
            purged_at: null,
            created_at: nowIso,
          };
          newRecords.push(record);
          newConfigs[localId] = createDefaultFileConfig();
          newPreviews[localId] = {
            localUrl: item.localUrl,
            signedUrl: null,
            originalFileName: item.originalFileName,
            mimeType:
              item.turnType === 'single_image'
                ? item.file.type || 'image/jpeg'
                : 'application/pdf',
            fileSizeBytes: totalSize,
            detectedPages: item.detectedPages,
            turnType: item.turnType,
            isFromPhotos: item.isFromPhotos,
            sourcePhotoUrls: item.sourcePhotoUrls,
            sourcePhotoFiles: item.sourcePhotoFiles,
            sourcePhotoRotations: item.sourcePhotoRotations,
            pageRotations: {},
            pageCrops: {},
          };
          newExpanded[localId] = true;
        });

        setInstantFiles((prev) => [...prev, ...newRecords]);
        setFileConfigs((prev) => ({ ...prev, ...newConfigs }));
        setFilePreviewMap((prev) => ({ ...prev, ...newPreviews }));
        setExpandedPreviewIds((prev) => ({ ...prev, ...newExpanded }));
      } catch (err) {
        const hasHeic = imageFiles.some((img) =>
          /\.(heic|heif)$/i.test(img.name) || /heic|heif/i.test(img.type)
        );
        setUploadError(
          hasHeic
            ? 'This browser cannot decode HEIC/HEIF photos. Please pick JPEG/PNG (iPhone: Settings → Camera → Formats → Most Compatible) and try again.'
            : err instanceof Error
              ? err.message
              : 'Failed to prepare your document preview.'
        );
      } finally {
        setIsStitchingPhotos(false);
        setUploadProgressText(null);
        setStagedInstantPreviews([]);
      }
    },
    [createTrackedObjectUrl, instantFiles.length, instantOrderId, profile?.max_file_size_mb]
  );

  // Append extra photo(s) into an existing single_image or photo_batch turn (promotes single_image -> photo_batch)
  const handleAppendPhotosToTurn = useCallback(
    (targetFileId: string, fileList: FileList | File[] | null) => {
      if (!fileList || fileList.length === 0) return;
      const incoming = Array.from(fileList).filter((f) => {
        const mime = (f.type || '').toLowerCase();
        return (
          (mime.startsWith('image/') && mime !== 'image/svg+xml') ||
          /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)
        );
      });
      if (incoming.length === 0) return;

      const maxMb = Math.min(25, Math.max(1, Number(profile?.max_file_size_mb || 25)));
      const maxBytes = maxMb * 1024 * 1024;
      const oversized = incoming.find((f) => f.size > maxBytes);
      if (oversized) {
        setUploadError(`"${oversized.name}" exceeds this shop's ${maxMb} MB file limit.`);
        return;
      }

      const newUrls = incoming.map((img) => createTrackedObjectUrl(img));
      setFilePreviewMap((prev) => {
        const cur = prev[targetFileId];
        if (!cur || !cur.isFromPhotos) return prev;
        const mergedFiles = [...cur.sourcePhotoFiles, ...incoming];
        const mergedUrls = [...cur.sourcePhotoUrls, ...newUrls];
        const mergedRots = [
          ...cur.sourcePhotoRotations,
          ...incoming.map(() => 0),
        ];
        const nextCount = mergedFiles.length;
        const nextTotalBytes = mergedFiles.reduce((sum, f) => sum + f.size, 0);

        setInstantFiles((filesPrev) =>
          filesPrev.map((f, idx) =>
            f.id === targetFileId
              ? {
                  ...f,
                  mime_type: 'application/pdf',
                  file_size_bytes: nextTotalBytes,
                  server_verified_pages: nextCount,
                  display_label_masked: `Document ${idx + 1} (${nextCount} ${nextCount === 1 ? 'page' : 'pages'})`,
                }
              : f
          )
        );
        setFileConfigs((cfgPrev) => {
          const existingCfg = cfgPrev[targetFileId];
          if (!existingCfg) return cfgPrev;
          return {
            ...cfgPrev,
            [targetFileId]: { ...existingCfg, page_range: 'all' },
          };
        });

        return {
          ...prev,
          [targetFileId]: {
            ...cur,
            turnType: nextCount > 1 ? 'photo_batch' : 'single_image',
            mimeType: nextCount > 1 ? 'application/pdf' : cur.mimeType,
            fileSizeBytes: nextTotalBytes,
            detectedPages: nextCount,
            originalFileName:
              nextCount === 1
                ? mergedFiles[0].name
                : `${nextCount} Photos (${mergedFiles[0].name})`,
            sourcePhotoUrls: mergedUrls,
            sourcePhotoFiles: mergedFiles,
            sourcePhotoRotations: mergedRots,
          },
        };
      });
    },
    [createTrackedObjectUrl, profile?.max_file_size_mb]
  );

  // Remove a file locally from draft list and revoke its tracked preview URLs
  const handleRemoveLocalInstantFile = useCallback(
    (fileId: string) => {
      delete stagedInstantBlobsRef.current[fileId];
      setFilePreviewMap((prev) => {
        const target = prev[fileId];
        if (target) {
          revokeTrackedObjectUrls([target.localUrl, ...target.sourcePhotoUrls]);
        }
        const copy = { ...prev };
        delete copy[fileId];
        return copy;
      });
      setExpandedPreviewIds((prev) => {
        const copy = { ...prev };
        delete copy[fileId];
        return copy;
      });
      setInstantFiles((prev) => {
        const next = prev.filter((f) => f.id !== fileId);
        if (next.length === 0) {
          setInstantOrderId(null);
          setQuoteSnapshot(null);
        }
        return next;
      });
      setFileConfigs((prev) => {
        const copy = { ...prev };
        delete copy[fileId];
        return copy;
      });
    },
    [revokeTrackedObjectUrls]
  );

  // Per-page 90-degree rotation (instant zero-latency preview; baked via pdf-lib on submit)
  const handleRotatePageInFile = useCallback(
    (fileId: string, pageNum: number) => {
      setFilePreviewMap((prev) => {
        const cur = prev[fileId];
        if (!cur) return prev;
        const currentRots = cur.pageRotations || {};
        const prevDeg =
          currentRots[pageNum] ??
          (cur.isFromPhotos ? cur.sourcePhotoRotations[pageNum - 1] ?? 0 : 0);
        const nextDeg = (prevDeg + 90) % 360;
        const nextPageRotations = { ...currentRots, [pageNum]: nextDeg };
        const nextPhotoRots = cur.isFromPhotos
          ? cur.sourcePhotoRotations.map((deg, idx) =>
              idx === pageNum - 1 ? nextDeg : deg
            )
          : cur.sourcePhotoRotations;
        // Clear crop on that page when rotating 90 deg so aspect box never stretches awkwardly
        const nextCrops = { ...(cur.pageCrops || {}) };
        delete nextCrops[pageNum];
        return {
          ...prev,
          [fileId]: {
            ...cur,
            pageRotations: nextPageRotations,
            sourcePhotoRotations: nextPhotoRots,
            pageCrops: nextCrops,
          },
        };
      });
    },
    []
  );

  // Per-page crop update (instant WYSIWYG preview; baked via pdf-lib on submit)
  const handleChangePageCropInFile = useCallback(
    (fileId: string, pageNum: number, crop: PrintPageCropRect | null) => {
      setFilePreviewMap((prev) => {
        const cur = prev[fileId];
        if (!cur) return prev;
        const nextCrops = { ...(cur.pageCrops || {}) };
        if (crop) {
          nextCrops[pageNum] = crop;
        } else {
          delete nextCrops[pageNum];
        }
        return {
          ...prev,
          [fileId]: {
            ...cur,
            pageCrops: nextCrops,
          },
        };
      });
    },
    []
  );

  // Remove an individual photo from a Photo Batch turn (demotes cleanly to single_image if 1 remains)
  const handleRemovePhotoFromBatch = useCallback(
    (fileId: string, photoIdx: number) => {
      const preview = filePreviewMap[fileId];
      if (!preview || !preview.isFromPhotos) return;

      const remainingFiles = preview.sourcePhotoFiles.filter((_, i) => i !== photoIdx);
      const removedUrl = preview.sourcePhotoUrls[photoIdx];
      const remainingUrls = preview.sourcePhotoUrls.filter((_, i) => i !== photoIdx);
      const remainingRotations = preview.sourcePhotoRotations.filter(
        (_, i) => i !== photoIdx
      );

      if (remainingFiles.length === 0) {
        handleRemoveLocalInstantFile(fileId);
        return;
      }

      revokeTrackedObjectUrls([removedUrl]);
      const nextCount = remainingFiles.length;
      const nextTurnType: PrintTurnType =
        nextCount === 1 ? 'single_image' : 'photo_batch';
      const nextTotalBytes = remainingFiles.reduce((sum, f) => sum + f.size, 0);

      // Re-index 1-based pageRotations & pageCrops cleanly
      const oldRots = preview.pageRotations || {};
      const oldCrops = preview.pageCrops || {};
      const nextRotsMap: Record<number, number> = {};
      const nextCropsMap: Record<number, PrintPageCropRect> = {};
      let newPage = 1;
      for (let origIdx = 0; origIdx < preview.sourcePhotoFiles.length; origIdx += 1) {
        if (origIdx === photoIdx) continue;
        const oldPage = origIdx + 1;
        if (oldRots[oldPage] !== undefined) nextRotsMap[newPage] = oldRots[oldPage];
        if (oldCrops[oldPage]) nextCropsMap[newPage] = oldCrops[oldPage];
        newPage += 1;
      }

      if (nextTurnType === 'single_image') {
        stagedInstantBlobsRef.current[fileId] = remainingFiles[0];
      }

      setFilePreviewMap((prev) => {
        const cur = prev[fileId];
        if (!cur) return prev;
        return {
          ...prev,
          [fileId]: {
            ...cur,
            turnType: nextTurnType,
            localUrl: remainingUrls[0] || cur.localUrl,
            mimeType:
              nextTurnType === 'single_image'
                ? remainingFiles[0].type || 'image/jpeg'
                : 'application/pdf',
            fileSizeBytes: nextTotalBytes,
            detectedPages: nextCount,
            originalFileName:
              nextCount === 1
                ? remainingFiles[0].name
                : `${nextCount} Photos (${remainingFiles[0].name})`,
            sourcePhotoUrls: remainingUrls,
            sourcePhotoFiles: remainingFiles,
            sourcePhotoRotations: remainingRotations,
            pageRotations: nextRotsMap,
            pageCrops: nextCropsMap,
          },
        };
      });
      setInstantFiles((prev) =>
        prev.map((f, idx) =>
          f.id === fileId
            ? {
                ...f,
                file_size_bytes: nextTotalBytes,
                server_verified_pages: nextCount,
                display_label_masked:
                  nextTurnType === 'single_image'
                    ? `Photo ${idx + 1}`
                    : `Document ${idx + 1} (${nextCount} pages)`,
              }
            : f
        )
      );
      setFileConfigs((prev) => {
        const cur = prev[fileId];
        if (!cur) return prev;
        return {
          ...prev,
          [fileId]: {
            ...cur,
            page_range: 'all',
            ...(nextTurnType === 'single_image'
              ? { duplex: false, layout_mode: 'standard', pages_per_sheet: 1 }
              : {}),
          },
        };
      });
    },
    [filePreviewMap, handleRemoveLocalInstantFile, revokeTrackedObjectUrls]
  );

  // Sync resolved pdfjs page count accurately if PDF heuristic differed
  const handleResolvedPdfPages = useCallback(
    (fileId: string, resolvedCount: number) => {
      if (!Number.isFinite(resolvedCount) || resolvedCount < 1) return;
      const safePages = Math.floor(resolvedCount);
      setInstantFiles((prev) => {
        let changed = false;
        const next = prev.map((f, idx) => {
          if (f.id !== fileId || f.server_verified_pages === safePages) return f;
          changed = true;
          const pageWord = safePages === 1 ? 'page' : 'pages';
          return {
            ...f,
            server_verified_pages: safePages,
            display_label_masked: `Document ${idx + 1} (${safePages} ${pageWord})`,
          };
        });
        return changed ? next : prev;
      });
      setFilePreviewMap((prev) => {
        const cur = prev[fileId];
        if (!cur || cur.detectedPages === safePages) return prev;
        return {
          ...prev,
          [fileId]: { ...cur, detectedPages: safePages },
        };
      });
    },
    []
  );

  // Update a single file option
  const updateFileConfig = useCallback(
    (fileId: string, patch: Partial<LocalFileConfig>) => {
      setFileConfigs((prev) => {
        const current = prev[fileId] || createDefaultFileConfig();
        return {
          ...prev,
          [fileId]: {
            ...current,
            ...patch,
          },
        };
      });
    },
    []
  );

  // Apply one file's print settings to every uploaded document turn (respecting single_image bounds)
  const applySettingsToAllFiles = useCallback(
    (sourceFileId: string) => {
      setFileConfigs((prev) => {
        const source = prev[sourceFileId];
        if (!source) return prev;
        const next: Record<string, LocalFileConfig> = {};
        for (const [id, cfg] of Object.entries(prev)) {
          const targetMeta = filePreviewMap[id];
          const isSingleImg = targetMeta?.turnType === 'single_image';
          next[id] = {
            ...cfg,
            color_mode: source.color_mode,
            duplex: isSingleImg ? false : source.duplex,
            paper_size: source.paper_size,
            pages_per_sheet: isSingleImg ? 1 : source.pages_per_sheet,
            layout_mode: isSingleImg ? 'standard' : source.layout_mode,
            fit_mode: source.fit_mode,
            copies: source.copies,
            binding: source.binding,
            lamination: source.lamination,
            staple: source.staple,
          };
        }
        return next;
      });
    },
    [filePreviewMap]
  );

  const combinedInstantInstructions = useMemo(() => {
    return instantInstructions.trim().slice(0, 1000);
  }, [instantInstructions]);

  // Build fileOptions payload for quote & create APIs
  const fileOptionsPayload = useMemo(() => {
    return instantFiles.map((file) => {
      const cfg = fileConfigs[file.id] || createDefaultFileConfig();
      const preview = filePreviewMap[file.id];
      const isSingleImg = preview?.turnType === 'single_image';
      const trimmedNote = cfg.file_note.trim().slice(0, 300);
      const effectiveLayout: PrintLayoutMode =
        !isSingleImg && canDuplex && cfg.layout_mode === 'booklet'
          ? 'booklet'
          : 'standard';
      const options: PrintFileOptions = {
        color_mode: canColor ? cfg.color_mode : 'bw',
        duplex: isSingleImg
          ? false
          : effectiveLayout === 'booklet'
            ? true
            : canDuplex
              ? cfg.duplex
              : false,
        paper_size: canA3 ? cfg.paper_size : 'A4',
        page_range: isSingleImg ? 'all' : cfg.page_range.trim() || 'all',
        pages_per_sheet: isSingleImg
          ? 1
          : effectiveLayout === 'booklet'
            ? 2
            : cfg.pages_per_sheet,
        layout_mode: effectiveLayout,
        copies: Math.max(1, Math.min(200, Math.floor(cfg.copies || 1))),
        binding: canSpiralBinding ? cfg.binding : false,
        lamination: canLamination ? cfg.lamination : false,
        staple: cfg.staple,
        ...(trimmedNote ? { file_note: trimmedNote } : {}),
      };
      return {
        fileId: file.id,
        options,
      };
    });
  }, [
    instantFiles,
    fileConfigs,
    filePreviewMap,
    canColor,
    canDuplex,
    canA3,
    canSpiralBinding,
    canLamination,
  ]);

  // Debounced live quote calculation
  const serializedQuoteDeps = useMemo(
    () =>
      JSON.stringify({
        instantOrderId,
        fileOptionsPayload,
        handoverMode,
        sealedEnvelope: canSealedEnvelope ? sealedEnvelope : false,
      }),
    [
      instantOrderId,
      fileOptionsPayload,
      handoverMode,
      sealedEnvelope,
      canSealedEnvelope,
    ]
  );

  // Live client-side quote calculation from staged files (zero network upload until final submit)
  useEffect(() => {
    if (
      !isOrderable ||
      jobMode !== 'instant_print' ||
      !profile ||
      instantFiles.length === 0
    ) {
      setQuoteSnapshot(null);
      setQuoteError(null);
      return;
    }

    try {
      setQuoteError(null);
      const sanitizedOptions = fileOptionsPayload.map((item) => {
        const rawRange = String(item.options.page_range ?? 'all').trim();
        if (rawRange && /[,\-]\s*$/.test(rawRange)) {
          return {
            ...item,
            options: { ...item.options, page_range: 'all' },
          };
        }
        return item;
      });
      const quoteResult = calculatePrintQuote({
        profile,
        files: instantFiles,
        requestedOptions: sanitizedOptions,
        handoverMode,
        sealedEnvelopeRequested: canSealedEnvelope ? sealedEnvelope : false,
        jobMode: 'instant_print',
      });
      const rails = quoteResult.allowedPaymentRails || ['platform_escrow'];
      setQuoteSnapshot(quoteResult.quoteSnapshot);
      setAllowedRails(rails);
      setForcedEscrow(Boolean(quoteResult.forcedEscrow));
      setForcedEscrowReason(quoteResult.forcedEscrowReason || null);
      setSelectedRail((prev) => {
        if (quoteResult.forcedEscrow) return 'platform_escrow';
        if (rails.includes(prev)) return prev;
        return rails[0] || 'platform_escrow';
      });
    } catch (err) {
      setQuoteError(
        err instanceof Error ? err.message : 'Unable to calculate live quote.'
      );
    }
  }, [
    serializedQuoteDeps,
    isOrderable,
    jobMode,
    profile,
    instantFiles,
    handoverMode,
    sealedEnvelope,
    canSealedEnvelope,
    fileOptionsPayload,
  ]);

  // Submit Instant Print Order: upload staged files + create order atomically, discarding draft on failure
  const handleSubmitInstantOrder = async () => {
    if (instantFiles.length === 0) return;
    setSubmitError(null);
    setUploadError(null);

    const token = await getAccessToken();
    if (!token) {
      setSubmitError('Please sign in before submitting your print order.');
      return;
    }
    if (!forcedEscrow && selectedRail !== 'platform_escrow' && !policyAccepted) {
      setSubmitError(
        'Please read and accept the payment, cancellation & refund terms before confirming.'
      );
      return;
    }

    setIsSubmitting(true);
    setIsUploading(true);
    let createdDraftOrderId: string | null = instantOrderId;
    let createdFreshDraft = false;

    try {
      const localToServerFileId = new Map<string, string>();
      const bakedFileIds = new Set<string>();
      const uploadedFiles: PrintOrderFile[] = [];

      for (let i = 0; i < instantFiles.length; i += 1) {
        const localFile = instantFiles[i];
        const stagedBlob = stagedInstantBlobsRef.current[localFile.id];
        const previewMeta = filePreviewMap[localFile.id];
        const cfg = fileConfigs[localFile.id] || createDefaultFileConfig();

        if (!stagedBlob && !previewMeta?.isFromPhotos) {
          localToServerFileId.set(localFile.id, localFile.id);
          uploadedFiles.push(localFile);
          continue;
        }

        // Resolve selected 1-based pages for this turn
        const totalPgs = Math.max(1, localFile.server_verified_pages);
        let selectedPages: number[] = Array.from(
          { length: totalPgs },
          (_, idx) => idx + 1
        );
        if (previewMeta?.turnType !== 'single_image') {
          const rawRange = cfg.page_range.trim();
          if (rawRange && rawRange.toLowerCase() !== 'all') {
            selectedPages = resolveSelectedPageNumbers(rawRange, totalPgs).pages;
          }
        }

        // Bake rotations, crops, Fit/Fill & skipped pages into a print-ready PDF via pdf-lib
        let fileToUpload: File;
        if (previewMeta?.isFromPhotos && previewMeta.sourcePhotoFiles.length > 0) {
          setUploadProgressText(
            `Preparing print-ready PDF (${i + 1}/${instantFiles.length})...`
          );
          fileToUpload = await bakeImagesTurnToPdf({
            files: previewMeta.sourcePhotoFiles,
            selectedPages,
            rotations: previewMeta.pageRotations || {},
            crops: previewMeta.pageCrops || {},
            fitMode: cfg.fit_mode || 'fit',
            paperSize: canA3 ? cfg.paper_size : 'A4',
            outputName: `print-photos-${i + 1}-${Date.now()}.pdf`,
          });
          bakedFileIds.add(localFile.id);
        } else {
          setUploadProgressText(
            `Preparing print-ready PDF (${i + 1}/${instantFiles.length})...`
          );
          const baked = await bakePdfTurnToPdf({
            file: stagedBlob!,
            totalPages: totalPgs,
            selectedPages,
            rotations: previewMeta?.pageRotations || {},
            crops: previewMeta?.pageCrops || {},
            outputName: previewMeta?.originalFileName || `document-${i + 1}.pdf`,
          });
          fileToUpload = baked.file;
          if (baked.wasBaked) {
            bakedFileIds.add(localFile.id);
          }
        }

        setUploadProgressText(
          `Uploading & verifying document ${i + 1} of ${instantFiles.length}...`
        );

        const formData = new FormData();
        formData.append('file', fileToUpload);
        formData.append('listingId', listing.id);
        formData.append('jobMode', 'instant_print');
        if (createdDraftOrderId) {
          formData.append('orderId', createdDraftOrderId);
        }

        const uploadRes = await fetch('/api/print-orders/upload', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
        });

        const uploadPayload = (await uploadRes.json().catch(() => null)) as {
          orderId?: string;
          fileRecord?: PrintOrderFile;
          previewUrl?: string | null;
          error?: string;
          code?: string;
        } | null;

        if (!uploadRes.ok || !uploadPayload?.fileRecord || !uploadPayload?.orderId) {
          const friendlyError =
            uploadPayload?.code === 'PDF_ENCRYPTED'
              ? 'This PDF is password-protected or encrypted. Please unlock/print-to-PDF without a password and try again.'
              : uploadPayload?.error || 'Could not upload and verify this document.';
          throw new Error(friendlyError);
        }

        if (!createdDraftOrderId) {
          createdFreshDraft = true;
        }
        createdDraftOrderId = uploadPayload.orderId;
        localToServerFileId.set(localFile.id, uploadPayload.fileRecord.id);
        uploadedFiles.push(uploadPayload.fileRecord);
      }

      if (!createdDraftOrderId) {
        throw new Error('Could not prepare your print order draft.');
      }

      setUploadProgressText('Finalizing print order...');
      // For baked PDFs, skipped pages were already physically removed -> send page_range: 'all'
      const mappedFileOptions = fileOptionsPayload.map((entry) => ({
        fileId: localToServerFileId.get(entry.fileId) || entry.fileId,
        options: bakedFileIds.has(entry.fileId)
          ? { ...entry.options, page_range: 'all' }
          : entry.options,
      }));

      const effectiveRail: PrintPaymentRail = forcedEscrow
        ? 'platform_escrow'
        : selectedRail;

      const res = await fetch('/api/print-orders/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orderId: createdDraftOrderId,
          listingId: listing.id,
          jobMode: 'instant_print',
          handoverMode,
          sealedEnvelopeRequested: canSealedEnvelope ? sealedEnvelope : false,
          paymentRail: effectiveRail,
          fileOptions: mappedFileOptions,
          customerInstructions: combinedInstantInstructions,
          pndDeliveryPreview:
            handoverMode === 'pick_n_drop' ? pndDeliveryPreview : undefined,
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        order?: PrintOrder;
        paymentIntent?: PaymentIntentRecord;
        upiDetails?: { upiId?: string; payeeName?: string };
        collectionOtp?: string;
        shopUpi?: ShopDirectUpiDetails | null;
        quoteSnapshot?: PrintQuoteSnapshot;
        error?: string;
      } | null;

      if (!res.ok || !payload?.order) {
        throw new Error(
          payload?.error || 'Could not submit your print order. Please try again.'
        );
      }

      // Clear staged local blobs now that server order is committed
      stagedInstantBlobsRef.current = {};
      setInstantOrderId(createdDraftOrderId);
      setInstantFiles(uploadedFiles);
      if (payload.quoteSnapshot) {
        setQuoteSnapshot(payload.quoteSnapshot);
      }

      const otp =
        payload.collectionOtp ||
        payload.order.collection_otp_display_for_customer ||
        '----';

      if (effectiveRail === 'platform_escrow' && payload.paymentIntent) {
        setPendingEscrowOrder({
          order: payload.order,
          collectionOtp: otp,
        });
        setEscrowUpiOverride({
          upiId: payload.upiDetails?.upiId,
          payeeName: payload.upiDetails?.payeeName,
        });
        setActivePaymentIntent(payload.paymentIntent);
      } else {
        setInstantConfirmation({
          order: payload.order,
          collectionOtp: otp,
          paymentRail: effectiveRail,
          shopUpi: payload.shopUpi || null,
        });
      }
    } catch (err) {
      if (createdFreshDraft && createdDraftOrderId) {
        await discardDraftPrintOrder(createdDraftOrderId, token);
      }
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unexpected network error submitting your print order.'
      );
    } finally {
      setIsUploading(false);
      setUploadProgressText(null);
      setIsSubmitting(false);
    }
  };

  // Stage optional reference file locally for Custom Digital Job (ZERO upload until submit)
  const handleCustomFilesSelected = useCallback(
    async (fileList: FileList | File[] | null) => {
      if (!fileList || fileList.length === 0) return;
      setCustomUploadError(null);

      const rawFiles = Array.from(fileList);
      const imageFiles = rawFiles.filter(
        (f) =>
          f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)
      );
      const pdfFiles = rawFiles.filter(
        (f) =>
          f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );

      const stagedItems: StagedLocalFilePreview[] = [];
      const customPdfMeta = new Map<File, { objectUrl: string; detectedPages: number }>();
      const customPhotoUrls: string[] = [];

      for (const pdf of pdfFiles) {
        const objectUrl = createTrackedObjectUrl(pdf);
        const detectedPages = await estimateClientPdfPageCount(pdf);
        customPdfMeta.set(pdf, { objectUrl, detectedPages });
        stagedItems.push({
          tempId: `custom-pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: pdf.name,
          fileSizeBytes: pdf.size,
          mimeType: pdf.type || 'application/pdf',
          isImage: false,
          objectUrl,
          detectedPages,
        });
      }

      for (const img of imageFiles) {
        const objectUrl = createTrackedObjectUrl(img);
        customPhotoUrls.push(objectUrl);
        stagedItems.push({
          tempId: `custom-img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: img.name,
          fileSizeBytes: img.size,
          mimeType: img.type || 'image/jpeg',
          isImage: true,
          objectUrl,
          detectedPages: 1,
        });
      }

      if (stagedItems.length > 0) {
        setStagedCustomPreviews(stagedItems);
      }

        const preparedItems: Array<{
        file: File;
        localUrl: string;
        originalFileName: string;
        detectedPages: number;
        isFromPhotos: boolean;
        sourcePhotoUrls: string[];
        sourcePhotoFiles: File[];
        sourcePhotoRotations: number[];
      }> = pdfFiles.map((pdf) => {
        const meta = customPdfMeta.get(pdf);
        return {
          file: pdf,
          localUrl: meta?.objectUrl || createTrackedObjectUrl(pdf),
          originalFileName: pdf.name,
          detectedPages: meta?.detectedPages ?? 1,
          isFromPhotos: false,
          sourcePhotoUrls: [],
          sourcePhotoFiles: [],
          sourcePhotoRotations: [],
        };
      });

      setIsUploadingCustom(true);
      try {
        if (imageFiles.length > 0) {
          const initialRotations = imageFiles.map(() => 0);
          const stitched = await convertImagesToPdfFile(
            imageFiles,
            `reference-${Date.now()}.pdf`,
            initialRotations
          );
          preparedItems.push({
            file: stitched,
            localUrl: createTrackedObjectUrl(stitched),
            originalFileName:
              imageFiles.length === 1
                ? imageFiles[0].name
                : `${imageFiles.length} Reference Photos`,
            detectedPages: imageFiles.length,
            isFromPhotos: true,
            sourcePhotoUrls: customPhotoUrls,
            sourcePhotoFiles: imageFiles,
            sourcePhotoRotations: initialRotations,
          });
        }

        if (preparedItems.length === 0) {
          setCustomUploadError(
            'Please select a PDF document or JPEG/PNG/WebP reference photo.'
          );
          return;
        }

        const nowIso = new Date().toISOString();
        const baseIdx = customFiles.length;
        const newRecords: PrintOrderFile[] = [];
        const newPreviews: Record<string, LocalUploadPreview> = {};
        const newExpanded: Record<string, boolean> = {};

        preparedItems.forEach((item, idx) => {
          const localId = `local-custom-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`;
          stagedCustomBlobsRef.current[localId] = item.file;
          const pageWord = item.detectedPages === 1 ? 'page' : 'pages';
          newRecords.push({
            id: localId,
            print_order_id: customOrderId || 'pending-draft',
            storage_object_key: '',
            display_label_masked: `Reference ${baseIdx + idx + 1} (${item.detectedPages} ${pageWord})`,
            mime_type: item.file.type || 'application/pdf',
            file_size_bytes: item.file.size,
            server_verified_pages: item.detectedPages,
            print_options: {},
            purge_status: 'active',
            purged_at: null,
            created_at: nowIso,
          });
          newPreviews[localId] = {
            localUrl: item.localUrl,
            signedUrl: null,
            originalFileName: item.originalFileName,
            mimeType: item.file.type || 'application/pdf',
            fileSizeBytes: item.file.size,
            detectedPages: item.detectedPages,
            isFromPhotos: item.isFromPhotos,
            sourcePhotoUrls: item.sourcePhotoUrls,
            sourcePhotoFiles: item.sourcePhotoFiles,
            sourcePhotoRotations: item.sourcePhotoRotations,
          };
          newExpanded[localId] = true;
        });

        setCustomFiles((prev) => [...prev, ...newRecords]);
        setCustomFilePreviewMap((prev) => ({ ...prev, ...newPreviews }));
        setExpandedCustomPreviewIds((prev) => ({ ...prev, ...newExpanded }));
      } catch (err) {
        setCustomUploadError(
          err instanceof Error ? err.message : 'Failed to prepare reference file.'
        );
      } finally {
        setIsUploadingCustom(false);
        setStagedCustomPreviews([]);
      }
    },
    [createTrackedObjectUrl, customFiles.length, customOrderId]
  );

  // Submit Custom Digital Job: upload any staged reference files + create quote request atomically
  const handleSubmitCustomDigital = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomSubmitError(null);
    setCustomUploadError(null);

    if (customInstructions.trim().length < 5) {
      setCustomSubmitError(
        'Please describe your job requirements in at least a few words.'
      );
      return;
    }

    const token = await getAccessToken();
    if (!token) {
      setCustomSubmitError('Please sign in before submitting a quote request.');
      return;
    }

    setIsSubmittingCustom(true);
    setIsUploadingCustom(true);
    let createdDraftOrderId: string | null = customOrderId;
    let createdFreshDraft = false;
    try {
      for (const cf of customFiles) {
        const stagedBlob = stagedCustomBlobsRef.current[cf.id];
        if (!stagedBlob) continue;

        const formData = new FormData();
        formData.append('file', stagedBlob);
        formData.append('listingId', listing.id);
        formData.append('jobMode', 'custom_digital');
        if (createdDraftOrderId) {
          formData.append('orderId', createdDraftOrderId);
        }

        const uploadRes = await fetch('/api/print-orders/upload', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
        });

        const uploadPayload = (await uploadRes.json().catch(() => null)) as {
          orderId?: string;
          fileRecord?: PrintOrderFile;
          error?: string;
        } | null;

        if (!uploadRes.ok || !uploadPayload?.fileRecord || !uploadPayload?.orderId) {
          throw new Error(
            uploadPayload?.error || 'Failed to upload reference document.'
          );
        }

        if (!createdDraftOrderId) {
          createdFreshDraft = true;
        }
        createdDraftOrderId = uploadPayload.orderId;
      }

      const res = await fetch('/api/print-orders/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orderId: createdDraftOrderId || undefined,
          listingId: listing.id,
          jobMode: 'custom_digital',
          serviceCategorySlug: customServiceSlug,
          customerInstructions: customInstructions.trim(),
          handoverMode: 'walk_in_pickup',
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        order?: PrintOrder;
        error?: string;
      } | null;

      if (!res.ok || !payload?.order) {
        throw new Error(
          payload?.error || 'Could not submit your custom digital quote request.'
        );
      }

      stagedCustomBlobsRef.current = {};
      if (createdDraftOrderId) setCustomOrderId(createdDraftOrderId);
      setCustomConfirmation(payload.order);
    } catch (err) {
      if (createdFreshDraft && createdDraftOrderId) {
        await discardDraftPrintOrder(createdDraftOrderId, token);
      }
      setCustomSubmitError(
        err instanceof Error
          ? err.message
          : 'Network error submitting custom quote request.'
      );
    } finally {
      setIsUploadingCustom(false);
      setIsSubmittingCustom(false);
    }
  };

  // Reset Instant Print flow for a fresh order
  const handleResetInstantFlow = () => {
    stagedInstantBlobsRef.current = {};
    Object.values(filePreviewMap).forEach((preview) => {
      revokeTrackedObjectUrls([preview.localUrl, ...preview.sourcePhotoUrls]);
    });
    setInstantOrderId(null);
    setInstantFiles([]);
    setFilePreviewMap({});
    setExpandedPreviewIds({});
    setStagedInstantPreviews([]);
    setFileConfigs({});
    setInstantInstructions('');
    setPndDeliveryPreview(null);
    setQuoteSnapshot(null);
    setQuoteError(null);
    setUploadError(null);
    setSubmitError(null);
    setInstantConfirmation(null);
    setPendingEscrowOrder(null);
  };

  const shopUpiUri = instantConfirmation?.shopUpi?.upiUri ?? null;
  const directShopQrUrl = useMemo(() => {
    if (!shopUpiUri) return null;
    return generateQrCodeDataUrl(shopUpiUri, {
      margin: 2,
      darkColor: '#0f172a',
      lightColor: '#ffffff',
    });
  }, [shopUpiUri]);

  const turnaroundMeta = profile
    ? TURNAROUND_META[profile.turnaround_badge] || TURNAROUND_META.same_day
    : TURNAROUND_META.same_day;

  const turnaroundLabel =
    profile?.turnaround_badge === 'express_30m' && profile.express_eta_mins
      ? `Express ~${profile.express_eta_mins}m`
      : turnaroundMeta.label;

  const activeRateCard = profile?.pricing_matrix || profile?.rate_card || {};

  const confirmedCapabilities = useMemo(() => {
    if (!profile) return [];
    return CAPABILITY_LABELS.filter((item) =>
      isCapabilitySupported(profile, item.key)
    );
  }, [profile]);

  const totalSelectedPagesSummary = useMemo(() => {
    if (quoteSnapshot && quoteSnapshot.total_selected_pages > 0) {
      return quoteSnapshot.total_selected_pages;
    }
    return instantFiles.reduce((acc, f) => {
      const cfg = fileConfigs[f.id];
      const rawRange = String(cfg?.page_range ?? 'all').trim();
      if (!rawRange || /[,\-]\s*$/.test(rawRange)) {
        return acc + f.server_verified_pages;
      }
      try {
        const res = resolveSelectedPageNumbers(rawRange, f.server_verified_pages);
        return acc + res.pages.length;
      } catch {
        return acc + f.server_verified_pages;
      }
    }, 0);
  }, [fileConfigs, instantFiles, quoteSnapshot]);

  const resumeFormatted = formatResumeTime(profile?.busy_until ?? null);

  return (
    <div
      data-testid="print-order-page"
      className={
        embedded
          ? 'w-full min-w-0 max-w-none overflow-x-clip pb-2'
          : 'mx-auto w-full max-w-5xl pb-24 lg:pb-12'
      }
    >
      {/* Compact Sticky Back-Navigation Pill (full-page mode only) */}
      {!embedded ? (
        <div className="px-4 sm:px-6">
          <PageSubNavPill
            backHref={`/listing/${listing.id}`}
            backLabel="Back to Listing"
            backTestId="print-back-to-listing"
            trailing={
              isOrderable && profile ? (
                <>
                  <span
                    className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold ${turnaroundMeta.cls}`}
                  >
                    <Clock className="h-3 w-3" />
                    <span>{turnaroundLabel}</span>
                  </span>
                  <span className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-2 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    <span>Accepting Orders</span>
                  </span>
                </>
              ) : isPreLaunchPreview ? (
                <span className="inline-flex h-7 items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/12 px-2 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                  <Sparkles className="h-3 w-3" />
                  <span>Pre-Launch Preview</span>
                </span>
              ) : (
                <span className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/12 px-2 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                  <Clock className="h-3 w-3" />
                  <span>Unavailable</span>
                </span>
              )
            }
          >
            <div className="min-w-0 pr-1">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate max-w-[180px] sm:max-w-[280px] text-xs sm:text-sm font-bold text-[var(--ps-text)]">
                  {listing.title}
                </h1>
                {profile?.is_first_party_printswift && (
                  <span className="shrink-0 rounded-md border border-theme-primary/35 bg-theme-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-theme-primary">
                    Official
                  </span>
                )}
              </div>
            </div>
          </PageSubNavPill>
        </div>
      ) : (
        <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
          {profile?.is_first_party_printswift && (
            <span className="shrink-0 rounded-md border border-theme-primary/35 bg-theme-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-theme-primary">
              Official
            </span>
          )}
          {isOrderable && profile ? (
            <>
              <span
                className={`inline-flex h-6 items-center gap-1 rounded-lg border px-2 text-[10px] font-bold ${turnaroundMeta.cls}`}
              >
                <Clock className="h-3 w-3" />
                <span>{turnaroundLabel}</span>
              </span>
              <span className="inline-flex h-6 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-2 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                <span>Accepting Orders</span>
              </span>
            </>
          ) : isPreLaunchPreview ? (
            <span className="inline-flex h-6 items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/12 px-2 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
              <Sparkles className="h-3 w-3" />
              <span>Pre-Launch Preview</span>
            </span>
          ) : (
            <span className="inline-flex h-6 items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/12 px-2 text-[10px] font-bold text-amber-700 dark:text-amber-300">
              <Clock className="h-3 w-3" />
              <span>Unavailable</span>
            </span>
          )}
        </div>
      )}

      <div
        className={
          embedded
            ? 'space-y-3 min-w-0'
            : 'space-y-4 px-4 sm:px-6 pt-4'
        }
      >
        {/* Cross-Hub Awareness Banner */}
        <CrossHubBanner
          itemHubId={listing.hub_id}
          itemTypeLabel="print shop"
        />

        {/* ================================================================= */}
        {/* HONEST GATE & PAUSE STATES (NO FAKE CHECKOUT)                     */}
        {/* ================================================================= */}
        {!isPrintModuleEnabled ? (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            data-testid="print-gate-hub-paused"
            className="rounded-2xl border border-amber-500/35 bg-[var(--ps-surface)] p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-[var(--ps-text)]">
                  Print &amp; Digital Ordering Paused in This Hub
                </h2>
                <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                  {hubPauseMessage ||
                    'Online print ordering is currently paused for this hub. You can still contact this shop directly from its listing page.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/listing/${listing.id}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-theme-primary-foreground hover:opacity-95 transition-opacity"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Return to Listing</span>
              </Link>
            </div>
          </motion.div>
        ) : !hasActiveEntitlement || !profile ? (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            data-testid="print-gate-no-entitlement"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[var(--ps-text-muted)]">
                <Printer className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-[var(--ps-text)]">
                  Online Print Ordering Not Enabled Yet
                </h2>
                <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                  <strong>{listing.title}</strong> currently accepts standard walk-in visits, phone calls, and listing enquiries only.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/listing/${listing.id}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-theme-primary-foreground hover:opacity-95 transition-opacity"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Return to Listing</span>
              </Link>
              {listing.phone && (
                <a
                  href={`tel:${listing.phone}`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
                >
                  <Phone className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Call Shop</span>
                </a>
              )}
            </div>
          </motion.div>
        ) : isPreLaunchPreview ? (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            data-testid="print-gate-prelaunch-preview"
            className="rounded-2xl border border-theme-primary/35 bg-[var(--ps-surface)] p-6 space-y-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-theme-primary/12 text-theme-primary">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1 rounded-md border border-theme-primary/30 bg-theme-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-theme-primary">
                    Official DD oodle Print — Pre-Launch Preview
                  </span>
                  <h2 className="text-base sm:text-lg font-bold text-[var(--ps-text)]">
                    Online print ordering opening soon
                  </h2>
                  <p className="text-xs text-[var(--ps-text-muted)] max-w-2xl leading-relaxed">
                    DD oodle&apos;s first-party Official Print desk is preparing for launch in your hub. Document uploads and checkout are intentionally disabled until live counter &amp; rider dispatch opens.
                  </p>
                </div>
              </div>
            </div>

            {confirmedCapabilities.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Confirmed Launch Capabilities
                </p>
                <div
                  className={
                    embedded
                      ? 'grid grid-cols-1 sm:grid-cols-2 gap-2'
                      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2'
                  }
                >
                  {confirmedCapabilities.map((cap) => (
                    <div
                      key={cap.key}
                      className="flex items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs font-semibold text-[var(--ps-text)]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                      <span>{cap.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-3.5 flex items-start gap-2.5 text-xs">
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-bold text-emerald-800 dark:text-emerald-300">
                  Private Vault &amp; 48-Hour Auto-Deletion Guarantee
                </p>
                <p className="text-emerald-700/90 dark:text-emerald-300/85">
                  All uploaded PDFs are stored in an isolated private vault with masked filenames and permanently purged 48 hours after collection.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--ps-bg)] border border-[var(--ps-border)] px-4 text-xs font-bold text-[var(--ps-text-muted)] opacity-70 cursor-not-allowed"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Online print ordering opening soon</span>
              </button>
              <Link
                href={`/listing/${listing.id}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-theme-primary-foreground hover:opacity-95 transition-opacity"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Return to Listing</span>
              </Link>
            </div>
          </motion.div>
        ) : isTemporarilyPaused ? (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            data-testid="print-gate-temporarily-paused"
            className="rounded-2xl border border-amber-500/35 bg-[var(--ps-surface)] p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Clock className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-[var(--ps-text)]">
                  Temporarily Paused
                </h2>
                <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                  <strong>{listing.title}</strong> has paused new online print uploads while clearing its current counter queue.
                  {resumeFormatted && (
                    <>
                      {' '}
                      Expected to resume around{' '}
                      <strong className="text-[var(--ps-text)]">
                        {resumeFormatted}
                      </strong>
                      .
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/listing/${listing.id}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-theme-primary-foreground hover:opacity-95 transition-opacity"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Return to Listing</span>
              </Link>
              {listing.phone && (
                <a
                  href={`tel:${listing.phone}`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
                >
                  <Phone className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Call Counter</span>
                </a>
              )}
            </div>
          </motion.div>
        ) : (
          /* ================================================================= */
          /* LIVE ORDERING EXPERIENCE (TAB A: INSTANT PRINT, TAB B: CUSTOM)    */
          /* ================================================================= */
          <div className="space-y-4">
            {/* Sign-in Prompt if guest — opens AuthModal in-place so staged files & map state stay intact */}
            {!isAuthenticated && (
              <div
                data-testid="print-signin-lock-banner"
                className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-medium">
                  <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    Sign in to upload documents securely into the private print vault and receive your 4-digit Collection OTP.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={openInPlaceAuthModal}
                  data-testid="print-signin-banner-btn"
                  className="inline-flex h-8 items-center gap-1 rounded-xl bg-theme-primary px-3.5 text-xs font-bold text-theme-primary-foreground hover:opacity-95 transition-opacity shrink-0 cursor-pointer"
                >
                  <span>Sign In</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Mode Switcher Tabs (Show Custom Digital ONLY when supported) */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Print order mode"
                className="inline-flex items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1 gap-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={jobMode === 'instant_print'}
                  data-testid="print-mode-tab-instant"
                  onClick={() => setJobMode('instant_print')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                    jobMode === 'instant_print'
                      ? 'bg-theme-primary text-theme-primary-foreground shadow-xs'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Instant Print</span>
                </button>

                {canCustomDigital && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={jobMode === 'custom_digital'}
                    data-testid="print-mode-tab-custom"
                    onClick={() => setJobMode('custom_digital')}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                      jobMode === 'custom_digital'
                        ? 'bg-theme-primary text-theme-primary-foreground shadow-xs'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Custom Digital Job</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--ps-text-muted)]">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                <span>Private vault · Auto-deleted 48h after collection</span>
              </div>
            </div>

            {/* Live Pricing Matrix Summary Strip */}
            {!instantConfirmation && !customConfirmation && profile && (
              <div
                data-testid="print-live-rate-strip"
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 flex flex-wrap items-center gap-2 text-[11px]"
              >
                <span className="font-bold uppercase tracking-wider text-[10px] text-[var(--ps-text-muted)] mr-1">
                  Live Rates:
                </span>
                <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)] tabular-nums">
                  B&amp;W A4: {formatInr(Number(activeRateCard.bw_a4_single_inr ?? 3))}/pg
                </span>
                {activeRateCard.bw_a4_duplex_inr !== undefined && canDuplex && (
                  <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)] tabular-nums">
                    B&amp;W Duplex: {formatInr(Number(activeRateCard.bw_a4_duplex_inr))}/pg
                  </span>
                )}
                {canColor && (
                  <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)] tabular-nums">
                    Color A4: {formatInr(Number(activeRateCard.color_a4_single_inr ?? 12))}/pg
                  </span>
                )}
                {canSpiralBinding && activeRateCard.spiral_binding_inr !== undefined && (
                  <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)] tabular-nums">
                    Spiral Bind: {formatInr(Number(activeRateCard.spiral_binding_inr))}
                  </span>
                )}
                {canLamination && activeRateCard.lamination_per_sheet_inr !== undefined && (
                  <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)] tabular-nums">
                    Lamination: {formatInr(Number(activeRateCard.lamination_per_sheet_inr))}/sh
                  </span>
                )}
                {Number(activeRateCard.min_order_inr ?? 0) > 0 && (
                  <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text-muted)] tabular-nums">
                    Min Order: {formatInr(Number(activeRateCard.min_order_inr))}
                  </span>
                )}
              </div>
            )}

            <AnimatePresence mode="wait">
              {jobMode === 'instant_print' ? (
                <motion.div
                  key="instant_print"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-4"
                >
                  {instantConfirmation ? (
                    /* ======================================================= */
                    /* INSTANT PRINT ORDER CONFIRMATION VIEW                   */
                    /* ======================================================= */
                    <div
                      data-testid="print-instant-confirmation"
                      className="rounded-2xl border border-emerald-500/35 bg-[var(--ps-surface)] p-5 sm:p-6 space-y-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="h-6 w-6" />
                          </div>
                          <div>
                            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                              {instantConfirmation.escrowPaid
                                ? 'Protected UPI Payment Submitted'
                                : 'Print Order Confirmed'}
                            </p>
                            <h2 className="text-base sm:text-lg font-bold text-[var(--ps-text)]">
                              Order {instantConfirmation.order.order_code}
                            </h2>
                            <p className="text-xs text-[var(--ps-text-muted)] mt-0.5">
                              Sent to <strong>{listing.title}</strong> · Total{' '}
                              <span className="font-bold text-[var(--ps-text)] tabular-nums">
                                {formatInr(
                                  Number(
                                    instantConfirmation.order.quoted_amount_inr || 0
                                  )
                                )}
                              </span>
                            </p>
                          </div>
                        </div>

                        <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                          {instantConfirmation.paymentRail === 'direct_counter'
                            ? 'Pay at Counter'
                            : instantConfirmation.paymentRail === 'direct_shop_upi'
                              ? 'Direct Shop UPI'
                              : 'Protected UPI'}
                        </span>
                      </div>

                      {/* 4-Digit Collection OTP Box */}
                      <div className="rounded-xl border border-theme-primary/30 bg-theme-primary/8 p-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-theme-primary text-theme-primary-foreground">
                            <KeyRound className="h-5 w-5" />
                          </div>
                          <div>
                            <p className="text-[11px] font-bold uppercase tracking-wider text-theme-primary">
                              4-Digit Collection OTP
                            </p>
                            <p className="text-xs text-[var(--ps-text-muted)]">
                              Share this code at the counter when collecting your prints.
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            data-testid="print-confirmation-otp"
                            className="font-mono text-2xl font-extrabold tracking-[0.25em] text-[var(--ps-text)] tabular-nums"
                          >
                            {instantConfirmation.collectionOtp}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(
                                'otp',
                                instantConfirmation.collectionOtp
                              )
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                          >
                            {copiedKey === 'otp' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copiedKey === 'otp' ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                      </div>

                      {/* Direct Shop UPI QR + Copy + Launch Card */}
                      {instantConfirmation.paymentRail === 'direct_shop_upi' &&
                        instantConfirmation.shopUpi && (
                          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-4 items-center">
                            {directShopQrUrl ? (
                              <div className="mx-auto sm:mx-0 flex h-36 w-36 items-center justify-center rounded-xl border border-slate-200 bg-white p-2 shadow-xs">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={directShopQrUrl}
                                  alt={`UPI QR code for ${instantConfirmation.shopUpi.payeeName}`}
                                  className="h-full w-full object-contain"
                                />
                              </div>
                            ) : (
                              <div className="mx-auto sm:mx-0 flex h-24 w-24 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]">
                                <QrCode className="h-8 w-8" />
                              </div>
                            )}
                            <div className="space-y-2.5 min-w-0">
                              <div>
                                <p className="text-xs font-bold text-[var(--ps-text)]">
                                  Pay Directly to {instantConfirmation.shopUpi.payeeName}
                                </p>
                                <p className="text-[11px] text-[var(--ps-text-muted)]">
                                  Tap below to pay in your UPI app, then show the payment
                                  screen at the counter when you collect.
                                </p>
                                <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--ps-text-muted)]">
                                  {instantConfirmation.shopUpi.upiId}
                                </p>
                              </div>
                              <a
                                href={instantConfirmation.shopUpi.upiUri}
                                data-testid="print-direct-upi-pay-btn"
                                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-theme-primary px-4 text-sm font-extrabold text-theme-primary-foreground shadow-sm hover:opacity-95"
                              >
                                <Smartphone className="h-4 w-4" />
                                <span>
                                  Pay ₹{Number(instantConfirmation.shopUpi.amountInr || 0).toLocaleString('en-IN')} with UPI App
                                </span>
                              </a>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void copyText(
                                      'shop-upi-amount',
                                      String(instantConfirmation.shopUpi!.amountInr)
                                    )
                                  }
                                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                                >
                                  {copiedKey === 'shop-upi-amount' ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                  <span>
                                    {copiedKey === 'shop-upi-amount' ? 'Copied' : 'Amount'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void copyText(
                                      'shop-upi',
                                      instantConfirmation.shopUpi!.upiId
                                    )
                                  }
                                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                                >
                                  {copiedKey === 'shop-upi' ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                  <span>
                                    {copiedKey === 'shop-upi' ? 'Copied' : 'UPI ID'}
                                  </span>
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleResetInstantFlow}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Start Another Print Order</span>
                        </button>

                        <Link
                          href="/activity?tab=print"
                          data-testid="print-track-in-activity"
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-theme-primary-foreground hover:opacity-95 transition-opacity"
                        >
                          <span>Track in My Activity</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </div>
                  ) : (
                    /* ======================================================= */
                    /* INSTANT PRINT WORKSPACE (2-COLUMN ON DESKTOP)           */
                    /* ======================================================= */
                    <div
                      className={
                        embedded
                          ? 'w-full min-w-0 max-w-none grid grid-cols-1 gap-4 items-start'
                          : 'grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4 items-start'
                      }
                    >
                      {/* Left Column: Upload, Per-File Config, Handover */}
                      <div className="space-y-4 min-w-0">
                        {/* 1. Upload Zone */}
                        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-theme-primary/12 text-theme-primary">
                                <FileUp className="h-4 w-4" />
                              </div>
                              <div>
                                <h2 className="text-sm font-bold text-[var(--ps-text)]">
                                  1. Upload PDFs or Snap Photos
                                </h2>
                                <p className="text-[11px] text-[var(--ps-text-muted)]">
                                  Multiple PDFs supported · Photos auto-compress &amp; stitch into a single crisp PDF (max {profile?.max_file_size_mb || 25} MB/file)
                                </p>
                              </div>
                            </div>
                          </div>

                          {/* Unified hidden file input + append-photo input */}
                          <input
                            ref={unifiedFileInputRef}
                            type="file"
                            accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif"
                            multiple
                            className="hidden"
                            onChange={(e) => {
                              const picked = e.target.files
                                ? Array.from(e.target.files)
                                : [];
                              e.target.value = '';
                              void handleInstantFilesSelected(picked);
                            }}
                          />
                          <input
                            ref={appendPhotoInputRef}
                            type="file"
                            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp,.heic,.heif"
                            multiple
                            className="hidden"
                            onChange={(e) => {
                              const picked = e.target.files
                                ? Array.from(e.target.files)
                                : [];
                              e.target.value = '';
                              const targetId = appendPhotoTargetIdRef.current;
                              appendPhotoTargetIdRef.current = null;
                              if (targetId && picked.length > 0) {
                                handleAppendPhotosToTurn(targetId, picked);
                              }
                            }}
                          />

                          {/* Unified Dropzone */}
                          <div
                            onDragOver={(e) => {
                              e.preventDefault();
                              setIsDragOver(true);
                            }}
                            onDragLeave={() => setIsDragOver(false)}
                            onDrop={(e) => {
                              e.preventDefault();
                              setIsDragOver(false);
                              void handleInstantFilesSelected(e.dataTransfer.files);
                            }}
                            className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
                              isDragOver
                                ? 'border-theme-primary bg-theme-primary/8'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)]/60'
                            }`}
                          >
                            {isStitchingPhotos || isUploading ? (
                              <div className="flex flex-col items-center gap-2 py-2">
                                <Loader2 className="h-6 w-6 animate-spin text-theme-primary" />
                                <p
                                  data-testid="print-upload-status"
                                  className="text-xs font-bold text-[var(--ps-text)]"
                                >
                                  {uploadProgressText ||
                                    'Processing document...'}
                                </p>
                              </div>
                            ) : (
                              <div className="space-y-3">
                                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-theme-primary/10 text-theme-primary">
                                  <Upload className="h-5 w-5" />
                                </div>
                                <div className="space-y-0.5">
                                  <p className="text-xs font-bold text-[var(--ps-text)]">
                                    Drop PDFs or photos here, or pick files below
                                  </p>
                                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                                    PDFs, single photos, or multi-photo batches · Auto-detected with rotate, crop &amp; booklet support
                                  </p>
                                </div>
                                <div className="flex items-center justify-center pt-1">
                                  <button
                                    type="button"
                                    data-testid="print-upload-unified-btn"
                                    onClick={() => {
                                      unifiedFileInputRef.current?.click();
                                    }}
                                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-theme-primary-foreground hover:opacity-95 disabled:opacity-50 transition-opacity cursor-pointer"
                                  >
                                    <FileUp className="h-3.5 w-3.5" />
                                    <span>Add PDFs or Photos</span>
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          {uploadError && (
                            <div
                              role="alert"
                              data-testid="print-upload-error"
                              className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300"
                            >
                              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                              <span>{uploadError}</span>
                            </div>
                          )}

                          {/* Immediate Local Pre-Upload Processing Strip (briefly shown during photo stitching / inspection) */}
                          {stagedInstantPreviews.length > 0 && (
                            <div
                              data-testid="print-staged-previews"
                              className="space-y-2 rounded-xl border border-theme-primary/30 bg-theme-primary/5 p-3"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-theme-primary">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  <span>
                                    Preparing {stagedInstantPreviews.length}{' '}
                                    {stagedInstantPreviews.length === 1
                                      ? 'file'
                                      : 'files'}
                                    …
                                  </span>
                                </span>
                                <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                                  Private Local Processing
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {stagedInstantPreviews.map((staged) => (
                                  <div
                                    key={staged.tempId}
                                    className="inline-flex items-center gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1.5 text-[11px]"
                                  >
                                    <FileText className="h-3.5 w-3.5 text-theme-primary shrink-0" />
                                    <span className="max-w-[160px] truncate font-semibold text-[var(--ps-text)]">
                                      {staged.fileName}
                                    </span>
                                    <span className="font-mono text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                                      {formatBytes(staged.fileSizeBytes)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Uploaded Verified Files + Unified Inline Canvas Preview + Self-Contained Print Settings */}
                          {instantFiles.length > 0 && (
                            <div className="space-y-3 pt-1 overflow-visible">
                              {instantFiles.map((file, idx) => {
                                const cfg =
                                  fileConfigs[file.id] ||
                                  createDefaultFileConfig();
                                const previewMeta = filePreviewMap[file.id];
                                const activePreviewSrc =
                                  previewMeta?.localUrl ||
                                  previewMeta?.signedUrl ||
                                  null;
                                const isPreviewExpanded =
                                  expandedPreviewIds[file.id] !== false;
                                const fileQuoteLine = quoteSnapshot?.files.find(
                                  (q) => q.file_id === file.id
                                );

                                // Safe page selection sync (doesn't throw mid-typing)
                                const trimmedRange = cfg.page_range.trim();
                                const lowerRange = trimmedRange.toLowerCase();
                                const isTrailingPartial =
                                  trimmedRange.length > 0 &&
                                  /[,\-]\s*$/.test(trimmedRange);
                                let selectedPagesList: number[] = Array.from(
                                  { length: Math.max(1, file.server_verified_pages) },
                                  (_, i) => i + 1
                                );
                                let pageRangeInlineError: string | null = null;
                                if (trimmedRange && !isTrailingPartial) {
                                  try {
                                    const parsed = resolveSelectedPageNumbers(
                                      trimmedRange,
                                      file.server_verified_pages
                                    );
                                    selectedPagesList = parsed.pages;
                                  } catch (err) {
                                    pageRangeInlineError =
                                      err instanceof Error
                                        ? err.message
                                        : 'Invalid page range.';
                                  }
                                } else if (isTrailingPartial && touchedRangeIds[file.id]) {
                                  pageRangeInlineError =
                                    'Finish the page range (e.g. 1-3, 5).';
                                }

                                const selectedCount = selectedPagesList.length;
                                const selectedPageWord =
                                  selectedCount === 1 ? 'page' : 'pages';
                                const presetMode: 'all' | 'odd' | 'even' | 'custom' =
                                  !trimmedRange || lowerRange === 'all'
                                    ? 'all'
                                    : lowerRange === 'odd'
                                      ? 'odd'
                                      : lowerRange === 'even'
                                        ? 'even'
                                        : 'custom';

                                const turnType: PrintTurnType =
                                  previewMeta?.turnType ||
                                  (previewMeta?.isFromPhotos
                                    ? previewMeta.sourcePhotoUrls.length <= 1
                                      ? 'single_image'
                                      : 'photo_batch'
                                    : 'pdf');
                                const isSingleImage = turnType === 'single_image';
                                const isBookletActive =
                                  !isSingleImage &&
                                  cfg.layout_mode === 'booklet' &&
                                  selectedCount >= 2;
                                const bookletFoldedSheets =
                                  Math.ceil(selectedCount / 4) * cfg.copies;

                                return (
                                  <div
                                    key={file.id}
                                    data-testid={`print-file-card-${idx}`}
                                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3 overflow-visible"
                                  >
                                    {/* Clean Non-Overlapping Per-File Header */}
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                                          {previewMeta?.isFromPhotos ? (
                                            <ImageIcon className="h-4 w-4" />
                                          ) : (
                                            <FileCheck2 className="h-4 w-4" />
                                          )}
                                        </div>
                                        <div className="min-w-0 flex-1 space-y-0.5">
                                          <div className="flex items-center gap-1.5 min-w-0">
                                            <span
                                              data-testid={`print-file-summary-badge-${idx}`}
                                              className="truncate text-xs font-bold text-[var(--ps-text)] tabular-nums"
                                            >
                                              {isSingleImage
                                                ? `Photo ${idx + 1}`
                                                : `Document ${idx + 1} · ${selectedCount} ${selectedPageWord}`}
                                              {fileQuoteLine
                                                ? ` · ${formatInr(fileQuoteLine.line_total_inr)}`
                                                : ''}
                                            </span>
                                            {!isSingleImage &&
                                              selectedCount !== file.server_verified_pages && (
                                                <span className="shrink-0 rounded-md border border-theme-primary/30 bg-theme-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-theme-primary tabular-nums">
                                                  {file.server_verified_pages} total
                                                </span>
                                              )}
                                          </div>
                                          <p className="truncate text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                                            {previewMeta?.originalFileName ||
                                              file.display_label_masked}{' '}
                                            · {formatBytes(file.file_size_bytes)}
                                            {fileQuoteLine && (
                                              <>
                                                {' '}
                                                · {fileQuoteLine.physical_sheets}{' '}
                                                sheet
                                                {fileQuoteLine.physical_sheets === 1
                                                  ? ''
                                                  : 's'}
                                              </>
                                            )}
                                          </p>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-1 shrink-0">
                                        {activePreviewSrc && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setExpandedPreviewIds((prev) => ({
                                                ...prev,
                                                [file.id]: !isPreviewExpanded,
                                              }))
                                            }
                                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-[11px] font-semibold text-[var(--ps-text)] hover:border-theme-primary transition-colors cursor-pointer"
                                          >
                                            {isPreviewExpanded ? (
                                              <>
                                                <EyeOff className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                                                <span>Hide</span>
                                              </>
                                            ) : (
                                              <>
                                                <Eye className="h-3.5 w-3.5 text-theme-primary" />
                                                <span>Preview</span>
                                              </>
                                            )}
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleRemoveLocalInstantFile(file.id)
                                          }
                                          aria-label="Remove file"
                                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-rose-500/10 hover:text-rose-600 transition-colors cursor-pointer"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    </div>

                                    {/* Unified Inline WYSIWYG Preview + Rotate / Paper-Locked Crop / Fit-Fill */}
                                    {activePreviewSrc && isPreviewExpanded && (
                                      <div data-testid={`print-file-preview-${idx}`}>
                                        <InlineDocumentPreview
                                          pdfUrl={activePreviewSrc}
                                          file={
                                            turnType === 'pdf'
                                              ? stagedInstantBlobsRef.current[file.id] || null
                                              : null
                                          }
                                          mimeType={
                                            previewMeta?.mimeType ||
                                            file.mime_type ||
                                            'application/pdf'
                                          }
                                          title={
                                            previewMeta?.originalFileName ||
                                            file.display_label_masked
                                          }
                                          totalPages={file.server_verified_pages}
                                          turnType={turnType}
                                          paperSize={canA3 ? cfg.paper_size : 'A4'}
                                          fitMode={cfg.fit_mode}
                                          onChangeFitMode={
                                            previewMeta?.isFromPhotos
                                              ? (nextFit) =>
                                                  updateFileConfig(file.id, {
                                                    fit_mode: nextFit,
                                                  })
                                              : undefined
                                          }
                                          selectedPages={
                                            isSingleImage ? undefined : selectedPagesList
                                          }
                                          onTogglePage={
                                            isSingleImage
                                              ? undefined
                                              : (pageNum) => {
                                                  const currentSet = new Set(
                                                    selectedPagesList
                                                  );
                                                  if (currentSet.has(pageNum)) {
                                                    if (currentSet.size <= 1) return;
                                                    currentSet.delete(pageNum);
                                                  } else {
                                                    currentSet.add(pageNum);
                                                  }
                                                  const nextRange =
                                                    formatSelectedPageNumbers(
                                                      Array.from(currentSet),
                                                      file.server_verified_pages
                                                    );
                                                  setTouchedRangeIds((prev) => ({
                                                    ...prev,
                                                    [file.id]: true,
                                                  }));
                                                  updateFileConfig(file.id, {
                                                    page_range: nextRange,
                                                    ...(currentSet.size < 2 &&
                                                    cfg.layout_mode === 'booklet'
                                                      ? {
                                                          layout_mode: 'standard',
                                                          pages_per_sheet: 1,
                                                        }
                                                      : {}),
                                                  });
                                                }
                                          }
                                          pageRotations={previewMeta?.pageRotations}
                                          pageCrops={previewMeta?.pageCrops}
                                          onRotatePage={(pageNum) =>
                                            handleRotatePageInFile(file.id, pageNum)
                                          }
                                          onChangePageCrop={(pageNum, nextCrop) =>
                                            handleChangePageCropInFile(
                                              file.id,
                                              pageNum,
                                              nextCrop
                                            )
                                          }
                                          sourcePhotoUrls={previewMeta?.sourcePhotoUrls}
                                          sourcePhotoRotations={
                                            previewMeta?.sourcePhotoRotations
                                          }
                                          onRemovePhoto={
                                            turnType === 'photo_batch'
                                              ? (photoIdx) =>
                                                  handleRemovePhotoFromBatch(
                                                    file.id,
                                                    photoIdx
                                                  )
                                              : undefined
                                          }
                                          onAddMorePhotos={
                                            previewMeta?.isFromPhotos
                                              ? () => {
                                                  appendPhotoTargetIdRef.current =
                                                    file.id;
                                                  appendPhotoInputRef.current?.click();
                                                }
                                              : undefined
                                          }
                                          isPhotoUpdating={Boolean(
                                            updatingPhotoBatchIds[file.id]
                                          )}
                                          onPasswordError={(msg) => setUploadError(msg)}
                                          onPageCountResolved={(cnt) =>
                                            handleResolvedPdfPages(file.id, cnt)
                                          }
                                        />
                                      </div>
                                    )}

                                    {/* Self-Contained Per-File Print Settings */}
                                    <div className="space-y-2.5 pt-2 border-t border-[var(--ps-border)]/70">
                                      {instantFiles.length >= 2 && (
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                            Print Settings
                                          </span>
                                          <button
                                            type="button"
                                            data-testid={`print-apply-all-${idx}`}
                                            onClick={() => {
                                              applySettingsToAllFiles(file.id);
                                              setAppliedAllFileId(file.id);
                                              window.setTimeout(() => {
                                                setAppliedAllFileId((cur) =>
                                                  cur === file.id ? null : cur
                                                );
                                              }, 1600);
                                            }}
                                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-theme-primary/35 bg-theme-primary/10 px-2.5 text-[11px] font-bold text-theme-primary hover:bg-theme-primary/15 transition-colors cursor-pointer"
                                          >
                                            {appliedAllFileId === file.id ? (
                                              <>
                                                <Check className="h-3 w-3" />
                                                <span>Applied to All</span>
                                              </>
                                            ) : (
                                              <span>Apply settings to all files</span>
                                            )}
                                          </button>
                                        </div>
                                      )}

                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                        {/* Ink / Color */}
                                        <div className="min-w-0 space-y-1">
                                          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                            Ink / Color
                                          </span>
                                          <div className="grid grid-cols-2 gap-1">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateFileConfig(file.id, {
                                                  color_mode: 'bw',
                                                })
                                              }
                                              className={`h-8 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                                                cfg.color_mode === 'bw'
                                                  ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                              }`}
                                            >
                                              B&amp;W
                                            </button>
                                            {canColor ? (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  updateFileConfig(file.id, {
                                                    color_mode: 'color',
                                                  })
                                                }
                                                className={`h-8 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                                                  cfg.color_mode === 'color'
                                                    ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                                }`}
                                              >
                                                Color
                                              </button>
                                            ) : (
                                              <div className="h-8 rounded-lg border border-dashed border-[var(--ps-border)] flex items-center justify-center text-[10px] text-[var(--ps-text-muted)] opacity-60">
                                                Color · N/A
                                              </div>
                                            )}
                                          </div>
                                        </div>

                                        {/* Print Sides (HIDDEN for single_image) */}
                                        {!isSingleImage && (
                                          <div className="min-w-0 space-y-1">
                                            <div className="flex items-center justify-between gap-1">
                                              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                                Print Sides
                                              </span>
                                              {isBookletActive && (
                                                <span className="text-[10px] font-semibold text-theme-primary">
                                                  Auto-Duplex
                                                </span>
                                              )}
                                            </div>
                                            <div className="grid grid-cols-2 gap-1">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  updateFileConfig(file.id, {
                                                    duplex: false,
                                                    layout_mode: 'standard',
                                                  })
                                                }
                                                className={`h-8 min-w-0 rounded-lg border px-1.5 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                                                  !cfg.duplex && !isBookletActive
                                                    ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                                }`}
                                              >
                                                Single-Sided
                                              </button>
                                              {canDuplex ? (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    updateFileConfig(file.id, {
                                                      duplex: true,
                                                    })
                                                  }
                                                  className={`h-8 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                                                    cfg.duplex || isBookletActive
                                                      ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                                  }`}
                                                >
                                                  Duplex
                                                </button>
                                              ) : (
                                                <div className="h-8 rounded-lg border border-dashed border-[var(--ps-border)] flex items-center justify-center text-[10px] text-[var(--ps-text-muted)] opacity-60">
                                                  Duplex · N/A
                                                </div>
                                              )}
                                            </div>
                                          </div>
                                        )}

                                        {/* Paper Size (A4 / A3) */}
                                        <div className="min-w-0 space-y-1">
                                          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                            Paper Size
                                          </span>
                                          <div className="grid grid-cols-2 gap-1">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateFileConfig(file.id, {
                                                  paper_size: 'A4',
                                                })
                                              }
                                              className={`h-8 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                                                cfg.paper_size === 'A4'
                                                  ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                              }`}
                                            >
                                              A4
                                            </button>
                                            {canA3 ? (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  updateFileConfig(file.id, {
                                                    paper_size: 'A3',
                                                  })
                                                }
                                                className={`h-8 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                                                  cfg.paper_size === 'A3'
                                                    ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                                }`}
                                              >
                                                A3
                                              </button>
                                            ) : (
                                              <div className="h-8 rounded-lg border border-dashed border-[var(--ps-border)] flex items-center justify-center text-[10px] text-[var(--ps-text-muted)] opacity-60">
                                                A3 · N/A
                                              </div>
                                            )}
                                          </div>
                                        </div>

                                        {/* Copies Stepper */}
                                        <div className="min-w-0 space-y-1">
                                          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                            Copies
                                          </span>
                                          <div className="flex h-8 items-center justify-between rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateFileConfig(file.id, {
                                                  copies: Math.max(
                                                    1,
                                                    cfg.copies - 1
                                                  ),
                                                })
                                              }
                                              aria-label="Decrease copies"
                                              className="flex h-6 w-7 items-center justify-center rounded-md text-[var(--ps-text)] hover:bg-[var(--ps-bg)] cursor-pointer"
                                            >
                                              <Minus className="h-3.5 w-3.5" />
                                            </button>
                                            <span className="font-mono text-xs font-bold text-[var(--ps-text)] tabular-nums">
                                              {cfg.copies}
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateFileConfig(file.id, {
                                                  copies: Math.min(
                                                    200,
                                                    cfg.copies + 1
                                                  ),
                                                })
                                              }
                                              aria-label="Increase copies"
                                              className="flex h-6 w-7 items-center justify-center rounded-md text-[var(--ps-text)] hover:bg-[var(--ps-bg)] cursor-pointer"
                                            >
                                              <Plus className="h-3.5 w-3.5" />
                                            </button>
                                          </div>
                                        </div>

                                        {/* Pages per Sheet + Booklet (HIDDEN for single_image) */}
                                        {!isSingleImage && (
                                          <div className="min-w-0 space-y-1 sm:col-span-2">
                                            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                              Pages / Sheet
                                            </span>
                                            <div className="grid grid-cols-4 gap-1">
                                              {([1, 2, 4] as PagesPerSheetOption[]).map(
                                                (nup) => (
                                                  <button
                                                    key={nup}
                                                    type="button"
                                                    onClick={() =>
                                                      updateFileConfig(file.id, {
                                                        pages_per_sheet: nup,
                                                        layout_mode: 'standard',
                                                      })
                                                    }
                                                    className={`h-8 min-w-0 rounded-lg border px-1 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer tabular-nums ${
                                                      !isBookletActive &&
                                                      cfg.pages_per_sheet === nup
                                                        ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                                    }`}
                                                  >
                                                    {nup}-up
                                                  </button>
                                                )
                                              )}
                                              <button
                                                type="button"
                                                disabled={
                                                  !canDuplex || selectedCount < 2
                                                }
                                                data-testid={`print-file-booklet-${idx}`}
                                                onClick={() =>
                                                  updateFileConfig(file.id, {
                                                    layout_mode: 'booklet',
                                                    duplex: true,
                                                    pages_per_sheet: 2,
                                                  })
                                                }
                                                className={`inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-lg border px-1 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                                  isBookletActive
                                                    ? 'border-indigo-500 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                                }`}
                                              >
                                                <BookOpen className="h-3 w-3 shrink-0" />
                                                <span>Booklet</span>
                                              </button>
                                            </div>
                                            {isBookletActive && (
                                              <p
                                                data-testid={`print-file-booklet-note-${idx}`}
                                                className="rounded-lg border border-indigo-500/30 bg-indigo-500/8 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 tabular-nums"
                                              >
                                                Folded Booklet · 4 pages/sheet · Auto-Duplex (
                                                {bookletFoldedSheets} folded{' '}
                                                {bookletFoldedSheets === 1
                                                  ? 'sheet'
                                                  : 'sheets'}
                                                )
                                              </p>
                                            )}
                                          </div>
                                        )}

                                        {/* Pages to Print (HIDDEN for single_image) */}
                                        {!isSingleImage && (
                                          <div className="min-w-0 space-y-1 sm:col-span-2">
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                                Pages to Print
                                              </span>
                                              <span className="text-[10px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                                                {selectedCount} of{' '}
                                                {file.server_verified_pages} selected
                                              </span>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-1">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  updateFileConfig(file.id, {
                                                    page_range: 'all',
                                                  })
                                                }
                                                className={`h-8 shrink-0 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                                                  presetMode === 'all'
                                                    ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                                }`}
                                              >
                                                All Pages
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  updateFileConfig(file.id, {
                                                    page_range: 'odd',
                                                  })
                                                }
                                                className={`h-8 shrink-0 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                                                  presetMode === 'odd'
                                                    ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                                }`}
                                              >
                                                Odd
                                              </button>
                                              <button
                                                type="button"
                                                disabled={file.server_verified_pages < 2}
                                                onClick={() =>
                                                  updateFileConfig(file.id, {
                                                    page_range: 'even',
                                                  })
                                                }
                                                className={`h-8 shrink-0 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                                  presetMode === 'even'
                                                    ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                                }`}
                                              >
                                                Even
                                              </button>
                                              <input
                                                type="text"
                                                data-testid={`print-file-page-range-${idx}`}
                                                value={
                                                  presetMode === 'custom'
                                                    ? cfg.page_range
                                                    : ''
                                                }
                                                placeholder={`Custom e.g. 1-${Math.min(5, file.server_verified_pages)}, ${file.server_verified_pages}`}
                                                onChange={(e) => {
                                                  setTouchedRangeIds((prev) => ({
                                                    ...prev,
                                                    [file.id]: true,
                                                  }));
                                                  const val = e.target.value.replace(
                                                    /[^0-9,\-\s]/g,
                                                    ''
                                                  );
                                                  updateFileConfig(file.id, {
                                                    page_range:
                                                      val.trim() === '' ? 'all' : val,
                                                  });
                                                }}
                                                onBlur={() =>
                                                  setTouchedRangeIds((prev) => ({
                                                    ...prev,
                                                    [file.id]: true,
                                                  }))
                                                }
                                                className="h-8 flex-1 min-w-[130px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-medium text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-1 focus:ring-theme-primary"
                                              />
                                            </div>
                                            {touchedRangeIds[file.id] &&
                                              pageRangeInlineError && (
                                                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                                                  {pageRangeInlineError}
                                                </p>
                                              )}
                                          </div>
                                        )}
                                      </div>

                                      {/* Finishing Add-ons (Capability-gated Spiral Binding, Lamination + Staple) */}
                                      <div className="space-y-1">
                                        <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                          Finishing Add-ons
                                        </span>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <button
                                            type="button"
                                            disabled={!canSpiralBinding}
                                            onClick={() =>
                                              updateFileConfig(file.id, {
                                                binding: !cfg.binding,
                                              })
                                            }
                                            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                              cfg.binding
                                                ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                            }`}
                                          >
                                            <Layers className="h-3.5 w-3.5" />
                                            <span>Spiral Binding</span>
                                            {profile?.rate_card.spiral_binding_inr ? (
                                              <span className="text-[10px] opacity-80 tabular-nums">
                                                +₹{profile.rate_card.spiral_binding_inr}
                                              </span>
                                            ) : null}
                                          </button>

                                          <button
                                            type="button"
                                            disabled={!canLamination}
                                            onClick={() =>
                                              updateFileConfig(file.id, {
                                                lamination: !cfg.lamination,
                                              })
                                            }
                                            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                              cfg.lamination
                                                ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                            }`}
                                          >
                                            <ShieldCheck className="h-3.5 w-3.5" />
                                            <span>Lamination</span>
                                            {profile?.rate_card
                                              .lamination_per_sheet_inr ? (
                                              <span className="text-[10px] opacity-80 tabular-nums">
                                                +₹
                                                {
                                                  profile.rate_card
                                                    .lamination_per_sheet_inr
                                                }
                                                /sh
                                              </span>
                                            ) : null}
                                          </button>

                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateFileConfig(file.id, {
                                                staple: !cfg.staple,
                                              })
                                            }
                                            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                                              cfg.staple
                                                ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                            }`}
                                          >
                                            <Check className="h-3.5 w-3.5" />
                                            <span>Staple</span>
                                            {profile?.rate_card.staple_inr ? (
                                              <span className="text-[10px] opacity-80 tabular-nums">
                                                +₹{profile.rate_card.staple_inr}
                                              </span>
                                            ) : null}
                                          </button>
                                        </div>
                                      </div>

                                      {/* Per-file note */}
                                      <div className="space-y-1">
                                        <label
                                          htmlFor={`file-note-${file.id}`}
                                          className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]"
                                        >
                                          File Note (Optional)
                                        </label>
                                        <input
                                          id={`file-note-${file.id}`}
                                          type="text"
                                          data-testid={`print-file-note-${idx}`}
                                          value={cfg.file_note}
                                          onChange={(e) =>
                                            updateFileConfig(file.id, {
                                              file_note: e.target.value.slice(0, 300),
                                            })
                                          }
                                          placeholder={
                                            isSingleImage
                                              ? 'Optional note — e.g. glossy photo finish, borderless'
                                              : 'Optional note for this document — e.g. print cover page in color, collate sets'
                                          }
                                          className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-1 focus:ring-theme-primary"
                                        />
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </section>

                        {/* 2. Handover Mode Selector */}
                        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                          <div className="flex items-center gap-2">
                            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-theme-primary/12 text-theme-primary">
                              <Package className="h-4 w-4" />
                            </div>
                            <h2 className="text-sm font-bold text-[var(--ps-text)]">
                              2. Handover &amp; Collection
                            </h2>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              data-testid="handover-walk-in"
                              onClick={() => setHandoverMode('walk_in_pickup')}
                              className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                                handoverMode === 'walk_in_pickup'
                                  ? 'border-theme-primary bg-theme-primary/8'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)]'
                              }`}
                            >
                              <Store className="h-4 w-4 text-theme-primary shrink-0 mt-0.5" />
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-xs font-bold text-[var(--ps-text)]">
                                  Walk-In Pickup
                                </p>
                                <p className="text-[11px] text-[var(--ps-text-muted)]">
                                  Collect at the shop counter using your 4-digit OTP.
                                </p>
                              </div>
                            </button>

                            <button
                              type="button"
                              disabled={!supportsPickNDropDelivery}
                              data-testid="handover-pick-n-drop"
                              onClick={() => {
                                if (supportsPickNDropDelivery) {
                                  setHandoverMode('pick_n_drop');
                                }
                              }}
                              className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors ${
                                !supportsPickNDropDelivery
                                  ? 'border-[var(--ps-border)] bg-[var(--ps-bg)] opacity-55 cursor-not-allowed'
                                  : handoverMode === 'pick_n_drop'
                                    ? 'border-theme-primary bg-theme-primary/8 cursor-pointer'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] cursor-pointer'
                              }`}
                            >
                              <Truck className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-xs font-bold text-[var(--ps-text)]">
                                  Deliver via Pick N Drop
                                </p>
                                <p className="text-[11px] text-[var(--ps-text-muted)]">
                                  {supportsPickNDropDelivery
                                    ? 'Protected UPI + sealed rider handover once ready.'
                                    : 'Walk-in counter pickup only at this location.'}
                                </p>
                              </div>
                            </button>
                          </div>

                          {handoverMode === 'walk_in_pickup' &&
                            profile?.pickup_instructions && (
                              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 flex items-start gap-2 text-xs text-[var(--ps-text-muted)]">
                                <Info className="h-3.5 w-3.5 text-theme-primary shrink-0 mt-0.5" />
                                <span>
                                  <strong className="text-[var(--ps-text)]">
                                    Pickup note:
                                  </strong>{' '}
                                  {profile.pickup_instructions}
                                </span>
                              </div>
                            )}

                          {handoverMode === 'pick_n_drop' && (
                            <div className="space-y-3">
                              <PrintPndDeliveryPicker
                                shopLat={listing.lat}
                                shopLng={listing.lng}
                                shopTitle={listing.title}
                                shopLocality={listing.locality}
                                hubId={listing.hub_id}
                                value={pndDeliveryPreview}
                                onChange={setPndDeliveryPreview}
                              />

                              {canSealedEnvelope && (
                                <label className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 cursor-pointer">
                                  <div className="min-w-0">
                                    <p className="text-xs font-bold text-[var(--ps-text)]">
                                      Sealed Privacy Envelope
                                    </p>
                                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                                      Shop seals your printed pages in an opaque envelope before rider handover
                                      {profile?.rate_card.sealed_envelope_inr
                                        ? ` (+₹${profile.rate_card.sealed_envelope_inr})`
                                        : ''}
                                    </p>
                                  </div>
                                  <input
                                    type="checkbox"
                                    checked={sealedEnvelope}
                                    onChange={(e) =>
                                      setSealedEnvelope(e.target.checked)
                                    }
                                    className="h-4 w-4 rounded accent-[var(--color-primary)] cursor-pointer"
                                  />
                                </label>
                              )}
                            </div>
                          )}

                          {/* Optional Order-Wide Note */}
                          <div className="space-y-1 pt-0.5">
                            <label
                              htmlFor="print-instant-instructions"
                              className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]"
                            >
                              Overall Order Note (Optional)
                            </label>
                            <input
                              id="print-instant-instructions"
                              type="text"
                              data-testid="print-instant-instructions"
                              value={instantInstructions}
                              onChange={(e) =>
                                setInstantInstructions(e.target.value.slice(0, 900))
                              }
                              placeholder="Any handover or packing note for the shop counter (optional)"
                              className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-1 focus:ring-theme-primary"
                            />
                          </div>
                        </section>
                      </div>

                      {/* Right Column: Live Immutable Quote & Dual-Rail Payment Card */}
                      <aside
                        ref={checkoutAsideRef}
                        id="print-review-checkout"
                        className={
                          embedded
                            ? 'w-full min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4'
                            : 'rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4 lg:sticky lg:top-[128px]'
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="text-sm font-bold text-[var(--ps-text)]">
                            Live Quote &amp; Payment
                          </h2>
                          {profile && (
                            <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                              Rate v{quoteSnapshot?.pricing_version ?? profile.pricing_version}
                            </span>
                          )}
                        </div>

                        {instantFiles.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 text-center space-y-1.5">
                            <Printer className="mx-auto h-5 w-5 text-[var(--ps-text-muted)]" />
                            <p className="text-xs font-semibold text-[var(--ps-text)]">
                              Upload a document to calculate live price
                            </p>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Exact server-verified page count and shop rate card apply automatically.
                            </p>
                          </div>
                        ) : isQuoting && !quoteSnapshot ? (
                          <div className="flex items-center justify-center gap-2 py-6 text-xs font-semibold text-[var(--ps-text-muted)]">
                            <Loader2 className="h-4 w-4 animate-spin text-theme-primary" />
                            <span>Calculating server quote...</span>
                          </div>
                        ) : quoteError ? (
                          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                            <span>{quoteError}</span>
                          </div>
                        ) : quoteSnapshot ? (
                          <div className="space-y-3.5">
                            {/* Itemized Breakdown */}
                            <div className="space-y-1.5 text-xs">
                              {quoteSnapshot.files.map((item) => (
                                <div
                                  key={item.file_id}
                                  className="flex items-center justify-between gap-2 text-[var(--ps-text-muted)]"
                                >
                                  <span className="truncate">
                                    {item.display_label_masked} ({item.copies}× ·{' '}
                                    {item.options.color_mode === 'color'
                                      ? 'Color'
                                      : 'B&W'}
                                    )
                                  </span>
                                  <span className="font-mono font-semibold text-[var(--ps-text)] tabular-nums shrink-0">
                                    {formatInr(item.line_total_inr)}
                                  </span>
                                </div>
                              ))}

                              {quoteSnapshot.bulk_discount_inr > 0 && (
                                <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400">
                                  <span>
                                    Bulk Discount ({quoteSnapshot.bulk_discount_percent}%)
                                  </span>
                                  <span className="font-mono font-semibold tabular-nums">
                                    -{formatInr(quoteSnapshot.bulk_discount_inr)}
                                  </span>
                                </div>
                              )}

                              {quoteSnapshot.sealed_envelope_fee_inr > 0 && (
                                <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                                  <span>Sealed Privacy Envelope</span>
                                  <span className="font-mono font-semibold text-[var(--ps-text)] tabular-nums">
                                    {formatInr(
                                      quoteSnapshot.sealed_envelope_fee_inr
                                    )}
                                  </span>
                                </div>
                              )}

                              {quoteSnapshot.min_order_adjustment_inr > 0 && (
                                <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                                  <span>Minimum Order Adjustment</span>
                                  <span className="font-mono font-semibold text-[var(--ps-text)] tabular-nums">
                                    {formatInr(
                                      quoteSnapshot.min_order_adjustment_inr
                                    )}
                                  </span>
                                </div>
                              )}

                              {quoteSnapshot.platform_fee_inr > 0 && (
                                <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                                  <span>Platform Fee</span>
                                  <span className="font-mono font-semibold text-[var(--ps-text)] tabular-nums">
                                    {formatInr(quoteSnapshot.platform_fee_inr)}
                                  </span>
                                </div>
                              )}

                              <div className="flex items-center justify-between border-t border-[var(--ps-border)] pt-2.5">
                                <div>
                                  <span className="text-xs font-bold text-[var(--ps-text)] block">
                                    Total Payable
                                  </span>
                                  <span className="text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                                    {quoteSnapshot.total_physical_sheets} sheets ·{' '}
                                    {quoteSnapshot.total_selected_pages} pages
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {isQuoting && (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin text-theme-primary" />
                                  )}
                                  <span
                                    data-testid="print-quote-total"
                                    className="font-mono text-lg font-extrabold text-[var(--ps-text)] tabular-nums"
                                  >
                                    {formatInr(quoteSnapshot.total_amount_inr)}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Dual-Rail Payment Picker */}
                            <div className="space-y-2 border-t border-[var(--ps-border)] pt-3">
                              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                Payment Method
                              </p>

                              {forcedEscrow ? (
                                <div
                                  data-testid="print-forced-escrow-notice"
                                  className="rounded-xl border border-theme-primary/35 bg-theme-primary/8 p-3 space-y-1 text-xs"
                                >
                                  <div className="flex items-center gap-1.5 font-bold text-theme-primary">
                                    <Lock className="h-3.5 w-3.5" />
                                    <span>DD oodle Protected UPI</span>
                                  </div>
                                  <p className="text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                                    {forcedEscrowReason ||
                                      'Protected UPI payment is required for this order.'}
                                  </p>
                                </div>
                              ) : (
                                <div className="space-y-1.5">
                                  {allowedRails.includes('direct_counter') && (
                                    <button
                                      type="button"
                                      data-testid="rail-direct-counter"
                                      onClick={() =>
                                        setSelectedRail('direct_counter')
                                      }
                                      className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                                        selectedRail === 'direct_counter'
                                          ? 'border-theme-primary bg-theme-primary/10 text-[var(--ps-text)] font-bold'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] font-medium'
                                      }`}
                                    >
                                      <span className="flex items-center gap-2">
                                        <Store className="h-3.5 w-3.5 text-theme-primary shrink-0" />
                                        <span>Pay at Counter</span>
                                      </span>
                                      <span className="text-[10px] opacity-80">
                                        Direct
                                      </span>
                                    </button>
                                  )}

                                  {allowedRails.includes('direct_shop_upi') &&
                                    profile?.payment_policy.shop_upi_id && (
                                      <button
                                        type="button"
                                        data-testid="rail-direct-shop-upi"
                                        onClick={() =>
                                          setSelectedRail('direct_shop_upi')
                                        }
                                        className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                                          selectedRail === 'direct_shop_upi'
                                            ? 'border-theme-primary bg-theme-primary/10 text-[var(--ps-text)] font-bold'
                                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] font-medium'
                                        }`}
                                      >
                                        <span className="flex items-center gap-2">
                                          <QrCode className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                                          <span>Direct Shop UPI</span>
                                        </span>
                                        <span className="text-[10px] opacity-80">
                                          Direct
                                        </span>
                                      </button>
                                    )}

                                  {allowedRails.includes('platform_escrow') && (
                                    <button
                                      type="button"
                                      data-testid="rail-platform-escrow"
                                      onClick={() =>
                                        setSelectedRail('platform_escrow')
                                      }
                                      className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                                        selectedRail === 'platform_escrow'
                                          ? 'border-theme-primary bg-theme-primary/10 text-[var(--ps-text)] font-bold'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] font-medium'
                                      }`}
                                    >
                                      <span className="flex items-center gap-2">
                                        <ShieldCheck className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                                        <span>DD oodle Protected UPI</span>
                                      </span>
                                      <span className="text-[10px] opacity-80">
                                        Protected UPI
                                      </span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Privacy Guarantee Note */}
                            <div className="rounded-xl bg-[var(--ps-bg)] border border-[var(--ps-border)]/70 px-3 py-2 flex items-center gap-2 text-[11px] text-[var(--ps-text-muted)]">
                              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                              <span>
                                Files auto-deleted 48h after collection
                              </span>
                            </div>

                            <CheckoutPolicyAcceptance
                              listingTitle={listing.title}
                              listingPolicy={listingRefundPolicy}
                              items={[
                                {
                                  name: 'Print & Digital Order',
                                  use_custom_refund_policy: Boolean(
                                    (profile as unknown as Record<string, unknown>)
                                      ?.use_custom_refund_policy
                                  ),
                                  payment_refund_policy:
                                    typeof (
                                      profile as unknown as Record<string, unknown>
                                    )?.payment_refund_policy === 'string'
                                      ? String(
                                          (
                                            profile as unknown as Record<
                                              string,
                                              unknown
                                            >
                                          ).payment_refund_policy
                                        )
                                      : null,
                                },
                              ]}
                              isNonEscrow={
                                !forcedEscrow &&
                                selectedRail !== 'platform_escrow'
                              }
                              accepted={policyAccepted}
                              onAcceptedChange={setPolicyAccepted}
                            />

                            {submitError && (
                              <div
                                role="alert"
                                className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
                              >
                                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                                <span>{submitError}</span>
                              </div>
                            )}

                            {!isAuthenticated ? (
                              <button
                                type="button"
                                data-testid="print-submit-signin-btn"
                                onClick={openInPlaceAuthModal}
                                className="w-full h-9 rounded-xl bg-theme-primary text-theme-primary-foreground text-xs font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 transition-opacity cursor-pointer shadow-xs"
                              >
                                <Lock className="h-3.5 w-3.5" />
                                <span>
                                  Sign In to Submit · {formatInr(quoteSnapshot.total_amount_inr)}
                                </span>
                                <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={
                                  isSubmitting ||
                                  isQuoting ||
                                  (!forcedEscrow &&
                                    selectedRail !== 'platform_escrow' &&
                                    !policyAccepted)
                                }
                                data-testid="print-submit-order-btn"
                                onClick={() => void handleSubmitInstantOrder()}
                                className="w-full h-9 rounded-xl bg-theme-primary text-theme-primary-foreground text-xs font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-50 transition-opacity cursor-pointer shadow-xs"
                              >
                                {isSubmitting ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Wallet className="h-3.5 w-3.5" />
                                )}
                                <span>
                                  {isSubmitting
                                    ? uploadProgressText || 'Submitting Order...'
                                    : (forcedEscrow ||
                                          selectedRail === 'platform_escrow')
                                      ? `Proceed to Payment · ${formatInr(quoteSnapshot.total_amount_inr)}`
                                      : `Confirm Print Order · ${formatInr(quoteSnapshot.total_amount_inr)}`}
                                </span>
                              </button>
                            )}
                          </div>
                        ) : null}
                      </aside>
                    </div>
                  )}

                  {/* Sticky Bottom Summary Bar (live files · sheets · price + Order Print CTA) */}
                  {!instantConfirmation && instantFiles.length > 0 && (() => {
                    const totalSheets =
                      quoteSnapshot?.total_physical_sheets ??
                      totalSelectedPagesSummary;
                    return (
                      <div
                        data-testid="print-sticky-summary-bar"
                        className="sticky bottom-2 z-20 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 shadow-lg"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[var(--ps-text)] tabular-nums truncate">
                            {instantFiles.length}{' '}
                            {instantFiles.length === 1 ? 'file' : 'files'} ·{' '}
                            {totalSheets}{' '}
                            {totalSheets === 1 ? 'sheet' : 'sheets'} ·{' '}
                            {formatInr(quoteSnapshot?.total_amount_inr ?? 0)}
                          </p>
                          {handoverMode === 'pick_n_drop' && pndDeliveryPreview && (
                            <p className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums truncate">
                              Est. +{formatInr(pndDeliveryPreview.estimated_fee_inr)} PnD billed separately (~{pndDeliveryPreview.distance_km.toFixed(1)} km)
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          data-testid="print-sticky-review-btn"
                          onClick={() => {
                            if (!isAuthenticated) {
                              openInPlaceAuthModal();
                              return;
                            }
                            checkoutAsideRef.current?.scrollIntoView({
                              behavior: 'smooth',
                              block: 'start',
                            });
                          }}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-theme-primary-foreground hover:opacity-95 transition-opacity cursor-pointer"
                        >
                          <span>Order Print</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })()}
                </motion.div>
              ) : (
                /* =========================================================== */
                /* TAB B: CUSTOM DIGITAL & DESIGN JOB                          */
                /* =========================================================== */
                <motion.div
                  key="custom_digital"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                >
                  {customConfirmation ? (
                    <div
                      data-testid="print-custom-confirmation"
                      className="rounded-2xl border border-emerald-500/35 bg-[var(--ps-surface)] p-6 space-y-4"
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="h-6 w-6" />
                        </div>
                        <div className="space-y-1">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                            Order {customConfirmation.order_code}
                          </p>
                          <h2 className="text-base sm:text-lg font-bold text-[var(--ps-text)]">
                            Your files are with {listing.title}. They&apos;ll send you a price.
                          </h2>
                          <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                            You haven&apos;t paid anything, and nothing is printed until you say yes.
                          </p>
                        </div>
                      </div>

                      <ol
                        data-testid="print-custom-next-steps"
                        className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 text-xs text-[var(--ps-text)] leading-relaxed"
                      >
                        <li className="flex gap-2">
                          <span className="font-bold text-[var(--ps-accent)]">1.</span>
                          <span>The shop checks your files and replies with a price and a ready-by time.</span>
                        </li>
                        <li className="flex gap-2">
                          <span className="font-bold text-[var(--ps-accent)]">2.</span>
                          <span>You&apos;ll get a notification. Open <strong>My Activity → Print</strong> to see the quote.</span>
                        </li>
                        <li className="flex gap-2">
                          <span className="font-bold text-[var(--ps-accent)]">3.</span>
                          <span>If the price works for you, accept and pay. If not, decline — it costs you nothing.</span>
                        </li>
                      </ol>

                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <Link
                          href="/activity?tab=print"
                          data-testid="custom-open-activity-btn"
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-theme-primary-foreground hover:opacity-95 transition-opacity"
                        >
                          <span>Open My Activity</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomConfirmation(null);
                            setCustomOrderId(null);
                            setCustomFiles([]);
                            setCustomInstructions('');
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                        >
                          <span>Request Another Quote</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form
                      onSubmit={(e) => void handleSubmitCustomDigital(e)}
                      className={
                        embedded
                          ? 'w-full min-w-0 max-w-none rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4'
                          : 'rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4 max-w-2xl'
                      }
                    >
                      <div className="space-y-0.5">
                        <h2 className="text-sm font-bold text-[var(--ps-text)]">
                          Request a Custom Digital or Design Quote
                        </h2>
                        <p className="text-xs text-[var(--ps-text-muted)]">
                          Describe your design, typing, form-filling, or DTP requirement. The shop will send a clear price &amp; turnaround estimate before you pay.
                        </p>
                      </div>

                      <CustomSelectModal
                        label="Service Type"
                        testId="custom-digital-service-select"
                        value={customServiceSlug}
                        onChange={setCustomServiceSlug}
                        options={CUSTOM_DIGITAL_SERVICES}
                      />

                      <div className="space-y-1.5">
                        <label
                          htmlFor="custom-digital-instructions"
                          className="block text-xs font-semibold text-[var(--ps-text)]"
                        >
                          Job Instructions &amp; Details
                        </label>
                        <textarea
                          id="custom-digital-instructions"
                          data-testid="custom-digital-instructions"
                          rows={4}
                          required
                          value={customInstructions}
                          onChange={(e) => setCustomInstructions(e.target.value)}
                          placeholder="Example: Need a 6x3 ft flex banner design for a school annual function with Hindi & English text, needed by tomorrow 4 PM..."
                          className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-theme-primary resize-y"
                        />
                      </div>

                      {/* Optional Reference Upload */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--ps-text)]">
                            Reference Files (Optional)
                          </span>
                          <input
                            ref={customFileInputRef}
                            type="file"
                            accept="application/pdf,.pdf,image/*,.heic,.heif"
                            multiple
                            className="hidden"
                            onChange={(e) => {
                              // v26a: snapshot the LIVE FileList before resetting value,
                              // otherwise the async handler reads an emptied list.
                              const picked = e.target.files
                                ? Array.from(e.target.files)
                                : [];
                              e.target.value = '';
                              void handleCustomFilesSelected(picked);
                            }}
                          />
                          <button
                            type="button"
                            disabled={isUploadingCustom}
                            onClick={() => customFileInputRef.current?.click()}
                            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                          >
                            {isUploadingCustom ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-theme-primary" />
                            ) : (
                              <FileUp className="h-3.5 w-3.5 text-theme-primary" />
                            )}
                            <span>
                              {isUploadingCustom
                                ? 'Uploading...'
                                : 'Attach PDF / Photo'}
                            </span>
                          </button>
                        </div>

                        {customUploadError && (
                          <p className="text-xs text-rose-600 dark:text-rose-400">
                            {customUploadError}
                          </p>
                        )}

                        {stagedCustomPreviews.length > 0 && (
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                            {stagedCustomPreviews.map((staged) => (
                              <div
                                key={staged.tempId}
                                className="rounded-xl border border-theme-primary/30 bg-[var(--ps-bg)] p-2 space-y-1.5"
                              >
                                {staged.isImage ? (
                                  <div className="h-20 w-full overflow-hidden rounded-lg bg-[var(--ps-surface)]">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={staged.objectUrl}
                                      alt={staged.fileName}
                                      className="h-full w-full object-cover"
                                    />
                                  </div>
                                ) : (
                                  <div className="flex h-20 w-full flex-col items-center justify-center gap-1 rounded-lg bg-[var(--ps-surface)] text-[var(--ps-text-muted)]">
                                    <FileText className="h-5 w-5 text-theme-primary" />
                                    <span className="text-[10px] font-semibold">
                                      PDF · {staged.detectedPages || 1} pg
                                    </span>
                                  </div>
                                )}
                                <p className="truncate text-[10px] font-semibold text-[var(--ps-text)]">
                                  {staged.fileName}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}

                        {customFiles.length > 0 && (
                          <div className="space-y-2">
                            {customFiles.map((cf) => {
                              const cfPreview = customFilePreviewMap[cf.id];
                              const cfSrc =
                                cfPreview?.localUrl || cfPreview?.signedUrl || null;
                              const cfExpanded =
                                expandedCustomPreviewIds[cf.id] !== false;
                              return (
                                <div
                                  key={cf.id}
                                  className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 space-y-2 text-xs"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="flex items-center gap-2 font-semibold text-[var(--ps-text)] truncate">
                                      <FileCheck2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                                      <span className="truncate">
                                        {cfPreview?.originalFileName ||
                                          cf.display_label_masked}
                                      </span>
                                    </span>
                                    <div className="flex items-center gap-2 shrink-0">
                                      <span className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                                        {formatBytes(cf.file_size_bytes)} ·{' '}
                                        {cf.server_verified_pages}p
                                      </span>
                                      {cfSrc && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setExpandedCustomPreviewIds((prev) => ({
                                              ...prev,
                                              [cf.id]: !cfExpanded,
                                            }))
                                          }
                                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-[10px] font-semibold text-[var(--ps-text)] cursor-pointer"
                                        >
                                          {cfExpanded ? (
                                            <EyeOff className="h-3 w-3" />
                                          ) : (
                                            <Eye className="h-3 w-3 text-theme-primary" />
                                          )}
                                          <span>{cfExpanded ? 'Hide' : 'Preview'}</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {cfSrc && cfExpanded && (
                                    <InlineDocumentPreview
                                      pdfUrl={cfSrc}
                                      file={stagedCustomBlobsRef.current[cf.id] || null}
                                      mimeType={
                                        cfPreview?.mimeType ||
                                        cf.mime_type ||
                                        'application/pdf'
                                      }
                                      title={
                                        cfPreview?.originalFileName ||
                                        cf.display_label_masked
                                      }
                                      totalPages={cf.server_verified_pages}
                                      sourcePhotoUrls={cfPreview?.sourcePhotoUrls}
                                      sourcePhotoRotations={
                                        cfPreview?.sourcePhotoRotations
                                      }
                                      compact
                                    />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {customSubmitError && (
                        <div
                          role="alert"
                          className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
                        >
                          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                          <span>{customSubmitError}</span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-[11px] text-[var(--ps-text-muted)]">
                          Files auto-deleted 48h after completion.
                        </span>
                        {!isAuthenticated ? (
                          <button
                            type="button"
                            onClick={openInPlaceAuthModal}
                            data-testid="custom-submit-signin-btn"
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-theme-primary-foreground hover:opacity-95 transition-opacity cursor-pointer"
                          >
                            <Lock className="h-3.5 w-3.5" />
                            <span>Sign In to Request Quote</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <button
                            type="submit"
                            disabled={isSubmittingCustom}
                            data-testid="custom-submit-quote-btn"
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-theme-primary-foreground hover:opacity-95 disabled:opacity-50 transition-opacity cursor-pointer"
                          >
                            {isSubmittingCustom ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Sparkles className="h-4 w-4" />
                            )}
                            <span>
                              {isSubmittingCustom
                                ? 'Sending Request...'
                                : 'Request Shop Quote'}
                            </span>
                          </button>
                        )}
                      </div>
                    </form>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* Universal Dual-Mode Payment Modal (Portaled at z-[90]+) */}
      <UniversalPaymentModal
        open={Boolean(activePaymentIntent)}
        intent={activePaymentIntent}
        upiId={escrowUpiOverride.upiId || paymentConfig.upi_id}
        upiPayeeName={
          escrowUpiOverride.payeeName || paymentConfig.upi_payee_name
        }
        title={
          handoverMode === 'pick_n_drop'
            ? 'Print Order + Pick N Drop Protected UPI'
            : 'Print & Digital Order Protected UPI'
        }
        subtitle={`${listing.title} · DD oodle Protected UPI`}
        onSubmitted={() => {
          setActivePaymentIntent(null);
          if (pendingEscrowOrder) {
            setInstantConfirmation({
              order: pendingEscrowOrder.order,
              collectionOtp: pendingEscrowOrder.collectionOtp,
              paymentRail: 'platform_escrow',
              shopUpi: null,
              escrowPaid: true,
            });
            setPendingEscrowOrder(null);
          }
        }}
        onClose={() => {
          setActivePaymentIntent(null);
        }}
      />
    </div>
  );
}

export default PrintOrderClient;
