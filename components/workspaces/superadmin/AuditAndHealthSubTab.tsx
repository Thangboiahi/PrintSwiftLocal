'use client';

import React, { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  BadgePercent,
  CheckCircle2,
  Database,
  FolderTree,
  Globe,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import { AuditLogsViewer } from '@/components/workspaces/superadmin/AuditLogsViewer';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

const LooseEndsAndMediaTab = dynamic(
  () =>
    import('@/components/workspaces/master-control/LooseEndsAndMediaTab').then(
      (m) => m.LooseEndsAndMediaTab
    ),
  {
    ssr: false,
    loading: () => (
      <div className="space-y-3 p-4">
        <div className="dd-shimmer h-16 w-full rounded-xl border border-[var(--ps-border)]" />
        <div className="dd-shimmer h-40 w-full rounded-xl border border-[var(--ps-border)]" />
      </div>
    ),
  }
);

export interface AuditAndHealthSubTabProps {
  initialOpenMediaDrawer?: boolean;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

interface HealthSnapshot {
  supabaseConfigured: boolean;
  sessionActive: boolean;
  sessionEmail: string | null;
  activeHubs: number;
  activeCategories: number;
  activePlans: number;
  pendingModerationTotal: number;
  checkedAt: string;
}

export function AuditAndHealthSubTab({
  initialOpenMediaDrawer = false,
  onNotice,
}: AuditAndHealthSubTabProps) {
  const isHydrated = useHydrated();
  const { user } = useAuth();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [snapshot, setSnapshot] = useState<HealthSnapshot | null>(null);
  const [isLoadingHealth, setIsLoadingHealth] = useState(true);
  const [isPurgingPod, setIsPurgingPod] = useState(false);
  const [mediaDrawerOpen, setMediaDrawerOpen] = useState(initialOpenMediaDrawer);

  const demoAuthEnabled = process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH === 'true';

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      if (onNotice) {
        onNotice({ type, text });
      } else if (type === 'success') {
        toast.success(text);
      } else if (type === 'error') {
        toast.error(text);
      } else {
        toast.info(text);
      }
    },
    [onNotice]
  );

  const closeMediaDrawer = useCallback(() => {
    setMediaDrawerOpen(false);
  }, []);

  useModalLock(mediaDrawerOpen, closeMediaDrawer);

  useEffect(() => {
    if (initialOpenMediaDrawer) {
      queueMicrotask(() => setMediaDrawerOpen(true));
    }
  }, [initialOpenMediaDrawer]);

  const loadHealth = useCallback(async (showToast = false) => {
    setIsLoadingHealth(true);
    try {
      const configured = isSupabaseConfigured();
      if (!configured) {
        setSnapshot({
          supabaseConfigured: false,
          sessionActive: false,
          sessionEmail: null,
          activeHubs: 0,
          activeCategories: 0,
          activePlans: 0,
          pendingModerationTotal: 0,
          checkedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
        });
        return;
      }

      const [
        sessionRes,
        hubsRes,
        catsRes,
        plansRes,
        pendingListingsRes,
        pendingPartnersRes,
      ] = await Promise.all([
        supabase.auth.getSession(),
        supabase
          .from('service_hubs')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'active'),
        supabase
          .from('categories')
          .select('id', { count: 'exact', head: true })
          .eq('is_active', true),
        supabase
          .from('subscription_plans')
          .select('id', { count: 'exact', head: true })
          .eq('is_active', true),
        supabase
          .from('listings')
          .select('id', { count: 'exact', head: true })
          .in('status', ['pending', 'pending_verification', 'submitted']),
        supabase
          .from('partner_applications')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending'),
      ]);

      const activeSession = sessionRes.data.session;
      setSnapshot({
        supabaseConfigured: true,
        sessionActive: Boolean(activeSession?.user),
        sessionEmail: activeSession?.user?.email ?? user?.email ?? null,
        activeHubs: hubsRes.count ?? 0,
        activeCategories: catsRes.count ?? 0,
        activePlans: plansRes.count ?? 0,
        pendingModerationTotal:
          (pendingListingsRes.count ?? 0) + (pendingPartnersRes.count ?? 0),
        checkedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
      });

      if (showToast) {
        notify('info', 'System health diagnostics refreshed.');
      }
    } catch (err) {
      notify(
        'error',
        err instanceof Error
          ? err.message
          : 'Failed to run system health diagnostics.'
      );
    } finally {
      setIsLoadingHealth(false);
    }
  }, [notify, user]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadHealth(false);
    });
  }, [loadHealth]);

  const handleRunPodPurge = async () => {
    const ok = await confirm({
      title: 'Run 48-Hour Private POD Purge Now?',
      description:
        'Permanently deletes expired Proof-of-Delivery images older than 48 hours from private Supabase Storage while preserving active disputes.',
      caution: 'Deleted POD objects cannot be recovered once purged.',
      confirmLabel: 'Run POD Purge',
      variant: 'warning',
    });
    if (!ok) return;

    setIsPurgingPod(true);
    setAppStatus('saving', 'Running 48h POD purge…');
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token || '';
      const res = await fetch('/api/pick-n-drop/purge-pods', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      const data = (await res.json().catch(() => ({}))) as {
        purged_count?: number;
        error?: string;
      };
      if (!res.ok || data.error) {
        throw new Error(data.error || `Purge request failed (${res.status}).`);
      }
      const count = Number(data.purged_count || 0);
      notify(
        'success',
        count > 0
          ? `Purged ${count} expired POD image${count === 1 ? '' : 's'} older than 48h.`
          : '48h POD purge check complete — no expired POD objects due.'
      );
      setAppStatus('success', 'POD purge completed');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to trigger POD purge.';
      setAppStatus('error', msg);
      notify('error', msg);
    } finally {
      setIsPurgingPod(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="audit-and-health-subtab">
      {/* System Health Diagnostic Strip */}
      <section className="space-y-3.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ps-border)] pb-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                System Diagnostics &amp; Runtime Health
              </h2>
              {snapshot?.checkedAt && (
                <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--ps-text-muted)]">
                  Checked {snapshot.checkedAt}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--ps-text-muted)]">
              Live Supabase runtime status, session health, core catalog counts, and storage hygiene controls.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMediaDrawerOpen(true)}
              data-testid="open-media-custody-drawer-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <HardDrive className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Media &amp; Custody</span>
            </button>
            <button
              type="button"
              disabled={isPurgingPod}
              onClick={() => void handleRunPodPurge()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-55 cursor-pointer"
            >
              {isPurgingPod ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              )}
              <span>Run 48h POD Purge</span>
            </button>
            <button
              type="button"
              disabled={isLoadingHealth}
              onClick={() => void loadHealth(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-55 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoadingHealth ? 'animate-spin' : ''}`}
              />
              <span>Run Refresh</span>
            </button>
          </div>
        </div>

        {/* Compact Diagnostic Cards */}
        {isLoadingHealth && !snapshot ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {[1, 2, 3, 4, 5].map((n) => (
              <div
                key={n}
                className="dd-shimmer h-20 w-full rounded-xl border border-[var(--ps-border)]"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {/* Supabase Config */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <span>Supabase Config</span>
                <Database className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              </div>
              <div className="flex items-center gap-1.5 text-xs font-bold">
                {snapshot?.supabaseConfigured ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Connected
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Unconfigured
                  </span>
                )}
              </div>
              <p className="truncate text-[10px] text-[var(--ps-text-muted)]">
                {snapshot?.sessionActive
                  ? `Session: ${snapshot.sessionEmail || 'Verified'}`
                  : 'No active session'}
              </p>
            </div>

            {/* Auth Safety */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <span>Demo Auth Flag</span>
                {demoAuthEnabled ? (
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                )}
              </div>
              <div
                className={`text-xs font-bold ${
                  demoAuthEnabled
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {demoAuthEnabled ? 'Enabled (Staging)' : 'Disabled · Safe'}
              </div>
              <p className="text-[10px] text-[var(--ps-text-muted)]">
                @supabase/ssr PKCE cookies
              </p>
            </div>

            {/* Active Hubs */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <span>Active Hubs</span>
                <Globe className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              </div>
              <div className="font-mono text-xl font-extrabold tabular-nums text-[var(--ps-text)]">
                {snapshot?.activeHubs ?? 0}
              </div>
              <p className="text-[10px] text-[var(--ps-text-muted)]">
                service_hubs live
              </p>
            </div>

            {/* Active Categories */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <span>Active Categories</span>
                <FolderTree className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              </div>
              <div className="font-mono text-xl font-extrabold tabular-nums text-[var(--ps-text)]">
                {snapshot?.activeCategories ?? 0}
              </div>
              <p className="text-[10px] text-[var(--ps-text-muted)]">
                L1–L3 taxonomy nodes
              </p>
            </div>

            {/* Active Plans */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <span>Active Plans</span>
                <BadgePercent className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              </div>
              <div className="font-mono text-xl font-extrabold tabular-nums text-[var(--ps-text)]">
                {snapshot?.activePlans ?? 0}
              </div>
              <p className="text-[10px] text-[var(--ps-text-muted)]">
                {snapshot?.pendingModerationTotal ?? 0} pending moderation
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Immutable Audit Trail */}
      <AuditLogsViewer />

      {/* Slide-Over Media & Custody Hygiene Drawer (preserves LooseEndsAndMediaTab) */}
      {isHydrated &&
        createPortal(
          <AnimatePresence>
            {mediaDrawerOpen && (
              <div
                className="fixed inset-0 z-[95] flex justify-end overscroll-none"
                role="dialog"
                aria-modal="true"
                aria-label="Media assets and custody hygiene"
                data-scroll-lock="true"
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  onClick={closeMediaDrawer}
                  onWheel={(e) => e.preventDefault()}
                  className="fixed inset-0 bg-black/50 backdrop-blur-[2px] touch-none"
                />
                <motion.aside
                  initial={{ x: '100%' }}
                  animate={{ x: 0 }}
                  exit={{ x: '100%' }}
                  transition={{ type: 'spring', damping: 32, stiffness: 320 }}
                  className="relative z-10 flex h-full w-full max-w-3xl flex-col border-l border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overscroll-contain"
                >
                  <div className="flex items-center justify-between gap-3 border-b border-[var(--ps-border)] px-4 py-3.5 sm:px-5">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[var(--ps-text)]">
                        Media Hygiene, Custody &amp; Loose Ends
                      </h3>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        Inspect orphan drafts, archived listings in custody, and suspended staff assignments.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={closeMediaDrawer}
                      aria-label="Close media and custody drawer"
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
                    <LooseEndsAndMediaTab />
                  </div>
                </motion.aside>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {confirmDialog}
    </div>
  );
}
