'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Armchair,
  Check,
  Grid2X2,
  Hash,
  IndianRupee,
  LifeBuoy,
  Lock,
  Minus,
  Plus,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  generatePresetSeatMatrix,
  resizeSeatMatrix,
  summarizeSeatMatrix,
  type BusSeatLayout,
  type SeatMatrixCell,
  type SeatMatrixCellType,
  type SeatPricingMode,
} from '@/lib/bookings/bus-types';
import {
  buildSeatPreset,
  SEAT_PRESET_OPTIONS,
  seatLayoutToMatrixCells,
  type SeatPresetId,
} from '@/lib/vehicles/seat-matrix';

import {
  getActiveTiersFromCells,
  normalizeSeatTier,
  resolveSeatFare,
  SEAT_TIER_META,
  SEAT_TIER_ORDER,
  type SeatTier,
  type TierFaresMap,
} from '@/lib/vehicles/seat-pricing';

export interface SeatMatrixBuilderProps {
  mode?: 'vehicle' | 'vehicle_layout' | 'route_pricing' | 'study_desk';
  pricingMode: SeatPricingMode;
  onPricingModeChange: (mode: SeatPricingMode) => void;
  rows: number;
  cols: number;
  cells: SeatMatrixCell[];
  baseFareInr: number;
  canUseSeatBuilder: boolean;
  /** Hide per-seat ₹ inputs inside vehicle form when fares are managed on routes */
  showPerSeatPrice?: boolean;
  /** Hide mode switcher when embedded inside an already-selected Per-Seat section */
  hideModeSwitcher?: boolean;
  /** Optional external validation error notice (e.g. duplicate labels) */
  externalError?: string | null;
  /** v43a: Route-level tier fares (used in route_pricing mode) */
  tierFares?: TierFaresMap;
  onTierFaresChange?: (next: TierFaresMap) => void;
  /** v43a: Assignment-level tier fare overrides (optional) */
  assignmentTierFares?: TierFaresMap;
  /** v43a: Single-seat price overrides map (label -> price INR) */
  seatPriceOverrides?: Record<string, number>;
  onSeatPriceOverridesChange?: (next: Record<string, number>) => void;
  /** v43a: Optional vehicle label shown in route_pricing header */
  vehicleLabel?: string;
  onMatrixChange: (next: {
    rows: number;
    cols: number;
    cells: SeatMatrixCell[];
    activeSeatCount: number;
    presetLayout?: BusSeatLayout;
  }) => void;
}

const STUDY_DESK_PRESETS: ReadonlyArray<{
  key: string;
  shortLabel: string;
  rows: number;
  cols: number;
  prefix: string;
  aisleCol?: number;
}> = [
  { key: 'silent_rows_4x5', shortLabel: 'Silent Rows 4×5 (16 Desks)', rows: 4, cols: 5, prefix: 'F1-D', aisleCol: 2 },
  { key: 'ac_cabins_3x4', shortLabel: 'AC Cabins 3×4 (9 Desks)', rows: 3, cols: 4, prefix: 'AC-', aisleCol: 2 },
  { key: 'window_desks_3x4', shortLabel: 'Window Desks 3×4 (12)', rows: 3, cols: 4, prefix: 'F1-W' },
];

/** Returns the smallest unused positive integer label ("1", "2", ...) across marked seats. */
function getNextAvailableSeatNumber(cells: SeatMatrixCell[]): string {
  const used = new Set(
    cells
      .filter((c) => c.cell_type === 'seat')
      .map((c) => c.seat_label.trim())
  );
  let n = 1;
  while (used.has(String(n))) n += 1;
  return String(n);
}

/** Finds case-insensitive trimmed duplicate seat labels across marked seats. */
export function findDuplicateSeatLabels(cells: SeatMatrixCell[]): string[] {
  const seen = new Map<string, number>();
  const dupes = new Set<string>();
  for (const c of cells) {
    if (c.cell_type !== 'seat') continue;
    const key = c.seat_label.trim().toLowerCase();
    if (!key) continue;
    const count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    if (count > 1) dupes.add(c.seat_label.trim());
  }
  return Array.from(dupes);
}

export function SeatMatrixBuilder({
  mode = 'vehicle',
  pricingMode,
  onPricingModeChange,
  rows,
  cols,
  cells,
  baseFareInr,
  canUseSeatBuilder,
  showPerSeatPrice = true,
  hideModeSwitcher = false,
  externalError = null,
  tierFares,
  onTierFaresChange,
  assignmentTierFares,
  seatPriceOverrides,
  onSeatPriceOverridesChange,
  vehicleLabel,
  onMatrixChange,
}: SeatMatrixBuilderProps) {
  const isStudyDesk = mode === 'study_desk';
  const isVehicleLayout = mode === 'vehicle_layout';
  const isRoutePricing = mode === 'route_pricing';
  const effectiveShowPrice = isVehicleLayout ? false : showPerSeatPrice;
  const maxRows = 16;
  const maxCols = isStudyDesk ? 8 : 6;
  const [selectedCoord, setSelectedCoord] = useState<{
    row: number;
    col: number;
  } | null>(null);
  const [draftLabel, setDraftLabel] = useState<string>('');
  const [labelError, setLabelError] = useState<string | null>(null);
  const [showUpgradeNotice, setShowUpgradeNotice] = useState(false);

  const effectiveMode: SeatPricingMode = canUseSeatBuilder
    ? hideModeSwitcher
      ? 'per_seat'
      : pricingMode
    : 'per_person';

  const safeRows = Math.max(1, Math.min(maxRows, rows || 3));
  const safeCols = Math.max(1, Math.min(maxCols, cols || 3));

  const activeTiers = useMemo(() => getActiveTiersFromCells(cells), [cells]);

  const cellMap = useMemo(() => {
    const map = new Map<string, SeatMatrixCell>();
    for (const c of cells) {
      map.set(`${c.row}:${c.col}`, c);
    }
    return map;
  }, [cells]);

  const resolvedPriceMap = useMemo(() => {
    const map = new Map<string, { priceInr: number; tier: SeatTier; source: string }>();
    if (!isRoutePricing) return map;
    for (const c of cells) {
      if (c.cell_type !== 'seat') continue;
      map.set(
        `${c.row}:${c.col}`,
        resolveSeatFare(c, {
          baseFareInr,
          routeTierFares: tierFares,
          assignmentTierFares,
          seatPriceOverrides,
        })
      );
    }
    return map;
  }, [isRoutePricing, cells, baseFareInr, tierFares, assignmentTierFares, seatPriceOverrides]);

  const summary = useMemo(() => {
    if (isRoutePricing) {
      const seatCells = cells.filter((c) => c.cell_type === 'seat');
      const prices = seatCells.map(
        (c) => resolvedPriceMap.get(`${c.row}:${c.col}`)?.priceInr ?? Math.round(baseFareInr || 0)
      );
      return {
        activeSeats: seatCells.length,
        minPrice: prices.length > 0 ? Math.min(...prices) : Math.round(baseFareInr || 0),
        maxPrice: prices.length > 0 ? Math.max(...prices) : Math.round(baseFareInr || 0),
      };
    }
    return summarizeSeatMatrix(cells, baseFareInr);
  }, [cells, baseFareInr, isRoutePricing, resolvedPriceMap]);

  const driverCount = useMemo(
    () => cells.filter((c) => c.cell_type === 'driver').length,
    [cells]
  );

  const duplicateLabels = useMemo(() => findDuplicateSeatLabels(cells), [cells]);
  const duplicateLowerSet = useMemo(
    () => new Set(duplicateLabels.map((l) => l.toLowerCase())),
    [duplicateLabels]
  );

  const selectedCell = useMemo(() => {
    if (!selectedCoord) return null;
    return (
      cellMap.get(`${selectedCoord.row}:${selectedCoord.col}`) ?? {
        row: selectedCoord.row,
        col: selectedCoord.col,
        cell_type: 'pathway' as SeatMatrixCellType,
        seat_label: '',
        price_inr: 0,
      }
    );
  }, [cellMap, selectedCoord]);

  const openEditorFor = (row: number, col: number) => {
    const cell = cellMap.get(`${row}:${col}`);
    setSelectedCoord({ row, col });
    setDraftLabel(cell?.cell_type === 'seat' ? cell.seat_label : '');
    setLabelError(null);
  };

  const emitMatrix = (
    nextRows: number,
    nextCols: number,
    nextCells: SeatMatrixCell[],
    presetLayout?: BusSeatLayout
  ) => {
    const activeSeatCount = nextCells.filter((c) => c.cell_type === 'seat').length;
    onMatrixChange({
      rows: nextRows,
      cols: nextCols,
      cells: nextCells,
      activeSeatCount,
      presetLayout,
    });
  };

  const handleApplyStudyPreset = (preset: (typeof STUDY_DESK_PRESETS)[number]) => {
    const fare = Math.max(0, Math.round(Number(baseFareInr) || 0));
    const nextCells: SeatMatrixCell[] = [];
    let deskNum = 1;
    for (let r = 0; r < preset.rows; r += 1) {
      for (let c = 0; c < preset.cols; c += 1) {
        if (preset.aisleCol !== undefined && c === preset.aisleCol) {
          nextCells.push({
            row: r,
            col: c,
            cell_type: 'pathway',
            seat_label: '',
            price_inr: 0,
          });
        } else {
          nextCells.push({
            row: r,
            col: c,
            cell_type: 'seat',
            seat_label: `${preset.prefix}${deskNum}`,
            price_inr: fare,
          });
          deskNum += 1;
        }
      }
    }
    setSelectedCoord(null);
    setLabelError(null);
    emitMatrix(preset.rows, preset.cols, nextCells);
  };

  const handleApplyVehiclePreset = (presetId: Exclude<SeatPresetId, 'custom'>) => {
    const layout = buildSeatPreset(presetId);
    const converted = seatLayoutToMatrixCells(layout, baseFareInr);
    setSelectedCoord(null);
    setLabelError(null);
    const mappedPreset: BusSeatLayout | undefined =
      presetId === 'bus_2x2'
        ? '2x2_32'
        : presetId === 'sumo_9'
          ? 'sumo_10'
          : presetId === 'winger_13'
            ? 'winger_13'
            : undefined;
    emitMatrix(
      converted.rows,
      converted.cols,
      converted.cells as SeatMatrixCell[],
      mappedPreset
    );
  };

  const handleResize = (nextRows: number, nextCols: number) => {
    const clampedR = Math.max(1, Math.min(maxRows, nextRows));
    const clampedC = Math.max(1, Math.min(maxCols, nextCols));
    const resized = resizeSeatMatrix(cells, clampedR, clampedC, baseFareInr);
    // Ensure new default seats get unique sequential numbers and at most 1 driver
    const seenDriver = { found: false };
    const cleaned: SeatMatrixCell[] = [];
    for (const c of resized) {
      if (c.cell_type === 'driver') {
        if (seenDriver.found) {
          cleaned.push({ ...c, cell_type: 'pathway', seat_label: '', price_inr: 0 });
        } else {
          seenDriver.found = true;
          cleaned.push(c);
        }
      } else {
        cleaned.push(c);
      }
    }
    // Fix any duplicate auto-generated labels introduced by resize
    const usedLabels = new Set<string>();
    const finalized = cleaned.map((c) => {
      if (c.cell_type !== 'seat') return c;
      const trimmed = c.seat_label.trim();
      const key = trimmed.toLowerCase();
      if (!trimmed || usedLabels.has(key)) {
        const nextNum = getNextAvailableSeatNumber([
          ...Array.from(usedLabels).map((l, i) => ({
            row: -1,
            col: i,
            cell_type: 'seat' as SeatMatrixCellType,
            seat_label: l,
            price_inr: 0,
          })),
        ]);
        usedLabels.add(nextNum.toLowerCase());
        return { ...c, seat_label: nextNum };
      }
      usedLabels.add(key);
      return c;
    });
    if (
      selectedCoord &&
      (selectedCoord.row >= clampedR || selectedCoord.col >= clampedC)
    ) {
      setSelectedCoord(null);
      setLabelError(null);
    }
    emitMatrix(clampedR, clampedC, finalized);
  };

  const applyCellState = (
    targetRow: number,
    targetCol: number,
    nextType: SeatMatrixCellType
  ) => {
    const existing = cellMap.get(`${targetRow}:${targetCol}`);
    let nextLabel = '';
    let nextPrice = 0;

    if (nextType === 'driver') {
      nextLabel = 'Driver';
      nextPrice = 0;
    } else if (nextType === 'seat') {
      const keepExisting =
        existing?.cell_type === 'seat' && existing.seat_label.trim().length > 0;
      nextLabel = keepExisting
        ? existing.seat_label.trim()
        : getNextAvailableSeatNumber(
            cells.filter((c) => !(c.row === targetRow && c.col === targetCol))
          );
      nextPrice =
        existing && existing.price_inr > 0
          ? existing.price_inr
          : Math.max(0, Math.round(baseFareInr || 0));
    }

    const updatedCell: SeatMatrixCell = {
      row: targetRow,
      col: targetCol,
      cell_type: nextType,
      seat_label: nextLabel,
      price_inr: nextPrice,
      tier:
        nextType === 'seat'
          ? existing?.tier || (targetRow === 0 ? 'front' : 'standard')
          : null,
    };

    // Enforce strictly at most 1 Driver cell across entire matrix:
    // marking a new cell as 'driver' automatically clears any previous Driver cell.
    let foundTarget = false;
    const nextCells = cells.map((c) => {
      if (c.row === targetRow && c.col === targetCol) {
        foundTarget = true;
        return updatedCell;
      }
      if (nextType === 'driver' && c.cell_type === 'driver') {
        return { ...c, cell_type: 'pathway' as SeatMatrixCellType, seat_label: '', price_inr: 0 };
      }
      return c;
    });
    if (!foundTarget) {
      nextCells.push(updatedCell);
    }

    setDraftLabel(nextType === 'seat' ? nextLabel : '');
    setLabelError(null);
    emitMatrix(safeRows, safeCols, nextCells);
  };

  const handleLabelDraftChange = (value: string) => {
    setDraftLabel(value);
    if (!selectedCoord) return;
    const trimmed = value.trim();
    if (!trimmed) {
      setLabelError('Seat name cannot be empty.');
      return;
    }
    const isDuplicate = cells.some(
      (c) =>
        c.cell_type === 'seat' &&
        !(c.row === selectedCoord.row && c.col === selectedCoord.col) &&
        c.seat_label.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (isDuplicate) {
      setLabelError('Seat name already used');
      return;
    }
    setLabelError(null);
    // Commit immediately once valid & unique
    const nextCells = cells.map((c) =>
      c.row === selectedCoord.row && c.col === selectedCoord.col
        ? { ...c, seat_label: trimmed }
        : c
    );
    emitMatrix(safeRows, safeCols, nextCells);
  };

  const handlePriceChange = (val: number) => {
    if (!selectedCoord) return;
    const safePrice = Math.max(0, Math.round(val || 0));
    const nextCells = cells.map((c) =>
      c.row === selectedCoord.row && c.col === selectedCoord.col
        ? { ...c, price_inr: safePrice }
        : c
    );
    emitMatrix(safeRows, safeCols, nextCells);
  };

  const handleTierChange = (nextTier: SeatTier) => {
    if (!selectedCoord) return;
    const nextCells = cells.map((c) =>
      c.row === selectedCoord.row && c.col === selectedCoord.col
        ? { ...c, tier: nextTier }
        : c
    );
    emitMatrix(safeRows, safeCols, nextCells);
  };

  const handleTierFareInput = (tier: SeatTier, raw: string) => {
    if (!onTierFaresChange) return;
    const next: TierFaresMap = { ...(tierFares || {}) };
    if (raw.trim() === '') {
      delete next[tier];
    } else {
      const parsed = Math.max(0, Math.round(Number(raw) || 0));
      next[tier] = parsed;
    }
    onTierFaresChange(next);
  };

  const handleSeatOverrideInput = (seatLabel: string, raw: string) => {
    if (!onSeatPriceOverridesChange || !seatLabel.trim()) return;
    const next: Record<string, number> = { ...(seatPriceOverrides || {}) };
    if (raw.trim() === '') {
      delete next[seatLabel.trim()];
    } else {
      next[seatLabel.trim()] = Math.max(0, Math.round(Number(raw) || 0));
    }
    onSeatPriceOverridesChange(next);
  };

  const handleResetSeatOverride = (seatLabel: string) => {
    if (!onSeatPriceOverridesChange || !seatLabel.trim()) return;
    const next: Record<string, number> = { ...(seatPriceOverrides || {}) };
    delete next[seatLabel.trim()];
    onSeatPriceOverridesChange(next);
  };

  const handleRenumberSequential = () => {
    let seq = 0;
    const ordered = [...cells].sort((a, b) => a.row - b.row || a.col - b.col);
    const nextCells = ordered.map((c) =>
      c.cell_type === 'seat'
        ? { ...c, seat_label: String((seq += 1)) }
        : c
    );
    setLabelError(null);
    if (selectedCoord) {
      const sel = nextCells.find(
        (c) => c.row === selectedCoord.row && c.col === selectedCoord.col
      );
      if (sel?.cell_type === 'seat') setDraftLabel(sel.seat_label);
    }
    emitMatrix(safeRows, safeCols, nextCells);
  };

  const handleApplyBaseFareToAll = () => {
    const fare = Math.max(0, Math.round(Number(baseFareInr) || 0));
    const nextCells = cells.map((c) =>
      c.cell_type === 'seat' ? { ...c, price_inr: fare } : c
    );
    emitMatrix(safeRows, safeCols, nextCells);
  };

  const summaryPillLabel = isStudyDesk
    ? `${summary.activeSeats} Desks · ${driverCount} Entry`
    : `${summary.activeSeats} passenger seats · ${driverCount} driver`;

  if (isRoutePricing) {
    const activeTierList = activeTiers;
    const selResolved =
      selectedCell && selectedCell.cell_type === 'seat'
        ? resolvedPriceMap.get(`${selectedCell.row}:${selectedCell.col}`)
        : null;
    const selLabel = selectedCell?.cell_type === 'seat' ? selectedCell.seat_label.trim() : '';
    const hasSeatOverride =
      Boolean(selLabel) &&
      seatPriceOverrides !== undefined &&
      seatPriceOverrides[selLabel] !== undefined;

    return (
      <div
        data-testid="seat-matrix-builder"
        data-builder-mode="route_pricing"
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 sm:p-3.5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-xs font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
              <IndianRupee className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Seat Tier Pricing</span>
            </span>
            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
              {vehicleLabel
                ? `Layout from ${vehicleLabel} · Tap any seat to set a single-seat override`
                : 'Read-only cabin layout · Set tier fares or tap a seat to override'}
            </p>
          </div>
          <span
            data-testid="seat-matrix-summary"
            className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--ps-text)] tabular-nums"
          >
            {summary.activeSeats} seats ·{' '}
            {summary.minPrice === summary.maxPrice
              ? `₹${summary.minPrice.toLocaleString('en-IN')}`
              : `₹${summary.minPrice.toLocaleString('en-IN')}–₹${summary.maxPrice.toLocaleString('en-IN')}`}
          </span>
        </div>

        {/* Tier Fare Inputs (only for active tiers on the vehicle) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {activeTierList.map((tier) => {
            const meta = SEAT_TIER_META[tier];
            const val =
              tierFares && tierFares[tier] !== undefined ? String(tierFares[tier]) : '';
            const seatCountForTier = cells.filter(
              (c) => c.cell_type === 'seat' && normalizeSeatTier(c.tier) === tier
            ).length;
            return (
              <div
                key={tier}
                className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 space-y-1"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[var(--ps-text)]">
                    <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
                    {meta.label}
                  </span>
                  <span className="text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                    {seatCountForTier}
                  </span>
                </div>
                <div className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ps-text-muted)]">
                    ₹
                  </span>
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    data-testid={`tier-fare-input-${tier}`}
                    value={val}
                    placeholder={String(Math.max(0, Math.round(baseFareInr || 0)))}
                    onChange={(e) => handleTierFareInput(tier, e.target.value)}
                    className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-6 pr-2 font-mono text-xs font-bold text-[var(--ps-text)] tabular-nums"
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* Single-seat override popover */}
        {selectedCell && selectedCell.cell_type === 'seat' && selResolved && onSeatPriceOverridesChange && (
          <div
            data-testid="seat-override-editor"
            className="rounded-xl border border-[var(--ps-accent)]/50 bg-[var(--ps-surface)] p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-black text-[var(--ps-text)]">
                  Seat {selLabel}
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${SEAT_TIER_META[selResolved.tier].badgeClass}`}
                >
                  {SEAT_TIER_META[selResolved.tier].label}
                </span>
                {hasSeatOverride && (
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                    Override
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedCoord(null)}
                aria-label="Close seat fare editor"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[140px]">
                <label className="mb-1 block text-[10px] font-bold text-[var(--ps-text-muted)]">
                  Single-Seat Override Fare (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  data-testid="seat-override-price-input"
                  value={hasSeatOverride ? String(seatPriceOverrides?.[selLabel] ?? '') : ''}
                  placeholder={`Tier default ₹${
                    assignmentTierFares?.[selResolved.tier] ??
                    tierFares?.[selResolved.tier] ??
                    Math.max(0, Math.round(baseFareInr || 0))
                  }`}
                  onChange={(e) => handleSeatOverrideInput(selLabel, e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs font-bold text-[var(--ps-text)] tabular-nums"
                />
              </div>
              {hasSeatOverride && (
                <button
                  type="button"
                  data-testid="seat-override-reset-btn"
                  onClick={() => handleResetSeatOverride(selLabel)}
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                >
                  Reset to Tier Fare
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedCoord(null)}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                Done
              </button>
            </div>
          </div>
        )}

        {/* Read-only vehicle grid */}
        {cells.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 text-center text-xs text-[var(--ps-text-muted)]">
            No seat layout configured on this vehicle yet. Configure its cabin map in{' '}
            <strong className="text-[var(--ps-text)]">Edit Vehicle → Step 3</strong>.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
            <div
              className="grid gap-1.5 min-w-fit"
              style={{
                gridTemplateColumns: `repeat(${safeCols}, minmax(60px, 1fr))`,
              }}
            >
              {Array.from({ length: safeRows }).map((_, r) =>
                Array.from({ length: safeCols }).map((__, c) => {
                  const cell = cellMap.get(`${r}:${c}`);
                  if (!cell || cell.cell_type === 'pathway') {
                    return (
                      <div
                        key={`${r}-${c}`}
                        className="min-h-[54px] rounded-xl border border-dashed border-[var(--ps-border)]/60 bg-[var(--ps-bg)]/30 flex items-center justify-center text-[9px] text-[var(--ps-text-muted)]/60"
                      >
                        Aisle
                      </div>
                    );
                  }
                  if (cell.cell_type === 'driver') {
                    return (
                      <div
                        key={`${r}-${c}`}
                        className="min-h-[54px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]"
                      >
                        <LifeBuoy className="h-3.5 w-3.5" />
                        <span>Driver</span>
                      </div>
                    );
                  }
                  const res = resolvedPriceMap.get(`${r}:${c}`) || {
                    priceInr: Math.max(0, Math.round(baseFareInr || 0)),
                    tier: normalizeSeatTier(cell.tier),
                    source: 'base',
                  };
                  const meta = SEAT_TIER_META[res.tier];
                  const isSelected = selectedCoord?.row === r && selectedCoord?.col === c;
                  const isOv = res.source === 'seat_override';
                  return (
                    <button
                      key={`${r}-${c}`}
                      type="button"
                      data-testid={`pricing-seat-${cell.seat_label}`}
                      onClick={() => openEditorFor(r, c)}
                      className={`relative min-h-[54px] rounded-xl border px-1.5 py-1 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-all ${
                        isSelected
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] ring-2 ring-[var(--ps-accent)]/30'
                          : isOv
                            ? 'border-amber-500/70 bg-amber-500/12 text-[var(--ps-text)]'
                            : meta.cellClass
                      }`}
                    >
                      <span className="font-mono text-[11px] font-black leading-none truncate max-w-full">
                        {cell.seat_label}
                      </span>
                      <span
                        className={`font-mono text-[10px] font-bold leading-none tabular-nums ${
                          isSelected ? 'text-[var(--ps-accent-fg)]/90' : 'text-[var(--ps-text-muted)]'
                        }`}
                      >
                        ₹{res.priceInr}
                      </span>
                      <span
                        className={`text-[8px] font-bold uppercase tracking-wide leading-none ${
                          isSelected ? 'text-[var(--ps-accent-fg)]/80' : 'text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {isOv ? 'Custom' : meta.shortLabel}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="seat-matrix-builder"
      data-builder-mode={mode}
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 sm:p-3.5 space-y-3"
    >
      {/* Header + Live Summary Pill */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
            <Grid2X2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>
              {isStudyDesk
                ? 'Desk Pricing & Floor Layout Mode'
                : isVehicleLayout
                  ? 'Cabin Seat Layout & Tiers'
                  : '3-State 2D Seat Matrix'}
            </span>
          </span>
          {effectiveMode === 'per_seat' && (
            <span
              data-testid="seat-matrix-summary"
              className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--ps-text)] tabular-nums"
            >
              {summaryPillLabel}
              {effectiveShowPrice && summary.activeSeats > 0
                ? summary.minPrice === summary.maxPrice
                  ? ` · ₹${summary.minPrice.toLocaleString('en-IN')}`
                  : ` · ₹${summary.minPrice.toLocaleString('en-IN')}–₹${summary.maxPrice.toLocaleString('en-IN')}`
                : ''}
            </span>
          )}
        </div>

        {!hideModeSwitcher && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="seat-mode-per-seat"
              onClick={() => {
                if (!canUseSeatBuilder) {
                  setShowUpgradeNotice(true);
                  return;
                }
                setShowUpgradeNotice(false);
                onPricingModeChange('per_seat');
                if (cells.length === 0) {
                  const built = generatePresetSeatMatrix('2x2_32', baseFareInr);
                  emitMatrix(built.rows, built.cols, built.cells, '2x2_32');
                }
              }}
              className={`min-h-[44px] rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                effectiveMode === 'per_seat'
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
                  <Armchair className="h-3.5 w-3.5" />
                  <span>Per-Seat 2D Matrix</span>
                </span>
                {!canUseSeatBuilder && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                    <Lock className="h-2.5 w-2.5" />
                    Pro
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[10px] text-[var(--ps-text-muted)]">
                Custom seat labels, aisles, max-1 driver &amp; per-seat prices
              </p>
            </button>

            <button
              type="button"
              data-testid="seat-mode-per-person"
              onClick={() => {
                setShowUpgradeNotice(false);
                onPricingModeChange('per_person');
              }}
              className={`min-h-[44px] rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                effectiveMode === 'per_person'
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
                  <Users className="h-3.5 w-3.5" />
                  <span>Per-Person (Open Seating)</span>
                </span>
                <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  All Plans
                </span>
              </div>
              <p className="mt-0.5 text-[10px] text-[var(--ps-text-muted)]">
                Simple passenger counter at flat ₹{Math.max(0, Math.round(baseFareInr || 0))}/person
              </p>
            </button>
          </div>
        )}

        {showUpgradeNotice && !canUseSeatBuilder && (
          <div
            data-testid="seat-builder-upgrade-cta"
            className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-[var(--ps-text)]">
                <strong>Per-Seat 2D Matrix Builder</strong> is unlocked on Transport / Pro plans. You can still publish routes right now using{' '}
                <strong>Per-Person (Open Seating)</strong>.
              </p>
            </div>
            <a
              href="/pricing"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-3 text-[11px] font-extrabold text-[var(--ps-accent-fg)] shrink-0"
            >
              Upgrade on /pricing
            </a>
          </div>
        )}
      </div>

      {/* Mode Body */}
      {effectiveMode === 'per_person' ? (
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 text-[11px] text-[var(--ps-text-muted)] space-y-1">
          <p className="font-bold text-[var(--ps-text)]">
            Open-Seating Per-Person Checkout Enabled
          </p>
          <p>
            Customers will see a clean passenger counter (1–6 passengers) at{' '}
            <strong className="font-mono text-[var(--ps-text)]">
              ₹{Math.max(0, Math.round(baseFareInr || 0)).toLocaleString('en-IN')} / person
            </strong>{' '}
            up to your route&apos;s Total Seats capacity — no cabin seat map required.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Quick Presets */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-bold text-[var(--ps-text-muted)]">
              Quick Layout Presets
            </span>
            <div className="flex flex-wrap gap-1.5">
              {isStudyDesk
                ? STUDY_DESK_PRESETS.map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      data-testid={`desk-preset-${preset.key}`}
                      onClick={() => handleApplyStudyPreset(preset)}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <span>{preset.shortLabel}</span>
                    </button>
                  ))
                : SEAT_PRESET_OPTIONS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`seat-preset-${preset.id}`}
                      onClick={() => handleApplyVehiclePreset(preset.id)}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <span>{preset.label}</span>
                    </button>
                  ))}
            </div>
          </div>

          {/* Rows x Cols Steppers + Renumber 1..N + Optional Apply Base Fare */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">
                  Rows
                </span>
                <button
                  type="button"
                  aria-label="Decrease rows"
                  data-testid="seat-rows-minus"
                  disabled={safeRows <= 1}
                  onClick={() => handleResize(safeRows - 1, safeCols)}
                  className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span
                  data-testid="seat-rows-count"
                  className="w-7 text-center font-mono text-xs font-extrabold text-[var(--ps-text)] tabular-nums"
                >
                  {safeRows}
                </span>
                <button
                  type="button"
                  aria-label="Increase rows"
                  data-testid="seat-rows-plus"
                  disabled={safeRows >= maxRows}
                  onClick={() => handleResize(safeRows + 1, safeCols)}
                  className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">
                  Cols
                </span>
                <button
                  type="button"
                  aria-label="Decrease columns"
                  data-testid="seat-cols-minus"
                  disabled={safeCols <= 1}
                  onClick={() => handleResize(safeRows, safeCols - 1)}
                  className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span
                  data-testid="seat-cols-count"
                  className="w-7 text-center font-mono text-xs font-extrabold text-[var(--ps-text)] tabular-nums"
                >
                  {safeCols}
                </span>
                <button
                  type="button"
                  aria-label="Increase columns"
                  data-testid="seat-cols-plus"
                  disabled={safeCols >= maxCols}
                  onClick={() => handleResize(safeRows, safeCols + 1)}
                  className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="seat-renumber-btn"
                onClick={handleRenumberSequential}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
              >
                <Hash className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Renumber 1..N</span>
              </button>
              {showPerSeatPrice && (
                <button
                  type="button"
                  data-testid="seat-apply-base-fare-btn"
                  onClick={handleApplyBaseFareToAll}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-3 text-xs font-extrabold text-[var(--ps-text)] hover:bg-[var(--ps-accent)]/20 cursor-pointer"
                >
                  <IndianRupee className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Apply ₹{Math.max(0, Math.round(baseFareInr || 0))}</span>
                </button>
              )}
            </div>
          </div>

          {/* Duplicate/External Error Alert */}
          {(duplicateLabels.length > 0 || externalError) && (
            <div
              data-testid="seat-matrix-error-banner"
              className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                {externalError ||
                  `Duplicate seat name(s): ${duplicateLabels.join(', ')}. Every marked seat must have a unique name.`}
              </span>
            </div>
          )}

          {/* Inline 3-State Cell Editor */}
          {selectedCell && (
            <div
              data-testid="seat-cell-editor"
              className="rounded-xl border border-[var(--ps-accent)]/50 bg-[var(--ps-surface)] p-3 space-y-2.5 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-[var(--ps-text)]">
                  Editing Row {selectedCell.row + 1}, Col {selectedCell.col + 1}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (!labelError) setSelectedCoord(null);
                  }}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] cursor-pointer"
                  aria-label="Close cell editor"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  isStudyDesk
                    ? ([
                        { id: 'seat', label: 'Desk' },
                        { id: 'driver', label: 'Entry' },
                        { id: 'pathway', label: 'Unmarked' },
                      ] as const)
                    : ([
                        { id: 'seat', label: 'Passenger Seat' },
                        { id: 'driver', label: 'Driver' },
                        { id: 'pathway', label: 'Unmarked' },
                      ] as const)
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`seat-state-btn-${opt.id}`}
                    onClick={() =>
                      applyCellState(selectedCell.row, selectedCell.col, opt.id)
                    }
                    className={`min-h-[42px] rounded-lg border px-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                      selectedCell.cell_type === opt.id
                        ? opt.id === 'driver'
                          ? 'border-amber-500 bg-amber-500 text-slate-950'
                          : 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {selectedCell.cell_type === 'seat' && (
                <div className="space-y-2.5">
                  <div className={`grid gap-2.5 ${effectiveShowPrice ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    <div>
                      <label className="mb-1 block text-[10px] font-bold text-[var(--ps-text-muted)]">
                        {isStudyDesk
                          ? 'Desk Name (unique)'
                          : 'Seat Name (e.g. 1A, Front-1, VIP-1)'}
                      </label>
                      <input
                        type="text"
                        maxLength={14}
                        data-testid="seat-label-input"
                        value={draftLabel}
                        onChange={(e) => handleLabelDraftChange(e.target.value)}
                        className={`min-h-[44px] w-full rounded-lg border bg-[var(--ps-bg)] px-2.5 font-mono text-xs font-bold text-[var(--ps-text)] ${
                          labelError
                            ? 'border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/30'
                            : 'border-[var(--ps-border)]'
                        }`}
                      />
                      {labelError && (
                        <p
                          data-testid="seat-label-duplicate-error"
                          className="mt-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1"
                        >
                          <AlertCircle className="h-3 w-3 shrink-0" />
                          <span>{labelError}</span>
                        </p>
                      )}
                    </div>
                    {effectiveShowPrice && (
                      <div>
                        <label className="mb-1 block text-[10px] font-bold text-[var(--ps-text-muted)]">
                          Seat Price (₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={selectedCell.price_inr}
                          onChange={(e) => handlePriceChange(Number(e.target.value || 0))}
                          className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs font-bold text-[var(--ps-text)]"
                        />
                      </div>
                    )}
                  </div>

                  {!isStudyDesk && (
                    <div className="space-y-1">
                      <label className="block text-[10px] font-bold text-[var(--ps-text-muted)]">
                        Seat Tier (prices are set per route)
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {SEAT_TIER_ORDER.map((t) => {
                          const meta = SEAT_TIER_META[t];
                          const activeTier = normalizeSeatTier(selectedCell.tier) === t;
                          return (
                            <button
                              key={t}
                              type="button"
                              data-testid={`seat-tier-btn-${t}`}
                              onClick={() => handleTierChange(t)}
                              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer transition-colors ${
                                activeTier
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                  : meta.badgeClass
                              }`}
                            >
                              <span className={`h-2 w-2 rounded-full ${activeTier ? 'bg-[var(--ps-accent-fg)]' : meta.dotClass}`} />
                              <span>{meta.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={Boolean(labelError)}
                  onClick={() => setSelectedCoord(null)}
                  data-testid="seat-cell-editor-done"
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer disabled:opacity-45"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Done</span>
                </button>
              </div>
            </div>
          )}

          {/* Tier Legend Strip (vehicle modes) */}
          {!isStudyDesk && (
            <div className="flex flex-wrap items-center gap-1.5">
              {SEAT_TIER_ORDER.filter((t) =>
                cells.some((c) => c.cell_type === 'seat' && normalizeSeatTier(c.tier) === t)
              ).map((t) => {
                const meta = SEAT_TIER_META[t];
                const cnt = cells.filter(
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
          )}

          {/* Interactive 2D Grid */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--ps-text-muted)]">
              <span>Tap any cell to set Seat, Tier, Driver (max 1), or Unmarked</span>
              <span className="font-mono font-bold">
                Front ↑ ({safeRows}×{safeCols})
              </span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
              <div
                className="grid gap-1.5 min-w-fit"
                style={{
                  gridTemplateColumns: `repeat(${safeCols}, minmax(56px, 1fr))`,
                }}
              >
                {Array.from({ length: safeRows }).map((_, r) =>
                  Array.from({ length: safeCols }).map((__, c) => {
                    const cell = cellMap.get(`${r}:${c}`) ?? {
                      row: r,
                      col: c,
                      cell_type: 'pathway' as SeatMatrixCellType,
                      seat_label: '',
                      price_inr: 0,
                      tier: null,
                    };
                    const isSelected =
                      selectedCoord?.row === r && selectedCoord?.col === c;
                    const isDupe =
                      cell.cell_type === 'seat' &&
                      duplicateLowerSet.has(cell.seat_label.trim().toLowerCase());
                    const isCustomPrice =
                      effectiveShowPrice &&
                      cell.cell_type === 'seat' &&
                      cell.price_inr !== Math.max(0, Math.round(baseFareInr || 0));
                    const tier = normalizeSeatTier(cell.tier);
                    const tierMeta = SEAT_TIER_META[tier];

                    if (cell.cell_type === 'pathway') {
                      return (
                        <button
                          key={`${r}-${c}`}
                          type="button"
                          data-testid={`matrix-cell-${r}-${c}`}
                          data-cell-type="pathway"
                          onClick={() => openEditorFor(r, c)}
                          className={`min-h-[52px] rounded-xl border border-dashed text-[10px] font-semibold flex items-center justify-center cursor-pointer transition-colors ${
                            isSelected
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                              : 'border-[var(--ps-border)]/70 bg-[var(--ps-bg)]/40 text-[var(--ps-text-muted)]/70 hover:border-[var(--ps-accent)]/50'
                          }`}
                        >
                          {isStudyDesk ? 'Gap' : 'Aisle'}
                        </button>
                      );
                    }

                    if (cell.cell_type === 'driver') {
                      return (
                        <button
                          key={`${r}-${c}`}
                          type="button"
                          data-testid={`matrix-cell-${r}-${c}`}
                          data-cell-type="driver"
                          onClick={() => openEditorFor(r, c)}
                          className={`min-h-[52px] rounded-xl border text-[10px] font-extrabold flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                            isSelected
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/20 text-[var(--ps-text)] ring-2 ring-[var(--ps-accent)]/40'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                          }`}
                        >
                          <LifeBuoy className="h-3.5 w-3.5" />
                          <span>{isStudyDesk ? 'Entry' : 'Driver'}</span>
                        </button>
                      );
                    }

                    return (
                      <button
                        key={`${r}-${c}`}
                        type="button"
                        data-testid={`matrix-cell-${r}-${c}`}
                        data-cell-type="seat"
                        data-seat-tier={isStudyDesk ? undefined : tier}
                        onClick={() => openEditorFor(r, c)}
                        className={`min-h-[52px] rounded-xl border px-1.5 py-1 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-all ${
                          isDupe
                            ? 'border-rose-500 bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-1 ring-rose-500/40'
                            : isSelected
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] ring-2 ring-[var(--ps-accent)]/35'
                              : isCustomPrice
                                ? 'border-amber-500/50 bg-amber-500/10 text-[var(--ps-text)]'
                                : isStudyDesk
                                  ? 'border-emerald-500/35 bg-emerald-500/10 text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                                  : tierMeta.cellClass
                        }`}
                      >
                        <span className="font-mono text-[11px] font-black leading-none truncate max-w-full">
                          {cell.seat_label || '—'}
                        </span>
                        {effectiveShowPrice ? (
                          <span
                            className={`font-mono text-[10px] font-bold leading-none tabular-nums ${
                              isSelected
                                ? 'text-[var(--ps-accent-fg)]/90'
                                : 'text-[var(--ps-text-muted)]'
                            }`}
                          >
                            ₹{cell.price_inr}
                          </span>
                        ) : !isStudyDesk ? (
                          <span
                            className={`text-[9px] font-bold leading-none ${
                              isSelected
                                ? 'text-[var(--ps-accent-fg)]/85'
                                : 'text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {tierMeta.shortLabel}
                          </span>
                        ) : null}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
