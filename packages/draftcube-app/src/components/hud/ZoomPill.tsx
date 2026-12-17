import { Maximize2, Minus, Plus } from 'lucide-react';
import { FLOATING_SURFACE_CLASS, Tooltip, TooltipProvider } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useEditorStore } from '@/store/editorStore';

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3.0;
const ZOOM_STEP = 0.15;

const getViewportDimensions = (): { width: number; height: number } => {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 720 };
  }
  return { width: window.innerWidth, height: window.innerHeight };
};

/**
 * Floating bottom-right zoom pill with zoom out, 100% reset, zoom in, and zoom-to-fit controls.
 */
export const ZoomPill = () => {
  const zoom = useEditorStore((s) => s.viewport.zoom);
  const zoomAtScreenPoint = useEditorStore((s) => s.zoomAtScreenPoint);
  const zoomToFit = useEditorStore((s) => s.zoomToFit);

  const zoomAroundCenter = (targetZoom: number) => {
    const { width, height } = getViewportDimensions();
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(targetZoom * 100) / 100));
    zoomAtScreenPoint(clamped, width / 2, height / 2, width, height);
  };

  const handleFit = () => {
    const { width, height } = getViewportDimensions();
    zoomToFit(width, height);
  };

  const percentage = Math.round(zoom * 100);

  return (
    <TooltipProvider>
      <fieldset
        aria-label="Viewport zoom controls"
        className={cn(
          'fixed right-3 bottom-3 z-30 m-0 flex items-center gap-0.5 p-1',
          FLOATING_SURFACE_CLASS
        )}
      >
        <Tooltip label="Zoom out" side="top">
          <button
            type="button"
            onClick={() => zoomAroundCenter(zoom - ZOOM_STEP)}
            aria-label="Zoom out"
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors',
              'hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
            )}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
        </Tooltip>

        <Tooltip label="Reset zoom to 100%" side="top">
          <button
            type="button"
            onClick={() => zoomAroundCenter(1)}
            aria-label="Reset zoom to 100%"
            className={cn(
              'flex h-7 min-w-[46px] items-center justify-center rounded-xl px-1.5 font-mono text-[11px] font-medium',
              'text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-subtle)]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
            )}
          >
            {percentage}%
          </button>
        </Tooltip>

        <Tooltip label="Zoom in" side="top">
          <button
            type="button"
            onClick={() => zoomAroundCenter(zoom + ZOOM_STEP)}
            aria-label="Zoom in"
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors',
              'hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
            )}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </Tooltip>

        <div aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />

        <Tooltip label="Zoom to fit" side="top">
          <button
            type="button"
            onClick={handleFit}
            aria-label="Zoom to fit"
            className={cn(
              'flex h-7 items-center gap-1 rounded-xl px-2 text-[11px] font-medium text-[var(--text-secondary)]',
              'transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
            )}
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Fit</span>
          </button>
        </Tooltip>
      </fieldset>
    </TooltipProvider>
  );
};
