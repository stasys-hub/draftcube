import {
  type Connector,
  type ConnectorCategory,
  type Coords,
  DEFAULT_TILE_SIZE,
  isoToScreen,
  type ScreenPoint,
  type ViewNode
} from '@draftcube/core';
import type React from 'react';
import { Fragment, useEffect, useMemo, useRef } from 'react';
import { formatConnectorLabel } from '@/lib/networkLayers';
import { useEditorStore } from '@/store/editorStore';
import type { ConnectorLabelMode, EditorTool } from '@/types/editor';
import {
  buildConnectNodesCommand,
  type CanvasRect,
  type EditableConnectorRoute,
  findClosestAnchorSegmentIndex,
  formatSvgPoints,
  pruneRedundantWaypoints,
  resolveDiagramColor,
  screenToTile,
  screenToWorld,
  trimSegmentEndpoint
} from './canvasMath';
import { type RoutedConnectorEntry, routeViewConnectors } from './connectorRouting';

/** Live in-progress connector draft state rendered while using the `connector` tool. */
export interface ConnectorDraft {
  sourceNodeId: string;
  sourceTile: Coords;
  targetWorld: ScreenPoint;
  hoveredTargetNodeId: string | null;
}

export interface ConnectorLayerProps {
  /** Connectors belonging to the active diagram view. */
  connectors: readonly Connector[];
  /** View nodes used for anchor resolution and obstacle avoidance. */
  viewNodes: readonly ViewNode[];
  /** Active diagram view ID for command dispatches. */
  viewId: string;
  /** Document color palette lookup map. */
  colorMap: ReadonlyMap<string, string>;
  /** Currently active editor tool. */
  tool: EditorTool;
  /** Selected connector IDs from editor selection state. */
  selectedConnectorIds: readonly string[];
  /** Active draft connector preview (if currently drawing/connecting). */
  connectorDraft: ConnectorDraft | null;
  /** Getter returning the live canvas bounding rect for pointer-to-tile projection. */
  getCanvasRect: () => CanvasRect;
  /** Whether temporary Spacebar panning is currently active. */
  isSpacePanning: boolean;
  /** Invoked on right-click (`contextmenu`) on a connector. */
  onConnectorContextMenu?: (connector: Connector, event: React.MouseEvent<SVGGElement>) => void;
  /** Registers an active drag cancellation handler so pressing `Escape` rolls back the drag. */
  registerDragCancel?: (cancel: (() => void) | null) => void;
  /** Optional precomputed routed connector entries (avoids duplicate A* routing when paired with `ConnectorLabelLayer`). */
  routedEntries?: readonly RoutedConnectorEntry[];
  /** Whether to render connector label pills inline inside `ConnectorLayer` (set `false` when using `ConnectorLabelLayer`). */
  renderLabels?: boolean;
  /** Full horizontal width of one isometric tile in world pixels. */
  tileSize?: number;
  /** Optional list of connector link categories hidden from rendering. */
  hiddenConnectorCategories?: readonly ConnectorCategory[];
  /** Label pill density mode when `renderLabels` is `true` (default `'compact'`). */
  labelMode?: ConnectorLabelMode;
  /** Currently hovered connector ID when `renderLabels` is `true` and `labelMode === 'hover'`. */
  hoveredConnectorId?: string | null;
}

interface WaypointDragSessionOptions {
  connectorId: string;
  route: EditableConnectorRoute;
  sourceTile: Coords;
  targetTile: Coords;
  waypointIndex: number;
  mode: 'insert' | 'move';
  startClientX: number;
  startClientY: number;
  thresholdPx: number;
  initialTile: Coords | null;
}

const DEFAULT_CONNECTOR_COLOR = '#64748b';
const DRAG_THRESHOLD_PX = 4;

const sanitizeMarkerKey = (color: string): string => color.replace(/[^a-zA-Z0-9_-]/g, '_');

const getDashArray = (style: Connector['style']): string | undefined => {
  if (style === 'DASHED') return '10 6';
  if (style === 'DOTTED') return '3 5';
  return undefined;
};

/**
 * Renders routed isometric connectors with A* obstacle avoidance, stroke patterns, directional SVG
 * `<marker>` arrowheads, midpoint description badges, wide click hit-targets, interactive bend/waypoint
 * handles, and live draft preview lines.
 */
export function ConnectorLayer({
  connectors,
  viewNodes,
  viewId,
  colorMap,
  tool,
  selectedConnectorIds,
  connectorDraft,
  getCanvasRect,
  isSpacePanning,
  onConnectorContextMenu,
  registerDragCancel,
  routedEntries: providedRoutedEntries,
  renderLabels = true,
  tileSize = DEFAULT_TILE_SIZE,
  hiddenConnectorCategories = [],
  labelMode = 'compact',
  hoveredConnectorId = null
}: ConnectorLayerProps) {
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const selectedSet = useMemo(() => new Set(selectedConnectorIds), [selectedConnectorIds]);
  const canInteract = tool === 'select' && !isSpacePanning;

  const nodeTileMap = useMemo(
    () => new Map<string, Coords>(viewNodes.map((node) => [node.id, node.tile])),
    [viewNodes]
  );

  // Use precomputed routing from IsometricCanvas when supplied; otherwise compute locally.
  const routedEntries = useMemo<readonly RoutedConnectorEntry[]>(() => {
    const baseEntries =
      providedRoutedEntries ?? routeViewConnectors(connectors, viewNodes, tileSize);
    if (hiddenConnectorCategories.length === 0) return baseEntries;
    const hiddenSet = new Set(hiddenConnectorCategories);
    return baseEntries.filter(
      (entry) => !entry.connector.category || !hiddenSet.has(entry.connector.category)
    );
  }, [connectors, hiddenConnectorCategories, providedRoutedEntries, tileSize, viewNodes]);

  // Collect all distinct stroke colors needed for SVG `<marker>` arrowhead definitions.
  const markerColors = useMemo(() => {
    const colors = new Set<string>(['var(--accent)', DEFAULT_CONNECTOR_COLOR]);
    for (const entry of routedEntries) {
      colors.add(resolveDiagramColor(entry.connector.color, colorMap, DEFAULT_CONNECTOR_COLOR));
    }
    return Array.from(colors);
  }, [colorMap, routedEntries]);

  const startWaypointDragSession = ({
    connectorId,
    route,
    sourceTile,
    targetTile,
    waypointIndex,
    mode,
    startClientX,
    startClientY,
    thresholdPx,
    initialTile
  }: WaypointDragSessionOptions) => {
    cleanupRef.current?.();

    let didStart = false;
    let lastTile = initialTile ? { x: initialTile.x, y: initialTile.y } : null;
    let latestWaypoints = route.waypoints;

    const getLiveConnector = (store: ReturnType<typeof useEditorStore.getState>) => {
      const currentView =
        store.document.views.find((v) => v.id === viewId) ?? store.document.views[0];
      return currentView?.connectors.find((c) => c.id === connectorId);
    };

    const buildUpdatedWaypoints = (tile: Coords): Coords[] => {
      if (mode === 'insert') {
        const next = [...route.waypoints];
        next.splice(waypointIndex, 0, { x: tile.x, y: tile.y });
        return next;
      }
      return route.waypoints.map((wp, idx) =>
        idx === waypointIndex ? { x: tile.x, y: tile.y } : wp
      );
    };

    const teardown = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      cleanupRef.current = null;
      registerDragCancel?.(null);
    };

    const cancelDrag = () => {
      teardown();
      if (didStart) {
        didStart = false;
        useEditorStore.getState().rollbackTransaction();
      }
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (!didStart && thresholdPx > 0) {
        const dist = Math.hypot(moveEvent.clientX - startClientX, moveEvent.clientY - startClientY);
        if (dist <= thresholdPx) {
          return;
        }
      }

      const currentStore = useEditorStore.getState();
      // Always re-read from the live store so concurrent sync/MCP edits to style or colour survive the drag.
      const liveConnector = getLiveConnector(currentStore);
      if (!liveConnector) {
        cancelDrag();
        return;
      }

      const nextTile = screenToTile(
        { x: moveEvent.clientX, y: moveEvent.clientY },
        getCanvasRect(),
        currentStore.viewport,
        tileSize
      );

      if (lastTile && nextTile.x === lastTile.x && nextTile.y === lastTile.y) {
        return;
      }

      if (!didStart) {
        didStart = true;
        currentStore.beginTransaction();
      }

      lastTile = nextTile;
      latestWaypoints = buildUpdatedWaypoints(nextTile);

      currentStore.executeCommand(
        buildConnectNodesCommand(
          viewId,
          liveConnector,
          route.sourceItemId,
          route.targetItemId,
          latestWaypoints
        )
      );
    };

    const finishDrag = () => {
      teardown();

      if (!didStart) return;

      const currentStore = useEditorStore.getState();
      const liveConnector = getLiveConnector(currentStore);
      const cleaned = pruneRedundantWaypoints(latestWaypoints, sourceTile, targetTile);
      if (liveConnector && cleaned.length !== latestWaypoints.length) {
        currentStore.executeCommand(
          buildConnectNodesCommand(
            viewId,
            liveConnector,
            route.sourceItemId,
            route.targetItemId,
            cleaned
          )
        );
      }
      currentStore.commitTransaction();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    cleanupRef.current = finishDrag;
    registerDragCancel?.(cancelDrag);
  };

  const handleConnectorPointerDown = (
    event: React.PointerEvent<SVGGElement>,
    entry: RoutedConnectorEntry
  ) => {
    if (!canInteract || event.button !== 0) return;
    event.stopPropagation();

    const { connector, editableRoute, anchorPoints } = entry;
    const store = useEditorStore.getState();
    if (event.shiftKey) {
      const exists = store.selection.connectorIds.includes(connector.id);
      const nextIds = exists
        ? store.selection.connectorIds.filter((id) => id !== connector.id)
        : [...store.selection.connectorIds, connector.id];
      store.setSelection({ connectorIds: nextIds });
      return;
    }

    store.setSelection({
      nodeIds: [],
      zoneIds: [],
      connectorIds: [connector.id],
      textBoxIds: []
    });

    if (!editableRoute) return;
    const sourceTile = nodeTileMap.get(editableRoute.sourceItemId);
    const targetTile = nodeTileMap.get(editableRoute.targetItemId);
    if (!sourceTile || !targetTile) return;

    event.preventDefault();
    const pointerWorld = screenToWorld(
      { x: event.clientX, y: event.clientY },
      getCanvasRect(),
      store.viewport
    );
    const insertIndex = findClosestAnchorSegmentIndex(pointerWorld, anchorPoints);

    startWaypointDragSession({
      connectorId: connector.id,
      route: editableRoute,
      sourceTile,
      targetTile,
      waypointIndex: insertIndex,
      mode: 'insert',
      startClientX: event.clientX,
      startClientY: event.clientY,
      thresholdPx: DRAG_THRESHOLD_PX,
      initialTile: null
    });
  };

  const handleWaypointPointerDown = (
    event: React.PointerEvent<SVGCircleElement>,
    connector: Connector,
    route: EditableConnectorRoute,
    waypointIndex: number,
    waypointTile: Coords
  ) => {
    if (!canInteract || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();

    const sourceTile = nodeTileMap.get(route.sourceItemId);
    const targetTile = nodeTileMap.get(route.targetItemId);
    if (!sourceTile || !targetTile) return;

    startWaypointDragSession({
      connectorId: connector.id,
      route,
      sourceTile,
      targetTile,
      waypointIndex,
      mode: 'move',
      startClientX: event.clientX,
      startClientY: event.clientY,
      thresholdPx: 0,
      initialTile: waypointTile
    });
  };

  const handleWaypointDoubleClick = (
    event: React.MouseEvent<SVGCircleElement>,
    connector: Connector,
    route: EditableConnectorRoute,
    waypointIndex: number
  ) => {
    if (!canInteract) return;
    event.stopPropagation();
    event.preventDefault();

    const store = useEditorStore.getState();
    const currentView =
      store.document.views.find((v) => v.id === viewId) ?? store.document.views[0];
    const liveConnector = currentView?.connectors.find((c) => c.id === connector.id) ?? connector;
    const nextWaypoints = route.waypoints.filter((_, idx) => idx !== waypointIndex);
    store.executeCommand(
      buildConnectNodesCommand(
        viewId,
        liveConnector,
        route.sourceItemId,
        route.targetItemId,
        nextWaypoints
      )
    );
  };

  const handleMidpointPointerDown = (
    event: React.PointerEvent<SVGCircleElement>,
    connector: Connector,
    route: EditableConnectorRoute,
    segmentIndex: number
  ) => {
    if (!canInteract || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();

    const sourceTile = nodeTileMap.get(route.sourceItemId);
    const targetTile = nodeTileMap.get(route.targetItemId);
    if (!sourceTile || !targetTile) return;

    startWaypointDragSession({
      connectorId: connector.id,
      route,
      sourceTile,
      targetTile,
      waypointIndex: segmentIndex,
      mode: 'insert',
      startClientX: event.clientX,
      startClientY: event.clientY,
      thresholdPx: 0,
      initialTile: null
    });
  };

  let draftPoints: [ScreenPoint, ScreenPoint] | null = null;
  let isDraftSnapped = false;
  if (connectorDraft) {
    const sourceWorld = isoToScreen(connectorDraft.sourceTile, tileSize);
    const snappedTargetTile =
      connectorDraft.hoveredTargetNodeId &&
      connectorDraft.hoveredTargetNodeId !== connectorDraft.sourceNodeId
        ? nodeTileMap.get(connectorDraft.hoveredTargetNodeId)
        : undefined;
    isDraftSnapped = Boolean(snappedTargetTile);
    const rawTarget = snappedTargetTile
      ? isoToScreen(snappedTargetTile, tileSize)
      : connectorDraft.targetWorld;
    const trimmedTarget = snappedTargetTile
      ? trimSegmentEndpoint(sourceWorld, rawTarget, tileSize * 0.28)
      : rawTarget;
    draftPoints = [sourceWorld, trimmedTarget];
  }

  return (
    <g className="draftcube-connectors">
      <defs>
        {markerColors.map((color) => {
          const key = sanitizeMarkerKey(color);
          return (
            <Fragment key={key}>
              <marker
                id={`ff-arrow-end-${key}`}
                viewBox="0 0 10 10"
                refX={8.5}
                refY={5}
                markerWidth={11}
                markerHeight={11}
                markerUnits="userSpaceOnUse"
                orient="auto"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill={color} />
              </marker>
              <marker
                id={`ff-arrow-start-${key}`}
                viewBox="0 0 10 10"
                refX={1.5}
                refY={5}
                markerWidth={11}
                markerHeight={11}
                markerUnits="userSpaceOnUse"
                orient="auto"
              >
                <path d="M 10 1 L 0 5 L 10 9 z" fill={color} />
              </marker>
            </Fragment>
          );
        })}
      </defs>

      {routedEntries.map((entry) => {
        const { connector, points, labelPoint, editableRoute, segmentMidpoints } = entry;
        const isSelected = selectedSet.has(connector.id);
        const baseColor = resolveDiagramColor(connector.color, colorMap, DEFAULT_CONNECTOR_COLOR);
        const strokeColor = isSelected ? 'var(--accent)' : baseColor;
        const markerKey = sanitizeMarkerKey(strokeColor);
        const strokeWidth = Math.max(2, Math.min(8, connector.width * 0.28));
        const dashArray = getDashArray(connector.style);
        const pointsAttr = formatSvgPoints(points);

        const hasEndArrow =
          connector.direction === 'FORWARD' || connector.direction === 'BIDIRECTIONAL';
        const hasStartArrow =
          connector.direction === 'BACKWARD' || connector.direction === 'BIDIRECTIONAL';

        const descText = formatConnectorLabel(connector, labelMode);
        const fullLabelText = formatConnectorLabel(connector, 'full');
        const showInlineLabel =
          renderLabels &&
          descText.length > 0 &&
          Boolean(labelPoint) &&
          (labelMode !== 'hover' || isSelected || hoveredConnectorId === connector.id);
        const descWidth = descText.length > 0 ? Math.max(30, descText.length * 5.9 + 11) : 0;
        const showHandles = isSelected && canInteract && editableRoute !== null;
        const isAnimated = connector.animated === true;
        const flowClass =
          connector.direction === 'BACKWARD'
            ? 'draftcube-connector-flow-backward'
            : 'draftcube-connector-flow-forward';

        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: SVG connector primitive relies on canvas application keyboard navigation and pointer/context gestures.
          <g
            key={connector.id}
            data-connector-id={connector.id}
            data-category={connector.category}
            data-speed={connector.speed}
            data-animated={isAnimated ? 'true' : undefined}
            style={{
              cursor: canInteract ? (isSelected ? 'grab' : 'pointer') : undefined,
              pointerEvents: canInteract ? 'auto' : 'none'
            }}
            onPointerEnter={() => useEditorStore.getState().setHoveredConnectorId(connector.id)}
            onPointerLeave={() => {
              const store = useEditorStore.getState();
              if (store.hoveredConnectorId === connector.id) {
                store.setHoveredConnectorId(null);
              }
            }}
            onPointerDown={(event) => handleConnectorPointerDown(event, entry)}
            onContextMenu={(event) => {
              if (!onConnectorContextMenu) return;
              event.preventDefault();
              event.stopPropagation();
              onConnectorContextMenu(connector, event);
            }}
          >
            {/* Wide transparent hit-stroke so thin connectors remain effortless to click and drag. */}
            <polyline
              points={pointsAttr}
              fill="none"
              stroke="transparent"
              strokeWidth={18}
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {isSelected && (
              <polyline
                points={pointsAttr}
                fill="none"
                stroke="var(--accent)"
                strokeOpacity={0.28}
                strokeWidth={strokeWidth + 6}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
            )}

            {isAnimated && connector.style === 'SOLID' && (
              <polyline
                points={pointsAttr}
                fill="none"
                stroke={strokeColor}
                strokeOpacity={0.28}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
            )}

            <polyline
              points={pointsAttr}
              fill="none"
              stroke={strokeColor}
              strokeWidth={strokeWidth}
              strokeDasharray={isAnimated && connector.style === 'SOLID' ? '10 6' : dashArray}
              strokeLinecap="round"
              strokeLinejoin="round"
              className={isAnimated ? flowClass : undefined}
              markerEnd={hasEndArrow ? `url(#ff-arrow-end-${markerKey})` : undefined}
              markerStart={hasStartArrow ? `url(#ff-arrow-start-${markerKey})` : undefined}
              pointerEvents="none"
            />

            {showInlineLabel && labelPoint && (
              <g
                pointerEvents="none"
                data-connector-label={connector.id}
                data-label-position={String(connector.labelPosition ?? 0.5)}
              >
                {fullLabelText.length > 0 && <title>{fullLabelText}</title>}
                <rect
                  x={labelPoint.x - descWidth / 2}
                  y={labelPoint.y - 8}
                  width={descWidth}
                  height={16}
                  rx={8}
                  fill="var(--surface-elevated)"
                  stroke={strokeColor}
                  strokeWidth={1}
                />
                <text
                  x={labelPoint.x}
                  y={labelPoint.y + 3.2}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={600}
                  fill="var(--text-primary)"
                  style={{ userSelect: 'none' }}
                >
                  {descText}
                </text>
              </g>
            )}

            {showHandles &&
              segmentMidpoints.map((segMid, segIndex) => {
                const startAnchorId = connector.anchors[segIndex]?.id ?? 'start';
                const endAnchorId = connector.anchors[segIndex + 1]?.id ?? 'end';
                return (
                  <circle
                    key={`mid-${connector.id}-${startAnchorId}-${endAnchorId}`}
                    cx={segMid.x}
                    cy={segMid.y}
                    r={4.5}
                    fill="var(--accent)"
                    fillOpacity={0.55}
                    stroke="var(--surface-elevated)"
                    strokeWidth={1.5}
                    data-connector-midpoint={`${connector.id}:${segIndex}`}
                    aria-label={`Bend segment ${segIndex + 1}`}
                    style={{ cursor: 'grab' }}
                    onPointerDown={(event) =>
                      handleMidpointPointerDown(event, connector, editableRoute, segIndex)
                    }
                  />
                );
              })}

            {showHandles &&
              editableRoute.waypoints.map((wpTile, wpIndex) => {
                const wpPos = isoToScreen(wpTile, tileSize);
                const wpAnchorId = connector.anchors[wpIndex + 1]?.id ?? `${wpTile.x},${wpTile.y}`;
                return (
                  // biome-ignore lint/a11y/noStaticElementInteractions: SVG waypoint handle relies on pointer drag and double-click removal gestures.
                  <circle
                    key={`wp-${connector.id}-${wpAnchorId}`}
                    cx={wpPos.x}
                    cy={wpPos.y}
                    r={6}
                    fill="var(--surface-elevated)"
                    stroke="var(--accent)"
                    strokeWidth={2.25}
                    data-connector-waypoint={`${connector.id}:${wpIndex}`}
                    aria-label={`Move waypoint ${wpIndex + 1}`}
                    style={{ cursor: 'grab' }}
                    onPointerDown={(event) =>
                      handleWaypointPointerDown(event, connector, editableRoute, wpIndex, wpTile)
                    }
                    onDoubleClick={(event) =>
                      handleWaypointDoubleClick(event, connector, editableRoute, wpIndex)
                    }
                  />
                );
              })}
          </g>
        );
      })}

      {draftPoints && (
        <g pointerEvents="none">
          {isDraftSnapped && (
            <polyline
              points={formatSvgPoints(draftPoints)}
              fill="none"
              stroke="var(--accent)"
              strokeOpacity={0.3}
              strokeWidth={8}
              strokeLinecap="round"
            />
          )}
          <polyline
            points={formatSvgPoints(draftPoints)}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={isDraftSnapped ? 3 : 2.5}
            strokeDasharray={isDraftSnapped ? undefined : '6 4'}
            strokeLinecap="round"
            markerEnd={`url(#ff-arrow-end-${sanitizeMarkerKey('var(--accent)')})`}
            data-connector-draft="true"
            data-connector-snapped={isDraftSnapped ? 'true' : undefined}
          />
        </g>
      )}
    </g>
  );
}
