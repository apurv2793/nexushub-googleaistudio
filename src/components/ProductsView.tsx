import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  AISeat,
  ApiRequestLog,
  ProductRecord,
  ProjectRecord,
  PublishedApi,
  Recipe,
  RunRecord,
} from '../shared/types.ts';

interface ProductsViewProps {
  initialProductId?: string | null;
  onRefreshNeeds: () => void;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

type ProdTab = 'overview' | 'gallery' | 'keys' | 'contracts';

export function ProductsView({ initialProductId, onRefreshNeeds, onToast }: ProductsViewProps) {
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [publishedApis, setPublishedApis] = useState<PublishedApi[]>([]);
  const [apiLogs, setApiLogs] = useState<ApiRequestLog[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [seats, setSeats] = useState<AISeat[]>([]);

  const [selectedId, setSelectedId] = useState<string>(initialProductId || 'ashbound');
  const [subTab, setSubTab] = useState<ProdTab>('overview');

  // New Product form
  const [newProdOpen, setNewProdOpen] = useState(false);
  const [newProdName, setNewProdName] = useState('');
  const [newProdWhat, setNewProdWhat] = useState('');
  const [newProdLocked, setNewProdLocked] = useState(false);

  // Publish API form & one-time key reveal
  const [newApiOpen, setNewApiOpen] = useState(false);
  const [newApiSlug, setNewApiSlug] = useState('');
  const [newApiName, setNewApiName] = useState('');
  const [newApiRecipeId, setNewApiRecipeId] = useState('single');
  const [revealedKey, setRevealedKey] = useState<{ apiName: string; slug: string; key: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Live API Playground state
  const [playSlug, setPlaySlug] = useState('');
  const [playKey, setPlayKey] = useState('');
  const [playPrompt, setPlayPrompt] = useState('Suggest 3 concrete invariants for deterministic tick simulation.');
  const [playDryRun, setPlayDryRun] = useState(true);
  const [playAnthropic, setPlayAnthropic] = useState(false);
  const [playBusy, setPlayBusy] = useState(false);
  const [playResult, setPlayResult] = useState<{ status: number; ok: boolean; data: unknown } | null>(null);

  // Contract test state
  const [runningContractId, setRunningContractId] = useState<string | null>(null);
  const [openApiJson, setOpenApiJson] = useState<string | null>(null);

  async function loadAll() {
    const [pRes, rRes, projRes, recRes, sRes] = await Promise.all([
      api.listProducts(),
      api.listRuns(),
      api.listProjects(),
      api.listRecipes(),
      api.listSeats(),
    ]);
    setProducts(pRes.products);
    setPublishedApis(pRes.publishedApis);
    setApiLogs(pRes.apiLogs);
    setRuns(rRes.runs);
    setProjects(projRes.projects);
    setRecipes(recRes.recipes);
    setSeats(sRes.seats);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    if (initialProductId) setSelectedId(initialProductId);
  }, [initialProductId]);

  const activeProduct = useMemo(
    () => products.find((p) => p.id === selectedId) ?? products[0] ?? null,
    [products, selectedId]
  );

  const productApis = useMemo(
    () => (activeProduct ? publishedApis.filter((a) => a.productId === activeProduct.id) : []),
    [publishedApis, activeProduct]
  );

  const productRuns = useMemo(() => {
    if (!activeProduct) return [];
    const projIds = new Set(projects.filter((p) => p.productId === activeProduct.id).map((p) => p.id));
    return runs.filter(
      (r) =>
        (r.projectId && projIds.has(r.projectId)) ||
        r.title.toLowerCase().includes(activeProduct.name.toLowerCase())
    );
  }, [activeProduct, projects, runs]);

  useEffect(() => {
    if (productApis.length > 0 && !productApis.some((a) => a.slug === playSlug)) {
      setPlaySlug(productApis[0].slug);
    }
  }, [productApis, playSlug]);

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!newProdName.trim()) return;
    try {
      const res = await api.createProduct({
        name: newProdName,
        what: newProdWhat,
        locked: newProdLocked,
        hideAnswers: newProdLocked,
      });
      setProducts((prev) => [...prev, res.product]);
      setSelectedId(res.product.id);
      setNewProdOpen(false);
      setNewProdName('');
      setNewProdWhat('');
      setNewProdLocked(false);
      onToast(`Product "${res.product.name}" created.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function toggleProductPaused(prod: ProductRecord) {
    try {
      const res = await api.patchProduct(prod.id, { paused: !prod.paused });
      setProducts((prev) => prev.map((p) => (p.id === prod.id ? res.product : p)));
      onToast(res.product.paused ? `${prod.name} paused (read-only).` : `${prod.name} resumed.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handlePublishApi(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProduct || !newApiSlug.trim()) return;
    try {
      const res = await api.publishApi({
        productId: activeProduct.id,
        slug: newApiSlug,
        name: newApiName.trim() || newApiSlug.trim(),
        recipeId: newApiRecipeId,
        seatIds: [seats.find((s) => s.mode === 'live')?.id ?? 'seat-architect'],
      });
      setPublishedApis((prev) => [...prev, res.publishedApi]);
      setRevealedKey({
        apiName: res.publishedApi.name,
        slug: res.publishedApi.slug,
        key: res.apiKeyOnce,
      });
      setPlaySlug(res.publishedApi.slug);
      setPlayKey(res.apiKeyOnce);
      setNewApiOpen(false);
      setNewApiSlug('');
      setNewApiName('');
      onToast(`Published /v1/run/${res.publishedApi.slug}. Copy your key now — it is shown once.`);
      onRefreshNeeds();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handleRotateKey(apiItem: PublishedApi) {
    try {
      const res = await api.rotateApiKey(apiItem.id);
      setPublishedApis((prev) => prev.map((a) => (a.id === apiItem.id ? res.publishedApi : a)));
      setRevealedKey({
        apiName: res.publishedApi.name,
        slug: res.publishedApi.slug,
        key: res.apiKeyOnce,
      });
      setPlaySlug(res.publishedApi.slug);
      setPlayKey(res.apiKeyOnce);
      onToast(`New key minted for ${apiItem.slug}. Previous key invalidated immediately.`);
      onRefreshNeeds();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function handleToggleApiPaused(apiItem: PublishedApi) {
    const res = await api.patchPublishedApi(apiItem.id, { paused: !apiItem.paused });
    setPublishedApis((prev) => prev.map((a) => (a.id === apiItem.id ? res.publishedApi : a)));
    onToast(res.publishedApi.paused ? `${apiItem.slug} paused.` : `${apiItem.slug} active.`);
    onRefreshNeeds();
  }

  async function handleCallPlayground(e: React.FormEvent) {
    e.preventDefault();
    if (!playSlug || playBusy) return;
    setPlayBusy(true);
    setPlayResult(null);
    try {
      const out = await api.callPublishedGateway({
        slug: playSlug,
        apiKey: playKey,
        prompt: playPrompt,
        dryRun: playDryRun,
        anthropicFormat: playAnthropic,
      });
      setPlayResult(out);
      void loadAll();
    } catch (err) {
      setPlayResult({
        status: 0,
        ok: false,
        data: { error: err instanceof Error ? err.message : String(err) },
      });
    } finally {
      setPlayBusy(false);
    }
  }

  async function handleRunContractTests(apiItem: PublishedApi, dryRun: boolean) {
    setRunningContractId(apiItem.id);
    try {
      const res = await api.runContractTests(apiItem.id, dryRun);
      setPublishedApis((prev) => prev.map((a) => (a.id === apiItem.id ? res.publishedApi : a)));
      onToast(dryRun ? 'Contract tests verified (dry-run).' : 'Live contract tests scored by AI Judge.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRunningContractId(null);
    }
  }

  async function handleInspectOpenApi(apiId: string) {
    const res = await fetch(`/api/v1/published-apis/${encodeURIComponent(apiId)}/openapi.json`);
    const json = await res.json();
    setOpenApiJson(JSON.stringify(json, null, 2));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Products & API Gateway</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Govern product pipelines, privacy-respecting output galleries, SHA-256 keyed REST / Anthropic APIs, and contract tests.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setNewProdOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Product</span>
        </button>
      </div>

      {newProdOpen && (
        <form
          onSubmit={handleCreateProduct}
          className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4"
        >
          <div className="font-display text-sm font-semibold">Create Product</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              value={newProdName}
              onChange={(e) => setNewProdName(e.target.value)}
              required
              placeholder="Product name (e.g. Prism)"
              className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
            <input
              value={newProdWhat}
              onChange={(e) => setNewProdWhat(e.target.value)}
              placeholder="Short description of what this product serves"
              className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={newProdLocked}
              onChange={(e) => setNewProdLocked(e.target.checked)}
            />
            <span>Privacy Lock (seal answers from Output Gallery)</span>
          </label>
          <div className="flex gap-2">
            <button type="submit" className="px-4 py-2 rounded-md bg-sky-600 text-white text-xs font-semibold">
              Create Product
            </button>
            <button
              type="button"
              onClick={() => setNewProdOpen(false)}
              className="px-3.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Product Selector Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {products.map((p) => {
          const active = activeProduct?.id === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedId(p.id)}
              className={`px-3.5 py-2 rounded-md border text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'border-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {p.name}
              {p.locked ? ' · Locked' : ''}
              {p.paused ? ' · Paused' : ''}
            </button>
          );
        })}
      </div>

      {activeProduct && (
        <div className="space-y-5">
          {/* Product Header */}
          <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                {activeProduct.locked && (
                  <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-medium">
                    <Lock className="w-3 h-3" /> Privacy Locked
                  </span>
                )}
                {activeProduct.paused && (
                  <span className="text-amber-600 dark:text-amber-400 font-semibold">
                    Paused · Read-Only
                  </span>
                )}
                {!activeProduct.paused && !activeProduct.locked && (
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">Active</span>
                )}
                <span>·</span>
                <span>{activeProduct.useCases.length} use case(s)</span>
                <span>·</span>
                <span>{productApis.length} published API(s)</span>
              </div>
              <h2 className="font-display text-lg font-bold">{activeProduct.name}</h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">{activeProduct.what}</p>
            </div>
            <button
              type="button"
              onClick={() => void toggleProductPaused(activeProduct)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border text-xs font-semibold whitespace-nowrap shrink-0 self-start md:self-auto ${
                activeProduct.paused
                  ? 'border-emerald-500 bg-emerald-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              {activeProduct.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{activeProduct.paused ? 'Resume Product' : 'Pause (Read-Only)'}</span>
            </button>
          </div>

          {/* Sub-Tabs */}
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {(
              [
                ['overview', 'Overview & Pipeline'],
                ['gallery', 'Output Gallery'],
                ['keys', `Service Keys & Gateway (${productApis.length})`],
                ['contracts', 'Contract Tests'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                  subTab === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* SUB-TAB 1: OVERVIEW & PIPELINE */}
          {subTab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <section className="lg:col-span-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="font-display text-sm font-semibold">Use Cases & Execution Pipelines</h3>
                </div>
                {activeProduct.useCases.length === 0 ? (
                  <div className="p-6 text-sm text-slate-500">No use cases configured yet.</div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {activeProduct.useCases.map((uc) => (
                      <div key={uc.id} className="p-5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-display font-semibold text-sm">{uc.label}</span>
                            <span className="ml-2 font-mono text-xs text-slate-500">{uc.key}</span>
                          </div>
                          <span
                            className={`text-xs font-medium capitalize ${
                              uc.stage === 'live'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : uc.stage === 'trial'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {uc.stage}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400">{uc.description}</p>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Pipeline: <span className="text-slate-800 dark:text-slate-200">{uc.pipelineSteps.join(' → ')}</span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Primary: {seats.find((s) => s.id === uc.primarySeatId)?.name ?? uc.primarySeatId} · Fallback:{' '}
                          {uc.fallbackSeatId
                            ? seats.find((s) => s.id === uc.fallbackSeatId)?.name ?? uc.fallbackSeatId
                            : 'None'}{' '}
                          · Rule: {uc.dataRule}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <aside className="lg:col-span-4 p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
                <h3 className="font-display text-sm font-semibold">Standing Product Rules</h3>
                {activeProduct.rules.length === 0 ? (
                  <p className="text-xs text-slate-500">No special rules recorded.</p>
                ) : (
                  <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {activeProduct.rules.map((r, i) => (
                      <li key={i}>• {r}</li>
                    ))}
                  </ul>
                )}
              </aside>
            </div>
          )}

          {/* SUB-TAB 2: OUTPUT GALLERY */}
          {subTab === 'gallery' && (
            <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h3 className="font-display text-sm font-semibold">{activeProduct.name} Output Gallery</h3>
              </div>
              {activeProduct.hideAnswers ? (
                <div className="p-8 text-center space-y-2">
                  <div className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400">
                    <ShieldAlert className="w-5 h-5" />
                  </div>
                  <div className="font-display font-semibold text-sm">
                    Gallery Sealed by Privacy Lock
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    {activeProduct.name} enforces <code className="font-mono">hideAnswers</code>. Questions, transcripts, and outputs are never displayed in shared galleries or training examples.
                  </p>
                </div>
              ) : productRuns.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No completed outputs linked to {activeProduct.name} yet. Run a project thread associated with {activeProduct.name} to populate its gallery.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {productRuns.map((run) => (
                    <div key={run.id} className="p-5 space-y-2">
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span>
                          {run.recipeName} · {run.status}
                        </span>
                        <span className="font-mono tabular-nums">
                          {new Date(run.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                      <div className="font-display font-semibold text-sm">{run.title}</div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap line-clamp-5">
                        {run.verdictText ||
                          run.turns.filter((t) => t.status === 'done').slice(-1)[0]?.output ||
                          run.question}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* SUB-TAB 3: SERVICE KEYS & LIVE GATEWAY */}
          {subTab === 'keys' && (
            <div className="space-y-5">
              {revealedKey && (
                <div className="p-4 rounded-lg border border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/30 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                      One-Time API Key for {revealedKey.apiName} (/v1/run/{revealedKey.slug})
                    </div>
                    <button
                      type="button"
                      onClick={() => setRevealedKey(null)}
                      className="text-xs text-slate-500 hover:underline"
                    >
                      Dismiss
                    </button>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">
                    Copy this key now — NexusHub stores only its SHA-256 hash and will never show it again.
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 px-3 py-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs break-all">
                      {revealedKey.key}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(revealedKey.key);
                        setCopiedKey(true);
                        setTimeout(() => setCopiedKey(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded bg-sky-600 text-white text-xs font-semibold shrink-0"
                    >
                      {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedKey ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold">Published API Endpoints</h3>
                  <button
                    type="button"
                    disabled={activeProduct.paused}
                    onClick={() => setNewApiOpen((v) => !v)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" /> Publish API
                  </button>
                </div>

                {newApiOpen && (
                  <form
                    onSubmit={handlePublishApi}
                    className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
                  >
                    <label className="block space-y-1">
                      <span className="text-xs text-slate-500">Slug</span>
                      <input
                        value={newApiSlug}
                        onChange={(e) => setNewApiSlug(e.target.value)}
                        required
                        placeholder="e.g. ashbound-physics"
                        className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-slate-500">Display Name</span>
                      <input
                        value={newApiName}
                        onChange={(e) => setNewApiName(e.target.value)}
                        placeholder="Ashbound Physics API"
                        className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-slate-500">Backing Recipe</span>
                      <select
                        value={newApiRecipeId}
                        onChange={(e) => setNewApiRecipeId(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        {recipes.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button type="submit" className="px-3 py-2 rounded bg-sky-600 text-white text-xs font-semibold">
                      Publish & Mint Key
                    </button>
                  </form>
                )}

                {productApis.length === 0 ? (
                  <div className="p-6 text-xs text-slate-500">
                    No published APIs for {activeProduct.name} yet. Click Publish API above to expose /v1/run/&lt;slug&gt; and /v1/messages.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {productApis.map((a) => (
                      <div key={a.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                              {a.name}
                            </span>
                            <code className="font-mono text-sky-600 dark:text-sky-400">
                              POST /v1/run/{a.slug}
                            </code>
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            Key: {a.hasKey ? a.keyPrefix : 'Not minted yet'} · Limit {a.rateLimitPerMin}/min · Max concurrent{' '}
                            {a.maxConcurrent} · Calls: {a.totalCalls} · {a.paused ? 'Paused' : 'Active'}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleRotateKey(a)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>{a.hasKey ? 'Rotate Key' : 'Mint Key'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleApiPaused(a)}
                            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                          >
                            {a.paused ? 'Resume' : 'Pause'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleInspectOpenApi(a.id)}
                            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                          >
                            OpenAPI
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {openApiJson && (
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>OpenAPI 3.1 Specification</span>
                    <button type="button" onClick={() => setOpenApiJson(null)} className="text-slate-500">
                      Close
                    </button>
                  </div>
                  <pre className="p-3 rounded bg-slate-50 dark:bg-slate-950 text-[11px] font-mono overflow-x-auto max-h-60">
                    {openApiJson}
                  </pre>
                </div>
              )}

              {/* Live Gateway Playground */}
              {productApis.length > 0 && (
                <form
                  onSubmit={handleCallPlayground}
                  className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4"
                >
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-sky-500" />
                    <h3 className="font-display text-sm font-semibold">Live API Gateway Playground</h3>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs text-slate-500">Target Slug</span>
                      <select
                        value={playSlug}
                        onChange={(e) => setPlaySlug(e.target.value)}
                        className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                      >
                        {productApis.map((a) => (
                          <option key={a.id} value={a.slug}>
                            {a.slug}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-slate-500">Caller Key (minted above)</span>
                      <input
                        value={playKey}
                        onChange={(e) => setPlayKey(e.target.value)}
                        placeholder="nx_live_..."
                        className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                      />
                    </label>
                  </div>
                  <textarea
                    value={playPrompt}
                    onChange={(e) => setPlayPrompt(e.target.value)}
                    rows={2}
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={playDryRun}
                          onChange={(e) => setPlayDryRun(e.target.checked)}
                        />
                        <span>Dry-Run (x-nexushub-dry-run: true)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={playAnthropic}
                          onChange={(e) => setPlayAnthropic(e.target.checked)}
                        />
                        <span>Use Anthropic-compatible /v1/messages</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={playBusy}
                      className="px-4 py-2 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                    >
                      {playBusy ? 'Calling Gateway…' : 'Send Request'}
                    </button>
                  </div>

                  {playResult && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div
                        className={`text-xs font-mono font-semibold ${
                          playResult.ok
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        HTTP {playResult.status}
                      </div>
                      <pre className="p-3 rounded bg-slate-50 dark:bg-slate-950 text-xs font-mono overflow-x-auto max-h-60">
                        {JSON.stringify(playResult.data, null, 2)}
                      </pre>
                    </div>
                  )}
                </form>
              )}

              {/* Recent Gateway Request Logs */}
              {apiLogs.filter((l) => productApis.some((a) => a.id === l.apiId)).length > 0 && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
                    Recent Gateway Call Log
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {apiLogs
                      .filter((l) => productApis.some((a) => a.id === l.apiId))
                      .slice(0, 8)
                      .map((log) => (
                        <div key={log.id} className="px-5 py-3 flex items-center justify-between gap-4 text-xs">
                          <div className="min-w-0">
                            <div className="font-mono text-slate-900 dark:text-slate-100">
                              {log.endpoint} {log.dryRun ? '· dry-run' : '· live'}
                            </div>
                            <div className="text-slate-500 truncate">{log.promptPreview}</div>
                          </div>
                          <div className="font-mono tabular-nums text-right shrink-0">
                            <div
                              className={
                                log.status === 'completed'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }
                            >
                              {log.status}
                            </div>
                            <div className="text-slate-500">
                              {log.durationMs !== null ? `${log.durationMs}ms` : '—'}
                            </div>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SUB-TAB 4: CONTRACT TESTS */}
          {subTab === 'contracts' && (
            <div className="space-y-4">
              {productApis.length === 0 ? (
                <div className="p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-sm text-slate-500">
                  Publish an API for {activeProduct.name} first to attach and run contract tests.
                </div>
              ) : (
                productApis.map((apiItem) => (
                  <div
                    key={apiItem.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden"
                  >
                    <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-display text-sm font-semibold">{apiItem.name}</div>
                        <div className="text-xs font-mono text-slate-500">
                          {apiItem.contractTests.length} contract test case(s)
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={runningContractId === apiItem.id}
                          onClick={() => void handleRunContractTests(apiItem, true)}
                          className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                        >
                          Dry-Run Check
                        </button>
                        <button
                          type="button"
                          disabled={runningContractId === apiItem.id}
                          onClick={() => void handleRunContractTests(apiItem, false)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${runningContractId === apiItem.id ? 'animate-spin' : ''}`}
                          />
                          <span>{runningContractId === apiItem.id ? 'Scoring…' : 'Run Live & Judge'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {apiItem.contractTests.length === 0 ? (
                        <div className="p-5 text-xs text-slate-500">No contract test cases on this API.</div>
                      ) : (
                        apiItem.contractTests.map((tc) => (
                          <div key={tc.id} className="p-5 space-y-1.5">
                            <div className="flex items-center justify-between gap-3">
                              <span className="font-display text-xs font-semibold">{tc.name}</span>
                              <span
                                className={`font-mono tabular-nums text-xs font-semibold ${
                                  tc.lastPassed === true
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : tc.lastPassed === false
                                      ? 'text-red-600 dark:text-red-400'
                                      : 'text-slate-400'
                                }`}
                              >
                                {tc.lastPassed === null
                                  ? 'Not run'
                                  : tc.lastPassed
                                    ? `Passed${tc.lastScore !== null ? ` · ${tc.lastScore}/100` : ' (dry-run)'}`
                                    : `Failed · ${tc.lastScore ?? 0}/100`}
                              </span>
                            </div>
                            <div className="text-xs text-slate-600 dark:text-slate-400">
                              Prompt: {tc.prompt}
                            </div>
                            <div className="text-xs text-slate-500">
                              Pass criterion: {tc.passCriterion}
                            </div>
                            {tc.lastReason && (
                              <div className="text-xs text-sky-700 dark:text-sky-300 pt-1">
                                Judge note: {tc.lastReason}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
