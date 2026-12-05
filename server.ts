import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { store } from './server/db.ts';
import {
  bulkOperateRuns,
  createAndStartRun,
  forceCeasefire,
  getLiveQueue,
  normalizeTaskPriority,
  pauseRun,
  previewFirstStepPrompts,
  prioritizeQueueItem,
  priorityLevelToScore,
  resumeRun,
  runDirectGatewayPrompt,
  setRunPriority,
  stopRun,
  submitHumanGate,
  subscribeGlobalEvents,
  subscribeRunEvents,
  undoBulkOperation,
} from './server/engine.ts';
import {
  askWorkbenchHelper,
  assistRecipeWithAI,
  computeNeedsYou,
  executeExamSuite,
  executeScout,
  extractLessonsFromRun,
  runContractTestsForApi,
  validateRecipe,
} from './server/services.ts';
import type {
  AISeat,
  ApiRequestLog,
  CreatorTemplate,
  MemoryCategory,
  MemoryLesson,
  OrchestrationTask,
  OrchestrationTaskStatus,
  ProductRecord,
  ProjectRecord,
  PublishedApi,
  Recipe,
  TaskPriority,
  ThroughputBucket,
  ThroughputSummary,
  ToolbeltScout,
  WorkspaceSettings,
} from './src/shared/types.ts';

const app = express();
app.use(express.json({ limit: '2mb' }));

// Per-slug sliding-window rate limiter & active request counter
const rateBuckets = new Map<string, number[]>();
const activeSlugCounts = new Map<string, number>();

function hashKey(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function extractCallerKey(req: Request): string | null {
  const auth = req.header('authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const xKey = req.header('x-api-key');
  if (xKey) return xKey.trim();
  return null;
}

function verifyGatewayAccess(
  req: Request,
  slug: string
):
  | { ok: true; record: PublishedApi }
  | { ok: false; status: number; error: string } {
  const found = store.getPublishedApiBySlug(slug);
  if (!found) {
    return { ok: false, status: 404, error: `Published API slug "${slug}" not found.` };
  }
  const { api: record, keyHash } = found;
  if (record.paused) {
    return { ok: false, status: 503, error: `Published API "${slug}" is currently paused.` };
  }
  if (!keyHash) {
    return {
      ok: false,
      status: 401,
      error: `Published API "${slug}" has no active key minted yet. Mint a key in Products > Service Keys.`,
    };
  }
  const rawKey = extractCallerKey(req);
  if (!rawKey) {
    return { ok: false, status: 401, error: 'Missing Authorization Bearer token or x-api-key header.' };
  }
  if (!timingSafeHexEqual(hashKey(rawKey), keyHash)) {
    return { ok: false, status: 401, error: 'Invalid API key.' };
  }

  // Rate limit check (sliding 60s window)
  const now = Date.now();
  const bucket = (rateBuckets.get(slug) ?? []).filter((ts) => now - ts < 60_000);
  if (bucket.length >= record.rateLimitPerMin) {
    return {
      ok: false,
      status: 429,
      error: `Rate limit exceeded (${record.rateLimitPerMin} requests/min).`,
    };
  }
  const active = activeSlugCounts.get(slug) ?? 0;
  if (active >= record.maxConcurrent) {
    return {
      ok: false,
      status: 429,
      error: `Concurrency limit reached (${record.maxConcurrent} concurrent requests).`,
    };
  }

  bucket.push(now);
  rateBuckets.set(slug, bucket);
  return { ok: true, record };
}

// --- Health & Overview ---

app.get('/api/v1/health', (_req, res) => {
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
  res.json({
    ok: true,
    version: '4.0.0-studio',
    geminiConfigured: hasGeminiKey,
    serverTime: new Date().toISOString(),
  });
});

app.get('/api/v1/home', (_req, res) => {
  const needs = computeNeedsYou();
  const runs = store.listRuns();
  const seats = store.listSeats();
  const products = store.listProducts();
  const recipes = store.listRecipes();
  const queue = getLiveQueue();
  const lanes = store.listMachineLanes();
  res.json({
    needs,
    recentRuns: runs.slice(0, 12),
    stats: {
      needsBlocking: needs.filter((n) => n.severity === 'blocking').length,
      needsTotal: needs.length,
      activeRuns: runs.filter((r) => r.status === 'running').length,
      completedRuns: runs.filter((r) => r.status === 'completed').length,
      totalRuns: runs.length,
      enabledSeats: seats.filter((s) => s.enabled).length,
      liveProducts: products.filter((p) => !p.paused).length,
      recipesCount: recipes.length,
    },
    queue,
    lanes,
  });
});

app.get('/api/v1/needs', (_req, res) => {
  res.json({ items: computeNeedsYou() });
});

// --- Global & Per-Run SSE Streams ---

app.get('/api/v1/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);
  const unsub = subscribeGlobalEvents(res);
  const keepalive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepalive);
    }
  }, 20_000);
  req.on('close', () => {
    clearInterval(keepalive);
    unsub();
  });
});

app.get('/api/v1/runs/:id/stream', (req, res) => {
  const run = store.getRun(req.params.id);
  if (!run) {
    res.status(404).json({ error: 'Run not found' });
    return;
  }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: run_update\ndata: ${JSON.stringify({ run })}\n\n`);
  const unsub = subscribeRunEvents(run.id, res);
  const keepalive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepalive);
    }
  }, 20_000);
  req.on('close', () => {
    clearInterval(keepalive);
    unsub();
  });
});

// --- Runs (Workspace) ---

app.get('/api/v1/runs', (req, res) => {
  const includeArchived = req.query.archived === 'true';
  const includeDeleted = req.query.deleted === 'true';
  res.json({ runs: store.listRuns({ includeArchived, includeDeleted }) });
});

app.get('/api/v1/runs/:id', (req, res) => {
  const run = store.getRun(req.params.id);
  if (!run) {
    res.status(404).json({ error: 'Run not found' });
    return;
  }
  res.json({ run });
});

app.post('/api/v1/runs/preview', (req, res) => {
  const { recipeId, question, fieldValues, contextItems, seatIds } = req.body ?? {};
  const recipe = store.getRecipe(String(recipeId ?? 'single'));
  if (!recipe) {
    res.status(404).json({ error: 'Recipe not found' });
    return;
  }
  const previews = previewFirstStepPrompts({
    recipe,
    question: String(question ?? ''),
    fieldValues: fieldValues ?? {},
    contextItems: Array.isArray(contextItems) ? contextItems : [],
    seatIds: Array.isArray(seatIds) ? seatIds : [],
  });
  res.json({ previews });
});

app.post('/api/v1/runs', (req, res) => {
  try {
    const body = req.body ?? {};
    const run = createAndStartRun({
      title: typeof body.title === 'string' ? body.title : undefined,
      projectId: typeof body.projectId === 'string' ? body.projectId : null,
      planCardId: typeof body.planCardId === 'string' ? body.planCardId : null,
      recipeId: String(body.recipeId ?? 'single'),
      question: String(body.question ?? ''),
      fieldValues: body.fieldValues && typeof body.fieldValues === 'object' ? body.fieldValues : {},
      contextItems: Array.isArray(body.contextItems) ? body.contextItems : [],
      seatIds: Array.isArray(body.seatIds) ? body.seatIds : [],
      promptOverrides:
        body.promptOverrides && typeof body.promptOverrides === 'object' ? body.promptOverrides : {},
      parentRunId: typeof body.parentRunId === 'string' ? body.parentRunId : null,
    });
    res.status(201).json({ run });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/v1/runs/bulk', (req, res) => {
  const body = req.body ?? {};
  const action = body.action;
  const runIds = Array.isArray(body.runIds)
    ? body.runIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  if (action !== 'pause' && action !== 'resume' && action !== 'cancel') {
    res.status(400).json({ error: 'Invalid bulk action. Expected pause, resume, or cancel.' });
    return;
  }
  if (runIds.length === 0) {
    res.status(400).json({ error: 'At least one task ID must be selected.' });
    return;
  }
  const result = bulkOperateRuns(runIds, action);
  res.json({ action, ...result });
});

app.post('/api/v1/runs/bulk-undo', (req, res) => {
  const undoToken = typeof req.body?.undoToken === 'string' ? req.body.undoToken.trim() : '';
  if (!undoToken) {
    res.status(400).json({ error: 'Undo token is required.' });
    return;
  }
  const result = undoBulkOperation(undoToken);
  if (!result.ok) {
    res.status(410).json({ error: result.error });
    return;
  }
  res.json({ restoredIds: result.restoredIds, action: result.action });
});

app.post('/api/v1/runs/:id/gate', (req, res) => {
  const updated = submitHumanGate(req.params.id, req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: 'Run not found or no active gate.' });
    return;
  }
  res.json({ run: updated });
});

app.post('/api/v1/runs/:id/pause', (req, res) => {
  const updated = pauseRun(req.params.id);
  if (!updated) {
    res.status(404).json({ error: 'Run not found' });
    return;
  }
  res.json({ run: updated });
});

app.post('/api/v1/runs/:id/resume', (req, res) => {
  const updated = resumeRun(req.params.id);
  if (!updated) {
    res.status(404).json({ error: 'Run not found' });
    return;
  }
  res.json({ run: updated });
});

app.post('/api/v1/runs/:id/stop', (req, res) => {
  const updated = stopRun(req.params.id);
  if (!updated) {
    res.status(404).json({ error: 'Run not found' });
    return;
  }
  res.json({ run: updated });
});

app.post('/api/v1/runs/:id/ceasefire', (req, res) => {
  const updated = forceCeasefire(req.params.id);
  if (!updated) {
    res.status(404).json({ error: 'Run not found or not a Standoff run.' });
    return;
  }
  res.json({ run: updated });
});

app.patch('/api/v1/runs/:id', (req, res) => {
  const run = store.getRun(req.params.id);
  if (!run) {
    res.status(404).json({ error: 'Run not found' });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.title === 'string' && body.title.trim()) run.title = body.title.trim();
  if (typeof body.kept === 'boolean') run.kept = body.kept;
  if (typeof body.archived === 'boolean') run.archived = body.archived;
  if (typeof body.rating === 'number') run.rating = Math.max(1, Math.min(5, Math.round(body.rating)));
  if (body.priority === 'High' || body.priority === 'Medium' || body.priority === 'Low') {
    setRunPriority(run.id, body.priority as TaskPriority);
    run.priority = body.priority as TaskPriority;
  }
  if (body.projectId !== undefined) run.projectId = body.projectId || null;
  if (body.trash === true) run.deletedAt = new Date().toISOString();
  if (body.restore === true) run.deletedAt = null;
  if (typeof body.note === 'string' && body.note.trim()) {
    run.ownerNotes.push({
      stepKey: run.steps[run.currentStepIndex]?.stepKey ?? 'general',
      note: body.note.trim(),
      at: new Date().toISOString(),
    });
  }
  run.updatedAt = new Date().toISOString();
  store.saveRun(run);
  res.json({ run });
});

app.post('/api/v1/runs/:id/extract-lessons', async (req, res) => {
  const run = store.getRun(req.params.id);
  if (!run) {
    res.status(404).json({ error: 'Run not found' });
    return;
  }
  try {
    const lessons = await extractLessonsFromRun(run);
    res.json({ lessons });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// --- Recipes ---

app.get('/api/v1/recipes', (_req, res) => {
  res.json({ recipes: store.listRecipes() });
});

app.post('/api/v1/recipes', (req, res) => {
  const body = req.body ?? {};
  const blocks = Array.isArray(body.blocks) ? body.blocks : [];
  const check = validateRecipe({ name: String(body.name ?? ''), blocks });
  if (!check.valid) {
    res.status(400).json({ error: check.issues.join(' ') });
    return;
  }
  const now = new Date().toISOString();
  const id =
    typeof body.id === 'string' && body.id.trim()
      ? body.id.trim()
      : `recipe-${crypto.randomUUID().slice(0, 8)}`;
  const existing = store.getRecipe(id);
  const nextVersion = existing ? existing.version + 1 : 1;
  const versionHistory = existing
    ? [
        ...existing.versionHistory,
        {
          version: existing.version,
          savedAt: existing.updatedAt,
          note: typeof body.versionNote === 'string' ? body.versionNote : `Saved v${existing.version}`,
          blocks: existing.blocks,
        },
      ]
    : [];

  const recipe: Recipe = {
    id,
    name: String(body.name).trim(),
    version: nextVersion,
    builtIn: existing?.builtIn ?? false,
    blurb: String(body.blurb ?? '').trim() || 'Custom multi-AI recipe.',
    fields: Array.isArray(body.fields) ? body.fields : [],
    blocks,
    versionHistory,
    runsCount: existing?.runsCount ?? 0,
    avgRating: existing?.avgRating ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  store.saveRecipe(recipe);
  res.status(existing ? 200 : 201).json({ recipe, validation: check });
});

app.post('/api/v1/recipes/:id/rollback', (req, res) => {
  const recipe = store.getRecipe(req.params.id);
  if (!recipe) {
    res.status(404).json({ error: 'Recipe not found' });
    return;
  }
  const targetVer = Number(req.body?.version);
  const snap = recipe.versionHistory.find((v) => v.version === targetVer);
  if (!snap) {
    res.status(404).json({ error: 'Version snapshot not found' });
    return;
  }
  recipe.versionHistory.push({
    version: recipe.version,
    savedAt: recipe.updatedAt,
    note: `Before rollback to v${targetVer}`,
    blocks: recipe.blocks,
  });
  recipe.version += 1;
  recipe.blocks = snap.blocks;
  recipe.updatedAt = new Date().toISOString();
  store.saveRecipe(recipe);
  res.json({ recipe });
});

app.post('/api/v1/recipes/assist', async (req, res) => {
  try {
    const { recipe, instruction } = req.body ?? {};
    if (!instruction || typeof instruction !== 'string') {
      res.status(400).json({ error: 'Instruction is required.' });
      return;
    }
    const base: Recipe = recipe ?? {
      id: 'draft',
      name: 'New Recipe',
      version: 1,
      builtIn: false,
      blurb: '',
      fields: [],
      blocks: [],
      versionHistory: [],
      runsCount: 0,
      avgRating: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const proposal = await assistRecipeWithAI({ recipe: base, instruction });
    const validation = validateRecipe({
      name: proposal.name ?? base.name,
      blocks: proposal.blocks,
    });
    res.json({ proposal, validation });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete('/api/v1/recipes/:id', (req, res) => {
  const recipe = store.getRecipe(req.params.id);
  if (!recipe) {
    res.status(404).json({ error: 'Recipe not found' });
    return;
  }
  if (recipe.builtIn) {
    res.status(400).json({ error: 'Built-in recipes cannot be deleted. Duplicate to customize.' });
    return;
  }
  store.deleteRecipe(recipe.id);
  res.json({ ok: true });
});

// --- Projects & Planned Threads ---

app.get('/api/v1/projects', (req, res) => {
  const includeDeleted = req.query.deleted === 'true';
  res.json({ projects: store.listProjects(includeDeleted) });
});

app.post('/api/v1/projects', (req, res) => {
  const body = req.body ?? {};
  const name = String(body.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: 'Project name is required.' });
    return;
  }
  const now = new Date().toISOString();
  const project: ProjectRecord = {
    id: `proj-${crypto.randomUUID().slice(0, 8)}`,
    name,
    productId: body.productId || null,
    goal: String(body.goal ?? '').trim(),
    definitionOfDone: String(body.definitionOfDone ?? '').trim(),
    deadline: String(body.deadline ?? '').trim(),
    brief: String(body.brief ?? '').trim(),
    defaultRecipeId: String(body.defaultRecipeId ?? 'debate'),
    defaultSeatIds: Array.isArray(body.defaultSeatIds)
      ? body.defaultSeatIds
      : ['seat-architect', 'seat-challenger'],
    notes: [],
    plannedThreads: [],
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  store.saveProject(project);
  res.status(201).json({ project });
});

app.patch('/api/v1/projects/:id', (req, res) => {
  const project = store.getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.name === 'string') project.name = body.name.trim() || project.name;
  if (typeof body.goal === 'string') project.goal = body.goal;
  if (typeof body.definitionOfDone === 'string') project.definitionOfDone = body.definitionOfDone;
  if (typeof body.deadline === 'string') project.deadline = body.deadline;
  if (typeof body.brief === 'string') project.brief = body.brief;
  if (body.productId !== undefined) project.productId = body.productId || null;
  if (Array.isArray(body.notes)) project.notes = body.notes;
  if (Array.isArray(body.plannedThreads)) project.plannedThreads = body.plannedThreads;
  if (body.trash === true) project.deletedAt = new Date().toISOString();
  if (body.restore === true) project.deletedAt = null;
  project.updatedAt = new Date().toISOString();
  store.saveProject(project);
  res.json({ project });
});

// --- Memory ---

const VALID_MEMORY_CATEGORIES = new Set<MemoryCategory>([
  'Project',
  'Tool',
  'Research',
  'Architecture',
  'Security',
]);

function normalizeMemoryCategory(value: unknown, tags?: string[]): MemoryCategory {
  if (typeof value === 'string' && VALID_MEMORY_CATEGORIES.has(value as MemoryCategory)) {
    return value as MemoryCategory;
  }
  const tagSet = new Set((tags ?? []).map((t) => t.toLowerCase()));
  if (tagSet.has('security') || tagSet.has('gateway')) return 'Security';
  if (tagSet.has('scout') || tagSet.has('research')) return 'Research';
  if (tagSet.has('blocks-engine') || tagSet.has('toolbelt')) return 'Tool';
  if (tagSet.has('architecture')) return 'Architecture';
  return 'Project';
}

app.get('/api/v1/memory', (_req, res) => {
  const lessons = store.listMemory().map((l) => ({
    ...l,
    category: normalizeMemoryCategory(l.category, l.tags),
  }));
  res.json({ lessons });
});

app.post('/api/v1/memory', (req, res) => {
  const body = req.body ?? {};
  const title = String(body.title ?? '').trim();
  const insight = String(body.insight ?? '').trim();
  if (!title || !insight) {
    res.status(400).json({ error: 'Title and insight are required.' });
    return;
  }
  const now = new Date().toISOString();
  const tags = Array.isArray(body.tags) ? body.tags : [];
  const lesson: MemoryLesson = {
    id: `mem-${crypto.randomUUID().slice(0, 8)}`,
    sourceRunId: body.sourceRunId ?? null,
    sourceRunTitle: body.sourceRunTitle ?? null,
    category: normalizeMemoryCategory(body.category, tags),
    title,
    insight,
    tags,
    status: body.status === 'draft' ? 'draft' : 'kept',
    createdAt: now,
    updatedAt: now,
  };
  store.saveMemory(lesson);
  res.status(201).json({ lesson });
});

app.patch('/api/v1/memory/:id', (req, res) => {
  const lesson = store.getMemory(req.params.id);
  if (!lesson) {
    res.status(404).json({ error: 'Lesson not found' });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.title === 'string') lesson.title = body.title;
  if (typeof body.insight === 'string') lesson.insight = body.insight;
  if (Array.isArray(body.tags)) lesson.tags = body.tags;
  if (body.category !== undefined) {
    lesson.category = normalizeMemoryCategory(body.category, lesson.tags);
  } else if (!lesson.category) {
    lesson.category = normalizeMemoryCategory(undefined, lesson.tags);
  }
  if (body.status === 'draft' || body.status === 'kept' || body.status === 'dismissed') {
    lesson.status = body.status;
  }
  lesson.updatedAt = new Date().toISOString();
  store.saveMemory(lesson);
  res.json({ lesson });
});

app.delete('/api/v1/memory/:id', (req, res) => {
  store.deleteMemory(req.params.id);
  res.json({ ok: true });
});

// --- Seats & Models + Exams ---

app.get('/api/v1/seats', (_req, res) => {
  res.json({ seats: store.listSeats() });
});

app.post('/api/v1/seats', (req, res) => {
  const body = req.body ?? {};
  const name = String(body.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: 'Seat name is required.' });
    return;
  }
  const now = new Date().toISOString();
  const seat: AISeat = {
    id: `seat-${crypto.randomUUID().slice(0, 8)}`,
    name,
    shortLabel: String(body.shortLabel ?? name.slice(0, 3)).toUpperCase().slice(0, 4),
    color: String(body.color ?? '#0EA5E9'),
    roleStyle: String(body.roleStyle ?? 'Custom Specialist Seat'),
    systemPrompt: String(body.systemPrompt ?? 'Provide clear, structured, honest engineering analysis.'),
    model: body.model === 'gemini-3.1-flash-lite' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen',
    thinkingLevel: ['minimal', 'low', 'medium', 'high'].includes(body.thinkingLevel)
      ? body.thinkingLevel
      : 'medium',
    mode: body.mode === 'manual' ? 'manual' : 'live',
    laneId: body.mode === 'manual' ? 'lane-macbook' : body.model === 'gemini-3.1-flash-lite' ? 'lane-cloud-fast' : 'lane-cloud-primary',
    enabled: true,
    fallbackSeatId: body.fallbackSeatId ?? 'seat-fast-scout',
    promoted: false,
    lastExamScore: null,
    lastExamAt: null,
    updatedAt: now,
  };
  store.saveSeat(seat);
  res.status(201).json({ seat });
});

app.patch('/api/v1/seats/:id', (req, res) => {
  const seat = store.getSeat(req.params.id);
  if (!seat) {
    res.status(404).json({ error: 'Seat not found' });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.name === 'string' && body.name.trim()) seat.name = body.name.trim();
  if (typeof body.roleStyle === 'string') seat.roleStyle = body.roleStyle;
  if (typeof body.systemPrompt === 'string') seat.systemPrompt = body.systemPrompt;
  if (body.model === 'gemini-4-hydrogen' || body.model === 'gemini-3.1-flash-lite') {
    seat.model = body.model;
  }
  if (['minimal', 'low', 'medium', 'high'].includes(body.thinkingLevel)) {
    seat.thinkingLevel = body.thinkingLevel;
  }
  if (body.mode === 'live' || body.mode === 'manual') {
    seat.mode = body.mode;
    seat.laneId =
      seat.mode === 'manual'
        ? 'lane-macbook'
        : seat.model === 'gemini-3.1-flash-lite'
          ? 'lane-cloud-fast'
          : 'lane-cloud-primary';
  }
  if (typeof body.enabled === 'boolean') seat.enabled = body.enabled;
  if (body.fallbackSeatId !== undefined) seat.fallbackSeatId = body.fallbackSeatId || null;
  seat.updatedAt = new Date().toISOString();
  store.saveSeat(seat);
  res.json({ seat });
});

app.get('/api/v1/exams', (_req, res) => {
  res.json({
    suites: store.listExamSuites(),
    runs: store.listExamRuns(),
  });
});

app.post('/api/v1/exams/run', async (req, res) => {
  const { suiteId, seatId } = req.body ?? {};
  const suite = store.getExamSuite(String(suiteId ?? ''));
  const seat = store.getSeat(String(seatId ?? ''));
  if (!suite || !seat) {
    res.status(404).json({ error: 'Exam suite or seat not found.' });
    return;
  }
  if (seat.mode === 'manual') {
    res.status(400).json({ error: 'Manual seats cannot be auto-tested in the trial lane.' });
    return;
  }
  const examRun = await executeExamSuite(suite, seat);
  res.json({ examRun });
});

app.post('/api/v1/exams/runs/:id/promote', (req, res) => {
  const examRun = store.getExamRun(req.params.id);
  if (!examRun) {
    res.status(404).json({ error: 'Exam run not found' });
    return;
  }
  const seat = store.getSeat(examRun.seatId);
  if (!seat) {
    res.status(404).json({ error: 'Seat not found' });
    return;
  }
  const undo = Boolean(req.body?.undo);
  if (undo) {
    examRun.promoted = false;
    seat.promoted = false;
    if (seat.previousModel) seat.model = seat.previousModel;
    if (seat.previousThinkingLevel) seat.thinkingLevel = seat.previousThinkingLevel;
  } else {
    if (!examRun.passed) {
      res.status(400).json({ error: 'Promotion gate blocked: exam run did not meet pass threshold.' });
      return;
    }
    seat.previousModel = seat.model;
    seat.previousThinkingLevel = seat.thinkingLevel;
    seat.model = examRun.model;
    seat.thinkingLevel = examRun.thinkingLevel;
    seat.promoted = true;
    examRun.promoted = true;
  }
  seat.updatedAt = new Date().toISOString();
  store.saveSeat(seat);
  store.saveExamRun(examRun);
  res.json({ examRun, seat });
});

// --- Products & Published APIs ---

app.get('/api/v1/products', (_req, res) => {
  res.json({
    products: store.listProducts(),
    publishedApis: store.listPublishedApis(),
    apiLogs: store.listApiLogs(),
  });
});

app.post('/api/v1/products', (req, res) => {
  const body = req.body ?? {};
  const name = String(body.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: 'Product name is required.' });
    return;
  }
  const now = new Date().toISOString();
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || `prod-${crypto.randomUUID().slice(0, 6)}`;

  const product: ProductRecord = {
    id,
    name,
    color: String(body.color ?? '#0EA5E9'),
    what: String(body.what ?? '').trim() || 'Custom product workspace',
    locked: Boolean(body.locked),
    hideAnswers: Boolean(body.hideAnswers || body.locked),
    paused: false,
    custom: true,
    rules: Array.isArray(body.rules) ? body.rules : [],
    useCases: [],
    createdAt: now,
    updatedAt: now,
  };
  store.saveProduct(product);
  res.status(201).json({ product });
});

app.patch('/api/v1/products/:id', (req, res) => {
  const product = store.getProduct(req.params.id);
  if (!product) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.paused === 'boolean') product.paused = body.paused;
  if (typeof body.what === 'string') product.what = body.what;
  if (Array.isArray(body.rules)) product.rules = body.rules;
  if (Array.isArray(body.useCases)) product.useCases = body.useCases;
  product.updatedAt = new Date().toISOString();
  store.saveProduct(product);
  res.json({ product });
});

app.post('/api/v1/published-apis', (req, res) => {
  const body = req.body ?? {};
  const slug = String(body.slug ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/(^-|-$)/g, '');
  if (!slug) {
    res.status(400).json({ error: 'Valid URL slug is required.' });
    return;
  }
  if (store.getPublishedApiBySlug(slug)) {
    res.status(409).json({ error: `Slug "${slug}" is already published.` });
    return;
  }
  const now = new Date().toISOString();
  const rawKey = `nx_live_${crypto.randomBytes(24).toString('hex')}`;
  const keyPrefix = `${rawKey.slice(0, 14)}…`;
  const record: PublishedApi = {
    id: `api-${crypto.randomUUID().slice(0, 8)}`,
    productId: String(body.productId ?? 'ashbound'),
    useCaseId: body.useCaseId ?? null,
    slug,
    name: String(body.name ?? slug).trim(),
    recipeId: String(body.recipeId ?? 'single'),
    seatIds: Array.isArray(body.seatIds) && body.seatIds.length ? body.seatIds : ['seat-architect'],
    keyPrefix,
    hasKey: true,
    paused: false,
    rateLimitPerMin: Math.max(1, Number(body.rateLimitPerMin ?? 30)),
    maxConcurrent: Math.max(1, Number(body.maxConcurrent ?? 3)),
    activeRequests: 0,
    totalCalls: 0,
    contractTests: Array.isArray(body.contractTests) ? body.contractTests : [],
    createdAt: now,
    updatedAt: now,
  };
  store.savePublishedApi(record, hashKey(rawKey));
  res.status(201).json({ publishedApi: record, apiKeyOnce: rawKey });
});

app.post('/api/v1/published-apis/:id/rotate-key', (req, res) => {
  const found = store.getPublishedApi(req.params.id);
  if (!found) {
    res.status(404).json({ error: 'Published API not found' });
    return;
  }
  const rawKey = `nx_live_${crypto.randomBytes(24).toString('hex')}`;
  found.api.keyPrefix = `${rawKey.slice(0, 14)}…`;
  found.api.hasKey = true;
  found.api.updatedAt = new Date().toISOString();
  store.savePublishedApi(found.api, hashKey(rawKey));
  res.json({ publishedApi: found.api, apiKeyOnce: rawKey });
});

app.patch('/api/v1/published-apis/:id', (req, res) => {
  const found = store.getPublishedApi(req.params.id);
  if (!found) {
    res.status(404).json({ error: 'Published API not found' });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.paused === 'boolean') found.api.paused = body.paused;
  if (typeof body.rateLimitPerMin === 'number') {
    found.api.rateLimitPerMin = Math.max(1, Math.round(body.rateLimitPerMin));
  }
  if (typeof body.maxConcurrent === 'number') {
    found.api.maxConcurrent = Math.max(1, Math.round(body.maxConcurrent));
  }
  if (Array.isArray(body.contractTests)) found.api.contractTests = body.contractTests;
  found.api.updatedAt = new Date().toISOString();
  store.savePublishedApi(found.api);
  res.json({ publishedApi: found.api });
});

app.post('/api/v1/published-apis/:id/contract-tests/run', async (req, res) => {
  const found = store.getPublishedApi(req.params.id);
  if (!found) {
    res.status(404).json({ error: 'Published API not found' });
    return;
  }
  try {
    const dryRun = Boolean(req.body?.dryRun);
    const updated = await runContractTestsForApi(found.api, dryRun);
    res.json({ publishedApi: updated });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/v1/published-apis/:id/openapi.json', (req, res) => {
  const found = store.getPublishedApi(req.params.id);
  if (!found) {
    res.status(404).json({ error: 'Published API not found' });
    return;
  }
  const a = found.api;
  res.json({
    openapi: '3.1.0',
    info: { title: a.name, version: '1.0.0' },
    paths: {
      [`/v1/run/${a.slug}`]: {
        post: {
          summary: `Run ${a.name}`,
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    prompt: { type: 'string' },
                    dryRun: { type: 'boolean' },
                  },
                  required: ['prompt'],
                },
              },
            },
          },
        },
      },
      '/v1/messages': {
        post: {
          summary: `Anthropic-compatible messages endpoint (model: "${a.slug}")`,
          security: [{ apiKeyAuth: [] }],
        },
      },
    },
  });
});

// --- Real Public Gateway Endpoints (/v1/*) ---

app.get('/v1/models', (_req, res) => {
  const apis = store.listPublishedApis().filter((a) => !a.paused);
  res.json({
    data: apis.map((a) => ({
      id: a.slug,
      display_name: a.name,
      type: 'model',
      created_at: a.createdAt,
    })),
  });
});

app.post('/v1/run/:slug', async (req, res) => {
  const slug = req.params.slug;
  const auth = verifyGatewayAccess(req, slug);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const prompt = String(req.body?.prompt ?? '').trim();
  if (!prompt) {
    res.status(400).json({ error: 'Request body must include a non-empty "prompt".' });
    return;
  }
  const dryRun = Boolean(req.body?.dryRun) || req.header('x-nexushub-dry-run') === 'true';
  activeSlugCounts.set(slug, (activeSlugCounts.get(slug) ?? 0) + 1);
  const logId = `req-${crypto.randomUUID().slice(0, 8)}`;

  try {
    const out = await runDirectGatewayPrompt({
      recipeId: auth.record.recipeId,
      seatIds: auth.record.seatIds,
      prompt,
      dryRun,
    });
    auth.record.totalCalls += 1;
    auth.record.updatedAt = new Date().toISOString();
    store.savePublishedApi(auth.record);

    const log: ApiRequestLog = {
      id: logId,
      apiId: auth.record.id,
      slug,
      endpoint: `/v1/run/${slug}`,
      dryRun,
      status: 'completed',
      promptPreview: prompt.slice(0, 140),
      responsePreview: out.text.slice(0, 220),
      durationMs: out.durationMs,
      createdAt: new Date().toISOString(),
    };
    store.saveApiLog(log);

    res.json({
      id: logId,
      slug,
      dryRun: out.dryRun,
      model: out.model,
      durationMs: out.durationMs,
      output: out.text,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    store.saveApiLog({
      id: logId,
      apiId: auth.record.id,
      slug,
      endpoint: `/v1/run/${slug}`,
      dryRun,
      status: 'failed',
      promptPreview: prompt.slice(0, 140),
      responsePreview: message,
      durationMs: null,
      createdAt: new Date().toISOString(),
    });
    res.status(502).json({ error: message });
  } finally {
    activeSlugCounts.set(slug, Math.max(0, (activeSlugCounts.get(slug) ?? 1) - 1));
  }
});

app.post('/v1/messages', async (req, res) => {
  const slug = String(req.body?.model ?? '').trim();
  if (!slug) {
    res.status(400).json({ error: 'Missing "model" field (must match a published API slug).' });
    return;
  }
  const auth = verifyGatewayAccess(req, slug);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const prompt = messages
    .map((m: { role?: string; content?: string }) => `${m.role ?? 'user'}: ${String(m.content ?? '')}`)
    .join('\n')
    .trim();
  if (!prompt) {
    res.status(400).json({ error: 'Messages array must contain text content.' });
    return;
  }

  const dryRun = req.header('x-nexushub-dry-run') === 'true' || Boolean(req.body?.dryRun);
  activeSlugCounts.set(slug, (activeSlugCounts.get(slug) ?? 0) + 1);
  const msgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

  try {
    const out = await runDirectGatewayPrompt({
      recipeId: auth.record.recipeId,
      seatIds: auth.record.seatIds,
      prompt,
      dryRun,
    });
    auth.record.totalCalls += 1;
    auth.record.updatedAt = new Date().toISOString();
    store.savePublishedApi(auth.record);

    store.saveApiLog({
      id: msgId,
      apiId: auth.record.id,
      slug,
      endpoint: '/v1/messages',
      dryRun,
      status: 'completed',
      promptPreview: prompt.slice(0, 140),
      responsePreview: out.text.slice(0, 220),
      durationMs: out.durationMs,
      createdAt: new Date().toISOString(),
    });

    res.json({
      id: msgId,
      type: 'message',
      role: 'assistant',
      model: slug,
      content: [{ type: 'text', text: out.text }],
      stop_reason: 'end_turn',
      nexushub: {
        underlyingModel: out.model,
        dryRun: out.dryRun,
        durationMs: out.durationMs,
      },
    });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  } finally {
    activeSlugCounts.set(slug, Math.max(0, (activeSlugCounts.get(slug) ?? 1) - 1));
  }
});

// --- Toolbelt (Scouts, Inbox, Creator Lab) ---

app.get('/api/v1/toolbelt', (_req, res) => {
  res.json({
    scouts: store.listScouts(),
    inbox: store.listInbox(),
    templates: store.listCreatorTemplates(),
  });
});

app.post('/api/v1/toolbelt/scouts', (req, res) => {
  const body = req.body ?? {};
  const name = String(body.name ?? '').trim();
  const topic = String(body.topic ?? '').trim();
  if (!name || !topic) {
    res.status(400).json({ error: 'Scout name and topic are required.' });
    return;
  }
  const scout: ToolbeltScout = {
    id: `scout-${crypto.randomUUID().slice(0, 8)}`,
    name,
    topic,
    cadence: ['manual', 'daily', 'weekly'].includes(body.cadence) ? body.cadence : 'manual',
    trustedSources: Array.isArray(body.trustedSources) ? body.trustedSources : [],
    guardrail: String(body.guardrail ?? 'Focus on concrete technical evidence only.'),
    seatId: String(body.seatId ?? 'seat-architect'),
    lastRunAt: null,
    createdAt: new Date().toISOString(),
  };
  store.saveScout(scout);
  res.status(201).json({ scout });
});

app.post('/api/v1/toolbelt/scouts/:id/run', async (req, res) => {
  const scout = store.getScout(req.params.id);
  if (!scout) {
    res.status(404).json({ error: 'Scout not found' });
    return;
  }
  try {
    const inboxItem = await executeScout(scout);
    res.json({ inboxItem, scout: store.getScout(scout.id) });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete('/api/v1/toolbelt/scouts/:id', (req, res) => {
  store.deleteScout(req.params.id);
  res.json({ ok: true });
});

app.patch('/api/v1/toolbelt/inbox/:id', (req, res) => {
  const item = store.getInboxItem(req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Inbox item not found' });
    return;
  }
  const status = req.body?.status;
  if (status === 'unread' || status === 'promoted' || status === 'dismissed') {
    item.status = status;
    store.saveInboxItem(item);
  }
  res.json({ item });
});

app.post('/api/v1/toolbelt/templates', (req, res) => {
  const body = req.body ?? {};
  const name = String(body.name ?? '').trim();
  const content = String(body.content ?? '').trim();
  if (!name || !content) {
    res.status(400).json({ error: 'Template name and content are required.' });
    return;
  }
  const tpl: CreatorTemplate = {
    id: typeof body.id === 'string' && body.id ? body.id : `tpl-${crypto.randomUUID().slice(0, 8)}`,
    name,
    category: ['system-prompt', 'rubric', 'checklist', 'persona'].includes(body.category)
      ? body.category
      : 'system-prompt',
    description: String(body.description ?? '').trim(),
    content,
    updatedAt: new Date().toISOString(),
  };
  store.saveCreatorTemplate(tpl);
  res.status(201).json({ template: tpl });
});

app.delete('/api/v1/toolbelt/templates/:id', (req, res) => {
  store.deleteCreatorTemplate(req.params.id);
  res.json({ ok: true });
});

// --- Machines & Queue Monitor ---

function mapRunToTaskStatus(status: string): OrchestrationTaskStatus {
  if (status === 'completed') return 'Completed';
  if (status === 'failed' || status === 'stopped') return 'Failed';
  if (status === 'running' || status === 'needs_you') return 'Processing';
  return 'Queued';
}

function computeThroughput24h(allRuns: ReturnType<typeof store.listRuns>): ThroughputSummary {
  const now = new Date();
  const currentHourEnd = new Date(now);
  currentHourEnd.setMinutes(0, 0, 0);
  const startMs = currentHourEnd.getTime() - 23 * 3_600_000;

  const buckets: ThroughputBucket[] = [];
  for (let i = 0; i < 24; i++) {
    const bDate = new Date(startMs + i * 3_600_000);
    const label = `${String(bDate.getHours()).padStart(2, '0')}:00`;
    buckets.push({
      bucketStart: bDate.toISOString(),
      label,
      completed: 0,
      failed: 0,
    });
  }

  let totalCompleted = 0;
  let totalFailed = 0;

  for (const run of allRuns) {
    const isCompleted = run.status === 'completed';
    const isFailed = run.status === 'failed' || run.status === 'stopped';
    if (!isCompleted && !isFailed) continue;

    const ts = Date.parse(run.completedAt ?? run.updatedAt);
    if (!Number.isFinite(ts)) continue;
    const hourOffset = Math.floor((ts - startMs) / 3_600_000);
    if (hourOffset < 0 || hourOffset >= 24) continue;

    if (isCompleted) {
      buckets[hourOffset].completed += 1;
      totalCompleted += 1;
    } else {
      buckets[hourOffset].failed += 1;
      totalFailed += 1;
    }
  }

  const totalTerminal = totalCompleted + totalFailed;
  const successRatePct =
    totalTerminal > 0 ? Math.round((totalCompleted / totalTerminal) * 100) : null;

  return {
    buckets,
    totalCompleted,
    totalFailed,
    successRatePct,
  };
}

app.get('/api/v1/machines', (_req, res) => {
  const mem = process.memoryUsage();
  const queue = getLiveQueue();
  const seats = store.listSeats();
  const allRuns = store.listRuns({ includeArchived: true });
  const runs = allRuns.slice(0, 30);
  const throughput24h = computeThroughput24h(allRuns);

  const orchestrationTasks: OrchestrationTask[] = runs.map((run) => {
    const queueEntry = queue.find((q) => q.runId === run.id) ?? null;
    const totalSteps = Math.max(1, run.steps.length);
    const completedSteps = run.steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
    const runningStep = run.steps.find((s) => s.status === 'running' || s.status === 'waiting_human');
    const currentStep = runningStep ?? run.steps[Math.min(run.currentStepIndex, totalSteps - 1)];

    let progressPct = 0;
    if (run.status === 'completed') {
      progressPct = 100;
    } else if (totalSteps > 0) {
      const inProgressCredit = runningStep ? 0.5 : 0;
      progressPct = Math.min(99, Math.round(((completedSteps + inProgressCredit) / totalSteps) * 100));
    }

    const firstSeat = seats.find((s) => s.id === run.seatIds[0]);
    const seatNames = run.seatIds
      .map((sid) => seats.find((s) => s.id === sid)?.name ?? sid)
      .join(', ');

    const priorityLevel = normalizeTaskPriority(run.priority ?? queueEntry?.priorityLevel);
    const basePriorityScore = priorityLevelToScore(priorityLevel);

    return {
      id: `task-${run.id}`,
      runId: run.id,
      queueId: queueEntry?.id ?? null,
      title: run.title,
      recipeName: run.recipeName,
      laneId: queueEntry?.laneId ?? firstSeat?.laneId ?? 'lane-cloud-primary',
      seatSummary: seatNames || 'Unassigned',
      currentStepTitle: currentStep ? currentStep.title : run.status === 'completed' ? 'Finalized' : 'Pending',
      completedSteps,
      totalSteps,
      progressPct,
      status: mapRunToTaskStatus(run.status),
      rawRunStatus: run.status,
      priority: Math.max(basePriorityScore, queueEntry?.priority ?? basePriorityScore),
      priorityLevel,
      updatedAt: run.updatedAt,
    };
  });

  // Sort active/pending tasks above terminal tasks, ordered by Priority (High -> Medium -> Low)
  const isActiveTask = (status: OrchestrationTaskStatus) =>
    status === 'Processing' || status === 'Queued';
  const priorityRank: Record<TaskPriority, number> = {
    High: 0,
    Medium: 1,
    Low: 2,
  };
  const statusRank: Record<OrchestrationTaskStatus, number> = {
    Processing: 0,
    Queued: 1,
    Failed: 2,
    Completed: 3,
  };
  orchestrationTasks.sort((a, b) => {
    const activeDiff = (isActiveTask(a.status) ? 0 : 1) - (isActiveTask(b.status) ? 0 : 1);
    if (activeDiff !== 0) return activeDiff;
    const prioDiff = priorityRank[a.priorityLevel] - priorityRank[b.priorityLevel];
    if (prioDiff !== 0) return prioDiff;
    if (b.priority !== a.priority) return b.priority - a.priority;
    const statusDiff = statusRank[a.status] - statusRank[b.status];
    if (statusDiff !== 0) return statusDiff;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  res.json({
    lanes: store.listMachineLanes(),
    queue,
    orchestrationTasks,
    throughput24h,
    serverMetrics: {
      rssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      uptimeSec: Math.round(process.uptime()),
      nodeVersion: process.version,
    },
  });
});

app.patch('/api/v1/machines/:id', (req, res) => {
  const lanes = store.listMachineLanes();
  const lane = lanes.find((l) => l.id === req.params.id);
  if (!lane) {
    res.status(404).json({ error: 'Machine lane not found' });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.maxConcurrent === 'number') lane.maxConcurrent = Math.max(1, Math.min(12, Math.round(body.maxConcurrent)));
  if (typeof body.quietHours === 'string') lane.quietHours = body.quietHours;
  if (body.status === 'online' || body.status === 'quiet' || body.status === 'unconnected') {
    lane.status = body.status;
  }
  store.saveMachineLane(lane);
  res.json({ lane });
});

app.post('/api/v1/queue/:id/prioritize', (req, res) => {
  const item = prioritizeQueueItem(req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Queue item not found' });
    return;
  }
  res.json({ item, queue: getLiveQueue() });
});

// --- Settings & Workbench Helper (⌘/) ---

app.get('/api/v1/settings', (_req, res) => {
  res.json({ settings: store.getSettings() });
});

app.put('/api/v1/settings', (req, res) => {
  const current = store.getSettings();
  const next: WorkspaceSettings = {
    ...current,
    ...(req.body ?? {}),
  };
  store.saveSettings(next);
  res.json({ settings: next });
});

app.post('/api/v1/helper/ask', async (req, res) => {
  const question = String(req.body?.question ?? '').trim();
  const currentView = String(req.body?.currentView ?? 'home');
  if (!question) {
    res.status(400).json({ error: 'Question is required.' });
    return;
  }
  try {
    const result = await askWorkbenchHelper({ question, currentView });
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// JSON Error Handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  res.status(500).json({ error: message });
});

// --- Vite Dev Middleware or Static Production Build ---

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`NexusHub Studio server running on http://0.0.0.0:${port}`);
  });
}

void startServer();
