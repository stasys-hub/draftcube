import type {
  ConnectorCategory,
  ConnectorDirection,
  ConnectorStyle,
  Coords,
  CustomIcon,
  DiagramDocument,
  OverlayNetwork,
  ZoneNetwork
} from './schema/diagram.js';

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  code: string;
  severity: ValidationSeverity;
  message: string;
  path?: string;
  elementId?: string;
}

export type RelativeDirection = 'north' | 'south' | 'east' | 'west';

export type LayoutStrategy = 'layered' | 'grid' | 'zone-grouped';

export interface SvgExportOptions {
  viewId?: string;
  padding?: number;
  background?: string;
  showGrid?: boolean;
  tileSize?: number;
  theme?: 'light' | 'dark';
  /** When true (default), flat 2D icons (`isIsometric: false`) are projected onto 2.5D isometric tiles. */
  projectFlatIcons?: boolean;
  /** When true (default), node descriptions are rendered beneath node title pills. */
  showNodeDescriptions?: boolean;
}

export type DiagramCommand =
  | {
      type: 'setTitle';
      title: string;
      description?: string;
    }
  | {
      type: 'upsertCustomIcon';
      icon: CustomIcon;
    }
  | {
      type: 'removeCustomIcon';
      id: string;
    }
  | {
      type: 'upsertNode';
      viewId?: string;
      id: string;
      name: string;
      icon?: string;
      description?: string;
      tags?: string[];
      /** Optional IPv4/IPv6 address or host shorthand (`null` clears). */
      ip?: string | null;
      /** Optional secondary monospace sub-label (`null` clears). */
      subtitle?: string | null;
      /** Optional overlay network IDs this node belongs to (`null` clears). */
      overlays?: string[] | null;
      tile: Coords;
      labelHeight?: number;
      iconScale?: number;
      /** Target detail view ID for drill-down navigation (`null` clears an existing link). */
      linkedViewId?: string | null;
    }
  | {
      type: 'moveNodes';
      viewId?: string;
      moves: Array<{ id: string; tile: Coords }>;
    }
  | {
      type: 'upsertZone';
      viewId?: string;
      id: string;
      from: Coords;
      to: Coords;
      color?: string;
      label?: string;
      /** Target detail view ID for drill-down navigation (`null` clears an existing link). */
      linkedViewId?: string | null;
      /** Optional network/subnet metadata (`undefined` preserves, `null` clears). */
      network?: ZoneNetwork | null;
    }
  | {
      type: 'connectNodes';
      viewId?: string;
      id: string;
      sourceItemId: string;
      targetItemId: string;
      waypoints?: Coords[];
      color?: string;
      width?: number;
      style?: ConnectorStyle;
      direction?: ConnectorDirection;
      description?: string;
      labelPosition?: number;
      animated?: boolean;
      /** Optional link layer category (`undefined` preserves, `null` clears). */
      category?: ConnectorCategory | null;
      /** Optional link speed/trunk tag (`undefined` preserves, `null` clears). */
      speed?: string | null;
    }
  | {
      type: 'upsertOverlay';
      overlay: OverlayNetwork;
    }
  | {
      type: 'removeOverlay';
      id: string;
    }
  | {
      type: 'renumberZoneSubnet';
      viewId?: string;
      zoneId: string;
      newCidr: string;
      /** Also rewrite the zone gateway if it falls inside the previous CIDR (default `true`). */
      updateGateway?: boolean;
    }
  | {
      type: 'upsertTextBox';
      viewId?: string;
      id: string;
      tile: Coords;
      content: string;
      fontSize?: number;
      orientation?: 'X' | 'Y';
    }
  | {
      type: 'removeElements';
      viewId?: string;
      nodeIds?: string[];
      zoneIds?: string[];
      connectorIds?: string[];
      textBoxIds?: string[];
    }
  | {
      type: 'upsertView';
      id: string;
      name: string;
      description?: string;
      duplicateFromViewId?: string;
      /** Parent view ID in the drill-down hierarchy (`null` detaches to root). */
      parentViewId?: string | null;
    }
  | {
      type: 'removeView';
      id: string;
    }
  | {
      type: 'reorderElements';
      viewId?: string;
      elementType: 'zone' | 'node' | 'connector' | 'textBox';
      ids: string[];
      position: 'front' | 'back';
    };

export interface CommandResult {
  document: DiagramDocument;
  previous: DiagramDocument;
}

/** Stored diagram metadata returned by `@draftcube/server` list and persistence APIs. */
export interface DiagramMeta {
  id: string;
  title: string;
  revision: number;
  updatedAt: string;
  sizeBytes: number;
}

/** Full persisted diagram envelope served over REST and WebSocket. */
export interface DiagramRecord {
  id: string;
  revision: number;
  updatedAt: string;
  document: DiagramDocument;
}

/**
 * WebSocket broadcast messages emitted by `@draftcube/server` on `/ws/diagrams/:id`
 * whenever REST or MCP mutations persist or delete a diagram.
 */
export type ServerWsEvent =
  | {
      type: 'diagram:sync';
      diagramId: string;
      revision: number;
      updatedAt: string;
      document: DiagramDocument;
    }
  | {
      type: 'diagram:deleted';
      diagramId: string;
    }
  | {
      type: 'catalog:changed';
      action: 'created' | 'updated' | 'deleted';
      diagramId: string;
      title?: string;
      revision?: number;
      updatedAt?: string;
    }
  | {
      type: 'pong';
      timestamp: string;
    }
  | {
      type: 'error';
      message: string;
    };
