'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  Armchair,
  Bus,
  Calendar,
  Compass,
  Edit3,
  ExternalLink,
  IndianRupee,
  LifeBuoy,
  MapPin,
  Maximize2,
  Minimize2,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Route,
  Search,
  ShieldCheck,
  Ticket,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import type { OwnedVehicleSummary } from '@/lib/auth/owner-entity-guard';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  formatClockTime12h,
  normalizeSeatMatrix,
  type SeatMatrixCell,
} from '@/lib/bookings/bus-types';
import {
  getActiveTiersFromCells,
  normalizeSeatTier,
  SEAT_TIER_META,
} from '@/lib/vehicles/seat-pricing';
import { EntityMiniWorkspaceShell } from '@/components/workspaces/owner/EntityMiniWorkspaceShell';
import { OwnerBusRoutesManager } from '@/components/workspaces/bookings/OwnerBusRoutesManager';
import { VehicleFleetCalendarManager } from '@/components/workspaces/VehicleFleetCalendarManager';
import { LiveTripBroadcastButton } from '@/components/workspaces/shared/LiveTripBroadcastButton';
import {
  TicketStubPrintModal,
  type TicketStubData,
} from '@/components/vehicles/TicketStubPrintModal';
import { ShareSheetModal } from '@/components/ui/ShareSheetModal';
import { ActionMenuDropdown } from '@/components/ui/ActionMenuDropdown';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { FormModal } from '@/components/ui/FormModal';
import {
  Panorama360Viewer,
  type PublicPanorama360Scene,
} from '@/components/verticals/Panorama360Viewer';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import type { ScrollableTabItem } from '@/components/ui/ScrollableTabRail';

type VehicleMiniTab = 'today' | 'routes' | 'seatmap' | 'charters' | 'ledger';
type VehicleCrewRole = 'vehicle_driver' | 'conductor' | 'station_manager';

const CREW_ROLE_LABELS: Record<VehicleCrewRole, string> = {
  vehicle_driver: 'Bus / Vehicle Driver',
  conductor: 'Conductor',
  station_manager: 'Station Manager',
};

function cleanCrewDisplayName(raw: string | null | undefined): string {
  return (
    String(raw || '')
      .replace(/\s*\(Shop Cashier\)\s*/gi, '')
      .trim() || 'Team Member'
  );
}

interface TodayScheduleRow {
  id: string;
  route_id: string;
  travel_date: string;
  departure_time: string;
  arrival_time: string | null;
  status: string;
  total_seats: number;
  fare_inr: number;
  driver_user_id?: string | null;
  driver_name?: string | null;
  route_name?: string;
  booked_count?: number;
  is_return?: boolean;
}

interface VehicleTicketRow {
  id: string;
  booking_code: string;
  passenger_name: string;
  seat_numbers: string[];
  seat_count: number;
  total_fare_inr: number;
  paid_inr: number;
  status: string;
  booking_source: string;
  offline_payment_method: string | null;
  counter_commission_inr: number;
  counter_settlement_status: string;
  travel_date_snapshot: string | null;
  departure_time_snapshot: string | null;
  route_name_snapshot: string | null;
  boarding_point: string | null;
  dropping_point: string | null;
}

interface VehicleMetaRow {
  payment_policy: string | null;
  fixed_token_inr: number | null;
  advance_percent: number | null;
  features: string[];
  image_urls: string[];
  panorama_url: string | null;
  panorama_360_urls: unknown[];
  default_driver_user_id: string | null;
}

interface StaffDelegationRow {
  id: string;
  staff_id: string | null;
  staff_name: string | null;
  staff_email: string | null;
  status: string;
  vehicle_listing_id: string | null;
  vehicle_crew_role: string | null;
}

function getTodayIstYmd(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function formatHumanDate(ymd: string | null | undefined): string {
  const s = String(ymd || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || '';
  const dt = new Date(`${s}T00:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return s;
  return dt.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

function isOvernightArrival(dep: string, arr: string | null): boolean {
  if (!arr || !dep) return false;
  const toMins = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
  };
  const dm = toMins(dep);
  const am = toMins(arr);
  return dm >= 0 && am >= 0 && am < dm;
}

function formatPaymentPolicyLabel(meta: VehicleMetaRow | null): string {
  const pol = String(meta?.payment_policy || '').toLowerCase();
  if (pol === 'fixed_token_plus_cash') {
    const amt = Number(meta?.fixed_token_inr || 0);
    return amt > 0 ? `₹${amt.toLocaleString('en-IN')} Token + Counter Cash` : 'Fixed Token + Counter Cash';
  }
  if (pol === 'percentage_escrow') {
    const pct = Number(meta?.advance_percent || 20);
    return `${pct}% Protected UPI Advance`;
  }
  if (pol === 'full_upi' || pol === 'full_upfront') return '100% Protected UPI';
  if (pol === 'pay_at_counter' || pol === 'offline_cash') return 'Pay at Counter / Cash';
  return 'Default Hub Policy';
}

export interface VehicleMiniWorkspaceClientProps {
  vehicle: OwnedVehicleSummary;
  siblingVehicles: Array<{
    id: string;
    title: string;
    vehicle_reg_no: string | null;
    booking_mode: string | null;
    stand_locality: string | null;
  }>;
}

export function VehicleMiniWorkspaceClient({
  vehicle,
  siblingVehicles,
}: VehicleMiniWorkspaceClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const mode = String(vehicle.booking_mode || 'full_vehicle').toLowerCase();
  const supportsCharter = mode === 'full_vehicle' || mode === 'both';

  const tabs = useMemo<ReadonlyArray<ScrollableTabItem<VehicleMiniTab>>>(() => {
    const list: ScrollableTabItem<VehicleMiniTab>[] = [
      { id: 'today', label: 'Today & Live', icon: Activity, testId: 'veh-tab-today' },
      { id: 'routes', label: 'Routes & Departures', icon: Route, testId: 'veh-tab-routes' },
      { id: 'seatmap', label: 'Seat Map & Profile', icon: Armchair, testId: 'veh-tab-seatmap' },
    ];
    if (supportsCharter) {
      list.push({
        id: 'charters',
        label: 'Charters & Blocks',
        icon: Calendar,
        testId: 'veh-tab-charters',
      });
    }
    list.push({
      id: 'ledger',
      label: 'Tickets, Staff & Money',
      icon: Wallet,
      testId: 'veh-tab-ledger',
    });
    return list;
  }, [supportsCharter]);

  const initialTabParam = searchParams.get('tab') as VehicleMiniTab | null;
  const resolvedInitialTab: VehicleMiniTab =
    initialTabParam && tabs.some((t) => t.id === initialTabParam)
      ? initialTabParam
      : 'today';

  const isHydrated = useHydrated();
  const [activeTab, setActiveTab] = useState<VehicleMiniTab>(resolvedInitialTab);
  const [isActive, setIsActive] = useState<boolean>(vehicle.is_active);
  const [shareOpen, setShareOpen] = useState(searchParams.get('openQr') === '1');
  const [editTrigger, setEditTrigger] = useState<{ nonce: number; step: 1 | 2 | 3 | 4 } | null>(
    null
  );
  const [stubTicket, setStubTicket] = useState<TicketStubData | null>(null);
  const [ticketSegment, setTicketSegment] = useState<'upcoming' | 'past'>('upcoming');
  const [ticketSearch, setTicketSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [isExpandedPreview, setIsExpandedPreview] = useState(false);
  const [preview360Open, setPreview360Open] = useState(false);
  const [driftedUnbookedCount, setDriftedUnbookedCount] = useState(0);
  const [isSyncingSeats, setIsSyncingSeats] = useState(false);
  const [isSavingDefaultDriver, setIsSavingDefaultDriver] = useState(false);
  const [crewRoleModal, setCrewRoleModal] = useState<{
    delegationId: string;
    name: string;
    role: VehicleCrewRole;
  } | null>(null);
  const [isSavingCrewRole, setIsSavingCrewRole] = useState(false);

  useModalLock(preview360Open, () => setPreview360Open(false));

  const [todaySchedules, setTodaySchedules] = useState<TodayScheduleRow[]>([]);
  const [activeCorridorsCount, setActiveCorridorsCount] = useState(0);
  const [upcomingBookedSeats, setUpcomingBookedSeats] = useState(0);
  const [pendingStopsCount, setPendingStopsCount] = useState(0);
  const [activeChartersCount, setActiveChartersCount] = useState(0);
  const [tickets, setTickets] = useState<VehicleTicketRow[]>([]);
  const [vehMeta, setVehMeta] = useState<VehicleMetaRow | null>(null);
  const [staffRows, setStaffRows] = useState<StaffDelegationRow[]>([]);

  const todayYmd = useMemo(() => getTodayIstYmd(), []);

  const openEditAtStep = useCallback((step: 1 | 2 | 3 | 4) => {
    setEditTrigger({ nonce: Date.now(), step });
  }, []);

  const loadSnapshot = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [schedRes, ticketsRes, chartersRes, assignRes, metaRes, staffRes] = await Promise.all([
        supabase
          .from('bus_schedules')
          .select('id, route_id, travel_date, departure_time, arrival_time, status, total_seats, fare_inr, driver_user_id, driver_name')
          .eq('vehicle_listing_id', vehicle.id)
          .is('archived_at', null)
          .gte('travel_date', todayYmd)
          .order('travel_date', { ascending: true })
          .order('departure_time', { ascending: true })
          .limit(30),
        supabase
          .from('bus_ticket_bookings')
          .select(
            'id, schedule_id, booking_code, passenger_name, seat_numbers, seat_count, total_fare_inr, status, booking_source, offline_payment_method, counter_commission_inr, counter_settlement_status, travel_date_snapshot, departure_time_snapshot, route_name_snapshot, boarding_point, dropping_point'
          )
          .eq('vehicle_listing_id', vehicle.id)
          .order('created_at', { ascending: false })
          .limit(80),
        supportsCharter
          ? supabase
              .from('vehicle_bookings')
              .select('id, status')
              .eq('vehicle_listing_id', vehicle.id)
              .in('status', ['pending', 'confirmed', 'active'])
          : Promise.resolve({ data: [] }),
        supabase
          .from('vehicle_route_assignments')
          .select('route_id')
          .eq('vehicle_listing_id', vehicle.id)
          .eq('is_active', true),
        supabase
          .from('vehicle_listings')
          .select(
            'payment_policy, fixed_token_inr, advance_percent, features, image_urls, panorama_url, panorama_360_urls, default_driver_user_id'
          )
          .eq('id', vehicle.id)
          .maybeSingle(),
        supabase
          .from('staff_delegations')
          .select('id, staff_id, staff_name, staff_email, status, vehicle_listing_id, vehicle_crew_role')
          .eq('owner_id', vehicle.owner_id)
          .in('status', ['active', 'accepted', 'pending', 'invited'])
          .limit(30),
      ]);

      // Meta row
      if (metaRes.data) {
        const m = metaRes.data as Record<string, unknown>;
        setVehMeta({
          payment_policy: m.payment_policy ? String(m.payment_policy) : null,
          fixed_token_inr: m.fixed_token_inr != null ? Number(m.fixed_token_inr) : null,
          advance_percent: m.advance_percent != null ? Number(m.advance_percent) : null,
          features: Array.isArray(m.features) ? m.features.map(String) : [],
          image_urls: Array.isArray(m.image_urls) ? m.image_urls.map(String) : [],
          panorama_url: m.panorama_url ? String(m.panorama_url) : null,
          panorama_360_urls: Array.isArray(m.panorama_360_urls) ? m.panorama_360_urls : [],
          default_driver_user_id: m.default_driver_user_id ? String(m.default_driver_user_id) : null,
        });
      }

      // Compute drifted upcoming unbooked schedules vs live physical matrix count
      const expectedSeatCount = normalizeSeatMatrix(vehicle.seat_matrix_json, 0).filter(
        (c) => c.cell_type === 'seat'
      ).length;
      const bookedScheduleIds = new Set(
        ((ticketsRes.data || []) as Array<Record<string, unknown>>)
          .filter((t) => !['cancelled', 'no_show'].includes(String(t.status || '')))
          .map((t) => String(t.schedule_id || ''))
          .filter(Boolean)
      );
      if (expectedSeatCount > 0) {
        const rawSchedList = (schedRes.data || []) as TodayScheduleRow[];
        const drifted = rawSchedList.filter(
          (s) =>
            !['completed', 'cancelled'].includes(s.status) &&
            !bookedScheduleIds.has(s.id) &&
            Number(s.total_seats || 0) !== expectedSeatCount
        );
        setDriftedUnbookedCount(drifted.length);
      } else {
        setDriftedUnbookedCount(0);
      }

      // Active corridors count (group linked outbound+return pairs cleanly)
      const assignedIds = ((assignRes.data || []) as Array<{ route_id: string }>).map((r) =>
        String(r.route_id)
      );
      if (assignedIds.length > 0) {
        const { data: rtMeta } = await supabase
          .from('bus_routes')
          .select('id, return_route_id, archived_at')
          .in('id', assignedIds);
        const liveRows = ((rtMeta || []) as Array<{ id: string; return_route_id: string | null; archived_at: string | null }>).filter(
          (r) => !r.archived_at
        );
        const seen = new Set<string>();
        let corCount = 0;
        for (const r of liveRows) {
          if (seen.has(r.id)) continue;
          seen.add(r.id);
          if (r.return_route_id) seen.add(r.return_route_id);
          corCount += 1;
        }
        setActiveCorridorsCount(corCount);
      } else {
        setActiveCorridorsCount(0);
      }

      const rawScheds = (schedRes.data || []) as TodayScheduleRow[];
      const todayRows = rawScheds.filter((s) => s.travel_date === todayYmd);

      const ticketRows = ((ticketsRes.data || []) as Array<Record<string, unknown>>).map((t) => ({
        id: String(t.id),
        booking_code: String(t.booking_code || ''),
        passenger_name: String(t.passenger_name || 'Passenger'),
        seat_numbers: Array.isArray(t.seat_numbers) ? t.seat_numbers.map(String) : [],
        seat_count: Number(t.seat_count || 1),
        total_fare_inr: Number(t.total_fare_inr || 0),
        paid_inr: Number(t.total_fare_inr || 0),
        status: String(t.status || 'confirmed'),
        booking_source: String(t.booking_source || 'online'),
        offline_payment_method: t.offline_payment_method ? String(t.offline_payment_method) : null,
        counter_commission_inr: Number(t.counter_commission_inr || 0),
        counter_settlement_status: String(t.counter_settlement_status || 'not_applicable'),
        travel_date_snapshot: t.travel_date_snapshot ? String(t.travel_date_snapshot) : null,
        departure_time_snapshot: t.departure_time_snapshot ? String(t.departure_time_snapshot) : null,
        route_name_snapshot: t.route_name_snapshot ? String(t.route_name_snapshot) : null,
        boarding_point: t.boarding_point ? String(t.boarding_point) : null,
        dropping_point: t.dropping_point ? String(t.dropping_point) : null,
      }));
      setTickets(ticketRows);

      if (todayRows.length > 0) {
        const routeIds = Array.from(new Set(todayRows.map((s) => s.route_id)));
        const { data: rtRows } = await supabase
          .from('bus_routes')
          .select('id, route_name')
          .in('id', routeIds);
        const rtMap = new Map(
          ((rtRows || []) as Array<{ id: string; route_name: string }>).map((r) => [
            r.id,
            r.route_name,
          ])
        );
        const bookedTodayMap = new Map<string, number>();
        for (const t of ticketRows) {
          if (['cancelled', 'no_show'].includes(t.status)) continue;
          if (t.travel_date_snapshot === todayYmd) {
            const key = String(t.departure_time_snapshot || '').slice(0, 5);
            bookedTodayMap.set(key, (bookedTodayMap.get(key) || 0) + (t.seat_numbers.length || t.seat_count));
          }
        }
        setTodaySchedules(
          todayRows.map((s) => {
            const rName = rtMap.get(s.route_id) || 'Scheduled Route';
            const depKey = String(s.departure_time || '').slice(0, 5);
            return {
              ...s,
              route_name: rName,
              booked_count: bookedTodayMap.get(depKey) || 0,
              is_return: /\(return\)/i.test(rName),
            };
          })
        );
      } else {
        setTodaySchedules([]);
      }

      const activeUpcomingSeats = ticketRows
        .filter(
          (t) =>
            ['confirmed', 'boarded'].includes(t.status) &&
            (!t.travel_date_snapshot || t.travel_date_snapshot >= todayYmd)
        )
        .reduce((acc, t) => acc + t.seat_count, 0);
      setUpcomingBookedSeats(activeUpcomingSeats);

      if (rawScheds.length > 0) {
        try {
          const { data: stopsData } = await supabase.rpc('get_schedules_custom_stop_counts', {
            p_schedule_ids: rawScheds.slice(0, 20).map((s) => s.id),
          });
          if (Array.isArray(stopsData)) {
            const totalPending = (stopsData as Array<{ pending_pickups?: number; pending_dropoffs?: number }>).reduce(
              (acc, r) => acc + Number(r.pending_pickups || 0) + Number(r.pending_dropoffs || 0),
              0
            );
            setPendingStopsCount(totalPending);
          }
        } catch {
          setPendingStopsCount(0);
        }
      }

      setActiveChartersCount(Array.isArray(chartersRes?.data) ? chartersRes.data.length : 0);

      // Staff scoped to this vehicle or all owner fleet staff
      const allStaff = (staffRes.data || []) as StaffDelegationRow[];
      const relevantStaff = allStaff.filter(
        (s) => !s.vehicle_listing_id || s.vehicle_listing_id === vehicle.id
      );
      setStaffRows(relevantStaff);
    } finally {
      setLoading(false);
    }
  }, [vehicle.id, vehicle.owner_id, vehicle.seat_matrix_json, todayYmd, supportsCharter]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const handleTogglePause = async () => {
    const next = !isActive;
    try {
      const { error } = await supabase
        .from('vehicle_listings')
        .update({ is_active: next, updated_at: new Date().toISOString() })
        .eq('id', vehicle.id);
      if (error) throw error;
      setIsActive(next);
      toast.success(next ? 'Vehicle resumed and visible publicly.' : 'Vehicle paused.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update vehicle status.');
    }
  };

  const handleDeleteVehicle = async () => {
    const ok = await confirm({
      title: `Delete "${vehicle.title}"?`,
      description:
        'This permanently removes the vehicle listing from your fleet. Historical ticket snapshots stay preserved.',
      confirmLabel: 'Delete Vehicle',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const { error } = await supabase.from('vehicle_listings').delete().eq('id', vehicle.id);
      if (error) throw error;
      toast.success('Vehicle deleted.');
      router.push('/workspace/owner?tab=vehicles');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete vehicle.');
    }
  };

  const handleSyncSeatsToMatrix = async () => {
    setIsSyncingSeats(true);
    try {
      const { data, error } = await supabase.rpc('sync_unbooked_schedules_to_vehicle_matrix', {
        p_vehicle_listing_id: vehicle.id,
      });
      if (error) throw error;
      const res = (data || {}) as { updated_count?: number; skipped_booked_count?: number };
      const upd = Number(res.updated_count || 0);
      const skip = Number(res.skipped_booked_count || 0);
      toast.success(
        `Synced ${upd} unbooked departure${upd === 1 ? '' : 's'}${skip > 0 ? ` (${skip} booked kept intact)` : ''}.`
      );
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to sync schedules.');
    } finally {
      setIsSyncingSeats(false);
    }
  };

  const handleDefaultDriverChange = async (driverUserId: string) => {
    setIsSavingDefaultDriver(true);
    try {
      const cleanId = driverUserId === '__owner__' || !driverUserId ? null : driverUserId;
      const { error } = await supabase
        .from('vehicle_listings')
        .update({ default_driver_user_id: cleanId, updated_at: new Date().toISOString() })
        .eq('id', vehicle.id);
      if (error) throw error;
      setVehMeta((prev) =>
        prev ? { ...prev, default_driver_user_id: cleanId } : prev
      );
      toast.success(cleanId ? 'Updated default driver.' : 'Default driver set to Owner.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update default driver.');
    } finally {
      setIsSavingDefaultDriver(false);
    }
  };

  const handleSaveCrewRole = async () => {
    if (!crewRoleModal) return;
    setIsSavingCrewRole(true);
    try {
      const { error } = await supabase.rpc('update_vehicle_crew_role', {
        p_delegation_id: crewRoleModal.delegationId,
        p_vehicle_crew_role: crewRoleModal.role,
        p_set_as_default_driver: false,
      });
      if (error) throw error;
      toast.success(`Updated ${crewRoleModal.name} to ${CREW_ROLE_LABELS[crewRoleModal.role]}.`);
      setCrewRoleModal(null);
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update crew role.');
    } finally {
      setIsSavingCrewRole(false);
    }
  };

  const handleSetCrewDefaultDriver = async (delegationId: string, staffName: string) => {
    try {
      const { error } = await supabase.rpc('update_vehicle_crew_role', {
        p_delegation_id: delegationId,
        p_vehicle_crew_role: 'vehicle_driver',
        p_set_as_default_driver: true,
      });
      if (error) throw error;
      toast.success(`${staffName} set as Default Driver for this vehicle.`);
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to set default driver.');
    }
  };

  const handleRemoveCrewAccess = async (delegationId: string, staffName: string) => {
    const ok = await confirm({
      title: `Remove ${staffName}?`,
      description: 'They will no longer be able to scan tickets or access this vehicle in Staff & Crew.',
      confirmLabel: 'Remove Access',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const { error } = await supabase
        .from('staff_delegations')
        .update({ status: 'revoked' })
        .eq('id', delegationId);
      if (error) throw error;
      toast.success(`Removed access for ${staffName}.`);
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to remove crew member.');
    }
  };

  const physicalMatrix = useMemo<SeatMatrixCell[]>(() => {
    return normalizeSeatMatrix(vehicle.seat_matrix_json, 0);
  }, [vehicle.seat_matrix_json]);

  const matrixRows = Math.max(
    Number(vehicle.seat_matrix_rows || 0),
    physicalMatrix.length > 0 ? Math.max(...physicalMatrix.map((c) => c.row + 1)) : 0
  );
  const matrixCols = Math.max(
    Number(vehicle.seat_matrix_cols || 0),
    physicalMatrix.length > 0 ? Math.max(...physicalMatrix.map((c) => c.col + 1)) : 0
  );
  const activeTiers = useMemo(() => getActiveTiersFromCells(physicalMatrix), [physicalMatrix]);
  const seatCountFromMatrix = useMemo(
    () => physicalMatrix.filter((c) => c.cell_type === 'seat').length,
    [physicalMatrix]
  );

  const ledgerTotals = useMemo(() => {
    let protectedUpi = 0;
    let directOffline = 0;
    let counterCommission = 0;
    let unsettledCount = 0;
    for (const t of tickets) {
      if (t.status === 'cancelled' || t.status === 'no_show') continue;
      if (t.booking_source === 'online' && !t.offline_payment_method) {
        protectedUpi += t.total_fare_inr;
      } else {
        directOffline += t.total_fare_inr;
      }
      counterCommission += t.counter_commission_inr;
      if (t.counter_settlement_status === 'unsettled') unsettledCount += 1;
    }
    return { protectedUpi, directOffline, counterCommission, unsettledCount };
  }, [tickets]);

  const upcomingTickets = useMemo(
    () =>
      tickets.filter(
        (t) =>
          t.status !== 'boarded' &&
          t.status !== 'cancelled' &&
          t.status !== 'no_show' &&
          (!t.travel_date_snapshot || t.travel_date_snapshot >= todayYmd)
      ),
    [tickets, todayYmd]
  );
  const pastTickets = useMemo(
    () =>
      tickets.filter(
        (t) =>
          t.status === 'boarded' ||
          t.status === 'cancelled' ||
          t.status === 'no_show' ||
          Boolean(t.travel_date_snapshot && t.travel_date_snapshot < todayYmd)
      ),
    [tickets, todayYmd]
  );

  const filteredTickets = useMemo(() => {
    const base = ticketSegment === 'upcoming' ? upcomingTickets : pastTickets;
    const q = ticketSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (t) =>
        t.booking_code.toLowerCase().includes(q) ||
        t.passenger_name.toLowerCase().includes(q) ||
        t.seat_numbers.some((s) => s.toLowerCase().includes(q)) ||
        String(t.route_name_snapshot || '').toLowerCase().includes(q)
    );
  }, [ticketSegment, upcomingTickets, pastTickets, ticketSearch]);

  const photoCount = Math.max(
    vehMeta?.image_urls.length || 0,
    vehicle.thumbnail_url ? 1 : 0
  );
  const tour360Count =
    (vehMeta?.panorama_360_urls.length || 0) || (vehMeta?.panorama_url ? 1 : 0);

  const publicUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/vehicles/${vehicle.id}`
      : `/vehicles/${vehicle.id}`;

  const seatCountDisplay = vehicle.total_seats || seatCountFromMatrix || 4;
  const compactSubtitleText = [
    vehicle.vehicle_reg_no || null,
    `${seatCountDisplay} seats`,
    vehicle.stand_locality || null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <EntityMiniWorkspaceShell<VehicleMiniTab>
        entityKind="vehicle"
        entityId={vehicle.id}
        title={vehicle.title}
        subtitle={compactSubtitleText}
        subtitleNode={
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--ps-text-muted)]">
            <span className="font-semibold tabular-nums">
              {[vehicle.vehicle_reg_no, `${seatCountDisplay} seats`].filter(Boolean).join(' · ')}
            </span>
            {vehicle.stand_locality && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]">
                <MapPin className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" />
                <span>{vehicle.stand_locality}</span>
              </span>
            )}
          </div>
        }
        backHref="/workspace/owner?tab=vehicles"
        backLabel="All Vehicles"
        thumbnailUrl={vehicle.thumbnail_url}
        fallbackIcon={<Bus className="h-7 w-7" />}
        isVerified={vehicle.is_verified}
        statusLabel={isActive ? 'Active' : 'Paused'}
        statusTone={isActive ? 'accent' : 'warning'}
        switcherOptions={siblingVehicles.map((sv) => ({
          id: sv.id,
          label: sv.title,
          subtitle: `${sv.vehicle_reg_no || 'No reg'} · ${sv.stand_locality || 'Lamka'}`,
          href: `/workspace/owner/vehicles/${sv.id}`,
        }))}
        primaryAction={
          activeTab === 'today' ? (
            <button
              type="button"
              onClick={() => setActiveTab('routes')}
              data-testid="veh-header-publish-btn"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>Publish</span>
            </button>
          ) : null
        }
        onOpenQr={() => setShareOpen(true)}
        qrLabel="QR Card"
        moreItems={[
          {
            id: 'edit-vehicle',
            label: 'Edit Vehicle',
            icon: <Edit3 className="h-4 w-4" />,
            onClick: () => openEditAtStep(1),
          },
          {
            id: 'toggle-active',
            label: isActive ? 'Pause Vehicle' : 'Resume Vehicle',
            icon: isActive ? <PauseCircle className="h-4 w-4" /> : <PlayCircle className="h-4 w-4" />,
            onClick: () => void handleTogglePause(),
          },
          {
            id: 'public-page',
            label: 'View Public Page',
            icon: <ExternalLink className="h-4 w-4" />,
            href: `/vehicles/${vehicle.id}`,
          },
          {
            id: 'delete-vehicle',
            label: 'Delete Vehicle',
            icon: <Trash2 className="h-4 w-4" />,
            variant: 'danger',
            onClick: () => void handleDeleteVehicle(),
          },
        ]}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      >
        {/* TAB 1: TODAY & LIVE */}
        {activeTab === 'today' && (
          <div data-testid="veh-panel-today" className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              {[
                { label: "Today's Departures", value: loading ? '…' : String(todaySchedules.length), icon: Route },
                { label: 'Upcoming Seats Booked', value: loading ? '…' : String(upcomingBookedSeats), icon: Ticket },
                { label: 'Pending Pickups/Drops', value: loading ? '…' : String(pendingStopsCount), icon: MapPin },
                {
                  label: supportsCharter ? 'Active Charters' : 'Active Corridors',
                  value: loading
                    ? '…'
                    : supportsCharter
                      ? String(activeChartersCount)
                      : String(activeCorridorsCount),
                  icon: supportsCharter ? Calendar : Compass,
                },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-1 text-[var(--ps-text-muted)]">
                    <span className="text-[11px] font-bold leading-tight">{stat.label}</span>
                    <stat.icon className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                  </div>
                  <p className="text-xl font-black text-[var(--ps-text)] tabular-nums">
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>

            {todaySchedules.length > 0 ? (
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                    Today&apos;s Departures ({todaySchedules.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('routes')}
                    className="text-xs font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                  >
                    All Routes →
                  </button>
                </div>
                <div className="space-y-2.5">
                  {todaySchedules.map((sc) => {
                    const depTxt = formatClockTime12h(sc.departure_time);
                    const arrTxt = sc.arrival_time ? formatClockTime12h(sc.arrival_time) : '';
                    const overnight = isOvernightArrival(sc.departure_time, sc.arrival_time);
                    return (
                      <div
                        key={sc.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/12 px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)]">
                              {sc.is_return ? 'RET' : 'OUT'}
                            </span>
                            <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                              {sc.route_name}
                            </p>
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9.5px] font-extrabold capitalize ${
                                sc.status === 'departed'
                                  ? 'border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                  : sc.status === 'boarding'
                                    ? 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300'
                                    : sc.status === 'completed'
                                      ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                              }`}
                            >
                              {sc.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                            {depTxt}
                            {arrTxt ? ` → ${arrTxt}${overnight ? ' +1d' : ''}` : ''} ·{' '}
                            <strong className="text-[var(--ps-text)]">
                              {sc.booked_count || 0}/{sc.total_seats} booked
                            </strong>
                            {sc.driver_name ? ` · Driver: ${cleanCrewDisplayName(sc.driver_name)}` : ''}
                          </p>
                        </div>
                        <div className="grid grid-cols-3 gap-2 w-full sm:w-auto shrink-0">
                          <div className="min-w-0 [&>*]:w-full [&>*]:justify-center">
                            <LiveTripBroadcastButton
                              entityType="bus_schedule"
                              entityId={sc.id}
                              activeStage={sc.status === 'boarding' ? 'at_stop' : 'en_route'}
                              labelStart="Start Broadcast"
                              labelLive="Live · Stop"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => setActiveTab('ledger')}
                            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer whitespace-nowrap"
                          >
                            <QrCode className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                            <span>Scan QR</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveTab('routes')}
                            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer whitespace-nowrap"
                          >
                            <Ticket className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                            <span>Walk-In</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-2.5">
                <p className="text-sm font-extrabold text-[var(--ps-text)]">
                  No departures scheduled for today
                </p>
                <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
                  Publish a single-date or recurring departure from this vehicle&apos;s assigned routes, or manage seat layout &amp; charters.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab('routes')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Publish Departure</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('seatmap')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                  >
                    <Armchair className="h-4 w-4" />
                    <span>View Seat Map</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: ROUTES & DEPARTURES (Slim header, paginated list, NO duplicate manifest) */}
        {activeTab === 'routes' && (
          <div data-testid="veh-panel-routes">
            <OwnerBusRoutesManager
              vehicleListingId={vehicle.id}
              listingTitle={vehicle.title}
              hubId={vehicle.hub_id || vehicle.origin_hub_id || null}
              canUseSeatBuilder={true}
              compactHeader
              hideHeaderRefresh
              onJumpToTickets={() => setActiveTab('ledger')}
            />
          </div>
        )}

        {/* TAB 3: SEAT MAP & PROFILE */}
        {activeTab === 'seatmap' && (
          <div data-testid="veh-panel-seatmap" className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                    Physical 2D Cabin Seat Map
                  </h2>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    {seatCountFromMatrix > 0
                      ? `${seatCountFromMatrix} passenger seats · Tiers set here, fares set per route`
                      : 'No seat map saved yet — configure it in the Vehicle Editor.'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {seatCountFromMatrix > 20 && (
                    <button
                      type="button"
                      data-testid="veh-seatmap-expand-toggle"
                      onClick={() => setIsExpandedPreview((v) => !v)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      {isExpandedPreview ? (
                        <Minimize2 className="h-3.5 w-3.5" />
                      ) : (
                        <Maximize2 className="h-3.5 w-3.5" />
                      )}
                      <span>{isExpandedPreview ? 'Compact' : 'Expand Full Map'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="veh-edit-seatmap-btn"
                    onClick={() => openEditAtStep(3)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Edit Seat Map</span>
                  </button>
                </div>
              </div>

              {driftedUnbookedCount > 0 && seatCountFromMatrix > 0 && (
                <div
                  data-testid="veh-seat-sync-banner"
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs"
                >
                  <p className="font-semibold text-[var(--ps-text)]">
                    <strong>{driftedUnbookedCount}</strong> upcoming unbooked{' '}
                    {driftedUnbookedCount === 1 ? 'departure still uses' : 'departures still use'} an old seat count.
                  </p>
                  <button
                    type="button"
                    disabled={isSyncingSeats}
                    data-testid="veh-seat-sync-btn"
                    onClick={() => void handleSyncSeatsToMatrix()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isSyncingSeats ? 'animate-spin' : ''}`} />
                    <span>{isSyncingSeats ? 'Syncing…' : `Sync to ${seatCountFromMatrix} Seats`}</span>
                  </button>
                </div>
              )}

              {physicalMatrix.length > 0 && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {activeTiers.map((t) => {
                      const meta = SEAT_TIER_META[t];
                      const cnt = physicalMatrix.filter(
                        (c) => c.cell_type === 'seat' && normalizeSeatTier(c.tier) === t
                      ).length;
                      return (
                        <span
                          key={t}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums ${meta.badgeClass}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                          {meta.label} ({cnt})
                        </span>
                      );
                    })}
                  </div>
                  <div
                    className={`overflow-x-auto rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 overscroll-contain ${
                      seatCountFromMatrix > 20 && !isExpandedPreview
                        ? 'max-h-[340px] overflow-y-auto'
                        : ''
                    }`}
                  >
                    <div
                      className="grid gap-1.5 min-w-fit"
                      style={{
                        gridTemplateColumns: `repeat(${Math.max(1, matrixCols)}, minmax(56px, 1fr))`,
                      }}
                    >
                      {Array.from({ length: matrixRows }).map((_, r) =>
                        Array.from({ length: matrixCols }).map((__, c) => {
                          const cell = physicalMatrix.find((x) => x.row === r && x.col === c);
                          if (!cell || cell.cell_type === 'pathway') {
                            return (
                              <div
                                key={`${r}-${c}`}
                                aria-label="Aisle"
                                className="min-h-[48px] rounded-xl border border-dashed border-[var(--ps-border)]/45 bg-[var(--ps-surface)]/20"
                              />
                            );
                          }
                          if (cell.cell_type === 'driver') {
                            return (
                              <div
                                key={`${r}-${c}`}
                                className="min-h-[48px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] flex flex-col items-center justify-center text-[9px] font-bold text-[var(--ps-text-muted)]"
                              >
                                <LifeBuoy className="h-3.5 w-3.5" />
                                <span>Driver</span>
                              </div>
                            );
                          }
                          const tier = normalizeSeatTier(cell.tier);
                          const meta = SEAT_TIER_META[tier];
                          return (
                            <div
                              key={`${r}-${c}`}
                              className={`min-h-[48px] rounded-xl border flex flex-col items-center justify-center gap-0.5 px-1 ${meta.cellClass}`}
                            >
                              <span className="font-mono text-xs font-black">
                                {cell.seat_label}
                              </span>
                              <span className="text-[9px] font-bold text-[var(--ps-text-muted)]">
                                {meta.shortLabel}
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="space-y-4">
              {/* Default Driver Selector */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-2.5">
                <h3 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                  <UserCheck className="h-4 w-4 text-[var(--ps-accent)]" />
                  <span>Default Driver</span>
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Auto-assigned to newly published trips for this vehicle.
                </p>
                <CustomSelectModal
                  label="Default Driver"
                  hideLabel
                  value={vehMeta?.default_driver_user_id || '__owner__'}
                  onChange={(val) => void handleDefaultDriverChange(val)}
                  disabled={isSavingDefaultDriver}
                  testId="veh-default-driver-select"
                  options={[
                    {
                      value: '__owner__',
                      label: 'Owner (You)',
                      description: 'Primary vehicle owner account',
                    },
                    ...staffRows
                      .filter((s) => Boolean(s.staff_id))
                      .map((s) => ({
                        value: String(s.staff_id),
                        label: cleanCrewDisplayName(s.staff_name || s.staff_email),
                        description:
                          CREW_ROLE_LABELS[(s.vehicle_crew_role as VehicleCrewRole) || 'vehicle_driver'] ||
                          'Vehicle Crew',
                      })),
                  ]}
                />
              </div>

              {/* Stand & Counter Link — NO duplicate QR Card */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                  Stand &amp; Counter Link
                </h3>
                <div className="space-y-2 text-xs">
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Home Stand
                    </span>
                    <span className="font-bold text-[var(--ps-text)]">
                      {vehicle.stand_locality || 'Not assigned yet'}
                    </span>
                  </div>
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Counter Link
                    </span>
                    <span className="font-bold text-[var(--ps-text)]">
                      {vehicle.counter_link_status === 'confirmed_by_counter'
                        ? 'Confirmed Booking Counter'
                        : vehicle.counter_link_status === 'pending_counter_confirm'
                          ? 'Pending Counter Confirmation'
                          : 'Direct / Public Stand'}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="veh-change-stand-btn"
                    onClick={() => openEditAtStep(2)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                  >
                    <MapPin className="h-4 w-4 text-[var(--ps-accent)]" />
                    <span>Change Stand / Counter</span>
                  </button>
                </div>
              </div>

              {/* Booking Policy, Features & 360° Summary */}
              <div
                data-testid="veh-policy-media-card"
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
              >
                <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                  Booking Policy, Features &amp; 360°
                </h3>
                <div className="space-y-2.5 text-xs">
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Payment Policy
                    </span>
                    <span className="font-bold text-[var(--ps-text)]">
                      {formatPaymentPolicyLabel(vehMeta)}
                    </span>
                  </div>
                  {(vehMeta?.features.length || 0) > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {vehMeta?.features.map((f) => (
                        <span
                          key={f}
                          className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ps-text)]"
                        >
                          {f}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="text-[11px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                    {photoCount} {photoCount === 1 ? 'photo' : 'photos'} · {tour360Count} 360°{' '}
                    {tour360Count === 1 ? 'tour' : 'tours'}
                  </p>
                  <div className={`grid gap-2 ${tour360Count > 0 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {tour360Count > 0 && (
                      <button
                        type="button"
                        data-testid="veh-preview-360-btn"
                        onClick={() => setPreview360Open(true)}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer"
                      >
                        <Compass className="h-3.5 w-3.5" />
                        <span>Preview 360°</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="veh-edit-media-btn"
                      onClick={() => openEditAtStep(4)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                      <span>Edit Media</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: CHARTERS & BLOCKS (Strictly ONLY full_vehicle or both!) */}
        {activeTab === 'charters' && supportsCharter && (
          <div data-testid="veh-panel-charters">
            <VehicleFleetCalendarManager
              viewMode="calendar"
              lockedVehicleId={vehicle.id}
            />
          </div>
        )}

        {/* TAB 5: TICKETS, STAFF & MONEY */}
        {activeTab === 'ledger' && (
          <div data-testid="veh-panel-ledger" className="space-y-4">
            {/* Compact Single 3-Column Financial Card */}
            <div
              data-testid="veh-compact-ledger-strip"
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5"
            >
              <div className="grid grid-cols-2 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--ps-border)]">
                <div className="pr-3 pb-2.5 sm:pb-0">
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[var(--ps-text-muted)]">
                    <IndianRupee className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    Protected UPI
                  </span>
                  <p className="text-lg font-black text-[var(--ps-text)] tabular-nums">
                    ₹{ledgerTotals.protectedUpi.toLocaleString('en-IN')}
                  </p>
                </div>
                <div className="pl-3 sm:px-3 pb-2.5 sm:pb-0">
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[var(--ps-text-muted)]">
                    <Wallet className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    Direct &amp; Offline
                  </span>
                  <p className="text-lg font-black text-[var(--ps-text)] tabular-nums">
                    ₹{ledgerTotals.directOffline.toLocaleString('en-IN')}
                  </p>
                </div>
                <div className="col-span-2 sm:col-span-1 pt-2.5 sm:pt-0 sm:pl-3">
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[var(--ps-text-muted)]">
                    <Users className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    Partner Commission
                  </span>
                  <p className="text-lg font-black text-[var(--ps-text)] tabular-nums">
                    ₹{ledgerTotals.counterCommission.toLocaleString('en-IN')}
                    {ledgerTotals.unsettledCount > 0 && (
                      <span className="ml-1.5 text-[11px] font-bold text-amber-600 dark:text-amber-400">
                        ({ledgerTotals.unsettledCount} unsettled)
                      </span>
                    )}
                  </p>
                </div>
              </div>
            </div>

            {/* Card 1: Tickets & Boarding Manifest (ZERO misplaced Invite Staff button) */}
            <div
              data-testid="veh-tickets-manifest-card"
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                  <Ticket className="h-4 w-4 text-[var(--ps-accent)]" />
                  <span>Tickets &amp; Boarding Manifest</span>
                </h2>
                <Link
                  href="/workspace/owner?tab=bookings_stays"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3 text-xs font-extrabold text-[var(--btn-primary-fg)]"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>Scan Boarding QR</span>
                </Link>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Manifest filter"
                  className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5 w-fit"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ticketSegment === 'upcoming'}
                    onClick={() => setTicketSegment('upcoming')}
                    className={`min-h-[36px] rounded-lg px-3 text-xs font-bold cursor-pointer ${
                      ticketSegment === 'upcoming'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'text-[var(--ps-text-muted)]'
                    }`}
                  >
                    Upcoming ({upcomingTickets.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ticketSegment === 'past'}
                    onClick={() => setTicketSegment('past')}
                    className={`min-h-[36px] rounded-lg px-3 text-xs font-bold cursor-pointer ${
                      ticketSegment === 'past'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'text-[var(--ps-text-muted)]'
                    }`}
                  >
                    Past / Boarded ({pastTickets.length})
                  </button>
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
                  <input
                    type="search"
                    value={ticketSearch}
                    onChange={(e) => setTicketSearch(e.target.value)}
                    placeholder="PNR, passenger, seat…"
                    className="min-h-[40px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-3 text-xs text-[var(--ps-text)]"
                  />
                </div>
              </div>

              {filteredTickets.length === 0 ? (
                <p className="text-xs text-[var(--ps-text-muted)] py-5 text-center rounded-xl border border-dashed border-[var(--ps-border)]">
                  {ticketSegment === 'upcoming'
                    ? 'No upcoming tickets booked yet.'
                    : 'No past or boarded tickets recorded yet.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {filteredTickets.slice(0, 30).map((t) => {
                    const humanDate = formatHumanDate(t.travel_date_snapshot);
                    const depClock = t.departure_time_snapshot
                      ? formatClockTime12h(t.departure_time_snapshot)
                      : '';
                    return (
                      <div
                        key={t.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-extrabold text-[var(--ps-text)]">
                            {t.passenger_name}{' '}
                            <span className="font-mono text-[10px] font-bold text-[var(--ps-text-muted)]">
                              {t.booking_code}
                            </span>
                          </p>
                          <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                            {t.route_name_snapshot || 'Scheduled Route'}
                            {humanDate ? ` · ${humanDate}` : ''}
                            {depClock ? ` · ${depClock}` : ''} · Seats{' '}
                            {t.seat_numbers.join(', ') || t.seat_count}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span className="font-mono font-bold text-[var(--ps-text)] tabular-nums">
                            ₹{t.total_fare_inr.toLocaleString('en-IN')}
                          </span>
                          <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold capitalize text-[var(--ps-text-muted)]">
                            {t.status}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setStubTicket({
                                ticketCode: t.booking_code,
                                routeName: t.route_name_snapshot || 'Scheduled Route',
                                vehicleTitle: vehicle.title,
                                vehicleRegNo: vehicle.vehicle_reg_no,
                                vehicleId: vehicle.id,
                                travelDate: t.travel_date_snapshot || '',
                                departureTime: t.departure_time_snapshot || '',
                                passengerName: t.passenger_name,
                                seats: t.seat_numbers.length ? t.seat_numbers : [String(t.seat_count)],
                                boardingPoint: t.boarding_point,
                                droppingPoint: t.dropping_point,
                                totalFareInr: t.total_fare_inr,
                                paidInr: t.paid_inr,
                              })
                            }
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            <span>Print Stub</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Card 2: Dedicated Assigned Staff & Crew Card */}
            <div
              data-testid="veh-assigned-staff-card"
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                    <Users className="h-4 w-4 text-[var(--ps-accent)]" />
                    <span>Assigned Staff &amp; Crew</span>
                    <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                      {staffRows.length} active
                    </span>
                  </h2>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Station managers, conductors, and drivers authorized to scan tickets on this vehicle.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href="/workspace/owner?tab=staff"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3 text-xs font-extrabold text-[var(--btn-primary-fg)]"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Invite Team Member</span>
                  </Link>
                  <Link
                    href="/workspace/owner?tab=staff&qr=1"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                  >
                    <QrCode className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>Invite by QR</span>
                  </Link>
                </div>
              </div>

              {staffRows.length === 0 ? (
                <p className="text-xs text-[var(--ps-text-muted)] py-4 text-center rounded-xl border border-dashed border-[var(--ps-border)]">
                  No staff assigned to this vehicle yet. Invite a conductor or stand manager above.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {staffRows.map((s) => {
                    const displayName = cleanCrewDisplayName(s.staff_name || s.staff_email);
                    const crewRole = (
                      s.vehicle_crew_role === 'conductor' ||
                      s.vehicle_crew_role === 'station_manager' ||
                      s.vehicle_crew_role === 'vehicle_driver'
                        ? s.vehicle_crew_role
                        : 'vehicle_driver'
                    ) as VehicleCrewRole;
                    const isDefaultDriver =
                      Boolean(s.staff_id) && vehMeta?.default_driver_user_id === s.staff_id;
                    return (
                      <div
                        key={s.id}
                        data-testid={`veh-crew-card-${s.id}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-bold text-[var(--ps-text)] truncate">
                              {displayName}
                            </p>
                            {isDefaultDriver && (
                              <span className="inline-flex items-center gap-0.5 rounded-full border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 px-1.5 py-0.5 text-[9.5px] font-extrabold text-[var(--ps-accent)]">
                                Default Driver
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                              <ShieldCheck className="h-3 w-3 text-[var(--ps-accent)]" />
                              {CREW_ROLE_LABELS[crewRole]}
                            </span>
                            <span className="text-[10px] font-semibold capitalize text-[var(--ps-text-muted)]">
                              {s.status}
                            </span>
                          </div>
                        </div>
                        <ActionMenuDropdown
                          showDotsOnly
                          align="right"
                          testId={`crew-actions-${s.id}`}
                          items={[
                            {
                              id: 'change-role',
                              label: 'Change Crew Role',
                              icon: <Users className="h-4 w-4" />,
                              onClick: () =>
                                setCrewRoleModal({
                                  delegationId: s.id,
                                  name: displayName,
                                  role: crewRole,
                                }),
                            },
                            ...(s.staff_id && !isDefaultDriver
                              ? [
                                  {
                                    id: 'set-default-driver',
                                    label: 'Set as Default Driver',
                                    icon: <UserCheck className="h-4 w-4" />,
                                    onClick: () =>
                                      void handleSetCrewDefaultDriver(s.id, displayName),
                                  },
                                ]
                              : []),
                            {
                              id: 'remove-access',
                              label: 'Remove Access',
                              icon: <Trash2 className="h-4 w-4" />,
                              variant: 'danger' as const,
                              onClick: () => void handleRemoveCrewAccess(s.id, displayName),
                            },
                          ]}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </EntityMiniWorkspaceShell>

      {/* Hidden controller strictly for launching the 4-step Edit Vehicle FormModal at Step 1-4 */}
      {editTrigger && (
        <div className="hidden" aria-hidden="true">
          <VehicleFleetCalendarManager
            viewMode="listing"
            lockedVehicleId={vehicle.id}
            openEditTrigger={editTrigger}
            onNotice={(n) => {
              if (n.type === 'success') {
                void loadSnapshot();
                router.refresh();
              }
            }}
          />
        </div>
      )}

      {/* v43d: Interactive 360° Preview Modal */}
      {isHydrated &&
        createPortal(
          <AnimatePresence>
            {preview360Open && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-[116] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6 overscroll-none"
                role="dialog"
                aria-modal="true"
                aria-label="360° Cabin Preview"
                data-testid="veh-360-preview-modal"
                onClick={() => setPreview360Open(false)}
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-4xl max-h-[90dvh] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xl space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                      <Compass className="h-4 w-4 text-[var(--ps-accent)]" />
                      <span>{vehicle.title} — 360° Cabin Preview</span>
                    </h3>
                    <button
                      type="button"
                      onClick={() => setPreview360Open(false)}
                      aria-label="Close 360 preview"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <Panorama360Viewer
                    listingTitle={vehicle.title}
                    scenes={(() => {
                      const out: PublicPanorama360Scene[] = [];
                      const rawArr = Array.isArray(vehMeta?.panorama_360_urls)
                        ? vehMeta.panorama_360_urls
                        : [];
                      rawArr.forEach((item, idx) => {
                        if (typeof item === 'string' && item.trim()) {
                          out.push({ id: `scene-${idx}`, label: `View ${idx + 1}`, url: item.trim() });
                        } else if (item && typeof item === 'object') {
                          const o = item as Record<string, unknown>;
                          const url = String(o.url || o.image_url || '').trim();
                          if (url) {
                            out.push({
                              id: String(o.id || `scene-${idx}`),
                              label: String(o.label || o.name || `View ${idx + 1}`),
                              url,
                            });
                          }
                        }
                      });
                      if (out.length === 0 && vehMeta?.panorama_url) {
                        out.push({ id: 'primary', label: 'Cabin 360°', url: vehMeta.panorama_url });
                      }
                      return out;
                    })()}
                  />
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* v43d: Change Vehicle Crew Role Modal */}
      <FormModal
        isOpen={Boolean(crewRoleModal)}
        onClose={() => setCrewRoleModal(null)}
        title="Change Crew Role"
        subtitle={crewRoleModal?.name || ''}
        submitLabel={isSavingCrewRole ? 'Saving...' : 'Save Role'}
        isSubmitting={isSavingCrewRole}
        isDirty={Boolean(crewRoleModal)}
        isValid={Boolean(crewRoleModal)}
        maxWidthClassName="max-w-sm"
        onSubmit={() => void handleSaveCrewRole()}
      >
        {crewRoleModal && (
          <div className="space-y-2 text-xs">
            {(
              [
                {
                  id: 'vehicle_driver',
                  label: 'Bus / Vehicle Driver',
                  desc: 'Can broadcast live GPS, update trip status, scan boarding QRs & view custom pickup/drop pins.',
                },
                {
                  id: 'conductor',
                  label: 'Conductor',
                  desc: 'Assists with boarding scans and passenger manifest checks on assigned departures.',
                },
                {
                  id: 'station_manager',
                  label: 'Station Manager',
                  desc: 'Manages walk-in counter tickets, holds & dispatch coordination.',
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`crew-role-opt-${opt.id}`}
                onClick={() =>
                  setCrewRoleModal((prev) => (prev ? { ...prev, role: opt.id } : prev))
                }
                className={`w-full rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                  crewRoleModal.role === opt.id
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                }`}
              >
                <span className="block font-extrabold">{opt.label}</span>
                <span className="block mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                  {opt.desc}
                </span>
              </button>
            ))}
          </div>
        )}
      </FormModal>

      <TicketStubPrintModal
        open={Boolean(stubTicket)}
        ticket={stubTicket}
        onClose={() => setStubTicket(null)}
      />

      <ShareSheetModal
        isOpen={shareOpen}
        onClose={() => setShareOpen(false)}
        payload={{
          title: vehicle.title,
          text: compactSubtitleText,
          url: publicUrl,
          whatsappMessage: `${vehicle.title} — ${publicUrl}`,
          imageUrl: vehicle.thumbnail_url || null,
          categoryLabel: 'Vehicle & Fleet',
          verticalBadge: 'Transport',
          locality: vehicle.stand_locality || null,
          priceLabel: null,
          rating: null,
          isVerified: vehicle.is_verified,
          subtitle: compactSubtitleText,
          monogram: null,
          useBrandLogo: false,
          bulletinEntity: null,
        }}
      />
      {confirmDialog}
    </>
  );
}
