'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Crosshair, Loader2 } from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { CustomSelect, type CustomSelectOption } from '@/components/ui/CustomSelect';
import { toast } from '@/components/ui/ToastProvider';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

export interface SuggestLocalityModalProps {
  open: boolean;
  onClose: () => void;
  defaultHubId?: string | null;
  initialName?: string;
  onSubmitted?: (suggestion: {
    id: string;
    suggested_name: string;
    hub_id: string | null;
  }) => void;
}

function slugifyLocalityHint(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * v30b — Public / Owner Suggest Locality Modal
 *
 * Uses `<FormModal />` (ref-counted `useModalLock`, dirty-close guard, Escape/back support)
 * and `<CustomSelect />` (ZERO native selects). Writes directly to `public.locality_suggestions`
 * with `.select()` verification and auto-dismissing floating toast.
 */
export function SuggestLocalityModal({
  open,
  onClose,
  defaultHubId,
  initialName = '',
  onSubmitted,
}: SuggestLocalityModalProps) {
  const { user } = useAuth();
  const { hubs, activeHub } = useAppConfig();

  const resolvedDefaultHubId = defaultHubId || activeHub?.id || hubs[0]?.id || '';

  const [hubId, setHubId] = useState(resolvedDefaultHubId);
  const [suggestedName, setSuggestedName] = useState(initialName);
  const [landmarkNotes, setLandmarkNotes] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  // Reset form cleanly whenever modal opens
  useEffect(() => {
    if (!open) return;
    setHubId(resolvedDefaultHubId);
    setSuggestedName(initialName);
    setLandmarkNotes('');
    setLatitude('');
    setLongitude('');
    setTouched({});
    setSubmitAttempted(false);
  }, [open, resolvedDefaultHubId, initialName]);

  const hubOptions = useMemo<CustomSelectOption[]>(() => {
    if (hubs.length > 0) {
      return hubs.map((h) => ({
        value: h.id,
        label: h.name,
        description: h.state || h.slug,
      }));
    }
    if (activeHub?.id) {
      return [
        {
          value: activeHub.id,
          label: activeHub.name,
          description: activeHub.state || activeHub.slug,
        },
      ];
    }
    return [];
  }, [hubs, activeHub]);

  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    const trimmedName = suggestedName.trim();
    if (!trimmedName || trimmedName.length < 2) {
      errs.suggestedName = 'Enter a locality, veng, or area name (min 2 characters).';
    } else if (trimmedName.length > 80) {
      errs.suggestedName = 'Locality name must be 80 characters or fewer.';
    }
    if (latitude.trim()) {
      const latNum = Number(latitude);
      if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90) {
        errs.latitude = 'Latitude must be between -90 and 90.';
      }
    }
    if (longitude.trim()) {
      const lngNum = Number(longitude);
      if (!Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
        errs.longitude = 'Longitude must be between -180 and 180.';
      }
    }
    return errs;
  }, [suggestedName, latitude, longitude]);

  const isDirty = Boolean(
    suggestedName.trim() !== initialName.trim() ||
      landmarkNotes.trim() ||
      latitude.trim() ||
      longitude.trim()
  );

  const handleUseGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      toast.error('Geolocation is not supported in this browser.');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude.toFixed(6));
        setLongitude(pos.coords.longitude.toFixed(6));
        setLocatingGps(false);
        toast.info('Coordinates captured from your device.');
      },
      () => {
        setLocatingGps(false);
        toast.error('Could not read GPS location. You can leave coordinates blank.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSubmit = async () => {
    setSubmitAttempted(true);
    if (Object.keys(errors).length > 0) {
      toast.error(Object.values(errors)[0] || 'Please check the form fields.');
      return;
    }

    if (!isSupabaseConfigured()) {
      toast.error('Database connection is unavailable right now.');
      return;
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const uid = sessionData?.session?.user?.id || user?.id;
    if (!uid) {
      toast.error('Please sign in first to suggest a new locality.');
      return;
    }

    setIsSubmitting(true);
    try {
      const cleanName = suggestedName.trim();
      const latNum = latitude.trim() ? Number(latitude) : null;
      const lngNum = longitude.trim() ? Number(longitude) : null;

      const { data, error } = await guardWrite(
        supabase
          .from('locality_suggestions')
          .insert({
            hub_id: hubId || null,
            suggested_name: cleanName,
            slug_hint: slugifyLocalityHint(cleanName) || null,
            landmark_notes: landmarkNotes.trim() || null,
            latitude: Number.isFinite(latNum) ? latNum : null,
            longitude: Number.isFinite(lngNum) ? lngNum : null,
            suggested_by: uid,
            status: 'pending',
          })
          .select('id, suggested_name, hub_id')
          .single(),
        `Locality suggestion "${cleanName}"`
      );

      if (error || !data) {
        throw new Error(error?.message || 'Could not submit locality suggestion.');
      }

      toast.success(
        `Thanks! "${cleanName}" was sent to Hub & Platform admins for quick review.`
      );
      onSubmitted?.({
        id: String(data.id),
        suggested_name: String(data.suggested_name || cleanName),
        hub_id: data.hub_id ? String(data.hub_id) : null,
      });
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to submit locality suggestion.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const showError = (field: string) =>
    Boolean((touched[field] || submitAttempted) && errors[field]);

  return (
    <FormModal
      isOpen={open}
      onClose={onClose}
      title="Suggest a Locality"
      subtitle="Can't find your veng, colony, or neighborhood? Suggest it and our admins will add it to the hub."
      isDirty={isDirty}
      isValid={Object.keys(errors).length === 0}
      validationSummary={Object.values(errors)}
      onSubmitAttempt={() => setSubmitAttempted(true)}
      isSubmitting={isSubmitting}
      submitLabel="Submit Suggestion"
      confirmSubmitTitle="Submit Locality Suggestion?"
      confirmSubmitDescription="Your suggestion will be sent to Hub and Platform admins for review."
      successToastMessage={false}
      onSubmit={handleSubmit}
      maxWidthClassName="max-w-lg"
      hints={[
        'Hub Managers and Super Admins verify suggested localities so spellings stay clean across Explore, Delivery, and Marketplace.',
        'Adding a landmark note or tapping "Use my GPS" helps admins place the neighborhood accurately on the map.',
      ]}
    >
      <div className="space-y-4">
        {submitAttempted && Object.keys(errors).length > 0 && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/35 dark:text-rose-300">
            {Object.values(errors)[0]}
          </div>
        )}

        {hubOptions.length > 0 && (
          <div>
            <CustomSelect
              label="Service Hub"
              ariaLabel="Service Hub"
              value={hubId}
              onChange={setHubId}
              options={hubOptions}
              placeholder="Select service hub..."
              testId="suggest-locality-hub-select"
            />
          </div>
        )}

        <div>
          <label
            htmlFor="suggest-locality-name"
            className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]"
          >
            Locality / Veng Name <span className="text-rose-500">*</span>
          </label>
          <input
            id="suggest-locality-name"
            type="text"
            value={suggestedName}
            maxLength={80}
            placeholder="e.g., Zomi Colony, Vengnuam South, Zion Veng"
            onChange={(e) => {
              setSuggestedName(e.target.value);
              setTouched((prev) => ({ ...prev, suggestedName: true }));
            }}
            onBlur={() =>
              setTouched((prev) => ({ ...prev, suggestedName: true }))
            }
            className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
          />
          {showError('suggestedName') && (
            <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
              {errors.suggestedName}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="suggest-locality-notes"
            className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]"
          >
            Landmark / Area Notes{' '}
            <span className="font-normal text-[var(--ps-text-muted)]">
              (optional)
            </span>
          </label>
          <textarea
            id="suggest-locality-notes"
            rows={2}
            maxLength={240}
            value={landmarkNotes}
            placeholder="e.g., Near Rayburn College gate, off Tedim Road"
            onChange={(e) => setLandmarkNotes(e.target.value)}
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
          />
        </div>

        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[var(--ps-text)]">
                Pin Coordinates{' '}
                <span className="font-normal text-[var(--ps-text-muted)]">
                  (optional)
                </span>
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Helps center map discovery on this neighborhood.
              </p>
            </div>
            <button
              type="button"
              onClick={handleUseGps}
              disabled={locatingGps}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-bg)] disabled:opacity-60 cursor-pointer"
            >
              {locatingGps ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Crosshair className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              )}
              <span>Use my GPS</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="suggest-locality-lat"
                className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]"
              >
                Latitude
              </label>
              <input
                id="suggest-locality-lat"
                type="text"
                inputMode="decimal"
                value={latitude}
                placeholder="e.g., 24.3333"
                onChange={(e) => {
                  setLatitude(e.target.value);
                  setTouched((prev) => ({ ...prev, latitude: true }));
                }}
                onBlur={() => setTouched((prev) => ({ ...prev, latitude: true }))}
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-mono text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
              {showError('latitude') && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {errors.latitude}
                </p>
              )}
            </div>
            <div>
              <label
                htmlFor="suggest-locality-lng"
                className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]"
              >
                Longitude
              </label>
              <input
                id="suggest-locality-lng"
                type="text"
                inputMode="decimal"
                value={longitude}
                placeholder="e.g., 93.6833"
                onChange={(e) => {
                  setLongitude(e.target.value);
                  setTouched((prev) => ({ ...prev, longitude: true }));
                }}
                onBlur={() =>
                  setTouched((prev) => ({ ...prev, longitude: true }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-mono text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
              {showError('longitude') && (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {errors.longitude}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </FormModal>
  );
}

export default SuggestLocalityModal;
