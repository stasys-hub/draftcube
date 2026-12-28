import { STARTER_TEMPLATES } from '@draftcube/core';
import { Box, Check, LayoutTemplate, Link2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { IsometricCanvas } from '@/components/canvas/IsometricCanvas';
import { CommandPalette } from '@/components/hud/CommandPalette';
import { FloatingToolDock } from '@/components/hud/FloatingToolDock';
import { MultiSelectBar } from '@/components/hud/MultiSelectBar';
import { PresentationOverlay } from '@/components/hud/PresentationOverlay';
import { RightInspector } from '@/components/hud/RightInspector';
import { ShortcutsDialog } from '@/components/hud/ShortcutsDialog';
import { ViewTabsBar } from '@/components/hud/ViewTabsBar';
import { ZoomPill } from '@/components/hud/ZoomPill';
import { WorkspaceModals } from '@/components/sidebar/WorkspaceModals';
import { WorkspacePanel } from '@/components/sidebar/WorkspacePanel';
import { Badge, Button, FLOATING_SURFACE_CLASS, TooltipProvider } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { decodeSharedSnapshotFromHash } from '@/services/shareService';
import { useEditorStore } from '@/store/editorStore';

/**
 * Root Draftcube editor workspace combining the full-bleed isometric canvas
 * with the floating collapsible left sidebar, multi-view tabs, contextual inspector,
 * multi-select bar, and tool dock.
 */
export default function App() {
  const theme = useEditorStore((s) => s.settings.theme);
  const dirty = useEditorStore((s) => s.dirty);
  const lastError = useEditorStore((s) => s.lastError);
  const lastSavedAt = useEditorStore((s) => s.lastSavedAt);
  const remoteNotice = useEditorStore((s) => s.remoteNotice);
  const sharedSnapshotMode = useEditorStore((s) => s.sharedSnapshotMode);
  const diagramId = useEditorStore((s) => s.diagramId);
  const document = useEditorStore((s) => s.document);
  const activeViewId = useEditorStore((s) => s.activeViewId);
  const tool = useEditorStore((s) => s.tool);
  const isPresenting = useEditorStore((s) => s.presentation.active);
  const initializeStorage = useEditorStore((s) => s.initializeStorage);
  const openDiagram = useEditorStore((s) => s.openDiagram);
  const dismissRemoteNotice = useEditorStore((s) => s.dismissRemoteNotice);
  const loadSharedSnapshot = useEditorStore((s) => s.loadSharedSnapshot);
  const saveSharedSnapshotCopy = useEditorStore((s) => s.saveSharedSnapshotCopy);
  const dismissSharedSnapshot = useEditorStore((s) => s.dismissSharedSnapshot);
  const setServerState = useEditorStore((s) => s.setServerState);
  const applyTemplateToActiveView = useEditorStore((s) => s.applyTemplateToActiveView);
  const setTool = useEditorStore((s) => s.setTool);

  const [dismissedQuickStartKey, setDismissedQuickStartKey] = useState<string | null>(null);
  const [showSavedToast, setShowSavedToast] = useState(false);

  useEffect(() => {
    if (lastSavedAt === null) {
      return undefined;
    }
    setShowSavedToast(true);
    const timer = setTimeout(() => setShowSavedToast(false), 1800);
    return () => clearTimeout(timer);
  }, [lastSavedAt]);

  useEffect(() => {
    void initializeStorage();
  }, [initializeStorage]);

  useEffect(() => {
    const handleHashChange = () => {
      void decodeSharedSnapshotFromHash(window.location.hash)
        .then((decoded) => {
          if (decoded) {
            loadSharedSnapshot(decoded);
          }
        })
        .catch((error) => {
          const message =
            error instanceof Error ? error.message : 'Failed to decode shared snapshot link.';
          setServerState({ lastError: message });
        });
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [loadSharedSnapshot, setServerState]);

  // Auto-collapse the left workspace panel on narrow (<1024px) viewports so the canvas stays usable.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mediaQuery = window.matchMedia('(max-width: 1023px)');
    const collapseIfNarrow = (matches: boolean) => {
      if (!matches) return;
      const state = useEditorStore.getState();
      if (!state.settings.sidebarCollapsed) {
        state.updateSettings({ sidebarCollapsed: true });
      }
    };

    collapseIfNarrow(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      collapseIfNarrow(event.matches);
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    const root = window.document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty]);

  const activeView = document.views.find((v) => v.id === activeViewId) ?? document.views[0];
  const isEmptyView =
    activeView !== undefined &&
    activeView.items.length === 0 &&
    activeView.zones.length === 0 &&
    activeView.textBoxes.length === 0;
  const quickStartKey = `${diagramId}:${activeView?.id ?? activeViewId}`;
  const showQuickStart =
    !isPresenting && isEmptyView && tool === 'select' && dismissedQuickStartKey !== quickStartKey;

  const handleQuickStartTemplate = (templateId: string) => {
    try {
      applyTemplateToActiveView(templateId);
    } catch {
      // Store surfaces errors via lastError.
    }
  };

  return (
    <TooltipProvider>
      <div className="relative h-screen w-screen overflow-hidden bg-[var(--surface-canvas)] text-[var(--text-primary)]">
        <IsometricCanvas />

        {isPresenting ? (
          <PresentationOverlay />
        ) : (
          <>
            <WorkspacePanel />
            <ViewTabsBar />
            <MultiSelectBar />
            <FloatingToolDock />
            <RightInspector />
            <ZoomPill />
          </>
        )}

        <WorkspaceModals />
        <CommandPalette />
        <ShortcutsDialog />

        {showQuickStart && (
          <div className="pointer-events-none fixed inset-x-0 bottom-[68px] z-20 flex justify-center px-4">
            <section
              aria-label="Quick-start templates"
              className={cn('pointer-events-auto w-full max-w-xl p-3.5', FLOATING_SURFACE_CLASS)}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                    <LayoutTemplate className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-xs font-semibold text-[var(--text-primary)]">
                      Empty Canvas Quick-Start
                    </h2>
                    <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                      Pick an architecture template or place a node directly on the grid.
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="default"
                    size="sm"
                    className="shrink-0 whitespace-nowrap px-3"
                    onClick={() => {
                      setTool('node');
                      setDismissedQuickStartKey(quickStartKey);
                    }}
                  >
                    <Box className="h-3.5 w-3.5 shrink-0" />
                    <span>Place First Node</span>
                  </Button>
                  <button
                    type="button"
                    aria-label="Dismiss quick-start"
                    onClick={() => setDismissedQuickStartKey(quickStartKey)}
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)]',
                      'transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                    )}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {STARTER_TEMPLATES.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => handleQuickStartTemplate(template.id)}
                    className={cn(
                      'flex flex-col gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5 text-left',
                      'transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--surface-hover)]',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {template.name}
                      </span>
                      <Badge variant="neutral" className="shrink-0 text-[10px]">
                        {template.category}
                      </Badge>
                    </div>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      {template.nodeCount} nodes · {template.zoneCount} zones
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}

        {sharedSnapshotMode && !isPresenting && (
          <div
            role="status"
            aria-label="Shared snapshot banner"
            className={cn(
              'fixed left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 px-3.5 py-2 text-xs text-[var(--text-primary)]',
              FLOATING_SURFACE_CLASS,
              lastError ? 'top-14' : 'top-3'
            )}
          >
            <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <span className="font-medium">Viewing shared snapshot</span>
            <Button
              variant="default"
              size="sm"
              className="h-6 px-2.5 text-[11px]"
              onClick={() => void saveSharedSnapshotCopy().catch(() => undefined)}
            >
              Save Copy to Workspace
            </Button>
            <button
              type="button"
              onClick={() => void dismissSharedSnapshot().catch(() => undefined)}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Return to Workspace
            </button>
          </div>
        )}

        {lastError && (
          <div
            role="alert"
            className="fixed top-3 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-rose-500/30 bg-[var(--surface-rail)] px-3.5 py-2 text-xs text-rose-400 shadow-2xl"
          >
            <span>{lastError}</span>
            <button
              type="button"
              onClick={() => setServerState({ lastError: null })}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]"
            >
              Dismiss
            </button>
          </div>
        )}

        {showSavedToast && !lastError && !remoteNotice && (
          <div
            role="status"
            aria-live="polite"
            className={cn(
              'pointer-events-none fixed top-3 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-400',
              FLOATING_SURFACE_CLASS
            )}
          >
            <Check className="h-3.5 w-3.5" />
            <span>Diagram saved</span>
          </div>
        )}

        {remoteNotice && (
          <div
            role="status"
            className={cn(
              'fixed left-1/2 z-50 flex -translate-x-1/2 items-center gap-2.5 px-3.5 py-2 text-xs text-[var(--text-primary)]',
              FLOATING_SURFACE_CLASS,
              lastError ? 'top-14' : 'top-3'
            )}
          >
            <span>
              New diagram available: <span className="font-semibold">{remoteNotice.title}</span>
            </span>
            <Button
              variant="default"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => {
                void openDiagram(remoteNotice.diagramId).catch(() => undefined);
              }}
            >
              Open
            </Button>
            <button
              type="button"
              onClick={dismissRemoteNotice}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
