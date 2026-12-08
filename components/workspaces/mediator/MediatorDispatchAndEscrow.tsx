'use client';

import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bike,
  CheckCircle2,
  Clock,
  Eye,
  Lock,
  MapPin,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Truck,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { FormModal } from '@/components/ui/FormModal';
import { useModalLock } from '@/hooks/useModalLock';
import {
  formatFleetClassLabel,
  normalizeFleetClassSlug,
  POD_PURGED_POLICY_MESSAGE,
  type FleetClassSlug,
  type MediatorDispatchItem,
  type MediatorDomainFilter,
  type MediatorDriverOption,
  type MediatorEscrowItem,
  type MediatorVehicleType,
} from '@/lib/mediator/types';

// ============================================================================
// PART A: Live Dispatch Panel (5-Tier Fleet Matching & Rider Assignment)
// ============================================================================

export interface MediatorLiveDispatchProps {
  items: MediatorDispatchItem[];
  drivers: MediatorDriverOption[];
  vehicleTypes: MediatorVehicleType[];
  loading: boolean;
  busyId: string | null;
  onRefresh: () => void;
  onAssignDriver: (params: {
    item: MediatorDispatchItem;
    driverId: string;
    vehicleTypeId: string | null;
    reason?: string;
  }) => Promise<void>;
}

const FLEET_CLASS_FILTER_PILLS: Array<{
  id: 'all' | FleetClassSlug;
  label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'cycle_rickshaw', label: 'Cycle Rickshaw' },
  { id: 'two_wheeler', label: 'Scooty' },
  { id: 'e_rickshaw', label: 'Auto' },
  { id: 'mini_van', label: 'Mini Van' },
  { id: 'pickup_truck', label: 'Bolero' },
];

export function MediatorLiveDispatchPanel({
  items,
  drivers,
  vehicleTypes,
  loading,
  busyId,
  onRefresh,
  onAssignDriver,
}: MediatorLiveDispatchProps) {
  const [domainFilter, setDomainFilter] = useState<MediatorDomainFilter>('all');
  const [fleetClassFilter, setFleetClassFilter] = useState<
    'all' | FleetClassSlug
  >('all');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'unassigned' | 'assigned'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Assign / Reassign FormModal state
  const [assignTarget, setAssignTarget] = useState<MediatorDispatchItem | null>(
    null
  );
  const [selectedFleetSlug, setSelectedFleetSlug] = useState<string>('');
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [reassignReason, setReassignReason] = useState<string>('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const openAssignModal = (item: MediatorDispatchItem) => {
    const initialSlug = normalizeFleetClassSlug(item.vehicleClassSlug);
    setAssignTarget(item);
    setSelectedFleetSlug(initialSlug);
    setSelectedDriverId(item.driverId || '');
    setReassignReason('');
    setReasonTouched(false);
    setSubmitAttempted(false);
  };

  const closeAssignModal = () => {
    setAssignTarget(null);
    setSelectedFleetSlug('');
    setSelectedDriverId('');
    setReassignReason('');
    setReasonTouched(false);
    setSubmitAttempted(false);
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (domainFilter !== 'all' && item.domain !== domainFilter) return false;
      if (fleetClassFilter !== 'all') {
        const itemFleet = normalizeFleetClassSlug(item.vehicleClassSlug);
        if (itemFleet !== fleetClassFilter) return false;
      }
      if (statusFilter === 'unassigned' && item.driverId) return false;
      if (statusFilter === 'assigned' && !item.driverId) return false;
      if (!q) return true;
      return (
        item.code.toLowerCase().includes(q) ||
        item.customerName.toLowerCase().includes(q) ||
        item.pickupAddress.toLowerCase().includes(q) ||
        item.dropoffAddress.toLowerCase().includes(q) ||
        (item.driverName || '').toLowerCase().includes(q)
      );
    });
  }, [items, domainFilter, fleetClassFilter, statusFilter, searchQuery]);

  const fleetSelectOptions: CustomSelectOption[] = useMemo(() => {
    const canonical: FleetClassSlug[] = [
      'cycle_rickshaw',
      'two_wheeler',
      'e_rickshaw',
      'mini_van',
      'pickup_truck',
    ];
    return canonical.map((slug) => {
      const verifiedOnlineCount = drivers.filter(
        (d) =>
          d.is_active &&
          (d.kyc_verified || d.kyc_status === 'verified') &&
          d.is_online &&
          normalizeFleetClassSlug(d.vehicle_type) === slug
      ).length;
      return {
        value: slug,
        label: formatFleetClassLabel(slug),
        description: `${verifiedOnlineCount} verified online rider(s) ready`,
      };
    });
  }, [drivers]);

  // Verified, active drivers matching the selected fleet tier
  const eligibleDrivers = useMemo(() => {
    const targetSlug = normalizeFleetClassSlug(selectedFleetSlug);
    return drivers
      .filter((d) => {
        const isKycOk = d.kyc_verified || d.kyc_status === 'verified';
        if (!d.is_active || !isKycOk) return false;
        return normalizeFleetClassSlug(d.vehicle_type) === targetSlug;
      })
      .sort((a, b) => {
        if (a.is_online !== b.is_online) return a.is_online ? -1 : 1;
        return a.full_name.localeCompare(b.full_name);
      });
  }, [drivers, selectedFleetSlug]);

  const riderSelectOptions = useMemo<CustomSelectOption[]>(() => {
    return eligibleDrivers.map((d) => {
      const ratingNum = Number(d.avg_rating || 0);
      const countNum = Number(d.rating_count || 0);
      const ratingPart =
        countNum > 0
          ? `★ ${ratingNum.toFixed(1)} (${countNum})`
          : '★ New Rider';
      const hubPart = d.hub_name || 'Main Hub';
      const statusDot = d.is_online ? '● Online' : '○ Offline';
      return {
        value: d.id,
        label: `${d.full_name} · ${statusDot} · ${ratingPart}`,
        description: `${formatFleetClassLabel(d.vehicle_type)} · ${
          d.vehicle_reg_no || 'Reg Verified'
        } · ${hubPart} · ${d.phone}`,
      };
    });
  }, [eligibleDrivers]);

  const selectedDriverObj = useMemo(
    () => eligibleDrivers.find((d) => d.id === selectedDriverId) || null,
    [eligibleDrivers, selectedDriverId]
  );

  const isReassignment = Boolean(
    assignTarget?.driverId &&
      selectedDriverId &&
      assignTarget.driverId !== selectedDriverId
  );

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    if (!selectedDriverId) {
      errs.push('Please select a verified rider for this trip.');
    }
    if (isReassignment && reassignReason.trim().length < 4) {
      errs.push(
        'A reassignment reason (minimum 4 characters) is required when changing an already assigned rider.'
      );
    }
    return errs;
  }, [selectedDriverId, isReassignment, reassignReason]);

  const matchedVehicleTypeId = useMemo(() => {
    const targetSlug = normalizeFleetClassSlug(selectedFleetSlug);
    const found = vehicleTypes.find(
      (vt) => normalizeFleetClassSlug(vt.slug) === targetSlug
    );
    return found?.id || assignTarget?.vehicleTypeId || null;
  }, [vehicleTypes, selectedFleetSlug, assignTarget]);

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-4">
      {/* Header + Filters */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[var(--ps-text)]">
              Live Dispatch
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Assign or reassign verified riders by fleet class (Cycle Rickshaw
              · Scooty · Auto · Mini Van · Bolero).
            </p>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            Refresh Dispatch
          </button>
        </div>

        {/* 2-Pill Domain Switcher + Status Filter + Search */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Trips' },
                { id: 'pick_n_drop', label: 'Pick N Drop Trips' },
                {
                  id: 'vehicle_booking',
                  label: 'Scheduled Vehicle Bookings',
                },
              ] as const
            ).map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDomainFilter(d.id)}
                className={`inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold transition-colors cursor-pointer ${
                  domainFilter === d.id
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {d.label}
              </button>
            ))}

            <div className="mx-1 h-4 w-px bg-[var(--ps-border)] hidden sm:block" />

            {(
              [
                { id: 'all', label: 'All Statuses' },
                { id: 'unassigned', label: 'Awaiting Rider' },
                { id: 'assigned', label: 'Rider Assigned' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStatusFilter(s.id)}
                className={`inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                  statusFilter === s.id
                    ? 'border border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search order code, address, customer..."
              aria-label="Search live dispatch trips"
              className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>
        </div>

        {/* 5-Tier Fleet Class Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--ps-border)] pt-2.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] mr-1">
            Fleet Class:
          </span>
          {FLEET_CLASS_FILTER_PILLS.map((fc) => {
            const active = fleetClassFilter === fc.id;
            return (
              <button
                key={fc.id}
                type="button"
                onClick={() => setFleetClassFilter(fc.id)}
                className={`inline-flex h-7 items-center rounded-md px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {fc.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Dispatch List */}
      {loading && items.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="dd-shimmer h-28 w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]"
            />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-6 py-10 text-center">
          <Truck className="h-9 w-9 text-[var(--ps-text-muted)] mb-2.5" />
          <h3 className="text-sm font-bold text-[var(--ps-text)]">
            No Active Dispatch Bookings Found
          </h3>
          <p className="mt-1 max-w-md text-xs text-[var(--ps-text-muted)]">
            Bookings appear here immediately after their payment proof is
            verified.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => {
            const isAssigned = Boolean(item.driverId);
            const isBusy = busyId === item.id;
            return (
              <div
                key={`${item.domain}-${item.id}`}
                data-testid={`dispatch-card-${item.code}`}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--ps-text)]">
                        {item.code}
                      </span>

                      <span className="inline-flex items-center rounded-md bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[11px] font-bold text-[var(--ps-accent)]">
                        {item.serviceLabel}
                      </span>

                      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]">
                        <Bike className="h-3 w-3 text-[var(--ps-accent)]" />
                        {item.vehicleClassName ||
                          formatFleetClassLabel(item.vehicleClassSlug)}
                      </span>

                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          isAssigned
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {isAssigned ? (
                          <>
                            <UserCheck className="h-3 w-3" />
                            Rider Assigned ({item.status.replace(/_/g, ' ')})
                          </>
                        ) : (
                          <>
                            <Clock className="h-3 w-3" />
                            Awaiting Rider Assignment
                          </>
                        )}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ps-text)]">
                      <span className="inline-flex items-center gap-1 font-medium">
                        <MapPin className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                        {item.pickupAddress}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 text-[var(--ps-text-muted)] shrink-0" />
                      <span className="inline-flex items-center gap-1 font-medium">
                        <MapPin className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                        {item.dropoffAddress}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ps-text-muted)]">
                      <span>
                        Customer:{' '}
                        <strong className="text-[var(--ps-text)]">
                          {item.customerName}
                        </strong>
                        {item.customerPhone ? ` (${item.customerPhone})` : ''}
                      </span>
                      <span>
                        Paid Fare:{' '}
                        <strong className="font-mono text-[var(--ps-text)]">
                          ₹{item.fareInr.toLocaleString('en-IN')}
                        </strong>
                      </span>
                      {item.driverName && (
                        <span>
                          Assigned Rider:{' '}
                          <strong className="text-emerald-600 dark:text-emerald-400">
                            {item.driverName}
                          </strong>
                          {item.driverPhone ? ` (${item.driverPhone})` : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openAssignModal(item)}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                        isAssigned
                          ? 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                          : 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs hover:opacity-90'
                      }`}
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      {isAssigned ? 'Reassign Rider' : 'Assign Rider'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Assign / Reassign Rider FormModal */}
      <FormModal
        isOpen={Boolean(assignTarget)}
        title={
          assignTarget?.driverId
            ? `Reassign Rider (${assignTarget.code})`
            : `Assign Verified Rider (${assignTarget?.code || ''})`
        }
        subtitle="Only active riders with verified KYC matching the required fleet class can be dispatched."
        hints={[
          'Online riders are listed first with their live star rating and hub.',
          'When reassigning an already assigned trip, a short reason is required for the activity log.',
        ]}
        isDirty={
          Boolean(selectedDriverId) &&
          (selectedDriverId !== (assignTarget?.driverId || '') ||
            reassignReason.trim().length > 0)
        }
        isValid={validationErrors.length === 0}
        validationSummary={validationErrors}
        onSubmitAttempt={() => {
          setReasonTouched(true);
          setSubmitAttempted(true);
        }}
        submitLabel={
          assignTarget?.driverId ? 'Confirm Reassignment' : 'Dispatch Rider'
        }
        confirmSubmitTitle={
          assignTarget?.driverId
            ? 'Confirm Rider Reassignment'
            : 'Confirm Rider Dispatch'
        }
        confirmSubmitDescription={
          assignTarget
            ? `Dispatch selected rider to ${assignTarget.code}?`
            : undefined
        }
        isSubmitting={Boolean(assignTarget && busyId === assignTarget.id)}
        maxWidthClassName="max-w-xl"
        onSubmit={async () => {
          if (!assignTarget || validationErrors.length > 0) return;
          await onAssignDriver({
            item: assignTarget,
            driverId: selectedDriverId,
            vehicleTypeId: matchedVehicleTypeId,
            reason: isReassignment ? reassignReason.trim() : undefined,
          });
          closeAssignModal();
        }}
        onClose={closeAssignModal}
      >
        {assignTarget && (
          <div className="space-y-4">
            {/* Route summary */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[var(--ps-text)]">
                  {assignTarget.code} · {assignTarget.serviceLabel}
                </span>
                <span className="font-mono font-bold text-[var(--ps-text)]">
                  ₹{assignTarget.fareInr.toLocaleString('en-IN')}
                </span>
              </div>
              <p className="text-[var(--ps-text-muted)]">
                {assignTarget.pickupAddress} → {assignTarget.dropoffAddress}
              </p>
            </div>

            {/* 5-Tier Fleet Class Selector (CustomSelectModal) */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[var(--ps-text)]">
                Fleet Class Tier
              </label>
              <CustomSelectModal
                label="Select Fleet Class Tier"
                hideLabel
                options={fleetSelectOptions}
                value={selectedFleetSlug}
                onChange={(nextSlug) => {
                  setSelectedFleetSlug(nextSlug);
                  setSelectedDriverId('');
                }}
              />
            </div>

            {/* Verified Rider Selector (CustomSelectModal showing Online dot, Star Rating & Hub) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Verified Rider ({eligibleDrivers.length} matching class){' '}
                  <span className="text-rose-600">*</span>
                </label>
                <span className="text-[11px] text-[var(--ps-text-muted)]">
                  KYC Verified + Active Only
                </span>
              </div>

              <CustomSelectModal
                label={`Select Verified Rider (${formatFleetClassLabel(selectedFleetSlug)})`}
                hideLabel
                placeholder={`Choose a verified rider for ${formatFleetClassLabel(selectedFleetSlug)}...`}
                options={riderSelectOptions}
                value={selectedDriverId}
                onChange={(nextDriverId) => setSelectedDriverId(nextDriverId)}
              />

              {selectedDriverObj && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      selectedDriverObj.is_online
                        ? 'bg-emerald-500'
                        : 'bg-slate-400'
                    }`}
                  />
                  <span className="font-bold text-[var(--ps-text)]">
                    {selectedDriverObj.full_name}
                  </span>
                  <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                    ★{' '}
                    {Number(selectedDriverObj.rating_count || 0) > 0
                      ? `${Number(selectedDriverObj.avg_rating || 0).toFixed(1)} (${Number(selectedDriverObj.rating_count || 0)})`
                      : 'New'}
                  </span>
                  <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                    {selectedDriverObj.hub_name || 'Main Hub'}
                  </span>
                </div>
              )}

              {submitAttempted && !selectedDriverId && (
                <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  Please select a verified rider before dispatching.
                </p>
              )}
            </div>

            {isReassignment && (
              <div className="space-y-1.5">
                <label
                  htmlFor="mediator-reassign-reason"
                  className="block text-xs font-bold text-[var(--ps-text)]"
                >
                  Reassignment Reason <span className="text-rose-600">*</span>
                </label>
                <textarea
                  id="mediator-reassign-reason"
                  rows={2}
                  value={reassignReason}
                  onChange={(e) => setReassignReason(e.target.value)}
                  onBlur={() => setReasonTouched(true)}
                  placeholder="Why is this trip being reassigned to a different rider?"
                  className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
                {(reasonTouched || submitAttempted) &&
                  reassignReason.trim().length < 4 && (
                    <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                      A reassignment reason (min 4 characters) is required.
                    </p>
                  )}
              </div>
            )}
          </div>
        )}
      </FormModal>
    </div>
  );
}

// ============================================================================
// PART B: Payouts, Photos & Disputes Panel
// ============================================================================

export type EscrowResolutionAction =
  | 'release_to_driver'
  | 'freeze_dispute'
  | 'refund_customer';

export interface MediatorEscrowPayoutsProps {
  items: MediatorEscrowItem[];
  loading: boolean;
  busyId: string | null;
  onRefresh: () => void;
  onResolveEscrow: (
    item: MediatorEscrowItem,
    action: EscrowResolutionAction,
    reason?: string
  ) => Promise<void>;
  onGetPodSignedUrl: (podStoragePath: string) => Promise<{
    signedUrl: string | null;
    purgedOrMissing: boolean;
    error: string | null;
  }>;
}

export function MediatorEscrowPayoutsPanel({
  items,
  loading,
  busyId,
  onRefresh,
  onResolveEscrow,
  onGetPodSignedUrl,
}: MediatorEscrowPayoutsProps) {
  const [stateFilter, setStateFilter] = useState<
    'all' | 'ready_for_release' | 'in_progress' | 'disputed' | 'settled'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Release Payout ConfirmDialog state
  const [releaseTarget, setReleaseTarget] = useState<MediatorEscrowItem | null>(
    null
  );

  // Hold for Dispute / Refund Customer FormModal state (mandatory reason)
  const [reasonModalState, setReasonModalState] = useState<{
    item: MediatorEscrowItem;
    action: 'freeze_dispute' | 'refund_customer' | 'release_to_driver';
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [reasonSubmitAttempted, setReasonSubmitAttempted] = useState(false);

  // In-app Delivery Photo Modal (60s signed URL)
  const [podTarget, setPodTarget] = useState<MediatorEscrowItem | null>(null);
  const [podSignedUrl, setPodSignedUrl] = useState<string | null>(null);
  const [podLoading, setPodLoading] = useState(false);
  const [podPurgedOrMissing, setPodPurgedOrMissing] = useState(false);
  const [podError, setPodError] = useState<string | null>(null);

  const closePodModal = useCallback(() => {
    setPodTarget(null);
    setPodSignedUrl(null);
    setPodError(null);
    setPodPurgedOrMissing(false);
  }, []);

  useModalLock(Boolean(podTarget), closePodModal);

  const isHandoverComplete = (item: MediatorEscrowItem): boolean => {
    const m = item.otpMilestones;
    if (item.domain === 'vehicle_booking') {
      return (
        m.dropoff_verified ||
        item.status === 'completed' ||
        item.status === 'in_progress'
      );
    }
    if (m.return_required) {
      return m.pickup_verified && m.dropoff_verified && m.return_verified;
    }
    return (
      (m.pickup_verified && m.dropoff_verified) ||
      item.status === 'delivered_pending_confirm' ||
      item.status === 'completed'
    );
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const settled =
        Boolean(item.payoutReleasedAt) ||
        item.status === 'completed' ||
        item.status === 'cancelled' ||
        item.escrowStatus === 'released' ||
        item.escrowStatus === 'refunded';
      const disputed =
        item.status === 'disputed' || item.escrowStatus === 'disputed';
      const ready = !settled && !disputed && isHandoverComplete(item);

      if (stateFilter === 'ready_for_release' && !ready) return false;
      if (stateFilter === 'disputed' && !disputed) return false;
      if (stateFilter === 'settled' && !settled) return false;
      if (
        stateFilter === 'in_progress' &&
        (settled || disputed || ready)
      ) {
        return false;
      }

      if (!q) return true;
      return (
        item.code.toLowerCase().includes(q) ||
        item.customerName.toLowerCase().includes(q) ||
        (item.driverName || '').toLowerCase().includes(q) ||
        item.routeSummary.toLowerCase().includes(q)
      );
    });
  }, [items, stateFilter, searchQuery]);

  const handleInspectPod = async (item: MediatorEscrowItem) => {
    setPodTarget(item);
    setPodSignedUrl(null);
    setPodError(null);

    const purgeMs = item.podPurgeAt ? Date.parse(item.podPurgeAt) : NaN;
    if (
      !item.podStoragePath ||
      (Number.isFinite(purgeMs) && Date.now() >= purgeMs)
    ) {
      setPodLoading(false);
      setPodPurgedOrMissing(true);
      return;
    }

    setPodLoading(true);
    setPodPurgedOrMissing(false);
    try {
      const res = await onGetPodSignedUrl(item.podStoragePath);
      setPodSignedUrl(res.signedUrl);
      setPodPurgedOrMissing(res.purgedOrMissing);
      setPodError(res.error);
    } finally {
      setPodLoading(false);
    }
  };

  const trimmedReason = actionReason.trim();
  const isReasonValid = trimmedReason.length >= 4;
  const reasonFieldError = !isReasonValid
    ? 'A clear reason (minimum 4 characters) is required for the activity log.'
    : null;

  const closeReasonModal = () => {
    setReasonModalState(null);
    setActionReason('');
    setReasonTouched(false);
    setReasonSubmitAttempted(false);
  };

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-4">
      {/* Header + Filter Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-[var(--ps-text)]">
                Payouts, Photos &amp; Disputes
              </h2>
              <span className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                <ShieldCheck className="h-3 w-3" />
                Zero-Secret Handover Milestones · 48h Private Photos
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Review handover completion milestones and private delivery photos,
              release rider payouts, or resolve customer disputes.
            </p>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            Refresh Payouts
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Trips' },
                { id: 'ready_for_release', label: 'Ready for Payout' },
                { id: 'in_progress', label: 'In Transit' },
                { id: 'disputed', label: 'Held for Dispute' },
                { id: 'settled', label: 'Settled / Refunded' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStateFilter(f.id)}
                className={`inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold transition-colors cursor-pointer ${
                  stateFilter === f.id
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search booking code, rider, customer..."
              aria-label="Search payouts and disputes"
              className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>
        </div>
      </div>

      {/* Payout & Dispute Cards */}
      {loading && items.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="dd-shimmer h-36 w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]"
            />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-6 py-10 text-center">
          <Wallet className="h-9 w-9 text-[var(--ps-text-muted)] mb-2.5" />
          <h3 className="text-sm font-bold text-[var(--ps-text)]">
            No Payout Records Match This Filter
          </h3>
          <p className="mt-1 max-w-md text-xs text-[var(--ps-text-muted)]">
            Switch filter tabs above to inspect active trips, completed
            handovers, or settled payouts.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => {
            const m = item.otpMilestones;
            const handoverDone = isHandoverComplete(item);
            const isDisputed =
              item.status === 'disputed' || item.escrowStatus === 'disputed';
            const isSettled =
              Boolean(item.payoutReleasedAt) ||
              item.status === 'completed' ||
              item.status === 'cancelled' ||
              item.escrowStatus === 'released' ||
              item.escrowStatus === 'refunded';
            const isBusy = busyId === item.id;

            return (
              <div
                key={`${item.domain}-${item.id}`}
                data-testid={`escrow-card-${item.code}`}
                className={`rounded-2xl border bg-[var(--ps-surface)] p-4 ${
                  isDisputed
                    ? 'border-rose-500/50 ring-1 ring-rose-500/20'
                    : handoverDone && !isSettled
                      ? 'border-emerald-500/40'
                      : 'border-[var(--ps-border)]'
                }`}
              >
                <div className="flex flex-col gap-3">
                  {/* Top row: Code + State + Payout Amounts */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--ps-text)]">
                        {item.code}
                      </span>

                      <span
                        className={`inline-flex items-center rounded-md px-2.5 py-0.5 text-[11px] font-bold ${
                          isDisputed
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            : isSettled
                              ? 'bg-slate-500/15 text-[var(--ps-text-muted)]'
                              : handoverDone
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {item.escrowStateLabel}
                      </span>

                      <span className="text-xs text-[var(--ps-text-muted)]">
                        {item.routeSummary}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 font-mono text-xs">
                      <span className="text-[var(--ps-text-muted)]">
                        Paid Fare:{' '}
                        <strong className="text-[var(--ps-text)]">
                          ₹{item.fareInr.toLocaleString('en-IN')}
                        </strong>
                      </span>
                      <span className="text-emerald-600 dark:text-emerald-400">
                        Rider Payout:{' '}
                        <strong>
                          ₹{item.payoutAmountInr.toLocaleString('en-IN')}
                        </strong>
                      </span>
                    </div>
                  </div>

                  {/* Middle row: Zero-Secret Handover Milestones + Delivery Photo Button */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Handover Milestones:
                      </span>

                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          m.pickup_verified
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]'
                        }`}
                      >
                        {m.pickup_verified ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            Pickup Verified ✓
                          </>
                        ) : (
                          <>
                            <Clock className="h-3 w-3" />
                            Pickup Pending
                          </>
                        )}
                      </span>

                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          m.dropoff_verified
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]'
                        }`}
                      >
                        {m.dropoff_verified ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            Dropoff Verified ✓
                          </>
                        ) : (
                          <>
                            <Clock className="h-3 w-3" />
                            Dropoff Pending
                          </>
                        )}
                      </span>

                      {m.return_required && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                            m.return_verified
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]'
                          }`}
                        >
                          {m.return_verified ? (
                            <>
                              <CheckCircle2 className="h-3 w-3" />
                              Return Verified ✓
                            </>
                          ) : (
                            <>
                              <Clock className="h-3 w-3" />
                              Return Pending
                            </>
                          )}
                        </span>
                      )}

                      {m.is_locked && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                          <Lock className="h-3 w-3" />
                          Code Locked ({m.failed_attempts}/5 attempts)
                        </span>
                      )}
                    </div>

                    {/* Private 48h Delivery Photo Audit Button */}
                    <div className="flex items-center gap-2">
                      {item.podStoragePath || item.podPurgeAt ? (
                        <button
                          type="button"
                          onClick={() => void handleInspectPod(item)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          View Delivery Photo (48h)
                        </button>
                      ) : (
                        <span className="text-[11px] text-[var(--ps-text-muted)]">
                          No Delivery Photo Uploaded Yet
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Dispute reason banner if present */}
                  {item.disputeReason && (
                    <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                      <div>
                        <strong>Dispute / Hold Note:</strong>{' '}
                        {item.disputeReason}
                      </div>
                    </div>
                  )}

                  {/* Bottom row: Customer/Rider info + Resolution Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ps-text-muted)]">
                      <span>
                        Customer:{' '}
                        <strong className="text-[var(--ps-text)]">
                          {item.customerName}
                        </strong>
                        {item.customerPhone ? (
                          <a
                            href={`tel:${item.customerPhone}`}
                            className="ml-1 inline-flex items-center gap-0.5 font-mono text-[var(--ps-accent)] hover:underline"
                          >
                            <Phone className="h-3 w-3" />
                            {item.customerPhone}
                          </a>
                        ) : (
                          ''
                        )}
                      </span>
                      <span>
                        Rider:{' '}
                        <strong className="text-[var(--ps-text)]">
                          {item.driverName || 'Unassigned'}
                        </strong>
                        {item.driverPhone ? (
                          <a
                            href={`tel:${item.driverPhone}`}
                            className="ml-1 inline-flex items-center gap-0.5 font-mono text-[var(--ps-accent)] hover:underline"
                          >
                            <Phone className="h-3 w-3" />
                            {item.driverPhone}
                          </a>
                        ) : (
                          ''
                        )}
                      </span>
                    </div>

                    {!isSettled && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy || (!handoverDone && !isDisputed)}
                          onClick={() => {
                            if (isDisputed) {
                              setReasonModalState({
                                item,
                                action: 'release_to_driver',
                              });
                              setActionReason('');
                            } else {
                              setReleaseTarget(item);
                            }
                          }}
                          title={
                            !handoverDone && !isDisputed
                              ? 'Handover code milestones must be verified before releasing rider payout'
                              : 'Release Rider Payout'
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white shadow-xs hover:bg-emerald-500 transition-colors cursor-pointer disabled:opacity-45"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Release Rider Payout
                        </button>

                        {!isDisputed && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setReasonModalState({
                                item,
                                action: 'freeze_dispute',
                              });
                              setActionReason('');
                            }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Hold for Dispute
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setReasonModalState({
                              item,
                              action: 'refund_customer',
                            });
                            setActionReason('');
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Refund Customer
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* In-App Private 48-Hour Delivery Photo Modal */}
      {podTarget && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label="Private Delivery Photo Inspection"
          onClick={closePodModal}
        >
          <div
            className="w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overscroll-contain"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--ps-border)] px-5 py-3.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold text-[var(--ps-text)] truncate">
                    Delivery Photo · {podTarget.code}
                  </h3>
                  <span className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                    <Lock className="h-3 w-3" />
                    Private · Auto-deletes 48h after delivery
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                  Short-lived 60-second preview link
                </p>
              </div>
              <button
                type="button"
                onClick={closePodModal}
                aria-label="Close delivery photo modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-3">
              {podLoading ? (
                <div className="dd-shimmer h-64 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]" />
              ) : podPurgedOrMissing ? (
                <div
                  data-testid="pod-purged-notice"
                  className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center space-y-2"
                >
                  <Lock className="mx-auto h-7 w-7 text-[var(--ps-text-muted)]" />
                  <p className="text-xs font-bold text-[var(--ps-text)]">
                    {POD_PURGED_POLICY_MESSAGE}
                  </p>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Delivery photos are stored in a private bucket and
                    automatically deleted 48 hours after delivery completion.
                  </p>
                </div>
              ) : podError ? (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300">
                  {podError}
                </div>
              ) : podSignedUrl ? (
                <div className="space-y-2">
                  <div className="overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={podSignedUrl}
                      alt={`Delivery photo for ${podTarget.code}`}
                      referrerPolicy="no-referrer"
                      className="max-h-80 w-full object-contain"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ps-text-muted)]">
                    <span>Temporary signed link expires in 60 seconds.</span>
                    {podTarget.podPurgeAt && (
                      <span>
                        Auto-deletes:{' '}
                        {new Date(podTarget.podPurgeAt).toLocaleString('en-IN')}
                      </span>
                    )}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex justify-end border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/60 px-5 py-3">
              <button
                type="button"
                onClick={closePodModal}
                className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Release Rider Payout Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(releaseTarget)}
        title={`Release Rider Payout (${releaseTarget?.code || ''})?`}
        description="Handover code verification is confirmed. Releasing settles the rider payout and schedules the private delivery photo for automatic 48-hour deletion."
        caution="Payout settlement is final once recorded on the ledger."
        impactSummary={
          releaseTarget
            ? [
                `Booking: ${releaseTarget.code}`,
                `Rider: ${releaseTarget.driverName || 'Assigned Rider'}`,
                `Rider Payout: ₹${releaseTarget.payoutAmountInr.toLocaleString('en-IN')}`,
                'Delivery Photo: Auto-deleted 48 hours after settlement',
              ]
            : undefined
        }
        confirmLabel="Release Rider Payout"
        cancelLabel="Cancel"
        variant="warning"
        loading={Boolean(releaseTarget && busyId === releaseTarget.id)}
        onConfirm={async () => {
          if (!releaseTarget) return;
          const target = releaseTarget;
          await onResolveEscrow(
            target,
            'release_to_driver',
            'Payout released upon verified handover completion'
          );
          setReleaseTarget(null);
        }}
        onCancel={() => setReleaseTarget(null)}
      />

      {/* Hold for Dispute / Refund Customer / Override Release FormModal */}
      <FormModal
        isOpen={Boolean(reasonModalState)}
        title={
          reasonModalState?.action === 'freeze_dispute'
            ? `Hold for Dispute (${reasonModalState.item.code})`
            : reasonModalState?.action === 'refund_customer'
              ? `Refund Customer (${reasonModalState.item.code})`
              : `Release Rider Payout (${reasonModalState?.item.code || ''})`
        }
        subtitle="A documented reason is mandatory and logged in your activity history."
        hints={[
          'Inspect the private 48h delivery photo and speak with both customer and rider before resolving a disputed trip.',
        ]}
        cautions={
          reasonModalState?.action === 'refund_customer'
            ? [
                'Approving a refund cancels the booking and records a customer refund on the ledger.',
              ]
            : [
                'Holding for dispute pauses the rider payout until the issue is resolved.',
              ]
        }
        isDirty={actionReason.trim().length > 0}
        isValid={isReasonValid}
        validationSummary={reasonFieldError ? [reasonFieldError] : []}
        onSubmitAttempt={() => {
          setReasonTouched(true);
          setReasonSubmitAttempted(true);
        }}
        submitLabel={
          reasonModalState?.action === 'freeze_dispute'
            ? 'Hold for Dispute'
            : reasonModalState?.action === 'refund_customer'
               ? 'Refund Customer'
              : 'Release Rider Payout'
        }
        confirmSubmitTitle={
          reasonModalState?.action === 'freeze_dispute'
            ? 'Confirm Hold for Dispute'
            : reasonModalState?.action === 'refund_customer'
              ? 'Confirm Customer Refund'
              : 'Confirm Rider Payout Release'
        }
        confirmSubmitDescription={
          reasonModalState
            ? `Apply this decision on ${reasonModalState.item.code}?`
            : undefined
        }
        confirmSubmitVariant={
          reasonModalState?.action === 'refund_customer' ? 'danger' : 'warning'
        }
        isSubmitting={Boolean(
          reasonModalState && busyId === reasonModalState.item.id
        )}
        maxWidthClassName="max-w-lg"
        onSubmit={async () => {
          if (!reasonModalState || !isReasonValid) return;
          await onResolveEscrow(
            reasonModalState.item,
            reasonModalState.action,
            trimmedReason
          );
          closeReasonModal();
        }}
        onClose={closeReasonModal}
      >
        {reasonModalState && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs space-y-1">
              <div className="font-bold text-[var(--ps-text)]">
                {reasonModalState.item.code} · ₹
                {reasonModalState.item.fareInr.toLocaleString('en-IN')}
              </div>
              <p className="text-[var(--ps-text-muted)]">
                {reasonModalState.item.routeSummary}
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="mediator-payout-reason"
                className="block text-xs font-bold text-[var(--ps-text)]"
              >
                Resolution Reason <span className="text-rose-600">*</span>
              </label>
              <textarea
                id="mediator-payout-reason"
                rows={3}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                onBlur={() => setReasonTouched(true)}
                placeholder="Document call confirmation, delivery photo findings, or resolution notes..."
                className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
              {(reasonTouched || reasonSubmitAttempted) && reasonFieldError && (
                <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  {reasonFieldError}
                </p>
              )}
            </div>
          </div>
        )}
      </FormModal>
    </div>
  );
}
