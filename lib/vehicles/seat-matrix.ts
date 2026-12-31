/**
 * v40-U1 — 2D vehicle seat matrix (stored in `vehicle_listings.seat_layout_json`).
 * Pure data helpers shared by the Owner vehicle editor, the Hub verification
 * preview and public vehicle pages.
 */

import type { SeatTier } from '@/lib/vehicles/seat-pricing';

export type SeatCellKind = 'seat' | 'aisle' | 'driver' | 'empty';

export interface SeatCell {
  r: number;
  c: number;
  kind: SeatCellKind;
  label?: string;
  tier?: SeatTier | null;
}

export type SeatPresetId =
  | 'taxi_4'
  | 'bolero_7'
  | 'sumo_9'
  | 'winger_13'
  | 'bus_2x2'
  | 'custom';

export interface SeatLayout {
  preset: SeatPresetId;
  rows: number;
  cols: number;
  cells: SeatCell[];
}

export const SEAT_PRESET_OPTIONS: ReadonlyArray<{
  id: Exclude<SeatPresetId, 'custom'>;
  label: string;
  hint: string;
}> = [
  { id: 'taxi_4', label: '4-Seat Taxi', hint: '1 + 3' },
  { id: 'bolero_7', label: '7-Seat Bolero', hint: '1 + 3 + 3' },
  { id: 'sumo_9', label: '9-Seat Sumo', hint: '1 + 4 + 4' },
  { id: 'winger_13', label: '13-Seat Winger', hint: '1 + 3×4' },
  { id: 'bus_2x2', label: '2×2 Bus (40)', hint: '40 seats · aisle' },
];

export const MAX_SEAT_ROWS = 16;
export const MAX_SEAT_COLS = 8;

const grid = (
  rows: number,
  cols: number,
  kindAt: (r: number, c: number) => SeatCellKind
): SeatCell[] => {
  const cells: SeatCell[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      cells.push({ r, c, kind: kindAt(r, c) });
    }
  }
  return cells;
};

/** Assigns 1..N labels to every `seat` cell in reading order. */
export function relabelSeats(layout: SeatLayout): SeatLayout {
  let n = 0;
  const cells = [...layout.cells]
    .sort((a, b) => a.r - b.r || a.c - b.c)
    .map((cell) =>
      cell.kind === 'seat'
        ? { ...cell, label: String((n += 1)) }
        : { ...cell, label: undefined }
    );
  return { ...layout, cells };
}

export function buildSeatPreset(preset: Exclude<SeatPresetId, 'custom'>): SeatLayout {
  if (preset === 'taxi_4') {
    // Row 0: front passenger + driver; Row 1: 3-seat rear bench
    return relabelSeats({
      preset,
      rows: 2,
      cols: 3,
      cells: grid(2, 3, (r, c) =>
        r === 0 ? (c === 0 ? 'seat' : c === 2 ? 'driver' : 'empty') : 'seat'
      ),
    });
  }
  if (preset === 'bolero_7') {
    return relabelSeats({
      preset,
      rows: 3,
      cols: 3,
      cells: grid(3, 3, (r, c) =>
        r === 0 ? (c === 0 ? 'seat' : c === 2 ? 'driver' : 'empty') : 'seat'
      ),
    });
  }
  if (preset === 'sumo_9') {
    return relabelSeats({
      preset,
      rows: 3,
      cols: 4,
      cells: grid(3, 4, (r, c) =>
        r === 0 ? (c === 0 ? 'seat' : c === 3 ? 'driver' : 'empty') : 'seat'
      ),
    });
  }
  if (preset === 'winger_13') {
    // Row 0: front passenger + driver; Rows 1-4: 3 seats per row (2 | aisle | 1)
    return relabelSeats({
      preset,
      rows: 5,
      cols: 4,
      cells: grid(5, 4, (r, c) =>
        r === 0
          ? c === 0
            ? 'seat'
            : c === 3
              ? 'driver'
              : 'empty'
          : c === 2
            ? 'aisle'
            : 'seat'
      ),
    });
  }
  // 2×2 coach: driver row + 10 rows of 2 | aisle | 2 (40 seats)
  return relabelSeats({
    preset: 'bus_2x2',
    rows: 11,
    cols: 5,
    cells: grid(11, 5, (r, c) =>
      r === 0
        ? c === 4
          ? 'driver'
          : 'empty'
        : c === 2
          ? 'aisle'
          : 'seat'
    ),
  });
}

export function countSeats(layout: SeatLayout | null | undefined): number {
  if (!layout) return 0;
  return layout.cells.filter((cell) => cell.kind === 'seat').length;
}

const NEXT_KIND: Record<SeatCellKind, SeatCellKind> = {
  seat: 'aisle',
  aisle: 'empty',
  empty: 'seat',
  driver: 'driver',
};

/** Tap-to-cycle a cell (seat → aisle → empty → seat). Driver cells are fixed. */
export function cycleSeatCell(layout: SeatLayout, r: number, c: number): SeatLayout {
  return relabelSeats({
    ...layout,
    preset: 'custom',
    cells: layout.cells.map((cell) =>
      cell.r === r && cell.c === c ? { ...cell, kind: NEXT_KIND[cell.kind] } : cell
    ),
  });
}

/** Grow / shrink rows at the back of the vehicle (new rows default to seats, keeping aisle columns). */
export function resizeSeatRows(layout: SeatLayout, rows: number): SeatLayout {
  const nextRows = Math.max(1, Math.min(MAX_SEAT_ROWS, Math.round(rows)));
  const aisleCols = new Set(
    layout.cells.filter((cell) => cell.kind === 'aisle').map((cell) => cell.c)
  );
  const kept = layout.cells.filter((cell) => cell.r < nextRows);
  for (let r = layout.rows; r < nextRows; r += 1) {
    for (let c = 0; c < layout.cols; c += 1) {
      kept.push({ r, c, kind: aisleCols.has(c) ? 'aisle' : 'seat' });
    }
  }
  return relabelSeats({ ...layout, preset: 'custom', rows: nextRows, cells: kept });
}

/** Defensive parse of a DB jsonb value. Preserves custom labels when present. */
export function parseSeatLayout(value: unknown): SeatLayout | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<SeatLayout>;
  const rows = Number(v.rows);
  const cols = Number(v.cols);
  if (!Number.isInteger(rows) || !Number.isInteger(cols)) return null;
  if (rows < 1 || cols < 1 || rows > MAX_SEAT_ROWS || cols > MAX_SEAT_COLS) return null;
  if (!Array.isArray(v.cells)) return null;
  const kinds: SeatCellKind[] = ['seat', 'aisle', 'driver', 'empty'];
  const cells: SeatCell[] = [];
  let hasCustomLabels = false;
  let seenDriver = false;
  for (const raw of v.cells as unknown[]) {
    if (!raw || typeof raw !== 'object') continue;
    const cell = raw as Partial<SeatCell>;
    const r = Number(cell.r);
    const c = Number(cell.c);
    if (!Number.isInteger(r) || !Number.isInteger(c)) continue;
    if (r < 0 || c < 0 || r >= rows || c >= cols) continue;
    let kind = kinds.includes(cell.kind as SeatCellKind)
      ? (cell.kind as SeatCellKind)
      : 'empty';
    // Enforce strictly at most 1 driver cell
    if (kind === 'driver') {
      if (seenDriver) kind = 'empty';
      seenDriver = true;
    }
    const cleanLabel = typeof cell.label === 'string' && cell.label.trim() ? cell.label.trim() : undefined;
    if (kind === 'seat' && cleanLabel) hasCustomLabels = true;
    const rawTier = typeof cell.tier === 'string' ? cell.tier.trim().toLowerCase() : null;
    const validTier: SeatTier | null =
      kind === 'seat' &&
      rawTier &&
      (['standard', 'front', 'window', 'sleeper', 'vip'] as const).includes(rawTier as SeatTier)
        ? (rawTier as SeatTier)
        : kind === 'seat'
          ? r === 0
            ? 'front'
            : 'standard'
          : null;
    cells.push({ r, c, kind, label: kind === 'seat' ? cleanLabel : undefined, tier: validTier });
  }
  const preset = (
    ['taxi_4', 'bolero_7', 'sumo_9', 'winger_13', 'bus_2x2', 'custom'] as const
  ).includes(v.preset as SeatPresetId)
    ? (v.preset as SeatPresetId)
    : 'custom';
  if (hasCustomLabels) {
    return { preset, rows, cols, cells };
  }
  return relabelSeats({ preset, rows, cols, cells });
}

/** Suggest a preset from the vehicle category / seat count. */
export function suggestSeatPreset(
  category: string | null | undefined,
  totalSeats: number
): Exclude<SeatPresetId, 'custom'> {
  if (category === 'intercity_bus' || totalSeats >= 18) return 'bus_2x2';
  if (totalSeats >= 12) return 'winger_13';
  if (category === 'intercity_sumo' || totalSeats >= 9) return 'sumo_9';
  if (totalSeats > 0 && totalSeats <= 5) return 'taxi_4';
  return 'bolero_7';
}

export interface MatrixCellLike {
  row: number;
  col: number;
  cell_type: 'seat' | 'pathway' | 'driver';
  seat_label: string;
  price_inr: number;
  tier?: SeatTier | null;
}

/** Convert legacy vehicle SeatLayout into unified SeatMatrixCell[] for SeatMatrixBuilder. */
export function seatLayoutToMatrixCells(
  layout: SeatLayout | null,
  defaultFareInr = 0
): { rows: number; cols: number; cells: MatrixCellLike[] } {
  const safeLayout = layout || buildSeatPreset('bolero_7');
  const fare = Math.max(0, Math.round(Number(defaultFareInr) || 0));
  let seq = 0;
  const cells: MatrixCellLike[] = [];
  for (let r = 0; r < safeLayout.rows; r += 1) {
    for (let c = 0; c < safeLayout.cols; c += 1) {
      const found = safeLayout.cells.find((x) => x.r === r && x.c === c);
      const kind = found?.kind || 'empty';
      if (kind === 'driver') {
        cells.push({ row: r, col: c, cell_type: 'driver', seat_label: 'Driver', price_inr: 0, tier: null });
      } else if (kind === 'seat') {
        seq += 1;
        cells.push({
          row: r,
          col: c,
          cell_type: 'seat',
          seat_label: found?.label?.trim() || String(seq),
          price_inr: fare,
          tier: found?.tier || (r === 0 ? 'front' : 'standard'),
        });
      } else {
        cells.push({ row: r, col: c, cell_type: 'pathway', seat_label: '', price_inr: 0, tier: null });
      }
    }
  }
  return { rows: safeLayout.rows, cols: safeLayout.cols, cells };
}

/** Convert unified SeatMatrixCell[] back to vehicle_listings.seat_layout_json format. */
export function matrixCellsToSeatLayout(
  rows: number,
  cols: number,
  cells: MatrixCellLike[],
  preset: SeatPresetId = 'custom'
): SeatLayout {
  const mapped: SeatCell[] = cells
    .filter((c) => c.row >= 0 && c.row < rows && c.col >= 0 && c.col < cols)
    .map((c) => ({
      r: c.row,
      c: c.col,
      kind: c.cell_type === 'seat' ? 'seat' : c.cell_type === 'driver' ? 'driver' : 'aisle',
      label: c.cell_type === 'seat' ? c.seat_label.trim() : undefined,
      tier: c.cell_type === 'seat' ? (c.tier || (c.row === 0 ? 'front' : 'standard')) : null,
    }));
  return { preset, rows, cols, cells: mapped };
}
