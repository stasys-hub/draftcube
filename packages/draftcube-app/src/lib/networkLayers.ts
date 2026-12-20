import type { Connector, ConnectorCategory, ConnectorStyle, NodeItem } from '@draftcube/core';

/** Presentation preset metadata for a connector link layer category. */
export interface ConnectorCategoryMeta {
  id: ConnectorCategory;
  label: string;
  style: ConnectorStyle;
  color: string;
}

/** Ordered catalog of connector link layer categories and their default styling presets. */
export const CONNECTOR_CATEGORIES: readonly ConnectorCategoryMeta[] = [
  { id: 'network', label: 'Network', style: 'SOLID', color: '#3b82f6' },
  { id: 'tunnel', label: 'Tunnel', style: 'DASHED', color: '#6366f1' },
  { id: 'wireless', label: 'Wireless', style: 'DOTTED', color: '#0ea5e9' },
  { id: 'power', label: 'Power', style: 'DOTTED', color: '#f59e0b' },
  { id: 'storage', label: 'Storage', style: 'SOLID', color: '#10b981' },
  { id: 'mgmt', label: 'Mgmt', style: 'DASHED', color: '#64748b' }
];

/** Default swatch palette offered when creating a new overlay network. */
export const OVERLAY_COLOR_PRESETS: readonly string[] = [
  '#6366f1',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6'
];

/** Looks up the preset metadata for a connector category, if defined. */
export const getConnectorCategoryMeta = (
  category?: ConnectorCategory
): ConnectorCategoryMeta | undefined =>
  category ? CONNECTOR_CATEGORIES.find((entry) => entry.id === category) : undefined;

/** Formats a connector label pill text by combining description and optional speed/tag. */
export const formatConnectorLabel = (connector: Pick<Connector, 'description' | 'speed'>): string =>
  [connector.description?.trim(), connector.speed?.trim()].filter(Boolean).join(' · ');

/** Formats a node's monospace sub-label text by combining optional IP and subtitle. */
export const formatNodeSubLabel = (item?: Pick<NodeItem, 'ip' | 'subtitle'>): string =>
  [item?.ip?.trim(), item?.subtitle?.trim()].filter(Boolean).join(' · ');

/** Derives a schema-safe overlay ID from a display name, avoiding collisions with `existingIds`. */
export const createOverlayId = (name: string, existingIds: ReadonlySet<string>): string => {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'overlay';
  if (!existingIds.has(base)) return base;
  let index = 2;
  while (existingIds.has(`${base}-${index}`)) {
    index += 1;
  }
  return `${base}-${index}`;
};
