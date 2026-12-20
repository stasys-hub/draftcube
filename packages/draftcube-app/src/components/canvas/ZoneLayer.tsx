import {
  type Coords,
  DEFAULT_TILE_SIZE,
  formatZoneNetworkBadge,
  isTileInsideZone,
  normalizeBounds,
  type ScreenPoint,
  type Zone,
  type ZoneNetworkBadgeEdge
} from '@draftcube/core';
import type React from 'react';
import { useEffect, useRef } from 'react';
import { useEditorStore } from '@/store/editorStore';
import type { EditorTool } from '@/types/editor';
import {
  type CanvasRect,
  formatSvgPoints,
  getIsoDiamondPoints,
  resolveDiagramColor,
  screenToTile
} from './canvasMath';

export interface ZoneLayerProps {
  /** Zones belonging to the active diagram view. */
  zones: readonly Zone[];
  /** Active diagram view ID for command dispatches. */
  viewId: string;
  /** Document color palette lookup map. */
  colorMap: ReadonlyMap<string, string>;
  /** Currently active editor tool. */
  tool: EditorTool;
  /** Selected zone IDs from editor selection state. */
  selectedZoneIds: readonly string[];
  /** Getter returning the live canvas bounding rect for pointer-to-tile projection. */
  getCanvasRect: () => CanvasRect;
  /** Whether pointer click events should be ignored right after a marquee drag. */
  shouldSuppressClick: () => boolean;
  /** Whether temporary Spacebar panning is currently active. */
  isSpacePanning: boolean;
  /** Invoked on double-click on a zone in `select` mode to edit its label inline. */
  onZoneDoubleClick?: (zone: Zone, event: React.MouseEvent<SVGPolygonElement>) => void;
  /** Invoked on right-click (`contextmenu`) on a zone. */
  onZoneContextMenu?: (zone: Zone, event: React.MouseEvent<SVGPolygonElement>) => void;
  /** Zone IDs currently hovered as drop targets during icon placement or node dragging. */
  dropTargetZoneIds?: ReadonlySet<string>;
  /** Invoked when a zone drag or resize commits on new bounds to trigger a snap pulse. */
  onZoneLand?: (from: Coords, to: Coords, color?: string) => void;
  /** Registers an active drag/resize cancellation handler so pressing `Escape` rolls it back. */
  registerDragCancel?: (cancel: (() => void) | null) => void;
  /** Map of `viewId -> view.name` for rendering drill-in badges on linked zones (ADR-0013). */
  linkedViewNames?: ReadonlyMap<string, string>;
  /** Invoked when the user clicks a linked zone's zoom-in badge (ADR-0013). */
  onDrillIntoView?: (targetViewId: string) => void;
  /** Full horizontal width of one isometric tile in world pixels. */
  tileSize?: number;
  /** When true (default), zone network badges (VLAN / CIDR) render along their configured edge. */
  showNetworkBadges?: boolean;
}

interface ActiveZoneResize {
  zoneId: string;
  fixedCorner: Coords;
  color: string | undefined;
  label: string | undefined;
  lastFrom: Coords;
  lastTo: Coords;
}

interface ActiveZoneDrag {
  zoneId: string;
  originTile: Coords;
  initialFrom: Coords;
  initialTo: Coords;
  color: string | undefined;
  label: string | undefined;
  containedNodes: Array<{ id: string; tile: Coords }>;
  moveContainedNodes: boolean;
  lastDeltaX: number;
  lastDeltaY: number;
  didMove: boolean;
}

interface CornerHandleSpec {
  key: 'from' | 'topRight' | 'to' | 'bottomLeft';
  point: ScreenPoint;
  fixedCorner: Coords;
  cursor: string;
}

const DEFAULT_ZONE_COLOR = '#3b82f6';

interface ZoneBadgePlacement {
  midX: number;
  midY: number;
  a: number;
  b: number;
  c: number;
  d: number;
  textY: number;
}

/**
 * Computes isometric matrix placement for a zone network badge on one of the 4 diamond edges.
 * Matches `exportDiagramToSvg` with positive determinant (+0.7396) so text stays left-to-right upright.
 */
const resolveZoneBadgePlacement = (
  edge: ZoneNetworkBadgeEdge,
  localTop: ScreenPoint,
  localRight: ScreenPoint,
  localBottom: ScreenPoint,
  localLeft: ScreenPoint
): ZoneBadgePlacement => {
  switch (edge) {
    case 'bottom-left':
      return {
        midX: (localLeft.x + localBottom.x) / 2,
        midY: (localLeft.y + localBottom.y) / 2,
        a: 0.86,
        b: 0.43,
        c: -0.86,
        d: 0.43,
        textY: -7
      };
    case 'top-left':
      return {
        midX: (localLeft.x + localTop.x) / 2,
        midY: (localLeft.y + localTop.y) / 2,
        a: 0.86,
        b: -0.43,
        c: 0.86,
        d: 0.43,
        textY: 14
      };
    case 'top-right':
      return {
        midX: (localTop.x + localRight.x) / 2,
        midY: (localTop.y + localRight.y) / 2,
        a: 0.86,
        b: 0.43,
        c: -0.86,
        d: 0.43,
        textY: 14
      };
    default:
      return {
        midX: (localBottom.x + localRight.x) / 2,
        midY: (localBottom.y + localRight.y) / 2,
        a: 0.86,
        b: -0.43,
        c: 0.86,
        d: 0.43,
        textY: -7
      };
  }
};

/**
 * Renders isometric zones as translucent diamond polygons with isometric-aligned labels and
 * non-flipping 4-corner resize handles when a single zone is selected in `select` mode.
 */
export function ZoneLayer({
  zones,
  viewId,
  colorMap,
  tool,
  selectedZoneIds,
  getCanvasRect,
  shouldSuppressClick,
  isSpacePanning,
  onZoneDoubleClick,
  onZoneContextMenu,
  dropTargetZoneIds,
  onZoneLand,
  registerDragCancel,
  linkedViewNames,
  onDrillIntoView,
  tileSize = DEFAULT_TILE_SIZE,
  showNetworkBadges = true
}: ZoneLayerProps) {
  const resizeRef = useRef<ActiveZoneResize | null>(null);
  const dragRef = useRef<ActiveZoneDrag | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const selectedSet = new Set(selectedZoneIds);
  const canInteract = tool === 'select' && !isSpacePanning;

  const startZoneDrag = (event: React.PointerEvent<SVGPolygonElement>, zone: Zone) => {
    if (!canInteract || event.button !== 0) return;

    // Allow Shift+Click multi-select or marquee clicks without starting a drag immediately.
    if (event.shiftKey) {
      event.stopPropagation();
      const store = useEditorStore.getState();
      const exists = store.selection.zoneIds.includes(zone.id);
      const nextZoneIds = exists
        ? store.selection.zoneIds.filter((id) => id !== zone.id)
        : [...store.selection.zoneIds, zone.id];
      store.setSelection({ zoneIds: nextZoneIds });
      return;
    }

    event.stopPropagation();
    event.preventDefault();
    cleanupRef.current?.();

    const store = useEditorStore.getState();
    const initialBounds = normalizeBounds(zone.from, zone.to);
    const originTile = screenToTile(
      { x: event.clientX, y: event.clientY },
      getCanvasRect(),
      store.viewport,
      tileSize
    );

    const activeView = store.document.views.find((v) => v.id === viewId) ?? store.document.views[0];
    const containedNodes = (activeView?.items ?? [])
      .filter((node) => isTileInsideZone(node.tile, zone))
      .map((node) => ({ id: node.id, tile: { x: node.tile.x, y: node.tile.y } }));

    // Select the zone immediately on press so handles and inspector stay responsive.
    store.setSelection({
      nodeIds: [],
      zoneIds: [zone.id],
      connectorIds: [],
      textBoxIds: []
    });

    dragRef.current = {
      zoneId: zone.id,
      originTile,
      initialFrom: initialBounds.from,
      initialTo: initialBounds.to,
      color: zone.color,
      label: zone.label,
      containedNodes,
      // Holding Ctrl/Cmd or Alt moves only the zone boundary without dragging nodes inside it.
      moveContainedNodes: !(event.ctrlKey || event.metaKey || event.altKey),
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

      if (active.moveContainedNodes && active.containedNodes.length > 0) {
        const currentView =
          currentStore.document.views.find((v) => v.id === viewId) ??
          currentStore.document.views[0];
        if (currentView) {
          const movingIds = new Set(active.containedNodes.map((n) => n.id));
          const externalOccupied = new Set<string>();
          for (const existing of currentView.items) {
            if (!movingIds.has(existing.id)) {
              externalOccupied.add(`${existing.tile.x},${existing.tile.y}`);
            }
          }
          const wouldCollide = active.containedNodes.some((node) =>
            externalOccupied.has(`${node.tile.x + dx},${node.tile.y + dy}`)
          );
          if (wouldCollide) {
            return;
          }
        }
      }

      if (!active.didMove) {
        active.didMove = true;
        currentStore.beginTransaction();
      }

      active.lastDeltaX = dx;
      active.lastDeltaY = dy;

      const currentView =
        currentStore.document.views.find((v) => v.id === viewId) ?? currentStore.document.views[0];
      const liveZone = currentView?.zones.find((z) => z.id === active.zoneId);
      const liveColor = liveZone ? liveZone.color : active.color;
      const liveLabel = liveZone ? liveZone.label : active.label;

      const commands: Parameters<typeof currentStore.executeCommands>[0] = [
        {
          type: 'upsertZone',
          viewId,
          id: active.zoneId,
          from: { x: active.initialFrom.x + dx, y: active.initialFrom.y + dy },
          to: { x: active.initialTo.x + dx, y: active.initialTo.y + dy },
          ...(liveColor !== undefined ? { color: liveColor } : {}),
          ...(liveLabel !== undefined ? { label: liveLabel } : {})
        }
      ];

      if (active.moveContainedNodes && active.containedNodes.length > 0) {
        commands.push({
          type: 'moveNodes',
          viewId,
          moves: active.containedNodes.map((node) => ({
            id: node.id,
            tile: { x: node.tile.x + dx, y: node.tile.y + dy }
          }))
        });
      }

      currentStore.executeCommands(commands);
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
      const active = dragRef.current;
      dragRef.current = null;
      if (active?.didMove) {
        useEditorStore.getState().rollbackTransaction();
      }
    };

    const finishDrag = () => {
      teardown();
      const active = dragRef.current;
      dragRef.current = null;
      if (active?.didMove) {
        useEditorStore.getState().commitTransaction();
        onZoneLand?.(
          {
            x: active.initialFrom.x + active.lastDeltaX,
            y: active.initialFrom.y + active.lastDeltaY
          },
          { x: active.initialTo.x + active.lastDeltaX, y: active.initialTo.y + active.lastDeltaY },
          resolveDiagramColor(active.color, colorMap, DEFAULT_ZONE_COLOR)
        );
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    cleanupRef.current = finishDrag;
    registerDragCancel?.(cancelDrag);
  };

  const startCornerResize = (
    event: React.PointerEvent<SVGCircleElement>,
    zone: Zone,
    fixedCorner: Coords
  ) => {
    if (!canInteract || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();

    cleanupRef.current?.();

    const store = useEditorStore.getState();
    const initialBounds = normalizeBounds(zone.from, zone.to);

    // Capture the opposite corner once on pointerdown so dragging past it never flips the zone.
    resizeRef.current = {
      zoneId: zone.id,
      fixedCorner: { x: fixedCorner.x, y: fixedCorner.y },
      color: zone.color,
      label: zone.label,
      lastFrom: initialBounds.from,
      lastTo: initialBounds.to
    };

    store.beginTransaction();

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const active = resizeRef.current;
      if (!active) return;

      const currentStore = useEditorStore.getState();
      const pointerTile = screenToTile(
        { x: moveEvent.clientX, y: moveEvent.clientY },
        getCanvasRect(),
        currentStore.viewport,
        tileSize
      );
      const nextBounds = normalizeBounds(active.fixedCorner, pointerTile);

      if (
        nextBounds.from.x === active.lastFrom.x &&
        nextBounds.from.y === active.lastFrom.y &&
        nextBounds.to.x === active.lastTo.x &&
        nextBounds.to.y === active.lastTo.y
      ) {
        return;
      }

      active.lastFrom = nextBounds.from;
      active.lastTo = nextBounds.to;

      const currentView =
        currentStore.document.views.find((v) => v.id === viewId) ?? currentStore.document.views[0];
      const liveZone = currentView?.zones.find((z) => z.id === active.zoneId);
      const liveColor = liveZone ? liveZone.color : active.color;
      const liveLabel = liveZone ? liveZone.label : active.label;

      currentStore.executeCommand({
        type: 'upsertZone',
        viewId,
        id: active.zoneId,
        from: nextBounds.from,
        to: nextBounds.to,
        ...(liveColor !== undefined ? { color: liveColor } : {}),
        ...(liveLabel !== undefined ? { label: liveLabel } : {})
      });
    };

    const teardown = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishResize);
      window.removeEventListener('pointercancel', finishResize);
      cleanupRef.current = null;
      registerDragCancel?.(null);
    };

    const cancelResize = () => {
      teardown();
      if (resizeRef.current) {
        resizeRef.current = null;
        useEditorStore.getState().rollbackTransaction();
      }
    };

    const finishResize = () => {
      teardown();
      if (resizeRef.current) {
        const finished = resizeRef.current;
        resizeRef.current = null;
        useEditorStore.getState().commitTransaction();
        onZoneLand?.(
          finished.lastFrom,
          finished.lastTo,
          resolveDiagramColor(finished.color, colorMap, DEFAULT_ZONE_COLOR)
        );
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishResize);
    window.addEventListener('pointercancel', finishResize);
    cleanupRef.current = finishResize;
    registerDragCancel?.(cancelResize);
  };

  return (
    <g className="draftcube-zones">
      {zones.map((zone) => {
        const { from, to } = normalizeBounds(zone.from, zone.to);
        const corners = getIsoDiamondPoints(from, to, tileSize);
        const [topVertex] = corners;
        const localCorners = corners.map((corner) => ({
          x: corner.x - topVertex.x,
          y: corner.y - topVertex.y
        }));
        const [localTop, localRight, localBottom, localLeft] = localCorners as [
          ScreenPoint,
          ScreenPoint,
          ScreenPoint,
          ScreenPoint
        ];
        const zoneColor = resolveDiagramColor(zone.color, colorMap, DEFAULT_ZONE_COLOR);
        const isSelected = selectedSet.has(zone.id);
        const isDropTarget = Boolean(dropTargetZoneIds?.has(zone.id));
        const showResizeHandles = canInteract && isSelected && selectedZoneIds.length === 1;

        const handles: CornerHandleSpec[] = [
          {
            key: 'from',
            point: localTop,
            fixedCorner: { x: to.x, y: to.y },
            cursor: 'ns-resize'
          },
          {
            key: 'topRight',
            point: localRight,
            fixedCorner: { x: from.x, y: to.y },
            cursor: 'ew-resize'
          },
          {
            key: 'to',
            point: localBottom,
            fixedCorner: { x: from.x, y: from.y },
            cursor: 'ns-resize'
          },
          {
            key: 'bottomLeft',
            point: localLeft,
            fixedCorner: { x: to.x, y: from.y },
            cursor: 'ew-resize'
          }
        ];

        return (
          <g
            key={zone.id}
            data-zone-id={zone.id}
            data-drop-target={isDropTarget ? 'true' : undefined}
            className="draftcube-animated-transform"
            style={{ transform: `translate(${topVertex.x}px, ${topVertex.y}px)` }}
          >
            {/* biome-ignore lint/a11y/noStaticElementInteractions: SVG zone primitive relies on canvas application keyboard navigation and pointer/context gestures. */}
            <polygon
              points={formatSvgPoints(localCorners)}
              fill={isDropTarget ? 'var(--accent)' : zoneColor}
              fillOpacity={isDropTarget ? 0.22 : isSelected ? 0.2 : 0.12}
              stroke={isDropTarget || isSelected ? 'var(--accent)' : zoneColor}
              strokeWidth={isDropTarget ? 2.75 : isSelected ? 2.5 : 1.75}
              strokeLinejoin="round"
              className={isDropTarget ? 'draftcube-drop-zone-pulse' : undefined}
              data-zone-id={zone.id}
              style={{
                cursor: canInteract ? 'grab' : undefined,
                pointerEvents: canInteract ? 'auto' : 'none'
              }}
              onPointerDown={(event) => {
                if (shouldSuppressClick()) return;
                startZoneDrag(event, zone);
              }}
              onDoubleClick={(event) => {
                if (!canInteract) return;
                event.stopPropagation();
                onZoneDoubleClick?.(zone, event);
              }}
              onContextMenu={(event) => {
                if (!onZoneContextMenu) return;
                event.preventDefault();
                event.stopPropagation();
                onZoneContextMenu(zone, event);
              }}
            />

            {zone.label && zone.label.trim().length > 0 && (
              <g transform="matrix(0.86, 0.43, -0.86, 0.43, 0, 10)" pointerEvents="none">
                <text
                  x={12}
                  y={10}
                  fontSize={12}
                  fontWeight={700}
                  letterSpacing="0.04em"
                  fill={isDropTarget || isSelected ? 'var(--accent)' : zoneColor}
                  style={{ userSelect: 'none' }}
                >
                  {zone.label}
                </text>
              </g>
            )}

            {showNetworkBadges &&
              (() => {
                const networkBadge = formatZoneNetworkBadge(zone.network);
                if (!networkBadge) return null;
                const edge: ZoneNetworkBadgeEdge = zone.network?.badgeEdge ?? 'bottom-right';
                const { midX, midY, a, b, c, d, textY } = resolveZoneBadgePlacement(
                  edge,
                  localTop,
                  localRight,
                  localBottom,
                  localLeft
                );
                const tooltipParts = [networkBadge];
                if (zone.network?.gateway?.trim()) {
                  tooltipParts.push(`Gateway: ${zone.network.gateway.trim()}`);
                }
                if (zone.network?.note?.trim()) {
                  tooltipParts.push(zone.network.note.trim());
                }
                const badgeColor = isDropTarget || isSelected ? 'var(--accent)' : zoneColor;
                const badgePillWidth = Math.max(40, networkBadge.length * 6.5 + 12);
                return (
                  <g
                    className="draftcube-zone-network-badge"
                    data-network-badge={networkBadge}
                    transform={`matrix(${a}, ${b}, ${c}, ${d}, ${midX}, ${midY})`}
                    pointerEvents="none"
                  >
                    <title>{tooltipParts.join(' · ')}</title>
                    <rect
                      className="draftcube-zone-network-badge-bg"
                      x={-badgePillWidth / 2}
                      y={textY - 11}
                      width={badgePillWidth}
                      height={15}
                      rx={4}
                      fill="var(--surface-elevated)"
                      fillOpacity={0.8}
                      stroke={badgeColor}
                      strokeOpacity={0.35}
                      strokeWidth={0.9}
                      pointerEvents="none"
                    />
                    <text
                      x={0}
                      y={textY}
                      textAnchor="middle"
                      data-badge-edge={edge}
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      fontSize={10.5}
                      fontWeight={600}
                      letterSpacing="0.02em"
                      fill={badgeColor}
                      style={{ userSelect: 'none' }}
                    >
                      {networkBadge}
                    </text>
                  </g>
                );
              })()}

            {(() => {
              const linkedViewId = zone.linkedViewId;
              const linkedViewName = linkedViewId ? linkedViewNames?.get(linkedViewId) : undefined;
              if (!linkedViewId || !linkedViewName) return null;
              const badgeText =
                linkedViewName.length > 18 ? `${linkedViewName.slice(0, 17)}…` : linkedViewName;
              const badgeWidth = Math.max(54, badgeText.length * 6 + 26);
              return (
                /* biome-ignore lint/a11y/noStaticElementInteractions: SVG canvas drill-in badge relies on pointer click and application keyboard Enter shortcut. */
                <g
                  aria-label={`Zoom into ${linkedViewName}`}
                  data-testid={`zone-drill-badge-${zone.id}`}
                  transform="translate(0, -18)"
                  style={{ cursor: 'zoom-in', pointerEvents: 'auto' }}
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
                  <rect
                    x={-badgeWidth / 2}
                    y={-9}
                    width={badgeWidth}
                    height={18}
                    rx={9}
                    fill="var(--surface-elevated)"
                    fillOpacity={0.96}
                    stroke={isSelected ? 'var(--accent)' : zoneColor}
                    strokeWidth={1.35}
                  />
                  <circle
                    cx={-badgeWidth / 2 + 10}
                    cy={-0.6}
                    r={2.8}
                    fill="none"
                    stroke={isSelected ? 'var(--accent)' : zoneColor}
                    strokeWidth={1.35}
                    pointerEvents="none"
                  />
                  <path
                    d={`M ${-badgeWidth / 2 + 12.2} 1.6 L ${-badgeWidth / 2 + 14.3} 3.7`}
                    stroke={isSelected ? 'var(--accent)' : zoneColor}
                    strokeWidth={1.35}
                    strokeLinecap="round"
                    pointerEvents="none"
                  />
                  <text
                    x={-badgeWidth / 2 + 18}
                    y={3.2}
                    fontSize={9.5}
                    fontWeight={600}
                    fill="var(--text-primary)"
                    pointerEvents="none"
                    style={{ userSelect: 'none' }}
                  >
                    {badgeText}
                  </text>
                </g>
              );
            })()}

            {showResizeHandles &&
              handles.map((handle) => (
                <circle
                  key={handle.key}
                  cx={handle.point.x}
                  cy={handle.point.y}
                  r={6.5}
                  fill="var(--surface-elevated)"
                  stroke="var(--accent)"
                  strokeWidth={2.25}
                  data-zone-handle={`${zone.id}:${handle.key}`}
                  style={{ cursor: handle.cursor }}
                  onPointerDown={(event) => startCornerResize(event, zone, handle.fixedCorner)}
                />
              ))}
          </g>
        );
      })}
    </g>
  );
}
