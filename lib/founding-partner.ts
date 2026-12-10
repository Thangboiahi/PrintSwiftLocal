/**
 * v40-F1: Founding Partner program, prepaid bonus days and DD oodle Credits.
 *
 * Shared, framework-free helpers (safe for client and server bundles). The
 * authoritative logic lives in SQL (`20261225_v40f1_founding_partner_and_credits.sql`):
 * slot caps, credit balances and bonus days are never computed on the client.
 */

export type BillingCycleKey = 'monthly' | 'quarterly' | 'annual';

export interface FoundingPartnerProgramConfig {
  enabled: boolean;
  cohort_name: string;
  max_slots: number;
  eligible_billing_cycles: BillingCycleKey[];
  bonus_days: Partial<Record<BillingCycleKey, number>>;
  welcome_credits_inr: number;
}

export interface TrialEntryPolicyConfig {
  mode: 'prepaid_bonus_days' | 'free_trial' | 'off';
  standard_bonus_days: number;
  exclude_real_estate: boolean;
  first_paid_subscription_only: boolean;
}

export interface ReferralRewardConfig {
  mode: 'auto' | 'manual';
  reward_kind: 'ecosystem_credits' | 'legacy';
  partner_reward_inr: number;
  customer_reward_inr: number;
  min_order_inr: number;
  max_redemption_pct: number;
  credit_expiry_days: number;
}

export interface FoundingProgramPublicState {
  program: FoundingPartnerProgramConfig;
  trialEntry: TrialEntryPolicyConfig;
  referralRewards: ReferralRewardConfig;
  slotsTaken: number;
  slotsRemaining: number;
}

export const DEFAULT_FOUNDING_PARTNER_PROGRAM: FoundingPartnerProgramConfig = {
  enabled: true,
  cohort_name: 'Lamka Launch Cohort',
  max_slots: 25,
  eligible_billing_cycles: ['quarterly', 'annual'],
  bonus_days: { quarterly: 30, annual: 90 },
  welcome_credits_inr: 150,
};

export const DEFAULT_TRIAL_ENTRY_POLICY: TrialEntryPolicyConfig = {
  mode: 'prepaid_bonus_days',
  standard_bonus_days: 14,
  exclude_real_estate: true,
  first_paid_subscription_only: true,
};

export const DEFAULT_REFERRAL_REWARD_CONFIG: ReferralRewardConfig = {
  mode: 'auto',
  reward_kind: 'ecosystem_credits',
  partner_reward_inr: 150,
  customer_reward_inr: 40,
  min_order_inr: 200,
  max_redemption_pct: 50,
  credit_expiry_days: 365,
};

/** Mirrors SQL `is_first_party_credit_purpose` — credits never discount merchant/driver money. */
export const FIRST_PARTY_CREDIT_PURPOSES = [
  'bulletin_subscription',
  'bulletin_post_pass',
  'print_pro_subscription',
  'booking_pro_subscription',
  'stay_pro_subscription',
  'catalogue_pro_subscription',
  'restaurant_pro_subscription',
  'agent_pro_subscription',
  'real_estate_boost_30d',
  'pay_per_order',
] as const;

/** Mirrors SQL `is_partner_plan_purpose` — plan payments eligible for bonus days / enrollment. */
export const PARTNER_PLAN_PURPOSES = [
  'bulletin_subscription',
  'print_pro_subscription',
  'booking_pro_subscription',
  'stay_pro_subscription',
  'catalogue_pro_subscription',
  'restaurant_pro_subscription',
  'agent_pro_subscription',
] as const;

export function isFirstPartyCreditPurpose(purpose: string | null | undefined): boolean {
  return !!purpose && (FIRST_PARTY_CREDIT_PURPOSES as readonly string[]).includes(purpose);
}

export function isPartnerPlanPurpose(purpose: string | null | undefined): boolean {
  return !!purpose && (PARTNER_PLAN_PURPOSES as readonly string[]).includes(purpose);
}

function num(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const CYCLES: BillingCycleKey[] = ['monthly', 'quarterly', 'annual'];

export function normalizeFoundingProgram(raw: unknown): FoundingPartnerProgramConfig {
  const r = asRecord(raw);
  const d = DEFAULT_FOUNDING_PARTNER_PROGRAM;
  const cycles = Array.isArray(r.eligible_billing_cycles)
    ? (r.eligible_billing_cycles as unknown[]).filter((c): c is BillingCycleKey =>
        CYCLES.includes(c as BillingCycleKey)
      )
    : d.eligible_billing_cycles;
  const bonusRaw = asRecord(r.bonus_days);
  const bonus: Partial<Record<BillingCycleKey, number>> = {};
  for (const c of CYCLES) {
    const v = bonusRaw[c] ?? d.bonus_days[c];
    if (v !== undefined) bonus[c] = Math.max(0, Math.round(num(v, 0)));
  }
  return {
    enabled: bool(r.enabled, d.enabled),
    cohort_name: typeof r.cohort_name === 'string' && r.cohort_name.trim() ? r.cohort_name.trim() : d.cohort_name,
    max_slots: Math.max(0, Math.round(num(r.max_slots, d.max_slots))),
    eligible_billing_cycles: cycles,
    bonus_days: bonus,
    welcome_credits_inr: Math.max(0, num(r.welcome_credits_inr, d.welcome_credits_inr)),
  };
}

export function normalizeTrialEntryPolicy(raw: unknown): TrialEntryPolicyConfig {
  const r = asRecord(raw);
  const d = DEFAULT_TRIAL_ENTRY_POLICY;
  const mode = r.mode === 'free_trial' || r.mode === 'off' || r.mode === 'prepaid_bonus_days' ? r.mode : d.mode;
  return {
    mode,
    standard_bonus_days: Math.max(0, Math.round(num(r.standard_bonus_days, d.standard_bonus_days))),
    exclude_real_estate: bool(r.exclude_real_estate, d.exclude_real_estate),
    first_paid_subscription_only: bool(r.first_paid_subscription_only, d.first_paid_subscription_only),
  };
}

export function normalizeReferralRewardConfig(raw: unknown): ReferralRewardConfig {
  const r = asRecord(raw);
  const d = DEFAULT_REFERRAL_REWARD_CONFIG;
  return {
    mode: r.mode === 'manual' ? 'manual' : 'auto',
    reward_kind: r.reward_kind === 'legacy' ? 'legacy' : d.reward_kind,
    partner_reward_inr: Math.max(0, num(r.partner_reward_inr, d.partner_reward_inr)),
    customer_reward_inr: Math.max(0, num(r.customer_reward_inr, d.customer_reward_inr)),
    min_order_inr: Math.max(0, num(r.min_order_inr, d.min_order_inr)),
    max_redemption_pct: Math.min(100, Math.max(0, num(r.max_redemption_pct, d.max_redemption_pct))),
    credit_expiry_days: Math.max(1, Math.round(num(r.credit_expiry_days, d.credit_expiry_days))),
  };
}

/** Classify a plan the same way SQL `trg_apply_prepaid_bonus_days` does. */
export function resolveBillingCycle(
  billingCycle: string | null | undefined,
  durationDays: number | null | undefined
): BillingCycleKey {
  const c = String(billingCycle || '').toLowerCase();
  const d = Number(durationDays || 0);
  if (c === 'annual' || c === 'yearly' || d >= 360) return 'annual';
  if (c === 'quarterly' || (d >= 85 && d < 360)) return 'quarterly';
  return 'monthly';
}

/** Max credits usable on an intent amount (floor, whole rupees). */
export function maxRedeemableCredits(amountInr: number, balanceInr: number, maxPct: number): number {
  const cap = Math.floor((Math.max(0, amountInr) * Math.max(0, Math.min(100, maxPct))) / 100);
  return Math.max(0, Math.min(Math.floor(Math.max(0, balanceInr)), cap));
}

export function formatFoundingNumber(n: number | null | undefined): string {
  return n && n > 0 ? `#${String(n).padStart(2, '0')}` : '';
}
