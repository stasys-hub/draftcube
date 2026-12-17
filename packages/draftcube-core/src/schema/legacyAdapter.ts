import { normalizeBounds } from '../geometry.js';
import {
  type Connector,
  type ConnectorAnchor,
  type ConnectorDirection,
  type ConnectorStyle,
  type Coords,
  type CustomIcon,
  DEFAULT_COLORS,
  type DiagramColor,
  type DiagramDocument,
  type DiagramView,
  diagramDocumentSchema,
  type NodeItem,
  SAFE_ID_REGEX,
  SCHEMA_VERSION,
  type TextBox,
  type ViewNode,
  type Zone
} from './diagram.js';

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const nonEmptyString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const toCoords = (value: unknown): Coords | undefined => {
  if (!isRecord(value)) return undefined;
  if (typeof value.x !== 'number' || typeof value.y !== 'number') return undefined;
  if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) return undefined;
  return {
    x: Math.round(value.x),
    y: Math.round(value.y)
  };
};

const VALID_STYLES = new Set<ConnectorStyle>(['SOLID', 'DASHED', 'DOTTED']);
const VALID_DIRECTIONS = new Set<ConnectorDirection>([
  'FORWARD',
  'BACKWARD',
  'BIDIRECTIONAL',
  'NONE'
]);

const convertColors = (rawColors: unknown): DiagramColor[] => {
  if (!Array.isArray(rawColors)) {
    return [...DEFAULT_COLORS];
  }
  const colors: DiagramColor[] = [];
  for (const entry of rawColors) {
    if (!isRecord(entry)) continue;
    const id = nonEmptyString(entry.id);
    const value = nonEmptyString(entry.value);
    if (id && value) {
      colors.push({ id, value });
    }
  }
  return colors;
};

const convertCustomIcons = (rawIcons: unknown): CustomIcon[] => {
  if (!Array.isArray(rawIcons)) {
    return [];
  }
  const icons: CustomIcon[] = [];
  for (const entry of rawIcons) {
    if (!isRecord(entry)) continue;
    const id = nonEmptyString(entry.id);
    const url = nonEmptyString(entry.url);
    if (!id || !url) continue;
    const name = nonEmptyString(entry.name) ?? id;
    const collection = nonEmptyString(entry.collection) ?? 'custom';
    const isIsometric = typeof entry.isIsometric === 'boolean' ? entry.isIsometric : true;
    icons.push({ id, name, url, isIsometric, collection });
  }
  return icons;
};

const convertItems = (rawItems: unknown): NodeItem[] => {
  if (!Array.isArray(rawItems)) {
    return [];
  }
  const items: NodeItem[] = [];
  for (const entry of rawItems) {
    if (!isRecord(entry)) continue;
    const id = nonEmptyString(entry.id);
    const name = nonEmptyString(entry.name);
    if (!id || !name) continue;
    const icon = nonEmptyString(entry.icon) ?? nonEmptyString(entry.type) ?? 'core:server';
    const description = typeof entry.description === 'string' ? entry.description : undefined;
    const tags = Array.isArray(entry.tags)
      ? entry.tags.filter((tag): tag is string => typeof tag === 'string')
      : undefined;
    items.push({
      id,
      name,
      icon,
      ...(description !== undefined ? { description } : {}),
      ...(tags !== undefined ? { tags } : {})
    });
  }
  return items;
};

const convertZone = (entry: unknown): Zone | undefined => {
  if (!isRecord(entry)) return undefined;
  const id = nonEmptyString(entry.id);
  const rawFrom = toCoords(entry.from);
  const rawTo = toCoords(entry.to);
  if (!id || !rawFrom || !rawTo) return undefined;
  const { from, to } = normalizeBounds(rawFrom, rawTo);
  const color = nonEmptyString(entry.color);
  const label = typeof entry.label === 'string' ? entry.label : undefined;
  return {
    id,
    from,
    to,
    ...(color !== undefined ? { color } : {}),
    ...(label !== undefined ? { label } : {})
  };
};

const convertConnector = (entry: unknown): Connector | undefined => {
  if (!isRecord(entry) || !Array.isArray(entry.anchors)) return undefined;
  const id = nonEmptyString(entry.id);
  if (!id) return undefined;

  const anchors: ConnectorAnchor[] = [];
  for (const rawAnchor of entry.anchors) {
    if (!isRecord(rawAnchor) || !isRecord(rawAnchor.ref)) continue;
    const anchorId = nonEmptyString(rawAnchor.id) ?? `${id}_anchor_${anchors.length}`;
    const item = nonEmptyString(rawAnchor.ref.item);
    const anchor = nonEmptyString(rawAnchor.ref.anchor);
    const tile = toCoords(rawAnchor.ref.tile);
    if (!item && !tile && !anchor) continue;
    anchors.push({
      id: anchorId,
      ref: {
        ...(item !== undefined ? { item } : {}),
        ...(tile !== undefined ? { tile } : {}),
        ...(anchor !== undefined ? { anchor } : {})
      }
    });
  }

  if (anchors.length < 2) return undefined;

  const color = nonEmptyString(entry.color);
  const description = typeof entry.description === 'string' ? entry.description : undefined;
  const width =
    typeof entry.width === 'number' && Number.isFinite(entry.width) && entry.width > 0
      ? Math.min(40, entry.width)
      : 10;
  const style: ConnectorStyle =
    typeof entry.style === 'string' && VALID_STYLES.has(entry.style as ConnectorStyle)
      ? (entry.style as ConnectorStyle)
      : 'SOLID';

  let direction: ConnectorDirection;
  if (
    typeof entry.direction === 'string' &&
    VALID_DIRECTIONS.has(entry.direction as ConnectorDirection)
  ) {
    direction = entry.direction as ConnectorDirection;
  } else {
    direction = entry.showArrow === false ? 'NONE' : 'FORWARD';
  }

  return {
    id,
    anchors,
    width,
    style,
    direction,
    ...(color !== undefined ? { color } : {}),
    ...(description !== undefined ? { description } : {})
  };
};

const convertTextBox = (entry: unknown): TextBox | undefined => {
  if (!isRecord(entry)) return undefined;
  const id = nonEmptyString(entry.id);
  const tile = toCoords(entry.tile);
  const content = nonEmptyString(entry.content);
  if (!id || !tile || !content) return undefined;

  const fontSize =
    typeof entry.fontSize === 'number' && Number.isFinite(entry.fontSize) && entry.fontSize > 0
      ? Math.min(120, entry.fontSize)
      : 16;
  const orientation = entry.orientation === 'Y' ? 'Y' : 'X';

  return {
    id,
    tile,
    content,
    fontSize,
    orientation
  };
};

const convertView = (entry: unknown, index: number): DiagramView | undefined => {
  if (!isRecord(entry)) return undefined;
  const id = nonEmptyString(entry.id) ?? `view-${index + 1}`;
  const name = nonEmptyString(entry.name) ?? `View ${index + 1}`;
  const description = typeof entry.description === 'string' ? entry.description : undefined;

  const items: ViewNode[] = [];
  if (Array.isArray(entry.items)) {
    for (const rawNode of entry.items) {
      if (!isRecord(rawNode)) continue;
      const nodeId = nonEmptyString(rawNode.id);
      const tile = toCoords(rawNode.tile);
      if (!nodeId || !tile) continue;
      const labelHeight =
        typeof rawNode.labelHeight === 'number' && Number.isFinite(rawNode.labelHeight)
          ? Math.max(0, Math.min(400, rawNode.labelHeight))
          : undefined;
      items.push({
        id: nodeId,
        tile,
        ...(labelHeight !== undefined ? { labelHeight } : {})
      });
    }
  }

  const zones: Zone[] = [];
  if (Array.isArray(entry.zones)) {
    for (const rawZone of entry.zones) {
      const converted = convertZone(rawZone);
      if (converted) zones.push(converted);
    }
  }
  if (Array.isArray(entry.rectangles)) {
    for (const rawRect of entry.rectangles) {
      const converted = convertZone(rawRect);
      if (converted) zones.push(converted);
    }
  }

  const connectors: Connector[] = [];
  if (Array.isArray(entry.connectors)) {
    for (const rawConn of entry.connectors) {
      const converted = convertConnector(rawConn);
      if (converted) connectors.push(converted);
    }
  }

  const textBoxes: TextBox[] = [];
  if (Array.isArray(entry.textBoxes)) {
    for (const rawTb of entry.textBoxes) {
      const converted = convertTextBox(rawTb);
      if (converted) textBoxes.push(converted);
    }
  }

  return {
    id,
    name,
    ...(description !== undefined ? { description } : {}),
    items,
    zones,
    connectors,
    textBoxes
  };
};

/**
 * Converts a legacy Draftcube v1 JSON diagram object (using `icons`, `rectangles`,
 * `showArrow`, etc.) into a validated v2 `DiagramDocument`.
 *
 * @param raw - Unknown parsed JSON input representing a v1 Draftcube diagram.
 * @returns Validated v2 `DiagramDocument`.
 * @throws {Error} When `raw` is not a plain object or fails v2 schema validation.
 */
export const importLegacyV1Diagram = (raw: unknown): DiagramDocument => {
  if (!isRecord(raw)) {
    throw new Error('Legacy diagram payload must be a JSON object.');
  }

  const rawId = nonEmptyString(raw.id);
  const id = rawId && SAFE_ID_REGEX.test(rawId) ? rawId : undefined;
  const title = (nonEmptyString(raw.title) ?? 'Imported Diagram').slice(0, 200);
  const description = typeof raw.description === 'string' ? raw.description : undefined;

  const colors = convertColors(raw.colors);
  const customIcons = convertCustomIcons(raw.customIcons ?? raw.icons);
  const items = convertItems(raw.items);

  const views: DiagramView[] = [];
  if (Array.isArray(raw.views)) {
    raw.views.forEach((rawView, index) => {
      const converted = convertView(rawView, index);
      if (converted) views.push(converted);
    });
  }

  if (views.length === 0) {
    const fallbackItems: ViewNode[] = [];
    if (Array.isArray(raw.items)) {
      for (const rawItem of raw.items) {
        if (!isRecord(rawItem)) continue;
        const itemId = nonEmptyString(rawItem.id);
        const pos = toCoords(rawItem.position ?? rawItem.tile);
        if (itemId && pos) {
          fallbackItems.push({ id: itemId, tile: pos });
        }
      }
    }
    views.push({
      id: 'main',
      name: 'Main',
      items: fallbackItems,
      zones: [],
      connectors: [],
      textBoxes: []
    });
  }

  return diagramDocumentSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...(id !== undefined ? { id } : {}),
    title,
    ...(description !== undefined ? { description } : {}),
    colors,
    customIcons,
    items,
    views
  });
};
