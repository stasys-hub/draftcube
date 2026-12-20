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
}

const DEFAULT_CONNECTOR_COLOR = '#64748b';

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
  hiddenConnectorCategories = []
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

      // Node icon footprint obstacle
      const activeExtrude =
        (metrics.isFlatCustomIcon ? tileSize * 0.14 : tileSize * 0.34) * metrics.effectiveScale;
      const iconBoxW = Math.max(metrics.activeHalfW * 2, tileSize * 0.72 * metrics.effectiveScale);
      const iconBoxH = Math.max(
        metrics.activeHalfH * 2 + activeExtrude,
        tileSize * 0.72 * metrics.effectiveScale
      );
      obstacles.push({
        x: c.x - iconBoxW / 2,
        y: c.y - iconBoxH * 0.65,
        width: iconBoxW,
        height: iconBoxH,
        nodeId: viewNode.id
      });

      // Node label pill + optional sub-label + optional description obstacle
      const pillWidth = Math.max(46, label.length * 6.9 + 16);
      const subLabelText = showNetworkBadges ? formatNodeSubLabel(item) : '';
      const subLabelHeight = subLabelText.length > 0 ? 14 : 0;
      const descLines = showNodeDescriptions ? formatNodeDescriptionLines(item?.description) : [];
      const descLineHeight = 11.5;
      const descHeight = descLines.length > 0 ? descLines.length * descLineHeight + 6 : 0;
      const stackBelowPillHeight =
        subLabelHeight + (subLabelHeight > 0 && descHeight > 0 ? 3 : 0) + descHeight;
      const labelLayout = computeNodeLabelLayout({
        centerY: c.y,
        activeHalfH: metrics.labelAnchorHalfH,
        labelHeight: viewNode.labelHeight,
        descHeight: stackBelowPillHeight
      });

      obstacles.push({
        x: c.x - pillWidth / 2,
        y: labelLayout.labelY - 11,
        width: pillWidth,
        height: 18,
        nodeId: viewNode.id
      });

      if (subLabelHeight > 0) {
        const subWidth = Math.max(40, Math.min(200, subLabelText.length * 5.8 + 12));
        obstacles.push({
          x: c.x - subWidth / 2,
          y: labelLayout.descTop,
          width: subWidth,
          height: subLabelHeight,
          nodeId: viewNode.id
        });
      }

      if (descLines.length > 0) {
        const descBoxTop =
          subLabelHeight > 0 ? labelLayout.descTop + subLabelHeight + 3 : labelLayout.descTop;
        const maxDescChars = Math.max(...descLines.map((line) => line.length));
        const descWidth = Math.max(pillWidth, Math.min(184, maxDescChars * 5.6 + 14));
        obstacles.push({
          x: c.x - descWidth / 2,
          y: descBoxTop,
          width: descWidth,
          height: descHeight,
          nodeId: viewNode.id
        });
      }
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
    const entryById = new Map<string, { entry: RoutedConnectorEntry; text: string }>();

    for (const entry of routedEntries) {
      if (hiddenSet && entry.connector.category && hiddenSet.has(entry.connector.category)) {
        continue;
      }
      const labelText = formatConnectorLabel(entry.connector);
      if (labelText.length === 0) continue;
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
      entryById.set(entry.connector.id, { entry, text: labelText });
    }

    if (candidates.length === 0) return [];

    return resolveConnectorLabelPlacements(candidates, nodeObstacles)
      .map((resolved) => {
        const matched = entryById.get(resolved.id);
        if (!matched) return null;
        return {
          resolved,
          connector: matched.entry.connector,
          text: matched.text
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [hiddenConnectorCategories, nodeObstacles, routedEntries]);

  if (resolvedLabels.length === 0) {
    return null;
  }

  return (
    <g className="draftcube-connector-labels" pointerEvents="none">
      {resolvedLabels.map(({ resolved, connector, text }) => {
        const isSelected = selectedSet.has(connector.id);
        const baseColor = resolveDiagramColor(connector.color, colorMap, DEFAULT_CONNECTOR_COLOR);
        const strokeColor = isSelected ? 'var(--accent)' : baseColor;
        const { point, width, height, position } = resolved;

        return (
          <g
            key={connector.id}
            pointerEvents="none"
            data-connector-label={connector.id}
            data-label-position={String(position)}
          >
            <rect
              x={point.x - width / 2}
              y={point.y - height / 2}
              width={width}
              height={height}
              rx={10}
              fill="var(--surface-elevated)"
              stroke={strokeColor}
              strokeWidth={1.15}
            />
            <text
              x={point.x}
              y={point.y + 3.5}
              textAnchor="middle"
              fontSize={10.5}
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
