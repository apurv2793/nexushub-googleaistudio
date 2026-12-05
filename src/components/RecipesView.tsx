import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  History,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { BlockKind, Recipe, RecipeBlock, SeesScope, WhoSelector } from '../shared/types.ts';

interface RecipesViewProps {
  onLaunchRecipe: (recipeId: string) => void;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

const BLOCK_KINDS: Array<{ kind: BlockKind; label: string; desc: string }> = [
  { kind: 'ask', label: 'Ask', desc: 'One seat answers' },
  { kind: 'askMany', label: 'Ask many', desc: 'All target seats answer' },
  { kind: 'round', label: 'Round', desc: 'Debate / standoff turn seeing peers' },
  { kind: 'check', label: 'Check', desc: 'Gate or loop back with cap' },
  { kind: 'pause', label: 'Pause', desc: 'Wait for owner review or note' },
  { kind: 'tally', label: 'Tally', desc: 'Count accepted points & pick drafters' },
  { kind: 'verdict', label: 'Verdict', desc: 'Owner, AI Judge, Peer Vote, or Treaty Accept' },
];

const SEES_OPTIONS: SeesScope[] = ['question', 'last', 'others-last', 'all', 'tally', 'objections'];
const WHO_OPTIONS: WhoSelector[] = ['all', 'first', 'drafters', 'drafter', 'others'];

export function RecipesView({ onLaunchRecipe, onToast }: RecipesViewProps) {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [selectedId, setSelectedId] = useState<string>('standoff');
  const [draft, setDraft] = useState<Recipe | null>(null);
  const [versionNote, setVersionNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  // AI Recipe Helper state
  const [assistPrompt, setAssistPrompt] = useState('');
  const [assisting, setAssisting] = useState(false);
  const [proposal, setProposal] = useState<{
    previous: Recipe;
    summary: string;
    validationIssues: string[];
  } | null>(null);

  async function load(keepId?: string) {
    const res = await api.listRecipes();
    setRecipes(res.recipes);
    const targetId = keepId ?? selectedId;
    const found = res.recipes.find((r) => r.id === targetId) ?? res.recipes[0];
    if (found) {
      setSelectedId(found.id);
      setDraft(structuredClone(found));
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectRecipe(rec: Recipe) {
    setSelectedId(rec.id);
    setDraft(structuredClone(rec));
    setProposal(null);
    setShowHistory(false);
  }

  function createBlankRecipe() {
    const now = new Date().toISOString();
    const blank: Recipe = {
      id: '',
      name: 'New Custom Recipe',
      version: 1,
      builtIn: false,
      blurb: 'Describe what this block chain accomplishes.',
      fields: [],
      blocks: [
        {
          id: 'step-1',
          kind: 'askMany',
          title: 'Initial Perspectives',
          who: ['all'],
          sees: ['question'],
          task: 'Answer the question clearly from your perspective.',
        },
        {
          id: 'verdict',
          kind: 'verdict',
          title: 'Final Verdict',
          by: 'judge',
          task: 'Synthesize the answers into one actionable decision.',
        },
      ],
      versionHistory: [],
      runsCount: 0,
      avgRating: null,
      createdAt: now,
      updatedAt: now,
    };
    setSelectedId('');
    setDraft(blank);
    setProposal(null);
  }

  function duplicateCurrent() {
    if (!draft) return;
    const copy: Recipe = {
      ...structuredClone(draft),
      id: '',
      name: `${draft.name} (Copy)`,
      builtIn: false,
      version: 1,
      versionHistory: [],
      runsCount: 0,
    };
    setSelectedId('');
    setDraft(copy);
    onToast('Duplicated into an editable custom recipe.');
  }

  function updateBlock(index: number, patch: Partial<RecipeBlock>) {
    if (!draft) return;
    const next = [...draft.blocks];
    next[index] = { ...next[index], ...patch };
    setDraft({ ...draft, blocks: next });
  }

  function insertBlock(atIndex: number, kind: BlockKind = 'askMany') {
    if (!draft) return;
    const newBlock: RecipeBlock = {
      id: `${kind}-${Date.now().toString(36).slice(-4)}`,
      kind,
      title: BLOCK_KINDS.find((k) => k.kind === kind)?.label ?? 'Step',
      who: kind === 'ask' ? ['first'] : ['all'],
      sees: kind === 'round' ? ['others-last'] : ['question'],
      task: kind === 'pause' ? 'Pause for owner review.' : 'Complete this step concisely.',
      ...(kind === 'check' ? { rule: 'ready' as const, back: draft.blocks[0]?.id, max: 3 } : {}),
      ...(kind === 'verdict' ? { by: 'owner' as const } : {}),
    };
    const next = [...draft.blocks];
    next.splice(atIndex, 0, newBlock);
    setDraft({ ...draft, blocks: next });
  }

  function moveBlock(index: number, dir: -1 | 1) {
    if (!draft) return;
    const target = index + dir;
    if (target < 0 || target >= draft.blocks.length) return;
    const next = [...draft.blocks];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setDraft({ ...draft, blocks: next });
  }

  function removeBlock(index: number) {
    if (!draft || draft.blocks.length <= 1) return;
    setDraft({ ...draft, blocks: draft.blocks.filter((_, i) => i !== index) });
  }

  function validateLocally(rec: Recipe): string[] {
    const issues: string[] = [];
    if (!rec.name.trim()) issues.push('Recipe name cannot be empty.');
    for (let i = 0; i < rec.blocks.length; i++) {
      const b = rec.blocks[i];
      if (b.kind === 'check' && b.back) {
        const idx = rec.blocks.findIndex((x) => x.id === b.back);
        if (idx < 0 || idx >= i) {
          issues.push(`Step ${i + 1} (${b.title}): back loop target "${b.back}" must reference an earlier step.`);
        }
        if (!b.max || b.max < 1) {
          issues.push(`Step ${i + 1} (${b.title}): loop requires a max cap (1–12).`);
        }
      }
    }
    return issues;
  }

  async function handleSave() {
    if (!draft || saving) return;
    const issues = validateLocally(draft);
    if (issues.length > 0) {
      onToast(issues[0], 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await api.saveRecipe({
        id: draft.id || undefined,
        name: draft.name,
        blurb: draft.blurb,
        fields: draft.fields,
        blocks: draft.blocks,
        versionNote: versionNote.trim() || undefined,
      });
      setVersionNote('');
      setProposal(null);
      onToast(`Saved "${res.recipe.name}" (v${res.recipe.version}).`);
      await load(res.recipe.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleAssist(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || !assistPrompt.trim() || assisting) return;
    setAssisting(true);
    const snapshotBefore = structuredClone(draft);
    try {
      const res = await api.assistRecipe(draft, assistPrompt.trim());
      setDraft({
        ...draft,
        name: res.proposal.name || draft.name,
        blurb: res.proposal.blurb || draft.blurb,
        blocks: res.proposal.blocks,
      });
      setProposal({
        previous: snapshotBefore,
        summary: res.proposal.summary,
        validationIssues: res.validation.issues,
      });
      setAssistPrompt('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAssisting(false);
    }
  }

  async function handleRollback(ver: number) {
    if (!draft?.id) return;
    try {
      const res = await api.rollbackRecipe(draft.id, ver);
      onToast(`Rolled back "${res.recipe.name}" to v${ver} (saved as v${res.recipe.version}).`);
      await load(res.recipe.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handleDelete() {
    if (!draft?.id || draft.builtIn) return;
    try {
      await api.deleteRecipe(draft.id);
      onToast('Custom recipe deleted.');
      await load('standoff');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  const localIssues = draft ? validateLocally(draft) : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Recipe Studio</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Compose visual block chains with strict Sees visibility rules, loop caps, AI-assisted edits, and version rollback.
          </p>
        </div>
        <button
          type="button"
          onClick={createBlankRecipe}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Recipe</span>
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Recipe List */}
        <aside className="xl:col-span-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
          {recipes.map((rec) => {
            const active = rec.id === selectedId;
            return (
              <button
                key={rec.id}
                type="button"
                onClick={() => selectRecipe(rec)}
                className={`w-full text-left p-4 transition-colors ${
                  active
                    ? 'bg-sky-50/70 dark:bg-sky-500/12'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {rec.name}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">v{rec.version}</span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {rec.builtIn ? 'Built-in' : 'Custom'} · {rec.blocks.length} steps · {rec.runsCount} runs
                </div>
              </button>
            );
          })}
        </aside>

        {/* Center: Visual Block Chain Editor */}
        <section className="xl:col-span-6 space-y-4">
          {draft && (
            <>
              <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {draft.builtIn ? 'Built-in Recipe' : 'Custom Recipe'} · Version{' '}
                    <span className="font-mono tabular-nums">{draft.version}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {draft.id && (
                      <button
                        type="button"
                        onClick={() => onLaunchRecipe(draft.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                      >
                        <Play className="w-3.5 h-3.5" /> Run
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={duplicateCurrent}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                    >
                      <Copy className="w-3.5 h-3.5" /> Duplicate
                    </button>
                    {draft.versionHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowHistory((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                      >
                        <History className="w-3.5 h-3.5" /> Versions ({draft.versionHistory.length})
                      </button>
                    )}
                    {!draft.builtIn && draft.id && (
                      <button
                        type="button"
                        onClick={handleDelete}
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-500"
                        title="Delete custom recipe"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs text-slate-500">Name</span>
                    <input
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-medium"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-slate-500">Version Note (optional)</span>
                    <input
                      value={versionNote}
                      onChange={(e) => setVersionNote(e.target.value)}
                      placeholder="e.g. Added red-team rebuttal pass"
                      className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Summary</span>
                  <input
                    value={draft.blurb}
                    onChange={(e) => setDraft({ ...draft, blurb: e.target.value })}
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                </label>

                {localIssues.length > 0 && (
                  <div className="p-3 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" /> Validation Warning
                    </div>
                    {localIssues.map((iss, i) => (
                      <div key={i}>• {iss}</div>
                    ))}
                  </div>
                )}

                {proposal && (
                  <div className="p-3.5 rounded-md border border-sky-400/60 bg-sky-50/70 dark:bg-sky-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5 text-xs">
                      <div className="font-semibold text-sky-800 dark:text-sky-200">
                        AI Helper Proposal Applied
                      </div>
                      <p className="text-slate-700 dark:text-slate-300">{proposal.summary}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setProposal(null)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-600 text-white text-xs font-semibold"
                      >
                        <Check className="w-3.5 h-3.5" /> Keep
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDraft(proposal.previous);
                          setProposal(null);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs font-medium"
                      >
                        <Undo2 className="w-3.5 h-3.5" /> Undo
                      </button>
                    </div>
                  </div>
                )}

                {showHistory && draft.versionHistory.length > 0 && (
                  <div className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 space-y-2">
                    <div className="text-xs font-semibold">Saved Version Snapshots</div>
                    {draft.versionHistory
                      .slice()
                      .reverse()
                      .map((v) => (
                        <div key={v.version} className="flex items-center justify-between text-xs">
                          <span>
                            <strong className="font-mono">v{v.version}</strong> · {v.note} · {v.blocks.length} steps
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleRollback(v.version)}
                            className="text-sky-600 dark:text-sky-400 hover:underline font-medium"
                          >
                            Roll back
                          </button>
                        </div>
                      ))}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving || localIssues.length > 0}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? 'Saving…' : draft.id ? `Save as v${draft.version + 1}` : 'Save New Recipe'}</span>
                  </button>
                </div>
              </div>

              {/* Block Cards */}
              <div className="space-y-3">
                {draft.blocks.map((block, idx) => (
                  <div
                    key={`${block.id}-${idx}`}
                    className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono tabular-nums text-xs text-slate-400">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <select
                          value={block.kind}
                          onChange={(e) => updateBlock(idx, { kind: e.target.value as BlockKind })}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-sky-700 dark:text-sky-300"
                        >
                          {BLOCK_KINDS.map((k) => (
                            <option key={k.kind} value={k.kind}>
                              {k.label}
                            </option>
                          ))}
                        </select>
                        <input
                          value={block.title}
                          onChange={(e) => updateBlock(idx, { title: e.target.value })}
                          className="px-2 py-1 rounded border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-sky-500 bg-transparent text-sm font-semibold"
                        />
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveBlock(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-30"
                          title="Move up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveBlock(idx, 1)}
                          disabled={idx === draft.blocks.length - 1}
                          className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-30"
                          title="Move down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeBlock(idx)}
                          disabled={draft.blocks.length <= 1}
                          className="p-1 text-slate-400 hover:text-red-500 disabled:opacity-30"
                          title="Remove step"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Sentence-style inline controls */}
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      {(block.kind === 'ask' || block.kind === 'askMany' || block.kind === 'round') && (
                        <>
                          <label className="flex items-center gap-1.5">
                            <span className="text-slate-500">Who:</span>
                            <select
                              value={block.who?.[0] ?? 'all'}
                              onChange={(e) => updateBlock(idx, { who: [e.target.value as WhoSelector] })}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                            >
                              {WHO_OPTIONS.map((w) => (
                                <option key={w} value={w}>
                                  {w}
                                </option>
                              ))}
                            </select>
                          </label>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-slate-500">Sees:</span>
                            {SEES_OPTIONS.map((sc) => {
                              const on = (block.sees ?? ['question']).includes(sc);
                              return (
                                <button
                                  key={sc}
                                  type="button"
                                  onClick={() => {
                                    const cur = block.sees ?? ['question'];
                                    const next = on
                                      ? cur.filter((x) => x !== sc)
                                      : [...cur, sc];
                                    updateBlock(idx, { sees: next.length ? next : ['question'] });
                                  }}
                                  className={`px-2 py-0.5 rounded border text-[11px] font-mono ${
                                    on
                                      ? 'border-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                      : 'border-slate-200 dark:border-slate-800 text-slate-500'
                                  }`}
                                >
                                  {sc}
                                </button>
                              );
                            })}
                          </div>
                        </>
                      )}

                      {block.kind === 'check' && (
                        <>
                          <label className="flex items-center gap-1.5">
                            <span className="text-slate-500">Rule:</span>
                            <select
                              value={block.rule ?? 'ready'}
                              onChange={(e) =>
                                updateBlock(idx, { rule: e.target.value as 'ready' | 'sign' | 'owner' })
                              }
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                            >
                              <option value="ready">All seats READY</option>
                              <option value="sign">All seats SIGN</option>
                              <option value="owner">Owner gate</option>
                            </select>
                          </label>
                          <label className="flex items-center gap-1.5">
                            <span className="text-slate-500">Loop back to:</span>
                            <select
                              value={block.back ?? ''}
                              onChange={(e) => updateBlock(idx, { back: e.target.value || undefined })}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                            >
                              <option value="">No loop</option>
                              {draft.blocks.slice(0, idx).map((prevB) => (
                                <option key={prevB.id} value={prevB.id}>
                                  {prevB.title} ({prevB.id})
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="flex items-center gap-1.5">
                            <span className="text-slate-500">Max rounds:</span>
                            <input
                              type="number"
                              min={1}
                              max={12}
                              value={block.max ?? 5}
                              onChange={(e) => updateBlock(idx, { max: Number(e.target.value) })}
                              className="w-16 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                            />
                          </label>
                        </>
                      )}

                      {block.kind === 'verdict' && (
                        <label className="flex items-center gap-1.5">
                          <span className="text-slate-500">Decided by:</span>
                          <select
                            value={block.by ?? 'owner'}
                            onChange={(e) =>
                              updateBlock(idx, { by: e.target.value as 'owner' | 'judge' | 'vote' | 'accept' })
                            }
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                          >
                            <option value="owner">Owner</option>
                            <option value="judge">AI Judge Synthesis</option>
                            <option value="vote">Peer Seat Vote</option>
                            <option value="accept">Treaty Acceptance</option>
                          </select>
                        </label>
                      )}
                    </div>

                    {block.kind !== 'tally' && (
                      <textarea
                        value={block.task ?? ''}
                        onChange={(e) => updateBlock(idx, { task: e.target.value })}
                        rows={2}
                        placeholder="Prompt instructions for this step..."
                        className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs leading-relaxed"
                      />
                    )}

                    <div className="flex justify-center pt-1">
                      <button
                        type="button"
                        onClick={() => insertBlock(idx + 1, 'round')}
                        className="text-[11px] font-medium text-slate-400 hover:text-sky-500"
                      >
                        + Insert block below
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        {/* Right: AI Recipe Helper */}
        <aside className="xl:col-span-3 p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-sky-500" />
            <h2 className="font-display text-sm font-semibold">AI Recipe Helper</h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Describe a workflow or modification in plain English. Changes apply live with a Keep / Undo banner and loop-safety check.
          </p>

          <form onSubmit={handleAssist} className="space-y-3">
            <textarea
              value={assistPrompt}
              onChange={(e) => setAssistPrompt(e.target.value)}
              rows={4}
              placeholder="e.g. Build a 4-step Security Threat Model recipe: parallel threat discovery, red-team critique seeing peers, an owner pause gate, then a structured AI Judge remediation plan."
              className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs leading-relaxed"
            />
            <button
              type="submit"
              disabled={assisting || !assistPrompt.trim()}
              className="w-full py-2 px-3 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold"
            >
              {assisting ? 'Drafting Block Chain…' : 'Generate / Update Steps'}
            </button>
          </form>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="text-[11px] font-medium text-slate-500">Quick Prompts</div>
            {[
              'Add an Owner Pause gate before the final verdict',
              'Build a 3-step Architecture RFC review with AI Judge',
              'Add a second rebuttal round seeing others-last',
            ].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setAssistPrompt(q)}
                className="block w-full text-left px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 hover:border-sky-500/60"
              >
                {q}
              </button>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
