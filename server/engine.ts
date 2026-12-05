import crypto from 'node:crypto';
import type { Response } from 'express';
import { store } from './db.ts';
import { generateSeatStream, generateText } from './gemini.ts';
import type {
  AISeat,
  HumanGate,
  QueueItem,
  Recipe,
  RecipeBlock,
  RunRecord,
  RunStatus,
  StepExecution,
  TaskPriority,
  TreatyPoint,
  TreatyState,
  TurnRecord,
} from '../src/shared/types.ts';

// --- SSE Subscriber Registry ---
const sseClients = new Map<string, Set<Response>>();
const globalSseClients = new Set<Response>();
const activeControllers = new Map<string, AbortController>();
const liveQueue = new Map<string, QueueItem>();
const runningLoops = new Set<string>();

interface BulkUndoSnapshot {
  runId: string;
  previousStatus: RunStatus;
  previousHumanGate: HumanGate | null;
}

interface BulkUndoEntry {
  action: 'pause' | 'resume' | 'cancel';
  expiresAt: number;
  snapshots: BulkUndoSnapshot[];
}

const bulkUndoStore = new Map<string, BulkUndoEntry>();

function pruneExpiredUndoTokens(): void {
  const now = Date.now();
  for (const [token, entry] of bulkUndoStore.entries()) {
    if (entry.expiresAt <= now) {
      bulkUndoStore.delete(token);
    }
  }
}

export function subscribeRunEvents(runId: string, res: Response): () => void {
  let set = sseClients.get(runId);
  if (!set) {
    set = new Set();
    sseClients.set(runId, set);
  }
  set.add(res);
  return () => {
    set?.delete(res);
    if (set && set.size === 0) sseClients.delete(runId);
  };
}

export function subscribeGlobalEvents(res: Response): () => void {
  globalSseClients.add(res);
  return () => {
    globalSseClients.delete(res);
  };
}

function broadcastRun(runId: string, event: string, payload: unknown): void {
  const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  const set = sseClients.get(runId);
  if (set) {
    for (const res of set) {
      try {
        res.write(line);
      } catch {
        set.delete(res);
      }
    }
  }
  for (const res of globalSseClients) {
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify({ runId, ...(payload as object) })}\n\n`);
    } catch {
      globalSseClients.delete(res);
    }
  }
}

export function normalizeTaskPriority(value?: unknown): TaskPriority {
  if (value === 'High' || value === 'Medium' || value === 'Low') return value;
  return 'Medium';
}

export function priorityLevelToScore(level?: TaskPriority): number {
  if (level === 'High') return 30;
  if (level === 'Low') return 10;
  return 20;
}

export function getLiveQueue(): QueueItem[] {
  return Array.from(liveQueue.values()).sort(
    (a, b) => b.priority - a.priority || a.enqueuedAt.localeCompare(b.enqueuedAt)
  );
}

export function prioritizeQueueItem(queueId: string): QueueItem | null {
  const item = liveQueue.get(queueId);
  if (!item) return null;
  item.priority += 10;
  item.priorityLevel = 'High';
  liveQueue.set(queueId, item);
  const run = store.getRun(item.runId);
  if (run && run.priority !== 'High') {
    run.priority = 'High';
    run.updatedAt = new Date().toISOString();
    store.saveRun(run);
  }
  broadcastRun(item.runId, 'queue_update', { queue: getLiveQueue() });
  return item;
}

// --- Protocol Directive Parsers ---

export function parseReadySignal(text: string): 'READY' | 'NOT YET' {
  const cleaned = text.replace(/\*\*/g, '').trim();
  const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
    if (/\bNOT YET\b/i.test(lines[i])) return 'NOT YET';
    if (/\bREADY\b/i.test(lines[i])) return 'READY';
  }
  return 'READY';
}

export function parseAcceptedPoints(text: string): string[] {
  const lines = text.replace(/\*\*/g, '').split(/\r?\n/);
  const points: string[] = [];
  for (const line of lines) {
    const m = /^\s*(?:[-*•]\s*)?I accept\s*[:\-–—]\s*(.+)$/i.exec(line.trim());
    if (m && m[1].trim().length > 3) {
      points.push(m[1].trim());
    }
  }
  return points;
}

export function parseVote(
  text: string,
  drafterSeats: AISeat[],
  voterSeatId: string
): string | null {
  const cleaned = text.replace(/\*\*/g, '');
  const matches = [...cleaned.matchAll(/VOTE\s*[:\-–—]\s*([^\r\n]+)/gi)];
  const eligible = drafterSeats.filter((s) => s.id !== voterSeatId);
  if (eligible.length === 0) return null;
  if (matches.length > 0) {
    const target = matches[matches.length - 1][1].toLowerCase();
    const found = eligible.find(
      (s) =>
        target.includes(s.name.toLowerCase()) ||
        target.includes(s.shortLabel.toLowerCase()) ||
        target.includes(s.id.toLowerCase())
    );
    if (found) return found.id;
  }
  // Fallback: match first eligible drafter name mentioned in final paragraph
  const tail = cleaned.slice(-300).toLowerCase();
  const mentioned = eligible.find((s) => tail.includes(s.name.toLowerCase()));
  return mentioned ? mentioned.id : eligible[0].id;
}

export function parseAmendment(text: string): { amendment: string; reason: string } {
  const cleaned = text.replace(/\*\*/g, '');
  const amendMatch = /AMENDMENT\s*[:\-–—]\s*([^\r\n]+)/i.exec(cleaned);
  const whyMatch = /WHY\s*[:\-–—]\s*([^\r\n]+)/i.exec(cleaned);
  const amendment = amendMatch ? amendMatch[1].trim() : cleaned.split(/\r?\n/)[0]?.trim() || 'Refine clarity and edge-case handling.';
  const reason = whyMatch ? whyMatch[1].trim() : 'Improves operational clarity and completeness.';
  return { amendment, reason };
}

export function parseSign(text: string): { sign: 'yes' | 'objection' | 'no'; objection: string } {
  const cleaned = text.replace(/\*\*/g, '');
  const matches = [
    ...cleaned.matchAll(/SIGN\s*[:\-–—]\s*(yes with (?:one |an )?objection|yes|no)\b(.*)$/gim),
  ];
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    const kind = last[1].toLowerCase();
    const rest = (last[2] ?? '').replace(/^[\s:–—-]+/, '').trim();
    if (kind.startsWith('yes with')) {
      return { sign: 'objection', objection: rest || 'Minor wording refinement requested.' };
    }
    if (kind === 'no') {
      return { sign: 'no', objection: rest || 'Blocking concern unresolved.' };
    }
    return { sign: 'yes', objection: '' };
  }
  return { sign: 'yes', objection: '' };
}

function stepKey(index: number, blockId: string, round = 1): string {
  return `${String(index + 1).padStart(2, '0')}-${blockId}${round > 1 ? `-r${round}` : ''}`;
}

function resolveSeatsForBlock(
  run: RunRecord,
  block: RecipeBlock,
  allSeats: AISeat[]
): AISeat[] {
  const runSeats = run.seatIds
    .map((id) => allSeats.find((s) => s.id === id))
    .filter((s): s is AISeat => Boolean(s));

  const who = block.who ?? (block.kind === 'ask' ? ['first'] : ['all']);
  const treaty = run.treatyState;

  if (who.includes('first')) {
    return runSeats.slice(0, 1);
  }
  if (who.includes('drafters') && treaty && treaty.drafterSeatIds.length > 0) {
    return treaty.drafterSeatIds
      .map((id) => runSeats.find((s) => s.id === id))
      .filter((s): s is AISeat => Boolean(s));
  }
  if (who.includes('drafter') && treaty?.winningDrafterSeatId) {
    const winner = runSeats.find((s) => s.id === treaty.winningDrafterSeatId);
    return winner ? [winner] : runSeats.slice(0, 1);
  }
  if (who.includes('others') && treaty?.winningDrafterSeatId) {
    const others = runSeats.filter((s) => s.id !== treaty.winningDrafterSeatId);
    return others.length > 0 ? others : runSeats.slice(0, 1);
  }
  return runSeats;
}

export function buildSeatPrompt(params: {
  run: RunRecord;
  block: RecipeBlock;
  seat: AISeat;
  stepIndex: number;
  round: number;
  allSeats: AISeat[];
}): string {
  const { run, block, seat, stepIndex, round } = params;
  const sees = block.sees ?? ['question'];
  const sections: string[] = [];

  sections.push(`# Question\n${run.question}`);

  const fieldEntries = Object.entries(run.fieldValues).filter(([, v]) => v.trim().length > 0);
  if (fieldEntries.length > 0) {
    sections.push(
      `# Run Parameters\n${fieldEntries.map(([k, v]) => `- ${k}: ${v}`).join('\n')}`
    );
  }

  if (run.contextItems.length > 0) {
    sections.push(
      `# Attached Context\n${run.contextItems
        .map((c) => `## ${c.label} (${c.kind})\n${c.content.slice(0, 3000)}`)
        .join('\n\n')}`
    );
  }

  // Latest owner note if any
  const latestNote = run.ownerNotes[run.ownerNotes.length - 1];
  if (latestNote) {
    sections.push(`# Owner Guidance Note\n${latestNote.note}`);
  }

  const completedTurns = run.turns.filter((t) => t.status === 'done' && t.output.trim().length > 0);

  if (sees.includes('others-last') && completedTurns.length > 0) {
    // Most recent turn from every OTHER seat
    const latestBySeat = new Map<string, TurnRecord>();
    for (const t of completedTurns) {
      if (t.seatId !== seat.id) {
        latestBySeat.set(t.seatId, t);
      }
    }
    const others = Array.from(latestBySeat.values());
    if (others.length > 0) {
      sections.push(
        `# Other Seats' Latest Answers\n${others
          .map((t) => `## ${t.seatName} (${t.stepKey})\n${t.output}`)
          .join('\n\n')}`
      );
    }
  }

  if (sees.includes('last') && completedTurns.length > 0) {
    const lastStepKey = completedTurns[completedTurns.length - 1].stepKey;
    const lastTurns = completedTurns.filter((t) => t.stepKey === lastStepKey);
    sections.push(
      `# Previous Step Output (${lastStepKey})\n${lastTurns
        .map((t) => `## ${t.seatName}\n${t.output}`)
        .join('\n\n')}`
    );
  }

  if (sees.includes('all') && completedTurns.length > 0) {
    sections.push(
      `# Transcript So Far\n${completedTurns
        .slice(-12)
        .map((t) => `## ${t.seatName} · ${t.stepKey}\n${t.output}`)
        .join('\n\n')}`
    );
  }

  if (sees.includes('tally') && run.treatyState) {
    const pts = run.treatyState.acceptedPoints;
    sections.push(
      `# Tallied Accepted Points (${pts.length})\n${
        pts.length > 0
          ? pts.map((p, i) => `${i + 1}. ${p.text} (accepted by: ${p.acceptedBy.join(', ')})`).join('\n')
          : 'No explicit "I accept" lines were tallied; synthesize the strongest shared ground.'
      }`
    );
  }

  if (sees.includes('objections') && run.treatyState) {
    const objections = Object.entries(run.treatyState.signatures)
      .filter(([, sig]) => sig.sign === 'objection' && sig.objection)
      .map(([sid, sig]) => {
        const sName = params.allSeats.find((x) => x.id === sid)?.name ?? sid;
        return `- ${sName}: ${sig.objection}`;
      });
    sections.push(
      `# Current Treaty\n${run.treatyState.revisedTreatyText ?? run.treatyState.winningDraftText ?? ''}\n\n# Recorded Objections to Address\n${objections.join('\n')}`
    );
  }

  const overrideKey = `${stepIndex}:${seat.id}`;
  const taskBody =
    (stepIndex === 0 && round === 1 && run.promptOverrides[overrideKey]) ||
    block.task ||
    'Respond clearly and specifically to the question above.';

  let instructions = `# Your Current Step: ${block.title}${round > 1 ? ` (Round ${round})` : ''}\n${taskBody}`;
  if (block.wordLimit) {
    instructions += `\nKeep your answer under ${block.wordLimit} words.`;
  }

  sections.push(instructions);
  return sections.join('\n\n');
}

export function previewFirstStepPrompts(params: {
  recipe: Recipe;
  question: string;
  fieldValues: Record<string, string>;
  contextItems: RunRecord['contextItems'];
  seatIds: string[];
}): Array<{ seatId: string; seatName: string; prompt: string }> {
  const allSeats = store.listSeats();
  const firstBlock = params.recipe.blocks[0];
  if (!firstBlock) return [];
  const tempRun: RunRecord = {
    id: 'preview',
    title: 'Preview',
    projectId: null,
    planCardId: null,
    recipeId: params.recipe.id,
    recipeName: params.recipe.name,
    recipeVersion: params.recipe.version,
    question: params.question,
    fieldValues: params.fieldValues,
    contextItems: params.contextItems,
    seatIds: params.seatIds,
    promptOverrides: {},
    status: 'queued',
    currentStepIndex: 0,
    currentRound: 1,
    steps: [],
    turns: [],
    treatyState: null,
    humanGate: null,
    verdictText: null,
    verdictWinnerSeatId: null,
    ownerNotes: [],
    rating: null,
    kept: false,
    archived: false,
    deletedAt: null,
    parentRunId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    completedAt: null,
  };
  const seats = resolveSeatsForBlock(tempRun, firstBlock, allSeats);
  return seats.map((seat) => ({
    seatId: seat.id,
    seatName: seat.name,
    prompt: buildSeatPrompt({
      run: tempRun,
      block: firstBlock,
      seat,
      stepIndex: 0,
      round: 1,
      allSeats,
    }),
  }));
}

export function createAndStartRun(params: {
  title?: string;
  projectId?: string | null;
  planCardId?: string | null;
  recipeId: string;
  question: string;
  fieldValues?: Record<string, string>;
  contextItems?: RunRecord['contextItems'];
  seatIds: string[];
  promptOverrides?: Record<string, string>;
  parentRunId?: string | null;
}): RunRecord {
  const recipe = store.getRecipe(params.recipeId);
  if (!recipe) {
    throw new Error(`Recipe not found: ${params.recipeId}`);
  }
  if (!params.question.trim()) {
    throw new Error('Question cannot be empty.');
  }

  // Enforce Greyspace paused read-only rule if linked to a paused product's project
  if (params.projectId) {
    const proj = store.getProject(params.projectId);
    if (proj?.productId) {
      const prod = store.getProduct(proj.productId);
      if (prod?.paused) {
        throw new Error(
          `${prod.name} is paused (read-only). Resume it on the Products page before starting new runs.`
        );
      }
    }
  }

  const now = new Date().toISOString();
  const id = `run-${crypto.randomUUID().slice(0, 8)}`;
  const cleanedTitle =
    params.title?.trim() ||
    params.question.trim().split(/\r?\n/)[0].slice(0, 68) ||
    `${recipe.name} Run`;

  const steps: StepExecution[] = recipe.blocks.map((b, idx) => ({
    stepIndex: idx,
    stepKey: stepKey(idx, b.id, 1),
    blockId: b.id,
    blockKind: b.kind,
    title: b.title,
    round: 1,
    status: 'pending',
    startedAt: null,
    completedAt: null,
  }));

  const isTreaty = recipe.id === 'standoff' || recipe.blocks.some((b) => b.kind === 'tally');

  const run: RunRecord = {
    id,
    title: cleanedTitle,
    projectId: params.projectId ?? null,
    planCardId: params.planCardId ?? null,
    recipeId: recipe.id,
    recipeName: recipe.name,
    recipeVersion: recipe.version,
    question: params.question.trim(),
    fieldValues: params.fieldValues ?? {},
    contextItems: params.contextItems ?? [],
    seatIds: params.seatIds.length > 0 ? params.seatIds : ['seat-architect'],
    promptOverrides: params.promptOverrides ?? {},
    status: 'running',
    currentStepIndex: 0,
    currentRound: 1,
    steps,
    turns: [],
    treatyState: isTreaty
      ? {
          standoffRounds: 0,
          ceasefireReached: false,
          ceasefireForced: false,
          acceptedPoints: [],
          drafterSeatIds: [],
          votes: {},
          tieDraftSeatIds: [],
          winningDrafterSeatId: null,
          winningDraftText: null,
          amendments: [],
          revisedTreatyText: null,
          signatures: {},
          finalTreatyText: null,
        }
      : null,
    humanGate: null,
    verdictText: null,
    verdictWinnerSeatId: null,
    ownerNotes: [],
    rating: null,
    kept: false,
    archived: false,
    deletedAt: null,
    parentRunId: params.parentRunId ?? null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };

  store.saveRun(run);

  // Increment recipe run count
  recipe.runsCount += 1;
  recipe.updatedAt = now;
  store.saveRecipe(recipe);

  // Link to Planned Thread if started from a project plan card
  if (params.projectId && params.planCardId) {
    const project = store.getProject(params.projectId);
    if (project) {
      const card = project.plannedThreads.find((c) => c.id === params.planCardId);
      if (card) {
        card.runId = run.id;
        project.updatedAt = now;
        store.saveProject(project);
      }
    }
  }

  void executeRunLoop(run.id);
  return run;
}

function saveAndEmit(run: RunRecord): void {
  run.updatedAt = new Date().toISOString();
  store.saveRun(run);
  broadcastRun(run.id, 'run_update', { run });
}

async function runSeatsForBlock(params: {
  run: RunRecord;
  block: RecipeBlock;
  stepIndex: number;
  round: number;
  sKey: string;
  seats: AISeat[];
  allSeats: AISeat[];
  controller: AbortController;
}): Promise<'done' | 'waiting_manual' | 'aborted' | 'error'> {
  const { run, block, stepIndex, round, sKey, seats, allSeats, controller } = params;

  for (const seat of seats) {
    if (controller.signal.aborted) return 'aborted';

    // Check if this seat already completed this exact stepKey (e.g. after resuming a manual turn)
    const existing = run.turns.find((t) => t.stepKey === sKey && t.seatId === seat.id);
    if (existing && existing.status === 'done') continue;

    const prompt = buildSeatPrompt({ run, block, seat, stepIndex, round, allSeats });

    if (seat.mode === 'manual') {
      const turn: TurnRecord = existing ?? {
        id: `turn-${crypto.randomUUID().slice(0, 8)}`,
        runId: run.id,
        stepIndex,
        stepKey: sKey,
        blockId: block.id,
        round,
        seatId: seat.id,
        seatName: seat.name,
        model: 'owner-driven',
        thinkingLevel: 'manual',
        mode: 'manual',
        promptPreview: prompt,
        output: '',
        status: 'awaiting_manual',
        durationMs: null,
        tokenEstimate: null,
        createdAt: new Date().toISOString(),
        completedAt: null,
      };
      if (!existing) run.turns.push(turn);
      run.status = 'needs_you';
      run.humanGate = {
        kind: 'manual_turn',
        stepKey: sKey,
        seatId: seat.id,
        turnId: turn.id,
        prompt: `${seat.name} is an Owner-Driven seat. Enter or paste its response for "${block.title}".`,
      };
      const stepObj = run.steps.find((s) => s.stepKey === sKey);
      if (stepObj) stepObj.status = 'waiting_human';
      saveAndEmit(run);
      return 'waiting_manual';
    }

    // Live Gemini execution via queue
    const turnId = `turn-${crypto.randomUUID().slice(0, 8)}`;
    const turn: TurnRecord = {
      id: turnId,
      runId: run.id,
      stepIndex,
      stepKey: sKey,
      blockId: block.id,
      round,
      seatId: seat.id,
      seatName: seat.name,
      model: seat.model,
      thinkingLevel: seat.thinkingLevel,
      mode: 'live',
      promptPreview: prompt,
      output: '',
      status: 'streaming',
      durationMs: null,
      tokenEstimate: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
    };
    run.turns.push(turn);
    saveAndEmit(run);

    const runPriority = normalizeTaskPriority(run.priority);
    const queueItem: QueueItem = {
      id: `q-${turnId}`,
      runId: run.id,
      runTitle: run.title,
      laneId: seat.laneId,
      seatName: seat.name,
      stepTitle: block.title,
      priority: priorityLevelToScore(runPriority),
      priorityLevel: runPriority,
      status: 'running',
      enqueuedAt: new Date().toISOString(),
    };
    liveQueue.set(queueItem.id, queueItem);
    broadcastRun(run.id, 'queue_update', { queue: getLiveQueue() });

    try {
      const result = await generateSeatStream({
        model: seat.model,
        thinkingLevel: seat.thinkingLevel,
        systemInstruction: seat.systemPrompt,
        prompt,
        signal: controller.signal,
        onChunk: (chunk) => {
          turn.output += chunk;
          broadcastRun(run.id, 'turn_chunk', { turnId: turn.id, chunk, output: turn.output });
        },
      });

      turn.output = result.text;
      turn.durationMs = result.durationMs;
      turn.tokenEstimate = result.tokenEstimate;
      turn.status = 'done';
      turn.completedAt = new Date().toISOString();

      // Parse protocol directives based on block metadata
      if (block.ending === 'ready' || block.id === 'standoff') {
        turn.readySignal = parseReadySignal(turn.output);
        turn.acceptedPoints = parseAcceptedPoints(turn.output);
      }
      if (block.ending === 'sign' || block.rule === 'sign') {
        const parsed = parseSign(turn.output);
        turn.signDecision = parsed.sign;
        turn.signObjection = parsed.objection;
      }
      if (block.id === 'amend') {
        const parsed = parseAmendment(turn.output);
        turn.amendmentText = parsed.amendment;
      }

      liveQueue.delete(queueItem.id);
      broadcastRun(run.id, 'queue_update', { queue: getLiveQueue() });
      saveAndEmit(run);
    } catch (err) {
      liveQueue.delete(queueItem.id);
      broadcastRun(run.id, 'queue_update', { queue: getLiveQueue() });
      const message = err instanceof Error ? err.message : String(err);
      if (controller.signal.aborted) {
        turn.status = 'error';
        turn.error = 'Stopped by owner';
        saveAndEmit(run);
        return 'aborted';
      }

      // Automatic fallback seat if configured and enabled
      const fallback = seat.fallbackSeatId ? allSeats.find((s) => s.id === seat.fallbackSeatId && s.mode === 'live') : null;
      if (fallback && fallback.id !== seat.id && !message.includes('GEMINI_API_KEY')) {
        try {
          turn.model = `${fallback.model} (fallback)`;
          turn.output = '';
          const fbResult = await generateSeatStream({
            model: fallback.model,
            thinkingLevel: fallback.thinkingLevel,
            systemInstruction: seat.systemPrompt,
            prompt,
            signal: controller.signal,
            onChunk: (chunk) => {
              turn.output += chunk;
              broadcastRun(run.id, 'turn_chunk', { turnId: turn.id, chunk, output: turn.output });
            },
          });
          turn.output = fbResult.text;
          turn.durationMs = fbResult.durationMs;
          turn.tokenEstimate = fbResult.tokenEstimate;
          turn.status = 'done';
          turn.completedAt = new Date().toISOString();
          saveAndEmit(run);
          continue;
        } catch (fbErr) {
          turn.status = 'error';
          turn.error = fbErr instanceof Error ? fbErr.message : String(fbErr);
          run.status = 'failed';
          const stepObj = run.steps.find((s) => s.stepKey === sKey);
          if (stepObj) stepObj.status = 'error';
          saveAndEmit(run);
          return 'error';
        }
      }

      turn.status = 'error';
      turn.error = message;
      run.status = 'failed';
      const stepObj = run.steps.find((s) => s.stepKey === sKey);
      if (stepObj) stepObj.status = 'error';
      saveAndEmit(run);
      return 'error';
    }
  }

  return 'done';
}

export async function executeRunLoop(runId: string): Promise<void> {
  if (runningLoops.has(runId)) return;
  runningLoops.add(runId);

  const controller = new AbortController();
  activeControllers.set(runId, controller);

  try {
    while (true) {
      const run = store.getRun(runId);
      if (!run) break;
      if (run.status !== 'running') break;

      const recipe = store.getRecipe(run.recipeId);
      if (!recipe) {
        run.status = 'failed';
        saveAndEmit(run);
        break;
      }

      if (run.currentStepIndex >= recipe.blocks.length) {
        run.status = 'completed';
        run.completedAt = new Date().toISOString();
        saveAndEmit(run);
        break;
      }

      const allSeats = store.listSeats();
      const idx = run.currentStepIndex;
      const block = recipe.blocks[idx];
      const round = run.currentRound;
      const sKey = stepKey(idx, block.id, round);

      let stepObj = run.steps.find((s) => s.stepKey === sKey);
      if (!stepObj) {
        stepObj = {
          stepIndex: idx,
          stepKey: sKey,
          blockId: block.id,
          blockKind: block.kind,
          title: block.title,
          round,
          status: 'running',
          startedAt: new Date().toISOString(),
          completedAt: null,
        };
        run.steps.push(stepObj);
      } else {
        stepObj.status = 'running';
        if (!stepObj.startedAt) stepObj.startedAt = new Date().toISOString();
      }
      saveAndEmit(run);

      // Conditional skip: e.g. Fix Pass only runs when objections exist
      if (block.when === 'objections' && run.treatyState) {
        const hasObjections = Object.values(run.treatyState.signatures).some((s) => s.sign === 'objection');
        if (!hasObjections) {
          stepObj.status = 'skipped';
          stepObj.summary = 'No objections recorded — skipped cleanly.';
          stepObj.completedAt = new Date().toISOString();
          run.treatyState.finalTreatyText =
            run.treatyState.revisedTreatyText ?? run.treatyState.winningDraftText;
          run.currentStepIndex += 1;
          run.currentRound = 1;
          saveAndEmit(run);
          continue;
        }
      }

      // --- Block Execution by Kind ---

      if (block.kind === 'ask' || block.kind === 'askMany' || block.kind === 'round') {
        const seats = resolveSeatsForBlock(run, block, allSeats);
        const outcome = await runSeatsForBlock({
          run,
          block,
          stepIndex: idx,
          round,
          sKey,
          seats,
          allSeats,
          controller,
        });
        if (outcome !== 'done') break;

        // Post-step treaty updates
        const stepTurns = run.turns.filter((t) => t.stepKey === sKey && t.status === 'done');
        if (run.treatyState) {
          if (block.id === 'standoff') {
            run.treatyState.standoffRounds = Math.max(run.treatyState.standoffRounds, round);
          } else if (block.id === 'amend') {
            run.treatyState.amendments = stepTurns.map((t) => {
              const parsed = parseAmendment(t.output);
              return {
                seatId: t.seatId,
                seatName: t.seatName,
                amendment: parsed.amendment,
                reason: parsed.reason,
                decision: null,
                drafterReason: null,
              };
            });
          } else if (block.id === 'reply' && stepTurns[0]) {
            const replyText = stepTurns[0].output;
            run.treatyState.revisedTreatyText = replyText;
            for (const am of run.treatyState.amendments) {
              const acc = new RegExp(`ACCEPT\\s+${am.seatName}[^:\\n]*[:\\-–—]\\s*([^\\r\\n]+)`, 'i').exec(replyText);
              const rej = new RegExp(`REJECT\\s+${am.seatName}[^:\\n]*[:\\-–—]\\s*([^\\r\\n]+)`, 'i').exec(replyText);
              if (acc) {
                am.decision = 'ACCEPT';
                am.drafterReason = acc[1].trim();
              } else if (rej) {
                am.decision = 'REJECT';
                am.drafterReason = rej[1].trim();
              }
            }
          } else if (block.id === 'fix' && stepTurns[0]) {
            run.treatyState.finalTreatyText = stepTurns[0].output;
          }
        }

        stepObj.status = 'done';
        stepObj.summary = `${stepTurns.length} seat${stepTurns.length === 1 ? '' : 's'} answered`;
        stepObj.completedAt = new Date().toISOString();
        run.currentStepIndex += 1;
        saveAndEmit(run);
        continue;
      }

      if (block.kind === 'check') {
        if (block.rule === 'ready') {
          const targetId = block.of ?? 'standoff';
          const latestStandoffTurns = run.turns.filter((t) => t.blockId === targetId && t.round === round && t.status === 'done');
          const allReady =
            latestStandoffTurns.length > 0 &&
            latestStandoffTurns.every((t) => (t.readySignal ?? parseReadySignal(t.output)) === 'READY');
          const cap = block.max ?? 5;
          const reachedCap = round >= cap || Boolean(run.treatyState?.ceasefireForced);

          if (allReady || reachedCap) {
            if (run.treatyState) run.treatyState.ceasefireReached = true;
            stepObj.status = 'done';
            stepObj.summary = run.treatyState?.ceasefireForced
              ? 'Owner forced ceasefire — moving to Tally.'
              : allReady
                ? `All ${latestStandoffTurns.length} seats signalled READY.`
                : `Reached round cap (${cap}) — advancing to Tally.`;
            stepObj.completedAt = new Date().toISOString();
            run.currentStepIndex += 1;
            run.currentRound = 1;
            saveAndEmit(run);
            continue;
          } else {
            // Loop back to standoff block with round + 1
            const backIdx = recipe.blocks.findIndex((b) => b.id === (block.back ?? 'standoff'));
            stepObj.status = 'done';
            stepObj.summary = `Not all seats READY — looping to Round ${round + 1}.`;
            stepObj.completedAt = new Date().toISOString();
            run.currentStepIndex = backIdx >= 0 ? backIdx : Math.max(0, idx - 1);
            run.currentRound = round + 1;
            saveAndEmit(run);
            continue;
          }
        }

        if (block.rule === 'sign') {
          const seats = resolveSeatsForBlock(run, block, allSeats);
          const outcome = await runSeatsForBlock({
            run,
            block,
            stepIndex: idx,
            round,
            sKey,
            seats,
            allSeats,
            controller,
          });
          if (outcome !== 'done') break;

          const signTurns = run.turns.filter((t) => t.stepKey === sKey && t.status === 'done');
          const sigs: TreatyState['signatures'] = {};
          let noCount = 0;
          let objCount = 0;
          for (const t of signTurns) {
            const parsed = {
              sign: t.signDecision ?? parseSign(t.output).sign,
              objection: t.signObjection ?? parseSign(t.output).objection,
            };
            sigs[t.seatId] = parsed;
            if (parsed.sign === 'no') noCount += 1;
            if (parsed.sign === 'objection') objCount += 1;
          }
          if (run.treatyState) {
            run.treatyState.signatures = sigs;
          }

          if (noCount >= 2 && round < (block.max ?? 5)) {
            const backIdx = recipe.blocks.findIndex((b) => b.id === (block.back ?? 'standoff'));
            stepObj.status = 'done';
            stepObj.summary = `${noCount} seats refused to sign — returning to Standoff.`;
            stepObj.completedAt = new Date().toISOString();
            run.currentStepIndex = backIdx >= 0 ? backIdx : 1;
            run.currentRound = (run.treatyState?.standoffRounds ?? 1) + 1;
            saveAndEmit(run);
            continue;
          }

          stepObj.status = 'done';
          stepObj.summary = `${signTurns.length - noCount - objCount} yes · ${objCount} with objection · ${noCount} no`;
          stepObj.completedAt = new Date().toISOString();
          run.currentStepIndex += 1;
          saveAndEmit(run);
          continue;
        }

        // Default owner check -> pause gate
        stepObj.status = 'waiting_human';
        run.status = 'needs_you';
        run.humanGate = {
          kind: 'pause',
          stepKey: sKey,
          prompt: `Review "${block.title}" and click Continue when ready.`,
        };
        saveAndEmit(run);
        break;
      }

      if (block.kind === 'pause') {
        stepObj.status = 'waiting_human';
        run.status = 'needs_you';
        run.humanGate = {
          kind: 'pause',
          stepKey: sKey,
          prompt: block.task || 'Run paused for your review. Add an optional guidance note and click Continue.',
        };
        saveAndEmit(run);
        break;
      }

      if (block.kind === 'tally') {
        const targetId = block.of ?? 'standoff';
        const standoffTurns = run.turns.filter((t) => t.blockId === targetId && t.status === 'done');
        const pointMap = new Map<string, TreatyPoint>();
        const seatScore = new Map<string, number>();

        for (const sid of run.seatIds) seatScore.set(sid, 0);

        for (const t of standoffTurns) {
          const pts = t.acceptedPoints ?? parseAcceptedPoints(t.output);
          seatScore.set(t.seatId, (seatScore.get(t.seatId) ?? 0) + pts.length + 1);
          for (const rawPt of pts) {
            const norm = rawPt.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim().slice(0, 60);
            const existing = pointMap.get(norm);
            if (existing) {
              if (!existing.acceptedBy.includes(t.seatName)) existing.acceptedBy.push(t.seatName);
            } else {
              pointMap.set(norm, {
                id: `pt-${pointMap.size + 1}`,
                text: rawPt,
                acceptedBy: [t.seatName],
                proposedBy: t.seatName,
              });
            }
          }
        }

        const acceptedPoints = Array.from(pointMap.values());
        const cfg = block.drafts ?? { threshold: 2, min: 2, max: 3 };
        const sortedSeats = [...run.seatIds].sort(
          (a, b) => (seatScore.get(b) ?? 0) - (seatScore.get(a) ?? 0)
        );
        const qualified = sortedSeats.filter((sid) => (seatScore.get(sid) ?? 0) >= cfg.threshold);
        const drafterCount = Math.min(
          cfg.max,
          Math.max(Math.min(cfg.min, sortedSeats.length), qualified.length)
        );
        const drafterSeatIds = sortedSeats.slice(0, drafterCount);

        if (run.treatyState) {
          run.treatyState.acceptedPoints = acceptedPoints;
          run.treatyState.drafterSeatIds = drafterSeatIds;
        }

        stepObj.status = 'done';
        stepObj.summary = `${acceptedPoints.length} accepted points tallied · ${drafterSeatIds.length} drafters selected`;
        stepObj.completedAt = new Date().toISOString();
        run.currentStepIndex += 1;
        saveAndEmit(run);
        continue;
      }

      if (block.kind === 'verdict') {
        if (block.by === 'vote') {
          const seats = resolveSeatsForBlock(run, block, allSeats);
          const outcome = await runSeatsForBlock({
            run,
            block,
            stepIndex: idx,
            round,
            sKey,
            seats,
            allSeats,
            controller,
          });
          if (outcome !== 'done') break;

          const voteTurns = run.turns.filter((t) => t.stepKey === sKey && t.status === 'done');
          const drafterIds = run.treatyState?.drafterSeatIds ?? run.seatIds;
          const drafterSeats = drafterIds
            .map((id) => allSeats.find((s) => s.id === id))
            .filter((s): s is AISeat => Boolean(s));

          const tallyCounts = new Map<string, number>();
          const votes: Record<string, string> = {};
          for (const t of voteTurns) {
            const targetId = parseVote(t.output, drafterSeats, t.seatId);
            if (targetId) {
              t.voteTargetSeatId = targetId;
              votes[t.seatId] = targetId;
              tallyCounts.set(targetId, (tallyCounts.get(targetId) ?? 0) + 1);
            }
          }

          const ranked = [...drafterIds].sort((a, b) => (tallyCounts.get(b) ?? 0) - (tallyCounts.get(a) ?? 0));
          const topVotes = tallyCounts.get(ranked[0]) ?? 0;
          const tied = ranked.filter((id) => (tallyCounts.get(id) ?? 0) === topVotes);

          if (run.treatyState) {
            run.treatyState.votes = votes;
          }

          if (tied.length > 1) {
            if (run.treatyState) run.treatyState.tieDraftSeatIds = tied;
            stepObj.status = 'waiting_human';
            run.status = 'needs_you';
            run.humanGate = {
              kind: 'tie_vote',
              stepKey: sKey,
              prompt: 'The treaty draft vote is tied. Pick the winning draft to move to amendments.',
              options: tied.map((id) => ({
                id,
                label: allSeats.find((s) => s.id === id)?.name ?? id,
              })),
            };
            saveAndEmit(run);
            break;
          }

          const winnerId = ranked[0];
          const draftTurn = [...run.turns]
            .reverse()
            .find((t) => t.blockId === 'drafts' && t.seatId === winnerId && t.status === 'done');

          if (run.treatyState) {
            run.treatyState.winningDrafterSeatId = winnerId;
            run.treatyState.winningDraftText = draftTurn?.output ?? '';
          }
          stepObj.status = 'done';
          const winnerName = allSeats.find((s) => s.id === winnerId)?.name ?? winnerId;
          stepObj.summary = `Winning draft: ${winnerName} (${topVotes} vote${topVotes === 1 ? '' : 's'})`;
          stepObj.completedAt = new Date().toISOString();
          run.currentStepIndex += 1;
          saveAndEmit(run);
          continue;
        }

        if (block.by === 'judge') {
          const allOutputs = run.turns
            .filter((t) => t.status === 'done')
            .map((t) => `## ${t.seatName} (${t.stepKey})\n${t.output}`)
            .join('\n\n');
          try {
            const judged = await generateText({
              model: 'gemini-4-hydrogen',
              thinkingLevel: 'medium',
              systemInstruction:
                'You are the impartial NexusHub Structured Judge. Synthesize competing answers accurately without inventing metrics. Clearly name strengths, disagreements, and a crisp final verdict.',
              prompt: `# Question\n${run.question}\n\n# Seat Transcripts\n${allOutputs}\n\n# Task\n${
                block.task || 'Produce a structured final verdict comparing the answers and stating the recommended decision.'
              }`,
            });
            run.verdictText = judged.text;
            stepObj.status = 'done';
            stepObj.summary = `AI Judge synthesized verdict in ${(judged.durationMs / 1000).toFixed(1)}s`;
            stepObj.completedAt = new Date().toISOString();
            run.currentStepIndex += 1;
            saveAndEmit(run);
            continue;
          } catch (err) {
            stepObj.status = 'error';
            stepObj.summary = err instanceof Error ? err.message : String(err);
            run.status = 'failed';
            saveAndEmit(run);
            break;
          }
        }

        if (block.by === 'accept') {
          const candidateTreaty =
            run.treatyState?.finalTreatyText ??
            run.treatyState?.revisedTreatyText ??
            run.treatyState?.winningDraftText ??
            '';
          stepObj.status = 'waiting_human';
          run.status = 'needs_you';
          run.humanGate = {
            kind: 'accept_treaty',
            stepKey: sKey,
            prompt: 'Review the final treaty below. Accept as-is or edit before finalizing.',
          };
          if (run.treatyState && !run.treatyState.finalTreatyText) {
            run.treatyState.finalTreatyText = candidateTreaty;
          }
          saveAndEmit(run);
          break;
        }

        // Default: owner verdict gate
        stepObj.status = 'waiting_human';
        run.status = 'needs_you';
        run.humanGate = {
          kind: 'verdict',
          stepKey: sKey,
          prompt: 'Choose a winning seat or write your final verdict to close the run.',
          options: run.seatIds.map((id) => ({
            id,
            label: allSeats.find((s) => s.id === id)?.name ?? id,
          })),
        };
        saveAndEmit(run);
        break;
      }
    }
  } finally {
    runningLoops.delete(runId);
    activeControllers.delete(runId);
  }
}

export function stopRun(runId: string): RunRecord | null {
  const run = store.getRun(runId);
  if (!run) return null;
  activeControllers.get(runId)?.abort();
  let queueChanged = false;
  for (const [qId, item] of liveQueue.entries()) {
    if (item.runId === runId) {
      liveQueue.delete(qId);
      queueChanged = true;
    }
  }
  run.status = 'stopped';
  run.humanGate = null;
  saveAndEmit(run);
  if (queueChanged) {
    broadcastRun(run.id, 'queue_update', { queue: getLiveQueue() });
  }
  return run;
}

export function pauseRun(runId: string): RunRecord | null {
  const run = store.getRun(runId);
  if (!run) return null;
  if (run.status === 'running' || run.status === 'queued' || run.status === 'needs_you') {
    activeControllers.get(runId)?.abort();
    let queueChanged = false;
    for (const [qId, item] of liveQueue.entries()) {
      if (item.runId === runId) {
        item.status = 'paused';
        liveQueue.set(qId, item);
        queueChanged = true;
      }
    }
    run.status = 'paused';
    saveAndEmit(run);
    if (queueChanged) {
      broadcastRun(run.id, 'queue_update', { queue: getLiveQueue() });
    }
  }
  return run;
}

export function resumeRun(runId: string): RunRecord | null {
  const run = store.getRun(runId);
  if (!run) return null;
  if (
    run.status === 'paused' ||
    run.status === 'queued' ||
    run.status === 'stopped' ||
    run.status === 'failed'
  ) {
    if (run.humanGate) {
      run.status = 'needs_you';
      saveAndEmit(run);
    } else {
      run.status = 'running';
      saveAndEmit(run);
      void executeRunLoop(run.id);
    }
  }
  return run;
}

export function setRunPriority(runId: string, priority: TaskPriority): RunRecord | null {
  const run = store.getRun(runId);
  if (!run) return null;
  const normalized = normalizeTaskPriority(priority);
  run.priority = normalized;
  let queueChanged = false;
  const score = priorityLevelToScore(normalized);
  for (const [qId, item] of liveQueue.entries()) {
    if (item.runId === runId) {
      item.priority = score;
      item.priorityLevel = normalized;
      liveQueue.set(qId, item);
      queueChanged = true;
    }
  }
  saveAndEmit(run);
  if (queueChanged) {
    broadcastRun(run.id, 'queue_update', { queue: getLiveQueue() });
  }
  return run;
}

export function bulkOperateRuns(
  runIds: string[],
  action: 'pause' | 'resume' | 'cancel'
): { updatedIds: string[]; skippedIds: string[]; undoToken: string | null } {
  pruneExpiredUndoTokens();
  const updatedIds: string[] = [];
  const skippedIds: string[] = [];
  const snapshots: BulkUndoSnapshot[] = [];
  const uniqueIds = Array.from(new Set(runIds)).slice(0, 100);

  for (const id of uniqueIds) {
    const run = store.getRun(id);
    if (!run || run.deletedAt) {
      skippedIds.push(id);
      continue;
    }
    const snap: BulkUndoSnapshot = {
      runId: id,
      previousStatus: run.status,
      previousHumanGate: run.humanGate ? { ...run.humanGate } : null,
    };
    if (action === 'pause') {
      if (run.status === 'running' || run.status === 'queued' || run.status === 'needs_you') {
        snapshots.push(snap);
        pauseRun(id);
        updatedIds.push(id);
      } else {
        skippedIds.push(id);
      }
    } else if (action === 'resume') {
      if (
        run.status === 'paused' ||
        run.status === 'queued' ||
        run.status === 'stopped' ||
        run.status === 'failed'
      ) {
        snapshots.push(snap);
        resumeRun(id);
        updatedIds.push(id);
      } else {
        skippedIds.push(id);
      }
    } else if (action === 'cancel') {
      if (run.status !== 'completed' && run.status !== 'stopped') {
        snapshots.push(snap);
        stopRun(id);
        updatedIds.push(id);
      } else {
        skippedIds.push(id);
      }
    }
  }

  let undoToken: string | null = null;
  if (snapshots.length > 0) {
    undoToken = `undo-${crypto.randomUUID()}`;
    bulkUndoStore.set(undoToken, {
      action,
      // 15s server grace window to safely cover the 5s client undo countdown + network transit
      expiresAt: Date.now() + 15_000,
      snapshots,
    });
  }

  return { updatedIds, skippedIds, undoToken };
}

export function undoBulkOperation(
  undoToken: string
):
  | { ok: true; restoredIds: string[]; action: 'pause' | 'resume' | 'cancel' }
  | { ok: false; error: string } {
  pruneExpiredUndoTokens();
  const entry = bulkUndoStore.get(undoToken);
  if (!entry) {
    return { ok: false, error: 'Undo window expired or already applied.' };
  }
  bulkUndoStore.delete(undoToken);

  const restoredIds: string[] = [];
  for (const snap of entry.snapshots) {
    const run = store.getRun(snap.runId);
    if (!run || run.deletedAt) continue;

    if (snap.previousStatus !== 'running') {
      activeControllers.get(run.id)?.abort();
    }
    run.status = snap.previousStatus;
    run.humanGate = snap.previousHumanGate;
    saveAndEmit(run);
    restoredIds.push(run.id);

    if (snap.previousStatus === 'running') {
      void executeRunLoop(run.id);
    }
  }

  if (restoredIds.length > 0) {
    broadcastRun(restoredIds[0], 'queue_update', { queue: getLiveQueue() });
  }

  return { ok: true, restoredIds, action: entry.action };
}

export function forceCeasefire(runId: string): RunRecord | null {
  const run = store.getRun(runId);
  if (!run || !run.treatyState) return null;
  run.treatyState.ceasefireForced = true;
  run.treatyState.ceasefireReached = true;
  saveAndEmit(run);
  return run;
}

export function submitHumanGate(
  runId: string,
  payload: {
    text?: string;
    winnerSeatId?: string;
    note?: string;
    swapSeat?: { fromSeatId: string; toSeatId: string };
  }
): RunRecord | null {
  const run = store.getRun(runId);
  if (!run || !run.humanGate) return null;

  const gate = run.humanGate;
  const allSeats = store.listSeats();
  const now = new Date().toISOString();

  if (payload.note && payload.note.trim()) {
    run.ownerNotes.push({ stepKey: gate.stepKey, note: payload.note.trim(), at: now });
  }

  if (payload.swapSeat) {
    run.seatIds = run.seatIds.map((id) =>
      id === payload.swapSeat!.fromSeatId ? payload.swapSeat!.toSeatId : id
    );
  }

  if (gate.kind === 'manual_turn' && gate.turnId) {
    const turn = run.turns.find((t) => t.id === gate.turnId);
    if (turn) {
      turn.output = (payload.text ?? '').trim();
      turn.status = 'done';
      turn.completedAt = now;
      turn.readySignal = parseReadySignal(turn.output);
      turn.acceptedPoints = parseAcceptedPoints(turn.output);
      const parsedSign = parseSign(turn.output);
      turn.signDecision = parsedSign.sign;
      turn.signObjection = parsedSign.objection;
    }
    run.humanGate = null;
    run.status = 'running';
    saveAndEmit(run);
    void executeRunLoop(run.id);
    return run;
  }

  const stepObj = run.steps.find((s) => s.stepKey === gate.stepKey);

  if (gate.kind === 'tie_vote') {
    const chosenId = payload.winnerSeatId || gate.options?.[0]?.id || run.seatIds[0];
    const draftTurn = [...run.turns]
      .reverse()
      .find((t) => t.blockId === 'drafts' && t.seatId === chosenId && t.status === 'done');
    if (run.treatyState) {
      run.treatyState.winningDrafterSeatId = chosenId;
      run.treatyState.winningDraftText = draftTurn?.output ?? '';
      run.treatyState.tieDraftSeatIds = [];
    }
    if (stepObj) {
      stepObj.status = 'done';
      stepObj.summary = `Tie broken by owner → ${allSeats.find((s) => s.id === chosenId)?.name ?? chosenId}`;
      stepObj.completedAt = now;
    }
    run.humanGate = null;
    run.currentStepIndex += 1;
    run.status = 'running';
    saveAndEmit(run);
    void executeRunLoop(run.id);
    return run;
  }

  if (gate.kind === 'pause') {
    if (stepObj) {
      stepObj.status = 'done';
      stepObj.summary = payload.note ? 'Continued with owner note' : 'Continued by owner';
      stepObj.completedAt = now;
    }
    run.humanGate = null;
    run.currentStepIndex += 1;
    run.status = 'running';
    saveAndEmit(run);
    void executeRunLoop(run.id);
    return run;
  }

  if (gate.kind === 'accept_treaty') {
    const finalTreaty = (payload.text ?? run.treatyState?.finalTreatyText ?? '').trim();
    if (run.treatyState) {
      run.treatyState.finalTreatyText = finalTreaty;
    }
    run.verdictText = finalTreaty;
    if (stepObj) {
      stepObj.status = 'done';
      stepObj.summary = 'Treaty accepted and finalized by owner';
      stepObj.completedAt = now;
    }
    run.humanGate = null;
    run.currentStepIndex += 1;
    run.status = 'running';
    saveAndEmit(run);
    void executeRunLoop(run.id);
    return run;
  }

  // Owner Verdict
  run.verdictText = (payload.text ?? '').trim() || 'Owner verdict recorded.';
  run.verdictWinnerSeatId = payload.winnerSeatId ?? null;
  if (stepObj) {
    stepObj.status = 'done';
    stepObj.summary = payload.winnerSeatId
      ? `Winner: ${allSeats.find((s) => s.id === payload.winnerSeatId)?.name ?? payload.winnerSeatId}`
      : 'Owner verdict saved';
    stepObj.completedAt = now;
  }
  run.humanGate = null;
  run.currentStepIndex += 1;
  run.status = 'running';
  saveAndEmit(run);
  void executeRunLoop(run.id);
  return run;
}

export async function runDirectGatewayPrompt(params: {
  recipeId: string;
  seatIds: string[];
  prompt: string;
  dryRun: boolean;
}): Promise<{ text: string; model: string; durationMs: number; dryRun: boolean }> {
  if (params.dryRun) {
    return {
      text: `[DRY RUN — no live model invoked] Prompt received (${params.prompt.length} chars) for recipe "${params.recipeId}" across ${params.seatIds.length} seat(s).`,
      model: 'dry-run',
      durationMs: 1,
      dryRun: true,
    };
  }
  const allSeats = store.listSeats();
  const seat =
    allSeats.find((s) => params.seatIds.includes(s.id) && s.mode === 'live') ??
    allSeats.find((s) => s.mode === 'live');
  const model = seat?.model ?? 'gemini-4-hydrogen';
  const result = await generateText({
    model,
    thinkingLevel: seat?.thinkingLevel ?? 'medium',
    systemInstruction:
      seat?.systemPrompt ??
      'You are serving a published NexusHub Studio API endpoint. Be precise, concise, and reliable.',
    prompt: params.prompt,
  });
  return {
    text: result.text,
    model,
    durationMs: result.durationMs,
    dryRun: false,
  };
}
