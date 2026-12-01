'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Compass,
  CornerDownRight,
  GitBranch,
  Globe,
  Layers,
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
  CustomSelect,
  type CustomSelectOption,
} from '@/components/ui/CustomSelect';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { CHURACHANDPUR_FALLBACK_CENTER } from '@/lib/maps/coordinates';
import {
  notifyAppConfigUpdated,
  useAppConfig,
} from '@/components/providers/AppConfigProvider';
import { ModeSwitch } from '@/components/workspaces/shared/PndModeControls';
import {
  DragHandleButton,
  MobileOrderButtons,
  SortablePreviewItem,
  useTouchSafeSensors,
} from '@/components/ui/SortablePreview';
import { useModalLock } from '@/hooks/useModalLock';
import {
  buildHubLocalityTree,
  type LocalityNode,
} from '@/lib/geography/localityTree';
import type {
  ServiceHubRecord,
  ServiceHubStatus,
} from '@/lib/config/types';
import type { LatLngPoint } from '@/lib/types';

/**
 * Sprint v30c — Unified 3-Tier Expandable Geography Tree (`Hub → L1 Area → L2 Sub-Locality`)
 *
 * Consolidates all Service Hub and 2-Level Nested Locality CRUD into ONE expandable tree
 * mirroring `CategoryBuilder`:
 * - Expandable Hub Cards -> Expandable L1 Area Cards -> Indented L2 Sub-Locality Rows
 * - Direct persistence to `public.hub_localities` (`parent_locality_id`, `depth`, `is_popular`, `is_active`, `sort_order`)
 * - Zero `popular_localities` or `app_localities` drift
 * - Supports optional `scopedHubIds` + `hubManagerMode` for `/workspace/hub`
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

interface LocalityRow {
  id: string;
  hub_id: string;
  parent_locality_id: string | null;
  depth: 1 | 2;
  slug: string;
  display_name: string;
  aliases: string[];
  lat: number | null;
  lng: number | null;
  status: 'verified' | 'pending' | 'merged';
  is_active: boolean;
  is_popular: boolean;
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
  hub_id: string;
  parent_locality_id: string; // '__none__' for L1 Area, or L1 UUID for L2 Sub-Locality
  display_name: string;
  slug: string;
  aliases_csv: string;
  coords: LatLngPoint;
  is_popular: boolean;
  is_active: boolean;
  status: 'verified' | 'pending';
}

type TreeFilterMode = 'all' | 'popular' | 'active' | 'inactive' | 'l1_only' | 'l2_only';

const HUB_STATUS_OPTIONS: CustomSelectOption[] = [
  { value: 'active', label: 'Active', description: 'Live for customer operations' },
  { value: 'coming_soon', label: 'Coming Soon', description: 'Visible with waitlist' },
  { value: 'paused', label: 'Paused', description: 'Temporarily paused' },
];

const TREE_FILTER_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Areas & Sub-Localities' },
  { value: 'popular', label: 'Popular Chips Only' },
  { value: 'active', label: 'Active Only' },
  { value: 'inactive', label: 'Hidden / Inactive' },
  { value: 'l1_only', label: 'L1 Main Areas Only' },
  { value: 'l2_only', label: 'L2 Sub-Localities Only' },
];

const inputClass =
  'h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)] focus:ring-2 focus:ring-[var(--ps-ring)]';

function slugifyHyphen(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function slugifyLocality(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/[_-]{2,}/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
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
    supported_languages: 'en, paite, lus',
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

export interface HubsAndLocalitiesSubTabProps {
  /** Optional list of Hub IDs to scope the tree (used by HubManagerWorkspace) */
  scopedHubIds?: string[];
  /** When true, hides superadmin-only Hub creation/deletion & manager modals */
  hubManagerMode?: boolean;
}

export function HubsAndLocalitiesSubTab({
  scopedHubIds,
  hubManagerMode = false,
}: HubsAndLocalitiesSubTabProps = {}) {
  const { refreshConfig } = useAppConfig();
  const sensors = useTouchSafeSensors();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [hubs, setHubs] = useState<ServiceHubRecord[]>([]);
  const [localities, setLocalities] = useState<LocalityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Unified top-bar search, filter, and expand/collapse state
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<TreeFilterMode>('all');
  const [expandedHubIds, setExpandedHubIds] = useState<Record<string, boolean>>(
    {}
  );
  const [expandedL1Ids, setExpandedL1Ids] = useState<Record<string, boolean>>(
    {}
  );

  // Superadmin ancillary modals (Hub Managers + Expansion Requests)
  const [managers, setManagers] = useState<HubManagerRow[]>([]);
  const [profiles, setProfiles] = useState<ProfileCandidate[]>([]);
  const [expansionRequests, setExpansionRequests] = useState<HubRequestRow[]>(
    []
  );
  const [managersModalOpen, setManagersModalOpen] = useState(false);
  const [requestsModalOpen, setRequestsModalOpen] = useState(false);
  const [assignProfileId, setAssignProfileId] = useState('');
  const [assignHubId, setAssignHubId] = useState('');
  const [assignCanConfirm, setAssignCanConfirm] = useState(false);
  const [assignCanEditRates, setAssignCanEditRates] = useState(false);

  // Hub modal state
  const [editingHub, setEditingHub] = useState<ServiceHubRecord | null>(null);
  const [creatingHub, setCreatingHub] = useState(false);
  const [hubDraft, setHubDraft] = useState<HubDraft | null>(null);
  const [initialHubDraft, setInitialHubDraft] = useState<HubDraft | null>(null);
  const [hubTouched, setHubTouched] = useState<Record<string, boolean>>({});
  const [hubSubmitAttempted, setHubSubmitAttempted] = useState(false);

  // Locality modal state (L1 Area or L2 Sub-Locality)
  const [editingLoc, setEditingLoc] = useState<LocalityNode | null>(null);
  const [creatingLoc, setCreatingLoc] = useState(false);
  const [locDraft, setLocDraft] = useState<LocalityDraft | null>(null);
  const [initialLocDraft, setInitialLocDraft] = useState<LocalityDraft | null>(
    null
  );
  const [locTouched, setLocTouched] = useState<Record<string, boolean>>({});
  const [locSubmitAttempted, setLocSubmitAttempted] = useState(false);

  const closeManagersModal = useCallback(() => setManagersModalOpen(false), []);
  const closeRequestsModal = useCallback(() => setRequestsModalOpen(false), []);
  useModalLock(managersModalOpen, closeManagersModal);
  useModalLock(requestsModalOpen, closeRequestsModal);

  const scopedHubSet = useMemo(() => {
    if (!Array.isArray(scopedHubIds) || scopedHubIds.length === 0) return null;
    return new Set(scopedHubIds);
  }, [scopedHubIds]);

  const loadAllData = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const queries = [
        supabase
          .from('service_hubs')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true }),
        supabase
          .from('hub_localities')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('display_name', { ascending: true }),
      ] as const;

      const [hubsRes, locsRes, mgrRes, reqRes, profRes] = await Promise.all([
        queries[0],
        queries[1],
        !hubManagerMode
          ? supabase
              .from('hub_managers')
              .select(
                '*, profile:profiles(id, full_name, name, email, phone, role), hub:service_hubs(id, name, slug)'
              )
              .order('created_at', { ascending: false })
          : Promise.resolve({ data: null, error: null }),
        !hubManagerMode
          ? supabase
              .from('hub_requests')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(100)
          : Promise.resolve({ data: null, error: null }),
        !hubManagerMode
          ? supabase
              .from('profiles')
              .select('id, full_name, email, phone')
              .limit(80)
          : Promise.resolve({ data: null, error: null }),
      ]);

      let fetchedHubs: ServiceHubRecord[] = [];
      if (hubsRes.error) {
        toast.error(`Could not load service hubs: ${hubsRes.error.message}`);
      } else {
        const rawHubs = (hubsRes.data || []) as ServiceHubRecord[];
        fetchedHubs = scopedHubSet
          ? rawHubs.filter((h) => scopedHubSet.has(h.id))
          : rawHubs;
        setHubs(fetchedHubs);
        setAssignHubId((prev) => prev || fetchedHubs[0]?.id || '');
        setExpandedHubIds((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          const next: Record<string, boolean> = {};
          for (const h of fetchedHubs) {
            next[h.id] = Boolean(h.is_default || fetchedHubs.length <= 3);
          }
          if (fetchedHubs[0]) next[fetchedHubs[0].id] = true;
          return next;
        });
      }

      if (locsRes.error) {
        toast.error(`Could not load localities: ${locsRes.error.message}`);
      } else {
        const rawLocs = (locsRes.data || []) as Array<Record<string, unknown>>;
        const parsedLocs: LocalityRow[] = rawLocs
          .map((r) => {
            const parentId = r.parent_locality_id
              ? String(r.parent_locality_id)
              : null;
            const lat =
              r.lat !== null && r.lat !== undefined && Number.isFinite(Number(r.lat))
                ? Number(r.lat)
                : r.latitude !== null &&
                    r.latitude !== undefined &&
                    Number.isFinite(Number(r.latitude))
                  ? Number(r.latitude)
                  : null;
            const lng =
              r.lng !== null && r.lng !== undefined && Number.isFinite(Number(r.lng))
                ? Number(r.lng)
                : r.longitude !== null &&
                    r.longitude !== undefined &&
                    Number.isFinite(Number(r.longitude))
                  ? Number(r.longitude)
                  : null;
            return {
              id: String(r.id),
              hub_id: String(r.hub_id || ''),
              parent_locality_id: parentId,
              depth: (parentId ? 2 : 1) as 1 | 2,
              slug: String(r.slug || ''),
              display_name: String(r.display_name || ''),
              aliases: Array.isArray(r.aliases)
                ? r.aliases.map((a) => String(a).trim()).filter(Boolean)
                : [],
              lat,
              lng,
              status: (r.status === 'pending' || r.status === 'merged'
                ? r.status
                : 'verified') as LocalityRow['status'],
              is_active: r.is_active !== false,
              is_popular: Boolean(r.is_popular ?? false),
              sort_order: Number(r.sort_order ?? 0),
              usage_count: Number(r.usage_count ?? 0),
            };
          })
          .filter(
            (r) =>
              r.status !== 'merged' &&
              (!scopedHubSet || scopedHubSet.has(r.hub_id))
          );

        setLocalities(parsedLocs);

        // Auto-expand L1 areas that have children on first load
        setExpandedL1Ids((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          const next: Record<string, boolean> = {};
          for (const loc of parsedLocs) {
            if (loc.parent_locality_id) {
              next[loc.parent_locality_id] = true;
            }
          }
          return next;
        });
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
      setLoading(false);
    }
  }, [hubManagerMode, scopedHubSet]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadAllData();
    });
  }, [loadAllData]);

  // Build canonical 3-tier tree: Hub -> L1 Areas -> L2 Sub-Localities
  const hubTreeGroups = useMemo(
    () =>
      buildHubLocalityTree(hubs, localities, {
        includeInactive: true,
      }),
    [hubs, localities]
  );

  const hubById = useMemo(
    () => new Map(hubs.map((h) => [h.id, h])),
    [hubs]
  );

  // Filter tree by searchQuery and filterMode
  const filteredTreeGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const matchesFilterMode = (node: LocalityNode): boolean => {
      if (filterMode === 'popular') return node.is_popular;
      if (filterMode === 'active') return node.is_active;
      if (filterMode === 'inactive') return !node.is_active;
      if (filterMode === 'l1_only') return node.depth === 1;
      if (filterMode === 'l2_only') return node.depth === 2;
      return true;
    };

    const matchesQuery = (node: LocalityNode): boolean => {
      if (!q) return true;
      return (
        node.display_name.toLowerCase().includes(q) ||
        node.slug.toLowerCase().includes(q) ||
        node.breadcrumb.toLowerCase().includes(q) ||
        node.aliases.some((a) => a.toLowerCase().includes(q))
      );
    };

    return hubTreeGroups
      .map((group) => {
        const hubMatchesQuery =
          !q ||
          group.hub.name.toLowerCase().includes(q) ||
          group.hub.slug.toLowerCase().includes(q) ||
          (group.hub.state || '').toLowerCase().includes(q);

        const visibleL1s: Array<{
          l1: LocalityNode;
          visibleChildren: LocalityNode[];
        }> = [];

        for (const l1 of group.l1Areas) {
          const l1SelfMatch =
            (hubMatchesQuery || matchesQuery(l1)) && matchesFilterMode(l1);

          const matchingL2s =
            filterMode === 'l1_only'
              ? []
              : l1.children.filter(
                  (l2) =>
                    (hubMatchesQuery ||
                      matchesQuery(l2) ||
                      (q && matchesQuery(l1))) &&
                    matchesFilterMode(l2)
                );

          if (l1SelfMatch || matchingL2s.length > 0) {
            visibleL1s.push({
              l1,
              visibleChildren: matchingL2s,
            });
          }
        }

        return {
          ...group,
          visibleL1s,
          keepHub:
            visibleL1s.length > 0 ||
            (hubMatchesQuery && filterMode === 'all'),
        };
      })
      .filter((g) => g.keepHub);
  }, [hubTreeGroups, searchQuery, filterMode]);

  const canReorder = !searchQuery.trim() && filterMode === 'all';

  const handleExpandAll = () => {
    const nextHubs: Record<string, boolean> = {};
    const nextL1s: Record<string, boolean> = {};
    for (const g of hubTreeGroups) {
      nextHubs[g.hub.id] = true;
      for (const l1 of g.l1Areas) {
        nextL1s[l1.id] = true;
      }
    }
    setExpandedHubIds(nextHubs);
    setExpandedL1Ids(nextL1s);
  };

  const handleCollapseAll = () => {
    setExpandedHubIds({});
    setExpandedL1Ids({});
  };

  // =========================================================================
  // HUB CRUD (Superadmin Only)
  // =========================================================================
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
  const showHubErr = (k: string) =>
    Boolean(hubTouched[k] || hubSubmitAttempted);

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
        pause_message:
          editingHub?.module_switches?.booking_venues?.pause_message || '',
      },
      hotel_stays: {
        enabled: hubDraft.hotel_stays_enabled,
        pause_message:
          editingHub?.module_switches?.hotel_stays?.pause_message || '',
      },
      shop_orders: {
        enabled: hubDraft.shop_orders_enabled,
        pause_message:
          editingHub?.module_switches?.shop_orders?.pause_message || '',
      },
      food_orders: {
        enabled: hubDraft.food_orders_enabled,
        pause_message:
          editingHub?.module_switches?.food_orders?.pause_message || '',
      },
      real_estate: {
        enabled: hubDraft.real_estate_enabled,
        pause_message:
          editingHub?.module_switches?.real_estate?.pause_message || '',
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
      ? supabase
          .from('service_hubs')
          .update(payload)
          .eq('id', editingHub.id)
          .select('id')
      : supabase.from('service_hubs').insert(payload).select('id');

    const { error } = await guardWrite(query, `Service hub "${name}"`);
    if (error) throw new Error(error.message);

    closeHubModal();
    await loadAllData();
    notifyAppConfigUpdated();
    await refreshConfig(true).catch(() => null);
  };

  const handleToggleHubStatus = async (hub: ServiceHubRecord) => {
    const next: ServiceHubStatus =
      hub.status === 'active' ? 'paused' : 'active';
    if (next === 'paused' && hub.is_default) {
      toast.warning(
        'The default hub cannot be paused. Set another hub as default first.'
      );
      return;
    }
    setBusyKey(`hub-status:${hub.id}`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('service_hubs')
          .update({ status: next })
          .eq('id', hub.id)
          .select('id'),
        `Hub "${hub.name}"`
      );
      if (error) throw error;
      setHubs((prev) =>
        prev.map((h) => (h.id === hub.id ? { ...h, status: next } : h))
      );
      toast.success(
        `${hub.name} is now ${next === 'active' ? 'active' : 'paused'}.`
      );
      notifyAppConfigUpdated();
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
      await loadAllData();
      notifyAppConfigUpdated();
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  // =========================================================================
  // 2-LEVEL LOCALITY CRUD (L1 Area & L2 Sub-Locality)
  // =========================================================================
  const openCreateAreaL1 = (hub: ServiceHubRecord) => {
    const d: LocalityDraft = {
      hub_id: hub.id,
      parent_locality_id: '__none__',
      display_name: '',
      slug: '',
      aliases_csv: '',
      coords: {
        lat: Number(hub.center_lat) || CHURACHANDPUR_FALLBACK_CENTER.lat,
        lng: Number(hub.center_lng) || CHURACHANDPUR_FALLBACK_CENTER.lng,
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
    setExpandedHubIds((prev) => ({ ...prev, [hub.id]: true }));
  };

  const openCreateSubLocalityL2 = (
    hub: ServiceHubRecord,
    parentL1: LocalityNode
  ) => {
    const d: LocalityDraft = {
      hub_id: hub.id,
      parent_locality_id: parentL1.id,
      display_name: '',
      slug: '',
      aliases_csv: '',
      coords: {
        lat:
          parentL1.lat ??
          Number(hub.center_lat || CHURACHANDPUR_FALLBACK_CENTER.lat),
        lng:
          parentL1.lng ??
          Number(hub.center_lng || CHURACHANDPUR_FALLBACK_CENTER.lng),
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
    setExpandedHubIds((prev) => ({ ...prev, [hub.id]: true }));
    setExpandedL1Ids((prev) => ({ ...prev, [parentL1.id]: true }));
  };

  const openEditLocality = (node: LocalityNode) => {
    const hub = hubById.get(node.hub_id);
    const d: LocalityDraft = {
      hub_id: node.hub_id,
      parent_locality_id: node.parent_locality_id || '__none__',
      display_name: node.display_name,
      slug: node.slug,
      aliases_csv: node.aliases.join(', '),
      coords: {
        lat:
          node.lat ??
          Number(hub?.center_lat ?? CHURACHANDPUR_FALLBACK_CENTER.lat),
        lng:
          node.lng ??
          Number(hub?.center_lng ?? CHURACHANDPUR_FALLBACK_CENTER.lng),
      },
      is_popular: node.is_popular,
      is_active: node.is_active,
      status: node.status === 'pending' ? 'pending' : 'verified',
    };
    setCreatingLoc(false);
    setEditingLoc(node);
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

  // Eligible L1 Parent options in the modal's active Hub
  const modalParentL1Options = useMemo<CustomSelectOption[]>(() => {
    const baseOption: CustomSelectOption = {
      value: '__none__',
      label: 'None — L1 Main Area (Top-Level under Hub)',
      description: 'Top-level Area or Sector that can contain L2 Sub-Localities',
    };
    if (!locDraft?.hub_id) return [baseOption];
    const group = hubTreeGroups.find((g) => g.hub.id === locDraft.hub_id);
    if (!group) return [baseOption];

    // If editing an L1 Area that already has L2 children, it cannot be demoted to L2
    if (editingLoc && editingLoc.children.length > 0) {
      return [baseOption];
    }

    const areaOptions = group.l1Areas
      .filter((l1) => l1.id !== editingLoc?.id)
      .map((l1) => ({
        value: l1.id,
        label: `${l1.display_name} (L2 Sub-Locality under ${l1.display_name})`,
        description: `${l1.children.length} existing sub-localities`,
      }));

    return [baseOption, ...areaOptions];
  }, [locDraft, hubTreeGroups, editingLoc]);

  const locErrors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!locDraft) return e;
    if (!locDraft.hub_id) e.hub_id = 'Service hub is required.';
    if (!locDraft.display_name.trim()) {
      e.display_name = 'Locality name is required.';
    }
    const slug = slugifyLocality(locDraft.slug || locDraft.display_name);
    if (!slug) {
      e.slug = 'Slug is required.';
    } else if (
      localities.some(
        (r) =>
          r.hub_id === locDraft.hub_id &&
          r.slug.toLowerCase() === slug.toLowerCase() &&
          r.id !== editingLoc?.id
      )
    ) {
      e.slug = 'This hub already has a locality with that slug.';
    }
    if (
      editingLoc &&
      editingLoc.children.length > 0 &&
      locDraft.parent_locality_id !== '__none__'
    ) {
      e.parent_locality_id =
        'An L1 Area that already has L2 Sub-Localities cannot be demoted to L2.';
    }
    return e;
  }, [locDraft, localities, editingLoc]);

  const locDirty =
    JSON.stringify(locDraft) !== JSON.stringify(initialLocDraft);
  const showLocErr = (k: string) =>
    Boolean(locTouched[k] || locSubmitAttempted);

  const handleSubmitLocality = async () => {
    if (!locDraft) return;
    const name = locDraft.display_name.trim();
    const slug = slugifyLocality(locDraft.slug || name);
    const parentId =
      locDraft.parent_locality_id &&
      locDraft.parent_locality_id !== '__none__'
        ? locDraft.parent_locality_id
        : null;
    const aliases = locDraft.aliases_csv
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);

    const siblingMaxSort = localities
      .filter(
        (r) =>
          r.hub_id === locDraft.hub_id &&
          (r.parent_locality_id || null) === parentId
      )
      .reduce((m, r) => Math.max(m, r.sort_order), 0);

    const nextSortOrder =
      editingLoc &&
      (editingLoc.parent_locality_id || null) === parentId &&
      editingLoc.hub_id === locDraft.hub_id
        ? editingLoc.sort_order
        : siblingMaxSort + 10;

    const payload: Record<string, unknown> = {
      hub_id: locDraft.hub_id,
      parent_locality_id: parentId,
      display_name: name,
      slug,
      aliases,
      lat: locDraft.coords.lat,
      lng: locDraft.coords.lng,
      latitude: locDraft.coords.lat,
      longitude: locDraft.coords.lng,
      status: locDraft.status,
      is_active: locDraft.is_active,
      is_popular: locDraft.is_popular,
      sort_order: nextSortOrder,
    };

    if (!editingLoc) {
      payload.source = 'admin';
    }

    const q = editingLoc
      ? supabase
          .from('hub_localities')
          .update(payload)
          .eq('id', editingLoc.id)
          .select('id')
      : supabase.from('hub_localities').insert(payload).select('id');

    const { error } = await guardWrite(q, `Locality "${name}"`);
    if (error) throw new Error(error.message);

    if (parentId) {
      setExpandedL1Ids((prev) => ({ ...prev, [parentId]: true }));
    }

    closeLocModal();
    await loadAllData();
    notifyAppConfigUpdated();
    await revalidateHomepageQuietly();
    await refreshConfig(true).catch(() => null);
  };

  const handleToggleLocalityActive = async (node: LocalityNode) => {
    const next = !node.is_active;
    setBusyKey(`loc-active:${node.id}`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('hub_localities')
          .update({ is_active: next })
          .eq('id', node.id)
          .select('id'),
        `Locality "${node.display_name}"`
      );
      if (error) throw error;

      setLocalities((prev) =>
        prev.map((r) => (r.id === node.id ? { ...r, is_active: next } : r))
      );
      toast.success(
        `${node.breadcrumb} is now ${next ? 'active' : 'hidden'}.`
      );
      notifyAppConfigUpdated();
      await revalidateHomepageQuietly();
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleLocalityPopular = async (node: LocalityNode) => {
    const nextPop = !node.is_popular;
    if (nextPop && !node.is_active) {
      toast.warning(
        'Activate this locality before marking it as Popular on the homepage.'
      );
      return;
    }
    setBusyKey(`loc-popular:${node.id}`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('hub_localities')
          .update({ is_popular: nextPop })
          .eq('id', node.id)
          .select('id'),
        `Popular locality "${node.display_name}"`
      );
      if (error) throw error;

      setLocalities((prev) =>
        prev.map((r) =>
          r.id === node.id ? { ...r, is_popular: nextPop } : r
        )
      );
      toast.success(
        nextPop
          ? `"${node.breadcrumb}" pinned to Popular Localities.`
          : `"${node.breadcrumb}" removed from Popular Localities.`
      );
      notifyAppConfigUpdated();
      await revalidateHomepageQuietly();
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteLocality = async (node: LocalityNode) => {
    const hasChildren = node.children.length > 0;
    const ok = await confirm({
      title: `Delete ${node.depth === 1 ? 'L1 Area' : 'L2 Sub-Locality'} "${node.display_name}"?`,
      description: hasChildren
        ? `"${node.display_name}" currently contains ${node.children.length} L2 Sub-Localit${
            node.children.length === 1 ? 'y' : 'ies'
          } (${node.children
            .slice(0, 4)
            .map((c) => c.display_name)
            .join(', ')}${
            node.children.length > 4 ? '…' : ''
          }). Deleting this parent Area will automatically promote its child sub-localities to L1 Areas (ON DELETE SET NULL).`
        : node.usage_count > 0
          ? `Referenced ${node.usage_count} time(s). Existing records keep their saved text, and their locality_id foreign key will be safely cleared.`
          : `Permanently removes "${node.breadcrumb}" from this service hub.`,
      confirmLabel: hasChildren
        ? 'Delete Area & Promote Children'
        : 'Delete Locality',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyKey(`loc-delete:${node.id}`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('hub_localities')
          .delete()
          .eq('id', node.id)
          .select('id'),
        `Locality "${node.display_name}"`
      );
      if (error) throw error;

      toast.success(`Deleted "${node.breadcrumb}".`);
      await loadAllData();
      notifyAppConfigUpdated();
      await revalidateHomepageQuietly();
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  // =========================================================================
  // SIBLING REORDERING (L1 Areas within Hub, L2 Sub-Localities within Parent L1)
  // =========================================================================
  const persistSiblingOrder = useCallback(
    async (reorderedNodes: LocalityNode[], scopeKey: string) => {
      const updates = reorderedNodes.map((n, idx) => ({
        id: n.id,
        display_name: n.display_name,
        sort_order: (idx + 1) * 10,
        prev_sort_order: n.sort_order,
      }));

      // Optimistically update local state
      const orderById = new Map(updates.map((u) => [u.id, u.sort_order]));
      setLocalities((prev) =>
        prev.map((r) =>
          orderById.has(r.id) ? { ...r, sort_order: orderById.get(r.id)! } : r
        )
      );

      setBusyKey(`reorder:${scopeKey}`);
      try {
        for (const item of updates) {
          if (item.prev_sort_order === item.sort_order) continue;
          const { error } = await guardWrite(
            supabase
              .from('hub_localities')
              .update({ sort_order: item.sort_order })
              .eq('id', item.id)
              .select('id'),
            `Reorder "${item.display_name}"`
          );
          if (error) throw error;
        }
        toast.success('Display order updated.');
        notifyAppConfigUpdated();
        await revalidateHomepageQuietly();
        await refreshConfig(true).catch(() => null);
      } catch (err) {
        toast.error(err);
        await loadAllData();
      } finally {
        setBusyKey(null);
      }
    },
    [loadAllData, refreshConfig]
  );

  const handleL1DragEnd = (hubId: string, l1Nodes: LocalityNode[]) => (
    event: DragEndEvent
  ) => {
    if (!canReorder) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = l1Nodes.findIndex((n) => n.id === String(active.id));
    const newIndex = l1Nodes.findIndex((n) => n.id === String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    const reordered = arrayMove(l1Nodes, oldIndex, newIndex);
    void persistSiblingOrder(reordered, `l1:${hubId}`);
  };

  const handleMoveL1 = (
    hubId: string,
    l1Nodes: LocalityNode[],
    index: number,
    delta: -1 | 1
  ) => {
    if (!canReorder) return;
    const target = index + delta;
    if (target < 0 || target >= l1Nodes.length) return;
    const reordered = arrayMove(l1Nodes, index, target);
    void persistSiblingOrder(reordered, `l1:${hubId}`);
  };

  const handleL2DragEnd = (parentL1Id: string, l2Nodes: LocalityNode[]) => (
    event: DragEndEvent
  ) => {
    if (!canReorder) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = l2Nodes.findIndex((n) => n.id === String(active.id));
    const newIndex = l2Nodes.findIndex((n) => n.id === String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    const reordered = arrayMove(l2Nodes, oldIndex, newIndex);
    void persistSiblingOrder(reordered, `l2:${parentL1Id}`);
  };

  const handleMoveL2 = (
    parentL1Id: string,
    l2Nodes: LocalityNode[],
    index: number,
    delta: -1 | 1
  ) => {
    if (!canReorder) return;
    const target = index + delta;
    if (target < 0 || target >= l2Nodes.length) return;
    const reordered = arrayMove(l2Nodes, index, target);
    void persistSiblingOrder(reordered, `l2:${parentL1Id}`);
  };

  // =========================================================================
  // HUB MANAGERS (Superadmin Modal)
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
      if (
        String(targetProfile?.role || 'visitor').toLowerCase() === 'visitor'
      ) {
        const { error: roleErr } = await supabase.rpc(
          'superadmin_set_user_role',
          {
            p_target_user_id: assignProfileId,
            p_new_role: 'hub_manager',
          }
        );
        if (roleErr) throw roleErr;
      }

      toast.success('Hub Manager assigned.');
      setAssignProfileId('');
      setAssignCanConfirm(false);
      setAssignCanEditRates(false);
      await loadAllData();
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
      description: `Remove ${
        mgr.profile?.full_name || mgr.profile?.email || 'this manager'
      } from ${mgr.hub?.name || 'their hub'}?`,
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
        description: `${h.state}${h.is_default ? ' · Primary' : ''}`,
      })),
    [hubs]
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

  const totalL1Count = useMemo(
    () => hubTreeGroups.reduce((acc, g) => acc + g.totalAreasCount, 0),
    [hubTreeGroups]
  );
  const totalL2Count = useMemo(
    () => hubTreeGroups.reduce((acc, g) => acc + g.totalSubLocalitiesCount, 0),
    [hubTreeGroups]
  );
  const totalPopularCount = useMemo(
    () => localities.filter((r) => r.is_popular).length,
    [localities]
  );

  return (
    <div className="space-y-4" data-testid="hubs-and-localities-subtab">
      {/* ================================================================= */}
      {/* TOP BAR: Unified 3-Tier Tree Search, Filter & Global Actions      */}
      {/* ================================================================= */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs space-y-3.5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Building2 className="h-4 w-4 text-[var(--ps-accent)]" />
              <h3 className="text-sm font-bold text-[var(--ps-text)]">
                {hubManagerMode
                  ? 'Hub Localities Hierarchy (L1 Areas & L2 Sub-Localities)'
                  : `Service Hubs & 2-Level Localities (${hubs.length} Hubs)`}
              </h3>
              <span className="rounded-md bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                {totalL1Count} L1 Areas
              </span>
              <span className="rounded-md bg-indigo-500/12 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                {totalL2Count} L2 Sub-Localities
              </span>
              <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                {totalPopularCount} Popular
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Expand any Service Hub to manage its <strong>L1 Main Areas</strong> and nested{' '}
              <strong>L2 Sub-Localities (Vengs)</strong>. Single source of truth in{' '}
              <code className="font-mono">public.hub_localities</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExpandAll}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <ChevronsUpDown className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Expand All</span>
            </button>
            <button
              type="button"
              onClick={handleCollapseAll}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <ChevronsDownUp className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
              <span>Collapse All</span>
            </button>

            {!hubManagerMode && (
              <>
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
              </>
            )}

            <button
              type="button"
              onClick={() => void loadAllData()}
              aria-label="Refresh geography tree"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
              />
            </button>

            {!hubManagerMode && (
              <button
                type="button"
                onClick={openCreateHub}
                data-testid="add-hub-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs transition hover:opacity-95 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>+ Add Hub</span>
              </button>
            )}
          </div>
        </div>

        {/* Search + Filter Row */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <label className="relative block sm:col-span-8">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search hubs, L1 areas (New Lamka), or L2 sub-localities (Dorcas Veng)…"
              className={`${inputClass} pl-9 pr-9`}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
          <div className="sm:col-span-4">
            <CustomSelect
              ariaLabel="Filter Geography Tree"
              value={filterMode}
              onChange={(v) => setFilterMode(v as TreeFilterMode)}
              options={TREE_FILTER_OPTIONS}
              placeholder="All Areas & Sub-Localities"
              testId="geography-tree-filter"
            />
          </div>
        </div>

        {!canReorder && (
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Clear search and filter (&ldquo;All Areas &amp; Sub-Localities&rdquo;) to drag-and-drop or move items Up/Down.
          </p>
        )}
      </section>

      {/* ================================================================= */}
      {/* EXPANDABLE 3-TIER TREE: HUB -> L1 AREA -> L2 SUB-LOCALITY         */}
      {/* ================================================================= */}
      {loading && hubs.length === 0 ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1].map((i) => (
            <div key={i} className="dd-shimmer h-40 rounded-2xl" />
          ))}
        </div>
      ) : filteredTreeGroups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-10 text-center text-xs text-[var(--ps-text-muted)]">
          {hubs.length === 0
            ? 'No service hubs configured yet.'
            : 'No hubs, areas, or sub-localities match your current search/filter.'}
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredTreeGroups.map((group) => {
            const hub = group.hub;
            const isHubActive = hub.status === 'active';
            const isHubExpanded =
              Boolean(searchQuery.trim()) ||
              filterMode !== 'all' ||
              Boolean(expandedHubIds[hub.id]);
            const l1ListForDnd = group.visibleL1s.map((item) => item.l1);

            return (
              <section
                key={hub.id}
                data-testid={`service-hub-card-${hub.slug}`}
                className={`rounded-2xl border transition overflow-hidden ${
                  isHubExpanded
                    ? 'border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xs'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)]/90'
                }`}
              >
                {/* TIER 1: EXPANDABLE HUB HEADER CARD */}
                <div className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedHubIds((prev) => ({
                          ...prev,
                          [hub.id]: !isHubExpanded,
                        }))
                      }
                      aria-expanded={isHubExpanded}
                      aria-label={`Toggle ${hub.name} tree`}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      {isHubExpanded ? (
                        <ChevronDown className="h-4 w-4 text-[var(--ps-accent)]" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-[var(--ps-text-muted)]" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedHubIds((prev) => ({
                              ...prev,
                              [hub.id]: !isHubExpanded,
                            }))
                          }
                          className="text-left text-sm font-bold text-[var(--ps-text)] hover:text-[var(--ps-accent)] cursor-pointer"
                        >
                          {hub.name}
                        </button>
                        {hub.is_default && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            Primary
                          </span>
                        )}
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
                        <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]">
                          <MapPin className="h-3 w-3 text-[var(--ps-accent)]" />
                          {group.totalAreasCount}{' '}
                          {group.totalAreasCount === 1 ? 'Area' : 'Areas'} ·{' '}
                          {group.totalSubLocalitiesCount}{' '}
                          {group.totalSubLocalitiesCount === 1
                            ? 'Sub-Locality'
                            : 'Sub-Localities'}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--ps-text-muted)]">
                        <span className="font-mono">{hub.slug}</span>
                        <span>·</span>
                        <span>{hub.state}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Globe className="h-3 w-3 text-[var(--ps-accent)]" />
                          {Number(hub.center_lat).toFixed(4)},{' '}
                          {Number(hub.center_lng).toFixed(4)}
                        </span>
                        <span>·</span>
                        <span>{hub.service_radius_km} km</span>
                      </div>
                    </div>
                  </div>

                  {/* Hub Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openCreateAreaL1(hub)}
                      data-testid={`add-area-btn-${hub.slug}`}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>+ Area (L1)</span>
                    </button>

                    {!hubManagerMode && (
                      <>
                        <div className="flex items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-2.5 pr-1">
                          <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                            Active
                          </span>
                          <ModeSwitch
                            checked={isHubActive}
                            disabled={
                              busyKey === `hub-status:${hub.id}` ||
                              (hub.is_default && isHubActive)
                            }
                            onChange={() => void handleToggleHubStatus(hub)}
                            label={`Toggle ${hub.name} active`}
                            testId={`hub-active-switch-${hub.slug}`}
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => openEditHub(hub)}
                          aria-label={`Edit ${hub.name}`}
                          data-testid={`edit-hub-btn-${hub.slug}`}
                          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleDeleteHub(hub)}
                          disabled={
                            hub.is_default ||
                            busyKey === `hub-delete:${hub.id}`
                          }
                          aria-label={`Delete ${hub.name}`}
                          title={
                            hub.is_default
                              ? 'Primary hub cannot be deleted'
                              : `Delete ${hub.name}`
                          }
                          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-500/35 text-rose-600 hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer dark:text-rose-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* TIER 2 & TIER 3: L1 AREAS & L2 SUB-LOCALITIES */}
                {isHubExpanded && (
                  <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/30 p-3.5 space-y-2.5">
                    {group.visibleL1s.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-6 text-center text-xs text-[var(--ps-text-muted)]">
                        No L1 Areas found in {hub.name}. Click{' '}
                        <strong>+ Area (L1)</strong> above to add one.
                      </div>
                    ) : (
                      <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={handleL1DragEnd(hub.id, l1ListForDnd)}
                      >
                        <SortableContext
                          items={l1ListForDnd.map((n) => n.id)}
                          strategy={verticalListSortingStrategy}
                        >
                          <div className="space-y-2.5">
                            {group.visibleL1s.map(
                              ({ l1, visibleChildren }, l1Idx) => {
                                const isL1Expanded =
                                  Boolean(searchQuery.trim()) ||
                                  filterMode !== 'all' ||
                                  Boolean(expandedL1Ids[l1.id]);

                                return (
                                  <SortablePreviewItem
                                    key={l1.id}
                                    id={l1.id}
                                    disabled={
                                      !canReorder ||
                                      busyKey === `reorder:l1:${hub.id}`
                                    }
                                    dragLabel={`Drag L1 Area ${l1.display_name} to reorder`}
                                  >
                                    {({ dragHandleProps }) => (
                                      <div
                                        data-testid={`l1-area-card-${l1.slug}`}
                                        className={`rounded-2xl border transition overflow-hidden ${
                                          l1.is_active
                                            ? 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                                            : 'border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)]/70 opacity-75'
                                        }`}
                                      >
                                        {/* TIER 2: L1 AREA ROW */}
                                        <div className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between">
                                          <div className="flex min-w-0 items-center gap-2">
                                            {canReorder && (
                                              <DragHandleButton
                                                handleProps={dragHandleProps}
                                                compact
                                              />
                                            )}

                                            <button
                                              type="button"
                                              onClick={() =>
                                                setExpandedL1Ids((prev) => ({
                                                  ...prev,
                                                  [l1.id]: !isL1Expanded,
                                                }))
                                              }
                                              aria-expanded={isL1Expanded}
                                              aria-label={`Toggle ${l1.display_name} sub-localities`}
                                              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                                            >
                                              {isL1Expanded ? (
                                                <ChevronDown className="h-4 w-4 text-[var(--ps-accent)]" />
                                              ) : (
                                                <ChevronRight className="h-4 w-4 text-[var(--ps-text-muted)]" />
                                              )}
                                            </button>

                                            <div className="min-w-0">
                                              <div className="flex flex-wrap items-center gap-1.5">
                                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                                  <Layers className="h-2.5 w-2.5" />
                                                  L1 Area
                                                </span>
                                                <h4 className="truncate text-sm font-bold text-[var(--ps-text)]">
                                                  {l1.display_name}
                                                </h4>
                                                <span className="rounded-full bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                                                  {l1.children.length}{' '}
                                                  {l1.children.length === 1
                                                    ? 'Sub-Locality'
                                                    : 'Sub-Localities'}
                                                </span>
                                                {l1.is_popular && (
                                                  <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                                                    <Star className="h-2.5 w-2.5 fill-current" />
                                                    Popular
                                                  </span>
                                                )}
                                                {!l1.is_active && (
                                                  <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                                                    Hidden
                                                  </span>
                                                )}
                                              </div>
                                              <p className="mt-0.5 truncate text-[11px] text-[var(--ps-text-muted)]">
                                                <span className="font-mono">
                                                  {l1.slug}
                                                </span>
                                                {l1.lat != null &&
                                                  l1.lng != null && (
                                                    <>
                                                      {' · '}
                                                      <span className="font-mono">
                                                        {l1.lat.toFixed(4)},{' '}
                                                        {l1.lng.toFixed(4)}
                                                      </span>
                                                    </>
                                                  )}
                                              </p>
                                            </div>
                                          </div>

                                          {/* L1 Area Controls */}
                                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                openCreateSubLocalityL2(hub, l1)
                                              }
                                              data-testid={`add-sublocality-btn-${l1.slug}`}
                                              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-2.5 text-xs font-bold text-indigo-700 hover:bg-indigo-500/15 dark:text-indigo-300 cursor-pointer"
                                            >
                                              <Plus className="h-3.5 w-3.5" />
                                              <span>+ Sub-Locality</span>
                                            </button>

                                            <button
                                              type="button"
                                              aria-pressed={l1.is_popular}
                                              disabled={
                                                busyKey ===
                                                `loc-popular:${l1.id}`
                                              }
                                              onClick={() =>
                                                void handleToggleLocalityPopular(
                                                  l1
                                                )
                                              }
                                              title="Toggle Popular Chip"
                                              className={`inline-flex min-h-[44px] items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                                                l1.is_popular
                                                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                              }`}
                                            >
                                              <Star
                                                className={`h-3.5 w-3.5 ${
                                                  l1.is_popular
                                                    ? 'fill-current'
                                                    : ''
                                                }`}
                                              />
                                              <span>Popular</span>
                                            </button>

                                            <div className="flex items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-2.5 pr-1">
                                              <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                                                Active
                                              </span>
                                              <ModeSwitch
                                                checked={l1.is_active}
                                                disabled={
                                                  busyKey ===
                                                  `loc-active:${l1.id}`
                                                }
                                                onChange={() =>
                                                  void handleToggleLocalityActive(
                                                    l1
                                                  )
                                                }
                                                label={`Toggle ${l1.display_name} active`}
                                              />
                                            </div>

                                            {canReorder && (
                                              <MobileOrderButtons
                                                canMoveUp={
                                                  l1Idx > 0 &&
                                                  busyKey !==
                                                    `reorder:l1:${hub.id}`
                                                }
                                                canMoveDown={
                                                  l1Idx <
                                                    l1ListForDnd.length - 1 &&
                                                  busyKey !==
                                                    `reorder:l1:${hub.id}`
                                                }
                                                onMoveUp={() =>
                                                  handleMoveL1(
                                                    hub.id,
                                                    l1ListForDnd,
                                                    l1Idx,
                                                    -1
                                                  )
                                                }
                                                onMoveDown={() =>
                                                  handleMoveL1(
                                                    hub.id,
                                                    l1ListForDnd,
                                                    l1Idx,
                                                    1
                                                  )
                                                }
                                              />
                                            )}

                                            <button
                                              type="button"
                                              onClick={() =>
                                                openEditLocality(l1)
                                              }
                                              aria-label={`Edit ${l1.display_name}`}
                                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                                            >
                                              <Pencil className="h-4 w-4" />
                                            </button>

                                            <button
                                              type="button"
                                              onClick={() =>
                                                void handleDeleteLocality(l1)
                                              }
                                              disabled={
                                                busyKey ===
                                                `loc-delete:${l1.id}`
                                              }
                                              aria-label={`Delete ${l1.display_name}`}
                                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/35 text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer dark:text-rose-400"
                                            >
                                              <Trash2 className="h-4 w-4" />
                                            </button>
                                          </div>
                                        </div>

                                        {/* TIER 3: INDENTED L2 SUB-LOCALITY ROWS */}
                                        {isL1Expanded &&
                                          visibleChildren.length > 0 && (
                                            <div className="border-t border-[var(--ps-border)]/70 bg-[var(--ps-surface)]/80 pl-4 pr-2.5 py-2 sm:pl-10 space-y-1.5">
                                              <DndContext
                                                sensors={sensors}
                                                collisionDetection={
                                                  closestCenter
                                                }
                                                onDragEnd={handleL2DragEnd(
                                                  l1.id,
                                                  visibleChildren
                                                )}
                                              >
                                                <SortableContext
                                                  items={visibleChildren.map(
                                                    (c) => c.id
                                                  )}
                                                  strategy={
                                                    verticalListSortingStrategy
                                                  }
                                                >
                                                  {visibleChildren.map(
                                                    (l2, l2Idx) => (
                                                      <SortablePreviewItem
                                                        key={l2.id}
                                                        id={l2.id}
                                                        disabled={
                                                          !canReorder ||
                                                          busyKey ===
                                                            `reorder:l2:${l1.id}`
                                                        }
                                                        dragLabel={`Drag L2 Sub-Locality ${l2.display_name} to reorder`}
                                                      >
                                                        {({
                                                          dragHandleProps:
                                                            l2DragProps,
                                                        }) => (
                                                          <div
                                                            data-testid={`l2-sublocality-row-${l2.slug}`}
                                                            className={`flex flex-col gap-2 rounded-xl border p-2.5 sm:flex-row sm:items-center sm:justify-between ${
                                                              l2.is_active
                                                                ? 'border-[var(--ps-border)]/80 bg-[var(--ps-bg)]'
                                                                : 'border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)]/60 opacity-70'
                                                            }`}
                                                          >
                                                            <div className="flex min-w-0 items-center gap-2">
                                                              {canReorder && (
                                                                <DragHandleButton
                                                                  handleProps={
                                                                    l2DragProps
                                                                  }
                                                                  compact
                                                                />
                                                              )}
                                                              <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                                                              <div className="min-w-0">
                                                                <div className="flex flex-wrap items-center gap-1.5">
                                                                  <span className="inline-flex items-center gap-0.5 rounded bg-indigo-500/12 px-1.5 py-0.5 text-[9px] font-bold text-indigo-700 dark:text-indigo-300">
                                                                    <GitBranch className="h-2.5 w-2.5" />
                                                                    L2
                                                                  </span>
                                                                  <span className="truncate text-xs font-bold text-[var(--ps-text)]">
                                                                    {
                                                                      l2.display_name
                                                                    }
                                                                  </span>
                                                                  {l2.is_popular && (
                                                                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-700 dark:text-amber-300">
                                                                      <Star className="h-2.5 w-2.5 fill-current" />
                                                                      Popular
                                                                    </span>
                                                                  )}
                                                                  {!l2.is_active && (
                                                                    <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--ps-text-muted)]">
                                                                      Hidden
                                                                    </span>
                                                                  )}
                                                                </div>
                                                                <p className="mt-0.5 truncate text-[10px] text-[var(--ps-text-muted)]">
                                                                  <span>
                                                                    {
                                                                      l2.breadcrumb
                                                                    }
                                                                  </span>
                                                                  {' · '}
                                                                  <span className="font-mono">
                                                                    {l2.slug}
                                                                  </span>
                                                                  {l2.lat !=
                                                                    null &&
                                                                    l2.lng !=
                                                                      null && (
                                                                      <>
                                                                        {' · '}
                                                                        <span className="font-mono">
                                                                          {l2.lat.toFixed(
                                                                            4
                                                                          )}
                                                                          ,{' '}
                                                                          {l2.lng.toFixed(
                                                                            4
                                                                          )}
                                                                        </span>
                                                                      </>
                                                                    )}
                                                                </p>
                                                              </div>
                                                            </div>

                                                            {/* L2 Sub-Locality Controls (No + Sub button: strict 2-level cap) */}
                                                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                                                              <button
                                                                type="button"
                                                                aria-pressed={
                                                                  l2.is_popular
                                                                }
                                                                disabled={
                                                                  busyKey ===
                                                                  `loc-popular:${l2.id}`
                                                                }
                                                                onClick={() =>
                                                                  void handleToggleLocalityPopular(
                                                                    l2
                                                                  )
                                                                }
                                                                title="Toggle Popular Chip"
                                                                className={`inline-flex min-h-[44px] items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                                                                  l2.is_popular
                                                                    ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                                                }`}
                                                              >
                                                                <Star
                                                                  className={`h-3.5 w-3.5 ${
                                                                    l2.is_popular
                                                                      ? 'fill-current'
                                                                      : ''
                                                                  }`}
                                                                />
                                                                <span>
                                                                  Popular
                                                                </span>
                                                              </button>

                                                              <div className="flex items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-2.5 pr-1">
                                                                <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                                                                  Active
                                                                </span>
                                                                <ModeSwitch
                                                                  checked={
                                                                    l2.is_active
                                                                  }
                                                                  disabled={
                                                                    busyKey ===
                                                                    `loc-active:${l2.id}`
                                                                  }
                                                                  onChange={() =>
                                                                    void handleToggleLocalityActive(
                                                                      l2
                                                                    )
                                                                  }
                                                                  label={`Toggle ${l2.display_name} active`}
                                                                />
                                                              </div>

                                                              {canReorder && (
                                                                <MobileOrderButtons
                                                                  canMoveUp={
                                                                    l2Idx > 0 &&
                                                                    busyKey !==
                                                                      `reorder:l2:${l1.id}`
                                                                  }
                                                                  canMoveDown={
                                                                    l2Idx <
                                                                      visibleChildren.length -
                                                                        1 &&
                                                                    busyKey !==
                                                                      `reorder:l2:${l1.id}`
                                                                  }
                                                                  onMoveUp={() =>
                                                                    handleMoveL2(
                                                                      l1.id,
                                                                      visibleChildren,
                                                                      l2Idx,
                                                                      -1
                                                                    )
                                                                  }
                                                                  onMoveDown={() =>
                                                                    handleMoveL2(
                                                                      l1.id,
                                                                      visibleChildren,
                                                                      l2Idx,
                                                                      1
                                                                    )
                                                                  }
                                                                />
                                                              )}

                                                              <button
                                                                type="button"
                                                                onClick={() =>
                                                                  openEditLocality(
                                                                    l2
                                                                  )
                                                                }
                                                                aria-label={`Edit ${l2.display_name}`}
                                                                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                                                              >
                                                                <Pencil className="h-4 w-4" />
                                                              </button>

                                                              <button
                                                                type="button"
                                                                onClick={() =>
                                                                  void handleDeleteLocality(
                                                                    l2
                                                                  )
                                                                }
                                                                disabled={
                                                                  busyKey ===
                                                                  `loc-delete:${l2.id}`
                                                                }
                                                                aria-label={`Delete ${l2.display_name}`}
                                                                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/35 text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer dark:text-rose-400"
                                                              >
                                                                <Trash2 className="h-4 w-4" />
                                                              </button>
                                                            </div>
                                                          </div>
                                                        )}
                                                      </SortablePreviewItem>
                                                    )
                                                  )}
                                                </SortableContext>
                                              </DndContext>
                                            </div>
                                          )}
                                      </div>
                                    )}
                                  </SortablePreviewItem>
                                );
                              }
                            )}
                          </div>
                        </SortableContext>
                      </DndContext>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 1: ADD / EDIT SERVICE HUB                                   */}
      {/* ================================================================= */}
      {hubDraft && !hubManagerMode && (
        <FormModal
          isOpen={creatingHub || Boolean(editingHub)}
          title={
            editingHub ? `Edit Hub — ${editingHub.name}` : 'Add Service Hub'
          }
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
          confirmSubmitTitle={
            editingHub
              ? `Save "${hubDraft.name.trim()}"?`
              : `Create "${hubDraft.name.trim()}"?`
          }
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
                            !editingHub &&
                            (!prev.slug ||
                              prev.slug === slugifyHyphen(prev.name))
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
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {hubErrors.name}
                </p>
              )}
            </label>

            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              URL Slug *
              <input
                type="text"
                className={`${inputClass} mt-1 font-mono`}
                value={hubDraft.slug}
                onChange={(e) =>
                  setHubDraft((prev) =>
                    prev ? { ...prev, slug: e.target.value.toLowerCase() } : prev
                  )
                }
                onBlur={() => setHubTouched((t) => ({ ...t, slug: true }))}
                placeholder="e.g. churachandpur"
              />
              {showHubErr('slug') && hubErrors.slug && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {hubErrors.slug}
                </p>
              )}
            </label>

            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              State / Region *
              <input
                type="text"
                className={`${inputClass} mt-1`}
                value={hubDraft.state}
                onChange={(e) =>
                  setHubDraft((prev) =>
                    prev ? { ...prev, state: e.target.value } : prev
                  )
                }
                onBlur={() => setHubTouched((t) => ({ ...t, state: true }))}
                placeholder="e.g. Manipur"
              />
              {showHubErr('state') && hubErrors.state && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {hubErrors.state}
                </p>
              )}
            </label>

            <div>
              <CustomSelect
                label="Operational Status"
                ariaLabel="Operational Status"
                value={hubDraft.status}
                onChange={(v) =>
                  setHubDraft((prev) =>
                    prev ? { ...prev, status: v as ServiceHubStatus } : prev
                  )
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
                  setHubDraft((prev) =>
                    prev ? { ...prev, service_radius_km: e.target.value } : prev
                  )
                }
                onBlur={() =>
                  setHubTouched((t) => ({ ...t, service_radius_km: true }))
                }
              />
              {showHubErr('service_radius_km') &&
                hubErrors.service_radius_km && (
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
                    prev
                      ? { ...prev, supported_languages: e.target.value }
                      : prev
                  )
                }
                placeholder="en, paite, lus"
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
                  setHubDraft((prev) =>
                    prev ? { ...prev, default_zoom: Math.round(zoom) } : prev
                  )
                }
                submitAttempted={hubSubmitAttempted}
              />
            </div>

            {/* Primary Hub Toggle */}
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] px-3 py-1 sm:col-span-2">
              <div>
                <p className="text-xs font-semibold text-[var(--ps-text)]">
                  Primary Fallback Hub
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Default city shown to visitors outside other geofences.
                </p>
              </div>
              <ModeSwitch
                checked={hubDraft.is_default}
                onChange={(next) =>
                  setHubDraft((prev) =>
                    prev ? { ...prev, is_default: next } : prev
                  )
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
                    <span className="text-xs font-medium text-[var(--ps-text)]">
                      {label}
                    </span>
                    <ModeSwitch
                      checked={hubDraft[key]}
                      onChange={(next) =>
                        setHubDraft((prev) =>
                          prev ? { ...prev, [key]: next } : prev
                        )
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
                        prev
                          ? {
                              ...prev,
                              print_orders_pause_message: e.target.value,
                            }
                          : prev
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
      {/* MODAL 2: ADD / EDIT L1 AREA OR L2 SUB-LOCALITY                    */}
      {/* ================================================================= */}
      {locDraft && (
        <FormModal
          isOpen={creatingLoc || Boolean(editingLoc)}
          title={
            editingLoc
              ? `Edit ${
                  locDraft.parent_locality_id !== '__none__'
                    ? 'L2 Sub-Locality'
                    : 'L1 Area'
                } — ${editingLoc.display_name}`
              : locDraft.parent_locality_id !== '__none__'
                ? 'Add L2 Sub-Locality (Veng)'
                : 'Add L1 Main Area'
          }
          subtitle="Persists directly to public.hub_localities with strict 2-level hierarchy validation."
          hints={[
            'L1 Areas are top-level neighborhoods or sectors (e.g. New Lamka, Rengkai, Tuibong).',
            'L2 Sub-Localities are specific vengs or colonies nested under an L1 Area (e.g. Dorcas Veng under New Lamka).',
            'You can promote an L2 Sub-Locality to an L1 Area or move it to another L1 Area in the same Hub at any time.',
          ]}
          isDirty={locDirty}
          isValid={Object.keys(locErrors).length === 0}
          validationSummary={locSubmitAttempted ? Object.values(locErrors) : []}
          onSubmitAttempt={() => setLocSubmitAttempted(true)}
          submitLabel={editingLoc ? 'Save Locality' : 'Create Locality'}
          successToastMessage={`Locality "${locDraft.display_name.trim()}" saved.`}
          onSubmit={handleSubmitLocality}
          onClose={closeLocModal}
          maxWidthClassName="max-w-xl"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <CustomSelect
                label="Parent Area (L1)"
                ariaLabel="Parent Area (L1)"
                value={locDraft.parent_locality_id || '__none__'}
                onChange={(val) =>
                  setLocDraft((prev) =>
                    prev ? { ...prev, parent_locality_id: val } : prev
                  )
                }
                options={modalParentL1Options}
                disabled={Boolean(
                  editingLoc && editingLoc.children.length > 0
                )}
                testId="locality-modal-parent-select"
              />
              {editingLoc && editingLoc.children.length > 0 && (
                <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                  This L1 Area has {editingLoc.children.length} child
                  sub-localities and cannot be nested under another L1 Area.
                </p>
              )}
              {showLocErr('parent_locality_id') &&
                locErrors.parent_locality_id && (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    {locErrors.parent_locality_id}
                  </p>
                )}
            </div>

            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              {locDraft.parent_locality_id !== '__none__'
                ? 'Sub-Locality / Veng Name *'
                : 'Main Area Name *'}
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
                            (!prev.slug ||
                              prev.slug === slugifyLocality(prev.display_name))
                              ? slugifyLocality(name)
                              : prev.slug,
                        }
                      : prev
                  );
                }}
                onBlur={() =>
                  setLocTouched((t) => ({ ...t, display_name: true }))
                }
                placeholder={
                  locDraft.parent_locality_id !== '__none__'
                    ? 'e.g. Dorcas Veng'
                    : 'e.g. New Lamka'
                }
              />
              {showLocErr('display_name') && locErrors.display_name && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {locErrors.display_name}
                </p>
              )}
            </label>

            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Canonical Slug *
              <input
                type="text"
                className={`${inputClass} mt-1 font-mono`}
                value={locDraft.slug}
                onChange={(e) =>
                  setLocDraft((prev) =>
                    prev ? { ...prev, slug: e.target.value } : prev
                  )
                }
                onBlur={() => setLocTouched((t) => ({ ...t, slug: true }))}
                placeholder="e.g. dorcas-veng"
              />
              {showLocErr('slug') && locErrors.slug && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {locErrors.slug}
                </p>
              )}
            </label>

            <label className="block text-xs font-semibold text-[var(--ps-text)] sm:col-span-2">
              Alternate Spellings / Aliases (comma-separated, optional)
              <input
                type="text"
                className={`${inputClass} mt-1`}
                value={locDraft.aliases_csv}
                onChange={(e) =>
                  setLocDraft((prev) =>
                    prev ? { ...prev, aliases_csv: e.target.value } : prev
                  )
                }
                placeholder="e.g. Dorcas Road, Upper Dorcas Veng"
              />
            </label>

            <div className="sm:col-span-2">
              <MapCoordinatePicker
                mode="point"
                label="Locality Center Coordinates"
                helperText="Pan the map or tap GPS to pin this area or veng."
                coordinates={locDraft.coords}
                hubCenter={(() => {
                  const hub = hubById.get(locDraft.hub_id);
                  return hub
                    ? {
                        lat: Number(hub.center_lat),
                        lng: Number(hub.center_lng),
                      }
                    : null;
                })()}
                hubLabel={hubById.get(locDraft.hub_id)?.name}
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
                    onClick={() =>
                      setLocDraft((prev) =>
                        prev ? { ...prev, status: s } : prev
                      )
                    }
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
                <p className="text-xs font-semibold text-[var(--ps-text)]">
                  Popular on Homepage
                </p>
                <p className="text-[10px] text-[var(--ps-text-muted)]">
                  Shown in quick locality chips
                </p>
              </div>
              <ModeSwitch
                checked={locDraft.is_popular}
                onChange={(next) =>
                  setLocDraft((prev) =>
                    prev ? { ...prev, is_popular: next } : prev
                  )
                }
                label="Popular on homepage"
              />
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] px-3 py-1">
              <div>
                <p className="text-xs font-semibold text-[var(--ps-text)]">
                  Active in Pickers
                </p>
                <p className="text-[10px] text-[var(--ps-text-muted)]">
                  Visible in forms &amp; filters
                </p>
              </div>
              <ModeSwitch
                checked={locDraft.is_active}
                onChange={(next) =>
                  setLocDraft((prev) =>
                    prev ? { ...prev, is_active: next } : prev
                  )
                }
                label="Active in pickers"
              />
            </div>
          </div>
        </FormModal>
      )}

      {/* ================================================================= */}
      {/* MODAL 3: HUB MANAGERS (Superadmin Only)                           */}
      {/* ================================================================= */}
      {managersModalOpen && !hubManagerMode && (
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
                  Assign branch managers and control rate-edit &amp; manual
                  payment permissions.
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
              <div className="space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                <p className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                  <UserCheck className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Assign Hub Manager</span>
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <CustomSelect
                    ariaLabel="Select User"
                    value={assignProfileId}
                    onChange={setAssignProfileId}
                    options={profileOptions}
                    placeholder="Choose user…"
                  />
                  <CustomSelect
                    ariaLabel="Select Hub"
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
                        onChange={(e) =>
                          setAssignCanEditRates(e.target.checked)
                        }
                        className="h-4 w-4 accent-[var(--ps-accent)]"
                      />
                      <span>Can edit hub rates</span>
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={
                      !assignProfileId ||
                      !assignHubId ||
                      busyKey === 'assign-mgr'
                    }
                    onClick={() => void handleAssignManager()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] disabled:opacity-45 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Assign</span>
                  </button>
                </div>
              </div>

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
                          {m.profile?.full_name ||
                            m.profile?.name ||
                            m.profile?.email ||
                            m.profile_id.slice(0, 8)}
                        </p>
                        <p className="truncate text-[11px] text-[var(--ps-text-muted)]">
                          {m.hub?.name || 'Hub'} ·{' '}
                          {m.profile?.email || m.profile?.phone || 'No contact'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={
                            busyKey ===
                            `mgr:${m.id}:can_confirm_manual_payments`
                          }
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
                          Manual Pay:{' '}
                          {m.can_confirm_manual_payments ? 'On' : 'Off'}
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `mgr:${m.id}:can_edit_rates`}
                          onClick={() =>
                            void handleToggleManagerPerm(
                              m,
                              'can_edit_rates',
                              m.can_edit_rates
                            )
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
                          onChange={() =>
                            void handleToggleManagerPerm(
                              m,
                              'is_active',
                              m.is_active
                            )
                          }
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
      {/* MODAL 4: CITY EXPANSION REQUESTS (Superadmin Only)                */}
      {/* ================================================================= */}
      {requestsModalOpen && !hubManagerMode && (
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
                  Incoming visitor requests for launching DD oodle in new
                  cities.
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
                      <p className="mt-1 text-[11px] text-[var(--ps-text)]">
                        {req.note}
                      </p>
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
