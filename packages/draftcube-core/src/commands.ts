import type { CommandResult, DiagramCommand } from './contracts.js';
import { normalizeBounds } from './geometry.js';
import {
  type Coords,
  type DiagramDocument,
  type DiagramView,
  MAX_ICON_SCALE,
  MIN_ICON_SCALE
} from './schema/diagram.js';
import { wouldCreateViewCycle } from './viewHierarchy.js';

const cloneDocument = (doc: DiagramDocument): DiagramDocument => structuredClone(doc);

const resolveView = (doc: DiagramDocument, viewId?: string): DiagramView => {
  const view = viewId ? doc.views.find((v) => v.id === viewId) : doc.views[0];
  if (!view) {
    throw new Error(`View "${viewId ?? 'default'}" not found in diagram.`);
  }
  return view;
};

const assertNonEmpty = (value: string, label: string): string => {
  if (value.trim().length === 0) {
    throw new Error(`${label} must not be empty.`);
  }
  return value;
};

const assertRange = (value: number, min: number, max: number, label: string): number => {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} must be a finite number between ${min} and ${max}.`);
  }
  return value;
};

const cloneIntegerCoords = (tile: Coords, label: string): Coords => {
  if (!Number.isInteger(tile.x) || !Number.isInteger(tile.y)) {
    throw new Error(`${label} coordinates must be finite integers.`);
  }
  return { x: tile.x, y: tile.y };
};

const allocateUniqueId = (prefix: string, baseId: string, usedIds: Set<string>): string => {
  const candidateBase = `${prefix}_${baseId}`;
  if (!usedIds.has(candidateBase)) {
    usedIds.add(candidateBase);
    return candidateBase;
  }
  let suffix = 2;
  while (usedIds.has(`${candidateBase}_${suffix}`)) {
    suffix += 1;
  }
  const uniqueId = `${candidateBase}_${suffix}`;
  usedIds.add(uniqueId);
  return uniqueId;
};

const resolveLinkedViewId = (
  requested: string | null | undefined,
  existing: string | undefined,
  currentViewId: string
): string | undefined => {
  if (requested === undefined) {
    return existing;
  }
  if (requested === null) {
    return undefined;
  }
  const trimmed = requested.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (trimmed === currentViewId) {
    throw new Error(`Cannot link an element to its own view "${currentViewId}".`);
  }
  return trimmed;
};

const cloneViewContents = (
  sourceView: DiagramView,
  targetViewId: string,
  allViews: readonly DiagramView[]
): Pick<DiagramView, 'items' | 'zones' | 'connectors' | 'textBoxes'> => {
  const usedZoneIds = new Set(allViews.flatMap((v) => v.zones.map((z) => z.id)));
  const usedConnectorIds = new Set(allViews.flatMap((v) => v.connectors.map((c) => c.id)));
  const usedAnchorIds = new Set(
    allViews.flatMap((v) => v.connectors.flatMap((c) => c.anchors.map((a) => a.id)))
  );
  const usedTextBoxIds = new Set(allViews.flatMap((v) => v.textBoxes.map((tb) => tb.id)));

  const items = sourceView.items.map((node) => ({
    id: node.id,
    tile: { x: node.tile.x, y: node.tile.y },
    ...(node.labelHeight !== undefined ? { labelHeight: node.labelHeight } : {}),
    ...(node.iconScale !== undefined ? { iconScale: node.iconScale } : {}),
    ...(node.linkedViewId !== undefined && node.linkedViewId !== targetViewId
      ? { linkedViewId: node.linkedViewId }
      : {})
  }));

  const zones = sourceView.zones.map((zone) => ({
    id: allocateUniqueId(targetViewId, zone.id, usedZoneIds),
    from: { x: zone.from.x, y: zone.from.y },
    to: { x: zone.to.x, y: zone.to.y },
    ...(zone.color !== undefined ? { color: zone.color } : {}),
    ...(zone.label !== undefined ? { label: zone.label } : {}),
    ...(zone.linkedViewId !== undefined && zone.linkedViewId !== targetViewId
      ? { linkedViewId: zone.linkedViewId }
      : {})
  }));

  const anchorIdMap = new Map<string, string>();
  for (const conn of sourceView.connectors) {
    for (const anchor of conn.anchors) {
      anchorIdMap.set(anchor.id, allocateUniqueId(targetViewId, anchor.id, usedAnchorIds));
    }
  }

  const connectors = sourceView.connectors.map((conn) => ({
    id: allocateUniqueId(targetViewId, conn.id, usedConnectorIds),
    anchors: conn.anchors.map((anchor) => {
      const mappedAnchorId = anchorIdMap.get(anchor.id) ?? anchor.id;
      const mappedTargetAnchor =
        anchor.ref.anchor !== undefined
          ? (anchorIdMap.get(anchor.ref.anchor) ?? anchor.ref.anchor)
          : undefined;
      return {
        id: mappedAnchorId,
        ref: {
          ...(anchor.ref.item !== undefined ? { item: anchor.ref.item } : {}),
          ...(anchor.ref.tile !== undefined
            ? { tile: { x: anchor.ref.tile.x, y: anchor.ref.tile.y } }
            : {}),
          ...(mappedTargetAnchor !== undefined ? { anchor: mappedTargetAnchor } : {})
        }
      };
    }),
    ...(conn.color !== undefined ? { color: conn.color } : {}),
    width: conn.width,
    style: conn.style,
    direction: conn.direction,
    ...(conn.description !== undefined ? { description: conn.description } : {}),
    ...(conn.labelPosition !== undefined ? { labelPosition: conn.labelPosition } : {}),
    ...(conn.animated ? { animated: true } : {})
  }));

  const textBoxes = sourceView.textBoxes.map((tb) => ({
    id: allocateUniqueId(targetViewId, tb.id, usedTextBoxIds),
    tile: { x: tb.tile.x, y: tb.tile.y },
    content: tb.content,
    fontSize: tb.fontSize,
    orientation: tb.orientation
  }));

  return { items, zones, connectors, textBoxes };
};

const reorderByIds = <T extends { id: string }>(
  elements: readonly T[],
  ids: readonly string[],
  position: 'front' | 'back'
): T[] => {
  if (ids.length === 0) {
    return [...elements];
  }
  const idSet = new Set(ids);
  const matching: T[] = [];
  const remaining: T[] = [];
  for (const element of elements) {
    if (idSet.has(element.id)) {
      matching.push(element);
    } else {
      remaining.push(element);
    }
  }
  return position === 'front' ? [...remaining, ...matching] : [...matching, ...remaining];
};

const applyCommandMutable = (next: DiagramDocument, command: DiagramCommand): void => {
  switch (command.type) {
    case 'setTitle': {
      const title = assertNonEmpty(command.title, 'Title');
      if (title.length > 200) {
        throw new Error('Title must not exceed 200 characters.');
      }
      next.title = title;
      if (command.description !== undefined) {
        next.description = command.description;
      }
      break;
    }
    case 'upsertCustomIcon': {
      assertNonEmpty(command.icon.id, 'Custom icon ID');
      assertNonEmpty(command.icon.name, 'Custom icon name');
      assertNonEmpty(command.icon.url, 'Custom icon URL');
      if (command.icon.scale !== undefined) {
        assertRange(command.icon.scale, MIN_ICON_SCALE, MAX_ICON_SCALE, 'Custom icon scale');
      }
      const idx = next.customIcons.findIndex((i) => i.id === command.icon.id);
      const clonedIcon = { ...command.icon };
      if (idx >= 0) next.customIcons[idx] = clonedIcon;
      else next.customIcons.push(clonedIcon);
      break;
    }
    case 'removeCustomIcon': {
      const targetId = assertNonEmpty(command.id, 'Custom icon ID');
      next.customIcons = next.customIcons.filter((icon) => icon.id !== targetId);
      for (const item of next.items) {
        if (item.icon === targetId) {
          item.icon = 'core:server';
        }
      }
      break;
    }
    case 'upsertNode': {
      const view = resolveView(next, command.viewId);
      assertNonEmpty(command.id, 'Node ID');
      assertNonEmpty(command.name, 'Node name');
      const tile = cloneIntegerCoords(command.tile, 'Node tile');

      const occupant = view.items.find(
        (vi) => vi.id !== command.id && vi.tile.x === tile.x && vi.tile.y === tile.y
      );
      if (occupant) {
        throw new Error(
          `Tile (${tile.x}, ${tile.y}) is already occupied by node "${occupant.id}".`
        );
      }

      const itemIdx = next.items.findIndex((item) => item.id === command.id);
      const existingItem = itemIdx >= 0 ? next.items[itemIdx] : undefined;
      const nextItem = {
        id: command.id,
        name: command.name,
        icon: command.icon ?? existingItem?.icon ?? 'core:server',
        ...(command.description !== undefined ? { description: command.description } : {}),
        ...(command.tags !== undefined ? { tags: [...command.tags] } : {})
      };
      if (itemIdx >= 0) next.items[itemIdx] = nextItem;
      else next.items.push(nextItem);

      if (command.iconScale !== undefined) {
        assertRange(command.iconScale, MIN_ICON_SCALE, MAX_ICON_SCALE, 'Node icon scale');
      }

      const viewIdx = view.items.findIndex((vi) => vi.id === command.id);
      const existingViewNode = viewIdx >= 0 ? view.items[viewIdx] : undefined;
      const nextLinkedViewId = resolveLinkedViewId(
        command.linkedViewId,
        existingViewNode?.linkedViewId,
        view.id
      );
      const nextViewNode = {
        id: command.id,
        tile,
        ...(command.labelHeight !== undefined ? { labelHeight: command.labelHeight } : {}),
        ...(command.iconScale !== undefined ? { iconScale: command.iconScale } : {}),
        ...(nextLinkedViewId !== undefined ? { linkedViewId: nextLinkedViewId } : {})
      };
      if (viewIdx >= 0) view.items[viewIdx] = nextViewNode;
      else view.items.push(nextViewNode);
      break;
    }
    case 'moveNodes': {
      const view = resolveView(next, command.viewId);
      const nextTilesById = new Map<string, Coords>();
      for (const node of view.items) {
        nextTilesById.set(node.id, { x: node.tile.x, y: node.tile.y });
      }

      const validatedMoves: Array<{ id: string; tile: Coords }> = [];
      for (const move of command.moves) {
        const tile = cloneIntegerCoords(move.tile, `Move tile for "${move.id}"`);
        if (nextTilesById.has(move.id)) {
          nextTilesById.set(move.id, tile);
          validatedMoves.push({ id: move.id, tile });
        }
      }

      // Enforce zero node tile collisions across the resulting view state atomically.
      // Check stationary nodes first so error messages report the existing occupant accurately.
      const movedIds = new Set(validatedMoves.map((move) => move.id));
      const seenTiles = new Map<string, string>();
      for (const [nodeId, pos] of nextTilesById.entries()) {
        if (!movedIds.has(nodeId)) {
          seenTiles.set(`${pos.x},${pos.y}`, nodeId);
        }
      }
      for (const move of validatedMoves) {
        const key = `${move.tile.x},${move.tile.y}`;
        const existingId = seenTiles.get(key);
        if (existingId && existingId !== move.id) {
          throw new Error(
            `Tile (${move.tile.x}, ${move.tile.y}) is already occupied by node "${existingId}".`
          );
        }
        seenTiles.set(key, move.id);
      }

      for (const move of validatedMoves) {
        const node = view.items.find((vi) => vi.id === move.id);
        if (node) {
          node.tile = move.tile;
        }
      }
      break;
    }
    case 'upsertZone': {
      const view = resolveView(next, command.viewId);
      assertNonEmpty(command.id, 'Zone ID');
      const rawFrom = cloneIntegerCoords(command.from, 'Zone from');
      const rawTo = cloneIntegerCoords(command.to, 'Zone to');
      const { from, to } = normalizeBounds(rawFrom, rawTo);
      const zoneIdx = view.zones.findIndex((z) => z.id === command.id);
      const existingZone = zoneIdx >= 0 ? view.zones[zoneIdx] : undefined;
      const nextLinkedViewId = resolveLinkedViewId(
        command.linkedViewId,
        existingZone?.linkedViewId,
        view.id
      );
      const nextZone = {
        id: command.id,
        from,
        to,
        ...(command.color !== undefined ? { color: command.color } : {}),
        ...(command.label !== undefined ? { label: command.label } : {}),
        ...(nextLinkedViewId !== undefined ? { linkedViewId: nextLinkedViewId } : {})
      };
      if (zoneIdx >= 0) view.zones[zoneIdx] = nextZone;
      else view.zones.push(nextZone);
      break;
    }
    case 'connectNodes': {
      const view = resolveView(next, command.viewId);
      assertNonEmpty(command.id, 'Connector ID');
      assertNonEmpty(command.sourceItemId, 'Connector source item ID');
      assertNonEmpty(command.targetItemId, 'Connector target item ID');

      const waypoints = (command.waypoints ?? []).map((tile, idx) =>
        cloneIntegerCoords(tile, `Connector waypoint ${idx}`)
      );
      const anchors = [
        { id: `${command.id}_src`, ref: { item: command.sourceItemId } },
        ...waypoints.map((tile, idx) => ({
          id: `${command.id}_wp_${idx}`,
          ref: { tile }
        })),
        { id: `${command.id}_dst`, ref: { item: command.targetItemId } }
      ];
      if (command.labelPosition !== undefined) {
        assertRange(command.labelPosition, 0, 1, 'Connector label position');
      }

      const connIdx = view.connectors.findIndex((c) => c.id === command.id);
      const nextConn = {
        id: command.id,
        anchors,
        width: command.width ?? 10,
        style: command.style ?? 'SOLID',
        direction: command.direction ?? 'FORWARD',
        ...(command.color !== undefined ? { color: command.color } : {}),
        ...(command.description !== undefined ? { description: command.description } : {}),
        ...(command.labelPosition !== undefined ? { labelPosition: command.labelPosition } : {}),
        ...(command.animated ? { animated: true } : {})
      };
      if (connIdx >= 0) view.connectors[connIdx] = nextConn;
      else view.connectors.push(nextConn);
      break;
    }
    case 'upsertTextBox': {
      const view = resolveView(next, command.viewId);
      assertNonEmpty(command.id, 'TextBox ID');
      assertNonEmpty(command.content, 'TextBox content');
      const tile = cloneIntegerCoords(command.tile, 'TextBox tile');
      const tbIdx = view.textBoxes.findIndex((tb) => tb.id === command.id);
      const nextTb = {
        id: command.id,
        tile,
        content: command.content,
        fontSize: command.fontSize ?? 16,
        orientation: command.orientation ?? 'X'
      };
      if (tbIdx >= 0) view.textBoxes[tbIdx] = nextTb;
      else view.textBoxes.push(nextTb);
      break;
    }
    case 'removeElements': {
      const view = resolveView(next, command.viewId);
      const nodeSet = new Set(command.nodeIds ?? []);
      const zoneSet = new Set(command.zoneIds ?? []);
      const connSet = new Set(command.connectorIds ?? []);
      const tbSet = new Set(command.textBoxIds ?? []);

      if (nodeSet.size > 0) {
        view.items = view.items.filter((vi) => !nodeSet.has(vi.id));
        const stillReferenced = new Set(next.views.flatMap((v) => v.items.map((vi) => vi.id)));
        next.items = next.items.filter(
          (item) => !nodeSet.has(item.id) || stillReferenced.has(item.id)
        );
      }

      if (nodeSet.size > 0 || connSet.size > 0) {
        const removedAnchorIds = new Set<string>();
        let removedAny = true;
        while (removedAny) {
          removedAny = false;
          const keptConnectors = [];
          for (const conn of view.connectors) {
            const shouldRemove =
              connSet.has(conn.id) ||
              conn.anchors.some(
                (a) =>
                  (a.ref.item && nodeSet.has(a.ref.item)) ||
                  (a.ref.anchor && removedAnchorIds.has(a.ref.anchor))
              );
            if (shouldRemove) {
              removedAny = true;
              for (const anchor of conn.anchors) {
                removedAnchorIds.add(anchor.id);
              }
            } else {
              keptConnectors.push(conn);
            }
          }
          view.connectors = keptConnectors;
        }
      }

      if (zoneSet.size > 0) {
        view.zones = view.zones.filter((z) => !zoneSet.has(z.id));
      }
      if (tbSet.size > 0) {
        view.textBoxes = view.textBoxes.filter((tb) => !tbSet.has(tb.id));
      }
      break;
    }
    case 'upsertView': {
      assertNonEmpty(command.id, 'View ID');
      const name = assertNonEmpty(command.name, 'View name').trim();
      const existingView = next.views.find((v) => v.id === command.id);

      const resolveValidatedParentId = (
        rawParent: string | null | undefined,
        currentParent: string | undefined
      ): string | undefined => {
        if (rawParent === undefined) {
          return currentParent;
        }
        if (rawParent === null) {
          return undefined;
        }
        const trimmed = rawParent.trim();
        if (trimmed.length === 0) {
          return undefined;
        }
        if (trimmed === command.id) {
          throw new Error(`View "${command.id}" cannot be its own parent.`);
        }
        if (!next.views.some((v) => v.id === trimmed)) {
          throw new Error(`Parent view "${trimmed}" not found in diagram.`);
        }
        if (existingView && wouldCreateViewCycle(next.views, command.id, trimmed)) {
          throw new Error(
            `Setting parent view "${trimmed}" on "${command.id}" would create a hierarchy cycle.`
          );
        }
        return trimmed;
      };

      if (existingView) {
        existingView.name = name;
        if (command.description !== undefined) {
          if (command.description.length > 0) {
            existingView.description = command.description;
          } else {
            delete existingView.description;
          }
        }
        const nextParentId = resolveValidatedParentId(
          command.parentViewId,
          existingView.parentViewId
        );
        if (nextParentId !== undefined) {
          existingView.parentViewId = nextParentId;
        } else {
          delete existingView.parentViewId;
        }
        break;
      }

      const nextParentId = resolveValidatedParentId(command.parentViewId, undefined);
      const sourceView = command.duplicateFromViewId
        ? next.views.find((v) => v.id === command.duplicateFromViewId)
        : undefined;
      const contents = sourceView
        ? cloneViewContents(sourceView, command.id, next.views)
        : { items: [], zones: [], connectors: [], textBoxes: [] };

      next.views.push({
        id: command.id,
        name,
        ...(command.description ? { description: command.description } : {}),
        ...(nextParentId !== undefined ? { parentViewId: nextParentId } : {}),
        ...contents
      });
      break;
    }
    case 'removeView': {
      const targetId = assertNonEmpty(command.id, 'View ID');
      const viewIdx = next.views.findIndex((v) => v.id === targetId);
      if (viewIdx < 0) {
        throw new Error(`View "${targetId}" not found in diagram.`);
      }
      if (next.views.length <= 1) {
        throw new Error('Cannot remove the last remaining view.');
      }
      const removedParentId = next.views[viewIdx]?.parentViewId;
      next.views.splice(viewIdx, 1);

      const remainingIds = new Set(next.views.map((v) => v.id));
      for (const view of next.views) {
        if (view.parentViewId === targetId) {
          if (removedParentId && removedParentId !== view.id && remainingIds.has(removedParentId)) {
            view.parentViewId = removedParentId;
          } else {
            delete view.parentViewId;
          }
        }
        for (const node of view.items) {
          if (node.linkedViewId === targetId) {
            delete node.linkedViewId;
          }
        }
        for (const zone of view.zones) {
          if (zone.linkedViewId === targetId) {
            delete zone.linkedViewId;
          }
        }
      }
      break;
    }
    case 'reorderElements': {
      const view = resolveView(next, command.viewId);
      switch (command.elementType) {
        case 'zone':
          view.zones = reorderByIds(view.zones, command.ids, command.position);
          break;
        case 'node':
          view.items = reorderByIds(view.items, command.ids, command.position);
          break;
        case 'connector':
          view.connectors = reorderByIds(view.connectors, command.ids, command.position);
          break;
        case 'textBox':
          view.textBoxes = reorderByIds(view.textBoxes, command.ids, command.position);
          break;
      }
      break;
    }
  }
};

/**
 * Applies a pure, deterministic `DiagramCommand` to a `DiagramDocument`,
 * returning both the updated document and the previous snapshot for undo support.
 *
 * @param document - Source diagram document (never mutated).
 * @param command - Command to apply.
 * @returns Updated document and cloned previous snapshot.
 * @throws {Error} When the target view is missing or command arguments are invalid.
 */
export const applyCommand = (document: DiagramDocument, command: DiagramCommand): CommandResult => {
  const previous = cloneDocument(document);
  const next = cloneDocument(document);
  applyCommandMutable(next, command);
  return { document: next, previous };
};

/**
 * Atomically applies a sequence of `DiagramCommand` operations to a `DiagramDocument`.
 * If any command in the batch throws, no changes are returned and the input remains untouched.
 *
 * @param document - Source diagram document (never mutated).
 * @param commands - Ordered list of commands to apply sequentially.
 * @returns Final document after all commands and the pre-batch snapshot.
 * @throws {Error} When any command references a missing view or has invalid arguments.
 */
export const applyCommands = (
  document: DiagramDocument,
  commands: readonly DiagramCommand[]
): CommandResult => {
  const previous = cloneDocument(document);
  const next = cloneDocument(document);
  for (const command of commands) {
    applyCommandMutable(next, command);
  }
  return { document: next, previous };
};
