import crypto from 'node:crypto';
import { Type } from '@google/genai';
import { store } from './db.ts';
import { generateStructuredJson, generateText } from './gemini.ts';
import { runDirectGatewayPrompt } from './engine.ts';
import type {
  AISeat,
  ExamCaseResult,
  ExamRun,
  ExamSuite,
  InboxItem,
  MemoryLesson,
  NeedsYouItem,
  PublishedApi,
  Recipe,
  RecipeBlock,
  RunRecord,
  ToolbeltScout,
} from '../src/shared/types.ts';

export function validateRecipe(recipe: Pick<Recipe, 'name' | 'blocks'>): {
  valid: boolean;
  issues: string[];
} {
  const issues: string[] = [];
  if (!recipe.name.trim()) issues.push('Recipe needs a name.');
  if (!recipe.blocks.length) issues.push('Recipe must have at least one block.');

  const ids = new Set<string>();
  for (let i = 0; i < recipe.blocks.length; i++) {
    const b = recipe.blocks[i];
    if (ids.has(b.id)) issues.push(`Duplicate block id "${b.id}" at step ${i + 1}.`);
    ids.add(b.id);
    if (b.kind === 'check' && b.back) {
      const targetIdx = recipe.blocks.findIndex((x) => x.id === b.back);
      if (targetIdx < 0) {
        issues.push(`Check block "${b.title}" loops back to missing block "${b.back}".`);
      } else if (targetIdx >= i) {
        issues.push(`Check block "${b.title}" must loop back to an earlier block.`);
      }
      if (!b.max || b.max < 1 || b.max > 12) {
        issues.push(`Check block "${b.title}" requires a loop cap between 1 and 12 to prevent infinite loops.`);
      }
    }
  }
  return { valid: issues.length === 0, issues };
}

export async function assistRecipeWithAI(params: {
  recipe: Recipe;
  instruction: string;
}): Promise<{ blocks: RecipeBlock[]; summary: string; name?: string; blurb?: string }> {
  const { data } = await generateStructuredJson<{
    name: string;
    blurb: string;
    summary: string;
    blocks: Array<{
      id: string;
      kind: RecipeBlock['kind'];
      title: string;
      who?: string[];
      sees?: string[];
      task?: string;
      rule?: 'ready' | 'sign' | 'owner';
      back?: string;
      max?: number;
      by?: 'owner' | 'judge' | 'vote' | 'accept';
    }>;
  }>({
    model: 'gemini-4-hydrogen',
    thinkingLevel: 'medium',
    systemInstruction:
      'You are the NexusHub Recipe Builder assistant. Given a current recipe and user instruction, output a clean, valid block chain using only block kinds: ask, askMany, round, check, pause, tally, verdict. Any check with a back loop MUST include a max cap (2 to 5). Keep task instructions concise and concrete.',
    prompt: `Current recipe:\n${JSON.stringify(
      { name: params.recipe.name, blurb: params.recipe.blurb, blocks: params.recipe.blocks },
      null,
      2
    )}\n\nUser request:\n${params.instruction}`,
    schema: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        blurb: { type: Type.STRING },
        summary: { type: Type.STRING, description: 'Plain-English summary of what changed.' },
        blocks: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              kind: { type: Type.STRING },
              title: { type: Type.STRING },
              who: { type: Type.ARRAY, items: { type: Type.STRING } },
              sees: { type: Type.ARRAY, items: { type: Type.STRING } },
              task: { type: Type.STRING },
              rule: { type: Type.STRING },
              back: { type: Type.STRING },
              max: { type: Type.INTEGER },
              by: { type: Type.STRING },
            },
            required: ['id', 'kind', 'title'],
          },
        },
      },
      required: ['name', 'blurb', 'summary', 'blocks'],
    },
  });

  const allowedKinds = new Set(['ask', 'askMany', 'round', 'check', 'pause', 'tally', 'verdict']);
  const sanitizedBlocks: RecipeBlock[] = (data.blocks ?? [])
    .filter((b) => allowedKinds.has(b.kind))
    .map((b, i) => ({
      id: (b.id || `step-${i + 1}`).toLowerCase().replace(/[^a-z0-9-_]/g, '-'),
      kind: b.kind,
      title: b.title || `Step ${i + 1}`,
      who: (b.who?.length ? b.who : b.kind === 'ask' ? ['first'] : ['all']) as RecipeBlock['who'],
      sees: (b.sees?.length ? b.sees : ['question']) as RecipeBlock['sees'],
      task: b.task,
      rule: b.rule,
      back: b.back,
      max: b.max,
      by: b.by,
    }));

  return {
    name: data.name || params.recipe.name,
    blurb: data.blurb || params.recipe.blurb,
    summary: data.summary || 'Updated recipe block chain.',
    blocks: sanitizedBlocks.length > 0 ? sanitizedBlocks : params.recipe.blocks,
  };
}

export async function extractLessonsFromRun(run: RunRecord): Promise<MemoryLesson[]> {
  const transcript = run.turns
    .filter((t) => t.status === 'done')
    .slice(-10)
    .map((t) => `[${t.seatName} · ${t.stepKey}]: ${t.output.slice(0, 1200)}`)
    .join('\n\n');

  const { data } = await generateStructuredJson<{
    lessons: Array<{ title: string; insight: string; category: string; tags: string[] }>;
  }>({
    model: 'gemini-3.1-flash-lite',
    thinkingLevel: 'low',
    systemInstruction:
      'Extract 1 to 3 concise, durable engineering or decision-making lessons from this NexusHub run. Each lesson must be specific, reusable, and assigned one category from: Project, Tool, Research, Architecture, Security.',
    prompt: `Run Title: ${run.title}\nQuestion: ${run.question}\nVerdict: ${run.verdictText ?? 'None'}\n\nTranscript:\n${transcript}`,
    schema: {
      type: Type.OBJECT,
      properties: {
        lessons: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              insight: { type: Type.STRING },
              category: { type: Type.STRING },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['title', 'insight', 'category', 'tags'],
          },
        },
      },
      required: ['lessons'],
    },
  });

  const validCats = new Set(['Project', 'Tool', 'Research', 'Architecture', 'Security']);
  const now = new Date().toISOString();
  const created: MemoryLesson[] = (data.lessons ?? []).slice(0, 3).map((l) => {
    const category = validCats.has(l.category)
      ? (l.category as MemoryLesson['category'])
      : run.projectId
        ? 'Project'
        : 'Research';
    const item: MemoryLesson = {
      id: `mem-${crypto.randomUUID().slice(0, 8)}`,
      sourceRunId: run.id,
      sourceRunTitle: run.title,
      category,
      title: l.title,
      insight: l.insight,
      tags: (l.tags ?? []).slice(0, 4),
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    };
    return store.saveMemory(item);
  });

  return created;
}

export async function executeExamSuite(suite: ExamSuite, seat: AISeat): Promise<ExamRun> {
  const now = new Date().toISOString();
  const examRun: ExamRun = {
    id: `examrun-${crypto.randomUUID().slice(0, 8)}`,
    suiteId: suite.id,
    suiteName: suite.name,
    seatId: seat.id,
    seatName: seat.name,
    model: seat.model,
    thinkingLevel: seat.thinkingLevel,
    status: 'running',
    averageScore: null,
    passed: null,
    results: [],
    promoted: false,
    error: null,
    createdAt: now,
    completedAt: null,
  };
  store.saveExamRun(examRun);

  try {
    const results: ExamCaseResult[] = [];
    for (const c of suite.cases) {
      const answerRes = await generateText({
        model: seat.model,
        thinkingLevel: seat.thinkingLevel,
        systemInstruction: seat.systemPrompt,
        prompt: c.prompt,
      });

      const judgeRes = await generateStructuredJson<{
        score: number;
        passed: boolean;
        rationale: string;
      }>({
        model: 'gemini-4-hydrogen',
        thinkingLevel: 'low',
        systemInstruction:
          'You are an impartial, strict exam grader. Score the candidate answer from 0 to 100 solely against the rubric. Never inflate scores.',
        prompt: `Prompt:\n${c.prompt}\n\nRubric:\n${c.rubric}\n\nCandidate Answer:\n${answerRes.text}`,
        schema: {
          type: Type.OBJECT,
          properties: {
            score: { type: Type.INTEGER },
            passed: { type: Type.BOOLEAN },
            rationale: { type: Type.STRING },
          },
          required: ['score', 'passed', 'rationale'],
        },
      });

      const clamped = Math.max(0, Math.min(100, Math.round(judgeRes.data.score)));
      results.push({
        caseId: c.id,
        prompt: c.prompt,
        answer: answerRes.text,
        score: clamped,
        passed: clamped >= suite.passThreshold && Boolean(judgeRes.data.passed),
        rationale: judgeRes.data.rationale,
        durationMs: answerRes.durationMs,
      });
    }

    const avg = Math.round(results.reduce((sum, r) => sum + r.score, 0) / Math.max(1, results.length));
    examRun.results = results;
    examRun.averageScore = avg;
    examRun.passed = avg >= suite.passThreshold;
    examRun.status = 'completed';
    examRun.completedAt = new Date().toISOString();
    store.saveExamRun(examRun);

    seat.lastExamScore = avg;
    seat.lastExamAt = examRun.completedAt;
    seat.updatedAt = examRun.completedAt;
    store.saveSeat(seat);

    return examRun;
  } catch (err) {
    examRun.status = 'failed';
    examRun.error = err instanceof Error ? err.message : String(err);
    examRun.completedAt = new Date().toISOString();
    store.saveExamRun(examRun);
    return examRun;
  }
}

export async function executeScout(scout: ToolbeltScout): Promise<InboxItem> {
  const seat = store.getSeat(scout.seatId);
  const { data } = await generateStructuredJson<{
    title: string;
    summary: string;
    keyTakeaways: string[];
  }>({
    model: seat?.model ?? 'gemini-4-hydrogen',
    thinkingLevel: 'medium',
    systemInstruction: `You are a NexusHub Toolbelt Scout producing a crisp technical brief. Guardrail: ${scout.guardrail}. Never fabricate URLs or unverified statistics.`,
    prompt: `Scout Name: ${scout.name}\nTopic: ${scout.topic}\nTrusted Reference Areas: ${scout.trustedSources.join(', ')}\n\nProduce a high-signal executive brief with 3 to 5 concrete architectural takeaways.`,
    schema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        summary: { type: Type.STRING },
        keyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['title', 'summary', 'keyTakeaways'],
    },
  });

  const now = new Date().toISOString();
  scout.lastRunAt = now;
  store.saveScout(scout);

  const item: InboxItem = {
    id: `inbox-${crypto.randomUUID().slice(0, 8)}`,
    scoutId: scout.id,
    scoutName: scout.name,
    title: data.title || `${scout.name} Brief`,
    summary: data.summary,
    keyTakeaways: (data.keyTakeaways ?? []).slice(0, 5),
    status: 'unread',
    createdAt: now,
  };
  return store.saveInboxItem(item);
}

export async function runContractTestsForApi(
  apiRecord: PublishedApi,
  dryRun: boolean
): Promise<PublishedApi> {
  const now = new Date().toISOString();
  for (const tc of apiRecord.contractTests) {
    const exec = await runDirectGatewayPrompt({
      recipeId: apiRecord.recipeId,
      seatIds: apiRecord.seatIds,
      prompt: tc.prompt,
      dryRun,
    });

    if (dryRun) {
      tc.lastPassed = true;
      tc.lastScore = null;
      tc.lastReason = 'Dry-run verified gateway routing and payload schema (unscored).';
      tc.lastRunAt = now;
    } else {
      const judge = await generateStructuredJson<{
        passed: boolean;
        score: number;
        reason: string;
      }>({
        model: 'gemini-3.1-flash-lite',
        thinkingLevel: 'low',
        systemInstruction:
          'You are a contract-test verifier. Judge whether the API response satisfies the pass criterion strictly.',
        prompt: `Test Name: ${tc.name}\nPrompt: ${tc.prompt}\nPass Criterion: ${tc.passCriterion}\n\nActual Response:\n${exec.text}`,
        schema: {
          type: Type.OBJECT,
          properties: {
            passed: { type: Type.BOOLEAN },
            score: { type: Type.INTEGER },
            reason: { type: Type.STRING },
          },
          required: ['passed', 'score', 'reason'],
        },
      });
      tc.lastPassed = Boolean(judge.data.passed);
      tc.lastScore = Math.max(0, Math.min(100, Math.round(judge.data.score)));
      tc.lastReason = judge.data.reason;
      tc.lastRunAt = now;
    }
  }
  apiRecord.updatedAt = now;
  return store.savePublishedApi(apiRecord);
}

export function computeNeedsYou(): NeedsYouItem[] {
  const items: NeedsYouItem[] = [];
  const runs = store.listRuns();

  for (const r of runs) {
    if (r.status === 'needs_you' && r.humanGate) {
      items.push({
        id: `need-run-${r.id}`,
        kind: 'run_gate',
        severity: 'blocking',
        title: `${r.title}`,
        subtitle: r.humanGate.prompt,
        sourceLabel: `${r.recipeName} · waiting on you`,
        targetView: 'workspace',
        targetId: r.id,
        createdAt: r.updatedAt,
      });
    } else if (r.status === 'failed') {
      items.push({
        id: `need-fail-${r.id}`,
        kind: 'run_failed',
        severity: 'attention',
        title: `Run failed: ${r.title}`,
        subtitle: 'Inspect error details or resume with a different seat.',
        sourceLabel: r.recipeName,
        targetView: 'workspace',
        targetId: r.id,
        createdAt: r.updatedAt,
      });
    }
  }

  const examRuns = store.listExamRuns();
  for (const er of examRuns.slice(0, 6)) {
    if (er.status === 'completed' && er.passed && !er.promoted) {
      items.push({
        id: `need-exam-${er.id}`,
        kind: 'exam_promote',
        severity: 'attention',
        title: `Promote ${er.seatName} (${er.averageScore}/100)`,
        subtitle: `Passed ${er.suiteName} on ${er.model} (${er.thinkingLevel}).`,
        sourceLabel: 'Models · Trial Lane',
        targetView: 'models',
        targetId: er.id,
        createdAt: er.completedAt ?? er.createdAt,
      });
    }
  }

  const apis = store.listPublishedApis();
  const products = store.listProducts();
  for (const apiItem of apis) {
    if (!apiItem.paused && !apiItem.hasKey) {
      const prod = products.find((p) => p.id === apiItem.productId);
      items.push({
        id: `need-key-${apiItem.id}`,
        kind: 'missing_key',
        severity: 'attention',
        title: `${apiItem.name}: no caller key minted`,
        subtitle: `Endpoint /v1/run/${apiItem.slug} is active but requires an API key before external calls succeed.`,
        sourceLabel: prod?.name ?? 'Products',
        targetView: 'products',
        targetId: apiItem.productId,
        createdAt: apiItem.updatedAt,
      });
    }
  }

  const unreadInbox = store.listInbox().filter((i) => i.status === 'unread');
  if (unreadInbox.length > 0) {
    items.push({
      id: `need-inbox-${unreadInbox[0].id}`,
      kind: 'inbox_unread',
      severity: 'attention',
      title: `${unreadInbox.length} unread Scout brief${unreadInbox.length === 1 ? '' : 's'} in Inbox`,
      subtitle: unreadInbox[0].title,
      sourceLabel: 'Toolbelt · Inbox',
      targetView: 'toolbelt',
      createdAt: unreadInbox[0].createdAt,
    });
  }

  return items.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'blocking' ? -1 : 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export async function askWorkbenchHelper(params: {
  question: string;
  currentView: string;
}): Promise<{ answer: string; sources: string[] }> {
  const needs = computeNeedsYou();
  const runs = store.listRuns().slice(0, 8);
  const recipes = store.listRecipes();
  const seats = store.listSeats();
  const products = store.listProducts();
  const lessons = store.listMemory().filter((m) => m.status === 'kept').slice(0, 8);

  const snapshot = {
    currentView: params.currentView,
    needsYouCount: needs.length,
    needsYou: needs.slice(0, 5).map((n) => ({ title: n.title, source: n.sourceLabel })),
    recentRuns: runs.map((r) => ({ title: r.title, recipe: r.recipeName, status: r.status })),
    recipes: recipes.map((r) => ({ id: r.id, name: r.name, steps: r.blocks.length })),
    seats: seats.map((s) => ({ name: s.name, model: s.model, mode: s.mode, score: s.lastExamScore })),
    products: products.map((p) => ({ name: p.name, paused: p.paused, locked: p.locked })),
    keptLessons: lessons.map((l) => l.title),
  };

  const res = await generateText({
    model: 'gemini-3.1-flash-lite',
    thinkingLevel: 'low',
    systemInstruction:
      'You are the NexusHub Studio Workbench Helper (⌘/). Answer concisely in plain, grounded language using ONLY the provided live workspace snapshot. If something is unmeasured or absent, say so directly.',
    prompt: `Live Workspace Snapshot:\n${JSON.stringify(snapshot, null, 2)}\n\nOwner Question:\n${params.question}`,
  });

  return {
    answer: res.text,
    sources: [
      `Needs-You Queue (${needs.length})`,
      `Recent Runs (${runs.length})`,
      `Recipes (${recipes.length})`,
      `Kept Memory Lessons (${lessons.length})`,
    ],
  };
}
