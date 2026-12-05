import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  ArrowUpRight,
  Ban,
  CheckCircle2,
  Clock,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../lib/api.ts';
import type {
  MachineLane,
  OrchestrationTask,
  OrchestrationTaskStatus,
  QueueItem,
  TaskPriority,
  ThroughputSummary,
} from '../shared/types.ts';

const TASK_STATUSES: OrchestrationTaskStatus[] = [
  'Queued',
  'Processing',
  'Completed',
  'Failed',
];

const PRIORITY_LEVELS: TaskPriority[] = ['High', 'Medium', 'Low'];

const PRIORITY_RANK: Record<TaskPriority, number> = {
  High: 0,
  Medium: 1,
  Low: 2,
};

const PRIORITY_TEXT_CLASS: Record<TaskPriority, string> = {
  High: 'text-rose-600 dark:text-rose-400 font-semibold',
  Medium: 'text-amber-600 dark:text-amber-400 font-medium',
  Low: 'text-slate-500 dark:text-slate-400 font-normal',
};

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

const UNDO_WINDOW_MS = 5000;

type TaskSortMode = 'priority' | 'recent' | 'progress';

interface BulkUndoToastState {
  undoToken: string;
  action: 'pause' | 'resume' | 'cancel';
  updatedCount: number;
  skippedCount: number;
  expiresAt: number;
  remainingMs: number;
}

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

interface ChartTooltipPayloadItem {
  name?: string;
  value?: number;
  dataKey?: string;
  color?: string;
}

function ThroughputTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: ChartTooltipPayloadItem[];
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const completed = payload.find((p) => p.dataKey === 'completed')?.value ?? 0;
  const failed = payload.find((p) => p.dataKey === 'failed')?.value ?? 0;
  const total = completed + failed;

  return (
    <div className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] px-3 py-2 shadow-lg text-xs">
      <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mb-1">
        {label} — {total} task{total === 1 ? '' : 's'}
      </div>
      <div className="space-y-0.5 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4 text-emerald-600 dark:text-emerald-400">
          <span>Completed</span>
          <span className="font-semibold">{completed}</span>
        </div>
        <div className="flex items-center justify-between gap-4 text-red-600 dark:text-red-400">
          <span>Failed</span>
          <span className="font-semibold">{failed}</span>
        </div>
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
  const [throughput, setThroughput] = useState<ThroughputSummary | null>(null);
  const [statusFilter, setStatusFilter] = useState<'All' | OrchestrationTaskStatus>('All');
  const [priorityFilter, setPriorityFilter] = useState<'All' | TaskPriority>('All');
  const [sortMode, setSortMode] = useState<TaskSortMode>('priority');
  const [search, setSearch] = useState('');
  const [selectedRunIds, setSelectedRunIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState<'pause' | 'resume' | 'cancel' | null>(null);
  const [undoToast, setUndoToast] = useState<BulkUndoToastState | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyRunId, setBusyRunId] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<{
    rssMb: number;
    heapUsedMb: number;
    uptimeSec: number;
    nodeVersion: string;
  } | null>(null);

  const selectAllRef = useRef<HTMLInputElement | null>(null);

  async function load(manual = false) {
    if (manual) setRefreshing(true);
    try {
      const res = await api.listMachines();
      setLanes(res.lanes);
      setQueue(res.queue);
      setTasks(res.orchestrationTasks);
      setThroughput(res.throughput24h);
      setMetrics(res.serverMetrics);
      setSelectedRunIds((prev) => {
        if (prev.size === 0) return prev;
        const validIds = new Set(res.orchestrationTasks.map((t) => t.runId));
        const next = new Set<string>();
        for (const id of prev) {
          if (validIds.has(id)) next.add(id);
        }
        return next.size === prev.size ? prev : next;
      });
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

  // 5-second countdown ticker for bulk operation undo toast
  useEffect(() => {
    if (!undoToast || undoing) return;
    const interval = setInterval(() => {
      const remaining = undoToast.expiresAt - Date.now();
      if (remaining <= 0) {
        setUndoToast(null);
      } else {
        setUndoToast((cur) => (cur ? { ...cur, remainingMs: remaining } : null));
      }
    }, 50);
    return () => clearInterval(interval);
  }, [undoToast?.undoToken, undoing]);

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
      onToast('Queue item prioritized to High.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handlePriorityChange(task: OrchestrationTask, nextPriority: TaskPriority) {
    if (task.priorityLevel === nextPriority) return;
    const score = nextPriority === 'High' ? 30 : nextPriority === 'Low' ? 10 : 20;
    setTasks((prev) =>
      prev.map((t) =>
        t.runId === task.runId ? { ...t, priorityLevel: nextPriority, priority: score } : t
      )
    );
    try {
      await api.patchRun(task.runId, { priority: nextPriority });
      await load(false);
      onToast(`Set "${task.title}" priority to ${nextPriority}.`);
    } catch (err) {
      await load(false);
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handleSingleAction(task: OrchestrationTask, action: 'pause' | 'resume' | 'cancel') {
    if (busyRunId) return;
    setBusyRunId(task.runId);
    try {
      if (action === 'resume') {
        await api.resumeRun(task.runId);
        onToast(`Resumed "${task.title}".`);
      } else if (action === 'pause') {
        await api.pauseRun(task.runId);
        onToast(`Paused "${task.title}".`);
      } else {
        await api.stopRun(task.runId);
        onToast(`Cancelled "${task.title}".`);
      }
      await load(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyRunId(null);
    }
  }

  async function handleBulkAction(action: 'pause' | 'resume' | 'cancel') {
    const ids = Array.from(selectedRunIds);
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(action);
    try {
      const res = await api.bulkOperateRuns(ids, action);
      await load(false);
      setSelectedRunIds(new Set());
      if (res.updatedIds.length === 0) {
        onToast(`No selected tasks were eligible to ${action}.`, 'error');
      } else if (res.undoToken) {
        setUndoToast({
          undoToken: res.undoToken,
          action,
          updatedCount: res.updatedIds.length,
          skippedCount: res.skippedIds.length,
          expiresAt: Date.now() + UNDO_WINDOW_MS,
          remainingMs: UNDO_WINDOW_MS,
        });
      } else {
        const verb = action === 'pause' ? 'Paused' : action === 'resume' ? 'Resumed' : 'Cancelled';
        onToast(`${verb} ${res.updatedIds.length} task${res.updatedIds.length === 1 ? '' : 's'}.`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBulkBusy(null);
    }
  }

  async function handleUndoBulk() {
    if (!undoToast || undoing) return;
    const token = undoToast.undoToken;
    const actionLabel = undoToast.action;
    setUndoing(true);
    try {
      const res = await api.undoBulkRuns(token);
      setUndoToast(null);
      await load(false);
      onToast(
        `Reverted bulk ${actionLabel} for ${res.restoredIds.length} task${res.restoredIds.length === 1 ? '' : 's'}.`
      );
    } catch (err) {
      setUndoToast(null);
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setUndoing(false);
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
    const filtered = tasks.filter((t) => {
      if (statusFilter !== 'All' && t.status !== statusFilter) return false;
      if (priorityFilter !== 'All' && t.priorityLevel !== priorityFilter) return false;
      if (!q) return true;
      const laneName = laneNameById[t.laneId] ?? t.laneId;
      return (
        t.title.toLowerCase().includes(q) ||
        t.recipeName.toLowerCase().includes(q) ||
        t.currentStepTitle.toLowerCase().includes(q) ||
        t.seatSummary.toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q) ||
        t.priorityLevel.toLowerCase().includes(q) ||
        laneName.toLowerCase().includes(q)
      );
    });

    const isActive = (st: OrchestrationTaskStatus) => st === 'Processing' || st === 'Queued';
    const statusOrder: Record<OrchestrationTaskStatus, number> = {
      Processing: 0,
      Queued: 1,
      Failed: 2,
      Completed: 3,
    };

    return [...filtered].sort((a, b) => {
      if (sortMode === 'recent') {
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      if (sortMode === 'progress') {
        return b.progressPct - a.progressPct || b.updatedAt.localeCompare(a.updatedAt);
      }
      const activeDiff = (isActive(a.status) ? 0 : 1) - (isActive(b.status) ? 0 : 1);
      if (activeDiff !== 0) return activeDiff;
      const prioDiff = PRIORITY_RANK[a.priorityLevel] - PRIORITY_RANK[b.priorityLevel];
      if (prioDiff !== 0) return prioDiff;
      if (b.priority !== a.priority) return b.priority - a.priority;
      const stDiff = statusOrder[a.status] - statusOrder[b.status];
      if (stDiff !== 0) return stDiff;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [tasks, statusFilter, priorityFilter, sortMode, search, laneNameById]);

  const selectedVisibleCount = useMemo(
    () => visibleTasks.filter((t) => selectedRunIds.has(t.runId)).length,
    [visibleTasks, selectedRunIds]
  );

  const allVisibleSelected =
    visibleTasks.length > 0 && selectedVisibleCount === visibleTasks.length;
  const someVisibleSelected =
    selectedVisibleCount > 0 && selectedVisibleCount < visibleTasks.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  function toggleSelectAllVisible() {
    if (allVisibleSelected) {
      setSelectedRunIds((prev) => {
        const next = new Set(prev);
        for (const t of visibleTasks) next.delete(t.runId);
        return next;
      });
    } else {
      setSelectedRunIds((prev) => {
        const next = new Set(prev);
        for (const t of visibleTasks) next.add(t.runId);
        return next;
      });
    }
  }

  function toggleRowSelection(runId: string) {
    setSelectedRunIds((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  }

  function selectActiveTasks() {
    const activeIds = visibleTasks
      .filter((t) => t.status === 'Processing' || t.status === 'Queued')
      .map((t) => t.runId);
    setSelectedRunIds(new Set(activeIds));
  }

  const selectedCount = selectedRunIds.size;
  const hasTaskFilters =
    statusFilter !== 'All' || priorityFilter !== 'All' || search.trim().length > 0;

  const undoVerb =
    undoToast?.action === 'pause'
      ? 'Paused'
      : undoToast?.action === 'resume'
        ? 'Resumed'
        : 'Cancelled';
  const undoSecondsLeft = undoToast ? Math.max(1, Math.ceil(undoToast.remainingMs / 1000)) : 0;
  const undoPctLeft = undoToast
    ? Math.max(0, Math.min(100, (undoToast.remainingMs / UNDO_WINDOW_MS) * 100))
    : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Machines & Queue Monitor
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Monitor 24-hour task throughput, reorder active queue priority, execute reversible bulk operations, and configure compute guardrails.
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

      {/* Top Mini-Dashboard: 24h Throughput Stacked Bar Chart + Live Queue Snapshot */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Stacked Bar Chart: Completed vs Failed (Last 24h) */}
        <div className="xl:col-span-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Task Throughput — Last 24 Hours
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Hourly stacked distribution of Completed vs Failed orchestration tasks.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
              <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
                Completed: {throughput?.totalCompleted ?? 0}
              </span>
              <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400 font-medium">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-500 inline-block" />
                Failed: {throughput?.totalFailed ?? 0}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Success:{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {throughput && throughput.successRatePct !== null
                    ? `${throughput.successRatePct}%`
                    : '—'}
                </span>
              </span>
            </div>
          </div>

          <div className="h-[185px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={throughput?.buckets ?? []}
                margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                barCategoryGap="22%"
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="currentColor"
                  className="text-slate-200 dark:text-slate-800"
                />
                <XAxis
                  dataKey="label"
                  interval={3}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                  content={<ThroughputTooltip />}
                />
                <Bar
                  dataKey="completed"
                  name="Completed"
                  stackId="throughput"
                  fill="#10b981"
                  radius={[0, 0, 0, 0]}
                  maxBarSize={20}
                />
                <Bar
                  dataKey="failed"
                  name="Failed"
                  stackId="throughput"
                  fill="#ef4444"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={20}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Live Queue Status Summary (2x2 Tabular KPI Grid) */}
        <div className="xl:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] grid grid-cols-2 divide-x divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
          <div className="p-5 flex flex-col justify-between">
            <div className="text-xs text-slate-500 dark:text-slate-400">Processing</div>
            <div className="mt-2 font-mono tabular-nums text-3xl font-semibold text-sky-600 dark:text-sky-400">
              {counts.Processing}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Active runs executing
            </div>
          </div>
          <div className="p-5 flex flex-col justify-between">
            <div className="text-xs text-slate-500 dark:text-slate-400">Queued / Pending</div>
            <div className="mt-2 font-mono tabular-nums text-3xl font-semibold text-amber-600 dark:text-amber-400">
              {counts.Queued}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Paused or awaiting slot
            </div>
          </div>
          <div className="p-5 flex flex-col justify-between">
            <div className="text-xs text-slate-500 dark:text-slate-400">Completed</div>
            <div className="mt-2 font-mono tabular-nums text-3xl font-semibold text-emerald-600 dark:text-emerald-400">
              {counts.Completed}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Recent finalized tasks
            </div>
          </div>
          <div className="p-5 flex flex-col justify-between">
            <div className="text-xs text-slate-500 dark:text-slate-400">Failed / Cancelled</div>
            <div className="mt-2 font-mono tabular-nums text-3xl font-semibold text-red-600 dark:text-red-400">
              {counts.Failed}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Stopped or errored
            </div>
          </div>
        </div>
      </section>

      {/* Queue Monitor Panel */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Queue Monitor
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Active and pending tasks ordered by importance. Select multiple tasks for bulk Pause, Resume, or Cancel with 5-second undo.
              </p>
            </div>
            <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
              {visibleTasks.length} of {tasks.length} task{tasks.length === 1 ? '' : 's'}
            </span>
          </div>

          {/* Filters & Sort Row */}
          <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3">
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

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <select
                aria-label="Filter by priority"
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value as 'All' | TaskPriority)}
                className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="All">All Priorities</option>
                {PRIORITY_LEVELS.map((p) => (
                  <option key={p} value={p}>
                    Priority: {p}
                  </option>
                ))}
              </select>

              <select
                aria-label="Sort queue tasks"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as TaskSortMode)}
                className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="priority">Order: Priority (High → Low)</option>
                <option value="recent">Order: Most Recent</option>
                <option value="progress">Order: Progress %</option>
              </select>

              <div className="relative w-full sm:w-60">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search orchestration tasks"
                  placeholder="Search tasks, recipes..."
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

          {/* Bulk Action Controls Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-200">
                {selectedCount} selected
              </span>
              {visibleTasks.length > 0 && (
                <button
                  type="button"
                  onClick={selectActiveTasks}
                  className="text-sky-600 dark:text-sky-400 hover:underline font-medium"
                >
                  Select active
                </button>
              )}
              {selectedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedRunIds(new Set())}
                  className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Clear selection
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedCount === 0 || bulkBusy !== null}
                onClick={() => void handleBulkAction('pause')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-amber-500 hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>{bulkBusy === 'pause' ? 'Pausing…' : 'Pause'}</span>
              </button>

              <button
                type="button"
                disabled={selectedCount === 0 || bulkBusy !== null}
                onClick={() => void handleBulkAction('resume')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{bulkBusy === 'resume' ? 'Resuming…' : 'Resume'}</span>
              </button>

              <button
                type="button"
                disabled={selectedCount === 0 || bulkBusy !== null}
                onClick={() => void handleBulkAction('cancel')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-red-600 dark:text-red-400 hover:border-red-500 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>{bulkBusy === 'cancel' ? 'Cancelling…' : 'Cancel'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Column Headers (Desktop) */}
        {visibleTasks.length > 0 && (
          <div className="hidden lg:grid lg:grid-cols-12 gap-3 px-5 py-2.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 items-center">
            <div className="col-span-4 flex items-center gap-3">
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleSelectAllVisible}
                aria-label="Select all visible tasks"
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-sky-600 cursor-pointer"
              />
              <span>Orchestration Task</span>
            </div>
            <div className="col-span-2">Priority</div>
            <div className="col-span-2">Status</div>
            <div className="col-span-2">Progress</div>
            <div className="col-span-2 text-right">Actions</div>
          </div>
        )}

        {/* Task Rows */}
        {visibleTasks.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {hasTaskFilters
                ? 'No orchestration tasks match your current status, priority, or search filter.'
                : 'No orchestration tasks have been recorded yet. Start a run in Workspace to manage priority, progress, throughput, and bulk actions here.'}
            </p>
            <div className="flex items-center justify-center gap-2">
              {hasTaskFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('All');
                    setPriorityFilter('All');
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
              const isSelected = selectedRunIds.has(task.runId);
              const canPause =
                task.rawRunStatus === 'running' ||
                task.rawRunStatus === 'queued' ||
                task.rawRunStatus === 'needs_you';
              const canResume =
                task.rawRunStatus === 'paused' ||
                task.rawRunStatus === 'stopped' ||
                task.rawRunStatus === 'failed';
              const canCancel =
                task.rawRunStatus !== 'completed' && task.rawRunStatus !== 'stopped';

              return (
                <div
                  key={task.id}
                  className={`px-5 py-4 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center transition-colors ${
                    isSelected
                      ? 'bg-sky-50/70 dark:bg-sky-500/10'
                      : 'hover:bg-slate-50/70 dark:hover:bg-slate-900/40'
                  }`}
                >
                  {/* Checkbox + Task Metadata */}
                  <div className="lg:col-span-4 flex items-start gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleRowSelection(task.runId)}
                      aria-label={`Select task ${task.title}`}
                      className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-sky-600 cursor-pointer shrink-0"
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {task.title}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                        {task.currentStepTitle}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span>{task.recipeName}</span>
                        <span>·</span>
                        <span>{laneLabel}</span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(task.updatedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Priority Selector Column */}
                  <div className="lg:col-span-2 flex items-center gap-2">
                    <span className="lg:hidden text-xs text-slate-500 dark:text-slate-400">
                      Priority:
                    </span>
                    <select
                      aria-label={`Priority for ${task.title}`}
                      value={task.priorityLevel}
                      onChange={(e) =>
                        void handlePriorityChange(task, e.target.value as TaskPriority)
                      }
                      className={`px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs focus:outline-none focus:border-sky-500 ${PRIORITY_TEXT_CLASS[task.priorityLevel]}`}
                    >
                      {PRIORITY_LEVELS.map((level) => (
                        <option key={level} value={level}>
                          {level}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Status Column */}
                  <div className="lg:col-span-2 flex items-center gap-1.5 text-xs font-semibold">
                    <StatusIcon
                      className={`w-3.5 h-3.5 shrink-0 ${stMeta.text} ${
                        task.status === 'Processing' ? 'animate-spin' : ''
                      }`}
                    />
                    <span className={stMeta.text}>{task.status}</span>
                  </div>

                  {/* Progress Bar Column */}
                  <div className="lg:col-span-2">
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
                    {canPause && (
                      <button
                        type="button"
                        disabled={busyRunId === task.runId}
                        onClick={() => void handleSingleAction(task, 'pause')}
                        title="Pause task"
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-500 hover:text-amber-600 dark:hover:text-amber-400 disabled:opacity-50"
                      >
                        <Pause className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canResume && (
                      <button
                        type="button"
                        disabled={busyRunId === task.runId}
                        onClick={() => void handleSingleAction(task, 'resume')}
                        title="Resume task"
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canCancel && (
                      <button
                        type="button"
                        disabled={busyRunId === task.runId}
                        onClick={() => void handleSingleAction(task, 'cancel')}
                        title="Cancel task"
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-red-500 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-50"
                      >
                        <Ban className="w-3.5 h-3.5" />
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

      {/* Active Per-Seat Turns In Flight */}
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
                  <span className={PRIORITY_TEXT_CLASS[q.priorityLevel ?? 'Medium']}>
                    {q.priorityLevel ?? 'Medium'}
                  </span>
                  <span className="font-mono tabular-nums text-sky-600 dark:text-sky-400 font-medium">
                    {q.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handlePrioritize(q.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:border-sky-500"
                  >
                    <ArrowUp className="w-3 h-3" /> Boost to High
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

      {/* 5-Second Reversible Bulk Operation Undo Toast */}
      {undoToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 w-[min(24rem,calc(100vw-2.5rem))] rounded-lg border border-slate-700 dark:border-slate-600 bg-slate-900 dark:bg-slate-800 text-slate-100 shadow-2xl overflow-hidden"
        >
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">
                {undoVerb} {undoToast.updatedCount} task{undoToast.updatedCount === 1 ? '' : 's'}
                {undoToast.skippedCount > 0 ? ` (${undoToast.skippedCount} skipped)` : ''}
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-300">
                Revert available for {undoSecondsLeft}s
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={undoing}
                onClick={() => void handleUndoBulk()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold disabled:opacity-60 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{undoing ? 'Reverting…' : 'Undo'}</span>
              </button>
              <button
                type="button"
                onClick={() => setUndoToast(null)}
                aria-label="Dismiss undo notification"
                className="p-1 rounded text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="h-1 w-full bg-slate-800 dark:bg-slate-700">
            <div
              className="h-full bg-sky-400 transition-[width] duration-75 ease-linear"
              style={{ width: `${undoPctLeft}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
