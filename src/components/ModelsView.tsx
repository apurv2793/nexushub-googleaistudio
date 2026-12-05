import React, { useEffect, useState } from 'react';
import { Award, Play, Plus, RotateCcw } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { AISeat, ExamRun, ExamSuite, GeminiModelId, ThinkingLevelName } from '../shared/types.ts';

interface ModelsViewProps {
  onRefreshNeeds: () => void;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export function ModelsView({ onRefreshNeeds, onToast }: ModelsViewProps) {
  const [seats, setSeats] = useState<AISeat[]>([]);
  const [suites, setSuites] = useState<ExamSuite[]>([]);
  const [examRuns, setExamRuns] = useState<ExamRun[]>([]);
  const [runningExamKey, setRunningExamKey] = useState<string | null>(null);
  const [selectedSuiteId, setSelectedSuiteId] = useState<string>('');
  const [selectedSeatId, setSelectedSeatId] = useState<string>('');

  // New Seat form
  const [addingSeat, setAddingSeat] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [newModel, setNewModel] = useState<GeminiModelId>('gemini-4-hydrogen');
  const [newThinking, setNewThinking] = useState<ThinkingLevelName>('medium');
  const [newMode, setNewMode] = useState<'live' | 'manual'>('live');

  async function loadAll() {
    const [sRes, eRes] = await Promise.all([api.listSeats(), api.listExams()]);
    setSeats(sRes.seats);
    setSuites(eRes.suites);
    setExamRuns(eRes.runs);
    if (!selectedSuiteId && eRes.suites.length > 0) setSelectedSuiteId(eRes.suites[0].id);
    if (!selectedSeatId && sRes.seats.length > 0) setSelectedSeatId(sRes.seats[0].id);
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function updateSeat(id: string, patch: Partial<AISeat>) {
    try {
      const res = await api.patchSeat(id, patch);
      setSeats((prev) => prev.map((s) => (s.id === id ? res.seat : s)));
      onToast(`Updated seat "${res.seat.name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handleCreateSeat(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const res = await api.createSeat({
        name: newName,
        roleStyle: newRole,
        systemPrompt: newPrompt,
        model: newModel,
        thinkingLevel: newThinking,
        mode: newMode,
      });
      setSeats((prev) => [...prev, res.seat]);
      setAddingSeat(false);
      setNewName('');
      setNewRole('');
      setNewPrompt('');
      onToast(`Created seat "${res.seat.name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handleRunExam() {
    if (!selectedSuiteId || !selectedSeatId || runningExamKey) return;
    setRunningExamKey(`${selectedSuiteId}:${selectedSeatId}`);
    try {
      const res = await api.runExam(selectedSuiteId, selectedSeatId);
      setExamRuns((prev) => [res.examRun, ...prev]);
      await loadAll();
      onRefreshNeeds();
      if (res.examRun.status === 'completed') {
        onToast(
          `Exam complete: ${res.examRun.seatName} scored ${res.examRun.averageScore}/100 (${
            res.examRun.passed ? 'Passed' : 'Below threshold'
          }).`
        );
      } else {
        onToast(res.examRun.error || 'Exam failed.', 'error');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRunningExamKey(null);
    }
  }

  async function handlePromote(runId: string, undo = false) {
    try {
      const res = await api.promoteExamRun(runId, undo);
      setExamRuns((prev) => prev.map((r) => (r.id === runId ? res.examRun : r)));
      setSeats((prev) => prev.map((s) => (s.id === res.seat.id ? res.seat : s)));
      onRefreshNeeds();
      onToast(undo ? 'Promotion undone and prior configuration restored.' : `${res.seat.name} promoted.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Models, Seats & Trial Lane</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Configure live Gemini seats, thinking levels, fallback routes, or Owner-Driven manual seats, then verify them through rubric Exams.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAddingSeat((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add AI Seat</span>
        </button>
      </div>

      {addingSeat && (
        <form
          onSubmit={handleCreateSeat}
          className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4"
        >
          <div className="font-display text-sm font-semibold">New AI Seat</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              required
              placeholder="Seat Name (e.g. Security Auditor)"
              className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
            <input
              value={newRole}
              onChange={(e) => setNewRole(e.target.value)}
              placeholder="Role Style (e.g. Threat Modeling)"
              className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
            <select
              value={newMode}
              onChange={(e) => setNewMode(e.target.value as 'live' | 'manual')}
              className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            >
              <option value="live">Live Gemini Execution</option>
              <option value="manual">Owner-Driven (Manual Turn)</option>
            </select>
          </div>
          {newMode === 'live' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <select
                value={newModel}
                onChange={(e) => setNewModel(e.target.value as GeminiModelId)}
                className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
              >
                <option value="gemini-4-hydrogen">gemini-4-hydrogen (Gemini 4 Flash)</option>
                <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Flash Lite)</option>
              </select>
              <select
                value={newThinking}
                onChange={(e) => setNewThinking(e.target.value as ThinkingLevelName)}
                className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              >
                <option value="low">Thinking: Low</option>
                <option value="medium">Thinking: Medium</option>
                <option value="high">Thinking: High</option>
                <option value="minimal">Thinking: Minimal (Flash Lite)</option>
              </select>
            </div>
          )}
          <textarea
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
            rows={3}
            placeholder="System instruction defining this seat's analytical perspective..."
            className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
          />
          <div className="flex gap-2">
            <button type="submit" className="px-4 py-2 rounded-md bg-sky-600 text-white text-xs font-semibold">
              Create Seat
            </button>
            <button
              type="button"
              onClick={() => setAddingSeat(false)}
              className="px-3.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* AI Seats Table */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-sm font-semibold">Configured AI Seats</h2>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {seats.map((seat) => (
            <div
              key={seat.id}
              className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"
            >
              <div className="lg:col-span-4 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-display font-semibold text-sm">{seat.name}</span>
                  {seat.promoted && (
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      · Promoted
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{seat.roleStyle}</div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  Last exam: {seat.lastExamScore !== null ? `${seat.lastExamScore}/100` : '—'}
                </div>
              </div>

              <div className="lg:col-span-3">
                <select
                  value={seat.mode === 'manual' ? 'manual' : seat.model}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'manual') void updateSeat(seat.id, { mode: 'manual' });
                    else void updateSeat(seat.id, { mode: 'live', model: v as GeminiModelId });
                  }}
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                >
                  <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                  <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                  <option value="manual">Owner-Driven (Manual)</option>
                </select>
              </div>

              <div className="lg:col-span-2">
                <select
                  disabled={seat.mode === 'manual'}
                  value={seat.thinkingLevel}
                  onChange={(e) =>
                    void updateSeat(seat.id, { thinkingLevel: e.target.value as ThinkingLevelName })
                  }
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs disabled:opacity-40"
                >
                  <option value="minimal">Minimal</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>

              <div className="lg:col-span-2">
                <select
                  value={seat.fallbackSeatId ?? ''}
                  onChange={(e) => void updateSeat(seat.id, { fallbackSeatId: e.target.value || null })}
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                >
                  <option value="">No fallback</option>
                  {seats
                    .filter((other) => other.id !== seat.id && other.mode === 'live')
                    .map((other) => (
                      <option key={other.id} value={other.id}>
                        Backup: {other.name}
                      </option>
                    ))}
                </select>
              </div>

              <div className="lg:col-span-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => void updateSeat(seat.id, { enabled: !seat.enabled })}
                  className={`px-2.5 py-1 rounded-md border text-xs font-medium ${
                    seat.enabled
                      ? 'border-emerald-500/50 text-emerald-600 dark:text-emerald-400'
                      : 'border-slate-300 dark:border-slate-700 text-slate-400'
                  }`}
                >
                  {seat.enabled ? 'On' : 'Off'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Trial Lane & Exam Runner */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold">Exam Suites & Trial Lane</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Execute real rubric-graded benchmarks before promoting a seat configuration.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedSuiteId}
              onChange={(e) => setSelectedSuiteId(e.target.value)}
              className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
              {suites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (pass ≥ {s.passThreshold})
                </option>
              ))}
            </select>
            <select
              value={selectedSeatId}
              onChange={(e) => setSelectedSeatId(e.target.value)}
              className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
              {seats
                .filter((s) => s.mode === 'live')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    Seat: {s.name} ({s.thinkingLevel})
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={Boolean(runningExamKey)}
              onClick={handleRunExam}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{runningExamKey ? 'Grading Exam…' : 'Run Exam'}</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {examRuns.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No exam runs yet. Select a suite and seat above to run a live trial evaluation.
            </div>
          ) : (
            examRuns.map((er) => (
              <div key={er.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-display text-sm font-semibold">
                      {er.suiteName} · {er.seatName}
                    </div>
                    <div className="text-xs font-mono text-slate-500">
                      {er.model} · thinking {er.thinkingLevel} · {er.results.length} case(s)
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={`font-mono tabular-nums text-sm font-bold ${
                        er.passed
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : er.status === 'failed'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {er.averageScore !== null ? `${er.averageScore}/100` : er.status}
                    </span>
                    {er.status === 'completed' && er.passed && !er.promoted && (
                      <button
                        type="button"
                        onClick={() => void handlePromote(er.id, false)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                      >
                        <Award className="w-3.5 h-3.5" /> Promote
                      </button>
                    )}
                    {er.promoted && (
                      <button
                        type="button"
                        onClick={() => void handlePromote(er.id, true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Undo Promotion
                      </button>
                    )}
                  </div>
                </div>

                {er.error && (
                  <div className="text-xs text-red-600 dark:text-red-400">{er.error}</div>
                )}

                {er.results.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                    {er.results.map((r) => (
                      <div
                        key={r.caseId}
                        className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between font-mono tabular-nums">
                          <span className={r.passed ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-red-500 font-semibold'}>
                            {r.passed ? 'Pass' : 'Fail'} · {r.score}/100
                          </span>
                          <span className="text-slate-400">{(r.durationMs / 1000).toFixed(1)}s</span>
                        </div>
                        <div className="text-slate-700 dark:text-slate-300 font-medium">{r.prompt}</div>
                        <div className="text-slate-500 dark:text-slate-400">Grader: {r.rationale}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
