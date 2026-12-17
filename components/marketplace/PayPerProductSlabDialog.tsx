'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  IndianRupee,
  Loader2,
  Package,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import {
  PayPerCheckoutModal,
  type PayPerCheckoutSuccessPayload,
} from '@/components/monetization/PayPerCheckoutModal';
import {
  DEFAULT_PAY_PER_CONFIGS,
  evaluateOwnerQuotaStatus,
  fetchPayPerPricingConfig,
  summarizePayPerIncludedFeatures,
  type OwnerQuotaEvaluation,
  type PayPerDurationSlab,
  type PayPerPricingConfig,
} from '@/lib/monetization/pay-per';
import {
  getProductPhotoPolicyInfo,
  isProductPhotoRequired,
  MARKETPLACE_PRODUCT_CATEGORY_OPTIONS,
  MARKETPLACE_PRODUCT_UNIT_OPTIONS,
  P2P_CONDITION_OPTIONS,
} from '@/lib/marketplace/photo-policy';
import { compressImageWithPreset } from '@/lib/media/image-compressor';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useAuth } from '@/lib/store';
import {
  formatInr,
  isRealHubUuid,
} from '@/components/marketplace/commerce-hub-types';

export interface PayPerProductSlabDialogProps {
  open: boolean;
  onClose: () => void;
  activeHubId: string | null;
  activeHubName: string;
  onProductPosted?: () => void;
}

interface OwnedListingOption {
  id: string;
  title: string;
  locality: string;
  hubId: string | null;
  categoryTag: string;
}

interface UploadedPhotoItem {
  url: string;
  path: string | null;
}

interface CheckoutDraftState {
  id: string;
  title: string;
  durationDays: number;
}

type DialogStep = 'slabs' | 'details' | 'success';

const INDIVIDUAL_SELLER_VALUE = '__individual_seller__';

export function PayPerProductSlabDialog({
  open,
  onClose,
  activeHubId,
  activeHubName,
  onProductPosted,
}: PayPerProductSlabDialogProps) {
  const isHydrated = useHydrated();
  const { user } = useAuth();
  const isSignedIn = Boolean(user?.id);

  // Live config & owner quota state
  const [config, setConfig] = useState<PayPerPricingConfig>(
    DEFAULT_PAY_PER_CONFIGS.marketplace_item
  );
  const [isLoadingMeta, setIsLoadingMeta] = useState<boolean>(false);
  const [quota, setQuota] = useState<OwnerQuotaEvaluation | null>(null);
  const [ownedListings, setOwnedListings] = useState<OwnedListingOption[]>([]);

  // Flow & slab selection
  const [step, setStep] = useState<DialogStep>('slabs');
  const [selectedSlabId, setSelectedSlabId] = useState<string>('');
  const [checkoutDraft, setCheckoutDraft] =
    useState<CheckoutDraftState | null>(null);
  const [completedPayload, setCompletedPayload] =
    useState<PayPerCheckoutSuccessPayload | null>(null);

  // Compact product form state (Step 2)
  const [sellerTarget, setSellerTarget] = useState<string>(
    INDIVIDUAL_SELLER_VALUE
  );
  const [title, setTitle] = useState<string>('');
  const [priceInput, setPriceInput] = useState<string>('');
  const [unit, setUnit] = useState<string>('pc');
  const [category, setCategory] = useState<string>('Groceries & Staples');
  const [condition, setCondition] = useState<string>('Brand New');
  const [description, setDescription] = useState<string>('');
  const [photos, setPhotos] = useState<UploadedPhotoItem[]>([]);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Validation timing state (errors only after touch/blur or submit)
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState<boolean>(false);
  const [isSubmittingDraft, setIsSubmittingDraft] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [needsStorefrontHint, setNeedsStorefrontHint] =
    useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uncommittedPathsRef = useRef<string[]>([]);

  const discardUncommittedUploads = useCallback(async (paths: string[]) => {
    const cleanPaths = paths.filter((p) => typeof p === 'string' && p.trim());
    if (cleanPaths.length === 0) return;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      await fetch('/api/media/discard-temp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ paths: cleanPaths }),
      });
    } catch {
      // Best-effort temp cleanup
    }
  }, []);

  const resetFormState = useCallback(() => {
    setStep('slabs');
    setTitle('');
    setPriceInput('');
    setUnit('pc');
    setCategory('Groceries & Staples');
    setCondition('Brand New');
    setDescription('');
    setPhotos([]);
    setUploadError(null);
    setTouched({});
    setSubmitAttempted(false);
    setSubmitError(null);
    setNeedsStorefrontHint(false);
    setCheckoutDraft(null);
    setCompletedPayload(null);
  }, []);

  const handleClose = useCallback(() => {
    if (uncommittedPathsRef.current.length > 0) {
      const toDiscard = [...uncommittedPathsRef.current];
      uncommittedPathsRef.current = [];
      void discardUncommittedUploads(toDiscard);
    }
    resetFormState();
    onClose();
  }, [discardUncommittedUploads, onClose, resetFormState]);

  // Lock body scroll & Escape/Android-back when this sheet is active (defer to PayPerCheckoutModal while open)
  useModalLock(open && !checkoutDraft, handleClose);

  // Hydrate live Pay-Per slabs + user quota + owned shops when opened
  useEffect(() => {
    if (!open) return;
    let active = true;

    const loadDialogMeta = async () => {
      setIsLoadingMeta(true);
      try {
        const liveConfig = await fetchPayPerPricingConfig('marketplace_item');
        if (!active) return;
        setConfig(liveConfig);

        const slabs =
          liveConfig.duration_slabs.length > 0
            ? liveConfig.duration_slabs
            : DEFAULT_PAY_PER_CONFIGS.marketplace_item.duration_slabs;
        const preferred =
          slabs.find((s) => s.is_default || s.is_popular) || slabs[0];
        if (preferred) {
          setSelectedSlabId(preferred.id);
        }

        if (user?.id && isSupabaseConfigured()) {
          const [quotaEval, listingsRes] = await Promise.all([
            evaluateOwnerQuotaStatus(user.id, 'marketplace_item'),
            supabase
              .from('listings')
              .select('id, title, locality, hub_id, category, subcategory')
              .eq('owner_id', user.id)
              .neq('status', 'archived')
              .order('created_at', { ascending: false })
              .limit(25),
          ]);
          if (!active) return;
          setQuota(quotaEval);

          const parsedListings: OwnedListingOption[] =
            !listingsRes.error && Array.isArray(listingsRes.data)
              ? (listingsRes.data as Array<Record<string, unknown>>)
                  .filter((r) => typeof r.id === 'string' && r.id)
                  .map((r) => ({
                    id: String(r.id),
                    title: String(r.title || 'My Shop').trim(),
                    locality: String(r.locality || activeHubName).trim(),
                    hubId: typeof r.hub_id === 'string' ? r.hub_id : null,
                    categoryTag: [r.category, r.subcategory]
                      .filter(
                        (v): v is string => typeof v === 'string' && Boolean(v)
                      )
                      .join(' '),
                  }))
              : [];
          setOwnedListings(parsedListings);
          if (parsedListings.length > 0) {
            setSellerTarget(parsedListings[0].id);
          } else {
            setSellerTarget(INDIVIDUAL_SELLER_VALUE);
          }
        } else {
          setQuota(null);
          setOwnedListings([]);
          setSellerTarget(INDIVIDUAL_SELLER_VALUE);
        }
      } catch {
        // Keep safe defaults
      } finally {
        if (active) setIsLoadingMeta(false);
      }
    };

    void loadDialogMeta();
    return () => {
      active = false;
    };
  }, [open, user?.id, activeHubName]);

  const slabs: PayPerDurationSlab[] = useMemo(() => {
    return config.duration_slabs.length > 0
      ? config.duration_slabs
      : DEFAULT_PAY_PER_CONFIGS.marketplace_item.duration_slabs;
  }, [config.duration_slabs]);

  const bestValueSlabId = useMemo(() => {
    const popular = slabs.find((s) => s.is_popular);
    if (popular) return popular.id;
    if (slabs.length <= 1) return null;
    let best: PayPerDurationSlab | null = null;
    let bestPerDay = Number.POSITIVE_INFINITY;
    for (const s of slabs) {
      if (s.days <= 0) continue;
      const perDay = s.price_inr / s.days;
      if (perDay < bestPerDay) {
        bestPerDay = perDay;
        best = s;
      }
    }
    return best?.id || null;
  }, [slabs]);

  const selectedSlab: PayPerDurationSlab = useMemo(() => {
    return (
      slabs.find((s) => s.id === selectedSlabId) ||
      slabs.find((s) => s.is_default || s.is_popular) ||
      slabs[0]
    );
  }, [slabs, selectedSlabId]);

  const includedFeatureChips = useMemo(
    () =>
      summarizePayPerIncludedFeatures(
        'marketplace_item',
        config.included_features
      ),
    [config.included_features]
  );

  const hasOwnerPlanQuota = Boolean(
    isSignedIn && quota?.hasRemainingQuota && ownedListings.length > 0
  );

  const selectedOwnedListing = useMemo(
    () => ownedListings.find((l) => l.id === sellerTarget) || null,
    [ownedListings, sellerTarget]
  );

  const isIndividualSeller =
    sellerTarget === INDIVIDUAL_SELLER_VALUE || !selectedOwnedListing;

  const photoPolicy = useMemo(
    () =>
      getProductPhotoPolicyInfo({
        isIndividualSeller,
        category,
        shopCategoryTag: selectedOwnedListing?.categoryTag || null,
      }),
    [isIndividualSeller, category, selectedOwnedListing?.categoryTag]
  );

  const maxPhotosAllowed =
    config.included_features?.max_photos === null
      ? 8
      : Math.max(1, Math.min(8, config.included_features?.max_photos ?? 6));

  const sellerTargetOptions: CustomSelectOption[] = useMemo(() => {
    const opts: CustomSelectOption[] = ownedListings.map((l) => ({
      value: l.id,
      label: l.title,
      description: l.locality,
    }));
    opts.push({
      value: INDIVIDUAL_SELLER_VALUE,
      label: 'Individual / Personal Seller',
      description: 'Standalone item post (photo required)',
    });
    return opts;
  }, [ownedListings]);

  const categorySelectOptions: CustomSelectOption[] = useMemo(
    () =>
      MARKETPLACE_PRODUCT_CATEGORY_OPTIONS.map((opt) => ({
        value: opt.value,
        label: opt.label,
        description:
          opt.group === 'visual'
            ? 'Photo required'
            : isIndividualSeller
              ? 'Photo required for individual sellers'
              : 'Photo optional for local shops',
      })),
    [isIndividualSeller]
  );

  const unitSelectOptions: CustomSelectOption[] = useMemo(
    () =>
      MARKETPLACE_PRODUCT_UNIT_OPTIONS.map((opt) => ({
        value: opt.value,
        label: opt.label,
        triggerLabel: `/${opt.value}`,
      })),
    []
  );

  const conditionSelectOptions: CustomSelectOption[] = useMemo(
    () =>
      P2P_CONDITION_OPTIONS.map((opt) => ({
        value: opt.value,
        label: opt.label,
      })),
    []
  );

  const fieldErrors = useMemo(() => {
    const errors: Record<string, string> = {};
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      errors.title = 'Enter a product name.';
    } else if (trimmedTitle.length < 3) {
      errors.title = 'Product name must be at least 3 characters.';
    }

    const parsedPrice = Number(priceInput);
    if (
      !priceInput.trim() ||
      !Number.isFinite(parsedPrice) ||
      parsedPrice <= 0
    ) {
      errors.price = 'Enter a valid price greater than ₹0.';
    }

    const requiresPhoto = isProductPhotoRequired({
      isIndividualSeller,
      category,
      shopCategoryTag: selectedOwnedListing?.categoryTag || null,
    });
    if (requiresPhoto && photos.length === 0) {
      errors.photos = photoPolicy.helperText;
    }

    return errors;
  }, [
    title,
    priceInput,
    isIndividualSeller,
    category,
    selectedOwnedListing?.categoryTag,
    photos.length,
    photoPolicy.helperText,
  ]);

  const validationErrorList = useMemo(
    () => Object.values(fieldErrors),
    [fieldErrors]
  );

  const handlePhotoFilesSelected = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      setUploadError(null);

      const remainingSlots = Math.max(0, maxPhotosAllowed - photos.length);
      if (remainingSlots === 0) {
        setUploadError(`Maximum ${maxPhotosAllowed} photos allowed.`);
        return;
      }

      const files = Array.from(fileList).slice(0, remainingSlots);
      setIsUploadingPhoto(true);
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;

        for (const rawFile of files) {
          if (!rawFile.type.startsWith('image/')) {
            setUploadError('Please upload JPG, PNG, or WebP images only.');
            continue;
          }

          const compressed = await compressImageWithPreset(rawFile, 'gallery');
          const fd = new FormData();
          fd.append('file', compressed.file);
          fd.append('entityType', 'product_image');
          const uploadHubId =
            selectedOwnedListing?.hubId ||
            (isRealHubUuid(activeHubId) ? activeHubId : null);
          if (uploadHubId) {
            fd.append('hubId', uploadHubId);
          }

          const res = await fetch('/api/media/upload', {
            method: 'POST',
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            body: fd,
          });
          const json = (await res.json().catch(() => ({}))) as {
            url?: string;
            path?: string;
            error?: string;
          };

          if (!res.ok || !json.url) {
            throw new Error(
              json.error || 'Unable to upload photo. Please try again.'
            );
          }

          const uploadedPath = typeof json.path === 'string' ? json.path : null;
          if (uploadedPath) {
            uncommittedPathsRef.current.push(uploadedPath);
          }
          setPhotos((prev) => [
            ...prev,
            { url: json.url as string, path: uploadedPath },
          ]);
        }
        setTouched((prev) => ({ ...prev, photos: true }));
      } catch (err) {
        setUploadError(
          err instanceof Error ? err.message : 'Photo upload failed.'
        );
      } finally {
        setIsUploadingPhoto(false);
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
      }
    },
    [maxPhotosAllowed, photos.length, selectedOwnedListing?.hubId, activeHubId]
  );

  const handleRemovePhoto = useCallback(
    (index: number) => {
      setPhotos((prev) => {
        const target = prev[index];
        if (target?.path) {
          uncommittedPathsRef.current = uncommittedPathsRef.current.filter(
            (p) => p !== target.path
          );
          void discardUncommittedUploads([target.path]);
        }
        return prev.filter((_, idx) => idx !== index);
      });
      setTouched((prev) => ({ ...prev, photos: true }));
    },
    [discardUncommittedUploads]
  );

  const handleCreateDraftAndProceed = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setSubmitAttempted(true);
      setSubmitError(null);
      setNeedsStorefrontHint(false);

      if (!user?.id || !isSupabaseConfigured()) {
        setSubmitError('Please sign in to post a product.');
        return;
      }

      if (validationErrorList.length > 0) {
        return;
      }

      setIsSubmittingDraft(true);
      try {
        const parsedPrice = Math.round(Number(priceInput) * 100) / 100;
        const cleanTitle = title.trim();
        const cleanDesc = description.trim();
        const imageUrls = photos.map((p) => p.url);
        const thumbnailUrl = imageUrls[0] || null;
        const customTags: string[] = [];
        if (isIndividualSeller) {
          customTags.push('individual');
          if (condition) customTags.push(condition);
        }

        const resolvedHubId =
          selectedOwnedListing?.hubId ||
          (isRealHubUuid(activeHubId) ? activeHubId : null);

        const payload: Record<string, unknown> = {
          owner_id: user.id,
          listing_id: selectedOwnedListing ? selectedOwnedListing.id : null,
          title: cleanTitle,
          description: cleanDesc || null,
          price: parsedPrice,
          unit: unit || 'pc',
          category: category || 'General',
          in_stock: true,
          is_published: true,
          is_active: false,
          thumbnail_url: thumbnailUrl,
          image_urls: imageUrls,
          custom_tags: customTags,
        };
        if (resolvedHubId) {
          payload.hub_id = resolvedHubId;
        }

        const { data, error } = await supabase
          .from('marketplace_products')
          .insert(payload)
          .select('id, title')
          .single();

        if (error || !data) {
          const msg = error?.message || '';
          if (error?.code === '23502' || /listing_id/i.test(msg)) {
            setNeedsStorefrontHint(true);
            setSubmitError(
              'A free seller storefront profile is required before publishing your first product.'
            );
            return;
          }
          throw new Error(
            msg || 'Could not save product draft. Please try again.'
          );
        }

        uncommittedPathsRef.current = [];
        setCheckoutDraft({
          id: String((data as { id: string }).id),
          title: String((data as { title?: string }).title || cleanTitle),
          durationDays: selectedSlab?.days || 7,
        });
      } catch (err) {
        setSubmitError(
          err instanceof Error
            ? err.message
            : 'Unable to save product draft right now.'
        );
      } finally {
        setIsSubmittingDraft(false);
      }
    },
    [
      user?.id,
      validationErrorList.length,
      priceInput,
      title,
      description,
      photos,
      isIndividualSeller,
      condition,
      selectedOwnedListing,
      activeHubId,
      unit,
      category,
      selectedSlab?.days,
    ]
  );

  if (!isHydrated) return null;

  return (
    <>
      {createPortal(
        <AnimatePresence>
          {open && !checkoutDraft && (
            <motion.div
              key="payper-product-slab-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={handleClose}
              className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
            >
              <motion.div
                key="payper-product-slab-sheet"
                role="dialog"
                aria-modal="true"
                aria-labelledby="payper-product-dialog-title"
                data-testid="payper-product-slab-dialog"
                initial={{ y: 28, opacity: 0, scale: 0.98 }}
                animate={{ y: 0, opacity: 1, scale: 1 }}
                exit={{ y: 20, opacity: 0, scale: 0.98 }}
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full sm:max-w-lg h-auto max-h-[85dvh] rounded-t-3xl sm:rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl flex flex-col overflow-hidden"
              >
                {/* Sheet Header */}
                <div className="shrink-0 px-4 sm:px-5 pt-4 pb-3 border-b border-[var(--ps-border)] flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {step === 'details' && (
                      <button
                        type="button"
                        onClick={() => {
                          setStep('slabs');
                          setSubmitError(null);
                        }}
                        aria-label="Back to duration slabs"
                        className="h-11 w-11 -ml-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                    )}
                    <div className="min-w-0">
                      <h2
                        id="payper-product-dialog-title"
                        className="text-base sm:text-lg font-extrabold tracking-tight text-[var(--ps-text)] leading-tight"
                      >
                        {step === 'success'
                          ? 'Product Submitted'
                          : step === 'details'
                            ? 'Add Product Details'
                            : 'Post a Product'}
                      </h2>
                      <p className="text-xs text-[var(--ps-text-muted)] mt-0.5">
                        {step === 'success'
                          ? 'Your pay-per order is recorded and queued for activation.'
                          : step === 'details'
                            ? `${selectedSlab?.label || '7 Days'} · ${formatInr(selectedSlab?.price_inr || 0)} pay-per listing`
                            : 'Pay-per listing or use your active shop plan'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleClose}
                    aria-label="Close Post a Product dialog"
                    className="h-11 w-11 -mr-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Scrollable Body */}
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 py-4 space-y-4">
                  {/* STEP 1: LIVE PAY-PER SLABS & ROLE-SMART QUOTA BANNER */}
                  {step === 'slabs' && (
                    <>
                      {isLoadingMeta ? (
                        <div className="space-y-3 py-2">
                          <div className="h-16 rounded-2xl dd-shimmer" />
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div className="h-24 rounded-2xl dd-shimmer" />
                            <div className="h-24 rounded-2xl dd-shimmer" />
                            <div className="h-24 rounded-2xl dd-shimmer" />
                          </div>
                        </div>
                      ) : (
                        <>
                          {hasOwnerPlanQuota && quota && (
                            <div
                              data-testid="payper-owner-quota-banner"
                              className="rounded-2xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/8 p-3.5 space-y-2.5"
                            >
                              <div className="flex items-start gap-2.5 min-w-0">
                                <div className="h-9 w-9 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] flex items-center justify-center shrink-0">
                                  <Store className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-extrabold text-[var(--ps-text)]">
                                    Included in your active plan (
                                    {quota.remainingCount === null
                                      ? 'Unlimited slots'
                                      : `${quota.remainingCount} ${quota.remainingCount === 1 ? 'slot' : 'slots'} left`}
                                    )
                                  </p>
                                  <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                                    {quota.planName} · Add items to your shop
                                    catalogue at ₹0 or post extra slots below.
                                  </p>
                                </div>
                              </div>
                              <Link
                                href="/workspace/owner"
                                onClick={handleClose}
                                className="min-h-[44px] w-full rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity"
                              >
                                <span>Add via Shop Workspace</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </Link>
                            </div>
                          )}

                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                Pay-Per Listing Durations
                              </span>
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                                <ShieldCheck className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                                <span>No monthly lock-in</span>
                              </span>
                            </div>

                            {!config.is_enabled && (
                              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                                <AlertCircle className="w-4 h-4 shrink-0" />
                                <span>
                                  Pay-per product posting is currently paused by
                                  admin.
                                </span>
                              </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              {slabs.map((slab) => {
                                const isSelected = selectedSlab?.id === slab.id;
                                const isHighlighted =
                                  slab.id === bestValueSlabId;
                                const perDay =
                                  slab.days > 0
                                    ? Math.round(
                                        (slab.price_inr / slab.days) * 10
                                      ) / 10
                                    : slab.price_inr;

                                return (
                                  <button
                                    key={slab.id}
                                    type="button"
                                    onClick={() => setSelectedSlabId(slab.id)}
                                    data-testid={`payper-slab-${slab.id}`}
                                    className={`relative min-h-[92px] p-3 rounded-2xl border text-left flex flex-col justify-between transition-all cursor-pointer ${
                                      isSelected
                                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 ring-1 ring-[var(--ps-accent)]'
                                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-[var(--ps-accent)]/50'
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-1.5">
                                      <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--ps-text)]">
                                        <Clock className="w-3.5 h-3.5 text-[var(--ps-text-muted)] shrink-0" />
                                        <span>{slab.label}</span>
                                      </span>
                                      {isHighlighted && (
                                        <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide shrink-0">
                                          <Sparkles className="w-2.5 h-2.5" />
                                          <span>
                                            {slab.is_popular
                                              ? 'Popular'
                                              : 'Best Value'}
                                          </span>
                                        </span>
                                      )}
                                    </div>

                                    <div className="mt-2.5 space-y-0.5 tabular-nums">
                                      <div className="flex items-baseline gap-1.5">
                                        <span className="text-lg font-extrabold text-[var(--ps-text)]">
                                          {formatInr(slab.price_inr)}
                                        </span>
                                        {typeof slab.compare_at_inr ===
                                          'number' &&
                                          slab.compare_at_inr >
                                            slab.price_inr && (
                                            <span className="text-[11px] text-[var(--ps-text-muted)] line-through">
                                              {formatInr(slab.compare_at_inr)}
                                            </span>
                                          )}
                                      </div>
                                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                                        ~₹{perDay}/day · {slab.days}d active
                                      </p>
                                    </div>

                                    {isSelected && (
                                      <span
                                        aria-hidden="true"
                                        className="absolute bottom-2.5 right-2.5 h-5 w-5 rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] inline-flex items-center justify-center"
                                      >
                                        <Check className="w-3 h-3" />
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {includedFeatureChips.length > 0 && (
                            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2">
                              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                Included with every post
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {includedFeatureChips.map((chip) => (
                                  <span
                                    key={chip}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1 text-[11px] font-medium text-[var(--ps-text)]"
                                  >
                                    <Check className="w-3 h-3 text-[var(--ps-accent)] shrink-0" />
                                    <span>{chip}</span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                          {!isSignedIn && (
                            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 p-3 text-xs text-[var(--ps-text-muted)] flex items-start gap-2.5">
                              <User className="w-4 h-4 text-[var(--ps-accent)] shrink-0 mt-0.5" />
                              <span>
                                Sign in to post your product in{' '}
                                <strong className="text-[var(--ps-text)]">
                                  {activeHubName}
                                </strong>{' '}
                                and complete UPI/UTR verification.
                              </span>
                            </div>
                          )}
                        </>
                      )}
                    </>
                  )}

                  {/* STEP 2: COMPACT PRODUCT DETAILS FORM */}
                  {step === 'details' && (
                    <form
                      id="payper-product-details-form"
                      onSubmit={(e) => void handleCreateDraftAndProceed(e)}
                      className="space-y-3.5"
                      noValidate
                    >
                      {submitAttempted && validationErrorList.length > 0 && (
                        <div
                          role="alert"
                          className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 space-y-1"
                        >
                          <div className="flex items-center gap-1.5 font-bold">
                            <AlertCircle className="w-4 h-4 shrink-0" />
                            <span>Please fix the highlighted fields:</span>
                          </div>
                          <ul className="list-disc pl-5 space-y-0.5">
                            {validationErrorList.map((err) => (
                              <li key={err}>{err}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {submitError && (
                        <div
                          role="alert"
                          className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 space-y-2"
                        >
                          <div className="flex items-start gap-2">
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{submitError}</span>
                          </div>
                          {needsStorefrontHint && (
                            <Link
                              href="/onboarding?track=business"
                              onClick={handleClose}
                              className="min-h-[40px] px-3 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] font-bold inline-flex items-center gap-1.5"
                            >
                              <span>Create Free Seller Profile</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </Link>
                          )}
                        </div>
                      )}

                      {ownedListings.length > 0 && (
                        <CustomSelectModal
                          label="Post Under"
                          options={sellerTargetOptions}
                          value={sellerTarget}
                          onChange={(val) => setSellerTarget(val)}
                          testId="payper-seller-target-select"
                        />
                      )}

                      <div className="space-y-1">
                        <label
                          htmlFor="payper-product-title"
                          className="block text-xs font-bold text-[var(--ps-text)]"
                        >
                          Product Name <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id="payper-product-title"
                          type="text"
                          maxLength={90}
                          value={title}
                          onChange={(e) => {
                            setTitle(e.target.value);
                            setTouched((prev) => ({ ...prev, title: true }));
                          }}
                          onBlur={() =>
                            setTouched((prev) => ({ ...prev, title: true }))
                          }
                          placeholder="e.g. Organic Black Rice 1kg or Handwoven Shawl"
                          className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                        />
                        {(touched.title || submitAttempted) &&
                          fieldErrors.title && (
                            <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                              {fieldErrors.title}
                            </p>
                          )}
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="space-y-1">
                          <label
                            htmlFor="payper-product-price"
                            className="block text-xs font-bold text-[var(--ps-text)]"
                          >
                            Price (₹) <span className="text-rose-500">*</span>
                          </label>
                          <div className="relative flex items-center">
                            <IndianRupee className="w-3.5 h-3.5 text-[var(--ps-text-muted)] absolute left-3 pointer-events-none" />
                            <input
                              id="payper-product-price"
                              type="number"
                              inputMode="decimal"
                              min="1"
                              step="any"
                              value={priceInput}
                              onChange={(e) => {
                                setPriceInput(e.target.value);
                                setTouched((prev) => ({
                                  ...prev,
                                  price: true,
                                }));
                              }}
                              onBlur={() =>
                                setTouched((prev) => ({ ...prev, price: true }))
                              }
                              placeholder="250"
                              className="w-full min-h-[44px] pl-8 pr-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                            />
                          </div>
                          {(touched.price || submitAttempted) &&
                            fieldErrors.price && (
                              <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                                {fieldErrors.price}
                              </p>
                            )}
                        </div>

                        <CustomSelectModal
                          label="Unit"
                          options={unitSelectOptions}
                          value={unit}
                          onChange={(val) => setUnit(val)}
                          testId="payper-product-unit-select"
                        />
                      </div>

                      <div
                        className={`grid gap-2.5 ${
                          isIndividualSeller
                            ? 'grid-cols-1 sm:grid-cols-2'
                            : 'grid-cols-1'
                        }`}
                      >
                        <CustomSelectModal
                          label="Category"
                          options={categorySelectOptions}
                          value={category}
                          onChange={(val) => setCategory(val)}
                          testId="payper-product-category-select"
                        />

                        {isIndividualSeller && (
                          <CustomSelectModal
                            label="Condition"
                            options={conditionSelectOptions}
                            value={condition}
                            onChange={(val) => setCondition(val)}
                            testId="payper-product-condition-select"
                          />
                        )}
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--ps-text)] inline-flex items-center gap-1.5">
                            <Camera className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                            <span>
                              Product Photos ({photos.length}/{maxPhotosAllowed})
                            </span>
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              photoPolicy.required
                                ? 'bg-[var(--ps-accent)]/15 text-[var(--ps-text)] border border-[var(--ps-accent)]/35'
                                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]'
                            }`}
                          >
                            {photoPolicy.badgeLabel}
                          </span>
                        </div>

                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          {photoPolicy.helperText}
                        </p>

                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={(e) =>
                            void handlePhotoFilesSelected(e.target.files)
                          }
                          className="sr-only"
                        />

                        <div className="flex flex-wrap items-center gap-2">
                          {photos.map((photo, idx) => (
                            <div
                              key={photo.url}
                              className="relative h-16 w-16 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] overflow-hidden"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={photo.url}
                                alt={`Product preview ${idx + 1}`}
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                              <button
                                type="button"
                                onClick={() => handleRemovePhoto(idx)}
                                aria-label={`Remove photo ${idx + 1}`}
                                className="absolute top-1 right-1 h-6 w-6 rounded-lg bg-black/70 text-white inline-flex items-center justify-center cursor-pointer hover:bg-rose-600 transition-colors"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          ))}

                          {photos.length < maxPhotosAllowed && (
                            <button
                              type="button"
                              disabled={isUploadingPhoto}
                              onClick={() => fileInputRef.current?.click()}
                              className="min-h-[64px] px-3.5 rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-[var(--ps-accent)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                            >
                              {isUploadingPhoto ? (
                                <>
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  <span>Compressing &amp; uploading...</span>
                                </>
                              ) : (
                                <>
                                  <Upload className="w-4 h-4 text-[var(--ps-accent)]" />
                                  <span>Add Photo</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        {uploadError && (
                          <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                            {uploadError}
                          </p>
                        )}
                        {(touched.photos || submitAttempted) &&
                          fieldErrors.photos && (
                            <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                              {fieldErrors.photos}
                            </p>
                          )}
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="payper-product-desc"
                          className="block text-xs font-bold text-[var(--ps-text)]"
                        >
                          Short Details{' '}
                          <span className="font-normal text-[var(--ps-text-muted)]">
                            (optional)
                          </span>
                        </label>
                        <textarea
                          id="payper-product-desc"
                          rows={2}
                          maxLength={320}
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Size, brand, pack weight, or pickup note..."
                          className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)] resize-none"
                        />
                      </div>
                    </form>
                  )}

                  {/* STEP 3: SUCCESS CONFIRMATION */}
                  {step === 'success' && completedPayload && (
                    <div className="py-4 text-center space-y-3">
                      <div className="h-12 w-12 mx-auto rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                        <CheckCircle2 className="w-6 h-6" />
                      </div>
                      <div className="space-y-1">
                        <h3 className="text-base font-extrabold text-[var(--ps-text)]">
                          Pay-Per Order Submitted
                        </h3>
                        <p className="text-xs text-[var(--ps-text-muted)] max-w-sm mx-auto">
                          {completedPayload.status === 'paid'
                            ? `Live on Marketplace for ${completedPayload.durationDays} days.`
                            : `We received your ${formatInr(completedPayload.amountInr)} submission for ${completedPayload.durationDays} days. Your product goes live as soon as verification completes.`}
                        </p>
                      </div>
                      <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1.5 text-[11px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                        <Package className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                        <span>
                          Ref:{' '}
                          {completedPayload.orderId.slice(0, 8).toUpperCase()}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Sticky Footer Actions */}
                <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] flex items-center justify-between gap-2.5">
                  {step === 'slabs' && (
                    <>
                      {!isSignedIn ? (
                        <Link
                          href="/login?next=%2Fmarketplace%3Fpost%3Dpayper"
                          onClick={handleClose}
                          data-testid="payper-signin-cta"
                          className="min-h-[44px] w-full rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity"
                        >
                          <span>Sign In to Post</span>
                          <ArrowRight className="w-4 h-4" />
                        </Link>
                      ) : (
                        <button
                          type="button"
                          disabled={isLoadingMeta || !config.is_enabled}
                          onClick={() => setStep('details')}
                          data-testid="payper-continue-details-btn"
                          className={`min-h-[44px] w-full rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-opacity disabled:opacity-50 cursor-pointer ${
                            hasOwnerPlanQuota
                              ? 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                              : 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95'
                          }`}
                        >
                          <span>
                            {hasOwnerPlanQuota
                              ? `Post Extra via Pay-Per (${formatInr(selectedSlab?.price_inr || 0)})`
                              : `Continue to Add Product (${formatInr(selectedSlab?.price_inr || 0)})`}
                          </span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  )}

                  {step === 'details' && (
                    <button
                      type="submit"
                      form="payper-product-details-form"
                      disabled={isSubmittingDraft || isUploadingPhoto}
                      data-testid="payper-submit-draft-btn"
                      className="min-h-[44px] w-full rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 transition-opacity disabled:opacity-55 cursor-pointer"
                    >
                      {isSubmittingDraft ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Preparing Checkout...</span>
                        </>
                      ) : (
                        <>
                          <span>
                            Continue to Pay{' '}
                            {formatInr(selectedSlab?.price_inr || 0)}
                          </span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  )}

                  {step === 'success' && (
                    <button
                      type="button"
                      onClick={() => {
                        onProductPosted?.();
                        handleClose();
                      }}
                      className="min-h-[44px] w-full rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs sm:text-sm font-bold inline-flex items-center justify-center cursor-pointer hover:opacity-95"
                    >
                      Done
                    </button>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Existing Real UPI / Manual UTR Pay-Per Verification Modal */}
      <PayPerCheckoutModal
        open={Boolean(checkoutDraft)}
        onClose={() => setCheckoutDraft(null)}
        moduleKey="marketplace_item"
        targetTable="marketplace_products"
        targetId={checkoutDraft?.id || ''}
        targetTitle={checkoutDraft?.title || ''}
        initialDurationDays={
          checkoutDraft?.durationDays || selectedSlab?.days || 7
        }
        onSuccess={(payload) => {
          setCheckoutDraft(null);
          setCompletedPayload(payload);
          setStep('success');
        }}
      />
    </>
  );
}
