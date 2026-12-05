import React, { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Copy, Play, Plus, Trash2, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { AISeat, CreatorTemplate, InboxItem, ToolbeltScout } from '../shared/types.ts';

interface ToolbeltViewProps {
  onLaunchInboxChat: (item: InboxItem) => void;
  onRefreshNeeds: () => void;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

type TbTab = 'scouts' | 'inbox' | 'creator';

export function ToolbeltView({ onLaunchInboxChat, onRefreshNeeds, onToast }: ToolbeltViewProps) {
  const [tab, setTab] = useState<TbTab>('scouts');
  const [scouts, setScouts] = useState<ToolbeltScout[]>([]);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [templates, setTemplates] = useState<CreatorTemplate[]>([]);
  const [seats, setSeats] = useState<AISeat[]>([]);
  const [runningScoutId, setRunningScoutId] = useState<string | null>(null);

  // New Scout
  const [addScoutOpen, setAddScoutOpen] = useState(false);
  const [scoutName, setScoutName] = useState('');
  const [scoutTopic, setScoutTopic] = useState('');
  const [scoutGuardrail, setScoutGuardrail] = useState('');
  const [scoutSeatId, setScoutSeatId] = useState('seat-architect');

  // New Template
  const [addTplOpen, setAddTplOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState<CreatorTemplate['category']>('persona');
  const [tplDesc, setTplDesc] = useState('');
  const [tplContent, setTplContent] = useState('');

  async function loadAll() {
    const [tbRes, sRes] = await Promise.all([api.listToolbelt(), api.listSeats()]);
    setScouts(tbRes.scouts);
    setInbox(tbRes.inbox);
    setTemplates(tbRes.templates);
    setSeats(sRes.seats);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleCreateScout(e: React.FormEvent) {
    e.preventDefault();
    if (!scoutName.trim() || !scoutTopic.trim()) return;
    const res = await api.createScout({
      name: scoutName,
      topic: scoutTopic,
      guardrail: scoutGuardrail || 'Focus on concrete architectural evidence.',
      seatId: scoutSeatId,
    });
    setScouts((prev) => [res.scout, ...prev]);
    setAddScoutOpen(false);
    setScoutName('');
    setScoutTopic('');
    setScoutGuardrail('');
    onToast(`Scout "${res.scout.name}" created.`);
  }

  async function handleRunScout(scout: ToolbeltScout) {
    if (runningScoutId) return;
    setRunningScoutId(scout.id);
    try {
      const res = await api.runScout(scout.id);
      setInbox((prev) => [res.inboxItem, ...prev]);
      setScouts((prev) => prev.map((s) => (s.id === scout.id ? res.scout : s)));
      setTab('inbox');
      onRefreshNeeds();
      onToast(`Scout brief "${res.inboxItem.title}" delivered to Inbox.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRunningScoutId(null);
    }
  }

  async function promoteToMemory(item: InboxItem) {
    try {
      await api.createMemory({
        title: item.title,
        category: 'Research',
        insight: `${item.summary}\n\nKey takeaways:\n${item.keyTakeaways.map((t) => `- ${t}`).join('\n')}`,
        tags: ['scout', 'toolbelt'],
        status: 'kept',
      });
      const res = await api.patchInbox(item.id, 'promoted');
      setInbox((prev) => prev.map((x) => (x.id === item.id ? res.item : x)));
      onRefreshNeeds();
      onToast('Promoted Scout brief to Memory Vault.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function dismissInbox(item: InboxItem) {
    const res = await api.patchInbox(item.id, 'dismissed');
    setInbox((prev) => prev.map((x) => (x.id === item.id ? res.item : x)));
    onRefreshNeeds();
  }

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!tplName.trim() || !tplContent.trim()) return;
    const res = await api.saveTemplate({
      name: tplName,
      category: tplCategory,
      description: tplDesc,
      content: tplContent,
    });
    setTemplates((prev) => [res.template, ...prev]);
    setAddTplOpen(false);
    setTplName('');
    setTplDesc('');
    setTplContent('');
    onToast('Creator Lab template saved.');
  }

  const unreadCount = inbox.filter((i) => i.status === 'unread').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Toolbelt</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Completed research Scouts, Inbox triage, and Creator Lab prompt/rubric modules.
          </p>
        </div>
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start sm:self-auto">
          {(
            [
              ['scouts', `Scouts (${scouts.length})`],
              ['inbox', `Inbox (${unreadCount} unread)`],
              ['creator', `Creator Lab (${templates.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                tab === id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* SCOUTS */}
      {tab === 'scouts' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setAddScoutOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" /> New Scout
            </button>
          </div>

          {addScoutOpen && (
            <form
              onSubmit={handleCreateScout}
              className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  value={scoutName}
                  onChange={(e) => setScoutName(e.target.value)}
                  required
                  placeholder="Scout name"
                  className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
                <select
                  value={scoutSeatId}
                  onChange={(e) => setScoutSeatId(e.target.value)}
                  className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                >
                  {seats
                    .filter((s) => s.mode === 'live')
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        Runner Seat: {s.name}
                      </option>
                    ))}
                </select>
              </div>
              <textarea
                value={scoutTopic}
                onChange={(e) => setScoutTopic(e.target.value)}
                required
                rows={2}
                placeholder="Research topic or architectural question to scout..."
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
              <input
                value={scoutGuardrail}
                onChange={(e) => setScoutGuardrail(e.target.value)}
                placeholder="Guardrail (e.g. No hype; focus on production trade-offs)"
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
              <div className="flex gap-2">
                <button type="submit" className="px-4 py-2 rounded-md bg-sky-600 text-white text-xs font-semibold">
                  Save Scout
                </button>
                <button
                  type="button"
                  onClick={() => setAddScoutOpen(false)}
                  className="px-3.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
            {scouts.map((sc) => (
              <div key={sc.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="font-display text-sm font-semibold">{sc.name}</div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{sc.topic}</p>
                  <div className="text-[11px] text-slate-500">
                    Guardrail: {sc.guardrail} · Last run:{' '}
                    <span className="font-mono">
                      {sc.lastRunAt ? new Date(sc.lastRunAt).toLocaleString() : 'Never'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={runningScoutId === sc.id}
                    onClick={() => void handleRunScout(sc)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{runningScoutId === sc.id ? 'Scouting…' : 'Run Scout Now'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void api.deleteScout(sc.id).then(() => {
                        setScouts((prev) => prev.filter((x) => x.id !== sc.id));
                        onToast('Scout deleted.');
                      });
                    }}
                    className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* INBOX */}
      {tab === 'inbox' && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
          {inbox.length === 0 ? (
            <div className="p-8 text-center space-y-2.5">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Inbox is empty. Run a Scout to synthesize a structured research dossier here.
              </p>
              <button
                type="button"
                onClick={() => setTab('scouts')}
                className="px-3.5 py-1.5 rounded-md bg-sky-600 text-white text-xs font-semibold"
              >
                Go to Scouts
              </button>
            </div>
          ) : (
            inbox.map((item) => (
              <div key={item.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <div>
                    <span
                      className={
                        item.status === 'unread'
                          ? 'text-sky-600 dark:text-sky-400 font-semibold'
                          : item.status === 'promoted'
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : 'text-slate-400'
                      }
                    >
                      {item.status}
                    </span>{' '}
                    · {item.scoutName} ·{' '}
                    <span className="font-mono">{new Date(item.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {item.status !== 'promoted' && (
                      <button
                        type="button"
                        onClick={() => void promoteToMemory(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-emerald-500"
                      >
                        <BookOpen className="w-3.5 h-3.5" /> Promote to Memory
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onLaunchInboxChat(item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-sky-600 text-white text-xs font-semibold"
                    >
                      <ArrowRight className="w-3.5 h-3.5" /> Debate in Workspace
                    </button>
                    {item.status !== 'dismissed' && (
                      <button
                        type="button"
                        onClick={() => void dismissInbox(item)}
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-700"
                        title="Dismiss"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <h3 className="font-display font-semibold text-base">{item.title}</h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{item.summary}</p>
                {item.keyTakeaways.length > 0 && (
                  <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
                    {item.keyTakeaways.map((t, i) => (
                      <li key={i}>• {t}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* CREATOR LAB */}
      {tab === 'creator' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setAddTplOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" /> New Module
            </button>
          </div>

          {addTplOpen && (
            <form
              onSubmit={handleCreateTemplate}
              className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3"
            >
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  required
                  placeholder="Module title"
                  className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
                <select
                  value={tplCategory}
                  onChange={(e) => setTplCategory(e.target.value as CreatorTemplate['category'])}
                  className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                >
                  <option value="persona">Persona</option>
                  <option value="system-prompt">System Prompt</option>
                  <option value="rubric">Scoring Rubric</option>
                  <option value="checklist">Checklist</option>
                </select>
                <input
                  value={tplDesc}
                  onChange={(e) => setTplDesc(e.target.value)}
                  placeholder="Short description"
                  className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
              </div>
              <textarea
                value={tplContent}
                onChange={(e) => setTplContent(e.target.value)}
                required
                rows={4}
                placeholder="Reusable prompt module, rubric, or checklist..."
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
              />
              <div className="flex gap-2">
                <button type="submit" className="px-4 py-2 rounded-md bg-sky-600 text-white text-xs font-semibold">
                  Save Module
                </button>
                <button
                  type="button"
                  onClick={() => setAddTplOpen(false)}
                  className="px-3.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-sky-600 dark:text-sky-400 font-medium capitalize">
                      {tpl.category.replace('-', ' ')}
                    </div>
                    <h3 className="font-display font-semibold text-sm">{tpl.name}</h3>
                    {tpl.description && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{tpl.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(tpl.content);
                        onToast(`Copied "${tpl.name}" to clipboard.`);
                      }}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-sky-500"
                      title="Copy text"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void api.deleteTemplate(tpl.id).then(() => {
                          setTemplates((prev) => prev.filter((x) => x.id !== tpl.id));
                          onToast('Module deleted.');
                        });
                      }}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-500"
                      title="Delete module"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <pre className="p-3 rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono whitespace-pre-wrap text-slate-700 dark:text-slate-300">
                  {tpl.content}
                </pre>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
