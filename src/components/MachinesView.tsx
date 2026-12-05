import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  MachineLane,
  OrchestrationTask,
  OrchestrationTaskStatus,
  QueueItem,
} from '../shared/types.ts';

const TASK_STATUSES: OrchestrationTaskStatus[] = [
  'Queued',
  'Processing',
  'Completed',
  'Failed',
];

const STATUS_STYLE: Record<
  OrchestrationTaskStatus,
  { text: string; bar: string; icon: React.ComponentType<{ className?: string }> }
> = {
  Queued: {
    text: 'text-amber-600 dark:text-amber-400',
    bar: 'bg-amber-500',
    icon: Clock,
  },
  Processing: {
    text: 'text-sky-600 dark:text-sky-400',
    bar: 'bg-sky-500',
    icon: Loader2,
  },
  Completed: {
    text: 'text-emerald-600 dark:text-emerald-400',
    bar: 'bg-emerald-500',
    icon: CheckCircle2,
  },
  Failed: {
    text: 'text-red-600 dark:text-red-400',
    bar: 'bg-red-500',
    icon: AlertCircle,
  },
};

export interface ProgressBarProps {
  value: number;
  status: OrchestrationTaskStatus;
  completedSteps: number;
  totalSteps: number;
  label?: string;
}

export function ProgressBar({
  value,
  status,
  completedSteps,
  totalSteps,
  label,
}: ProgressBarProps) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  const fillClass = STATUS_STYLE[status].bar;

  return (
    <div className="w-full space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
        <span className="text-slate-600 dark:text-slate-400">
          {completedSteps}/{totalSteps} steps
        </span>
        <span className="font-semibold text-slate-900 dark:text-slate-100">{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={label ?? 'Task progress'}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden"
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${fillClass}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

interface MachinesViewProps {
  onOpenRun?: (runId: string) => void;
  onStartNewRun?: () => void;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export function MachinesView({ onOpenRun, onStartNewRun, onToast }: MachinesViewProps) {
  const [lanes, setLanes] = useState<MachineLane[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [tasks, setTasks] = useState<OrchestrationTask[]>([]);
  const [statusFilter, setStatusFilter] = useState<'All' | OrchestrationTaskStatus>('All');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [busyRunId, setBusyRunId] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<{
    rssMb: number;
    heapUsedMb: number;
    uptimeSec: number;
    nodeVersion: string;
  } | null>(null);

  async function load(manual = false) {
    if (manual) setRefreshing(true);
    try {
      const res = await api.listMachines();
      setLanes(res.lanes);
      setQueue(res.queue);
      setTasks(res.orchestrationTasks);
      setMetrics(res.serverMetrics);
    } catch (err) {
      if (manual) {
        onToast(err instanceof Error ? err.message : String(err), 'error');
      }
    } finally {
      if (manual) setRefreshing(false);
    }
  }

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      void load(false);
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  async function updateLane(id: string, patch: Partial<MachineLane>) {
    try {
      const res = await api.patchMachine(id, patch);
      setLanes((prev) => prev.map((l) => (l.id === id ? res.lane : l)));
      onToast(`Updated lane "${res.lane.name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handlePrioritize(queueId: string) {
    try {
      const res = await api.prioritizeQueue(queueId);
      setQueue(res.queue);
      await load(false);
      onToast('Queue item prioritized.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handlePauseResume(task: OrchestrationTask) {
    if (busyRunId) return;
    setBusyRunId(task.runId);
    try {
      if (task.rawRunStatus === 'paused') {
        await api.resumeRun(task.runId);
        onToast(`Resumed "${task.title}".`);
      } else {
        await api.pauseRun(task.runId);
        onToast(`Paused "${task.title}".`);
      }
      await load(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyRunId(null);
    }
  }

  const laneNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const l of lanes) map[l.id] = l.name;
    return map;
  }, [lanes]);

  const counts = useMemo(() => {
    const tally: Record<OrchestrationTaskStatus, number> = {
      Queued: 0,
      Processing: 0,
      Completed: 0,
      Failed: 0,
    };
    for (const t of tasks) {
      tally[t.status] += 1;
    }
    return tally;
  }, [tasks]);

  const visibleTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (statusFilter !== 'All' && t.status !== statusFilter) return false;
      if (!q) return true;
      const laneName = laneNameById[t.laneId] ?? t.laneId;
      return (
        t.title.toLowerCase().includes(q) ||
        t.recipeName.toLowerCase().includes(q) ||
        t.currentStepTitle.toLowerCase().includes(q) ||
        t.seatSummary.toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q) ||
        laneName.toLowerCase().includes(q)
      );
    });
  }, [tasks, statusFilter, search, laneNameById]);

  const hasTaskFilters = statusFilter !== 'All' || search.trim().length > 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Machines & Queue Monitor
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Track active and pending AI orchestration tasks, step completion progress, live turn scheduling, and compute guardrails.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          {onStartNewRun && (
            <button
              type="button"
              onClick={onStartNewRun}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Run</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Queue Monitor Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Processing</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-sky-600 dark:text-sky-400">
            {counts.Processing}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Queued / Pending</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-amber-600 dark:text-amber-400">
            {counts.Queued}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Completed</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
            {counts.Completed}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Failed</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-red-600 dark:text-red-400">
            {counts.Failed}
          </div>
        </div>
      </div>

      {/* Queue Monitor Panel */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Queue Monitor
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Real-time orchestration task pipeline with step-level progress tracking.
              </p>
            </div>
            <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
              {visibleTasks.length} of {tasks.length} task{tasks.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
            {/* Status Filter Segmented Control */}
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start overflow-x-auto max-w-full">
              <button
                type="button"
                onClick={() => setStatusFilter('All')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap font-mono tabular-nums transition-colors ${
                  statusFilter === 'All'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                All ({tasks.length})
              </button>
              {TASK_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap font-mono tabular-nums transition-colors ${
                    statusFilter === st
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {st} ({counts[st]})
                </button>
              ))}
            </div>

            {/* Search tasks */}
            <div className="relative w-full lg:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search orchestration tasks"
                placeholder="Search tasks, recipes, seats..."
                className="w-full pl-9 pr-8 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear task search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Column Headers (Desktop) */}
        {visibleTasks.length > 0 && (
          <div className="hidden lg:grid lg:grid-cols-12 gap-4 px-5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <div className="col-span-5">Orchestration Task</div>
            <div className="col-span-2">Status</div>
            <div className="col-span-3">Progress</div>
            <div className="col-span-2 text-right">Actions</div>
          </div>
        )}

        {/* Task Rows */}
        {visibleTasks.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {hasTaskFilters
                ? 'No orchestration tasks match your current status filter or search query.'
                : 'No orchestration tasks have been recorded yet. Start a run in Workspace to watch live steps progress here.'}
            </p>
            <div className="flex items-center justify-center gap-2">
              {hasTaskFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('All');
                    setSearch('');
                  }}
                  className="px-3.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-sky-500"
                >
                  Reset Filters
                </button>
              )}
              {onStartNewRun && !hasTaskFilters && (
                <button
                  type="button"
                  onClick={onStartNewRun}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Launch AI Run</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {visibleTasks.map((task) => {
              const stMeta = STATUS_STYLE[task.status];
              const StatusIcon = stMeta.icon;
              const laneLabel = laneNameById[task.laneId] ?? task.laneId;
              const canPause = task.rawRunStatus === 'running';
              const canResume = task.rawRunStatus === 'paused';

              return (
                <div
                  key={task.id}
                  className="px-5 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
                >
                  {/* Task Metadata */}
                  <div className="lg:col-span-5 min-w-0 space-y-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {task.title}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                      {task.currentStepTitle}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span>{task.recipeName}</span>
                      <span>·</span>
                      <span>{laneLabel}</span>
                      <span>·</span>
                      <span className="truncate max-w-[200px]">{task.seatSummary}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(task.updatedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  </div>

                  {/* Status Column */}
                  <div className="lg:col-span-2 flex items-center gap-1.5 text-xs font-semibold">
                    <StatusIcon
                      className={`w-3.5 h-3.5 shrink-0 ${stMeta.text} ${
                        task.status === 'Processing' ? 'animate-spin' : ''
                      }`}
                    />
                    <span className={stMeta.text}>{task.status}</span>
                    {task.priority > 1 && (
                      <span className="font-mono tabular-nums text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        · P{task.priority}
                      </span>
                    )}
                  </div>

                  {/* Progress Bar Column */}
                  <div className="lg:col-span-3">
                    <ProgressBar
                      value={task.progressPct}
                      status={task.status}
                      completedSteps={task.completedSteps}
                      totalSteps={task.totalSteps}
                      label={`${task.title} progress`}
                    />
                  </div>

                  {/* Action Controls */}
                  <div className="lg:col-span-2 flex flex-wrap items-center justify-start lg:justify-end gap-1.5">
                    {task.queueId && (
                      <button
                        type="button"
                        onClick={() => void handlePrioritize(task.queueId!)}
                        title="Move higher in execution queue"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500"
                      >
                        <ArrowUp className="w-3 h-3" />
                        <span>Prioritize</span>
                      </button>
                    )}
                    {(canPause || canResume) && (
                      <button
                        type="button"
                        disabled={busyRunId === task.runId}
                        onClick={() => void handlePauseResume(task)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-50"
                      >
                        {canResume ? (
                          <>
                            <Play className="w-3 h-3" />
                            <span>Resume</span>
                          </>
                        ) : (
                          <>
                            <Pause className="w-3 h-3" />
                            <span>Pause</span>
                          </>
                        )}
                      </button>
                    )}
                    {onOpenRun && (
                      <button
                        type="button"
                        onClick={() => onOpenRun(task.runId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs font-medium text-sky-600 dark:text-sky-400 hover:border-sky-500"
                      >
                        <span>Open</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Per-Seat Turns In Flight (only when turns are actively streaming) */}
      {queue.length > 0 && (
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              In-Flight Seat Turns
            </h2>
            <span className="font-mono tabular-nums text-xs text-sky-600 dark:text-sky-400 font-medium">
              {queue.length} active
            </span>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {queue.map((q) => (
              <div key={q.id} className="px-5 py-3 flex items-center justify-between gap-4 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                    {q.seatName} · {q.stepTitle}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    Run: {q.runTitle} · Lane: {laneNameById[q.laneId] ?? q.laneId}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono tabular-nums text-sky-600 dark:text-sky-400 font-medium">
                    {q.status} (P{q.priority})
                  </span>
                  <button
                    type="button"
                    onClick={() => void handlePrioritize(q.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:border-sky-500"
                  >
                    <ArrowUp className="w-3 h-3" /> Prioritize
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Real Server Process Metrics */}
      {metrics && (
        <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Server RSS Memory</div>
            <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100">
              {metrics.rssMb} MB
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">V8 Heap Used</div>
            <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100">
              {metrics.heapUsedMb} MB
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Process Uptime</div>
            <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100">
              {Math.floor(metrics.uptimeSec / 60)}m {metrics.uptimeSec % 60}s
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Node Runtime</div>
            <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100">
              {metrics.nodeVersion}
            </div>
          </div>
        </div>
      )}

      {/* Configured Compute Lanes */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Compute Lanes & Hardware Guardrails
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Unconnected external sensors strictly read “—” under the Honesty Contract.
          </span>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {lanes.map((lane) => (
            <div key={lane.id} className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              <div className="lg:col-span-5 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {lane.name}
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      lane.status === 'online'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : lane.status === 'quiet'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    · {lane.status}
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{lane.location}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{lane.notes}</div>
              </div>

              <div className="lg:col-span-3 font-mono tabular-nums text-xs space-y-1 text-slate-600 dark:text-slate-300">
                <div>Temp: {lane.measuredTempC !== null ? `${lane.measuredTempC}°C` : '—'}</div>
                <div>VRAM: {lane.measuredVramGb !== null ? `${lane.measuredVramGb} GB` : '—'}</div>
                <div>Floor: {lane.memoryFloorGb !== null ? `${lane.memoryFloorGb} GB` : '—'}</div>
              </div>

              <div className="lg:col-span-4 flex flex-wrap items-center gap-3 justify-start lg:justify-end">
                <label className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Max concurrent:</span>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={lane.maxConcurrent}
                    onChange={(e) =>
                      void updateLane(lane.id, { maxConcurrent: Number(e.target.value) })
                    }
                    className="w-16 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                </label>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {lane.quietHours}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
