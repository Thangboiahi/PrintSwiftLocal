'use client';

import React, { useEffect, useState } from 'react';
import {
  Compass,
  FolderTree,
  Loader2,
  MapPin,
  Save,
  Search,
  X,
} from 'lucide-react';
import {
  normalizeOperationsConfig,
  type OperationsConfig,
} from '@/lib/config/types';
import type { MasterControlTabSharedProps } from './PaymentsGatewayTab';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';

interface TaxonomyGeofenceTabProps extends MasterControlTabSharedProps {
  initialOperations: OperationsConfig;
}

export function TaxonomyGeofenceTab({
  initialOperations,
  onSavePlatformSetting,
}: TaxonomyGeofenceTabProps) {
  const [opsForm, setOpsForm] = useState<OperationsConfig>(() =>
    normalizeOperationsConfig(initialOperations)
  );
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // Chip quick-add inputs for Operations arrays
  const [placeholderInput, setPlaceholderInput] = useState('');
  const [trendingInput, setTrendingInput] = useState('');
  const [prohibitedInput, setProhibitedInput] = useState('');

  useEffect(() => {
    queueMicrotask(() => {
      setOpsForm(normalizeOperationsConfig(initialOperations));
    });
  }, [initialOperations]);

  const handleSaveSearchAndGeofence = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingKey('ops-geo');
    const normalized = normalizeOperationsConfig(opsForm);
    setOpsForm(normalized);
    await onSavePlatformSetting(
      'operations_config',
      normalized,
      'Search placeholders, trending suggestions, prohibited items, and geofence saved.'
    );
    setSavingKey(null);
  };

  const appendChip = (
    field: 'search_placeholders' | 'trending_suggestions' | 'prohibited_items',
    raw: string,
    clearFn: (v: string) => void
  ) => {
    const val = raw.trim();
    if (!val) return;
    setOpsForm((prev) => ({
      ...prev,
      [field]: prev[field].includes(val) ? prev[field] : [...prev[field], val],
    }));
    clearFn('');
  };

  const removeChip = (
    field: 'search_placeholders' | 'trending_suggestions' | 'prohibited_items',
    idx: number
  ) => {
    setOpsForm((prev) => ({
      ...prev,
      [field]: prev[field].filter((_, i) => i !== idx),
    }));
  };

  return (
    <div className="space-y-4">
      {/* 1. Categories Consolidated Notice (v29c) */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div className="flex items-start gap-2.5">
          <FolderTree className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
          <div>
            <h3 className="text-sm font-bold text-[var(--ps-text)]">
              Categories &amp; Dynamic Fields Moved to Taxonomy &amp; Fields
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              All L1–L3 categories (<code className="font-mono">categories</code> with automatic{' '}
              <code className="font-mono">app_categories</code> sync), custom dynamic fields (
              <code className="font-mono">dynamic_field_definitions</code>), and user category
              suggestions are now managed in{' '}
              <strong>Platform Builders → Taxonomy &amp; Fields → Categories (L1–L3)</strong>.
            </p>
          </div>
        </div>
      </section>

      {/* 2. Localities Consolidated Notice (v29b) */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div className="flex items-start gap-2.5">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
          <div>
            <h3 className="text-sm font-bold text-[var(--ps-text)]">
              Localities Moved to Hubs &amp; Logistics
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              All neighborhood localities (<code className="font-mono">hub_localities</code>,{' '}
              <code className="font-mono">popular_localities</code>, and primary-hub{' '}
              <code className="font-mono">app_localities</code> sync) are now managed in{' '}
              <strong>Platform Builders → Hubs &amp; Logistics → Service Hubs &amp; Localities</strong>.
            </p>
          </div>
        </div>
      </section>

      {/* 3. Search Prompts, Prohibited Items & Geofence */}
      <form
        onSubmit={handleSaveSearchAndGeofence}
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Compass className="w-4 h-4 text-[var(--ps-accent)]" />
            <h3 className="text-sm font-bold text-[var(--ps-text)]">
              Search UX, Prohibited Items &amp; District Geofence
            </h3>
          </div>
          <button
            type="submit"
            disabled={savingKey === 'ops-geo'}
            className="h-8 px-3.5 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {savingKey === 'ops-geo' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>Save Search &amp; Geofence</span>
          </button>
        </div>

        {/* Geofence Center Map Picker + Radius */}
        <div className="space-y-3">
          <MapCoordinatePicker
            mode="point"
            label="District Geofence Map Center & Default Zoom"
            helperText="Align the crosshair on the regional service center and set the default Explore map zoom."
            coordinates={{
              lat: opsForm.geofence.center_lat,
              lng: opsForm.geofence.center_lng,
            }}
            zoom={opsForm.geofence.default_zoom}
            showZoomControl={true}
            onChangeCoordinates={(next) =>
              setOpsForm((p) => ({
                ...p,
                geofence: {
                  ...p.geofence,
                  center_lat: next.lat,
                  center_lng: next.lng,
                },
              }))
            }
            onChangeZoom={(nextZoom) =>
              setOpsForm((p) => ({
                ...p,
                geofence: {
                  ...p.geofence,
                  default_zoom: Math.min(18, Math.max(10, Math.round(nextZoom))),
                },
              }))
            }
          />
          <div className="max-w-xs">
            <label className="block text-[11px] font-semibold text-[var(--ps-text-muted)] mb-1">
              Pick N Drop Radius (km)
            </label>
            <input
              type="number"
              min={1}
              max={200}
              value={opsForm.geofence.service_radius_km}
              onChange={(e) =>
                setOpsForm((p) => ({
                  ...p,
                  geofence: {
                    ...p.geofence,
                    service_radius_km: Number(e.target.value) || 25,
                  },
                }))
              }
              className="w-full h-9 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs tabular-nums"
            />
          </div>
        </div>

        {/* Chip List Editors */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(
            [
              {
                field: 'search_placeholders' as const,
                title: 'Search Bar Placeholders',
                placeholder: 'Add rotating prompt…',
                value: placeholderInput,
                setter: setPlaceholderInput,
              },
              {
                field: 'trending_suggestions' as const,
                title: 'Trending Search Chips',
                placeholder: 'Add trending term…',
                value: trendingInput,
                setter: setTrendingInput,
              },
              {
                field: 'prohibited_items' as const,
                title: 'Prohibited Courier Items',
                placeholder: 'Add prohibited item…',
                value: prohibitedInput,
                setter: setProhibitedInput,
              },
            ] as const
          ).map((group) => (
            <div
              key={group.field}
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2"
            >
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                <Search className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                <span>{group.title}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={group.value}
                  onChange={(e) => group.setter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      appendChip(group.field, group.value, group.setter);
                    }
                  }}
                  placeholder={group.placeholder}
                  className="flex-1 h-8 px-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs"
                />
                <button
                  type="button"
                  onClick={() =>
                    appendChip(group.field, group.value, group.setter)
                  }
                  className="h-8 px-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-bold hover:border-[var(--ps-accent)]"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {opsForm[group.field].map((item, idx) => (
                  <span
                    key={`${group.field}-${idx}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--ps-surface)] border border-[var(--ps-border)] text-[11px] text-[var(--ps-text)]"
                  >
                    <span className="max-w-[180px] truncate">{item}</span>
                    <button
                      type="button"
                      onClick={() => removeChip(group.field, idx)}
                      aria-label={`Remove ${item}`}
                      className="text-[var(--ps-text-muted)] hover:text-rose-500"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </form>
    </div>
  );
}
