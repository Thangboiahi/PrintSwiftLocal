'use client';

import React from 'react';
import { Armchair, CircleDot, Minus, Plus } from 'lucide-react';
import {
  buildSeatPreset,
  countSeats,
  cycleSeatCell,
  MAX_SEAT_ROWS,
  resizeSeatRows,
  SEAT_PRESET_OPTIONS,
  type SeatLayout,
} from '@/lib/vehicles/seat-matrix';

export interface VehicleSeatMatrixProps {
  layout: SeatLayout | null;
  /** Editable mode shows presets, row stepper and tap-to-cycle cells. */
  onChange?: (next: SeatLayout) => void;
  /** Seats that are booked / blocked (labels) — rendered muted in preview mode. */
  takenLabels?: string[];
  compact?: boolean;
  testId?: string;
  /** v40-SIM1 customer pick mode: selected seat labels + toggle handler (ignored when editable). */
  selectedLabels?: string[];
  onToggleSeat?: (label: string) => void;
  maxSelectable?: number;
}

/**
 * v40-U1: interactive 2D seat matrix builder / preview for buses, Bolero & Sumo.
 * Front of the vehicle (driver row) is at the top.
 */
export function VehicleSeatMatrix({
  layout,
  onChange,
  takenLabels = [],
  compact = false,
  testId = 'vehicle-seat-matrix',
  selectedLabels = [],
  onToggleSeat,
  maxSelectable,
}: VehicleSeatMatrixProps) {
  const editable = typeof onChange === 'function';
  const taken = new Set(takenLabels);
  const selected = new Set(selectedLabels);
  const pickable = !editable && typeof onToggleSeat === 'function';
  const atLimit = typeof maxSelectable === 'number' && selected.size >= maxSelectable;
  // Pick mode needs 44px touch targets (AGENTS.md); preview/builder stay compact.
  const cellSize = pickable ? 'h-11 w-11 text-xs' : compact ? 'h-7 w-7 text-[9px]' : 'h-9 w-9 text-[10px]';

  return (
    <div data-testid={testId} className="space-y-2.5 min-w-0">
      {editable && (
        <div className="flex flex-wrap items-center gap-1.5">
          {SEAT_PRESET_OPTIONS.map((preset) => {
            const isActive = layout?.preset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChange(buildSeatPreset(preset.id))}
                data-testid={`${testId}-preset-${preset.id}`}
                aria-pressed={isActive}
                className={`min-h-[44px] rounded-xl border px-3 text-left transition-colors cursor-pointer ${
                  isActive
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <span className="block text-[11px] font-bold leading-tight">
                  {preset.label}
                </span>
                <span className="block text-[10px] leading-tight opacity-80">
                  {preset.hint}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {!layout ? (
        <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-4 text-center text-[11px] text-[var(--ps-text-muted)]">
          {editable
            ? 'Pick a preset to start your seat layout, then tap any seat to turn it into an aisle or gap.'
            : 'No seat layout shared yet.'}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2">
          <div
            className="inline-grid gap-1 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 p-2.5 max-w-full overflow-x-auto"
            style={{ gridTemplateColumns: `repeat(${layout.cols}, minmax(0, auto))` }}
            role="grid"
            aria-label={`Seat layout with ${countSeats(layout)} seats`}
          >
            {[...layout.cells]
              .sort((a, b) => a.r - b.r || a.c - b.c)
              .map((cell) => {
                const key = `${cell.r}-${cell.c}`;
                if (cell.kind === 'driver') {
                  return (
                    <span
                      key={key}
                      role="gridcell"
                      aria-label="Driver"
                      className={`${cellSize} inline-flex items-center justify-center rounded-lg bg-slate-700 text-white`}
                    >
                      <CircleDot className="h-3.5 w-3.5" />
                    </span>
                  );
                }
                const isSeat = cell.kind === 'seat';
                const isTaken = isSeat && cell.label ? taken.has(cell.label) : false;
                const visual = isSeat
                  ? isTaken
                    ? 'bg-[var(--ps-border)] text-[var(--ps-text-muted)] line-through'
                    : 'bg-[var(--ps-surface)] border border-[var(--ps-accent)]/45 text-[var(--ps-text)]'
                  : cell.kind === 'aisle'
                    ? 'bg-transparent border border-dashed border-[var(--ps-border)]/70 text-transparent'
                    : 'bg-transparent text-transparent';
                const content = isSeat ? (
                  <span className="font-bold tabular-nums">{cell.label}</span>
                ) : null;
                if (pickable && isSeat && cell.label) {
                  const label = cell.label;
                  const isSel = selected.has(label);
                  const disabled = isTaken || (!isSel && atLimit);
                  return (
                    <button
                      key={key}
                      type="button"
                      
                      data-testid={`seat-pick-${label}`}
                      aria-pressed={isSel}
                      aria-label={`Seat ${label}${isTaken ? ' (taken)' : isSel ? ' (selected)' : ''}`}
                      disabled={disabled}
                      onClick={() => onToggleSeat(label)}
                      className={`${cellSize} inline-flex items-center justify-center rounded-lg transition-colors ${
                        isSel
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border border-[var(--ps-accent)] font-extrabold'
                          : visual
                      } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:ring-2 hover:ring-[var(--ps-ring)]'}`}
                    >
                      {content}
                    </button>
                  );
                }
                if (!editable) {
                  return (
                    <span
                      key={key}
                      role="gridcell"
                      aria-label={isSeat ? `Seat ${cell.label}${isTaken ? ' (taken)' : ''}` : cell.kind}
                      className={`${cellSize} inline-flex items-center justify-center rounded-lg ${visual}`}
                    >
                      {content}
                    </span>
                  );
                }
                return (
                  <button
                    key={key}
                    type="button"
                    role="gridcell"
                    onClick={() => onChange(cycleSeatCell(layout, cell.r, cell.c))}
                    aria-label={
                      isSeat
                        ? `Seat ${cell.label} — tap to make aisle`
                        : cell.kind === 'aisle'
                          ? 'Aisle — tap to make gap'
                          : 'Gap — tap to make seat'
                    }
                    className={`${cellSize} inline-flex items-center justify-center rounded-lg cursor-pointer transition-colors hover:ring-2 hover:ring-[var(--ps-ring)] ${visual}`}
                  >
                    {content}
                  </button>
                );
              })}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 text-[10px] font-semibold text-[var(--ps-text-muted)]">
            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ps-accent)]/12 px-2 py-0.5 font-bold text-[var(--ps-accent)]">
              <Armchair className="h-3 w-3" />
              {countSeats(layout)} seats
            </span>
            <span>Front of vehicle ↑</span>
            {takenLabels.length > 0 && <span>· Struck-through seats are taken</span>}
            {pickable && (
              <span data-testid={`${testId}-selection`}>
                · {selected.size > 0 ? `Selected: ${[...selected].join(', ')}` : 'Tap seats to pick'}
              </span>
            )}
          </div>

          {editable && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Rows
              </span>
              <button
                type="button"
                aria-label="Remove last row"
                onClick={() => onChange(resizeSeatRows(layout, layout.rows - 1))}
                disabled={layout.rows <= 1}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="min-w-[2ch] text-center text-xs font-bold tabular-nums">
                {layout.rows}
              </span>
              <button
                type="button"
                aria-label="Add a row"
                onClick={() => onChange(resizeSeatRows(layout, layout.rows + 1))}
                disabled={layout.rows >= MAX_SEAT_ROWS}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default VehicleSeatMatrix;
