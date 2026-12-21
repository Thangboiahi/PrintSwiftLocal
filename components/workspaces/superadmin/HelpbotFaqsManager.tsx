'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowDown,
  ArrowUp,
  Bot,
  GripVertical,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { FormModal } from '@/components/ui/FormModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { useTouchSafeSensors } from '@/components/ui/SortablePreview';
import { toast } from '@/components/ui/ToastProvider';
import type { HelpbotFaqRecord } from '@/lib/config/types';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

export interface HelpbotFaqsManagerProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

type StatusFilter = 'all' | 'active' | 'inactive';
type FaqLocale = 'all' | 'en' | 'lus' | 'paite';

const FAQ_LOCALE_OPTIONS = [
  { value: 'all', label: 'All Languages (Default)' },
  { value: 'en', label: 'English (en)' },
  { value: 'lus', label: 'Mizo (lus)' },
  { value: 'paite', label: 'Paite (paite)' },
];

function extractFaqLocale(keywords: string[]): {
  locale: FaqLocale;
  cleanKeywords: string[];
} {
  let locale: FaqLocale = 'all';
  const cleanKeywords: string[] = [];
  for (const kw of keywords) {
    const low = kw.trim().toLowerCase();
    if (low === 'lang:en') locale = 'en';
    else if (low === 'lang:lus' || low === 'lang:mizo') locale = 'lus';
    else if (low === 'lang:paite') locale = 'paite';
    else if (low) cleanKeywords.push(low);
  }
  return { locale, cleanKeywords };
}

interface FaqDraft {
  id: string | null;
  category: string;
  locale: FaqLocale;
  question: string;
  answer: string;
  keywords: string[];
  deep_link_url: string;
  sort_order: number;
  is_active: boolean;
}

const DEFAULT_FAQ_CATEGORIES = [
  'general',
  'payments',
  'pos_counter',
  'pick_n_drop',
  'vehicles',
  'venues',
  'listings',
  'bookings',
  'marketplace',
  'account',
];

function createEmptyFaqDraft(nextSortOrder: number): FaqDraft {
  return {
    id: null,
    category: 'general',
    locale: 'en',
    question: '',
    answer: '',
    keywords: [],
    deep_link_url: '',
    sort_order: nextSortOrder,
    is_active: true,
  };
}

interface SortableFaqCardProps {
  faq: HelpbotFaqRecord;
  index: number;
  total: number;
  canReorder: boolean;
  isBusy: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onToggleActive: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

function SortableFaqCard({
  faq,
  index,
  total,
  canReorder,
  isBusy,
  onMoveUp,
  onMoveDown,
  onToggleActive,
  onEdit,
  onDelete,
}: SortableFaqCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: faq.id, disabled: !canReorder });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 30 : undefined,
  };

  return (
    <article
      ref={setNodeRef}
      style={style}
      data-testid={`helpbot-faq-card-${faq.id}`}
      className={`rounded-2xl border bg-[var(--ps-surface)] p-4 transition ${
        isDragging
          ? 'border-[var(--ps-accent)] shadow-lg'
          : 'border-[var(--ps-border)] hover:border-[var(--ps-accent)]/40'
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          {canReorder && (
            <button
              type="button"
              {...attributes}
              {...listeners}
              aria-label={`Drag to reorder FAQ: ${faq.question}`}
              className="mt-0.5 inline-flex h-11 w-9 shrink-0 cursor-grab items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] active:cursor-grabbing touch-none"
            >
              <GripVertical className="h-4 w-4" />
            </button>
          )}

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide text-[var(--ps-accent)]">
                {faq.category || 'general'}
              </span>
              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ps-text-muted)]">
                #{index + 1}
              </span>
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                  faq.is_active
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                }`}
              >
                {faq.is_active ? 'Active' : 'Inactive'}
              </span>
              {faq.deep_link_url && (
                <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--ps-text-muted)]">
                  <Link2 className="h-2.5 w-2.5" />
                  <span className="max-w-[140px] truncate">{faq.deep_link_url}</span>
                </span>
              )}
            </div>

            <h3 className="text-sm font-bold text-[var(--ps-text)]">
              {faq.question}
            </h3>

            <p className="line-clamp-2 text-xs text-[var(--ps-text-muted)]">
              {faq.answer}
            </p>

            {faq.keywords.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                {faq.keywords.slice(0, 5).map((kw, kwIdx) => (
                  <span
                    key={`${faq.id}-kw-${kwIdx}`}
                    className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] text-[var(--ps-text-muted)]"
                  >
                    {kw}
                  </span>
                ))}
                {faq.keywords.length > 5 && (
                  <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                    +{faq.keywords.length - 5} more
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Action Strip */}
        <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
          {canReorder && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={index === 0 || isBusy}
                onClick={onMoveUp}
                aria-label="Move FAQ up"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-40 cursor-pointer"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={index === total - 1 || isBusy}
                onClick={onMoveDown}
                aria-label="Move FAQ down"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-40 cursor-pointer"
              >
                <ArrowDown className="h-4 w-4" />
              </button>
            </div>
          )}

          <button
            type="button"
            role="switch"
            aria-checked={faq.is_active}
            disabled={isBusy}
            onClick={onToggleActive}
            className={`inline-flex min-h-[44px] items-center rounded-xl border px-3 text-xs font-bold transition cursor-pointer disabled:opacity-55 ${
              faq.is_active
                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
            }`}
          >
            {isBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : faq.is_active ? (
              'Active'
            ) : (
              'Hidden'
            )}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onEdit}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer disabled:opacity-55"
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>Edit</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onDelete}
            aria-label={`Delete FAQ: ${faq.question}`}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 dark:text-rose-400 cursor-pointer disabled:opacity-55"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </article>
  );
}

export function HelpbotFaqsManager({ onNotice }: HelpbotFaqsManagerProps) {
  const { refreshConfig } = useAppConfig();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const sensors = useTouchSafeSensors();

  const [faqs, setFaqs] = useState<HelpbotFaqRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isReordering, setIsReordering] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<FaqDraft>(() => createEmptyFaqDraft(10));
  const [initialDraftSnapshot, setInitialDraftSnapshot] = useState('');
  const [keywordInput, setKeywordInput] = useState('');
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

  const loadFaqs = useCallback(async () => {
    setIsLoading(true);
    try {
      if (!isSupabaseConfigured()) {
        setFaqs([]);
        return;
      }
      const { data, error } = await supabase
        .from('helpbot_faqs')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('updated_at', { ascending: false });

      if (error) {
        throw new Error(error.message);
      }

      const normalized: HelpbotFaqRecord[] = (data || []).map((row) => ({
        id: String(row.id),
        category: String(row.category ?? 'general'),
        question: String(row.question ?? ''),
        answer: String(row.answer ?? ''),
        keywords: Array.isArray(row.keywords)
          ? row.keywords.map((k: unknown) => String(k)).filter(Boolean)
          : [],
        deep_link_url:
          typeof row.deep_link_url === 'string' && row.deep_link_url.trim()
            ? row.deep_link_url.trim()
            : null,
        sort_order: Number(row.sort_order ?? 100),
        is_active: Boolean(row.is_active),
        updated_at:
          typeof row.updated_at === 'string' ? row.updated_at : undefined,
      }));
      setFaqs(normalized);
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to load HelpBot FAQs.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadFaqs();
    });
  }, [loadFaqs]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_FAQ_CATEGORIES);
    for (const faq of faqs) {
      if (faq.category?.trim()) set.add(faq.category.trim().toLowerCase());
    }
    return Array.from(set).sort();
  }, [faqs]);

  const filteredFaqs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return faqs.filter((faq) => {
      if (statusFilter === 'active' && !faq.is_active) return false;
      if (statusFilter === 'inactive' && faq.is_active) return false;
      if (
        categoryFilter !== 'all' &&
        (faq.category || 'general').toLowerCase() !== categoryFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        faq.question.toLowerCase().includes(q) ||
        faq.answer.toLowerCase().includes(q) ||
        faq.category.toLowerCase().includes(q) ||
        faq.keywords.some((k) => k.toLowerCase().includes(q)) ||
        (faq.deep_link_url || '').toLowerCase().includes(q)
      );
    });
  }, [faqs, searchQuery, statusFilter, categoryFilter]);

  const canReorder =
    !searchQuery.trim() && statusFilter === 'all' && categoryFilter === 'all';

  const openCreateModal = () => {
    const maxSort = faqs.reduce(
      (max, f) => Math.max(max, Number(f.sort_order) || 0),
      0
    );
    const next = createEmptyFaqDraft(maxSort + 10);
    setDraft(next);
    setInitialDraftSnapshot(JSON.stringify(next));
    setKeywordInput('');
    setTouched({});
    setSubmitAttempted(false);
    setModalOpen(true);
  };

  const openEditModal = (faq: HelpbotFaqRecord) => {
    const { locale, cleanKeywords } = extractFaqLocale(faq.keywords);
    const next: FaqDraft = {
      id: faq.id,
      category: faq.category || 'general',
      locale,
      question: faq.question,
      answer: faq.answer,
      keywords: cleanKeywords,
      deep_link_url: faq.deep_link_url || '',
      sort_order: Number(faq.sort_order) || 0,
      is_active: faq.is_active,
    };
    setDraft(next);
    setInitialDraftSnapshot(JSON.stringify(next));
    setKeywordInput('');
    setTouched({});
    setSubmitAttempted(false);
    setModalOpen(true);
  };

  const validationErrors = useMemo(() => {
    const errs: { question?: string; answer?: string } = {};
    if (!draft.question.trim()) errs.question = 'Question is required.';
    if (!draft.answer.trim()) errs.answer = 'Answer is required.';
    return errs;
  }, [draft.question, draft.answer]);

  const validationSummary = useMemo(() => {
    const list: string[] = [];
    if (validationErrors.question) list.push(validationErrors.question);
    if (validationErrors.answer) list.push(validationErrors.answer);
    return list;
  }, [validationErrors]);

  const addKeywordsFromInput = (raw: string) => {
    const parts = raw
      .split(',')
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean);
    if (parts.length === 0) return;
    setDraft((prev) => {
      const merged = new Set(prev.keywords);
      parts.forEach((p) => merged.add(p));
      return { ...prev, keywords: Array.from(merged) };
    });
    setKeywordInput('');
  };

  const handleSaveFaq = async () => {
    setSubmitAttempted(true);
    if (validationSummary.length > 0) return;

    // Fold any un-committed keyword text before saving (plus optional lang:<locale> tag)
    const localeTag = draft.locale !== 'all' ? [`lang:${draft.locale}`] : [];
    const finalKeywords = Array.from(
      new Set([
        ...localeTag,
        ...draft.keywords
          .map((k) => k.trim().toLowerCase())
          .filter((k) => k && !k.startsWith('lang:')),
        ...keywordInput
          .split(',')
          .map((k) => k.trim().toLowerCase())
          .filter((k) => k && !k.startsWith('lang:')),
      ])
    );

    const payload = {
      category: draft.category.trim().toLowerCase() || 'general',
      question: draft.question.trim(),
      answer: draft.answer.trim(),
      keywords: finalKeywords,
      deep_link_url: draft.deep_link_url.trim() || null,
      sort_order: Number(draft.sort_order) || 0,
      is_active: draft.is_active,
      updated_at: new Date().toISOString(),
    };

    setIsSubmitting(true);
    setAppStatus('saving', draft.id ? 'Updating FAQ…' : 'Creating FAQ…');
    try {
      if (draft.id) {
        const { error } = await guardWrite(
          supabase
            .from('helpbot_faqs')
            .update(payload)
            .eq('id', draft.id)
            .select('id'),
          `Update HelpBot FAQ "${payload.question}"`
        );
        if (error) throw new Error(error.message);
        notify('success', 'HelpBot FAQ updated.');
      } else {
        const { error } = await guardWrite(
          supabase.from('helpbot_faqs').insert(payload).select('id'),
          `Create HelpBot FAQ "${payload.question}"`
        );
        if (error) throw new Error(error.message);
        notify('success', 'HelpBot FAQ added and published.');
      }
      setModalOpen(false);
      await Promise.all([loadFaqs(), refreshConfig(true)]);
      setAppStatus('success', 'FAQ saved');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to save HelpBot FAQ.';
      setAppStatus('error', msg);
      notify('error', msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleQuickToggleActive = async (faq: HelpbotFaqRecord) => {
    const nextActive = !faq.is_active;
    setBusyId(faq.id);
    setFaqs((prev) =>
      prev.map((item) =>
        item.id === faq.id ? { ...item, is_active: nextActive } : item
      )
    );
    try {
      const { error } = await guardWrite(
        supabase
          .from('helpbot_faqs')
          .update({
            is_active: nextActive,
            updated_at: new Date().toISOString(),
          })
          .eq('id', faq.id)
          .select('id'),
        `Toggle FAQ "${faq.question}"`
      );
      if (error) throw new Error(error.message);
      notify(
        'success',
        nextActive ? 'FAQ enabled in HelpBot.' : 'FAQ hidden from HelpBot.'
      );
      await refreshConfig(true);
    } catch (err) {
      setFaqs((prev) =>
        prev.map((item) =>
          item.id === faq.id ? { ...item, is_active: faq.is_active } : item
        )
      );
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to update FAQ status.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteFaq = async (faq: HelpbotFaqRecord) => {
    const ok = await confirm({
      title: 'Delete HelpBot FAQ?',
      description: `Remove "${faq.question}" permanently from the HelpBot knowledge base.`,
      confirmLabel: 'Delete FAQ',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyId(faq.id);
    try {
      const { error } = await guardWrite(
        supabase
          .from('helpbot_faqs')
          .delete()
          .eq('id', faq.id)
          .select('id'),
        `Delete FAQ "${faq.question}"`
      );
      if (error) throw new Error(error.message);
      setFaqs((prev) => prev.filter((item) => item.id !== faq.id));
      notify('info', 'HelpBot FAQ removed.');
      await refreshConfig(true);
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to delete FAQ.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const persistOrder = useCallback(
    async (reordered: HelpbotFaqRecord[]) => {
      const previous = faqs;
      const withOrders = reordered.map((item, idx) => ({
        ...item,
        sort_order: (idx + 1) * 10,
      }));
      setFaqs(withOrders);
      setIsReordering(true);

      const changed = withOrders.filter((row) => {
        const orig = previous.find((p) => p.id === row.id);
        return !orig || orig.sort_order !== row.sort_order;
      });
      if (changed.length === 0) {
        setIsReordering(false);
        return;
      }

      try {
        const results = await Promise.all(
          changed.map((row) =>
            guardWrite(
              supabase
                .from('helpbot_faqs')
                .update({
                  sort_order: row.sort_order,
                  updated_at: new Date().toISOString(),
                })
                .eq('id', row.id)
                .select('id'),
              `Reorder FAQ "${row.question}"`
            )
          )
        );
        const firstErr = results.find((r) => r.error)?.error;
        if (firstErr) throw new Error(firstErr.message);
        notify('success', 'HelpBot FAQ display order saved.');
        await refreshConfig(true);
      } catch (err) {
        setFaqs(previous);
        notify(
          'error',
          err instanceof Error ? err.message : 'Failed to save FAQ order.'
        );
      } finally {
        setIsReordering(false);
      }
    },
    [faqs, notify, refreshConfig]
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = faqs.findIndex((f) => f.id === active.id);
    const newIdx = faqs.findIndex((f) => f.id === over.id);
    if (oldIdx < 0 || newIdx < 0) return;
    void persistOrder(arrayMove(faqs, oldIdx, newIdx));
  };

  const handleMoveByOffset = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= faqs.length) return;
    void persistOrder(arrayMove(faqs, index, target));
  };

  const isDirty = JSON.stringify(draft) !== initialDraftSnapshot || Boolean(keywordInput.trim());

  return (
    <div className="space-y-4" data-testid="helpbot-faqs-manager">
      {/* Top Bar */}
      <div className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Bot className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                HelpBot FAQs
              </h2>
              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-text-muted)]">
                {faqs.filter((f) => f.is_active).length} active / {faqs.length} total
              </span>
              {isReordering && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-accent)]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Saving order…
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Drag cards or use arrows to control HelpBot answer priority. All edits sync live without redeployment.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadFaqs()}
              disabled={isLoading}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-55 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              data-testid="add-helpbot-faq-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Add FAQ</span>
            </button>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <div className="relative sm:col-span-6">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search question, answer, category, or keyword…"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-9 text-xs text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear FAQ search"
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="sm:col-span-3">
            <CustomSelectModal
              label="Status"
              hideLabel
              value={statusFilter}
              onChange={(val) => setStatusFilter(val as StatusFilter)}
              options={[
                { value: 'all', label: `All Status (${faqs.length})` },
                {
                  value: 'active',
                  label: `Active (${faqs.filter((f) => f.is_active).length})`,
                },
                {
                  value: 'inactive',
                  label: `Inactive (${faqs.filter((f) => !f.is_active).length})`,
                },
              ]}
            />
          </div>

          <div className="sm:col-span-3">
            <CustomSelectModal
              label="Category"
              hideLabel
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[
                { value: 'all', label: 'All Categories' },
                ...categoryOptions.map((cat) => ({
                  value: cat,
                  label: cat.replace(/_/g, ' '),
                })),
              ]}
            />
          </div>
        </div>
      </div>

      {/* Preview-First FAQ List */}
      {isLoading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading HelpBot FAQs">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="dd-shimmer h-28 w-full rounded-2xl border border-[var(--ps-border)]"
            />
          ))}
        </div>
      ) : filteredFaqs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center">
          <Bot className="mx-auto h-7 w-7 text-[var(--ps-text-muted)] opacity-60" />
          <p className="mt-2 text-xs font-bold text-[var(--ps-text)]">
            {faqs.length === 0
              ? 'No HelpBot FAQs configured yet'
              : 'No FAQs match your current filters'}
          </p>
          <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
            {faqs.length === 0
              ? 'Add your first Q&A entry so users get instant answers in the HelpBot assistant.'
              : 'Try clearing the search box or switching status/category back to All.'}
          </p>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={filteredFaqs.map((f) => f.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-2.5">
              {filteredFaqs.map((faq, idx) => (
                <SortableFaqCard
                  key={faq.id}
                  faq={faq}
                  index={idx}
                  total={filteredFaqs.length}
                  canReorder={canReorder}
                  isBusy={busyId === faq.id || isReordering}
                  onMoveUp={() => handleMoveByOffset(idx, -1)}
                  onMoveDown={() => handleMoveByOffset(idx, 1)}
                  onToggleActive={() => void handleQuickToggleActive(faq)}
                  onEdit={() => openEditModal(faq)}
                  onDelete={() => void handleDeleteFaq(faq)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}

      {/* Create / Edit FAQ Modal */}
      <FormModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={draft.id ? 'Edit HelpBot FAQ' : 'Add HelpBot FAQ'}
        subtitle="Publishes directly to the live HelpBot assistant across all user workspaces without redeployment."
        isDirty={isDirty}
        isValid={validationSummary.length === 0}
        validationSummary={submitAttempted ? validationSummary : []}
        onSubmitAttempt={() => setSubmitAttempted(true)}
        maxWidthClassName="max-w-xl"
        onSubmit={handleSaveFaq}
        isSubmitting={isSubmitting}
        submitLabel={draft.id ? 'Save FAQ' : 'Create FAQ'}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                Category / Intent
              </label>
              <input
                type="text"
                list="helpbot-faq-category-suggestions"
                value={draft.category}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, category: e.target.value }))
                }
                placeholder="e.g. payments, pick_n_drop, vehicles"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
              <datalist id="helpbot-faq-category-suggestions">
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                Deep Link URL (Optional)
              </label>
              <input
                type="text"
                value={draft.deep_link_url}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, deep_link_url: e.target.value }))
                }
                placeholder="/explore or /bookings"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
            </div>

            <div className="sm:col-span-2">
              <CustomSelectModal
                label="Language (English / Mizo / Paite)"
                value={draft.locale}
                onChange={(val) =>
                  setDraft((p) => ({ ...p, locale: val as FaqLocale }))
                }
                options={FAQ_LOCALE_OPTIONS}
                testId="helpbot-faq-locale-select"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
              Question *
            </label>
            <input
              type="text"
              value={draft.question}
              onChange={(e) => {
                setTouched((t) => ({ ...t, question: true }));
                setDraft((p) => ({ ...p, question: e.target.value }));
              }}
              onBlur={() => setTouched((t) => ({ ...t, question: true }))}
              placeholder="e.g. How do I pay for a vehicle booking?"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-medium text-[var(--ps-text)]"
            />
            {(touched.question || submitAttempted) && validationErrors.question && (
              <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {validationErrors.question}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
              Answer *
            </label>
            <textarea
              rows={4}
              value={draft.answer}
              onChange={(e) => {
                setTouched((t) => ({ ...t, answer: true }));
                setDraft((p) => ({ ...p, answer: e.target.value }));
              }}
              onBlur={() => setTouched((t) => ({ ...t, answer: true }))}
              placeholder="Concise, helpful answer displayed by the HelpBot assistant…"
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)]"
            />
            {(touched.answer || submitAttempted) && validationErrors.answer && (
              <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {validationErrors.answer}
              </p>
            )}
            <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
              Policy reference: Standard UTRs are verified by Super Admins or permitted Hub Managers; only Super Admins issue refunds; Pick N Drop &amp; vehicle Protected UPI (15% commission) is released by Mediators, Hub Managers, or Admins; venue check-in OTP moves Protected UPI Locked → Eligible (5 attempts / 15-min lockout); POS sales use no OTP or Protected UPI; bus tickets board via the passenger&apos;s 4-digit Boarding OTP once Confirmed.
            </p>
          </div>

          {/* Keywords Chip Builder */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Matching Keywords
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={keywordInput}
                onChange={(e) => setKeywordInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    addKeywordsFromInput(keywordInput);
                  }
                }}
                placeholder="Type keyword(s) and press Enter (e.g. upi, refund, fare)"
                className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
              <button
                type="button"
                onClick={() => addKeywordsFromInput(keywordInput)}
                className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
              >
                Add
              </button>
            </div>
            {draft.keywords.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {draft.keywords.map((kw, idx) => (
                  <span
                    key={`draft-kw-${idx}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-xs text-[var(--ps-text)]"
                  >
                    <span>{kw}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((p) => ({
                          ...p,
                          keywords: p.keywords.filter((_, i) => i !== idx),
                        }))
                      }
                      aria-label={`Remove keyword ${kw}`}
                      className="text-[var(--ps-text-muted)] hover:text-rose-500 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
            <div>
              <p className="text-xs font-bold text-[var(--ps-text)]">
                Published in HelpBot
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Inactive FAQs remain saved here but are hidden from users.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={draft.is_active}
              onClick={() =>
                setDraft((p) => ({ ...p, is_active: !p.is_active }))
              }
              className={`min-h-[40px] rounded-xl border px-3.5 text-xs font-bold transition cursor-pointer ${
                draft.is_active
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              {draft.is_active ? 'Active' : 'Inactive'}
            </button>
          </div>
        </div>
      </FormModal>

      {confirmDialog}
    </div>
  );
}
