'use client';

/**
 * DD oodle — v40r: Conditional Step-1 blocks for PropertyEditorModal.
 *  • Road & Access (all property types)
 *  • Terrain, Legal & Utilities (plot_land / house)
 *  • Rental / PG Specs (rent / lease / pg_hostel)
 */

import React from 'react';
import { CornerDownRight, Mountain, Route, Users } from 'lucide-react';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  DEMARCATION_LABELS,
  FACING_LABELS,
  LAND_USE_LABELS,
  POSSESSION_LABELS,
  PREFERRED_TENANT_LABELS,
  ROAD_SURFACE_LABELS,
  TERRAIN_LABELS,
  VA_NOC_LABELS,
  WATER_SOURCE_LABELS,
  showsRentalBlock,
  showsTerrainLegalBlock,
  toSelectOptions,
  type RealEstateExtendedSpecs,
} from '@/lib/real-estate/specs';
import type { RealEstateDealType, RealEstatePropertyType } from '@/lib/real-estate/types';

export interface PropertyExtendedSpecsBlocksProps {
  specs: RealEstateExtendedSpecs;
  onChange: (next: RealEstateExtendedSpecs) => void;
  propertyType: RealEstatePropertyType;
  dealType: RealEstateDealType;
  /** Shown when Step 2 ruler auto-filled the main-road distance. */
  roadDistanceAutoFilled?: boolean;
}

const card = 'rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3';
const heading = 'flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]';
const inputCls =
  'w-full min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)] focus:ring-2 focus:ring-[var(--ps-ring)]';
const labelCls = 'mb-1 block text-xs font-semibold text-[var(--ps-text)]';

function NumberField({
  label,
  value,
  onChange,
  suffix,
  placeholder,
  testId,
  integer = false,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  suffix?: string;
  placeholder?: string;
  testId?: string;
  integer?: boolean;
}) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      <div className="relative">
        <input
          type="text"
          inputMode={integer ? 'numeric' : 'decimal'}
          className={`${inputCls} ${suffix ? 'pr-12' : ''}`}
          value={value === null ? '' : String(value)}
          placeholder={placeholder}
          data-testid={testId}
          onChange={(e) => {
            const raw = e.target.value.replace(integer ? /[^0-9]/g : /[^0-9.]/g, '');
            if (!raw) return onChange(null);
            const n = Number(raw);
            if (Number.isFinite(n)) onChange(n);
          }}
        />
        {suffix && (
          <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ps-text-muted)]">
            {suffix}
          </span>
        )}
      </div>
    </div>
  );
}

function Toggle({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      data-testid={testId}
      className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 text-left text-sm font-semibold transition-colors ${
        checked
          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
      }`}
    >
      <span>{label}</span>
      <span
        className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${checked ? 'bg-[var(--ps-accent)]' : 'bg-[var(--ps-border)]'}`}
        aria-hidden
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`}
        />
      </span>
    </button>
  );
}

export function PropertyExtendedSpecsBlocks({
  specs,
  onChange,
  propertyType,
  dealType,
  roadDistanceAutoFilled = false,
}: PropertyExtendedSpecsBlocksProps) {
  const set = <K extends keyof RealEstateExtendedSpecs>(key: K, v: RealEstateExtendedSpecs[K]) =>
    onChange({ ...specs, [key]: v });
  const showTerrain = showsTerrainLegalBlock(propertyType);
  const showRental = showsRentalBlock(dealType);
  const isFlatLike = propertyType === 'apartment' || propertyType === 'room_pg';

  return (
    <div className="space-y-4" data-testid="property-extended-specs">
      {/* ── Road & Access ── */}
      <section className={card} data-testid="block-road-access">
        <h4 className={heading}>
          <Route className="h-4 w-4" aria-hidden /> Road &amp; Access
        </h4>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className={labelCls}>Main Road Name</label>
            <input
              className={inputCls}
              value={specs.mainRoadName}
              maxLength={60}
              placeholder="e.g. Tedim Road"
              onChange={(e) => set('mainRoadName', e.target.value)}
            />
          </div>
          <div>
            <NumberField
              label="Distance to Main Road"
              suffix="m"
              integer
              value={specs.mainRoadDistanceM}
              onChange={(v) => set('mainRoadDistanceM', v)}
              placeholder="0 = on the road"
              testId="input-main-road-distance"
            />
            {roadDistanceAutoFilled && (
              <p className="mt-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                Auto-filled from the Step 2 road ruler — edit anytime.
              </p>
            )}
          </div>
          <NumberField
            label="Approach Road Width"
            suffix="ft"
            value={specs.approachRoadWidthFt}
            onChange={(v) => set('approachRoadWidthFt', v)}
            placeholder="e.g. 14"
          />
          <CustomSelectModal
            label="Approach Surface"
            options={toSelectOptions(ROAD_SURFACE_LABELS)}
            value={specs.approachRoadSurface}
            placeholder="Select surface"
            onChange={(v) => set('approachRoadSurface', v)}
          />
          {!isFlatLike && (
            <NumberField
              label="Road Frontage"
              suffix="ft"
              value={specs.roadFrontageFt}
              onChange={(v) => set('roadFrontageFt', v)}
              placeholder="e.g. 40"
            />
          )}
          {!isFlatLike && (
            <div className="flex items-end">
              <Toggle label="Corner Plot (2-side road)" checked={specs.isCornerPlot} onChange={(v) => set('isCornerPlot', v)} />
            </div>
          )}
        </div>
      </section>

      {/* ── Terrain, Legal & Utilities ── */}
      {showTerrain && (
        <section className={card} data-testid="block-terrain-legal">
          <h4 className={heading}>
            <Mountain className="h-4 w-4" aria-hidden /> Terrain, Legal &amp; Utilities
          </h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <CustomSelectModal
              label="Terrain"
              options={toSelectOptions(TERRAIN_LABELS)}
              value={specs.terrainType}
              placeholder="Select terrain"
              onChange={(v) => set('terrainType', v)}
            />
            <CustomSelectModal
              label="Boundary Demarcation"
              options={toSelectOptions(DEMARCATION_LABELS)}
              value={specs.boundaryDemarcation}
              placeholder="Select demarcation"
              onChange={(v) => set('boundaryDemarcation', v)}
            />
            <CustomSelectModal
              label="Facing"
              options={toSelectOptions(FACING_LABELS)}
              value={specs.facingDirection}
              placeholder="Select facing"
              onChange={(v) => set('facingDirection', v)}
            />
            <CustomSelectModal
              label="Village Authority NOC"
              options={toSelectOptions(VA_NOC_LABELS)}
              value={specs.villageAuthorityNoc}
              placeholder="Select NOC status"
              onChange={(v) => set('villageAuthorityNoc', v)}
            />
            <CustomSelectModal
              label="Possession"
              options={toSelectOptions(POSSESSION_LABELS)}
              value={specs.possessionStatus}
              placeholder="Select possession"
              onChange={(v) => set('possessionStatus', v)}
            />
            <CustomSelectModal
              label="Land Use"
              options={toSelectOptions(LAND_USE_LABELS)}
              value={specs.landUseZone}
              placeholder="Select land use"
              onChange={(v) => set('landUseZone', v)}
            />
            <CustomSelectModal
              label="Water Source"
              options={toSelectOptions(WATER_SOURCE_LABELS)}
              value={specs.waterSource}
              placeholder="Select water source"
              onChange={(v) => set('waterSource', v)}
            />
            <div className="grid grid-cols-1 gap-2">
              <Toggle label="Retaining Wall" checked={specs.hasRetainingWall} onChange={(v) => set('hasRetainingWall', v)} />
              <Toggle
                label="Electricity Connected"
                checked={specs.electricityConnected}
                onChange={(v) => set('electricityConnected', v)}
              />
            </div>
          </div>
        </section>
      )}

      {/* ── Rental / PG Specs ── */}
      {showRental && (
        <section className={card} data-testid="block-rental-pg">
          <h4 className={heading}>
            <Users className="h-4 w-4" aria-hidden /> Rental / PG Specs
          </h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {propertyType !== 'plot_land' && (
              <div className="grid grid-cols-2 gap-2">
                <NumberField label="Floor" integer value={specs.floorNumber} onChange={(v) => set('floorNumber', v)} placeholder="0 = Ground" />
                <NumberField label="Total Floors" integer value={specs.totalFloors} onChange={(v) => set('totalFloors', v)} placeholder="e.g. 3" />
              </div>
            )}
            <CustomSelectModal
              label="Preferred Tenants"
              options={toSelectOptions(PREFERRED_TENANT_LABELS)}
              value={specs.preferredTenants}
              placeholder="Select tenants"
              onChange={(v) => set('preferredTenants', v)}
            />
            <CustomDateTimeInput
              label="Available From"
              mode="date"
              clearable
              value={specs.availableFromDate}
              onChange={(v) => set('availableFromDate', v || '')}
            />
            {!showTerrain && (
              <CustomSelectModal
                label="Water Source"
                options={toSelectOptions(WATER_SOURCE_LABELS)}
                value={specs.waterSource}
                placeholder="Select water source"
                onChange={(v) => set('waterSource', v)}
              />
            )}
            <Toggle label="Independent Electricity Meter" checked={specs.hasIndependentMeter} onChange={(v) => set('hasIndependentMeter', v)} />
            <Toggle label="Attached Bathroom" checked={specs.hasAttachedBath} onChange={(v) => set('hasAttachedBath', v)} />
            <Toggle label="Balcony" checked={specs.hasBalcony} onChange={(v) => set('hasBalcony', v)} />
            <Toggle label="Pets Allowed" checked={specs.petsAllowed} onChange={(v) => set('petsAllowed', v)} />
          </div>
          {isFlatLike && (
            <p className="flex items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
              <CornerDownRight className="h-3.5 w-3.5" aria-hidden /> Flats &amp; rooms skip land/polygon fields — only the building pin is shown.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

export default PropertyExtendedSpecsBlocks;
