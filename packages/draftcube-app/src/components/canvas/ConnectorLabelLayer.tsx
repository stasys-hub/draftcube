import {
  type ConnectorCategory,
  type ConnectorLabelCandidate,
  type CustomIcon,
  computeNodeLabelLayout,
  DEFAULT_TILE_SIZE,
  formatNodeDescriptionLines,
  getCoreIcon,
  isoToScreen,
  type LabelBounds,
  type NodeItem,
  resolveConnectorLabelPlacements,
  type ViewNode
} from '@draftcube/core';
import { useMemo } from 'react';
import { formatConnectorLabel, formatNodeSubLabel } from '@/lib/networkLayers';
import type { ConnectorLabelMode } from '@/types/editor';
import { resolveDiagramColor } from './canvasMath';
import type { RoutedConnectorEntry } from './connectorRouting';
import { computeNodeVisualMetrics } from './NodeIconVisual';

export interface ConnectorLabelLayerProps {
  /** Precomputed routed connector entries for the active view. */
  routedEntries: readonly RoutedConnectorEntry[];
  /** Positioned nodes in the active view used as visual collision obstacles. */
  viewNodes: readonly ViewNode[];
  /** Node metadata catalog for computing node label and description obstacles. */
  items: readonly NodeItem[];
  /** Custom uploaded icons stored on the document. */
  customIcons: readonly CustomIcon[];
  /** Document color palette lookup map. */
  colorMap: ReadonlyMap<string, string>;
  /** Selected connector IDs for accent border highlighting. */
  selectedConnectorIds: readonly string[];
  /** Full horizontal width of one isometric tile in world pixels. */
  tileSize?: number;
  /** Whether flat 2D icons are projected onto 2.5D tiles. */
  projectFlatIcons?: boolean;
  /** Whether node descriptions are currently displayed on the canvas. */
  showNodeDescriptions?: boolean;
  /** Whether node IP/sub-labels are currently displayed on the canvas. */
  showNetworkBadges?: boolean;
  /** Optional list of connector link categories hidden from rendering. */
  hiddenConnectorCategories?: readonly ConnectorCategory[];
  /** Label pill density mode (`'compact'` default, `'full'`, or `'hover'`). */
  labelMode?: ConnectorLabelMode;
  /** Currently hovered connector ID (used when `labelMode === 'hover'`). */
  hoveredConnectorId?: string | null;
}

const DEFAULT_CONNECTOR_COLOR = '#64748b';
const COMPACT_PILL_HEIGHT = 16;
const NODE_OBSTACLE_PAD_X = 6;
const NODE_OBSTACLE_PAD_Y = 4;

const estimateCompactPillWidth = (text: string): number => Math.max(30, text.length * 5.9 + 11);

/**
 * Dedicated top SVG overlay layer that renders connector label pills above `NodeLayer`
 * so pills are never occluded by node icons, while gently sliding colliding default (`0.5`)
 * labels along their connector paths.
 */
export function ConnectorLabelLayer({
  routedEntries,
  viewNodes,
  items,
  customIcons,
  colorMap,
  selectedConnectorIds,
  tileSize = DEFAULT_TILE_SIZE,
  projectFlatIcons = true,
  showNodeDescriptions = true,
  showNetworkBadges = true,
  hiddenConnectorCategories = [],
  labelMode = 'compact',
  hoveredConnectorId = null
}: ConnectorLabelLayerProps) {
  const selectedSet = useMemo(() => new Set(selectedConnectorIds), [selectedConnectorIds]);

  const nodeObstacles = useMemo<LabelBounds[]>(() => {
    const itemMap = new Map<string, NodeItem>(items.map((item) => [item.id, item]));
    const customIconMap = new Map<string, CustomIcon>(customIcons.map((icon) => [icon.id, icon]));
    const obstacles: LabelBounds[] = [];

    for (const viewNode of viewNodes) {
      const item = itemMap.get(viewNode.id);
      const label = item?.name ?? viewNode.id;
      const iconId = item?.icon ?? 'core:server';
      const coreIcon = getCoreIcon(iconId);
      const customIcon = coreIcon ? undefined : customIconMap.get(iconId);
      const metrics = computeNodeVisualMetrics(
        iconId,
        customIcon,
        undefined,
        tileSize,
        projectFlatIcons,
        viewNode.iconScale
      );
      const c = isoToScreen(viewNode.tile, tileSize);

      // Node icon footprint obstacle (endpoint-tagged so long links stay centered)
      const activeExtrude =
        (metrics.isFlatCustomIcon ? tileSize * 0.14 : tileSize * 0.34) * metrics.effectiveScale;
      const iconBoxW =
        Math.max(metrics.activeHalfW * 2, tileSize * 0.72 * metrics.effectiveScale) +
        NODE_OBSTACLE_PAD_X * 2;
      const iconBoxH =
        Math.max(
          metrics.activeHalfH * 2 + activeExtrude,
          tileSize * 0.72 * metrics.effectiveScale
        ) +
        NODE_OBSTACLE_PAD_Y * 2;
      obstacles.push({
        x: c.x - iconBoxW / 2,
        y: c.y - iconBoxH * 0.65,
        width: iconBoxW,
        height: iconBoxH,
        nodeId: viewNode.id
      });

      // Combined padded obstacle covering node title + optional sub-label + optional description.
      // Intentionally omits `nodeId` so connector pills stay clear of endpoint node names too.
      const pillWidth = Math.max(46, label.length * 6.9 + 16);
      const subLabelText = showNetworkBadges ? formatNodeSubLabel(item) : '';
      const subLabelHeight = subLabelText.length > 0 ? 14 : 0;
      const subLabelWidth =
        subLabelText.length > 0 ? Math.max(40, Math.min(200, subLabelText.length * 5.8 + 12)) : 0;
      const descLines = showNodeDescriptions ? formatNodeDescriptionLines(item?.description) : [];
      const descLineHeight = 11.5;
      const descHeight = descLines.length > 0 ? descLines.length * descLineHeight + 6 : 0;
      const descWidth =
        descLines.length > 0
          ? Math.max(
              pillWidth,
              Math.min(184, Math.max(...descLines.map((line) => line.length)) * 5.6 + 14)
            )
          : 0;
      const stackBelowPillHeight =
        subLabelHeight + (subLabelHeight > 0 && descHeight > 0 ? 3 : 0) + descHeight;
      const labelLayout = computeNodeLabelLayout({
        centerY: c.y,
        activeHalfH: metrics.labelAnchorHalfH,
        labelHeight: viewNode.labelHeight,
        descHeight: stackBelowPillHeight
      });

      const stackTop = labelLayout.labelY - 11 - NODE_OBSTACLE_PAD_Y;
      const stackBottom =
        (stackBelowPillHeight > 0
          ? labelLayout.descTop + stackBelowPillHeight
          : labelLayout.labelY + 7) + NODE_OBSTACLE_PAD_Y;
      const stackWidth = Math.max(pillWidth, subLabelWidth, descWidth) + NODE_OBSTACLE_PAD_X * 2;
      obstacles.push({
        x: c.x - stackWidth / 2,
        y: stackTop,
        width: stackWidth,
        height: stackBottom - stackTop
      });
    }

    return obstacles;
  }, [
    customIcons,
    items,
    projectFlatIcons,
    showNetworkBadges,
    showNodeDescriptions,
    tileSize,
    viewNodes
  ]);

  const resolvedLabels = useMemo(() => {
    const hiddenSet =
      hiddenConnectorCategories.length > 0 ? new Set(hiddenConnectorCategories) : null;
    const candidates: ConnectorLabelCandidate[] = [];
    const entryById = new Map<
      string,
      { entry: RoutedConnectorEntry; text: string; fullText: string }
    >();

    for (const entry of routedEntries) {
      if (hiddenSet && entry.connector.category && hiddenSet.has(entry.connector.category)) {
        continue;
      }
      if (
        labelMode === 'hover' &&
        !selectedSet.has(entry.connector.id) &&
        hoveredConnectorId !== entry.connector.id
      ) {
        continue;
      }
      const labelText = formatConnectorLabel(entry.connector, labelMode);
      if (labelText.length === 0) continue;
      const fullText = formatConnectorLabel(entry.connector, 'full');
      const endpointNodeIds = entry.connector.anchors
        .map((anchor) => anchor.ref.item)
        .filter((id): id is string => typeof id === 'string');
      candidates.push({
        id: entry.connector.id,
        text: labelText,
        points: entry.points,
        ...(entry.connector.labelPosition !== undefined
          ? { explicitPosition: entry.connector.labelPosition }
          : {}),
        ...(endpointNodeIds.length > 0 ? { endpointNodeIds } : {})
      });
      entryById.set(entry.connector.id, { entry, text: labelText, fullText });
    }

    if (candidates.length === 0) return [];

    return resolveConnectorLabelPlacements(candidates, nodeObstacles)
      .map((resolved) => {
        const matched = entryById.get(resolved.id);
        if (!matched) return null;
        return {
          resolved,
          connector: matched.entry.connector,
          text: matched.text,
          fullText: matched.fullText
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [
    hiddenConnectorCategories,
    hoveredConnectorId,
    labelMode,
    nodeObstacles,
    routedEntries,
    selectedSet
  ]);

  if (resolvedLabels.length === 0) {
    return null;
  }

  return (
    <g className="draftcube-connector-labels" pointerEvents="none">
      {resolvedLabels.map(({ resolved, connector, text, fullText }) => {
        const isSelected = selectedSet.has(connector.id);
        const baseColor = resolveDiagramColor(connector.color, colorMap, DEFAULT_CONNECTOR_COLOR);
        const strokeColor = isSelected ? 'var(--accent)' : baseColor;
        const { point, position } = resolved;
        const width = estimateCompactPillWidth(text);
        const height = COMPACT_PILL_HEIGHT;

        return (
          <g
            key={connector.id}
            pointerEvents="none"
            data-connector-label={connector.id}
            data-label-position={String(position)}
          >
            {fullText.length > 0 && <title>{fullText}</title>}
            <rect
              x={point.x - width / 2}
              y={point.y - height / 2}
              width={width}
              height={height}
              rx={8}
              fill="var(--surface-elevated)"
              stroke={strokeColor}
              strokeWidth={1}
            />
            <text
              x={point.x}
              y={point.y + 3.2}
              textAnchor="middle"
              fontSize={10}
              fontWeight={600}
              fill="var(--text-primary)"
              style={{ userSelect: 'none' }}
            >
              {text}
            </text>
          </g>
        );
      })}
    </g>
  );
}
