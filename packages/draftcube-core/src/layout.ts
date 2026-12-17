import type { LayoutStrategy, RelativeDirection } from './contracts.js';
import { isTileInsideZone, normalizeBounds } from './geometry.js';
import { tileKey } from './pathfinder.js';
import type { Coords, DiagramDocument, DiagramView, ViewNode } from './schema/diagram.js';

const NODE_SPACING = 3;
const ZONE_GAP = 2;

const resolveView = (document: DiagramDocument, viewId?: string): DiagramView => {
  const view = viewId ? document.views.find((v) => v.id === viewId) : document.views[0];
  if (!view) {
    throw new Error(`View "${viewId ?? 'default'}" not found.`);
  }
  return view;
};

/**
 * Computes a collision-free tile inside a named zone for placing a node.
 * Prefers interior tiles with 1-tile padding when space permits, falls back to
 * edge tiles inside the zone, and expands outward gracefully if the zone is full.
 *
 * @param document - Source diagram document.
 * @param zoneId - Target zone identifier.
 * @param viewId - Optional view identifier (defaults to first view).
 * @returns Collision-free tile coordinate.
 */
export const placeInZone = (document: DiagramDocument, zoneId: string, viewId?: string): Coords => {
  const view = resolveView(document, viewId);
  const zone = view.zones.find((z) => z.id === zoneId);
  if (!zone) {
    throw new Error(`Zone "${zoneId}" not found in view "${view.id}".`);
  }

  const { from, to } = normalizeBounds(zone.from, zone.to);
  const occupied = new Set(view.items.map((item) => tileKey(item.tile)));

  // Prefer interior tiles with 1-tile padding from the zone border when space permits.
  if (to.x - from.x >= 2 && to.y - from.y >= 2) {
    for (let y = from.y + 1; y <= to.y - 1; y += 1) {
      for (let x = from.x + 1; x <= to.x - 1; x += 1) {
        if (!occupied.has(tileKey({ x, y }))) {
          return { x, y };
        }
      }
    }
  }

  // Fall back to any unoccupied tile inside the zone (including edges).
  for (let y = from.y; y <= to.y; y += 1) {
    for (let x = from.x; x <= to.x; x += 1) {
      if (!occupied.has(tileKey({ x, y }))) {
        return { x, y };
      }
    }
  }

  // Expand outward gracefully if every tile in the zone is occupied.
  for (let ring = 1; ; ring += 1) {
    for (let y = from.y; y <= to.y + ring; y += 1) {
      for (let x = from.x; x <= to.x + ring; x += 1) {
        if (x <= to.x && y <= to.y) {
          continue;
        }
        if (!occupied.has(tileKey({ x, y }))) {
          return { x, y };
        }
      }
    }
  }
};

/**
 * Computes a collision-free tile positioned relative to an existing anchor node.
 *
 * @param document - Source diagram document.
 * @param anchorNodeId - Existing node ID in the view to position relative to.
 * @param direction - Cardinal direction (`'north' | 'south' | 'east' | 'west'`).
 * @param gap - Minimum tile distance from the anchor node (clamped to `>= 1`).
 * @param viewId - Optional view identifier (defaults to first view).
 * @returns Collision-free tile coordinate along the requested direction.
 */
export const placeRelativeTo = (
  document: DiagramDocument,
  anchorNodeId: string,
  direction: RelativeDirection,
  gap: number = 2,
  viewId?: string
): Coords => {
  const view = resolveView(document, viewId);
  const anchor = view.items.find((item) => item.id === anchorNodeId);
  if (!anchor) {
    throw new Error(`Anchor node "${anchorNodeId}" not found in view "${view.id}".`);
  }

  const effectiveGap = Number.isFinite(gap) ? gap : 2;
  const step = Math.max(1, Math.round(effectiveGap));
  const delta: Record<RelativeDirection, Coords> = {
    north: { x: 0, y: -1 },
    south: { x: 0, y: 1 },
    east: { x: 1, y: 0 },
    west: { x: -1, y: 0 }
  };
  const d = delta[direction];
  const occupied = new Set(view.items.map((item) => tileKey(item.tile)));

  let candidate: Coords = {
    x: anchor.tile.x + d.x * step,
    y: anchor.tile.y + d.y * step
  };
  while (occupied.has(tileKey(candidate))) {
    candidate = { x: candidate.x + d.x, y: candidate.y + d.y };
  }
  return candidate;
};

const layoutGrid = (items: ViewNode[], startX: number = 0, startY: number = 0): void => {
  if (items.length === 0) return;
  const cols = Math.max(1, Math.ceil(Math.sqrt(items.length)));
  items.forEach((item, index) => {
    item.tile = {
      x: startX + (index % cols) * NODE_SPACING,
      y: startY + Math.floor(index / cols) * NODE_SPACING
    };
  });
};

const layoutLayered = (view: DiagramView): void => {
  if (view.items.length === 0) return;

  const nodeMap = new Map<string, ViewNode>(view.items.map((item) => [item.id, item]));
  const nodeOrder = view.items.map((item) => item.id);
  const outgoing = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  for (const id of nodeOrder) {
    outgoing.set(id, new Set());
    inDegree.set(id, 0);
  }

  for (const conn of view.connectors) {
    const itemRefs = conn.anchors
      .map((anchor) => anchor.ref.item)
      .filter((id): id is string => Boolean(id && nodeMap.has(id)));
    const first = itemRefs[0];
    const last = itemRefs[itemRefs.length - 1];
    if (!first || !last || first === last) {
      continue;
    }

    const src = conn.direction === 'BACKWARD' ? last : first;
    const dst = conn.direction === 'BACKWARD' ? first : last;
    const neighbors = outgoing.get(src);
    if (neighbors && !neighbors.has(dst)) {
      neighbors.add(dst);
      inDegree.set(dst, (inDegree.get(dst) ?? 0) + 1);
    }
  }

  const remaining = new Set(nodeOrder);
  const layers: string[][] = [];

  while (remaining.size > 0) {
    let ready = nodeOrder.filter((id) => remaining.has(id) && (inDegree.get(id) ?? 0) === 0);

    // Gracefully break cycles by selecting the remaining node with lowest current in-degree.
    if (ready.length === 0) {
      let bestId: string | undefined;
      let bestDeg = Number.POSITIVE_INFINITY;
      for (const id of nodeOrder) {
        if (!remaining.has(id)) continue;
        const deg = inDegree.get(id) ?? 0;
        if (deg < bestDeg) {
          bestDeg = deg;
          bestId = id;
        }
      }
      if (bestId) {
        ready = [bestId];
      }
    }

    if (ready.length === 0) {
      break;
    }

    layers.push(ready);
    for (const u of ready) {
      remaining.delete(u);
      const neighbors = outgoing.get(u);
      if (!neighbors) continue;
      for (const v of neighbors) {
        if (remaining.has(v)) {
          inDegree.set(v, Math.max(0, (inDegree.get(v) ?? 0) - 1));
        }
      }
    }
  }

  layers.forEach((layer, layerIndex) => {
    layer.forEach((nodeId, rowIndex) => {
      const node = nodeMap.get(nodeId);
      if (node) {
        node.tile = {
          x: layerIndex * NODE_SPACING,
          y: rowIndex * NODE_SPACING
        };
      }
    });
  });
};

const layoutZoneGrouped = (view: DiagramView): void => {
  const zoneMembers = new Map<number, ViewNode[]>();
  view.zones.forEach((_zone, index) => {
    zoneMembers.set(index, []);
  });

  const unzonedNodes: ViewNode[] = [];

  for (const node of view.items) {
    let bestZoneIndex = -1;
    let bestArea = Number.POSITIVE_INFINITY;

    view.zones.forEach((zone, zoneIndex) => {
      if (!isTileInsideZone(node.tile, zone)) {
        return;
      }
      const { from, to } = normalizeBounds(zone.from, zone.to);
      const area = (to.x - from.x + 1) * (to.y - from.y + 1);
      if (area < bestArea) {
        bestArea = area;
        bestZoneIndex = zoneIndex;
      }
    });

    if (bestZoneIndex >= 0) {
      zoneMembers.get(bestZoneIndex)?.push(node);
    } else {
      unzonedNodes.push(node);
    }
  }

  let cursorX = 0;
  let cursorY = 0;
  let rowMaxHeight = 0;
  const zoneCols = Math.max(1, Math.ceil(Math.sqrt(view.zones.length)));

  view.zones.forEach((zone, zoneIndex) => {
    if (zoneIndex > 0 && zoneIndex % zoneCols === 0) {
      cursorY += rowMaxHeight + ZONE_GAP;
      cursorX = 0;
      rowMaxHeight = 0;
    }

    const members = zoneMembers.get(zoneIndex) ?? [];
    let zoneWidth = 3;
    let zoneHeight = 3;

    if (members.length > 0) {
      const cols = Math.max(1, Math.ceil(Math.sqrt(members.length)));
      const rows = Math.ceil(members.length / cols);
      zoneWidth = (cols - 1) * NODE_SPACING + 3;
      zoneHeight = (rows - 1) * NODE_SPACING + 3;

      members.forEach((member, memberIndex) => {
        member.tile = {
          x: cursorX + 1 + (memberIndex % cols) * NODE_SPACING,
          y: cursorY + 1 + Math.floor(memberIndex / cols) * NODE_SPACING
        };
      });
    }

    zone.from = { x: cursorX, y: cursorY };
    zone.to = { x: cursorX + zoneWidth - 1, y: cursorY + zoneHeight - 1 };

    cursorX += zoneWidth + ZONE_GAP;
    rowMaxHeight = Math.max(rowMaxHeight, zoneHeight);
  });

  const unzonedStartY = view.zones.length > 0 ? cursorY + rowMaxHeight + ZONE_GAP : 0;
  layoutGrid(unzonedNodes, 0, unzonedStartY);
};

/**
 * Deterministically rearranges nodes (and fits enclosing zones for `'zone-grouped'`)
 * with zero tile collisions.
 *
 * @param document - Source diagram document (never mutated).
 * @param viewId - Optional view identifier (defaults to first view).
 * @param strategy - Layout strategy (`'layered'`, `'grid'`, or `'zone-grouped'`).
 * @returns Updated `DiagramDocument` with arranged coordinates.
 */
export const autoLayout = (
  document: DiagramDocument,
  viewId?: string,
  strategy: LayoutStrategy = 'layered'
): DiagramDocument => {
  const next = structuredClone(document);
  const view = resolveView(next, viewId);

  switch (strategy) {
    case 'grid':
      layoutGrid(view.items);
      break;
    case 'zone-grouped':
      layoutZoneGrouped(view);
      break;
    case 'layered':
      layoutLayered(view);
      break;
  }

  return next;
};
