'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bike,
  CheckCircle2,
  Clock,
  FileText,
  LayoutDashboard,
  Lock,
  RefreshCw,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Truck,
  UserCheck,
  Wallet,
} from 'lucide-react';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { MediatorVerificationQueue } from './MediatorVerificationQueue';
import {
  MediatorEscrowPayoutsPanel,
  MediatorLiveDispatchPanel,
  type EscrowResolutionAction,
} from './MediatorDispatchAndEscrow';
import { MediatorAuditHistory } from './MediatorAuditHistory';
import {
  computeUpiSlaStatus,
  formatFleetClassLabel,
  mapDuplicateUtrError,
  normalizeFleetClassSlug,
  type FleetClassSlug,
  type MediatorAuditLogRow,
  type MediatorDispatchItem,
  type MediatorDriverOption,
  type MediatorEscrowItem,
  type MediatorKpiMetrics,
  type MediatorOtpMilestone,
  type MediatorPaymentQueueItem,
  type MediatorSectionId,
  type MediatorVehicleType,
} from '@/lib/mediator/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useAuth } from '@/lib/store';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { LiveFleetMapModal } from '@/components/workspaces/shared/LiveFleetMapModal';
import { useToastNotice } from '@/lib/hooks/useToastNotice';

interface RawDeliveryOrderRow {
  id: string;
  order_code: string;
  customer_id: string | null;
  vehicle_type_id: string | null;
  driver_id: string | null;
  service_mode: string;
  trip_type: string;
  pickup_address: string;
  dropoff_address: string;
  recipient_name: string | null;
  recipient_phone: string | null;
  quoted_fare_inr: number;
  status: string;
  payment_utr_ref?: string | null;
  payment_proof_path?: string | null;
  payment_submitted_at?: string | null;
  payment_verified_at: string | null;
  pod_storage_path: string | null;
  pod_uploaded_at: string | null;
  pod_purge_at: string | null;
  payout_released_at: string | null;
  dispute_reason: string | null;
  cancellation_reason?: string | null;
  created_at: string;
  updated_at: string;
}

interface RawDeliveryTransactionRow {
  id: string;
  order_id: string;
  tx_type?: string | null;
  amount_inr: number;
  driver_payout_inr?: number;
  upi_utr_ref?: string | null;
  payment_proof_path?: string | null;
  utr_ref?: string | null;
  proof_path?: string | null;
  status: string;
  created_at?: string;
  updated_at?: string;
}

interface RawVehicleBookingRow {
  id: string;
  booking_code: string;
  vehicle_listing_id: string;
  customer_id: string | null;
  assigned_driver_id: string | null;
  booking_mode: string;
  pickup_location: string;
  dropoff_location: string | null;
  total_fare_inr: number;
  advance_amount_inr: number;
  status: string;
  escrow_status: string;
  payment_utr_ref?: string | null;
  payment_proof_path?: string | null;
  pod_storage_path: string | null;
  pod_uploaded_at: string | null;
  pod_purge_at: string | null;
  payout_released_at: string | null;
  dispute_reason: string | null;
  cancellation_reason?: string | null;
  created_at: string;
  updated_at: string;
}

interface RawPaymentIntentRow {
  id: string;
  intent_code?: string | null;
  purpose: string;
  reference_id: string | null;
  bus_ticket_booking_id?: string | null;
  resource_booking_id?: string | null;
  shop_order_id?: string | null;
  restaurant_order_id?: string | null;
  print_order_id?: string | null;
  event_ticket_id?: string | null;
  amount_inr: number;
  convenience_fee_inr?: number | null;
  upi_utr_ref: string | null;
  payment_proof_path: string | null;
  status: string;
  updated_at?: string | null;
  created_at: string;
}

interface RawProfileRow {
  id: string;
  full_name: string | null;
  phone: string | null;
}

interface RawVehicleListingRow {
  id: string;
  title: string;
  vehicle_category?: string | null;
  vehicle_type?: string | null;
}

interface RawHubRow {
  id: string;
  name: string;
}

const DEFAULT_MILESTONE: MediatorOtpMilestone = {
  pickup_verified: false,
  pickup_verified_at: null,
  dropoff_verified: false,
  dropoff_verified_at: null,
  return_required: false,
  return_verified: false,
  return_verified_at: null,
  failed_attempts: 0,
  is_locked: false,
};

const FLEET_PULSE_TIERS: Array<{ slug: FleetClassSlug; label: string }> = [
  { slug: 'cycle_rickshaw', label: 'Cycle Rickshaw' },
  { slug: 'two_wheeler', label: 'Scooty' },
  { slug: 'e_rickshaw', label: 'Auto' },
  { slug: 'mini_van', label: 'Mini Van' },
  { slug: 'pickup_truck', label: 'Bolero' },
];

export interface MediatorWorkspaceProps {
  onOpenListingOnMap?: (listingId?: string) => void;
}

export function MediatorWorkspace(_props?: MediatorWorkspaceProps) {
  const { user: authUser } = useAuth();
  const [activeSection, setActiveSection] =
    useState<MediatorSectionId>('overview');

  const [loading, setLoading] = useState(true);
  const [liveFleetMapOpen, setLiveFleetMapOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const setNotice = useToastNotice();

  const [paymentQueue, setPaymentQueue] = useState<MediatorPaymentQueueItem[]>(
    []
  );
  const [dispatchItems, setDispatchItems] = useState<MediatorDispatchItem[]>(
    []
  );
  const [escrowItems, setEscrowItems] = useState<MediatorEscrowItem[]>([]);
  const [drivers, setDrivers] = useState<MediatorDriverOption[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<MediatorVehicleType[]>([]);
  const [auditLogs, setAuditLogs] = useState<MediatorAuditLogRow[]>([]);

  const loadWorkspaceData = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      // Zero-Trust Rule: Mediator queries read completion milestones solely via SECURITY DEFINER RPCs
      const [
        ordersRes,
        txRes,
        vBookingsRes,
        intentsRes,
        driversRes,
        vTypesRes,
        vListingsRes,
        hubsRes,
        auditRes,
      ] = await Promise.all([
        supabase
          .from('delivery_orders')
          .select(
            'id, order_code, customer_id, vehicle_type_id, driver_id, service_mode, trip_type, pickup_address, dropoff_address, recipient_name, recipient_phone, quoted_fare_inr, status, payment_verified_at, pod_storage_path, pod_uploaded_at, pod_purge_at, payout_released_at, dispute_reason, created_at, updated_at'
          )
          .order('created_at', { ascending: false })
          .limit(120),
        supabase
          .from('delivery_transactions')
          .select(
            'id, order_id, tx_type, amount_inr, upi_utr_ref, payment_proof_path, status, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(120),
        supabase
          .from('vehicle_bookings')
          .select(
            'id, booking_code, vehicle_listing_id, customer_id, assigned_driver_id, booking_mode, pickup_location, dropoff_location, total_fare_inr, advance_amount_inr, status, escrow_status, pod_storage_path, pod_uploaded_at, pod_purge_at, payout_released_at, dispute_reason, created_at, updated_at'
          )
          .order('created_at', { ascending: false })
          .limit(120),
        supabase
          .from('payment_intents')
          .select(
            'id, intent_code, purpose, reference_id, bus_ticket_booking_id, resource_booking_id, shop_order_id, restaurant_order_id, print_order_id, event_ticket_id, amount_inr, convenience_fee_inr, upi_utr_ref, payment_proof_path, status, updated_at, created_at'
          )
          .in('purpose', [
            'pick_n_drop',
            'vehicle_booking',
            'bus_ticket',
            'resource_booking',
            'shop_order',
            'shop_order_with_delivery',
            'restaurant_order',
            'restaurant_order_with_delivery',
            'print_order',
            'print_order_with_delivery',
            'event_ticket',
          ])
          .order('created_at', { ascending: false })
          .limit(150),
        supabase
          .from('drivers')
          .select(
            'id, profile_id, full_name, phone, vehicle_type, vehicle_reg_no, kyc_verified, kyc_status, is_online, is_active, hub_id, avg_rating, rating_count'
          )
          .order('full_name', { ascending: true }),
        supabase
          .from('vehicle_types')
          .select('id, slug, name')
          .eq('is_active', true)
          .order('base_fare_inr', { ascending: true }),
        supabase
          .from('vehicle_listings')
          .select('id, title, vehicle_category')
          .limit(120),
        supabase.from('service_hubs').select('id, name'),
        supabase
          .from('audit_logs')
          .select(
            'id, actor_id, actor_name, actor_role, workspace, action, target_table, target_id, target_name, details, metadata, created_at'
          )
          .or('workspace.eq.mediator,action.ilike.mediator_%')
          .order('created_at', { ascending: false })
          .limit(80),
      ]);

      const rawOrders = (ordersRes.data || []) as RawDeliveryOrderRow[];
      const rawTxs = (txRes.data || []) as RawDeliveryTransactionRow[];
      const rawVBookings = (vBookingsRes.data || []) as RawVehicleBookingRow[];
      const rawIntents = (intentsRes.data || []) as RawPaymentIntentRow[];
      const rawDrivers = (driversRes.data || []) as MediatorDriverOption[];
      const rawVTypes = (vTypesRes.data || []) as MediatorVehicleType[];
      const rawVListings = (vListingsRes.data || []) as RawVehicleListingRow[];
      const rawHubs = (hubsRes.data || []) as RawHubRow[];
      const rawAudits = (auditRes.data || []) as MediatorAuditLogRow[];

      const hubNameById = new Map<string, string>();
      rawHubs.forEach((h) => hubNameById.set(h.id, h.name));

      const enrichedDrivers: MediatorDriverOption[] = rawDrivers.map((d) => ({
        ...d,
        hub_name: d.hub_id ? hubNameById.get(d.hub_id) || 'Main Hub' : 'Main Hub',
      }));

      setDrivers(enrichedDrivers);
      setVehicleTypes(rawVTypes);
      setAuditLogs(rawAudits);

      // Load customer profiles for friendly names & phones
      const customerIds = Array.from(
        new Set(
          [
            ...rawOrders.map((o) => o.customer_id),
            ...rawVBookings.map((b) => b.customer_id),
          ].filter((id): id is string => Boolean(id))
        )
      );

      const profileMap = new Map<string, RawProfileRow>();
      if (customerIds.length > 0) {
        const { data: profData } = await supabase
          .from('profiles')
          .select('id, full_name, phone')
          .in('id', customerIds);
        for (const p of (profData || []) as RawProfileRow[]) {
          profileMap.set(p.id, p);
        }
      }

      // Fetch Zero-Secret Handover Milestones via `get_mediator_otp_milestones` RPC
      const orderIds = rawOrders.map((o) => o.id);
      const bookingIds = rawVBookings.map((b) => b.id);
      let deliveryMilestones: Record<string, MediatorOtpMilestone> = {};
      let vehicleMilestones: Record<string, MediatorOtpMilestone> = {};

      if (orderIds.length > 0 || bookingIds.length > 0) {
        const { data: milestoneData } = await supabase.rpc(
          'get_mediator_otp_milestones',
          {
            p_order_ids: orderIds,
            p_booking_ids: bookingIds,
          }
        );
        if (milestoneData && typeof milestoneData === 'object') {
          const parsed = milestoneData as {
            delivery?: Record<string, MediatorOtpMilestone>;
            vehicle?: Record<string, MediatorOtpMilestone>;
          };
          deliveryMilestones = parsed.delivery || {};
          vehicleMilestones = parsed.vehicle || {};
        }
      }

      // Lookup maps
      const driverById = new Map<string, MediatorDriverOption>();
      enrichedDrivers.forEach((d) => driverById.set(d.id, d));

      const vTypeById = new Map<string, MediatorVehicleType>();
      rawVTypes.forEach((vt) => vTypeById.set(vt.id, vt));

      const vListingById = new Map<string, RawVehicleListingRow>();
      rawVListings.forEach((vl) => vListingById.set(vl.id, vl));

      const txByOrderId = new Map<string, RawDeliveryTransactionRow>();
      for (const tx of rawTxs) {
        if (!txByOrderId.has(tx.order_id)) {
          txByOrderId.set(tx.order_id, tx);
        }
      }

      const intentByTargetId = new Map<string, RawPaymentIntentRow>();
      for (const pi of rawIntents) {
        const key = pi.bus_ticket_booking_id || pi.reference_id;
        if (key && !intentByTargetId.has(key)) {
          intentByTargetId.set(key, pi);
        }
      }

      // 1. Build UPI Verification Queue
      const nextUpiQueue: MediatorPaymentQueueItem[] = [];

      for (const o of rawOrders) {
        const tx = txByOrderId.get(o.id);
        const pi = intentByTargetId.get(o.id);
        const isPendingUpi =
          o.status === 'payment_submitted' ||
          (o.status === 'awaiting_payment' &&
            (Boolean(o.payment_utr_ref) ||
              Boolean(o.payment_proof_path) ||
              pi?.status === 'pending_manual' ||
              pi?.status === 'proof_submitted'));

        if (!isPendingUpi) continue;

        const cust = o.customer_id ? profileMap.get(o.customer_id) : undefined;
        const vt = o.vehicle_type_id
          ? vTypeById.get(o.vehicle_type_id)
          : undefined;
        const utrRef = o.payment_utr_ref || tx?.utr_ref || pi?.upi_utr_ref || null;
        const proofPath =
          o.payment_proof_path || tx?.proof_path || pi?.payment_proof_path || null;
        const submittedAt =
          o.payment_submitted_at || pi?.updated_at || o.created_at;

        nextUpiQueue.push({
          id: o.id,
          domain: 'pick_n_drop',
          code: o.order_code,
          status: o.status,
          paymentIntentId: pi?.id || null,
          utrRef,
          proofPath,
          expectedAmountInr: Number(o.quoted_fare_inr || 0),
          submittedAmountInr: Number(
            pi?.amount_inr || tx?.amount_inr || o.quoted_fare_inr || 0
          ),
          customerName: cust?.full_name || o.recipient_name || 'Local Customer',
          customerPhone: cust?.phone || o.recipient_phone || '',
          routeSummary: `${o.pickup_address} → ${o.dropoff_address}`,
          vehicleClassSlug: vt?.slug || 'two_wheeler',
          vehicleClassName:
            vt?.name || formatFleetClassLabel(vt?.slug || 'two_wheeler'),
          submittedAt,
          createdAt: o.created_at,
          cancellationRequest: o.cancellation_reason || null,
        });
      }

      for (const b of rawVBookings) {
        const pi = intentByTargetId.get(b.id);
        const isPendingUpi =
          (b.status === 'pending_payment' || b.status === 'soft_hold' || b.escrow_status === 'pending') &&
          (Boolean(b.payment_utr_ref) ||
            Boolean(b.payment_proof_path) ||
            pi?.status === 'pending_manual' ||
            pi?.status === 'proof_submitted');

        if (!isPendingUpi) continue;

        const cust = b.customer_id ? profileMap.get(b.customer_id) : undefined;
        const listing = vListingById.get(b.vehicle_listing_id);
        const expectedAmt =
          Number(b.advance_amount_inr || 0) > 0
            ? Number(b.advance_amount_inr)
            : Number(b.total_fare_inr || 0);

        nextUpiQueue.push({
          id: b.id,
          domain: 'vehicle_booking',
          code: b.booking_code,
          status: b.status,
          paymentIntentId: pi?.id || null,
          utrRef: b.payment_utr_ref || pi?.upi_utr_ref || null,
          proofPath: b.payment_proof_path || pi?.payment_proof_path || null,
          expectedAmountInr: expectedAmt,
          submittedAmountInr: Number(pi?.amount_inr || expectedAmt),
          customerName: cust?.full_name || 'Vehicle Passenger',
          customerPhone: cust?.phone || '',
          routeSummary: `${listing?.title || 'Scheduled Vehicle'} · ${b.pickup_location}${
            b.dropoff_location ? ` → ${b.dropoff_location}` : ''
          }`,
          vehicleClassSlug: normalizeFleetClassSlug(
            listing?.vehicle_type || 'mini_van'
          ),
          vehicleClassName: formatFleetClassLabel(
            listing?.vehicle_type || 'mini_van'
          ),
          submittedAt: pi?.updated_at || b.updated_at || b.created_at,
          createdAt: b.created_at,
          cancellationRequest: b.cancellation_reason || null,
        });
      }

      // 1C. Bus & Shared Sumo Ticket Protected UPI Proofs (v40-W)
      const pendingBusIntents = rawIntents.filter(
        (pi) => pi.purpose === 'bus_ticket' && pi.status === 'pending_manual'
      );
      if (pendingBusIntents.length > 0) {
        const busIds = Array.from(
          new Set(
            pendingBusIntents
              .map((pi) => pi.bus_ticket_booking_id || pi.reference_id)
              .filter((id): id is string => Boolean(id))
          )
        );
        const busMetaById = new Map<
          string,
          {
            booking_code: string;
            passenger_name: string;
            passenger_phone: string;
            boarding_point: string;
            dropping_point: string | null;
            seat_numbers: string[];
            total_fare_inr: number;
            status: string;
            created_at: string;
          }
        >();
        if (busIds.length > 0) {
          const { data: busRows } = await supabase
            .from('bus_ticket_bookings')
            .select(
              'id, booking_code, passenger_name, passenger_phone, boarding_point, dropping_point, seat_numbers, total_fare_inr, status, created_at'
            )
            .in('id', busIds);
          for (const br of (busRows || []) as Array<Record<string, unknown>>) {
            busMetaById.set(String(br.id), {
              booking_code: String(br.booking_code || ''),
              passenger_name: String(br.passenger_name || 'Bus Passenger'),
              passenger_phone: String(br.passenger_phone || ''),
              boarding_point: String(br.boarding_point || ''),
              dropping_point: br.dropping_point ? String(br.dropping_point) : null,
              seat_numbers: Array.isArray(br.seat_numbers)
                ? (br.seat_numbers as unknown[]).map(String)
                : [],
              total_fare_inr: Number(br.total_fare_inr || 0),
              status: String(br.status || 'pending_payment'),
              created_at: String(br.created_at || ''),
            });
          }
        }
        for (const pi of pendingBusIntents) {
          const refId = pi.bus_ticket_booking_id || pi.reference_id;
          const b = refId ? busMetaById.get(refId) : undefined;
          const seatsLabel = b?.seat_numbers.length ? `Seats ${b.seat_numbers.join(', ')}` : 'Bus Seat Ticket';
          nextUpiQueue.push({
            id: refId || pi.id,
            domain: 'bus_ticket',
            code: b?.booking_code || pi.intent_code || pi.id.slice(0, 8),
            status: b?.status || 'pending_payment',
            paymentIntentId: pi.id,
            utrRef: pi.upi_utr_ref || null,
            proofPath: pi.payment_proof_path || null,
            expectedAmountInr: Number(b?.total_fare_inr || pi.amount_inr || 0),
            submittedAmountInr: Number(pi.amount_inr || 0),
            customerName: b?.passenger_name || 'Bus Passenger',
            customerPhone: b?.passenger_phone || '',
            routeSummary: `${seatsLabel}${b?.boarding_point ? ` · ${b.boarding_point}` : ''}${
              b?.dropping_point ? ` → ${b.dropping_point}` : ''
            }`,
            vehicleClassSlug: 'bus',
            vehicleClassName: 'Inter-City Bus / Sumo',
            submittedAt: pi.updated_at || pi.created_at,
            createdAt: b?.created_at || pi.created_at,
            cancellationRequest: null,
          });
        }
      }

      // 1D. Turf, Court & Venue Booking Protected UPI Proofs (v40x)
      const pendingResourceIntents = rawIntents.filter(
        (pi) => pi.purpose === 'resource_booking' && pi.status === 'pending_manual'
      );
      if (pendingResourceIntents.length > 0) {
        const resBookingIds = Array.from(
          new Set(
            pendingResourceIntents
              .map((pi) => pi.resource_booking_id || pi.reference_id)
              .filter((id): id is string => Boolean(id))
          )
        );
        const resMetaById = new Map<
          string,
          {
            booking_code: string;
            guest_name: string;
            guest_phone: string;
            slot_label: string;
            booking_date: string;
            resource_name: string;
            listing_title: string;
            advance_amount_inr: number;
            convenience_fee_inr: number;
            booking_status: string;
            created_at: string;
          }
        >();
        if (resBookingIds.length > 0) {
          const { data: rbRows } = await supabase
            .from('resource_bookings')
            .select(
              'id, booking_code, guest_name, guest_phone, slot_label, booking_date, advance_amount_inr, convenience_fee_inr, total_amount_inr, booking_status, created_at, listings(title), listing_booking_resources(name)'
            )
            .in('id', resBookingIds);
          for (const rb of (rbRows || []) as Array<Record<string, unknown>>) {
            const lst = rb.listings as Record<string, unknown> | null;
            const resObj = rb.listing_booking_resources as Record<string, unknown> | null;
            resMetaById.set(String(rb.id), {
              booking_code: String(rb.booking_code || ''),
              guest_name: String(rb.guest_name || 'Venue Guest'),
              guest_phone: String(rb.guest_phone || ''),
              slot_label: String(rb.slot_label || ''),
              booking_date: String(rb.booking_date || ''),
              resource_name: String(resObj?.name || 'Court / Space'),
              listing_title: String(lst?.title || 'Sports Venue'),
              advance_amount_inr: Number(rb.advance_amount_inr || rb.total_amount_inr || 0),
              convenience_fee_inr: Number(rb.convenience_fee_inr || 0),
              booking_status: String(rb.booking_status || 'pending_payment'),
              created_at: String(rb.created_at || ''),
            });
          }
        }
        for (const pi of pendingResourceIntents) {
          const refId = pi.resource_booking_id || pi.reference_id;
          const b = refId ? resMetaById.get(refId) : undefined;
          nextUpiQueue.push({
            id: refId || pi.id,
            domain: 'resource_booking',
            code: b?.booking_code || pi.intent_code || pi.id.slice(0, 8),
            status: b?.booking_status || 'pending_payment',
            paymentIntentId: pi.id,
            utrRef: pi.upi_utr_ref || null,
            proofPath: pi.payment_proof_path || null,
            expectedAmountInr: b
              ? Number(b.advance_amount_inr || 0) + Number(b.convenience_fee_inr || 0) ||
                Number(pi.amount_inr || 0)
              : Number(pi.amount_inr || 0),
            submittedAmountInr: Number(pi.amount_inr || 0),
            customerName: b?.guest_name || 'Venue Guest',
            customerPhone: b?.guest_phone || '',
            routeSummary: [
              b?.listing_title,
              b?.resource_name,
              b?.booking_date && !(b.slot_label || '').includes(b.booking_date)
                ? b.booking_date
                : '',
              b?.slot_label,
            ]
              .filter(Boolean)
              .join(' · ') || 'Turf / Venue Slot',
            vehicleClassSlug: 'turf',
            vehicleClassName: 'Turf & Venue Booking',
            submittedAt: pi.updated_at || pi.created_at,
            createdAt: b?.created_at || pi.created_at,
            cancellationRequest: null,
          });
        }
      }

      // v40z: Include pending manual UPI Shop Orders & Restaurant Food Orders
      const pendingShopIntents = (rawIntents || []).filter(
        (pi) =>
          (pi.purpose === 'shop_order' || pi.purpose === 'shop_order_with_delivery') &&
          pi.status === 'pending_manual'
      );
      if (pendingShopIntents.length > 0) {
        const shopIds = Array.from(
          new Set(
            pendingShopIntents
              .map((pi) => pi.shop_order_id || pi.reference_id)
              .filter((v): v is string => Boolean(v))
          )
        );
        const shopMetaById = new Map<string, { order_code: string; customer_name: string; customer_phone: string; listing_title: string; total_amount_inr: number; order_status: string; created_at: string; handover_mode: string }>();
        if (shopIds.length > 0) {
          const { data: sRows } = await supabase
            .from('shop_orders')
            .select('id, order_code, customer_name, customer_phone, total_amount_inr, order_status, handover_mode, created_at, listings(title)')
            .in('id', shopIds);
          for (const so of (sRows || []) as Array<Record<string, unknown>>) {
            const lst = (Array.isArray(so.listings) ? so.listings[0] : so.listings) as Record<string, unknown> | undefined;
            shopMetaById.set(String(so.id), {
              order_code: String(so.order_code || ''),
              customer_name: String(so.customer_name || 'Shop Customer'),
              customer_phone: String(so.customer_phone || ''),
              listing_title: String(lst?.title || 'Local Shop'),
              total_amount_inr: Number(so.total_amount_inr || 0),
              order_status: String(so.order_status || 'pending_payment'),
              handover_mode: String(so.handover_mode || 'counter_pickup'),
              created_at: String(so.created_at || ''),
            });
          }
        }
        for (const pi of pendingShopIntents) {
          const refId = pi.shop_order_id || pi.reference_id;
          const so = refId ? shopMetaById.get(refId) : undefined;
          nextUpiQueue.push({
            id: refId || pi.id,
            domain: 'shop_order',
            code: so?.order_code || pi.intent_code || pi.id.slice(0, 8),
            status: so?.order_status || 'pending_payment',
            paymentIntentId: pi.id,
            utrRef: pi.upi_utr_ref || null,
            proofPath: pi.payment_proof_path || null,
            expectedAmountInr: Number(pi.amount_inr || so?.total_amount_inr || 0),
            submittedAmountInr: Number(pi.amount_inr || 0),
            customerName: so?.customer_name || 'Shop Customer',
            customerPhone: so?.customer_phone || '',
            routeSummary: `${so?.listing_title || 'Shop Order'} · ${so?.handover_mode === 'pick_n_drop' ? 'With Pick N Drop Delivery' : 'Counter Pickup'}`,
            vehicleClassSlug: 'shop',
            vehicleClassName: 'Shop Order',
            submittedAt: pi.updated_at || pi.created_at,
            createdAt: so?.created_at || pi.created_at,
            cancellationRequest: null,
          });
        }
      }

      const pendingRestIntents = (rawIntents || []).filter(
        (pi) =>
          (pi.purpose === 'restaurant_order' || pi.purpose === 'restaurant_order_with_delivery') &&
          pi.status === 'pending_manual'
      );
      if (pendingRestIntents.length > 0) {
        const restIds = Array.from(
          new Set(
            pendingRestIntents
              .map((pi) => pi.restaurant_order_id || pi.reference_id)
              .filter((v): v is string => Boolean(v))
          )
        );
        const restMetaById = new Map<string, { order_code: string; customer_name: string; customer_phone: string; listing_title: string; total_amount_inr: number; kitchen_status: string; created_at: string; fulfillment_mode: string }>();
        if (restIds.length > 0) {
          const { data: rRows } = await supabase
            .from('restaurant_orders')
            .select('id, order_code, customer_name, customer_phone, total_amount_inr, kitchen_status, fulfillment_mode, created_at, listings(title)')
            .in('id', restIds);
          for (const ro of (rRows || []) as Array<Record<string, unknown>>) {
            const lst = (Array.isArray(ro.listings) ? ro.listings[0] : ro.listings) as Record<string, unknown> | undefined;
            restMetaById.set(String(ro.id), {
              order_code: String(ro.order_code || ''),
              customer_name: String(ro.customer_name || 'Food Customer'),
              customer_phone: String(ro.customer_phone || ''),
              listing_title: String(lst?.title || 'Restaurant / Café'),
              total_amount_inr: Number(ro.total_amount_inr || 0),
              kitchen_status: String(ro.kitchen_status || 'pending_payment'),
              fulfillment_mode: String(ro.fulfillment_mode || 'takeaway'),
              created_at: String(ro.created_at || ''),
            });
          }
        }
        for (const pi of pendingRestIntents) {
          const refId = pi.restaurant_order_id || pi.reference_id;
          const ro = refId ? restMetaById.get(refId) : undefined;
          nextUpiQueue.push({
            id: refId || pi.id,
            domain: 'restaurant_order',
            code: ro?.order_code || pi.intent_code || pi.id.slice(0, 8),
            status: ro?.kitchen_status || 'pending_payment',
            paymentIntentId: pi.id,
            utrRef: pi.upi_utr_ref || null,
            proofPath: pi.payment_proof_path || null,
            expectedAmountInr: Number(pi.amount_inr || ro?.total_amount_inr || 0),
            submittedAmountInr: Number(pi.amount_inr || 0),
            customerName: ro?.customer_name || 'Food Customer',
            customerPhone: ro?.customer_phone || '',
            routeSummary: `${ro?.listing_title || 'Food Order'} · ${ro?.fulfillment_mode === 'pick_n_drop' ? 'With Pick N Drop Delivery' : ro?.fulfillment_mode === 'dine_in' ? 'Dine-In' : 'Takeaway'}`,
            vehicleClassSlug: 'food',
            vehicleClassName: 'Restaurant Food Order',
            submittedAt: pi.updated_at || pi.created_at,
            createdAt: ro?.created_at || pi.created_at,
            cancellationRequest: null,
          });
        }
      }

      // v41a: Include pending manual UPI Print & Digital Orders (METADATA ONLY — zero file access!)
      const pendingPrintIntents = (rawIntents || []).filter(
        (pi) =>
          (pi.purpose === 'print_order' || pi.purpose === 'print_order_with_delivery') &&
          pi.status === 'pending_manual'
      );
      if (pendingPrintIntents.length > 0) {
        const printIds = Array.from(
          new Set(
            pendingPrintIntents
              .map((pi) => pi.print_order_id || pi.reference_id)
              .filter((v): v is string => Boolean(v))
          )
        );
        const printMetaById = new Map<string, { order_code: string; listing_title: string; quoted_amount_inr: number; fulfillment_status: string; handover_mode: string; job_mode: string; created_at: string }>();
        if (printIds.length > 0) {
          const { data: pRows } = await supabase
            .from('print_orders')
            .select('id, order_code, quoted_amount_inr, fulfillment_status, handover_mode, job_mode, created_at, listings(title)')
            .in('id', printIds);
          for (const po of (pRows || []) as Array<Record<string, unknown>>) {
            const lst = (Array.isArray(po.listings) ? po.listings[0] : po.listings) as Record<string, unknown> | undefined;
            printMetaById.set(String(po.id), {
              order_code: String(po.order_code || ''),
              listing_title: String(lst?.title || 'Print Shop'),
              quoted_amount_inr: Number(po.quoted_amount_inr || 0),
              fulfillment_status: String(po.fulfillment_status || 'draft'),
              handover_mode: String(po.handover_mode || 'walk_in_pickup'),
              job_mode: String(po.job_mode || 'instant_print'),
              created_at: String(po.created_at || ''),
            });
          }
        }
        for (const pi of pendingPrintIntents) {
          const refId = pi.print_order_id || pi.reference_id;
          const po = refId ? printMetaById.get(refId) : undefined;
          nextUpiQueue.push({
            id: refId || pi.id,
            domain: 'print_order',
            code: po?.order_code || pi.intent_code || pi.id.slice(0, 8),
            status: po?.fulfillment_status || 'draft',
            paymentIntentId: pi.id,
            utrRef: pi.upi_utr_ref || null,
            proofPath: pi.payment_proof_path || null,
            expectedAmountInr: Number(pi.amount_inr || po?.quoted_amount_inr || 0),
            submittedAmountInr: Number(pi.amount_inr || 0),
            customerName: 'Print Customer',
            customerPhone: '',
            routeSummary: `${po?.listing_title || 'Print Order'} · ${po?.job_mode === 'custom_digital' ? 'Custom Digital' : 'Instant Print'} · ${po?.handover_mode === 'pick_n_drop' ? 'With Pick N Drop' : 'Counter Pickup'}`,
            vehicleClassSlug: 'print',
            vehicleClassName: 'Print & Digital Order',
            submittedAt: pi.updated_at || pi.created_at,
            createdAt: po?.created_at || pi.created_at,
            cancellationRequest: null,
          });
        }
      }

      // v41e: Include pending manual UPI Event Tickets
      const pendingEventIntents = (rawIntents || []).filter(
        (pi) => pi.purpose === 'event_ticket' && pi.status === 'pending_manual'
      );
      if (pendingEventIntents.length > 0) {
        const evtIds = Array.from(
          new Set(
            pendingEventIntents
              .map((pi) => pi.event_ticket_id || pi.reference_id)
              .filter((v): v is string => Boolean(v))
          )
        );
        const evtMetaById = new Map<string, { ticket_code: string; event_title: string; tier_name: string; qty: number; attendee_name: string; total_amount_inr: number; status: string; created_at: string }>();
        if (evtIds.length > 0) {
          const { data: eRows } = await supabase
            .from('event_tickets')
            .select('id, ticket_code, qty, attendee_name, total_amount_inr, status, created_at, bulletins:event_id(title), event_ticket_tiers:tier_id(name)')
            .in('id', evtIds);
          for (const et of (eRows || []) as Array<Record<string, unknown>>) {
            const b = et.bulletins as Record<string, unknown> | null;
            const t = et.event_ticket_tiers as Record<string, unknown> | null;
            evtMetaById.set(String(et.id), {
              ticket_code: String(et.ticket_code || ''),
              event_title: String(b?.title || 'Community Event'),
              tier_name: String(t?.name || 'Event Pass'),
              qty: Number(et.qty || 1),
              attendee_name: String(et.attendee_name || 'Guest'),
              total_amount_inr: Number(et.total_amount_inr || 0),
              status: String(et.status || 'pending_payment'),
              created_at: String(et.created_at || ''),
            });
          }
        }
        for (const pi of pendingEventIntents) {
          const refId = pi.event_ticket_id || pi.reference_id;
          const et = refId ? evtMetaById.get(refId) : undefined;
          nextUpiQueue.push({
            id: refId || pi.id,
            domain: 'event_ticket',
            code: et?.ticket_code || pi.intent_code || pi.id.slice(0, 8),
            status: et?.status || 'pending_payment',
            paymentIntentId: pi.id,
            utrRef: pi.upi_utr_ref || null,
            proofPath: pi.payment_proof_path || null,
            expectedAmountInr: Number(pi.amount_inr || et?.total_amount_inr || 0),
            submittedAmountInr: Number(pi.amount_inr || 0),
            customerName: et?.attendee_name || 'Event Attendee',
            customerPhone: '',
            routeSummary: `${et?.event_title || 'Event Ticket'} · ${et?.qty || 1} × ${et?.tier_name || 'Pass'}`,
            vehicleClassSlug: 'event',
            vehicleClassName: 'Event Ticket Pass',
            submittedAt: pi.updated_at || pi.created_at,
            createdAt: et?.created_at || pi.created_at,
            cancellationRequest: null,
          });
        }
      }

      // Sort oldest submission first so closest to 10-minute SLA is at the top
      nextUpiQueue.sort(
        (a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt)
      );
      setPaymentQueue(nextUpiQueue);

      // 2. Build Live Dispatch Queue (Paid / Active trips)
      const nextDispatch: MediatorDispatchItem[] = [];

      for (const o of rawOrders) {
        if (
          ![
            'escrow_held',
            'driver_assigned',
            'picked_up',
            'in_transit',
            'return_in_transit',
          ].includes(o.status)
        ) {
          continue;
        }
        const cust = o.customer_id ? profileMap.get(o.customer_id) : undefined;
        const vt = o.vehicle_type_id
          ? vTypeById.get(o.vehicle_type_id)
          : undefined;
        const drv = o.driver_id ? driverById.get(o.driver_id) : undefined;
        const modeLabel =
          o.service_mode === 'gas'
            ? 'LPG Cylinder 2-Way'
            : o.service_mode === 'passenger'
              ? 'Passenger Ride'
              : o.trip_type === 'two_way'
                ? 'Parcel 2-Way'
                : 'Parcel 1-Way';

        nextDispatch.push({
          id: o.id,
          domain: 'pick_n_drop',
          code: o.order_code,
          status: o.status,
          serviceLabel: modeLabel,
          customerName: cust?.full_name || o.recipient_name || 'Local Customer',
          customerPhone: cust?.phone || o.recipient_phone || '',
          pickupAddress: o.pickup_address,
          dropoffAddress: o.dropoff_address,
          fareInr: Number(o.quoted_fare_inr || 0),
          vehicleTypeId: o.vehicle_type_id,
          vehicleClassSlug: vt?.slug || drv?.vehicle_type || 'two_wheeler',
          vehicleClassName:
            vt?.name ||
            formatFleetClassLabel(
              vt?.slug || drv?.vehicle_type || 'two_wheeler'
            ),
          driverId: o.driver_id,
          driverName: drv?.full_name || null,
          driverPhone: drv?.phone || null,
          createdAt: o.created_at,
          paymentVerifiedAt: o.payment_verified_at,
        });
      }

      for (const b of rawVBookings) {
        if (!['confirmed', 'in_progress'].includes(b.status)) continue;
        const cust = b.customer_id ? profileMap.get(b.customer_id) : undefined;
        const listing = vListingById.get(b.vehicle_listing_id);
        const drv = b.assigned_driver_id
          ? driverById.get(b.assigned_driver_id)
          : undefined;

        nextDispatch.push({
          id: b.id,
          domain: 'vehicle_booking',
          code: b.booking_code,
          status: b.status,
          serviceLabel:
            b.booking_mode === 'full_vehicle'
              ? 'Full Vehicle Charter'
              : 'Scheduled Seat Booking',
          customerName: cust?.full_name || 'Vehicle Passenger',
          customerPhone: cust?.phone || '',
          pickupAddress: b.pickup_location,
          dropoffAddress: b.dropoff_location || listing?.title || 'Destination',
          fareInr: Number(b.total_fare_inr || 0),
          vehicleTypeId: null,
          vehicleClassSlug: normalizeFleetClassSlug(
            listing?.vehicle_type || drv?.vehicle_type || 'mini_van'
          ),
          vehicleClassName: formatFleetClassLabel(
            listing?.vehicle_type || drv?.vehicle_type || 'mini_van'
          ),
          driverId: b.assigned_driver_id,
          driverName: drv?.full_name || null,
          driverPhone: drv?.phone || null,
          createdAt: b.created_at,
          paymentVerifiedAt: b.updated_at,
        });
      }

      setDispatchItems(nextDispatch);

      // 3. Build Payouts, Photos & Disputes List
      const nextEscrows: MediatorEscrowItem[] = [];

      for (const o of rawOrders) {
        if (['awaiting_payment', 'payment_submitted'].includes(o.status)) {
          continue;
        }
        const tx = txByOrderId.get(o.id);
        const cust = o.customer_id ? profileMap.get(o.customer_id) : undefined;
        const drv = o.driver_id ? driverById.get(o.driver_id) : undefined;
        const milestones = deliveryMilestones[o.id] || {
          ...DEFAULT_MILESTONE,
          return_required: o.trip_type === 'two_way',
        };
        const fare = Number(o.quoted_fare_inr || 0);
        const payout =
          tx && Number(tx.driver_payout_inr) > 0
            ? Number(tx.driver_payout_inr)
            : Math.round(fare * 0.85);

        const stateLabel =
          o.status === 'disputed' || tx?.status === 'disputed'
            ? 'Held for Dispute'
            : o.status === 'completed' || tx?.status === 'released'
              ? 'Rider Payout Released'
              : o.status === 'cancelled' || tx?.status === 'refunded'
                ? 'Customer Refunded'
                : o.status === 'delivered_pending_confirm'
                  ? 'Handover Complete · Ready for Payout'
                  : 'Payment Held · Trip In Progress';

        nextEscrows.push({
          id: o.id,
          domain: 'pick_n_drop',
          code: o.order_code,
          status: o.status,
          escrowStateLabel: stateLabel,
          tripType: o.trip_type === 'two_way' ? 'two_way' : 'one_way',
          fareInr: fare,
          payoutAmountInr: payout,
          customerName: cust?.full_name || o.recipient_name || 'Local Customer',
          customerPhone: cust?.phone || o.recipient_phone || '',
          driverName: drv?.full_name || null,
          driverPhone: drv?.phone || null,
          routeSummary: `${o.pickup_address} → ${o.dropoff_address}`,
          disputeReason: o.dispute_reason,
          podStoragePath: o.pod_storage_path,
          podUploadedAt: o.pod_uploaded_at,
          podPurgeAt: o.pod_purge_at,
          payoutReleasedAt: o.payout_released_at,
          updatedAt: o.updated_at,
          otpMilestones: milestones,
        });
      }

      for (const b of rawVBookings) {
        if (b.status === 'pending_payment' && b.escrow_status === 'pending') {
          continue;
        }
        const cust = b.customer_id ? profileMap.get(b.customer_id) : undefined;
        const drv = b.assigned_driver_id
          ? driverById.get(b.assigned_driver_id)
          : undefined;
        const listing = vListingById.get(b.vehicle_listing_id);
        const milestones = vehicleMilestones[b.id] || DEFAULT_MILESTONE;
        const fare = Number(b.total_fare_inr || 0);
        const payout = Math.round(fare * 0.88);

        const stateLabel =
          b.status === 'disputed' || b.escrow_status === 'disputed'
            ? 'Held for Dispute'
            : b.escrow_status === 'released' || b.status === 'completed'
              ? 'Rider Payout Released'
              : b.escrow_status === 'refunded' || b.status === 'cancelled'
                ? 'Customer Refunded'
                : 'Payment Held (Charter)';

        nextEscrows.push({
          id: b.id,
          domain: 'vehicle_booking',
          code: b.booking_code,
          status: b.status,
          escrowStateLabel: stateLabel,
          tripType: 'scheduled',
          fareInr: fare,
          payoutAmountInr: payout,
          customerName: cust?.full_name || 'Vehicle Passenger',
          customerPhone: cust?.phone || '',
          driverName: drv?.full_name || null,
          driverPhone: drv?.phone || null,
          routeSummary: `${listing?.title || 'Scheduled Vehicle'} · ${b.pickup_location}${
            b.dropoff_location ? ` → ${b.dropoff_location}` : ''
          }`,
          disputeReason: b.dispute_reason,
          podStoragePath: b.pod_storage_path,
          podUploadedAt: b.pod_uploaded_at,
          podPurgeAt: b.pod_purge_at,
          payoutReleasedAt: b.payout_released_at,
          updatedAt: b.updated_at,
          otpMilestones: milestones,
          escrowStatus: b.escrow_status,
        });
      }

      setEscrowItems(nextEscrows);
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to load Dispatch Desk data.',
      });
    } finally {
      setLoading(false);
    }
  }, [setNotice]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadWorkspaceData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadWorkspaceData]);

  // Compute KPI metrics + extra quick-jump counts
  const kpis: MediatorKpiMetrics = useMemo(() => {
    const now = Date.now();
    const overdueSlaCount = paymentQueue.filter(
      (item) => computeUpiSlaStatus(item.submittedAt, now).isOverdue
    ).length;

    const activeFunded = escrowItems.filter(
      (e) =>
        !e.payoutReleasedAt &&
        e.status !== 'completed' &&
        e.status !== 'cancelled' &&
        e.status !== 'disputed' &&
        e.escrowStatus !== 'released' &&
        e.escrowStatus !== 'refunded' &&
        e.escrowStatus !== 'disputed'
    );

    const openDisputesCount = escrowItems.filter(
      (e) => e.status === 'disputed' || e.escrowStatus === 'disputed'
    ).length;

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();

    const releasedToday = escrowItems.filter((e) => {
      if (!e.payoutReleasedAt && e.status !== 'completed') return false;
      const ts = Date.parse(e.payoutReleasedAt || e.updatedAt);
      return Number.isFinite(ts) && ts >= todayMs;
    });

    return {
      pendingUpiCount: paymentQueue.length,
      overdueSlaCount,
      activeFundedEscrowsCount: activeFunded.length,
      activeFundedEscrowsValueInr: activeFunded.reduce(
        (sum, item) => sum + item.fareInr,
        0
      ),
      openDisputesCount,
      releasedTodayCount: releasedToday.length,
      releasedTodayInr: releasedToday.reduce(
        (sum, item) => sum + item.payoutAmountInr,
        0
      ),
    };
  }, [paymentQueue, escrowItems]);

  const awaitingRiderCount = useMemo(
    () => dispatchItems.filter((i) => !i.driverId).length,
    [dispatchItems]
  );

  const activeTripsInProgressCount = useMemo(
    () => dispatchItems.filter((i) => Boolean(i.driverId)).length,
    [dispatchItems]
  );

  // 5-tier online rider count bar
  const onlineRidersByTier = useMemo(() => {
    const map: Record<FleetClassSlug, { online: number; totalVerified: number }> = {
      cycle_rickshaw: { online: 0, totalVerified: 0 },
      two_wheeler: { online: 0, totalVerified: 0 },
      e_rickshaw: { online: 0, totalVerified: 0 },
      mini_van: { online: 0, totalVerified: 0 },
      pickup_truck: { online: 0, totalVerified: 0 },
    };
    for (const d of drivers) {
      const kycOk = d.kyc_verified || d.kyc_status === 'verified';
      if (!d.is_active || !kycOk) continue;
      const slug = normalizeFleetClassSlug(d.vehicle_type) as FleetClassSlug;
      if (map[slug]) {
        map[slug].totalVerified += 1;
        if (d.is_online) {
          map[slug].online += 1;
        }
      }
    }
    return map;
  }, [drivers]);

  // Action 1A: Verify Payment Proof -> Release to Dispatch
  const handleVerifyPayment = async (
    item: MediatorPaymentQueueItem,
    note?: string
  ) => {
    setBusyId(item.id);
    setNotice(null);
    try {
      const { error } = await supabase.rpc('mediator_verify_upi_payment', {
        p_booking_id: item.id,
        p_decision: 'verify',
        p_notes:
          note || 'Payment reference verified and confirmed via Protected UPI',
      });
      if (error) {
        setNotice({
          type: 'error',
          text: mapDuplicateUtrError(error),
        });
        return;
      }
      setNotice({
        type: 'success',
        text: `Verified payment proof for ${item.code}. Released to Live Dispatch.`,
      });
      await loadWorkspaceData();
      emitBadgesRefresh('mediator_verify_payment');
    } finally {
      setBusyId(null);
    }
  };

  // Action 1B: Reject Payment Proof (mandatory reason)
  const handleRejectPayment = async (
    item: MediatorPaymentQueueItem,
    reason: string
  ) => {
    setBusyId(item.id);
    setNotice(null);
    try {
      const { error } = await supabase.rpc('mediator_verify_upi_payment', {
        p_booking_id: item.id,
        p_decision: 'reject',
        p_notes: reason,
      });
      if (error) {
        setNotice({
          type: 'error',
          text:
            error.message ||
            'Could not reject payment proof. Please try again.',
        });
        return;
      }
      setNotice({
        type: 'info',
        text: `Rejected payment proof for ${item.code}. Reference unlocked so customer can resubmit.`,
      });
      await loadWorkspaceData();
      emitBadgesRefresh('mediator_reject_payment');
    } finally {
      setBusyId(null);
    }
  };

  // Action 1C: Short-lived 60s Signed URL for Private UPI Receipt
  const handleOpenProofSignedUrl = async (
    proofPath: string
  ): Promise<string | null> => {
    if (!proofPath) return null;
    const clean = proofPath.replace(/^\/+/, '');
    const bucketsToTry = ['payment-proofs', 'kyc-documents', 'delivery-pods'];
    for (const bucket of bucketsToTry) {
      const stripped = clean.startsWith(`${bucket}/`)
        ? clean.slice(bucket.length + 1)
        : clean;
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(stripped, 60);
      if (!error && data?.signedUrl) {
        return data.signedUrl;
      }
    }
    return null;
  };

  // Action 2: Assign / Reassign Verified Rider
  const handleAssignDriver = async (params: {
    item: MediatorDispatchItem;
    driverId: string;
    vehicleTypeId: string | null;
    reason?: string;
  }) => {
    setBusyId(params.item.id);
    setNotice(null);
    try {
      const { error } = await supabase.rpc('mediator_dispatch_driver', {
        p_booking_id: params.item.id,
        p_driver_id: params.driverId,
        p_vehicle_type_id: params.vehicleTypeId,
        p_reason: params.reason || null,
      });
      if (error) {
        setNotice({
          type: 'error',
          text: error.message || 'Unable to dispatch rider for this booking.',
        });
        return;
      }
      setNotice({
        type: 'success',
        text: `Rider dispatched to ${params.item.code}.`,
      });
      await loadWorkspaceData();
      emitBadgesRefresh('mediator_dispatch_driver');
    } finally {
      setBusyId(null);
    }
  };

  // Action 3A: Resolve Payout / Hold Dispute / Refund Customer
  const handleResolveEscrow = async (
    item: MediatorEscrowItem,
    action: EscrowResolutionAction,
    reason?: string
  ) => {
    setBusyId(item.id);
    setNotice(null);
    try {
      const { error } = await supabase.rpc('mediator_resolve_escrow_payout', {
        p_booking_id: item.id,
        p_action: action,
        p_reason: reason || null,
      });
      if (error) {
        setNotice({
          type: 'error',
          text:
            error.message ||
            'Unable to complete payout resolution. Please verify handover milestones.',
        });
        return;
      }
      const actionLabel =
        action === 'release_to_driver'
          ? 'Rider payout released'
          : action === 'freeze_dispute'
            ? 'Booking held for dispute'
            : 'Customer refund approved';
      setNotice({
        type: 'success',
        text: `${actionLabel} for ${item.code}.`,
      });
      await loadWorkspaceData();
      emitBadgesRefresh('mediator_resolve_escrow');
    } finally {
      setBusyId(null);
    }
  };

  // Action 3B: Short-lived 60s Signed URL for Private 48h Delivery Photo
  const handleGetPodSignedUrl = async (
    podStoragePath: string
  ): Promise<{
    signedUrl: string | null;
    purgedOrMissing: boolean;
    error: string | null;
  }> => {
    if (!podStoragePath) {
      return { signedUrl: null, purgedOrMissing: true, error: null };
    }
    const clean = podStoragePath
      .replace(/^\/+/, '')
      .replace(/^delivery-pods\//, '');
    const { data, error } = await supabase.storage
      .from('delivery-pods')
      .createSignedUrl(clean, 60);

    if (error || !data?.signedUrl) {
      const msg = (error?.message || '').toLowerCase();
      if (
        msg.includes('not found') ||
        msg.includes('object not found') ||
        msg.includes('404')
      ) {
        return { signedUrl: null, purgedOrMissing: true, error: null };
      }
      return {
        signedUrl: null,
        purgedOrMissing: false,
        error:
          error?.message || 'Unable to generate 60s delivery photo preview.',
      };
    }

    return { signedUrl: data.signedUrl, purgedOrMissing: false, error: null };
  };

  const navItems = useMemo<
    Array<{
      id: MediatorSectionId;
      label: string;
      shortLabel: string;
      description: string;
      icon: React.ComponentType<{ className?: string }>;
      badge?: number;
      badgeTone?: 'amber' | 'rose' | 'sky';
    }>
  >(
    () => [
      {
        id: 'overview',
        label: 'Live Pulse',
        shortLabel: 'Live Pulse',
        description: 'Urgent SLA alerts, dispatch counts & online fleet bar',
        icon: LayoutDashboard,
      },
      {
        id: 'upi_queue',
        label: 'Payment Proofs (10m SLA)',
        shortLabel: 'Payment Proofs',
        description: 'Verify payment references & release trips to dispatch',
        icon: ShieldCheck,
        badge: kpis.pendingUpiCount > 0 ? kpis.pendingUpiCount : undefined,
        badgeTone: kpis.overdueSlaCount > 0 ? 'rose' : 'amber',
      },
      {
        id: 'live_dispatch',
        label: 'Live Dispatch',
        shortLabel: 'Live Dispatch',
        description: '5-tier fleet class matching & verified rider assignment',
        icon: Truck,
        badge: awaitingRiderCount > 0 ? awaitingRiderCount : undefined,
        badgeTone: 'sky',
      },
      {
        id: 'escrow_payouts',
        label: 'Payouts, Photos & Disputes',
        shortLabel: 'Payouts & Disputes',
        description: 'Handover milestones, 48h delivery photos & disputes',
        icon: Wallet,
        badge: kpis.openDisputesCount > 0 ? kpis.openDisputesCount : undefined,
        badgeTone: 'rose',
      },
      {
        id: 'audit_history',
        label: 'My Activity Log',
        shortLabel: 'Activity Log',
        description: 'Searchable log of verifications, assignments & payouts',
        icon: FileText,
      },
    ],
    [
      kpis.pendingUpiCount,
      kpis.overdueSlaCount,
      kpis.openDisputesCount,
      awaitingRiderCount,
    ]
  );

  const mobileSelectOptions = useMemo<CustomSelectOption[]>(
    () =>
      navItems.map((item) => ({
        value: item.id,
        label:
          typeof item.badge === 'number' && item.badge > 0
            ? `${item.label} (${item.badge})`
            : item.label,
        triggerLabel:
          typeof item.badge === 'number' && item.badge > 0
            ? `Dispatch Desk / ${item.label} (${item.badge})`
            : `Dispatch Desk / ${item.label}`,
        description: item.description,
      })),
    [navItems]
  );

  return (
    <div
      data-testid="mediator-workspace-root"
      className="w-full max-w-full overflow-x-hidden"
    >
      {/* Top Sleek Dispatch Desk Header Bar */}
      <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--ps-accent)]/12 px-2.5 py-0.5 text-[11px] font-bold text-[var(--ps-accent)]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Dispatch Desk · Protected UPI
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
              <Lock className="h-3 w-3 text-emerald-500" />
              Zero-Secret Handover Milestones · Private 60s Previews
            </span>
          </div>
          <h1 className="text-lg font-extrabold tracking-tight text-[var(--ps-text)] sm:text-xl truncate">
            Dispatch &amp; Payment Verification Desk
          </h1>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Logged in as{' '}
            <strong className="text-[var(--ps-text)]">
              {(typeof authUser?.user_metadata?.full_name === 'string'
                ? authUser.user_metadata.full_name
                : null) ||
                authUser?.email ||
                'Active Dispatcher'}
            </strong>{' '}
            · Verify payment proofs within 10 minutes, assign verified riders by
            fleet class, and release payouts upon handover completion.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLiveFleetMapOpen(true)}
            data-testid="mediator-live-fleet-btn"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition-colors cursor-pointer"
          >
            <Radio className="h-3.5 w-3.5" />
            <span>Live Fleet Map</span>
          </button>
          <button
            type="button"
            onClick={() => void loadWorkspaceData()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            Sync Live Queues
          </button>
        </div>
      </div>

      {/* Mobile Single Breadcrumb Selector (< lg) */}
      <div className="mb-3 lg:hidden">
        <CustomSelectModal
          label="Switch Dispatch Desk Section"
          hideLabel
          testId="mediator-nav-mobile-trigger"
          options={mobileSelectOptions}
          value={activeSection}
          onChange={(nextId) => setActiveSection(nextId as MediatorSectionId)}
        />
      </div>

      {/* Main v40 Console Layout: Fixed w-60 Desktop Sidebar + Overflow-Safe Main Pane */}
      <div className="flex w-full max-w-full flex-col gap-4 lg:flex-row lg:items-start">
        {/* Desktop Sidebar (w-60 shrink-0) */}
        <aside
          aria-label="Dispatch Desk Navigation"
          className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 space-y-1"
        >
          <div className="px-2.5 py-2 border-b border-[var(--ps-border)] mb-1">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Dispatch Operations
            </p>
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`mediator-nav-${item.id}`}
                onClick={() => setActiveSection(item.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs'
                    : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-bg)] hover:text-[var(--ps-text)]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10px] font-extrabold tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : item.badgeTone === 'rose'
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : item.badgeTone === 'sky'
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </aside>

        {/* Main Content Pane (flex-1 min-w-0 max-w-full overflow-x-hidden) */}
        <main className="flex-1 min-w-0 max-w-full overflow-x-hidden">
          {activeSection === 'overview' && (
            <div className="space-y-4">
              {/* 5 Clickable Urgent Quick-Jump Cards */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
                {/* 1. Pending UPI Proofs */}
                <button
                  type="button"
                  onClick={() => setActiveSection('upi_queue')}
                  data-testid="kpi-pending-upi"
                  className="group flex flex-col justify-between rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 text-left hover:border-[var(--ps-accent)]/60 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Pending UPI Proofs
                    </span>
                    <Clock className="h-4 w-4 text-amber-500" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-extrabold text-[var(--ps-text)]">
                      {kpis.pendingUpiCount}
                    </span>
                    <span className="text-[11px] text-[var(--ps-text-muted)]">
                      awaiting check
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-[11px] font-semibold text-[var(--ps-accent)]">
                    <span>Open 10m SLA Queue</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>

                {/* 2. Overdue > 10m SLA */}
                <button
                  type="button"
                  onClick={() => setActiveSection('upi_queue')}
                  data-testid="kpi-overdue-sla"
                  className={`group flex flex-col justify-between rounded-2xl border p-4 text-left transition-colors cursor-pointer ${
                    kpis.overdueSlaCount > 0
                      ? 'border-rose-500/60 bg-rose-500/5 hover:border-rose-500'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-[var(--ps-accent)]/60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Overdue &gt; 10m SLA
                    </span>
                    <AlertTriangle
                      className={`h-4 w-4 ${
                        kpis.overdueSlaCount > 0
                          ? 'text-rose-500 animate-pulse'
                          : 'text-emerald-500'
                      }`}
                    />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span
                      className={`font-mono text-2xl font-extrabold ${
                        kpis.overdueSlaCount > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-[var(--ps-text)]'
                      }`}
                    >
                      {kpis.overdueSlaCount}
                    </span>
                    <span className="text-[11px] text-[var(--ps-text-muted)]">
                      past 10m target
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-[11px] font-semibold text-[var(--ps-accent)]">
                    <span>Review Overdue Proofs</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>

                {/* 3. Awaiting Rider Assignment */}
                <button
                  type="button"
                  onClick={() => setActiveSection('live_dispatch')}
                  data-testid="kpi-awaiting-rider"
                  className="group flex flex-col justify-between rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 text-left hover:border-[var(--ps-accent)]/60 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Awaiting Rider Assignment
                    </span>
                    <UserCheck className="h-4 w-4 text-sky-500" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-extrabold text-[var(--ps-text)]">
                      {awaitingRiderCount}
                    </span>
                    <span className="text-[11px] text-[var(--ps-text-muted)]">
                      paid &amp; ready
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-[11px] font-semibold text-[var(--ps-accent)]">
                    <span>Assign Verified Rider</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>

                {/* 4. Active Trips In Progress */}
                <button
                  type="button"
                  onClick={() => setActiveSection('live_dispatch')}
                  data-testid="kpi-active-trips"
                  className="group flex flex-col justify-between rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 text-left hover:border-[var(--ps-accent)]/60 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Active Trips In Progress
                    </span>
                    <Truck className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-extrabold text-[var(--ps-text)]">
                      {activeTripsInProgressCount}
                    </span>
                    <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      ₹{kpis.activeFundedEscrowsValueInr.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-[11px] font-semibold text-[var(--ps-accent)]">
                    <span>Track Live Dispatch</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>

                {/* 5. Open Disputes / Frozen Payouts */}
                <button
                  type="button"
                  onClick={() => setActiveSection('escrow_payouts')}
                  data-testid="kpi-open-disputes"
                  className={`group flex flex-col justify-between rounded-2xl border p-4 text-left transition-colors cursor-pointer ${
                    kpis.openDisputesCount > 0
                      ? 'border-rose-500/60 bg-rose-500/5 hover:border-rose-500'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-[var(--ps-accent)]/60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Open Disputes / Frozen Payouts
                    </span>
                    <ShieldAlert
                      className={`h-4 w-4 ${
                        kpis.openDisputesCount > 0
                          ? 'text-rose-500'
                          : 'text-[var(--ps-text-muted)]'
                      }`}
                    />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span
                      className={`font-mono text-2xl font-extrabold ${
                        kpis.openDisputesCount > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-[var(--ps-text)]'
                      }`}
                    >
                      {kpis.openDisputesCount}
                    </span>
                    <span className="text-[11px] text-[var(--ps-text-muted)]">
                      today paid: ₹{kpis.releasedTodayInr.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-[11px] font-semibold text-[var(--ps-accent)]">
                    <span>Inspect Photos &amp; Resolve</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>
              </div>

              {/* Live 5-Tier Online Rider Count Bar */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-emerald-500" />
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text)]">
                      Live 5-Tier Online Rider Availability
                    </h2>
                  </div>
                  <span className="text-[11px] text-[var(--ps-text-muted)]">
                    Cycle Rickshaw · Scooty · Auto · Mini Van · Bolero
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  {FLEET_PULSE_TIERS.map((tier) => {
                    const stats = onlineRidersByTier[tier.slug];
                    return (
                      <button
                        key={tier.slug}
                        type="button"
                        onClick={() => setActiveSection('live_dispatch')}
                        className="flex flex-col justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-left hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-[var(--ps-text)] truncate">
                            {tier.label}
                          </span>
                          <Bike className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                        </div>
                        <div className="mt-2 flex items-baseline justify-between">
                          <span className="inline-flex items-center gap-1.5 font-mono text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                            <span
                              className={`h-2 w-2 rounded-full ${
                                stats.online > 0
                                  ? 'bg-emerald-500'
                                  : 'bg-slate-400'
                              }`}
                            />
                            {stats.online} online
                          </span>
                          <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                            / {stats.totalVerified} KYC
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Urgent UPI Proofs Preview inside Live Pulse */}
              <MediatorVerificationQueue
                items={paymentQueue}
                loading={loading}
                busyId={busyId}
                onRefresh={() => void loadWorkspaceData()}
                onVerify={handleVerifyPayment}
                onReject={handleRejectPayment}
                onOpenProofSignedUrl={handleOpenProofSignedUrl}
              />
            </div>
          )}

          {activeSection === 'upi_queue' && (
            <MediatorVerificationQueue
              items={paymentQueue}
              loading={loading}
              busyId={busyId}
              onRefresh={() => void loadWorkspaceData()}
              onVerify={handleVerifyPayment}
              onReject={handleRejectPayment}
              onOpenProofSignedUrl={handleOpenProofSignedUrl}
            />
          )}

          {activeSection === 'live_dispatch' && (
            <MediatorLiveDispatchPanel
              items={dispatchItems}
              drivers={drivers}
              vehicleTypes={vehicleTypes}
              loading={loading}
              busyId={busyId}
              onRefresh={() => void loadWorkspaceData()}
              onAssignDriver={handleAssignDriver}
            />
          )}

          {activeSection === 'escrow_payouts' && (
            <MediatorEscrowPayoutsPanel
              items={escrowItems}
              loading={loading}
              busyId={busyId}
              onRefresh={() => void loadWorkspaceData()}
              onResolveEscrow={handleResolveEscrow}
              onGetPodSignedUrl={handleGetPodSignedUrl}
            />
          )}

          {activeSection === 'audit_history' && (
            <MediatorAuditHistory
              logs={auditLogs}
              loading={loading}
              onRefresh={() => void loadWorkspaceData()}
            />
          )}
        </main>
      </div>

      <LiveFleetMapModal
        open={liveFleetMapOpen}
        hubId={null}
        hubName="Dispatch Hub"
        onClose={() => setLiveFleetMapOpen(false)}
      />
    </div>
  );
}

export default MediatorWorkspace;
