/**
 * v40-U1 — 2D vehicle seat matrix (stored in `vehicle_listings.seat_layout_json`).
 * Pure data helpers shared by the Owner vehicle editor, the Hub verification
 * preview and public vehicle pages.
 */

export type SeatCellKind = 'seat' | 'aisle' | 'driver' | 'empty';

export interface SeatCell {
  r: number;
  c: number;
  kind: SeatCellKind;
  label?: string;
}

export type SeatPresetId = 'bus_2x2' | 'bolero_7' | 'sumo_9' | 'custom';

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
  { id: 'bus_2x2', label: '2×2 Bus', hint: '40 seats · centre aisle' },
  { id: 'bolero_7', label: '7-Seat Bolero', hint: '1 + 3 + 3' },
  { id: 'sumo_9', label: '9-Seat Sumo', hint: '1 + 4 + 4' },
];

export const MAX_SEAT_ROWS = 14;
export const MAX_SEAT_COLS = 6;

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
  if (preset === 'bolero_7') {
    // Row 0: driver + front passenger; rows 1-2: 3-seat benches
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
  // 2×2 coach: driver row + 10 rows of 2 | aisle | 2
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

/** Defensive parse of a DB jsonb value. Returns null for anything malformed. */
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
  for (const raw of v.cells as unknown[]) {
    if (!raw || typeof raw !== 'object') continue;
    const cell = raw as Partial<SeatCell>;
    const r = Number(cell.r);
    const c = Number(cell.c);
    if (!Number.isInteger(r) || !Number.isInteger(c)) continue;
    if (r < 0 || c < 0 || r >= rows || c >= cols) continue;
    const kind = kinds.includes(cell.kind as SeatCellKind)
      ? (cell.kind as SeatCellKind)
      : 'empty';
    cells.push({ r, c, kind });
  }
  const preset = (['bus_2x2', 'bolero_7', 'sumo_9', 'custom'] as const).includes(
    v.preset as SeatPresetId
  )
    ? (v.preset as SeatPresetId)
    : 'custom';
  return relabelSeats({ preset, rows, cols, cells });
}

/** Suggest a preset from the vehicle category / seat count. */
export function suggestSeatPreset(
  category: string | null | undefined,
  totalSeats: number
): Exclude<SeatPresetId, 'custom'> {
  if (category === 'intercity_bus' || totalSeats >= 15) return 'bus_2x2';
  if (category === 'intercity_sumo' || totalSeats >= 9) return 'sumo_9';
  return 'bolero_7';
}
