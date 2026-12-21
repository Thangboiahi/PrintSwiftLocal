'use client';

import React, { useMemo, useState } from 'react';
import {
  Armchair,
  Check,
  Grid2X2,
  IndianRupee,
  Lock,
  Minus,
  Plus,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  SEAT_MATRIX_PRESETS,
  defaultSeatLabelForCoord,
  generatePresetSeatMatrix,
  resizeSeatMatrix,
  summarizeSeatMatrix,
  type BusSeatLayout,
  type SeatMatrixCell,
  type SeatMatrixCellType,
  type SeatMatrixPresetKey,
  type SeatPricingMode,
} from '@/lib/bookings/bus-types';

export interface SeatMatrixBuilderProps {
  mode?: 'vehicle' | 'study_desk';
  pricingMode: SeatPricingMode;
  onPricingModeChange: (mode: SeatPricingMode) => void;
  rows: number;
  cols: number;
  cells: SeatMatrixCell[];
  baseFareInr: number;
  canUseSeatBuilder: boolean;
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

export function SeatMatrixBuilder({
  mode = 'vehicle',
  pricingMode,
  onPricingModeChange,
  rows,
  cols,
  cells,
  baseFareInr,
  canUseSeatBuilder,
  onMatrixChange,
}: SeatMatrixBuilderProps) {
  const isStudyDesk = mode === 'study_desk';
  const [selectedCoord, setSelectedCoord] = useState<{
    row: number;
    col: number;
  } | null>(null);
  const [showUpgradeNotice, setShowUpgradeNotice] = useState(false);

  const effectiveMode: SeatPricingMode = canUseSeatBuilder
    ? pricingMode
    : 'per_person';

  const safeRows = Math.max(1, Math.min(20, rows || 8));
  const safeCols = Math.max(1, Math.min(8, cols || 5));

  const cellMap = useMemo(() => {
    const map = new Map<string, SeatMatrixCell>();
    for (const c of cells) {
      map.set(`${c.row}:${c.col}`, c);
    }
    return map;
  }, [cells]);

  const summary = useMemo(
    () => summarizeSeatMatrix(cells, baseFareInr),
    [cells, baseFareInr]
  );

  const selectedCell = useMemo(() => {
    if (!selectedCoord) return null;
    return (
      cellMap.get(`${selectedCoord.row}:${selectedCoord.col}`) ?? {
        row: selectedCoord.row,
        col: selectedCoord.col,
        cell_type: 'seat' as SeatMatrixCellType,
        seat_label: defaultSeatLabelForCoord(
          selectedCoord.row,
          selectedCoord.col
        ),
        price_inr: Math.max(0, Math.round(baseFareInr || 0)),
      }
    );
  }, [cellMap, selectedCoord, baseFareInr]);

  const emitMatrix = (
    nextRows: number,
    nextCols: number,
    nextCells: SeatMatrixCell[],
    presetLayout?: BusSeatLayout
  ) => {
    const activeSeatCount = nextCells.filter(
      (c) => c.cell_type === 'seat'
    ).length;
    onMatrixChange({
      rows: nextRows,
      cols: nextCols,
      cells: nextCells,
      activeSeatCount: Math.max(1, activeSeatCount),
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
    emitMatrix(preset.rows, preset.cols, nextCells);
  };

  const handleApplyPreset = (presetKey: SeatMatrixPresetKey) => {
    const built = generatePresetSeatMatrix(presetKey, baseFareInr);
    setSelectedCoord(null);
    emitMatrix(built.rows, built.cols, built.cells, presetKey);
  };

  const handleResize = (nextRows: number, nextCols: number) => {
    const clampedR = Math.max(1, Math.min(20, nextRows));
    const clampedC = Math.max(1, Math.min(8, nextCols));
    const resized = resizeSeatMatrix(cells, clampedR, clampedC, baseFareInr);
    if (
      selectedCoord &&
      (selectedCoord.row >= clampedR || selectedCoord.col >= clampedC)
    ) {
      setSelectedCoord(null);
    }
    emitMatrix(clampedR, clampedC, resized);
  };

  const handleUpdateSelectedCell = (patch: Partial<SeatMatrixCell>) => {
    if (!selectedCoord) return;
    const key = `${selectedCoord.row}:${selectedCoord.col}`;
    const existing =
      cellMap.get(key) ??
      ({
        row: selectedCoord.row,
        col: selectedCoord.col,
        cell_type: 'seat',
        seat_label: defaultSeatLabelForCoord(
          selectedCoord.row,
          selectedCoord.col
        ),
        price_inr: Math.max(0, Math.round(baseFareInr || 0)),
      } satisfies SeatMatrixCell);

    const nextCell: SeatMatrixCell = { ...existing, ...patch };
    if (nextCell.cell_type === 'seat' && !nextCell.seat_label.trim()) {
      nextCell.seat_label = defaultSeatLabelForCoord(
        nextCell.row,
        nextCell.col
      );
    }
    if (nextCell.cell_type === 'driver' && !nextCell.seat_label.trim()) {
      nextCell.seat_label = 'Driver';
    }
    if (nextCell.cell_type === 'pathway') {
      nextCell.seat_label = '';
      nextCell.price_inr = 0;
    }

    const nextCells = cells.some(
      (c) => c.row === selectedCoord.row && c.col === selectedCoord.col
    )
      ? cells.map((c) =>
          c.row === selectedCoord.row && c.col === selectedCoord.col
            ? nextCell
            : c
        )
      : [...cells, nextCell];

    emitMatrix(safeRows, safeCols, nextCells);
  };

  const handleApplyBaseFareToAll = () => {
    const fare = Math.max(0, Math.round(Number(baseFareInr) || 0));
    const nextCells = cells.map((c) =>
      c.cell_type === 'seat' ? { ...c, price_inr: fare } : c
    );
    emitMatrix(safeRows, safeCols, nextCells);
  };

  return (
    <div
      data-testid="seat-matrix-builder"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3.5"
    >
      {/* Mode Switcher Header */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
            <Grid2X2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>{isStudyDesk ? 'Desk Pricing & Floor Layout Mode' : 'Seat Pricing & Cabin Layout Mode'}</span>
          </span>
          {effectiveMode === 'per_seat' && (
            <span
              data-testid="seat-matrix-summary"
              className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800 dark:text-emerald-300 tabular-nums"
            >
              {summary.activeSeats} Active {isStudyDesk ? 'Desks' : 'Seats'} ·{' '}
              {summary.minPrice === summary.maxPrice
                ? `₹${summary.minPrice.toLocaleString('en-IN')}`
                : `₹${summary.minPrice.toLocaleString('en-IN')} – ₹${summary.maxPrice.toLocaleString('en-IN')}`}
            </span>
          )}
        </div>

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
              Custom seat labels, aisles, driver slot &amp; per-seat prices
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
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <span>{preset.shortLabel}</span>
                    </button>
                  ))
                : SEAT_MATRIX_PRESETS.map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      data-testid={`seat-preset-${preset.key}`}
                      onClick={() => handleApplyPreset(preset.key)}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <span>{preset.shortLabel}</span>
                    </button>
                  ))}
            </div>
          </div>

          {/* Rows x Cols Steppers + Apply Base Fare */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">
                  Rows
                </span>
                <button
                  type="button"
                  aria-label="Decrease rows"
                  disabled={safeRows <= 1}
                  onClick={() => handleResize(safeRows - 1, safeCols)}
                  className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-7 text-center font-mono text-xs font-extrabold text-[var(--ps-text)]">
                  {safeRows}
                </span>
                <button
                  type="button"
                  aria-label="Increase rows"
                  disabled={safeRows >= 20}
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
                  disabled={safeCols <= 1}
                  onClick={() => handleResize(safeRows, safeCols - 1)}
                  className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-7 text-center font-mono text-xs font-extrabold text-[var(--ps-text)]">
                  {safeCols}
                </span>
                <button
                  type="button"
                  aria-label="Increase columns"
                  disabled={safeCols >= 8}
                  onClick={() => handleResize(safeRows, safeCols + 1)}
                  className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <button
              type="button"
              data-testid="seat-apply-base-fare-btn"
              onClick={handleApplyBaseFareToAll}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-3.5 text-xs font-extrabold text-[var(--ps-text)] hover:bg-[var(--ps-accent)]/20 cursor-pointer"
            >
              <IndianRupee className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>
                Apply ₹{Math.max(0, Math.round(baseFareInr || 0))} to All Seats
              </span>
            </button>
          </div>

          {/* Inline Cell Editor */}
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
                  onClick={() => setSelectedCoord(null)}
                  className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] cursor-pointer"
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
                        { id: 'pathway', label: 'Walkway' },
                        { id: 'driver', label: 'Entry / Desk' },
                      ] as const)
                    : ([
                        { id: 'seat', label: 'Seat' },
                        { id: 'pathway', label: 'Vacant / Aisle' },
                        { id: 'driver', label: 'Driver' },
                      ] as const)
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      handleUpdateSelectedCell({
                        cell_type: opt.id,
                        seat_label:
                          opt.id === 'seat'
                            ? selectedCell.seat_label &&
                              selectedCell.seat_label !== 'Driver'
                              ? selectedCell.seat_label
                              : defaultSeatLabelForCoord(
                                  selectedCell.row,
                                  selectedCell.col
                                )
                            : opt.id === 'driver'
                              ? 'Driver'
                              : '',
                        price_inr:
                          opt.id === 'seat'
                            ? selectedCell.price_inr > 0
                              ? selectedCell.price_inr
                              : Math.max(0, Math.round(baseFareInr || 0))
                            : 0,
                      })
                    }
                    className={`min-h-[38px] rounded-lg border text-[11px] font-bold cursor-pointer ${
                      selectedCell.cell_type === opt.id
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {selectedCell.cell_type === 'seat' && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[10px] font-bold text-[var(--ps-text-muted)]">
                      {isStudyDesk ? 'Desk Label (e.g. F1-W1, F2-AC1)' : 'Seat Label (e.g. 1A, Front-1, VIP-1)'}
                    </label>
                    <input
                      type="text"
                      maxLength={14}
                      value={selectedCell.seat_label}
                      onChange={(e) =>
                        handleUpdateSelectedCell({ seat_label: e.target.value })
                      }
                      className="min-h-[40px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs font-bold text-[var(--ps-text)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-bold text-[var(--ps-text-muted)]">
                      Seat Price (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={selectedCell.price_inr}
                      onChange={(e) =>
                        handleUpdateSelectedCell({
                          price_inr: Math.max(0, Number(e.target.value || 0)),
                        })
                      }
                      className="min-h-[40px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs font-bold text-[var(--ps-text)]"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedCoord(null)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-[11px] font-bold text-white cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Done</span>
                </button>
              </div>
            </div>
          )}

          {/* Interactive 2D Card Grid */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] text-[var(--ps-text-muted)]">
              <span>Tap any cell to edit Seat / Pathway / Driver &amp; Price</span>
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
                      cell_type: 'seat' as SeatMatrixCellType,
                      seat_label: defaultSeatLabelForCoord(r, c),
                      price_inr: Math.max(0, Math.round(baseFareInr || 0)),
                    };
                    const isSelected =
                      selectedCoord?.row === r && selectedCoord?.col === c;
                    const isCustomPrice =
                      cell.cell_type === 'seat' &&
                      cell.price_inr !== Math.max(0, Math.round(baseFareInr || 0));

                    if (cell.cell_type === 'pathway') {
                      return (
                        <button
                          key={`${r}-${c}`}
                          type="button"
                          onClick={() => setSelectedCoord({ row: r, col: c })}
                          className={`min-h-[52px] rounded-xl border border-dashed text-[10px] font-semibold flex items-center justify-center cursor-pointer transition-colors ${
                            isSelected
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                              : 'border-[var(--ps-border)]/70 bg-[var(--ps-bg)]/40 text-[var(--ps-text-muted)]/70 hover:border-[var(--ps-accent)]/50'
                          }`}
                        >
                          Aisle
                        </button>
                      );
                    }

                    if (cell.cell_type === 'driver') {
                      return (
                        <button
                          key={`${r}-${c}`}
                          type="button"
                          onClick={() => setSelectedCoord({ row: r, col: c })}
                          className={`min-h-[52px] rounded-xl border text-[10px] font-extrabold flex flex-col items-center justify-center cursor-pointer transition-colors ${
                            isSelected
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-text)]'
                              : 'border-slate-400/40 bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          <span>Driver</span>
                        </button>
                      );
                    }

                    return (
                      <button
                        key={`${r}-${c}`}
                        type="button"
                        data-testid={`matrix-cell-${r}-${c}`}
                        onClick={() => setSelectedCoord({ row: r, col: c })}
                        className={`min-h-[52px] rounded-xl border px-1.5 py-1 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-all ${
                          isSelected
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] ring-2 ring-[var(--ps-accent)]/35'
                            : isCustomPrice
                              ? 'border-amber-500/50 bg-amber-500/10 text-[var(--ps-text)]'
                              : 'border-emerald-500/35 bg-emerald-500/10 text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                        }`}
                      >
                        <span className="font-mono text-[11px] font-black leading-none truncate max-w-full">
                          {cell.seat_label || defaultSeatLabelForCoord(r, c)}
                        </span>
                        <span
                          className={`font-mono text-[10px] font-bold leading-none tabular-nums ${
                            isSelected
                              ? 'text-[var(--ps-accent-fg)]/90'
                              : 'text-[var(--ps-text-muted)]'
                          }`}
                        >
                          ₹{cell.price_inr}
                        </span>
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
