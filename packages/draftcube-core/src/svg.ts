import { getCoreIconDataUrl } from './catalog/coreIconSvgs.js';
import { getCoreIcon } from './catalog/defaultIcons.js';
import {
  type ConnectorLabelCandidate,
  type LabelBounds,
  resolveConnectorLabelPlacements
} from './connectorLabels.js';
import type { SvgExportOptions } from './contracts.js';
import {
  DEFAULT_TILE_SIZE,
  getDiagramBounds,
  isoToScreen,
  normalizeBounds,
  type ScreenPoint
} from './geometry.js';
import { formatZoneNetworkBadge } from './network.js';
import { findPath, tileKey } from './pathfinder.js';
import {
  type Connector,
  type Coords,
  type CustomIcon,
  type DiagramDocument,
  type DiagramView,
  MAX_ICON_SCALE,
  MIN_ICON_SCALE,
  type NodeItem,
  type OverlayNetwork,
  type ZoneNetworkBadgeEdge
} from './schema/diagram.js';

interface ThemePalette {
  background: string;
  gridStroke: string;
  textPrimary: string;
  textSecondary: string;
  labelBg: string;
  labelBorder: string;
  defaultZoneColor: string;
  defaultConnectorColor: string;
  defaultNodeAccent: string;
  textBoxBg: string;
  textBoxBorder: string;
  plinthLeft: string;
  plinthRight: string;
  plinthTop: string;
  plinthStroke: string;
}

const LIGHT_PALETTE: ThemePalette = {
  background: '#f3f4f7',
  gridStroke: 'rgba(15, 23, 42, 0.09)',
  textPrimary: '#0f172a',
  textSecondary: '#475569',
  labelBg: '#ffffff',
  labelBorder: 'rgba(15, 23, 42, 0.16)',
  defaultZoneColor: '#3b82f6',
  defaultConnectorColor: '#475569',
  defaultNodeAccent: '#64748b',
  textBoxBg: '#ffffff',
  textBoxBorder: 'rgba(15, 23, 42, 0.16)',
  plinthLeft: '#f1f2f6',
  plinthRight: '#e7e9f0',
  plinthTop: '#ffffff',
  plinthStroke: 'rgba(15, 23, 42, 0.16)'
};

const DARK_PALETTE: ThemePalette = {
  background: '#141416',
  gridStroke: 'rgba(255, 255, 255, 0.07)',
  textPrimary: '#f4f4f6',
  textSecondary: '#a1a1aa',
  labelBg: '#1e1e21',
  labelBorder: 'rgba(255, 255, 255, 0.14)',
  defaultZoneColor: '#60a5fa',
  defaultConnectorColor: '#94a3b8',
  defaultNodeAccent: '#64748b',
  textBoxBg: '#1e1e21',
  textBoxBorder: 'rgba(255, 255, 255, 0.14)',
  plinthLeft: '#28282d',
  plinthRight: '#303036',
  plinthTop: '#232327',
  plinthStroke: 'rgba(255, 255, 255, 0.14)'
};

const SAFE_DATA_IMAGE_URL_REGEX =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml)(?:;[a-z0-9=+.-]+)*,/i;

const MAX_PATHFINDER_CELLS = 250_000;

const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const fmt = (n: number): string => {
  const rounded = Math.round(n * 100) / 100;
  return String(rounded === 0 ? 0 : rounded);
};

const formatPoints = (points: readonly ScreenPoint[]): string =>
  points.map((pt) => `${fmt(pt.x)},${fmt(pt.y)}`).join(' ');

const parseHexColor = (hex: string): [number, number, number] | null => {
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
    const val = longMatch[1];
    return [
      Number.parseInt(val.slice(0, 2), 16),
      Number.parseInt(val.slice(2, 4), 16),
      Number.parseInt(val.slice(4, 6), 16)
    ];
  }
  return null;
};

const shadeHexColor = (color: string, factor: number): string => {
  const rgb = parseHexColor(color);
  if (!rgb) return color;
  const clampByte = (v: number): string =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${clampByte(rgb[0] * factor)}${clampByte(rgb[1] * factor)}${clampByte(rgb[2] * factor)}`;
};

const resolveColor = (
  rawColor: string | undefined,
  colorMap: ReadonlyMap<string, string>,
  fallback: string
): string => {
  if (!rawColor) return fallback;
  return colorMap.get(rawColor) ?? rawColor;
};

interface ScreenBoundsAccumulator {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  hasPoints: boolean;
}

const createBoundsAccumulator = (): ScreenBoundsAccumulator => ({
  minX: Number.POSITIVE_INFINITY,
  minY: Number.POSITIVE_INFINITY,
  maxX: Number.NEGATIVE_INFINITY,
  maxY: Number.NEGATIVE_INFINITY,
  hasPoints: false
});

const includePoint = (acc: ScreenBoundsAccumulator, x: number, y: number): void => {
  acc.hasPoints = true;
  if (x < acc.minX) acc.minX = x;
  if (y < acc.minY) acc.minY = y;
  if (x > acc.maxX) acc.maxX = x;
  if (y > acc.maxY) acc.maxY = y;
};

const resolveConnectorTiles = (
  connector: Connector,
  nodeTileMap: ReadonlyMap<string, Coords>,
  anchorTileMap: ReadonlyMap<string, Coords>
): Coords[] => {
  const waypoints: Coords[] = [];
  for (const anchor of connector.anchors) {
    if (anchor.ref.tile) {
      waypoints.push(anchor.ref.tile);
    } else if (anchor.ref.item) {
      const nodeTile = nodeTileMap.get(anchor.ref.item);
      if (!nodeTile) return [];
      waypoints.push(nodeTile);
    } else if (anchor.ref.anchor) {
      const refTile = anchorTileMap.get(anchor.ref.anchor);
      if (!refTile) return [];
      waypoints.push(refTile);
    }
  }
  return waypoints.length >= 2 ? waypoints : [];
};

const routeConnectorTiles = (
  waypoints: readonly Coords[],
  allNodeTiles: ReadonlySet<string>,
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
): Coords[] => {
  const offsetX = bounds.minX - 2;
  const offsetY = bounds.minY - 2;
  const gridSize = {
    width: bounds.maxX - bounds.minX + 5,
    height: bounds.maxY - bounds.minY + 5
  };
  const usePathfinder =
    gridSize.width > 0 &&
    gridSize.height > 0 &&
    gridSize.width * gridSize.height <= MAX_PATHFINDER_CELLS;

  const fullPath: Coords[] = [];

  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const start = waypoints[i];
    const end = waypoints[i + 1];
    if (!start || !end) continue;

    let segment: Coords[] = [];
    if (usePathfinder) {
      const sFrom = { x: start.x - offsetX, y: start.y - offsetY };
      const sTo = { x: end.x - offsetX, y: end.y - offsetY };
      const startKey = tileKey(start);
      const endKey = tileKey(end);

      const blocked = new Set<string>();
      for (const rawKey of allNodeTiles) {
        if (rawKey === startKey || rawKey === endKey) continue;
        const [rx, ry] = rawKey.split(',').map(Number);
        if (rx !== undefined && ry !== undefined && Number.isInteger(rx) && Number.isInteger(ry)) {
          blocked.add(`${rx - offsetX},${ry - offsetY}`);
        }
      }

      const found = findPath({ gridSize, from: sFrom, to: sTo, blocked });
      const resolved = found.length > 0 ? found : findPath({ gridSize, from: sFrom, to: sTo });
      segment = resolved.map((pt) => ({ x: pt.x + offsetX, y: pt.y + offsetY }));
    }

    if (segment.length === 0) {
      segment = [start, end];
    }

    for (const [segIdx, pt] of segment.entries()) {
      if (i > 0 && segIdx === 0) continue;
      fullPath.push(pt);
    }
  }

  return fullPath;
};

const trimEndpoint = (from: ScreenPoint, to: ScreenPoint, trimDistance: number): ScreenPoint => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len <= trimDistance * 1.2 || len === 0) {
    return to;
  }
  const ratio = (len - trimDistance) / len;
  return {
    x: from.x + dx * ratio,
    y: from.y + dy * ratio
  };
};

const renderArrowPolygon = (
  tip: ScreenPoint,
  from: ScreenPoint,
  color: string,
  size: number
): string => {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return '';
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const baseX = tip.x - ux * size;
  const baseY = tip.y - uy * size;
  const halfWidth = size * 0.48;
  const p1 = { x: tip.x, y: tip.y };
  const p2 = { x: baseX + px * halfWidth, y: baseY + py * halfWidth };
  const p3 = { x: baseX - px * halfWidth, y: baseY - py * halfWidth };
  return `<polygon points="${formatPoints([p1, p2, p3])}" fill="${escapeXml(color)}" />`;
};

/**
 * Resolves the effective icon render scale by combining an optional per-icon baseline
 * (`CustomIcon.scale`) with an optional per-node multiplier (`ViewNode.iconScale`), clamped
 * safely to `[MIN_ICON_SCALE, MAX_ICON_SCALE]`.
 *
 * @param customIconScale - Optional baseline scale stored on `CustomIcon`.
 * @param nodeIconScale - Optional per-node multiplier stored on `ViewNode`.
 * @returns Clamped effective icon scale factor (defaults to `1`).
 */
export const resolveEffectiveIconScale = (
  customIconScale?: number,
  nodeIconScale?: number
): number => {
  const base =
    typeof customIconScale === 'number' && Number.isFinite(customIconScale) ? customIconScale : 1;
  const node =
    typeof nodeIconScale === 'number' && Number.isFinite(nodeIconScale) ? nodeIconScale : 1;
  return Math.max(MIN_ICON_SCALE, Math.min(MAX_ICON_SCALE, base * node));
};

/**
 * Computes the interpolated point along a polyline at normalized arc-length fraction `t`
 * (`0` = start vertex, `0.5` = midpoint, `1` = end vertex).
 *
 * @param points - Ordered screen-space vertices of the polyline.
 * @param t - Normalized fraction along total polyline length (clamped to `[0, 1]`, default `0.5`).
 * @returns Interpolated `ScreenPoint`, or `undefined` when `points` is empty.
 */
export const getPolylinePointAt = (
  points: readonly ScreenPoint[],
  t = 0.5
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

const deriveFallbackGlyph = (name: string): string => {
  const cleaned = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return (cleaned.slice(0, 3) || 'ICO').padEnd(1, ' ');
};

/**
 * Strips basic Markdown syntax from a node description and wraps it into compact
 * display lines suitable for rendering beneath node title pills on the canvas
 * and in headless SVG exports.
 *
 * @param description - Raw optional node description (may contain Markdown).
 * @param maxCharsPerLine - Maximum characters per rendered line (default `28`).
 * @param maxLines - Maximum lines to display before truncating with an ellipsis (default `2`).
 * @returns Array of wrapped plain-text lines (empty when description is blank).
 */
export const formatNodeDescriptionLines = (
  description?: string,
  maxCharsPerLine = 28,
  maxLines = 2
): string[] => {
  if (!description?.trim()) {
    return [];
  }

  const rawLines = description
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s*(?:#{1,6}\s+|>\s+|[-*+]\s+|\d+\.\s+)/, '')
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/__([^_]+)__/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/_([^_]+)_/g, '$1')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((line) => line.length > 0);

  if (rawLines.length === 0) {
    return [];
  }

  const wrapped: string[] = [];
  let truncated = false;

  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx += 1) {
    const words = (rawLines[lineIdx] ?? '').split(' ');
    let current = '';

    for (let wordIdx = 0; wordIdx < words.length; wordIdx += 1) {
      const word = words[wordIdx] ?? '';
      if (!word) continue;

      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= maxCharsPerLine) {
        current = candidate;
      } else {
        if (current) {
          wrapped.push(current);
          if (wrapped.length >= maxLines) {
            truncated = true;
            break;
          }
        }
        if (word.length > maxCharsPerLine) {
          current = `${word.slice(0, Math.max(1, maxCharsPerLine - 1))}…`;
          wrapped.push(current);
          current = '';
          if (wrapped.length >= maxLines) {
            truncated = wordIdx < words.length - 1 || lineIdx < rawLines.length - 1;
            break;
          }
        } else {
          current = word;
        }
      }
    }

    if (wrapped.length >= maxLines) {
      if (lineIdx < rawLines.length - 1) {
        truncated = true;
      }
      break;
    }

    if (current) {
      wrapped.push(current);
      if (wrapped.length >= maxLines) {
        if (lineIdx < rawLines.length - 1) {
          truncated = true;
        }
        break;
      }
    }
  }

  if (truncated && wrapped.length > 0) {
    const lastIdx = wrapped.length - 1;
    const lastLine = wrapped[lastIdx] ?? '';
    if (!lastLine.endsWith('…')) {
      const trimmed =
        lastLine.length >= maxCharsPerLine
          ? lastLine.slice(0, Math.max(1, maxCharsPerLine - 1)).trimEnd()
          : lastLine.trimEnd();
      wrapped[lastIdx] = `${trimmed}…`;
    }
  }

  return wrapped;
};

/** Input parameters for computing a node label and optional elevated stem layout. */
export interface NodeLabelLayoutInput {
  /** Isometric screen Y center of the node base tile. */
  centerY: number;
  /** Half-height of the node's isometric footprint diamond in pixels. */
  activeHalfH: number;
  /** Optional elevated label height above the node footprint (`undefined` or `0` for compact default). */
  labelHeight?: number;
  /** Height of the optional description box in pixels (`0` when no description is shown). */
  descHeight: number;
}

/** Computed vertical coordinates for rendering a node's label pill, description box, and stem. */
export interface NodeLabelLayout {
  /** Whether the label is elevated above the node with a vertical dotted stem. */
  isElevated: boolean;
  /** Baseline Y coordinate for the label title pill. */
  labelY: number;
  /** Top Y coordinate for the optional description box. */
  descTop: number;
  /** Bottom anchor Y coordinate of the vertical dotted stem on the node icon. */
  stemBaseY: number;
  /** Top endpoint Y coordinate of the vertical dotted stem below the label stack. */
  stemTopY: number;
}

/**
 * Computes deterministic vertical placement for a node's title pill, optional description box,
 * and elevated dotted callout stem.
 *
 * @param input - Node center, footprint half-height, optional `labelHeight`, and description height.
 * @returns Vertical coordinates shared between SVG export and interactive canvas layers.
 */
export const computeNodeLabelLayout = ({
  centerY,
  activeHalfH,
  labelHeight,
  descHeight
}: NodeLabelLayoutInput): NodeLabelLayout => {
  const rawLabelHeight = labelHeight ?? 0;
  const isElevated = Number.isFinite(rawLabelHeight) && rawLabelHeight > 0;

  if (!isElevated) {
    const labelY = centerY + activeHalfH + 15;
    const descTop = labelY + 9;
    return {
      isElevated: false,
      labelY,
      descTop,
      stemBaseY: centerY,
      stemTopY: centerY
    };
  }

  const stemBaseY = Math.min(centerY, centerY - activeHalfH * 0.5);
  const labelStackBottomY = centerY - activeHalfH - rawLabelHeight;
  const stemTopY = labelStackBottomY + 2;
  const descTop = labelStackBottomY - descHeight;
  const labelY = descHeight > 0 ? descTop - 9 : labelStackBottomY - 7;

  return {
    isElevated: true,
    labelY,
    descTop,
    stemBaseY,
    stemTopY
  };
};

const renderGridLayer = (view: DiagramView, tileSize: number, gridStroke: string): string => {
  const bounds = getDiagramBounds(view);
  const minX = (bounds?.minX ?? -4) - 2;
  const maxX = (bounds?.maxX ?? 4) + 2;
  const minY = (bounds?.minY ?? -4) - 2;
  const maxY = (bounds?.maxY ?? 4) + 2;

  const lines: string[] = [];
  for (let x = minX; x <= maxX + 1; x += 1) {
    const p1 = isoToScreen({ x: x - 0.5, y: minY - 0.5 }, tileSize);
    const p2 = isoToScreen({ x: x - 0.5, y: maxY + 0.5 }, tileSize);
    lines.push(`<line x1="${fmt(p1.x)}" y1="${fmt(p1.y)}" x2="${fmt(p2.x)}" y2="${fmt(p2.y)}" />`);
  }
  for (let y = minY; y <= maxY + 1; y += 1) {
    const p1 = isoToScreen({ x: minX - 0.5, y: y - 0.5 }, tileSize);
    const p2 = isoToScreen({ x: maxX + 0.5, y: y - 0.5 }, tileSize);
    lines.push(`<line x1="${fmt(p1.x)}" y1="${fmt(p1.y)}" x2="${fmt(p2.x)}" y2="${fmt(p2.y)}" />`);
  }

  return `<g class="grid" stroke="${escapeXml(gridStroke)}" stroke-width="1" opacity="0.7">${lines.join('')}</g>`;
};

/**
 * Renders a `DiagramDocument` into a crisp, deterministic, standalone isometric vector SVG string
 * with zero DOM dependencies and strict XML escaping for XSS safety.
 *
 * @param document - Source diagram document to render.
 * @param options - Optional rendering controls (`viewId`, `theme`, `showGrid`, `padding`, `tileSize`, `background`).
 * @returns Well-formed standalone SVG markup.
 * @throws {Error} When the requested `viewId` does not exist in `document.views`.
 */
export const exportDiagramToSvg = (
  document: DiagramDocument,
  options: SvgExportOptions = {}
): string => {
  const view = options.viewId
    ? document.views.find((v) => v.id === options.viewId)
    : document.views[0];
  if (!view) {
    throw new Error(`View "${options.viewId ?? 'default'}" not found.`);
  }

  const theme = options.theme ?? 'light';
  const palette = theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
  const background = options.background ?? palette.background;
  const padding = Math.max(0, options.padding ?? 48);
  const tileSize = Math.max(24, options.tileSize ?? DEFAULT_TILE_SIZE);
  const halfW = tileSize / 2;
  const halfH = tileSize / 4;
  const showGrid = options.showGrid ?? false;
  const projectFlatIcons = options.projectFlatIcons ?? true;
  const showNodeDescriptions = options.showNodeDescriptions ?? true;
  const title = escapeXml(document.title);

  const colorMap = new Map<string, string>(document.colors.map((c) => [c.id, c.value]));
  const overlayMap = new Map<string, OverlayNetwork>(document.overlays.map((o) => [o.id, o]));
  const itemMap = new Map<string, NodeItem>(document.items.map((item) => [item.id, item]));
  const customIconMap = new Map<string, CustomIcon>(
    document.customIcons.map((icon) => [icon.id, icon])
  );
  const nodeTileMap = new Map<string, Coords>(view.items.map((vi) => [vi.id, vi.tile]));
  const allNodeTiles = new Set<string>(view.items.map((vi) => tileKey(vi.tile)));

  const anchorTileMap = new Map<string, Coords>();
  for (const conn of view.connectors) {
    for (const anchor of conn.anchors) {
      if (anchor.ref.tile) {
        anchorTileMap.set(anchor.id, anchor.ref.tile);
      } else if (anchor.ref.item) {
        const tile = nodeTileMap.get(anchor.ref.item);
        if (tile) anchorTileMap.set(anchor.id, tile);
      }
    }
  }

  const acc = createBoundsAccumulator();

  // 1. Precompute Zones
  const zoneMarkup: string[] = [];
  for (const zone of view.zones) {
    const { from, to } = normalizeBounds(zone.from, zone.to);
    const topCenter = isoToScreen(from, tileSize);
    const rightCenter = isoToScreen({ x: to.x, y: from.y }, tileSize);
    const bottomCenter = isoToScreen(to, tileSize);
    const leftCenter = isoToScreen({ x: from.x, y: to.y }, tileSize);

    const corners: ScreenPoint[] = [
      { x: topCenter.x, y: topCenter.y - halfH },
      { x: rightCenter.x + halfW, y: rightCenter.y },
      { x: bottomCenter.x, y: bottomCenter.y + halfH },
      { x: leftCenter.x - halfW, y: leftCenter.y }
    ];
    for (const corner of corners) {
      includePoint(acc, corner.x, corner.y);
    }

    const zoneColor = resolveColor(zone.color, colorMap, palette.defaultZoneColor);
    const topVertex = corners[0];
    const rightVertex = corners[1];
    const bottomVertex = corners[2];
    const leftVertex = corners[3];
    let labelSvg = '';
    if (zone.label && zone.label.trim().length > 0 && topVertex) {
      // Match live ZoneLayer isometric-aligned corner label rendering 1-to-1.
      const approxLen = zone.label.length * 7.2 + 18;
      includePoint(acc, topVertex.x, topVertex.y);
      includePoint(acc, topVertex.x + approxLen * 0.86, topVertex.y + 10 + approxLen * 0.43);
      labelSvg =
        `<g transform="matrix(0.86, 0.43, -0.86, 0.43, ${fmt(topVertex.x)}, ${fmt(topVertex.y + 10)})">` +
        `<text x="12" y="10" font-family="Roboto, system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" letter-spacing="0.04em" fill="${escapeXml(zoneColor)}">${escapeXml(zone.label)}</text>` +
        '</g>';
    }

    let networkBadgeSvg = '';
    const networkBadge = formatZoneNetworkBadge(zone.network);
    if (networkBadge && topVertex && rightVertex && bottomVertex && leftVertex) {
      // Keep positive determinant (0.86*0.43 - (-0.43)*0.86 > 0) on every edge so text stays upright.
      const edge: ZoneNetworkBadgeEdge = zone.network?.badgeEdge ?? 'bottom-right';
      let midX: number;
      let midY: number;
      let a: number;
      let b: number;
      let c: number;
      let d: number;
      let textY: number;
      switch (edge) {
        case 'bottom-left':
          midX = (leftVertex.x + bottomVertex.x) / 2;
          midY = (leftVertex.y + bottomVertex.y) / 2;
          a = 0.86;
          b = 0.43;
          c = -0.86;
          d = 0.43;
          textY = -7;
          break;
        case 'top-left':
          midX = (leftVertex.x + topVertex.x) / 2;
          midY = (leftVertex.y + topVertex.y) / 2;
          a = 0.86;
          b = -0.43;
          c = 0.86;
          d = 0.43;
          textY = 14;
          break;
        case 'top-right':
          midX = (topVertex.x + rightVertex.x) / 2;
          midY = (topVertex.y + rightVertex.y) / 2;
          a = 0.86;
          b = 0.43;
          c = -0.86;
          d = 0.43;
          textY = 14;
          break;
        default:
          midX = (bottomVertex.x + rightVertex.x) / 2;
          midY = (bottomVertex.y + rightVertex.y) / 2;
          a = 0.86;
          b = -0.43;
          c = 0.86;
          d = 0.43;
          textY = -7;
          break;
      }
      const pillWidth = networkBadge.length * 6.6 + 14;
      const pillHeight = 15;
      const pillY = textY - 11;
      const halfApproxLen = pillWidth / 2 + 1;
      const topLocalY = pillY - 1;
      const bottomLocalY = pillY + pillHeight + 1;
      for (const lx of [-halfApproxLen, halfApproxLen]) {
        for (const ly of [topLocalY, bottomLocalY]) {
          includePoint(acc, midX + a * lx + c * ly, midY + b * lx + d * ly);
        }
      }
      networkBadgeSvg =
        `<g class="zone-network-badge" data-network-badge="${escapeXml(networkBadge)}" transform="matrix(${a}, ${b}, ${c}, ${d}, ${fmt(midX)}, ${fmt(midY)})">` +
        `<rect x="${fmt(-pillWidth / 2)}" y="${fmt(pillY)}" width="${fmt(pillWidth)}" height="${pillHeight}" rx="4" fill="${escapeXml(palette.labelBg)}" fill-opacity="0.78" stroke="${escapeXml(zoneColor)}" stroke-opacity="0.35" stroke-width="0.9" />` +
        `<text x="0" y="${textY}" text-anchor="middle" data-badge-edge="${edge}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10.5" font-weight="600" letter-spacing="0.02em" fill="${escapeXml(zoneColor)}">${escapeXml(networkBadge)}</text>` +
        '</g>';
    }

    zoneMarkup.push(
      `<g class="zone" data-zone-id="${escapeXml(zone.id)}">` +
        `<polygon points="${formatPoints(corners)}" fill="${escapeXml(zoneColor)}" fill-opacity="0.12" stroke="${escapeXml(zoneColor)}" stroke-width="1.75" stroke-linejoin="round" />` +
        labelSvg +
        networkBadgeSvg +
        '</g>'
    );
  }

  // 2. Precompute Routed Connectors (lines & arrows; label pills render in a top overlay after nodes)
  const diagramBounds = getDiagramBounds(view) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const connectorMarkup: string[] = [];
  const connectorLabelCandidates: Array<ConnectorLabelCandidate & { color: string }> = [];

  for (const conn of view.connectors) {
    const waypoints = resolveConnectorTiles(conn, nodeTileMap, anchorTileMap);
    if (waypoints.length < 2) continue;

    const routedTiles = routeConnectorTiles(waypoints, allNodeTiles, diagramBounds);
    if (routedTiles.length < 2) continue;

    const screenPts = routedTiles.map((tile) => isoToScreen(tile, tileSize));
    const firstAnchor = conn.anchors[0];
    const lastAnchor = conn.anchors[conn.anchors.length - 1];
    const trimDist = tileSize * 0.24;

    if (screenPts.length >= 2) {
      const p0 = screenPts[0];
      const p1 = screenPts[1];
      if (firstAnchor?.ref.item && p0 && p1) {
        screenPts[0] = trimEndpoint(p1, p0, trimDist);
      }
      const pn = screenPts[screenPts.length - 1];
      const prev = screenPts[screenPts.length - 2];
      if (lastAnchor?.ref.item && pn && prev) {
        screenPts[screenPts.length - 1] = trimEndpoint(prev, pn, trimDist);
      }
    }

    for (const pt of screenPts) {
      includePoint(acc, pt.x, pt.y);
    }

    const connColor = resolveColor(conn.color, colorMap, palette.defaultConnectorColor);
    const strokeWidth = Math.max(1.5, Math.min(8, conn.width * 0.28));
    const isAnimated = conn.animated === true;
    let dashAttr = '';
    if (conn.style === 'DASHED') dashAttr = ' stroke-dasharray="10 6"';
    else if (conn.style === 'DOTTED') dashAttr = ' stroke-dasharray="3 5"';

    const arrowSize = Math.max(8, strokeWidth * 2.8);
    let arrowsSvg = '';
    const startPt = screenPts[0];
    const secondPt = screenPts[1];
    const endPt = screenPts[screenPts.length - 1];
    const beforeEndPt = screenPts[screenPts.length - 2];

    if (
      (conn.direction === 'FORWARD' || conn.direction === 'BIDIRECTIONAL') &&
      endPt &&
      beforeEndPt
    ) {
      arrowsSvg += renderArrowPolygon(endPt, beforeEndPt, connColor, arrowSize);
    }
    if (
      (conn.direction === 'BACKWARD' || conn.direction === 'BIDIRECTIONAL') &&
      startPt &&
      secondPt
    ) {
      arrowsSvg += renderArrowPolygon(startPt, secondPt, connColor, arrowSize);
    }

    const trimmedDesc = conn.description?.trim() ?? '';
    const trimmedSpeed = conn.speed?.trim() ?? '';
    const labelText = [trimmedDesc, trimmedSpeed].filter(Boolean).join(' · ');
    if (labelText.length > 0) {
      const endpointNodeIds = conn.anchors
        .map((anchor) => anchor.ref.item)
        .filter((id): id is string => typeof id === 'string');
      connectorLabelCandidates.push({
        id: conn.id,
        text: labelText,
        points: screenPts,
        ...(conn.labelPosition !== undefined ? { explicitPosition: conn.labelPosition } : {}),
        ...(endpointNodeIds.length > 0 ? { endpointNodeIds } : {}),
        color: connColor
      });
    }

    const ptsStr = formatPoints(screenPts);
    const flowClass =
      conn.direction === 'BACKWARD' ? 'connector-flow-backward' : 'connector-flow-forward';
    let strokeSvg: string;
    if (isAnimated && conn.style === 'SOLID') {
      strokeSvg =
        `<polyline points="${ptsStr}" fill="none" stroke="${escapeXml(connColor)}" stroke-opacity="0.28" stroke-width="${fmt(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round" />` +
        `<polyline class="${flowClass}" points="${ptsStr}" fill="none" stroke="${escapeXml(connColor)}" stroke-width="${fmt(strokeWidth)}" stroke-dasharray="10 6" stroke-linecap="round" stroke-linejoin="round" />`;
    } else if (isAnimated) {
      strokeSvg = `<polyline class="${flowClass}" points="${ptsStr}" fill="none" stroke="${escapeXml(connColor)}" stroke-width="${fmt(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} />`;
    } else {
      strokeSvg = `<polyline points="${ptsStr}" fill="none" stroke="${escapeXml(connColor)}" stroke-width="${fmt(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} />`;
    }

    const animatedAttr = isAnimated ? ' data-animated="true"' : '';
    const categoryAttr = conn.category ? ` data-category="${escapeXml(conn.category)}"` : '';
    const speedAttr = trimmedSpeed ? ` data-speed="${escapeXml(trimmedSpeed)}"` : '';
    connectorMarkup.push(
      `<g class="connector" data-connector-id="${escapeXml(conn.id)}" data-style="${escapeXml(conn.style)}" data-direction="${escapeXml(conn.direction)}"${animatedAttr}${categoryAttr}${speedAttr}>` +
        strokeSvg +
        arrowsSvg +
        '</g>'
    );
  }

  // 3. Precompute Depth-Sorted Isometric Nodes
  const sortedNodes = [...view.items].sort((a, b) => {
    const depthDiff = a.tile.x + a.tile.y - (b.tile.x + b.tile.y);
    if (depthDiff !== 0) return depthDiff;
    if (a.tile.x !== b.tile.x) return a.tile.x - b.tile.x;
    return a.id.localeCompare(b.id);
  });

  const blockHalfW = halfW * 0.62;
  const blockHalfH = halfH * 0.62;
  const tileHalfW = halfW * 0.72;
  const tileHalfH = halfH * 0.72;
  const extrudeH = tileSize * 0.34;
  const plinthH = tileSize * 0.14;
  const nodeMarkup: string[] = [];
  const nodeObstacles: LabelBounds[] = [];

  for (const viewNode of sortedNodes) {
    const item = itemMap.get(viewNode.id);
    const label = item?.name ?? viewNode.id;
    const iconId = item?.icon ?? 'core:server';
    const coreIcon = getCoreIcon(iconId);
    const coreIconUrl = coreIcon ? getCoreIconDataUrl(coreIcon.id) : undefined;
    const customIcon = coreIcon ? undefined : customIconMap.get(iconId);
    const hasValidCustomImage = Boolean(
      customIcon && SAFE_DATA_IMAGE_URL_REGEX.test(customIcon.url.trim())
    );
    const isFlatCustomIcon =
      projectFlatIcons && hasValidCustomImage && customIcon?.isIsometric === false;

    const accentColor = coreIcon?.accentColor ?? palette.defaultNodeAccent;
    const topFill = accentColor;
    const leftFill = shadeHexColor(accentColor, 0.82);
    const rightFill = shadeHexColor(accentColor, 0.64);
    const strokeColor = shadeHexColor(accentColor, 0.48);

    const c = isoToScreen(viewNode.tile, tileSize);
    const iconScale = resolveEffectiveIconScale(customIcon?.scale, viewNode.iconScale);
    const scaledBlockHalfW = blockHalfW * iconScale;
    const scaledBlockHalfH = blockHalfH * iconScale;
    const scaledTileHalfW = tileHalfW * iconScale;
    const scaledTileHalfH = tileHalfH * iconScale;
    const scaledExtrudeH = extrudeH * iconScale;
    const scaledPlinthH = plinthH * iconScale;

    const baseHalfH = isFlatCustomIcon ? tileHalfH : blockHalfH;
    const activeHalfW = isFlatCustomIcon ? scaledTileHalfW : scaledBlockHalfW;
    const activeHalfH = isFlatCustomIcon ? scaledTileHalfH : scaledBlockHalfH;
    const activeExtrude = isFlatCustomIcon ? scaledPlinthH : scaledExtrudeH;

    // Base diamond corners
    const bRight = { x: c.x + activeHalfW, y: c.y };
    const bBottom = { x: c.x, y: c.y + activeHalfH };
    const bLeft = { x: c.x - activeHalfW, y: c.y };

    // Top diamond corners (shifted up by block or plinth height)
    const tTop = { x: c.x, y: c.y - activeHalfH - activeExtrude };
    const tRight = { x: c.x + activeHalfW, y: c.y - activeExtrude };
    const tBottom = { x: c.x, y: c.y + activeHalfH - activeExtrude };
    const tLeft = { x: c.x - activeHalfW, y: c.y - activeExtrude };

    const leftFace = formatPoints([tLeft, tBottom, bBottom, bLeft]);
    const rightFace = formatPoints([tBottom, tRight, bRight, bBottom]);
    const topFace = formatPoints([tTop, tRight, tBottom, tLeft]);

    let bodySvg: string;
    if (coreIcon && coreIconUrl) {
      const coreIsoSize = tileSize * 0.86 * iconScale;
      const imgTop = c.y - coreIsoSize * 0.72;
      includePoint(acc, c.x - coreIsoSize / 2, imgTop);
      includePoint(acc, c.x + coreIsoSize / 2, imgTop + coreIsoSize);
      nodeObstacles.push({
        x: c.x - coreIsoSize * 0.44,
        y: imgTop + coreIsoSize * 0.08,
        width: coreIsoSize * 0.88,
        height: coreIsoSize * 0.84,
        nodeId: viewNode.id
      });
      bodySvg = `<image href="${escapeXml(coreIconUrl)}" x="${fmt(c.x - coreIsoSize / 2)}" y="${fmt(imgTop)}" width="${fmt(coreIsoSize)}" height="${fmt(coreIsoSize)}" preserveAspectRatio="xMidYMid meet" />`;
    } else if (hasValidCustomImage && customIcon && isFlatCustomIcon) {
      const flatBadgeSize = scaledTileHalfW * 1.24;
      includePoint(acc, bLeft.x, tTop.y);
      includePoint(acc, bRight.x, bBottom.y);
      nodeObstacles.push({
        x: bLeft.x,
        y: tTop.y,
        width: bRight.x - bLeft.x,
        height: bBottom.y - tTop.y,
        nodeId: viewNode.id
      });
      bodySvg =
        `<polygon points="${leftFace}" fill="#cbd5e1" stroke="#64748b" stroke-width="1.1" stroke-linejoin="round" />` +
        `<polygon points="${rightFace}" fill="#94a3b8" stroke="#64748b" stroke-width="1.1" stroke-linejoin="round" />` +
        `<polygon points="${topFace}" fill="#f8fafc" stroke="#64748b" stroke-width="1.1" stroke-linejoin="round" />` +
        `<g transform="translate(${fmt(c.x)}, ${fmt(c.y - scaledPlinthH)}) matrix(0.5, 0.25, -0.5, 0.25, 0, 0)">` +
        `<image href="${escapeXml(customIcon.url.trim())}" x="${fmt(-flatBadgeSize / 2)}" y="${fmt(-flatBadgeSize / 2)}" width="${fmt(flatBadgeSize)}" height="${fmt(flatBadgeSize)}" preserveAspectRatio="xMidYMid meet" />` +
        '</g>';
    } else if (hasValidCustomImage && customIcon) {
      const customIsoSize = tileSize * 0.74 * iconScale;
      const imgTop = c.y - customIsoSize * 0.72;
      const shadowPoints = formatPoints([
        { x: c.x, y: c.y - scaledBlockHalfH * 0.92 + 3 },
        { x: c.x + scaledBlockHalfW * 0.92, y: c.y + 3 },
        { x: c.x, y: c.y + scaledBlockHalfH * 0.92 + 3 },
        { x: c.x - scaledBlockHalfW * 0.92, y: c.y + 3 }
      ]);
      includePoint(acc, Math.min(bLeft.x, c.x - customIsoSize / 2), Math.min(tTop.y, imgTop));
      includePoint(acc, Math.max(bRight.x, c.x + customIsoSize / 2), bBottom.y);
      nodeObstacles.push({
        x: c.x - customIsoSize / 2,
        y: imgTop,
        width: customIsoSize,
        height: customIsoSize,
        nodeId: viewNode.id
      });
      bodySvg =
        `<polygon points="${shadowPoints}" fill="#0f172a" fill-opacity="0.14" />` +
        `<image href="${escapeXml(customIcon.url.trim())}" x="${fmt(c.x - customIsoSize / 2)}" y="${fmt(imgTop)}" width="${fmt(customIsoSize)}" height="${fmt(customIsoSize)}" preserveAspectRatio="xMidYMid meet" />`;
    } else {
      includePoint(acc, bLeft.x, tTop.y);
      includePoint(acc, bRight.x, bBottom.y);
      nodeObstacles.push({
        x: bLeft.x,
        y: tTop.y,
        width: bRight.x - bLeft.x,
        height: bBottom.y - tTop.y,
        nodeId: viewNode.id
      });
      const glyph = coreIcon?.glyph ?? deriveFallbackGlyph(customIcon?.name ?? label);
      bodySvg =
        `<polygon points="${leftFace}" fill="${escapeXml(leftFill)}" stroke="${escapeXml(strokeColor)}" stroke-width="1.2" stroke-linejoin="round" />` +
        `<polygon points="${rightFace}" fill="${escapeXml(rightFill)}" stroke="${escapeXml(strokeColor)}" stroke-width="1.2" stroke-linejoin="round" />` +
        `<polygon points="${topFace}" fill="${escapeXml(topFill)}" stroke="${escapeXml(strokeColor)}" stroke-width="1.2" stroke-linejoin="round" />` +
        `<text x="${fmt(c.x)}" y="${fmt(c.y - scaledExtrudeH + 3.5)}" text-anchor="middle" font-family="Roboto, system-ui, -apple-system, sans-serif" font-size="${fmt(Math.max(8, tileSize * 0.11 * iconScale))}" font-weight="700" fill="#ffffff">${escapeXml(glyph)}</text>`;
    }

    const subLabelText = [item?.ip?.trim(), item?.subtitle?.trim()]
      .filter((v): v is string => Boolean(v))
      .join(' · ');
    const subLabelHeight = subLabelText.length > 0 ? 14 : 0;

    const descLines = showNodeDescriptions ? formatNodeDescriptionLines(item?.description) : [];
    const descLineHeight = 11.5;
    const descHeight = descLines.length > 0 ? descLines.length * descLineHeight + 6 : 0;
    const stackBelowPillHeight =
      subLabelHeight + (subLabelHeight > 0 && descHeight > 0 ? 3 : 0) + descHeight;
    const labelAnchorHalfH = Math.max(baseHalfH * 0.85, activeHalfH);
    const labelLayout = computeNodeLabelLayout({
      centerY: c.y,
      activeHalfH: labelAnchorHalfH,
      labelHeight: viewNode.labelHeight,
      descHeight: stackBelowPillHeight
    });
    const { labelY, descTop, isElevated, stemBaseY, stemTopY } = labelLayout;

    const pillWidth = Math.max(46, label.length * 6.9 + 16);
    includePoint(acc, c.x - pillWidth / 2, labelY - 12);
    includePoint(acc, c.x + pillWidth / 2, labelY + 10);
    nodeObstacles.push({
      x: c.x - pillWidth / 2,
      y: labelY - 11,
      width: pillWidth,
      height: 18,
      nodeId: viewNode.id
    });
    if (isElevated) {
      includePoint(acc, c.x, stemBaseY);
      includePoint(acc, c.x, stemTopY);
    }

    let subLabelSvg = '';
    if (subLabelText.length > 0) {
      const subWidth = Math.max(40, Math.min(200, subLabelText.length * 5.8 + 12));
      includePoint(acc, c.x - subWidth / 2, descTop);
      includePoint(acc, c.x + subWidth / 2, descTop + subLabelHeight);
      nodeObstacles.push({
        x: c.x - subWidth / 2,
        y: descTop,
        width: subWidth,
        height: subLabelHeight,
        nodeId: viewNode.id
      });
      subLabelSvg =
        `<g class="node-sublabel">` +
        `<rect x="${fmt(c.x - subWidth / 2)}" y="${fmt(descTop)}" width="${fmt(subWidth)}" height="${fmt(subLabelHeight)}" rx="3.5" fill="${escapeXml(palette.labelBg)}" fill-opacity="0.88" stroke="${escapeXml(palette.labelBorder)}" stroke-opacity="0.7" stroke-width="0.75" />` +
        `<text x="${fmt(c.x)}" y="${fmt(descTop + 10)}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9" font-weight="500" fill="${escapeXml(palette.textSecondary)}">${escapeXml(subLabelText)}</text>` +
        '</g>';
    }

    let descSvg = '';
    if (descLines.length > 0) {
      const descBoxTop = subLabelHeight > 0 ? descTop + subLabelHeight + 3 : descTop;
      const maxDescChars = Math.max(...descLines.map((line) => line.length));
      const descWidth = Math.max(pillWidth, Math.min(184, maxDescChars * 5.6 + 14));
      includePoint(acc, c.x - descWidth / 2, descBoxTop);
      includePoint(acc, c.x + descWidth / 2, descBoxTop + descHeight);
      nodeObstacles.push({
        x: c.x - descWidth / 2,
        y: descBoxTop,
        width: descWidth,
        height: descHeight,
        nodeId: viewNode.id
      });

      const descTexts = descLines
        .map(
          (line, idx) =>
            `<text x="${fmt(c.x)}" y="${fmt(descBoxTop + 11.5 + idx * descLineHeight)}" text-anchor="middle" font-family="Roboto, system-ui, -apple-system, sans-serif" font-size="9.5" font-weight="400" fill="${escapeXml(palette.textSecondary)}">${escapeXml(line)}</text>`
        )
        .join('');

      descSvg =
        `<g class="node-description">` +
        `<rect x="${fmt(c.x - descWidth / 2)}" y="${fmt(descBoxTop)}" width="${fmt(descWidth)}" height="${fmt(descHeight)}" rx="4" fill="${escapeXml(palette.labelBg)}" fill-opacity="0.86" stroke="${escapeXml(palette.labelBorder)}" stroke-opacity="0.7" stroke-width="0.8" />` +
        descTexts +
        '</g>';
    }

    const memberOverlays = (item?.overlays ?? [])
      .map((overlayId) => overlayMap.get(overlayId))
      .filter((overlay): overlay is OverlayNetwork => Boolean(overlay));
    let overlayDotsSvg = '';
    if (memberOverlays.length > 0) {
      const dotRadius = 3.2;
      const dotStep = 8;
      const dots = memberOverlays
        .map((overlay, idx) => {
          const cx = c.x + pillWidth / 2 - 4 - idx * dotStep;
          const cy = labelY - 11;
          includePoint(acc, cx - dotRadius - 1, cy - dotRadius - 1);
          includePoint(acc, cx + dotRadius + 1, cy + dotRadius + 1);
          const dotColor = resolveColor(overlay.color, colorMap, '#6366f1');
          return `<circle data-overlay-id="${escapeXml(overlay.id)}" cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(dotRadius)}" fill="${escapeXml(dotColor)}" stroke="${escapeXml(palette.labelBg)}" stroke-width="1.2" />`;
        })
        .join('');
      overlayDotsSvg = `<g class="node-overlays">${dots}</g>`;
    }

    const stemSvg = isElevated
      ? `<line data-label-stem="true" x1="${fmt(c.x)}" y1="${fmt(stemBaseY)}" x2="${fmt(c.x)}" y2="${fmt(stemTopY)}" stroke="${escapeXml(palette.textSecondary)}" stroke-opacity="0.65" stroke-width="2" stroke-linecap="round" stroke-dasharray="0 5.5" />` +
        `<circle cx="${fmt(c.x)}" cy="${fmt(stemBaseY)}" r="2.2" fill="${escapeXml(palette.textSecondary)}" fill-opacity="0.7" />`
      : '';

    const coreMetaAttrs = coreIcon
      ? ` data-core-icon="${escapeXml(coreIcon.id)}" data-icon-glyph="${escapeXml(coreIcon.glyph)}"`
      : '';
    const scaleMetaAttr = iconScale !== 1 ? ` data-icon-scale="${fmt(iconScale)}"` : '';

    nodeMarkup.push(
      `<g class="node" data-node-id="${escapeXml(viewNode.id)}"${coreMetaAttrs}${scaleMetaAttr}>` +
        bodySvg +
        stemSvg +
        `<rect x="${fmt(c.x - pillWidth / 2)}" y="${fmt(labelY - 11)}" width="${fmt(pillWidth)}" height="18" rx="5" fill="${escapeXml(palette.labelBg)}" fill-opacity="0.94" stroke="${escapeXml(palette.labelBorder)}" stroke-width="1" />` +
        `<text x="${fmt(c.x)}" y="${fmt(labelY + 2)}" text-anchor="middle" font-family="Roboto, system-ui, -apple-system, sans-serif" font-size="11" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(label)}</text>` +
        overlayDotsSvg +
        subLabelSvg +
        descSvg +
        '</g>'
    );
  }

  // 3b. Resolve & render Connector Label Overlay above nodes with collision avoidance
  const connectorLabelColorMap = new Map<string, { text: string; color: string }>(
    connectorLabelCandidates.map((item) => [item.id, { text: item.text, color: item.color }])
  );
  const resolvedConnectorLabels = resolveConnectorLabelPlacements(
    connectorLabelCandidates,
    nodeObstacles
  );
  const connectorLabelMarkup: string[] = [];
  for (const resolved of resolvedConnectorLabels) {
    const meta = connectorLabelColorMap.get(resolved.id);
    if (!meta) continue;
    const { point, width, height, position } = resolved;
    includePoint(acc, point.x - width / 2, point.y - height / 2 - 2);
    includePoint(acc, point.x + width / 2, point.y + height / 2 + 2);
    connectorLabelMarkup.push(
      `<g class="connector-label" data-connector-id="${escapeXml(resolved.id)}" data-label-position="${fmt(position)}">` +
        `<rect x="${fmt(point.x - width / 2)}" y="${fmt(point.y - height / 2)}" width="${fmt(width)}" height="${fmt(height)}" rx="8.5" fill="${escapeXml(palette.labelBg)}" stroke="${escapeXml(meta.color)}" stroke-width="1" />` +
        `<text x="${fmt(point.x)}" y="${fmt(point.y + 3.5)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="10" font-weight="500" fill="${escapeXml(palette.textPrimary)}">${escapeXml(meta.text)}</text>` +
        '</g>'
    );
  }

  // 4. Precompute Text Boxes
  const textBoxMarkup: string[] = [];
  for (const tb of view.textBoxes) {
    const center = isoToScreen(tb.tile, tileSize);
    const fontSize = Math.max(10, Math.min(48, tb.fontSize));
    const boxWidth = Math.max(52, tb.content.length * (fontSize * 0.58) + 20);
    const boxHeight = fontSize + 14;
    const x = center.x - boxWidth / 2;
    const y = center.y - boxHeight / 2;

    includePoint(acc, x, y);
    includePoint(acc, x + boxWidth, y + boxHeight);

    textBoxMarkup.push(
      `<g class="text-box" data-textbox-id="${escapeXml(tb.id)}" data-orientation="${escapeXml(tb.orientation)}">` +
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(boxWidth)}" height="${fmt(boxHeight)}" rx="6" fill="${escapeXml(palette.textBoxBg)}" fill-opacity="0.95" stroke="${escapeXml(palette.textBoxBorder)}" stroke-width="1.2" />` +
        `<text x="${fmt(center.x)}" y="${fmt(center.y + fontSize * 0.35)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="${fmt(fontSize)}" font-weight="600" fill="${escapeXml(palette.textPrimary)}">${escapeXml(tb.content)}</text>` +
        '</g>'
    );
  }

  // 5. Compact overlay legend when overlays exist
  let overlayLegendSvg = '';
  if (document.overlays.length > 0) {
    const legendX = acc.hasPoints ? acc.minX : 24;
    const legendY = acc.hasPoints ? acc.maxY + 18 : 24;
    const legendPadX = 10;
    const legendItemGap = 14;
    const legendHeight = 24;
    let cursorX = legendX + legendPadX;
    const entryMarkup: string[] = [];

    for (const overlay of document.overlays) {
      const dotColor = resolveColor(overlay.color, colorMap, '#6366f1');
      const labelText = overlay.cidr?.trim()
        ? `${overlay.name} (${overlay.cidr.trim()})`
        : overlay.name;
      const dotX = cursorX + 4;
      const centerY = legendY + legendHeight / 2;
      entryMarkup.push(
        `<g data-overlay-legend-id="${escapeXml(overlay.id)}">` +
          `<circle cx="${fmt(dotX)}" cy="${fmt(centerY)}" r="3.5" fill="${escapeXml(dotColor)}" />` +
          `<text x="${fmt(dotX + 8)}" y="${fmt(centerY + 3.5)}" font-family="Roboto, system-ui, -apple-system, sans-serif" font-size="10" font-weight="500" fill="${escapeXml(palette.textPrimary)}">${escapeXml(labelText)}</text>` +
          '</g>'
      );
      cursorX += 12 + labelText.length * 6 + legendItemGap;
    }

    const legendWidth = Math.max(80, cursorX - legendItemGap + legendPadX - legendX);
    includePoint(acc, legendX, legendY);
    includePoint(acc, legendX + legendWidth, legendY + legendHeight);

    overlayLegendSvg =
      `<g class="overlay-legend">` +
      `<rect x="${fmt(legendX)}" y="${fmt(legendY)}" width="${fmt(legendWidth)}" height="${fmt(legendHeight)}" rx="6" fill="${escapeXml(palette.labelBg)}" fill-opacity="0.92" stroke="${escapeXml(palette.labelBorder)}" stroke-width="1" />` +
      entryMarkup.join('') +
      '</g>';
  }

  const vx = acc.hasPoints ? acc.minX - padding : 0;
  const vy = acc.hasPoints ? acc.minY - padding : 0;
  const vw = acc.hasPoints ? Math.max(100, acc.maxX - acc.minX + padding * 2) : 800;
  const vh = acc.hasPoints ? Math.max(100, acc.maxY - acc.minY + padding * 2) : 600;

  const gridSvg = showGrid ? renderGridLayer(view, tileSize, palette.gridStroke) : '';
  const hasAnimatedConnectors = view.connectors.some((conn) => conn.animated === true);
  const animatedStyleSvg = hasAnimatedConnectors
    ? '<style>' +
      '@keyframes draftcube-flow-forward{from{stroke-dashoffset:0}to{stroke-dashoffset:-32}}' +
      '@keyframes draftcube-flow-backward{from{stroke-dashoffset:0}to{stroke-dashoffset:32}}' +
      '.connector-flow-forward{animation:draftcube-flow-forward 1.1s linear infinite}' +
      '.connector-flow-backward{animation:draftcube-flow-backward 1.1s linear infinite}' +
      '@media (prefers-reduced-motion:reduce){.connector-flow-forward,.connector-flow-backward{animation:none}}' +
      '</style>'
    : '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(vx)} ${fmt(vy)} ${fmt(vw)} ${fmt(vh)}" width="${fmt(vw)}" height="${fmt(vh)}" role="img" aria-label="${title}" data-theme="${escapeXml(theme)}">` +
    `<title>${title}</title>` +
    animatedStyleSvg +
    `<rect x="${fmt(vx)}" y="${fmt(vy)}" width="${fmt(vw)}" height="${fmt(vh)}" fill="${escapeXml(background)}" />` +
    gridSvg +
    `<g class="zones">${zoneMarkup.join('')}</g>` +
    `<g class="connectors">${connectorMarkup.join('')}</g>` +
    `<g class="nodes">${nodeMarkup.join('')}</g>` +
    `<g class="connector-labels">${connectorLabelMarkup.join('')}</g>` +
    `<g class="text-boxes">${textBoxMarkup.join('')}</g>` +
    overlayLegendSvg +
    '</svg>'
  );
};
