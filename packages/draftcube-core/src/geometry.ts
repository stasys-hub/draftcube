import type { Coords, DiagramView, Size, Zone } from './schema/diagram.js';

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const DEFAULT_TILE_SIZE = 100;

/**
 * Projects integer isometric tile coordinates into 2D screen space.
 * Uses the standard 2:1 dimetric projection where +x moves down-right and +y moves down-left.
 *
 * @param tile - Integer isometric grid coordinates.
 * @param tileSize - Full horizontal width of one isometric tile in screen units.
 * @returns Center point of the tile in 2D screen space.
 */
export const isoToScreen = (tile: Coords, tileSize: number = DEFAULT_TILE_SIZE): ScreenPoint => {
  const halfW = tileSize / 2;
  const halfH = tileSize / 4;
  return {
    x: (tile.x - tile.y) * halfW,
    y: (tile.x + tile.y) * halfH
  };
};

/**
 * Unprojects 2D screen coordinates back to the nearest integer isometric tile.
 *
 * @param point - Point in 2D screen space.
 * @param tileSize - Full horizontal width of one isometric tile in screen units.
 * @returns Nearest integer isometric grid coordinates.
 */
export const screenToIso = (point: ScreenPoint, tileSize: number = DEFAULT_TILE_SIZE): Coords => {
  const halfW = tileSize / 2;
  const halfH = tileSize / 4;
  const x = Math.round((point.x / halfW + point.y / halfH) / 2);
  const y = Math.round((point.y / halfH - point.x / halfW) / 2);
  return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y };
};

/**
 * Normalizes any two opposite rectangle/zone corners into sorted `{ from, to }`.
 *
 * @param a - First corner coordinate.
 * @param b - Opposite corner coordinate.
 * @returns Normalized top-left (`from`) and bottom-right (`to`) coordinates.
 */
export const normalizeBounds = (a: Coords, b: Coords): { from: Coords; to: Coords } => {
  return {
    from: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
    to: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) }
  };
};

/**
 * Computes the inclusive integer bounding box covering a list of tiles.
 *
 * @param tiles - List of tile coordinates.
 * @returns Bounding box or `null` when `tiles` is empty.
 */
export const getTileBounds = (tiles: readonly Coords[]): Bounds | null => {
  const first = tiles[0];
  if (!first) return null;
  let minX = first.x;
  let minY = first.y;
  let maxX = first.x;
  let maxY = first.y;
  for (const tile of tiles) {
    if (tile.x < minX) minX = tile.x;
    if (tile.y < minY) minY = tile.y;
    if (tile.x > maxX) maxX = tile.x;
    if (tile.y > maxY) maxY = tile.y;
  }
  return { minX, minY, maxX, maxY };
};

/**
 * Computes the inclusive grid size of a bounding box.
 *
 * @param bounds - Tile bounding box.
 * @returns Grid dimensions `{ width, height }`.
 */
export const getBoundsSize = (bounds: Bounds): Size => {
  return {
    width: bounds.maxX - bounds.minX + 1,
    height: bounds.maxY - bounds.minY + 1
  };
};

/**
 * Computes the inclusive tile bounding box covering all positioned elements in a view
 * (nodes, zones, connector tile waypoints, and text boxes).
 *
 * @param view - Diagram view to measure.
 * @returns Bounding box or `null` when the view contains no positioned elements.
 */
export const getDiagramBounds = (view: DiagramView): Bounds | null => {
  const tiles: Coords[] = [];

  for (const item of view.items) {
    tiles.push(item.tile);
  }
  for (const zone of view.zones) {
    tiles.push(zone.from, zone.to);
  }
  for (const connector of view.connectors) {
    for (const anchor of connector.anchors) {
      if (anchor.ref.tile) {
        tiles.push(anchor.ref.tile);
      }
    }
  }
  for (const textBox of view.textBoxes) {
    tiles.push(textBox.tile);
  }

  return getTileBounds(tiles);
};

/**
 * Tests whether a tile coordinate lies inside (or on the boundary of) a zone.
 *
 * @param tile - Tile coordinate to test.
 * @param zone - Zone whose normalized bounds define the region.
 * @returns `true` if `tile` is within the zone's inclusive `[from, to]` bounds.
 */
export const isTileInsideZone = (tile: Coords, zone: Zone): boolean => {
  const { from, to } = normalizeBounds(zone.from, zone.to);
  return tile.x >= from.x && tile.x <= to.x && tile.y >= from.y && tile.y <= to.y;
};
