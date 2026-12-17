import type { ScreenPoint } from './geometry.js';

/** Axis-aligned bounding rectangle in world/screen SVG coordinates. */
export interface LabelBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Optional owning node ID so a connector's own endpoint nodes do not push its midpoint off-center. */
  nodeId?: string;
}

/** Input connector polyline and label metadata for placement resolution. */
export interface ConnectorLabelCandidate {
  /** Connector identifier. */
  id: string;
  /** Trimmed non-empty label text to place. */
  text: string;
  /** Ordered screen-space vertices of the routed connector polyline. */
  points: readonly ScreenPoint[];
  /** Optional explicit user-chosen normalized arc-length position (`0..1`). */
  explicitPosition?: number;
  /** Optional source/target node IDs anchored by this connector. */
  endpointNodeIds?: readonly string[];
}

/** Resolved placement for a connector label pill. */
export interface ResolvedConnectorLabel {
  /** Connector identifier. */
  id: string;
  /** Center point of the label pill in world/screen coordinates. */
  point: ScreenPoint;
  /** Resolved normalized arc-length position (`0..1`) along the polyline. */
  position: number;
  /** Estimated pill width in pixels. */
  width: number;
  /** Pill height in pixels. */
  height: number;
}

/** Default vertical height (in pixels) of a connector label pill. */
export const CONNECTOR_LABEL_HEIGHT = 20;

const LABEL_COLLISION_PAD = 3;
const OBSTACLE_COLLISION_PAD = 2;

const AUTO_CANDIDATE_POSITIONS = [0.5, 0.36, 0.64, 0.28, 0.72, 0.43, 0.57, 0.2, 0.8] as const;

/**
 * Estimates the rendered horizontal width (in pixels) of a connector label pill.
 *
 * @param text - Trimmed connector label string.
 * @returns Pill width in pixels.
 */
export const estimateConnectorLabelWidth = (text: string): number =>
  Math.max(44, text.length * 6.8 + 16);

const interpolatePolyline = (
  points: readonly ScreenPoint[],
  t: number
): ScreenPoint | undefined => {
  if (points.length === 0) return undefined;
  if (points.length === 1) return points[0];

  const clampedT = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0.5;
  let totalLen = 0;
  const segLengths: number[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segLengths.push(len);
    totalLen += len;
  }

  if (totalLen === 0) return points[0];
  if (clampedT <= 0) return points[0];
  if (clampedT >= 1) return points[points.length - 1];

  const target = totalLen * clampedT;
  let walked = 0;
  for (let i = 0; i < segLengths.length; i += 1) {
    const segLen = segLengths[i] ?? 0;
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    if (walked + segLen >= target && segLen > 0) {
      const localT = (target - walked) / segLen;
      return {
        x: a.x + (b.x - a.x) * localT,
        y: a.y + (b.y - a.y) * localT
      };
    }
    walked += segLen;
  }

  return points[points.length - 1];
};

const computeOverlapArea = (a: LabelBounds, b: LabelBounds, pad: number): number => {
  const overlapX =
    Math.min(a.x + a.width + pad, b.x + b.width + pad) - Math.max(a.x - pad, b.x - pad);
  if (overlapX <= 0) return 0;
  const overlapY =
    Math.min(a.y + a.height + pad, b.y + b.height + pad) - Math.max(a.y - pad, b.y - pad);
  if (overlapY <= 0) return 0;
  return overlapX * overlapY;
};

const makePillRect = (center: ScreenPoint, width: number, height: number): LabelBounds => ({
  x: center.x - width / 2,
  y: center.y - height / 2,
  width,
  height
});

/**
 * Resolves connector label pill placements along routed polylines.
 *
 * Labels with an explicit user-configured `explicitPosition` are honored verbatim and registered
 * first as occupied areas. Default-positioned labels start at `0.5` and gently slide along their
 * polyline when doing so avoids overlapping previously placed connector labels or node obstacles.
 *
 * @param candidates - Connector label candidates in rendering order.
 * @param obstacles - Optional visual obstacle bounding boxes (e.g., node icons and title pills).
 * @returns Resolved placements in the same order as `candidates` (omitting empty polylines).
 */
export const resolveConnectorLabelPlacements = (
  candidates: readonly ConnectorLabelCandidate[],
  obstacles: readonly LabelBounds[] = []
): ResolvedConnectorLabel[] => {
  const resolvedByIndex = new Map<number, ResolvedConnectorLabel>();
  const placedLabelRects: LabelBounds[] = [];

  // Pass 1: honor user-pinned explicit positions first so automatic labels route around them.
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (!candidate || candidate.explicitPosition === undefined) continue;
    const width = estimateConnectorLabelWidth(candidate.text);
    const height = CONNECTOR_LABEL_HEIGHT;
    const clampedPos = Number.isFinite(candidate.explicitPosition)
      ? Math.max(0, Math.min(1, candidate.explicitPosition))
      : 0.5;
    const point = interpolatePolyline(candidate.points, clampedPos);
    if (!point) continue;

    resolvedByIndex.set(i, {
      id: candidate.id,
      point,
      position: clampedPos,
      width,
      height
    });
    placedLabelRects.push(makePillRect(point, width, height));
  }

  // Pass 2: resolve default (unset) labels with gentle collision-avoidance offsets along each path.
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (!candidate || candidate.explicitPosition !== undefined) continue;
    const width = estimateConnectorLabelWidth(candidate.text);
    const height = CONNECTOR_LABEL_HEIGHT;

    let bestPos: number = AUTO_CANDIDATE_POSITIONS[0];
    let bestPoint: ScreenPoint | undefined;
    let bestScore = Number.POSITIVE_INFINITY;

    const endpointSet = candidate.endpointNodeIds ? new Set(candidate.endpointNodeIds) : null;

    for (const pos of AUTO_CANDIDATE_POSITIONS) {
      const point = interpolatePolyline(candidate.points, pos);
      if (!point) continue;
      const rect = makePillRect(point, width, height);

      let labelOverlap = 0;
      for (const placed of placedLabelRects) {
        labelOverlap += computeOverlapArea(rect, placed, LABEL_COLLISION_PAD);
      }

      let obstacleOverlap = 0;
      for (const obstacle of obstacles) {
        if (endpointSet && obstacle.nodeId && endpointSet.has(obstacle.nodeId)) {
          continue;
        }
        obstacleOverlap += computeOverlapArea(rect, obstacle, OBSTACLE_COLLISION_PAD);
      }

      if (labelOverlap === 0 && obstacleOverlap === 0 && pos === 0.5) {
        bestPos = pos;
        bestPoint = point;
        bestScore = 0;
        break;
      }

      const score = labelOverlap * 8 + obstacleOverlap * 2 + Math.abs(pos - 0.5) * 25;
      if (score < bestScore) {
        bestScore = score;
        bestPos = pos;
        bestPoint = point;
      }
    }

    if (!bestPoint) continue;

    resolvedByIndex.set(i, {
      id: candidate.id,
      point: bestPoint,
      position: bestPos,
      width,
      height
    });
    placedLabelRects.push(makePillRect(bestPoint, width, height));
  }

  const ordered: ResolvedConnectorLabel[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const item = resolvedByIndex.get(i);
    if (item) {
      ordered.push(item);
    }
  }
  return ordered;
};
