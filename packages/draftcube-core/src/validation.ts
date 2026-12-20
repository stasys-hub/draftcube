import { getCoreIcon } from './catalog/defaultIcons.js';
import type { ValidationIssue } from './contracts.js';
import {
  isIpv4InCidr,
  isTileInsideZone,
  isValidCidr,
  isValidIpAddress,
  parseIpv4,
  parseIpv4Cidr
} from './network.js';
import { tileKey } from './pathfinder.js';
import { diagramDocumentSchema } from './schema/diagram.js';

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
          message: `Zone "${zone.id}" references unknown color "${zone.color}".`,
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
          message: `Connector "${conn.id}" references unknown color "${conn.color}".`,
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
  });

  return issues;
};
