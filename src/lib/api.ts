import type {
  AISeat,
  ApiRequestLog,
  BulkOperationResult,
  ContextAttachment,
  CreatorTemplate,
  ExamRun,
  ExamSuite,
  InboxItem,
  MachineLane,
  MemoryLesson,
  NeedsYouItem,
  OrchestrationTask,
  ProductRecord,
  ProjectRecord,
  PublishedApi,
  QueueItem,
  Recipe,
  RecipeBlock,
  RunRecord,
  TaskPriority,
  ThroughputSummary,
  ToolbeltScout,
  WorkspaceSettings,
} from '../shared/types.ts';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text };
  }
  if (!res.ok) {
    const errMsg =
      typeof json === 'object' && json && 'error' in json
        ? String((json as { error: unknown }).error)
        : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return json as T;
}

export interface HomeData {
  needs: NeedsYouItem[];
  recentRuns: RunRecord[];
  stats: {
    needsBlocking: number;
    needsTotal: number;
    activeRuns: number;
    completedRuns: number;
    totalRuns: number;
    enabledSeats: number;
    liveProducts: number;
    recipesCount: number;
  };
  queue: QueueItem[];
  lanes: MachineLane[];
}

export const api = {
  health: () =>
    request<{ ok: boolean; version: string; geminiConfigured: boolean; serverTime: string }>(
      '/api/v1/health'
    ),

  home: () => request<HomeData>('/api/v1/home'),
  needs: () => request<{ items: NeedsYouItem[] }>('/api/v1/needs'),

  // Runs
  listRuns: (opts?: { archived?: boolean; deleted?: boolean }) => {
    const params = new URLSearchParams();
    if (opts?.archived) params.set('archived', 'true');
    if (opts?.deleted) params.set('deleted', 'true');
    const q = params.toString();
    return request<{ runs: RunRecord[] }>(`/api/v1/runs${q ? `?${q}` : ''}`);
  },
  getRun: (id: string) => request<{ run: RunRecord }>(`/api/v1/runs/${encodeURIComponent(id)}`),
  previewRun: (payload: {
    recipeId: string;
    question: string;
    fieldValues: Record<string, string>;
    contextItems: ContextAttachment[];
    seatIds: string[];
  }) =>
    request<{ previews: Array<{ seatId: string; seatName: string; prompt: string }> }>(
      '/api/v1/runs/preview',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  createRun: (payload: {
    title?: string;
    projectId?: string | null;
    planCardId?: string | null;
    recipeId: string;
    question: string;
    fieldValues?: Record<string, string>;
    contextItems?: ContextAttachment[];
    seatIds: string[];
    promptOverrides?: Record<string, string>;
    parentRunId?: string | null;
  }) => request<{ run: RunRecord }>('/api/v1/runs', { method: 'POST', body: JSON.stringify(payload) }),
  submitGate: (
    runId: string,
    payload: {
      text?: string;
      winnerSeatId?: string;
      note?: string;
      swapSeat?: { fromSeatId: string; toSeatId: string };
    }
  ) =>
    request<{ run: RunRecord }>(`/api/v1/runs/${encodeURIComponent(runId)}/gate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  pauseRun: (id: string) =>
    request<{ run: RunRecord }>(`/api/v1/runs/${encodeURIComponent(id)}/pause`, { method: 'POST' }),
  resumeRun: (id: string) =>
    request<{ run: RunRecord }>(`/api/v1/runs/${encodeURIComponent(id)}/resume`, { method: 'POST' }),
  stopRun: (id: string) =>
    request<{ run: RunRecord }>(`/api/v1/runs/${encodeURIComponent(id)}/stop`, { method: 'POST' }),
  forceCeasefire: (id: string) =>
    request<{ run: RunRecord }>(`/api/v1/runs/${encodeURIComponent(id)}/ceasefire`, { method: 'POST' }),
  bulkOperateRuns: (runIds: string[], action: 'pause' | 'resume' | 'cancel') =>
    request<BulkOperationResult>('/api/v1/runs/bulk', {
      method: 'POST',
      body: JSON.stringify({ runIds, action }),
    }),
  undoBulkRuns: (undoToken: string) =>
    request<{ restoredIds: string[]; action: 'pause' | 'resume' | 'cancel' }>(
      '/api/v1/runs/bulk-undo',
      { method: 'POST', body: JSON.stringify({ undoToken }) }
    ),
  patchRun: (
    id: string,
    patch: Partial<{
      title: string;
      kept: boolean;
      archived: boolean;
      rating: number;
      priority: TaskPriority;
      projectId: string | null;
      trash: boolean;
      restore: boolean;
      note: string;
    }>
  ) =>
    request<{ run: RunRecord }>(`/api/v1/runs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  extractLessons: (id: string) =>
    request<{ lessons: MemoryLesson[] }>(`/api/v1/runs/${encodeURIComponent(id)}/extract-lessons`, {
      method: 'POST',
    }),

  // Recipes
  listRecipes: () => request<{ recipes: Recipe[] }>('/api/v1/recipes'),
  saveRecipe: (payload: {
    id?: string;
    name: string;
    blurb: string;
    fields?: Recipe['fields'];
    blocks: RecipeBlock[];
    versionNote?: string;
  }) =>
    request<{ recipe: Recipe; validation: { valid: boolean; issues: string[] } }>('/api/v1/recipes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  rollbackRecipe: (id: string, version: number) =>
    request<{ recipe: Recipe }>(`/api/v1/recipes/${encodeURIComponent(id)}/rollback`, {
      method: 'POST',
      body: JSON.stringify({ version }),
    }),
  assistRecipe: (recipe: Recipe, instruction: string) =>
    request<{
      proposal: { name: string; blurb: string; summary: string; blocks: RecipeBlock[] };
      validation: { valid: boolean; issues: string[] };
    }>('/api/v1/recipes/assist', { method: 'POST', body: JSON.stringify({ recipe, instruction }) }),
  deleteRecipe: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/recipes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Projects
  listProjects: (deleted = false) =>
    request<{ projects: ProjectRecord[] }>(`/api/v1/projects${deleted ? '?deleted=true' : ''}`),
  createProject: (payload: Partial<ProjectRecord>) =>
    request<{ project: ProjectRecord }>('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  patchProject: (id: string, patch: Partial<ProjectRecord> & { trash?: boolean; restore?: boolean }) =>
    request<{ project: ProjectRecord }>(`/api/v1/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  // Memory
  listMemory: () => request<{ lessons: MemoryLesson[] }>('/api/v1/memory'),
  createMemory: (payload: Partial<MemoryLesson>) =>
    request<{ lesson: MemoryLesson }>('/api/v1/memory', { method: 'POST', body: JSON.stringify(payload) }),
  patchMemory: (id: string, patch: Partial<MemoryLesson>) =>
    request<{ lesson: MemoryLesson }>(`/api/v1/memory/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteMemory: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/memory/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Seats & Exams
  listSeats: () => request<{ seats: AISeat[] }>('/api/v1/seats'),
  createSeat: (payload: Partial<AISeat>) =>
    request<{ seat: AISeat }>('/api/v1/seats', { method: 'POST', body: JSON.stringify(payload) }),
  patchSeat: (id: string, patch: Partial<AISeat>) =>
    request<{ seat: AISeat }>(`/api/v1/seats/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  listExams: () => request<{ suites: ExamSuite[]; runs: ExamRun[] }>('/api/v1/exams'),
  runExam: (suiteId: string, seatId: string) =>
    request<{ examRun: ExamRun }>('/api/v1/exams/run', {
      method: 'POST',
      body: JSON.stringify({ suiteId, seatId }),
    }),
  promoteExamRun: (id: string, undo = false) =>
    request<{ examRun: ExamRun; seat: AISeat }>(`/api/v1/exams/runs/${encodeURIComponent(id)}/promote`, {
      method: 'POST',
      body: JSON.stringify({ undo }),
    }),

  // Products & Published APIs
  listProducts: () =>
    request<{ products: ProductRecord[]; publishedApis: PublishedApi[]; apiLogs: ApiRequestLog[] }>(
      '/api/v1/products'
    ),
  createProduct: (payload: Partial<ProductRecord>) =>
    request<{ product: ProductRecord }>('/api/v1/products', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  patchProduct: (id: string, patch: Partial<ProductRecord>) =>
    request<{ product: ProductRecord }>(`/api/v1/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  publishApi: (payload: Partial<PublishedApi>) =>
    request<{ publishedApi: PublishedApi; apiKeyOnce: string }>('/api/v1/published-apis', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  rotateApiKey: (id: string) =>
    request<{ publishedApi: PublishedApi; apiKeyOnce: string }>(
      `/api/v1/published-apis/${encodeURIComponent(id)}/rotate-key`,
      { method: 'POST' }
    ),
  patchPublishedApi: (id: string, patch: Partial<PublishedApi>) =>
    request<{ publishedApi: PublishedApi }>(`/api/v1/published-apis/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  runContractTests: (id: string, dryRun: boolean) =>
    request<{ publishedApi: PublishedApi }>(
      `/api/v1/published-apis/${encodeURIComponent(id)}/contract-tests/run`,
      { method: 'POST', body: JSON.stringify({ dryRun }) }
    ),
  callPublishedGateway: async (params: {
    slug: string;
    apiKey: string;
    prompt: string;
    dryRun: boolean;
    anthropicFormat: boolean;
  }) => {
    const url = params.anthropicFormat ? '/v1/messages' : `/v1/run/${encodeURIComponent(params.slug)}`;
    const body = params.anthropicFormat
      ? { model: params.slug, max_tokens: 1024, messages: [{ role: 'user', content: params.prompt }] }
      : { prompt: params.prompt, dryRun: params.dryRun };
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(params.anthropicFormat
        ? { 'x-api-key': params.apiKey }
        : { Authorization: `Bearer ${params.apiKey}` }),
      ...(params.dryRun ? { 'x-nexushub-dry-run': 'true' } : {}),
    };
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const data = await res.json();
    return { status: res.status, ok: res.ok, data };
  },

  // Toolbelt
  listToolbelt: () =>
    request<{ scouts: ToolbeltScout[]; inbox: InboxItem[]; templates: CreatorTemplate[] }>(
      '/api/v1/toolbelt'
    ),
  createScout: (payload: Partial<ToolbeltScout>) =>
    request<{ scout: ToolbeltScout }>('/api/v1/toolbelt/scouts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runScout: (id: string) =>
    request<{ inboxItem: InboxItem; scout: ToolbeltScout }>(
      `/api/v1/toolbelt/scouts/${encodeURIComponent(id)}/run`,
      { method: 'POST' }
    ),
  deleteScout: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/toolbelt/scouts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  patchInbox: (id: string, status: InboxItem['status']) =>
    request<{ item: InboxItem }>(`/api/v1/toolbelt/inbox/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  saveTemplate: (payload: Partial<CreatorTemplate>) =>
    request<{ template: CreatorTemplate }>('/api/v1/toolbelt/templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteTemplate: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/toolbelt/templates/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Machines
  listMachines: () =>
    request<{
      lanes: MachineLane[];
      queue: QueueItem[];
      orchestrationTasks: OrchestrationTask[];
      throughput24h: ThroughputSummary;
      serverMetrics: { rssMb: number; heapUsedMb: number; uptimeSec: number; nodeVersion: string };
    }>('/api/v1/machines'),
  patchMachine: (id: string, patch: Partial<MachineLane>) =>
    request<{ lane: MachineLane }>(`/api/v1/machines/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  prioritizeQueue: (id: string) =>
    request<{ item: QueueItem; queue: QueueItem[] }>(
      `/api/v1/queue/${encodeURIComponent(id)}/prioritize`,
      { method: 'POST' }
    ),

  // Settings & Helper
  getSettings: () => request<{ settings: WorkspaceSettings }>('/api/v1/settings'),
  saveSettings: (settings: Partial<WorkspaceSettings>) =>
    request<{ settings: WorkspaceSettings }>('/api/v1/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  askHelper: (question: string, currentView: string) =>
    request<{ answer: string; sources: string[] }>('/api/v1/helper/ask', {
      method: 'POST',
      body: JSON.stringify({ question, currentView }),
    }),
};
