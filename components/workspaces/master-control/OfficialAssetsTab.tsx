'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Globe,
  Headphones,
  Landmark,
  Loader2,
  MapPin,
  Plus,
  Printer,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { OfficialPrintSwiftManager } from '@/components/workspaces/print/OfficialPrintSwiftManager';
import { FormModal } from '@/components/ui/FormModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { DaywiseHoursEditor } from '@/components/shared/DaywiseHoursEditor';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { PhoneInput } from '@/components/ui/PhoneInput';
import {
  normalizeDaywiseHours,
  summarizeDaywiseHours,
  type FullDaywiseHours,
} from '@/lib/hours/daywise';
import { useAuth } from '@/lib/store';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import type {
  PrintCapabilities,
  PrintRateCard,
} from '@/lib/print-orders/types';
import type { LatLngPoint } from '@/lib/types';

const DEFAULT_PRINT_CAPABILITIES: PrintCapabilities = {
  bw_a4: true,
  color_a4: true,
  duplex: true,
  a3_large: true,
  spiral_binding: true,
  lamination: true,
  custom_digital_jobs: true,
  sealed_envelope: true,
};

const DEFAULT_PRINT_RATE_CARD: PrintRateCard = {
  bw_a4_single_inr: 2,
  bw_a4_duplex_inr: 3,
  color_a4_single_inr: 8,
  color_a4_duplex_inr: 14,
  a3_bw_inr: 5,
  a3_color_inr: 18,
  spiral_binding_inr: 35,
  lamination_per_sheet_inr: 25,
  sealed_envelope_inr: 10,
  min_order_inr: 10,
};

export type OfficialAssetType =
  | 'head_office'
  | 'official_print_hub'
  | 'official_real_estate'
  | 'official_service_desk';

export interface OfficialAssetsTabProps {
  onNotify?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

interface OfficialAssetRecord {
  id: string;
  title: string;
  hub_id: string;
  official_asset_type: OfficialAssetType;
  attached_hub_ids: string[];
  locality: string;
  locality_id: string | null;
  address: string;
  phone: string;
  whatsapp: string;
  opening_hours: string;
  daywise_hours: FullDaywiseHours;
  lat: number;
  lng: number;
  boundary_geojson: LatLngPoint[] | null;
  short_description: string;
  status: string;
  listing_vertical: string;
  updated_at: string;
}

interface HubListingLite {
  id: string;
  title: string;
  hub_id: string;
  locality: string | null;
  listing_vertical: string | null;
}

interface AssetEditorDraft {
  id: string | null;
  assetType: Exclude<OfficialAssetType, 'official_print_hub'>;
  hubId: string;
  attachedHubIds: string[];
  title: string;
  locality: string;
  localityId: string | null;
  address: string;
  phone: string;
  whatsapp: string;
  openingHours: string;
  daywiseHours: FullDaywiseHours;
  lat: number;
  lng: number;
  polygonPoints: LatLngPoint[];
  shortDescription: string;
}

const ASSET_TYPE_META: Record<
  OfficialAssetType,
  {
    id: OfficialAssetType;
    label: string;
    shortLabel: string;
    description: string;
    icon: React.ComponentType<{ className?: string }>;
    listingCategory: string;
    listingVertical: string;
    defaultPrefix: string;
  }
> = {
  head_office: {
    id: 'head_office',
    label: 'Head Office / Branch',
    shortLabel: 'Head Office',
    description:
      'First-party DD oodle regional offices & partner desks attachable across multiple hubs.',
    icon: Building2,
    listingCategory: 'service',
    listingVertical: 'general',
    defaultPrefix: 'DD oodle Head Office',
  },
  official_print_hub: {
    id: 'official_print_hub',
    label: 'Official Print Hub',
    shortLabel: 'Print Hub',
    description:
      'Single source of truth for DD oodle Express Print counters, rate cards, and live/preview toggles.',
    icon: Printer,
    listingCategory: 'service',
    listingVertical: 'print_digital',
    defaultPrefix: 'DD oodle Express Print Hub',
  },
  official_real_estate: {
    id: 'official_real_estate',
    label: 'Official Real Estate',
    shortLabel: 'Real Estate',
    description:
      'First-party verified DD oodle plots, campuses, and landmark developments with boundary polygons.',
    icon: Landmark,
    listingCategory: 'real_estate',
    listingVertical: 'real_estate',
    defaultPrefix: 'DD oodle Verified Property',
  },
  official_service_desk: {
    id: 'official_service_desk',
    label: 'Official Service Desk',
    shortLabel: 'Service Desk',
    description:
      'Pick N Drop dispatch counters, customer support desks, and multi-hub logistics hubs.',
    icon: Headphones,
    listingCategory: 'service',
    listingVertical: 'general',
    defaultPrefix: 'DD oodle Service Desk',
  },
};

const ASSET_TYPE_ORDER: OfficialAssetType[] = [
  'official_print_hub',
  'head_office',
  'official_real_estate',
  'official_service_desk',
];

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function parsePolygonPoints(raw: unknown): LatLngPoint[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    const out: LatLngPoint[] = [];
    for (const item of raw) {
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const lat = Number(obj.lat);
        const lng = Number(obj.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          out.push({ lat, lng });
        }
      }
    }
    return out;
  }
  const geo = asRecord(raw);
  if (geo.type === 'Polygon' && Array.isArray(geo.coordinates)) {
    const ring = geo.coordinates[0];
    if (Array.isArray(ring)) {
      const out: LatLngPoint[] = [];
      for (const pair of ring) {
        if (Array.isArray(pair) && pair.length >= 2) {
          const lng = Number(pair[0]);
          const lat = Number(pair[1]);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            out.push({ lat, lng });
          }
        }
      }
      // Remove duplicate closing vertex if present
      if (
        out.length > 3 &&
        Math.abs(out[0].lat - out[out.length - 1].lat) < 1e-7 &&
        Math.abs(out[0].lng - out[out.length - 1].lng) < 1e-7
      ) {
        out.pop();
      }
      return out;
    }
  }
  return [];
}

function toGeoJsonPolygon(points: LatLngPoint[]): Record<string, unknown> | null {
  if (!points || points.length < 3) return null;
  const ring = points.map((p) => [p.lng, p.lat]);
  ring.push([points[0].lng, points[0].lat]);
  return {
    type: 'Polygon',
    coordinates: [ring],
  };
}

function resolveOfficialType(row: Record<string, unknown>): OfficialAssetType | null {
  const direct = String(row.official_asset_type || '').trim();
  const meta = asRecord(row.metadata);
  const fromMeta = String(meta.official_asset_type || '').trim();
  const candidate = direct || fromMeta;
  if (
    candidate === 'head_office' ||
    candidate === 'official_print_hub' ||
    candidate === 'official_real_estate' ||
    candidate === 'official_service_desk'
  ) {
    return candidate;
  }
  return null;
}

function resolveAttachedHubIds(row: Record<string, unknown>): string[] {
  const direct = row.attached_hub_ids;
  if (Array.isArray(direct) && direct.length > 0) {
    return direct.map((id) => String(id)).filter(Boolean);
  }
  const meta = asRecord(row.metadata);
  if (Array.isArray(meta.attached_hub_ids)) {
    return meta.attached_hub_ids.map((id) => String(id)).filter(Boolean);
  }
  return row.hub_id ? [String(row.hub_id)] : [];
}

export function OfficialAssetsTab({ onNotify }: OfficialAssetsTabProps) {
  const { user } = useAuth();
  const { hubs, activeHub } = useAppConfig();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [activeAssetType, setActiveAssetType] =
    useState<OfficialAssetType>('official_print_hub');
  const [selectedHubId, setSelectedHubId] = useState<string>(
    activeHub?.id || hubs[0]?.id || ''
  );

  const effectiveHubId = selectedHubId || activeHub?.id || hubs[0]?.id || '';
  const selectedHubObj = useMemo(
    () => hubs.find((h) => h.id === effectiveHubId) || hubs[0] || null,
    [hubs, effectiveHubId]
  );

  const hubNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of hubs) map.set(h.id, h.name);
    return map;
  }, [hubs]);

  const [assets, setAssets] = useState<OfficialAssetRecord[]>([]);
  const [hubListings, setHubListings] = useState<HubListingLite[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Designate Existing Listing state (used for Print Hub & other asset types)
  const [designateListingId, setDesignateListingId] = useState('');
  const [isDesignating, setIsDesignating] = useState(false);
  const [printRefreshNonce, setPrintRefreshNonce] = useState(0);

  // Create / Edit Official Asset modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorDraft, setEditorDraft] = useState<AssetEditorDraft | null>(null);
  const [editorSnapshot, setEditorSnapshot] = useState('');
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorTouched, setEditorTouched] = useState<{ title?: boolean }>({});
  const [editorSubmitAttempted, setEditorSubmitAttempted] = useState(false);

  const loadAssetsAndListings = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const [allOfficialRes, listingsRes] = await Promise.all([
        supabase
          .from('listings')
          .select('*')
          .neq('status', 'archived')
          .order('updated_at', { ascending: false })
          .limit(300),
        effectiveHubId
          ? supabase
              .from('listings')
              .select('id, title, hub_id, locality, listing_vertical')
              .eq('hub_id', effectiveHubId)
              .neq('status', 'archived')
              .order('title', { ascending: true })
              .limit(200)
          : Promise.resolve({ data: [], error: null }),
      ]);

      const parsedAssets: OfficialAssetRecord[] = [];
      for (const raw of (allOfficialRes.data ?? []) as Array<
        Record<string, unknown>
      >) {
        const assetType = resolveOfficialType(raw);
        if (!assetType) continue;
        const meta = asRecord(raw.metadata);
        const coords = asRecord(raw.coordinates);
        const lat = Number(raw.lat ?? coords.lat ?? 24.3338);
        const lng = Number(raw.lng ?? coords.lng ?? 93.6836);
        const openingHours = String(
          raw.opening_hours || meta.opening_hours || 'Mon–Sat: 09:00 AM – 06:00 PM'
        ).trim();
        parsedAssets.push({
          id: String(raw.id),
          title: String(raw.title || 'Official DD oodle Asset').trim(),
          hub_id: String(raw.hub_id || ''),
          official_asset_type: assetType,
          attached_hub_ids: resolveAttachedHubIds(raw),
          locality: String(raw.locality || '').trim(),
          locality_id: raw.locality_id ? String(raw.locality_id) : null,
          address: String(raw.address || '').trim(),
          phone: String(raw.phone || raw.contact_phone || '').trim(),
          whatsapp: String(raw.whatsapp || meta.whatsapp || '').trim(),
          opening_hours: openingHours,
          daywise_hours: normalizeDaywiseHours(
            (raw.daywise_hours as Record<string, unknown> | null | undefined) ??
              null,
            openingHours
          ),
          lat: Number.isFinite(lat) ? lat : 24.3338,
          lng: Number.isFinite(lng) ? lng : 93.6836,
          boundary_geojson: parsePolygonPoints(raw.boundary_geojson),
          short_description: String(raw.short_description || '').trim(),
          status: String(raw.status || 'published'),
          listing_vertical: String(raw.listing_vertical || 'general'),
          updated_at: String(raw.updated_at || new Date().toISOString()),
        });
      }
      setAssets(parsedAssets);

      setHubListings(
        ((listingsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          id: String(r.id),
          title: String(r.title || 'Untitled Listing'),
          hub_id: String(r.hub_id || ''),
          locality: r.locality ? String(r.locality) : null,
          listing_vertical: r.listing_vertical
            ? String(r.listing_vertical)
            : null,
        }))
      );
    } finally {
      setIsLoading(false);
    }
  }, [effectiveHubId]);

  useEffect(() => {
    void loadAssetsAndListings();
  }, [loadAssetsAndListings]);

  const hubOptions: CustomSelectOption[] = useMemo(
    () =>
      hubs.map((h) => ({
        value: h.id,
        label: h.name,
        description: h.state,
      })),
    [hubs]
  );

  const assetTypeSelectOptions: CustomSelectOption[] = useMemo(
    () =>
      ASSET_TYPE_ORDER.map((key) => {
        const meta = ASSET_TYPE_META[key];
        const count = assets.filter((a) => a.official_asset_type === key).length;
        return {
          value: key,
          label: meta.label,
          description:
            key === 'official_print_hub'
              ? meta.description
              : `${count} active · ${meta.description}`,
        };
      }),
    [assets]
  );

  const hubListingOptions: CustomSelectOption[] = useMemo(
    () =>
      hubListings.map((l) => ({
        value: l.id,
        label: l.title,
        description: [l.locality, l.listing_vertical].filter(Boolean).join(' · '),
      })),
    [hubListings]
  );

  const visibleAssets = useMemo(() => {
    return assets.filter((a) => {
      if (a.official_asset_type !== activeAssetType) return false;
      if (!effectiveHubId) return true;
      return (
        a.hub_id === effectiveHubId ||
        a.attached_hub_ids.includes(effectiveHubId)
      );
    });
  }, [assets, activeAssetType, effectiveHubId]);

  const handleCopyId = (id: string) => {
    if (typeof navigator === 'undefined') return;
    void navigator.clipboard?.writeText(id).then(() => {
      setCopiedId(id);
      onNotify?.({ type: 'info', text: `Copied ID ${id}` });
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    });
  };

  const handleDesignateExistingListing = async () => {
    if (!designateListingId || !effectiveHubId || isDesignating) return;
    const picked = hubListings.find((l) => l.id === designateListingId);
    const meta = ASSET_TYPE_META[activeAssetType];

    const ok = await confirm({
      title: `Designate "${picked?.title || 'Listing'}" as ${meta.label}?`,
      description:
        activeAssetType === 'official_print_hub'
          ? 'Links this listing as the Official First-Party DD oodle Print Hub for this service hub (syncing both official flags) and defaults safely to Pre-Launch Preview mode until you toggle live ordering ON.'
          : `Tags this listing as an Official First-Party DD oodle ${meta.label} linked to ${selectedHubObj?.name || 'this hub'}.`,
      confirmLabel: 'Designate Official Asset',
      variant: 'info',
    });
    if (!ok) return;

    setIsDesignating(true);
    setAppStatus('saving', `Designating ${meta.label}…`);
    try {
      const nowIso = new Date().toISOString();

      // Fetch existing metadata so we merge safely without clobbering fields
      const { data: existingRow } = await supabase
        .from('listings')
        .select('metadata, attached_hub_ids')
        .eq('id', designateListingId)
        .maybeSingle();

      const mergedMeta = {
        ...asRecord(existingRow?.metadata),
        official_asset_type: activeAssetType,
        attached_hub_ids: Array.from(
          new Set([
            ...resolveAttachedHubIds(asRecord(existingRow)),
            effectiveHubId,
          ])
        ),
      };

      const extendedUpdate = {
        official_asset_type: activeAssetType,
        attached_hub_ids: mergedMeta.attached_hub_ids,
        metadata: mergedMeta,
        verification_status: 'verified',
        ...(activeAssetType === 'official_print_hub'
          ? { listing_vertical: 'print_digital' }
          : {}),
        updated_at: nowIso,
      };

      let updRes = await guardWrite(
        supabase
          .from('listings')
          .update(extendedUpdate)
          .eq('id', designateListingId)
          .select('id'),
        'Listings'
      );

      if (
        updRes.error &&
        /column|schema cache|42703|PGRST204/i.test(updRes.error.message)
      ) {
        updRes = await guardWrite(
          supabase
            .from('listings')
            .update({
              metadata: mergedMeta,
              verification_status: 'verified',
              ...(activeAssetType === 'official_print_hub'
                ? { listing_vertical: 'print_digital' }
                : {}),
              updated_at: nowIso,
            })
            .eq('id', designateListingId)
            .select('id'),
          'Listings'
        );
      }

      if (updRes.error) {
        throw new Error(updRes.error.message);
      }

      // If Print Hub, also upsert listing_print_profiles syncing BOTH official flags
      if (activeAssetType === 'official_print_hub') {
        const profilePayload = {
          listing_id: designateListingId,
          hub_id: effectiveHubId,
          is_official_printswift: true,
          is_first_party_printswift: true,
          is_accepting_orders: false, // Pre-Launch Preview default
          express_eta_mins: 30,
          supports_pick_n_drop: true,
          turnaround_badge: 'express_30m',
          capabilities: { ...DEFAULT_PRINT_CAPABILITIES },
          verified_capabilities: { ...DEFAULT_PRINT_CAPABILITIES },
          pricing_matrix: { ...DEFAULT_PRINT_RATE_CARD },
          rate_card: { ...DEFAULT_PRINT_RATE_CARD },
          payment_policy: {
            allow_direct_pay: false,
            direct_pay_max_inr: 0,
            allow_escrow: true,
            shop_upi_id: null,
            shop_upi_name: 'DD oodle Print Official',
            shop_upi_verified: false,
          },
          updated_at: nowIso,
        };

        const profRes = await guardWrite(
          supabase
            .from('listing_print_profiles')
            .upsert(profilePayload, { onConflict: 'listing_id' })
            .select('listing_id'),
          'Listing print profiles'
        );

        if (profRes.error) {
          throw new Error(profRes.error.message);
        }
        setPrintRefreshNonce((n) => n + 1);
      }

      setDesignateListingId('');
      const msg = `Designated "${picked?.title || 'Listing'}" as ${meta.label}.`;
      setAppStatus('success', msg);
      onNotify?.({ type: 'success', text: msg });
      await loadAssetsAndListings();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to designate official asset.';
      setAppStatus('error', msg);
      onNotify?.({ type: 'error', text: msg });
    } finally {
      setIsDesignating(false);
    }
  };

  const openCreateEditor = (
    assetType: Exclude<OfficialAssetType, 'official_print_hub'>
  ) => {
    const meta = ASSET_TYPE_META[assetType];
    const hubName = selectedHubObj?.name || 'Lamka';
    const defaultHoursText = 'Mon–Sat: 09:00 AM – 06:00 PM';
    const draft: AssetEditorDraft = {
      id: null,
      assetType,
      hubId: effectiveHubId,
      attachedHubIds: effectiveHubId ? [effectiveHubId] : [],
      title: `${meta.defaultPrefix} — ${hubName}`,
      locality: selectedHubObj?.slug === 'ccpur' ? 'Lamka Bazar' : hubName,
      localityId: null,
      address: `${hubName} Main Counter`,
      phone: '+91 98620 11001',
      whatsapp: '+91 98620 11001',
      openingHours: defaultHoursText,
      daywiseHours: normalizeDaywiseHours(null, defaultHoursText),
      lat: Number(selectedHubObj?.center_lat ?? 24.3338),
      lng: Number(selectedHubObj?.center_lng ?? 93.6836),
      polygonPoints: [],
      shortDescription: meta.description,
    };
    setEditorDraft(draft);
    setEditorSnapshot(JSON.stringify(draft));
    setEditorTouched({});
    setEditorSubmitAttempted(false);
    setEditorOpen(true);
  };

  const openEditEditor = (asset: OfficialAssetRecord) => {
    if (asset.official_asset_type === 'official_print_hub') return;
    const draft: AssetEditorDraft = {
      id: asset.id,
      assetType: asset.official_asset_type,
      hubId: asset.hub_id || effectiveHubId,
      attachedHubIds:
        asset.attached_hub_ids.length > 0
          ? asset.attached_hub_ids
          : [asset.hub_id || effectiveHubId].filter(Boolean),
      title: asset.title,
      locality: asset.locality,
      localityId: asset.locality_id,
      address: asset.address,
      phone: asset.phone,
      whatsapp: asset.whatsapp || asset.phone,
      openingHours: asset.opening_hours,
      daywiseHours: asset.daywise_hours,
      lat: asset.lat,
      lng: asset.lng,
      polygonPoints: asset.boundary_geojson || [],
      shortDescription: asset.short_description,
    };
    setEditorDraft(draft);
    setEditorSnapshot(JSON.stringify(draft));
    setEditorTouched({});
    setEditorSubmitAttempted(false);
    setEditorOpen(true);
  };

  const toggleAttachedHub = (hubId: string) => {
    setEditorDraft((prev) => {
      if (!prev) return prev;
      const exists = prev.attachedHubIds.includes(hubId);
      let next = exists
        ? prev.attachedHubIds.filter((id) => id !== hubId)
        : [...prev.attachedHubIds, hubId];
      // Always keep at least the primary hub attached
      if (next.length === 0) next = [prev.hubId || hubId];
      return { ...prev, attachedHubIds: next };
    });
  };

  const handleSaveOfficialAsset = async () => {
    if (!editorDraft || editorSaving) return;
    const cleanTitle = editorDraft.title.trim();
    if (!cleanTitle) return;

    setEditorSaving(true);
    setAppStatus('saving', 'Saving Official DD oodle asset…');
    try {
      const nowIso = new Date().toISOString();
      const metaCfg = ASSET_TYPE_META[editorDraft.assetType];
      const hoursSummary =
        summarizeDaywiseHours(editorDraft.daywiseHours) ||
        editorDraft.openingHours.trim();
      const attachedHubs = Array.from(
        new Set([editorDraft.hubId, ...editorDraft.attachedHubIds].filter(Boolean))
      );
      const geoPolygon =
        editorDraft.assetType === 'official_real_estate'
          ? toGeoJsonPolygon(editorDraft.polygonPoints)
          : null;

      const metaPayload = {
        official_asset_type: editorDraft.assetType,
        attached_hub_ids: attachedHubs,
        whatsapp: editorDraft.whatsapp.trim() || editorDraft.phone.trim(),
        opening_hours: hoursSummary,
      };

      const basePayload = {
        title: cleanTitle,
        category: metaCfg.listingCategory,
        subcategory: metaCfg.label,
        status: 'published',
        lifecycle_status: 'active',
        verification_status: 'verified',
        is_featured_demo: false,
        hub_id: editorDraft.hubId || effectiveHubId,
        locality:
          editorDraft.locality.trim() || selectedHubObj?.name || 'Central Hub',
        locality_id: editorDraft.localityId,
        address: editorDraft.address.trim(),
        phone: editorDraft.phone.trim(),
        contact_phone: editorDraft.phone.trim(),
        coordinates: { lat: editorDraft.lat, lng: editorDraft.lng },
        lat: editorDraft.lat,
        lng: editorDraft.lng,
        listing_vertical: metaCfg.listingVertical,
        short_description: editorDraft.shortDescription.trim() || metaCfg.description,
        description: editorDraft.shortDescription.trim() || metaCfg.description,
        metadata: metaPayload,
        updated_at: nowIso,
      };

      const extendedPayload = {
        ...basePayload,
        whatsapp: editorDraft.whatsapp.trim() || editorDraft.phone.trim(),
        opening_hours: hoursSummary,
        daywise_hours: editorDraft.daywiseHours,
        official_asset_type: editorDraft.assetType,
        attached_hub_ids: attachedHubs,
        ...(geoPolygon ? { boundary_geojson: geoPolygon } : {}),
        is_verified: true,
      };

      if (!editorDraft.id) {
        let insRes = await supabase
          .from('listings')
          .insert({
            ...extendedPayload,
            owner_id: user?.id || null,
            owner_name: 'DD oodle Official',
            gallery_images: [],
            rating: 5,
            review_count: 0,
          })
          .select('id')
          .single();

        if (
          insRes.error &&
          /column|schema cache|42703|PGRST204/i.test(insRes.error.message)
        ) {
          insRes = await supabase
            .from('listings')
            .insert({
              ...basePayload,
              owner_id: user?.id || null,
              owner_name: 'DD oodle Official',
              gallery_images: [],
              rating: 5,
              review_count: 0,
            })
            .select('id')
            .single();
        }
        if (insRes.error) throw new Error(insRes.error.message);
      } else {
        let updRes = await guardWrite(
          supabase
            .from('listings')
            .update(extendedPayload)
            .eq('id', editorDraft.id)
            .select('id'),
          'Listings'
        );

        if (
          updRes.error &&
          /column|schema cache|42703|PGRST204/i.test(updRes.error.message)
        ) {
          updRes = await guardWrite(
            supabase
              .from('listings')
              .update(basePayload)
              .eq('id', editorDraft.id)
              .select('id'),
            'Listings'
          );
        }
        if (updRes.error) throw new Error(updRes.error.message);
      }

      const msg = editorDraft.id
        ? `Updated ${metaCfg.label} "${cleanTitle}".`
        : `Created ${metaCfg.label} "${cleanTitle}".`;
      setAppStatus('success', msg);
      onNotify?.({ type: 'success', text: msg });
      setEditorOpen(false);
      setEditorDraft(null);
      await loadAssetsAndListings();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to save official asset.';
      setAppStatus('error', msg);
      onNotify?.({ type: 'error', text: msg });
    } finally {
      setEditorSaving(false);
    }
  };

  const handleRemoveOfficialTag = async (asset: OfficialAssetRecord) => {
    const ok = await confirm({
      title: `Remove Official Tag from "${asset.title}"?`,
      description:
        'Clears the first-party official asset tag from this listing without deleting the underlying listing record.',
      confirmLabel: 'Remove Official Tag',
      variant: 'warning',
    });
    if (!ok) return;

    try {
      const { data: existing } = await supabase
        .from('listings')
        .select('metadata')
        .eq('id', asset.id)
        .maybeSingle();

      const nextMeta = { ...asRecord(existing?.metadata) };
      delete nextMeta.official_asset_type;
      delete nextMeta.attached_hub_ids;

      let res = await guardWrite(
        supabase
          .from('listings')
          .update({
            official_asset_type: null,
            attached_hub_ids: [],
            metadata: nextMeta,
            updated_at: new Date().toISOString(),
          })
          .eq('id', asset.id)
          .select('id'),
        'Listings'
      );

      if (
        res.error &&
        /column|schema cache|42703|PGRST204/i.test(res.error.message)
      ) {
        res = await guardWrite(
          supabase
            .from('listings')
            .update({
              metadata: nextMeta,
              updated_at: new Date().toISOString(),
            })
            .eq('id', asset.id)
            .select('id'),
          'Listings'
        );
      }
      if (res.error) throw new Error(res.error.message);

      onNotify?.({
        type: 'success',
        text: `Removed Official Asset tag from "${asset.title}".`,
      });
      await loadAssetsAndListings();
    } catch (err) {
      onNotify?.({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to remove Official Asset tag.',
      });
    }
  };

  const activeMeta = ASSET_TYPE_META[activeAssetType];
  const editorIsDirty = Boolean(
    editorDraft && JSON.stringify(editorDraft) !== editorSnapshot
  );
  const editorTitleError =
    editorDraft && editorDraft.title.trim().length < 2
      ? 'Asset title is required (at least 2 characters).'
      : null;

  return (
    <div
      data-testid="superadmin-official-assets-tab"
      className="space-y-4 min-w-0 max-w-full"
    >
      {/* Unified Header + Hub Selector + Asset Type Switcher */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/12 text-amber-600 dark:text-amber-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                  Official DD oodle First-Party Assets
                </h2>
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                  <ShieldCheck className="h-3 w-3" />
                  <span>Multi-Hub · Multi-Vertical</span>
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
                Single source of truth for DD oodle Head Offices, Official Print
                Hubs, First-Party Real Estate, and Service Desks across all
                service hubs.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hubOptions.length > 0 && (
              <div className="w-full sm:w-52">
                <CustomSelectModal
                  value={effectiveHubId}
                  onChange={(val) => {
                    setSelectedHubId(val);
                    setDesignateListingId('');
                  }}
                  options={hubOptions}
                  label="Active Service Hub"
                  hideLabel
                  placeholder="Select Service Hub"
                  testId="official-assets-hub-select"
                />
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                void loadAssetsAndListings();
                setPrintRefreshNonce((n) => n + 1);
              }}
              disabled={isLoading}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Mobile (< md): Single Compact Asset Type Picker */}
        <div className="md:hidden">
          <CustomSelectModal
            label="Official Asset Category"
            value={activeAssetType}
            onChange={(val) => {
              setActiveAssetType(val as OfficialAssetType);
              setDesignateListingId('');
            }}
            options={assetTypeSelectOptions}
            placeholder="Select Official Asset Category"
            testId="official-assets-type-mobile-select"
          />
        </div>

        {/* Desktop (>= md): Clean 4-Card Asset Type Selector */}
        <div className="hidden md:grid grid-cols-4 gap-2.5">
          {ASSET_TYPE_ORDER.map((typeKey) => {
            const meta = ASSET_TYPE_META[typeKey];
            const Icon = meta.icon;
            const active = activeAssetType === typeKey;
            const count = assets.filter(
              (a) =>
                a.official_asset_type === typeKey &&
                (!effectiveHubId ||
                  a.hub_id === effectiveHubId ||
                  a.attached_hub_ids.includes(effectiveHubId))
            ).length;
            return (
              <button
                key={typeKey}
                type="button"
                onClick={() => {
                  setActiveAssetType(typeKey);
                  setDesignateListingId('');
                }}
                data-testid={`official-asset-type-${typeKey}`}
                className={`flex min-h-[68px] flex-col justify-between rounded-xl border p-3 text-left transition-all cursor-pointer ${
                  active
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)] shadow-xs'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)]/50 hover:text-[var(--ps-text)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-[var(--ps-accent)]' : ''
                    }`}
                  />
                  {typeKey !== 'official_print_hub' && (
                    <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                      {count}
                    </span>
                  )}
                </div>
                <span className="mt-2 text-xs font-bold leading-tight">
                  {meta.label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* =================================================================== */}
      {/* VIEW 1: OFFICIAL PRINT HUB (SINGLE SOURCE OF TRUTH)                 */}
      {/* =================================================================== */}
      {activeAssetType === 'official_print_hub' ? (
        <div className="space-y-4">
          <OfficialPrintSwiftManager
            key={`official-print-mgr-${effectiveHubId}-${printRefreshNonce}`}
            scope="super_admin"
            hubs={hubs}
            externalHubId={effectiveHubId}
            onHubChange={setSelectedHubId}
            onSaved={() => void loadAssetsAndListings()}
            onNotice={(type, text) => onNotify?.({ type, text })}
          />

          {/* Clean Stacked "Designate Existing Hub Listing" Card (Zero Smashed Layout) */}
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--ps-text)]">
                  Designate an Existing Hub Listing as Official Print Hub
                </h3>
                <span className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                  Defaults to Pre-Launch Preview Only
                </span>
              </div>
              <p className="text-xs text-[var(--ps-text-muted)]">
                Promote an already-published listing in{' '}
                <strong>{selectedHubObj?.name || 'the selected hub'}</strong> to
                Official First-Party DD oodle Print status. Both official flags
                stay strictly synchronized.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="flex flex-col gap-1.5">
                <CustomSelectModal
                  label="Service Hub"
                  value={effectiveHubId}
                  onChange={(val) => {
                    setSelectedHubId(val);
                    setDesignateListingId('');
                  }}
                  options={hubOptions}
                  placeholder="Select Service Hub"
                  testId="designate-print-hub-select"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <CustomSelectModal
                  label="Listing to Designate"
                  value={designateListingId}
                  onChange={setDesignateListingId}
                  options={hubListingOptions}
                  placeholder={
                    hubListingOptions.length > 0
                      ? 'Choose existing listing in hub…'
                      : 'No active listings found in this hub'
                  }
                  testId="designate-print-listing-select"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--ps-border)]/70">
              <button
                type="button"
                disabled={isDesignating || !designateListingId}
                onClick={() => void handleDesignateExistingListing()}
                data-testid="designate-official-print-btn"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                {isDesignating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                <span>Designate as Official Print Hub</span>
              </button>
            </div>
          </section>
        </div>
      ) : (
        /* ================================================================= */
        /* VIEW 2–4: HEAD OFFICE / OFFICIAL REAL ESTATE / SERVICE DESK       */
        /* ================================================================= */
        <div className="space-y-4">
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--ps-border)] pb-3.5">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-2">
                  <activeMeta.icon className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                  <span>
                    {activeMeta.label} ({visibleAssets.length})
                  </span>
                </h3>
                <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
                  {activeMeta.description}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openCreateEditor(activeAssetType)}
                data-testid={`create-official-${activeAssetType}-btn`}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>New {activeMeta.shortLabel}</span>
              </button>
            </div>

            {isLoading ? (
              <div className="space-y-2.5" aria-busy="true">
                {[1, 2].map((n) => (
                  <div
                    key={n}
                    className="dd-shimmer h-28 w-full rounded-xl border border-[var(--ps-border)]"
                  />
                ))}
              </div>
            ) : visibleAssets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center space-y-2.5">
                <activeMeta.icon className="mx-auto h-7 w-7 text-[var(--ps-text-muted)]" />
                <p className="text-xs font-bold text-[var(--ps-text)]">
                  No {activeMeta.label} configured for{' '}
                  {selectedHubObj?.name || 'this hub'} yet.
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)] max-w-md mx-auto">
                  Create a new first-party DD oodle {activeMeta.shortLabel}{' '}
                  above, or designate an existing hub listing below.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {visibleAssets.map((asset) => (
                  <div
                    key={asset.id}
                    data-testid={`official-asset-card-${asset.id}`}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3 flex flex-col justify-between"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="text-sm font-extrabold text-[var(--ps-text)] leading-snug break-words">
                            {asset.title}
                          </h4>
                          <p className="mt-0.5 text-xs text-[var(--ps-text-muted)] flex items-center gap-1">
                            <MapPin className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" />
                            <span className="truncate">
                              {asset.locality || 'Central'}
                              {asset.address ? ` · ${asset.address}` : ''}
                            </span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyId(asset.id)}
                          title={`Copy full ID: ${asset.id}`}
                          className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 font-mono text-[10px] font-semibold text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] cursor-pointer"
                        >
                          <span>ID · {asset.id.slice(0, 8)}</span>
                          {copiedId === asset.id ? (
                            <Check className="h-3 w-3 text-emerald-500" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      </div>

                      {/* Multi-hub attachment chips */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {asset.attached_hub_ids.map((hid) => (
                          <span
                            key={hid}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"
                          >
                            <Globe className="h-2.5 w-2.5 shrink-0" />
                            <span>{hubNameMap.get(hid) || 'Hub'}</span>
                          </span>
                        ))}
                        {asset.opening_hours && (
                          <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--ps-text-muted)]">
                            {asset.opening_hours}
                          </span>
                        )}
                        {asset.official_asset_type === 'official_real_estate' &&
                          asset.boundary_geojson &&
                          asset.boundary_geojson.length >= 3 && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                              <CheckCircle2 className="h-2.5 w-2.5" />
                              Polygon ({asset.boundary_geojson.length} pts)
                            </span>
                          )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[var(--ps-border)]/70">
                      <Link
                        href={`/listing/${encodeURIComponent(asset.id)}`}
                        target="_blank"
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                      >
                        <span>View Live</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleRemoveOfficialTag(asset)}
                          aria-label={`Remove official tag from ${asset.title}`}
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/8 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditEditor(asset)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Edit Asset</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Stacked Designate Existing Listing Block */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3">
              <div className="space-y-0.5">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                  Or Designate Existing Hub Listing as {activeMeta.label}
                </h4>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Tag an existing listing in {selectedHubObj?.name || 'this hub'}{' '}
                  without recreating it.
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                <CustomSelectModal
                  label="Select Existing Listing"
                  value={designateListingId}
                  onChange={setDesignateListingId}
                  options={hubListingOptions}
                  placeholder="Choose a hub listing…"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={isDesignating || !designateListingId}
                  onClick={() => void handleDesignateExistingListing()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 px-4 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {isDesignating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  <span>Designate as {activeMeta.shortLabel}</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Official Asset Create / Edit FormModal */}
      {editorDraft && (
        <FormModal
          isOpen={editorOpen}
          title={
            editorDraft.id
              ? `Edit ${ASSET_TYPE_META[editorDraft.assetType].label}`
              : `Create ${ASSET_TYPE_META[editorDraft.assetType].label}`
          }
          subtitle="First-party DD oodle listing with unified Locality Tree, Daywise Hours, and Map Coordinate/Polygon Picker"
          isDirty={editorIsDirty}
          isValid={!editorTitleError}
          validationSummary={editorTitleError ? [editorTitleError] : []}
          onSubmitAttempt={() => setEditorSubmitAttempted(true)}
          submitLabel={editorDraft.id ? 'Save Asset Changes' : 'Create Official Asset'}
          confirmSubmitTitle={
            editorDraft.id
              ? `Save changes to "${editorDraft.title.trim()}"?`
              : `Publish "${editorDraft.title.trim()}" as Official Asset?`
          }
          confirmSubmitDescription="Updates the verified first-party DD oodle record in Supabase immediately."
          isSubmitting={editorSaving}
          maxWidthClassName="max-w-3xl"
          onSubmit={handleSaveOfficialAsset}
          onClose={() => {
            setEditorOpen(false);
            setEditorDraft(null);
          }}
          successToastMessage={false}
        >
          <div className="space-y-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-[var(--ps-text)]">
                Official Asset Name *
              </label>
              <input
                type="text"
                value={editorDraft.title}
                onChange={(e) => {
                  setEditorDraft((prev) =>
                    prev ? { ...prev, title: e.target.value } : prev
                  );
                  if (!editorTouched.title) {
                    setEditorTouched((t) => ({ ...t, title: true }));
                  }
                }}
                onBlur={() => setEditorTouched((t) => ({ ...t, title: true }))}
                placeholder="DD oodle Head Office — Lamka"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
              {(editorTouched.title || editorSubmitAttempted) &&
                editorTitleError && (
                  <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    {editorTitleError}
                  </p>
                )}
            </div>

            {/* Multi-Hub Attachment Chips (especially for Head Office & Service Desk) */}
            {hubs.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-[var(--ps-text)]">
                  Attached Service Hubs (Multi-Hub Coverage)
                </label>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Select one or more Service Hubs served by this first-party
                  DD oodle asset.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {hubs.map((h) => {
                    const checked = editorDraft.attachedHubIds.includes(h.id);
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => toggleAttachedHub(h.id)}
                        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors cursor-pointer ${
                          checked
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                        }`}
                      >
                        <Check
                          className={`h-3.5 w-3.5 ${
                            checked ? 'opacity-100' : 'opacity-25'
                          }`}
                        />
                        <span>{h.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="flex flex-col gap-1.5">
                <LocalityTreeSelect
                  hubId={editorDraft.hubId}
                  hubName={hubNameMap.get(editorDraft.hubId) ?? null}
                  value={editorDraft.localityId || editorDraft.locality}
                  valueMode="display_name"
                  onChange={(val, node) =>
                    setEditorDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            locality: node?.display_name || val || prev.locality,
                            localityId: node?.id ?? null,
                            lat:
                              typeof node?.lat === 'number' &&
                              Number.isFinite(node.lat)
                                ? Number(node.lat.toFixed(6))
                                : prev.lat,
                            lng:
                              typeof node?.lng === 'number' &&
                              Number.isFinite(node.lng)
                                ? Number(node.lng.toFixed(6))
                                : prev.lng,
                          }
                        : prev
                    )
                  }
                  label="Locality / Veng"
                  placeholder="Select verified hub locality…"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-[var(--ps-text)]">
                  Street Address / Landmark
                </label>
                <input
                  type="text"
                  value={editorDraft.address}
                  onChange={(e) =>
                    setEditorDraft((prev) =>
                      prev ? { ...prev, address: e.target.value } : prev
                    )
                  }
                  placeholder="Tedim Road, Near Main Junction"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <PhoneInput
                label="Phone"
                variant="sm"
                value={editorDraft.phone}
                onChange={(val) =>
                  setEditorDraft((prev) =>
                    prev ? { ...prev, phone: val } : prev
                  )
                }
              />
              <PhoneInput
                label="WhatsApp"
                variant="sm"
                value={editorDraft.whatsapp}
                onChange={(val) =>
                  setEditorDraft((prev) =>
                    prev ? { ...prev, whatsapp: val } : prev
                  )
                }
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-[var(--ps-text)]">
                Public Description
              </label>
              <textarea
                rows={2}
                value={editorDraft.shortDescription}
                onChange={(e) =>
                  setEditorDraft((prev) =>
                    prev ? { ...prev, shortDescription: e.target.value } : prev
                  )
                }
                placeholder="Brief summary shown on Explore and the public listing page…"
                className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>

            <DaywiseHoursEditor
              value={editorDraft.daywiseHours}
              fallbackText={editorDraft.openingHours}
              compact
              label="Operating Hours (Daywise Schedule)"
              onChange={(nextSchedule, summaryText) =>
                setEditorDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        daywiseHours: nextSchedule,
                        openingHours: summaryText,
                      }
                    : prev
                )
              }
            />

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-[var(--ps-text)]">
                {editorDraft.assetType === 'official_real_estate'
                  ? 'Property Boundary Polygon & Pin'
                  : 'Exact Map Pin Coordinates'}
              </label>
              <MapCoordinatePicker
                mode={
                  editorDraft.assetType === 'official_real_estate'
                    ? 'polygon'
                    : 'point'
                }
                coordinates={{ lat: editorDraft.lat, lng: editorDraft.lng }}
                boundaryPolygon={editorDraft.polygonPoints}
                hubCenter={
                  selectedHubObj
                    ? {
                        lat: Number(selectedHubObj.center_lat),
                        lng: Number(selectedHubObj.center_lng),
                      }
                    : null
                }
                hubLabel={selectedHubObj?.name || 'Service Hub'}
                onChangeCoordinates={(next) =>
                  setEditorDraft((prev) =>
                    prev ? { ...prev, lat: next.lat, lng: next.lng } : prev
                  )
                }
                onChangeBoundaryPolygon={(pts) =>
                  setEditorDraft((prev) =>
                    prev ? { ...prev, polygonPoints: pts } : prev
                  )
                }
              />
            </div>
          </div>
        </FormModal>
      )}

      {confirmDialog}
    </div>
  );
}

export default OfficialAssetsTab;
