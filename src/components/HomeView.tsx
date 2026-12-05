import React, { useEffect, useState } from 'react';
import { ArrowRight, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, type HomeData } from '../lib/api.ts';
import type { ViewId } from './StudioShell.tsx';

interface HomeViewProps {
  onNavigate: (view: ViewId, targetId?: string) => void;
  onStartRecipe: (recipeId: string) => void;
}

const STATUS_TEXT: Record<string, { label: string; cls: string }> = {
  running: { label: 'Running', cls: 'text-sky-600 dark:text-sky-400' },
  needs_you: { label: 'Needs you', cls: 'text-amber-600 dark:text-amber-400 font-semibold' },
  completed: { label: 'Completed', cls: 'text-emerald-600 dark:text-emerald-400' },
  paused: { label: 'Paused', cls: 'text-slate-500 dark:text-slate-400' },
  stopped: { label: 'Stopped', cls: 'text-slate-500 dark:text-slate-400' },
  failed: { label: 'Failed', cls: 'text-red-600 dark:text-red-400 font-semibold' },
  queued: { label: 'Queued', cls: 'text-slate-500 dark:text-slate-400' },
};

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}

export function HomeView({ onNavigate, onStartRecipe }: HomeViewProps) {
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.home();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      void api.home().then(setData).catch(() => {});
    }, 15_000);
    return () => clearInterval(timer);
  }, []);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-64 rounded bg-slate-200 dark:bg-slate-800" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="h-24 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]" />
          ))}
        </div>
        <div className="h-64 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="p-6 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 space-y-3">
        <div className="font-display font-semibold text-red-700 dark:text-red-300">
          Unable to load mission control
        </div>
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        <button
          type="button"
          onClick={load}
          className="px-3.5 py-1.5 rounded-md bg-red-600 text-white text-xs font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  const stats = data!.stats;
  const needs = data!.needs;
  const recentRuns = data!.recentRuns;
  const lanes = data!.lanes;

  return (
    <div className="space-y-8">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Mission Control
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Runs waiting on your judgment appear first. All telemetry reflects live server measurements only.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* 4-Column Tabular KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Needs You</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {stats.needsTotal}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {stats.needsBlocking} blocking decision{stats.needsBlocking === 1 ? '' : 's'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Multi-AI Runs</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {stats.totalRuns}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {stats.activeRuns} active · {stats.completedRuns} completed
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Active AI Seats</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {stats.enabledSeats}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {stats.recipesCount} orchestration recipes ready
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Products</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {stats.liveProducts}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {data!.queue.length} turn{data!.queue.length === 1 ? '' : 's'} currently in queue
          </div>
        </div>
      </div>

      {/* Quick Launch Protocol Strip */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Quick Launch a Recipe
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('recipes')}
            className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap"
          >
            Open Recipe Studio
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              id: 'standoff',
              name: 'Standoff → Treaty',
              desc: 'Multi-round standoff, accepted points tally, drafts, peer vote, amendments, and sign-off.',
              meta: '11 steps · consensus protocol',
            },
            {
              id: 'debate',
              name: 'Debate',
              desc: 'Opening arguments, peer rebuttals scoped strictly to others’ latest points, and your verdict.',
              meta: '3 steps · adversarial',
            },
            {
              id: 'duel',
              name: 'Duel',
              desc: 'Independent side-by-side answers with zero cross-talk until you pick the winner.',
              meta: '2 steps · comparison',
            },
            {
              id: 'single',
              name: 'Single',
              desc: 'Direct, focused response from one selected seat and thinking level.',
              meta: '1 step · fast answer',
            },
          ].map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => onStartRecipe(card.id)}
              className="group text-left p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-sky-500/70 transition-colors flex flex-col justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                    {card.name}
                  </span>
                  <Play className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-500 shrink-0" />
                </div>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {card.desc}
                </p>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">{card.meta}</div>
            </button>
          ))}
        </div>
      </section>

      {/* Main Split: Needs-You Priority Queue + Recent Runs & Lanes */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Needs You Table */}
        <section className="xl:col-span-7 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Needs Your Attention
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Stopped gates, exam promotions, unkeyed APIs, and unread scout briefs
              </p>
            </div>
            <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
              {needs.length} item{needs.length === 1 ? '' : 's'}
            </span>
          </div>

          {needs.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <div className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                All clear — nothing waiting on you
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Start a Debate or Standoff → Treaty run to test multi-seat orchestration.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {needs.map((item) => (
                <div
                  key={item.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={
                          item.severity === 'blocking'
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {item.severity === 'blocking' ? 'Blocking' : 'Review'}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-slate-500 dark:text-slate-400 truncate">
                        {item.sourceLabel}
                      </span>
                    </div>
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {item.subtitle}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.targetView as ViewId, item.targetId)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-600 dark:hover:text-sky-400 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span>Open</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right Column: Recent Runs + Compute Lanes */}
        <div className="xl:col-span-5 space-y-6">
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Runs
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('workspace')}
                className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
              >
                View all
              </button>
            </div>
            {recentRuns.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No multi-AI runs recorded yet. Launch any recipe above to begin.
                </p>
                <button
                  type="button"
                  onClick={() => onStartRecipe('standoff')}
                  className="px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                >
                  Start First Run
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {recentRuns.slice(0, 6).map((run) => {
                  const st = STATUS_TEXT[run.status] ?? { label: run.status, cls: 'text-slate-500' };
                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => onNavigate('workspace', run.id)}
                      className="w-full text-left px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {run.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {run.recipeName} · {run.seatIds.length} seat{run.seatIds.length === 1 ? '' : 's'} ·{' '}
                          <span className="font-mono tabular-nums">{formatTime(run.updatedAt)}</span>
                        </div>
                      </div>
                      <span className={`text-xs whitespace-nowrap shrink-0 ${st.cls}`}>
                        {st.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Execution Lanes
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('machines')}
                className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
              >
                Queue & Guardrails
              </button>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {lanes.map((lane) => (
                <div key={lane.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {lane.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {lane.location}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div
                      className={`text-xs font-medium ${
                        lane.status === 'online'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : lane.status === 'quiet'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {lane.status === 'online'
                        ? 'Online'
                        : lane.status === 'quiet'
                          ? 'Quiet hours'
                          : 'Unconnected'}
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                      Temp {lane.measuredTempC !== null ? `${lane.measuredTempC}°C` : '—'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
