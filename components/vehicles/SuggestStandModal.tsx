'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, MapPin, X } from 'lucide-react';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { toast } from '@/components/ui/ToastProvider';
import { useModalLock } from '@/hooks/useModalLock';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

const DEFAULT_LAMKA_CENTER = { lat: 24.3338, lng: 93.6796 };

export interface SuggestStandModalProps {
  open: boolean;
  hubId?: string | null;
  onClose: () => void;
  onSubmitted?: (suggestedName: string) => void;
}

export function SuggestStandModal({
  open,
  hubId,
  onClose,
  onSubmitted,
}: SuggestStandModalProps) {
  const [mounted, setMounted] = useState(false);
  const [name, setName] = useState('');
  const [addressNote, setAddressNote] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number }>(DEFAULT_LAMKA_CENTER);
  const [touched, setTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const resetAndClose = useCallback(() => {
    setName('');
    setAddressNote('');
    setCoords(DEFAULT_LAMKA_CENTER);
    setTouched(false);
    setSubmitAttempted(false);
    onClose();
  }, [onClose]);

  useModalLock(open, resetAndClose);

  // Topmost capture-phase Escape close so parent FormModal stays open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        resetAndClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, resetAndClose]);

  const nameError =
    name.trim().length < 3 ? 'Stand name must be at least 3 characters.' : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    if (nameError) return;
    if (!isSupabaseConfigured()) {
      toast.error('Database connection is unavailable.');
      return;
    }
    setSaving(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        toast.error('Please sign in to suggest a public transport stand.');
        return;
      }

      let resolvedHubId = hubId || null;
      if (!resolvedHubId) {
        const { data: hubRow } = await supabase
          .from('service_hubs')
          .select('id')
          .eq('is_active', true)
          .order('name')
          .limit(1)
          .maybeSingle();
        resolvedHubId = (hubRow as { id?: string } | null)?.id ?? null;
      }
      if (!resolvedHubId) {
        toast.error('Could not determine service hub for this stand.');
        return;
      }

      const { error } = await supabase.from('transport_stand_suggestions').insert({
        hub_id: resolvedHubId,
        suggested_name: name.trim(),
        address_note: addressNote.trim() || null,
        lat: Number(coords.lat.toFixed(6)),
        lng: Number(coords.lng.toFixed(6)),
        suggested_by: user.id,
        status: 'pending',
      });
      if (error) {
        toast.error(error.message || 'Could not submit stand suggestion.');
        return;
      }
      toast.success('Stand suggestion sent to your Hub Manager for review.');
      onSubmitted?.(name.trim());
      resetAndClose();
    } finally {
      setSaving(false);
    }
  };

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[116] flex items-end sm:items-center justify-center p-0 sm:p-4"
          data-testid="suggest-stand-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="suggest-stand-modal-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={resetAndClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-xs"
          />
          <motion.form
            onSubmit={handleSubmit}
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            className="relative z-10 flex w-full max-w-lg max-h-[90dvh] flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <MapPin className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                <div className="min-w-0">
                  <h3
                    id="suggest-stand-modal-title"
                    className="text-sm font-extrabold text-[var(--ps-text)] truncate"
                  >
                    Suggest a Public Stand
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                    Reviewed by your Hub Manager before going live.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={resetAndClose}
                aria-label="Close suggest stand modal"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3.5">
              {submitAttempted && nameError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300">
                  {nameError}
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[var(--ps-text)]">
                  Stand Name *
                </span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!touched) setTouched(true);
                  }}
                  onBlur={() => setTouched(true)}
                  placeholder="e.g., Pearsonmun Taxi Stand"
                  data-testid="suggest-stand-name-input"
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
                {(touched || submitAttempted) && nameError && (
                  <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                    {nameError}
                  </p>
                )}
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[var(--ps-text)]">
                  Landmark / Street Note
                </span>
                <input
                  type="text"
                  value={addressNote}
                  onChange={(e) => setAddressNote(e.target.value)}
                  placeholder="e.g., Opposite SBI ATM, main road"
                  data-testid="suggest-stand-address-input"
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </label>

              <MapCoordinatePicker
                mode="point"
                coordinates={coords}
                onChangeCoordinates={setCoords}
                label="Stand Location Pin"
                helperText="Drop the pin where passengers board shared vehicles."
              />
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 shrink-0">
              <button
                type="button"
                onClick={resetAndClose}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                data-testid="suggest-stand-submit-btn"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))] disabled:opacity-60 cursor-pointer"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Submit Suggestion</span>
              </button>
            </div>
          </motion.form>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
