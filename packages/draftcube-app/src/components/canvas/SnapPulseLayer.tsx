import { DEFAULT_TILE_SIZE, normalizeBounds } from '@draftcube/core';
import { formatSvgPoints, getIsoDiamondPoints } from './canvasMath';
import type { SnapPulseEntry } from './useSnapPulses';

export interface SnapPulseLayerProps {
  /** Active expanding isometric snap ripples to display. */
  pulses: readonly SnapPulseEntry[];
  /** Full horizontal width of one isometric tile in world pixels. */
  tileSize?: number;
}

/**
 * Renders transient expanding isometric diamond ripples whenever elements are placed or snap
 * onto a tile/zone boundary. Scales outward symmetrically from each footprint's geometric center.
 */
export function SnapPulseLayer({ pulses, tileSize = DEFAULT_TILE_SIZE }: SnapPulseLayerProps) {
  if (pulses.length === 0) return null;

  return (
    <g className="draftcube-snap-pulses" pointerEvents="none">
      {pulses.map((pulse) => {
        const { from, to } = normalizeBounds(pulse.from, pulse.to);
        const corners = getIsoDiamondPoints(from, to, tileSize);
        const [top, right, bottom, left] = corners;
        const centerX = (left.x + right.x) / 2;
        const centerY = (top.y + bottom.y) / 2;
        const localPoints = formatSvgPoints(
          corners.map((corner) => ({
            x: corner.x - centerX,
            y: corner.y - centerY
          }))
        );
        const color = pulse.accent ?? 'var(--accent)';

        return (
          <g key={pulse.id} transform={`translate(${centerX}, ${centerY})`}>
            <polygon
              points={localPoints}
              fill={color}
              fillOpacity={0.14}
              stroke={color}
              strokeWidth={2.25}
              strokeLinejoin="round"
              className="draftcube-snap-pulse"
              data-snap-pulse="true"
              data-snap-tile={`${from.x},${from.y}`}
            />
          </g>
        );
      })}
    </g>
  );
}
