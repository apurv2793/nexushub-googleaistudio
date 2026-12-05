import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowRight,
  BookOpen,
  Check,
  Eye,
  FilePlus2,
  FolderKanban,
  GitBranch,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  AISeat,
  ContextAttachment,
  PlannedThread,
  ProductRecord,
  ProjectRecord,
  Recipe,
  RunRecord,
  WorkspaceSettings,
} from '../shared/types.ts';

export interface WorkspaceLaunchSeed {
  recipeId?: string;
  question?: string;
  projectId?: string | null;
  planCardId?: string | null;
  seatIds?: string[];
  contextItems?: ContextAttachment[];
  parentRunId?: string | null;
  title?: string;
}

interface WorkspaceViewProps {
  initialRunId?: string | null;
  launchSeed?: WorkspaceLaunchSeed | null;
  settings: WorkspaceSettings;
  onClearLaunchSeed: () => void;
  onBreadcrumb: (sub?: string) => void;
  onRefreshNeeds: () => void;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

type WsTab = 'runs' | 'start' | 'projects' | 'archive';

function computePlanCardState(card: PlannedThread, all: PlannedThread[], runs: RunRecord[]) {
  if (card.finished) return 'finished' as const;
  if (card.runId) {
    const linked = runs.find((r) => r.id === card.runId);
    if (linked && (linked.status === 'running' || linked.status === 'needs_you' || linked.status === 'paused')) {
      return 'running' as const;
    }
  }
  const depsDone = card.dependsOn.every((depId) => all.find((c) => c.id === depId)?.finished);
  return depsDone ? ('ready' as const) : ('planned' as const);
}

export function WorkspaceView({
  initialRunId,
  launchSeed,
  settings,
  onClearLaunchSeed,
  onBreadcrumb,
  onRefreshNeeds,
  onToast,
}: WorkspaceViewProps) {
  const [tab, setTab] = useState<WsTab>(launchSeed ? 'start' : 'runs');
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [archivedRuns, setArchivedRuns] = useState<RunRecord[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [seats, setSeats] = useState<AISeat[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(initialRunId ?? null);
  const [activeRun, setActiveRun] = useState<RunRecord | null>(null);
  const [streamingOutputs, setStreamingOutputs] = useState<Record<string, string>>({});
  const [readMode, setReadMode] = useState<'steps' | 'board'>('steps');

  // Start Screen state
  const [startRecipeId, setStartRecipeId] = useState(settings.defaultRecipeId || 'debate');
  const [startQuestion, setStartQuestion] = useState('');
  const [startTitle, setStartTitle] = useState('');
  const [startProjectId, setStartProjectId] = useState<string | null>(null);
  const [startPlanCardId, setStartPlanCardId] = useState<string | null>(null);
  const [startParentRunId, setStartParentRunId] = useState<string | null>(null);
  const [startFieldValues, setStartFieldValues] = useState<Record<string, string>>({});
  const [startSeatIds, setStartSeatIds] = useState<string[]>(
    settings.defaultSeatIds.length ? settings.defaultSeatIds : ['seat-architect', 'seat-challenger']
  );
  const [startContext, setStartContext] = useState<ContextAttachment[]>([]);
  const [addingNote, setAddingNote] = useState(false);
  const [noteLabel, setNoteLabel] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [previewTurns, setPreviewTurns] = useState<Array<{ seatId: string; seatName: string; prompt: string }> | null>(null);
  const [promptOverrides, setPromptOverrides] = useState<Record<string, string>>({});
  const [starting, setStarting] = useState(false);

  // Human Gate form state
  const [gateText, setGateText] = useState('');
  const [gateWinnerSeatId, setGateWinnerSeatId] = useState('');
  const [gateNote, setGateNote] = useState('');
  const [swapFrom, setSwapFrom] = useState('');
  const [swapTo, setSwapTo] = useState('');
  const [submittingGate, setSubmittingGate] = useState(false);
  const [extractingLessons, setExtractingLessons] = useState(false);

  // Projects state
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [newProjOpen, setNewProjOpen] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjGoal, setNewProjGoal] = useState('');
  const [newProjDone, setNewProjDone] = useState('');
  const [newProjDeadline, setNewProjDeadline] = useState('');
  const [newProjProductId, setNewProjProductId] = useState('');
  const [newThreadOpen, setNewThreadOpen] = useState(false);
  const [threadName, setThreadName] = useState('');
  const [threadGoal, setThreadGoal] = useState('');
  const [threadRecipeId, setThreadRecipeId] = useState('debate');
  const [threadDependsOn, setThreadDependsOn] = useState<string[]>([]);
  const [newProjNoteTitle, setNewProjNoteTitle] = useState('');
  const [newProjNoteBody, setNewProjNoteBody] = useState('');

  const loadAll = useCallback(async () => {
    const [rRes, archRes, recRes, seatRes, projRes, prodRes] = await Promise.all([
      api.listRuns(),
      api.listRuns({ archived: true }),
      api.listRecipes(),
      api.listSeats(),
      api.listProjects(),
      api.listProducts(),
    ]);
    setRuns(rRes.runs);
    setArchivedRuns(archRes.runs.filter((r) => r.archived));
    setRecipes(recRes.recipes);
    setSeats(seatRes.seats);
    setProjects(projRes.projects);
    setProducts(prodRes.products);
    if (!selectedProjectId && projRes.projects.length > 0) {
      setSelectedProjectId(projRes.projects[0].id);
    }
    if (!selectedRunId && rRes.runs.length > 0 && !launchSeed) {
      setSelectedRunId(rRes.runs[0].id);
    }
  }, [launchSeed, selectedProjectId, selectedRunId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Apply external launchSeed (from Home Quick Launch, Project Planned Thread, or Inbox)
  useEffect(() => {
    if (!launchSeed) return;
    setTab('start');
    if (launchSeed.recipeId) setStartRecipeId(launchSeed.recipeId);
    if (launchSeed.question !== undefined) setStartQuestion(launchSeed.question);
    if (launchSeed.title !== undefined) setStartTitle(launchSeed.title);
    if (launchSeed.projectId !== undefined) setStartProjectId(launchSeed.projectId);
    if (launchSeed.planCardId !== undefined) setStartPlanCardId(launchSeed.planCardId);
    if (launchSeed.parentRunId !== undefined) setStartParentRunId(launchSeed.parentRunId);
    if (launchSeed.seatIds?.length) setStartSeatIds(launchSeed.seatIds);
    if (launchSeed.contextItems) setStartContext(launchSeed.contextItems);
    setPreviewTurns(null);
    setPromptOverrides({});
    onClearLaunchSeed();
  }, [launchSeed, onClearLaunchSeed]);

  useEffect(() => {
    if (initialRunId) {
      setSelectedRunId(initialRunId);
      setTab('runs');
    }
  }, [initialRunId]);

  // Subscribe to SSE stream for selected run
  useEffect(() => {
    if (!selectedRunId) {
      setActiveRun(null);
      return;
    }
    let closed = false;
    void api
      .getRun(selectedRunId)
      .then((res) => {
        if (!closed) {
          setActiveRun(res.run);
          if (res.run.humanGate?.kind === 'accept_treaty') {
            setGateText(
              res.run.treatyState?.finalTreatyText ??
                res.run.treatyState?.revisedTreatyText ??
                res.run.treatyState?.winningDraftText ??
                ''
            );
          }
        }
      })
      .catch(() => {});

    const es = new EventSource(`/api/v1/runs/${encodeURIComponent(selectedRunId)}/stream`);
    es.addEventListener('run_update', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as { run: RunRecord };
        setActiveRun(parsed.run);
        setRuns((prev) => {
          const exists = prev.some((r) => r.id === parsed.run.id);
          return exists ? prev.map((r) => (r.id === parsed.run.id ? parsed.run : r)) : [parsed.run, ...prev];
        });
        if (parsed.run.humanGate?.kind === 'accept_treaty') {
          setGateText((cur) =>
            cur
              ? cur
              : parsed.run.treatyState?.finalTreatyText ??
                parsed.run.treatyState?.revisedTreatyText ??
                parsed.run.treatyState?.winningDraftText ??
                ''
          );
        }
        onRefreshNeeds();
      } catch {
        // ignore parse errors
      }
    });
    es.addEventListener('turn_chunk', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as { turnId: string; output: string };
        setStreamingOutputs((prev) => ({ ...prev, [parsed.turnId]: parsed.output }));
      } catch {
        // ignore
      }
    });

    return () => {
      closed = true;
      es.close();
    };
  }, [selectedRunId, onRefreshNeeds]);

  useEffect(() => {
    if (tab === 'start') onBreadcrumb('Start Run');
    else if (tab === 'projects') onBreadcrumb('Projects');
    else if (tab === 'archive') onBreadcrumb('Archive');
    else onBreadcrumb(activeRun ? activeRun.title : 'Runs');
  }, [tab, activeRun, onBreadcrumb]);

  const selectedRecipe = useMemo(
    () => recipes.find((r) => r.id === startRecipeId) ?? recipes[0],
    [recipes, startRecipeId]
  );

  function toggleSeat(seatId: string) {
    setStartSeatIds((prev) => {
      if (prev.includes(seatId)) {
        return prev.length > 1 ? prev.filter((id) => id !== seatId) : prev;
      }
      return [...prev, seatId];
    });
  }

  async function handlePreviewTurns() {
    if (!startQuestion.trim()) {
      onToast('Enter a question first to preview turns.', 'error');
      return;
    }
    try {
      const res = await api.previewRun({
        recipeId: startRecipeId,
        question: startQuestion,
        fieldValues: startFieldValues,
        contextItems: startContext,
        seatIds: startSeatIds,
      });
      setPreviewTurns(res.previews);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handleStartRun(e: React.FormEvent) {
    e.preventDefault();
    if (!startQuestion.trim() || starting) return;
    setStarting(true);
    try {
      const res = await api.createRun({
        title: startTitle.trim() || undefined,
        projectId: startProjectId,
        planCardId: startPlanCardId,
        recipeId: startRecipeId,
        question: startQuestion,
        fieldValues: startFieldValues,
        contextItems: startContext,
        seatIds: startSeatIds,
        promptOverrides,
        parentRunId: startParentRunId,
      });
      setRuns((prev) => [res.run, ...prev]);
      setSelectedRunId(res.run.id);
      setActiveRun(res.run);
      setTab('runs');
      setStartQuestion('');
      setStartTitle('');
      setStartPlanCardId(null);
      setStartParentRunId(null);
      setStartContext([]);
      setPreviewTurns(null);
      setPromptOverrides({});
      onToast(`Started "${res.run.title}" using ${res.run.recipeName}.`);
      onRefreshNeeds();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setStarting(false);
    }
  }

  async function handleSubmitGate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRun || !activeRun.humanGate || submittingGate) return;
    setSubmittingGate(true);
    try {
      const res = await api.submitGate(activeRun.id, {
        text: gateText,
        winnerSeatId: gateWinnerSeatId || undefined,
        note: gateNote || undefined,
        swapSeat: swapFrom && swapTo ? { fromSeatId: swapFrom, toSeatId: swapTo } : undefined,
      });
      setActiveRun(res.run);
      setGateText('');
      setGateWinnerSeatId('');
      setGateNote('');
      setSwapFrom('');
      setSwapTo('');
      onToast('Decision submitted — run advancing.');
      onRefreshNeeds();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSubmittingGate(false);
    }
  }

  async function handleExtractLessons() {
    if (!activeRun || extractingLessons) return;
    setExtractingLessons(true);
    try {
      const res = await api.extractLessons(activeRun.id);
      onToast(
        `Drafted ${res.lessons.length} candidate lesson${res.lessons.length === 1 ? '' : 's'} in Memory Vault for review.`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setExtractingLessons(false);
    }
  }

  function handleChainNext(nextRecipeId: string) {
    if (!activeRun) return;
    const summaryText =
      activeRun.verdictText ||
      activeRun.treatyState?.finalTreatyText ||
      activeRun.turns
        .filter((t) => t.status === 'done')
        .slice(-2)
        .map((t) => `${t.seatName}: ${t.output}`)
        .join('\n\n');
    setStartRecipeId(nextRecipeId);
    setStartParentRunId(activeRun.id);
    setStartProjectId(activeRun.projectId);
    setStartContext([
      {
        id: `ctx-run-${activeRun.id}`,
        kind: 'run',
        label: `Prior Run: ${activeRun.title}`,
        content: summaryText,
      },
    ]);
    setStartQuestion(`Follow-up on "${activeRun.title}": `);
    setTab('start');
  }

  // Project handlers
  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!newProjName.trim()) return;
    try {
      const res = await api.createProject({
        name: newProjName,
        goal: newProjGoal,
        definitionOfDone: newProjDone,
        deadline: newProjDeadline,
        productId: newProjProductId || null,
      });
      setProjects((prev) => [res.project, ...prev]);
      setSelectedProjectId(res.project.id);
      setNewProjOpen(false);
      setNewProjName('');
      setNewProjGoal('');
      setNewProjDone('');
      setNewProjDeadline('');
      onToast(`Project "${res.project.name}" created.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? null;

  async function handleAddPlannedThread(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject || !threadName.trim()) return;
    const nextThread: PlannedThread = {
      id: `pt-${Date.now().toString(36)}`,
      name: threadName.trim(),
      goal: threadGoal.trim() || threadName.trim(),
      recipeId: threadRecipeId,
      seatIds: activeProject.defaultSeatIds,
      dependsOn: threadDependsOn,
      runId: null,
      finished: false,
    };
    const res = await api.patchProject(activeProject.id, {
      plannedThreads: [...activeProject.plannedThreads, nextThread],
    });
    setProjects((prev) => prev.map((p) => (p.id === res.project.id ? res.project : p)));
    setNewThreadOpen(false);
    setThreadName('');
    setThreadGoal('');
    setThreadDependsOn([]);
    onToast('Planned thread added.');
  }

  async function toggleThreadFinished(cardId: string) {
    if (!activeProject) return;
    const updated = activeProject.plannedThreads.map((c) =>
      c.id === cardId ? { ...c, finished: !c.finished } : c
    );
    const res = await api.patchProject(activeProject.id, { plannedThreads: updated });
    setProjects((prev) => prev.map((p) => (p.id === res.project.id ? res.project : p)));
  }

  async function handleAddProjectNote(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject || !newProjNoteTitle.trim() || !newProjNoteBody.trim()) return;
    const nextNotes = [
      ...activeProject.notes,
      {
        id: `pn-${Date.now().toString(36)}`,
        title: newProjNoteTitle.trim(),
        content: newProjNoteBody.trim(),
        updatedAt: new Date().toISOString(),
      },
    ];
    const res = await api.patchProject(activeProject.id, { notes: nextNotes });
    setProjects((prev) => prev.map((p) => (p.id === res.project.id ? res.project : p)));
    setNewProjNoteTitle('');
    setNewProjNoteBody('');
    onToast('Context note added to project.');
  }

  function launchPlannedThread(proj: ProjectRecord, card: PlannedThread) {
    const ctx: ContextAttachment[] = [];
    if (proj.brief) {
      ctx.push({ id: `ctx-brief-${proj.id}`, kind: 'project', label: `${proj.name} Brief`, content: proj.brief });
    }
    for (const n of proj.notes) {
      ctx.push({ id: `ctx-note-${n.id}`, kind: 'note', label: n.title, content: n.content });
    }
    setStartProjectId(proj.id);
    setStartPlanCardId(card.id);
    setStartRecipeId(card.recipeId);
    setStartTitle(card.name);
    setStartQuestion(card.goal);
    setStartSeatIds(card.seatIds.length ? card.seatIds : proj.defaultSeatIds);
    setStartContext(ctx);
    setTab('start');
  }

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start">
          {(
            [
              ['runs', `Runs (${runs.length})`],
              ['start', 'Start Screen'],
              ['projects', `Projects (${projects.length})`],
              ['archive', `Archive (${archivedRuns.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                tab === id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab !== 'start' && (
          <button
            type="button"
            onClick={() => setTab('start')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Multi-AI Run</span>
          </button>
        )}
      </div>

      {/* === TAB 1: ONE START SCREEN === */}
      {tab === 'start' && (
        <form onSubmit={handleStartRun} className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-8 space-y-6">
            {/* Recipe Picker */}
            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold">1. Choose Recipe</h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedRecipe ? `${selectedRecipe.blocks.length} step(s) · v${selectedRecipe.version}` : ''}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {recipes.map((rec) => {
                  const active = rec.id === startRecipeId;
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => {
                        setStartRecipeId(rec.id);
                        setPreviewTurns(null);
                      }}
                      className={`text-left p-3.5 rounded-md border transition-colors ${
                        active
                          ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-500/12'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display font-semibold text-xs text-slate-900 dark:text-slate-100">
                          {rec.name}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">{rec.blocks.length}s</span>
                      </div>
                      <p className="mt-1 text-[11px] leading-snug text-slate-600 dark:text-slate-400 line-clamp-2">
                        {rec.blurb}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Question & Context */}
            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
              <h2 className="font-display text-sm font-semibold">2. Prompt & Context</h2>
              {startProjectId && (
                <div className="px-3.5 py-2 rounded-md bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-800 flex items-center justify-between text-xs text-sky-800 dark:text-sky-200">
                  <span>
                    Linked to project: <strong>{projects.find((p) => p.id === startProjectId)?.name}</strong>
                    {startPlanCardId ? ' · Planned Thread' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setStartProjectId(null);
                      setStartPlanCardId(null);
                    }}
                    className="text-sky-600 dark:text-sky-300 hover:underline"
                  >
                    Detach
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500 dark:text-slate-400">Run Title (optional)</span>
                  <input
                    value={startTitle}
                    onChange={(e) => setStartTitle(e.target.value)}
                    placeholder="Auto-generated from your question if blank"
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500 dark:text-slate-400">Project (optional)</span>
                  <select
                    value={startProjectId ?? ''}
                    onChange={(e) => setStartProjectId(e.target.value || null)}
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                  >
                    <option value="">Standalone run</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Question or Decision Prompt</span>
                <textarea
                  value={startQuestion}
                  onChange={(e) => setStartQuestion(e.target.value)}
                  required
                  rows={5}
                  placeholder="Describe the engineering decision, architecture trade-off, or specification you want the AI seats to work through..."
                  className="w-full px-3.5 py-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm leading-relaxed"
                />
              </label>

              {/* Dynamic Recipe Fields */}
              {selectedRecipe && selectedRecipe.fields.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  {selectedRecipe.fields.map((field) => (
                    <label key={field.name} className="block space-y-1">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                        {field.label}
                      </span>
                      <input
                        value={startFieldValues[field.name] ?? ''}
                        onChange={(e) =>
                          setStartFieldValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                        }
                        placeholder={field.placeholder}
                        className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                      />
                    </label>
                  ))}
                </div>
              )}

              {/* Bring-In Context Bar */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAddingNote((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-sky-500"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>Attach Note / Spec</span>
                  </button>
                  {runs.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        const r = runs.find((x) => x.id === e.target.value);
                        if (!r) return;
                        const text =
                          r.verdictText ||
                          r.turns
                            .filter((t) => t.status === 'done')
                            .slice(-1)[0]?.output ||
                          r.question;
                        setStartContext((prev) => [
                          ...prev,
                          { id: `ctx-${Date.now()}`, kind: 'run', label: `Run: ${r.title}`, content: text },
                        ]);
                      }}
                      className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                    >
                      <option value="">+ Bring in earlier run...</option>
                      {runs.slice(0, 10).map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.title}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {addingNote && (
                  <div className="p-3.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 space-y-2.5">
                    <input
                      value={noteLabel}
                      onChange={(e) => setNoteLabel(e.target.value)}
                      placeholder="Attachment title (e.g. API Schema)"
                      className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                    <textarea
                      value={noteContent}
                      onChange={(e) => setNoteContent(e.target.value)}
                      rows={3}
                      placeholder="Paste code excerpt, constraints, or specification..."
                      className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (!noteContent.trim()) return;
                          setStartContext((prev) => [
                            ...prev,
                            {
                              id: `ctx-${Date.now()}`,
                              kind: 'note',
                              label: noteLabel.trim() || 'Attached Note',
                              content: noteContent.trim(),
                            },
                          ]);
                          setNoteLabel('');
                          setNoteContent('');
                          setAddingNote(false);
                        }}
                        className="px-3 py-1.5 rounded bg-sky-600 text-white text-xs font-semibold"
                      >
                        Attach
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddingNote(false)}
                        className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {startContext.length > 0 && (
                  <div className="space-y-1.5">
                    {startContext.map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-800 text-xs"
                      >
                        <div className="truncate">
                          <span className="font-medium text-slate-900 dark:text-slate-100">{c.label}</span>
                          <span className="text-slate-400"> · {c.kind} · {c.content.length} chars</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setStartContext((prev) => prev.filter((x) => x.id !== c.id))}
                          className="text-slate-400 hover:text-red-500"
                          aria-label="Remove attachment"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Preview First-Step Turns */}
            {previewTurns && (
              <section className="p-5 rounded-lg border border-sky-300 dark:border-sky-800 bg-white dark:bg-[#111827] space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold">
                    First-Step Turn Preview (Editable Task Override)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setPreviewTurns(null)}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    Hide
                  </button>
                </div>
                <div className="space-y-3">
                  {previewTurns.map((p) => (
                    <div key={p.seatId} className="space-y-1.5">
                      <div className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                        {p.seatName}
                      </div>
                      <textarea
                        rows={4}
                        value={promptOverrides[`0:${p.seatId}`] ?? p.prompt}
                        onChange={(e) =>
                          setPromptOverrides((prev) => ({ ...prev, [`0:${p.seatId}`]: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Right Column: Seats & Launch */}
          <aside className="xl:col-span-4 space-y-5">
            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
              <div>
                <h2 className="font-display text-sm font-semibold">3. Participating Seats</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Select live Gemini seats or include an Owner-Driven manual seat.
                </p>
              </div>
              <div className="space-y-2">
                {seats.filter((s) => s.enabled).map((seat) => {
                  const selected = startSeatIds.includes(seat.id);
                  return (
                    <button
                      key={seat.id}
                      type="button"
                      onClick={() => toggleSeat(seat.id)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-md border transition-colors flex items-center justify-between gap-3 ${
                        selected
                          ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-500/12'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {seat.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {seat.mode === 'manual'
                            ? 'Owner-Driven · Manual Input'
                            : `${seat.model} · thinking ${seat.thinkingLevel}`}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-medium shrink-0 ${
                          selected ? 'text-sky-600 dark:text-sky-400' : 'text-slate-400'
                        }`}
                      >
                        {selected ? 'In' : 'Off'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {selectedRecipe && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Execution Chain ({selectedRecipe.blocks.length} blocks)
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {selectedRecipe.blocks.map((b, i) => `${i + 1}. ${b.title}`).join(' → ')}
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={starting || !startQuestion.trim()}
                  className="w-full py-2.5 px-4 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Play className="w-4 h-4" />
                  <span>{starting ? 'Starting Run…' : `Start ${selectedRecipe?.name ?? 'Run'}`}</span>
                </button>
                <button
                  type="button"
                  onClick={handlePreviewTurns}
                  className="w-full py-2 px-4 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview & Edit First Turns</span>
                </button>
              </div>
            </section>
          </aside>
        </form>
      )}

      {/* === TAB 2: RUNS & LIVE RUNNER === */}
      {tab === 'runs' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Runs List Sidebar */}
          <aside className="xl:col-span-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-display text-xs font-semibold">Workspace Runs</span>
              <span className="font-mono tabular-nums text-xs text-slate-500">{runs.length}</span>
            </div>
            {runs.length === 0 ? (
              <div className="p-5 text-center space-y-2.5">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No active runs yet.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('start')}
                  className="px-3 py-1.5 rounded-md bg-sky-600 text-white text-xs font-semibold"
                >
                  Start First Run
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[680px] overflow-y-auto">
                {runs.map((r) => {
                  const selected = r.id === selectedRunId;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRunId(r.id)}
                      className={`w-full text-left px-4 py-3 transition-colors ${
                        selected
                          ? 'bg-sky-50/80 dark:bg-sky-500/12'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {r.kept ? '★ ' : ''}
                          {r.title}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="truncate">{r.recipeName}</span>
                        <span
                          className={
                            r.status === 'needs_you'
                              ? 'text-amber-600 dark:text-amber-400 font-semibold'
                              : r.status === 'running'
                                ? 'text-sky-600 dark:text-sky-400'
                                : r.status === 'completed'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : r.status === 'failed'
                                    ? 'text-red-600 dark:text-red-400'
                                    : ''
                          }
                        >
                          {r.status === 'needs_you' ? 'Needs you' : r.status}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Active Live Run Detail */}
          <section className="xl:col-span-9 space-y-5 min-w-0">
            {!activeRun ? (
              <div className="p-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center space-y-3">
                <h3 className="font-display font-semibold text-base">Select a run or start a new one</h3>
                <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Launch Single, Duel, Debate, Ask all, or the 11-step Standoff → Treaty consensus protocol with live streaming turns.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('start')}
                  className="px-4 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                >
                  Open Start Screen
                </button>
              </div>
            ) : (
              <>
                {/* Top Run Control Header */}
                <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-sky-600 dark:text-sky-400">
                          {activeRun.recipeName} v{activeRun.recipeVersion}
                        </span>
                        <span>·</span>
                        <span>{activeRun.seatIds.length} seat(s)</span>
                        <span>·</span>
                        <span className="capitalize font-medium text-slate-700 dark:text-slate-200">
                          {activeRun.status === 'needs_you' ? 'Waiting on you' : activeRun.status}
                        </span>
                      </div>
                      <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                        {activeRun.title}
                      </h2>
                      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {activeRun.question}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {activeRun.status === 'running' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void api.pauseRun(activeRun.id).then((r) => setActiveRun(r.run))}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                          >
                            <Pause className="w-3.5 h-3.5" /> Hold
                          </button>
                          <button
                            type="button"
                            onClick={() => void api.stopRun(activeRun.id).then((r) => setActiveRun(r.run))}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-900 text-xs font-medium text-red-600 dark:text-red-400"
                          >
                            <Square className="w-3.5 h-3.5" /> Stop
                          </button>
                        </>
                      )}
                      {(activeRun.status === 'paused' || activeRun.status === 'stopped' || activeRun.status === 'failed') && (
                        <button
                          type="button"
                          onClick={() => void api.resumeRun(activeRun.id).then((r) => setActiveRun(r.run))}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-sky-600 text-white text-xs font-semibold"
                        >
                          <Play className="w-3.5 h-3.5" /> Resume
                        </button>
                      )}
                      {activeRun.treatyState &&
                        !activeRun.treatyState.ceasefireReached &&
                        activeRun.status === 'running' && (
                          <button
                            type="button"
                            onClick={() => {
                              void api.forceCeasefire(activeRun.id).then((r) => {
                                setActiveRun(r.run);
                                onToast('Ceasefire triggered — advancing to Tally after current turn.');
                              });
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-amber-400 dark:border-amber-600 text-xs font-semibold text-amber-700 dark:text-amber-300"
                          >
                            Draft Treaty Now
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() =>
                          void api
                            .patchRun(activeRun.id, { kept: !activeRun.kept })
                            .then((r) => {
                              setActiveRun(r.run);
                              setRuns((prev) => prev.map((x) => (x.id === r.run.id ? r.run : x)));
                            })
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs font-medium ${
                          activeRun.kept
                            ? 'border-amber-400 text-amber-600 dark:text-amber-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Star className="w-3.5 h-3.5" /> {activeRun.kept ? 'Kept' : 'Keep'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setReadMode((m) => (m === 'steps' ? 'board' : 'steps'))}
                        className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                      >
                        {readMode === 'steps' ? 'Board View' : 'Step View'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void api.patchRun(activeRun.id, { archived: true }).then(() => {
                            onToast('Run archived.');
                            setSelectedRunId(null);
                            void loadAll();
                          });
                        }}
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                        title="Archive run"
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void api.patchRun(activeRun.id, { trash: true }).then(() => {
                            onToast('Moved run to Trash (restorable in Settings).');
                            setSelectedRunId(null);
                            void loadAll();
                          });
                        }}
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-500"
                        title="Move to Trash"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Step Rail */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                    {activeRun.steps.map((st, i) => (
                      <div key={st.stepKey} className="flex items-center gap-1.5">
                        <span
                          className={`font-mono tabular-nums ${
                            st.status === 'done'
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : st.status === 'running'
                                ? 'text-sky-600 dark:text-sky-400 font-semibold'
                                : st.status === 'waiting_human'
                                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                  : st.status === 'error'
                                    ? 'text-red-600 dark:text-red-400 font-semibold'
                                    : 'text-slate-400'
                          }`}
                        >
                          {i + 1}. {st.title}
                          {st.round > 1 ? ` (R${st.round})` : ''}
                        </span>
                        {i < activeRun.steps.length - 1 && (
                          <span className="text-slate-300 dark:text-slate-700">→</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Human Gate Action Panel */}
                {activeRun.humanGate && (
                  <form
                    onSubmit={handleSubmitGate}
                    className="p-5 rounded-lg border border-amber-400/70 dark:border-amber-500/50 bg-amber-50/50 dark:bg-amber-950/20 space-y-4"
                  >
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                        Needs Your Decision · {activeRun.humanGate.stepKey}
                      </div>
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {activeRun.humanGate.prompt}
                      </p>
                    </div>

                    {activeRun.humanGate.options && activeRun.humanGate.options.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                          {activeRun.humanGate.kind === 'tie_vote'
                            ? 'Select Winning Draft'
                            : 'Choose Winning Seat (optional)'}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {activeRun.humanGate.options.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setGateWinnerSeatId(opt.id)}
                              className={`px-3 py-1.5 rounded-md border text-xs font-semibold ${
                                gateWinnerSeatId === opt.id
                                  ? 'border-sky-500 bg-sky-600 text-white'
                                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {(activeRun.humanGate.kind === 'verdict' ||
                      activeRun.humanGate.kind === 'accept_treaty' ||
                      activeRun.humanGate.kind === 'manual_turn') && (
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          {activeRun.humanGate.kind === 'manual_turn'
                            ? 'Owner-Driven Turn Response'
                            : activeRun.humanGate.kind === 'accept_treaty'
                              ? 'Final Treaty (editable before acceptance)'
                              : 'Final Verdict Notes'}
                        </span>
                        <textarea
                          value={gateText}
                          onChange={(e) => setGateText(e.target.value)}
                          rows={activeRun.humanGate.kind === 'accept_treaty' ? 8 : 4}
                          required={activeRun.humanGate.kind === 'manual_turn'}
                          placeholder="Write or refine your response..."
                          className="w-full px-3.5 py-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm leading-relaxed"
                        />
                      </label>
                    )}

                    {activeRun.humanGate.kind === 'pause' && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <input
                          value={gateNote}
                          onChange={(e) => setGateNote(e.target.value)}
                          placeholder="Optional guidance note injected into next step..."
                          className="px-3 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        />
                        <div className="flex items-center gap-2">
                          <select
                            value={swapFrom}
                            onChange={(e) => setSwapFrom(e.target.value)}
                            className="flex-1 px-2.5 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                          >
                            <option value="">Swap seat (optional)...</option>
                            {activeRun.seatIds.map((id) => (
                              <option key={id} value={id}>
                                Replace {seats.find((s) => s.id === id)?.name ?? id}
                              </option>
                            ))}
                          </select>
                          {swapFrom && (
                            <select
                              value={swapTo}
                              onChange={(e) => setSwapTo(e.target.value)}
                              className="flex-1 px-2.5 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                            >
                              <option value="">With...</option>
                              {seats.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-2.5">
                      <button
                        type="submit"
                        disabled={submittingGate}
                        className="px-4 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          {submittingGate
                            ? 'Submitting…'
                            : activeRun.humanGate.kind === 'accept_treaty'
                              ? 'Accept & Finalize Treaty'
                              : activeRun.humanGate.kind === 'manual_turn'
                                ? 'Submit Seat Turn'
                                : 'Submit & Continue'}
                        </span>
                      </button>
                    </div>
                  </form>
                )}

                {/* Standoff -> Treaty State Summary */}
                {activeRun.treatyState && (
                  <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-sm font-semibold">
                        Standoff → Treaty Protocol State
                      </h3>
                      <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                        Standoff rounds: {activeRun.treatyState.standoffRounds} · Accepted points:{' '}
                        {activeRun.treatyState.acceptedPoints.length}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                      <div className="space-y-1.5">
                        <div className="font-semibold text-slate-700 dark:text-slate-300">
                          Tallied Accepted Points
                        </div>
                        {activeRun.treatyState.acceptedPoints.length === 0 ? (
                          <div className="text-slate-500">Awaiting standoff concessions…</div>
                        ) : (
                          <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                            {activeRun.treatyState.acceptedPoints.slice(0, 6).map((pt) => (
                              <li key={pt.id}>
                                • {pt.text}{' '}
                                <span className="text-slate-400">({pt.acceptedBy.join(', ')})</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="font-semibold text-slate-700 dark:text-slate-300">
                          Drafters & Peer Vote
                        </div>
                        {activeRun.treatyState.drafterSeatIds.length === 0 ? (
                          <div className="text-slate-500">Selected after Ceasefire Tally</div>
                        ) : (
                          <div className="space-y-1 text-slate-600 dark:text-slate-400">
                            <div>
                              Drafters:{' '}
                              {activeRun.treatyState.drafterSeatIds
                                .map((id) => seats.find((s) => s.id === id)?.name ?? id)
                                .join(', ')}
                            </div>
                            {activeRun.treatyState.winningDrafterSeatId && (
                              <div className="text-emerald-600 dark:text-emerald-400 font-medium">
                                Winning draft:{' '}
                                {seats.find((s) => s.id === activeRun.treatyState?.winningDrafterSeatId)?.name}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="font-semibold text-slate-700 dark:text-slate-300">
                          Amendments & Sign-Off
                        </div>
                        {Object.keys(activeRun.treatyState.signatures).length > 0 ? (
                          <div className="space-y-1">
                            {Object.entries(activeRun.treatyState.signatures).map(([sid, sig]) => (
                              <div key={sid} className="text-slate-600 dark:text-slate-400">
                                <span className="font-medium text-slate-900 dark:text-slate-100">
                                  {seats.find((s) => s.id === sid)?.name ?? sid}:
                                </span>{' '}
                                <span
                                  className={
                                    sig.sign === 'yes'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : sig.sign === 'objection'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-red-600 dark:text-red-400'
                                  }
                                >
                                  {sig.sign}
                                </span>
                                {sig.objection ? ` — ${sig.objection}` : ''}
                              </div>
                            ))}
                          </div>
                        ) : activeRun.treatyState.amendments.length > 0 ? (
                          <div className="space-y-1 text-slate-600 dark:text-slate-400">
                            {activeRun.treatyState.amendments.map((am, i) => (
                              <div key={i}>
                                {am.seatName}: {am.decision ?? 'Pending'} — {am.amendment.slice(0, 70)}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-slate-500">Pending vote & amendments</div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Verdict / Final Treaty Card */}
                {activeRun.verdictText && (
                  <div className="p-5 rounded-lg border border-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                        {activeRun.treatyState ? 'Final Accepted Treaty' : 'Final Verdict'}
                      </h3>
                      <div className="flex items-center gap-3 text-xs">
                        <div className="flex items-center gap-1">
                          <span className="text-slate-500">Rate:</span>
                          {[1, 2, 3, 4, 5].map((star) => (
                            <button
                              key={star}
                              type="button"
                              onClick={() =>
                                void api
                                  .patchRun(activeRun.id, { rating: star })
                                  .then((r) => setActiveRun(r.run))
                              }
                              className={`font-mono ${
                                (activeRun.rating ?? 0) >= star
                                  ? 'text-amber-500 font-bold'
                                  : 'text-slate-400'
                              }`}
                            >
                              ★
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="text-sm leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                      {activeRun.verdictText}
                    </div>
                  </div>
                )}

                {/* Live Turns Display (Steps or Board View) */}
                {readMode === 'board' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {activeRun.seatIds.map((sid) => {
                      const seat = seats.find((s) => s.id === sid);
                      const seatTurns = activeRun.turns.filter((t) => t.seatId === sid);
                      return (
                        <div
                          key={sid}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden flex flex-col"
                        >
                          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-display text-xs font-semibold">
                            {seat?.name ?? sid}
                          </div>
                          <div className="p-4 space-y-4 overflow-y-auto max-h-[560px]">
                            {seatTurns.length === 0 ? (
                              <p className="text-xs text-slate-500">No turns yet.</p>
                            ) : (
                              seatTurns.map((t) => {
                                const text = t.status === 'streaming' ? streamingOutputs[t.id] ?? t.output : t.output;
                                return (
                                  <div key={t.id} className="space-y-1 pb-3 border-b border-slate-100 dark:border-slate-800 last:border-b-0">
                                    <div className="text-[11px] font-mono text-slate-500">
                                      {t.stepKey} · {t.durationMs ? `${(t.durationMs / 1000).toFixed(1)}s` : t.status}
                                    </div>
                                    <div className="text-xs leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                                      {text || (t.error ? `Error: ${t.error}` : 'Generating…')}
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {activeRun.steps
                      .filter((st) => st.status !== 'pending')
                      .map((st) => {
                        const stepTurns = activeRun.turns.filter((t) => t.stepKey === st.stepKey);
                        return (
                          <div
                            key={st.stepKey}
                            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden"
                          >
                            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                                  {st.title}
                                  {st.round > 1 ? ` · Round ${st.round}` : ''}
                                </span>
                                <span className="text-xs text-slate-500 dark:text-slate-400">
                                  · {st.blockKind}
                                </span>
                              </div>
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                {st.summary || st.status}
                              </span>
                            </div>

                            {stepTurns.length > 0 && (
                              <div
                                className={`grid grid-cols-1 ${
                                  stepTurns.length > 1 ? 'lg:grid-cols-2' : ''
                                } divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800`}
                              >
                                {stepTurns.map((t) => {
                                  const liveText =
                                    t.status === 'streaming'
                                      ? streamingOutputs[t.id] ?? t.output
                                      : t.output;
                                  return (
                                    <div key={t.id} className="p-5 space-y-2.5 min-w-0">
                                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                        <div className="flex items-center gap-2">
                                          <span className="font-display font-semibold text-slate-900 dark:text-slate-100">
                                            {t.seatName}
                                          </span>
                                          <span className="text-slate-500 font-mono text-[11px]">
                                            {t.model} · {t.thinkingLevel}
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] text-slate-500">
                                          {t.readySignal && (
                                            <span
                                              className={
                                                t.readySignal === 'READY'
                                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                                  : 'text-amber-600 dark:text-amber-400 font-semibold'
                                              }
                                            >
                                              {t.readySignal}
                                            </span>
                                          )}
                                          {t.durationMs !== null && (
                                            <span>{(t.durationMs / 1000).toFixed(1)}s</span>
                                          )}
                                          {t.tokenEstimate !== null && <span>~{t.tokenEstimate} tok</span>}
                                        </div>
                                      </div>

                                      {t.error ? (
                                        <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                                          {t.error}
                                        </div>
                                      ) : (
                                        <div className="text-sm leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-200 break-words">
                                          {liveText ||
                                            (t.status === 'awaiting_manual'
                                              ? 'Waiting for Owner-Driven turn input above.'
                                              : 'Streaming response…')}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                )}

                {/* Post-Run Follow-Up, Chaining & Lesson Extraction */}
                {(activeRun.status === 'completed' || activeRun.turns.some((t) => t.status === 'done')) && (
                  <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="font-display text-xs font-semibold">Next Actions</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Extract durable lessons into Memory or chain this run’s results into another recipe.
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleExtractLessons}
                        disabled={extractingLessons}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-sky-500"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>{extractingLessons ? 'Extracting…' : 'Extract Lessons'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleChainNext('standoff')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-sky-500"
                      >
                        <GitBranch className="w-3.5 h-3.5" />
                        <span>Chain → Standoff</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleChainNext('debate')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                        <span>Follow-Up Debate</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {/* === TAB 3: PROJECTS & PLANNED THREADS === */}
      {tab === 'projects' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <aside className="xl:col-span-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold">Projects</h2>
              <button
                type="button"
                onClick={() => setNewProjOpen((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-sky-500"
              >
                <Plus className="w-3.5 h-3.5" /> New Project
              </button>
            </div>

            {newProjOpen && (
              <form
                onSubmit={handleCreateProject}
                className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3"
              >
                <input
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  required
                  placeholder="Project name"
                  className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
                <input
                  value={newProjGoal}
                  onChange={(e) => setNewProjGoal(e.target.value)}
                  placeholder="Primary goal"
                  className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                />
                <input
                  value={newProjDone}
                  onChange={(e) => setNewProjDone(e.target.value)}
                  placeholder="Definition of done"
                  className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={newProjDeadline}
                    onChange={(e) => setNewProjDeadline(e.target.value)}
                    className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                  <select
                    value={newProjProductId}
                    onChange={(e) => setNewProjProductId(e.target.value)}
                    className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  >
                    <option value="">No product</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <button type="submit" className="px-3 py-1.5 rounded-md bg-sky-600 text-white text-xs font-semibold">
                    Create
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewProjOpen(false)}
                    className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
              {projects.map((p) => {
                const doneCount = p.plannedThreads.filter((c) => c.finished).length;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedProjectId(p.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      p.id === selectedProjectId
                        ? 'bg-sky-50/70 dark:bg-sky-500/12'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {p.name}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {doneCount}/{p.plannedThreads.length} planned threads done · Deadline {p.deadline || '—'}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          <section className="xl:col-span-8 space-y-5">
            {!activeProject ? (
              <div className="p-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center text-sm text-slate-500">
                Select or create a project to manage planned threads and shared context.
              </div>
            ) : (
              <>
                <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <FolderKanban className="w-3.5 h-3.5" />
                        <span>
                          {products.find((pr) => pr.id === activeProject.productId)?.name ?? 'Standalone Project'} ·
                          Deadline {activeProject.deadline || '—'}
                        </span>
                      </div>
                      <h2 className="mt-1 font-display text-lg font-bold">{activeProject.name}</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void api.patchProject(activeProject.id, { trash: true }).then(() => {
                          onToast('Project moved to Trash.');
                          setSelectedProjectId(null);
                          void loadAll();
                        });
                      }}
                      className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-500"
                      title="Move project to Trash"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">Goal</div>
                      <p className="mt-1 text-slate-600 dark:text-slate-400">{activeProject.goal || '—'}</p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">Done Looks Like</div>
                      <p className="mt-1 text-slate-600 dark:text-slate-400">
                        {activeProject.definitionOfDone || '—'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Planned Threads */}
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div>
                      <h3 className="font-display text-sm font-semibold">Planned Threads</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Dependency-aware workstreams launching directly into the unified Blocks Engine.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewThreadOpen((v) => !v)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-sky-500"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Thread
                    </button>
                  </div>

                  {newThreadOpen && (
                    <form
                      onSubmit={handleAddPlannedThread}
                      className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 space-y-3"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <input
                          value={threadName}
                          onChange={(e) => setThreadName(e.target.value)}
                          required
                          placeholder="Thread title"
                          className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        />
                        <select
                          value={threadRecipeId}
                          onChange={(e) => setThreadRecipeId(e.target.value)}
                          className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        >
                          {recipes.map((r) => (
                            <option key={r.id} value={r.id}>
                              Recipe: {r.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        value={threadGoal}
                        onChange={(e) => setThreadGoal(e.target.value)}
                        placeholder="Question / goal for this thread"
                        className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                      {activeProject.plannedThreads.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-slate-500">Waits on:</span>
                          {activeProject.plannedThreads.map((c) => {
                            const checked = threadDependsOn.includes(c.id);
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() =>
                                  setThreadDependsOn((prev) =>
                                    checked ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                                  )
                                }
                                className={`px-2 py-1 rounded border text-[11px] ${
                                  checked
                                    ? 'border-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                    : 'border-slate-200 dark:border-slate-700'
                                }`}
                              >
                                {c.name}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="flex gap-2">
                        <button type="submit" className="px-3 py-1.5 rounded bg-sky-600 text-white text-xs font-semibold">
                          Save Thread
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewThreadOpen(false)}
                          className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {activeProject.plannedThreads.length === 0 ? (
                      <div className="p-6 text-xs text-slate-500">No planned threads yet.</div>
                    ) : (
                      activeProject.plannedThreads.map((card, i) => {
                        const state = computePlanCardState(card, activeProject.plannedThreads, runs);
                        return (
                          <div key={card.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-2 text-xs">
                                <span className="font-mono text-slate-400">#{i + 1}</span>
                                <span
                                  className={
                                    state === 'finished'
                                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                      : state === 'ready'
                                        ? 'text-sky-600 dark:text-sky-400 font-medium'
                                        : state === 'running'
                                          ? 'text-amber-600 dark:text-amber-400 font-medium'
                                          : 'text-slate-400'
                                  }
                                >
                                  {state === 'finished'
                                    ? 'Finished'
                                    : state === 'ready'
                                      ? 'Ready to start'
                                      : state === 'running'
                                        ? 'Running'
                                        : 'Waiting on dependency'}
                                </span>
                                <span className="text-slate-400">·</span>
                                <span className="text-slate-500">
                                  {recipes.find((r) => r.id === card.recipeId)?.name ?? card.recipeId}
                                </span>
                              </div>
                              <div className="text-sm font-medium">{card.name}</div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">{card.goal}</div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {card.runId && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedRunId(card.runId);
                                    setTab('runs');
                                  }}
                                  className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                                >
                                  Open Run
                                </button>
                              )}
                              {state === 'ready' && (
                                <button
                                  type="button"
                                  onClick={() => launchPlannedThread(activeProject, card)}
                                  className="px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                                >
                                  Launch
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void toggleThreadFinished(card.id)}
                                className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                              >
                                {card.finished ? 'Reopen' : 'Mark Finished'}
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Project Context Notes */}
                <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
                  <h3 className="font-display text-sm font-semibold">Shared Context Notes</h3>
                  <div className="space-y-2.5">
                    {activeProject.notes.map((n) => (
                      <div key={n.id} className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 space-y-1">
                        <div className="text-xs font-semibold">{n.title}</div>
                        <div className="text-xs text-slate-600 dark:text-slate-400 whitespace-pre-wrap">
                          {n.content}
                        </div>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={handleAddProjectNote} className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <input
                      value={newProjNoteTitle}
                      onChange={(e) => setNewProjNoteTitle(e.target.value)}
                      placeholder="Add context note title..."
                      className="w-full px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                    />
                    <textarea
                      value={newProjNoteBody}
                      onChange={(e) => setNewProjNoteBody(e.target.value)}
                      rows={2}
                      placeholder="Note body automatically attached when launching threads..."
                      className="w-full px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-sky-500"
                    >
                      Save Context Note
                    </button>
                  </form>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* === TAB 4: ARCHIVE === */}
      {tab === 'archive' && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
          {archivedRuns.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No archived runs. Archive completed runs from the Live Runner to keep your active list focused.
            </div>
          ) : (
            archivedRuns.map((r) => (
              <div key={r.id} className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">{r.title}</div>
                  <div className="text-xs text-slate-500">
                    {r.recipeName} · {r.turns.length} turn(s)
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void api.patchRun(r.id, { archived: false }).then(() => {
                      onToast('Run restored to active workspace.');
                      void loadAll();
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-sky-500"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Restore
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
