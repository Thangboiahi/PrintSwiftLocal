'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import type { Session } from '@supabase/supabase-js';
import {
  ArrowLeft,
  Bell,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  Compass,
  FileText,
  Globe,
  Home,
  Info,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Map,
  MapPin,
  MessageCircle,
  Navigation,
  Palette,
  Receipt,
  RotateCcw,
  Ruler,
  Shield,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Type,
} from 'lucide-react';
import { LocationPickerModal } from '@/components/map/LocationPickerModal';
import { UnifiedHubModal } from '@/components/hub/UnifiedHubModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  useAppConfig,
  useHub,
} from '@/components/providers/AppConfigProvider';
import {
  THEME_PRESETS,
  type UiScaleOption,
} from '@/components/providers/ThemeScaleProvider';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { PageSubNavPill } from '@/components/navigation/PageSubNavPill';
import {
  LocalityCombobox,
  type LocalitySelection,
} from '@/components/ui/LocalityCombobox';
import { setAuthStoreState } from '@/lib/auth';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { useSettings } from '@/lib/hooks/useSettings';
import {
  EXPLORE_MAP_PRESETS,
  useAuth,
  type ExploreMapPresetId,
} from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  fetchMyNotificationPreferences,
  NOTIFICATION_CATEGORIES_META,
  saveMyNotificationPreferences,
  type NotificationCategory,
  type NotificationPreferences,
} from '@/lib/supabase/notifications';
import { buildContextualWhatsAppUrl } from '@/lib/utils/whatsapp';
import {
  readTutorialsDisabledPermanently,
  resetAllTutorials,
  writeTutorialsDisabledPermanently,
} from '@/lib/tutorials/tutorial-registry';
import {
  readPickerTipsPermanentlyHidden,
  writePickerTipsPermanentlyHidden,
} from '@/components/pickndrop/PickNDropCrosshairPicker';
import {
  AreaUnit,
  AppearanceMode,
  MapStyleOption,
} from '@/lib/types';
import {
  fetchTranslationsForLocale,
  STATIC_MESSAGES_BY_LOCALE,
  type MessagesDictionary,
  type SupportedLocale,
} from '@/lib/supabase/translations';
import { guardWrite } from '@/lib/supabase/write-guard';
import { useToastMessage } from '@/lib/hooks/useToastNotice';

const BASE_LANGUAGE_CATALOG: Array<{
  value: string;
  baseLocale: SupportedLocale;
  label: string;
  nativeLabel: string;
  aliases: string[];
}> = [
  {
    value: 'en',
    baseLocale: 'en',
    label: 'English (en)',
    nativeLabel: 'English',
    aliases: ['en', 'english'],
  },
  {
    value: 'paite',
    baseLocale: 'paite',
    label: 'Paite — Paite Pau (paite)',
    nativeLabel: 'Paite Pau',
    aliases: ['paite'],
  },
  {
    value: 'lus',
    baseLocale: 'lus',
    label: 'Mizo — Mizo ṭawng (lus)',
    nativeLabel: 'Mizo ṭawng',
    aliases: ['lus', 'mizo'],
  },
];

const UI_SCALE_OPTIONS: Array<{ value: UiScaleOption; label: string }> = [
  { value: 'small', label: 'Small (14px)' },
  { value: 'medium', label: 'Medium (16px)' },
  { value: 'large', label: 'Large (18px)' },
];

const MESSAGES_MAP: Record<SupportedLocale, MessagesDictionary> =
  STATIC_MESSAGES_BY_LOCALE;

const STORAGE_KEY_PUSH_NOTIFICATIONS = 'printswift_push_notifications_v1';
const STORAGE_KEY_EMAIL_ALERTS = 'printswift_email_alerts_v1';
const STORAGE_KEY_DEFAULT_LOCALITY = 'psl_default_locality';

function SettingsContent() {
  const t = useTranslations('Settings');
  const {
    hubLocalities,
    office,
    supportWhatsApp,
  } = useAppConfig();
  const { hubs, activeHub, switchHub } = useHub();
  const { setStatus } = useAppStatus();
  const { favoriteLocalities, toggleFavoriteLocality } = useSavedInterests();
  const { session: storeSession, user: storeUser } = useAuth();
  const {
    isAuthenticated,
    isSyncingProfile,
    uiScale,
    themeColors,
    activePreset,
    locale,
    appearanceMode,
    mapStyle,
    areaUnit,
    exploreMapPreset,
    simpleMode,
    updateSimpleMode,
    effectiveDefaultCenter,
    customDefaultZoom,
    updateUiScale,
    updateColorTier,
    selectColorPreset,
    updateLocale,
    updateAppearanceMode,
    updateMapStyle,
    updateMapAppearance,
    updateAreaUnit,
    updateExploreMapPreset,
    updateDefaultMapLocation,
    resetDefaultMapLocation,
    resetThemeScale,
    resetThemeToDefault,
    hslToHex,
  } = useSettings();

  const [session, setSession] = useState<Session | null>(storeSession);
  const [showAdvancedColors, setShowAdvancedColors] = useState<boolean>(
    activePreset === 'custom'
  );
  const [isLocationPickerOpen, setIsLocationPickerOpen] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [gpsStatusMessage, setGpsStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [accountActionMessage, setAccountActionMessage] = useState<string | null>(
    null
  );
  const { confirm: confirmSettingsAction, dialog: settingsConfirmDialog } =
    useConfirmDialogState();
  const [defaultLocalitySelection, setDefaultLocalitySelection] =
    useState<LocalitySelection | null>(null);
  const setHubSaveFeedback = useToastMessage('success');
  const [selectedLangCode, setSelectedLangCode] = useState<string>(locale);
  const [isUnifiedHubModalOpen, setIsUnifiedHubModalOpen] = useState(false);
  const [unifiedHubInitialView, setUnifiedHubInitialView] = useState<
    'list' | 'request'
  >('list');
  const [unifiedHubPrefill, setUnifiedHubPrefill] = useState<{
    city: string;
    state: string;
  }>({ city: '', state: '' });

  const [locationPermissionState, setLocationPermissionState] = useState<
    'granted' | 'prompt' | 'denied' | 'unknown'
  >('prompt');
  const [locationPermissionNotice, setLocationPermissionNotice] = useState<
    string | null
  >(null);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
      return;
    }
    let permissionStatus: PermissionStatus | null = null;
    try {
      navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((status) => {
          permissionStatus = status;
          setLocationPermissionState(
            status.state as 'granted' | 'prompt' | 'denied'
          );
          status.onchange = () => {
            setLocationPermissionState(
              status.state as 'granted' | 'prompt' | 'denied'
            );
          };
        })
        .catch(() => {
          // ignore unsupported
        });
    } catch {
      // safe fallback
    }

    return () => {
      if (permissionStatus) {
        permissionStatus.onchange = null;
      }
    };
  }, []);

  const handleToggleLocationPermission = () => {
    setLocationPermissionNotice(null);
    if (locationPermissionState === 'granted') {
      setLocationPermissionNotice('Location access is enabled in your browser.');
      return;
    }

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocationPermissionNotice('Geolocation is not supported by your browser.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      () => {
        setLocationPermissionState('granted');
        setLocationPermissionNotice('Location access granted successfully!');
      },
      (err) => {
        if (err.code === 1 || /denied|permission/i.test(err.message || '')) {
          setLocationPermissionState('denied');
          setLocationPermissionNotice(
            'Blocked by browser settings — enable Location for this site in your browser’s address bar or device settings'
          );
        } else {
          setLocationPermissionNotice(
            err.message || 'Unable to retrieve location.'
          );
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  useEffect(() => {
    queueMicrotask(() => {
      setSelectedLangCode(locale);
    });
  }, [locale]);

  // Hydrate saved default locality from localStorage or Supabase profile
  useEffect(() => {
    if (typeof window === 'undefined') return;
    queueMicrotask(() => {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY_DEFAULT_LOCALITY);
        if (raw) {
          const parsed = JSON.parse(raw) as {
            id?: string | null;
            slug?: string | null;
            display_name?: string;
            hub_id?: string | null;
          };
          if (
            parsed?.display_name &&
            (!parsed.hub_id || parsed.hub_id === activeHub?.id)
          ) {
            setDefaultLocalitySelection({
              id: parsed.id || null,
              slug: parsed.slug || null,
              display_name: parsed.display_name,
            });
            return;
          }
        }
      } catch {
        // ignore parse errors
      }
      // Match by coordinates if available
      const matchedHubLoc = hubLocalities.find(
        (loc) =>
          loc.lat !== null &&
          loc.lng !== null &&
          Math.abs(loc.lat - effectiveDefaultCenter.lat) < 0.004 &&
          Math.abs(loc.lng - effectiveDefaultCenter.lng) < 0.004
      );
      if (matchedHubLoc) {
        setDefaultLocalitySelection({
          id: matchedHubLoc.id,
          slug: matchedHubLoc.slug,
          display_name: matchedHubLoc.display_name,
          lat: matchedHubLoc.lat,
          lng: matchedHubLoc.lng,
        });
      } else {
        setDefaultLocalitySelection(null);
      }
    });
  }, [
    activeHub?.id,
    hubLocalities,
    effectiveDefaultCenter.lat,
    effectiveDefaultCenter.lng,
  ]);

  const hubSelectOptions = useMemo(() => {
    const activeOptions = hubs
      .filter((h) => h.status === 'active')
      .map((h) => ({
        value: h.slug,
        label: `${h.name} (${h.state})`,
        description: `Service radius: ${h.service_radius_km} km · Languages: ${h.supported_languages.join(', ')}`,
      }));

    const comingSoonOptions = hubs
      .filter((h) => h.status === 'coming_soon')
      .map((h) => ({
        value: `__coming_soon__:${h.slug}`,
        label: `${h.name} (${h.state}) [Coming Soon]`,
        description: 'Expansion planned · Click to register interest',
      }));

    const requestOption = {
      value: '__request_new_hub__',
      label: '➕ Request a New Hub / City',
      description: 'Suggest your town or city for DD oodle expansion',
    };

    return [...activeOptions, ...comingSoonOptions, requestOption];
  }, [hubs]);

  const activeHubSupportedLanguages = activeHub?.supported_languages;
  const activeHubName = activeHub?.name || 'your hub';

  const hubSupportedSet = useMemo(() => {
    const list = Array.isArray(activeHubSupportedLanguages)
      ? activeHubSupportedLanguages
      : ['en'];
    return new Set(list.map((l) => l.trim().toLowerCase()));
  }, [activeHubSupportedLanguages]);

  const prioritizedLanguageOptions = useMemo(() => {
    const mapped = BASE_LANGUAGE_CATALOG.map((item) => {
      const isRecommended = item.aliases.some((a) => hubSupportedSet.has(a));
      return {
        value: item.value,
        baseLocale: item.baseLocale,
        isRecommended,
        label: isRecommended ? `${item.label} ★` : item.label,
        description: isRecommended
          ? `Recommended for ${activeHubName}`
          : 'Regional platform language',
      };
    });
    return mapped.sort(
      (a, b) => Number(b.isRecommended) - Number(a.isRecommended)
    );
  }, [activeHubName, hubSupportedSet]);

  const recommendedLanguageLabels = useMemo(() => {
    return prioritizedLanguageOptions
      .filter((opt) => opt.isRecommended)
      .map((opt) => opt.label.replace(/\s*★$/, ''));
  }, [prioritizedLanguageOptions]);

  const handleChangeHomeHub = async (hubSlug: string) => {
    if (hubSlug === '__request_new_hub__') {
      setUnifiedHubInitialView('request');
      setUnifiedHubPrefill({ city: '', state: '' });
      setIsUnifiedHubModalOpen(true);
      return;
    }

    if (hubSlug.startsWith('__coming_soon__:')) {
      const slug = hubSlug.replace('__coming_soon__:', '');
      const comingSoonHub = hubs.find(
        (h) => h.slug.toLowerCase() === slug.toLowerCase()
      );
      setUnifiedHubInitialView('request');
      setUnifiedHubPrefill({
        city: comingSoonHub?.name || '',
        state: comingSoonHub?.state || '',
      });
      setIsUnifiedHubModalOpen(true);
      return;
    }

    const targetHub = hubs.find(
      (h) => h.slug.toLowerCase() === hubSlug.toLowerCase()
    );
    if (!targetHub || targetHub.status !== 'active') return;

    await switchHub(targetHub.slug);
    setDefaultLocalitySelection(null);
    await updateDefaultMapLocation(
      { lat: targetHub.center_lat, lng: targetHub.center_lng },
      targetHub.default_zoom || 14
    );

    const activeUserId =
      session?.user?.id || storeSession?.user?.id || storeUser?.id || '';
    if (activeUserId && isSupabaseConfigured()) {
      setStatus('saving', 'Saving home hub');
      try {
        await guardWrite(supabase
          .from('profiles')
          .update({
            default_hub_id: targetHub.id,
            updated_at: new Date().toISOString(),
          })
          .eq('id', activeUserId).select(), 'Profiles');
        setAuthStoreState({ defaultHubId: targetHub.id });
        setStatus('success', 'Home hub saved');
      } catch {
        setStatus('error', 'Failed to sync profile hub');
      }
    }

    setHubSaveFeedback(
      `Active & Default Home Hub updated to ${targetHub.name} (${targetHub.state}).`
    );
  };

  const handleSelectHubDefaultLocality = async (loc: LocalitySelection) => {
    if (!loc.display_name) {
      setDefaultLocalitySelection(null);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem(STORAGE_KEY_DEFAULT_LOCALITY);
        } catch {
          // ignore storage error
        }
      }
      return;
    }

    setDefaultLocalitySelection(loc);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          STORAGE_KEY_DEFAULT_LOCALITY,
          JSON.stringify({
            id: loc.id || null,
            slug: loc.slug || null,
            display_name: loc.display_name,
            hub_id: activeHub?.id || null,
          })
        );
      } catch {
        // ignore storage error
      }
    }

    if (
      typeof loc.lat === 'number' &&
      typeof loc.lng === 'number' &&
      Number.isFinite(loc.lat) &&
      Number.isFinite(loc.lng)
    ) {
      await updateDefaultMapLocation({ lat: loc.lat, lng: loc.lng }, 15);
    }

    const activeUserId =
      session?.user?.id || storeSession?.user?.id || storeUser?.id || '';
    if (activeUserId && isSupabaseConfigured() && loc.id) {
      setStatus('saving', 'Saving default locality');
      try {
        const { error: errWithDefaultLoc } = await guardWrite(supabase
          .from('profiles')
          .update({
            default_locality_id: loc.id,
            locality_id: loc.id,
            updated_at: new Date().toISOString(),
          })
          .eq('id', activeUserId).select(), 'Profiles');

        if (errWithDefaultLoc) {
          await guardWrite(supabase
            .from('profiles')
            .update({
              locality_id: loc.id,
              updated_at: new Date().toISOString(),
            })
            .eq('id', activeUserId).select(), 'Profiles');
        }
        setStatus('success', 'Default locality saved');
      } catch {
        setStatus('error', 'Failed to sync locality');
      }
    }

    setHubSaveFeedback(
      `Default locality set to ${loc.display_name} (${activeHub?.name || 'Hub'}).`
    );
  };

  const supportPhone = supportWhatsApp || office.whatsapp || office.phone || '';
  const supportWaHref = supportPhone
    ? buildContextualWhatsAppUrl(supportPhone, {
        type: 'chatbot_support',
        hub: activeHub?.name,
        path: '/settings',
        userText: 'I need help with my account, settings, or bookings.',
      })
    : null;

  const [pushNotificationsEnabled, setPushNotificationsEnabled] =
    useState<boolean>(true);
  const [emailAlertsEnabled, setEmailAlertsEnabled] = useState<boolean>(true);

  const [notificationPrefs, setNotificationPrefs] =
    useState<NotificationPreferences>(() => ({
      ...DEFAULT_NOTIFICATION_PREFERENCES,
    }));
  const [isSavingNotifPrefs, setIsSavingNotifPrefs] = useState(false);
  const setNotifSaveNotice = useToastMessage('success');

  const [showPndPickerGuide, setShowPndPickerGuide] = useState<boolean>(true);
  const [showInteractiveTutorials, setShowInteractiveTutorials] =
    useState<boolean>(true);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    queueMicrotask(() => {
      try {
        const savedPush = window.localStorage.getItem(
          STORAGE_KEY_PUSH_NOTIFICATIONS
        );
        if (savedPush !== null) {
          setPushNotificationsEnabled(savedPush === 'true');
        }
        const savedEmail = window.localStorage.getItem(STORAGE_KEY_EMAIL_ALERTS);
        if (savedEmail !== null) {
          setEmailAlertsEnabled(savedEmail === 'true');
        }
      } catch {
        // Ignore storage access errors
      }
      setShowPndPickerGuide(!readPickerTipsPermanentlyHidden());
      setShowInteractiveTutorials(!readTutorialsDisabledPermanently());
    });
  }, []);

  // Consume user session at the top of the Settings page via supabase.auth.getSession()
  useEffect(() => {
    let active = true;
    async function loadSession() {
      if (!isSupabaseConfigured()) return;
      try {
        const {
          data: { session: liveSession },
        } = await supabase.auth.getSession();
        if (active && liveSession) {
          setSession(liveSession);
        }
        const uid =
          liveSession?.user?.id ||
          storeSession?.user?.id ||
          storeUser?.id ||
          '';
        if (uid) {
          const prefs = await fetchMyNotificationPreferences(uid);
          if (active) {
            setNotificationPrefs(prefs);
            setPushNotificationsEnabled(prefs.push_enabled);
            setEmailAlertsEnabled(prefs.email_enabled);
          }
        }
      } catch {
        // Fallback to store session
      }
    }
    void loadSession();
    return () => {
      active = false;
    };
  }, [storeSession?.user?.id, storeUser?.id]);

  const resolvedSessionUser = session?.user || storeSession?.user || storeUser;

  const persistNotificationPreferences = async (
    nextPrefs: NotificationPreferences
  ) => {
    setNotificationPrefs(nextPrefs);
    setNotifSaveNotice(null);

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          STORAGE_KEY_PUSH_NOTIFICATIONS,
          String(nextPrefs.push_enabled)
        );
        window.localStorage.setItem(
          STORAGE_KEY_EMAIL_ALERTS,
          String(nextPrefs.email_enabled)
        );
      } catch {
        // ignore storage errors
      }
    }

    const uid = resolvedSessionUser?.id || '';
    if (!uid || !isSupabaseConfigured()) {
      setNotifSaveNotice('Saved to this device.');
      return;
    }

    setIsSavingNotifPrefs(true);
    setStatus('saving', 'Saving notification preferences…');
    const res = await saveMyNotificationPreferences(nextPrefs, uid);
    setIsSavingNotifPrefs(false);
    if (res.ok) {
      setNotifSaveNotice(
        'Notification preferences synced to your DD oodle profile.'
      );
      setStatus('success', 'Notification preferences saved');
    } else {
      setNotifSaveNotice(
        res.error || 'Could not sync preferences to server.'
      );
      setStatus('error', 'Could not save notification preferences');
    }
  };

  const handleTogglePushNotifications = (next: boolean) => {
    setPushNotificationsEnabled(next);
    const nextPrefs = { ...notificationPrefs, push_enabled: next };
    void persistNotificationPreferences(nextPrefs);
  };

  const handleToggleEmailAlerts = (next: boolean) => {
    setEmailAlertsEnabled(next);
    const nextPrefs = { ...notificationPrefs, email_enabled: next };
    void persistNotificationPreferences(nextPrefs);
  };

  const handleToggleCategoryPreference = (
    category: Exclude<NotificationCategory, 'system'>,
    next: boolean
  ) => {
    const nextPrefs: NotificationPreferences = {
      ...notificationPrefs,
      [category]: next,
    };
    void persistNotificationPreferences(nextPrefs);
  };

  const handleClearLocalCache = () => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.clear();
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  };

  const handleUseCurrentLocation = () => {
    setGpsStatusMessage(null);
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatusMessage({
        type: 'error',
        text: 'Geolocation is not supported in this browser.',
      });
      return;
    }

    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextCenter = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        const nextZoom = Math.max(customDefaultZoom || 13, 15);
        void updateDefaultMapLocation(nextCenter, nextZoom).finally(() => {
          setIsLocatingGps(false);
          setGpsStatusMessage({
            type: 'success',
            text: `Default map center updated to your GPS coordinates (${nextCenter.lat.toFixed(4)}, ${nextCenter.lng.toFixed(4)}).`,
          });
        });
      },
      (err) => {
        setIsLocatingGps(false);
        const isPermissionDenied =
          err.code === 1 || /denied|permission/i.test(err.message || '');
        setGpsStatusMessage({
          type: 'error',
          text: isPermissionDenied
            ? 'Location permission denied. Please allow location access in your browser settings or pick a point on the map.'
            : err.message || 'Unable to retrieve your current GPS location.',
        });
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0,
      }
    );
  };

  return (
    <div className="w-full bg-[var(--ps-bg)] text-[var(--ps-text)] px-4 pt-2 pb-20 sm:px-6 lg:px-8 lg:pb-10">
      <div className="mx-auto max-w-4xl space-y-4">
        {/* Compact Conditional Sub-Navigation Pill */}
        {/* v26b: solid sticky sub-bar so section titles never show through / collide */}
        <PageSubNavPill
          className="!pointer-events-auto -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 pb-2 bg-[var(--ps-bg)] border-b border-[var(--ps-border)]/60 mb-2"
          pillClassName="!bg-[var(--ps-surface)]"
          backHref="/explore"
          backLabel="Back to Map"
          trailing={
            <div className="flex items-center gap-2 text-xs font-semibold px-1">
              <span
                data-testid="settings-persistence-mode-badge"
                className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[11px] font-medium text-[var(--ps-text-muted)]"
              >
                {isAuthenticated || Boolean(resolvedSessionUser)
                  ? isSyncingProfile
                    ? 'Syncing…'
                    : 'Synced'
                  : 'Guest Mode'}
              </span>
              <Link
                href="/profile"
                className="text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
              >
                Profile
              </Link>
              <span className="text-[var(--ps-border)]">•</span>
              <Link
                href="/settings"
                aria-current="page"
                className="text-theme-primary"
              >
                {t('title')}
              </Link>
            </div>
          }
        />

        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 space-y-2">
          <div className="inline-flex items-center gap-2 rounded-lg bg-[var(--ps-surface-alt)] px-3 py-1 text-xs font-bold uppercase tracking-wider text-[var(--ps-accent)]">
            <Sliders className="h-3.5 w-3.5" />
            <span>{t('badge')}</span>
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[var(--ps-text)]">
            {t('title')}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--ps-text-muted)]">
            {t('subtitle')}
          </p>
        </section>

        {/* Phase 68-A & Phase I-1: Service Hub, Default Locality & My Area (1-3 Favorite Localities) */}
        <section
          id="my-area"
          data-testid="settings-service-hub-locality-section"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-6 space-y-4 scroll-mt-20"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-theme-primary" />
              <h2 className="text-base font-bold text-[var(--ps-text)]">
                Service Hub &amp; Locality
              </h2>
            </div>
            <span
              data-testid="settings-active-hub-badge"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/12 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>Active: {activeHub.name} Hub</span>
            </span>
          </div>

          <p className="text-xs text-[var(--ps-text-muted)]">
            Set your default regional service hub and preferred neighborhood so Explore maps, Pick N Drop rates, and local bulletins open directly in your town.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <CustomSelectModal
                id="settings-home-hub-select"
                testId="settings-home-hub-select"
                label="Active / Default Home Hub"
                value={activeHub.slug}
                options={hubSelectOptions}
                placeholder="Select Service Hub"
                onChange={(slug) => void handleChangeHomeHub(slug)}
              />
            </div>

            <div>
              <LocalityCombobox
                id="settings-default-locality-combobox"
                hubId={activeHub.id}
                allowCreate={false}
                label={`Default Locality (${activeHub.name})`}
                placeholder={`Choose verified locality in ${activeHub.name}…`}
                value={
                  defaultLocalitySelection
                    ? {
                        id: defaultLocalitySelection.id,
                        display_name: defaultLocalitySelection.display_name,
                      }
                    : null
                }
                onSelect={(loc) => void handleSelectHubDefaultLocality(loc)}
                onClear={() =>
                  void handleSelectHubDefaultLocality({
                    id: null,
                    display_name: '',
                  })
                }
              />
            </div>
          </div>

          {/* Phase I-1: My Area — 1 to 3 Favorite Localities */}
          <div
            data-testid="settings-my-area-favorite-localities"
            className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                  <Bookmark className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>My Area — Favorite Localities (1 to 3)</span>
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Pick up to 3 favorite neighborhoods in {activeHub.name} for the 1-tap &ldquo;My Area&rdquo; filter on Explore and Community Bulletin.
                </p>
              </div>
              <span
                data-testid="settings-my-area-count-badge"
                className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-text)] tabular-nums"
              >
                {favoriteLocalities.length} / 3 selected
              </span>
            </div>

            {/* Selected Favorite Localities */}
            {favoriteLocalities.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {favoriteLocalities.map((locName) => (
                  <button
                    key={locName}
                    type="button"
                    onClick={() => void toggleFavoriteLocality(locName)}
                    data-testid={`settings-my-area-selected-${locName}`}
                    className="min-h-[44px] px-3.5 rounded-xl border border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-xs font-bold inline-flex items-center gap-2 hover:bg-emerald-500/20 transition-colors cursor-pointer"
                  >
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    <span>{locName}</span>
                    <span className="text-[10px] opacity-80">✕</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[11px] italic text-[var(--ps-text-muted)]">
                No favorite localities selected yet. Tap up to 3 neighborhoods below.
              </p>
            )}

            {/* Quick-Tap Locality Chips from active hub */}
            {hubLocalities.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Tap to add or remove from My Area:
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {hubLocalities.slice(0, 14).map((loc) => {
                    const isFav = favoriteLocalities.some(
                      (f) => f.toLowerCase() === loc.display_name.toLowerCase()
                    );
                    const atCap = !isFav && favoriteLocalities.length >= 3;
                    return (
                      <button
                        key={loc.id || loc.display_name}
                        type="button"
                        disabled={atCap}
                        aria-pressed={isFav}
                        data-testid={`settings-my-area-chip-${loc.slug || loc.display_name}`}
                        onClick={() =>
                          void toggleFavoriteLocality(loc.display_name)
                        }
                        className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          isFav
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs cursor-pointer'
                            : atCap
                              ? 'border-[var(--ps-border)]/50 bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]/50 cursor-not-allowed'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 cursor-pointer'
                        }`}
                      >
                        {isFav ? (
                          <Check className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
                        )}
                        <span>{loc.display_name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Language & Localization Selector (CustomSelectModal) */}
        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="text-base font-bold text-[var(--ps-text)]">
                {t('languageSectionTitle')}
              </h2>
            </div>
            {recommendedLanguageLabels.length > 0 && (
              <span
                data-testid="settings-hub-recommended-languages-badge"
                className="rounded-lg border border-theme-primary/30 bg-theme-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-theme-primary"
              >
                Recommended for {activeHub.name}:{' '}
                {recommendedLanguageLabels.join(', ')}
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--ps-text-muted)]">
            {t('languageDescription')}
          </p>

          <div className="max-w-sm">
            <CustomSelectModal
              id="settings-language-select"
              testId="settings-language-select"
              label={t('languageLabel')}
              value={selectedLangCode}
              options={prioritizedLanguageOptions}
              placeholder="Select language"
              onChange={(val) => {
                setSelectedLangCode(val);
                const matched = BASE_LANGUAGE_CATALOG.find(
                  (item) => item.value === val
                );
                updateLocale((matched?.baseLocale || 'en') as SupportedLocale);
              }}
            />
          </div>
        </section>

        {/* Unified Display & Appearance Card (Text Size + Light/Dark/System + Curated Palettes + Collapsible Advanced Colors) */}
        <section
          data-testid="settings-theme-appearance-section"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-6 space-y-5"
        >
          {/* Top Row: Title + Compact Reset */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-theme-primary" />
              <h2 className="text-base font-bold text-[var(--ps-text)]">
                Display &amp; Appearance
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                resetThemeToDefault();
                resetThemeScale();
              }}
              data-testid="settings-reset-custom-colors-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
          </div>

          {/* Text Size Control */}
          <div
            data-testid="settings-ui-scale-section"
            className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-2.5"
          >
            <div className="flex items-center gap-2">
              <Type className="h-4 w-4 text-[var(--ps-accent)]" />
              <h3 className="text-xs font-bold text-[var(--ps-text)]">
                Text Size
              </h3>
            </div>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Adjust text and button size across the app for comfortable reading.
            </p>
            <div className="max-w-sm">
              <CustomSelectModal
                id="settings-ui-scale-select"
                testId="settings-ui-scale-select"
                label="Text Size"
                value={uiScale}
                options={UI_SCALE_OPTIONS}
                placeholder="Select Text Size"
                onChange={(val) => updateUiScale(val as UiScaleOption)}
              />
            </div>
          </div>

          {/* Appearance Mode Segmented Toggle */}
          <div className="grid grid-cols-3 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
            {(['light', 'dark', 'system'] as AppearanceMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => updateAppearanceMode(mode)}
                className={`min-h-[44px] rounded-lg px-3 text-xs font-bold capitalize transition cursor-pointer ${
                  appearanceMode === mode
                    ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-xs'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {/* Curated Color Palettes */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--ps-text)]">
                Color Themes
              </span>
              <span className="text-[11px] text-[var(--ps-text-muted)]">
                Applies across buttons &amp; highlights
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {THEME_PRESETS.map((preset) => {
                const isSelected = activePreset === preset.id;
                const primaryHex = hslToHex(preset.colors.primary, '#131c31');
                const secondaryHex = hslToHex(
                  preset.colors.secondary,
                  '#f2f5f8'
                );
                const accentHex = hslToHex(preset.colors.accent, '#2563eb');

                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`theme-preset-${preset.id}`}
                    onClick={() => selectColorPreset(preset.id)}
                    className={`min-h-[56px] flex items-start gap-3 rounded-xl border p-3 text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'border-theme-primary bg-theme-primary/[0.05] dark:bg-theme-primary/[0.12] ring-1 ring-theme-primary/30'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-theme-primary/40'
                    }`}
                  >
                    {/* 3-Dot Swatch */}
                    <div
                      className="mt-0.5 flex items-center -space-x-1 shrink-0"
                      aria-hidden="true"
                    >
                      <span
                        className="h-4 w-4 rounded-full border border-white dark:border-slate-900 shadow-xs"
                        style={{ backgroundColor: primaryHex }}
                      />
                      <span
                        className="h-4 w-4 rounded-full border border-slate-300 dark:border-slate-700 shadow-xs"
                        style={{ backgroundColor: secondaryHex }}
                      />
                      <span
                        className="h-4 w-4 rounded-full border border-white dark:border-slate-900 shadow-xs"
                        style={{ backgroundColor: accentHex }}
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-bold text-[var(--ps-text)] truncate">
                          {preset.name}
                        </span>
                        {isSelected && (
                          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-theme-primary text-[hsl(var(--color-primary-foreground))]">
                            <Check className="h-2.5 w-2.5" />
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-[var(--ps-text-muted)]">
                        {preset.tagline}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsible Advanced Custom Colors */}
          <div
            data-testid="settings-custom-colors-section"
            className={`rounded-xl transition-all ${
              activePreset === 'custom'
                ? 'border-2 border-theme-primary ring-2 ring-theme-primary/20 bg-theme-primary/[0.04] dark:bg-theme-primary/10 shadow-sm'
                : 'border border-[var(--ps-border)] bg-[var(--ps-bg)]'
            }`}
          >
            <button
              type="button"
              onClick={() => setShowAdvancedColors((prev) => !prev)}
              aria-expanded={showAdvancedColors}
              data-testid="settings-advanced-colors-toggle"
              className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3.5 py-2.5 text-left cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-bold text-[var(--ps-text)]">
                  Advanced colors
                </span>
                {activePreset === 'custom' && (
                  <span
                    data-testid="settings-custom-palette-badge"
                    className="inline-flex items-center gap-1 rounded-full bg-theme-primary text-theme-primary-foreground px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider shadow-xs"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
                    <span>Custom</span>
                  </span>
                )}
              </div>
              <ChevronDown
                className={`h-4 w-4 text-[var(--ps-text-muted)] transition-transform ${
                  showAdvancedColors ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showAdvancedColors && (
              <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-[var(--ps-border)]/70">
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Fine-tune individual accent colors in real time.
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      {
                        tier: 'primary' as const,
                        label: 'Primary',
                        fallback: '#131c31',
                        testId: 'color-picker-primary',
                      },
                      {
                        tier: 'secondary' as const,
                        label: 'Secondary Tint',
                        fallback: '#f2f5f8',
                        testId: 'color-picker-secondary',
                      },
                      {
                        tier: 'accent' as const,
                        label: 'Accent',
                        fallback: '#2563eb',
                        testId: 'color-picker-accent',
                      },
                    ] as const
                  ).map((item) => {
                    const hexCode = hslToHex(
                      themeColors[item.tier],
                      item.fallback
                    ).toUpperCase();
                    return (
                      <label
                        key={item.tier}
                        className="min-h-[44px] flex items-center justify-between gap-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 cursor-pointer hover:border-theme-primary/40 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--ps-text)] truncate">
                            {item.label}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--ps-text-muted)]">
                            {hexCode}
                          </div>
                        </div>
                        <input
                          type="color"
                          aria-label={item.label}
                          data-testid={item.testId}
                          value={hexCode.toLowerCase()}
                          onChange={(e) =>
                            updateColorTier(item.tier, e.target.value)
                          }
                          className="h-7 w-7 shrink-0 cursor-pointer overflow-hidden rounded-full border border-slate-300 dark:border-slate-700 p-0"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Default Map Behaviors & GPS Recenter */}
        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Map className="h-4 w-4 text-[var(--ps-accent)]" />
            <h2 className="text-base font-bold text-[var(--ps-text)]">
              {t('mapPreferences')}
            </h2>
          </div>

          <div className="space-y-3">
            {/* Location Permission Control */}
            <button
              type="button"
              onClick={handleToggleLocationPermission}
              className="w-full text-left flex items-center justify-between min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 cursor-pointer hover:border-theme-primary/40 transition-colors"
            >
              <div className="space-y-0.5 pr-3">
                <div className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-2">
                  <span>Location Permission</span>
                  {locationPermissionState === 'granted' && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      <Check className="h-2.5 w-2.5" />
                      <span>Enabled</span>
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  {locationPermissionState === 'granted'
                    ? 'Location access is enabled for map routing and nearest hub detection.'
                    : locationPermissionState === 'denied'
                      ? 'Location access is blocked by your browser settings.'
                      : 'Allow browser access to your device location for GPS discovery.'}
                </p>
                {locationPermissionNotice && (
                  <p
                    className={`text-[11px] font-medium pt-1 ${
                      locationPermissionState === 'denied'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {locationPermissionNotice}
                  </p>
                )}
              </div>
              <input
                type="checkbox"
                checked={locationPermissionState === 'granted'}
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                className="h-4 w-4 accent-[var(--ps-accent)] pointer-events-none"
              />
            </button>

            {/* Pass V6-B: 4-Preset Explore Map Experience Selector */}
            <div
              data-testid="settings-explore-map-presets"
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-[var(--ps-text)]">
                    Explore Map Experience
                  </div>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Choose a smart preset tailored to how you browse maps, properties, or land surveys.
                  </p>
                </div>
                <span className="rounded-full bg-[var(--ps-accent)]/12 px-2.5 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                  4 Smart Presets
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {EXPLORE_MAP_PRESETS.map((preset) => {
                  const isActive = exploreMapPreset === preset.id;
                  const PresetIcon =
                    preset.id === 'everyday'
                      ? Compass
                      : preset.id === 'clean_focus'
                        ? Sparkles
                        : preset.id === 'property_hunter'
                          ? Home
                          : Ruler;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`settings-map-preset-${preset.id}`}
                      aria-pressed={isActive}
                      onClick={() => {
                        updateExploreMapPreset(preset.id as ExploreMapPresetId);
                        setStatus('success', `Map preset switched to ${preset.label}`);
                      }}
                      className={`text-left rounded-xl border p-3 transition-all cursor-pointer ${
                        isActive
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 shadow-2xs ring-1 ring-[var(--ps-accent)]/30'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:bg-[var(--ps-surface-alt)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                              isActive
                                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]'
                            }`}
                          >
                            <PresetIcon className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                          <span className="text-xs font-bold text-[var(--ps-text)] truncate">
                            {preset.label}
                          </span>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                            isActive
                              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                              : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {isActive ? 'Active' : preset.badge}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Unified Map Style Selector */}
            <div className="space-y-1.5 pt-1">
              <div className="text-xs font-bold text-[var(--ps-text)]">
                Map Style
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {(
                  [
                    { id: 'roadmap', label: 'Standard' },
                    { id: 'dark', label: 'Dark' },
                    { id: 'satellite', label: 'Satellite' },
                    { id: 'hybrid', label: 'Hybrid' },
                  ] as Array<{ id: MapStyleOption; label: string }>
                ).map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => {
                      updateMapStyle(style.id);
                      if (style.id === 'dark') {
                        updateMapAppearance('dark');
                      } else if (style.id === 'roadmap') {
                        updateMapAppearance('light');
                      }
                    }}
                    className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                      mapStyle === style.id
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                    }`}
                  >
                    {style.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Default Map Center */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 text-xs space-y-4">
              <div className="flex items-center gap-2">
                <Compass className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                <span>
                  Default Map Centre:{' '}
                  <strong
                    data-testid="settings-default-center-readout"
                    className="font-mono"
                  >
                    {effectiveDefaultCenter.lat.toFixed(4)},{' '}
                    {effectiveDefaultCenter.lng.toFixed(4)}
                  </strong>
                  <span className="ml-1.5 text-[11px] text-[var(--ps-text-muted)]">
                    (Zoom {customDefaultZoom})
                  </span>
                </span>
              </div>

              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  disabled={isLocatingGps}
                  data-testid="settings-use-current-location-btn"
                  onClick={handleUseCurrentLocation}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-3.5 py-2.5 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {isLocatingGps ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Navigation className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {isLocatingGps ? 'Locating…' : 'Use My Current Location'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="settings-open-location-picker-btn"
                  onClick={() => setIsLocationPickerOpen(true)}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2.5 text-xs font-bold text-white hover:bg-blue-700 transition-colors cursor-pointer"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  <span>Set Default Map Location</span>
                </button>

                <button
                  type="button"
                  data-testid="settings-reset-default-center-btn"
                  onClick={() => void resetDefaultMapLocation()}
                  className="min-h-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
                >
                  Reset to {activeHub?.name || 'Churachandpur'} Centre
                </button>
              </div>

              {gpsStatusMessage && (
                <div
                  role={gpsStatusMessage.type === 'error' ? 'alert' : 'status'}
                  data-testid="settings-gps-status-message"
                  className={`mt-3 rounded-xl border px-3 py-2 text-xs font-medium ${
                    gpsStatusMessage.type === 'error'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {gpsStatusMessage.text}
                </div>
              )}
            </div>
          </div>

          <LocationPickerModal
            open={isLocationPickerOpen}
            onClose={() => setIsLocationPickerOpen(false)}
          />

          <UnifiedHubModal
            open={isUnifiedHubModalOpen}
            onClose={() => setIsUnifiedHubModalOpen(false)}
            initialView={unifiedHubInitialView}
            initialCity={unifiedHubPrefill.city}
            initialState={unifiedHubPrefill.state}
          />
        </section>

        {/* Area Unit Preference */}
        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Ruler className="h-4 w-4 text-[var(--ps-accent)]" />
            <h2 className="text-base font-bold text-[var(--ps-text)]">
              {t('areaUnitTitle')}
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {(
              [
                { id: 'sqm', label: 'Square Metres (m²)' },
                { id: 'sqft', label: 'Square Feet (ft²)' },
                { id: 'acre', label: 'Acres' },
                { id: 'hectare', label: 'Hectares (ha)' },
              ] as Array<{ id: AreaUnit; label: string }>
            ).map((unit) => (
              <button
                key={unit.id}
                type="button"
                onClick={() => updateAreaUnit(unit.id)}
                className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                  areaUnit === unit.id
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                }`}
              >
                {unit.label}
              </button>
            ))}
          </div>
        </section>

        {/* Phase 53-B & Sprint v22a: Notifications & Per-Category Mute Preferences */}
        <section
          id="notifications"
          data-testid="settings-notifications-section"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="text-base font-bold text-[var(--ps-text)]">
                Notifications &amp; Category Alert Preferences
              </h2>
            </div>
            {!resolvedSessionUser ? (
              <span className="rounded-lg bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Sign in to sync server alerts
              </span>
            ) : (
              <span
                data-testid="settings-notif-sync-badge"
                className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
              >
                {isSavingNotifPrefs ? 'Syncing…' : 'Synced to profile'}
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Choose which notification categories appear in your Realtime Bell inbox. Urgent safety, escrow handover OTP, and SLA dispute alerts remain always-on.
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4">
              <div>
                <div className="text-xs font-bold text-[var(--ps-text)]">
                  Push Notifications
                </div>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Receive instant browser &amp; PWA service worker notifications.
                </p>
              </div>
              <input
                type="checkbox"
                data-testid="settings-toggle-push-notifications"
                checked={pushNotificationsEnabled}
                onChange={(e) =>
                  handleTogglePushNotifications(e.target.checked)
                }
                aria-label="Toggle Push Notifications"
                className="h-5 w-5 accent-[var(--ps-accent)] cursor-pointer shrink-0"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4">
              <div>
                <div className="text-xs font-bold text-[var(--ps-text)]">
                  Email Alerts
                </div>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Receive automated email notifications for approvals and receipts.
                </p>
              </div>
              <input
                type="checkbox"
                data-testid="settings-toggle-email-alerts"
                checked={emailAlertsEnabled}
                onChange={(e) => handleToggleEmailAlerts(e.target.checked)}
                aria-label="Toggle Email Alerts"
                className="h-5 w-5 accent-[var(--ps-accent)] cursor-pointer shrink-0"
              />
            </div>
          </div>

          {/* Per-Category In-App Bell Toggles (profiles.notification_preferences) */}
          <div className="space-y-2.5 pt-1">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                In-App Bell Categories
              </h3>
              <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Urgent escrow &amp; safety alerts always delivered
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              {NOTIFICATION_CATEGORIES_META.map((cat) => {
                const catKey = cat.id as Exclude<NotificationCategory, 'system'>;
                const isEnabled = Boolean(notificationPrefs[catKey]);
                return (
                  <div
                    key={cat.id}
                    data-testid={`settings-notif-category-row-${cat.id}`}
                    className="flex items-center justify-between gap-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[var(--ps-text)]">
                        {cat.settingsTitle}
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                        {cat.settingsDescription}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isEnabled}
                      aria-label={`Toggle ${cat.settingsTitle}`}
                      data-testid={`settings-toggle-category-${cat.id}`}
                      disabled={isSavingNotifPrefs}
                      onClick={() =>
                        handleToggleCategoryPreference(catKey, !isEnabled)
                      }
                      className={`min-h-[36px] min-w-[48px] relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-60 ${
                        isEnabled
                          ? 'bg-[var(--ps-accent)]'
                          : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                          isEnabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

        </section>

        {/* Interactive Tutorials & Map Guides */}
        <section
          data-testid="settings-picker-guide-section"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 shadow-sm space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="text-base font-bold text-[var(--ps-text)]">
                Interactive Tutorials &amp; Guides
              </h2>
            </div>
            <button
              type="button"
              data-testid="settings-restart-all-tutorials-btn"
              onClick={() => {
                resetAllTutorials();
                setShowInteractiveTutorials(true);
                setShowPndPickerGuide(true);
                setStatus(
                  'success',
                  'All page tutorials and map guides have been reset. Visit any page to replay them.'
                );
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Restart All Tutorials</span>
            </button>
          </div>

          {/* F5: Simple Mode (hides Explore draw / measure tools & advanced map controls) */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[var(--ps-text)]">
                Simple Mode
              </div>
              <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                A calmer Explore map: hides draw, measure and other advanced map tools.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={simpleMode}
              aria-label="Toggle Simple Mode"
              data-testid="settings-toggle-simple-mode"
              onClick={() => {
                const next = !simpleMode;
                updateSimpleMode(next);
                setStatus(
                  'success',
                  next ? 'Simple Mode enabled' : 'Simple Mode disabled'
                );
              }}
              className="inline-flex min-h-[44px] min-w-[44px] -my-2 -mr-1 shrink-0 items-center justify-end rounded-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
            >
              <span
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  simpleMode ? 'bg-[var(--ps-accent)]' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    simpleMode ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </span>
            </button>
          </div>

          {/* Toggle 1: First-Time Interactive Page Tutorials */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[var(--ps-text)]">
                Show Interactive Page Tutorials
              </div>
              <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                Show quick guided spotlight tours the first time you open Home, Explore, Pick N Drop, Activity, or Workspace.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showInteractiveTutorials}
              aria-label="Toggle interactive page tutorials"
              data-testid="settings-toggle-interactive-tutorials"
              onClick={() => {
                const next = !showInteractiveTutorials;
                setShowInteractiveTutorials(next);
                writeTutorialsDisabledPermanently(!next);
                setStatus(
                  'success',
                  next
                    ? 'Interactive page tutorials enabled'
                    : 'Interactive page tutorials disabled'
                );
              }}
              className="inline-flex min-h-[44px] min-w-[44px] -my-2 -mr-1 shrink-0 items-center justify-end rounded-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
            >
              <span
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  showInteractiveTutorials
                    ? 'bg-[var(--ps-accent)]'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    showInteractiveTutorials ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </span>
            </button>
          </div>

          {/* Toggle 2: Pick N Drop Map Picker Guide */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[var(--ps-text)]">
                Show Pick N Drop Map Picker Guide
              </div>
              <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                Display step-by-step map instructions when choosing pickup and dropoff points.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showPndPickerGuide}
              aria-label="Toggle Pick N Drop map picker guide"
              data-testid="settings-toggle-pnd-picker-guide"
              onClick={() => {
                const next = !showPndPickerGuide;
                setShowPndPickerGuide(next);
                writePickerTipsPermanentlyHidden(!next);
                setStatus(
                  'success',
                  next
                    ? 'Pick N Drop map picker guide enabled'
                    : 'Pick N Drop map picker guide hidden'
                );
              }}
              className="inline-flex min-h-[44px] min-w-[44px] -my-2 -mr-1 shrink-0 items-center justify-end rounded-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
            >
              <span
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  showPndPickerGuide
                    ? 'bg-[var(--ps-accent)]'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    showPndPickerGuide ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </span>
            </button>
          </div>
        </section>

        {/* Consolidated Account & Data Section (Security, Device Cache, Quick Links & Legal) */}
        <section
          data-testid="settings-account-payments-legal-section"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="text-base font-bold text-[var(--ps-text)]">
                Account &amp; Data
              </h2>
            </div>
            {supportWaHref && (
              <a
                href={supportWaHref}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="settings-support-whatsapp-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 text-xs font-bold text-white transition-colors"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>Support WhatsApp</span>
              </a>
            )}
          </div>

          {/* Auth-Gated Account & Security Controls */}
          {Boolean(resolvedSessionUser) && (
            <div
              data-testid="settings-account-security-section"
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-3"
            >
              <div className="flex items-center gap-2">
                <Shield className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <h3 className="text-xs font-bold text-[var(--ps-text)]">
                  Login &amp; Security
                </h3>
              </div>
              <div className="flex flex-col sm:flex-row flex-wrap gap-2.5">
                <Link
                  href="/profile/edit#security"
                  data-testid="settings-change-password-btn"
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Change Password</span>
                </Link>

                <Link
                  href="/profile/edit#socials"
                  data-testid="settings-manage-social-accounts-btn"
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                >
                  <Link2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Connected Accounts</span>
                </Link>

                <button
                  type="button"
                  data-testid="settings-delete-account-btn"
                  onClick={() => {
                    void confirmSettingsAction({
                      title: 'Request Account Deletion',
                      description:
                        'Deleting your DD oodle account requires settling active bookings, deliveries, and business listings. Would you like to submit a deletion request to support?',
                      confirmLabel: 'Submit Deletion Request',
                      variant: 'danger',
                    }).then(async (ok) => {
                      if (!ok) return;
                      const email =
                        storeUser?.email ||
                        session?.user?.email ||
                        'authenticated user';
                      try {
                        const res = await fetch('/api/contact', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            name:
                              storeUser?.user_metadata?.full_name ||
                              'Account Holder',
                            email: storeUser?.email || 'no-reply@ddoodle.in',
                            subject: 'Account Deletion Request',
                            message: `User (${email}, ID: ${storeUser?.id || 'unknown'}) requested account deletion from Settings.`,
                          }),
                        });
                        if (res.ok) {
                          setAccountActionMessage(
                            'Deletion request submitted to the DD oodle support desk. Our team will verify pending orders and confirm via email.'
                          );
                          return;
                        }
                      } catch {
                        // Fall back to contextual WhatsApp support below
                      }
                      setAccountActionMessage(
                        'Please contact DD oodle Support via WhatsApp or the Contact page to complete account deletion verification.'
                      );
                    });
                  }}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 transition-colors cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Account</span>
                </button>
              </div>

              {accountActionMessage && (
                <div
                  role="status"
                  data-testid="settings-account-action-status"
                  className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-3.5 py-2.5 text-xs font-medium text-blue-700 dark:text-blue-300"
                >
                  {accountActionMessage}
                </div>
              )}
            </div>
          )}

          {/* Quick Account Links */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Link
              href="/activity?tab=payments"
              className="min-h-[44px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
            >
              <Receipt className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
              <span>Payment Receipts</span>
            </Link>
            <Link
              href="/saved?tab=interests"
              className="min-h-[44px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
            >
              <Bookmark className="h-4 w-4 text-amber-500 shrink-0" />
              <span>Saved Places &amp; Alerts</span>
            </Link>
            <Link
              href="/about"
              className="min-h-[44px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
            >
              <Info className="h-4 w-4 text-sky-500 shrink-0" />
              <span>About &amp; Local Office</span>
            </Link>
          </div>

          {/* Device Data & Reset + Document Privacy */}
          <div
            data-testid="settings-data-privacy-section"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-bold text-[var(--ps-text)]">
                Device Preferences &amp; Cache
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Reset saved display settings and local device data to defaults.
              </p>
            </div>
            <button
              type="button"
              data-testid="settings-clear-local-cache-btn"
              onClick={handleClearLocalCache}
              className="min-h-[44px] shrink-0 inline-flex items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 transition-colors cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Clear Local Cache</span>
            </button>
          </div>

          <div
            data-testid="settings-document-privacy-purge-row"
            className="flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-2.5 text-xs"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-bold text-[var(--ps-text)]">
                Print File Privacy &amp; 48h Auto-Delete
              </p>
              <p className="text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
                Uploaded print PDFs and photos are stored privately, shared only
                with your chosen print shop via expiring links, and automatically
                deleted 48 hours after pickup.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--ps-border)] pt-3 text-xs font-medium text-[var(--ps-text-muted)]">
            <Link
              href="/legal/terms"
              className="min-h-[44px] inline-flex items-center gap-1.5 hover:text-[var(--ps-accent)]"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Terms of Service</span>
            </Link>
            <Link
              href="/legal/privacy"
              className="min-h-[44px] inline-flex items-center gap-1.5 hover:text-[var(--ps-accent)]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Privacy Policy</span>
            </Link>
            <Link
              href="/legal/refund-policy"
              className="min-h-[44px] inline-flex items-center gap-1.5 hover:text-[var(--ps-accent)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Refund Policy</span>
            </Link>
          </div>
        </section>
      </div>
      {settingsConfirmDialog}
    </div>
  );
}

function LocalizedSettingsShell() {
  const { locale } = useSettings();
  const [messagesByLocale, setMessagesByLocale] =
    useState<Record<SupportedLocale, MessagesDictionary>>(MESSAGES_MAP);

  useEffect(() => {
    let active = true;
    const syncRemoteTranslations = () => {
      fetchTranslationsForLocale(locale)
        .then((remoteMessages) => {
          if (!active) return;
          setMessagesByLocale((prev) => ({
            ...prev,
            [locale]: remoteMessages,
          }));
        })
        .catch(() => {
          // Keep static fallback messages on failure
        });
    };

    syncRemoteTranslations();
    window.addEventListener(
      'printswift:translations-updated',
      syncRemoteTranslations
    );

    return () => {
      active = false;
      window.removeEventListener(
        'printswift:translations-updated',
        syncRemoteTranslations
      );
    };
  }, [locale]);

  return (
    <NextIntlClientProvider
      locale={locale}
      timeZone="Asia/Kolkata"
      messages={messagesByLocale[locale] || MESSAGES_MAP[locale]}
    >
      <SettingsContent />
    </NextIntlClientProvider>
  );
}

export default function SettingsPage() {
  return <LocalizedSettingsShell />;
}
