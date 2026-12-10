'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, Edit3, UserPlus } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { toast } from '@/components/ui/ToastProvider';
import { FormModal } from '@/components/ui/FormModal';
import FoundingPartnerBadge from '@/components/shared/FoundingPartnerBadge';
import {
  DEFAULT_FOUNDING_PARTNER_PROGRAM,
  DEFAULT_TRIAL_ENTRY_POLICY,
  normalizeFoundingProgram,
  normalizeTrialEntryPolicy,
  type FoundingPartnerProgramConfig,
  type TrialEntryPolicyConfig,
} from '@/lib/founding-partner';

interface RosterRow {
  id: string;
  full_name: string | null;
  email: string | null;
  founding_partner_number: number | null;
  founding_partner_granted_at: string | null;
}

interface Draft {
  enabled: boolean;
  cohort_name: string;
  max_slots: string;
  quarterly_days: string;
  annual_days: string;
  welcome_credits_inr: string;
  standard_bonus_days: string;
}

function toDraft(p: FoundingPartnerProgramConfig, t: TrialEntryPolicyConfig): Draft {
  return {
    enabled: p.enabled,
    cohort_name: p.cohort_name,
    max_slots: String(p.max_slots),
    quarterly_days: String(p.bonus_days.quarterly ?? 0),
    annual_days: String(p.bonus_days.annual ?? 0),
    welcome_credits_inr: String(p.welcome_credits_inr),
    standard_bonus_days: String(t.standard_bonus_days),
  };
}

const INPUT =
  'h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-sm font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]';

/**
 * v40-F1 — /admin → Monetization & Billing → Subscription Plans:
 * Founding Partner program settings, prepaid bonus days, live roster and manual
 * enrollment (`grant_founding_partner_status`, advisory-locked slot cap in SQL).
 */
export function FoundingPartnerProgramCard() {
  const [program, setProgram] = useState<FoundingPartnerProgramConfig>(DEFAULT_FOUNDING_PARTNER_PROGRAM);
  const [trial, setTrial] = useState<TrialEntryPolicyConfig>(DEFAULT_TRIAL_ENTRY_POLICY);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [editOpen, setEditOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => toDraft(DEFAULT_FOUNDING_PARTNER_PROGRAM, DEFAULT_TRIAL_ENTRY_POLICY));
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollEmail, setEnrollEmail] = useState('');
  const [enrollNotes, setEnrollNotes] = useState('');
  const [enrollTouched, setEnrollTouched] = useState(false);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }
    try {
      const [settingsRes, rosterRes] = await Promise.all([
        supabase.from('platform_settings').select('key, value').in('key', ['founding_partner_program', 'trial_entry_policy']),
        supabase
          .from('profiles')
          .select('id, full_name, email, founding_partner_number, founding_partner_granted_at')
          .eq('is_founding_partner', true)
          .order('founding_partner_number', { ascending: true }),
      ]);
      const rows = (settingsRes.data || []) as Array<{ key: string; value: unknown }>;
      setProgram(normalizeFoundingProgram(rows.find((r) => r.key === 'founding_partner_program')?.value));
      setTrial(normalizeTrialEntryPolicy(rows.find((r) => r.key === 'trial_entry_policy')?.value));
      setRoster((rosterRes.data || []) as RosterRow[]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    const intIn = (v: string, lo: number, hi: number) => {
      const n = Number(v);
      return Number.isInteger(n) && n >= lo && n <= hi;
    };
    if (!draft.cohort_name.trim()) e.cohort_name = 'Cohort name is required.';
    if (!intIn(draft.max_slots, roster.length, 500))
      e.max_slots = `Enter a whole number from ${roster.length} (already enrolled) to 500.`;
    if (!intIn(draft.quarterly_days, 0, 180)) e.quarterly_days = 'Enter 0–180 days.';
    if (!intIn(draft.annual_days, 0, 365)) e.annual_days = 'Enter 0–365 days.';
    if (!intIn(draft.welcome_credits_inr, 0, 5000)) e.welcome_credits_inr = 'Enter ₹0–₹5000.';
    if (!intIn(draft.standard_bonus_days, 0, 90)) e.standard_bonus_days = 'Enter 0–90 days.';
    return e;
  }, [draft, roster.length]);

  const savedDraft = useMemo(() => toDraft(program, trial), [program, trial]);
  const isDirty = JSON.stringify(draft) !== JSON.stringify(savedDraft);

  const openEdit = () => {
    setDraft(savedDraft);
    setTouched({});
    setEditOpen(true);
  };

  const handleSave = async () => {
    if (Object.keys(errors).length) return;
    setBusy(true);
    try {
      const nextProgram = {
        ...program,
        enabled: draft.enabled,
        cohort_name: draft.cohort_name.trim(),
        max_slots: Number(draft.max_slots),
        bonus_days: { ...program.bonus_days, quarterly: Number(draft.quarterly_days), annual: Number(draft.annual_days) },
        welcome_credits_inr: Number(draft.welcome_credits_inr),
      };
      const nextTrial = { ...trial, standard_bonus_days: Number(draft.standard_bonus_days) };
      const now = new Date().toISOString();
      const { error } = await guardWrite(
        supabase
          .from('platform_settings')
          .upsert(
            [
              { key: 'founding_partner_program', value: nextProgram, updated_at: now },
              { key: 'trial_entry_policy', value: nextTrial, updated_at: now },
            ],
            { onConflict: 'key' }
          )
          .select('key'),
        'Founding Partner program'
      );
      if (error) throw error;
      setProgram(normalizeFoundingProgram(nextProgram));
      setTrial(normalizeTrialEntryPolicy(nextTrial));
      setEditOpen(false);
      toast.success('Founding Partner program updated.');
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const enrollEmailError = /^\S+@\S+\.\S+$/.test(enrollEmail.trim()) ? null : 'Enter the partner’s account email.';

  const handleEnroll = async () => {
    if (enrollEmailError) return;
    setBusy(true);
    try {
      const { data: target, error: findErr } = await supabase
        .from('profiles')
        .select('id')
        .ilike('email', enrollEmail.trim())
        .maybeSingle();
      if (findErr) throw findErr;
      if (!target?.id) throw new Error('No DD oodle account uses that email.');
      const { data, error } = await supabase.rpc('grant_founding_partner_status', {
        p_user_id: target.id,
        p_notes: enrollNotes.trim() || null,
      });
      if (error) throw error;
      const result = (data || {}) as { granted?: boolean; already?: boolean; number?: number };
      toast.success(
        result.already
          ? `Already Founding Partner #${result.number}.`
          : `Enrolled as Founding Partner #${result.number}.`
      );
      setEnrollOpen(false);
      setEnrollEmail('');
      setEnrollNotes('');
      await load();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof Draft, label: string, suffix?: string) => (
    <div>
      <label htmlFor={`fp-${key}`} className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]">
        {label}
        {suffix ? <span className="font-normal text-[var(--ps-text-muted)]"> ({suffix})</span> : null}
      </label>
      <input
        id={`fp-${key}`}
        type={key === 'cohort_name' ? 'text' : 'number'}
        inputMode={key === 'cohort_name' ? 'text' : 'numeric'}
        value={String(draft[key])}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
        onBlur={() => setTouched((t) => ({ ...t, [key]: true }))}
        className={INPUT}
      />
      {touched[key] && errors[key] ? (
        <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">{errors[key]}</p>
      ) : null}
    </div>
  );

  const slotsLeft = Math.max(0, program.max_slots - roster.length);

  return (
    <>
      <div
        data-testid="founding-partner-program-card"
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-600">
              <Award className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[var(--ps-text)] leading-tight">
                Founding Partner Program {program.enabled ? '' : '(closed)'}
              </p>
              <p className="text-[10.5px] text-[var(--ps-text-muted)] truncate">
                {program.cohort_name} · {roster.length}/{program.max_slots} enrolled · {slotsLeft} left
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="founding-enroll-btn"
              onClick={() => {
                setEnrollTouched(false);
                setEnrollOpen(true);
              }}
              disabled={!program.enabled || slotsLeft === 0}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-50"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Enroll Partner
            </button>
            <button
              type="button"
              data-testid="founding-edit-btn"
              onClick={openEdit}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit Program
            </button>
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
          Quarterly +{program.bonus_days.quarterly ?? 0}d · Annual +{program.bonus_days.annual ?? 0}d · ₹
          {program.welcome_credits_inr} welcome credits. Everyone else gets +{trial.standard_bonus_days} bonus days
          on their first paid plan{trial.exclude_real_estate ? ' (Real Estate agent plans excluded)' : ''}.
        </p>

        {isLoading ? (
          <div className="dd-shimmer h-16 rounded-xl" />
        ) : roster.length === 0 ? (
          <p className="text-xs text-[var(--ps-text-muted)]">No Founding Partners yet.</p>
        ) : (
          <ul data-testid="founding-roster" className="divide-y divide-[var(--ps-border)] rounded-xl border border-[var(--ps-border)]">
            {roster.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                <span className="min-w-0 truncate">
                  <span className="font-semibold text-[var(--ps-text)]">{r.full_name || r.email || r.id}</span>
                  {r.founding_partner_granted_at && (
                    <span className="block text-[10px] text-[var(--ps-text-muted)]">
                      since {new Date(r.founding_partner_granted_at).toLocaleDateString('en-IN')}
                    </span>
                  )}
                </span>
                <FoundingPartnerBadge number={r.founding_partner_number} />
              </li>
            ))}
          </ul>
        )}
      </div>

      <FormModal
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit Founding Partner Program"
        subtitle="Cohort size, prepaid bonus days and welcome credits. Changes apply to payments verified from now on."
        isDirty={isDirty}
        isValid={Object.keys(errors).length === 0}
        validationSummary={Object.values(errors)}
        onSubmitAttempt={() =>
          setTouched({
            cohort_name: true,
            max_slots: true,
            quarterly_days: true,
            annual_days: true,
            welcome_credits_inr: true,
            standard_bonus_days: true,
          })
        }
        confirmSubmitTitle="Update Founding Partner program?"
        confirmSubmitDescription="New bonus days and credits apply to plan payments verified after this change. Existing partners keep their status."
        maxWidthClassName="max-w-lg"
        onSubmit={handleSave}
        isSubmitting={busy}
        submitLabel="Save Program"
        hints={[
          'Only Quarterly and Annual plan payments can enroll a Founding Partner.',
          'Slot numbers are assigned in SQL under an advisory lock, so two payments can never take the same slot.',
          'Credits are closed-loop: they discount DD oodle plans, passes and boosts only — never merchant or driver money.',
        ]}
      >
        <div className="space-y-4">
          <button
            type="button"
            role="switch"
            aria-checked={draft.enabled}
            onClick={() => setDraft((d) => ({ ...d, enabled: !d.enabled }))}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-sm font-semibold text-[var(--ps-text)]"
          >
            <span>Program open for new partners</span>
            <span
              className={`inline-flex h-6 w-11 items-center rounded-full p-0.5 transition-colors ${
                draft.enabled ? 'bg-[var(--ps-accent)]' : 'bg-[var(--ps-border)]'
              }`}
            >
              <span
                className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${draft.enabled ? 'translate-x-5' : ''}`}
              />
            </span>
          </button>
          {field('cohort_name', 'Cohort name')}
          <div className="grid grid-cols-2 gap-3">
            {field('max_slots', 'Max slots')}
            {field('welcome_credits_inr', 'Welcome credits', '₹')}
            {field('quarterly_days', 'Quarterly bonus', 'days')}
            {field('annual_days', 'Annual bonus', 'days')}
          </div>
          {field('standard_bonus_days', 'Standard first-plan bonus', 'days, non-founding')}
        </div>
      </FormModal>

      <FormModal
        isOpen={enrollOpen}
        onClose={() => setEnrollOpen(false)}
        title="Enroll Founding Partner"
        subtitle={`Assigns the next free slot (${roster.length + 1} of ${program.max_slots}) and grants ₹${program.welcome_credits_inr} welcome credits.`}
        isDirty={Boolean(enrollEmail || enrollNotes)}
        isValid={!enrollEmailError}
        validationSummary={enrollEmailError ? [enrollEmailError] : []}
        onSubmitAttempt={() => setEnrollTouched(true)}
        confirmSubmitTitle="Enroll this partner?"
        confirmSubmitDescription="Founding Partner status is permanent and uses one of the limited cohort slots."
        maxWidthClassName="max-w-md"
        onSubmit={handleEnroll}
        isSubmitting={busy}
        submitLabel="Enroll Partner"
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="fp-enroll-email" className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]">
              Partner account email *
            </label>
            <input
              id="fp-enroll-email"
              type="email"
              data-testid="founding-enroll-email"
              value={enrollEmail}
              onChange={(e) => setEnrollEmail(e.target.value)}
              onBlur={() => setEnrollTouched(true)}
              className={INPUT}
            />
            {enrollTouched && enrollEmailError ? (
              <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">{enrollEmailError}</p>
            ) : null}
          </div>
          <div>
            <label htmlFor="fp-enroll-notes" className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]">
              Notes <span className="font-normal text-[var(--ps-text-muted)]">(optional)</span>
            </label>
            <textarea
              id="fp-enroll-notes"
              rows={2}
              value={enrollNotes}
              onChange={(e) => setEnrollNotes(e.target.value)}
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
            />
          </div>
        </div>
      </FormModal>
    </>
  );
}

export default FoundingPartnerProgramCard;
