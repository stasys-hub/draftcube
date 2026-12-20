import { z } from 'zod';

/** Current Draftcube v2 diagram schema version. */
export const SCHEMA_VERSION = '2.0' as const;

/** Safe identifier pattern for diagram IDs and element IDs (prevents path traversal). */
export const SAFE_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;

/** Minimum allowed icon scale factor on nodes and custom icons. */
export const MIN_ICON_SCALE = 0.4;

/** Maximum allowed icon scale factor on nodes and custom icons. */
export const MAX_ICON_SCALE = 2.5;

export const safeIdSchema = z
  .string()
  .regex(
    SAFE_ID_REGEX,
    'ID must start with an alphanumeric character and contain only letters, digits, hyphens, or underscores (max 128 chars).'
  );

export const coordsSchema = z.object({
  x: z.number().int(),
  y: z.number().int()
});

export const sizeSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive()
});

export const colorSchema = z.object({
  id: z.string().min(1),
  value: z.string().min(1)
});

export const customIconSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  url: z.string().min(1),
  isIsometric: z.boolean().default(true),
  collection: z.string().default('custom'),
  scale: z.number().min(MIN_ICON_SCALE).max(MAX_ICON_SCALE).optional()
});

export const nodeItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  icon: z.string().min(1).default('core:server'),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  ip: z.string().min(1).max(64).optional(),
  subtitle: z.string().min(1).max(80).optional(),
  overlays: z.array(z.string().min(1)).optional()
});

export const zoneNetworkBadgeEdgeSchema = z.enum([
  'bottom-right',
  'bottom-left',
  'top-left',
  'top-right'
]);

export const zoneNetworkSchema = z.object({
  cidr: z.string().min(1).max(64).optional(),
  vlanId: z.number().int().min(1).max(4094).optional(),
  gateway: z.string().min(1).max(64).optional(),
  note: z.string().max(120).optional(),
  badgeEdge: zoneNetworkBadgeEdgeSchema.optional()
});

export const viewNodeSchema = z.object({
  id: z.string().min(1),
  tile: coordsSchema,
  labelHeight: z.number().min(0).max(400).optional(),
  iconScale: z.number().min(MIN_ICON_SCALE).max(MAX_ICON_SCALE).optional(),
  linkedViewId: z.string().min(1).optional()
});

export const zoneSchema = z.object({
  id: z.string().min(1),
  from: coordsSchema,
  to: coordsSchema,
  color: z.string().min(1).optional(),
  label: z.string().optional(),
  linkedViewId: z.string().min(1).optional(),
  network: zoneNetworkSchema.optional()
});

export const connectorAnchorRefSchema = z
  .object({
    item: z.string().min(1).optional(),
    tile: coordsSchema.optional(),
    anchor: z.string().min(1).optional()
  })
  .refine((ref) => Boolean(ref.item || ref.tile || ref.anchor), {
    message: 'Connector anchor ref must specify item, tile, or anchor.'
  });

export const connectorAnchorSchema = z.object({
  id: z.string().min(1),
  ref: connectorAnchorRefSchema
});

export const connectorStyleSchema = z.enum(['SOLID', 'DASHED', 'DOTTED']);
export const connectorDirectionSchema = z.enum(['FORWARD', 'BACKWARD', 'BIDIRECTIONAL', 'NONE']);
export const connectorCategorySchema = z.enum([
  'network',
  'tunnel',
  'wireless',
  'power',
  'storage',
  'mgmt'
]);

export const overlayNetworkSchema = z.object({
  id: safeIdSchema,
  name: z.string().min(1).max(64),
  color: z.string().min(1).optional(),
  cidr: z.string().min(1).max(64).optional()
});

export const connectorSchema = z.object({
  id: z.string().min(1),
  anchors: z.array(connectorAnchorSchema).min(2),
  color: z.string().min(1).optional(),
  width: z.number().positive().max(40).default(10),
  style: connectorStyleSchema.default('SOLID'),
  direction: connectorDirectionSchema.default('FORWARD'),
  description: z.string().optional(),
  labelPosition: z.number().min(0).max(1).optional(),
  animated: z.boolean().optional(),
  category: connectorCategorySchema.optional(),
  speed: z.string().min(1).max(32).optional()
});

export const textBoxSchema = z.object({
  id: z.string().min(1),
  tile: coordsSchema,
  content: z.string().min(1),
  fontSize: z.number().positive().max(120).default(16),
  orientation: z.enum(['X', 'Y']).default('X')
});

export const viewSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  parentViewId: z.string().min(1).optional(),
  items: z.array(viewNodeSchema).default([]),
  zones: z.array(zoneSchema).default([]),
  connectors: z.array(connectorSchema).default([]),
  textBoxes: z.array(textBoxSchema).default([])
});

export const diagramDocumentSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION),
  id: safeIdSchema.optional(),
  title: z.string().min(1).max(200),
  description: z.string().optional(),
  colors: z.array(colorSchema).default([]),
  customIcons: z.array(customIconSchema).default([]),
  overlays: z.array(overlayNetworkSchema).default([]),
  items: z.array(nodeItemSchema).default([]),
  views: z.array(viewSchema).min(1)
});

export type Coords = z.infer<typeof coordsSchema>;
export type Size = z.infer<typeof sizeSchema>;
export type DiagramColor = z.infer<typeof colorSchema>;
export type CustomIcon = z.infer<typeof customIconSchema>;
export type OverlayNetwork = z.infer<typeof overlayNetworkSchema>;
export type NodeItem = z.infer<typeof nodeItemSchema>;
export type ViewNode = z.infer<typeof viewNodeSchema>;
export type ZoneNetworkBadgeEdge = z.infer<typeof zoneNetworkBadgeEdgeSchema>;
export type ZoneNetwork = z.infer<typeof zoneNetworkSchema>;
export type Zone = z.infer<typeof zoneSchema>;
export type ConnectorAnchorRef = z.infer<typeof connectorAnchorRefSchema>;
export type ConnectorAnchor = z.infer<typeof connectorAnchorSchema>;
export type ConnectorStyle = z.infer<typeof connectorStyleSchema>;
export type ConnectorDirection = z.infer<typeof connectorDirectionSchema>;
export type ConnectorCategory = z.infer<typeof connectorCategorySchema>;
export type Connector = z.infer<typeof connectorSchema>;
export type TextBox = z.infer<typeof textBoxSchema>;
export type DiagramView = z.infer<typeof viewSchema>;
export type DiagramDocument = z.infer<typeof diagramDocumentSchema>;

/** Default palette included in newly created diagrams. */
export const DEFAULT_COLORS: ReadonlyArray<DiagramColor> = [
  { id: 'blue', value: '#3b82f6' },
  { id: 'indigo', value: '#6366f1' },
  { id: 'emerald', value: '#10b981' },
  { id: 'amber', value: '#f59e0b' },
  { id: 'rose', value: '#f43f5e' },
  { id: 'slate', value: '#64748b' }
];

/**
 * Exports the versioned JSON Schema representation of `diagramDocumentSchema`
 * for LLM structured outputs and external validators.
 *
 * @returns JSON Schema object generated from Zod v4.
 */
export const exportDiagramJsonSchema = (): Record<string, unknown> => {
  return z.toJSONSchema(diagramDocumentSchema) as Record<string, unknown>;
};

/**
 * Creates a clean, valid v2 `DiagramDocument` with default colors and a single main view.
 *
 * @param title - Human-readable diagram title.
 * @param id - Optional safe diagram identifier.
 * @returns Newly initialized `DiagramDocument`.
 */
export const createEmptyDiagram = (title: string, id?: string): DiagramDocument => {
  return diagramDocumentSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...(id ? { id } : {}),
    title,
    colors: [...DEFAULT_COLORS],
    customIcons: [],
    overlays: [],
    items: [],
    views: [
      {
        id: 'main',
        name: 'Main',
        items: [],
        zones: [],
        connectors: [],
        textBoxes: []
      }
    ]
  });
};
