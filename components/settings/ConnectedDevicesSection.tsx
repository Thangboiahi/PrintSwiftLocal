'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle2,
  Loader2,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import { setAuthStoreState, useAuth } from '@/lib/auth';
import {
  requestServerSignOut,
  wipeClientAuthStorage,
} from '@/lib/auth/full-signout';
import { clearUnauthorizedViewRoleState } from '@/lib/auth/super-admin';
import { clearPersistedCart } from '@/lib/commerce/cart-store';
import { purgeCustomerOfflineOtps } from '@/lib/offline/pwa-store';
import {
  clearLegacySupabaseLocalStorage,
  isSupabaseConfigured,
  supabase,
} from '@/lib/supabase/client';

export interface ActiveSessionItem {
  id: string;
  userAgent: string;
  ipAddress: string | null;
  createdAt: string | null;
  lastActiveAt: string | null;
  isCurrent: boolean;
}

type DeviceKind = 'mobile' | 'tablet' | 'desktop';

function parseUserAgentInfo(rawUa?: string | null): {
  kind: DeviceKind;
  label: string;
} {
  const ua = String(rawUa || '').trim();
  if (!ua) {
    return { kind: 'desktop', label: 'Web Browser' };
  }

  let kind: DeviceKind = 'desktop';
  let os = 'Desktop';

  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    kind = 'tablet';
    os = /iPad/i.test(ua) ? 'iPad' : 'Android Tablet';
  } else if (/iPhone|iPod/i.test(ua)) {
    kind = 'mobile';
    os = 'iPhone';
  } else if (/Android/i.test(ua)) {
    kind = 'mobile';
    os = 'Android';
  } else if (/Windows/i.test(ua)) {
    os = 'Windows';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    os = 'macOS';
  } else if (/CrOS/i.test(ua)) {
    os = 'ChromeOS';
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  }

  let browser = 'Browser';
  if (/EdgA?|Edge/i.test(ua)) {
    browser = 'Edge';
  } else if (/OPR|Opera/i.test(ua)) {
    browser = 'Opera';
  } else if (/SamsungBrowser/i.test(ua)) {
    browser = 'Samsung Internet';
  } else if (/Firefox|FxiOS/i.test(ua)) {
    browser = 'Firefox';
  } else if (/CriOS|Chrome/i.test(ua)) {
    browser = 'Chrome';
  } else if (/Safari/i.test(ua)) {
    browser = 'Safari';
  }

  return { kind, label: `${os} · ${browser}` };
}

function formatMaskedIp(rawIp?: string | null): string | null {
  if (!rawIp) return null;
  const cleaned = String(rawIp).trim().replace(/\/\d+$/, '');
  if (!cleaned) return null;

  if (cleaned.includes('.')) {
    const parts = cleaned.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.•••`;
    }
  }
  if (cleaned.includes(':')) {
    const parts = cleaned.split(':').filter(Boolean);
    if (parts.length >= 3) {
      return `${parts[0]}:${parts[1]}:•••`;
    }
  }
  return cleaned;
}

function formatRelativeActiveTime(
  isoDate?: string | null,
  isCurrent?: boolean
): string {
  if (isCurrent) return 'Active now';
  if (!isoDate) return 'Recently active';
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return 'Recently active';
  const diffMs = Math.max(0, Date.now() - ts);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 5) return 'Active now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return `${Math.floor(diffDays / 30)}mo ago`;
}

function formatSignedInDate(isoDate?: string | null): string | null {
  if (!isoDate) return null;
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return null;
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      year:
        new Date(ts).getFullYear() !== new Date().getFullYear()
          ? 'numeric'
          : undefined,
    }).format(new Date(ts));
  } catch {
    return null;
  }
}

function normalizeRpcSessionRow(
  raw: Record<string, unknown>,
  index: number
): ActiveSessionItem {
  const id = String(raw.session_id || raw.id || `session-${index}`);
  const userAgent = String(raw.user_agent || raw.userAgent || '').trim();
  const rawIp =
    typeof raw.ip === 'string'
      ? raw.ip
      : typeof raw.ip_address === 'string'
        ? raw.ip_address
        : null;
  const createdAt =
    typeof raw.created_at === 'string' ? raw.created_at : null;
  const lastActiveAt =
    typeof raw.last_active_at === 'string'
      ? raw.last_active_at
      : typeof raw.updated_at === 'string'
        ? raw.updated_at
        : typeof raw.refreshed_at === 'string'
          ? raw.refreshed_at
          : createdAt;
  const isCurrent = Boolean(raw.is_current ?? raw.isCurrent);

  return {
    id,
    userAgent,
    ipAddress: rawIp,
    createdAt,
    lastActiveAt,
    isCurrent,
  };
}

function buildFallbackCurrentSession(): ActiveSessionItem {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const nowIso = new Date().toISOString();
  return {
    id: 'current-device',
    userAgent: ua,
    ipAddress: null,
    createdAt: null,
    lastActiveAt: nowIso,
    isCurrent: true,
  };
}

function DeviceGlyph({ kind }: { kind: DeviceKind }) {
  if (kind === 'mobile') {
    return <Smartphone className="h-4 w-4 shrink-0" />;
  }
  if (kind === 'tablet') {
    return <Tablet className="h-4 w-4 shrink-0" />;
  }
  return <Monitor className="h-4 w-4 shrink-0" />;
}

export function ConnectedDevicesSection() {
  const router = useRouter();
  const { user } = useAuth();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [rpcAvailable, setRpcAvailable] = useState<boolean>(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [isSigningOutOthers, setIsSigningOutOthers] = useState<boolean>(false);
  const [isSigningOutAll, setIsSigningOutAll] = useState<boolean>(false);

  const loadSessions = useCallback(
    async (manual = false) => {
      if (!user?.id || !isSupabaseConfigured()) {
        setSessions([buildFallbackCurrentSession()]);
        setRpcAvailable(false);
        setIsLoading(false);
        setIsRefreshing(false);
        return;
      }

      if (manual) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }

      try {
        const { data, error } = await supabase.rpc('get_my_active_sessions');
        if (error || !Array.isArray(data)) {
          setRpcAvailable(false);
          setSessions([buildFallbackCurrentSession()]);
          return;
        }

        const parsed = (data as Array<Record<string, unknown>>)
          .map((row, idx) => normalizeRpcSessionRow(row, idx))
          .sort((a, b) => {
            if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
            const ta = a.lastActiveAt ? Date.parse(a.lastActiveAt) : 0;
            const tb = b.lastActiveAt ? Date.parse(b.lastActiveAt) : 0;
            return tb - ta;
          });

        setRpcAvailable(true);
        setSessions(parsed.length > 0 ? parsed : [buildFallbackCurrentSession()]);
      } catch {
        setRpcAvailable(false);
        setSessions([buildFallbackCurrentSession()]);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [user?.id]
  );

  useEffect(() => {
    void loadSessions(false);
  }, [loadSessions]);

  const otherSessionsCount = useMemo(
    () => sessions.filter((s) => !s.isCurrent).length,
    [sessions]
  );

  const handleRevokeSession = async (target: ActiveSessionItem) => {
    if (revokingId || target.isCurrent) return;
    const device = parseUserAgentInfo(target.userAgent);
    const accepted = await confirm({
      title: `Sign out ${device.label}?`,
      description:
        'This device will be signed out immediately and will need to sign in again to access your DD oodle account.',
      confirmLabel: 'Sign Out Device',
      cancelLabel: 'Cancel',
      variant: 'warning',
    });
    if (!accepted) return;

    setRevokingId(target.id);
    try {
      const { error } = await supabase.rpc('revoke_my_session', {
        p_session_id: target.id,
      });
      if (error) {
        throw new Error(error.message || 'Unable to sign out this device.');
      }
      setSessions((prev) => prev.filter((item) => item.id !== target.id));
      toast.success(`Signed out ${device.label}`);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Unable to sign out that device right now.'
      );
    } finally {
      setRevokingId(null);
    }
  };

  const handleSignOutOtherDevices = async () => {
    if (isSigningOutOthers) return;
    const accepted = await confirm({
      title: 'Sign out all other devices?',
      description:
        'Every other phone, tablet, or browser signed into your account will be logged out. This device will stay signed in.',
      confirmLabel: 'Sign Out Others',
      cancelLabel: 'Cancel',
      variant: 'warning',
    });
    if (!accepted) return;

    setIsSigningOutOthers(true);
    try {
      const { error } = await supabase.auth.signOut({ scope: 'others' });
      if (error) {
        throw new Error(error.message || 'Could not sign out other devices.');
      }
      if (rpcAvailable) {
        await loadSessions(true);
      } else {
        setSessions((prev) => prev.filter((item) => item.isCurrent));
      }
      toast.success('Signed out of all other devices.');
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Unable to sign out other devices right now.'
      );
    } finally {
      setIsSigningOutOthers(false);
    }
  };

  const handleSignOutEverywhere = async () => {
    if (isSigningOutAll) return;
    const accepted = await confirm({
      title: 'Sign out everywhere?',
      description:
        'You will be signed out on this device and every other active device immediately.',
      caution: 'You will need to sign back in to continue using your account.',
      confirmLabel: 'Sign Out Everywhere',
      cancelLabel: 'Stay Signed In',
      variant: 'danger',
    });
    if (!accepted) return;

    setIsSigningOutAll(true);
    try {
      const currentUserId = user?.id;
      await purgeCustomerOfflineOtps(currentUserId);
      clearPersistedCart();
      clearUnauthorizedViewRoleState();
      clearLegacySupabaseLocalStorage();

      const { error } = await supabase.auth.signOut({ scope: 'global' });
      if (error) {
        throw new Error(error.message || 'Could not complete global sign-out.');
      }
      await requestServerSignOut();
      wipeClientAuthStorage();
      setAuthStoreState({
        user: null,
        session: null,
        role: 'visitor',
        realRole: 'visitor',
        actual_role: 'visitor',
        effective_role: 'visitor',
        fullName: null,
        phone: null,
        avatarUrl: null,
        profile: null,
        defaultHubId: null,
        managedHubIds: [],
        hubManagerPermissions: {},
        canConfirmManualPaymentsByHub: {},
        canEditRatesByHub: {},
        isLoading: false,
      });

      toast.success('Signed out from all devices.');
      router.replace('/login');
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Unable to sign out everywhere right now.'
      );
      setIsSigningOutAll(false);
    }
  };

  if (!user) {
    return null;
  }

  return (
    <div
      id="connected-devices"
      data-testid="connected-devices-section"
      className="scroll-mt-24 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-xs font-extrabold text-[var(--ps-text)]">
                Connected Devices
              </h4>
              {!isLoading && (
                <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold tabular-nums text-[var(--ps-text-muted)]">
                  {sessions.length} active
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Review signed-in browsers and revoke unfamiliar sessions anytime.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isLoading || isRefreshing}
          onClick={() => void loadSessions(true)}
          data-testid="connected-devices-refresh-btn"
          aria-label="Refresh connected devices"
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer disabled:opacity-60"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* Active Sessions List */}
      {isLoading ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-16 w-full rounded-xl dd-shimmer border border-[var(--ps-border)]" />
          <div className="h-16 w-full rounded-xl dd-shimmer border border-[var(--ps-border)] opacity-70" />
        </div>
      ) : (
        <ul className="space-y-2" data-testid="connected-devices-list">
          <AnimatePresence initial={false}>
            {sessions.map((item) => {
              const device = parseUserAgentInfo(item.userAgent);
              const maskedIp = formatMaskedIp(item.ipAddress);
              const relativeTime = formatRelativeActiveTime(
                item.lastActiveAt,
                item.isCurrent
              );
              const signedInDate = formatSignedInDate(item.createdAt);
              const metaParts = [
                relativeTime,
                signedInDate ? `Signed in ${signedInDate}` : null,
                maskedIp,
              ].filter((part): part is string => Boolean(part));

              return (
                <motion.li
                  key={item.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                  transition={{ duration: 0.18 }}
                  data-testid={
                    item.isCurrent
                      ? 'connected-device-current'
                      : `connected-device-${item.id}`
                  }
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border p-3 transition-colors ${
                    item.isCurrent
                      ? 'border-emerald-500/35 bg-emerald-500/[0.06]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                        item.isCurrent
                          ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      <DeviceGlyph kind={device.kind} />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-[var(--ps-text)] truncate">
                          {device.label}
                        </span>
                        {item.isCurrent && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span>This Device</span>
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)] leading-snug break-words">
                        {metaParts.join(' · ')}
                      </p>
                    </div>
                  </div>

                  {!item.isCurrent && (
                    <button
                      type="button"
                      disabled={revokingId === item.id}
                      onClick={() => void handleRevokeSession(item)}
                      data-testid={`connected-device-signout-${item.id}`}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-rose-500/45 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {revokingId === item.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <LogOut className="h-3.5 w-3.5" />
                      )}
                      <span>Sign Out</span>
                    </button>
                  )}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}

      {/* Bulk Security Actions (Always Available via Native Supabase Auth) */}
      <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]/80">
        <button
          type="button"
          disabled={isSigningOutOthers || isSigningOutAll}
          onClick={() => void handleSignOutOtherDevices()}
          data-testid="connected-devices-signout-others-btn"
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer disabled:opacity-60"
        >
          {isSigningOutOthers ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <LogOut className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
          )}
          <span>
            Sign Out Other Devices
            {otherSessionsCount > 0 ? ` (${otherSessionsCount})` : ''}
          </span>
        </button>

        <button
          type="button"
          disabled={isSigningOutAll || isSigningOutOthers}
          onClick={() => void handleSignOutEverywhere()}
          data-testid="connected-devices-signout-everywhere-btn"
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/18 transition-colors cursor-pointer disabled:opacity-60"
        >
          {isSigningOutAll ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ShieldAlert className="h-3.5 w-3.5" />
          )}
          <span>Sign Out Everywhere</span>
        </button>
      </div>

      {confirmDialog}
    </div>
  );
}

export default ConnectedDevicesSection;
