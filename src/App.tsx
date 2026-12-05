import React, { useCallback, useEffect, useState } from 'react';
import { api } from './lib/api.ts';
import { DEFAULT_SETTINGS } from './shared/builtins.ts';
import type { InboxItem, NeedsYouItem, WorkspaceSettings } from './shared/types.ts';
import { StudioShell, type ViewId } from './components/StudioShell.tsx';
import { HomeView } from './components/HomeView.tsx';
import { WorkspaceView, type WorkspaceLaunchSeed } from './components/WorkspaceView.tsx';
import { RecipesView } from './components/RecipesView.tsx';
import { ProductsView } from './components/ProductsView.tsx';
import { ModelsView } from './components/ModelsView.tsx';
import { ToolbeltView } from './components/ToolbeltView.tsx';
import { MachinesView } from './components/MachinesView.tsx';
import { MemoryView, SettingsView } from './components/MemorySettingsView.tsx';

export default function App() {
  const [activeView, setActiveView] = useState<ViewId>('home');
  const [breadcrumbSub, setBreadcrumbSub] = useState<string | undefined>(undefined);
  const [settings, setSettings] = useState<WorkspaceSettings>(DEFAULT_SETTINGS);
  const [needs, setNeeds] = useState<NeedsYouItem[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [launchSeed, setLaunchSeed] = useState<WorkspaceLaunchSeed | null>(null);
  const [toast, setToast] = useState<{ id: number; message: string; tone?: 'info' | 'error' } | null>(null);

  const showToast = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    const id = Date.now();
    setToast({ id, message, tone });
    setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 4500);
  }, []);

  const refreshNeeds = useCallback(() => {
    void api
      .needs()
      .then((res) => setNeeds(res.items))
      .catch(() => {});
  }, []);

  useEffect(() => {
    void api
      .getSettings()
      .then((res) => setSettings(res.settings))
      .catch(() => {});
    refreshNeeds();
    const timer = setInterval(refreshNeeds, 20_000);
    return () => clearInterval(timer);
  }, [refreshNeeds]);

  // Sync Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
      document.body.style.backgroundColor = '#0B1120';
    } else {
      root.classList.remove('dark');
      document.body.style.backgroundColor = '#F8FAFC';
    }
  }, [settings.theme]);

  const handleSaveSettings = useCallback(
    async (patch: Partial<WorkspaceSettings>) => {
      const optimistic = { ...settings, ...patch };
      setSettings(optimistic);
      try {
        const res = await api.saveSettings(patch);
        setSettings(res.settings);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [settings, showToast]
  );

  const handleNavigate = useCallback((view: ViewId, targetId?: string) => {
    setActiveView(view);
    setBreadcrumbSub(undefined);
    if (view === 'workspace' && targetId) {
      setSelectedRunId(targetId);
    }
    if (view === 'products' && targetId) {
      setSelectedProductId(targetId);
    }
  }, []);

  const handleStartRecipe = useCallback((recipeId: string) => {
    setLaunchSeed({ recipeId });
    setActiveView('workspace');
  }, []);

  const handleLaunchInboxChat = useCallback((item: InboxItem) => {
    setLaunchSeed({
      recipeId: 'debate',
      title: `Debate: ${item.title}`,
      question: `Evaluate these findings from "${item.title}" and decide what concrete actions we should adopt.`,
      contextItems: [
        {
          id: `ctx-inbox-${item.id}`,
          kind: 'note',
          label: `Scout Brief: ${item.title}`,
          content: `${item.summary}\n\nKey takeaways:\n${item.keyTakeaways.map((t) => `- ${t}`).join('\n')}`,
        },
      ],
    });
    setActiveView('workspace');
  }, []);

  return (
    <StudioShell
      activeView={activeView}
      breadcrumbSub={breadcrumbSub}
      needs={needs}
      theme={settings.theme}
      compact={settings.density === 'compact'}
      toast={toast}
      onDismissToast={() => setToast(null)}
      onNavigate={handleNavigate}
      onToggleTheme={() =>
        void handleSaveSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
      }
      onQuickNewRun={() => {
        setLaunchSeed({ recipeId: settings.defaultRecipeId || 'debate' });
        setActiveView('workspace');
      }}
    >
      {activeView === 'home' && (
        <HomeView onNavigate={handleNavigate} onStartRecipe={handleStartRecipe} />
      )}
      {activeView === 'workspace' && (
        <WorkspaceView
          initialRunId={selectedRunId}
          launchSeed={launchSeed}
          settings={settings}
          onClearLaunchSeed={() => setLaunchSeed(null)}
          onBreadcrumb={setBreadcrumbSub}
          onRefreshNeeds={refreshNeeds}
          onToast={showToast}
        />
      )}
      {activeView === 'recipes' && (
        <RecipesView onLaunchRecipe={handleStartRecipe} onToast={showToast} />
      )}
      {activeView === 'products' && (
        <ProductsView
          initialProductId={selectedProductId}
          onRefreshNeeds={refreshNeeds}
          onToast={showToast}
        />
      )}
      {activeView === 'models' && (
        <ModelsView onRefreshNeeds={refreshNeeds} onToast={showToast} />
      )}
      {activeView === 'toolbelt' && (
        <ToolbeltView
          onLaunchInboxChat={handleLaunchInboxChat}
          onRefreshNeeds={refreshNeeds}
          onToast={showToast}
        />
      )}
      {activeView === 'machines' && (
        <MachinesView
          onOpenRun={(runId) => handleNavigate('workspace', runId)}
          onStartNewRun={() => {
            setLaunchSeed({ recipeId: settings.defaultRecipeId || 'debate' });
            setActiveView('workspace');
          }}
          onToast={showToast}
        />
      )}
      {activeView === 'memory' && <MemoryView onToast={showToast} />}
      {activeView === 'settings' && (
        <SettingsView
          settings={settings}
          onSaveSettings={handleSaveSettings}
          onToast={showToast}
        />
      )}
    </StudioShell>
  );
}
