import {
  type Connector,
  type Coords,
  DEFAULT_TILE_SIZE,
  findPath,
  getPolylinePointAt,
  getTileBounds,
  isoToScreen,
  type ScreenPoint,
  tileKey,
  type ViewNode
} from '@draftcube/core';
import {
  type EditableConnectorRoute,
  extractConnectorRoute,
  simplifyCollinearPoints,
  trimSegmentEndpoint
} from './canvasMath';

/** Routed screen-space geometry and handle metadata for a single connector. */
export interface RoutedConnectorEntry {
  connector: Connector;
  points: ScreenPoint[];
  labelPoint: ScreenPoint | undefined;
  editableRoute: EditableConnectorRoute | null;
  anchorPoints: ScreenPoint[];
  segmentMidpoints: ScreenPoint[];
}

const MAX_INTERACTIVE_PATHFINDER_CELLS = 100_000;

const resolveConnectorWaypoints = (
  connector: Connector,
  nodeTileMap: ReadonlyMap<string, Coords>,
  anchorTileMap: ReadonlyMap<string, Coords>
): Coords[] => {
  const waypoints: Coords[] = [];
  for (const anchor of connector.anchors) {
    if (anchor.ref.tile) {
      waypoints.push(anchor.ref.tile);
    } else if (anchor.ref.item) {
      const tile = nodeTileMap.get(anchor.ref.item);
      if (!tile) return [];
      waypoints.push(tile);
    } else if (anchor.ref.anchor) {
      const tile = anchorTileMap.get(anchor.ref.anchor);
      if (!tile) return [];
      waypoints.push(tile);
    }
  }
  return waypoints.length >= 2 ? waypoints : [];
};

const routeWaypoints = (
  waypoints: readonly Coords[],
  allNodeTiles: ReadonlySet<string>,
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
): { fullPath: Coords[]; segments: Coords[][] } => {
  const offsetX = bounds.minX - 2;
  const offsetY = bounds.minY - 2;
  const gridSize = {
    width: bounds.maxX - bounds.minX + 5,
    height: bounds.maxY - bounds.minY + 5
  };

  const usePathfinder =
    gridSize.width > 0 &&
    gridSize.height > 0 &&
    gridSize.width * gridSize.height <= MAX_INTERACTIVE_PATHFINDER_CELLS;

  const fullPath: Coords[] = [];
  const segments: Coords[][] = [];

  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const start = waypoints[i];
    const end = waypoints[i + 1];
    if (!start || !end) continue;

    let segment: Coords[] = [];
    if (usePathfinder) {
      const shiftedFrom = { x: start.x - offsetX, y: start.y - offsetY };
      const shiftedTo = { x: end.x - offsetX, y: end.y - offsetY };
      const startKey = tileKey(start);
      const endKey = tileKey(end);

      const blocked = new Set<string>();
      for (const rawKey of allNodeTiles) {
        if (rawKey === startKey || rawKey === endKey) continue;
        const parts = rawKey.split(',');
        const rx = Number(parts[0]);
        const ry = Number(parts[1]);
        if (Number.isInteger(rx) && Number.isInteger(ry)) {
          blocked.add(`${rx - offsetX},${ry - offsetY}`);
        }
      }

      const routedWithAvoidance = findPath({
        gridSize,
        from: shiftedFrom,
        to: shiftedTo,
        blocked
      });
      const resolved =
        routedWithAvoidance.length > 0
          ? routedWithAvoidance
          : findPath({ gridSize, from: shiftedFrom, to: shiftedTo });
      segment = resolved.map((pt) => ({ x: pt.x + offsetX, y: pt.y + offsetY }));
    }

    // Fallback to direct line when out of pathfinder bounds or unreachable.
    if (segment.length === 0) {
      segment = [start, end];
    }

    segments.push(segment);
    for (const [segIndex, tile] of segment.entries()) {
      if (i > 0 && segIndex === 0) continue;
      fullPath.push(tile);
    }
  }

  return { fullPath, segments };
};

/**
 * Computes obstacle-avoiding isometric polylines and editable bend metadata for every connector
 * in a diagram view. Shared between `ConnectorLayer` and `ConnectorLabelLayer` so A* pathfinding
 * runs at most once per geometry change.
 *
 * @param connectors - Connectors in the active view.
 * @param viewNodes - Positioned nodes used for anchor lookup and obstacle avoidance.
 * @param tileSize - Full horizontal width of one isometric tile in world pixels.
 * @returns Ordered routed connector entries ready for rendering.
 */
export const routeViewConnectors = (
  connectors: readonly Connector[],
  viewNodes: readonly ViewNode[],
  tileSize: number = DEFAULT_TILE_SIZE
): RoutedConnectorEntry[] => {
  const nodeTileMap = new Map<string, Coords>(viewNodes.map((node) => [node.id, node.tile]));
  const allNodeTiles = new Set<string>(viewNodes.map((node) => tileKey(node.tile)));
  const anchorTileMap = new Map<string, Coords>();
  const allTiles: Coords[] = viewNodes.map((node) => node.tile);

  for (const connector of connectors) {
    for (const anchor of connector.anchors) {
      if (anchor.ref.tile) {
        anchorTileMap.set(anchor.id, anchor.ref.tile);
        allTiles.push(anchor.ref.tile);
      } else if (anchor.ref.item) {
        const tile = nodeTileMap.get(anchor.ref.item);
        if (tile) {
          anchorTileMap.set(anchor.id, tile);
        }
      }
    }
  }

  const bounds = getTileBounds(allTiles) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const trimDist = tileSize * 0.28;
  const entries: RoutedConnectorEntry[] = [];

  for (const connector of connectors) {
    const anchorTiles = resolveConnectorWaypoints(connector, nodeTileMap, anchorTileMap);
    if (anchorTiles.length < 2) continue;

    const { fullPath: routedTiles, segments } = routeWaypoints(anchorTiles, allNodeTiles, bounds);
    if (routedTiles.length < 2) continue;

    const rawScreenPts = routedTiles.map((tile) => isoToScreen(tile, tileSize));
    const screenPts = simplifyCollinearPoints(rawScreenPts);
    if (screenPts.length < 2) continue;

    const firstAnchor = connector.anchors[0];
    const lastAnchor = connector.anchors[connector.anchors.length - 1];
    const p0 = screenPts[0];
    const p1 = screenPts[1];
    if (firstAnchor?.ref.item && p0 && p1) {
      screenPts[0] = trimSegmentEndpoint(p1, p0, trimDist);
    }

    const lastIdx = screenPts.length - 1;
    const pn = screenPts[lastIdx];
    const prev = screenPts[lastIdx - 1];
    if (lastAnchor?.ref.item && pn && prev) {
      screenPts[lastIdx] = trimSegmentEndpoint(prev, pn, trimDist);
    }

    const editableRoute = extractConnectorRoute(connector);
    const anchorPoints = anchorTiles.map((tile) => isoToScreen(tile, tileSize));
    const segmentMidpoints: ScreenPoint[] = [];

    if (editableRoute && segments.length === editableRoute.waypoints.length + 1) {
      for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
        const segTiles = segments[segIdx];
        const fromPt = anchorPoints[segIdx];
        const toPt = anchorPoints[segIdx + 1];
        if (!segTiles || !fromPt || !toPt) continue;

        const segScreenPts = simplifyCollinearPoints(
          segTiles.map((tile) => isoToScreen(tile, tileSize))
        );
        const chordMid: ScreenPoint = {
          x: (fromPt.x + toPt.x) / 2,
          y: (fromPt.y + toPt.y) / 2
        };
        segmentMidpoints.push(getPolylinePointAt(segScreenPts, 0.5) ?? chordMid);
      }
    }

    entries.push({
      connector,
      points: screenPts,
      labelPoint: getPolylinePointAt(screenPts, connector.labelPosition ?? 0.5),
      editableRoute,
      anchorPoints,
      segmentMidpoints
    });
  }

  return entries;
};
