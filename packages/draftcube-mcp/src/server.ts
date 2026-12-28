import {
  applyCommand,
  applyTemplateToView,
  autoLayout,
  CORE_ICONS,
  type Coords,
  type CoreIconDefinition,
  connectorCategorySchema,
  createDiagramFromTemplate,
  DEFAULT_COLORS,
  type DiagramCommand,
  type DiagramDocument,
  type DiagramRecord,
  exportDiagramToSvg,
  importInfrastructure,
  MAX_ICON_SCALE,
  MIN_ICON_SCALE,
  overlayNetworkSchema,
  placeInZone,
  placeRelativeTo,
  STARTER_TEMPLATES,
  safeIdSchema,
  searchCoreIcons,
  validateDiagram,
  zoneNetworkSchema
} from '@draftcube/core';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Variables } from '@modelcontextprotocol/sdk/shared/uriTemplate.js';
import { z } from 'zod';
import type { DiagramBackend, PackIconSummary } from './backend.js';
import { renderSvgToPngWithSharp, type SvgToPngRenderer } from './pngRenderer.js';

/** Configuration options for {@link createDraftcubeMcpServer}. */
export interface CreateDraftcubeMcpServerOptions {
  backend: DiagramBackend;
  name?: string;
  version?: string;
  /** Optional SVG-to-PNG rasterizer override (defaults to lazy `sharp` peer dependency). */
  renderSvgToPng?: SvgToPngRenderer;
}

const BUILTIN_COLOR_LIST = DEFAULT_COLORS.map((c) => c.id).join(', ');

const colorInputSchema = z
  .string()
  .min(1)
  .describe(`Built-in palette ID (${BUILTIN_COLOR_LIST}) or a #hex color (e.g. "#ef4444").`);

const coordsInputSchema = z.object({
  x: z.number().int(),
  y: z.number().int()
});

const relativePlacementSchema = z.object({
  nodeId: z.string().min(1),
  direction: z.enum(['north', 'south', 'east', 'west']),
  gap: z.number().int().positive().optional()
});

const commandInputSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('setTitle'),
    title: z.string().min(1).max(200),
    description: z.string().optional()
  }),
  z.object({
    type: z.literal('upsertNode'),
    viewId: z.string().min(1).optional(),
    id: safeIdSchema,
    name: z.string().min(1),
    icon: z.string().min(1).optional(),
    description: z.string().optional(),
    tags: z.array(z.string()).optional(),
    ip: z.string().min(1).max(64).nullable().optional(),
    subtitle: z.string().min(1).max(80).nullable().optional(),
    overlays: z.array(z.string().min(1)).nullable().optional(),
    tile: coordsInputSchema.optional(),
    zoneId: z.string().min(1).optional(),
    relativeTo: relativePlacementSchema.optional(),
    labelHeight: z.number().min(0).max(400).optional(),
    iconScale: z.number().min(MIN_ICON_SCALE).max(MAX_ICON_SCALE).optional(),
    linkedViewId: z.string().min(1).nullable().optional()
  }),
  z.object({
    type: z.literal('moveNodes'),
    viewId: z.string().min(1).optional(),
    moves: z
      .array(
        z.object({
          id: safeIdSchema,
          tile: coordsInputSchema
        })
      )
      .min(1)
  }),
  z.object({
    type: z.literal('upsertZone'),
    viewId: z.string().min(1).optional(),
    id: safeIdSchema,
    from: coordsInputSchema,
    to: coordsInputSchema,
    color: colorInputSchema.optional(),
    label: z.string().optional(),
    linkedViewId: z.string().min(1).nullable().optional(),
    network: zoneNetworkSchema.nullable().optional()
  }),
  z.object({
    type: z.literal('connectNodes'),
    viewId: z.string().min(1).optional(),
    id: safeIdSchema,
    sourceItemId: z.string().min(1),
    targetItemId: z.string().min(1),
    waypoints: z.array(coordsInputSchema).optional(),
    color: colorInputSchema.optional(),
    width: z.number().positive().max(40).optional(),
    style: z.enum(['SOLID', 'DASHED', 'DOTTED']).optional(),
    direction: z.enum(['FORWARD', 'BACKWARD', 'BIDIRECTIONAL', 'NONE']).optional(),
    description: z.string().optional(),
    labelPosition: z.number().min(0).max(1).optional(),
    animated: z.boolean().optional(),
    category: connectorCategorySchema.nullable().optional(),
    speed: z.string().min(1).max(32).nullable().optional()
  }),
  z.object({
    type: z.literal('upsertOverlay'),
    overlay: overlayNetworkSchema
  }),
  z.object({
    type: z.literal('removeOverlay'),
    id: safeIdSchema
  }),
  z.object({
    type: z.literal('renumberZoneSubnet'),
    viewId: z.string().min(1).optional(),
    zoneId: safeIdSchema,
    newCidr: z.string().min(1).max(64),
    updateGateway: z.boolean().optional()
  }),
  z.object({
    type: z.literal('upsertTextBox'),
    viewId: z.string().min(1).optional(),
    id: safeIdSchema,
    tile: coordsInputSchema,
    content: z.string().min(1).max(500),
    fontSize: z.number().min(8).max(48).optional(),
    orientation: z.enum(['X', 'Y']).optional()
  }),
  z.object({
    type: z.literal('removeElements'),
    viewId: z.string().min(1).optional(),
    nodeIds: z.array(z.string().min(1)).optional(),
    zoneIds: z.array(z.string().min(1)).optional(),
    connectorIds: z.array(z.string().min(1)).optional(),
    textBoxIds: z.array(z.string().min(1)).optional()
  }),
  z.object({
    type: z.literal('upsertView'),
    id: safeIdSchema,
    name: z.string().min(1),
    description: z.string().optional(),
    duplicateFromViewId: z.string().min(1).optional(),
    parentViewId: z.string().min(1).nullable().optional()
  }),
  z.object({
    type: z.literal('removeView'),
    id: safeIdSchema
  }),
  z.object({
    type: z.literal('reorderElements'),
    viewId: z.string().min(1).optional(),
    elementType: z.enum(['zone', 'node', 'connector', 'textBox']),
    ids: z.array(z.string().min(1)),
    position: z.enum(['front', 'back'])
  }),
  z.object({
    type: z.literal('removeCustomIcon'),
    id: safeIdSchema
  })
]);

const CORE_ICON_CATEGORIES = new Set<string>([
  'compute',
  'data',
  'network',
  'client',
  'security',
  'observability'
]);

const isCoreIconCategory = (value: string): value is CoreIconDefinition['category'] =>
  CORE_ICON_CATEGORIES.has(value);

const matchesPackIcon = (
  icon: PackIconSummary,
  normalizedQuery: string,
  normalizedCategory: string
): boolean => {
  if (normalizedCategory && icon.category.toLowerCase() !== normalizedCategory) {
    return false;
  }
  if (!normalizedQuery) {
    return true;
  }
  return (
    icon.id.toLowerCase().includes(normalizedQuery) ||
    icon.name.toLowerCase().includes(normalizedQuery) ||
    icon.category.toLowerCase().includes(normalizedQuery) ||
    icon.packId.toLowerCase().includes(normalizedQuery) ||
    icon.packName.toLowerCase().includes(normalizedQuery) ||
    icon.keywords.some((kw) => kw.toLowerCase().includes(normalizedQuery))
  );
};

const UNSAFE_SVG_PATTERN =
  /<script[\s>]|<foreignObject[\s>]|<iframe[\s>]|javascript:|\son[a-z]+\s*=/i;

const buildSafeSvgDataUrl = (rawSvg: string): string => {
  const trimmed = rawSvg.trim();
  if (!/<svg[\s>]/i.test(trimmed)) {
    throw new Error('Invalid SVG payload: markup must contain an <svg> element.');
  }
  if (UNSAFE_SVG_PATTERN.test(trimmed)) {
    throw new Error(
      'Rejected unsafe SVG payload containing active script or forbidden HTML constructs.'
    );
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
};

const CUSTOM_ASSET_PLACEHOLDER = '<custom-asset>';
const MAX_INLINE_ICON_URL_LENGTH = 256;

/**
 * Strips large or base64-encoded custom icon payloads from a `DiagramDocument`
 * so MCP responses and resources remain token-efficient for LLM callers.
 */
const stripCustomIconPayloads = (document: DiagramDocument): DiagramDocument => ({
  ...document,
  customIcons: document.customIcons.map((icon) => ({
    ...icon,
    url:
      icon.url.startsWith('data:') || icon.url.length > MAX_INLINE_ICON_URL_LENGTH
        ? CUSTOM_ASSET_PLACEHOLDER
        : icon.url
  }))
});

const summarizeDocument = (document: DiagramDocument) => ({
  title: document.title,
  ...(document.description !== undefined ? { description: document.description } : {}),
  viewCount: document.views.length,
  nodeCount: document.items.length,
  zoneCount: document.views.reduce((sum, view) => sum + view.zones.length, 0),
  connectorCount: document.views.reduce((sum, view) => sum + view.connectors.length, 0),
  textBoxCount: document.views.reduce((sum, view) => sum + view.textBoxes.length, 0),
  customIconCount: document.customIcons.length
});

const jsonToolResult = (payload: unknown) => ({
  content: [
    {
      type: 'text' as const,
      text: JSON.stringify(payload, null, 2)
    }
  ]
});

const extractTemplateId = (variables: Variables): string => {
  const raw = variables.id;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return safeIdSchema.parse(value);
};

const resolveDiagramId = (args: { diagramId?: string; id?: string }): string => {
  const resolved = args.diagramId ?? args.id;
  if (!resolved) {
    throw new Error('Provide "diagramId" (or alias "id").');
  }
  return resolved;
};

const getDiagramOrThrow = async (backend: DiagramBackend, id: string): Promise<DiagramRecord> => {
  const record = await backend.getDiagram(id);
  if (!record) {
    throw new Error(`Diagram "${id}" not found.`);
  }
  return record;
};

const resolveNodeTile = (
  document: DiagramDocument,
  args: {
    id: string;
    viewId?: string;
    tile?: Coords;
    zoneId?: string;
    relativeTo?: {
      nodeId: string;
      direction: 'north' | 'south' | 'east' | 'west';
      gap?: number;
    };
  }
): Coords => {
  const providedModes = [args.tile, args.zoneId, args.relativeTo].filter(
    (value) => value !== undefined
  ).length;
  if (providedModes > 1) {
    throw new Error('Specify only one placement mode among tile, zoneId, and relativeTo.');
  }

  if (args.tile) {
    return args.tile;
  }
  if (args.zoneId) {
    return placeInZone(document, args.zoneId, args.viewId);
  }
  if (args.relativeTo) {
    return placeRelativeTo(
      document,
      args.relativeTo.nodeId,
      args.relativeTo.direction,
      args.relativeTo.gap ?? 2,
      args.viewId
    );
  }

  const targetView = args.viewId
    ? document.views.find((view) => view.id === args.viewId)
    : document.views[0];
  const existingViewNode = targetView?.items.find((item) => item.id === args.id);
  if (existingViewNode) {
    return existingViewNode.tile;
  }

  throw new Error('Placement is required for new nodes: provide tile, zoneId, or relativeTo.');
};

/**
 * Creates and configures an `McpServer` exposing Draftcube diagram resources
 * and semantic authoring tools backed by the provided {@link DiagramBackend}.
 *
 * @param options - Server configuration and persistence backend.
 * @returns Configured `McpServer` instance ready to connect to a transport.
 */
export const createDraftcubeMcpServer = (options: CreateDraftcubeMcpServerOptions): McpServer => {
  const { backend } = options;
  const renderSvgToPng = options.renderSvgToPng ?? renderSvgToPngWithSharp;
  const server = new McpServer({
    name: options.name ?? 'draftcube-mcp',
    version: options.version ?? '0.1.0'
  });

  // --- MCP Resources ---

  server.registerResource(
    'icons-catalog',
    'icons://catalog',
    {
      title: 'Draftcube Icon Catalog',
      description:
        'Built-in core icons, default color palette IDs, and installed icon pack metadata for semantic diagram authoring.',
      mimeType: 'application/json'
    },
    async (uri) => {
      const installedPacks = (await backend.listInstalledPacks?.()) ?? [];
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(
              {
                coreIcons: CORE_ICONS,
                colors: DEFAULT_COLORS,
                installedPacks
              },
              null,
              2
            )
          }
        ]
      };
    }
  );

  server.registerResource(
    'templates-catalog',
    'templates://catalog',
    {
      title: 'Draftcube Starter Templates Catalog',
      description: 'Built-in starter architecture templates for quick diagram creation.',
      mimeType: 'application/json'
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(STARTER_TEMPLATES, null, 2)
        }
      ]
    })
  );

  server.registerResource(
    'diagram-json',
    new ResourceTemplate('diagram://{id}', {
      list: async () => {
        const diagrams = await backend.listDiagrams();
        return {
          resources: diagrams.map((diagram) => ({
            uri: `diagram://${diagram.id}`,
            name: diagram.title,
            mimeType: 'application/json'
          }))
        };
      }
    }),
    {
      title: 'Draftcube Diagram Document',
      description:
        'Clean diagram summary and v2 document with large custom icon payloads stripped.',
      mimeType: 'application/json'
    },
    async (uri, variables) => {
      const id = extractTemplateId(variables);
      const record = await getDiagramOrThrow(backend, id);
      const payload = {
        id: record.id,
        revision: record.revision,
        updatedAt: record.updatedAt,
        summary: summarizeDocument(record.document),
        document: stripCustomIconPayloads(record.document)
      };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(payload, null, 2)
          }
        ]
      };
    }
  );

  server.registerResource(
    'diagram-svg',
    new ResourceTemplate('diagram://{id}/svg', {
      list: async () => {
        const diagrams = await backend.listDiagrams();
        return {
          resources: diagrams.map((diagram) => ({
            uri: `diagram://${diagram.id}/svg`,
            name: `${diagram.title} (SVG)`,
            mimeType: 'image/svg+xml'
          }))
        };
      }
    }),
    {
      title: 'Draftcube Diagram SVG Preview',
      description: 'Rendered isometric vector SVG preview of a diagram.',
      mimeType: 'image/svg+xml'
    },
    async (uri, variables) => {
      const id = extractTemplateId(variables);
      const record = await getDiagramOrThrow(backend, id);
      const svg = exportDiagramToSvg(record.document);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'image/svg+xml',
            text: svg
          }
        ]
      };
    }
  );

  // --- MCP Tools ---

  server.registerTool(
    'list_diagrams',
    {
      description: 'List all available Draftcube diagrams with metadata and revision numbers.',
      inputSchema: {}
    },
    async () => {
      const diagrams = await backend.listDiagrams();
      return jsonToolResult({ diagrams, count: diagrams.length });
    }
  );

  server.registerTool(
    'get_diagram',
    {
      description:
        'Fetch a Draftcube diagram by ID. Custom icon base64 payloads are stripped unless includeCustomIconData is true.',
      inputSchema: {
        diagramId: safeIdSchema.optional().describe('Target diagram ID.'),
        id: safeIdSchema.optional().describe('Alias for diagramId.'),
        includeCustomIconData: z.boolean().optional()
      }
    },
    async (args) => {
      const diagramId = resolveDiagramId(args);
      const record = await getDiagramOrThrow(backend, diagramId);
      const includeCustomIconData = args.includeCustomIconData ?? false;
      return jsonToolResult({
        id: record.id,
        revision: record.revision,
        updatedAt: record.updatedAt,
        summary: summarizeDocument(record.document),
        document: includeCustomIconData ? record.document : stripCustomIconPayloads(record.document)
      });
    }
  );

  server.registerTool(
    'create_diagram',
    {
      description: 'Create a new empty Draftcube v2 diagram.',
      inputSchema: {
        diagramId: safeIdSchema.optional().describe('Optional safe diagram ID.'),
        id: safeIdSchema.optional().describe('Alias for diagramId.'),
        title: z.string().min(1).max(200),
        description: z.string().optional()
      }
    },
    async (args) => {
      const requestedId = args.diagramId ?? args.id;
      const record = await backend.createDiagram({
        ...(requestedId !== undefined ? { id: requestedId } : {}),
        title: args.title,
        ...(args.description !== undefined ? { description: args.description } : {})
      });
      return jsonToolResult({
        id: record.id,
        revision: record.revision,
        updatedAt: record.updatedAt,
        title: record.document.title
      });
    }
  );

  server.registerTool(
    'delete_diagram',
    {
      description: 'Delete a Draftcube diagram by ID.',
      inputSchema: {
        diagramId: safeIdSchema.optional().describe('Target diagram ID.'),
        id: safeIdSchema.optional().describe('Alias for diagramId.')
      }
    },
    async (args) => {
      const diagramId = resolveDiagramId(args);
      const deleted = await backend.deleteDiagram(diagramId);
      return jsonToolResult({ id: diagramId, deleted });
    }
  );

  server.registerTool(
    'search_icons',
    {
      description:
        'Search the built-in Draftcube core icon catalog and optional installed icon packs by query and category.',
      inputSchema: {
        query: z.string().optional(),
        category: z.string().min(1).optional(),
        includeInstalledPacks: z.boolean().optional()
      }
    },
    async (args) => {
      const normalizedCategory = args.category?.trim().toLowerCase() ?? '';
      const normalizedQuery = args.query?.trim().toLowerCase() ?? '';
      const includeInstalledPacks = args.includeInstalledPacks ?? true;

      let coreMatches: CoreIconDefinition[];
      if (!normalizedCategory) {
        coreMatches = searchCoreIcons(args.query);
      } else if (isCoreIconCategory(normalizedCategory)) {
        coreMatches = searchCoreIcons(args.query, normalizedCategory);
      } else {
        coreMatches = [];
      }

      let packMatches: PackIconSummary[] = [];
      if (includeInstalledPacks && backend.listInstalledPacks) {
        const installedPacks = await backend.listInstalledPacks();
        packMatches = installedPacks.flatMap((pack) =>
          pack.icons.filter((icon) => matchesPackIcon(icon, normalizedQuery, normalizedCategory))
        );
      }

      const icons = [...coreMatches, ...packMatches];
      return jsonToolResult({ icons, count: icons.length });
    }
  );

  server.registerTool(
    'upsert_zone',
    {
      description:
        'Create or update a named bounding zone in a diagram view, with optional network/subnet metadata.',
      inputSchema: {
        diagramId: safeIdSchema,
        viewId: z.string().min(1).optional(),
        id: safeIdSchema,
        from: coordsInputSchema,
        to: coordsInputSchema,
        color: colorInputSchema.optional(),
        label: z.string().optional(),
        linkedViewId: z.string().min(1).nullable().optional(),
        network: zoneNetworkSchema.nullable().optional()
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      const { document } = applyCommand(record.document, {
        type: 'upsertZone',
        ...(args.viewId !== undefined ? { viewId: args.viewId } : {}),
        id: args.id,
        from: args.from,
        to: args.to,
        ...(args.color !== undefined ? { color: args.color } : {}),
        ...(args.label !== undefined ? { label: args.label } : {}),
        ...(args.linkedViewId !== undefined ? { linkedViewId: args.linkedViewId } : {}),
        ...(args.network !== undefined ? { network: args.network } : {})
      });
      const saved = await backend.saveDiagram(record.id, document);
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        zoneId: args.id
      });
    }
  );

  server.registerTool(
    'upsert_node',
    {
      description:
        'Create or update a diagram node using explicit tile coordinates, a semantic zoneId, or a relativeTo anchor.',
      inputSchema: {
        diagramId: safeIdSchema,
        viewId: z.string().min(1).optional(),
        id: safeIdSchema,
        name: z.string().min(1),
        icon: z.string().min(1).optional(),
        description: z.string().optional(),
        tags: z.array(z.string()).optional(),
        ip: z.string().min(1).max(64).nullable().optional(),
        subtitle: z.string().min(1).max(80).nullable().optional(),
        overlays: z.array(z.string().min(1)).nullable().optional(),
        labelHeight: z.number().min(0).max(400).optional(),
        iconScale: z.number().min(MIN_ICON_SCALE).max(MAX_ICON_SCALE).optional(),
        linkedViewId: z.string().min(1).nullable().optional(),
        tile: coordsInputSchema.optional(),
        zoneId: z.string().min(1).optional(),
        relativeTo: relativePlacementSchema.optional()
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      const tile = resolveNodeTile(record.document, args);
      const { document } = applyCommand(record.document, {
        type: 'upsertNode',
        ...(args.viewId !== undefined ? { viewId: args.viewId } : {}),
        id: args.id,
        name: args.name,
        ...(args.icon !== undefined ? { icon: args.icon } : {}),
        ...(args.description !== undefined ? { description: args.description } : {}),
        ...(args.tags !== undefined ? { tags: args.tags } : {}),
        ...(args.ip !== undefined ? { ip: args.ip } : {}),
        ...(args.subtitle !== undefined ? { subtitle: args.subtitle } : {}),
        ...(args.overlays !== undefined ? { overlays: args.overlays } : {}),
        ...(args.labelHeight !== undefined ? { labelHeight: args.labelHeight } : {}),
        ...(args.iconScale !== undefined ? { iconScale: args.iconScale } : {}),
        ...(args.linkedViewId !== undefined ? { linkedViewId: args.linkedViewId } : {}),
        tile
      });
      const saved = await backend.saveDiagram(record.id, document);
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        nodeId: args.id,
        tile
      });
    }
  );

  server.registerTool(
    'connect_nodes',
    {
      description:
        'Connect two nodes in a diagram view with optional waypoints, styling, link category, and speed tag.',
      inputSchema: {
        diagramId: safeIdSchema,
        viewId: z.string().min(1).optional(),
        id: safeIdSchema,
        sourceItemId: z.string().min(1),
        targetItemId: z.string().min(1),
        waypoints: z.array(coordsInputSchema).optional(),
        color: colorInputSchema.optional(),
        width: z.number().positive().max(40).optional(),
        style: z.enum(['SOLID', 'DASHED', 'DOTTED']).optional(),
        direction: z.enum(['FORWARD', 'BACKWARD', 'BIDIRECTIONAL', 'NONE']).optional(),
        description: z.string().optional(),
        labelPosition: z.number().min(0).max(1).optional(),
        animated: z.boolean().optional(),
        category: connectorCategorySchema.nullable().optional(),
        speed: z.string().min(1).max(32).nullable().optional()
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      const { document } = applyCommand(record.document, {
        type: 'connectNodes',
        ...(args.viewId !== undefined ? { viewId: args.viewId } : {}),
        id: args.id,
        sourceItemId: args.sourceItemId,
        targetItemId: args.targetItemId,
        ...(args.waypoints !== undefined ? { waypoints: args.waypoints } : {}),
        ...(args.color !== undefined ? { color: args.color } : {}),
        ...(args.width !== undefined ? { width: args.width } : {}),
        ...(args.style !== undefined ? { style: args.style } : {}),
        ...(args.direction !== undefined ? { direction: args.direction } : {}),
        ...(args.description !== undefined ? { description: args.description } : {}),
        ...(args.labelPosition !== undefined ? { labelPosition: args.labelPosition } : {}),
        ...(args.animated !== undefined ? { animated: args.animated } : {}),
        ...(args.category !== undefined ? { category: args.category } : {}),
        ...(args.speed !== undefined ? { speed: args.speed } : {})
      });
      const saved = await backend.saveDiagram(record.id, document);
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        connectorId: args.id
      });
    }
  );

  server.registerTool(
    'remove_elements',
    {
      description: 'Remove nodes, zones, connectors, or text boxes from a diagram view.',
      inputSchema: {
        diagramId: safeIdSchema,
        viewId: z.string().min(1).optional(),
        nodeIds: z.array(z.string().min(1)).optional(),
        zoneIds: z.array(z.string().min(1)).optional(),
        connectorIds: z.array(z.string().min(1)).optional(),
        textBoxIds: z.array(z.string().min(1)).optional()
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      const { document } = applyCommand(record.document, {
        type: 'removeElements',
        ...(args.viewId !== undefined ? { viewId: args.viewId } : {}),
        ...(args.nodeIds !== undefined ? { nodeIds: args.nodeIds } : {}),
        ...(args.zoneIds !== undefined ? { zoneIds: args.zoneIds } : {}),
        ...(args.connectorIds !== undefined ? { connectorIds: args.connectorIds } : {}),
        ...(args.textBoxIds !== undefined ? { textBoxIds: args.textBoxIds } : {})
      });
      const saved = await backend.saveDiagram(record.id, document);
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        removed: {
          nodeIds: args.nodeIds ?? [],
          zoneIds: args.zoneIds ?? [],
          connectorIds: args.connectorIds ?? [],
          textBoxIds: args.textBoxIds ?? []
        }
      });
    }
  );

  server.registerTool(
    'auto_layout',
    {
      description:
        'Automatically arrange nodes and enclosing zones cleanly without tile collisions.',
      inputSchema: {
        diagramId: safeIdSchema,
        viewId: z.string().min(1).optional(),
        strategy: z.enum(['layered', 'grid', 'zone-grouped']).optional()
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      const strategy = args.strategy ?? 'layered';
      const updatedDoc = autoLayout(record.document, args.viewId, strategy);
      const saved = await backend.saveDiagram(record.id, updatedDoc);
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        strategy
      });
    }
  );

  server.registerTool(
    'validate_diagram',
    {
      description: 'Validate a diagram against the v2 schema and referential integrity rules.',
      inputSchema: {
        diagramId: safeIdSchema
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      const issues = validateDiagram(record.document);
      const errorCount = issues.filter((issue) => issue.severity === 'error').length;
      const warningCount = issues.filter((issue) => issue.severity === 'warning').length;
      return jsonToolResult({
        id: record.id,
        valid: errorCount === 0,
        errorCount,
        warningCount,
        issues
      });
    }
  );

  server.registerTool(
    'export_svg',
    {
      description: 'Render a Draftcube diagram view as a standalone SVG string.',
      inputSchema: {
        diagramId: safeIdSchema,
        viewId: z.string().min(1).optional(),
        padding: z.number().nonnegative().optional(),
        background: z.string().min(1).optional(),
        showGrid: z.boolean().optional(),
        tileSize: z.number().positive().optional(),
        theme: z.enum(['light', 'dark']).optional(),
        projectFlatIcons: z.boolean().optional(),
        showNodeDescriptions: z.boolean().optional()
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      const svg = exportDiagramToSvg(record.document, {
        ...(args.viewId !== undefined ? { viewId: args.viewId } : {}),
        ...(args.padding !== undefined ? { padding: args.padding } : {}),
        ...(args.background !== undefined ? { background: args.background } : {}),
        ...(args.showGrid !== undefined ? { showGrid: args.showGrid } : {}),
        ...(args.tileSize !== undefined ? { tileSize: args.tileSize } : {}),
        ...(args.theme !== undefined ? { theme: args.theme } : {}),
        ...(args.projectFlatIcons !== undefined ? { projectFlatIcons: args.projectFlatIcons } : {}),
        ...(args.showNodeDescriptions !== undefined
          ? { showNodeDescriptions: args.showNodeDescriptions }
          : {})
      });
      return jsonToolResult({
        id: record.id,
        svg
      });
    }
  );

  server.registerTool(
    'export_png',
    {
      description:
        'Render a Draftcube diagram view as a PNG image content block for visual self-verification. Requires the optional "sharp" peer dependency (or Docker ENABLE_PNG_EXPORT=true); falls back with an actionable install message when unavailable.',
      inputSchema: {
        diagramId: safeIdSchema.optional().describe('Target diagram ID.'),
        id: safeIdSchema.optional().describe('Alias for diagramId.'),
        viewId: z.string().min(1).optional(),
        padding: z.number().nonnegative().optional(),
        background: z.string().min(1).optional(),
        showGrid: z.boolean().optional(),
        tileSize: z.number().positive().optional(),
        theme: z.enum(['light', 'dark']).optional(),
        projectFlatIcons: z.boolean().optional(),
        showNodeDescriptions: z.boolean().optional(),
        scale: z.number().min(0.5).max(3).optional().describe('Rasterization scale (default 1.5).'),
        maxDimension: z
          .number()
          .int()
          .min(256)
          .max(4096)
          .optional()
          .describe('Maximum output width/height in pixels (default 2048, max 4096).')
      }
    },
    async (args) => {
      const diagramId = resolveDiagramId(args);
      const record = await getDiagramOrThrow(backend, diagramId);
      const svg = exportDiagramToSvg(record.document, {
        ...(args.viewId !== undefined ? { viewId: args.viewId } : {}),
        ...(args.padding !== undefined ? { padding: args.padding } : {}),
        ...(args.background !== undefined ? { background: args.background } : {}),
        ...(args.showGrid !== undefined ? { showGrid: args.showGrid } : {}),
        ...(args.tileSize !== undefined ? { tileSize: args.tileSize } : {}),
        ...(args.theme !== undefined ? { theme: args.theme } : {}),
        ...(args.projectFlatIcons !== undefined ? { projectFlatIcons: args.projectFlatIcons } : {}),
        ...(args.showNodeDescriptions !== undefined
          ? { showNodeDescriptions: args.showNodeDescriptions }
          : {})
      });
      const rendered = await renderSvgToPng(svg, {
        scale: args.scale ?? 1.5,
        maxDimension: args.maxDimension ?? 2048
      });
      return {
        content: [
          {
            type: 'image' as const,
            data: rendered.data.toString('base64'),
            mimeType: 'image/png'
          },
          {
            type: 'text' as const,
            text: JSON.stringify(
              {
                id: record.id,
                width: rendered.width,
                height: rendered.height,
                bytes: rendered.data.byteLength
              },
              null,
              2
            )
          }
        ]
      };
    }
  );

  server.registerTool(
    'list_templates',
    {
      description: 'List all built-in starter architecture templates with component counts.',
      inputSchema: {}
    },
    async () => {
      return jsonToolResult({
        templates: STARTER_TEMPLATES,
        count: STARTER_TEMPLATES.length
      });
    }
  );

  server.registerTool(
    'apply_template',
    {
      description:
        'Create a new diagram from a starter template or apply a starter template to an existing diagram view.',
      inputSchema: {
        templateId: z.string().min(1),
        diagramId: safeIdSchema.optional(),
        viewId: z.string().min(1).optional(),
        title: z.string().min(1).max(200).optional()
      }
    },
    async (args) => {
      if (args.diagramId !== undefined) {
        const record = await getDiagramOrThrow(backend, args.diagramId);
        const targetViewId = args.viewId ?? record.document.views[0]?.id;
        if (!targetViewId) {
          throw new Error(`Diagram "${record.id}" has no views.`);
        }
        const updatedDoc = applyTemplateToView(record.document, targetViewId, args.templateId);
        const saved = await backend.saveDiagram(record.id, updatedDoc);
        return jsonToolResult({
          id: saved.id,
          revision: saved.revision,
          updatedAt: saved.updatedAt,
          viewId: targetViewId,
          templateId: args.templateId,
          summary: summarizeDocument(saved.document)
        });
      }

      const doc = createDiagramFromTemplate(args.templateId, args.title);
      const saved = await backend.createDiagram({
        title: doc.title,
        document: doc
      });
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        templateId: args.templateId,
        summary: summarizeDocument(saved.document)
      });
    }
  );

  server.registerTool(
    'manage_view',
    {
      description: 'Create, rename, duplicate, or remove a view in a Draftcube diagram.',
      inputSchema: {
        diagramId: safeIdSchema,
        action: z.enum(['upsert', 'remove']),
        viewId: safeIdSchema,
        name: z.string().min(1).optional(),
        description: z.string().optional(),
        duplicateFromViewId: z.string().min(1).optional(),
        parentViewId: z.string().min(1).nullable().optional()
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      let nextDocument: DiagramDocument;

      if (args.action === 'upsert') {
        const viewName = args.name?.trim();
        if (!viewName) {
          throw new Error('A non-empty "name" is required when action is "upsert".');
        }
        const { document } = applyCommand(record.document, {
          type: 'upsertView',
          id: args.viewId,
          name: viewName,
          ...(args.description !== undefined ? { description: args.description } : {}),
          ...(args.duplicateFromViewId !== undefined
            ? { duplicateFromViewId: args.duplicateFromViewId }
            : {}),
          ...(args.parentViewId !== undefined ? { parentViewId: args.parentViewId } : {})
        });
        nextDocument = document;
      } else {
        const { document } = applyCommand(record.document, {
          type: 'removeView',
          id: args.viewId
        });
        nextDocument = document;
      }

      const saved = await backend.saveDiagram(record.id, nextDocument);
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        views: saved.document.views.map((view) => ({
          id: view.id,
          name: view.name
        }))
      });
    }
  );

  server.registerTool(
    'manage_overlay',
    {
      description:
        'Create, update, or remove a document-level overlay network (e.g., Tailscale, WireGuard, NetBird). Removing an overlay clears references from all nodes.',
      inputSchema: {
        diagramId: safeIdSchema,
        action: z.enum(['upsert', 'remove']),
        id: safeIdSchema,
        name: z.string().min(1).max(64).optional(),
        color: colorInputSchema.optional(),
        cidr: z.string().min(1).max(64).optional()
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      let nextDocument: DiagramDocument;

      if (args.action === 'upsert') {
        const overlayName = args.name?.trim();
        if (!overlayName) {
          throw new Error('A non-empty "name" is required when action is "upsert".');
        }
        const { document } = applyCommand(record.document, {
          type: 'upsertOverlay',
          overlay: {
            id: args.id,
            name: overlayName,
            ...(args.color !== undefined ? { color: args.color } : {}),
            ...(args.cidr !== undefined ? { cidr: args.cidr } : {})
          }
        });
        nextDocument = document;
      } else {
        const { document } = applyCommand(record.document, {
          type: 'removeOverlay',
          id: args.id
        });
        nextDocument = document;
      }

      const saved = await backend.saveDiagram(record.id, nextDocument);
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        overlays: saved.document.overlays
      });
    }
  );

  server.registerTool(
    'upsert_textbox',
    {
      description: 'Create or update an isometric text annotation box in a diagram view.',
      inputSchema: {
        diagramId: safeIdSchema,
        viewId: z.string().min(1).optional(),
        id: safeIdSchema,
        tile: coordsInputSchema,
        content: z.string().min(1).max(500),
        fontSize: z.number().min(8).max(48).optional(),
        orientation: z.enum(['X', 'Y']).optional()
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      const { document } = applyCommand(record.document, {
        type: 'upsertTextBox',
        ...(args.viewId !== undefined ? { viewId: args.viewId } : {}),
        id: args.id,
        tile: args.tile,
        content: args.content,
        ...(args.fontSize !== undefined ? { fontSize: args.fontSize } : {}),
        ...(args.orientation !== undefined ? { orientation: args.orientation } : {})
      });
      const saved = await backend.saveDiagram(record.id, document);
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        textBoxId: args.id
      });
    }
  );

  server.registerTool(
    'upsert_custom_icon',
    {
      description:
        'Add or update a custom SVG icon on a diagram after validating against active script payloads.',
      inputSchema: {
        diagramId: safeIdSchema,
        id: safeIdSchema,
        name: z.string().min(1).max(120),
        svg: z.string().min(1).max(150_000),
        isIsometric: z.boolean().optional(),
        scale: z.number().min(MIN_ICON_SCALE).max(MAX_ICON_SCALE).optional()
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      const dataUrl = buildSafeSvgDataUrl(args.svg);
      const isIsometric = args.isIsometric ?? false;
      const { document } = applyCommand(record.document, {
        type: 'upsertCustomIcon',
        icon: {
          id: args.id,
          name: args.name,
          url: dataUrl,
          isIsometric,
          collection: 'custom',
          ...(args.scale !== undefined ? { scale: args.scale } : {})
        }
      });
      const saved = await backend.saveDiagram(record.id, document);
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        iconId: args.id,
        name: args.name,
        isIsometric
      });
    }
  );

  server.registerTool(
    'batch_commands',
    {
      description:
        'Atomically execute multiple DiagramCommand mutations in a single save and live sync broadcast. Supports semantic zoneId and relativeTo placement on upsertNode commands, including references to zones or nodes created earlier in the same batch.',
      inputSchema: {
        diagramId: safeIdSchema,
        commands: z.array(commandInputSchema).min(1).max(100)
      }
    },
    async (args) => {
      const record = await getDiagramOrThrow(backend, args.diagramId);
      let currentDoc = record.document;

      for (const rawCommand of args.commands) {
        let resolvedCommand: DiagramCommand;
        if (rawCommand.type === 'upsertNode') {
          const tile = resolveNodeTile(currentDoc, rawCommand);
          const { zoneId: _zoneId, relativeTo: _relativeTo, ...nodeFields } = rawCommand;
          resolvedCommand = {
            ...nodeFields,
            tile
          };
        } else {
          resolvedCommand = rawCommand;
        }
        currentDoc = applyCommand(currentDoc, resolvedCommand).document;
      }

      const saved = await backend.saveDiagram(record.id, currentDoc);
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        appliedCount: args.commands.length,
        summary: summarizeDocument(saved.document)
      });
    }
  );

  server.registerTool(
    'import_infrastructure',
    {
      description:
        'Deterministically import Compose Spec (Docker/Podman Compose), Podman Quadlet units (.container/.pod/.network/.volume), podman generate kube, or Kubernetes / helm template YAML into a validated, auto-laid-out isometric diagram. Secret and env values are strictly redacted.',
      inputSchema: {
        format: z.enum(['auto', 'compose', 'quadlet', 'kubernetes']).optional(),
        content: z.string().optional(),
        files: z.record(z.string(), z.string()).optional(),
        diagramId: safeIdSchema.optional(),
        viewId: z.string().min(1).optional(),
        title: z.string().min(1).max(200).optional(),
        includeVolumes: z.boolean().optional(),
        includeConfigResources: z.boolean().optional(),
        groupSingleNamespaceByTier: z.boolean().optional()
      }
    },
    async (args) => {
      if (!args.content?.trim() && (!args.files || Object.keys(args.files).length === 0)) {
        throw new Error('Provide either "content" or a non-empty "files" map to import.');
      }

      const result = importInfrastructure(
        {
          ...(args.content !== undefined ? { content: args.content } : {}),
          ...(args.files !== undefined ? { files: args.files } : {})
        },
        {
          ...(args.format !== undefined ? { format: args.format } : {}),
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.includeVolumes !== undefined ? { includeVolumes: args.includeVolumes } : {}),
          ...(args.includeConfigResources !== undefined
            ? { includeConfigResources: args.includeConfigResources }
            : {}),
          ...(args.groupSingleNamespaceByTier !== undefined
            ? { groupSingleNamespaceByTier: args.groupSingleNamespaceByTier }
            : {})
        }
      );

      if (args.diagramId !== undefined) {
        const record = await getDiagramOrThrow(backend, args.diagramId);
        const nextDoc = structuredClone(record.document);
        const targetView = args.viewId
          ? nextDoc.views.find((v) => v.id === args.viewId)
          : nextDoc.views[0];
        if (!targetView) {
          throw new Error(
            `View "${args.viewId ?? 'default'}" not found in diagram "${record.id}".`
          );
        }

        const importedView = result.document.views[0];
        if (!importedView) {
          throw new Error('Imported infrastructure document did not produce a view.');
        }

        const itemMap = new Map(nextDoc.items.map((item) => [item.id, item]));
        for (const item of result.document.items) {
          itemMap.set(item.id, structuredClone(item));
        }
        nextDoc.items = Array.from(itemMap.values());

        const colorIds = new Set(nextDoc.colors.map((c) => c.id));
        for (const color of result.document.colors) {
          if (!colorIds.has(color.id)) {
            nextDoc.colors.push(structuredClone(color));
          }
        }

        targetView.items = structuredClone(importedView.items);
        targetView.zones = structuredClone(importedView.zones);
        targetView.connectors = structuredClone(importedView.connectors);
        targetView.textBoxes = structuredClone(importedView.textBoxes);

        const saved = await backend.saveDiagram(record.id, nextDoc);
        return jsonToolResult({
          id: saved.id,
          revision: saved.revision,
          updatedAt: saved.updatedAt,
          viewId: targetView.id,
          format: result.format,
          importSummary: result.summary,
          warnings: result.warnings,
          summary: summarizeDocument(saved.document),
          validationIssues: validateDiagram(saved.document)
        });
      }

      const saved = await backend.createDiagram({
        title: result.document.title,
        document: result.document
      });
      return jsonToolResult({
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        format: result.format,
        importSummary: result.summary,
        warnings: result.warnings,
        summary: summarizeDocument(saved.document),
        validationIssues: validateDiagram(saved.document)
      });
    }
  );

  // --- MCP Prompts ---

  server.registerPrompt(
    'design_architecture',
    {
      title: 'Design Isometric Architecture',
      description:
        'Guided workflow to design a clean, collision-free isometric architecture diagram using Draftcube MCP tools.',
      argsSchema: {
        systemDescription: z.string().optional(),
        style: z.enum(['layered', 'zone-grouped', 'grid']).optional()
      }
    },
    async (args) => {
      const layoutStyle = args.style ?? 'zone-grouped';
      const systemContext = args.systemDescription?.trim()
        ? `Target system:\n${args.systemDescription.trim()}\n\n`
        : '';

      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `${systemContext}Follow this structured workflow to author a clean isometric Draftcube diagram (preferred layout style: "${layoutStyle}"):
1. Discover assets: inspect \`templates://catalog\` (or call \`list_templates\`) and \`search_icons\` to find matching \`core:*\` or installed pack icon IDs.
2. Initialize diagram: use \`apply_template\` if a starter template fits, or \`create_diagram\` for a custom build.
3. Structure & populate atomically: define bounding zones first, then add nodes, connectors, and optional \`upsertTextBox\` annotations via \`batch_commands\` so the diagram updates in one atomic revision.
4. Arrange layout: run \`auto_layout\` with \`strategy: "${layoutStyle}"\` to eliminate tile collisions and neatly fit zones.
5. Verify & render: run \`validate_diagram\` to ensure 0 errors, then call \`export_svg\` to inspect the final isometric render.`
            }
          }
        ]
      };
    }
  );

  server.registerPrompt(
    'review_diagram',
    {
      title: 'Review Architecture Diagram',
      description:
        'Audit an existing Draftcube diagram for schema issues, layout overlaps, label spacing, and zone organization.',
      argsSchema: {
        diagramId: safeIdSchema
      }
    },
    async (args) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Perform a thorough architectural and visual review of diagram "${args.diagramId}":
1. Read the \`diagram://${args.diagramId}\` resource (and \`diagram://${args.diagramId}/svg\` if helpful) to inspect all views, nodes, zones, connectors, and text boxes.
2. Call \`validate_diagram\` with \`diagramId: "${args.diagramId}"\` and report any errors or warnings.
3. Check for layout issues: overlapping or cramped node tiles, missing or crowded \`labelHeight\` values, ungrouped nodes that belong in zones, crossing/ambiguous connectors, and missing connector descriptions.
4. Propose concrete, minimal edits (e.g. via \`batch_commands\` or \`auto_layout\`) to fix every issue.`
          }
        }
      ]
    })
  );

  return server;
};
