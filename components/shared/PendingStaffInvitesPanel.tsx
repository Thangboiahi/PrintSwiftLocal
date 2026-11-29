'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, UserPlus, X } from 'lucide-react';
import { showToast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/lib/store';
import {
  STAFF_INVITES_CHANGED_EVENT,
  fetchMyPendingStaffInvites,
  respondToStaffInvite,
  type PendingStaffInvite,
} from '@/lib/supabase/delegations';

/**
 * v27a — Invitee action cards for pending staff invitations.
 *
 * Staff access is opt-in: a delegation stays `pending` (granting nothing) until the
 * invited user taps **Accept Role** here, which calls `respond_to_staff_delegation`.
 * Rendered in the Notifications drawer, `/profile` and `/workspace`. Renders nothing
 * when there are no pending invites.
 */
export function PendingStaffInvitesPanel({
  variant = 'card',
  className = '',
}: {
  variant?: 'card' | 'compact';
  className?: string;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const [invites, setInvites] = useState<PendingStaffInvite[]>([]);
  const [busy, setBusy] = useState<{ id: string; action: 'accept' | 'decline' } | null>(null);

  const load = useCallback(async () => {
    if (!user?.id) {
      setInvites([]);
      return;
    }
    setInvites(await fetchMyPendingStaffInvites());
  }, [user?.id]);

  useEffect(() => {
    void load();
    const onChanged = () => void load();
    window.addEventListener(STAFF_INVITES_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(STAFF_INVITES_CHANGED_EVENT, onChanged);
  }, [load]);

  const respond = async (invite: PendingStaffInvite, action: 'accept' | 'decline') => {
    setBusy({ id: invite.id, action });
    try {
      await respondToStaffInvite(invite.id, action);
      setInvites((prev) => prev.filter((i) => i.id !== invite.id));
      showToast({
        type: 'success',
        message:
          action === 'accept'
            ? `You're now staff at ${invite.listing_title}. Your Staff Desk is ready.`
            : `Invitation from ${invite.listing_title} declined.`,
      });
      window.dispatchEvent(new CustomEvent(STAFF_INVITES_CHANGED_EVENT));
      router.refresh();
    } catch (err) {
      showToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not respond to the invitation.',
      });
    } finally {
      setBusy(null);
    }
  };

  if (invites.length === 0) return null;

  const isCompact = variant === 'compact';

  return (
    <section
      data-testid="pending-staff-invites"
      aria-label="Pending staff invitations"
      className={`space-y-2 ${className}`}
    >
      {invites.map((invite) => {
        const isBusy = busy?.id === invite.id;
        return (
          <div
            key={invite.id}
            data-testid={`staff-invite-card-${invite.id}`}
            className={`rounded-2xl border border-sky-500/35 bg-sky-500/8 ${
              isCompact ? 'p-3' : 'p-4'
            } text-[var(--ps-text)]`}
          >
            <div className="flex items-start gap-2.5">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-300">
                <UserPlus className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-extrabold">
                  You&rsquo;ve been invited as staff at {invite.listing_title}
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Invited by {invite.owner_name}. You&rsquo;ll get the Staff Desk only after you accept.
                </p>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void respond(invite, 'accept')}
                data-testid={`staff-invite-accept-${invite.id}`}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3 text-xs font-bold text-[var(--btn-primary-fg)] disabled:opacity-60 cursor-pointer"
              >
                {isBusy && busy?.action === 'accept' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                <span>Accept Role</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void respond(invite, 'decline')}
                data-testid={`staff-invite-decline-${invite.id}`}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-60 cursor-pointer"
              >
                {isBusy && busy?.action === 'decline' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <X className="h-4 w-4" />
                )}
                <span>Decline</span>
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}

export default PendingStaffInvitesPanel;
