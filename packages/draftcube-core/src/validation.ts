import { getCoreIcon } from './catalog/defaultIcons.js';
import type { ValidationIssue } from './contracts.js';
import { DEFAULT_TILE_SIZE, isoToScreen, normalizeBounds, type ScreenPoint } from './geometry.js';
import {
  isIpv4InCidr,
  isTileInsideZone,
  isValidCidr,
  isValidIpAddress,
  parseIpv4,
  parseIpv4Cidr
} from './network.js';
import { tileKey } from './pathfinder.js';
import {
  diagramDocumentSchema,
  MAX_ICON_SCALE,
  MIN_ICON_SCALE,
  type Zone
} from './schema/diagram.js';
import { computeNodeLabelLayout } from './svg.js';

const HOST_SHORTHAND_REGEX = /^\.(\d{1,3})$/;

const isValidNodeIpOrShorthand = (value: string): boolean => {
  const trimmed = value.trim();
  const shortMatch = HOST_SHORTHAND_REGEX.exec(trimmed);
  if (shortMatch?.[1]) {
    const octet = Number(shortMatch[1]);
    return Number.isInteger(octet) && octet >= 0 && octet <= 255 && String(octet) === shortMatch[1];
  }
  return isValidIpAddress(trimmed);
};

const collectDuplicateIds = (
  entries: ReadonlyArray<{ id: string }>,
  scopeLabel: string,
  pathPrefix: string,
  issues: ValidationIssue[]
): void => {
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    if (seen.has(entry.id)) {
      issues.push({
        code: 'DUPLICATE_ID',
        severity: 'error',
        message: `Duplicate ${scopeLabel} ID "${entry.id}".`,
        path: `${pathPrefix}.${index}.id`,
        elementId: entry.id
      });
      return;
    }
    seen.add(entry.id);
  });
};

const isKnownOrHexColor = (color: string, colorIds: ReadonlySet<string>): boolean => {
  return colorIds.has(color) || color.startsWith('#');
};

const formatValidColorsHint = (colorIds: ReadonlySet<string>): string => {
  if (colorIds.size === 0) {
    return 'Use a #hex color or define a color in document.colors.';
  }
  return `Valid palette IDs: ${Array.from(colorIds).join(', ')} (or a #hex color).`;
};

interface ScreenRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const rectsOverlap = (a: ScreenRect, b: ScreenRect): boolean =>
  a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;

const getZoneScreenPolygon = (zone: Zone, tileSize: number): readonly ScreenPoint[] => {
  const { from, to } = normalizeBounds(zone.from, zone.to);
  const halfW = tileSize / 2;
  const halfH = tileSize / 4;
  const topCorner = isoToScreen({ x: from.x, y: from.y }, tileSize);
  const rightCorner = isoToScreen({ x: to.x, y: from.y }, tileSize);
  const bottomCorner = isoToScreen({ x: to.x, y: to.y }, tileSize);
  const leftCorner = isoToScreen({ x: from.x, y: to.y }, tileSize);

  return [
    { x: topCorner.x, y: topCorner.y - halfH },
    { x: rightCorner.x + halfW, y: rightCorner.y },
    { x: bottomCorner.x, y: bottomCorner.y + halfH },
    { x: leftCorner.x - halfW, y: leftCorner.y }
  ];
};

const pointInConvexPolygon = (pt: ScreenPoint, poly: readonly ScreenPoint[]): boolean => {
  let hasPos = false;
  let hasNeg = false;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (!a || !b) continue;
    const cross = (b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x);
    if (cross > 0) hasPos = true;
    if (cross < 0) hasNeg = true;
    if (hasPos && hasNeg) return false;
  }
  return true;
};

const segmentsIntersect = (
  a1: ScreenPoint,
  a2: ScreenPoint,
  b1: ScreenPoint,
  b2: ScreenPoint
): boolean => {
  const cross = (o: ScreenPoint, p: ScreenPoint, q: ScreenPoint): number =>
    (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const d1 = cross(a1, a2, b1);
  const d2 = cross(a1, a2, b2);
  const d3 = cross(b1, b2, a1);
  const d4 = cross(b1, b2, a2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
};

const rectIntersectsPolygon = (rect: ScreenRect, poly: readonly ScreenPoint[]): boolean => {
  const rectCorners: readonly ScreenPoint[] = [
    { x: rect.minX, y: rect.minY },
    { x: rect.maxX, y: rect.minY },
    { x: rect.maxX, y: rect.maxY },
    { x: rect.minX, y: rect.maxY }
  ];
  for (const corner of rectCorners) {
    if (pointInConvexPolygon(corner, poly)) return true;
  }
  for (const pt of poly) {
    if (pt.x >= rect.minX && pt.x <= rect.maxX && pt.y >= rect.minY && pt.y <= rect.maxY) {
      return true;
    }
  }
  for (let i = 0; i < rectCorners.length; i += 1) {
    const r1 = rectCorners[i];
    const r2 = rectCorners[(i + 1) % rectCorners.length];
    if (!r1 || !r2) continue;
    for (let j = 0; j < poly.length; j += 1) {
      const p1 = poly[j];
      const p2 = poly[(j + 1) % poly.length];
      if (!p1 || !p2) continue;
      if (segmentsIntersect(r1, r2, p1, p2)) return true;
    }
  }
  return false;
};

/**
 * Validates a diagram candidate against both the Zod v4 v2 schema and
 * referential integrity invariants (duplicate IDs, node refs, connector anchors,
 * self-loops, tile collisions, unknown colors, and unknown icon IDs).
 *
 * @param input - Unknown candidate object to validate.
 * @returns List of structured validation errors and warnings (empty when clean).
 */
export const validateDiagram = (input: unknown): ValidationIssue[] => {
  const parsed = diagramDocumentSchema.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) => ({
      code: 'SCHEMA_INVALID',
      severity: 'error',
      message: issue.message,
      path: issue.path.join('.')
    }));
  }

  const doc = parsed.data;
  const issues: ValidationIssue[] = [];

  collectDuplicateIds(doc.items, 'item', 'items', issues);
  collectDuplicateIds(doc.views, 'view', 'views', issues);
  collectDuplicateIds(doc.colors, 'color', 'colors', issues);
  collectDuplicateIds(doc.customIcons, 'custom icon', 'customIcons', issues);
  collectDuplicateIds(doc.overlays, 'overlay', 'overlays', issues);

  const itemById = new Map(doc.items.map((i) => [i.id, i]));
  const itemIds = new Set(doc.items.map((i) => i.id));
  const colorIds = new Set(doc.colors.map((c) => c.id));
  const customIconIds = new Set(doc.customIcons.map((i) => i.id));
  const overlayIds = new Set(doc.overlays.map((o) => o.id));
  const viewById = new Map(doc.views.map((v) => [v.id, v]));

  doc.overlays.forEach((overlay, index) => {
    if (overlay.cidr && !isValidCidr(overlay.cidr)) {
      issues.push({
        code: 'INVALID_CIDR',
        severity: 'error',
        message: `Overlay "${overlay.id}" has invalid CIDR "${overlay.cidr}".`,
        path: `overlays.${index}.cidr`,
        elementId: overlay.id
      });
    }
  });

  doc.items.forEach((item, index) => {
    if (!getCoreIcon(item.icon) && !customIconIds.has(item.icon)) {
      issues.push({
        code: 'UNKNOWN_ICON',
        severity: 'warning',
        message: `Item "${item.id}" references unknown icon "${item.icon}".`,
        path: `items.${index}.icon`,
        elementId: item.id
      });
    }
    if (item.ip && !isValidNodeIpOrShorthand(item.ip)) {
      issues.push({
        code: 'INVALID_IP',
        severity: 'warning',
        message: `Item "${item.id}" has invalid IP address "${item.ip}".`,
        path: `items.${index}.ip`,
        elementId: item.id
      });
    }
    if (item.overlays) {
      item.overlays.forEach((overlayId, overlayIndex) => {
        if (!overlayIds.has(overlayId)) {
          issues.push({
            code: 'UNKNOWN_OVERLAY',
            severity: 'warning',
            message: `Item "${item.id}" references unknown overlay "${overlayId}".`,
            path: `items.${index}.overlays.${overlayIndex}`,
            elementId: item.id
          });
        }
      });
    }
  });

  doc.views.forEach((view, viewIndex) => {
    const viewPath = `views.${viewIndex}`;

    if (view.parentViewId) {
      if (!viewById.has(view.parentViewId)) {
        issues.push({
          code: 'MISSING_PARENT_VIEW',
          severity: 'error',
          message: `View "${view.id}" references missing parent view "${view.parentViewId}".`,
          path: `${viewPath}.parentViewId`,
          elementId: view.id
        });
      } else {
        const visited = new Set<string>([view.id]);
        let cursor = viewById.get(view.parentViewId);
        let hasCycle = false;
        while (cursor) {
          if (cursor.id === view.id) {
            hasCycle = true;
            break;
          }
          if (visited.has(cursor.id)) {
            break;
          }
          visited.add(cursor.id);
          cursor = cursor.parentViewId ? viewById.get(cursor.parentViewId) : undefined;
        }
        if (hasCycle) {
          issues.push({
            code: 'VIEW_HIERARCHY_CYCLE',
            severity: 'error',
            message: `View "${view.id}" is part of a parentViewId cycle.`,
            path: `${viewPath}.parentViewId`,
            elementId: view.id
          });
        }
      }
    }

    collectDuplicateIds(view.items, `view "${view.id}" node`, `${viewPath}.items`, issues);
    collectDuplicateIds(view.zones, `view "${view.id}" zone`, `${viewPath}.zones`, issues);
    collectDuplicateIds(
      view.connectors,
      `view "${view.id}" connector`,
      `${viewPath}.connectors`,
      issues
    );
    collectDuplicateIds(
      view.textBoxes,
      `view "${view.id}" text box`,
      `${viewPath}.textBoxes`,
      issues
    );

    const viewItemIds = new Set(view.items.map((vi) => vi.id));
    const tileOccupancy = new Map<string, string[]>();

    view.items.forEach((vi, itemIndex) => {
      if (!itemIds.has(vi.id)) {
        issues.push({
          code: 'MISSING_NODE_ITEM',
          severity: 'error',
          message: `View "${view.id}" references missing item "${vi.id}".`,
          path: `${viewPath}.items.${itemIndex}.id`,
          elementId: vi.id
        });
      }

      if (vi.linkedViewId) {
        if (!viewById.has(vi.linkedViewId)) {
          issues.push({
            code: 'MISSING_LINKED_VIEW',
            severity: 'error',
            message: `Node "${vi.id}" in view "${view.id}" links to missing view "${vi.linkedViewId}".`,
            path: `${viewPath}.items.${itemIndex}.linkedViewId`,
            elementId: vi.id
          });
        } else if (vi.linkedViewId === view.id) {
          issues.push({
            code: 'SELF_LINKED_VIEW',
            severity: 'warning',
            message: `Node "${vi.id}" links to its own view "${view.id}".`,
            path: `${viewPath}.items.${itemIndex}.linkedViewId`,
            elementId: vi.id
          });
        }
      }

      const key = tileKey(vi.tile);
      const occupants = tileOccupancy.get(key);
      if (occupants) {
        occupants.push(vi.id);
      } else {
        tileOccupancy.set(key, [vi.id]);
      }
    });

    for (const [key, occupants] of tileOccupancy.entries()) {
      if (occupants.length > 1) {
        issues.push({
          code: 'NODE_TILE_COLLISION',
          severity: 'warning',
          message: `View "${view.id}" has overlapping nodes (${occupants.join(', ')}) at tile (${key}).`,
          path: `${viewPath}.items`,
          elementId: occupants[1] ?? occupants[0]
        });
      }
    }

    view.zones.forEach((zone, zoneIndex) => {
      if (zone.color && !isKnownOrHexColor(zone.color, colorIds)) {
        issues.push({
          code: 'UNKNOWN_COLOR',
          severity: 'warning',
          message: `Zone "${zone.id}" references unknown color "${zone.color}". ${formatValidColorsHint(colorIds)}`,
          path: `${viewPath}.zones.${zoneIndex}.color`,
          elementId: zone.id
        });
      }
      if (zone.linkedViewId) {
        if (!viewById.has(zone.linkedViewId)) {
          issues.push({
            code: 'MISSING_LINKED_VIEW',
            severity: 'error',
            message: `Zone "${zone.id}" in view "${view.id}" links to missing view "${zone.linkedViewId}".`,
            path: `${viewPath}.zones.${zoneIndex}.linkedViewId`,
            elementId: zone.id
          });
        } else if (zone.linkedViewId === view.id) {
          issues.push({
            code: 'SELF_LINKED_VIEW',
            severity: 'warning',
            message: `Zone "${zone.id}" links to its own view "${view.id}".`,
            path: `${viewPath}.zones.${zoneIndex}.linkedViewId`,
            elementId: zone.id
          });
        }
      }
      if (zone.network) {
        const { cidr, gateway } = zone.network;
        const hasValidIpv4Cidr = cidr ? parseIpv4Cidr(cidr) !== null : false;
        if (cidr && !isValidCidr(cidr)) {
          issues.push({
            code: 'INVALID_CIDR',
            severity: 'error',
            message: `Zone "${zone.id}" has invalid CIDR "${cidr}".`,
            path: `${viewPath}.zones.${zoneIndex}.network.cidr`,
            elementId: zone.id
          });
        }
        if (gateway) {
          if (!isValidIpAddress(gateway)) {
            issues.push({
              code: 'INVALID_IP',
              severity: 'warning',
              message: `Zone "${zone.id}" has invalid gateway IP "${gateway}".`,
              path: `${viewPath}.zones.${zoneIndex}.network.gateway`,
              elementId: zone.id
            });
          } else if (
            hasValidIpv4Cidr &&
            cidr &&
            parseIpv4(gateway) !== null &&
            !isIpv4InCidr(gateway, cidr)
          ) {
            issues.push({
              code: 'IP_OUTSIDE_ZONE_CIDR',
              severity: 'warning',
              message: `Zone "${zone.id}" gateway "${gateway}" falls outside subnet "${cidr}".`,
              path: `${viewPath}.zones.${zoneIndex}.network.gateway`,
              elementId: zone.id
            });
          }
        }
      }
    });

    const ipv4NetworkZones = view.zones.filter(
      (zone) => zone.network?.cidr && parseIpv4Cidr(zone.network.cidr) !== null
    );
    if (ipv4NetworkZones.length > 0) {
      view.items.forEach((vi, itemIndex) => {
        const item = itemById.get(vi.id);
        if (!item?.ip || parseIpv4(item.ip) === null) return;
        for (const zone of ipv4NetworkZones) {
          const cidr = zone.network?.cidr;
          if (!cidr || !isTileInsideZone(vi.tile, zone)) continue;
          if (!isIpv4InCidr(item.ip, cidr)) {
            issues.push({
              code: 'IP_OUTSIDE_ZONE_CIDR',
              severity: 'warning',
              message: `Node "${vi.id}" IP "${item.ip}" falls outside zone "${zone.id}" subnet "${cidr}".`,
              path: `${viewPath}.items.${itemIndex}`,
              elementId: vi.id
            });
          }
        }
      });
    }

    const allAnchorIds = new Set(
      view.connectors.flatMap((connector) => connector.anchors.map((anchor) => anchor.id))
    );

    view.connectors.forEach((conn, connIndex) => {
      if (conn.color && !isKnownOrHexColor(conn.color, colorIds)) {
        issues.push({
          code: 'UNKNOWN_COLOR',
          severity: 'warning',
          message: `Connector "${conn.id}" references unknown color "${conn.color}". ${formatValidColorsHint(colorIds)}`,
          path: `${viewPath}.connectors.${connIndex}.color`,
          elementId: conn.id
        });
      }

      const referencedItems: string[] = [];
      conn.anchors.forEach((anchor, anchorIndex) => {
        if (anchor.ref.item) {
          referencedItems.push(anchor.ref.item);
          if (!viewItemIds.has(anchor.ref.item)) {
            issues.push({
              code: 'MISSING_CONNECTOR_TARGET',
              severity: 'error',
              message: `Connector "${conn.id}" references node "${anchor.ref.item}" not placed in view "${view.id}".`,
              path: `${viewPath}.connectors.${connIndex}.anchors.${anchorIndex}.ref.item`,
              elementId: conn.id
            });
          }
        }
        if (anchor.ref.anchor && !allAnchorIds.has(anchor.ref.anchor)) {
          issues.push({
            code: 'MISSING_CONNECTOR_ANCHOR',
            severity: 'error',
            message: `Connector "${conn.id}" references missing anchor "${anchor.ref.anchor}" in view "${view.id}".`,
            path: `${viewPath}.connectors.${connIndex}.anchors.${anchorIndex}.ref.anchor`,
            elementId: conn.id
          });
        }
      });

      if (referencedItems.length >= 2) {
        const uniqueRefs = new Set(referencedItems);
        if (uniqueRefs.size < referencedItems.length) {
          issues.push({
            code: 'CONNECTOR_SELF_LOOP',
            severity: 'warning',
            message: `Connector "${conn.id}" forms a self-loop on node "${referencedItems[0] ?? ''}".`,
            path: `${viewPath}.connectors.${connIndex}`,
            elementId: conn.id
          });
        }
      }
    });

    // Screen-space visual overlap checks for elevated node labels and textBoxes.
    const tileSize = DEFAULT_TILE_SIZE;
    const halfH = tileSize / 4;
    const blockHalfH = halfH * 0.62;
    const customIconById = new Map(doc.customIcons.map((icon) => [icon.id, icon]));
    const zonePolygons = view.zones.map((zone) => ({
      zone,
      poly: getZoneScreenPolygon(zone, tileSize)
    }));

    const nodeVisualBounds: Array<{ id: string; labelRect: ScreenRect; iconRect: ScreenRect }> = [];
    view.items.forEach((vi, itemIndex) => {
      const item = itemById.get(vi.id);
      const label = item?.name ?? vi.id;
      const customIcon = item ? customIconById.get(item.icon) : undefined;
      const rawScale = vi.iconScale ?? customIcon?.scale ?? 1;
      const iconScale = Math.min(MAX_ICON_SCALE, Math.max(MIN_ICON_SCALE, rawScale));
      const c = isoToScreen(vi.tile, tileSize);
      const activeHalfH = blockHalfH * iconScale;
      const hasSubLabel = Boolean(item?.ip?.trim() || item?.subtitle?.trim());
      const descHeight = hasSubLabel ? 14 : 0;

      const labelLayout = computeNodeLabelLayout({
        centerY: c.y,
        activeHalfH: Math.max(blockHalfH * 0.85, activeHalfH),
        labelHeight: vi.labelHeight,
        descHeight
      });
      const pillWidth = Math.max(46, label.length * 6.9 + 16);
      const labelRect: ScreenRect = {
        minX: c.x - pillWidth / 2,
        minY: labelLayout.labelY - 11,
        maxX: c.x + pillWidth / 2,
        maxY: labelLayout.labelY + 7
      };
      const iconHalfW = tileSize * 0.36 * iconScale;
      const iconRect: ScreenRect = {
        minX: c.x - iconHalfW,
        minY: c.y - tileSize * 0.52 * iconScale,
        maxX: c.x + iconHalfW,
        maxY: c.y + activeHalfH
      };
      nodeVisualBounds.push({ id: vi.id, labelRect, iconRect });

      if (labelLayout.isElevated) {
        for (const { zone, poly } of zonePolygons) {
          if (isTileInsideZone(vi.tile, zone)) continue;
          if (rectIntersectsPolygon(labelRect, poly)) {
            issues.push({
              code: 'LABEL_CROSSES_ZONE',
              severity: 'warning',
              message: `Elevated label for node "${vi.id}" (labelHeight=${vi.labelHeight}) overlaps neighboring zone "${zone.id}". Reduce labelHeight or increase spacing.`,
              path: `${viewPath}.items.${itemIndex}.labelHeight`,
              elementId: vi.id
            });
          }
        }
      }
    });

    const textBoxRects: Array<{ id: string; rect: ScreenRect; index: number }> = [];
    view.textBoxes.forEach((tb, tbIndex) => {
      const center = isoToScreen(tb.tile, tileSize);
      const fontSize = Math.max(10, Math.min(48, tb.fontSize));
      const boxWidth = Math.max(52, tb.content.length * (fontSize * 0.58) + 20);
      const boxHeight = fontSize + 14;
      const rect: ScreenRect = {
        minX: center.x - boxWidth / 2,
        minY: center.y - boxHeight / 2,
        maxX: center.x + boxWidth / 2,
        maxY: center.y + boxHeight / 2
      };

      for (const prev of textBoxRects) {
        if (rectsOverlap(rect, prev.rect)) {
          issues.push({
            code: 'TEXTBOX_OVERLAP',
            severity: 'warning',
            message: `Text box "${tb.id}" overlaps text box "${prev.id}". Shorten text or move tile.`,
            path: `${viewPath}.textBoxes.${tbIndex}`,
            elementId: tb.id
          });
        }
      }
      textBoxRects.push({ id: tb.id, rect, index: tbIndex });

      for (const node of nodeVisualBounds) {
        if (rectsOverlap(rect, node.iconRect) || rectsOverlap(rect, node.labelRect)) {
          issues.push({
            code: 'TEXTBOX_OVERLAP',
            severity: 'warning',
            message: `Text box "${tb.id}" overlaps node "${node.id}". Move tile or shorten content.`,
            path: `${viewPath}.textBoxes.${tbIndex}`,
            elementId: tb.id
          });
        }
      }

      for (const { zone, poly } of zonePolygons) {
        if (isTileInsideZone(tb.tile, zone)) continue;
        if (rectIntersectsPolygon(rect, poly)) {
          issues.push({
            code: 'TEXTBOX_OVERLAP',
            severity: 'warning',
            message: `Text box "${tb.id}" extends into neighboring zone "${zone.id}". Move tile further away or shorten content.`,
            path: `${viewPath}.textBoxes.${tbIndex}`,
            elementId: tb.id
          });
        }
      }
    });
  });

  return issues;
};
