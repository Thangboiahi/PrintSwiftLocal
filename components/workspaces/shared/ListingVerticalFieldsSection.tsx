'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CalendarDays,
  Check,
  Info,
  Lock,
  MapPin,
  Plus,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { PhoneInputWithCountry } from '@/components/ui/PhoneInputWithCountry';
import {
  HOTEL_STAY_TYPES,
  type HotelStayType,
} from '@/lib/bookings/types';
import {
  convertAreaToSqft,
  convertSqftToUnit,
  formatAreaEquivalentHint,
  PAY_PER_AREA_UNIT_LABELS,
  type PayPerAreaUnit,
} from '@/lib/monetization/pay-per';
import { formatIndianPropertyPrice } from '@/lib/real-estate/helpers';
import type {
  PattaStatus,
  RealEstateContactRevealPolicy,
  RealEstateDealType,
  RealEstateFurnishing,
  RealEstateListedByRole,
  RealEstatePricePeriod,
  RealEstatePropertyType,
  RoadAccessType,
  WaterSupplyType,
} from '@/lib/real-estate/types';
import {
  CIVIC_DEPARTMENT_TYPES,
  type CivicDepartmentType,
  type ListingVertical,
} from '@/lib/verticals/types';
import type { PrintTurnaroundBadge } from '@/lib/print-orders/types';
import {
  resolveBookingDepositPolicy,
  type BookingDepositPolicyMode,
  type VerticalFormBundle,
} from './listingVerticalProfiles';

export interface ListingVerticalFieldsSectionProps {
  vertical: ListingVertical;
  bundle: VerticalFormBundle;
  onChangeBundle: (next: VerticalFormBundle) => void;
  isPrivilegedOfficialRole: boolean;
  canUseFeature?: (featureKey: string) => boolean;
  hubId?: string | null;
  /** v40q1 (C4-05): listing runs in Free Directory Mode -> every engine toggle is locked. */
  isFreeDirectoryMode?: boolean;
  editorMode?: 'create' | 'edit';
  listingId?: string | null;
  configuredBookingUnitsCount?: number | null;
  paymentMode?: 'manual' | 'upi' | 'both';
}

const INPUT_CLASS =
  'w-full min-h-[44px] px-3 py-2 rounded-xl bg-[var(--ps-bg)] border border-[var(--ps-border)] text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]';
const LABEL_CLASS =
  'block text-[11px] font-semibold text-[var(--ps-text-muted)] mb-1';

const GENERAL_HIGHLIGHT_PRESETS = [
  'UPI Accepted',
  'Home Visit',
  'Express Service',
  'Pick N Drop Ready',
  'Verified Local Partner',
  'Sunday Open',
];

const RESTAURANT_CUISINE_PRESETS = [
  'Local Tribal',
  'Paite / Zou / Mizo',
  'Naga',
  'Momos & Fast Food',
  'North Indian',
  'Chinese',
  'Biryani',
  'Bakery & Café',
  'South Indian',
  'Pure Veg',
];

export function ListingVerticalFieldsSection({
  vertical,
  bundle,
  onChangeBundle,
  isPrivilegedOfficialRole,
  canUseFeature,
  hubId,
  isFreeDirectoryMode = false,
  editorMode = 'create',
  listingId = null,
  configuredBookingUnitsCount = null,
  paymentMode,
}: ListingVerticalFieldsSectionProps) {
  const [customHighlightDraft, setCustomHighlightDraft] = useState('');
  const [customCuisineDraft, setCustomCuisineDraft] = useState('');

  const isEntitled = (featureKey?: string): boolean => {
    if (isFreeDirectoryMode) return false;
    if (!featureKey) return true;
    if (isPrivilegedOfficialRole) return true;
    if (vertical === 'print_digital' && bundle.print.isOfficialPrintswift) {
      return true;
    }
    return canUseFeature ? canUseFeature(featureKey) : true;
  };

  // ===========================================================================
  // 1. PRINT & DIGITAL HUB — Single Authoritative Card (Zero Redundancy)
  // ===========================================================================
  if (vertical === 'print_digital') {
    const p = bundle.print;
    const setPrint = (patch: Partial<typeof p>) =>
      onChangeBundle({ ...bundle, print: { ...p, ...patch } });

    const renderRateInput = (
      label: string,
      value: number,
      onValue: (next: number) => void,
      testId: string,
      min: number
    ) => (
      <div key={testId}>
        <label htmlFor={testId} className={LABEL_CLASS}>
          {label}
        </label>
        <input
          id={testId}
          data-testid={testId}
          type="number"
          inputMode="decimal"
          min={min}
          step="0.5"
          value={Number.isFinite(value) ? value : 0}
          onChange={(e) => {
            const n = Number(e.target.value);
            onValue(Number.isFinite(n) ? Math.max(0, n) : 0);
          }}
          className={INPUT_CLASS}
        />
      </div>
    );

    const expressBadgeEntitled = isEntitled('print_online_orders');

    return (
      <div className="space-y-4">
        <div
          data-testid="print-hub-setup-card"
          className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[var(--ps-accent)]" />
                Print &amp; Digital Rate Card &amp; Turnaround
              </h4>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Configure turnaround speed, file limits, print capabilities, and per-page rates.
              </p>
            </div>
            <label
              className={`inline-flex min-h-[44px] items-center gap-2 px-3 py-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold ${
                expressBadgeEntitled ? 'cursor-pointer text-[var(--ps-text)]' : 'opacity-60 cursor-not-allowed text-[var(--ps-text-muted)]'
              }`}
            >
              <input
                type="checkbox"
                disabled={!expressBadgeEntitled}
                checked={p.turnaroundBadge === 'express_30m'}
                onChange={(e) =>
                  setPrint({
                    turnaroundBadge: e.target.checked ? 'express_30m' : 'same_day',
                    expressEtaMins: e.target.checked ? 30 : p.expressEtaMins,
                  })
                }
                className="accent-[var(--ps-accent)] w-4 h-4"
              />
              Express 30m Badge
            </label>
          </div>

          {isPrivilegedOfficialRole && (
            <label className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 cursor-pointer">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-amber-500" />
                  Official Print Hub Badge (Admin / Hub Manager Only)
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Marks this printer as an official first-party DD oodle Print
                  hub on Explore and unlocks express SLA badges.
                </p>
              </div>
              <input
                type="checkbox"
                checked={p.isOfficialPrintswift}
                onChange={(e) =>
                  setPrint({ isOfficialPrintswift: e.target.checked })
                }
                className="accent-amber-500 w-4 h-4 shrink-0"
              />
            </label>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className={LABEL_CLASS}>Express ETA (Minutes)</label>
              <input
                type="number"
                min={5}
                max={480}
                value={p.expressEtaMins}
                onChange={(e) =>
                  setPrint({ expressEtaMins: Number(e.target.value) || 30 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Max PDF Size (MB)</label>
              <input
                type="number"
                min={5}
                max={200}
                value={p.maxFileSizeMb}
                onChange={(e) =>
                  setPrint({ maxFileSizeMb: Number(e.target.value) || 25 })
                }
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-1">
            {(
              [
                ['bw_a4', 'B&W A4'],
                ['color_a4', 'Color A4'],
                ['duplex', 'Duplex (2-Side)'],
                ['a3_large', 'A3 Large'],
                ['spiral_binding', 'Spiral Binding'],
                ['lamination', 'Lamination'],
                ['sealed_envelope', 'Sealed Envelope'],
                ['custom_digital_jobs', 'Custom Digital'],
              ] as Array<[keyof typeof p.capabilities, string]>
            ).map(([key, label]) => (
              <label
                key={key}
                className="inline-flex min-h-[38px] items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={p.capabilities[key]}
                  onChange={(e) =>
                    setPrint({
                      capabilities: {
                        ...p.capabilities,
                        [key]: e.target.checked,
                      },
                    })
                  }
                  className="accent-[var(--ps-accent)]"
                />
                {label}
              </label>
            ))}
          </div>

          {/* Dynamic Rate Card — synced 1:1 with listing_print_profiles.rate_card keys read by lib/print-orders/quote-engine.ts */}
          {p.isAcceptingOrders ? (
            <div data-testid="print-rate-card-fields" className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {renderRateInput('B&W A4 Single (₹/pg)', p.bwA4SingleInr, (n) => setPrint({ bwA4SingleInr: n }), 'print-rate-bw-a4-single', 1)}
                {renderRateInput('Color A4 Single (₹/pg)', p.colorA4SingleInr, (n) => setPrint({ colorA4SingleInr: n }), 'print-rate-color-a4-single', 1)}
                <div>
                  <CustomSelectModal
                    label="Turnaround Time"
                    value={p.turnaroundBadge}
                    onChange={(val) =>
                      setPrint({ turnaroundBadge: val as PrintTurnaroundBadge })
                    }
                    options={[
                      { value: 'express_30m', label: 'Express 30 min' },
                      { value: 'same_day', label: 'Same Day' },
                      { value: 'next_day', label: '24 Hours' },
                    ]}
                  />
                </div>
                {renderRateInput('Direct Counter Pay Max (₹)', p.directPayMaxInr, (n) => setPrint({ directPayMaxInr: n }), 'print-direct-pay-max', 0)}
              </div>

              {(p.capabilities.duplex ||
                p.capabilities.a3_large ||
                p.capabilities.spiral_binding ||
                p.capabilities.lamination ||
                p.capabilities.sealed_envelope) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                  {p.capabilities.duplex && (
                    <>
                      {renderRateInput('B&W A4 Duplex (₹/pg)', p.bwA4DuplexInr, (n) => setPrint({ bwA4DuplexInr: n }), 'print-rate-bw-a4-duplex', 0)}
                      {renderRateInput('Color A4 Duplex (₹/pg)', p.colorA4DuplexInr, (n) => setPrint({ colorA4DuplexInr: n }), 'print-rate-color-a4-duplex', 0)}
                    </>
                  )}
                  {p.capabilities.a3_large && (
                    <>
                      {renderRateInput('B&W A3 Single (₹/pg)', p.a3BwInr, (n) => setPrint({ a3BwInr: n }), 'print-rate-a3-bw', 0)}
                      {renderRateInput('Color A3 Single (₹/pg)', p.a3ColorInr, (n) => setPrint({ a3ColorInr: n }), 'print-rate-a3-color', 0)}
                    </>
                  )}
                  {p.capabilities.spiral_binding &&
                    renderRateInput('Spiral Binding (₹)', p.spiralBindingInr, (n) => setPrint({ spiralBindingInr: n }), 'print-rate-spiral', 0)}
                  {p.capabilities.lamination &&
                    renderRateInput('Lamination (₹/sheet)', p.laminationPerSheetInr, (n) => setPrint({ laminationPerSheetInr: n }), 'print-rate-lamination', 0)}
                  {p.capabilities.sealed_envelope &&
                    renderRateInput('Sealed Envelope Fee (₹)', p.sealedEnvelopeInr, (n) => setPrint({ sealedEnvelopeInr: n }), 'print-rate-sealed-envelope', 0)}
                </div>
              )}

              {p.capabilities.custom_digital_jobs && (
                <div>
                  <label className={LABEL_CLASS}>
                    Custom Digital Services Offered / Starting Rate
                  </label>
                  <textarea
                    rows={2}
                    maxLength={300}
                    data-testid="print-custom-digital-note"
                    value={p.customDigitalNote}
                    onChange={(e) => setPrint({ customDigitalNote: e.target.value })}
                    placeholder="e.g., Flex banners, visiting cards, ID photos — from ₹150"
                    className={`${INPUT_CLASS} min-h-[64px] resize-y`}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Counter Pickup Instructions</label>
                  <input
                    type="text"
                    value={p.pickupInstructions}
                    onChange={(e) =>
                      setPrint({ pickupInstructions: e.target.value })
                    }
                    placeholder="e.g., First floor print desk near main gate"
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Shop UPI ID</label>
                  <input
                    type="text"
                    inputMode="email"
                    autoCapitalize="none"
                    value={p.shopUpiId}
                    onChange={(e) => setPrint({ shopUpiId: e.target.value })}
                    placeholder="shopname@upi"
                    className={INPUT_CLASS}
                  />
                </div>
              </div>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-[11px] text-[var(--ps-text-muted)]">
              Turn on <strong className="text-[var(--ps-text)]">Online Print Ordering</strong> above to set your rate card, turnaround and payment details.
            </p>
          )}
        </div>
      </div>
    );
  }

  // ===========================================================================
  // 2. ONLINE BOOKINGS POLICY & WORKSPACE HANDOFF (`booking_venue`)
  // ===========================================================================
  if (vertical === 'booking_venue') {
    const b = bundle.booking;
    const setBooking = (patch: Partial<typeof b>) =>
      onChangeBundle({ ...bundle, booking: { ...b, ...patch } });

    const isManualOnly = paymentMode === 'manual';
    const isUpiOnly = paymentMode === 'upi';

    const { depositPct: normalizedDeposit, depositPolicy: depositPolicyMode } =
      resolveBookingDepositPolicy(b.advancePercent, paymentMode);

    const effectiveUnitsCount =
      typeof configuredBookingUnitsCount === 'number'
        ? configuredBookingUnitsCount
        : typeof b.configuredUnitsCount === 'number'
          ? b.configuredUnitsCount
          : null;

    const policyOptions: Array<{
      id: BookingDepositPolicyMode;
      label: string;
    }> = isUpiOnly
      ? [
          { id: 'deposit', label: 'Advance Deposit (%)' },
          { id: 'full', label: 'Full Online (100%)' },
        ]
      : [
          { id: 'counter', label: 'Pay at Counter (0%)' },
          { id: 'deposit', label: 'Advance Deposit (%)' },
          { id: 'full', label: 'Full Online (100%)' },
        ];

    return (
      <div className="space-y-4">
        <div
          data-testid="listing-booking-policy-card"
          className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4"
        >
          <div>
            <h4 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-1.5">
              <CalendarDays className="w-4 h-4 text-[var(--ps-accent)]" />
              <span>Booking Payment &amp; Cancellation Policy</span>
            </h4>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Default payment &amp; reschedule rules applied across all bookable units under this business.
            </p>
          </div>

          {isManualOnly ? (
            <div className="space-y-2">
              <label className={LABEL_CLASS}>Default Payment / Deposit Policy</label>
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3 space-y-1.5">
                <span
                  data-testid="booking-deposit-policy-counter-locked"
                  className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-1.5 text-xs font-bold text-[var(--ps-text)] shadow-xs"
                >
                  <Lock className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                  <span>Pay at Counter (0% online)</span>
                </span>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Manual Only is active above. Switch Checkout Payment Mode to UPI Online or UPI + Manual to enable online deposits or full prepayment.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <label className={LABEL_CLASS}>Default Payment / Deposit Policy</label>
              <div
                role="radiogroup"
                aria-label="Default Payment or Deposit Policy"
                className={`grid grid-cols-1 ${
                  isUpiOnly ? 'sm:grid-cols-2' : 'sm:grid-cols-3'
                } gap-2`}
              >
                {policyOptions.map((opt) => {
                  const isSelected = depositPolicyMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      data-testid={`booking-deposit-policy-${opt.id}`}
                      onClick={() => {
                        if (opt.id === 'counter') {
                          setBooking({ advancePercent: 0 });
                        } else if (opt.id === 'full') {
                          setBooking({ advancePercent: 100 });
                        } else {
                          setBooking({
                            advancePercent:
                              normalizedDeposit > 0 && normalizedDeposit < 100
                                ? normalizedDeposit
                                : 30,
                          });
                        }
                      }}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent shadow-xs'
                          : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-[var(--ps-accent)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {depositPolicyMode === 'deposit' && (
                <div className="max-w-xs pt-1">
                  <label
                    htmlFor="booking-advance-deposit-percent"
                    className={LABEL_CLASS}
                  >
                    Advance Deposit Percentage (1–99%)
                  </label>
                  <div className="relative">
                    <input
                      id="booking-advance-deposit-percent"
                      data-testid="booking-advance-deposit-input"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={99}
                      value={normalizedDeposit}
                      onChange={(e) => {
                        const raw = Math.round(Number(e.target.value) || 0);
                        setBooking({
                          advancePercent: Math.min(99, Math.max(1, raw)),
                        });
                      }}
                      className={`${INPUT_CLASS} pr-8`}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ps-text-muted)]">
                      %
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor="booking-cancellation-rules-note"
              className={LABEL_CLASS}
            >
              Cancellation / Booking Rules Note (Optional)
            </label>
            <textarea
              id="booking-cancellation-rules-note"
              data-testid="booking-cancellation-rules-input"
              rows={2}
              maxLength={400}
              value={b.cancellationNote || ''}
              onChange={(e) => setBooking({ cancellationNote: e.target.value })}
              placeholder="Free reschedule up to 6 hours before slot"
              className={INPUT_CLASS}
            />
          </div>

          <div
            data-testid="booking-workspace-handoff-card"
            className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-[var(--ps-accent)]" />
              <div className="min-w-0 space-y-0.5">
                {editorMode === 'edit' && listingId ? (
                  <>
                    <p className="text-xs font-bold text-[var(--ps-text)]">
                      {effectiveUnitsCount !== null
                        ? `${effectiveUnitsCount} bookable ${
                            effectiveUnitsCount === 1
                              ? 'unit / route'
                              : 'units / routes'
                          } configured`
                        : 'Manage individual units, rates & schedules'}
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                      Existing Turfs, Halls, Rooms, Study Desks, Events, and Bus Routes stay untouched when you save this form.
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] text-[var(--ps-text)] leading-relaxed">
                    Add &amp; customize your individual Turfs, Halls, Rooms, Study Desks, Events, or Bus Routes (rates, schedules &amp; 2D seat maps) right after saving — inside{' '}
                    <strong className="font-bold">
                      Owner Workspace → Bookings &amp; Fleet
                    </strong>
                    , just like adding products to a Shop.
                  </p>
                )}
              </div>
            </div>
            {editorMode === 'edit' && listingId && (
              <Link
                href={`/workspace/owner?tab=bookings_stays&listing=${listingId}`}
                data-testid="booking-manage-units-link"
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-90 transition-opacity"
              >
                <span>Manage Bookable Units &amp; Schedules</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // 3. HOTELS & STAYS (`hotel_stay`) — Zero Duplicate Toggles
  // ===========================================================================
  if (vertical === 'hotel_stay') {
    const h = bundle.hotel;
    const setHotel = (patch: Partial<typeof h>) =>
      onChangeBundle({ ...bundle, hotel: { ...h, ...patch } });

    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4">
          <div>
            <h4 className="text-sm font-bold text-[var(--ps-text)]">
              Hotel, Homestay &amp; Stay Configuration
            </h4>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Set property check-in/out timings, amenities, house rules, and starter room details.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <CustomSelectModal
                label="Stay Type"
                value={h.stayType}
                onChange={(v) => setHotel({ stayType: v as HotelStayType })}
                options={HOTEL_STAY_TYPES.map((t) => ({
                  value: t,
                  label: t.replace(/_/g, ' ').toUpperCase(),
                }))}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Check-in Time</label>
              <input
                type="text"
                value={h.checkInTime}
                onChange={(e) => setHotel({ checkInTime: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Check-out Time</label>
              <input
                type="text"
                value={h.checkOutTime}
                onChange={(e) => setHotel({ checkOutTime: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {(
              [
                ['wifi', 'Wi-Fi'],
                ['parking', 'Parking'],
                ['hot_water', 'Hot Water'],
                ['power_backup', 'Power Backup'],
                ['ac', 'AC Rooms'],
                ['heater', 'Room Heater'],
                ['in_house_kitchen', 'In-house Kitchen'],
                ['early_checkin', 'Early Check-In'],
              ] as Array<[keyof typeof h.amenities, string]>
            ).map(([k, lbl]) => (
              <label
                key={k}
                className="inline-flex min-h-[38px] items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={h.amenities[k]}
                  onChange={(e) =>
                    setHotel({
                      amenities: { ...h.amenities, [k]: e.target.checked },
                    })
                  }
                  className="accent-[var(--ps-accent)]"
                />
                {lbl}
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <div>
              <label className={LABEL_CLASS}>Starter Room Name</label>
              <input
                type="text"
                value={h.starterRoomName}
                onChange={(e) => setHotel({ starterRoomName: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Nightly Rate (₹)</label>
              <input
                type="number"
                min={100}
                value={h.starterNightlyRateInr}
                onChange={(e) =>
                  setHotel({
                    starterNightlyRateInr: Number(e.target.value) || 0,
                  })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Rooms Available</label>
              <input
                type="number"
                min={1}
                value={h.starterTotalRooms}
                onChange={(e) =>
                  setHotel({ starterTotalRooms: Number(e.target.value) || 1 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Max Guests / Room</label>
              <input
                type="number"
                min={1}
                value={h.starterMaxGuests}
                onChange={(e) =>
                  setHotel({ starterMaxGuests: Number(e.target.value) || 1 })
                }
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={LABEL_CLASS}>House Rules</label>
              <input
                type="text"
                value={h.houseRules}
                onChange={(e) => setHotel({ houseRules: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Cancellation Policy</label>
              <input
                type="text"
                value={h.cancellationPolicy}
                onChange={(e) =>
                  setHotel({ cancellationPolicy: e.target.value })
                }
                className={INPUT_CLASS}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // 4. SHOPS & RETAIL (`shop_catalogue`) — Zero Duplicate Checkboxes
  // ===========================================================================
  if (vertical === 'shop_catalogue') {
    const s = bundle.shop;
    const setShop = (patch: Partial<typeof s>) =>
      onChangeBundle({ ...bundle, shop: { ...s, ...patch } });

    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-[var(--ps-text)]">
                Shop Catalogue Storefront Rules
              </h4>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Set order minimums, prep time, and pickup rules (products are managed in the Shop &amp; Kitchen Desk).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex min-h-[44px] items-center gap-2 px-3 py-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={s.allowCounterPickup}
                  onChange={(e) =>
                    setShop({ allowCounterPickup: e.target.checked })
                  }
                  className="accent-[var(--ps-accent)]"
                />
                Counter Pickup
              </label>
              <label className="inline-flex min-h-[44px] items-center gap-2 px-3 py-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={s.allowEscrow}
                  onChange={(e) => setShop({ allowEscrow: e.target.checked })}
                  className="accent-[var(--ps-accent)]"
                />
                Escrow Buyer Protection
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={LABEL_CLASS}>Min Order Value (₹)</label>
              <input
                type="number"
                min={0}
                value={s.minOrderInr}
                onChange={(e) =>
                  setShop({ minOrderInr: Number(e.target.value) || 0 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Packaging Fee (₹)</label>
              <input
                type="number"
                min={0}
                value={s.packagingFeeInr}
                onChange={(e) =>
                  setShop({ packagingFeeInr: Number(e.target.value) || 0 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Avg Prep Time (Mins)</label>
              <input
                type="number"
                min={5}
                value={s.prepTimeMins}
                onChange={(e) =>
                  setShop({ prepTimeMins: Number(e.target.value) || 15 })
                }
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={LABEL_CLASS}>Pickup Instructions</label>
              <input
                type="text"
                value={s.pickupInstructions}
                onChange={(e) =>
                  setShop({ pickupInstructions: e.target.value })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Merchant UPI ID (Optional)</label>
              <input
                type="text"
                value={s.shopUpiId}
                onChange={(e) => setShop({ shopUpiId: e.target.value })}
                placeholder="store@upi"
                className={INPUT_CLASS}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // 5. FOOD & CAFES (`restaurant_food`) — Zero Duplicate Checkboxes
  // ===========================================================================
  if (vertical === 'restaurant_food') {
    const r = bundle.restaurant;
    const setRest = (patch: Partial<typeof r>) =>
      onChangeBundle({ ...bundle, restaurant: { ...r, ...patch } });

    const tableBookingEntitled = isEntitled('restaurant_table_booking');

    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-[var(--ps-text)]">
                Restaurant, Café &amp; Kitchen Profile
              </h4>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Configure cuisines, dining options, prep time, and table reservations.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex min-h-[44px] items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={r.isPureVeg}
                  onChange={(e) => setRest({ isPureVeg: e.target.checked })}
                  className="accent-emerald-500"
                />
                Pure Vegetarian
              </label>
              <label className="inline-flex min-h-[44px] items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={r.allowTakeaway}
                  onChange={(e) => setRest({ allowTakeaway: e.target.checked })}
                  className="accent-[var(--ps-accent)]"
                />
                Counter Takeaway
              </label>
              <label
                className={`inline-flex min-h-[44px] items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] ${
                  tableBookingEntitled
                    ? 'cursor-pointer'
                    : 'opacity-60 cursor-not-allowed'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!tableBookingEntitled}
                  checked={Boolean(r.allowTableBooking && tableBookingEntitled)}
                  onChange={(e) =>
                    setRest({ allowTableBooking: e.target.checked })
                  }
                  className="accent-[var(--ps-accent)]"
                />
                Table Reservations
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
            <div className="space-y-2">
              <label className={LABEL_CLASS}>Cuisines &amp; Specialties</label>
              {(() => {
                const selectedCuisines = r.cuisinesText
                  .split(',')
                  .map((c) => c.trim())
                  .filter(Boolean);
                const selectedLower = new Set(
                  selectedCuisines.map((c) => c.toLowerCase())
                );
                const updateCuisines = (nextList: string[]) => {
                  const deduped = Array.from(
                    new Map(
                      nextList
                        .map((c) => c.trim())
                        .filter(Boolean)
                        .map((c) => [c.toLowerCase(), c])
                    ).values()
                  );
                  setRest({ cuisinesText: deduped.join(', ') });
                };
                const togglePreset = (preset: string) => {
                  if (selectedLower.has(preset.toLowerCase())) {
                    updateCuisines(
                      selectedCuisines.filter(
                        (c) => c.toLowerCase() !== preset.toLowerCase()
                      )
                    );
                  } else {
                    updateCuisines([...selectedCuisines, preset]);
                  }
                };
                const addCustomCuisine = () => {
                  const clean = customCuisineDraft.trim();
                  if (!clean) return;
                  updateCuisines([...selectedCuisines, clean]);
                  setCustomCuisineDraft('');
                };
                return (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {RESTAURANT_CUISINE_PRESETS.map((preset) => {
                        const isPicked = selectedLower.has(
                          preset.toLowerCase()
                        );
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => togglePreset(preset)}
                            className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                              isPicked
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            {isPicked ? (
                              <Check className="h-3 w-3" />
                            ) : (
                              <Plus className="h-3 w-3" />
                            )}
                            {preset}
                          </button>
                        );
                      })}
                    </div>
                    {selectedCuisines.filter(
                      (c) =>
                        !RESTAURANT_CUISINE_PRESETS.some(
                          (p) => p.toLowerCase() === c.toLowerCase()
                        )
                    ).length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedCuisines
                          .filter(
                            (c) =>
                              !RESTAURANT_CUISINE_PRESETS.some(
                                (p) => p.toLowerCase() === c.toLowerCase()
                              )
                          )
                          .map((custom) => (
                            <span
                              key={custom}
                              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
                            >
                              {custom}
                              <button
                                type="button"
                                onClick={() => togglePreset(custom)}
                                aria-label={`Remove ${custom}`}
                                className="ml-0.5 rounded p-0.5 hover:bg-emerald-500/20 cursor-pointer"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={customCuisineDraft}
                        onChange={(e) => setCustomCuisineDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addCustomCuisine();
                          }
                        }}
                        placeholder="Add custom cuisine (e.g., Korean, Smoked Pork)..."
                        className={INPUT_CLASS}
                      />
                      <button
                        type="button"
                        onClick={addCustomCuisine}
                        disabled={!customCuisineDraft.trim()}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-40 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
            <div>
              <label className={LABEL_CLASS}>
                FSSAI License No. (Optional)
              </label>
              <input
                type="text"
                value={r.fssaiLicenseNo}
                onChange={(e) => setRest({ fssaiLicenseNo: e.target.value })}
                placeholder="14-digit FSSAI number"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className={LABEL_CLASS}>Cost for Two (₹)</label>
              <input
                type="number"
                min={50}
                value={r.avgCostForTwoInr}
                onChange={(e) =>
                  setRest({ avgCostForTwoInr: Number(e.target.value) || 0 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Prep Time (Mins)</label>
              <input
                type="number"
                min={5}
                value={r.prepTimeMins}
                onChange={(e) =>
                  setRest({ prepTimeMins: Number(e.target.value) || 15 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Min Order (₹)</label>
              <input
                type="number"
                min={0}
                value={r.minOrderInr}
                onChange={(e) =>
                  setRest({ minOrderInr: Number(e.target.value) || 0 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Max Table Party</label>
              <input
                type="number"
                min={1}
                value={r.maxTablePartySize}
                onChange={(e) =>
                  setRest({ maxTablePartySize: Number(e.target.value) || 4 })
                }
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={LABEL_CLASS}>Pickup Counter Note</label>
              <input
                type="text"
                value={r.pickupInstructions}
                onChange={(e) =>
                  setRest({ pickupInstructions: e.target.value })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Kitchen UPI ID (Optional)</label>
              <input
                type="text"
                value={r.shopUpiId}
                onChange={(e) => setRest({ shopUpiId: e.target.value })}
                placeholder="kitchen@upi"
                className={INPUT_CLASS}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // 6. REAL ESTATE & PLOTS (`real_estate`) — Zero Duplicate Controls
  // ===========================================================================
  if (vertical === 'real_estate') {
    const re = bundle.realEstate;
    const setRe = (patch: Partial<typeof re>) =>
      onChangeBundle({ ...bundle, realEstate: { ...re, ...patch } });

    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-[var(--ps-text)]">
                Real Estate Property &amp; Land Specification
              </h4>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Plot boundary drawn on Step 1 auto-syncs into Area (ft² / m² /
                Sangam).
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 text-xs font-bold">
              {formatIndianPropertyPrice(re.priceInr, re.pricePeriod)}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <CustomSelectModal
              label="Deal Type"
              value={re.dealType}
              onChange={(v) =>
                setRe({
                  dealType: v as RealEstateDealType,
                  pricePeriod: v === 'rent' ? 'monthly' : 'total',
                })
              }
              options={[
                { value: 'sale', label: 'For Sale' },
                { value: 'rent', label: 'For Rent' },
                { value: 'lease', label: 'For Lease' },
                { value: 'pg_hostel', label: 'PG / Hostel' },
              ]}
            />
            <CustomSelectModal
              label="Property Category"
              value={re.propertyType}
              onChange={(v) =>
                setRe({ propertyType: v as RealEstatePropertyType })
              }
              options={[
                { value: 'plot_land', label: 'Plot / Land' },
                { value: 'house', label: 'Independent House / Villa' },
                { value: 'apartment', label: 'Apartment / Flat' },
                { value: 'commercial_shop', label: 'Commercial Shop / Office' },
                { value: 'room_pg', label: 'Single Room / PG' },
              ]}
            />
            <CustomSelectModal
              label="Price Period"
              value={re.pricePeriod}
              onChange={(v) =>
                setRe({ pricePeriod: v as RealEstatePricePeriod })
              }
              options={[
                { value: 'total', label: 'Total Price' },
                { value: 'monthly', label: 'Per Month (/mo)' },
                { value: 'yearly', label: 'Per Year (/yr)' },
              ]}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className={LABEL_CLASS}>Asking Price (₹) *</label>
              <input
                type="number"
                min={0}
                value={re.priceInr}
                onChange={(e) =>
                  setRe({ priceInr: Number(e.target.value) || 0 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Security Deposit (₹)</label>
              <input
                type="number"
                min={0}
                value={re.depositInr}
                onChange={(e) =>
                  setRe({ depositInr: Number(e.target.value) || 0 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div className="col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <CustomSelectModal
                label="Area Unit (Sangam / sq.ft / sq.m / Acre)"
                value={re.areaUnit}
                onChange={(v) => {
                  const nextUnit = v as PayPerAreaUnit;
                  const nextVal =
                    re.areaSqft > 0
                      ? convertSqftToUnit(re.areaSqft, nextUnit)
                      : re.areaValue;
                  setRe({
                    areaUnit: nextUnit,
                    areaValue: nextVal,
                  });
                }}
                options={(
                  Object.keys(PAY_PER_AREA_UNIT_LABELS) as PayPerAreaUnit[]
                ).map((u) => ({
                  value: u,
                  label: PAY_PER_AREA_UNIT_LABELS[u],
                }))}
              />
              <div>
                <label className={LABEL_CLASS}>
                  Property Area ({re.areaUnit.toUpperCase()})
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={re.areaValue}
                  onChange={(e) => {
                    const val = Math.max(0, Number(e.target.value) || 0);
                    const sqft = convertAreaToSqft(val, re.areaUnit);
                    setRe({
                      areaValue: val,
                      areaSqft: sqft,
                      plotAreaSqm: Math.round(sqft / 10.7639104),
                    });
                  }}
                  className={INPUT_CLASS}
                />
                {re.areaSqft > 0 && (
                  <p className="mt-1 text-[10px] text-[var(--ps-text-muted)]">
                    ≈ {formatAreaEquivalentHint(re.areaSqft)}
                  </p>
                )}
              </div>
            </div>
            <div>
              <label className={LABEL_CLASS}>Dimensions / Label</label>
              <input
                type="text"
                value={re.landAreaText}
                onChange={(e) => setRe({ landAreaText: e.target.value })}
                placeholder="e.g., 40 × 60 ft"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className={LABEL_CLASS}>Bedrooms</label>
              <input
                type="number"
                min={0}
                value={re.bedrooms}
                onChange={(e) =>
                  setRe({ bedrooms: Number(e.target.value) || 0 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Bathrooms</label>
              <input
                type="number"
                min={0}
                value={re.bathrooms}
                onChange={(e) =>
                  setRe({ bathrooms: Number(e.target.value) || 0 })
                }
                className={INPUT_CLASS}
              />
            </div>
            <CustomSelectModal
              label="Furnishing"
              value={re.furnishing}
              onChange={(v) => setRe({ furnishing: v as RealEstateFurnishing })}
              options={[
                { value: 'not_applicable', label: 'N/A (Land / Shell)' },
                { value: 'unfurnished', label: 'Unfurnished' },
                { value: 'semi_furnished', label: 'Semi-Furnished' },
                { value: 'furnished', label: 'Fully Furnished' },
              ]}
            />
            <CustomSelectModal
              label="Patta / Title Status"
              value={re.pattaStatus}
              onChange={(v) => setRe({ pattaStatus: v as PattaStatus })}
              options={[
                { value: 'verified_patta', label: 'Verified Patta' },
                { value: 'village_authority', label: 'Village Authority' },
                { value: 'leasehold', label: 'Leasehold' },
                { value: 'not_applicable', label: 'Not Applicable' },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <CustomSelectModal
              label="Water Supply"
              value={re.waterSupply}
              onChange={(v) => setRe({ waterSupply: v as WaterSupplyType })}
              options={[
                { value: '24x7', label: '24×7 Running Water' },
                { value: 'municipal', label: 'Municipal Line' },
                { value: 'borewell', label: 'Borewell' },
                { value: 'tanker', label: 'Tanker Service' },
                { value: 'seasonal', label: 'Seasonal' },
              ]}
            />
            <CustomSelectModal
              label="Road Access"
              value={re.roadAccess}
              onChange={(v) => setRe({ roadAccess: v as RoadAccessType })}
              options={[
                { value: 'car_accessible', label: 'Car Accessible Road' },
                { value: 'two_wheeler_only', label: 'Two-Wheeler Lane' },
                { value: 'footpath', label: 'Footpath' },
              ]}
            />
            <CustomSelectModal
              label="Listed By"
              value={re.listedByRole}
              onChange={(v) =>
                setRe({ listedByRole: v as RealEstateListedByRole })
              }
              options={[
                { value: 'owner', label: 'Direct Owner' },
                { value: 'agent', label: 'Verified Agent' },
                { value: 'builder', label: 'Builder / Developer' },
              ]}
            />
          </div>

          <div className="flex flex-wrap gap-3 text-xs">
            <label className="inline-flex min-h-[38px] items-center gap-2 px-2.5 py-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] cursor-pointer">
              <input
                type="checkbox"
                checked={re.parkingAvailable}
                onChange={(e) => setRe({ parkingAvailable: e.target.checked })}
                className="accent-[var(--ps-accent)]"
              />
              Parking Available
            </label>
            <label className="inline-flex min-h-[38px] items-center gap-2 px-2.5 py-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] cursor-pointer">
              <input
                type="checkbox"
                checked={re.powerBackup}
                onChange={(e) => setRe({ powerBackup: e.target.checked })}
                className="accent-[var(--ps-accent)]"
              />
              Power Backup / Inverter
            </label>
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // 7. CIVIC & PUBLIC (`public_civic`)
  // ===========================================================================
  if (vertical === 'public_civic') {
    const c = bundle.civic;
    const setCivic = (patch: Partial<typeof c>) =>
      onChangeBundle({ ...bundle, civic: { ...c, ...patch } });

    return (
      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-[var(--ps-text)]">
              Public &amp; Government Civic Directory Record
            </h4>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Managed by Hub Managers &amp; Super-Admins for{' '}
              <code className="font-mono">listing_civic_profiles</code>.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={c.is24x7}
              onChange={(e) => setCivic({ is24x7: e.target.checked })}
              className="accent-emerald-500 w-4 h-4"
            />
            24×7 Emergency / Open Always
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <CustomSelectModal
            label="Civic Department Type"
            value={c.departmentType}
            onChange={(v) =>
              setCivic({ departmentType: v as CivicDepartmentType })
            }
            options={CIVIC_DEPARTMENT_TYPES.map((d) => ({
              value: d,
              label: d.replace(/_/g, ' ').toUpperCase(),
            }))}
          />
          <div>
            <label className={LABEL_CLASS}>Official Website (Optional)</label>
            <input
              type="url"
              value={c.officialWebsite}
              onChange={(e) => setCivic({ officialWebsite: e.target.value })}
              placeholder="https://..."
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div>
          <label className={LABEL_CLASS}>Citizen Notes &amp; Guidance</label>
          <textarea
            rows={2}
            value={c.importantNotes}
            onChange={(e) => setCivic({ importantNotes: e.target.value })}
            placeholder="Counter numbers, public holidays, token system..."
            className={INPUT_CLASS}
          />
        </div>

        {/* Helplines Repeater */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[var(--ps-text)]">
              Helpline Numbers ({c.helplines.length})
            </span>
            <button
              type="button"
              onClick={() =>
                setCivic({
                  helplines: [
                    ...c.helplines,
                    { label: 'Help Desk', phone: '', is_emergency: false },
                  ],
                })
              }
              className="inline-flex min-h-[38px] items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Helpline
            </button>
          </div>
          {c.helplines.map((hp, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-center"
            >
              <input
                type="text"
                value={hp.label}
                onChange={(e) => {
                  const next = c.helplines.map((row, i) =>
                    i === idx ? { ...row, label: e.target.value } : row
                  );
                  setCivic({ helplines: next });
                }}
                placeholder="Desk / Helpline Label"
                className={INPUT_CLASS}
              />
              <PhoneInputWithCountry
                value={hp.phone}
                onChange={(nextPhone) => {
                  const next = c.helplines.map((row, i) =>
                    i === idx ? { ...row, phone: nextPhone } : row
                  );
                  setCivic({ helplines: next });
                }}
                placeholder="108 or 98620 00000"
                allowShortCode
                variant="sm"
                testId={`vertical-civic-helpline-phone-${idx}`}
              />
              <button
                type="button"
                onClick={() =>
                  setCivic({
                    helplines: c.helplines.filter((_, i) => i !== idx),
                  })
                }
                className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-[var(--ps-text)] cursor-pointer">
          <input
            type="checkbox"
            checked={c.showNearbyPrintHelper}
            onChange={(e) =>
              setCivic({ showNearbyPrintHelper: e.target.checked })
            }
            className="accent-[var(--ps-accent)]"
          />
          Show &ldquo;Print Forms Nearby&rdquo; Helper Card
        </label>
      </div>
    );
  }

  // ===========================================================================
  // 8. LOCAL SERVICES & GENERAL BUSINESS (`general`) — Multi-Locality Tree + Tag Chips
  // ===========================================================================
  const g = bundle.general;
  const setGen = (patch: Partial<typeof g>) =>
    onChangeBundle({ ...bundle, general: { ...g, ...patch } });

  const serviceAreaTags = g.serviceAreasText
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const highlightTags = g.highlightsText
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const addServiceAreaTag = (areaName: string) => {
    const clean = areaName.trim();
    if (!clean) return;
    if (
      serviceAreaTags.some((existing) => existing.toLowerCase() === clean.toLowerCase())
    ) {
      return;
    }
    const next = [...serviceAreaTags, clean];
    setGen({ serviceAreasText: next.join(', ') });
  };

  const removeServiceAreaTag = (areaName: string) => {
    const next = serviceAreaTags.filter(
      (existing) => existing.toLowerCase() !== areaName.toLowerCase()
    );
    setGen({ serviceAreasText: next.join(', ') });
  };

  const toggleHighlightTag = (tag: string) => {
    const clean = tag.trim();
    if (!clean) return;
    const exists = highlightTags.some(
      (existing) => existing.toLowerCase() === clean.toLowerCase()
    );
    const next = exists
      ? highlightTags.filter(
          (existing) => existing.toLowerCase() !== clean.toLowerCase()
        )
      : [...highlightTags, clean];
    setGen({ highlightsText: next.join(', ') });
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4">
        <div>
          <h4 className="text-sm font-bold text-[var(--ps-text)]">
            General Business &amp; Service Profile
          </h4>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Core commercial details shown on Explore cards and Storefront pages.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <CustomSelectModal
            label="Price Tier"
            value={g.priceRange}
            onChange={(v) => setGen({ priceRange: v as '₹' | '₹₹' | '₹₹₹' })}
            options={[
              { value: '₹', label: '₹ Budget Friendly' },
              { value: '₹₹', label: '₹₹ Standard' },
              { value: '₹₹₹', label: '₹₹₹ Premium' },
            ]}
          />
          <div>
            <label className={LABEL_CLASS}>Starting Rate (₹ Optional)</label>
            <input
              type="number"
              min={0}
              value={g.startingPriceInr}
              onChange={(e) =>
                setGen({ startingPriceInr: Number(e.target.value) || 0 })
              }
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>Years Active</label>
            <input
              type="number"
              min={0}
              value={g.experienceYears}
              onChange={(e) =>
                setGen({ experienceYears: Number(e.target.value) || 0 })
              }
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={LABEL_CLASS}>Fulfillment / Delivery Note</label>
            <input
              type="text"
              value={g.deliveryInfo}
              onChange={(e) => setGen({ deliveryInfo: e.target.value })}
              placeholder="e.g., Counter pickup & same-day town delivery"
              className={INPUT_CLASS}
            />
          </div>

          {/* v31a: Multi-Select 2-Level Nested LocalityTreeSelect for Service Areas */}
          <div className="space-y-2">
            <LocalityTreeSelect
              label="Service Areas (Add L1 Areas or L2 Vengs)"
              hubId={hubId || null}
              value=""
              valueMode="display_name"
              placeholder="+ Add service locality or veng..."
              showSuggestCta={true}
              testId="general-service-areas-locality-select"
              onChange={(selectedName, node) => {
                const label = node?.breadcrumb || selectedName;
                if (label) addServiceAreaTag(label);
              }}
            />
            {serviceAreaTags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {serviceAreaTags.map((area) => (
                  <span
                    key={area}
                    className="inline-flex min-h-[30px] items-center gap-1.5 rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]"
                  >
                    <MapPin className="w-3 h-3 text-[var(--ps-accent)] shrink-0" />
                    <span>{area}</span>
                    <button
                      type="button"
                      onClick={() => removeServiceAreaTag(area)}
                      aria-label={`Remove ${area}`}
                      className="rounded-full p-0.5 text-[var(--ps-text-muted)] hover:text-rose-500 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[10px] text-[var(--ps-text-muted)]">
                Select one or more localities served by your business.
              </p>
            )}
          </div>
        </div>

        {/* v31a: Clean Tag Chips for Key Highlights */}
        <div className="space-y-2">
          <label className={LABEL_CLASS}>Key Highlights (Tag Chips)</label>
          <div className="flex flex-wrap gap-1.5">
            {GENERAL_HIGHLIGHT_PRESETS.map((preset) => {
              const active = highlightTags.some(
                (t) => t.toLowerCase() === preset.toLowerCase()
              );
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => toggleHighlightTag(preset)}
                  className={`inline-flex min-h-[34px] items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-text)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {active ? (
                    <Check className="w-3 h-3 text-[var(--ps-accent)]" />
                  ) : (
                    <Plus className="w-3 h-3" />
                  )}
                  <span>{preset}</span>
                </button>
              );
            })}
          </div>

          {highlightTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {highlightTags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex min-h-[30px] items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"
                >
                  <Tag className="w-3 h-3 shrink-0" />
                  <span>{tag}</span>
                  <button
                    type="button"
                    onClick={() => toggleHighlightTag(tag)}
                    aria-label={`Remove ${tag}`}
                    className="rounded-full p-0.5 hover:text-rose-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={customHighlightDraft}
              onChange={(e) => setCustomHighlightDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && customHighlightDraft.trim()) {
                  e.preventDefault();
                  toggleHighlightTag(customHighlightDraft);
                  setCustomHighlightDraft('');
                }
              }}
              placeholder="Add custom highlight chip (press Enter)..."
              className={INPUT_CLASS}
            />
            <button
              type="button"
              disabled={!customHighlightDraft.trim()}
              onClick={() => {
                if (!customHighlightDraft.trim()) return;
                toggleHighlightTag(customHighlightDraft);
                setCustomHighlightDraft('');
              }}
              className="min-h-[44px] shrink-0 inline-flex items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
