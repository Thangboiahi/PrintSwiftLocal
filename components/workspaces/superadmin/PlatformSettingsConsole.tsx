'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Code2,
  Compass,
  CreditCard,
  Database,
  ExternalLink,
  EyeOff,
  FileText,
  ImagePlus,
  KeyRound,
  Loader2,
  LocateFixed,
  Megaphone,
  Package,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Rocket,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { FormModal } from '@/components/ui/FormModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { PhoneInput } from '@/components/ui/PhoneInput';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { toast } from '@/components/ui/ToastProvider';
import {
  extractSvgValidationError,
  sanitizeSvgMarkup,
} from '@/lib/brand/sanitize-svg';
import {
  normalizeAppIdentity,
  normalizeLegalPages,
  normalizeOfficeAndContact,
  normalizeOperationsConfig,
  type AppIdentityConfig,
  type BrandLogoMode,
  type LegalPagesConfig,
  type OfficeAndContactConfig,
  type OperationsConfig,
} from '@/lib/config/types';
import {
  CONSOLIDATED_VERTICAL_SWITCHES,
  applyVerticalPauseMessage,
  applyVerticalSwitchToggle,
  getVerticalPauseMessage,
  isVerticalEnabled,
} from '@/lib/config/service-switches';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { useAuth } from '@/lib/store';
import { updateAppSetting } from '@/lib/supabase/admin';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { updateHideSampleDataFlag } from '@/lib/supabase/platform-settings';
import {
  discardStagedStoragePaths,
  useStagedMedia,
} from '@/hooks/useStagedMedia';
import {
  APP_IDENTITY_MEDIA_ENTITY_ID,
  bindEntityMedia,
  mediaStoragePathFromPublicUrl,
} from '@/lib/supabase/storage';
import { guardWrite } from '@/lib/supabase/write-guard';

export interface PlatformSettingsConsoleProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
  onJumpToMonetization?: (target: 'plans' | 'payment_policies_gateway') => void;
  onJumpToAnnouncements?: () => void;
  initialOpenFeatureFlags?: boolean;
  featureFlagsNonce?: number;
}

type LegalEditorTab = 'terms_md' | 'privacy_md' | 'refund_policy_md';

const GROUPED_PLATFORM_KEYS = new Set([
  'app_identity',
  'office_and_contact',
  'legal_pages',
  'operations_config',
  'hide_sample_data',
  'payment_config',
  'shop_inventory_defaults',
]);

const GROUPED_APP_SETTING_KEYS = new Set(['show_sample_data']);

interface RawPlatformSettingRow {
  key: string;
  value: unknown;
  updated_at?: string | null;
}

interface RawAppSettingRow {
  setting_key: string;
  setting_value: string;
  updated_at?: string | null;
}

type RawSettingTarget = 'platform_settings' | 'app_settings';

interface RawEditorDraft {
  isNew: boolean;
  table: RawSettingTarget;
  key: string;
  valueText: string;
}

function summarizeJsonValue(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'string') return val.length > 60 ? `${val.slice(0, 60)}…` : val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    const str = JSON.stringify(val);
    return str.length > 72 ? `${str.slice(0, 72)}…` : str;
  } catch {
    return '[Object]';
  }
}

export function PlatformSettingsConsole({
  onNotice,
  onJumpToMonetization,
  onJumpToAnnouncements,
  initialOpenFeatureFlags = false,
  featureFlagsNonce = 0,
}: PlatformSettingsConsoleProps) {
  const { user } = useAuth();
  const {
    identity,
    office,
    legal,
    paymentConfig,
    operations,
    announcements,
    refreshConfig,
  } = useAppConfig();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      if (onNotice) {
        onNotice({ type, text });
      } else if (type === 'success') {
        toast.success(text);
      } else if (type === 'error') {
        toast.error(text);
      } else {
        toast.info(text);
      }
    },
    [onNotice]
  );

  // Raw tables state (for Advanced KV + shop_inventory_defaults read-only summary)
  const [rawPlatformRows, setRawPlatformRows] = useState<RawPlatformSettingRow[]>([]);
  const [rawAppRows, setRawAppRows] = useState<RawAppSettingRow[]>([]);
  const [isLoadingRaw, setIsLoadingRaw] = useState(true);
  const [showAllRawKeys, setShowAllRawKeys] = useState(false);

  // Modal open flags
  const [brandModalOpen, setBrandModalOpen] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [officeModalOpen, setOfficeModalOpen] = useState(false);
  const [switchesModalOpen, setSwitchesModalOpen] = useState(false);
  const [mapSearchModalOpen, setMapSearchModalOpen] = useState(false);
  const [rawModalOpen, setRawModalOpen] = useState(false);

  // Draft forms (initialized on modal open)
  const [identityDraft, setIdentityDraft] = useState<AppIdentityConfig>(() =>
    normalizeAppIdentity(identity)
  );
  const [legalDraft, setLegalDraft] = useState<LegalPagesConfig>(() =>
    normalizeLegalPages(legal)
  );
  const [activeLegalTab, setActiveLegalTab] = useState<LegalEditorTab>('terms_md');
  const [officeDraft, setOfficeDraft] = useState<OfficeAndContactConfig>(() =>
    normalizeOfficeAndContact(office)
  );
  const [opsDraft, setOpsDraft] = useState<OperationsConfig>(() =>
    normalizeOperationsConfig(operations)
  );
  const [rawDraft, setRawDraft] = useState<RawEditorDraft>({
    isNew: true,
    table: 'platform_settings',
    key: '',
    valueText: '{}',
  });

  // Auxiliary modal inputs
  const [placeholderInput, setPlaceholderInput] = useState('');
  const [trendingInput, setTrendingInput] = useState('');
  const [prohibitedInput, setProhibitedInput] = useState('');
  const stagedLightLogo = useStagedMedia({ preset: 'gallery', maxFiles: 1 });
  const stagedDarkLogo = useStagedMedia({ preset: 'gallery', maxFiles: 1 });
  const [svgUploadError, setSvgUploadError] = useState<string | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [rawTouched, setRawTouched] = useState<Record<string, boolean>>({});
  const [rawSubmitAttempted, setRawSubmitAttempted] = useState(false);

  // Busy flags
  const [savingTarget, setSavingTarget] = useState<string | null>(null);
  const [togglingProdMode, setTogglingProdMode] = useState(false);

  const loadRawSettings = useCallback(async () => {
    setIsLoadingRaw(true);
    try {
      if (!isSupabaseConfigured()) {
        setRawPlatformRows([]);
        setRawAppRows([]);
        return;
      }
      const [platRes, appRes] = await Promise.all([
        supabase
          .from('platform_settings')
          .select('key, value, updated_at')
          .order('key', { ascending: true }),
        supabase
          .from('app_settings')
          .select('setting_key, setting_value, updated_at')
          .order('setting_key', { ascending: true }),
      ]);
      if (!platRes.error && Array.isArray(platRes.data)) {
        setRawPlatformRows(platRes.data as RawPlatformSettingRow[]);
      }
      if (!appRes.error && Array.isArray(appRes.data)) {
        setRawAppRows(appRes.data as RawAppSettingRow[]);
      }
    } finally {
      setIsLoadingRaw(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadRawSettings();
    });
  }, [loadRawSettings]);

  const handleRefreshAll = async () => {
    setAppStatus('saving', 'Refreshing platform settings…');
    await Promise.all([refreshConfig(true), loadRawSettings()]);
    setAppStatus('success', 'Settings synced');
    notify('info', 'Platform & app settings refreshed from Supabase.');
  };

  const persistPlatformSetting = useCallback(
    async (key: string, value: unknown, successMsg: string): Promise<boolean> => {
      if (!isSupabaseConfigured()) {
        notify('error', 'Supabase is not configured in this environment.');
        return false;
      }
      setAppStatus('saving', `Saving ${key}…`);
      try {
        const { error } = await guardWrite(
          supabase
            .from('platform_settings')
            .upsert(
              {
                key,
                value,
                updated_by: user?.id || null,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'key' }
            )
            .select('key'),
          `Platform setting "${key}"`
        );
        if (error) {
          throw new Error(error.message);
        }
        await Promise.all([refreshConfig(true), loadRawSettings()]);
        setAppStatus('success', 'Settings saved');
        notify('success', successMsg);
        return true;
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : `Failed to save platform setting "${key}".`;
        setAppStatus('error', msg);
        notify('error', msg);
        return false;
      }
    },
    [loadRawSettings, notify, refreshConfig, user]
  );

  // Derived read-only summaries
  const shopDefaultPublishLimit = useMemo(() => {
    const row = rawPlatformRows.find((r) => r.key === 'shop_inventory_defaults');
    const parsed = Number(
      (row?.value as { default_publish_limit?: number } | null)?.default_publish_limit
    );
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 10;
  }, [rawPlatformRows]);

  const moduleSummary = useMemo(() => {
    const norm = normalizeOperationsConfig(operations);
    const paused = CONSOLIDATED_VERTICAL_SWITCHES.filter(
      (v) => !isVerticalEnabled(norm, v)
    );
    return {
      total: CONSOLIDATED_VERTICAL_SWITCHES.length,
      liveCount: CONSOLIDATED_VERTICAL_SWITCHES.length - paused.length,
      paused,
      hideSample: norm.hide_sample_data,
      enableDemoLogin: norm.enable_demo_login !== false && !norm.hide_sample_data,
      geofence: norm.geofence,
      placeholders: norm.search_placeholders,
      trending: norm.trending_suggestions,
      prohibited: norm.prohibited_items,
    };
  }, [operations]);

  // Live count of active announcements (from `app_announcements` single source of truth)
  const activeAnnouncementsCount = useMemo(() => {
    const nowMs = Date.now();
    return (announcements || []).filter((a) => {
      if (a.is_active === false) return false;
      if (a.starts_at && Date.parse(a.starts_at) > nowMs) return false;
      if (a.expires_at && Date.parse(a.expires_at) < nowMs) return false;
      return true;
    }).length;
  }, [announcements]);

  // Allow compact Superadmin top utility pill to deep-link directly into Modal 4 (Launch Mode & Service Switches)
  useEffect(() => {
    if (!initialOpenFeatureFlags) return;
    setOpsDraft(normalizeOperationsConfig(operations));
    setSwitchesModalOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenFeatureFlags, featureFlagsNonce]);

  const visibleRawPlatformRows = useMemo(() => {
    return rawPlatformRows.filter((row) => {
      if (row.key === 'shop_inventory_defaults') return false;
      return showAllRawKeys || !GROUPED_PLATFORM_KEYS.has(row.key);
    });
  }, [rawPlatformRows, showAllRawKeys]);

  const visibleRawAppRows = useMemo(() => {
    return rawAppRows.filter((row) => {
      return showAllRawKeys || !GROUPED_APP_SETTING_KEYS.has(row.setting_key);
    });
  }, [rawAppRows, showAllRawKeys]);

  // Quick toggle for Live Launch Mode
  const handleQuickToggleProductionMode = async () => {
    if (togglingProdMode) return;
    const nextHide = !moduleSummary.hideSample;
    const ok = await confirm({
      title: nextHide
        ? 'Switch to Live Launch Mode?'
        : 'Switch to Staging / Demo Mode?',
      description: nextHide
        ? 'Hides all sample listings, test records, and demo login accounts across the app.'
        : 'Shows sample preview records again for staging and testing.',
      confirmLabel: nextHide ? 'Enable Live Launch' : 'Switch to Staging',
      variant: 'warning',
    });
    if (!ok) return;

    setTogglingProdMode(true);
    try {
      const nextOps: OperationsConfig = {
        ...normalizeOperationsConfig(operations),
        hide_sample_data: nextHide,
        enable_demo_login: nextHide ? false : operations.enable_demo_login ?? true,
      };
      const [flagRes, appRes] = await Promise.all([
        updateHideSampleDataFlag(nextHide, user?.id || null),
        updateAppSetting('show_sample_data', !nextHide),
      ]);
      if (!flagRes.ok) throw new Error(flagRes.error || 'Failed to update launch mode.');
      if (!appRes.ok) throw new Error(appRes.error || 'Failed to sync launch visibility.');

      await persistPlatformSetting(
        'operations_config',
        nextOps,
        nextHide
          ? 'Live Launch Mode enabled — sample data and demo logins are hidden.'
          : 'Staging / Demo Mode enabled.'
      );
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Unable to update Launch Mode.'
      );
    } finally {
      setTogglingProdMode(false);
    }
  };

  // Deferred logo staging inside Brand Modal (uploads on Save)
  const handleStageLogo = (
    variant: 'light' | 'dark',
    file: File | undefined
  ) => {
    if (!file) return;
    if (
      file.type === 'image/svg+xml' ||
      file.name.toLowerCase().endsWith('.svg')
    ) {
      notify(
        'error',
        'Use the Inline SVG upload buttons for .svg files. Raster upload accepts PNG, JPG, or WebP.'
      );
      return;
    }
    const target = variant === 'light' ? stagedLightLogo : stagedDarkLogo;
    target.clearAll();
    target.stageFiles([file]);
    setIdentityDraft((prev) => ({
      ...prev,
      logo_mode: 'image_url',
    }));
    notify(
      'info',
      `${variant === 'light' ? 'Light' : 'Dark'} logo ready — it will upload when you save.`
    );
  };

  const handleSvgFilePick = async (
    target: 'custom_icon_svg' | 'custom_logo_svg',
    file: File | undefined
  ) => {
    if (!file) return;
    setSvgUploadError(null);
    if (!file.name.toLowerCase().endsWith('.svg') && file.type !== 'image/svg+xml') {
      const msg = 'Please select a valid .svg vector file.';
      setSvgUploadError(msg);
      notify('error', msg);
      return;
    }
    try {
      const rawText = await file.text();
      const validationErr = extractSvgValidationError(rawText);
      if (validationErr) {
        setSvgUploadError(validationErr);
        notify('error', validationErr);
        return;
      }
      const sanitized = sanitizeSvgMarkup(rawText);
      if (!sanitized) {
        const msg = 'SVG markup could not be safely sanitized.';
        setSvgUploadError(msg);
        notify('error', msg);
        return;
      }
      setIdentityDraft((prev) => ({
        ...prev,
        logo_mode: 'svg',
        [target]: sanitized,
      }));
      notify('info', 'SVG sanitized and ready to save.');
    } catch {
      const msg = 'Unable to read the selected SVG file.';
      setSvgUploadError(msg);
      notify('error', msg);
    }
  };

  const handleUseCurrentGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      notify('error', 'Browser geolocation is not supported on this device.');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setOfficeDraft((prev) => ({
          ...prev,
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        }));
        setLocatingGps(false);
        notify('info', 'Office GPS coordinates captured.');
      },
      (err) => {
        setLocatingGps(false);
        notify('error', err.message || 'Unable to capture current GPS.');
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  // Modal open handlers
  const openBrandModal = () => {
    setIdentityDraft(normalizeAppIdentity(identity));
    stagedLightLogo.clearAll();
    stagedDarkLogo.clearAll();
    setSvgUploadError(null);
    setBrandModalOpen(true);
  };

  const openLegalModal = (tab: LegalEditorTab = 'terms_md') => {
    setLegalDraft(normalizeLegalPages(legal));
    setActiveLegalTab(tab);
    setLegalModalOpen(true);
  };

  const openOfficeModal = () => {
    setOfficeDraft(normalizeOfficeAndContact(office));
    setOfficeModalOpen(true);
  };

  const openSwitchesModal = () => {
    setOpsDraft(normalizeOperationsConfig(operations));
    setSwitchesModalOpen(true);
  };

  const openMapSearchModal = () => {
    setOpsDraft(normalizeOperationsConfig(operations));
    setPlaceholderInput('');
    setTrendingInput('');
    setProhibitedInput('');
    setMapSearchModalOpen(true);
  };

  const openRawCreateModal = (table: RawSettingTarget) => {
    setRawDraft({
      isNew: true,
      table,
      key: '',
      valueText: table === 'platform_settings' ? '{\n  \n}' : '',
    });
    setRawTouched({});
    setRawSubmitAttempted(false);
    setRawModalOpen(true);
  };

  const openRawEditModal = (
    table: RawSettingTarget,
    key: string,
    rawVal: unknown
  ) => {
    setRawDraft({
      isNew: false,
      table,
      key,
      valueText:
        table === 'platform_settings'
          ? JSON.stringify(rawVal ?? {}, null, 2)
          : String(rawVal ?? ''),
    });
    setRawTouched({});
    setRawSubmitAttempted(false);
    setRawModalOpen(true);
  };

  // Save handlers
  const handleSaveBrand = async () => {
    if (identityDraft.logo_mode === 'svg') {
      const rawIcon = identityDraft.custom_icon_svg?.trim() || '';
      const rawFull = identityDraft.custom_logo_svg?.trim() || '';
      if (!rawIcon && !rawFull) {
        const msg =
          'Paste or upload at least one valid SVG (Icon or Full Logo), or switch logo mode.';
        setSvgUploadError(msg);
        notify('error', msg);
        return;
      }
      if (rawIcon && !sanitizeSvgMarkup(rawIcon)) {
        const msg = extractSvgValidationError(rawIcon) || 'Icon SVG markup is invalid.';
        setSvgUploadError(msg);
        notify('error', msg);
        return;
      }
      if (rawFull && !sanitizeSvgMarkup(rawFull)) {
        const msg = extractSvgValidationError(rawFull) || 'Full Logo SVG markup is invalid.';
        setSvgUploadError(msg);
        notify('error', msg);
        return;
      }
    }
    setSavingTarget('identity');
    const uploadedPaths: string[] = [];
    let sessionAccessToken: string | undefined;
    try {
      let nextDraft = { ...identityDraft };
      if (
        stagedLightLogo.items.length > 0 ||
        stagedDarkLogo.items.length > 0
      ) {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        sessionAccessToken = session?.access_token;

        if (stagedLightLogo.items.length > 0) {
          const uploadedLight = await stagedLightLogo.uploadAll({
            entityType: 'banner_image',
            accessToken: sessionAccessToken,
          });
          uploadedPaths.push(...uploadedLight.storagePaths);
          if (uploadedLight.urls[0]) {
            nextDraft = {
              ...nextDraft,
              logo_mode: 'image_url',
              logo_light_url: uploadedLight.urls[0],
            };
          }
        }
        if (stagedDarkLogo.items.length > 0) {
          const uploadedDark = await stagedDarkLogo.uploadAll({
            entityType: 'banner_image',
            accessToken: sessionAccessToken,
          });
          uploadedPaths.push(...uploadedDark.storagePaths);
          if (uploadedDark.urls[0]) {
            nextDraft = {
              ...nextDraft,
              logo_mode: 'image_url',
              logo_dark_url: uploadedDark.urls[0],
            };
          }
        }
      }

      const normalized = normalizeAppIdentity(nextDraft);
      const ok = await persistPlatformSetting(
        'app_identity',
        normalized,
        'Brand identity, logos, and announcement strip updated.'
      );
      if (!ok) {
        if (uploadedPaths.length > 0) {
          await discardStagedStoragePaths(uploadedPaths, sessionAccessToken);
        }
        return;
      }
      // v38b (MEDIA-X2): bind the current raster logos so the daily purge-media cron keeps them
      await bindEntityMedia(
        [normalized.logo_light_url, normalized.logo_dark_url, normalized.logo_url]
          .map((u) => mediaStoragePathFromPublicUrl(u))
          .filter((p): p is string => Boolean(p)),
        'banner_image',
        APP_IDENTITY_MEDIA_ENTITY_ID
      );
      stagedLightLogo.clearAll();
      stagedDarkLogo.clearAll();
      setBrandModalOpen(false);
    } catch (err) {
      if (uploadedPaths.length > 0) {
        await discardStagedStoragePaths(uploadedPaths, sessionAccessToken);
      }
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to save brand identity.'
      );
    } finally {
      setSavingTarget(null);
    }
  };

  const handleSaveLegal = async () => {
    setSavingTarget('legal');
    try {
      const nextLegal: LegalPagesConfig = {
        ...normalizeLegalPages(legalDraft),
        updated_at: new Date().toISOString(),
      };
      const ok = await persistPlatformSetting(
        'legal_pages',
        nextLegal,
        'Legal policy pages updated and published.'
      );
      if (ok) setLegalModalOpen(false);
    } finally {
      setSavingTarget(null);
    }
  };

  const handleSaveOffice = async () => {
    setSavingTarget('office');
    try {
      const normalized = normalizeOfficeAndContact(officeDraft);
      const ok = await persistPlatformSetting(
        'office_and_contact',
        normalized,
        'District office address, GPS pin, and support channels saved.'
      );
      if (ok) setOfficeModalOpen(false);
    } finally {
      setSavingTarget(null);
    }
  };

  const handleSaveSwitches = async () => {
    setSavingTarget('switches');
    try {
      const normalized = normalizeOperationsConfig(opsDraft);
      await updateHideSampleDataFlag(normalized.hide_sample_data, user?.id || null);
      await updateAppSetting('show_sample_data', !normalized.hide_sample_data);
      const ok = await persistPlatformSetting(
        'operations_config',
        normalized,
        'Module kill switches and maintenance notices updated.'
      );
      if (ok) setSwitchesModalOpen(false);
    } finally {
      setSavingTarget(null);
    }
  };

  const handleSaveMapSearch = async () => {
    setSavingTarget('map_search');
    try {
      const normalized = normalizeOperationsConfig(opsDraft);
      const ok = await persistPlatformSetting(
        'operations_config',
        normalized,
        'Geofence center, radius, and search defaults saved.'
      );
      if (ok) setMapSearchModalOpen(false);
    } finally {
      setSavingTarget(null);
    }
  };

  // Raw KV validation
  const rawValidationErrors = useMemo(() => {
    const errs: { key?: string; value?: string } = {};
    const cleanKey = rawDraft.key.trim();
    if (!cleanKey) {
      errs.key = 'Setting key is required.';
    } else if (!/^[a-z0-9_.-]+$/i.test(cleanKey)) {
      errs.key = 'Use letters, numbers, underscores, hyphens, or dots only.';
    } else if (
      rawDraft.table === 'platform_settings' &&
      cleanKey === 'shop_inventory_defaults'
    ) {
      errs.key =
        'Manage shop_inventory_defaults in Monetization & Billing → Subscription Plans.';
    }
    if (rawDraft.table === 'platform_settings') {
      try {
        JSON.parse(rawDraft.valueText);
      } catch {
        errs.value = 'Value must be valid JSON for platform_settings.';
      }
    }
    return errs;
  }, [rawDraft]);

  const rawSummaryErrors = useMemo(() => {
    const list: string[] = [];
    if (rawValidationErrors.key) list.push(rawValidationErrors.key);
    if (rawValidationErrors.value) list.push(rawValidationErrors.value);
    return list;
  }, [rawValidationErrors]);

  const handleSaveRawSetting = async () => {
    setRawSubmitAttempted(true);
    if (rawSummaryErrors.length > 0) return;

    const cleanKey = rawDraft.key.trim();
    setSavingTarget('raw');
    try {
      if (rawDraft.table === 'platform_settings') {
        const parsedJson = JSON.parse(rawDraft.valueText);
        const ok = await persistPlatformSetting(
          cleanKey,
          parsedJson,
          `Saved platform_settings.${cleanKey}.`
        );
        if (ok) setRawModalOpen(false);
      } else {
        const res = await updateAppSetting(cleanKey, rawDraft.valueText.trim());
        if (!res.ok) {
          throw new Error(res.error || `Failed to save app_settings.${cleanKey}.`);
        }
        await loadRawSettings();
        notify('success', `Saved app_settings.${cleanKey}.`);
        setRawModalOpen(false);
      }
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to save setting.'
      );
    } finally {
      setSavingTarget(null);
    }
  };

  const appendChip = (
    field: 'search_placeholders' | 'trending_suggestions' | 'prohibited_items',
    raw: string,
    clearFn: (v: string) => void
  ) => {
    const val = raw.trim();
    if (!val) return;
    setOpsDraft((prev) => ({
      ...prev,
      [field]: prev[field].includes(val) ? prev[field] : [...prev[field], val],
    }));
    clearFn('');
  };

  const removeChip = (
    field: 'search_placeholders' | 'trending_suggestions' | 'prohibited_items',
    idx: number
  ) => {
    setOpsDraft((prev) => ({
      ...prev,
      [field]: prev[field].filter((_, i) => i !== idx),
    }));
  };

  const legalPreviewHref =
    activeLegalTab === 'terms_md'
      ? '/legal/terms'
      : activeLegalTab === 'privacy_md'
        ? '/legal/privacy'
        : '/legal/refund-policy';

  const brandPreviewIdentity: AppIdentityConfig = {
    ...identityDraft,
    logo_light_url:
      stagedLightLogo.items[0]?.previewUrl || identityDraft.logo_light_url,
    logo_dark_url:
      stagedDarkLogo.items[0]?.previewUrl || identityDraft.logo_dark_url,
  };

  const brandDirty =
    JSON.stringify(identityDraft) !== JSON.stringify(normalizeAppIdentity(identity)) ||
    stagedLightLogo.items.length > 0 ||
    stagedDarkLogo.items.length > 0;
  const legalDirty =
    JSON.stringify(legalDraft) !== JSON.stringify(normalizeLegalPages(legal));
  const officeDirty =
    JSON.stringify(officeDraft) !==
    JSON.stringify(normalizeOfficeAndContact(office));
  const opsDirty =
    JSON.stringify(opsDraft) !== JSON.stringify(normalizeOperationsConfig(operations));

  return (
    <div className="space-y-4" data-testid="platform-settings-console">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-[var(--ps-text)]">
              Platform &amp; App Settings
            </h2>
            <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-text-muted)]">
              {rawPlatformRows.length} platform · {rawAppRows.length} app keys
            </span>
          </div>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Categorized live configuration from{' '}
            <code className="font-mono">platform_settings</code> and{' '}
            <code className="font-mono">app_settings</code>. Tap Edit on any card to update in a focused modal.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRefreshAll()}
          disabled={isLoadingRaw}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-55 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoadingRaw ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Categorized Preview Cards Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Card 1: Brand, Identity & Legal */}
        <article className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                  <Sparkles className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[var(--ps-text)]">
                    Brand, Identity &amp; Legal
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Logos, global announcement strip &amp; legal policy pages
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[var(--ps-text-muted)]">
                {identity.logo_mode || 'default'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5">
              <DDoodleLogo variant="full" size={28} showTagline />
              <span className="rounded-md bg-[var(--ps-surface)] border border-[var(--ps-border)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                {identity.short_name}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {onJumpToAnnouncements ? (
                <button
                  type="button"
                  onClick={onJumpToAnnouncements}
                  data-testid="brand-card-jump-announcements-btn"
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer"
                >
                  <Megaphone className="h-3 w-3 text-[var(--ps-accent)]" />
                  <span>
                    Announcements:{' '}
                    <strong>
                      {activeAnnouncementsCount}{' '}
                      {activeAnnouncementsCount === 1 ? 'Active' : 'Active'}
                    </strong>
                  </span>
                  <ArrowUpRight className="h-3 w-3 opacity-70" />
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                  <Megaphone className="h-3 w-3 text-[var(--ps-accent)]" />
                  <span>
                    Announcements: <strong>{activeAnnouncementsCount} Active</strong>
                  </span>
                </span>
              )}
              <Link
                href="/legal/terms"
                target="_blank"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
              >
                <span>Terms</span>
                <ExternalLink className="h-3 w-3" />
              </Link>
              <Link
                href="/legal/privacy"
                target="_blank"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
              >
                <span>Privacy</span>
                <ExternalLink className="h-3 w-3" />
              </Link>
              <Link
                href="/legal/refund-policy"
                target="_blank"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
              >
                <span>Refund</span>
                <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--ps-border)] pt-3">
            <button
              type="button"
              onClick={openBrandModal}
              data-testid="edit-brand-identity-card-btn"
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit Brand &amp; Logos</span>
            </button>
            <button
              type="button"
              onClick={() => openLegalModal('terms_md')}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Legal CMS</span>
            </button>
          </div>
        </article>

        {/* Card 2: District Office & Support Contact */}
        <article className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                  <Building2 className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[var(--ps-text)]">
                    District Office &amp; Support Contact
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Official address, phone, WhatsApp, email &amp; office pin
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--ps-text-muted)]">
                {office.lat.toFixed(3)}, {office.lng.toFixed(3)}
              </span>
            </div>

            <p className="line-clamp-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)]">
              {office.address || 'No office address configured yet'}
            </p>

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                Phone: <strong>{office.phone || '—'}</strong>
              </span>
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                WhatsApp: <strong>{office.whatsapp || '—'}</strong>
              </span>
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                Email: <strong>{office.email || '—'}</strong>
              </span>
              {office.operating_hours && (
                <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text-muted)]">
                  {office.operating_hours}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end border-t border-[var(--ps-border)] pt-3">
            <button
              type="button"
              onClick={openOfficeModal}
              data-testid="edit-office-contact-card-btn"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit Office &amp; Support Contact</span>
            </button>
          </div>
        </article>

        {/* Card 3: Launch Mode & Service Switches */}
        <article className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                  {moduleSummary.hideSample ? (
                    <Rocket className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <EyeOff className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                  )}
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[var(--ps-text)]">
                    Launch Mode &amp; Service Switches
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Control sample data, demo login accounts &amp; live services
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={moduleSummary.hideSample}
                disabled={togglingProdMode}
                onClick={() => void handleQuickToggleProductionMode()}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold transition cursor-pointer disabled:opacity-60 ${
                  moduleSummary.hideSample
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {togglingProdMode ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Power className="h-3.5 w-3.5" />
                )}
                <span>{moduleSummary.hideSample ? 'Live Launch' : 'Staging'}</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                {moduleSummary.liveCount} / {moduleSummary.total} Services Live
              </span>
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text-muted)]">
                Demo Logins:{' '}
                <strong className="text-[var(--ps-text)]">
                  {moduleSummary.enableDemoLogin ? 'Shown' : 'Hidden'}
                </strong>
              </span>
              {moduleSummary.paused.length > 0 ? (
                moduleSummary.paused.map((mod) => (
                  <span
                    key={mod.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 font-semibold text-rose-700 dark:text-rose-300"
                  >
                    <ShieldAlert className="h-3 w-3" />
                    Paused: {mod.shortTitle}
                  </span>
                ))
              ) : (
                <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text-muted)]">
                  All services running normally
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end border-t border-[var(--ps-border)] pt-3">
            <button
              type="button"
              onClick={openSwitchesModal}
              data-testid="edit-module-switches-card-btn"
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Manage Service Switches</span>
            </button>
          </div>
        </article>

        {/* Card 4: Map, Search & Operational Defaults */}
        <article className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                  <Compass className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[var(--ps-text)]">
                    Map, Search &amp; Operational Defaults
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Default geofence center/zoom, search prompts &amp; prohibited items
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-text-muted)]">
                {moduleSummary.geofence.service_radius_km} km · z{moduleSummary.geofence.default_zoom}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 font-mono text-[var(--ps-text)]">
                Center: {moduleSummary.geofence.center_lat.toFixed(4)},{' '}
                {moduleSummary.geofence.center_lng.toFixed(4)}
              </span>
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                Placeholders: <strong>{moduleSummary.placeholders.length}</strong>
              </span>
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                Trending Chips: <strong>{moduleSummary.trending.length}</strong>
              </span>
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                Prohibited Items: <strong>{moduleSummary.prohibited.length}</strong>
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end border-t border-[var(--ps-border)] pt-3">
            <button
              type="button"
              onClick={openMapSearchModal}
              data-testid="edit-map-search-card-btn"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit Geofence &amp; Search Defaults</span>
            </button>
          </div>
        </article>

        {/* Card 5: UPI, Escrow & Shop Inventory Defaults (Read-Only Cross-Link Summary) */}
        <article className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 lg:col-span-2">
          <div className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                  <CreditCard className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[var(--ps-text)]">
                    UPI, Escrow &amp; Shop Inventory Defaults
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Authoritatively managed inside <strong>Monetization &amp; Billing</strong> to avoid duplicate configuration surfaces.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onJumpToMonetization && (
                  <>
                    <button
                      type="button"
                      onClick={() => onJumpToMonetization('payment_policies_gateway')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <CreditCard className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                      <span>Payment Policies &amp; Keys</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onJumpToMonetization('plans')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <Package className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                      <span>Edit Shop Limit in Plans</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 text-[11px]">
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                Gateway Mode:{' '}
                <strong className="uppercase">{paymentConfig.payment_mode.replace(/_/g, ' ')}</strong>
              </span>
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                Manual UPI ID:{' '}
                <strong className="font-mono">{paymentConfig.upi_id || 'Not set'}</strong>
              </span>
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                Default Method:{' '}
                <strong className="uppercase">
                  {paymentConfig.default_method.replace(/_/g, ' ')}
                </strong>
              </span>
              <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[var(--ps-text)]">
                Shop Inventory Default:{' '}
                <strong>
                  {shopDefaultPublishLimit} Published (1×) · {shopDefaultPublishLimit * 2} Vault (2×)
                </strong>
              </span>
            </div>
          </div>
        </article>
      </div>

      {/* Card 6: Advanced / Raw Key-Value Store */}
      <section className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
              <Database className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[var(--ps-text)]">
                Advanced / Raw Key-Value Settings
              </h3>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Remaining custom keys from <code className="font-mono">platform_settings</code> (JSONB) and{' '}
                <code className="font-mono">app_settings</code> (text).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAllRawKeys((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <span>{showAllRawKeys ? 'Hide Grouped Keys' : 'Show All Keys'}</span>
            </button>
            <button
              type="button"
              onClick={() => openRawCreateModal('platform_settings')}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Raw Key</span>
            </button>
          </div>
        </div>

        {isLoadingRaw ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="dd-shimmer h-16 w-full rounded-xl border border-[var(--ps-border)]"
              />
            ))}
          </div>
        ) : visibleRawPlatformRows.length === 0 && visibleRawAppRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
            All active settings are managed in the categorized cards above. Click{' '}
            <strong>Show All Keys</strong> to inspect raw JSON payloads or{' '}
            <strong>Add Raw Key</strong> to create a custom flag.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {visibleRawPlatformRows.map((row) => (
              <div
                key={`plat-${row.key}`}
                className="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--ps-accent)]">
                      platform_settings
                    </span>
                    <code className="truncate font-mono text-xs font-bold text-[var(--ps-text)]">
                      {row.key}
                    </code>
                  </div>
                  <p className="truncate font-mono text-[11px] text-[var(--ps-text-muted)]">
                    {summarizeJsonValue(row.value)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openRawEditModal('platform_settings', row.key, row.value)}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </button>
              </div>
            ))}

            {visibleRawAppRows.map((row) => (
              <div
                key={`app-${row.setting_key}`}
                className="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                      app_settings
                    </span>
                    <code className="truncate font-mono text-xs font-bold text-[var(--ps-text)]">
                      {row.setting_key}
                    </code>
                  </div>
                  <p className="truncate font-mono text-[11px] text-[var(--ps-text-muted)]">
                    {row.setting_value || '—'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    openRawEditModal('app_settings', row.setting_key, row.setting_value)
                  }
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* MODAL 1: Brand Identity & Logos */}
      <FormModal
        isOpen={brandModalOpen}
        onClose={() => {
          stagedLightLogo.clearAll();
          stagedDarkLogo.clearAll();
          setBrandModalOpen(false);
        }}
        title="Edit Brand Identity, Logos & Announcement Strip"
        subtitle="Writes platform_settings.app_identity across Splash, Header, and Hub Selector."
        isDirty={brandDirty}
        isValid={Boolean(identityDraft.app_name.trim())}
        validationSummary={
          identityDraft.app_name.trim() ? [] : ['App Name is required.']
        }
        confirmSubmitTitle="Publish Brand Identity Changes?"
        confirmSubmitDescription="Updates brand name, logos, and the global announcement strip live across all sessions."
        maxWidthClassName="max-w-3xl"
        onSubmit={handleSaveBrand}
        isSubmitting={savingTarget === 'identity'}
        submitLabel="Save Brand Changes"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                App Name *
              </label>
              <input
                type="text"
                value={identityDraft.app_name}
                onChange={(e) =>
                  setIdentityDraft((p) => ({ ...p, app_name: e.target.value }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                Short Name (Header)
              </label>
              <input
                type="text"
                value={identityDraft.short_name}
                onChange={(e) =>
                  setIdentityDraft((p) => ({ ...p, short_name: e.target.value }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                Tagline
              </label>
              <input
                type="text"
                value={identityDraft.tagline}
                onChange={(e) =>
                  setIdentityDraft((p) => ({ ...p, tagline: e.target.value }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
            </div>
          </div>

          {/* Logo Engine */}
          <div className="space-y-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--ps-text)]">
                Brand Logo Source
              </span>
              <div className="inline-flex flex-wrap gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1">
                {(
                  [
                    { id: 'default', label: 'Default Vector' },
                    { id: 'svg', label: 'Custom SVG' },
                    { id: 'image_url', label: 'Image URL' },
                  ] as Array<{ id: BrandLogoMode; label: string }>
                ).map((opt) => {
                  const active = (identityDraft.logo_mode ?? 'default') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSvgUploadError(null);
                        setIdentityDraft((p) => ({ ...p, logo_mode: opt.id }));
                      }}
                      className={`min-h-[36px] rounded-lg px-3 text-xs font-bold transition cursor-pointer ${
                        active
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Light Mode Preview
                </div>
                <DDoodleLogo
                  variant="full"
                  size={30}
                  showTagline
                  overrideIdentity={brandPreviewIdentity}
                />
              </div>
              <div className="dark rounded-xl border border-slate-800 bg-slate-950 p-3">
                <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Dark Mode Preview
                </div>
                <DDoodleLogo
                  variant="full"
                  size={30}
                  showTagline
                  overrideIdentity={brandPreviewIdentity}
                />
              </div>
            </div>

            {identityDraft.logo_mode === 'svg' && (
              <div className="space-y-3">
                {svgUploadError && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{svgUploadError}</span>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {(
                    [
                      {
                        field: 'custom_icon_svg' as const,
                        label: 'Icon Mark SVG (Square)',
                      },
                      {
                        field: 'custom_logo_svg' as const,
                        label: 'Full Logo SVG (Optional)',
                      },
                    ] as const
                  ).map((item) => (
                    <div
                      key={item.field}
                      className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                          <Code2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          {item.label}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <label className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-semibold text-[var(--ps-text)] cursor-pointer">
                            <Upload className="h-3 w-3" />
                            <span>.svg</span>
                            <input
                              type="file"
                              accept=".svg,image/svg+xml"
                              className="hidden"
                              onChange={(e) => {
                                void handleSvgFilePick(item.field, e.target.files?.[0]);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          {identityDraft[item.field] && (
                            <button
                              type="button"
                              onClick={() =>
                                setIdentityDraft((p) => ({ ...p, [item.field]: null }))
                              }
                              aria-label={`Clear ${item.label}`}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <textarea
                        rows={3}
                        value={identityDraft[item.field] || ''}
                        onChange={(e) => {
                          setSvgUploadError(null);
                          setIdentityDraft((p) => ({
                            ...p,
                            [item.field]: e.target.value || null,
                          }));
                        }}
                        placeholder="<svg viewBox='0 0 64 64'>...</svg>"
                        className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 font-mono text-[11px] text-[var(--ps-text)]"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {identityDraft.logo_mode === 'image_url' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(['light', 'dark'] as const).map((variant) => {
                  const staged =
                    variant === 'light' ? stagedLightLogo : stagedDarkLogo;
                  const stagedPreview = staged.items[0]?.previewUrl || null;
                  const url =
                    variant === 'light'
                      ? identityDraft.logo_light_url
                      : identityDraft.logo_dark_url;
                  return (
                    <div
                      key={variant}
                      className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="block text-xs font-bold capitalize text-[var(--ps-text)]">
                            {variant} Mode Logo URL
                          </span>
                          {stagedPreview && (
                            <span className="block text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              Staged — uploads on save
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <label className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-semibold text-[var(--ps-text)] cursor-pointer">
                            {staged.isUploading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <ImagePlus className="h-3.5 w-3.5" />
                            )}
                            <span>{stagedPreview ? 'Change' : 'Choose'}</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                handleStageLogo(variant, e.target.files?.[0]);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          {stagedPreview && (
                            <button
                              type="button"
                              onClick={() => staged.clearAll()}
                              aria-label={`Clear staged ${variant} logo`}
                              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        type="url"
                        value={url || ''}
                        onChange={(e) =>
                          setIdentityDraft((p) => ({
                            ...p,
                            logo_light_url:
                              variant === 'light'
                                ? e.target.value || null
                                : p.logo_light_url,
                            logo_dark_url:
                              variant === 'dark'
                                ? e.target.value || null
                                : p.logo_dark_url,
                          }))
                        }
                        placeholder="https://…"
                        className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Authoritative Announcement Strip Cross-Link (Single Source of Truth: app_announcements) */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
            <div className="min-w-0 space-y-0.5">
              <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                <Megaphone className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                Live Announcement Strip ({activeAnnouncementsCount} Active)
              </span>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Global header ticker slides are managed centrally in{' '}
                <strong className="text-[var(--ps-text)]">
                  Homepage &amp; Promos → Announcements &amp; Banners
                </strong>{' '}
                (<code className="font-mono">app_announcements</code>).
              </p>
            </div>
            {onJumpToAnnouncements && (
              <button
                type="button"
                onClick={() => {
                  setBrandModalOpen(false);
                  onJumpToAnnouncements();
                }}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
              >
                <span>Manage Announcements</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </FormModal>

      {/* MODAL 2: Legal Policy Markdown CMS */}
      <FormModal
        isOpen={legalModalOpen}
        onClose={() => setLegalModalOpen(false)}
        title="Legal Policies CMS (Markdown)"
        subtitle="Writes platform_settings.legal_pages rendered on /legal/terms, /legal/privacy, and /legal/refund-policy."
        isDirty={legalDirty}
        isValid={true}
        maxWidthClassName="max-w-3xl"
        onSubmit={handleSaveLegal}
        isSubmitting={savingTarget === 'legal'}
        submitLabel="Publish Legal Policies"
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
              {(
                [
                  { id: 'terms_md', label: 'Terms of Service' },
                  { id: 'privacy_md', label: 'Privacy Policy' },
                  { id: 'refund_policy_md', label: 'Refund Policy' },
                ] as Array<{ id: LegalEditorTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveLegalTab(tab.id)}
                  className={`min-h-[38px] rounded-lg px-3 text-xs font-bold transition cursor-pointer ${
                    activeLegalTab === tab.id
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <Link
              href={legalPreviewHref}
              target="_blank"
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)]"
            >
              <span>Open Live Page</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </div>

          <textarea
            rows={12}
            value={legalDraft[activeLegalTab]}
            onChange={(e) =>
              setLegalDraft((p) => ({ ...p, [activeLegalTab]: e.target.value }))
            }
            placeholder="# Policy Heading…"
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 font-mono text-xs text-[var(--ps-text)]"
          />
        </div>
      </FormModal>

      {/* MODAL 3: District Office & Support Contact */}
      <FormModal
        isOpen={officeModalOpen}
        onClose={() => setOfficeModalOpen(false)}
        title="Edit District Office & Support Contact"
        subtitle="Writes platform_settings.office_and_contact used on Contact, About, and HelpBot drawers."
        isDirty={officeDirty}
        isValid={true}
        maxWidthClassName="max-w-2xl"
        onSubmit={handleSaveOffice}
        isSubmitting={savingTarget === 'office'}
        submitLabel="Save Office & Contact"
      >
        <div className="space-y-4">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                District Office Address
              </label>
              <input
                type="text"
                value={officeDraft.address}
                onChange={(e) =>
                  setOfficeDraft((p) => ({ ...p, address: e.target.value }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
            </div>
            <button
              type="button"
              onClick={handleUseCurrentGps}
              disabled={locatingGps}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              {locatingGps ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LocateFixed className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              )}
              <span>Use GPS</span>
            </button>
          </div>

          <MapCoordinatePicker
            mode="point"
            label="District Office Location Pin"
            helperText="Center the crosshair over the DD oodle office entrance."
            coordinates={{ lat: officeDraft.lat, lng: officeDraft.lng }}
            onChangeCoordinates={(next) =>
              setOfficeDraft((p) => ({ ...p, lat: next.lat, lng: next.lng }))
            }
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PhoneInput
              label="Support Phone"
              value={officeDraft.phone}
              onChange={(val) => setOfficeDraft((p) => ({ ...p, phone: val }))}
              placeholder="98620 00000"
            />
            <PhoneInput
              label="WhatsApp Number"
              value={officeDraft.whatsapp}
              onChange={(val) => setOfficeDraft((p) => ({ ...p, whatsapp: val }))}
              placeholder="98620 00000"
            />
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                Support Email
              </label>
              <input
                type="email"
                value={officeDraft.email}
                onChange={(e) =>
                  setOfficeDraft((p) => ({ ...p, email: e.target.value }))
                }
                placeholder="support@ddoodle.in"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                Operating Hours
              </label>
              <input
                type="text"
                value={officeDraft.operating_hours}
                onChange={(e) =>
                  setOfficeDraft((p) => ({
                    ...p,
                    operating_hours: e.target.value,
                  }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
              WhatsApp Enquiry Template (supports {'{{title}}'})
            </label>
            <input
              type="text"
              value={officeDraft.whatsapp_enquiry_template}
              onChange={(e) =>
                setOfficeDraft((p) => ({
                  ...p,
                  whatsapp_enquiry_template: e.target.value,
                }))
              }
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
            />
          </div>
        </div>
      </FormModal>

      {/* MODAL 4: Launch Mode & Service Switches */}
      <FormModal
        isOpen={switchesModalOpen}
        onClose={() => setSwitchesModalOpen(false)}
        title="Launch Mode & Service Switches"
        subtitle="Switch between Live Launch and Staging Mode, manage demo login visibility, or pause any service temporarily."
        isDirty={opsDirty}
        isValid={true}
        confirmSubmitTitle="Save Launch Mode & Service Switches?"
        confirmSubmitDescription="Changes to Launch Mode, demo login visibility, and paused services take effect immediately across the app."
        maxWidthClassName="max-w-2xl"
        onSubmit={handleSaveSwitches}
        isSubmitting={savingTarget === 'switches'}
        submitLabel="Save Service Switches"
      >
        <div className="space-y-3">
          {/* Launch Mode Toggle */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
              opsDraft.hide_sample_data
                ? 'border-emerald-500/40 bg-emerald-500/8'
                : 'border-amber-500/40 bg-amber-500/8'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                {opsDraft.hide_sample_data ? (
                  <Rocket className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <EyeOff className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                )}
                <span>Launch Mode (Hide Sample &amp; Test Data)</span>
              </div>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                {opsDraft.hide_sample_data
                  ? 'Live Launch: All sample listings, test records, and demo login accounts are hidden from visitors.'
                  : 'Staging / Demo Mode: Sample preview records remain visible for testing. Turn ON before public launch.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={opsDraft.hide_sample_data}
              data-testid="modal-production-lock-switch"
              onClick={() =>
                setOpsDraft((prev) => {
                  const nextLive = !prev.hide_sample_data;
                  return {
                    ...prev,
                    hide_sample_data: nextLive,
                    enable_demo_login: nextLive ? false : prev.enable_demo_login ?? true,
                  };
                })
              }
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition cursor-pointer ${
                opsDraft.hide_sample_data
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'border border-amber-500/45 bg-[var(--ps-surface)] text-amber-800 dark:text-amber-300'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              <span>
                {opsDraft.hide_sample_data ? 'Live Launch' : 'Staging / Demo Mode'}
              </span>
            </button>
          </div>

          {/* Companion Toggle: Demo Login Accounts on Sign-In */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
              opsDraft.hide_sample_data
                ? 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 opacity-75'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                <KeyRound className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Show Demo Login Accounts on Sign-In</span>
              </div>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                {opsDraft.hide_sample_data
                  ? 'Automatically turned OFF while Live Launch Mode is active.'
                  : 'Shows the quick-fill test account selector on the Sign-In screen so reviewers can test each role easily.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={!opsDraft.hide_sample_data && opsDraft.enable_demo_login !== false}
              disabled={opsDraft.hide_sample_data}
              data-testid="modal-demo-login-switch"
              onClick={() =>
                setOpsDraft((prev) => ({
                  ...prev,
                  enable_demo_login: !(prev.enable_demo_login !== false),
                }))
              }
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition ${
                opsDraft.hide_sample_data
                  ? 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] cursor-not-allowed'
                  : opsDraft.enable_demo_login !== false
                    ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 cursor-pointer'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] cursor-pointer'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              <span>
                {!opsDraft.hide_sample_data && opsDraft.enable_demo_login !== false
                  ? 'Shown'
                  : 'Hidden'}
              </span>
            </button>
          </div>

          {/* v42c: Live Navigation & Live Trip Tracking Kill-Switches */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[var(--ps-text)]">In-App Live Navigation</p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Turn-by-turn HUD on Explore maps.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                data-testid="settings-toggle-live-navigation"
                aria-checked={opsDraft.enable_live_navigation !== false}
                onClick={() =>
                  setOpsDraft((prev) => ({
                    ...prev,
                    enable_live_navigation: !(prev.enable_live_navigation !== false),
                  }))
                }
                className={`inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-xs font-bold transition cursor-pointer ${
                  opsDraft.enable_live_navigation !== false
                    ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                }`}
              >
                {opsDraft.enable_live_navigation !== false ? 'On' : 'Paused'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[var(--ps-text)]">Live Trip Telemetry</p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Real-time GPS tracking for deliveries, buses &amp; charters.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                data-testid="settings-toggle-live-tracking"
                aria-checked={opsDraft.enable_live_tracking !== false}
                onClick={() =>
                  setOpsDraft((prev) => ({
                    ...prev,
                    enable_live_tracking: !(prev.enable_live_tracking !== false),
                  }))
                }
                className={`inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-xs font-bold transition cursor-pointer ${
                  opsDraft.enable_live_tracking !== false
                    ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                }`}
              >
                {opsDraft.enable_live_tracking !== false ? 'On' : 'Paused'}
              </button>
            </div>
          </div>

          {/* 7 Consolidated Platform Verticals */}
          <div className="space-y-2 pt-1">
            {CONSOLIDATED_VERTICAL_SWITCHES.map((vertical) => {
              const enabled = isVerticalEnabled(opsDraft, vertical);
              const pauseMsg = getVerticalPauseMessage(opsDraft, vertical);
              return (
                <div
                  key={vertical.id}
                  className={`space-y-2 rounded-xl border p-3 ${
                    enabled
                      ? 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                      : 'border-rose-500/40 bg-rose-500/10'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[var(--ps-text)]">
                        {vertical.title}
                      </p>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        {vertical.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      onClick={() =>
                        setOpsDraft((prev) =>
                          applyVerticalSwitchToggle(prev, vertical, !enabled)
                        )
                      }
                      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition cursor-pointer ${
                        enabled
                          ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-600 text-white hover:bg-rose-700'
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" />
                      <span>{enabled ? 'Live' : 'Paused'}</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    value={pauseMsg}
                    onChange={(e) =>
                      setOpsDraft((prev) =>
                        applyVerticalPauseMessage(prev, vertical, e.target.value)
                      )
                    }
                    placeholder="Optional pause message for visitors..."
                    className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                  />
                </div>
              );
            })}
          </div>
        </div>
      </FormModal>

      {/* MODAL 5: Map Geofence & Search UX */}
      <FormModal
        isOpen={mapSearchModalOpen}
        onClose={() => setMapSearchModalOpen(false)}
        title="Edit Geofence, Search Prompts & Prohibited Items"
        subtitle="Updates platform_settings.operations_config for Explore map center, Pick N Drop radius, and Search UX."
        isDirty={opsDirty}
        isValid={true}
        maxWidthClassName="max-w-3xl"
        onSubmit={handleSaveMapSearch}
        isSubmitting={savingTarget === 'map_search'}
        submitLabel="Save Geofence & Search"
      >
        <div className="space-y-4">
          <MapCoordinatePicker
            mode="point"
            label="District Geofence Center & Default Zoom"
            helperText="Align the crosshair on the regional service center."
            coordinates={{
              lat: opsDraft.geofence.center_lat,
              lng: opsDraft.geofence.center_lng,
            }}
            zoom={opsDraft.geofence.default_zoom}
            showZoomControl={true}
            onChangeCoordinates={(next) =>
              setOpsDraft((p) => ({
                ...p,
                geofence: {
                  ...p.geofence,
                  center_lat: next.lat,
                  center_lng: next.lng,
                },
              }))
            }
            onChangeZoom={(nextZoom) =>
              setOpsDraft((p) => ({
                ...p,
                geofence: {
                  ...p.geofence,
                  default_zoom: Math.min(18, Math.max(10, Math.round(nextZoom))),
                },
              }))
            }
          />

          <div className="max-w-xs">
            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
              Pick N Drop Service Radius (km)
            </label>
            <input
              type="number"
              min={1}
              max={200}
              value={opsDraft.geofence.service_radius_km}
              onChange={(e) =>
                setOpsDraft((p) => ({
                  ...p,
                  geofence: {
                    ...p.geofence,
                    service_radius_km: Number(e.target.value) || 25,
                  },
                }))
              }
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs tabular-nums text-[var(--ps-text)]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {(
              [
                {
                  field: 'search_placeholders' as const,
                  title: 'Search Bar Placeholders',
                  placeholder: 'Add prompt…',
                  value: placeholderInput,
                  setter: setPlaceholderInput,
                },
                {
                  field: 'trending_suggestions' as const,
                  title: 'Trending Search Chips',
                  placeholder: 'Add trending term…',
                  value: trendingInput,
                  setter: setTrendingInput,
                },
                {
                  field: 'prohibited_items' as const,
                  title: 'Prohibited Courier Items',
                  placeholder: 'Add item…',
                  value: prohibitedInput,
                  setter: setProhibitedInput,
                },
              ] as const
            ).map((group) => (
              <div
                key={group.field}
                className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                  <Search className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>{group.title}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={group.value}
                    onChange={(e) => group.setter(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        appendChip(group.field, group.value, group.setter);
                      }
                    }}
                    placeholder={group.placeholder}
                    className="min-h-[40px] flex-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs text-[var(--ps-text)]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      appendChip(group.field, group.value, group.setter)
                    }
                    className="min-h-[40px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {opsDraft[group.field].map((item, idx) => (
                    <span
                      key={`${group.field}-${idx}`}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[11px] text-[var(--ps-text)]"
                    >
                      <span className="max-w-[160px] truncate">{item}</span>
                      <button
                        type="button"
                        onClick={() => removeChip(group.field, idx)}
                        aria-label={`Remove ${item}`}
                        className="text-[var(--ps-text-muted)] hover:text-rose-500 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </FormModal>

      {/* MODAL 6: Advanced / Raw Key-Value Editor */}
      <FormModal
        isOpen={rawModalOpen}
        onClose={() => setRawModalOpen(false)}
        title={rawDraft.isNew ? 'Add Raw Setting Key' : `Edit ${rawDraft.key}`}
        subtitle={`Direct write to public.${rawDraft.table} guarded via guardWrite(.select()).`}
        isDirty={Boolean(rawDraft.key.trim() || rawDraft.valueText.trim())}
        isValid={rawSummaryErrors.length === 0}
        validationSummary={rawSubmitAttempted ? rawSummaryErrors : []}
        onSubmitAttempt={() => setRawSubmitAttempted(true)}
        maxWidthClassName="max-w-xl"
        onSubmit={handleSaveRawSetting}
        isSubmitting={savingTarget === 'raw'}
        submitLabel="Save Key"
      >
        <div className="space-y-4">
          {rawDraft.isNew && (
            <CustomSelectModal
              label="Target Table"
              value={rawDraft.table}
              onChange={(val) =>
                setRawDraft((p) => ({
                  ...p,
                  table: val as RawSettingTarget,
                  valueText: val === 'platform_settings' ? '{}' : '',
                }))
              }
              options={[
                {
                  value: 'platform_settings',
                  label: 'platform_settings (JSONB)',
                },
                {
                  value: 'app_settings',
                  label: 'app_settings (Text / Boolean)',
                },
              ]}
            />
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
              Setting Key *
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
              <input
                type="text"
                disabled={!rawDraft.isNew}
                value={rawDraft.key}
                onChange={(e) => {
                  setRawTouched((t) => ({ ...t, key: true }));
                  setRawDraft((p) => ({ ...p, key: e.target.value }));
                }}
                onBlur={() => setRawTouched((t) => ({ ...t, key: true }))}
                placeholder="e.g. custom_feature_flag"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 font-mono text-xs text-[var(--ps-text)] disabled:opacity-65"
              />
            </div>
            {(rawTouched.key || rawSubmitAttempted) && rawValidationErrors.key && (
              <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {rawValidationErrors.key}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
              {rawDraft.table === 'platform_settings'
                ? 'JSONB Value *'
                : 'String / Boolean Value'}
            </label>
            <textarea
              rows={rawDraft.table === 'platform_settings' ? 8 : 3}
              value={rawDraft.valueText}
              onChange={(e) => {
                setRawTouched((t) => ({ ...t, value: true }));
                setRawDraft((p) => ({ ...p, valueText: e.target.value }));
              }}
              onBlur={() => setRawTouched((t) => ({ ...t, value: true }))}
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 font-mono text-xs text-[var(--ps-text)]"
            />
            {(rawTouched.value || rawSubmitAttempted) && rawValidationErrors.value && (
              <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {rawValidationErrors.value}
              </p>
            )}
          </div>
        </div>
      </FormModal>

      {confirmDialog}
    </div>
  );
}
