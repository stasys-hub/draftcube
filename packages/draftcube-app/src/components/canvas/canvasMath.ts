import {
  type Connector,
  type ConnectorCategory,
  type Coords,
  DEFAULT_TILE_SIZE,
  type DiagramCommand,
  isoToScreen,
  normalizeBounds,
  type ScreenPoint,
  screenToIso,
  type ViewNode
} from '@draftcube/core';
import type { ViewportState, WheelBehavior } from '@/types/editor';

/** Minimum allowed canvas zoom scale. */
export const MIN_ZOOM = 0.25;

/** Maximum allowed canvas zoom scale. */
export const MAX_ZOOM = 3.0;

/** Bounding rectangle of the canvas element in browser client coordinates. */
export interface CanvasRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Raw pointer-drag marquee rectangle in canvas-local screen pixels (may be inverted). */
export interface MarqueeRect {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

/** Normalized marquee rectangle with guaranteed non-negative width and height. */
export interface NormalizedMarqueeRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** Four world-space vertices of an isometric diamond ordered `[top, right, bottom, left]`. */
export type IsoDiamondPoints = [ScreenPoint, ScreenPoint, ScreenPoint, ScreenPoint];

/**
 * Clamps a requested zoom factor into the supported `[MIN_ZOOM, MAX_ZOOM]` range.
 *
 * @param zoom - Candidate zoom factor.
 * @returns Clamped zoom factor.
 */
export const clampZoom = (zoom: number): number => {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
};

/**
 * Normalizes a potentially inverted drag marquee into sorted screen bounds.
 *
 * @param rect - Raw drag start and end points relative to canvas top-left.
 * @returns Normalized `{ left, top, right, bottom, width, height }`.
 */
export const normalizeMarqueeRect = (rect: MarqueeRect): NormalizedMarqueeRect => {
  const left = Math.min(rect.startX, rect.endX);
  const right = Math.max(rect.startX, rect.endX);
  const top = Math.min(rect.startY, rect.endY);
  const bottom = Math.max(rect.startY, rect.endY);
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top
  };
};

/**
 * Converts a browser client pointer position into world-space coordinates relative to the
 * isometric world origin.
 *
 * @param clientPoint - Pointer coordinates in browser viewport space (`clientX`, `clientY`).
 * @param canvasRect - Bounding rectangle of the canvas container.
 * @param viewport - Active canvas pan and zoom state.
 * @returns World-space coordinates in pixels.
 */
export const screenToWorld = (
  clientPoint: ScreenPoint,
  canvasRect: CanvasRect,
  viewport: ViewportState
): ScreenPoint => {
  const zoom = viewport.zoom || 1;
  const localX = clientPoint.x - canvasRect.left;
  const localY = clientPoint.y - canvasRect.top;
  const cx = canvasRect.width / 2;
  const cy = canvasRect.height / 2;
  return {
    x: (localX - cx - viewport.panX) / zoom,
    y: (localY - cy - viewport.panY) / zoom
  };
};

/**
 * Projects a world-space coordinate into screen pixels relative to the canvas top-left corner.
 *
 * @param worldPoint - Point in isometric world space.
 * @param canvasRect - Bounding rectangle of the canvas container.
 * @param viewport - Active canvas pan and zoom state.
 * @returns Screen-space coordinates relative to canvas top-left.
 */
export const worldToScreen = (
  worldPoint: ScreenPoint,
  canvasRect: CanvasRect,
  viewport: ViewportState
): ScreenPoint => {
  const cx = canvasRect.width / 2;
  const cy = canvasRect.height / 2;
  return {
    x: cx + viewport.panX + worldPoint.x * viewport.zoom,
    y: cy + viewport.panY + worldPoint.y * viewport.zoom
  };
};

/**
 * Projects an integer isometric tile into world-space pixels using `@draftcube/core`'s `isoToScreen`.
 *
 * @param tile - Integer isometric grid coordinates.
 * @param tileSize - Full horizontal width of one isometric tile.
 * @returns Center point of the tile in world space.
 */
export const tileToWorld = (tile: Coords, tileSize: number = DEFAULT_TILE_SIZE): ScreenPoint => {
  return isoToScreen(tile, tileSize);
};

/**
 * Converts a browser client pointer position into the nearest integer isometric tile coordinate.
 *
 * @param clientPoint - Pointer coordinates in browser viewport space (`clientX`, `clientY`).
 * @param canvasRect - Bounding rectangle of the canvas container.
 * @param viewport - Active canvas pan and zoom state.
 * @param tileSize - Full horizontal width of one isometric tile.
 * @returns Nearest integer isometric tile coordinates.
 */
export const screenToTile = (
  clientPoint: ScreenPoint,
  canvasRect: CanvasRect,
  viewport: ViewportState,
  tileSize: number = DEFAULT_TILE_SIZE
): Coords => {
  const world = screenToWorld(clientPoint, canvasRect, viewport);
  return screenToIso(world, tileSize);
};

/**
 * Computes the 4 world-space vertices `[top, right, bottom, left]` of an isometric diamond
 * covering the inclusive tile range `[from.x..to.x] x [from.y..to.y]`.
 *
 * @param from - First corner tile of the region.
 * @param to - Opposite corner tile of the region.
 * @param tileSize - Full horizontal width of one isometric tile.
 * @returns Ordered isometric diamond vertices `[top, right, bottom, left]`.
 */
export const getIsoDiamondPoints = (
  from: Coords,
  to: Coords,
  tileSize: number = DEFAULT_TILE_SIZE
): IsoDiamondPoints => {
  const { from: minTile, to: maxTile } = normalizeBounds(from, to);
  const halfW = tileSize / 2;
  const halfH = tileSize / 4;

  const topCenter = isoToScreen(minTile, tileSize);
  const rightCenter = isoToScreen({ x: maxTile.x, y: minTile.y }, tileSize);
  const bottomCenter = isoToScreen(maxTile, tileSize);
  const leftCenter = isoToScreen({ x: minTile.x, y: maxTile.y }, tileSize);

  return [
    { x: topCenter.x, y: topCenter.y - halfH },
    { x: rightCenter.x + halfW, y: rightCenter.y },
    { x: bottomCenter.x, y: bottomCenter.y + halfH },
    { x: leftCenter.x - halfW, y: leftCenter.y }
  ];
};

/**
 * Finds all view nodes whose projected screen-space center lies inside the marquee rectangle.
 * Handles inverted marquee drags where `endX < startX` or `endY < startY`.
 *
 * @param marqueeScreenRect - Marquee drag box in canvas-local screen coordinates.
 * @param canvasRect - Bounding rectangle of the canvas container.
 * @param viewport - Active canvas pan and zoom state.
 * @param viewNodes - View nodes to test for intersection.
 * @param tileSize - Full horizontal width of one isometric tile.
 * @returns Array of matching node IDs preserving input order.
 */
export const getMarqueeIntersectingNodes = (
  marqueeScreenRect: MarqueeRect,
  canvasRect: CanvasRect,
  viewport: ViewportState,
  viewNodes: readonly ViewNode[],
  tileSize: number = DEFAULT_TILE_SIZE
): string[] => {
  const bounds = normalizeMarqueeRect(marqueeScreenRect);
  const matchingIds: string[] = [];

  for (const node of viewNodes) {
    const world = tileToWorld(node.tile, tileSize);
    const screen = worldToScreen(world, canvasRect, viewport);
    if (
      screen.x >= bounds.left &&
      screen.x <= bounds.right &&
      screen.y >= bounds.top &&
      screen.y <= bounds.bottom
    ) {
      matchingIds.push(node.id);
    }
  }

  return matchingIds;
};

/**
 * Computes an updated `ViewportState` after zooming to `nextZoom` while pinning the exact world
 * coordinate beneath `(pointerX, pointerY)` stationary on screen.
 *
 * @param viewport - Current viewport state.
 * @param nextZoom - Desired target zoom level (will be clamped to `[MIN_ZOOM, MAX_ZOOM]`).
 * @param pointerX - Cursor X coordinate relative to canvas top-left.
 * @param pointerY - Cursor Y coordinate relative to canvas top-left.
 * @param canvasWidth - Canvas width in CSS pixels.
 * @param canvasHeight - Canvas height in CSS pixels.
 * @returns Updated viewport with adjusted `panX`, `panY`, and clamped `zoom`.
 */
export const computeZoomedViewport = (
  viewport: ViewportState,
  nextZoom: number,
  pointerX: number,
  pointerY: number,
  canvasWidth: number,
  canvasHeight: number
): ViewportState => {
  const clampedZoom = clampZoom(nextZoom);
  const currentZoom = viewport.zoom || 1;
  const cx = canvasWidth / 2;
  const cy = canvasHeight / 2;

  const worldX = (pointerX - cx - viewport.panX) / currentZoom;
  const worldY = (pointerY - cy - viewport.panY) / currentZoom;

  return {
    panX: pointerX - cx - worldX * clampedZoom,
    panY: pointerY - cy - worldY * clampedZoom,
    zoom: clampedZoom
  };
};

/**
 * Formats an array of 2D points into an SVG `points` attribute string.
 *
 * @param points - Ordered vertices.
 * @returns Space-separated `x,y` vertex string.
 */
export const formatSvgPoints = (points: readonly ScreenPoint[]): string => {
  return points.map((pt) => `${pt.x},${pt.y}`).join(' ');
};

const parseHexRgb = (hex: string): [number, number, number] | null => {
  const trimmed = hex.trim();
  const shortMatch = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (shortMatch?.[1]) {
    const [r, g, b] = shortMatch[1].split('');
    if (r && g && b) {
      return [Number.parseInt(r + r, 16), Number.parseInt(g + g, 16), Number.parseInt(b + b, 16)];
    }
  }
  const longMatch = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (longMatch?.[1]) {
    const value = longMatch[1];
    return [
      Number.parseInt(value.slice(0, 2), 16),
      Number.parseInt(value.slice(2, 4), 16),
      Number.parseInt(value.slice(4, 6), 16)
    ];
  }
  return null;
};

/**
 * Multiplies the RGB channels of a hex color by `factor` for isometric face shading.
 * Non-hex CSS colors are returned unchanged.
 *
 * @param color - CSS hex color string (e.g. `#3b82f6`).
 * @param factor - Brightness multiplier (`< 1` darkens, `> 1` lightens).
 * @returns Shaded hex color string.
 */
export const shadeHexColor = (color: string, factor: number): string => {
  const rgb = parseHexRgb(color);
  if (!rgb) return color;
  const clampByte = (value: number): string =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0');
  return `#${clampByte(rgb[0] * factor)}${clampByte(rgb[1] * factor)}${clampByte(rgb[2] * factor)}`;
};

/**
 * Resolves a diagram color reference against the document color palette, falling back to raw CSS
 * colors or `fallback` when unset.
 *
 * @param rawColor - Palette color ID or direct CSS color string.
 * @param colorMap - Map from palette ID to CSS color value.
 * @param fallback - Default color used when `rawColor` is undefined.
 * @returns Resolved CSS color string.
 */
export const resolveDiagramColor = (
  rawColor: string | undefined,
  colorMap: ReadonlyMap<string, string>,
  fallback: string
): string => {
  if (!rawColor) return fallback;
  return colorMap.get(rawColor) ?? rawColor;
};

/**
 * Pulls back the endpoint of a segment toward `from` by `trimDistance` so arrowheads terminate at
 * a node boundary instead of underneath the isometric block.
 *
 * @param from - Preceding segment point.
 * @param to - Endpoint to trim back.
 * @param trimDistance - Pullback distance in world pixels.
 * @returns Trimmed endpoint (or `to` unchanged if the segment is too short).
 */
export const trimSegmentEndpoint = (
  from: ScreenPoint,
  to: ScreenPoint,
  trimDistance: number
): ScreenPoint => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len <= trimDistance * 1.15 || len === 0) {
    return to;
  }
  const ratio = (len - trimDistance) / len;
  return {
    x: from.x + dx * ratio,
    y: from.y + dy * ratio
  };
};

/**
 * Computes the arc-length midpoint of a polyline for centering connector label badges.
 *
 * @param points - Ordered polyline vertices.
 * @returns Midpoint along the polyline or `undefined` when empty.
 */
export const getPolylineMidpoint = (points: readonly ScreenPoint[]): ScreenPoint | undefined => {
  if (points.length === 0) return undefined;
  if (points.length === 1) return points[0];

  let totalLength = 0;
  const segmentLengths: number[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segmentLengths.push(len);
    totalLength += len;
  }

  if (totalLength === 0) return points[0];

  const half = totalLength / 2;
  let walked = 0;
  for (let i = 0; i < segmentLengths.length; i += 1) {
    const segLen = segmentLengths[i] ?? 0;
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    if (walked + segLen >= half && segLen > 0) {
      const t = (half - walked) / segLen;
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t
      };
    }
    walked += segLen;
  }

  return points[Math.floor(points.length / 2)];
};

/**
 * Collapses intermediate collinear vertices on a routed polyline so endpoint trimming and SVG
 * rendering operate on minimal straight legs.
 *
 * @param points - Ordered polyline vertices.
 * @returns Simplified polyline with identical geometry.
 */
export const simplifyCollinearPoints = (points: readonly ScreenPoint[]): ScreenPoint[] => {
  if (points.length <= 2) return [...points];
  const first = points[0];
  if (!first) return [];
  const simplified: ScreenPoint[] = [first];

  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = simplified[simplified.length - 1];
    const curr = points[i];
    const next = points[i + 1];
    if (!prev || !curr || !next) continue;
    const cross = (curr.x - prev.x) * (next.y - curr.y) - (curr.y - prev.y) * (next.x - curr.x);
    if (Math.abs(cross) > 1e-4) {
      simplified.push(curr);
    }
  }

  const last = points[points.length - 1];
  if (last) {
    simplified.push(last);
  }
  return simplified;
};

/** Editable item-to-item connector endpoints and intermediate tile waypoints. */
export interface EditableConnectorRoute {
  sourceItemId: string;
  targetItemId: string;
  waypoints: Coords[];
}

/**
 * Extracts editable node endpoints and intermediate tile waypoints from a connector.
 * Returns `null` when either endpoint is not anchored to a node item (`ref.item`).
 *
 * @param connector - Connector to inspect.
 * @returns Editable source/target node IDs and cloned waypoint tiles, or `null`.
 */
export const extractConnectorRoute = (connector: Connector): EditableConnectorRoute | null => {
  const sourceItemId = connector.anchors[0]?.ref.item;
  const targetItemId = connector.anchors[connector.anchors.length - 1]?.ref.item;
  if (!sourceItemId || !targetItemId) {
    return null;
  }

  const waypoints = connector.anchors
    .slice(1, -1)
    .flatMap((anchor) => (anchor.ref.tile ? [{ x: anchor.ref.tile.x, y: anchor.ref.tile.y }] : []));

  return {
    sourceItemId,
    targetItemId,
    waypoints
  };
};

/**
 * Removes adjacent duplicate waypoints and waypoints overlapping the source or target node tiles
 * so committed connector routes remain clean and free of zero-length segments.
 *
 * @param waypoints - Candidate intermediate waypoint tiles.
 * @param sourceTile - Optional source node tile to deduplicate against the first waypoint.
 * @param targetTile - Optional target node tile to deduplicate against the final waypoint.
 * @returns Cleaned array of distinct intermediate waypoint tiles.
 */
export const pruneRedundantWaypoints = (
  waypoints: readonly Coords[],
  sourceTile?: Coords,
  targetTile?: Coords
): Coords[] => {
  const cleaned: Coords[] = [];
  let prevTile = sourceTile;

  for (const wp of waypoints) {
    if (prevTile && wp.x === prevTile.x && wp.y === prevTile.y) {
      continue;
    }
    const nextWp = { x: wp.x, y: wp.y };
    cleaned.push(nextWp);
    prevTile = nextWp;
  }

  const last = cleaned[cleaned.length - 1];
  if (targetTile && last && last.x === targetTile.x && last.y === targetTile.y) {
    cleaned.pop();
  }

  return cleaned;
};

/**
 * Builds a `connectNodes` diagram command that updates waypoints while preserving existing
 * connector styling, direction, width, color, and description metadata.
 *
 * @param viewId - Active diagram view identifier.
 * @param connector - Existing connector whose metadata should be preserved.
 * @param sourceItemId - Source node identifier.
 * @param targetItemId - Target node identifier.
 * @param waypoints - Updated ordered intermediate tile waypoints.
 * @returns `connectNodes` diagram command ready for store execution.
 */
export const buildConnectNodesCommand = (
  viewId: string,
  connector: Connector,
  sourceItemId: string,
  targetItemId: string,
  waypoints: readonly Coords[],
  overrides?: {
    category?: ConnectorCategory | null;
    speed?: string | null;
  }
): DiagramCommand => {
  const category = overrides?.category !== undefined ? overrides.category : connector.category;
  const speed = overrides?.speed !== undefined ? overrides.speed : connector.speed;
  return {
    type: 'connectNodes',
    viewId,
    id: connector.id,
    sourceItemId,
    targetItemId,
    waypoints: waypoints.map((tile) => ({ x: tile.x, y: tile.y })),
    width: connector.width,
    style: connector.style,
    direction: connector.direction,
    ...(connector.color !== undefined ? { color: connector.color } : {}),
    ...(connector.description !== undefined ? { description: connector.description } : {}),
    ...(connector.labelPosition !== undefined ? { labelPosition: connector.labelPosition } : {}),
    ...(connector.animated ? { animated: true } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(speed !== undefined ? { speed } : {})
  };
};

/**
 * Finds the index (`0 .. anchorPoints.length - 2`) of the anchor-to-anchor segment closest
 * in world space to `pointerWorld`.
 *
 * @param pointerWorld - Pointer coordinates in world space.
 * @param anchorPoints - Ordered anchor centers in world space.
 * @returns Zero-based segment index (`0` when fewer than 2 anchor points exist).
 */
export const findClosestAnchorSegmentIndex = (
  pointerWorld: ScreenPoint,
  anchorPoints: readonly ScreenPoint[]
): number => {
  if (anchorPoints.length < 2) {
    return 0;
  }

  let bestIndex = 0;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let i = 0; i < anchorPoints.length - 1; i += 1) {
    const a = anchorPoints[i];
    const b = anchorPoints[i + 1];
    if (!a || !b) continue;

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;

    let distSq: number;
    if (lenSq === 0) {
      distSq = (pointerWorld.x - a.x) ** 2 + (pointerWorld.y - a.y) ** 2;
    } else {
      const t = Math.max(
        0,
        Math.min(1, ((pointerWorld.x - a.x) * dx + (pointerWorld.y - a.y) * dy) / lenSq)
      );
      const projX = a.x + t * dx;
      const projY = a.y + t * dy;
      distSq = (pointerWorld.x - projX) ** 2 + (pointerWorld.y - projY) ** 2;
    }

    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestIndex = i;
    }
  }

  return bestIndex;
};

/**
 * Generates a unique, schema-safe element identifier (`SAFE_ID_REGEX` compliant).
 *
 * @param prefix - Element kind prefix (e.g. `'node'`, `'zone'`, `'conn'`, `'text'`).
 * @returns Unique element ID string.
 */
export const createElementId = (prefix: string): string => {
  const timePart = Date.now().toString(36);
  const randPart = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${timePart}_${randPart}`;
};

export interface WheelGestureInput {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export type WheelGestureAction =
  | { type: 'zoom'; deltaY: number; isPinch: boolean }
  | { type: 'pan'; dx: number; dy: number };

const LINE_MODE_PAN_SCALE = 16;
const PAGE_MODE_PAN_SCALE = 120;
const MOUSE_WHEEL_MIN_PX = 48;

const normalizeZero = (value: number): number => (value === 0 ? 0 : value);

const getDeltaModePanScale = (deltaMode: number): number => {
  if (deltaMode === 1) return LINE_MODE_PAN_SCALE;
  if (deltaMode === 2) return PAGE_MODE_PAN_SCALE;
  return 1;
};

const toPanAction = (input: WheelGestureInput): WheelGestureAction => {
  const scale = getDeltaModePanScale(input.deltaMode);
  const scaledX = input.deltaX * scale;
  const scaledY = input.deltaY * scale;

  if (input.shiftKey && scaledX === 0) {
    return { type: 'pan', dx: normalizeZero(-scaledY), dy: 0 };
  }
  return {
    type: 'pan',
    dx: normalizeZero(-scaledX),
    dy: normalizeZero(-scaledY)
  };
};

/**
 * Returns `true` when running on an Apple platform (macOS/iOS/iPadOS) where vertical
 * two-finger trackpad scrolls emit pixel wheel events with `deltaX === 0`.
 */
export const isMacPlatform = (): boolean =>
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

/**
 * Classifies a DOM `wheel` event into a canvas pan or zoom action based on the user's
 * `wheelBehavior` preference (`'auto'`, `'trackpad'`, or `'mouse'`).
 *
 * - `ctrlKey` (trackpad pinch on macOS/Windows/Linux) and `metaKey` (`⌘ + Scroll`) always zoom.
 * - `'auto'` detects shift-scroll, horizontal swipes (`deltaX !== 0`), and active trackpad
 *   momentum tails as pan, and line/page wheel events as zoom.
 * - For vertical-only pixel wheel events (`deltaX === 0 && !shiftKey`), macOS keeps small
 *   `< 48px` deltas as two-finger trackpad pan and zooms at `>= 48px`, while Linux/Windows
 *   always zooms so hi-res mouse wheel ticks (e.g. Wayland `REL_WHEEL_HI_RES` `15–40px`) zoom.
 *
 * @param input - Subset of `WheelEvent` fields describing the gesture.
 * @param mode - Active `wheelBehavior` preference.
 * @param options - Optional gesture-session state (`isTrackpadPanActive`) and platform flag (`isMac`).
 * @returns Classified pan delta or zoom action.
 */
export const classifyWheelGesture = (
  input: WheelGestureInput,
  mode: WheelBehavior,
  options: { isTrackpadPanActive?: boolean; isMac?: boolean } = {}
): WheelGestureAction => {
  if (input.ctrlKey || input.metaKey) {
    return { type: 'zoom', deltaY: input.deltaY, isPinch: input.ctrlKey };
  }

  if (mode === 'mouse') {
    return { type: 'zoom', deltaY: input.deltaY, isPinch: false };
  }

  if (mode === 'trackpad') {
    return toPanAction(input);
  }

  // Auto mode: keep momentum frames panning if a trackpad swipe is already in progress.
  if (options.isTrackpadPanActive) {
    return toPanAction(input);
  }

  // Firefox line/page wheel events come from discrete mouse wheels.
  if (input.deltaMode !== 0) {
    return { type: 'zoom', deltaY: input.deltaY, isPinch: false };
  }

  // Shift-scroll pans horizontally; any horizontal component indicates a two-finger swipe.
  if (input.shiftKey || input.deltaX !== 0) {
    return toPanAction(input);
  }

  // On macOS, vertical-only pixel deltas < 48px come from two-finger trackpad scrolling.
  if (options.isMac) {
    if (Math.abs(input.deltaY) >= MOUSE_WHEEL_MIN_PX) {
      return { type: 'zoom', deltaY: input.deltaY, isPinch: false };
    }
    return toPanAction(input);
  }

  // On Linux/Windows, vertical-only pixel ticks (including Wayland hi-res 15–40px) zoom.
  return { type: 'zoom', deltaY: input.deltaY, isPinch: false };
};
