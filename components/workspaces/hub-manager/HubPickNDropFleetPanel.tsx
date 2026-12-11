'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Bike,
  Check,
  CheckCircle2,
  Eye,
  Flame,
  Info,
  Loader2,
  Lock,
  MapPin,
  Package,
  PauseCircle,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Truck,
  UserCheck,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { ResponsiveTableScroll } from '@/components/ui/ResponsiveTableWrapper';
import { toast } from '@/components/ui/ToastProvider';
import { HubFleetModesPanel } from '@/components/workspaces/hub/HubFleetModesPanel';
import { isRealHubUuid, type ServiceHubRecord } from '@/lib/config/types';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { getSignedPodUrl } from '@/lib/supabase/storage';
import { guardWrite } from '@/lib/supabase/write-guard';

export type FleetTierFilter =
  | 'all'
  | 'cycle_rickshaw'
  | 'two_wheeler'
  | 'auto'
  | 'mini_van'
  | 'pickup_truck';

export type RiderStatusFilter =
  | 'all'
  | 'online'
  | 'verified'
  | 'pending'
  | 'suspended';

export type OrderStatusFilter =
  | 'all'
  | 'awaiting_rider'
  | 'in_progress'
  | 'completed'
  | 'disputed';

interface HubRiderRow {
  id: string;
  hub_id: string | null;
  profile_id: string | null;
  full_name: string;
  phone: string;
  license_no: string;
  vehicle_type: string;
  fleetClassKey: Exclude<FleetTierFilter, 'all'>;
  fleetClassLabel: string;
  vehicle_reg_no: string;
  vehicle_id: string | null;
  vehicle_type_id: string | null;
  vehicle_model: string | null;
  kyc_status: 'pending' | 'verified' | 'suspended';
  kyc_verified: boolean;
  is_online: boolean;
  is_active: boolean;
  avg_rating: number;
  rating_count: number;
  updated_at: string;
}

interface HubDeliveryOrderItem {
  id: string;
  order_code: string;
  hub_id: string | null;
  service_mode: 'parcel' | 'ride' | 'lpg';
  status: string;
  pickup_address: string;
  dropoff_address: string;
  recipient_name: string;
  recipient_phone: string;
  sender_phone: string;
  distance_km: number;
  quoted_fare_inr: number;
  driver_id: string | null;
  vehicle_id: string | null;
  vehicle_type_id: string | null;
  fleetClassKey: Exclude<FleetTierFilter, 'all'>;
  fleetClassLabel: string;
  pod_storage_path: string | null;
  created_at: string;
  updated_at: string;
}

export interface HubPickNDropFleetPanelProps {
  selectedHub: ServiceHubRecord;
  canEditRates: boolean;
  isSuperAdmin: boolean;
  currentUserId?: string | null;
  onActiveOrdersCountChange?: (count: number) => void;
  onOnlineDriversCountChange?: (count: number) => void;
  onDataChanged?: () => void;
}

const FLEET_TIER_PILLS: Array<{
  id: FleetTierFilter;
  label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'cycle_rickshaw', label: 'Cycle Rickshaw' },
  { id: 'two_wheeler', label: 'Scooty' },
  { id: 'auto', label: 'Auto' },
  { id: 'mini_van', label: 'Mini Van' },
  { id: 'pickup_truck', label: 'Bolero' },
];

const RIDER_STATUS_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Statuses' },
  { value: 'online', label: 'Online Now' },
  { value: 'verified', label: 'Verified' },
  { value: 'pending', label: 'Pending KYC' },
  { value: 'suspended', label: 'Suspended' },
];

function normalizeFleetTierKey(
  rawSlugOrType: unknown
): Exclude<FleetTierFilter, 'all'> {
  const s = String(rawSlugOrType || '').trim().toLowerCase();
  if (s.includes('cycle') || s.includes('rickshaw')) {
    return 'cycle_rickshaw';
  }
  if (
    s.includes('two_wheeler') ||
    s.includes('scooty') ||
    s.includes('bike') ||
    s.includes('scooter')
  ) {
    return 'two_wheeler';
  }
  if (s.includes('auto') || s.includes('three_wheeler')) {
    return 'auto';
  }
  if (
    s.includes('mini_van') ||
    s.includes('van') ||
    s.includes('eecco') ||
    s.includes('winger')
  ) {
    return 'mini_van';
  }
  if (
    s.includes('pickup') ||
    s.includes('bolero') ||
    s.includes('truck') ||
    s.includes('4wd')
  ) {
    return 'pickup_truck';
  }
  return 'two_wheeler';
}

function getFleetTierLabel(tier: Exclude<FleetTierFilter, 'all'>): string {
  switch (tier) {
    case 'cycle_rickshaw':
      return 'Cycle Rickshaw';
    case 'two_wheeler':
      return 'Scooty';
    case 'auto':
      return 'Auto';
    case 'mini_van':
      return 'Mini Van';
    case 'pickup_truck':
      return 'Bolero / Pickup';
  }
}

function getFleetTierBadgeStyle(tier: Exclude<FleetTierFilter, 'all'>): string {
  switch (tier) {
    case 'cycle_rickshaw':
      return 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300';
    case 'two_wheeler':
      return 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300';
    case 'auto':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300';
    case 'mini_van':
      return 'border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300';
    case 'pickup_truck':
      return 'border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300';
  }
}

function normalizeServiceMode(rawMode: unknown): 'parcel' | 'ride' | 'lpg' {
  const s = String(rawMode || '').trim().toLowerCase();
  if (s === 'ride' || s === 'passenger' || s === 'taxi') return 'ride';
  if (s === 'lpg' || s === 'lpg_gas' || s === 'gas') return 'lpg';
  return 'parcel';
}

function getServiceModeBadge(mode: 'parcel' | 'ride' | 'lpg'): {
  label: string;
  className: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  switch (mode) {
    case 'ride':
      return {
        label: 'Ride',
        className:
          'border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
        Icon: Bike,
      };
    case 'lpg':
      return {
        label: 'LPG',
        className:
          'border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-300',
        Icon: Flame,
      };
    default:
      return {
        label: 'Parcel',
        className:
          'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        Icon: Package,
      };
  }
}

function formatOrderStatusLabel(status: string): {
  label: string;
  className: string;
} {
  const s = status.trim().toLowerCase();
  if (s === 'completed') {
    return {
      label: 'Completed',
      className:
        'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    };
  }
  if (s === 'disputed' || s === 'cancelled') {
    return {
      label: s === 'disputed' ? 'Disputed' : 'Cancelled',
      className:
        'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300',
    };
  }
  if (
    s === 'awaiting_payment' ||
    s === 'payment_submitted' ||
    s === 'escrow_held'
  ) {
    return {
      label: 'Awaiting Rider',
      className:
        'border-amber-500/30 bg-amber-500/12 text-amber-800 dark:text-amber-300',
    };
  }
  return {
    label: s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    className:
      'border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-300',
  };
}

export function HubPickNDropFleetPanel({
  selectedHub,
  canEditRates,
  isSuperAdmin,
  currentUserId,
  onActiveOrdersCountChange,
  onOnlineDriversCountChange,
  onDataChanged,
}: HubPickNDropFleetPanelProps) {
  const isHydrated = useHydrated();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [activeSubTab, setActiveSubTab] = useState<
    'riders' | 'orders' | 'rates'
  >('riders');

  const [riders, setRiders] = useState<HubRiderRow[]>([]);
  const [orders, setOrders] = useState<HubDeliveryOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Filters for Pillar 1: Local Riders & Fleet (5 Tiers)
  const [riderTierFilter, setRiderTierFilter] =
    useState<FleetTierFilter>('all');
  const [riderStatusFilter, setRiderStatusFilter] =
    useState<RiderStatusFilter>('all');
  const [riderSearch, setRiderSearch] = useState('');

  // Filters for Pillar 2: Live Hub Pick N Drop Orders
  const [orderStatusFilter, setOrderStatusFilter] =
    useState<OrderStatusFilter>('all');
  const [orderSearch, setOrderSearch] = useState('');

  // Rider Governance Reason Modal (Verify / Activate / Suspend)
  const [riderActionModal, setRiderActionModal] = useState<{
    rider: HubRiderRow;
    action: 'verify' | 'activate' | 'suspend';
    reason: string;
    touched: boolean;
  } | null>(null);

  // Assign / Reassign Rider Modal
  const [assignModalOrder, setAssignModalOrder] =
    useState<HubDeliveryOrderItem | null>(null);
  const [selectedRiderIdForOrder, setSelectedRiderIdForOrder] =
    useState<string>('');

  // In-App Delivery Photo (POD) Preview Modal (strictly in-app portal)
  const [podPreviewModal, setPodPreviewModal] = useState<{
    orderCode: string;
    signedUrl: string;
    pickupAddress: string;
    dropoffAddress: string;
  } | null>(null);

  useModalLock(
    Boolean(riderActionModal || assignModalOrder || podPreviewModal),
    () => {
      if (podPreviewModal) {
        setPodPreviewModal(null);
      } else if (assignModalOrder && !busyId) {
        setAssignModalOrder(null);
      } else if (riderActionModal && !busyId) {
        setRiderActionModal(null);
      }
    }
  );

  const loadFleetAndOrders = useCallback(async () => {
    const hubId = selectedHub.id;
    if (!hubId || !isRealHubUuid(hubId) || !isSupabaseConfigured()) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      // Strictly query drivers, vehicles (sorted by updated_at DESC), vehicle_types,
      // and delivery_orders (NEVER querying delivery_order_secrets or OTP columns).
      const [driversRes, vehiclesRes, vehicleTypesRes, ordersRes] =
        await Promise.all([
          Promise.resolve(
            supabase
              .from('drivers')
              .select(
                'id, hub_id, profile_id, full_name, phone, license_no, vehicle_type, vehicle_reg_no, kyc_status, kyc_verified, is_online, is_active, avg_rating, rating_count, updated_at'
              )
              .eq('hub_id', hubId)
              .order('updated_at', { ascending: false })
          ).catch(() => ({ data: [] })),
          Promise.resolve(
            supabase
              .from('vehicles')
              .select(
                'id, hub_id, driver_id, vehicle_type_id, plate_number, model_name, rc_number, is_available, updated_at'
              )
              .eq('hub_id', hubId)
              .order('updated_at', { ascending: false })
          ).catch(() => ({ data: [] })),
          Promise.resolve(
            supabase
              .from('vehicle_types')
              .select('id, slug, name')
          ).catch(() => ({ data: [] })),
          Promise.resolve(
            supabase
              .from('delivery_orders')
              .select(
                'id, order_code, hub_id, service_mode, status, pickup_address, dropoff_address, recipient_name, recipient_phone, sender_phone, distance_km, quoted_fare_inr, driver_id, vehicle_id, vehicle_type_id, pod_storage_path, created_at, updated_at'
              )
              .eq('hub_id', hubId)
              .order('created_at', { ascending: false })
              .limit(120)
          ).catch(() => ({ data: [] })),
        ]);

      const vehicleTypeMap = new Map<
        string,
        { slug: string; name: string }
      >();
      if (Array.isArray(vehicleTypesRes.data)) {
        for (const vt of vehicleTypesRes.data as Array<
          Record<string, unknown>
        >) {
          const id = String(vt.id || '');
          if (id) {
            vehicleTypeMap.set(id, {
              slug: String(vt.slug || 'two_wheeler'),
              name: String(vt.name || 'Scooty'),
            });
          }
        }
      }

      const vehicleByDriverId = new Map<
        string,
        {
          id: string;
          vehicle_type_id: string | null;
          plate_number: string;
          model_name: string | null;
          is_available: boolean;
          updated_at: string;
        }
      >();
      if (Array.isArray(vehiclesRes.data)) {
        for (const v of vehiclesRes.data as Array<Record<string, unknown>>) {
          const driverId =
            typeof v.driver_id === 'string' ? v.driver_id : null;
          if (driverId && !vehicleByDriverId.has(driverId)) {
            vehicleByDriverId.set(driverId, {
              id: String(v.id || ''),
              vehicle_type_id:
                typeof v.vehicle_type_id === 'string'
                  ? v.vehicle_type_id
                  : null,
              plate_number: String(v.plate_number || ''),
              model_name:
                typeof v.model_name === 'string' ? v.model_name : null,
              is_available: v.is_available !== false,
              updated_at: String(v.updated_at || new Date().toISOString()),
            });
          }
        }
      }

      const mappedRiders: HubRiderRow[] = [];
      if (Array.isArray(driversRes.data)) {
        for (const d of driversRes.data as Array<Record<string, unknown>>) {
          const driverId = String(d.id || '');
          const linkedVehicle = vehicleByDriverId.get(driverId);
          const vtMeta = linkedVehicle?.vehicle_type_id
            ? vehicleTypeMap.get(linkedVehicle.vehicle_type_id)
            : undefined;
          const rawTier = vtMeta?.slug || d.vehicle_type || 'two_wheeler';
          const fleetClassKey = normalizeFleetTierKey(rawTier);

          const rawKycStatus = String(d.kyc_status || '').toLowerCase();
          const kycVerified = Boolean(d.kyc_verified);
          const isActive = d.is_active !== false;
          const resolvedKycStatus: 'pending' | 'verified' | 'suspended' =
            rawKycStatus === 'suspended' || !isActive
              ? 'suspended'
              : rawKycStatus === 'verified' || kycVerified
                ? 'verified'
                : 'pending';

          const driverUpdatedAt = String(
            d.updated_at || linkedVehicle?.updated_at || ''
          );

          mappedRiders.push({
            id: driverId,
            hub_id: typeof d.hub_id === 'string' ? d.hub_id : null,
            profile_id: typeof d.profile_id === 'string' ? d.profile_id : null,
            full_name: String(d.full_name || 'Local Rider').replace(
              /^\[SAMPLE\]\s*/i,
              ''
            ),
            phone: String(d.phone || '—'),
            license_no: String(d.license_no || ''),
            vehicle_type: String(d.vehicle_type || 'two_wheeler'),
            fleetClassKey,
            fleetClassLabel: getFleetTierLabel(fleetClassKey),
            vehicle_reg_no: String(
              linkedVehicle?.plate_number || d.vehicle_reg_no || 'Unassigned'
            ),
            vehicle_id: linkedVehicle?.id || null,
            vehicle_type_id: linkedVehicle?.vehicle_type_id || null,
            vehicle_model: linkedVehicle?.model_name || null,
            kyc_status: resolvedKycStatus,
            kyc_verified: resolvedKycStatus === 'verified',
            is_online: Boolean(d.is_online),
            is_active: isActive && resolvedKycStatus !== 'suspended',
            avg_rating: Number(d.avg_rating || 0),
            rating_count: Number(d.rating_count || 0),
            updated_at: driverUpdatedAt,
          });
        }
      }

      // Sort cleanly by updated_at DESC
      mappedRiders.sort(
        (a, b) =>
          (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0)
      );
      setRiders(mappedRiders);

      const mappedOrders: HubDeliveryOrderItem[] = [];
      if (Array.isArray(ordersRes.data)) {
        for (const o of ordersRes.data as Array<Record<string, unknown>>) {
          const vtId =
            typeof o.vehicle_type_id === 'string' ? o.vehicle_type_id : null;
          const vtMeta = vtId ? vehicleTypeMap.get(vtId) : undefined;
          const fleetClassKey = normalizeFleetTierKey(vtMeta?.slug);

          mappedOrders.push({
            id: String(o.id || ''),
            order_code: String(
              o.order_code || String(o.id || '').slice(0, 8)
            ),
            hub_id: typeof o.hub_id === 'string' ? o.hub_id : null,
            service_mode: normalizeServiceMode(o.service_mode),
            status: String(o.status || 'awaiting_payment'),
            pickup_address: String(o.pickup_address || '—'),
            dropoff_address: String(o.dropoff_address || '—'),
            recipient_name: String(o.recipient_name || 'Recipient'),
            recipient_phone: String(o.recipient_phone || ''),
            sender_phone: String(o.sender_phone || ''),
            distance_km: Number(o.distance_km || 0),
            quoted_fare_inr: Number(o.quoted_fare_inr || 0),
            driver_id: typeof o.driver_id === 'string' ? o.driver_id : null,
            vehicle_id: typeof o.vehicle_id === 'string' ? o.vehicle_id : null,
            vehicle_type_id: vtId,
            fleetClassKey,
            fleetClassLabel: vtMeta?.name || getFleetTierLabel(fleetClassKey),
            pod_storage_path:
              typeof o.pod_storage_path === 'string'
                ? o.pod_storage_path
                : null,
            created_at: String(o.created_at || ''),
            updated_at: String(o.updated_at || o.created_at || ''),
          });
        }
      }
      setOrders(mappedOrders);

      const activeCount = mappedOrders.filter(
        (ord) =>
          !['completed', 'cancelled', 'refunded'].includes(
            ord.status.toLowerCase()
          )
      ).length;
      const onlineDriversCount = mappedRiders.filter(
        (r) => r.is_online && r.is_active
      ).length;

      onActiveOrdersCountChange?.(activeCount);
      onOnlineDriversCountChange?.(onlineDriversCount);
    } finally {
      setLoading(false);
    }
  }, [
    selectedHub.id,
    onActiveOrdersCountChange,
    onOnlineDriversCountChange,
  ]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void loadFleetAndOrders();
      }
    });
    return () => {
      active = false;
    };
  }, [loadFleetAndOrders]);

  const riderById = useMemo(() => {
    const map = new Map<string, HubRiderRow>();
    for (const r of riders) {
      map.set(r.id, r);
    }
    return map;
  }, [riders]);

  const filteredRiders = useMemo(() => {
    const q = riderSearch.trim().toLowerCase();
    return riders.filter((r) => {
      if (riderTierFilter !== 'all' && r.fleetClassKey !== riderTierFilter) {
        return false;
      }
      if (riderStatusFilter === 'online' && !r.is_online) return false;
      if (riderStatusFilter === 'verified' && r.kyc_status !== 'verified') {
        return false;
      }
      if (riderStatusFilter === 'pending' && r.kyc_status !== 'pending') {
        return false;
      }
      if (riderStatusFilter === 'suspended' && r.kyc_status !== 'suspended') {
        return false;
      }
      if (!q) return true;
      return (
        r.full_name.toLowerCase().includes(q) ||
        r.phone.toLowerCase().includes(q) ||
        r.vehicle_reg_no.toLowerCase().includes(q) ||
        r.fleetClassLabel.toLowerCase().includes(q)
      );
    });
  }, [riders, riderTierFilter, riderStatusFilter, riderSearch]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((ord) => {
      const st = ord.status.toLowerCase();
      if (orderStatusFilter === 'awaiting_rider') {
        const isAwaiting =
          !ord.driver_id ||
          ['awaiting_payment', 'payment_submitted', 'escrow_held'].includes(st);
        if (!isAwaiting || ['completed', 'cancelled', 'disputed'].includes(st)) {
          return false;
        }
      } else if (orderStatusFilter === 'in_progress') {
        if (
          ![
            'driver_assigned',
            'picked_up',
            'in_transit',
            'delivered_pending_confirm',
            'return_in_transit',
          ].includes(st)
        ) {
          return false;
        }
      } else if (orderStatusFilter === 'completed') {
        if (st !== 'completed') return false;
      } else if (orderStatusFilter === 'disputed') {
        if (st !== 'disputed' && st !== 'cancelled') return false;
      }

      if (!q) return true;
      const assignedRider = ord.driver_id ? riderById.get(ord.driver_id) : null;
      return (
        ord.order_code.toLowerCase().includes(q) ||
        ord.pickup_address.toLowerCase().includes(q) ||
        ord.dropoff_address.toLowerCase().includes(q) ||
        ord.recipient_name.toLowerCase().includes(q) ||
        ord.recipient_phone.toLowerCase().includes(q) ||
        (assignedRider?.full_name || '').toLowerCase().includes(q)
      );
    });
  }, [orders, orderStatusFilter, orderSearch, riderById]);

  const handleOpenRiderActionModal = (
    rider: HubRiderRow,
    action: 'verify' | 'activate' | 'suspend'
  ) => {
    setRiderActionModal({
      rider,
      action,
      reason:
        action === 'verify'
          ? `KYC & vehicle registration verified for ${selectedHub.name} Pick N Drop fleet.`
          : action === 'activate'
            ? `Reactivated for ${selectedHub.name} Pick N Drop dispatches.`
            : '',
      touched: false,
    });
  };

  const handleExecuteRiderGovernanceAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!riderActionModal) return;

    const { rider, action, reason } = riderActionModal;
    const cleanReason = reason.trim();
    if (cleanReason.length < 4) {
      setRiderActionModal((prev) =>
        prev ? { ...prev, touched: true } : null
      );
      return;
    }

    const ok = await confirm({
      title:
        action === 'verify'
          ? `Verify Rider ${rider.full_name}?`
          : action === 'activate'
            ? `Activate Rider ${rider.full_name}?`
            : `Suspend Rider ${rider.full_name}?`,
      description:
        action === 'suspend'
          ? `${rider.full_name} (${rider.vehicle_reg_no}) will be marked suspended in ${selectedHub.name} and notified with your reason.`
          : `${rider.full_name} (${rider.vehicle_reg_no}) will be marked verified & active for Pick N Drop dispatches in ${selectedHub.name}.`,
      confirmLabel:
        action === 'verify'
          ? 'Confirm Verify'
          : action === 'activate'
            ? 'Confirm Activate'
            : 'Confirm Suspend',
      variant: action === 'suspend' ? 'danger' : 'info',
    });
    if (!ok) return;

    const nextKycStatus: 'verified' | 'suspended' =
      action === 'suspend' ? 'suspended' : 'verified';
    const nextKycVerified = action !== 'suspend';
    const nextActive = action !== 'suspend';
    const nowIso = new Date().toISOString();

    setBusyId(rider.id);
    try {
      if (isSupabaseConfigured()) {
        const { error: driverErr } = await guardWrite(
          supabase
            .from('drivers')
            .update({
              kyc_status: nextKycStatus,
              kyc_verified: nextKycVerified,
              is_active: nextActive,
              is_online: action === 'suspend' ? false : rider.is_online,
              updated_at: nowIso,
            })
            .eq('id', rider.id)
            .eq('hub_id', selectedHub.id)
            .select(),
          'Drivers'
        );
        if (driverErr) throw new Error(driverErr.message);

        if (rider.vehicle_id) {
          await supabase
            .from('vehicles')
            .update({
              is_available: nextActive,
              updated_at: nowIso,
            })
            .eq('id', rider.vehicle_id)
            .eq('hub_id', selectedHub.id);
        }

        if (rider.profile_id) {
          await supabase.from('notifications').insert({
            user_id: rider.profile_id,
            title:
              action === 'suspend'
                ? `Pick N Drop Fleet Status Suspended (${selectedHub.name})`
                : `Pick N Drop Fleet Verified (${selectedHub.name})`,
            message: `${
              action === 'suspend'
                ? 'Your Pick N Drop rider account was paused by your Hub Manager.'
                : 'Your Pick N Drop rider KYC and vehicle were verified by your Hub Manager.'
            } Note: ${cleanReason}`,
            type:
              action === 'suspend'
                ? 'fleet_rider_suspended'
                : 'fleet_rider_verified',
            link: '/workspace/driver',
          });
        }
      }

      setRiders((prev) =>
        prev.map((item) =>
          item.id === rider.id
            ? {
                ...item,
                kyc_status: nextKycStatus,
                kyc_verified: nextKycVerified,
                is_active: nextActive,
                is_online: action === 'suspend' ? false : item.is_online,
                updated_at: nowIso,
              }
            : item
        )
      );

      setRiderActionModal(null);
      emitBadgesRefresh('hub_driver_kyc_updated');
      onDataChanged?.();
      toast.success(
        action === 'suspend'
          ? `Suspended ${rider.full_name} and sent notification.`
          : `Verified & activated ${rider.full_name} for ${selectedHub.name}.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to update rider status.'
      );
    } finally {
      setBusyId(null);
    }
  };

  // Eligible verified active riders for Assign / Reassign modal
  const eligibleRiderOptionsForOrder = useMemo<CustomSelectOption[]>(() => {
    if (!assignModalOrder) return [];
    const matchingTierRiders = riders.filter(
      (r) =>
        r.kyc_status === 'verified' &&
        r.is_active &&
        r.fleetClassKey === assignModalOrder.fleetClassKey
    );
    const otherVerifiedRiders = riders.filter(
      (r) =>
        r.kyc_status === 'verified' &&
        r.is_active &&
        r.fleetClassKey !== assignModalOrder.fleetClassKey
    );

    const options: CustomSelectOption[] = [];
    for (const r of matchingTierRiders) {
      options.push({
        value: r.id,
        label: `${r.full_name} · ${r.vehicle_reg_no} (${r.fleetClassLabel})`,
        description: `${r.is_online ? 'Online Now' : 'Offline'} · ${r.phone}${
          r.rating_count > 0 ? ` · ★ ${r.avg_rating.toFixed(1)}` : ''
        }`,
      });
    }
    for (const r of otherVerifiedRiders) {
      options.push({
        value: r.id,
        label: `${r.full_name} · ${r.vehicle_reg_no} (${r.fleetClassLabel})`,
        description: `Alternate Tier · ${
          r.is_online ? 'Online Now' : 'Offline'
        } · ${r.phone}`,
      });
    }
    return options;
  }, [assignModalOrder, riders]);

  const handleConfirmAssignRider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalOrder || !selectedRiderIdForOrder) return;

    const chosenRider = riderById.get(selectedRiderIdForOrder);
    if (!chosenRider) return;

    setBusyId(assignModalOrder.id);
    try {
      const nextStatus = [
        'awaiting_payment',
        'payment_submitted',
        'escrow_held',
      ].includes(assignModalOrder.status)
        ? 'driver_assigned'
        : assignModalOrder.status;

      const nowIso = new Date().toISOString();

      if (isSupabaseConfigured()) {
        const { error } = await guardWrite(
          supabase
            .from('delivery_orders')
            .update({
              driver_id: chosenRider.id,
              vehicle_id: chosenRider.vehicle_id || null,
              mediator_id: currentUserId || null,
              status: nextStatus,
              updated_at: nowIso,
            })
            .eq('id', assignModalOrder.id)
            .eq('hub_id', selectedHub.id)
            .select(),
          'Delivery orders'
        );
        if (error) throw new Error(error.message);

        if (chosenRider.profile_id) {
          await supabase.from('notifications').insert({
            user_id: chosenRider.profile_id,
            title: `Pick N Drop Dispatch Assigned (${assignModalOrder.order_code})`,
            message: `Hub Manager assigned you to ${assignModalOrder.order_code}: ${assignModalOrder.pickup_address} → ${assignModalOrder.dropoff_address}.`,
            type: 'delivery_order_assigned',
            link: '/workspace/driver',
          });
        }
      }

      setOrders((prev) =>
        prev.map((o) =>
          o.id === assignModalOrder.id
            ? {
                ...o,
                driver_id: chosenRider.id,
                vehicle_id: chosenRider.vehicle_id || null,
                status: nextStatus,
                updated_at: nowIso,
              }
            : o
        )
      );

      setAssignModalOrder(null);
      setSelectedRiderIdForOrder('');
      emitBadgesRefresh('hub_delivery_order_assigned');
      onDataChanged?.();
      toast.success(
        `Assigned ${chosenRider.full_name} (${chosenRider.vehicle_reg_no}) to order ${assignModalOrder.order_code}.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to assign rider.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleInspectDeliveryPhoto = async (order: HubDeliveryOrderItem) => {
    if (!order.pod_storage_path) return;
    setBusyId(`pod:${order.id}`);
    try {
      const signed = await getSignedPodUrl(order.pod_storage_path, 300);
      if (!signed) {
        toast.error('Could not generate delivery photo preview link.');
        return;
      }
      setPodPreviewModal({
        orderCode: order.order_code,
        signedUrl: signed,
        pickupAddress: order.pickup_address,
        dropoffAddress: order.dropoff_address,
      });
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Unable to open delivery photo preview.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const awaitingRiderOrdersCount = useMemo(
    () =>
      orders.filter(
        (o) =>
          !o.driver_id &&
          !['completed', 'cancelled', 'disputed'].includes(
            o.status.toLowerCase()
          )
      ).length,
    [orders]
  );

  return (
    <div
      data-testid="hub-manager-panel-pnd-fleet"
      className="space-y-4 w-full min-w-0 max-w-full overflow-x-hidden"
    >
      {/* Top 3-Pill Switcher + Refresh */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="hub-pnd-tab-riders"
            onClick={() => setActiveSubTab('riders')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold border transition-colors cursor-pointer ${
              activeSubTab === 'riders'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent shadow-2xs'
                : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <Truck className="h-3.5 w-3.5 shrink-0" />
            <span>Local Riders &amp; Fleet (5 Tiers)</span>
            <span
              className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-md px-1 text-[10px] font-extrabold tabular-nums ${
                activeSubTab === 'riders'
                  ? 'bg-white/20 text-[var(--btn-primary-fg)]'
                  : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
              }`}
            >
              {riders.length}
            </span>
          </button>

          <button
            type="button"
            data-testid="hub-pnd-tab-orders"
            onClick={() => setActiveSubTab('orders')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold border transition-colors cursor-pointer ${
              activeSubTab === 'orders'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent shadow-2xs'
                : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <Package className="h-3.5 w-3.5 shrink-0" />
            <span>Live Hub Pick N Drop Orders</span>
            {awaitingRiderOrdersCount > 0 ? (
              <span
                className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-md px-1 text-[10px] font-extrabold tabular-nums ${
                  activeSubTab === 'orders'
                    ? 'bg-white/20 text-[var(--btn-primary-fg)]'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {awaitingRiderOrdersCount}
              </span>
            ) : (
              <span
                className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-md px-1 text-[10px] font-extrabold tabular-nums ${
                  activeSubTab === 'orders'
                    ? 'bg-white/20 text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                }`}
              >
                {orders.length}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="hub-pnd-tab-rates"
            onClick={() => setActiveSubTab('rates')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold border transition-colors cursor-pointer ${
              activeSubTab === 'rates'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent shadow-2xs'
                : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span>Hub Rates</span>
            <span
              className={`inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${
                activeSubTab === 'rates'
                  ? 'bg-white/20 text-[var(--btn-primary-fg)]'
                  : canEditRates || isSuperAdmin
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
              }`}
            >
              {canEditRates || isSuperAdmin ? 'Editable' : 'Read-Only'}
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadFleetAndOrders()}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer disabled:opacity-50 self-end sm:self-auto"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* =====================================================================
          PILL 1: LOCAL RIDERS & FLEET (5 TIERS)
          ===================================================================== */}
      {activeSubTab === 'riders' && (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5 shadow-2xs">
          {/* 1-Line Scope Helper Banner */}
          <div className="flex items-start gap-2 rounded-xl border border-sky-500/25 bg-sky-500/8 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
            <Info className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400 mt-0.5" />
            <span>
              On-demand Pick N Drop riders only. Scheduled inter-city buses and
              charters are managed by Listing Owners under{' '}
              <strong>Verticals Desk → Bookings &amp; Stays</strong>.
            </span>
          </div>

          {/* Filter Toolbar: 5 Fleet Class Pills + Status Select + Search */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {FLEET_TIER_PILLS.map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  data-testid={`hub-rider-tier-filter-${tier.id}`}
                  onClick={() => setRiderTierFilter(tier.id)}
                  className={`h-8 rounded-lg px-2.5 text-xs font-bold border transition-colors cursor-pointer ${
                    riderTierFilter === tier.id
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent'
                      : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  {tier.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:w-56 min-w-[180px]">
                <Search className="h-3.5 w-3.5 text-[var(--ps-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={riderSearch}
                  onChange={(e) => setRiderSearch(e.target.value)}
                  placeholder="Search rider name, phone, reg no…"
                  data-testid="hub-rider-search-input"
                  className="w-full h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>

              <div className="w-40">
                <CustomSelectModal
                  options={RIDER_STATUS_OPTIONS}
                  value={riderStatusFilter}
                  onChange={(v) => setRiderStatusFilter(v as RiderStatusFilter)}
                  placeholder="Filter status"
                  testId="hub-rider-status-filter"
                  className="[&>button]:min-h-[32px] [&>button]:h-8 [&>button]:py-1"
                />
              </div>
            </div>
          </div>

          {loading ? (
            <div className="space-y-2 py-2">
              <div className="dd-shimmer h-16 w-full rounded-xl border border-[var(--ps-border)]" />
              <div className="dd-shimmer h-16 w-full rounded-xl border border-[var(--ps-border)]" />
            </div>
          ) : filteredRiders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No local Pick N Drop riders match the selected filter in{' '}
              {selectedHub.name}.
            </div>
          ) : (
            <ResponsiveTableScroll stackOnMobile>
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--ps-border)] text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <th className="py-2.5 pr-3">Rider Name &amp; Phone</th>
                    <th className="py-2.5 pr-3">Fleet Class</th>
                    <th className="py-2.5 pr-3">Vehicle Reg No</th>
                    <th className="py-2.5 pr-3">Availability &amp; KYC</th>
                    <th className="py-2.5 pr-3">Rating</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ps-border)]/70">
                  {filteredRiders.map((rider) => {
                    const isBusy = busyId === rider.id;
                    return (
                      <tr
                        key={rider.id}
                        data-testid={`hub-rider-row-${rider.id}`}
                        className="hover:bg-[var(--ps-bg)]/50"
                      >
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                                rider.is_online && rider.is_active
                                  ? 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.65)]'
                                  : 'bg-slate-400 dark:bg-slate-600'
                              }`}
                              title={
                                rider.is_online && rider.is_active
                                  ? 'Online now'
                                  : 'Offline'
                              }
                            />
                            <div>
                              <p className="font-bold text-[var(--ps-text)]">
                                {rider.full_name}
                              </p>
                              <p className="text-[11px] text-[var(--ps-text-muted)] font-mono">
                                {rider.phone}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="py-2.5 pr-3">
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${getFleetTierBadgeStyle(
                              rider.fleetClassKey
                            )}`}
                          >
                            {rider.fleetClassLabel}
                          </span>
                        </td>

                        <td className="py-2.5 pr-3">
                          <span className="font-mono font-bold text-[var(--ps-text)]">
                            {rider.vehicle_reg_no}
                          </span>
                          {rider.vehicle_model && (
                            <p className="text-[10px] text-[var(--ps-text-muted)]">
                              {rider.vehicle_model}
                            </p>
                          )}
                        </td>

                        <td className="py-2.5 pr-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                rider.kyc_status === 'verified'
                                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                  : rider.kyc_status === 'suspended'
                                    ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                    : 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {rider.kyc_status}
                            </span>
                            <span
                              className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                                rider.is_online && rider.is_active
                                  ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                                  : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                              }`}
                            >
                              {rider.is_online && rider.is_active
                                ? 'Online'
                                : 'Offline'}
                            </span>
                          </div>
                        </td>

                        <td className="py-2.5 pr-3">
                          {rider.rating_count > 0 ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                              <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                              <span>{rider.avg_rating.toFixed(1)}</span>
                              <span className="text-[10px] opacity-80">
                                ({rider.rating_count})
                              </span>
                            </span>
                          ) : (
                            <span className="text-[11px] text-[var(--ps-text-muted)]">
                              New rider
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {rider.kyc_status === 'pending' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                data-testid={`hub-rider-verify-btn-${rider.id}`}
                                onClick={() =>
                                  handleOpenRiderActionModal(rider, 'verify')
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                              >
                                <ShieldCheck className="h-3.5 w-3.5" />
                                <span>Verify</span>
                              </button>
                            )}

                            {rider.kyc_status === 'suspended' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                data-testid={`hub-rider-activate-btn-${rider.id}`}
                                onClick={() =>
                                  handleOpenRiderActionModal(rider, 'activate')
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>Activate</span>
                              </button>
                            )}

                            {rider.kyc_status !== 'suspended' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                data-testid={`hub-rider-suspend-btn-${rider.id}`}
                                onClick={() =>
                                  handleOpenRiderActionModal(rider, 'suspend')
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
                              >
                                <PauseCircle className="h-3.5 w-3.5" />
                                <span>Suspend</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ResponsiveTableScroll>
          )}
        </div>
      )}

      {/* =====================================================================
          PILL 2: LIVE HUB PICK N DROP ORDERS (Zero OTP Secrets Access)
          ===================================================================== */}
      {activeSubTab === 'orders' && (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${orders.length})` },
                  {
                    id: 'awaiting_rider',
                    label: `Awaiting Rider (${awaitingRiderOrdersCount})`,
                  },
                  { id: 'in_progress', label: 'In Progress' },
                  { id: 'completed', label: 'Completed' },
                  { id: 'disputed', label: 'Disputed' },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  data-testid={`hub-pnd-order-filter-${pill.id}`}
                  onClick={() => setOrderStatusFilter(pill.id)}
                  className={`h-8 rounded-lg px-2.5 text-xs font-bold border transition-colors cursor-pointer ${
                    orderStatusFilter === pill.id
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent'
                      : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="relative sm:w-64">
              <Search className="h-3.5 w-3.5 text-[var(--ps-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Search order code, address, recipient…"
                data-testid="hub-pnd-order-search-input"
                className="w-full h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>
          </div>

          {loading ? (
            <div className="space-y-2 py-2">
              <div className="dd-shimmer h-20 w-full rounded-xl border border-[var(--ps-border)]" />
              <div className="dd-shimmer h-20 w-full rounded-xl border border-[var(--ps-border)]" />
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No Pick N Drop orders match this filter in {selectedHub.name}.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredOrders.map((order) => {
                const modeMeta = getServiceModeBadge(order.service_mode);
                const ModeIcon = modeMeta.Icon;
                const statusMeta = formatOrderStatusLabel(order.status);
                const assignedRider = order.driver_id
                  ? riderById.get(order.driver_id)
                  : null;
                const isPodBusy = busyId === `pod:${order.id}`;

                return (
                  <div
                    key={order.id}
                    data-testid={`hub-pnd-order-card-${order.order_code}`}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-extrabold text-[var(--ps-text)]">
                          {order.order_code}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${modeMeta.className}`}
                        >
                          <ModeIcon className="h-3 w-3" />
                          <span>{modeMeta.label}</span>
                        </span>
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${getFleetTierBadgeStyle(
                            order.fleetClassKey
                          )}`}
                        >
                          {order.fleetClassLabel}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums">
                          ₹
                          {Math.round(order.quoted_fare_inr).toLocaleString(
                            'en-IN'
                          )}
                        </span>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-xs text-[var(--ps-text)]">
                        <span className="inline-flex items-center gap-1 min-w-0">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          <span className="truncate font-semibold">
                            {order.pickup_address}
                          </span>
                        </span>
                        <span className="text-[var(--ps-text-muted)] hidden sm:inline">
                          →
                        </span>
                        <span className="inline-flex items-center gap-1 min-w-0">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                          <span className="truncate font-semibold">
                            {order.dropoff_address}
                          </span>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--ps-text-muted)]">
                        <span>
                          Recipient:{' '}
                          <strong className="text-[var(--ps-text)]">
                            {order.recipient_name}
                          </strong>
                          {order.recipient_phone
                            ? ` (${order.recipient_phone})`
                            : ''}
                        </span>
                        <span>
                          Assigned Rider:{' '}
                          {assignedRider ? (
                            <strong className="text-[var(--ps-text)]">
                              {assignedRider.full_name} (
                              {assignedRider.vehicle_reg_no})
                            </strong>
                          ) : (
                            <strong className="text-amber-700 dark:text-amber-300">
                              Unassigned
                            </strong>
                          )}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {order.pod_storage_path && (
                        <button
                          type="button"
                          disabled={isPodBusy}
                          data-testid={`hub-pnd-inspect-pod-${order.order_code}`}
                          onClick={() => void handleInspectDeliveryPhoto(order)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 text-xs font-bold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 cursor-pointer disabled:opacity-50"
                        >
                          {isPodBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                          <span>Inspect Delivery Photo</span>
                        </button>
                      )}

                      {!['completed', 'cancelled'].includes(
                        order.status.toLowerCase()
                      ) && (
                        <button
                          type="button"
                          data-testid={`hub-pnd-assign-rider-btn-${order.order_code}`}
                          onClick={() => {
                            setAssignModalOrder(order);
                            setSelectedRiderIdForOrder(order.driver_id || '');
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3 text-xs font-bold text-[var(--btn-primary-fg)] shadow-2xs hover:opacity-95 cursor-pointer"
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>
                            {order.driver_id
                              ? 'Reassign Rider'
                              : 'Assign Rider'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          PILL 3: HUB RATES (Editable if canEditRates || isSuperAdmin, else Read-Only)
          ===================================================================== */}
      {activeSubTab === 'rates' && (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs">
          <HubFleetModesPanel
            hubId={selectedHub.id}
            hubName={selectedHub.name}
            canEditRates={canEditRates || isSuperAdmin}
          />
        </div>
      )}

      {/* =====================================================================
          MODAL 1: Rider Verify / Activate / Suspend Reason Modal
          ===================================================================== */}
      {isHydrated &&
        riderActionModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[94] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hub-rider-action-modal-title"
          >
            <form
              onSubmit={(e) => void handleExecuteRiderGovernanceAction(e)}
              className="w-full max-w-md rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 shadow-2xl space-y-4 overscroll-contain"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      riderActionModal.action === 'suspend'
                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {riderActionModal.action === 'suspend' ? (
                      <ShieldAlert className="h-5 w-5" />
                    ) : (
                      <ShieldCheck className="h-5 w-5" />
                    )}
                  </span>
                  <div>
                    <h3
                      id="hub-rider-action-modal-title"
                      className="text-sm font-bold text-[var(--ps-text)]"
                    >
                      {riderActionModal.action === 'verify'
                        ? `Verify Rider — ${riderActionModal.rider.full_name}`
                        : riderActionModal.action === 'activate'
                          ? `Activate Rider — ${riderActionModal.rider.full_name}`
                          : `Suspend Rider — ${riderActionModal.rider.full_name}`}
                    </h3>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      {riderActionModal.rider.fleetClassLabel} ·{' '}
                      {riderActionModal.rider.vehicle_reg_no}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setRiderActionModal(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Moderation Note (Sent to Rider) *
                </label>
                <textarea
                  rows={3}
                  value={riderActionModal.reason}
                  onChange={(e) =>
                    setRiderActionModal((prev) =>
                      prev
                        ? { ...prev, reason: e.target.value, touched: true }
                        : null
                    )
                  }
                  onBlur={() =>
                    setRiderActionModal((prev) =>
                      prev ? { ...prev, touched: true } : null
                    )
                  }
                  placeholder={
                    riderActionModal.action === 'suspend'
                      ? 'Specify reason for suspending this rider (e.g. RC expired, repeated customer complaints)…'
                      : 'Verification note sent to rider…'
                  }
                  className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
                {riderActionModal.touched &&
                  riderActionModal.reason.trim().length < 4 && (
                    <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                      <AlertCircle className="h-3 w-3" />
                      <span>Please enter at least 4 characters.</span>
                    </p>
                  )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRiderActionModal(null)}
                  className="h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === riderActionModal.rider.id}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50 ${
                    riderActionModal.action === 'suspend'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {busyId === riderActionModal.rider.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {riderActionModal.action === 'verify'
                      ? 'Verify & Notify'
                      : riderActionModal.action === 'activate'
                        ? 'Activate & Notify'
                        : 'Suspend & Notify'}
                  </span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* =====================================================================
          MODAL 2: Assign / Reassign Verified Rider Modal
          ===================================================================== */}
      {isHydrated &&
        assignModalOrder &&
        createPortal(
          <div
            className="fixed inset-0 z-[94] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hub-assign-rider-modal-title"
          >
            <form
              onSubmit={(e) => void handleConfirmAssignRider(e)}
              className="w-full max-w-md rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 shadow-2xl space-y-4 overscroll-contain"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3
                    id="hub-assign-rider-modal-title"
                    className="text-sm font-bold text-[var(--ps-text)]"
                  >
                    {assignModalOrder.driver_id
                      ? `Reassign Rider — ${assignModalOrder.order_code}`
                      : `Assign Rider — ${assignModalOrder.order_code}`}
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Required Fleet Class:{' '}
                    <strong>{assignModalOrder.fleetClassLabel}</strong> · Fare ₹
                    {Math.round(
                      assignModalOrder.quoted_fare_inr
                    ).toLocaleString('en-IN')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAssignModalOrder(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs space-y-1">
                <p className="text-[var(--ps-text)]">
                  <strong>Pickup:</strong> {assignModalOrder.pickup_address}
                </p>
                <p className="text-[var(--ps-text)]">
                  <strong>Dropoff:</strong> {assignModalOrder.dropoff_address}
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Select Verified Active Rider in {selectedHub.name}
                </label>
                {eligibleRiderOptionsForOrder.length === 0 ? (
                  <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                    No verified active riders found in {selectedHub.name}. Verify
                    a rider under Local Riders &amp; Fleet first.
                  </p>
                ) : (
                  <CustomSelectModal
                    options={eligibleRiderOptionsForOrder}
                    value={selectedRiderIdForOrder}
                    onChange={setSelectedRiderIdForOrder}
                    placeholder="Choose verified rider…"
                    testId="hub-assign-order-rider-select"
                  />
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAssignModalOrder(null)}
                  className="h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    !selectedRiderIdForOrder || busyId === assignModalOrder.id
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 cursor-pointer disabled:opacity-50"
                >
                  {busyId === assignModalOrder.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <UserCheck className="h-3.5 w-3.5" />
                  )}
                  <span>Confirm Dispatch</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* =====================================================================
          MODAL 3: In-App Delivery Photo (POD) Preview Modal (In-App Portal)
          ===================================================================== */}
      {isHydrated &&
        podPreviewModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hub-pod-preview-modal-title"
          >
            <div className="w-full max-w-lg rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xl space-y-3 overscroll-contain">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3
                      id="hub-pod-preview-modal-title"
                      className="text-sm font-bold text-[var(--ps-text)]"
                    >
                      Delivery Handover Photo — {podPreviewModal.orderCode}
                    </h3>
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                      <Lock className="h-2.5 w-2.5" />
                      <span>Private · Link expires in 5 mins</span>
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                    {podPreviewModal.pickupAddress} →{' '}
                    {podPreviewModal.dropoffAddress}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPodPreviewModal(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="overflow-hidden rounded-xl border border-[var(--ps-border)] bg-black/90 flex items-center justify-center max-h-[65vh]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={podPreviewModal.signedUrl}
                  alt={`Proof of delivery for ${podPreviewModal.orderCode}`}
                  className="max-h-[62vh] w-auto object-contain"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[var(--ps-text-muted)]">
                  Auto-purged after 48 hours under private delivery storage
                  policy.
                </span>
                <button
                  type="button"
                  onClick={() => setPodPreviewModal(null)}
                  className="h-8 rounded-lg bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer"
                >
                  Close Preview
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {confirmDialog}
    </div>
  );
}
