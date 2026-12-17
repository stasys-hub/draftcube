import { getViewBreadcrumbs } from '@draftcube/core';
import {
  ArrowUpLeft,
  ChevronLeft,
  ChevronRight,
  Expand,
  Layers,
  Maximize2,
  Pause,
  Play,
  Shrink,
  X
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { computeRevealPlan } from '@/components/canvas/presentationModel';
import { FLOATING_SURFACE_CLASS, Tooltip, TooltipProvider } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useEditorStore } from '@/store/editorStore';

const AUTOPLAY_INTERVAL_MS = 3500;

/**
 * Floating distraction-free presentation HUD displayed over the isometric canvas during
 * step-through presentation mode (ADR-0008). Provides view/step navigation, progressive
 * z-order reveal toggle, optional auto-advance playback, fit-to-screen, and browser fullscreen.
 */
export const PresentationOverlay = () => {
  const presentation = useEditorStore((s) => s.presentation);
  const document = useEditorStore((s) => s.document);
  const activeViewId = useEditorStore((s) => s.activeViewId);
  const exitPresentation = useEditorStore((s) => s.exitPresentation);
  const setPresentationReveal = useEditorStore((s) => s.setPresentationReveal);
  const stepPresentation = useEditorStore((s) => s.stepPresentation);
  const jumpPresentationToView = useEditorStore((s) => s.jumpPresentationToView);
  const drillOutToParent = useEditorStore((s) => s.drillOutToParent);
  const zoomToFit = useEditorStore((s) => s.zoomToFit);

  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const views = document.views;
  const activeViewIndex = Math.max(
    0,
    views.findIndex((view) => view.id === activeViewId)
  );
  const activeView = views[activeViewIndex] ?? views[0];
  const breadcrumbs = useMemo(
    () => (activeView ? getViewBreadcrumbs(views, activeView.id) : []),
    [activeView, views]
  );
  const ancestors = useMemo(() => breadcrumbs.slice(0, -1), [breadcrumbs]);

  const revealPlan = useMemo(
    () => (activeView ? computeRevealPlan(activeView) : null),
    [activeView]
  );
  const totalRevealStages = revealPlan?.totalStages ?? 1;

  const canGoPrev =
    activeViewIndex > 0 || (presentation.progressiveReveal && presentation.revealStep > 1);
  const canGoNext =
    activeViewIndex < views.length - 1 ||
    (presentation.progressiveReveal && presentation.revealStep < totalRevealStages);

  // Stop auto-play whenever presentation mode ends or reaches the final slide/stage.
  useEffect(() => {
    if (!presentation.active || !isAutoPlaying) return;
    if (!canGoNext) {
      setIsAutoPlaying(false);
      return;
    }

    const timer = window.setInterval(() => {
      const advanced = useEditorStore.getState().stepPresentation(1);
      if (!advanced) {
        setIsAutoPlaying(false);
      }
    }, AUTOPLAY_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [canGoNext, isAutoPlaying, presentation.active]);

  useEffect(() => {
    if (!presentation.active) {
      setIsAutoPlaying(false);
    }
  }, [presentation.active]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(window.document.fullscreenElement));
    };
    window.document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      window.document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    const doc = window.document;
    if (doc.fullscreenElement) {
      void doc.exitFullscreen?.().catch(() => undefined);
    } else {
      void doc.documentElement.requestFullscreen?.().catch(() => undefined);
    }
  }, []);

  const handleExit = useCallback(() => {
    setIsAutoPlaying(false);
    if (window.document.fullscreenElement) {
      void window.document.exitFullscreen?.().catch(() => undefined);
    }
    exitPresentation();
  }, [exitPresentation]);

  const handleFitView = useCallback(() => {
    zoomToFit(window.innerWidth || 1200, window.innerHeight || 800);
  }, [zoomToFit]);

  if (!presentation.active || !activeView) {
    return null;
  }

  return (
    <TooltipProvider>
      {/* Top-left slide header card */}
      <div
        data-testid="presentation-header"
        className="pointer-events-none fixed top-3 left-3 z-40 max-w-md"
      >
        <div className={cn('pointer-events-auto px-4 py-2.5', FLOATING_SURFACE_CLASS)}>
          <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent)]">
            <span>Presentation</span>
            <span aria-hidden="true">·</span>
            <span className="truncate text-[var(--text-muted)]">{document.title}</span>
          </div>
          {ancestors.length > 0 && (
            <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <button
                type="button"
                onClick={() => {
                  setIsAutoPlaying(false);
                  drillOutToParent();
                }}
                aria-label="Zoom out to parent view"
                className="inline-flex items-center gap-1 rounded-md bg-[var(--surface-subtle)] px-1.5 py-0.5 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] cursor-pointer"
              >
                <ArrowUpLeft className="h-3 w-3" />
                <span>Zoom Out</span>
              </button>
              {ancestors.map((ancestor) => (
                <span key={ancestor.id} className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAutoPlaying(false);
                      jumpPresentationToView(ancestor.id);
                    }}
                    className="truncate hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {ancestor.name}
                  </button>
                  <ChevronRight aria-hidden="true" className="h-3 w-3 opacity-60" />
                </span>
              ))}
            </div>
          )}
          <h1 className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
            {activeView.name}
          </h1>
          {activeView.description && activeView.description.trim().length > 0 && (
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{activeView.description}</p>
          )}
        </div>
      </div>

      {/* Bottom-center presenter control dock */}
      <div className="pointer-events-none fixed inset-x-0 bottom-3 z-40 flex justify-center px-3">
        <div
          role="toolbar"
          aria-label="Presentation controls"
          data-testid="presentation-controls"
          className={cn(
            'pointer-events-auto inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1.5',
            FLOATING_SURFACE_CLASS
          )}
        >
          <Tooltip label="Previous step (Left)" side="top">
            <button
              type="button"
              aria-label="Previous slide"
              disabled={!canGoPrev}
              onClick={() => {
                setIsAutoPlaying(false);
                stepPresentation(-1);
              }}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-primary)] transition-colors',
                'hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                'disabled:pointer-events-none disabled:opacity-35 cursor-pointer'
              )}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          </Tooltip>

          {/* View progress pills */}
          <div className="flex items-center gap-1.5 px-1">
            {views.length > 1 && (
              <div
                className="flex items-center gap-1"
                role="tablist"
                aria-label="Presentation views"
              >
                {views.map((view, index) => {
                  const isCurrent = index === activeViewIndex;
                  return (
                    <button
                      key={view.id}
                      type="button"
                      role="tab"
                      aria-selected={isCurrent}
                      aria-label={`Go to view ${view.name}`}
                      onClick={() => {
                        setIsAutoPlaying(false);
                        jumpPresentationToView(view.id);
                      }}
                      className={cn(
                        'h-2 rounded-full transition-all cursor-pointer',
                        isCurrent
                          ? 'w-5 bg-[var(--accent)]'
                          : 'w-2 bg-[var(--border-strong)] hover:bg-[var(--text-muted)]'
                      )}
                    />
                  );
                })}
              </div>
            )}

            <span
              data-testid="presentation-step-counter"
              className="font-mono text-xs font-medium text-[var(--text-secondary)]"
            >
              {`View ${activeViewIndex + 1}/${views.length}`}
              {presentation.progressiveReveal
                ? ` · Step ${Math.min(presentation.revealStep, totalRevealStages)}/${totalRevealStages}`
                : ''}
            </span>
          </div>

          <Tooltip label="Next step (Right / Space)" side="top">
            <button
              type="button"
              aria-label="Next slide"
              disabled={!canGoNext}
              onClick={() => {
                setIsAutoPlaying(false);
                stepPresentation(1);
              }}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-primary)] transition-colors',
                'hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                'disabled:pointer-events-none disabled:opacity-35 cursor-pointer'
              )}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </Tooltip>

          <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />

          <Tooltip label="Toggle progressive z-order reveal (R)" side="top">
            <button
              type="button"
              aria-label="Toggle progressive reveal"
              aria-pressed={presentation.progressiveReveal}
              onClick={() => setPresentationReveal(!presentation.progressiveReveal)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition-colors cursor-pointer',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                presentation.progressiveReveal
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]'
              )}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Reveal</span>
            </button>
          </Tooltip>

          <Tooltip label={isAutoPlaying ? 'Pause auto-play' : 'Auto-play slides'} side="top">
            <button
              type="button"
              aria-label={isAutoPlaying ? 'Pause auto-play' : 'Start auto-play'}
              aria-pressed={isAutoPlaying}
              disabled={!canGoNext && !isAutoPlaying}
              onClick={() => setIsAutoPlaying((prev) => !prev)}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-xl transition-colors cursor-pointer',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                'disabled:pointer-events-none disabled:opacity-35',
                isAutoPlaying
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]'
              )}
            >
              {isAutoPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
          </Tooltip>

          <Tooltip label="Fit diagram to screen (F)" side="top">
            <button
              type="button"
              aria-label="Fit view"
              onClick={handleFitView}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors cursor-pointer',
                'hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]'
              )}
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </Tooltip>

          <Tooltip
            label={isFullscreen ? 'Exit browser fullscreen' : 'Browser fullscreen'}
            side="top"
          >
            <button
              type="button"
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              onClick={handleToggleFullscreen}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors cursor-pointer',
                'hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]'
              )}
            >
              {isFullscreen ? (
                <Shrink className="h-3.5 w-3.5" />
              ) : (
                <Expand className="h-3.5 w-3.5" />
              )}
            </button>
          </Tooltip>

          <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />

          <button
            type="button"
            aria-label="Exit presentation mode"
            onClick={handleExit}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition-colors cursor-pointer',
              'bg-[var(--surface-subtle)] text-[var(--text-primary)] hover:bg-rose-500/15 hover:text-rose-400',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]'
            )}
          >
            <X className="h-3.5 w-3.5" />
            <span>Exit</span>
          </button>
        </div>
      </div>
    </TooltipProvider>
  );
};
