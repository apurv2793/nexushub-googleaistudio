import React, { useEffect, useMemo, useState } from 'react';
import { Check, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  AISeat,
  MemoryCategory,
  MemoryLesson,
  ProjectRecord,
  Recipe,
  RunRecord,
  WorkspaceSettings,
} from '../shared/types.ts';

const MEMORY_CATEGORIES: MemoryCategory[] = [
  'Project',
  'Tool',
  'Research',
  'Architecture',
  'Security',
];

const CATEGORY_ACCENT: Record<MemoryCategory, string> = {
  Project: 'text-sky-600 dark:text-sky-400',
  Tool: 'text-violet-600 dark:text-violet-400',
  Research: 'text-teal-600 dark:text-teal-400',
  Architecture: 'text-indigo-600 dark:text-indigo-400',
  Security: 'text-amber-600 dark:text-amber-400',
};

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;
  const lower = text.toLowerCase();
  const qLower = trimmed.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let idx = lower.indexOf(qLower, cursor);
  let key = 0;

  while (idx !== -1) {
    if (idx > cursor) {
      parts.push(<React.Fragment key={key++}>{text.slice(cursor, idx)}</React.Fragment>);
    }
    parts.push(
      <mark
        key={key++}
        className="rounded-xs bg-sky-200/80 dark:bg-sky-500/30 text-slate-900 dark:text-slate-100 px-0.5"
      >
        {text.slice(idx, idx + trimmed.length)}
      </mark>
    );
    cursor = idx + trimmed.length;
    idx = lower.indexOf(qLower, cursor);
  }
  if (cursor < text.length) {
    parts.push(<React.Fragment key={key++}>{text.slice(cursor)}</React.Fragment>);
  }
  return <>{parts}</>;
}

interface MemoryViewProps {
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export function MemoryView({ onToast }: MemoryViewProps) {
  const [lessons, setLessons] = useState<MemoryLesson[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'draft' | 'kept' | 'dismissed'>('all');
  const [categoryFilter, setCategoryFilter] = useState<'All' | MemoryCategory>('All');
  const [search, setSearch] = useState('');

  // Create form state
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('Project');
  const [insight, setInsight] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [initialStatus, setInitialStatus] = useState<'kept' | 'draft'>('kept');

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<MemoryCategory>('Project');
  const [editInsight, setEditInsight] = useState('');
  const [editTagsRaw, setEditTagsRaw] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await api.listMemory();
      setLessons(res.lessons);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !insight.trim()) return;
    try {
      const tags = tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await api.createMemory({
        title: title.trim(),
        category,
        insight: insight.trim(),
        tags,
        status: initialStatus,
      });
      setLessons((prev) => [res.lesson, ...prev]);
      setTitle('');
      setCategory('Project');
      setInsight('');
      setTagsRaw('');
      setInitialStatus('kept');
      setAdding(false);
      onToast(`Saved "${res.lesson.title}" to Memory Vault.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function updateLesson(id: string, patch: Partial<MemoryLesson>, message?: string) {
    try {
      const res = await api.patchMemory(id, patch);
      setLessons((prev) => prev.map((l) => (l.id === id ? res.lesson : l)));
      if (message) onToast(message);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  function startEdit(lesson: MemoryLesson) {
    setEditingId(lesson.id);
    setEditTitle(lesson.title);
    setEditCategory(lesson.category);
    setEditInsight(lesson.insight);
    setEditTagsRaw(lesson.tags.join(', '));
  }

  async function saveEdit(id: string) {
    if (!editTitle.trim() || !editInsight.trim()) return;
    const tags = editTagsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await updateLesson(
      id,
      {
        title: editTitle.trim(),
        category: editCategory,
        insight: editInsight.trim(),
        tags,
      },
      'Memory Vault item updated.'
    );
    setEditingId(null);
  }

  async function handleDelete(lesson: MemoryLesson) {
    try {
      await api.deleteMemory(lesson.id);
      setLessons((prev) => prev.filter((l) => l.id !== lesson.id));
      if (editingId === lesson.id) setEditingId(null);
      onToast(`Removed "${lesson.title}" from Memory Vault.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  const metrics = useMemo(() => {
    const kept = lessons.filter((l) => l.status === 'kept').length;
    const drafts = lessons.filter((l) => l.status === 'draft').length;
    const dismissed = lessons.filter((l) => l.status === 'dismissed').length;
    const byCategory: Record<MemoryCategory, number> = {
      Project: 0,
      Tool: 0,
      Research: 0,
      Architecture: 0,
      Security: 0,
    };
    for (const l of lessons) {
      if (byCategory[l.category] !== undefined) {
        byCategory[l.category] += 1;
      }
    }
    const activeCategories = Object.values(byCategory).filter((n) => n > 0).length;
    return { total: lessons.length, kept, drafts, dismissed, byCategory, activeCategories };
  }, [lessons]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lessons.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (categoryFilter !== 'All' && l.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        l.title.toLowerCase().includes(q) ||
        l.insight.toLowerCase().includes(q) ||
        l.category.toLowerCase().includes(q) ||
        (l.sourceRunTitle?.toLowerCase().includes(q) ?? false) ||
        l.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [lessons, statusFilter, categoryFilter, search]);

  const hasActiveFilters = statusFilter !== 'all' || categoryFilter !== 'All' || search.trim().length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Memory Vault
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Searchable repository of durable project knowledge, tool patterns, research findings, and run lessons.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{adding ? 'Close Form' : 'Add Vault Item'}</span>
        </button>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Vault Items</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {metrics.total}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Kept Memory</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
            {metrics.kept}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Drafts Pending Review</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-amber-600 dark:text-amber-400">
            {metrics.drafts}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Categories Covered</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {metrics.activeCategories}
            <span className="text-sm font-normal text-slate-400">/{MEMORY_CATEGORIES.length}</span>
          </div>
        </div>
      </div>

      {/* Create Item Form */}
      {adding && (
        <form
          onSubmit={handleCreate}
          className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4"
        >
          <div className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
            New Memory Vault Entry
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block space-y-1 md:col-span-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Title</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="e.g. Enforce loop caps on every check block"
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as MemoryCategory)}
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              >
                {MEMORY_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block space-y-1 md:col-span-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Tags (comma-separated)
              </span>
              <input
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="recipes, orchestration, security"
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Initial Status</span>
              <select
                value={initialStatus}
                onChange={(e) => setInitialStatus(e.target.value as 'kept' | 'draft')}
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="kept">Kept (Active Memory)</option>
                <option value="draft">Draft (Needs Review)</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Stored Content / Insight</span>
            <textarea
              value={insight}
              onChange={(e) => setInsight(e.target.value)}
              required
              rows={3}
              placeholder="Write the concrete lesson, pattern, or research takeaway to store..."
              className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="px-4 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
            >
              Save to Vault
            </button>
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="px-3.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Search & Category Dashboard Toolbar */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-4">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          {/* Keyword Search */}
          <div className="relative flex-1 max-w-xl">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search Memory Vault"
              placeholder="Search titles, stored content, source runs, categories, or tags..."
              className="w-full pl-9 pr-9 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Status Filter */}
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start lg:self-auto overflow-x-auto max-w-full">
            {(
              [
                ['all', `All (${metrics.total})`],
                ['draft', `Drafts (${metrics.drafts})`],
                ['kept', `Kept (${metrics.kept})`],
                ['dismissed', `Dismissed (${metrics.dismissed})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap font-mono tabular-nums ${
                  statusFilter === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter by category">
            <button
              type="button"
              role="tab"
              aria-selected={categoryFilter === 'All'}
              onClick={() => setCategoryFilter('All')}
              className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                categoryFilter === 'All'
                  ? 'border-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              All Categories{' '}
              <span className="font-mono tabular-nums opacity-75 ml-1">{metrics.total}</span>
            </button>
            {MEMORY_CATEGORIES.map((cat) => {
              const count = metrics.byCategory[cat];
              const active = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'border-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {cat}
                  <span className="font-mono tabular-nums opacity-75 ml-1.5">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>
              Showing {visible.length} of {lessons.length}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setCategoryFilter('All');
                  setSearch('');
                }}
                className="font-sans font-medium text-sky-600 dark:text-sky-400 hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Stored Memory Vault Items */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading Memory Vault…
          </div>
        ) : visible.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {hasActiveFilters
                ? 'No Memory Vault items match the active category filter or keyword search.'
                : 'Memory Vault is empty. Add an entry manually or extract lessons from a completed Workspace run.'}
            </p>
            <div className="flex items-center justify-center gap-2">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setCategoryFilter('All');
                    setSearch('');
                  }}
                  className="px-3.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-sky-500"
                >
                  Reset Filters
                </button>
              )}
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Vault Item</span>
              </button>
            </div>
          </div>
        ) : (
          visible.map((lesson) => {
            const isEditing = editingId === lesson.id;
            return (
              <div key={lesson.id} className="p-5">
                {isEditing ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <input
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="md:col-span-2 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                      />
                      <select
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
                        className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                      >
                        {MEMORY_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                    <textarea
                      value={editInsight}
                      onChange={(e) => setEditInsight(e.target.value)}
                      rows={3}
                      className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                    <input
                      value={editTagsRaw}
                      onChange={(e) => setEditTagsRaw(e.target.value)}
                      placeholder="comma-separated tags"
                      className="w-full px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void saveEdit(lesson.id)}
                        className="px-3.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                      >
                        Save Changes
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span className={`font-semibold ${CATEGORY_ACCENT[lesson.category]}`}>
                          {lesson.category}
                        </span>
                        <span>·</span>
                        <span
                          className={
                            lesson.status === 'kept'
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : lesson.status === 'draft'
                                ? 'text-amber-600 dark:text-amber-400 font-medium'
                                : 'text-slate-400'
                          }
                        >
                          {lesson.status === 'kept'
                            ? 'Kept'
                            : lesson.status === 'draft'
                              ? 'Draft · Awaiting review'
                              : 'Dismissed'}
                        </span>
                        {lesson.sourceRunTitle && (
                          <>
                            <span>·</span>
                            <span>
                              From <HighlightMatch text={lesson.sourceRunTitle} query={search} />
                            </span>
                          </>
                        )}
                        {lesson.tags.length > 0 && (
                          <>
                            <span>·</span>
                            <span className="font-mono">
                              <HighlightMatch text={lesson.tags.join(' / ')} query={search} />
                            </span>
                          </>
                        )}
                        <span>·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(lesson.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                      <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                        <HighlightMatch text={lesson.title} query={search} />
                      </h3>
                      <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-line">
                        <HighlightMatch text={lesson.insight} query={search} />
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        aria-label={`Category for ${lesson.title}`}
                        value={lesson.category}
                        onChange={(e) =>
                          void updateLesson(
                            lesson.id,
                            { category: e.target.value as MemoryCategory },
                            `Moved to ${e.target.value}.`
                          )
                        }
                        className="px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-300"
                      >
                        {MEMORY_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>

                      {lesson.status !== 'kept' && (
                        <button
                          type="button"
                          onClick={() =>
                            void updateLesson(lesson.id, { status: 'kept' }, 'Lesson approved and kept.')
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Keep</span>
                        </button>
                      )}
                      {lesson.status !== 'dismissed' && (
                        <button
                          type="button"
                          onClick={() =>
                            void updateLesson(lesson.id, { status: 'dismissed' }, 'Lesson dismissed.')
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Dismiss</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => startEdit(lesson)}
                        title="Edit entry"
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(lesson)}
                        title="Delete entry"
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

interface SettingsViewProps {
  settings: WorkspaceSettings;
  onSaveSettings: (patch: Partial<WorkspaceSettings>) => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export function SettingsView({ settings, onSaveSettings, onToast }: SettingsViewProps) {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [seats, setSeats] = useState<AISeat[]>([]);
  const [trashedRuns, setTrashedRuns] = useState<RunRecord[]>([]);
  const [trashedProjects, setTrashedProjects] = useState<ProjectRecord[]>([]);

  async function loadExtras() {
    const [rRes, sRes, runRes, projRes] = await Promise.all([
      api.listRecipes(),
      api.listSeats(),
      api.listRuns({ archived: true, deleted: true }),
      api.listProjects(true),
    ]);
    setRecipes(rRes.recipes);
    setSeats(sRes.seats);
    setTrashedRuns(runRes.runs.filter((r) => Boolean(r.deletedAt)));
    setTrashedProjects(projRes.projects.filter((p) => Boolean(p.deletedAt)));
  }

  useEffect(() => {
    void loadExtras();
  }, []);

  async function restoreRun(id: string) {
    await api.patchRun(id, { restore: true });
    onToast('Run restored from Trash.');
    void loadExtras();
  }

  async function restoreProject(id: string) {
    await api.patchProject(id, { restore: true });
    onToast('Project restored from Trash.');
    void loadExtras();
  }

  function toggleDefaultSeat(seatId: string) {
    const exists = settings.defaultSeatIds.includes(seatId);
    const next = exists
      ? settings.defaultSeatIds.filter((s) => s !== seatId)
      : [...settings.defaultSeatIds, seatId];
    if (next.length === 0) return;
    void onSaveSettings({ defaultSeatIds: next });
  }

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Settings & Trash Recovery
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Configure appearance, default orchestration teams, quiet-hours guardrails, and recover soft-deleted records.
        </p>
      </div>

      {/* Appearance & Readability */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold">Theme Mode</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              WCAG AA contrast-verified surface pairs across Dark Slate and Crisp Light.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start">
            {(['dark', 'light'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onSaveSettings({ theme: t })}
                className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize ${
                  settings.theme === t
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold">Layout Density</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Adjust spacing and base type size across tables and run views.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start">
            {(['comfortable', 'compact'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => onSaveSettings({ density: d })}
                className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize ${
                  settings.density === d
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Your Defaults */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-5">
        <div>
          <h2 className="font-display text-sm font-semibold">Workspace Defaults</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Pre-filled whenever you open the Workspace Start Screen.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Default Recipe</span>
            <select
              value={settings.defaultRecipeId}
              onChange={(e) => onSaveSettings({ defaultRecipeId: e.target.value })}
              className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            >
              {recipes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Quiet Hours Window
            </span>
            <input
              value={settings.quietHoursWindow}
              onChange={(e) => onSaveSettings({ quietHoursWindow: e.target.value })}
              className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono"
            />
          </label>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-600 dark:text-slate-400">Default AI Seats</div>
          <div className="flex flex-wrap gap-2">
            {seats.map((seat) => {
              const active = settings.defaultSeatIds.includes(seat.id);
              return (
                <button
                  key={seat.id}
                  type="button"
                  onClick={() => toggleDefaultSeat(seat.id)}
                  className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                    active
                      ? 'border-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {seat.name} ({seat.mode === 'manual' ? 'Manual' : seat.model})
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-400">
          <div className="font-semibold text-slate-900 dark:text-slate-100">Standing Honesty Contract</div>
          <p>
            1. Unmeasured hardware metrics always display “—”. · 2. Dry-runs are explicitly labeled. · 3. Model promotions and memory lessons are always human-gated. · 4. Soft-deleted items remain restorable in Trash.
          </p>
        </div>
      </section>

      {/* Trash Recovery */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-slate-400" />
            <h2 className="font-display text-sm font-semibold">Trash Recovery</h2>
          </div>
          <span className="font-mono tabular-nums text-xs text-slate-500">
            {trashedRuns.length + trashedProjects.length} item(s)
          </span>
        </div>

        {trashedRuns.length === 0 && trashedProjects.length === 0 ? (
          <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
            Trash is empty. Soft-deleted runs and projects appear here so nothing is lost accidentally.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {trashedRuns.map((r) => (
              <div key={r.id} className="px-5 py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">{r.title}</div>
                  <div className="text-xs text-slate-500">Run · {r.recipeName}</div>
                </div>
                <button
                  type="button"
                  onClick={() => restoreRun(r.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-sky-500"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore</span>
                </button>
              </div>
            ))}
            {trashedProjects.map((p) => (
              <div key={p.id} className="px-5 py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">{p.name}</div>
                  <div className="text-xs text-slate-500">Project</div>
                </div>
                <button
                  type="button"
                  onClick={() => restoreProject(p.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-sky-500"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
