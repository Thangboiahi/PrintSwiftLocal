'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  Check,
  ChevronRight,
  Copy,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Shield,
  X,
} from 'lucide-react';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export interface AuditLogRow {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  workspace: string | null;
  action: string;
  target_table: string | null;
  target_id: string | null;
  target_name: string | null;
  details: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface AuditLogsViewerProps {
  className?: string;
}

const AUDIT_PAGE_SIZE = 50;

function formatAuditTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export function AuditLogsViewer({ className = '' }: AuditLogsViewerProps) {
  const isHydrated = useHydrated();
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  const [search, setSearch] = useState('');
  const [tableFilter, setTableFilter] = useState<string>('all');
  const [actionFilter, setActionFilter] = useState<string>('all');

  const [selectedRow, setSelectedRow] = useState<AuditLogRow | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const closeDrawer = useCallback(() => {
    setSelectedRow(null);
  }, []);

  useModalLock(Boolean(selectedRow), closeDrawer);

  const fetchPage = useCallback(
    async (offset: number, mode: 'initial' | 'refresh' | 'more') => {
      if (!isSupabaseConfigured()) {
        setIsLoading(false);
        setIsRefreshing(false);
        setIsLoadingMore(false);
        return;
      }

      if (mode === 'initial') setIsLoading(true);
      else if (mode === 'refresh') setIsRefreshing(true);
      else setIsLoadingMore(true);

      try {
        const { data, error } = await supabase
          .from('audit_logs')
          .select(
            'id, actor_id, actor_name, actor_role, workspace, action, target_table, target_id, target_name, details, metadata, created_at'
          )
          .order('created_at', { ascending: false })
          .range(offset, offset + AUDIT_PAGE_SIZE - 1);

        if (error) {
          throw new Error(error.message);
        }

        const fetched = (data || []) as AuditLogRow[];
        setHasMore(fetched.length === AUDIT_PAGE_SIZE);
        if (mode === 'more') {
          setLogs((prev) => {
            const seen = new Set(prev.map((r) => r.id));
            const uniqueNext = fetched.filter((r) => !seen.has(r.id));
            return [...prev, ...uniqueNext];
          });
        } else {
          setLogs(fetched);
        }
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : 'Failed to load immutable audit logs.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
        setIsLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    queueMicrotask(() => {
      void fetchPage(0, 'initial');
    });
  }, [fetchPage]);

  const availableTables = useMemo(() => {
    const set = new Set<string>();
    for (const row of logs) {
      if (row.target_table) set.add(row.target_table);
    }
    return Array.from(set).sort();
  }, [logs]);

  const availableActions = useMemo(() => {
    const set = new Set<string>();
    for (const row of logs) {
      if (row.action) set.add(row.action);
    }
    return Array.from(set).sort();
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((row) => {
      if (tableFilter !== 'all' && row.target_table !== tableFilter) {
        return false;
      }
      if (actionFilter !== 'all' && row.action !== actionFilter) {
        return false;
      }
      if (!q) return true;
      const metaStr = row.metadata
        ? JSON.stringify(row.metadata).toLowerCase()
        : '';
      return (
        row.action.toLowerCase().includes(q) ||
        (row.target_table || '').toLowerCase().includes(q) ||
        (row.target_id || '').toLowerCase().includes(q) ||
        (row.target_name || '').toLowerCase().includes(q) ||
        (row.actor_role || '').toLowerCase().includes(q) ||
        (row.actor_name || '').toLowerCase().includes(q) ||
        (row.actor_id || '').toLowerCase().includes(q) ||
        (row.workspace || '').toLowerCase().includes(q) ||
        (row.details || '').toLowerCase().includes(q) ||
        metaStr.includes(q)
      );
    });
  }, [logs, search, tableFilter, actionFilter]);

  const handleCopyJson = async (row: AuditLogRow) => {
    const payload = JSON.stringify(
      {
        id: row.id,
        created_at: row.created_at,
        action: row.action,
        workspace: row.workspace,
        actor_role: row.actor_role,
        actor_name: row.actor_name,
        actor_id: row.actor_id,
        target_table: row.target_table,
        target_id: row.target_id,
        target_name: row.target_name,
        details: row.details,
        metadata: row.metadata ?? {},
      },
      null,
      2
    );
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedId(row.id);
      toast.success('Audit event JSON copied to clipboard.');
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === row.id ? null : curr));
      }, 1800);
    } catch {
      toast.error('Clipboard access was denied by the browser.');
    }
  };

  return (
    <section
      data-testid="superadmin-audit-logs-viewer"
      className={`space-y-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 ${className}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ps-border)] pb-3.5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <h2 className="text-sm font-bold text-[var(--ps-text)]">
              Immutable Audit Trail
            </h2>
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              <Lock className="h-2.5 w-2.5" />
              Append-Only · {logs.length} loaded
            </span>
          </div>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Live events from <code className="font-mono">public.audit_logs</code>. Tap any card to inspect the full JSON payload.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchPage(0, 'refresh')}
          disabled={isLoading || isRefreshing}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-55 cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* Search & Filter Dropdowns */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="relative sm:col-span-6">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search action, table, actor, target, or JSON metadata…"
            className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-9 text-xs text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear audit search"
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="sm:col-span-3">
          <CustomSelectModal
            label="Action"
            hideLabel
            value={actionFilter}
            onChange={setActionFilter}
            options={[
              { value: 'all', label: `All Actions (${availableActions.length})` },
              ...availableActions.map((act) => ({ value: act, label: act })),
            ]}
          />
        </div>

        <div className="sm:col-span-3">
          <CustomSelectModal
            label="Entity / Table"
            hideLabel
            value={tableFilter}
            onChange={setTableFilter}
            options={[
              { value: 'all', label: `All Tables (${availableTables.length})` },
              ...availableTables.map((tbl) => ({ value: tbl, label: tbl })),
            ]}
          />
        </div>
      </div>

      {/* Compact Responsive Preview Cards (Zero Wide Overflowing Tables) */}
      {isLoading ? (
        <div
          className="space-y-2.5"
          aria-busy="true"
          aria-label="Loading audit logs"
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <div
              key={n}
              className="dd-shimmer h-20 w-full rounded-xl border border-[var(--ps-border)]"
            />
          ))}
        </div>
      ) : filteredLogs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-8 text-center">
          <Shield className="mx-auto h-6 w-6 text-[var(--ps-text-muted)] opacity-60" />
          <p className="mt-2 text-xs font-semibold text-[var(--ps-text)]">
            {logs.length === 0
              ? 'No audit events recorded yet'
              : 'No audit events match your current filters'}
          </p>
          <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
            {logs.length === 0
              ? 'Role promotions, configuration updates, and moderated actions appear here automatically.'
              : 'Try clearing the search input or resetting Action / Table filters.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredLogs.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => setSelectedRow(row)}
              data-testid={`audit-log-card-${row.id}`}
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 text-left transition hover:border-[var(--ps-accent)]/60 hover:bg-[var(--ps-surface-alt)]/40 cursor-pointer"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--ps-text)]">
                      {row.action}
                    </span>
                    {row.target_table && (
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-accent)]">
                        {row.target_table}
                      </span>
                    )}
                    {row.workspace && (
                      <span className="rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-semibold uppercase text-[var(--ps-text-muted)]">
                        {row.workspace}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[var(--ps-text-muted)]">
                    <span className="inline-flex items-center gap-1">
                      <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[var(--ps-text)]">
                        {row.actor_role || 'system'}
                      </span>
                      <span className="truncate max-w-[180px] text-[var(--ps-text)]">
                        {row.actor_name ||
                          (row.actor_id ? `${row.actor_id.slice(0, 8)}…` : 'System')}
                      </span>
                    </span>
                    {(row.target_name || row.target_id) && (
                      <span className="truncate max-w-[220px] font-mono text-[11px]">
                        Target: {row.target_name || `#${row.target_id?.slice(0, 12)}`}
                      </span>
                    )}
                  </div>

                  {row.details && (
                    <p className="line-clamp-1 text-[11px] text-[var(--ps-text-muted)]">
                      {row.details}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <span className="font-mono text-[10px] tabular-nums text-[var(--ps-text-muted)] whitespace-nowrap">
                    {formatAuditTimestamp(row.created_at)}
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--ps-accent)]">
                    <span>Inspect</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </div>
            </button>
          ))}

          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={isLoadingMore}
                onClick={() => void fetchPage(logs.length, 'more')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-55 cursor-pointer"
              >
                {isLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Load More Events</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Slide-Over Audit Event Detail Drawer (useModalLock protected) */}
      {isHydrated &&
        createPortal(
          <AnimatePresence>
            {selectedRow && (
              <div
                className="fixed inset-0 z-[95] flex justify-end overscroll-none"
                role="dialog"
                aria-modal="true"
                aria-label="Audit event JSON detail"
                data-scroll-lock="true"
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  onClick={closeDrawer}
                  onWheel={(e) => e.preventDefault()}
                  className="fixed inset-0 bg-black/50 backdrop-blur-[2px] touch-none"
                />
                <motion.aside
                  initial={{ x: '100%' }}
                  animate={{ x: 0 }}
                  exit={{ x: '100%' }}
                  transition={{ type: 'spring', damping: 32, stiffness: 320 }}
                  className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overscroll-contain"
                >
                  <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] px-4 py-3.5 sm:px-5">
                    <div className="min-w-0">
                      <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--ps-accent)]">
                        {selectedRow.action}
                      </span>
                      <p className="mt-1 font-mono text-[11px] text-[var(--ps-text-muted)]">
                        {formatAuditTimestamp(selectedRow.created_at)}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyJson(selectedRow)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
                      >
                        {copiedId === selectedRow.id ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {copiedId === selectedRow.id ? 'Copied' : 'Copy JSON'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={closeDrawer}
                        aria-label="Close audit detail drawer"
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Actor
                        </div>
                        <div className="mt-1 font-semibold text-[var(--ps-text)]">
                          {selectedRow.actor_name || selectedRow.actor_role || 'System'}
                        </div>
                        {selectedRow.actor_id && (
                          <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--ps-text-muted)]">
                            {selectedRow.actor_id}
                          </div>
                        )}
                      </div>

                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Target Entity
                        </div>
                        <div className="mt-1 font-mono font-semibold text-[var(--ps-text)]">
                          {selectedRow.target_table || '—'}
                        </div>
                        {(selectedRow.target_name || selectedRow.target_id) && (
                          <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--ps-text-muted)]">
                            {selectedRow.target_name || selectedRow.target_id}
                          </div>
                        )}
                      </div>
                    </div>

                    {selectedRow.details && (
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Event Details
                        </div>
                        <p className="mt-1 text-xs text-[var(--ps-text)]">
                          {selectedRow.details}
                        </p>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Formatted JSON Payload &amp; Metadata
                      </div>
                      <pre className="max-h-[420px] overflow-auto rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 font-mono text-[11px] leading-relaxed text-[var(--ps-text)]">
                        {JSON.stringify(
                          {
                            id: selectedRow.id,
                            created_at: selectedRow.created_at,
                            action: selectedRow.action,
                            workspace: selectedRow.workspace,
                            actor_role: selectedRow.actor_role,
                            actor_id: selectedRow.actor_id,
                            target_table: selectedRow.target_table,
                            target_id: selectedRow.target_id,
                            target_name: selectedRow.target_name,
                            metadata: selectedRow.metadata ?? {},
                          },
                          null,
                          2
                        )}
                      </pre>
                    </div>
                  </div>
                </motion.aside>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </section>
  );
}

export default AuditLogsViewer;
