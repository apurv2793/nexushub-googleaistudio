import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Boxes,
  Compass,
  Cpu,
  FlaskConical,
  HelpCircle,
  Home,
  Layers,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Send,
  Server,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { NeedsYouItem } from '../shared/types.ts';

export type ViewId =
  | 'home'
  | 'workspace'
  | 'recipes'
  | 'products'
  | 'models'
  | 'toolbelt'
  | 'machines'
  | 'memory'
  | 'settings';

export interface NavEntry {
  id: ViewId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'core' | 'ops';
}

export const NAV_ITEMS: NavEntry[] = [
  { id: 'home', label: 'Home', icon: Home, group: 'core' },
  { id: 'workspace', label: 'Workspace', icon: MessageSquare, group: 'core' },
  { id: 'recipes', label: 'Recipes', icon: FlaskConical, group: 'core' },
  { id: 'memory', label: 'Memory', icon: BookOpen, group: 'core' },
  { id: 'products', label: 'Products', icon: Boxes, group: 'ops' },
  { id: 'models', label: 'Models', icon: Cpu, group: 'ops' },
  { id: 'toolbelt', label: 'Toolbelt', icon: Compass, group: 'ops' },
  { id: 'machines', label: 'Machines', icon: Server, group: 'ops' },
  { id: 'settings', label: 'Settings', icon: Settings, group: 'ops' },
];

const GUIDE_TIPS: Record<ViewId, { title: string; steps: string[] }> = {
  home: {
    title: 'Home — Needs-You Mission Control',
    steps: [
      'Blocking items (runs waiting on your verdict, treaty approval, or manual seat turn) always appear at the top.',
      'Use Quick Launch to start Single, Duel, Debate, or Standoff → Treaty runs in one click.',
      'Click any recent run to reopen its live transcript, extract Memory lessons, or chain another recipe.',
    ],
  },
  workspace: {
    title: 'Workspace — Blocks Engine & Projects',
    steps: [
      'Start Screen lets you pick a recipe, attach context notes or prior runs, toggle live vs. manual seats, and preview exact first-step prompts.',
      'Live Runner streams every seat turn in real time and surfaces interactive gates for Ceasefire, Tie-Break Vote, Amendments, Sign-Off, and Owner Verdict.',
      'Projects organize multi-thread initiatives with dependency-aware Planned Threads that launch directly into the Blocks Start Screen.',
    ],
  },
  recipes: {
    title: 'Recipe Studio — Visual Block Chains',
    steps: [
      'Every chat mode is a chain of blocks (Ask, Ask many, Round, Check, Pause, Tally, Verdict) with explicit Sees visibility rules.',
      'Use the AI Recipe Helper on the right to describe workflow changes in plain English, then review the diff with Keep or Undo.',
      'Saving creates a version snapshot so you can roll back safely at any time.',
    ],
  },
  products: {
    title: 'Products & Keyed API Gateway',
    steps: [
      'Manifold runs with locked privacy mode (answers are sealed from the Output Gallery); Greyspace starts paused read-only until resumed.',
      'In Service Keys, mint or rotate real nx_live_ keys (shown once, stored only as SHA-256 hashes) and test live /v1/run/:slug and /v1/messages calls.',
      'Run Contract Tests in dry-run or live mode to verify endpoint quality with an AI Judge.',
    ],
  },
  models: {
    title: 'Models, Thinking Levels & Trial Lane',
    steps: [
      'Configure each seat’s Gemini model, thinking level, fallback seat, or switch a seat to Owner-Driven (Manual) mode.',
      'Run Exam Suites to score seats against strict rubrics, then Promote passing configurations with one-click Undo.',
    ],
  },
  toolbelt: {
    title: 'Toolbelt — Scouts, Inbox & Creator Lab',
    steps: [
      'Run a Scout to generate a structured technical brief straight into your Inbox.',
      'Promote Inbox findings directly into Memory lessons or spin them into a multi-AI Workspace chat.',
      'Store reusable personas, rubrics, and checklists in the Creator Lab.',
    ],
  },
  machines: {
    title: 'Machines, Queue & Honesty Contract',
    steps: [
      'Monitor active turns running on server-side Gemini lanes and adjust concurrency limits or quiet hours.',
      'Unconnected local nodes (like 419c) strictly display "—" for unmeasured hardware sensors rather than fabricated readings.',
    ],
  },
  memory: {
    title: 'Memory Vault — Human-Gated Lessons',
    steps: [
      'AI-drafted lessons extracted from completed runs arrive as Drafts and never commit until you approve Keep.',
      'Search and curate durable lessons that inform future decisions and architecture reviews.',
    ],
  },
  settings: {
    title: 'Settings, Theme & Trash Recovery',
    steps: [
      'Switch cleanly between Dark Slate and Crisp Light themes, adjust density, and configure workspace defaults.',
      'Nothing is permanently lost on delete — restore soft-deleted runs and projects from Trash Recovery.',
    ],
  },
};

interface StudioShellProps {
  activeView: ViewId;
  breadcrumbSub?: string;
  needs: NeedsYouItem[];
  theme: 'dark' | 'light';
  compact: boolean;
  toast: { id: number; message: string; tone?: 'info' | 'error' } | null;
  onDismissToast: () => void;
  onNavigate: (view: ViewId, targetId?: string) => void;
  onToggleTheme: () => void;
  onQuickNewRun: () => void;
  children: React.ReactNode;
}

export function StudioShell({
  activeView,
  breadcrumbSub,
  needs,
  theme,
  compact,
  toast,
  onDismissToast,
  onNavigate,
  onToggleTheme,
  onQuickNewRun,
  children,
}: StudioShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [helperOpen, setHelperOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [helperInput, setHelperInput] = useState('');
  const [helperLoading, setHelperLoading] = useState(false);
  const [helperHistory, setHelperHistory] = useState<
    Array<{ q: string; answer: string; sources: string[]; error?: string }>
  >([]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
        setHelperOpen(false);
      } else if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        setHelperOpen((v) => !v);
        setCmdOpen(false);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
        setHelperOpen(false);
        setGuideOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const blockingCount = needs.filter((n) => n.severity === 'blocking').length;
  const activeEntry = NAV_ITEMS.find((n) => n.id === activeView);
  const filteredNav = NAV_ITEMS.filter((n) =>
    n.label.toLowerCase().includes(cmdQuery.trim().toLowerCase())
  );

  async function handleAskHelper(e: React.FormEvent) {
    e.preventDefault();
    const q = helperInput.trim();
    if (!q || helperLoading) return;
    setHelperLoading(true);
    setHelperInput('');
    try {
      const res = await api.askHelper(q, activeView);
      setHelperHistory((prev) => [{ q, answer: res.answer, sources: res.sources }, ...prev]);
    } catch (err) {
      setHelperHistory((prev) => [
        {
          q,
          answer: '',
          sources: [],
          error: err instanceof Error ? err.message : String(err),
        },
        ...prev,
      ]);
    } finally {
      setHelperLoading(false);
    }
  }

  return (
    <div
      className={`min-h-screen flex bg-[#F8FAFC] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 ${
        compact ? 'text-[13px]' : 'text-[14px]'
      }`}
    >
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar Rail (248px) */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-[248px] shrink-0 flex flex-col border-r border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0F172A] transition-transform duration-150 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800/80">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-md"
          >
            <div className="w-7 h-7 rounded-md bg-sky-600 dark:bg-sky-500 text-white dark:text-slate-950 font-display font-bold text-sm flex items-center justify-center shrink-0">
              N
            </div>
            <span className="font-display font-bold text-[15px] tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              NexusHub Studio
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Primary navigation">
          <div>
            <div className="px-2.5 mb-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Workbench
            </div>
            <div className="space-y-0.5">
              {NAV_ITEMS.filter((i) => i.group === 'core').map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      setSidebarOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-sky-50 dark:bg-sky-500/12 text-sky-700 dark:text-sky-300'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'home' && needs.length > 0 && (
                      <span
                        className={`font-mono tabular-nums text-xs ${
                          blockingCount > 0
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {needs.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="px-2.5 mb-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Operations & Services
            </div>
            <div className="space-y-0.5">
              {NAV_ITEMS.filter((i) => i.group === 'ops').map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      setSidebarOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-sky-50 dark:bg-sky-500/12 text-sky-700 dark:text-sky-300'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800/80 space-y-1">
          <button
            type="button"
            onClick={() => setGuideOpen((v) => !v)}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
          >
            <span className="flex items-center gap-2">
              <HelpCircle className="w-3.5 h-3.5" />
              <span>Page Guide</span>
            </span>
            <span className="font-mono text-[11px] text-slate-400">?</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
          >
            <span className="flex items-center gap-2">
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}</span>
            </span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (Clean 3-Zone Dashboard Contract) */}
        <header className="h-14 sticky top-0 z-20 px-4 lg:px-6 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-sm">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                NexusHub Studio
              </span>
              <span className="text-slate-300 dark:text-slate-700">/</span>
              <span className="font-display font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {activeEntry?.label ?? 'Home'}
              </span>
              {breadcrumbSub && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">/</span>
                  <span className="text-slate-600 dark:text-slate-300 truncate">{breadcrumbSub}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setCmdOpen(true);
                setHelperOpen(false);
              }}
              className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700/80 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600 transition-colors whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Jump</span>
              <span className="font-mono text-[11px] text-slate-400">⌘K</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setHelperOpen((v) => !v);
                setCmdOpen(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700/80 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Ask</span>
              <span className="font-mono text-[11px] text-slate-400">⌘/</span>
            </button>
            <button
              type="button"
              onClick={onQuickNewRun}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Run</span>
            </button>
          </div>
        </header>

        {/* Contextual Page Guide Banner (on demand) */}
        {guideOpen && (
          <div className="px-4 lg:px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-sky-50/70 dark:bg-sky-950/30">
            <div className="max-w-6xl mx-auto flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                  {GUIDE_TIPS[activeView].title}
                </h3>
                <ol className="list-decimal list-inside space-y-1 text-xs text-slate-700 dark:text-slate-300">
                  {GUIDE_TIPS[activeView].steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                aria-label="Close guide"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Active Page Viewport */}
        <main className="flex-1 min-w-0 px-4 lg:px-8 py-6">
          <div className="max-w-[1320px] mx-auto">{children}</div>
        </main>
      </div>

      {/* Toast Confirmation */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-lg border shadow-lg flex items-center gap-3 text-sm ${
            toast.tone === 'error'
              ? 'bg-red-50 dark:bg-red-950/90 border-red-200 dark:border-red-800 text-red-900 dark:text-red-100'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
          }`}
        >
          <span className="flex-1">{toast.message}</span>
          <button
            type="button"
            onClick={onDismissToast}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Command Palette (⌘K) */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-start justify-center pt-24 px-4"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <Search className="w-4 h-4 text-slate-400" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Jump to a page or action..."
                className="w-full bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setCmdOpen(false)}
                className="text-xs font-mono text-slate-400 hover:text-slate-200"
              >
                ESC
              </button>
            </div>
            <div className="p-2 max-h-80 overflow-y-auto space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  setCmdOpen(false);
                  onQuickNewRun();
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-md text-sm text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-500/10"
              >
                <span className="flex items-center gap-2 font-medium">
                  <Plus className="w-4 h-4" /> Start New Multi-AI Run
                </span>
                <span className="text-xs text-slate-400">Workspace</span>
              </button>
              {filteredNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setCmdOpen(false);
                      setCmdQuery('');
                      onNavigate(item.id);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-md text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 text-slate-400" />
                      <span>{item.label}</span>
                    </span>
                    <span className="text-xs text-slate-400 capitalize">{item.group}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Workbench Helper Drawer (⌘/) */}
      {helperOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end"
          onClick={() => setHelperOpen(false)}
        >
          <div
            className="w-full max-w-md h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                  Workbench Helper
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Grounded in your live runs, recipes, seats, and memory
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHelperOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                aria-label="Close helper"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {helperHistory.length === 0 && (
                <div className="space-y-3 text-sm text-slate-600 dark:text-slate-400">
                  <p>Ask anything about what needs your attention, your recipes, or your current models.</p>
                  <div className="space-y-1.5">
                    {[
                      'What currently needs my attention?',
                      'Which recipe should I use for an architecture decision?',
                      'Summarize my active products and their rules.',
                    ].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => setHelperInput(prompt)}
                        className="block w-full text-left px-3 py-2 rounded-md border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 hover:border-sky-500/60 transition-colors"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {helperHistory.map((item, idx) => (
                <div
                  key={idx}
                  className="space-y-2 pb-4 border-b border-slate-200 dark:border-slate-800 last:border-b-0"
                >
                  <div className="text-xs font-medium text-sky-600 dark:text-sky-400">{item.q}</div>
                  {item.error ? (
                    <div className="text-xs text-red-600 dark:text-red-400">{item.error}</div>
                  ) : (
                    <>
                      <div className="text-sm leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                        {item.answer}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Sources: {item.sources.join(' · ')}
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>

            <form
              onSubmit={handleAskHelper}
              className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
            >
              <input
                value={helperInput}
                onChange={(e) => setHelperInput(e.target.value)}
                placeholder="Ask about your workspace..."
                className="flex-1 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={helperLoading || !helperInput.trim()}
                className="px-3.5 py-2 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{helperLoading ? 'Asking…' : 'Ask'}</span>
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
