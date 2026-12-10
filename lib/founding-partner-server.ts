import type { SupabaseClient } from '@supabase/supabase-js';
import {
  normalizeFoundingProgram,
  normalizeReferralRewardConfig,
  normalizeTrialEntryPolicy,
  type FoundingProgramPublicState,
} from '@/lib/founding-partner';

/**
 * v40-F1: public, non-personal Founding Partner program state (config + slot counts).
 * Requires a service-role/read client because `profiles` reads are RLS-scoped.
 */
export async function fetchFoundingProgramPublicState(
  client: SupabaseClient | null
): Promise<FoundingProgramPublicState | null> {
  if (!client) return null;

  const [settingsRes, countRes] = await Promise.all([
    client
      .from('platform_settings')
      .select('key, value')
      .in('key', ['founding_partner_program', 'trial_entry_policy', 'referral_reward_config']),
    client
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('is_founding_partner', true),
  ]);

  const byKey = new Map<string, unknown>();
  for (const row of (settingsRes.data || []) as Array<{ key: string; value: unknown }>) {
    byKey.set(row.key, row.value);
  }

  const program = normalizeFoundingProgram(byKey.get('founding_partner_program'));
  const slotsTaken = Number(countRes.count || 0);

  return {
    program,
    trialEntry: normalizeTrialEntryPolicy(byKey.get('trial_entry_policy')),
    referralRewards: normalizeReferralRewardConfig(byKey.get('referral_reward_config')),
    slotsTaken,
    slotsRemaining: Math.max(0, program.max_slots - slotsTaken),
  };
}
