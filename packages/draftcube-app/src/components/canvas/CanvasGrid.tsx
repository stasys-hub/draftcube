import { DEFAULT_TILE_SIZE } from '@draftcube/core';
import type { ViewportState } from '@/types/editor';

export interface CanvasGridProps {
  /** Current canvas width in CSS pixels. */
  canvasWidth: number;
  /** Current canvas height in CSS pixels. */
  canvasHeight: number;
  /** Active pan and zoom transform synchronized directly with the SVG pattern. */
  viewport: ViewportState;
  /** Whether the isometric grid should be rendered. */
  showGrid: boolean;
  /** Full horizontal width of one isometric tile in world pixels. */
  tileSize?: number;
}

const GRID_PATTERN_ID = 'draftcube-iso-grid-pattern';
const GRID_VIGNETTE_GRADIENT_ID = 'draftcube-grid-vignette-gradient';
const GRID_VIGNETTE_MASK_ID = 'draftcube-grid-vignette-mask';

/**
 * Renders an infinite, hardware-crisp isometric SVG `<pattern>` grid synchronized synchronously
 * with the viewport transform (`panX`, `panY`, `zoom`) and light/dark CSS variables.
 * Applies a subtle radial vignette mask so the grid gently washes out toward the screen corners
 * without affecting canvas elements or exported images.
 */
export function CanvasGrid({
  canvasWidth,
  canvasHeight,
  viewport,
  showGrid,
  tileSize = DEFAULT_TILE_SIZE
}: CanvasGridProps) {
  if (!showGrid || canvasWidth <= 0 || canvasHeight <= 0) {
    return null;
  }

  const halfW = tileSize / 2;
  const halfH = tileSize / 4;
  const patternHeight = tileSize / 2;
  const zoom = viewport.zoom || 1;
  // Keep hairlines and vertex dots crisp at a constant visual weight across zoom levels.
  const strokeWidth = 1 / zoom;
  const dotRadius = 1.25 / zoom;
  const translateX = canvasWidth / 2 + viewport.panX;
  const translateY = canvasHeight / 2 + viewport.panY;

  return (
    <>
      <defs>
        <pattern
          id={GRID_PATTERN_ID}
          width={tileSize}
          height={patternHeight}
          patternUnits="userSpaceOnUse"
          patternTransform={`translate(${translateX} ${translateY}) scale(${zoom})`}
        >
          <path
            d={`M 0 ${halfH} L ${halfW} 0 L ${tileSize} ${halfH} L ${halfW} ${patternHeight} Z`}
            fill="none"
            stroke="var(--border-subtle)"
            strokeWidth={strokeWidth}
          />
          <circle cx={halfW} cy={0} r={dotRadius} fill="var(--border-strong)" />
          <circle cx={0} cy={halfH} r={dotRadius} fill="var(--border-strong)" />
          <circle cx={tileSize} cy={halfH} r={dotRadius} fill="var(--border-strong)" />
          <circle cx={halfW} cy={patternHeight} r={dotRadius} fill="var(--border-strong)" />
        </pattern>
        <radialGradient id={GRID_VIGNETTE_GRADIENT_ID} cx="50%" cy="50%" r="58%" fx="50%" fy="50%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity={1} />
          <stop offset="35%" stopColor="#ffffff" stopOpacity={0.85} />
          <stop offset="65%" stopColor="#ffffff" stopOpacity={0.34} />
          <stop offset="88%" stopColor="#ffffff" stopOpacity={0.1} />
          <stop offset="100%" stopColor="#ffffff" stopOpacity={0.05} />
        </radialGradient>
        <mask id={GRID_VIGNETTE_MASK_ID} data-grid-vignette="true">
          <rect
            x={0}
            y={0}
            width={canvasWidth}
            height={canvasHeight}
            fill={`url(#${GRID_VIGNETTE_GRADIENT_ID})`}
          />
        </mask>
      </defs>
      <rect
        x={0}
        y={0}
        width={canvasWidth}
        height={canvasHeight}
        fill={`url(#${GRID_PATTERN_ID})`}
        mask={`url(#${GRID_VIGNETTE_MASK_ID})`}
        data-canvas-grid="true"
        pointerEvents="none"
      />
    </>
  );
}
