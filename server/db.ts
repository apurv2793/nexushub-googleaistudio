import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  BUILTIN_CREATOR_TEMPLATES,
  BUILTIN_EXAMS,
  BUILTIN_MACHINE_LANES,
  BUILTIN_MEMORY,
  BUILTIN_PRODUCTS,
  BUILTIN_PROJECTS,
  BUILTIN_PUBLISHED_APIS,
  BUILTIN_RECIPES,
  BUILTIN_SCOUTS,
  BUILTIN_SEATS,
  DEFAULT_SETTINGS,
} from '../src/shared/builtins.ts';
import type {
  AISeat,
  ApiRequestLog,
  CreatorTemplate,
  ExamRun,
  ExamSuite,
  InboxItem,
  MachineLane,
  MemoryLesson,
  ProductRecord,
  ProjectRecord,
  PublishedApi,
  Recipe,
  RunRecord,
  ToolbeltScout,
  WorkspaceSettings,
} from '../src/shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'nexushub.sqlite');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS seats (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS recipes (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    status TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    deleted_at TEXT,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS memory_lessons (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS published_apis (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    product_id TEXT NOT NULL,
    key_hash TEXT,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS api_logs (
    id TEXT PRIMARY KEY,
    api_id TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS exam_suites (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS exam_runs (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scouts (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS inbox_items (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS creator_templates (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS machine_lanes (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS kv_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

function countTable(table: string): number {
  const row = db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number };
  return row?.c ?? 0;
}

export function seedIfEmpty(): void {
  if (countTable('seats') === 0) {
    const stmt = db.prepare('INSERT INTO seats (id, data, updated_at) VALUES (?, ?, ?)');
    for (const seat of BUILTIN_SEATS) {
      stmt.run(seat.id, JSON.stringify(seat), seat.updatedAt);
    }
  }

  if (countTable('recipes') === 0) {
    const stmt = db.prepare('INSERT INTO recipes (id, data, updated_at) VALUES (?, ?, ?)');
    for (const recipe of BUILTIN_RECIPES) {
      stmt.run(recipe.id, JSON.stringify(recipe), recipe.updatedAt);
    }
  }

  if (countTable('products') === 0) {
    const stmt = db.prepare('INSERT INTO products (id, data, updated_at) VALUES (?, ?, ?)');
    for (const product of BUILTIN_PRODUCTS) {
      stmt.run(product.id, JSON.stringify(product), product.updatedAt);
    }
  }

  if (countTable('published_apis') === 0) {
    const stmt = db.prepare(
      'INSERT INTO published_apis (id, slug, product_id, key_hash, data, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const apiItem of BUILTIN_PUBLISHED_APIS) {
      stmt.run(apiItem.id, apiItem.slug, apiItem.productId, null, JSON.stringify(apiItem), apiItem.updatedAt);
    }
  }

  if (countTable('exam_suites') === 0) {
    const stmt = db.prepare('INSERT INTO exam_suites (id, data) VALUES (?, ?)');
    for (const suite of BUILTIN_EXAMS) {
      stmt.run(suite.id, JSON.stringify(suite));
    }
  }

  if (countTable('projects') === 0) {
    const stmt = db.prepare('INSERT INTO projects (id, deleted_at, data, updated_at) VALUES (?, ?, ?, ?)');
    for (const proj of BUILTIN_PROJECTS) {
      stmt.run(proj.id, proj.deletedAt, JSON.stringify(proj), proj.updatedAt);
    }
  }

  if (countTable('memory_lessons') === 0) {
    const stmt = db.prepare('INSERT INTO memory_lessons (id, status, data, updated_at) VALUES (?, ?, ?, ?)');
    for (const lesson of BUILTIN_MEMORY) {
      stmt.run(lesson.id, lesson.status, JSON.stringify(lesson), lesson.updatedAt);
    }
    db.prepare('INSERT OR REPLACE INTO kv_settings (key, value) VALUES (?, ?)').run(
      'memory_categories_seeded_v2',
      'true'
    );
  } else {
    const migrated = db
      .prepare('SELECT value FROM kv_settings WHERE key = ?')
      .get('memory_categories_seeded_v2') as { value: string } | undefined;
    if (!migrated) {
      const insertStmt = db.prepare(
        'INSERT OR IGNORE INTO memory_lessons (id, status, data, updated_at) VALUES (?, ?, ?, ?)'
      );
      const getStmt = db.prepare('SELECT data FROM memory_lessons WHERE id = ?');
      const updateStmt = db.prepare('UPDATE memory_lessons SET data = ? WHERE id = ?');
      for (const lesson of BUILTIN_MEMORY) {
        const existing = getStmt.get(lesson.id) as { data: string } | undefined;
        if (!existing) {
          insertStmt.run(lesson.id, lesson.status, JSON.stringify(lesson), lesson.updatedAt);
        } else {
          const parsed = JSON.parse(existing.data) as Partial<MemoryLesson>;
          if (!parsed.category) {
            updateStmt.run(JSON.stringify({ ...parsed, category: lesson.category }), lesson.id);
          }
        }
      }
      db.prepare('INSERT OR REPLACE INTO kv_settings (key, value) VALUES (?, ?)').run(
        'memory_categories_seeded_v2',
        'true'
      );
    }
  }

  if (countTable('scouts') === 0) {
    const stmt = db.prepare('INSERT INTO scouts (id, data, updated_at) VALUES (?, ?, ?)');
    for (const scout of BUILTIN_SCOUTS) {
      stmt.run(scout.id, JSON.stringify(scout), scout.createdAt);
    }
  }

  if (countTable('creator_templates') === 0) {
    const stmt = db.prepare('INSERT INTO creator_templates (id, data, updated_at) VALUES (?, ?, ?)');
    for (const tpl of BUILTIN_CREATOR_TEMPLATES) {
      stmt.run(tpl.id, JSON.stringify(tpl), tpl.updatedAt);
    }
  }

  if (countTable('machine_lanes') === 0) {
    const stmt = db.prepare('INSERT INTO machine_lanes (id, data) VALUES (?, ?)');
    for (const lane of BUILTIN_MACHINE_LANES) {
      stmt.run(lane.id, JSON.stringify(lane));
    }
  }

  const existingSettings = db
    .prepare('SELECT value FROM kv_settings WHERE key = ?')
    .get('workspace_settings') as { value: string } | undefined;
  if (!existingSettings) {
    db.prepare('INSERT INTO kv_settings (key, value) VALUES (?, ?)').run(
      'workspace_settings',
      JSON.stringify(DEFAULT_SETTINGS)
    );
  }
}

seedIfEmpty();

// --- Typed Repository Helpers (100% parameterized prepared statements) ---

export const store = {
  // Seats
  listSeats(): AISeat[] {
    const rows = db.prepare('SELECT data FROM seats ORDER BY rowid ASC').all() as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as AISeat);
  },
  getSeat(id: string): AISeat | null {
    const row = db.prepare('SELECT data FROM seats WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as AISeat) : null;
  },
  saveSeat(seat: AISeat): AISeat {
    db.prepare(
      'INSERT INTO seats (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
    ).run(seat.id, JSON.stringify(seat), seat.updatedAt);
    return seat;
  },
  deleteSeat(id: string): void {
    db.prepare('DELETE FROM seats WHERE id = ?').run(id);
  },

  // Recipes
  listRecipes(): Recipe[] {
    const rows = db.prepare('SELECT data FROM recipes ORDER BY rowid ASC').all() as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as Recipe);
  },
  getRecipe(id: string): Recipe | null {
    const row = db.prepare('SELECT data FROM recipes WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Recipe) : null;
  },
  saveRecipe(recipe: Recipe): Recipe {
    db.prepare(
      'INSERT INTO recipes (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
    ).run(recipe.id, JSON.stringify(recipe), recipe.updatedAt);
    return recipe;
  },
  deleteRecipe(id: string): void {
    db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
  },

  // Runs
  listRuns(opts?: { includeArchived?: boolean; includeDeleted?: boolean }): RunRecord[] {
    const rows = db.prepare('SELECT data FROM runs ORDER BY created_at DESC').all() as Array<{ data: string }>;
    return rows
      .map((r) => JSON.parse(r.data) as RunRecord)
      .filter((run) => {
        if (!opts?.includeDeleted && run.deletedAt) return false;
        if (!opts?.includeArchived && run.archived) return false;
        return true;
      });
  },
  getRun(id: string): RunRecord | null {
    const row = db.prepare('SELECT data FROM runs WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as RunRecord) : null;
  },
  saveRun(run: RunRecord): RunRecord {
    db.prepare(
      `INSERT INTO runs (id, project_id, status, archived, deleted_at, data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         project_id = excluded.project_id,
         status = excluded.status,
         archived = excluded.archived,
         deleted_at = excluded.deleted_at,
         data = excluded.data,
         updated_at = excluded.updated_at`
    ).run(
      run.id,
      run.projectId,
      run.status,
      run.archived ? 1 : 0,
      run.deletedAt,
      JSON.stringify(run),
      run.createdAt,
      run.updatedAt
    );
    return run;
  },

  // Projects
  listProjects(includeDeleted = false): ProjectRecord[] {
    const rows = db.prepare('SELECT data FROM projects ORDER BY updated_at DESC').all() as Array<{ data: string }>;
    return rows
      .map((r) => JSON.parse(r.data) as ProjectRecord)
      .filter((p) => includeDeleted || !p.deletedAt);
  },
  getProject(id: string): ProjectRecord | null {
    const row = db.prepare('SELECT data FROM projects WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as ProjectRecord) : null;
  },
  saveProject(project: ProjectRecord): ProjectRecord {
    db.prepare(
      `INSERT INTO projects (id, deleted_at, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET deleted_at = excluded.deleted_at, data = excluded.data, updated_at = excluded.updated_at`
    ).run(project.id, project.deletedAt, JSON.stringify(project), project.updatedAt);
    return project;
  },

  // Memory
  listMemory(): MemoryLesson[] {
    const rows = db.prepare('SELECT data FROM memory_lessons ORDER BY updated_at DESC').all() as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as MemoryLesson);
  },
  getMemory(id: string): MemoryLesson | null {
    const row = db.prepare('SELECT data FROM memory_lessons WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as MemoryLesson) : null;
  },
  saveMemory(lesson: MemoryLesson): MemoryLesson {
    db.prepare(
      `INSERT INTO memory_lessons (id, status, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data, updated_at = excluded.updated_at`
    ).run(lesson.id, lesson.status, JSON.stringify(lesson), lesson.updatedAt);
    return lesson;
  },
  deleteMemory(id: string): void {
    db.prepare('DELETE FROM memory_lessons WHERE id = ?').run(id);
  },

  // Products
  listProducts(): ProductRecord[] {
    const rows = db.prepare('SELECT data FROM products ORDER BY rowid ASC').all() as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as ProductRecord);
  },
  getProduct(id: string): ProductRecord | null {
    const row = db.prepare('SELECT data FROM products WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as ProductRecord) : null;
  },
  saveProduct(product: ProductRecord): ProductRecord {
    db.prepare(
      `INSERT INTO products (id, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).run(product.id, JSON.stringify(product), product.updatedAt);
    return product;
  },

  // Published APIs
  listPublishedApis(): PublishedApi[] {
    const rows = db.prepare('SELECT data FROM published_apis ORDER BY rowid ASC').all() as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as PublishedApi);
  },
  getPublishedApi(id: string): { api: PublishedApi; keyHash: string | null } | null {
    const row = db.prepare('SELECT data, key_hash FROM published_apis WHERE id = ?').get(id) as
      | { data: string; key_hash: string | null }
      | undefined;
    return row ? { api: JSON.parse(row.data) as PublishedApi, keyHash: row.key_hash } : null;
  },
  getPublishedApiBySlug(slug: string): { api: PublishedApi; keyHash: string | null } | null {
    const row = db.prepare('SELECT data, key_hash FROM published_apis WHERE slug = ?').get(slug) as
      | { data: string; key_hash: string | null }
      | undefined;
    return row ? { api: JSON.parse(row.data) as PublishedApi, keyHash: row.key_hash } : null;
  },
  savePublishedApi(apiItem: PublishedApi, keyHash?: string | null): PublishedApi {
    const existing = this.getPublishedApi(apiItem.id);
    const resolvedHash = keyHash !== undefined ? keyHash : (existing?.keyHash ?? null);
    db.prepare(
      `INSERT INTO published_apis (id, slug, product_id, key_hash, data, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         slug = excluded.slug,
         product_id = excluded.product_id,
         key_hash = excluded.key_hash,
         data = excluded.data,
         updated_at = excluded.updated_at`
    ).run(apiItem.id, apiItem.slug, apiItem.productId, resolvedHash, JSON.stringify(apiItem), apiItem.updatedAt);
    return apiItem;
  },
  listApiLogs(apiId?: string): ApiRequestLog[] {
    const rows = apiId
      ? (db
          .prepare('SELECT data FROM api_logs WHERE api_id = ? ORDER BY created_at DESC LIMIT 50')
          .all(apiId) as Array<{ data: string }>)
      : (db.prepare('SELECT data FROM api_logs ORDER BY created_at DESC LIMIT 100').all() as Array<{ data: string }>);
    return rows.map((r) => JSON.parse(r.data) as ApiRequestLog);
  },
  saveApiLog(log: ApiRequestLog): ApiRequestLog {
    db.prepare(
      `INSERT INTO api_logs (id, api_id, data, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data`
    ).run(log.id, log.apiId, JSON.stringify(log), log.createdAt);
    return log;
  },

  // Exams
  listExamSuites(): ExamSuite[] {
    const rows = db.prepare('SELECT data FROM exam_suites ORDER BY rowid ASC').all() as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as ExamSuite);
  },
  getExamSuite(id: string): ExamSuite | null {
    const row = db.prepare('SELECT data FROM exam_suites WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as ExamSuite) : null;
  },
  listExamRuns(): ExamRun[] {
    const rows = db.prepare('SELECT data FROM exam_runs ORDER BY created_at DESC LIMIT 50').all() as Array<{
      data: string;
    }>;
    return rows.map((r) => JSON.parse(r.data) as ExamRun);
  },
  getExamRun(id: string): ExamRun | null {
    const row = db.prepare('SELECT data FROM exam_runs WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as ExamRun) : null;
  },
  saveExamRun(run: ExamRun): ExamRun {
    db.prepare(
      `INSERT INTO exam_runs (id, data, created_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data`
    ).run(run.id, JSON.stringify(run), run.createdAt);
    return run;
  },

  // Toolbelt
  listScouts(): ToolbeltScout[] {
    const rows = db.prepare('SELECT data FROM scouts ORDER BY updated_at DESC').all() as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as ToolbeltScout);
  },
  getScout(id: string): ToolbeltScout | null {
    const row = db.prepare('SELECT data FROM scouts WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as ToolbeltScout) : null;
  },
  saveScout(scout: ToolbeltScout): ToolbeltScout {
    db.prepare(
      `INSERT INTO scouts (id, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).run(scout.id, JSON.stringify(scout), scout.lastRunAt ?? scout.createdAt);
    return scout;
  },
  deleteScout(id: string): void {
    db.prepare('DELETE FROM scouts WHERE id = ?').run(id);
  },

  listInbox(): InboxItem[] {
    const rows = db.prepare('SELECT data FROM inbox_items ORDER BY created_at DESC LIMIT 100').all() as Array<{
      data: string;
    }>;
    return rows.map((r) => JSON.parse(r.data) as InboxItem);
  },
  getInboxItem(id: string): InboxItem | null {
    const row = db.prepare('SELECT data FROM inbox_items WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as InboxItem) : null;
  },
  saveInboxItem(item: InboxItem): InboxItem {
    db.prepare(
      `INSERT INTO inbox_items (id, status, data, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data`
    ).run(item.id, item.status, JSON.stringify(item), item.createdAt);
    return item;
  },

  listCreatorTemplates(): CreatorTemplate[] {
    const rows = db.prepare('SELECT data FROM creator_templates ORDER BY updated_at DESC').all() as Array<{
      data: string;
    }>;
    return rows.map((r) => JSON.parse(r.data) as CreatorTemplate);
  },
  saveCreatorTemplate(tpl: CreatorTemplate): CreatorTemplate {
    db.prepare(
      `INSERT INTO creator_templates (id, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).run(tpl.id, JSON.stringify(tpl), tpl.updatedAt);
    return tpl;
  },
  deleteCreatorTemplate(id: string): void {
    db.prepare('DELETE FROM creator_templates WHERE id = ?').run(id);
  },

  // Machines
  listMachineLanes(): MachineLane[] {
    const rows = db.prepare('SELECT data FROM machine_lanes ORDER BY rowid ASC').all() as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as MachineLane);
  },
  saveMachineLane(lane: MachineLane): MachineLane {
    db.prepare(
      'INSERT INTO machine_lanes (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data'
    ).run(lane.id, JSON.stringify(lane));
    return lane;
  },

  // Settings
  getSettings(): WorkspaceSettings {
    const row = db
      .prepare('SELECT value FROM kv_settings WHERE key = ?')
      .get('workspace_settings') as { value: string } | undefined;
    if (!row) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(row.value) as Partial<WorkspaceSettings>) };
  },
  saveSettings(settings: WorkspaceSettings): WorkspaceSettings {
    db.prepare(
      'INSERT INTO kv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run('workspace_settings', JSON.stringify(settings));
    return settings;
  },
};
