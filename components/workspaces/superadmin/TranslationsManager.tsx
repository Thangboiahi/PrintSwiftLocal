'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Globe2,
  Languages,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import {
  deleteTranslationKeyGroup,
  fetchAllTranslationEntries,
  upsertTranslationKeyGroup,
  type SupportedLocale,
  type TranslationMatrixEntry,
} from '@/lib/supabase/translations';

export interface TranslationsManagerProps {
  canManageTranslations?: boolean;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

type CompletenessFilter =
  | 'all'
  | 'remote'
  | 'static'
  | 'missing_paite'
  | 'missing_lus';

interface TranslationDraft {
  isNew: boolean;
  namespace: string;
  key: string;
  values: Record<SupportedLocale, string>;
}

const PAGE_SIZE = 40;

export function TranslationsManager({
  canManageTranslations = true,
  onNotice,
}: TranslationsManagerProps) {
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [entries, setEntries] = useState<TranslationMatrixEntry[]>([]);
  const [dataSource, setDataSource] = useState<'supabase' | 'fallback'>('fallback');
  const [isLoading, setIsLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Filters & pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [namespaceFilter, setNamespaceFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<CompletenessFilter>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<TranslationDraft>({
    isNew: true,
    namespace: 'common',
    key: '',
    values: { en: '', paite: '', lus: '' },
  });
  const [initialSnapshot, setInitialSnapshot] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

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

  const loadTranslations = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetchAllTranslationEntries();
      setEntries(res.entries);
      setDataSource(res.source);
      if (res.error) {
        notify(
          'info',
          `Showing local translation baseline (remote table unavailable: ${res.error}).`
        );
      }
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to load translations.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadTranslations();
    });
  }, [loadTranslations]);

  const namespaces = useMemo(() => {
    const set = new Set<string>();
    for (const item of entries) {
      if (item.namespace) set.add(item.namespace);
    }
    return Array.from(set).sort();
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (namespaceFilter !== 'all' && entry.namespace !== namespaceFilter) {
        return false;
      }
      if (statusFilter === 'remote' && entry.source === 'static') return false;
      if (statusFilter === 'static' && entry.source !== 'static') return false;
      if (statusFilter === 'missing_paite' && entry.values.paite.trim()) {
        return false;
      }
      if (statusFilter === 'missing_lus' && entry.values.lus.trim()) {
        return false;
      }
      if (!q) return true;
      return (
        entry.namespace.toLowerCase().includes(q) ||
        entry.key.toLowerCase().includes(q) ||
        `${entry.namespace}.${entry.key}`.toLowerCase().includes(q) ||
        entry.values.en.toLowerCase().includes(q) ||
        entry.values.paite.toLowerCase().includes(q) ||
        entry.values.lus.toLowerCase().includes(q)
      );
    });
  }, [entries, searchQuery, namespaceFilter, statusFilter]);

  const pagedEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount]
  );

  const openCreateModal = () => {
    const next: TranslationDraft = {
      isNew: true,
      namespace: namespaceFilter !== 'all' ? namespaceFilter : 'common',
      key: '',
      values: { en: '', paite: '', lus: '' },
    };
    setDraft(next);
    setInitialSnapshot(JSON.stringify(next));
    setTouched({});
    setSubmitAttempted(false);
    setModalOpen(true);
  };

  const openEditModal = (entry: TranslationMatrixEntry) => {
    const next: TranslationDraft = {
      isNew: false,
      namespace: entry.namespace,
      key: entry.key,
      values: {
        en: entry.values.en || '',
        paite: entry.values.paite || '',
        lus: entry.values.lus || '',
      },
    };
    setDraft(next);
    setInitialSnapshot(JSON.stringify(next));
    setTouched({});
    setSubmitAttempted(false);
    setModalOpen(true);
  };

  const validationErrors = useMemo(() => {
    const errs: { namespace?: string; key?: string; en?: string } = {};
    if (!draft.namespace.trim()) errs.namespace = 'Namespace is required.';
    if (!draft.key.trim()) {
      errs.key = 'Translation key is required.';
    } else if (!/^[a-zA-Z0-9_.-]+$/.test(draft.key.trim())) {
      errs.key = 'Use letters, numbers, underscores, dots, or hyphens only.';
    }
    if (!draft.values.en.trim()) {
      errs.en = 'English (EN) copy is required.';
    }
    return errs;
  }, [draft]);

  const validationSummary = useMemo(() => {
    const list: string[] = [];
    if (validationErrors.namespace) list.push(validationErrors.namespace);
    if (validationErrors.key) list.push(validationErrors.key);
    if (validationErrors.en) list.push(validationErrors.en);
    return list;
  }, [validationErrors]);

  const handleSaveTranslation = async () => {
    setSubmitAttempted(true);
    if (!canManageTranslations) {
      notify('error', 'Only Super Admins can edit over-the-air translations.');
      return;
    }
    if (validationSummary.length > 0) return;

    const ns = draft.namespace.trim();
    const k = draft.key.trim();

    setIsSubmitting(true);
    setAppStatus('saving', `Saving ${ns}.${k}…`);
    try {
      const res = await upsertTranslationKeyGroup({
        namespace: ns,
        key: k,
        values: {
          en: draft.values.en.trim(),
          paite: draft.values.paite.trim(),
          lus: draft.values.lus.trim(),
        },
      });
      if (!res.ok) {
        throw new Error(res.error || `Failed to persist ${ns}.${k}.`);
      }

      setModalOpen(false);
      await loadTranslations();
      setAppStatus('success', 'Translation saved');
      notify(
        'success',
        `Saved over-the-air copy for "${ns}.${k}" across EN, Paite & Mizo.`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to save translation.';
      setAppStatus('error', msg);
      notify('error', msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteTranslation = async (entry: TranslationMatrixEntry) => {
    if (!canManageTranslations) {
      notify('error', 'Only Super Admins can remove translation overrides.');
      return;
    }

    const ok = await confirm({
      title: `Remove "${entry.namespace}.${entry.key}"?`,
      description:
        'Deletes the over-the-air override rows from public.translations across EN, Paite, and Mizo. Static baseline keys (if present) revert to their default copy.',
      confirmLabel: 'Delete Key Override',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyId(entry.id);
    try {
      const res = await deleteTranslationKeyGroup(entry.namespace, entry.key);
      if (!res.ok) {
        throw new Error(res.error || 'Failed to delete translation key.');
      }
      await loadTranslations();
      notify('info', `Removed translation key "${entry.namespace}.${entry.key}".`);
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to delete translation key.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const isDirty = JSON.stringify(draft) !== initialSnapshot;

  return (
    <div className="space-y-4" data-testid="translations-manager">
      {/* Top Bar */}
      <div className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Languages className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                Over-the-Air Translations (EN / Paite / Mizo)
              </h2>
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-text-muted)]">
                <Globe2 className="h-3 w-3 text-[var(--ps-accent)]" />
                {dataSource === 'supabase' ? 'Live Supabase' : 'Static Baseline'} ·{' '}
                {entries.length} keys
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Update UI copy across English, Paite, and Mizo (Mizo ṭawng) via{' '}
              <code className="font-mono">public.translations</code> with automatic English fallback.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadTranslations()}
              disabled={isLoading}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-55 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            {canManageTranslations && (
              <button
                type="button"
                onClick={openCreateModal}
                data-testid="add-translation-key-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>Add Key</span>
              </button>
            )}
          </div>
        </div>

        {/* Search & Filter Row */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <div className="relative sm:col-span-6">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              placeholder="Search namespace, key, English, Paite, or Mizo text…"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-9 text-xs text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear translation search"
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="sm:col-span-3">
            <CustomSelectModal
              label="Namespace"
              hideLabel
              value={namespaceFilter}
              onChange={(val) => {
                setNamespaceFilter(val);
                setVisibleCount(PAGE_SIZE);
              }}
              options={[
                { value: 'all', label: `All Namespaces (${namespaces.length})` },
                ...namespaces.map((ns) => ({ value: ns, label: ns })),
              ]}
            />
          </div>

          <div className="sm:col-span-3">
            <CustomSelectModal
              label="Filter"
              hideLabel
              value={statusFilter}
              onChange={(val) => {
                setStatusFilter(val as CompletenessFilter);
                setVisibleCount(PAGE_SIZE);
              }}
              options={[
                { value: 'all', label: 'All Keys' },
                { value: 'remote', label: 'Live Overrides Only' },
                { value: 'static', label: 'Static Baseline Only' },
                { value: 'missing_paite', label: 'Missing Paite' },
                { value: 'missing_lus', label: 'Missing Mizo' },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Preview-First Translation Cards */}
      {isLoading ? (
        <div
          className="grid grid-cols-1 gap-3 md:grid-cols-2"
          aria-busy="true"
          aria-label="Loading translations"
        >
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="dd-shimmer h-36 w-full rounded-2xl border border-[var(--ps-border)]"
            />
          ))}
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center">
          <Languages className="mx-auto h-7 w-7 text-[var(--ps-text-muted)] opacity-60" />
          <p className="mt-2 text-xs font-bold text-[var(--ps-text)]">
            No translation keys match your filters
          </p>
          <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
            Try clearing your search or switching the namespace/status filter back to All.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {pagedEntries.map((entry) => {
              const isBusy = busyId === entry.id;
              return (
                <article
                  key={entry.id}
                  data-testid={`translation-card-${entry.namespace}-${entry.key}`}
                  className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 transition hover:border-[var(--ps-accent)]/40"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--ps-accent)]">
                            {entry.namespace}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                              entry.source === 'supabase'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : entry.source === 'merged'
                                  ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                  : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {entry.source}
                          </span>
                        </div>
                        <code className="mt-1 block truncate font-mono text-xs font-bold text-[var(--ps-text)]">
                          {entry.key}
                        </code>
                      </div>

                      {canManageTranslations && (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditModal(entry)}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer disabled:opacity-55"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            <span>Edit</span>
                          </button>
                          {entry.source !== 'static' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteTranslation(entry)}
                              aria-label={`Delete ${entry.namespace}.${entry.key}`}
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 dark:text-rose-400 cursor-pointer disabled:opacity-55"
                            >
                              {isBusy ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Trash2 className="h-4 w-4" />
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs">
                      <div className="flex items-start gap-2">
                        <span className="mt-0.5 w-11 shrink-0 font-mono text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                          EN
                        </span>
                        <span className="line-clamp-2 text-[var(--ps-text)]">
                          {entry.values.en || '—'}
                        </span>
                      </div>
                      <div className="flex items-start gap-2">
                        <span className="mt-0.5 w-11 shrink-0 font-mono text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                          PAITE
                        </span>
                        <span
                          className={`line-clamp-1 ${
                            entry.values.paite
                              ? 'text-[var(--ps-text)]'
                              : 'italic text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {entry.values.paite || 'Not translated'}
                        </span>
                      </div>
                      <div className="flex items-start gap-2">
                        <span className="mt-0.5 w-11 shrink-0 font-mono text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                          MIZO
                        </span>
                        <span
                          className={`line-clamp-1 ${
                            entry.values.lus
                              ? 'text-[var(--ps-text)]'
                              : 'italic text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {entry.values.lus || 'Not translated'}
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {filteredEntries.length > visibleCount && (
            <div className="flex items-center justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
              >
                <span>
                  Load More ({pagedEntries.length} of {filteredEntries.length})
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Translation Modal */}
      <FormModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          draft.isNew
            ? 'Add Translation Key'
            : `Edit ${draft.namespace}.${draft.key}`
        }
        subtitle="Upserts EN, Paite, and Mizo rows into public.translations via Super Admin RLS."
        isDirty={isDirty}
        isValid={validationSummary.length === 0}
        validationSummary={submitAttempted ? validationSummary : []}
        onSubmitAttempt={() => setSubmitAttempted(true)}
        maxWidthClassName="max-w-xl"
        onSubmit={handleSaveTranslation}
        isSubmitting={isSubmitting}
        submitLabel={draft.isNew ? 'Create Key' : 'Save Translations'}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                Namespace *
              </label>
              <input
                type="text"
                disabled={!draft.isNew}
                list="translation-namespace-suggestions"
                value={draft.namespace}
                onChange={(e) => {
                  setTouched((t) => ({ ...t, namespace: true }));
                  setDraft((p) => ({ ...p, namespace: e.target.value }));
                }}
                onBlur={() => setTouched((t) => ({ ...t, namespace: true }))}
                placeholder="e.g. common, nav, explore"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] disabled:opacity-65"
              />
              <datalist id="translation-namespace-suggestions">
                {namespaces.map((ns) => (
                  <option key={ns} value={ns} />
                ))}
              </datalist>
              {(touched.namespace || submitAttempted) &&
                validationErrors.namespace && (
                  <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {validationErrors.namespace}
                  </p>
                )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                Key *
              </label>
              <input
                type="text"
                disabled={!draft.isNew}
                value={draft.key}
                onChange={(e) => {
                  setTouched((t) => ({ ...t, key: true }));
                  setDraft((p) => ({ ...p, key: e.target.value }));
                }}
                onBlur={() => setTouched((t) => ({ ...t, key: true }))}
                placeholder="e.g. searchPlaceholder"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] disabled:opacity-65"
              />
              {(touched.key || submitAttempted) && validationErrors.key && (
                <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  {validationErrors.key}
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
              English (EN) *
            </label>
            <textarea
              rows={2}
              value={draft.values.en}
              onChange={(e) => {
                setTouched((t) => ({ ...t, en: true }));
                setDraft((p) => ({
                  ...p,
                  values: { ...p.values, en: e.target.value },
                }));
              }}
              onBlur={() => setTouched((t) => ({ ...t, en: true }))}
              placeholder="Primary English text…"
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)]"
            />
            {(touched.en || submitAttempted) && validationErrors.en && (
              <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {validationErrors.en}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
              Paite — Paite Pau (PAITE)
            </label>
            <textarea
              rows={2}
              value={draft.values.paite}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  values: { ...p.values, paite: e.target.value },
                }))
              }
              placeholder="Paite localized copy…"
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)]"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
              Mizo — Mizo ṭawng (LUS)
            </label>
            <textarea
              rows={2}
              value={draft.values.lus}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  values: { ...p.values, lus: e.target.value },
                }))
              }
              placeholder="Mizo ṭawng localized copy…"
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)]"
            />
          </div>
        </div>
      </FormModal>

      {confirmDialog}
    </div>
  );
}
