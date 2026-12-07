'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Calculator,
  Calendar,
  CheckCircle2,
  Clock,
  IndianRupee,
  Infinity as InfinityIcon,
  Layers,
  Loader2,
  Plus,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import {
  calculateClientPayPerQuote,
  DEFAULT_PAY_PER_INCLUDED_FEATURES,
  formatAreaEquivalentHint,
  normalizePayPerIncludedFeatures,
  PAY_PER_MODULE_LABELS,
  type PayPerAddon,
  type PayPerAreaBandSqft,
  type PayPerAreaUnit,
  type PayPerDurationSlab,
  type PayPerIncludedFeatures,
  type PayPerModuleKey,
  type PayPerPriceBand,
  type PayPerPricingConfig,
  SQFT_PER_ACRE,
  SQFT_PER_SANGAM,
  summarizePayPerIncludedFeatures,
} from '@/lib/monetization/pay-per';

export type PayPerEditorSectionId =
  | 'basics'
  | 'included_features'
  | 'bands_addons'
  | 'simulator';

export interface PayPerConfigEditorModalProps {
  isOpen: boolean;
  config: PayPerPricingConfig | null;
  initialSection?: PayPerEditorSectionId;
  isSaving?: boolean;
  onClose: () => void;
  onSave: (updatedConfig: PayPerPricingConfig) => Promise<void>;
}

const SLAB_DAY_PRESETS: Array<{
  days: number;
  label: string;
  defaultPriceByModule: Record<PayPerModuleKey, number>;
}> = [
  {
    days: 3,
    label: '3 Days Flash Pass',
    defaultPriceByModule: {
      marketplace_item: 19,
      bulletin_post: 49,
      real_estate_sale: 129,
      real_estate_rent: 69,
    },
  },
  {
    days: 7,
    label: '7 Days Weekly Pass',
    defaultPriceByModule: {
      marketplace_item: 29,
      bulletin_post: 79,
      real_estate_sale: 169,
      real_estate_rent: 89,
    },
  },
  {
    days: 15,
    label: '15 Days Standard',
    defaultPriceByModule: {
      marketplace_item: 49,
      bulletin_post: 139,
      real_estate_sale: 199,
      real_estate_rent: 99,
    },
  },
  {
    days: 30,
    label: '30 Days Full Month',
    defaultPriceByModule: {
      marketplace_item: 79,
      bulletin_post: 229,
      real_estate_sale: 299,
      real_estate_rent: 149,
    },
  },
  {
    days: 60,
    label: '60 Days Extended',
    defaultPriceByModule: {
      marketplace_item: 129,
      bulletin_post: 399,
      real_estate_sale: 499,
      real_estate_rent: 249,
    },
  },
  {
    days: 90,
    label: '90 Days Quarter Pass',
    defaultPriceByModule: {
      marketplace_item: 179,
      bulletin_post: 549,
      real_estate_sale: 699,
      real_estate_rent: 349,
    },
  },
];

const BOOST_ADDON_PRESETS: Array<{
  key: string;
  label: string;
  price_inr: number;
  description: string;
}> = [
  {
    key: 'featured_map_pin',
    label: 'Featured Map Pin',
    price_inr: 79,
    description: 'Priority highlighted pin & spotlight card in discovery feeds',
  },
  {
    key: 'youtube_video_embed',
    label: 'YouTube Video Embed',
    price_inr: 39,
    description: 'Embed a playable YouTube walkthrough or promo video',
  },
  {
    key: 'verified_priority_badge',
    label: 'Verified Priority Badge',
    price_inr: 49,
    description: 'High-trust spotlight ribbon near the top of category results',
  },
];

const MODULE_TRIGGER_TAGS: Record<PayPerModuleKey, string> = {
  marketplace_item: 'Triggered above per-listing quota or on Free Tier',
  bulletin_post: 'Triggered above monthly allowance or on Free Tier',
  real_estate_sale: 'Single-property pass without Agent Pro',
  real_estate_rent: 'Single-property pass without Agent Pro',
};

const MODULE_READABLE_CATEGORY: Record<PayPerModuleKey, string> = {
  marketplace_item: 'Shop & Catalogue Item',
  bulletin_post: 'Community Bulletin Post',
  real_estate_sale: 'Property For Sale',
  real_estate_rent: 'Property For Rent',
};

function cloneConfig(cfg: PayPerPricingConfig): PayPerPricingConfig {
  return {
    ...cfg,
    duration_slabs: cfg.duration_slabs.map((s) => ({
      ...s,
      is_default: Boolean(s.is_default ?? s.is_popular),
      is_popular: Boolean(s.is_popular ?? s.is_default),
      compare_at_inr:
        s.compare_at_inr != null && Number(s.compare_at_inr) > 0
          ? Number(s.compare_at_inr)
          : null,
    })),
    addons: cfg.addons.map((a) => ({
      ...a,
      id: a.id || a.key || 'boost',
      key: a.key || a.id || 'boost',
      enabled: a.enabled !== false,
    })),
    price_bands: cfg.price_bands.map((b) => ({ ...b })),
    area_bands_sqft: cfg.area_bands_sqft.map((b) => ({ ...b })),
    included_features: normalizePayPerIncludedFeatures(
      cfg.included_features,
      cfg.module_key
    ),
  };
}

export default function PayPerConfigEditorModal({
  isOpen,
  config,
  initialSection = 'basics',
  isSaving = false,
  onClose,
  onSave,
}: PayPerConfigEditorModalProps) {
  const [mounted, setMounted] = useState(false);
  const [activeSection, setActiveSection] =
    useState<PayPerEditorSectionId>(initialSection);
  const [draft, setDraft] = useState<PayPerPricingConfig | null>(null);
  const [subtitleNote, setSubtitleNote] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [saveConfirmOpen, setSaveConfirmOpen] = useState(false);

  // Simulator state
  const [simDurationDays, setSimDurationDays] = useState<number>(30);
  const [simPropertyPrice, setSimPropertyPrice] = useState<string>('2500000');
  const [simAreaValue, setSimAreaValue] = useState<string>('2400');
  const [simAreaUnit, setSimAreaUnit] = useState<PayPerAreaUnit>('sqft');
  const [simAddonIds, setSimAddonIds] = useState<string[]>([]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (isOpen && config) {
      const cloned = cloneConfig(config);
      if (
        cloned.duration_slabs.length > 0 &&
        !cloned.duration_slabs.some((s) => s.is_default || s.is_popular)
      ) {
        cloned.duration_slabs[0] = {
          ...cloned.duration_slabs[0],
          is_default: true,
          is_popular: true,
        };
      }
      setDraft(cloned);
      setSubtitleNote(
        MODULE_TRIGGER_TAGS[config.module_key] ||
          'Single-item pass that stays live until its expiry date without using plan slots.'
      );
      setActiveSection(initialSection);
      setIsDirty(false);
      setSubmitAttempted(false);
      setTouched({});

      const defaultSlab =
        cloned.duration_slabs.find((s) => s.is_default || s.is_popular) ||
        cloned.duration_slabs[0];
      setSimDurationDays(defaultSlab?.days || 30);
      setSimPropertyPrice(
        config.module_key === 'real_estate_rent' ? '12000' : '2500000'
      );
      setSimAreaValue(
        config.module_key === 'real_estate_rent' ? '1200' : '3000'
      );
      setSimAreaUnit('sqft');
      setSimAddonIds([]);
    }
  }, [isOpen, config, initialSection]);

  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    onClose();
  };

  useModalLock(isOpen, requestClose);

  const isRealEstate =
    draft?.module_key === 'real_estate_sale' ||
    draft?.module_key === 'real_estate_rent';

  const isRental = draft?.module_key === 'real_estate_rent';

  // Validation
  const validationErrors = useMemo(() => {
    if (!draft) return [];
    const errs: string[] = [];

    if (!draft.label || draft.label.trim().length < 3) {
      errs.push('Display title must be at least 3 characters.');
    }

    if (draft.min_cap_inr < 0) {
      errs.push('Lowest possible price (₹) cannot be negative.');
    }

    if (
      draft.max_cap_inr !== null &&
      draft.max_cap_inr !== undefined &&
      draft.max_cap_inr < draft.min_cap_inr
    ) {
      errs.push(
        'Highest possible price (₹) must be greater than or equal to the lowest possible price (or left blank for no upper limit).'
      );
    }

    if (draft.duration_slabs.length === 0) {
      errs.push('Add at least one duration option.');
    } else {
      const seenDays = new Set<number>();
      draft.duration_slabs.forEach((slab, idx) => {
        if (!slab.label || !slab.label.trim()) {
          errs.push(`Duration option #${idx + 1} needs a display name.`);
        }
        if (!Number.isFinite(slab.days) || slab.days < 1) {
          errs.push(`Duration option #${idx + 1} must be at least 1 day.`);
        }
        if (seenDays.has(slab.days)) {
          errs.push(
            `Duplicate duration for ${slab.days} days — each duration option must have a unique day count.`
          );
        }
        seenDays.add(slab.days);
        if (!Number.isFinite(slab.price_inr) || slab.price_inr < 0) {
          errs.push(`Duration option #${idx + 1} price cannot be negative.`);
        }
      });
    }

    if (isRealEstate) {
      draft.price_bands.forEach((b, idx) => {
        if (!b.label || !b.label.trim()) {
          errs.push(`Property value band #${idx + 1} needs a label.`);
        }
        if (
          b.max_price_inr !== null &&
          b.max_price_inr !== undefined &&
          b.max_price_inr < b.min_price_inr
        ) {
          errs.push(
            `Property value band "${b.label || idx + 1}" highest amount must be greater than or equal to lowest amount.`
          );
        }
      });

      draft.area_bands_sqft.forEach((b, idx) => {
        if (!b.label || !b.label.trim()) {
          errs.push(`Area band #${idx + 1} needs a label.`);
        }
        if (
          b.max_sqft !== null &&
          b.max_sqft !== undefined &&
          b.max_sqft < b.min_sqft
        ) {
          errs.push(
            `Area band "${b.label || idx + 1}" highest sq.ft must be greater than or equal to lowest sq.ft.`
          );
        }
      });
    }

    draft.addons.forEach((a, idx) => {
      if (!a.label || !a.label.trim()) {
        errs.push(`Add-on extra #${idx + 1} needs a display title.`);
      }
      if (!(a.id || a.key || '').trim()) {
        errs.push(`Add-on extra #${idx + 1} needs a short identifier.`);
      }
    });

    return errs;
  }, [draft, isRealEstate]);

  // Live quote calculation for Step 4
  const simQuote = useMemo(() => {
    if (!draft) return null;
    return calculateClientPayPerQuote(draft, {
      durationDays: simDurationDays,
      propertyPriceInr: isRealEstate ? Number(simPropertyPrice) || 0 : null,
      areaValue: isRealEstate ? Number(simAreaValue) || 0 : null,
      areaUnit: isRealEstate ? simAreaUnit : 'sqft',
      addonIds: simAddonIds,
    });
  }, [
    draft,
    isRealEstate,
    simDurationDays,
    simPropertyPrice,
    simAreaValue,
    simAreaUnit,
    simAddonIds,
  ]);

  const paidUntilPreviewDate = useMemo(() => {
    const days = simQuote?.duration_days || simDurationDays || 30;
    const expiry = new Date(Date.now() + days * 86_400_000);
    return expiry.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }, [simQuote?.duration_days, simDurationDays]);

  const includedFeatureSummaryChips = useMemo(() => {
    if (!draft) return [];
    return summarizePayPerIncludedFeatures(
      draft.module_key,
      draft.included_features
    );
  }, [draft]);

  if (!mounted || !isOpen || !draft) return null;

  const updateDraft = (patch: Partial<PayPerPricingConfig>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setIsDirty(true);
  };

  const updateIncludedFeatures = (patch: Partial<PayPerIncludedFeatures>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        included_features: {
          ...prev.included_features,
          ...patch,
        },
      };
    });
    setIsDirty(true);
  };

  const handleAddDurationPreset = (days: number, presetLabel: string) => {
    const existingIdx = draft.duration_slabs.findIndex((s) => s.days === days);
    if (existingIdx >= 0) {
      setSimDurationDays(days);
      return;
    }
    const presetEntry = SLAB_DAY_PRESETS.find((p) => p.days === days);
    const defaultPrice =
      presetEntry?.defaultPriceByModule[draft.module_key] ?? 99;
    const isFirst = draft.duration_slabs.length === 0;
    const nextSlab: PayPerDurationSlab = {
      id: `${draft.module_key}_${days}d_${Date.now().toString(36).slice(-4)}`,
      label: presetLabel,
      days,
      price_inr: defaultPrice,
      compare_at_inr: null,
      is_default: isFirst,
      is_popular: isFirst,
    };
    const nextSlabs = [...draft.duration_slabs, nextSlab].sort(
      (a, b) => a.days - b.days
    );
    updateDraft({ duration_slabs: nextSlabs });
    setTouched((p) => ({ ...p, slabs: true }));
  };

  const handleSelectDefaultSlab = (targetIdx: number) => {
    const nextSlabs = draft.duration_slabs.map((slab, idx) => ({
      ...slab,
      is_default: idx === targetIdx,
      is_popular: idx === targetIdx,
    }));
    updateDraft({ duration_slabs: nextSlabs });
  };

  const handleAddBoostPreset = (preset: {
    key: string;
    label: string;
    price_inr: number;
    description: string;
  }) => {
    if (
      draft.addons.some((a) => a.id === preset.key || a.key === preset.key)
    ) {
      return;
    }
    const nextAddon: PayPerAddon = {
      id: preset.key,
      key: preset.key,
      label: preset.label,
      price_inr: preset.price_inr,
      description: preset.description,
      enabled: true,
    };
    updateDraft({ addons: [...draft.addons, nextAddon] });
    setTouched((p) => ({ ...p, addons: true }));
  };

  const handleClickSave = () => {
    setSubmitAttempted(true);
    if (validationErrors.length > 0) {
      if (
        validationErrors.some(
          (e) =>
            e.toLowerCase().includes('duration') ||
            e.toLowerCase().includes('price') ||
            e.toLowerCase().includes('title')
        )
      ) {
        setActiveSection('basics');
      } else {
        setActiveSection('bands_addons');
      }
      return;
    }
    setSaveConfirmOpen(true);
  };

  const sortedPrices = draft.duration_slabs
    .map((s) => s.price_inr)
    .sort((a, b) => a - b);
  const slabRangeLabel =
    sortedPrices.length > 0
      ? `₹${sortedPrices[0].toLocaleString('en-IN')} – ₹${sortedPrices[
          sortedPrices.length - 1
        ].toLocaleString('en-IN')}`
      : 'None';
  const enabledBoostCount = draft.addons.filter(
    (a) => a.enabled !== false
  ).length;
  const totalBandsCount =
    draft.price_bands.length + draft.area_bands_sqft.length;
  const bandsAndExtrasPillBadge = isRealEstate
    ? `${totalBandsCount} Bands · ${draft.addons.length} Extras`
    : `${draft.addons.length} Add-On Extras`;

  const feat =
    draft.included_features ||
    DEFAULT_PAY_PER_INCLUDED_FEATURES[draft.module_key];

  return createPortal(
    <AnimatePresence>
      {isOpen ? (
        <div
          className="fixed inset-0 z-[92] flex items-center justify-center p-2 sm:p-4 overscroll-none"
          role="dialog"
          aria-modal="true"
          aria-label={`Configure ${draft.label}`}
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={requestClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />

          {/* Modal Card */}
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 10 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="relative z-10 flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
          >
            {/* Sticky Header */}
            <div className="border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 sm:px-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]">
                      {MODULE_READABLE_CATEGORY[draft.module_key] ||
                        PAY_PER_MODULE_LABELS[draft.module_key]}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                        draft.is_enabled
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {draft.is_enabled ? 'ENABLED' : 'DISABLED'}
                    </span>
                    <span className="rounded-md bg-[var(--ps-accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-accent)]">
                      {MODULE_TRIGGER_TAGS[draft.module_key]}
                    </span>
                  </div>
                  <h2 className="mt-1 truncate text-base font-bold text-[var(--ps-text)] sm:text-lg">
                    {draft.label || PAY_PER_MODULE_LABELS[draft.module_key]}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={requestClose}
                  aria-label="Close Pay-Per configuration modal"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* 4-Step Pill Rail */}
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveSection('basics')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                    activeSection === 'basics'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>1. Pricing &amp; Durations</span>
                  <span className="rounded bg-black/15 px-1.5 py-0.2 text-[10px] font-bold">
                    {draft.duration_slabs.length} Durations
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveSection('included_features')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                    activeSection === 'included_features'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <Sliders className="h-3.5 w-3.5" />
                  <span>2. Included Features &amp; Limits</span>
                  <span className="rounded bg-black/15 px-1.5 py-0.2 text-[10px] font-bold">
                    {includedFeatureSummaryChips.length} Active
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveSection('bands_addons')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                    activeSection === 'bands_addons'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>
                    3.{' '}
                    {isRealEstate ? 'Price Bands & Extras' : 'Add-On Extras'}
                  </span>
                  <span className="rounded bg-black/15 px-1.5 py-0.2 text-[10px] font-bold">
                    {bandsAndExtrasPillBadge}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveSection('simulator')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                    activeSection === 'simulator'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <Calculator className="h-3.5 w-3.5" />
                  <span>4. Live Price Preview</span>
                  {simQuote ? (
                    <span className="rounded bg-black/15 px-1.5 py-0.2 font-mono text-[10px] font-bold">
                      ₹{simQuote.total_inr.toLocaleString('en-IN')}
                    </span>
                  ) : null}
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5 space-y-4">
              {/* Submit-time validation summary banner */}
              {submitAttempted && validationErrors.length > 0 ? (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                  <div className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      Please fix {validationErrors.length} issue
                      {validationErrors.length === 1 ? '' : 's'} before saving:
                    </span>
                  </div>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                    {validationErrors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* STEP 1: PRICING, DURATIONS & PRICE LIMITS */}
              {activeSection === 'basics' ? (
                <div className="space-y-4">
                  {/* Module Identity & Active Status */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Pass Title &amp; Availability
                        </h3>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Controls the checkout title and whether customers can
                          buy a single-item pass for this category.
                        </p>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.is_enabled}
                        onClick={() =>
                          updateDraft({ is_enabled: !draft.is_enabled })
                        }
                        className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                          draft.is_enabled
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            draft.is_enabled
                              ? 'bg-emerald-500'
                              : 'bg-neutral-400'
                          }`}
                        />
                        <span>
                          {draft.is_enabled
                            ? 'Pass Enabled'
                            : 'Pass Disabled'}
                        </span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          Pass Display Title *
                        </label>
                        <input
                          type="text"
                          value={draft.label}
                          onChange={(e) => {
                            updateDraft({ label: e.target.value });
                            setTouched((p) => ({ ...p, label: true }));
                          }}
                          onBlur={() =>
                            setTouched((p) => ({ ...p, label: true }))
                          }
                          placeholder="e.g., Marketplace Product (Pay-Per-Item)"
                          className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                        />
                        {(touched.label || submitAttempted) &&
                        draft.label.trim().length < 3 ? (
                          <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                            Enter at least 3 characters.
                          </p>
                        ) : null}
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          When Customers Use This Pass
                        </label>
                        <input
                          type="text"
                          value={subtitleNote}
                          onChange={(e) => setSubtitleNote(e.target.value)}
                          className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Minimum & Maximum Price Limits (Plain English) */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Minimum &amp; Maximum Price Limits
                        </h3>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Keeps the final customer price safely between your
                          minimum and maximum limits.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          Lowest Possible Price (₹)
                        </label>
                        <div className="relative">
                          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ps-text-muted)]">
                            ₹
                          </span>
                          <input
                            type="number"
                            min={0}
                            value={draft.min_cap_inr}
                            onChange={(e) => {
                              updateDraft({
                                min_cap_inr: Math.max(
                                  0,
                                  Math.round(Number(e.target.value) || 0)
                                ),
                              });
                              setTouched((p) => ({ ...p, caps: true }));
                            }}
                            className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-7 pr-3 text-xs font-bold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          Highest Possible Price (₹ · blank = no upper limit)
                        </label>
                        <div className="relative">
                          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ps-text-muted)]">
                            ₹
                          </span>
                          <input
                            type="number"
                            min={0}
                            value={draft.max_cap_inr ?? ''}
                            placeholder="No upper limit (∞)"
                            onChange={(e) => {
                              const val = e.target.value.trim();
                              updateDraft({
                                max_cap_inr:
                                  val === ''
                                    ? null
                                    : Math.max(
                                        0,
                                        Math.round(Number(val) || 0)
                                      ),
                              });
                              setTouched((p) => ({ ...p, caps: true }));
                            }}
                            className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-7 pr-3 text-xs font-bold tabular-nums text-[var(--ps-text)] placeholder:font-normal placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
                          />
                        </div>
                      </div>
                    </div>

                    {(touched.caps || submitAttempted) &&
                    draft.max_cap_inr !== null &&
                    draft.max_cap_inr < draft.min_cap_inr ? (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        Highest Possible Price (₹{draft.max_cap_inr}) must be at
                        least the Lowest Possible Price (₹{draft.min_cap_inr}).
                      </p>
                    ) : null}
                  </div>

                  {/* Duration Slabs Editor */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Duration Options ({draft.duration_slabs.length})
                        </h3>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Define pass lengths and base prices. Pick one option
                          as the default choice pre-selected at checkout.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        {SLAB_DAY_PRESETS.map((preset) => {
                          const exists = draft.duration_slabs.some(
                            (s) => s.days === preset.days
                          );
                          return (
                            <button
                              key={preset.days}
                              type="button"
                              disabled={exists}
                              onClick={() =>
                                handleAddDurationPreset(
                                  preset.days,
                                  preset.label
                                )
                              }
                              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition ${
                                exists
                                  ? 'border-[var(--ps-border)] bg-[var(--ps-bg)]/50 text-[var(--ps-text-muted)] opacity-50 cursor-not-allowed'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer'
                              }`}
                            >
                              <span>+ {preset.days}d</span>
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => {
                            const maxDays = draft.duration_slabs.reduce(
                              (acc, s) => Math.max(acc, s.days),
                              0
                            );
                            const nextDays = maxDays > 0 ? maxDays + 15 : 15;
                            handleAddDurationPreset(
                              nextDays,
                              `${nextDays} Days Pass`
                            );
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--ps-accent)] px-2.5 text-[11px] font-bold text-[var(--ps-accent-fg)] hover:opacity-90 cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                          <span>Add Duration</span>
                        </button>
                      </div>
                    </div>

                    <div className="hidden sm:grid sm:grid-cols-12 sm:gap-2 px-2 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      <div className="sm:col-span-4">Option Name</div>
                      <div className="sm:col-span-2">Days</div>
                      <div className="sm:col-span-2">Price (₹)</div>
                      <div className="sm:col-span-2">Old Price (₹)</div>
                      <div className="sm:col-span-2 text-right">
                        Default / Remove
                      </div>
                    </div>

                    <div className="space-y-2">
                      {draft.duration_slabs.map((slab, idx) => {
                        const isDefault = Boolean(
                          slab.is_default ?? slab.is_popular
                        );
                        return (
                          <div
                            key={slab.id || idx}
                            className={`grid grid-cols-1 gap-2 rounded-xl border p-2.5 sm:grid-cols-12 sm:items-center ${
                              isDefault
                                ? 'border-[var(--ps-accent)]/50 bg-[var(--ps-surface)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                            }`}
                          >
                            <div className="sm:col-span-4">
                              <label className="mb-0.5 block text-[10px] font-semibold text-[var(--ps-text-muted)] sm:hidden">
                                Option Name
                              </label>
                              <input
                                type="text"
                                value={slab.label}
                                onChange={(e) => {
                                  const next = [...draft.duration_slabs];
                                  next[idx] = {
                                    ...slab,
                                    label: e.target.value,
                                  };
                                  updateDraft({ duration_slabs: next });
                                  setTouched((p) => ({ ...p, slabs: true }));
                                }}
                                placeholder="e.g., 15 Days Standard"
                                className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                              />
                            </div>

                            <div className="grid grid-cols-3 gap-2 sm:col-span-6 sm:grid-cols-6">
                              <div className="col-span-1 sm:col-span-2">
                                <label className="mb-0.5 block text-[10px] font-semibold text-[var(--ps-text-muted)] sm:hidden">
                                  Days
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  value={slab.days}
                                  onChange={(e) => {
                                    const next = [...draft.duration_slabs];
                                    next[idx] = {
                                      ...slab,
                                      days: Math.max(
                                        1,
                                        Math.round(Number(e.target.value) || 1)
                                      ),
                                    };
                                    updateDraft({ duration_slabs: next });
                                    setTouched((p) => ({ ...p, slabs: true }));
                                  }}
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                              </div>

                              <div className="col-span-1 sm:col-span-2">
                                <label className="mb-0.5 block text-[10px] font-semibold text-[var(--ps-text-muted)] sm:hidden">
                                  Price ₹
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={slab.price_inr}
                                  onChange={(e) => {
                                    const next = [...draft.duration_slabs];
                                    next[idx] = {
                                      ...slab,
                                      price_inr: Math.max(
                                        0,
                                        Math.round(Number(e.target.value) || 0)
                                      ),
                                    };
                                    updateDraft({ duration_slabs: next });
                                    setTouched((p) => ({ ...p, slabs: true }));
                                  }}
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                              </div>

                              <div className="col-span-1 sm:col-span-2">
                                <label className="mb-0.5 block text-[10px] font-semibold text-[var(--ps-text-muted)] sm:hidden">
                                  Old Price ₹
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={slab.compare_at_inr ?? ''}
                                  placeholder="Optional"
                                  onChange={(e) => {
                                    const raw = e.target.value.trim();
                                    const next = [...draft.duration_slabs];
                                    next[idx] = {
                                      ...slab,
                                      compare_at_inr:
                                        raw === ''
                                          ? null
                                          : Math.max(
                                              0,
                                              Math.round(Number(raw) || 0)
                                            ),
                                    };
                                    updateDraft({ duration_slabs: next });
                                    setTouched((p) => ({ ...p, slabs: true }));
                                  }}
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs tabular-nums text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-end gap-1.5 sm:col-span-2">
                              <button
                                type="button"
                                onClick={() => handleSelectDefaultSlab(idx)}
                                title="Set as default pre-selected option at checkout"
                                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold transition cursor-pointer ${
                                  isDefault
                                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                }`}
                              >
                                <Star className="h-3 w-3" />
                                <span>{isDefault ? 'Default' : 'Set'}</span>
                              </button>

                              {draft.duration_slabs.length > 1 ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = draft.duration_slabs.filter(
                                      (_, i) => i !== idx
                                    );
                                    if (
                                      isDefault &&
                                      next.length > 0 &&
                                      !next.some(
                                        (s) => s.is_default || s.is_popular
                                      )
                                    ) {
                                      next[0] = {
                                        ...next[0],
                                        is_default: true,
                                        is_popular: true,
                                      };
                                    }
                                    updateDraft({ duration_slabs: next });
                                    setTouched((p) => ({ ...p, slabs: true }));
                                  }}
                                  aria-label={`Remove ${slab.label}`}
                                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* STEP 2: INCLUDED FEATURES & LIMITS (Tailored per module) */}
              {activeSection === 'included_features' ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                        Included Features &amp; Limits for{' '}
                        {MODULE_READABLE_CATEGORY[draft.module_key] ||
                          draft.label}
                      </h3>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        Choose which capabilities and photo allowances are
                        automatically included when a customer buys this pass.
                      </p>
                    </div>

                    {/* Photo Limit Row (All Modules, tailored label) */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-[var(--ps-text)]">
                          {isRealEstate
                            ? 'Gallery Photos Allowed'
                            : draft.module_key === 'marketplace_item'
                              ? 'Product Photos Allowed'
                              : draft.module_key === 'bulletin_post'
                                ? 'Photos per Post'
                                : 'Max Photos Allowed'}
                        </div>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          {isRealEstate
                            ? 'Maximum high-resolution property photos allowed on a single pass.'
                            : draft.module_key === 'marketplace_item'
                              ? 'Maximum product images a seller can upload for this item.'
                              : 'Maximum images allowed in the post gallery.'}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        {feat.max_photos !== null ? (
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={feat.max_photos}
                            onChange={(e) =>
                              updateIncludedFeatures({
                                max_photos: Math.max(
                                  1,
                                  Math.round(Number(e.target.value) || 1)
                                ),
                              })
                            }
                            aria-label="Maximum photos allowed"
                            className="h-8 w-20 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                          />
                        ) : null}

                        <button
                          type="button"
                          onClick={() =>
                            updateIncludedFeatures({
                              max_photos:
                                feat.max_photos === null
                                  ? isRealEstate
                                    ? 10
                                    : 6
                                  : null,
                            })
                          }
                          className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-bold transition cursor-pointer ${
                            feat.max_photos === null
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          <InfinityIcon className="h-3.5 w-3.5" />
                          <span>Unlimited</span>
                        </button>
                      </div>
                    </div>

                    {/* REAL ESTATE SALE & RENT SPECIFIC TOGGLES */}
                    {isRealEstate ? (
                      <div className="space-y-2.5">
                        {/* 360 Virtual Tour Photos toggle + limit */}
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              360° Virtual Tour Photos
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Allow interactive 360° panoramic room or land
                              views on this property listing.
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {feat.allow_panorama_360 ? (
                              <>
                                {feat.max_panorama_360 !== null ? (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                                      Max 360°:
                                    </span>
                                    <input
                                      type="number"
                                      min={1}
                                      max={50}
                                      value={feat.max_panorama_360 ?? 2}
                                      onChange={(e) =>
                                        updateIncludedFeatures({
                                          max_panorama_360: Math.max(
                                            1,
                                            Math.round(
                                              Number(e.target.value) || 1
                                            )
                                          ),
                                        })
                                      }
                                      aria-label="Maximum 360 virtual tour photos"
                                      className="h-8 w-16 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-xs font-bold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                    />
                                  </div>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateIncludedFeatures({
                                      max_panorama_360:
                                        feat.max_panorama_360 === null
                                          ? 2
                                          : null,
                                    })
                                  }
                                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition cursor-pointer ${
                                    feat.max_panorama_360 === null
                                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                  }`}
                                >
                                  <InfinityIcon className="h-3 w-3" />
                                  <span>∞</span>
                                </button>
                              </>
                            ) : null}

                            <button
                              type="button"
                              role="switch"
                              aria-checked={Boolean(feat.allow_panorama_360)}
                              onClick={() =>
                                updateIncludedFeatures({
                                  allow_panorama_360: !feat.allow_panorama_360,
                                })
                              }
                              className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                                feat.allow_panorama_360
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                              }`}
                            >
                              <span>
                                {feat.allow_panorama_360
                                  ? 'Included'
                                  : 'Not Included'}
                              </span>
                            </button>
                          </div>
                        </div>

                        {/* Interactive Map Boundary Drawing */}
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Interactive Map Boundary Drawing
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Let property owners trace exact plot boundaries on
                              the satellite map.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(feat.allow_boundary_polygon)}
                            onClick={() =>
                              updateIncludedFeatures({
                                allow_boundary_polygon:
                                  !feat.allow_boundary_polygon,
                              })
                            }
                            className={`inline-flex h-8 shrink-0 items-center rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                              feat.allow_boundary_polygon
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {feat.allow_boundary_polygon
                              ? 'Included'
                              : 'Not Included'}
                          </button>
                        </div>

                        {/* Direct Site Visit Scheduling */}
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Direct Site Visit Scheduling
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Allow buyers or tenants to book in-person viewing
                              appointments directly on the listing page.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(feat.allow_site_visits)}
                            onClick={() =>
                              updateIncludedFeatures({
                                allow_site_visits: !feat.allow_site_visits,
                              })
                            }
                            className={`inline-flex h-8 shrink-0 items-center rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                              feat.allow_site_visits
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {feat.allow_site_visits
                              ? 'Included'
                              : 'Not Included'}
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* SHOP / CATALOGUE ITEM SPECIFIC TOGGLES */}
                    {draft.module_key === 'marketplace_item' ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Online Basket &amp; Checkout
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Allow customers to add this item to their cart and
                              place orders directly online.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(feat.allow_online_checkout)}
                            onClick={() =>
                              updateIncludedFeatures({
                                allow_online_checkout:
                                  !feat.allow_online_checkout,
                              })
                            }
                            className={`inline-flex h-8 shrink-0 items-center rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                              feat.allow_online_checkout
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {feat.allow_online_checkout
                              ? 'Included'
                              : 'Not Included'}
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Pick N Drop Delivery Option
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Let buyers request doorstep Pick N Drop delivery
                              when ordering this item.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(feat.allow_pnd_delivery)}
                            onClick={() =>
                              updateIncludedFeatures({
                                allow_pnd_delivery: !feat.allow_pnd_delivery,
                              })
                            }
                            className={`inline-flex h-8 shrink-0 items-center rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                              feat.allow_pnd_delivery
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {feat.allow_pnd_delivery
                              ? 'Included'
                              : 'Not Included'}
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Size / Color Variants
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Allow multiple size, color, or pack options under
                              a single product pass.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(feat.allow_variants)}
                            onClick={() =>
                              updateIncludedFeatures({
                                allow_variants: !feat.allow_variants,
                              })
                            }
                            className={`inline-flex h-8 shrink-0 items-center rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                              feat.allow_variants
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {feat.allow_variants ? 'Included' : 'Not Included'}
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* COMMUNITY BULLETIN POST SPECIFIC TOGGLES */}
                    {draft.module_key === 'bulletin_post' ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              YouTube Video Embed
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Allow posters to attach a playable YouTube video
                              inside their notice card.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(feat.allow_youtube)}
                            onClick={() =>
                              updateIncludedFeatures({
                                allow_youtube: !feat.allow_youtube,
                              })
                            }
                            className={`inline-flex h-8 shrink-0 items-center rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                              feat.allow_youtube
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {feat.allow_youtube ? 'Included' : 'Not Included'}
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Link to Business or Product
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Allow linking the bulletin post directly to a
                              store page, menu item, or property listing.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(feat.allow_entity_link)}
                            onClick={() =>
                              updateIncludedFeatures({
                                allow_entity_link: !feat.allow_entity_link,
                              })
                            }
                            className={`inline-flex h-8 shrink-0 items-center rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                              feat.allow_entity_link
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {feat.allow_entity_link
                              ? 'Included'
                              : 'Not Included'}
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* UNIVERSAL TOGGLES (Featured Included + Skip Review Queue) */}
                    <div className="space-y-2.5 pt-1">
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[var(--ps-text)]">
                            {isRealEstate
                              ? 'Featured Map Highlight Included'
                              : draft.module_key === 'bulletin_post'
                                ? 'Pinned / Featured Post Included'
                                : 'Featured Badge Included'}
                          </div>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            Automatically include a featured spotlight badge
                            with the base pass (without charging extra).
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={Boolean(feat.featured_included)}
                          onClick={() =>
                            updateIncludedFeatures({
                              featured_included: !feat.featured_included,
                            })
                          }
                          className={`inline-flex h-8 shrink-0 items-center rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                            feat.featured_included
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {feat.featured_included ? 'Included' : 'Optional Extra'}
                        </button>
                      </div>

                      <div className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                              <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                              <span>Skip Review Queue (Auto-Publish)</span>
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Keep OFF to require admin payment &amp; content
                              verification before going live.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(feat.auto_verify)}
                            onClick={() =>
                              updateIncludedFeatures({
                                auto_verify: !feat.auto_verify,
                              })
                            }
                            className={`inline-flex h-8 shrink-0 items-center rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                              feat.auto_verify
                                ? 'border-amber-500/50 bg-amber-500/20 text-amber-800 dark:text-amber-200'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {feat.auto_verify ? 'Auto-Publish ON' : 'Review Required'}
                          </button>
                        </div>

                        {feat.auto_verify ? (
                          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                            Caution: Items will go live on public feeds as soon
                            as the customer submits payment, bypassing manual
                            review.
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* STEP 3: VALUE & AREA BANDS (REAL ESTATE) + ADD-ON EXTRAS */}
              {activeSection === 'bands_addons' ? (
                <div className="space-y-4">
                  {isRealEstate ? (
                    <>
                      {/* Sale vs Rent Context Banner */}
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent-soft)]/50 px-3.5 py-2.5 text-xs">
                        <div className="flex items-center gap-2">
                          <IndianRupee className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                          <span className="font-semibold text-[var(--ps-text)]">
                            {isRental
                              ? 'Rental Property Mode — Value bands are based on Monthly Rent (₹ / month)'
                              : 'Property Sale Mode — Value bands are based on Total Property Price (₹)'}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-[var(--ps-text-muted)]">
                          1 Sangam = {SQFT_PER_SANGAM.toLocaleString('en-IN')}{' '}
                          sq.ft (Local Plot Ref ≈ 3,872 sq.ft) · 1 Acre ={' '}
                          {SQFT_PER_ACRE.toLocaleString('en-IN')} sq.ft
                        </span>
                      </div>

                      {/* Property Value Band Surcharges */}
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                              Property Value Price Bands (
                              {isRental
                                ? 'Monthly Rent ₹/mo'
                                : 'Total Sale Price ₹'}
                              )
                            </h3>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Leave{' '}
                              <strong className="text-[var(--ps-text)]">
                                Highest ₹
                              </strong>{' '}
                              blank (<code className="font-mono">∞</code>) for
                              the highest open-ended bracket.
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              const lastMax =
                                draft.price_bands[draft.price_bands.length - 1]
                                  ?.max_price_inr;
                              const nextMin =
                                lastMax != null ? lastMax + 1 : 0;
                              const nextBand: PayPerPriceBand = {
                                id: `pband_${Date.now().toString(36).slice(-5)}`,
                                label: isRental
                                  ? 'Custom Rent Bracket'
                                  : 'Custom Value Bracket',
                                min_price_inr: nextMin,
                                max_price_inr: null,
                                fee_inr: isRental ? 75 : 150,
                              };
                              updateDraft({
                                price_bands: [...draft.price_bands, nextBand],
                              });
                              setTouched((p) => ({ ...p, price_bands: true }));
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Add Value Band</span>
                          </button>
                        </div>

                        <div className="hidden sm:grid sm:grid-cols-12 sm:gap-2 px-2 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          <div className="sm:col-span-4">Band Name</div>
                          <div className="sm:col-span-3">Lowest ₹</div>
                          <div className="sm:col-span-3">
                            Highest ₹ (blank = ∞)
                          </div>
                          <div className="sm:col-span-2">+ Extra Fee ₹</div>
                        </div>

                        <div className="space-y-2">
                          {draft.price_bands.map((band, idx) => (
                            <div
                              key={band.id || idx}
                              className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:grid-cols-12 sm:items-center"
                            >
                              <div className="sm:col-span-4">
                                <input
                                  type="text"
                                  value={band.label}
                                  onChange={(e) => {
                                    const next = [...draft.price_bands];
                                    next[idx] = {
                                      ...band,
                                      label: e.target.value,
                                    };
                                    updateDraft({ price_bands: next });
                                  }}
                                  placeholder="e.g., Up to ₹15 Lakh"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                              </div>

                              <div className="grid grid-cols-2 gap-2 sm:col-span-6">
                                <input
                                  type="number"
                                  min={0}
                                  value={band.min_price_inr}
                                  onChange={(e) => {
                                    const next = [...draft.price_bands];
                                    next[idx] = {
                                      ...band,
                                      min_price_inr: Math.max(
                                        0,
                                        Math.round(Number(e.target.value) || 0)
                                      ),
                                    };
                                    updateDraft({ price_bands: next });
                                  }}
                                  placeholder="Lowest ₹"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                                <input
                                  type="number"
                                  min={0}
                                  value={band.max_price_inr ?? ''}
                                  onChange={(e) => {
                                    const val = e.target.value.trim();
                                    const next = [...draft.price_bands];
                                    next[idx] = {
                                      ...band,
                                      max_price_inr:
                                        val === ''
                                          ? null
                                          : Math.max(
                                              0,
                                              Math.round(Number(val) || 0)
                                            ),
                                    };
                                    updateDraft({ price_bands: next });
                                  }}
                                  placeholder="∞ (No upper limit)"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
                                />
                              </div>

                              <div className="flex items-center gap-1.5 sm:col-span-2">
                                <input
                                  type="number"
                                  min={0}
                                  value={band.fee_inr}
                                  onChange={(e) => {
                                    const next = [...draft.price_bands];
                                    next[idx] = {
                                      ...band,
                                      fee_inr: Math.max(
                                        0,
                                        Math.round(Number(e.target.value) || 0)
                                      ),
                                    };
                                    updateDraft({ price_bands: next });
                                  }}
                                  placeholder="+₹"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft({
                                      price_bands: draft.price_bands.filter(
                                        (_, i) => i !== idx
                                      ),
                                    })
                                  }
                                  aria-label={`Remove ${band.label}`}
                                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Land / Floor Area Band Surcharges */}
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                              Land / Floor Area Price Bands (in sq.ft)
                            </h3>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Areas entered in Sangam, Acre, or sq.m are
                              automatically converted to sq.ft at checkout.
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              const lastMax =
                                draft.area_bands_sqft[
                                  draft.area_bands_sqft.length - 1
                                ]?.max_sqft;
                              const nextMin =
                                lastMax != null ? lastMax + 1 : 0;
                              const nextAreaBand: PayPerAreaBandSqft = {
                                id: `aband_${Date.now().toString(36).slice(-5)}`,
                                label: 'Custom Area Bracket',
                                min_sqft: nextMin,
                                max_sqft: null,
                                fee_inr: 100,
                              };
                              updateDraft({
                                area_bands_sqft: [
                                  ...draft.area_bands_sqft,
                                  nextAreaBand,
                                ],
                              });
                              setTouched((p) => ({ ...p, area_bands: true }));
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Add Area Band</span>
                          </button>
                        </div>

                        <div className="hidden sm:grid sm:grid-cols-12 sm:gap-2 px-2 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          <div className="sm:col-span-4">Area Band Name</div>
                          <div className="sm:col-span-3">Lowest sq.ft</div>
                          <div className="sm:col-span-3">
                            Highest sq.ft (blank = ∞)
                          </div>
                          <div className="sm:col-span-2">+ Extra Fee ₹</div>
                        </div>

                        <div className="space-y-2">
                          {draft.area_bands_sqft.map((band, idx) => (
                            <div
                              key={band.id || idx}
                              className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:grid-cols-12 sm:items-center"
                            >
                              <div className="sm:col-span-4">
                                <input
                                  type="text"
                                  value={band.label}
                                  onChange={(e) => {
                                    const next = [...draft.area_bands_sqft];
                                    next[idx] = {
                                      ...band,
                                      label: e.target.value,
                                    };
                                    updateDraft({ area_bands_sqft: next });
                                  }}
                                  placeholder="e.g., Compact Plot (up to 2,400 sq.ft)"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                              </div>

                              <div className="grid grid-cols-2 gap-2 sm:col-span-6">
                                <input
                                  type="number"
                                  min={0}
                                  value={band.min_sqft}
                                  onChange={(e) => {
                                    const next = [...draft.area_bands_sqft];
                                    next[idx] = {
                                      ...band,
                                      min_sqft: Math.max(
                                        0,
                                        Math.round(Number(e.target.value) || 0)
                                      ),
                                    };
                                    updateDraft({ area_bands_sqft: next });
                                  }}
                                  placeholder="Lowest sq.ft"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                                <input
                                  type="number"
                                  min={0}
                                  value={band.max_sqft ?? ''}
                                  onChange={(e) => {
                                    const val = e.target.value.trim();
                                    const next = [...draft.area_bands_sqft];
                                    next[idx] = {
                                      ...band,
                                      max_sqft:
                                        val === ''
                                          ? null
                                          : Math.max(
                                              0,
                                              Math.round(Number(val) || 0)
                                            ),
                                    };
                                    updateDraft({ area_bands_sqft: next });
                                  }}
                                  placeholder="∞ (No upper limit)"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
                                />
                              </div>

                              <div className="flex items-center gap-1.5 sm:col-span-2">
                                <input
                                  type="number"
                                  min={0}
                                  value={band.fee_inr}
                                  onChange={(e) => {
                                    const next = [...draft.area_bands_sqft];
                                    next[idx] = {
                                      ...band,
                                      fee_inr: Math.max(
                                        0,
                                        Math.round(Number(e.target.value) || 0)
                                      ),
                                    };
                                    updateDraft({ area_bands_sqft: next });
                                  }}
                                  placeholder="+₹"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft({
                                      area_bands_sqft:
                                        draft.area_bands_sqft.filter(
                                          (_, i) => i !== idx
                                        ),
                                    })
                                  }
                                  aria-label={`Remove ${band.label}`}
                                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3.5 py-2.5 text-xs text-[var(--ps-text-muted)]">
                      <strong className="text-[var(--ps-text)]">
                        {PAY_PER_MODULE_LABELS[draft.module_key]}
                      </strong>{' '}
                      uses flat duration options plus optional add-on extras
                      (Property value and land area bands apply only to Real
                      Estate Sale &amp; Rent passes).
                    </div>
                  )}

                  {/* Optional Boost Add-Ons (All Modules) */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Optional Add-On Extras ({draft.addons.length})
                        </h3>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Optional spotlight upgrades customers can add on top
                          of their pass at checkout.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        {BOOST_ADDON_PRESETS.map((preset) => {
                          const exists = draft.addons.some(
                            (a) => a.id === preset.key || a.key === preset.key
                          );
                          return (
                            <button
                              key={preset.key}
                              type="button"
                              disabled={exists}
                              onClick={() => handleAddBoostPreset(preset)}
                              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition ${
                                exists
                                  ? 'border-[var(--ps-border)] bg-[var(--ps-bg)]/50 text-[var(--ps-text-muted)] opacity-50 cursor-not-allowed'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer'
                              }`}
                            >
                              <span>+ {preset.label}</span>
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => {
                            const nextAddon: PayPerAddon = {
                              id: `boost_${Date.now().toString(36).slice(-4)}`,
                              key: `boost_${Date.now().toString(36).slice(-4)}`,
                              label: 'Custom Spotlight Extra',
                              price_inr: 49,
                              description: 'Priority visibility highlight',
                              enabled: true,
                            };
                            updateDraft({
                              addons: [...draft.addons, nextAddon],
                            });
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--ps-accent)] px-2.5 text-[11px] font-bold text-[var(--ps-accent-fg)] hover:opacity-90 cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                          <span>Add Extra</span>
                        </button>
                      </div>
                    </div>

                    {draft.addons.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-5 text-center text-xs text-[var(--ps-text-muted)]">
                        No optional add-on extras configured. Use the preset
                        buttons above to add checkout upgrades.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {draft.addons.map((addon, idx) => {
                          const isEnabled = addon.enabled !== false;
                          return (
                            <div
                              key={idx}
                              className={`grid grid-cols-1 gap-2 rounded-xl border p-2.5 sm:grid-cols-12 sm:items-center ${
                                isEnabled
                                  ? 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)]/60 opacity-75'
                              }`}
                            >
                              <div className="sm:col-span-2">
                                <input
                                  type="text"
                                  value={addon.id || addon.key || ''}
                                  onChange={(e) => {
                                    const cleanKey = e.target.value
                                      .toLowerCase()
                                      .replace(/[^a-z0-9_]/g, '_');
                                    const next = [...draft.addons];
                                    next[idx] = {
                                      ...addon,
                                      id: cleanKey,
                                      key: cleanKey,
                                    };
                                    updateDraft({ addons: next });
                                  }}
                                  placeholder="extra_id"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-[11px] text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                              </div>

                              <div className="sm:col-span-3">
                                <input
                                  type="text"
                                  value={addon.label}
                                  onChange={(e) => {
                                    const next = [...draft.addons];
                                    next[idx] = {
                                      ...addon,
                                      label: e.target.value,
                                    };
                                    updateDraft({ addons: next });
                                  }}
                                  placeholder="Extra Title"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                              </div>

                              <div className="sm:col-span-4">
                                <input
                                  type="text"
                                  value={addon.description || ''}
                                  onChange={(e) => {
                                    const next = [...draft.addons];
                                    next[idx] = {
                                      ...addon,
                                      description: e.target.value,
                                    };
                                    updateDraft({ addons: next });
                                  }}
                                  placeholder="Short checkout description"
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />
                              </div>

                              <div className="flex items-center gap-1.5 sm:col-span-3">
                                <input
                                  type="number"
                                  min={0}
                                  value={addon.price_inr}
                                  onChange={(e) => {
                                    const next = [...draft.addons];
                                    next[idx] = {
                                      ...addon,
                                      price_inr: Math.max(
                                        0,
                                        Math.round(Number(e.target.value) || 0)
                                      ),
                                    };
                                    updateDraft({ addons: next });
                                  }}
                                  placeholder="+₹"
                                  className="h-8 w-20 shrink-0 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-xs font-bold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                />

                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={isEnabled}
                                  onClick={() => {
                                    const next = [...draft.addons];
                                    next[idx] = {
                                      ...addon,
                                      enabled: !isEnabled,
                                    };
                                    updateDraft({ addons: next });
                                  }}
                                  className={`inline-flex h-8 items-center rounded-lg border px-2 text-[10px] font-bold uppercase cursor-pointer ${
                                    isEnabled
                                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                  }`}
                                >
                                  {isEnabled ? 'On' : 'Off'}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft({
                                      addons: draft.addons.filter(
                                        (_, i) => i !== idx
                                      ),
                                    })
                                  }
                                  aria-label={`Remove ${addon.label}`}
                                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}

              {/* STEP 4: LIVE PRICE PREVIEW & CHECKOUT SIMULATOR */}
              {activeSection === 'simulator' ? (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  {/* Left column: Simulator Inputs */}
                  <div className="space-y-3.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 lg:col-span-7">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                        Test Customer Checkout Price
                      </h3>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        Preview how your current duration options, price bands,
                        and limits calculate the final customer price.
                      </p>
                    </div>

                    {/* 1. Duration Option Selector Pills */}
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-[var(--ps-text)]">
                        1. Choose Pass Duration
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {draft.duration_slabs.map((slab) => {
                          const active = simDurationDays === slab.days;
                          const isDef = Boolean(
                            slab.is_default ?? slab.is_popular
                          );
                          return (
                            <button
                              key={slab.id || slab.days}
                              type="button"
                              onClick={() => setSimDurationDays(slab.days)}
                              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition cursor-pointer ${
                                active
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                              }`}
                            >
                              <span>{slab.label}</span>
                              <span className="font-mono font-bold">
                                ₹{slab.price_inr.toLocaleString('en-IN')}
                              </span>
                              {isDef ? (
                                <Star className="h-3 w-3 fill-current" />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 2. Real Estate Property Price & Area with Unit Switcher */}
                    {isRealEstate ? (
                      <div className="space-y-3 border-t border-[var(--ps-border)] pt-3">
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                            2.{' '}
                            {isRental
                              ? 'Monthly Rental Rate (₹ / month)'
                              : 'Total Property Sale Price (₹)'}
                          </label>
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="relative flex-1 min-w-[160px]">
                              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ps-text-muted)]">
                                ₹
                              </span>
                              <input
                                type="number"
                                min={0}
                                value={simPropertyPrice}
                                onChange={(e) =>
                                  setSimPropertyPrice(e.target.value)
                                }
                                className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-7 pr-3 text-xs font-bold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                              />
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {(isRental
                                ? [
                                    { label: '₹6k', val: '6000' },
                                    { label: '₹12k', val: '12000' },
                                    { label: '₹25k', val: '25000' },
                                  ]
                                : [
                                    { label: '₹12L', val: '1200000' },
                                    { label: '₹35L', val: '3500000' },
                                    { label: '₹80L', val: '8000000' },
                                    { label: '₹2Cr', val: '20000000' },
                                  ]
                              ).map((preset) => (
                                <button
                                  key={preset.val}
                                  type="button"
                                  onClick={() =>
                                    setSimPropertyPrice(preset.val)
                                  }
                                  className="inline-flex h-7 items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-[11px] font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                                >
                                  {preset.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div>
                          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                            <label className="text-xs font-semibold text-[var(--ps-text)]">
                              3. Land / Floor Area &amp; Unit
                            </label>
                            <div className="inline-flex items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
                              {(
                                [
                                  { id: 'sqft', label: 'sq.ft' },
                                  { id: 'sangam', label: 'Sangam' },
                                  { id: 'acre', label: 'Acre' },
                                  { id: 'sqm', label: 'sq.m' },
                                ] as Array<{
                                  id: PayPerAreaUnit;
                                  label: string;
                                }>
                              ).map((u) => (
                                <button
                                  key={u.id}
                                  type="button"
                                  onClick={() => setSimAreaUnit(u.id)}
                                  className={`h-7 rounded-md px-2.5 text-[11px] font-bold transition cursor-pointer ${
                                    simAreaUnit === u.id
                                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                  }`}
                                >
                                  {u.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={simAreaValue}
                            onChange={(e) => setSimAreaValue(e.target.value)}
                            className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                          />

                          {simQuote ? (
                            <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                              Converted Area:{' '}
                              <strong className="font-mono text-[var(--ps-text)]">
                                {formatAreaEquivalentHint(
                                  simQuote.normalized_area_sqft
                                )}
                              </strong>
                            </p>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    {/* Optional Add-On Extras Toggle Chips */}
                    <div className="space-y-1.5 border-t border-[var(--ps-border)] pt-3">
                      <label className="block text-xs font-semibold text-[var(--ps-text)]">
                        {isRealEstate ? '4.' : '2.'} Optional Add-On Extras
                      </label>
                      {draft.addons.filter((a) => a.enabled !== false).length ===
                      0 ? (
                        <p className="text-xs text-[var(--ps-text-muted)]">
                          No active add-on extras configured.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {draft.addons
                            .filter((a) => a.enabled !== false)
                            .map((addon) => {
                              const addonKey = addon.id || addon.key || '';
                              const selected = simAddonIds.includes(addonKey);
                              return (
                                <button
                                  key={addonKey}
                                  type="button"
                                  onClick={() =>
                                    setSimAddonIds((prev) =>
                                      selected
                                        ? prev.filter((id) => id !== addonKey)
                                        : [...prev, addonKey]
                                    )
                                  }
                                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition cursor-pointer ${
                                    selected
                                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                                  }`}
                                >
                                  <Sparkles className="h-3 w-3" />
                                  <span>{addon.label}</span>
                                  <span className="font-mono font-bold">
                                    +₹{addon.price_inr}
                                  </span>
                                </button>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right column: Itemized Live Breakdown Card + Included Features Summary */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4 space-y-3 lg:col-span-5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                        Customer Checkout Breakdown
                      </span>
                      <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        Quota-Free Pass
                      </span>
                    </div>

                    {simQuote ? (
                      <div className="space-y-2 text-xs">
                        <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                          <span>
                            Base Duration Fee ({simQuote.duration_slab_label})
                          </span>
                          <span className="font-mono font-semibold text-[var(--ps-text)]">
                            ₹{simQuote.base_slab_inr.toLocaleString('en-IN')}
                          </span>
                        </div>

                        {isRealEstate ? (
                          <>
                            <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                              <span className="truncate pr-2">
                                Value Band (
                                {simQuote.price_band_label || 'No match'})
                              </span>
                              <span className="font-mono font-semibold text-[var(--ps-text)]">
                                +₹
                                {simQuote.price_band_inr.toLocaleString('en-IN')}
                              </span>
                            </div>

                            <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                              <span className="truncate pr-2">
                                Area Band (
                                {simQuote.area_band_label || 'No match'})
                              </span>
                              <span className="font-mono font-semibold text-[var(--ps-text)]">
                                +₹
                                {simQuote.area_band_inr.toLocaleString('en-IN')}
                              </span>
                            </div>
                          </>
                        ) : null}

                        <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                          <span>
                            Selected Extras ({simQuote.selected_addons.length})
                          </span>
                          <span className="font-mono font-semibold text-[var(--ps-text)]">
                            +₹{simQuote.addons_inr.toLocaleString('en-IN')}
                          </span>
                        </div>

                        <div className="flex items-center justify-between border-t border-dashed border-[var(--ps-border)] pt-2 text-[var(--ps-text-muted)]">
                          <span>Subtotal Before Limits</span>
                          <span className="font-mono font-semibold text-[var(--ps-text)]">
                            ₹
                            {simQuote.raw_subtotal_inr.toLocaleString('en-IN')}
                          </span>
                        </div>

                        {(simQuote.raw_subtotal_inr < simQuote.min_cap_inr ||
                          (simQuote.max_cap_inr !== null &&
                            simQuote.raw_subtotal_inr >
                              simQuote.max_cap_inr)) && (
                          <div className="flex items-center justify-between rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                            <span>
                              {simQuote.raw_subtotal_inr < simQuote.min_cap_inr
                                ? `Lowest Price Limit Applied (₹${simQuote.min_cap_inr})`
                                : `Highest Price Limit Applied (₹${simQuote.max_cap_inr})`}
                            </span>
                            <span className="font-mono font-bold">
                              ₹{simQuote.total_inr.toLocaleString('en-IN')}
                            </span>
                          </div>
                        )}

                        <div className="flex items-center justify-between border-t border-[var(--ps-border)] pt-3">
                          <div>
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Final Customer Price
                            </div>
                            <div className="text-[10px] text-[var(--ps-text-muted)]">
                              Price limits: ₹
                              {draft.min_cap_inr.toLocaleString('en-IN')} –{' '}
                              {draft.max_cap_inr != null
                                ? `₹${draft.max_cap_inr.toLocaleString('en-IN')}`
                                : '∞'}
                            </div>
                          </div>
                          <div className="text-xl font-extrabold tabular-nums text-[var(--ps-accent)]">
                            ₹{simQuote.total_inr.toLocaleString('en-IN')}
                          </div>
                        </div>

                        {/* Included Features & Limits Compact Summary Strip */}
                        <div className="mt-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-1.5">
                          <div className="text-[11px] font-bold text-[var(--ps-text)]">
                            Included with This Pass
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {includedFeatureSummaryChips.map((chip) => (
                              <span
                                key={chip}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text)]"
                              >
                                <CheckCircle2 className="h-2.5 w-2.5 text-emerald-600 dark:text-emerald-400" />
                                <span>{chip}</span>
                              </span>
                            ))}
                          </div>
                        </div>

                        {/* Expiry Preview */}
                        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-1.5">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                            <Calendar className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                            <span>
                              Valid until {paidUntilPreviewDate} (
                              {simQuote.duration_days}d pass)
                            </span>
                          </div>
                          <div className="flex items-start gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
                            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            <span>
                              Does not use subscription plan slots and stays
                              live until its expiry date even if the
                              owner&apos;s plan changes.
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Sticky Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 sm:px-5">
              <div className="hidden sm:flex items-center gap-2 text-xs text-[var(--ps-text-muted)]">
                <span>
                  {draft.duration_slabs.length} Durations ({slabRangeLabel})
                </span>
                <span>·</span>
                <span>
                  Price Limits ₹{draft.min_cap_inr.toLocaleString('en-IN')} –{' '}
                  {draft.max_cap_inr != null
                    ? `₹${draft.max_cap_inr.toLocaleString('en-IN')}`
                    : '∞'}
                </span>
                <span>·</span>
                <span>{enabledBoostCount} Active Extras</span>
              </div>

              <div className="flex flex-1 sm:flex-initial items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={requestClose}
                  disabled={isSaving}
                  className="inline-flex h-9 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleClickSave}
                  disabled={isSaving}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>Save Pay-Per Rules</span>
                </button>
              </div>
            </div>
          </motion.div>

          {/* Discard Unsaved Changes ConfirmDialog */}
          <ConfirmDialog
            isOpen={discardConfirmOpen}
            title="Discard Unsaved Changes?"
            description="You have unsaved edits to this Pay-Per pass. Discard your changes and close?"
            confirmLabel="Discard Changes"
            cancelLabel="Keep Editing"
            variant="danger"
            onConfirm={() => {
              setDiscardConfirmOpen(false);
              setIsDirty(false);
              onClose();
            }}
            onCancel={() => setDiscardConfirmOpen(false)}
          />

          {/* Pre-Save Impact Summary ConfirmDialog */}
          <ConfirmDialog
            isOpen={saveConfirmOpen}
            title={`Save ${draft.label}?`}
            description={`Update pricing, duration options, and included features for ${draft.label} (${
              draft.is_enabled ? 'Enabled' : 'Disabled'
            }).`}
            impactSummary={[
              `Pass Status: ${draft.is_enabled ? 'Enabled for checkout' : 'Disabled'}`,
              `Duration Options: ${draft.duration_slabs.length} configured (${slabRangeLabel})`,
              `Minimum & Maximum Price Limits: ₹${draft.min_cap_inr.toLocaleString('en-IN')} – ${
                draft.max_cap_inr != null
                  ? `₹${draft.max_cap_inr.toLocaleString('en-IN')}`
                  : 'No upper limit (∞)'
              }`,
              `Included Features: ${includedFeatureSummaryChips.join(' · ')}`,
              ...(isRealEstate
                ? [
                    `Price Bands: ${draft.price_bands.length} Property Value Bands · ${draft.area_bands_sqft.length} Area Bands`,
                  ]
                : []),
              `Add-On Extras: ${enabledBoostCount} enabled (${draft.addons.length} total)`,
            ]}
            confirmLabel="Confirm & Save"
            cancelLabel="Review Again"
            variant="info"
            loading={isSaving}
            onConfirm={async () => {
              setSaveConfirmOpen(false);
              await onSave(draft);
            }}
            onCancel={() => setSaveConfirmOpen(false)}
          />
        </div>
      ) : null}
    </AnimatePresence>,
    document.body
  );
}
