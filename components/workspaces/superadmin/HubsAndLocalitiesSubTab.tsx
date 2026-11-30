'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  Building2,
  Compass,
  Globe,
  MapPin,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Star,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { toast } from '@/components/ui/ToastProvider';
import { FormModal } from '@/components/ui/FormModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { CHURACHANDPUR_FALLBACK_CENTER } from '@/lib/maps/coordinates';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { ModeSwitch } from '@/components/workspaces/shared/PndModeControls';
import {
  DragHandleButton,
  MobileOrderButtons,
  SortablePreviewItem,
  useTouchSafeSensors,
} from '@/components/ui/SortablePreview';
import { useModalLock } from '@/hooks/useModalLock';
import type {
  ServiceHubRecord,
  ServiceHubStatus,
} from '@/lib/config/types';
import type { LatLngPoint } from '@/lib/types';

/**
 * v29b — Tab 2 · Sub-Tab 1: Service Hubs & Localities
 *
 * Consolidates `service_hubs`, `hub_localities`, `popular_localities`, and
 * default-hub `app_localities` sync under a preview-first card layout with
 * `FormModal` add/edit dialogs, `@dnd-kit` + Up/Down locality ordering, and
 * quick-access modals for Hub Managers & Expansion Requests (zero feature loss).
 */

interface HubManagerRow {
  id: string;
  hub_id: string;
  profile_id: string;
  can_confirm_manual_payments: boolean;
  can_edit_rates: boolean;
  is_active: boolean;
  created_at: string;
  profile?: {
    id: string;
    full_name?: string | null;
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    role?: string | null;
  } | null;
  hub?: {
    id: string;
    name: string;
    slug: string;
  } | null;
}

interface HubRequestRow {
  id: string;
  requested_city: string;
  state?: string | null;
  contact_info?: string | null;
  note?: string | null;
  created_at: string;
}

interface ProfileCandidate {
  id: string;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
}

interface PopularLocalityRow {
  id: string;
  slug: string;
  name: string;
  icon_key: string | null;
  lat: number;
  lng: number;
  default_zoom: number;
  sort_order: number;
  is_enabled: boolean;
}

interface LocalityRow {
  id: string;
  hub_id: string;
  slug: string;
  display_name: string;
  lat: number | null;
  lng: number | null;
  status: 'verified' | 'pending' | 'merged';
  is_active: boolean;
  sort_order: number;
  usage_count: number;
}

interface HubDraft {
  name: string;
  slug: string;
  state: string;
  coords: LatLngPoint;
  service_radius_km: string;
  default_zoom: number;
  supported_languages: string;
  default_language: string;
  status: ServiceHubStatus;
  is_default: boolean;
  sort_order: string;
  print_orders_enabled: boolean;
  print_orders_pause_message: string;
  booking_venues_enabled: boolean;
  hotel_stays_enabled: boolean;
  shop_orders_enabled: boolean;
  food_orders_enabled: boolean;
  real_estate_enabled: boolean;
}

interface LocalityDraft {
  display_name: string;
  slug: string;
  coords: LatLngPoint;
  is_popular: boolean;
  is_active: boolean;
  status: 'verified' | 'pending';
}

type LocalityStatusFilter = 'all' | 'popular' | 'active' | 'inactive';

const HUB_STATUS_OPTIONS: CustomSelectOption[] = [
  { value: 'active', label: 'Active', description: 'Live for customer operations' },
  { value: 'coming_soon', label: 'Coming Soon', description: 'Visible with waitlist' },
  { value: 'paused', label: 'Paused', description: 'Temporarily paused' },
];

const LOCALITY_FILTER_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Localities' },
  { value: 'popular', label: 'Popular (Homepage)' },
  { value: 'active', label: 'Active Only' },
  { value: 'inactive', label: 'Inactive / Hidden' },
];

const inputClass =
  'h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)] focus:ring-2 focus:ring-[var(--ps-ring)]';

function slugifyHyphen(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function slugifyUnderscore(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

function parseSwitchEnabled(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (raw && typeof raw === 'object') {
    return Boolean((raw as { enabled?: boolean }).enabled ?? true);
  }
  return true;
}

function hubToDraft(hub: ServiceHubRecord): HubDraft {
  const sw = (hub.module_switches || {}) as Record<string, unknown>;
  const rawPrint = sw.print_orders;
  const printPause =
    rawPrint && typeof rawPrint === 'object'
      ? String((rawPrint as { pause_message?: string }).pause_message || '')
      : '';
  return {
    name: hub.name,
    slug: hub.slug,
    state: hub.state || 'Manipur',
    coords: {
      lat: Number.isFinite(Number(hub.center_lat))
        ? Number(hub.center_lat)
        : CHURACHANDPUR_FALLBACK_CENTER.lat,
      lng: Number.isFinite(Number(hub.center_lng))
        ? Number(hub.center_lng)
        : CHURACHANDPUR_FALLBACK_CENTER.lng,
    },
    service_radius_km: String(hub.service_radius_km ?? 25),
    default_zoom: Number.isFinite(Number(hub.default_zoom))
      ? Math.min(20, Math.max(3, Number(hub.default_zoom)))
      : 14,
    supported_languages: (hub.supported_languages || ['en']).join(', '),
    default_language: hub.default_language || 'en',
    status: hub.status || 'active',
    is_default: Boolean(hub.is_default),
    sort_order: String(hub.sort_order ?? 10),
    print_orders_enabled: parseSwitchEnabled(rawPrint),
    print_orders_pause_message: printPause,
    booking_venues_enabled: parseSwitchEnabled(sw.booking_venues),
    hotel_stays_enabled: parseSwitchEnabled(sw.hotel_stays),
    shop_orders_enabled: parseSwitchEnabled(sw.shop_orders),
    food_orders_enabled: parseSwitchEnabled(sw.food_orders),
    real_estate_enabled: parseSwitchEnabled(sw.real_estate),
  };
}

function emptyHubDraft(nextSort: number): HubDraft {
  return {
    name: '',
    slug: '',
    state: 'Manipur',
    coords: { ...CHURACHANDPUR_FALLBACK_CENTER },
    service_radius_km: '25',
    default_zoom: 14,
    supported_languages: 'en, paite, manipuri',
    default_language: 'en',
    status: 'active',
    is_default: false,
    sort_order: String(nextSort),
    print_orders_enabled: true,
    print_orders_pause_message: '',
    booking_venues_enabled: true,
    hotel_stays_enabled: true,
    shop_orders_enabled: true,
    food_orders_enabled: true,
    real_estate_enabled: true,
  };
}

async function revalidateHomepageQuietly(): Promise<void> {
  try {
    await fetch('/api/admin/revalidate-homepage', { method: 'POST' });
  } catch {
    // Non-fatal revalidation nudge
  }
}

export function HubsAndLocalitiesSubTab() {
  const { refreshConfig } = useAppConfig();
  const sensors = useTouchSafeSensors();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const localitiesSectionRef = useRef<HTMLElement | null>(null);

  // Core data
  const [hubs, setHubs] = useState<ServiceHubRecord[]>([]);
  const [localityCountsByHub, setLocalityCountsByHub] = useState<Record<string, number>>({});
  const [selectedHubId, setSelectedHubId] = useState<string>('');
  const [localities, setLocalities] = useState<LocalityRow[]>([]);
  const [popularMap, setPopularMap] = useState<Record<string, PopularLocalityRow>>({});
  const [hasV28aColumns, setHasV28aColumns] = useState(true);

  // Ancillary zero-feature-loss data (Hub Managers + Expansion Requests)
  const [managers, setManagers] = useState<HubManagerRow[]>([]);
  const [profiles, setProfiles] = useState<ProfileCandidate[]>([]);
  const [expansionRequests, setExpansionRequests] = useState<HubRequestRow[]>([]);
  const [managersModalOpen, setManagersModalOpen] = useState(false);
  const [requestsModalOpen, setRequestsModalOpen] = useState(false);
  const [assignProfileId, setAssignProfileId] = useState('');
  const [assignHubId, setAssignHubId] = useState('');
  const [assignCanConfirm, setAssignCanConfirm] = useState(false);
  const [assignCanEditRates, setAssignCanEditRates] = useState(false);

  // UI state
  const [loadingHubs, setLoadingHubs] = useState(true);
  const [loadingLocalities, setLoadingLocalities] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [hubSearch, setHubSearch] = useState('');
  const [locSearch, setLocSearch] = useState('');
  const [locFilter, setLocFilter] = useState<LocalityStatusFilter>('all');

  // Hub modal state
  const [editingHub, setEditingHub] = useState<ServiceHubRecord | null>(null);
  const [creatingHub, setCreatingHub] = useState(false);
  const [hubDraft, setHubDraft] = useState<HubDraft | null>(null);
  const [initialHubDraft, setInitialHubDraft] = useState<HubDraft | null>(null);
  const [hubTouched, setHubTouched] = useState<Record<string, boolean>>({});
  const [hubSubmitAttempted, setHubSubmitAttempted] = useState(false);

  // Locality modal state
  const [editingLoc, setEditingLoc] = useState<LocalityRow | null>(null);
  const [creatingLoc, setCreatingLoc] = useState(false);
  const [locDraft, setLocDraft] = useState<LocalityDraft | null>(null);
  const [initialLocDraft, setInitialLocDraft] = useState<LocalityDraft | null>(null);
  const [locTouched, setLocTouched] = useState<Record<string, boolean>>({});
  const [locSubmitAttempted, setLocSubmitAttempted] = useState(false);

  const closeManagersModal = useCallback(() => setManagersModalOpen(false), []);
  const closeRequestsModal = useCallback(() => setRequestsModalOpen(false), []);
  useModalLock(managersModalOpen, closeManagersModal);
  useModalLock(requestsModalOpen, closeRequestsModal);

  const selectedHub = useMemo(
    () => hubs.find((h) => h.id === selectedHubId) || null,
    [hubs, selectedHubId]
  );

  // Load hubs, counts, popular_localities, managers, requests
  const loadHubsAndMeta = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoadingHubs(false);
      return;
    }
    setLoadingHubs(true);
    try {
      const [hubsRes, allLocHubsRes, popRes, mgrRes, reqRes, profRes] = await Promise.all([
        supabase
          .from('service_hubs')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true }),
        supabase
          .from('hub_localities')
          .select('hub_id, status'),
        supabase
          .from('popular_localities')
          .select('*')
          .order('sort_order', { ascending: true }),
        supabase
          .from('hub_managers')
          .select('*, profile:profiles(id, full_name, name, email, phone, role), hub:service_hubs(id, name, slug)')
          .order('created_at', { ascending: false }),
        supabase
          .from('hub_requests')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('profiles')
          .select('id, full_name, email, phone')
          .limit(80),
      ]);

      if (hubsRes.error) {
        toast.error(`Could not load service hubs: ${hubsRes.error.message}`);
      } else {
        const fetched = (hubsRes.data || []) as ServiceHubRecord[];
        setHubs(fetched);
        setSelectedHubId((prev) => {
          if (prev && fetched.some((h) => h.id === prev)) return prev;
          const primary = fetched.find((h) => h.is_default) || fetched[0];
          return primary?.id || '';
        });
        setAssignHubId((prev) => prev || fetched[0]?.id || '');
      }

      if (!allLocHubsRes.error && Array.isArray(allLocHubsRes.data)) {
        const counts: Record<string, number> = {};
        for (const r of allLocHubsRes.data as Array<{ hub_id?: string; status?: string }>) {
          if (r.hub_id && r.status !== 'merged') {
            counts[r.hub_id] = (counts[r.hub_id] || 0) + 1;
          }
        }
        setLocalityCountsByHub(counts);
      }

      if (!popRes.error && Array.isArray(popRes.data)) {
        const map: Record<string, PopularLocalityRow> = {};
        for (const r of popRes.data as Array<Record<string, unknown>>) {
          const slug = String(r.slug || '').trim().toLowerCase();
          if (!slug) continue;
          map[slug] = {
            id: String(r.id),
            slug,
            name: String(r.name || ''),
            icon_key: r.icon_key ? String(r.icon_key) : 'map-pin',
            lat: Number(r.lat ?? CHURACHANDPUR_FALLBACK_CENTER.lat),
            lng: Number(r.lng ?? CHURACHANDPUR_FALLBACK_CENTER.lng),
            default_zoom: Number(r.default_zoom ?? 15),
            sort_order: Number(r.sort_order ?? 0),
            is_enabled: r.is_enabled !== false,
          };
        }
        setPopularMap(map);
      }

      if (!mgrRes.error && Array.isArray(mgrRes.data)) {
        setManagers(mgrRes.data as unknown as HubManagerRow[]);
      }
      if (!reqRes.error && Array.isArray(reqRes.data)) {
        setExpansionRequests(reqRes.data as HubRequestRow[]);
      }
      if (!profRes.error && Array.isArray(profRes.data)) {
        setProfiles(profRes.data as ProfileCandidate[]);
      }
    } catch (err) {
      toast.error(err);
    } finally {
      setLoadingHubs(false);
    }
  }, []);

  const loadLocalitiesForHub = useCallback(async (hubId: string) => {
    if (!hubId || !isSupabaseConfigured()) {
      setLocalities([]);
      return;
    }
    setLoadingLocalities(true);
    try {
      const { data, error } = await supabase
        .from('hub_localities')
        .select('*')
        .eq('hub_id', hubId)
        .order('display_name', { ascending: true });

      if (error) {
        toast.error(`Could not load localities: ${error.message}`);
        return;
      }

      const list = (data || []) as Array<Record<string, unknown>>;
      setHasV28aColumns(list.length === 0 || 'is_active' in list[0]);
      const parsed: LocalityRow[] = list
        .map((r) => ({
          id: String(r.id),
          hub_id: String(r.hub_id),
          slug: String(r.slug || ''),
          display_name: String(r.display_name || ''),
          lat: typeof r.lat === 'number' ? r.lat : r.lat != null ? Number(r.lat) : null,
          lng: typeof r.lng === 'number' ? r.lng : r.lng != null ? Number(r.lng) : null,
          status: (r.status === 'pending' || r.status === 'merged'
            ? r.status
            : 'verified') as LocalityRow['status'],
          is_active: r.is_active !== false,
          sort_order: Number(r.sort_order ?? 0),
          usage_count: Number(r.usage_count ?? 0),
        }))
        .filter((r) => r.status !== 'merged')
        .sort((a, b) => a.sort_order - b.sort_order || a.display_name.localeCompare(b.display_name));

      setLocalities(parsed);
      setLocalityCountsByHub((prev) => ({ ...prev, [hubId]: parsed.length }));
    } catch (err) {
      toast.error(err);
    } finally {
      setLoadingLocalities(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadHubsAndMeta();
    });
  }, [loadHubsAndMeta]);

  useEffect(() => {
    if (!selectedHubId) return;
    queueMicrotask(() => {
      void loadLocalitiesForHub(selectedHubId);
    });
  }, [selectedHubId, loadLocalitiesForHub]);

  const isLocalityPopular = useCallback(
    (loc: LocalityRow): boolean => {
      const pop =
        popularMap[loc.slug.toLowerCase()] ||
        popularMap[slugifyHyphen(loc.display_name)] ||
        popularMap[slugifyUnderscore(loc.display_name)];
      return Boolean(pop && pop.is_enabled);
    },
    [popularMap]
  );

  const findPopularEntry = useCallback(
    (loc: LocalityRow): PopularLocalityRow | null => {
      return (
        popularMap[loc.slug.toLowerCase()] ||
        popularMap[slugifyHyphen(loc.display_name)] ||
        popularMap[slugifyUnderscore(loc.display_name)] ||
        null
      );
    },
    [popularMap]
  );

  // Best-effort legacy `app_localities` sync for the primary/default hub
  const syncLegacyAppLocality = useCallback(
    async (
      mode: 'upsert' | 'delete',
      loc: { slug: string; display_name: string; lat: number; lng: number; sort_order: number; is_active: boolean }
    ) => {
      if (!selectedHub?.is_default) return;
      try {
        if (mode === 'delete') {
          await supabase.from('app_localities').delete().eq('slug', loc.slug);
        } else {
          await supabase.from('app_localities').upsert(
            {
              slug: loc.slug,
              display_name: loc.display_name,
              lat: loc.lat,
              lng: loc.lng,
              sort_order: loc.sort_order,
              is_active: loc.is_active,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'slug' }
          );
        }
      } catch {
        // Non-fatal fallback table sync
      }
    },
    [selectedHub?.is_default]
  );

  // =========================================================================
  // HUB CRUD (Modal-driven, zero inline forms)
  // =========================================================================
  const filteredHubs = useMemo(() => {
    const q = hubSearch.trim().toLowerCase();
    if (!q) return hubs;
    return hubs.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        h.slug.toLowerCase().includes(q) ||
        (h.state || '').toLowerCase().includes(q)
    );
  }, [hubs, hubSearch]);

  const hubErrors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!hubDraft) return e;
    if (!hubDraft.name.trim()) e.name = 'Hub name is required.';
    const slug = slugifyHyphen(hubDraft.slug || hubDraft.name);
    if (!slug) e.slug = 'Slug is required.';
    else if (hubs.some((h) => h.slug === slug && h.id !== editingHub?.id)) {
      e.slug = 'Another hub already uses this slug.';
    }
    if (!hubDraft.state.trim()) e.state = 'State / region is required.';
    const radius = Number(hubDraft.service_radius_km);
    if (!Number.isFinite(radius) || radius <= 0) {
      e.service_radius_km = 'Radius must be greater than 0 km.';
    }
    return e;
  }, [hubDraft, hubs, editingHub?.id]);

  const hubDirty = JSON.stringify(hubDraft) !== JSON.stringify(initialHubDraft);
  const showHubErr = (k: string) => Boolean(hubTouched[k] || hubSubmitAttempted);

  const openCreateHub = () => {
    const d = emptyHubDraft((hubs.length + 1) * 10);
    setEditingHub(null);
    setCreatingHub(true);
    setHubDraft(d);
    setInitialHubDraft(d);
    setHubTouched({});
    setHubSubmitAttempted(false);
  };

  const openEditHub = (hub: ServiceHubRecord) => {
    const d = hubToDraft(hub);
    setCreatingHub(false);
    setEditingHub(hub);
    setHubDraft(d);
    setInitialHubDraft(d);
    setHubTouched({});
    setHubSubmitAttempted(false);
  };

  const closeHubModal = () => {
    setCreatingHub(false);
    setEditingHub(null);
    setHubDraft(null);
  };

  const handleSubmitHub = async () => {
    if (!hubDraft) return;
    const name = hubDraft.name.trim();
    const slug = slugifyHyphen(hubDraft.slug || name);
    const languages = hubDraft.supported_languages
      .split(',')
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean);

    const mergedSwitches: ServiceHubRecord['module_switches'] = {
      ...(editingHub?.module_switches || {}),
      print_orders: {
        enabled: hubDraft.print_orders_enabled,
        pause_message: hubDraft.print_orders_pause_message.trim(),
      },
      booking_venues: {
        enabled: hubDraft.booking_venues_enabled,
        pause_message: editingHub?.module_switches?.booking_venues?.pause_message || '',
      },
      hotel_stays: {
        enabled: hubDraft.hotel_stays_enabled,
        pause_message: editingHub?.module_switches?.hotel_stays?.pause_message || '',
      },
      shop_orders: {
        enabled: hubDraft.shop_orders_enabled,
        pause_message: editingHub?.module_switches?.shop_orders?.pause_message || '',
      },
      food_orders: {
        enabled: hubDraft.food_orders_enabled,
        pause_message: editingHub?.module_switches?.food_orders?.pause_message || '',
      },
      real_estate: {
        enabled: hubDraft.real_estate_enabled,
        pause_message: editingHub?.module_switches?.real_estate?.pause_message || '',
      },
    };

    const payload: Partial<ServiceHubRecord> = {
      name,
      slug,
      state: hubDraft.state.trim() || 'Manipur',
      center_lat: hubDraft.coords.lat,
      center_lng: hubDraft.coords.lng,
      service_radius_km: Number(hubDraft.service_radius_km) || 25,
      default_zoom: Math.round(hubDraft.default_zoom) || 14,
      supported_languages: languages.length > 0 ? languages : ['en'],
      default_language: hubDraft.default_language.trim().toLowerCase() || 'en',
      status: hubDraft.status,
      is_default: hubDraft.is_default,
      sort_order: Number.parseInt(hubDraft.sort_order, 10) || 10,
      module_switches: mergedSwitches,
    };

    if (hubDraft.is_default) {
      await supabase
        .from('service_hubs')
        .update({ is_default: false })
        .neq('id', editingHub?.id || '00000000-0000-0000-0000-000000000000');
    }

    const query = editingHub?.id
      ? supabase.from('service_hubs').update(payload).eq('id', editingHub.id).select('id')
      : supabase.from('service_hubs').insert(payload).select('id');

    const { error } = await guardWrite(query, `Service hub "${name}"`);
    if (error) throw new Error(error.message);

    closeHubModal();
    await loadHubsAndMeta();
    await refreshConfig(true).catch(() => null);
  };

  const handleToggleHubStatus = async (hub: ServiceHubRecord) => {
    const next: ServiceHubStatus = hub.status === 'active' ? 'paused' : 'active';
    if (next === 'paused' && hub.is_default) {
      toast.warning('The default hub cannot be paused. Set another hub as default first.');
      return;
    }
    setBusyKey(`hub-status:${hub.id}`);
    try {
      const { error } = await guardWrite(
        supabase.from('service_hubs').update({ status: next }).eq('id', hub.id).select('id'),
        `Hub "${hub.name}"`
      );
      if (error) throw error;
      setHubs((prev) => prev.map((h) => (h.id === hub.id ? { ...h, status: next } : h)));
      toast.success(`${hub.name} is now ${next === 'active' ? 'active' : 'paused'}.`);
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteHub = async (hub: ServiceHubRecord) => {
    if (hub.is_default) {
      toast.warning('The default hub cannot be deleted.');
      return;
    }
    const ok = await confirm({
      title: `Delete hub "${hub.name}"?`,
      description:
        'Permanently deletes this hub and its hub-owned config (localities, rate cards, manager assignments). Hubs referenced by listings or orders cannot be deleted — pause instead.',
      confirmLabel: 'Delete Hub',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyKey(`hub-delete:${hub.id}`);
    try {
      const { error } = await guardWrite(
        supabase.from('service_hubs').delete().eq('id', hub.id).select('id'),
        `Hub "${hub.name}"`
      );
      if (error) {
        if ((error as { code?: string }).code === '23503') {
          throw new Error(
            `${hub.name} still has listings, orders, or users attached. Pause it instead.`
          );
        }
        throw error;
      }
      toast.success(`Deleted service hub "${hub.name}".`);
      await loadHubsAndMeta();
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleManageLocalities = (hubId: string) => {
    setSelectedHubId(hubId);
    setLocSearch('');
    setLocFilter('all');
    setTimeout(() => {
      localitiesSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }, 60);
  };

  // =========================================================================
  // LOCALITY CRUD, POPULAR SYNC & DRAG-AND-DROP ORDERING
  // =========================================================================
  const filteredLocalities = useMemo(() => {
    const q = locSearch.trim().toLowerCase();
    return localities.filter((row) => {
      if (q && !row.display_name.toLowerCase().includes(q) && !row.slug.toLowerCase().includes(q)) {
        return false;
      }
      if (locFilter === 'popular') return isLocalityPopular(row);
      if (locFilter === 'active') return row.is_active;
      if (locFilter === 'inactive') return !row.is_active;
      return true;
    });
  }, [localities, locSearch, locFilter, isLocalityPopular]);

  const canReorderLocalities = !locSearch.trim() && locFilter === 'all' && hasV28aColumns;

  const locErrors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!locDraft) return e;
    if (!locDraft.display_name.trim()) e.display_name = 'Locality name is required.';
    const slug = slugifyUnderscore(locDraft.slug || locDraft.display_name);
    if (!slug) e.slug = 'Slug is required.';
    else if (localities.some((r) => r.slug === slug && r.id !== editingLoc?.id)) {
      e.slug = 'This hub already has a locality with that slug.';
    }
    return e;
  }, [locDraft, localities, editingLoc?.id]);

  const locDirty = JSON.stringify(locDraft) !== JSON.stringify(initialLocDraft);
  const showLocErr = (k: string) => Boolean(locTouched[k] || locSubmitAttempted);

  const openCreateLocality = () => {
    if (!selectedHub) return;
    const d: LocalityDraft = {
      display_name: '',
      slug: '',
      coords: {
        lat: Number(selectedHub.center_lat) || CHURACHANDPUR_FALLBACK_CENTER.lat,
        lng: Number(selectedHub.center_lng) || CHURACHANDPUR_FALLBACK_CENTER.lng,
      },
      is_popular: false,
      is_active: true,
      status: 'verified',
    };
    setEditingLoc(null);
    setCreatingLoc(true);
    setLocDraft(d);
    setInitialLocDraft(d);
    setLocTouched({});
    setLocSubmitAttempted(false);
  };

  const openEditLocality = (row: LocalityRow) => {
    const d: LocalityDraft = {
      display_name: row.display_name,
      slug: row.slug,
      coords: {
        lat: row.lat ?? Number(selectedHub?.center_lat ?? CHURACHANDPUR_FALLBACK_CENTER.lat),
        lng: row.lng ?? Number(selectedHub?.center_lng ?? CHURACHANDPUR_FALLBACK_CENTER.lng),
      },
      is_popular: isLocalityPopular(row),
      is_active: row.is_active,
      status: row.status === 'pending' ? 'pending' : 'verified',
    };
    setCreatingLoc(false);
    setEditingLoc(row);
    setLocDraft(d);
    setInitialLocDraft(d);
    setLocTouched({});
    setLocSubmitAttempted(false);
  };

  const closeLocModal = () => {
    setCreatingLoc(false);
    setEditingLoc(null);
    setLocDraft(null);
  };

  const syncPopularLocality = useCallback(
    async (
      loc: {
        slug: string;
        display_name: string;
        lat: number;
        lng: number;
        sort_order: number;
      },
      makePopular: boolean,
      existingPop: PopularLocalityRow | null
    ) => {
      if (makePopular) {
        const popSlug = existingPop?.slug || loc.slug;
        const { data, error } = await guardWrite(
          supabase
            .from('popular_localities')
            .upsert(
              {
                slug: popSlug,
                name: loc.display_name,
                icon_key: existingPop?.icon_key || 'map-pin',
                lat: loc.lat,
                lng: loc.lng,
                default_zoom: existingPop?.default_zoom || 15,
                sort_order: loc.sort_order,
                is_enabled: true,
              },
              { onConflict: 'slug' }
            )
            .select('*'),
          `Popular locality "${loc.display_name}"`
        );
        if (error) throw error;
        const saved = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
        if (saved) {
          setPopularMap((prev) => ({
            ...prev,
            [popSlug.toLowerCase()]: {
              id: String(saved.id),
              slug: popSlug,
              name: loc.display_name,
              icon_key: String(saved.icon_key || 'map-pin'),
              lat: loc.lat,
              lng: loc.lng,
              default_zoom: Number(saved.default_zoom ?? 15),
              sort_order: loc.sort_order,
              is_enabled: true,
            },
          }));
        }
      } else if (existingPop) {
        const { error } = await guardWrite(
          supabase
            .from('popular_localities')
            .update({ is_enabled: false })
            .eq('id', existingPop.id)
            .select('id'),
          `Popular locality "${loc.display_name}"`
        );
        if (error) throw error;
        setPopularMap((prev) => ({
          ...prev,
          [existingPop.slug.toLowerCase()]: {
            ...existingPop,
            is_enabled: false,
          },
        }));
      }
      await revalidateHomepageQuietly();
    },
    []
  );

  const handleSubmitLocality = async () => {
    if (!locDraft || !selectedHubId) return;
    const name = locDraft.display_name.trim();
    const slug = slugifyUnderscore(locDraft.slug || name);
    const nextSortOrder = editingLoc
      ? editingLoc.sort_order
      : (localities.reduce((m, r) => Math.max(m, r.sort_order), 0) || 0) + 10;

    const payload: Record<string, unknown> = {
      hub_id: selectedHubId,
      display_name: name,
      slug,
      lat: locDraft.coords.lat,
      lng: locDraft.coords.lng,
      status: locDraft.status,
    };
    if (hasV28aColumns) {
      payload.is_active = locDraft.is_active;
      payload.sort_order = nextSortOrder;
    }
    if (!editingLoc) {
      payload.source = 'admin';
    }

    const q = editingLoc
      ? supabase.from('hub_localities').update(payload).eq('id', editingLoc.id).select('id')
      : supabase.from('hub_localities').insert(payload).select('id');
    const { error } = await guardWrite(q, `Locality "${name}"`);
    if (error) throw new Error(error.message);

    // Sync popular_localities & legacy app_localities (for default hub)
    const existingPop = editingLoc
      ? findPopularEntry(editingLoc)
      : popularMap[slug.toLowerCase()] || null;
    if (locDraft.is_popular || existingPop) {
      await syncPopularLocality(
        {
          slug,
          display_name: name,
          lat: locDraft.coords.lat,
          lng: locDraft.coords.lng,
          sort_order: nextSortOrder,
        },
        locDraft.is_popular && locDraft.is_active,
        existingPop
      );
    }

    await syncLegacyAppLocality('upsert', {
      slug,
      display_name: name,
      lat: locDraft.coords.lat,
      lng: locDraft.coords.lng,
      sort_order: nextSortOrder,
      is_active: locDraft.is_active,
    });

    closeLocModal();
    await loadLocalitiesForHub(selectedHubId);
    await refreshConfig(true).catch(() => null);
  };

  const handleToggleLocalityActive = async (row: LocalityRow) => {
    if (!hasV28aColumns) {
      toast.warning('Run the v28a migration to enable locality active switches.');
      return;
    }
    const next = !row.is_active;
    setBusyKey(`loc-active:${row.id}`);
    try {
      const { error } = await guardWrite(
        supabase.from('hub_localities').update({ is_active: next }).eq('id', row.id).select('id'),
        `Locality "${row.display_name}"`
      );
      if (error) throw error;

      setLocalities((prev) =>
        prev.map((r) => (r.id === row.id ? { ...r, is_active: next } : r))
      );

      // If turning inactive and it was popular, also hide from popular_localities
      const existingPop = findPopularEntry(row);
      if (!next && existingPop?.is_enabled) {
        await syncPopularLocality(
          {
            slug: row.slug,
            display_name: row.display_name,
            lat: row.lat ?? selectedHub?.center_lat ?? CHURACHANDPUR_FALLBACK_CENTER.lat,
            lng: row.lng ?? selectedHub?.center_lng ?? CHURACHANDPUR_FALLBACK_CENTER.lng,
            sort_order: row.sort_order,
          },
          false,
          existingPop
        );
      }

      await syncLegacyAppLocality('upsert', {
        slug: row.slug,
        display_name: row.display_name,
        lat: row.lat ?? selectedHub?.center_lat ?? CHURACHANDPUR_FALLBACK_CENTER.lat,
        lng: row.lng ?? selectedHub?.center_lng ?? CHURACHANDPUR_FALLBACK_CENTER.lng,
        sort_order: row.sort_order,
        is_active: next,
      });

      toast.success(`${row.display_name} is now ${next ? 'active' : 'hidden'}.`);
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleLocalityPopular = async (row: LocalityRow) => {
    const currentlyPop = isLocalityPopular(row);
    const nextPop = !currentlyPop;
    if (nextPop && !row.is_active) {
      toast.warning('Activate this locality before marking it as Popular on the homepage.');
      return;
    }
    setBusyKey(`loc-popular:${row.id}`);
    try {
      const existingPop = findPopularEntry(row);
      await syncPopularLocality(
        {
          slug: row.slug,
          display_name: row.display_name,
          lat: row.lat ?? selectedHub?.center_lat ?? CHURACHANDPUR_FALLBACK_CENTER.lat,
          lng: row.lng ?? selectedHub?.center_lng ?? CHURACHANDPUR_FALLBACK_CENTER.lng,
          sort_order: row.sort_order,
        },
        nextPop,
        existingPop
      );
      toast.success(
        nextPop
          ? `"${row.display_name}" pinned to Popular Localities.`
          : `"${row.display_name}" removed from Popular Localities.`
      );
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteLocality = async (row: LocalityRow) => {
    const ok = await confirm({
      title: `Delete "${row.display_name}"?`,
      description:
        row.usage_count > 0
          ? `Referenced ${row.usage_count} time(s). Existing listings keep their saved text, but this locality will be removed from pickers & Popular chips.`
          : 'Permanently removes this locality from this hub and Popular Localities.',
      confirmLabel: 'Delete Locality',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyKey(`loc-delete:${row.id}`);
    try {
      const { error } = await guardWrite(
        supabase.from('hub_localities').delete().eq('id', row.id).select('id'),
        `Locality "${row.display_name}"`
      );
      if (error) throw error;

      const existingPop = findPopularEntry(row);
      if (existingPop) {
        await supabase.from('popular_localities').delete().eq('id', existingPop.id);
        setPopularMap((prev) => {
          const copy = { ...prev };
          delete copy[existingPop.slug.toLowerCase()];
          return copy;
        });
        await revalidateHomepageQuietly();
      }

      await syncLegacyAppLocality('delete', {
        slug: row.slug,
        display_name: row.display_name,
        lat: row.lat ?? 0,
        lng: row.lng ?? 0,
        sort_order: row.sort_order,
        is_active: false,
      });

      setLocalities((prev) => {
        const next = prev.filter((r) => r.id !== row.id);
        setLocalityCountsByHub((c) => ({ ...c, [row.hub_id]: next.length }));
        return next;
      });
      toast.success(`Deleted locality "${row.display_name}".`);
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const persistLocalityOrder = useCallback(
    async (nextOrdered: LocalityRow[], previous: LocalityRow[]) => {
      const normalized = nextOrdered.map((item, idx) => ({
        ...item,
        sort_order: (idx + 1) * 10,
      }));
      setLocalities(normalized);
      setBusyKey('loc-reorder');
      try {
        for (const item of normalized) {
          const prevItem = previous.find((p) => p.id === item.id);
          if (prevItem && prevItem.sort_order === item.sort_order) continue;
          const { error } = await guardWrite(
            supabase
              .from('hub_localities')
              .update({ sort_order: item.sort_order })
              .eq('id', item.id)
              .select('id'),
            `Locality "${item.display_name}" order`
          );
          if (error) throw error;

          const pop = findPopularEntry(item);
          if (pop) {
            await supabase
              .from('popular_localities')
              .update({ sort_order: item.sort_order })
              .eq('id', pop.id);
          }
          await syncLegacyAppLocality('upsert', {
            slug: item.slug,
            display_name: item.display_name,
            lat: item.lat ?? selectedHub?.center_lat ?? CHURACHANDPUR_FALLBACK_CENTER.lat,
            lng: item.lng ?? selectedHub?.center_lng ?? CHURACHANDPUR_FALLBACK_CENTER.lng,
            sort_order: item.sort_order,
            is_active: item.is_active,
          });
        }
        toast.success('Locality display order updated.');
        await revalidateHomepageQuietly();
        await refreshConfig(true).catch(() => null);
      } catch (err) {
        setLocalities(previous);
        toast.error(err);
      } finally {
        setBusyKey(null);
      }
    },
    [findPopularEntry, refreshConfig, selectedHub, syncLegacyAppLocality]
  );

  const handleLocalityDragEnd = (event: DragEndEvent) => {
    if (!canReorderLocalities) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = localities.findIndex((r) => r.id === String(active.id));
    const newIndex = localities.findIndex((r) => r.id === String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    const prev = [...localities];
    const reordered = arrayMove(prev, oldIndex, newIndex);
    void persistLocalityOrder(reordered, prev);
  };

  const handleMoveLocality = (index: number, delta: -1 | 1) => {
    if (!canReorderLocalities) return;
    const target = index + delta;
    if (target < 0 || target >= localities.length) return;
    const prev = [...localities];
    const reordered = arrayMove(prev, index, target);
    void persistLocalityOrder(reordered, prev);
  };

  // =========================================================================
  // HUB MANAGERS (Zero-feature-loss modal)
  // =========================================================================
  const handleAssignManager = async () => {
    if (!assignProfileId || !assignHubId) {
      toast.warning('Select both a user profile and a hub.');
      return;
    }
    setBusyKey('assign-mgr');
    try {
      const { error } = await guardWrite(
        supabase
          .from('hub_managers')
          .upsert(
            {
              hub_id: assignHubId,
              profile_id: assignProfileId,
              can_confirm_manual_payments: assignCanConfirm,
              can_edit_rates: assignCanEditRates,
              is_active: true,
            },
            { onConflict: 'hub_id,profile_id' }
          )
          .select('id'),
        'Hub Manager assignment'
      );
      if (error) throw error;

      const { data: targetProfile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', assignProfileId)
        .maybeSingle();
      if (String(targetProfile?.role || 'visitor').toLowerCase() === 'visitor') {
        const { error: roleErr } = await supabase.rpc('superadmin_set_user_role', {
          p_target_user_id: assignProfileId,
          p_new_role: 'hub_manager',
        });
        if (roleErr) throw roleErr;
      }

      toast.success('Hub Manager assigned.');
      setAssignProfileId('');
      setAssignCanConfirm(false);
      setAssignCanEditRates(false);
      await loadHubsAndMeta();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleManagerPerm = async (
    mgr: HubManagerRow,
    field: 'can_confirm_manual_payments' | 'can_edit_rates' | 'is_active',
    current: boolean
  ) => {
    const next = !current;
    setBusyKey(`mgr:${mgr.id}:${field}`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('hub_managers')
          .update({ [field]: next })
          .eq('id', mgr.id)
          .select('id'),
        'Hub Manager permission'
      );
      if (error) throw error;
      setManagers((prev) =>
        prev.map((m) => (m.id === mgr.id ? { ...m, [field]: next } : m))
      );
      toast.success('Hub Manager permission updated.');
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveManager = async (mgr: HubManagerRow) => {
    const ok = await confirm({
      title: 'Remove Hub Manager?',
      description: `Remove ${mgr.profile?.full_name || mgr.profile?.email || 'this manager'} from ${mgr.hub?.name || 'their hub'}?`,
      confirmLabel: 'Remove Manager',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyKey(`mgr-del:${mgr.id}`);
    try {
      const { error } = await guardWrite(
        supabase.from('hub_managers').delete().eq('id', mgr.id).select('id'),
        'Hub Manager removal'
      );
      if (error) throw error;
      setManagers((prev) => prev.filter((m) => m.id !== mgr.id));
      toast.success('Hub Manager assignment removed.');
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const hubSelectOptions: CustomSelectOption[] = useMemo(
    () =>
      hubs.map((h) => ({
        value: h.id,
        label: h.name,
        description: `${h.state} · ${localityCountsByHub[h.id] || 0} localities${h.is_default ? ' · Primary' : ''}`,
      })),
    [hubs, localityCountsByHub]
  );

  const profileOptions: CustomSelectOption[] = useMemo(
    () =>
      profiles.map((p) => ({
        value: p.id,
        label: p.full_name || p.email || p.phone || p.id.slice(0, 8),
        description: p.email || p.phone || 'Registered user',
      })),
    [profiles]
  );

  const popularCount = useMemo(
    () => localities.filter((r) => isLocalityPopular(r)).length,
    [localities, isLocalityPopular]
  );

  return (
    <div className="space-y-5" data-testid="hubs-and-localities-subtab">
      {/* ================================================================= */}
      {/* SECTION 1: SERVICE HUBS (Preview-First Cards + Modal CRUD)        */}
      {/* ================================================================= */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Building2 className="h-4 w-4 text-[var(--ps-accent)]" />
              <h3 className="text-sm font-bold text-[var(--ps-text)]">
                Service Hubs ({hubs.length})
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Manage regional hubs, geofence centers, module switches, and launch states. Click <strong>Manage Localities</strong> on any hub below to edit its neighborhoods.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setManagersModalOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <Users className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Managers ({managers.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setRequestsModalOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <Compass className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Requests ({expansionRequests.length})</span>
            </button>
            <button
              type="button"
              onClick={() => void loadHubsAndMeta()}
              aria-label="Refresh hubs"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loadingHubs ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={openCreateHub}
              data-testid="add-hub-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs transition hover:opacity-95 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Add Hub</span>
            </button>
          </div>
        </div>

        {/* Search Hubs */}
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
          <input
            type="text"
            value={hubSearch}
            onChange={(e) => setHubSearch(e.target.value)}
            placeholder="Search service hubs by name, slug, or state…"
            className={`${inputClass} pl-9 pr-9`}
          />
          {hubSearch && (
            <button
              type="button"
              aria-label="Clear hub search"
              onClick={() => setHubSearch('')}
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </label>

        {/* Service Hub Preview Cards */}
        {loadingHubs && hubs.length === 0 ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="dd-shimmer h-44 rounded-2xl" />
            ))}
          </div>
        ) : filteredHubs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--ps-border)] px-4 py-8 text-center text-xs text-[var(--ps-text-muted)]">
            {hubs.length === 0
              ? 'No service hubs configured yet. Click "+ Add Hub" to provision your first hub.'
              : 'No service hubs match your search.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filteredHubs.map((hub) => {
              const isSelected = hub.id === selectedHubId;
              const locCount = localityCountsByHub[hub.id] || 0;
              const isActive = hub.status === 'active';
              return (
                <article
                  key={hub.id}
                  data-testid={`service-hub-card-${hub.slug}`}
                  className={`flex flex-col gap-3 rounded-2xl border p-3.5 transition ${
                    isSelected
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-bg)] ring-1 ring-[var(--ps-accent)]/30'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                  } ${!isActive ? 'opacity-80' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h4 className="truncate text-sm font-bold text-[var(--ps-text)]">
                          {hub.name}
                        </h4>
                        {hub.is_default && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            Primary
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-[var(--ps-text-muted)]">
                        <span className="font-mono">{hub.slug}</span> · {hub.state}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                          hub.status === 'active'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : hub.status === 'coming_soon'
                              ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {hub.status.replace(/_/g, ' ')}
                      </span>
                      <ModeSwitch
                        checked={isActive}
                        disabled={busyKey === `hub-status:${hub.id}` || (hub.is_default && isActive)}
                        onChange={() => void handleToggleHubStatus(hub)}
                        label={`Toggle ${hub.name} active`}
                        testId={`hub-active-switch-${hub.slug}`}
                      />
                    </div>
                  </div>

                  {/* Metadata Strip */}
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--ps-border)]/70 bg-[var(--ps-surface)] px-2.5 py-2 text-[11px] text-[var(--ps-text-muted)]">
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Globe className="h-3 w-3 text-[var(--ps-accent)]" />
                      {Number(hub.center_lat).toFixed(4)}, {Number(hub.center_lng).toFixed(4)}
                    </span>
                    <span className="opacity-40">·</span>
                    <span>Zoom {hub.default_zoom || 14}</span>
                    <span className="opacity-40">·</span>
                    <span>{hub.service_radius_km} km</span>
                    <span className="ml-auto inline-flex items-center gap-1 rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                      <MapPin className="h-3 w-3 text-[var(--ps-accent)]" />
                      {locCount} {locCount === 1 ? 'locality' : 'localities'}
                    </span>
                  </div>

                  {/* Action Row (44px+ targets) */}
                  <div className="mt-auto flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleManageLocalities(hub.id)}
                      data-testid={`manage-localities-btn-${hub.slug}`}
                      className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold transition cursor-pointer ${
                        isSelected
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                      }`}
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      <span>Manage Localities</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditHub(hub)}
                      aria-label={`Edit ${hub.name}`}
                      data-testid={`edit-hub-btn-${hub.slug}`}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteHub(hub)}
                      disabled={hub.is_default || busyKey === `hub-delete:${hub.id}`}
                      aria-label={`Delete ${hub.name}`}
                      title={hub.is_default ? 'Primary hub cannot be deleted' : `Delete ${hub.name}`}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-500/35 text-rose-600 hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer dark:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* SECTION 2: SCOPED HUB LOCALITIES (DnD + Popular + Active + Modal) */}
      {/* ================================================================= */}
      <section
        ref={localitiesSectionRef}
        data-testid="scoped-hub-localities-panel"
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs space-y-4"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <MapPin className="h-4 w-4 text-[var(--ps-accent)]" />
              <h3 className="text-sm font-bold text-[var(--ps-text)]">
                {selectedHub ? `${selectedHub.name} Localities` : 'Hub Localities'} ({localities.length})
              </h3>
              <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                {popularCount} Popular
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Synced to <code className="font-mono">hub_localities</code> (onboarding &amp; <code className="font-mono">/explore</code> pickers) and <code className="font-mono">popular_localities</code> (homepage chips). Drag cards or tap Up/Down to set public display order.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[12rem] flex-1 sm:flex-none">
              <CustomSelectModal
                label="Select Hub for Localities"
                hideLabel
                value={selectedHubId}
                onChange={setSelectedHubId}
                options={hubSelectOptions}
                placeholder="Choose hub…"
                testId="localities-hub-selector"
              />
            </div>
            <button
              type="button"
              onClick={() => selectedHubId && void loadLocalitiesForHub(selectedHubId)}
              aria-label="Refresh localities"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loadingLocalities ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={openCreateLocality}
              disabled={!selectedHub}
              data-testid="add-locality-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs transition hover:opacity-95 disabled:opacity-45 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Add Locality</span>
            </button>
          </div>
        </div>

        {/* Search + Filter Toolbar */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <label className="relative block sm:col-span-8">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={locSearch}
              onChange={(e) => setLocSearch(e.target.value)}
              placeholder="Search localities by name or slug…"
              className={`${inputClass} pl-9 pr-9`}
            />
            {locSearch && (
              <button
                type="button"
                aria-label="Clear locality search"
                onClick={() => setLocSearch('')}
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
          <div className="sm:col-span-4">
            <CustomSelectModal
              label="Filter Localities"
              hideLabel
              value={locFilter}
              onChange={(v) => setLocFilter(v as LocalityStatusFilter)}
              options={LOCALITY_FILTER_OPTIONS}
              placeholder="All Localities"
            />
          </div>
        </div>

        {!canReorderLocalities && localities.length > 1 && (
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Clear search and filter (&ldquo;All Localities&rdquo;) to drag-and-drop sort order.
          </p>
        )}

        {/* Localities List */}
        {loadingLocalities && localities.length === 0 ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="dd-shimmer h-20 rounded-2xl" />
            ))}
          </div>
        ) : filteredLocalities.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--ps-border)] px-4 py-8 text-center text-xs text-[var(--ps-text-muted)]">
            {localities.length === 0
              ? `No localities added for ${selectedHub?.name || 'this hub'} yet.`
              : 'No localities match your search or filter.'}
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleLocalityDragEnd}
          >
            <SortableContext
              items={filteredLocalities.map((r) => r.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-2">
                {filteredLocalities.map((row, idx) => {
                  const popular = isLocalityPopular(row);
                  return (
                    <SortablePreviewItem
                      key={row.id}
                      id={row.id}
                      disabled={!canReorderLocalities || busyKey === 'loc-reorder'}
                      dragLabel={`Drag ${row.display_name} to reorder`}
                    >
                      {({ dragHandleProps }) => (
                        <article
                          data-testid={`locality-card-${row.slug}`}
                          className={`flex flex-col gap-2.5 rounded-2xl border p-3 sm:flex-row sm:items-center sm:justify-between ${
                            row.is_active
                              ? 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                              : 'border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] opacity-70'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            {canReorderLocalities && (
                              <DragHandleButton
                                handleProps={dragHandleProps}
                                compact
                              />
                            )}
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
                              <MapPin className="h-4 w-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <h4 className="truncate text-sm font-bold text-[var(--ps-text)]">
                                  {row.display_name}
                                </h4>
                                {popular && (
                                  <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                                    <Star className="h-2.5 w-2.5 fill-current" />
                                    Popular
                                  </span>
                                )}
                                {row.status === 'pending' && (
                                  <span className="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                                    Pending
                                  </span>
                                )}
                                {!row.is_active && (
                                  <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                                    Hidden
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 truncate text-[11px] text-[var(--ps-text-muted)]">
                                <span className="font-mono">{row.slug}</span>
                                {row.lat != null && row.lng != null && (
                                  <>
                                    {' · '}
                                    <span className="font-mono">
                                      {row.lat.toFixed(4)}, {row.lng.toFixed(4)}
                                    </span>
                                  </>
                                )}
                                {' · '}#{row.sort_order}
                              </p>
                            </div>
                          </div>

                          {/* Controls: Popular + Active + Up/Down + Edit + Delete */}
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              aria-pressed={popular}
                              disabled={busyKey === `loc-popular:${row.id}`}
                              onClick={() => void handleToggleLocalityPopular(row)}
                              title="Toggle Popular on Homepage"
                              className={`inline-flex min-h-[44px] items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                                popular
                                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              <Star className={`h-3.5 w-3.5 ${popular ? 'fill-current' : ''}`} />
                              <span>Popular</span>
                            </button>

                            <div className="flex items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-2.5 pr-1">
                              <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                                Active
                              </span>
                              <ModeSwitch
                                checked={row.is_active}
                                disabled={busyKey === `loc-active:${row.id}`}
                                onChange={() => void handleToggleLocalityActive(row)}
                                label={`Toggle ${row.display_name} active`}
                              />
                            </div>

                            {canReorderLocalities && (
                              <MobileOrderButtons
                                canMoveUp={idx > 0 && busyKey !== 'loc-reorder'}
                                canMoveDown={idx < filteredLocalities.length - 1 && busyKey !== 'loc-reorder'}
                                onMoveUp={() => handleMoveLocality(idx, -1)}
                                onMoveDown={() => handleMoveLocality(idx, 1)}
                              />
                            )}

                            <button
                              type="button"
                              onClick={() => openEditLocality(row)}
                              aria-label={`Edit ${row.display_name}`}
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleDeleteLocality(row)}
                              disabled={busyKey === `loc-delete:${row.id}`}
                              aria-label={`Delete ${row.display_name}`}
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/35 text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer dark:text-rose-400"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </article>
                      )}
                    </SortablePreviewItem>
                  );
                })}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </section>

      {/* ================================================================= */}
      {/* MODAL 1: ADD / EDIT SERVICE HUB                                   */}
      {/* ================================================================= */}
      {hubDraft && (
        <FormModal
          isOpen={creatingHub || Boolean(editingHub)}
          title={editingHub ? `Edit Hub — ${editingHub.name}` : 'Add Service Hub'}
          subtitle="Configure hub coordinates, geofence radius, languages, and active vertical switches."
          hints={[
            'The Primary hub acts as the default fallback center for visitors outside known hub geofences.',
            'Module switches pause individual verticals cleanly in this hub without affecting other cities.',
          ]}
          isDirty={hubDirty}
          isValid={Object.keys(hubErrors).length === 0}
          validationSummary={hubSubmitAttempted ? Object.values(hubErrors) : []}
          onSubmitAttempt={() => setHubSubmitAttempted(true)}
          submitLabel={editingHub ? 'Save Hub' : 'Create Hub'}
          confirmSubmitTitle={editingHub ? `Save "${hubDraft.name.trim()}"?` : `Create "${hubDraft.name.trim()}"?`}
          confirmSubmitDescription="Updates service_hubs and refreshes public hub routing immediately."
          successToastMessage={
            editingHub
              ? `Service hub "${hubDraft.name.trim()}" updated.`
              : `Service hub "${hubDraft.name.trim()}" created.`
          }
          onSubmit={handleSubmitHub}
          onClose={closeHubModal}
          maxWidthClassName="max-w-2xl"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Hub Display Name *
              <input
                type="text"
                className={`${inputClass} mt-1`}
                value={hubDraft.name}
                onChange={(e) => {
                  const name = e.target.value;
                  setHubDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          name,
                          slug:
                            !editingHub && (!prev.slug || prev.slug === slugifyHyphen(prev.name))
                              ? slugifyHyphen(name)
                              : prev.slug,
                        }
                      : prev
                  );
                }}
                onBlur={() => setHubTouched((t) => ({ ...t, name: true }))}
                placeholder="e.g. Churachandpur"
              />
              {showHubErr('name') && hubErrors.name && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{hubErrors.name}</p>
              )}
            </label>

            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              URL Slug *
              <input
                type="text"
                className={`${inputClass} mt-1 font-mono`}
                value={hubDraft.slug}
                onChange={(e) =>
                  setHubDraft((prev) => (prev ? { ...prev, slug: e.target.value.toLowerCase() } : prev))
                }
                onBlur={() => setHubTouched((t) => ({ ...t, slug: true }))}
                placeholder="e.g. churachandpur"
              />
              {showHubErr('slug') && hubErrors.slug && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{hubErrors.slug}</p>
              )}
            </label>

            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              State / Region *
              <input
                type="text"
                className={`${inputClass} mt-1`}
                value={hubDraft.state}
                onChange={(e) =>
                  setHubDraft((prev) => (prev ? { ...prev, state: e.target.value } : prev))
                }
                onBlur={() => setHubTouched((t) => ({ ...t, state: true }))}
                placeholder="e.g. Manipur"
              />
              {showHubErr('state') && hubErrors.state && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{hubErrors.state}</p>
              )}
            </label>

            <div>
              <span className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                Operational Status
              </span>
              <CustomSelectModal
                label="Operational Status"
                hideLabel
                value={hubDraft.status}
                onChange={(v) =>
                  setHubDraft((prev) => (prev ? { ...prev, status: v as ServiceHubStatus } : prev))
                }
                options={HUB_STATUS_OPTIONS}
              />
            </div>

            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Service Radius (km)
              <input
                type="number"
                step="1"
                min="1"
                className={`${inputClass} mt-1`}
                value={hubDraft.service_radius_km}
                onChange={(e) =>
                  setHubDraft((prev) => (prev ? { ...prev, service_radius_km: e.target.value } : prev))
                }
                onBlur={() => setHubTouched((t) => ({ ...t, service_radius_km: true }))}
              />
              {showHubErr('service_radius_km') && hubErrors.service_radius_km && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {hubErrors.service_radius_km}
                </p>
              )}
            </label>

            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Supported Languages (comma-separated)
              <input
                type="text"
                className={`${inputClass} mt-1`}
                value={hubDraft.supported_languages}
                onChange={(e) =>
                  setHubDraft((prev) =>
                    prev ? { ...prev, supported_languages: e.target.value } : prev
                  )
                }
                placeholder="en, paite, manipuri"
              />
            </label>

            <div className="sm:col-span-2">
              <MapCoordinatePicker
                mode="point"
                label="Hub Center Coordinates & Default Zoom"
                helperText="Pan the map under the centered crosshair to anchor this hub."
                coordinates={hubDraft.coords}
                zoom={hubDraft.default_zoom}
                showZoomControl={true}
                onChangeCoordinates={(coords) =>
                  setHubDraft((prev) => (prev ? { ...prev, coords } : prev))
                }
                onChangeZoom={(zoom) =>
                  setHubDraft((prev) => (prev ? { ...prev, default_zoom: Math.round(zoom) } : prev))
                }
                submitAttempted={hubSubmitAttempted}
              />
            </div>

            {/* Primary Hub Toggle */}
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] px-3 py-1 sm:col-span-2">
              <div>
                <p className="text-xs font-semibold text-[var(--ps-text)]">Primary Fallback Hub</p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Default city shown to visitors outside other geofences.
                </p>
              </div>
              <ModeSwitch
                checked={hubDraft.is_default}
                onChange={(next) =>
                  setHubDraft((prev) => (prev ? { ...prev, is_default: next } : prev))
                }
                label="Set as primary fallback hub"
              />
            </div>

            {/* Vertical Module Switches */}
            <div className="space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 sm:col-span-2">
              <p className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                <Printer className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Hub Vertical Module Switches</span>
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(
                  [
                    ['print_orders_enabled', 'Print & Digital Orders'],
                    ['booking_venues_enabled', 'Venue & Turf Bookings'],
                    ['hotel_stays_enabled', 'Hotels & Homestays'],
                    ['shop_orders_enabled', 'Shop Catalogue Orders'],
                    ['food_orders_enabled', 'Restaurant / Food Orders'],
                    ['real_estate_enabled', 'Real Estate & Land'],
                  ] as const
                ).map(([key, label]) => (
                  <div
                    key={key}
                    className="flex items-center justify-between rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-0.5"
                  >
                    <span className="text-xs font-medium text-[var(--ps-text)]">{label}</span>
                    <ModeSwitch
                      checked={hubDraft[key]}
                      onChange={(next) =>
                        setHubDraft((prev) => (prev ? { ...prev, [key]: next } : prev))
                      }
                      label={`Toggle ${label}`}
                    />
                  </div>
                ))}
              </div>
              {!hubDraft.print_orders_enabled && (
                <label className="block text-xs font-semibold text-[var(--ps-text)]">
                  Print Orders Pause Notice (optional)
                  <input
                    type="text"
                    className={`${inputClass} mt-1`}
                    value={hubDraft.print_orders_pause_message}
                    onChange={(e) =>
                      setHubDraft((prev) =>
                        prev ? { ...prev, print_orders_pause_message: e.target.value } : prev
                      )
                    }
                    placeholder="e.g. Temporarily paused due to local power outage"
                  />
                </label>
              )}
            </div>
          </div>
        </FormModal>
      )}

      {/* ================================================================= */}
      {/* MODAL 2: ADD / EDIT LOCALITY                                      */}
      {/* ================================================================= */}
      {locDraft && (
        <FormModal
          isOpen={creatingLoc || Boolean(editingLoc)}
          title={
            editingLoc
              ? `Edit Locality — ${editingLoc.display_name}`
              : `Add Locality to ${selectedHub?.name || 'Hub'}`
          }
          subtitle="Updates hub_localities and syncs Popular Localities when enabled."
          isDirty={locDirty}
          isValid={Object.keys(locErrors).length === 0}
          validationSummary={locSubmitAttempted ? Object.values(locErrors) : []}
          onSubmitAttempt={() => setLocSubmitAttempted(true)}
          submitLabel={editingLoc ? 'Save Locality' : 'Create Locality'}
          successToastMessage={`Locality "${locDraft.display_name.trim()}" saved.`}
          onSubmit={handleSubmitLocality}
          onClose={closeLocModal}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Locality Name *
              <input
                type="text"
                className={`${inputClass} mt-1`}
                value={locDraft.display_name}
                onChange={(e) => {
                  const name = e.target.value;
                  setLocDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          display_name: name,
                          slug:
                            !editingLoc &&
                            (!prev.slug || prev.slug === slugifyUnderscore(prev.display_name))
                              ? slugifyUnderscore(name)
                              : prev.slug,
                        }
                      : prev
                  );
                }}
                onBlur={() => setLocTouched((t) => ({ ...t, display_name: true }))}
                placeholder="e.g. New Lamka"
              />
              {showLocErr('display_name') && locErrors.display_name && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {locErrors.display_name}
                </p>
              )}
            </label>

            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Slug *
              <input
                type="text"
                className={`${inputClass} mt-1 font-mono`}
                value={locDraft.slug}
                onChange={(e) =>
                  setLocDraft((prev) => (prev ? { ...prev, slug: e.target.value } : prev))
                }
                onBlur={() => setLocTouched((t) => ({ ...t, slug: true }))}
                placeholder="new_lamka"
              />
              {showLocErr('slug') && locErrors.slug && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{locErrors.slug}</p>
              )}
            </label>

            <div className="sm:col-span-2">
              <MapCoordinatePicker
                mode="point"
                label="Locality Center Coordinates"
                helperText="Pan the map or tap GPS to pin this neighborhood."
                coordinates={locDraft.coords}
                hubCenter={
                  selectedHub
                    ? { lat: Number(selectedHub.center_lat), lng: Number(selectedHub.center_lng) }
                    : null
                }
                hubLabel={selectedHub?.name}
                onChangeCoordinates={(coords) =>
                  setLocDraft((prev) => (prev ? { ...prev, coords } : prev))
                }
                submitAttempted={locSubmitAttempted}
              />
            </div>

            <div className="flex flex-col gap-1 text-xs font-semibold text-[var(--ps-text)] sm:col-span-2">
              Verification Status
              <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border)] p-1">
                {(['verified', 'pending'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={locDraft.status === s}
                    onClick={() => setLocDraft((prev) => (prev ? { ...prev, status: s } : prev))}
                    className={`min-h-[44px] rounded-lg text-xs font-bold capitalize transition cursor-pointer ${
                      locDraft.status === s
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] px-3 py-1">
              <div>
                <p className="text-xs font-semibold text-[var(--ps-text)]">Popular on Homepage</p>
                <p className="text-[10px] text-[var(--ps-text-muted)]">Shown in quick locality chips</p>
              </div>
              <ModeSwitch
                checked={locDraft.is_popular}
                onChange={(next) =>
                  setLocDraft((prev) => (prev ? { ...prev, is_popular: next } : prev))
                }
                label="Popular on homepage"
              />
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] px-3 py-1">
              <div>
                <p className="text-xs font-semibold text-[var(--ps-text)]">Active in Pickers</p>
                <p className="text-[10px] text-[var(--ps-text-muted)]">Visible in forms &amp; filters</p>
              </div>
              <ModeSwitch
                checked={locDraft.is_active}
                onChange={(next) =>
                  setLocDraft((prev) => (prev ? { ...prev, is_active: next } : prev))
                }
                label="Active in pickers"
              />
            </div>
          </div>
        </FormModal>
      )}

      {/* ================================================================= */}
      {/* MODAL 3: HUB MANAGERS (Zero-feature-loss drawer/modal)            */}
      {/* ================================================================= */}
      {managersModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Hub Managers"
          className="fixed inset-0 z-[95] flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs touch-none overscroll-none sm:items-center sm:p-4"
          onClick={closeManagersModal}
          onWheel={(e) => e.preventDefault()}
        >
          <div
            className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overscroll-contain sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-4 py-3">
              <div>
                <h3 className="text-sm font-bold text-[var(--ps-text)]">
                  Hub Managers ({managers.length})
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Assign branch managers and control rate-edit &amp; manual payment permissions.
                </p>
              </div>
              <button
                type="button"
                onClick={closeManagersModal}
                aria-label="Close Hub Managers"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
              {/* Assign New Manager */}
              <div className="space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                <p className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                  <UserCheck className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Assign Hub Manager</span>
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <CustomSelectModal
                    label="Select User"
                    hideLabel
                    value={assignProfileId}
                    onChange={setAssignProfileId}
                    options={profileOptions}
                    placeholder="Choose user…"
                  />
                  <CustomSelectModal
                    label="Select Hub"
                    hideLabel
                    value={assignHubId}
                    onChange={setAssignHubId}
                    options={hubSelectOptions}
                    placeholder="Choose hub…"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--ps-text)]">
                    <label className="inline-flex min-h-[36px] items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={assignCanConfirm}
                        onChange={(e) => setAssignCanConfirm(e.target.checked)}
                        className="h-4 w-4 accent-[var(--ps-accent)]"
                      />
                      <span>Confirm manual payments</span>
                    </label>
                    <label className="inline-flex min-h-[36px] items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={assignCanEditRates}
                        onChange={(e) => setAssignCanEditRates(e.target.checked)}
                        className="h-4 w-4 accent-[var(--ps-accent)]"
                      />
                      <span>Can edit hub rates</span>
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={!assignProfileId || !assignHubId || busyKey === 'assign-mgr'}
                    onClick={() => void handleAssignManager()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] disabled:opacity-45 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Assign</span>
                  </button>
                </div>
              </div>

              {/* Assigned Managers List */}
              {managers.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--ps-border)] py-6 text-center text-xs text-[var(--ps-text-muted)]">
                  No Hub Managers assigned yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {managers.map((m) => (
                    <div
                      key={m.id}
                      className="flex flex-col gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-[var(--ps-text)]">
                          {m.profile?.full_name || m.profile?.name || m.profile?.email || m.profile_id.slice(0, 8)}
                        </p>
                        <p className="truncate text-[11px] text-[var(--ps-text-muted)]">
                          {m.hub?.name || 'Hub'} · {m.profile?.email || m.profile?.phone || 'No contact'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyKey === `mgr:${m.id}:can_confirm_manual_payments`}
                          onClick={() =>
                            void handleToggleManagerPerm(
                              m,
                              'can_confirm_manual_payments',
                              m.can_confirm_manual_payments
                            )
                          }
                          className={`min-h-[36px] rounded-lg border px-2.5 text-[11px] font-semibold cursor-pointer ${
                            m.can_confirm_manual_payments
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-[var(--ps-border)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          Manual Pay: {m.can_confirm_manual_payments ? 'On' : 'Off'}
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `mgr:${m.id}:can_edit_rates`}
                          onClick={() =>
                            void handleToggleManagerPerm(m, 'can_edit_rates', m.can_edit_rates)
                          }
                          className={`min-h-[36px] rounded-lg border px-2.5 text-[11px] font-semibold cursor-pointer ${
                            m.can_edit_rates
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-[var(--ps-border)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          Edit Rates: {m.can_edit_rates ? 'On' : 'Off'}
                        </button>
                        <ModeSwitch
                          checked={m.is_active}
                          disabled={busyKey === `mgr:${m.id}:is_active`}
                          onChange={() => void handleToggleManagerPerm(m, 'is_active', m.is_active)}
                          label="Toggle manager active"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRemoveManager(m)}
                          disabled={busyKey === `mgr-del:${m.id}`}
                          aria-label="Remove manager"
                          className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-rose-600 hover:bg-rose-500/10 cursor-pointer dark:text-rose-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 4: CITY EXPANSION REQUESTS (Zero-feature-loss modal)        */}
      {/* ================================================================= */}
      {requestsModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="City Expansion Requests"
          className="fixed inset-0 z-[95] flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs touch-none overscroll-none sm:items-center sm:p-4"
          onClick={closeRequestsModal}
          onWheel={(e) => e.preventDefault()}
        >
          <div
            className="flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overscroll-contain sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-4 py-3">
              <div>
                <h3 className="text-sm font-bold text-[var(--ps-text)]">
                  City Expansion Requests ({expansionRequests.length})
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Incoming visitor requests for launching DD oodle in new cities.
                </p>
              </div>
              <button
                type="button"
                onClick={closeRequestsModal}
                aria-label="Close Expansion Requests"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto overscroll-contain p-4">
              {expansionRequests.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--ps-border)] py-8 text-center text-xs text-[var(--ps-text-muted)]">
                  No city expansion requests submitted yet.
                </p>
              ) : (
                expansionRequests.map((req) => (
                  <div
                    key={req.id}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-[var(--ps-text)]">
                        {req.requested_city}
                        {req.state ? `, ${req.state}` : ''}
                      </p>
                      <span className="text-[10px] text-[var(--ps-text-muted)]">
                        {new Date(req.created_at).toLocaleDateString()}
                      </span>
                    </div>
                    {req.contact_info && (
                      <p className="mt-1 text-[11px] font-medium text-[var(--ps-text-muted)]">
                        Contact: {req.contact_info}
                      </p>
                    )}
                    {req.note && (
                      <p className="mt-1 text-[11px] text-[var(--ps-text)]">{req.note}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {confirmDialog}
    </div>
  );
}

export default HubsAndLocalitiesSubTab;
