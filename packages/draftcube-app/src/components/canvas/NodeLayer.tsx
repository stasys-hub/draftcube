import {
  type Coords,
  type CustomIcon,
  computeNodeLabelLayout,
  DEFAULT_TILE_SIZE,
  formatNodeDescriptionLines,
  getCoreIcon,
  isoToScreen,
  type NodeItem,
  type OverlayNetwork,
  type ViewNode
} from '@draftcube/core';
import type React from 'react';
import { useEffect, useMemo, useRef } from 'react';
import { formatNodeSubLabel } from '@/lib/networkLayers';
import { useEditorStore } from '@/store/editorStore';
import type { EditorTool } from '@/types/editor';
import type { ConnectorDraft } from './ConnectorLayer';
import { type CanvasRect, formatSvgPoints, resolveDiagramColor, screenToTile } from './canvasMath';
import { computeNodeVisualMetrics, NodeIconVisual } from './NodeIconVisual';

export interface NodeLayerProps {
  /** Positioned nodes in the active diagram view. */
  viewNodes: readonly ViewNode[];
  /** Node metadata catalog from the diagram document. */
  items: readonly NodeItem[];
  /** Custom uploaded icons stored on the diagram document. */
  customIcons: readonly CustomIcon[];
  /** Active diagram view ID for command dispatches. */
  viewId: string;
  /** Currently active editor tool. */
  tool: EditorTool;
  /** Selected node IDs from editor selection state. */
  selectedNodeIds: readonly string[];
  /** Currently hovered node ID, if any. */
  hoveredNodeId: string | null;
  /** Active connector draft state (used for source/target visual rings). */
  connectorDraft: ConnectorDraft | null;
  /** Getter returning the live canvas bounding rect for pointer-to-tile projection. */
  getCanvasRect: () => CanvasRect;
  /** Whether temporary Spacebar panning is currently active. */
  isSpacePanning: boolean;
  /** Invoked on pointerdown on a node when `tool === 'connector'` or a connector draft is active. */
  onConnectorNodePointerDown: (node: ViewNode, event: React.PointerEvent<SVGGElement>) => void;
  /** Invoked on pointerup on a node when `tool === 'connector'` or a connector draft is active. */
  onConnectorNodePointerUp: (node: ViewNode, event: React.PointerEvent<SVGGElement>) => void;
  /** Invoked on double-click on a node in `select` mode to open inline label editing. */
  onNodeDoubleClick?: (node: ViewNode, event: React.MouseEvent<SVGGElement>) => void;
  /** Invoked on right-click (`contextmenu`) on a node. */
  onNodeContextMenu?: (node: ViewNode, event: React.MouseEvent<SVGGElement>) => void;
  /** Invoked on pointerdown on a node's quick-connect `+` handle in `select` mode. */
  onStartQuickConnect?: (node: ViewNode, event: React.PointerEvent<SVGGElement>) => void;
  /** Reports active tiles while nodes are being dragged (or `null` when idle) for drop-target zone highlights. */
  onNodeDragTilesChange?: (tiles: readonly Coords[] | null) => void;
  /** Invoked when a node drag finishes on new tile coordinates to trigger snap pulse feedback. */
  onNodeDragLand?: (tiles: readonly Coords[]) => void;
  /** Node IDs that were just placed and should play a brief drop-in pop animation. */
  recentNodeIds?: ReadonlySet<string>;
  /** Registers an active drag cancellation handler so pressing `Escape` rolls back the drag. */
  registerDragCancel?: (cancel: (() => void) | null) => void;
  /** Map of `viewId -> view.name` for rendering drill-in badges on linked nodes (ADR-0013). */
  linkedViewNames?: ReadonlyMap<string, string>;
  /** Invoked when the user clicks a linked node's zoom-in badge (ADR-0013). */
  onDrillIntoView?: (targetViewId: string) => void;
  /** Full horizontal width of one isometric tile in world pixels. */
  tileSize?: number;
  /** When true (default), flat 2D icons (`isIsometric: false`) are projected onto 2.5D isometric tiles. */
  projectFlatIcons?: boolean;
  /** When true (default), node descriptions render beneath node title pills. */
  showNodeDescriptions?: boolean;
  /** Document-level overlay networks used to resolve node overlay dots. */
  overlays?: readonly OverlayNetwork[];
  /** Document color palette lookup map for resolving overlay dot colors. */
  colorMap?: ReadonlyMap<string, string>;
  /** When true (default), node IP addresses and sub-labels render beneath node titles. */
  showNetworkBadges?: boolean;
  /** When true (default), overlay membership dots render on node label pills. */
  showOverlays?: boolean;
}

interface ActiveNodeDrag {
  clickedNodeId: string;
  wasAlreadyMultiSelected: boolean;
  originTile: Coords;
  initialPositions: Map<string, Coords>;
  lastDeltaX: number;
  lastDeltaY: number;
  didMove: boolean;
}

/**
 * Renders depth-sorted isometric nodes (3D core blocks or custom icons on isometric plinths)
 * with hover/selection/connect-target rings, smooth CSS transform transitions, non-blocking
 * label pills, multi-node drag movement, and connector endpoint interactions.
 */
export function NodeLayer({
  viewNodes,
  items,
  customIcons,
  viewId,
  tool,
  selectedNodeIds,
  hoveredNodeId,
  connectorDraft,
  getCanvasRect,
  isSpacePanning,
  onConnectorNodePointerDown,
  onConnectorNodePointerUp,
  onNodeDoubleClick,
  onNodeContextMenu,
  onStartQuickConnect,
  onNodeDragTilesChange,
  onNodeDragLand,
  recentNodeIds,
  registerDragCancel,
  linkedViewNames,
  onDrillIntoView,
  tileSize = DEFAULT_TILE_SIZE,
  projectFlatIcons = true,
  showNodeDescriptions = true,
  overlays = [],
  colorMap,
  showNetworkBadges = true,
  showOverlays = true
}: NodeLayerProps) {
  const dragRef = useRef<ActiveNodeDrag | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const itemMap = useMemo(
    () => new Map<string, NodeItem>(items.map((item) => [item.id, item])),
    [items]
  );

  const customIconMap = useMemo(
    () => new Map<string, CustomIcon>(customIcons.map((icon) => [icon.id, icon])),
    [customIcons]
  );

  const overlayMap = useMemo(
    () => new Map<string, OverlayNetwork>(overlays.map((overlay) => [overlay.id, overlay])),
    [overlays]
  );

  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);

  // Sort back-to-front in painter's order so foreground nodes cleanly overlap rear nodes.
  const sortedNodes = useMemo(() => {
    return [...viewNodes].sort((a, b) => {
      const depthDiff = a.tile.x + a.tile.y - (b.tile.x + b.tile.y);
      if (depthDiff !== 0) return depthDiff;
      if (a.tile.x !== b.tile.x) return a.tile.x - b.tile.x;
      return a.id.localeCompare(b.id);
    });
  }, [viewNodes]);

  const halfW = tileSize / 2;
  const halfH = tileSize / 4;
  const ringHalfW = halfW * 0.84;
  const ringHalfH = halfH * 0.84;
  const outerHaloHalfW = halfW * 0.96;
  const outerHaloHalfH = halfH * 0.96;

  // All ring polygons are centered at local (0, 0) because each node `<g>` is CSS-translated.
  const ringPoints = formatSvgPoints([
    { x: 0, y: -ringHalfH },
    { x: ringHalfW, y: 0 },
    { x: 0, y: ringHalfH },
    { x: -ringHalfW, y: 0 }
  ]);
  const outerHaloPoints = formatSvgPoints([
    { x: 0, y: -outerHaloHalfH },
    { x: outerHaloHalfW, y: 0 },
    { x: 0, y: outerHaloHalfH },
    { x: -outerHaloHalfW, y: 0 }
  ]);

  const isSelectMode = tool === 'select' && !isSpacePanning;
  const isConnectorMode = tool === 'connector' && !isSpacePanning;
  const allowPointerEvents = isSelectMode || isConnectorMode;

  const handleNodePointerDown = (event: React.PointerEvent<SVGGElement>, viewNode: ViewNode) => {
    if (isSpacePanning || event.button !== 0) return;

    if (isConnectorMode || connectorDraft) {
      event.stopPropagation();
      onConnectorNodePointerDown(viewNode, event);
      return;
    }

    if (!isSelectMode) return;

    event.stopPropagation();
    const store = useEditorStore.getState();

    if (event.shiftKey) {
      store.toggleNodeSelection(viewNode.id);
      return;
    }

    const alreadySelected = store.selection.nodeIds.includes(viewNode.id);
    const wasAlreadyMultiSelected = alreadySelected && store.selection.nodeIds.length > 1;
    let movingIds: string[];

    if (alreadySelected) {
      movingIds = [...store.selection.nodeIds];
    } else {
      movingIds = [viewNode.id];
      store.setSelection({
        nodeIds: [viewNode.id],
        zoneIds: [],
        connectorIds: [],
        textBoxIds: []
      });
    }

    const activeView = store.document.views.find((v) => v.id === viewId) ?? store.document.views[0];
    const initialPositions = new Map<string, Coords>();
    if (activeView) {
      const movingSet = new Set(movingIds);
      for (const candidate of activeView.items) {
        if (movingSet.has(candidate.id)) {
          initialPositions.set(candidate.id, { x: candidate.tile.x, y: candidate.tile.y });
        }
      }
    }
    if (!initialPositions.has(viewNode.id)) {
      initialPositions.set(viewNode.id, { x: viewNode.tile.x, y: viewNode.tile.y });
    }

    const originTile = screenToTile(
      { x: event.clientX, y: event.clientY },
      getCanvasRect(),
      store.viewport,
      tileSize
    );

    cleanupRef.current?.();

    dragRef.current = {
      clickedNodeId: viewNode.id,
      wasAlreadyMultiSelected,
      originTile,
      initialPositions,
      lastDeltaX: 0,
      lastDeltaY: 0,
      didMove: false
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const active = dragRef.current;
      if (!active) return;

      const currentStore = useEditorStore.getState();
      const currentTile = screenToTile(
        { x: moveEvent.clientX, y: moveEvent.clientY },
        getCanvasRect(),
        currentStore.viewport,
        tileSize
      );

      const dx = currentTile.x - active.originTile.x;
      const dy = currentTile.y - active.originTile.y;
      if (dx === active.lastDeltaX && dy === active.lastDeltaY) {
        return;
      }

      const moves: Array<{ id: string; tile: Coords }> = [];
      for (const [id, startTile] of active.initialPositions.entries()) {
        moves.push({
          id,
          tile: { x: startTile.x + dx, y: startTile.y + dy }
        });
      }

      // Prevent dropping or sliding nodes onto tiles occupied by other stationary nodes.
      const currentView =
        currentStore.document.views.find((v) => v.id === viewId) ?? currentStore.document.views[0];
      if (currentView) {
        const stationaryOccupied = new Set<string>();
        for (const existing of currentView.items) {
          if (!active.initialPositions.has(existing.id)) {
            stationaryOccupied.add(`${existing.tile.x},${existing.tile.y}`);
          }
        }
        const wouldCollide = moves.some((move) =>
          stationaryOccupied.has(`${move.tile.x},${move.tile.y}`)
        );
        if (wouldCollide) {
          return;
        }
      }

      // Open the undo transaction lazily on the first actual valid tile change so clicks don't add history entries.
      if (!active.didMove) {
        active.didMove = true;
        currentStore.beginTransaction();
      }

      active.lastDeltaX = dx;
      active.lastDeltaY = dy;
      onNodeDragTilesChange?.(moves.map((move) => move.tile));

      currentStore.executeCommand({
        type: 'moveNodes',
        viewId,
        moves
      });
    };

    const teardown = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      cleanupRef.current = null;
      registerDragCancel?.(null);
      onNodeDragTilesChange?.(null);
    };

    const cancelDrag = () => {
      teardown();
      const active = dragRef.current;
      dragRef.current = null;
      if (active?.didMove) {
        useEditorStore.getState().rollbackTransaction();
      }
    };

    const finishDrag = () => {
      teardown();

      const finished = dragRef.current;
      dragRef.current = null;
      if (!finished) return;

      const currentStore = useEditorStore.getState();
      if (finished.didMove) {
        currentStore.commitTransaction();
        const landedTiles: Coords[] = [];
        for (const startTile of finished.initialPositions.values()) {
          landedTiles.push({
            x: startTile.x + finished.lastDeltaX,
            y: startTile.y + finished.lastDeltaY
          });
        }
        onNodeDragLand?.(landedTiles);
      } else if (finished.wasAlreadyMultiSelected) {
        currentStore.setSelection({
          nodeIds: [finished.clickedNodeId],
          zoneIds: [],
          connectorIds: [],
          textBoxIds: []
        });
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    cleanupRef.current = finishDrag;
    registerDragCancel?.(cancelDrag);
  };

  const handleNodePointerUp = (event: React.PointerEvent<SVGGElement>, viewNode: ViewNode) => {
    if ((!isConnectorMode && !connectorDraft) || event.button !== 0) return;
    event.stopPropagation();
    onConnectorNodePointerUp(viewNode, event);
  };

  return (
    <g className="draftcube-nodes">
      {sortedNodes.map((viewNode) => {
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
        const isSelected = selectedSet.has(viewNode.id);
        const isHovered = hoveredNodeId === viewNode.id;
        const isConnectorSource = connectorDraft?.sourceNodeId === viewNode.id;
        const isConnectorCandidate =
          Boolean(connectorDraft) && connectorDraft?.sourceNodeId !== viewNode.id;
        const isConnectorTarget = isConnectorCandidate && isHovered;
        const isRecent = Boolean(recentNodeIds?.has(viewNode.id));
        const showQuickConnect =
          isSelectMode &&
          !connectorDraft &&
          (isHovered || (isSelected && selectedNodeIds.length === 1));

        const pillWidth = Math.max(46, label.length * 6.9 + 16);
        const subLabelText = showNetworkBadges ? formatNodeSubLabel(item) : '';
        const subLabelHeight = subLabelText.length > 0 ? 14 : 0;
        const subLabelWidth =
          subLabelText.length > 0 ? Math.max(40, Math.min(200, subLabelText.length * 5.8 + 12)) : 0;
        const descLines = showNodeDescriptions ? formatNodeDescriptionLines(item?.description) : [];
        const descLineHeight = 11.5;
        const descHeight = descLines.length > 0 ? descLines.length * descLineHeight + 6 : 0;
        const stackBelowPillHeight =
          subLabelHeight + (subLabelHeight > 0 && descHeight > 0 ? 3 : 0) + descHeight;
        const labelLayout = computeNodeLabelLayout({
          centerY: 0,
          activeHalfH: metrics.labelAnchorHalfH,
          labelHeight: viewNode.labelHeight,
          descHeight: stackBelowPillHeight
        });
        const { labelY, descTop, isElevated, stemBaseY, stemTopY } = labelLayout;
        const descBoxTop = subLabelHeight > 0 ? descTop + subLabelHeight + 3 : descTop;
        const descWidth =
          descLines.length > 0
            ? Math.max(
                pillWidth,
                Math.min(184, Math.max(...descLines.map((line) => line.length)) * 5.6 + 14)
              )
            : 0;
        const memberOverlays = showOverlays
          ? (item?.overlays ?? [])
              .map((overlayId) => overlayMap.get(overlayId))
              .filter((overlay): overlay is OverlayNetwork => Boolean(overlay))
          : [];

        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: SVG node primitive relies on canvas application keyboard navigation and pointer/context gestures.
          <g
            key={viewNode.id}
            data-node-id={viewNode.id}
            data-core-icon={coreIcon?.id}
            data-icon-glyph={coreIcon?.glyph}
            data-icon-scale={
              metrics.effectiveScale !== 1
                ? String(Number(metrics.effectiveScale.toFixed(2)))
                : undefined
            }
            data-connect-target={isConnectorTarget ? 'true' : undefined}
            className="draftcube-animated-transform"
            style={{
              transform: `translate(${c.x}px, ${c.y}px)`,
              cursor: isConnectorMode ? 'crosshair' : isSelectMode ? 'pointer' : undefined,
              pointerEvents: allowPointerEvents ? 'auto' : 'none'
            }}
            onPointerEnter={() => useEditorStore.getState().setHoveredNodeId(viewNode.id)}
            onPointerLeave={() => {
              const store = useEditorStore.getState();
              if (store.hoveredNodeId === viewNode.id) {
                store.setHoveredNodeId(null);
              }
            }}
            onPointerDown={(event) => handleNodePointerDown(event, viewNode)}
            onPointerUp={(event) => handleNodePointerUp(event, viewNode)}
            onDoubleClick={(event) => {
              if (!isSelectMode) return;
              event.stopPropagation();
              onNodeDoubleClick?.(viewNode, event);
            }}
            onContextMenu={(event) => {
              if (!onNodeContextMenu) return;
              event.preventDefault();
              event.stopPropagation();
              onNodeContextMenu(viewNode, event);
            }}
          >
            <g className={isRecent ? 'draftcube-node-enter' : undefined}>
              {/* Subtle hover glow ring */}
              {isHovered && !isSelected && !isConnectorSource && !isConnectorTarget && (
                <polygon
                  points={ringPoints}
                  fill="var(--accent-soft)"
                  fillOpacity={0.5}
                  stroke="var(--accent)"
                  strokeOpacity={0.6}
                  strokeWidth={1.5}
                  strokeLinejoin="round"
                  pointerEvents="none"
                />
              )}

              {/* Subtle candidate ring on other nodes while dragging/picking a connector target */}
              {isConnectorCandidate && !isConnectorTarget && !isSelected && (
                <polygon
                  points={ringPoints}
                  fill="var(--accent-soft)"
                  fillOpacity={0.22}
                  stroke="var(--accent)"
                  strokeOpacity={0.45}
                  strokeWidth={1.25}
                  strokeDasharray="3 3"
                  strokeLinejoin="round"
                  pointerEvents="none"
                  data-connect-candidate="true"
                />
              )}

              {/* Bright selection diamond ring */}
              {isSelected && (
                <polygon
                  points={ringPoints}
                  fill="var(--accent-soft)"
                  stroke="var(--accent)"
                  strokeWidth={2.25}
                  strokeLinejoin="round"
                  pointerEvents="none"
                />
              )}

              {/* Active connector source lock ring */}
              {isConnectorSource && (
                <polygon
                  points={ringPoints}
                  fill="var(--accent-soft)"
                  stroke="var(--accent)"
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                  pointerEvents="none"
                />
              )}

              {/* Energized connect target lock-on ring + outer halo */}
              {isConnectorTarget && (
                <g className="draftcube-target-lock" pointerEvents="none">
                  <polygon
                    points={outerHaloPoints}
                    fill="none"
                    stroke="var(--accent)"
                    strokeOpacity={0.45}
                    strokeWidth={2}
                    strokeLinejoin="round"
                  />
                  <polygon
                    points={ringPoints}
                    fill="var(--accent)"
                    fillOpacity={0.22}
                    stroke="var(--accent)"
                    strokeWidth={2.75}
                    strokeLinejoin="round"
                  />
                </g>
              )}

              <NodeIconVisual
                iconId={iconId}
                label={label}
                customIcon={customIcon}
                nodeIconScale={viewNode.iconScale}
                tileSize={tileSize}
                projectFlatIcons={projectFlatIcons}
              />

              {isElevated && (
                <>
                  <line
                    data-label-stem="true"
                    x1={0}
                    y1={stemBaseY}
                    x2={0}
                    y2={stemTopY}
                    stroke="var(--text-muted)"
                    strokeOpacity={0.65}
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeDasharray="0 5.5"
                    pointerEvents="none"
                  />
                  <circle
                    cx={0}
                    cy={stemBaseY}
                    r={2.2}
                    fill="var(--text-muted)"
                    fillOpacity={0.7}
                    pointerEvents="none"
                  />
                </>
              )}

              {/* Label pill strictly disables pointer events so labels never block clicks on adjacent nodes. */}
              <g pointerEvents="none" style={{ pointerEvents: 'none' }}>
                <rect
                  x={-pillWidth / 2}
                  y={labelY - 11}
                  width={pillWidth}
                  height={18}
                  rx={4}
                  fill="var(--surface-elevated)"
                  fillOpacity={0.94}
                  stroke={
                    isSelected || isConnectorTarget ? 'var(--accent)' : 'var(--border-strong)'
                  }
                  strokeWidth={1}
                  pointerEvents="none"
                />
                <text
                  x={0}
                  y={labelY + 2}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill="var(--text-primary)"
                  pointerEvents="none"
                  style={{ userSelect: 'none' }}
                >
                  {label}
                </text>
                {memberOverlays.length > 0 && (
                  <g className="draftcube-node-overlays" pointerEvents="none">
                    {memberOverlays.map((overlay, idx) => {
                      const dotColor = colorMap
                        ? resolveDiagramColor(overlay.color, colorMap, '#6366f1')
                        : (overlay.color ?? '#6366f1');
                      const cx = pillWidth / 2 - 4 - idx * 8;
                      const cy = labelY - 11;
                      return (
                        <circle
                          key={overlay.id}
                          data-overlay-id={overlay.id}
                          cx={cx}
                          cy={cy}
                          r={3.2}
                          fill={dotColor}
                          stroke="var(--surface-elevated)"
                          strokeWidth={1.2}
                        >
                          <title>{overlay.name}</title>
                        </circle>
                      );
                    })}
                  </g>
                )}
                {subLabelText.length > 0 && (
                  <g
                    className="draftcube-node-sublabel"
                    data-node-sublabel={viewNode.id}
                    pointerEvents="none"
                  >
                    <rect
                      x={-subLabelWidth / 2}
                      y={descTop}
                      width={subLabelWidth}
                      height={subLabelHeight}
                      rx={3.5}
                      fill="var(--surface-elevated)"
                      fillOpacity={0.88}
                      stroke="var(--border-subtle)"
                      strokeWidth={0.75}
                      pointerEvents="none"
                    />
                    <text
                      x={0}
                      y={descTop + 10}
                      textAnchor="middle"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      fontSize={9}
                      fontWeight={500}
                      fill="var(--text-secondary)"
                      pointerEvents="none"
                      style={{ userSelect: 'none' }}
                    >
                      {subLabelText}
                    </text>
                  </g>
                )}
                {descLines.length > 0 && (
                  <g className="draftcube-node-description" pointerEvents="none">
                    <rect
                      x={-descWidth / 2}
                      y={descBoxTop}
                      width={descWidth}
                      height={descHeight}
                      rx={4}
                      fill="var(--surface-elevated)"
                      fillOpacity={0.86}
                      stroke="var(--border-subtle)"
                      strokeWidth={0.8}
                      pointerEvents="none"
                    />
                    {descLines[0] && (
                      <text
                        x={0}
                        y={descBoxTop + 11.5}
                        textAnchor="middle"
                        fontSize={9.5}
                        fontWeight={400}
                        fill="var(--text-secondary)"
                        pointerEvents="none"
                        style={{ userSelect: 'none' }}
                      >
                        {descLines[0]}
                      </text>
                    )}
                    {descLines[1] && (
                      <text
                        x={0}
                        y={descBoxTop + 11.5 + descLineHeight}
                        textAnchor="middle"
                        fontSize={9.5}
                        fontWeight={400}
                        fill="var(--text-secondary)"
                        pointerEvents="none"
                        style={{ userSelect: 'none' }}
                      >
                        {descLines[1]}
                      </text>
                    )}
                  </g>
                )}
              </g>

              {(() => {
                const linkedViewId = viewNode.linkedViewId;
                const linkedViewName = linkedViewId
                  ? linkedViewNames?.get(linkedViewId)
                  : undefined;
                if (!linkedViewId || !linkedViewName) return null;
                return (
                  /* biome-ignore lint/a11y/noStaticElementInteractions: SVG canvas drill-in badge relies on pointer click and application keyboard Enter shortcut. */
                  <g
                    aria-label={`Zoom into ${linkedViewName}`}
                    data-testid={`node-drill-badge-${viewNode.id}`}
                    transform={`translate(${-ringHalfW * 0.86}, ${-ringHalfH * 0.56})`}
                    style={{
                      cursor: 'zoom-in',
                      pointerEvents: 'auto',
                      opacity: isSelected || isHovered ? 1 : 0.92
                    }}
                    onPointerDown={(event) => {
                      if (event.button !== 0) return;
                      event.stopPropagation();
                      event.preventDefault();
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      onDrillIntoView?.(linkedViewId);
                    }}
                  >
                    <title>{`Zoom into "${linkedViewName}"`}</title>
                    <circle
                      cx={0}
                      cy={0}
                      r={9}
                      fill="var(--surface-elevated)"
                      stroke="var(--accent)"
                      strokeWidth={1.75}
                    />
                    <circle
                      cx={-1}
                      cy={-1}
                      r={3.4}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth={1.5}
                      pointerEvents="none"
                    />
                    <path
                      d="M 1.6 1.6 L 4.2 4.2 M -2.4 -1 L 0.4 -1 M -1 -2.4 L -1 0.4"
                      stroke="var(--accent)"
                      strokeWidth={1.4}
                      strokeLinecap="round"
                      pointerEvents="none"
                    />
                  </g>
                );
              })()}

              {showQuickConnect && (
                <g
                  aria-label={`Connect from ${label}`}
                  data-testid={`quick-connect-handle-${viewNode.id}`}
                  transform={`translate(${ringHalfW * 0.88}, ${-ringHalfH * 0.56})`}
                  style={{ cursor: 'crosshair', pointerEvents: 'auto' }}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.stopPropagation();
                    event.preventDefault();
                    onStartQuickConnect?.(viewNode, event);
                  }}
                >
                  <circle
                    cx={0}
                    cy={0}
                    r={8.5}
                    fill="var(--surface-elevated)"
                    stroke="var(--accent)"
                    strokeWidth={1.75}
                  />
                  <path
                    d="M -3.5 0 L 3.5 0 M 0 -3.5 L 0 3.5"
                    stroke="var(--accent)"
                    strokeWidth={1.75}
                    strokeLinecap="round"
                    pointerEvents="none"
                  />
                </g>
              )}
            </g>
          </g>
        );
      })}
    </g>
  );
}
