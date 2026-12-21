import {
  type Coords,
  DEFAULT_TILE_SIZE,
  type DiagramDocument,
  type DiagramView,
  getCoreIcon,
  normalizeBounds,
  type ViewNode
} from '@draftcube/core';
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getAllCatalogIcons } from '@/services/iconPacks';
import { useEditorStore } from '@/store/editorStore';
import type { EditorTool, EmptyDragBehavior } from '@/types/editor';
import type { ConnectorDraft } from './ConnectorLayer';
import {
  type CanvasRect,
  clampZoom,
  classifyWheelGesture,
  createElementId,
  getMarqueeIntersectingNodes,
  isMacPlatform,
  type MarqueeRect,
  MIN_ZOOM,
  screenToTile,
  screenToWorld,
  tileToWorld
} from './canvasMath';

interface ActivePanState {
  startClientX: number;
  startClientY: number;
  originPanX: number;
  originPanY: number;
}

interface ActiveMarqueeState {
  startX: number;
  startY: number;
  shiftKey: boolean;
  isDragging: boolean;
  startedOnElement: boolean;
}

export interface ZoneDraftState {
  startTile: Coords;
  currentTile: Coords;
}

interface ConnectorInteractionState {
  sourceNodeId: string;
  downClientX: number;
  downClientY: number;
  isPointerDown: boolean;
  dragOnly?: boolean;
}

const DRAG_THRESHOLD_PX = 4;
const MIN_ZOOM_EPSILON = 0.001;
const ZOOM_OUT_DRILL_THRESHOLD = 140;
const ZOOM_OUT_OVERSCROLL_RESET_MS = 450;
const ZOOM_OUT_DRILL_COOLDOWN_MS = 650;
const TRACKPAD_PAN_SESSION_MS = 250;

export interface UseCanvasPointerOptions {
  /** Container ref used to attach the native non-passive wheel zoom listener. */
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** Measured canvas viewport dimensions in CSS pixels. */
  canvasSize: { width: number; height: number };
  /** Active diagram view, if resolved. */
  activeView: DiagramView | undefined;
  /** Current diagram document. */
  document: DiagramDocument;
  /** Document palette color lookup map. */
  colorMap: ReadonlyMap<string, string>;
  /** Currently active editor tool. */
  tool: EditorTool;
  /** Currently selected icon ID for click-to-place node creation. */
  activeIconId: string;
  /** Behavior when dragging on empty canvas in `select` mode (`marquee` or `pan`). */
  emptyDragBehavior: EmptyDragBehavior;
  /** Whether Spacebar temporary panning is currently active. */
  isSpacePanning: boolean;
  /** Returns the current bounding rect of the canvas container. */
  getCanvasRect: () => CanvasRect;
  /** Triggers tile snap pulse animations when elements are placed. */
  triggerTilePulses: (tiles: readonly Coords[], color?: string) => void;
  /** Triggers a zone snap pulse animation when a drafted zone is committed. */
  triggerZonePulse: (from: Coords, to: Coords, color?: string) => void;
  /** Marks a newly placed node so it plays its entrance animation. */
  markNodeEntered: (nodeId: string) => void;
  /** Dismisses open context menu / inline editor overlays on tool change or quick-connect. */
  onDismissOverlays: () => void;
}

export interface UseCanvasPointerResult {
  isPanning: boolean;
  marqueeRect: MarqueeRect | null;
  hoverTile: Coords | null;
  dragDropTile: Coords | null;
  rawDragTile: Coords | null;
  draggingNodeTiles: readonly Coords[] | null;
  setDraggingNodeTiles: (tiles: readonly Coords[] | null) => void;
  zoneDraft: ZoneDraftState | null;
  connectorDraft: ConnectorDraft | null;
  shouldSuppressClick: () => boolean;
  registerDragCancel: (cancel: (() => void) | null) => void;
  cancelActiveInteractions: () => boolean;
  handleConnectorNodePointerDown: (node: ViewNode, event: React.PointerEvent<SVGGElement>) => void;
  handleConnectorNodePointerUp: (node: ViewNode, event: React.PointerEvent<SVGGElement>) => void;
  handleStartQuickConnect: (node: ViewNode, event: React.PointerEvent<SVGGElement>) => void;
  handleConnectFromNode: (nodeId: string) => void;
  handleCanvasDragOver: (event: React.DragEvent<HTMLDivElement>) => void;
  handleCanvasDragLeave: (event: React.DragEvent<HTMLDivElement>) => void;
  handleCanvasDrop: (event: React.DragEvent<HTMLDivElement>) => void;
  handleCanvasPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  handleCanvasPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  handleCanvasPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
  handleCanvasPointerLeave: () => void;
}

/**
 * Coordinates canvas pointer gestures: wheel zoom-to-cursor, multi-mode panning, marquee
 * selection, node/zone/text/connector creation drafts, sidebar drag-and-drop placement, and
 * Escape cancellation of active drags or drafts.
 *
 * @param options - Canvas refs, active document/tool state, and visual feedback callbacks.
 * @returns Transient gesture states, drag-cancel registration, and DOM pointer/drop handlers.
 */
export function useCanvasPointer({
  containerRef,
  canvasSize,
  activeView,
  document,
  colorMap,
  tool,
  activeIconId,
  emptyDragBehavior,
  isSpacePanning,
  getCanvasRect,
  triggerTilePulses,
  triggerZonePulse,
  markNodeEntered,
  onDismissOverlays
}: UseCanvasPointerOptions): UseCanvasPointerResult {
  const [isPanning, setIsPanning] = useState(false);
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);
  const [hoverTile, setHoverTile] = useState<Coords | null>(null);
  const [dragDropTile, setDragDropTile] = useState<Coords | null>(null);
  const [rawDragTile, setRawDragTile] = useState<Coords | null>(null);
  const [draggingNodeTiles, setDraggingNodeTiles] = useState<readonly Coords[] | null>(null);
  const [zoneDraft, setZoneDraft] = useState<ZoneDraftState | null>(null);
  const [connectorDraft, setConnectorDraft] = useState<ConnectorDraft | null>(null);

  const panRef = useRef<ActivePanState | null>(null);
  const marqueeRef = useRef<ActiveMarqueeState | null>(null);
  const zoneDraftRef = useRef<ZoneDraftState | null>(null);
  const connectorDraftRef = useRef<ConnectorDraft | null>(null);
  const connectorInteractionRef = useRef<ConnectorInteractionState | null>(null);
  const activeDragCancelRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);
  const zoomOutOverscrollRef = useRef(0);
  const lastWheelOutAtRef = useRef(0);
  const lastAutoDrillOutAtRef = useRef(0);
  const lastTrackpadPanAtRef = useRef(0);

  const registerDragCancel = useCallback((cancel: (() => void) | null) => {
    activeDragCancelRef.current = cancel;
  }, []);

  const cancelActiveInteractions = useCallback((): boolean => {
    if (activeDragCancelRef.current) {
      const cancelDrag = activeDragCancelRef.current;
      activeDragCancelRef.current = null;
      cancelDrag();
      return true;
    }

    let cancelled = false;
    if (marqueeRef.current) {
      marqueeRef.current = null;
      setMarqueeRect(null);
      cancelled = true;
    }
    if (connectorDraftRef.current) {
      connectorDraftRef.current = null;
      connectorInteractionRef.current = null;
      setConnectorDraft(null);
      cancelled = true;
    }
    if (zoneDraftRef.current) {
      zoneDraftRef.current = null;
      setZoneDraft(null);
      cancelled = true;
    }
    return cancelled;
  }, []);

  // Reset transient drafts and hover ghost whenever the active tool changes.
  useEffect(() => {
    connectorDraftRef.current = null;
    connectorInteractionRef.current = null;
    zoneDraftRef.current = null;
    setConnectorDraft(null);
    setZoneDraft(null);
    onDismissOverlays();
    if (tool !== 'node' && tool !== 'zone' && tool !== 'text') {
      setHoverTile(null);
    }
  }, [onDismissOverlays, tool]);

  // Native non-passive wheel listener supporting trackpad two-finger pan, pinch-to-zoom, and mouse wheel zoom.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const store = useEditorStore.getState();
      const now = Date.now();
      const isTrackpadPanActive = now - lastTrackpadPanAtRef.current < TRACKPAD_PAN_SESSION_MS;
      const action = classifyWheelGesture(event, store.settings.wheelBehavior, {
        isTrackpadPanActive,
        isMac: isMacPlatform()
      });

      if (action.type === 'pan') {
        if (!event.shiftKey) {
          lastTrackpadPanAtRef.current = now;
        }
        zoomOutOverscrollRef.current = 0;
        store.setViewport({
          panX: store.viewport.panX + action.dx,
          panY: store.viewport.panY + action.dy
        });
        return;
      }

      const rect = element.getBoundingClientRect();
      const width = rect.width > 0 ? rect.width : canvasSize.width;
      const height = rect.height > 0 ? rect.height : canvasSize.height;
      const pointerX = event.clientX - rect.left;
      const pointerY = event.clientY - rect.top;

      const clampedDelta = Math.max(-120, Math.min(120, action.deltaY));
      const sensitivity = action.isPinch ? 0.008 : 0.0018;
      const zoomFactor = Math.exp(-clampedDelta * sensitivity);
      const prevZoom = store.viewport.zoom;
      const nextZoom = clampZoom(prevZoom * zoomFactor);

      // In a nested detail view, scrolling further out once already at minimum zoom (25%)
      // smoothly zooms back out to the parent view (with a momentum cooldown to prevent double jumps).
      if (clampedDelta <= 0 || now - lastWheelOutAtRef.current > ZOOM_OUT_OVERSCROLL_RESET_MS) {
        zoomOutOverscrollRef.current = 0;
      }

      if (prevZoom <= MIN_ZOOM + MIN_ZOOM_EPSILON && clampedDelta > 0) {
        const currentView = store.document.views.find((v) => v.id === store.activeViewId);
        const hasValidParent = Boolean(
          currentView?.parentViewId &&
            store.document.views.some((v) => v.id === currentView.parentViewId)
        );
        if (hasValidParent && now - lastAutoDrillOutAtRef.current >= ZOOM_OUT_DRILL_COOLDOWN_MS) {
          lastWheelOutAtRef.current = now;
          const weight = action.isPinch ? 3.5 : 1;
          zoomOutOverscrollRef.current += clampedDelta * weight;
          if (zoomOutOverscrollRef.current >= ZOOM_OUT_DRILL_THRESHOLD) {
            zoomOutOverscrollRef.current = 0;
            lastAutoDrillOutAtRef.current = now;
            store.drillOutToParent();
            return;
          }
        }
      } else {
        zoomOutOverscrollRef.current = 0;
      }

      store.zoomAtScreenPoint(nextZoom, pointerX, pointerY, width, height);
    };

    // Prevent Safari's native page-level pinch-zoom from fighting canvas trackpad gestures.
    const preventSafariGesture = (event: Event) => {
      event.preventDefault();
    };

    element.addEventListener('wheel', handleWheel, { passive: false });
    element.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    element.addEventListener('gesturechange', preventSafariGesture, { passive: false });
    return () => {
      element.removeEventListener('wheel', handleWheel);
      element.removeEventListener('gesturestart', preventSafariGesture);
      element.removeEventListener('gesturechange', preventSafariGesture);
    };
  }, [canvasSize.height, canvasSize.width, containerRef]);

  const shouldSuppressClick = useCallback(
    () => suppressClickRef.current || Boolean(marqueeRef.current?.isDragging),
    []
  );

  const commitConnector = useCallback(
    (sourceNodeId: string, targetNodeId: string) => {
      if (!activeView || sourceNodeId === targetNodeId) return;
      const store = useEditorStore.getState();
      const connectorId = createElementId('conn');
      store.executeCommand({
        type: 'connectNodes',
        viewId: activeView.id,
        id: connectorId,
        sourceItemId: sourceNodeId,
        targetItemId: targetNodeId,
        style: 'SOLID',
        direction: 'FORWARD'
      });
      store.setSelection({
        nodeIds: [],
        zoneIds: [],
        connectorIds: [connectorId],
        textBoxIds: []
      });
    },
    [activeView]
  );

  const handleConnectorNodePointerDown = useCallback(
    (node: ViewNode, event: React.PointerEvent<SVGGElement>) => {
      const existing = connectorDraftRef.current;
      if (existing) {
        if (existing.sourceNodeId === node.id) {
          connectorDraftRef.current = null;
          connectorInteractionRef.current = null;
          setConnectorDraft(null);
          return;
        }
        // Complete click-A -> click-B workflow.
        commitConnector(existing.sourceNodeId, node.id);
        connectorDraftRef.current = null;
        connectorInteractionRef.current = null;
        setConnectorDraft(null);
        return;
      }

      const nextDraft: ConnectorDraft = {
        sourceNodeId: node.id,
        sourceTile: { x: node.tile.x, y: node.tile.y },
        targetWorld: tileToWorld(node.tile, DEFAULT_TILE_SIZE),
        hoveredTargetNodeId: null
      };
      connectorDraftRef.current = nextDraft;
      connectorInteractionRef.current = {
        sourceNodeId: node.id,
        downClientX: event.clientX,
        downClientY: event.clientY,
        isPointerDown: true
      };
      setConnectorDraft(nextDraft);
    },
    [commitConnector]
  );

  const handleConnectorNodePointerUp = useCallback(
    (node: ViewNode, _event: React.PointerEvent<SVGGElement>) => {
      const existing = connectorDraftRef.current;
      const interaction = connectorInteractionRef.current;
      if (!existing || !interaction?.isPointerDown) return;

      interaction.isPointerDown = false;
      if (node.id !== existing.sourceNodeId) {
        // Complete drag-from-A-to-B workflow.
        commitConnector(existing.sourceNodeId, node.id);
        connectorDraftRef.current = null;
        connectorInteractionRef.current = null;
        setConnectorDraft(null);
      } else if (interaction.dragOnly) {
        connectorDraftRef.current = null;
        connectorInteractionRef.current = null;
        setConnectorDraft(null);
      }
    },
    [commitConnector]
  );

  const handleStartQuickConnect = useCallback(
    (node: ViewNode, event: React.PointerEvent<SVGGElement>) => {
      onDismissOverlays();
      const nextDraft: ConnectorDraft = {
        sourceNodeId: node.id,
        sourceTile: { x: node.tile.x, y: node.tile.y },
        targetWorld: tileToWorld(node.tile, DEFAULT_TILE_SIZE),
        hoveredTargetNodeId: null
      };
      connectorDraftRef.current = nextDraft;
      connectorInteractionRef.current = {
        sourceNodeId: node.id,
        downClientX: event.clientX,
        downClientY: event.clientY,
        isPointerDown: true,
        dragOnly: true
      };
      setConnectorDraft(nextDraft);
    },
    [onDismissOverlays]
  );

  const handleConnectFromNode = useCallback(
    (nodeId: string) => {
      const viewNode = activeView?.items.find((vi) => vi.id === nodeId);
      if (!viewNode) return;
      const nextDraft: ConnectorDraft = {
        sourceNodeId: viewNode.id,
        sourceTile: { x: viewNode.tile.x, y: viewNode.tile.y },
        targetWorld: tileToWorld(viewNode.tile, DEFAULT_TILE_SIZE),
        hoveredTargetNodeId: null
      };
      connectorDraftRef.current = nextDraft;
      connectorInteractionRef.current = null;
      setConnectorDraft(nextDraft);
    },
    [activeView]
  );

  const handleCanvasDragOver = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      const types = Array.from(event.dataTransfer?.types ?? []);
      const isFileOnlyDrag =
        types.includes('Files') &&
        !types.includes('application/x-draftcube-icon') &&
        !types.includes('text/plain');
      if (isFileOnlyDrag) {
        return;
      }

      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy';
      }

      const store = useEditorStore.getState();
      const rect = getCanvasRect();
      const clientX = Number.isFinite(event.clientX) ? event.clientX : rect.left + rect.width / 2;
      const clientY = Number.isFinite(event.clientY) ? event.clientY : rect.top + rect.height / 2;
      const rawTile = screenToTile(
        { x: clientX, y: clientY },
        rect,
        store.viewport,
        DEFAULT_TILE_SIZE
      );
      const freeTile = store.findFreeTileNear(rawTile);
      setRawDragTile((prev) =>
        prev && prev.x === rawTile.x && prev.y === rawTile.y ? prev : rawTile
      );
      setDragDropTile((prev) =>
        prev && prev.x === freeTile.x && prev.y === freeTile.y ? prev : freeTile
      );
    },
    [getCanvasRect]
  );

  const handleCanvasDragLeave = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setDragDropTile(null);
    setRawDragTile(null);
  }, []);

  const handleCanvasDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragDropTile(null);
      setRawDragTile(null);
      useEditorStore.getState().setDraggingIconId(null);

      if (!activeView) return;

      const customPayload =
        event.dataTransfer?.getData('application/x-draftcube-icon')?.trim() ?? '';
      const plainPayload = event.dataTransfer?.getData('text/plain')?.trim() ?? '';
      const store = useEditorStore.getState();
      const catalogIcons = getAllCatalogIcons(store.document.customIcons);

      const matchedIcon =
        (customPayload ? catalogIcons.find((icon) => icon.id === customPayload) : undefined) ??
        (plainPayload ? catalogIcons.find((icon) => icon.id === plainPayload) : undefined);

      if (!matchedIcon) {
        return;
      }

      const rect = getCanvasRect();
      const clientX = Number.isFinite(event.clientX) ? event.clientX : rect.left + rect.width / 2;
      const clientY = Number.isFinite(event.clientY) ? event.clientY : rect.top + rect.height / 2;
      const rawTile = screenToTile(
        { x: clientX, y: clientY },
        rect,
        store.viewport,
        DEFAULT_TILE_SIZE
      );
      const tile = store.findFreeTileNear(rawTile);
      const nodeId = createElementId('node');

      const commands: Parameters<typeof store.executeCommands>[0] = [];
      if (
        matchedIcon.url &&
        matchedIcon.packId !== 'core' &&
        !store.document.customIcons.some((existing) => existing.id === matchedIcon.id)
      ) {
        commands.push({
          type: 'upsertCustomIcon',
          icon: {
            id: matchedIcon.id,
            name: matchedIcon.name,
            url: matchedIcon.url,
            collection: matchedIcon.packId,
            isIsometric: matchedIcon.isIsometric ?? true
          }
        });
      }

      commands.push({
        type: 'upsertNode',
        viewId: activeView.id,
        id: nodeId,
        name: matchedIcon.name,
        icon: matchedIcon.id,
        tile
      });

      store.executeCommands(commands);
      store.setSelection({
        nodeIds: [nodeId],
        zoneIds: [],
        connectorIds: [],
        textBoxIds: []
      });
      store.setActiveIconId(matchedIcon.id);
      triggerTilePulses([tile], matchedIcon.accentColor);
      markNodeEntered(nodeId);
    },
    [activeView, getCanvasRect, markNodeEntered, triggerTilePulses]
  );

  const handleCanvasPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!activeView) return;
      const store = useEditorStore.getState();
      const rect = getCanvasRect();

      // Panning: middle-click drag, Spacebar + left-drag, pan tool, or select empty-drag pan.
      const isMiddleButton = event.button === 1;
      const isLeftButton = event.button === 0;
      const shouldPan =
        isMiddleButton ||
        (isLeftButton &&
          (isSpacePanning || tool === 'pan' || (tool === 'select' && emptyDragBehavior === 'pan')));

      if (shouldPan) {
        event.preventDefault();
        panRef.current = {
          startClientX: event.clientX,
          startClientY: event.clientY,
          originPanX: store.viewport.panX,
          originPanY: store.viewport.panY
        };
        setIsPanning(true);
        event.currentTarget.setPointerCapture?.(event.pointerId);
        return;
      }

      if (!isLeftButton) return;

      if (tool === 'select') {
        if (connectorDraftRef.current) {
          // Clicking empty canvas cancels an active click-mode connector draft (e.g. from context menu).
          connectorDraftRef.current = null;
          connectorInteractionRef.current = null;
          setConnectorDraft(null);
          return;
        }
        const targetEl = event.target instanceof Element ? event.target : null;
        const startedOnElement = Boolean(
          targetEl?.closest(
            '[data-zone-id], [data-node-id], [data-connector-id], [data-textbox-id]'
          )
        );
        marqueeRef.current = {
          startX: event.clientX - rect.left,
          startY: event.clientY - rect.top,
          shiftKey: event.shiftKey,
          isDragging: false,
          startedOnElement
        };
        return;
      }

      if (tool === 'node') {
        const tile = screenToTile(
          { x: event.clientX, y: event.clientY },
          rect,
          store.viewport,
          DEFAULT_TILE_SIZE
        );
        const isOccupied = activeView.items.some(
          (existing) => existing.tile.x === tile.x && existing.tile.y === tile.y
        );
        if (isOccupied) {
          return;
        }

        const id = createElementId('node');
        const coreIcon = getCoreIcon(activeIconId);
        const customIcon = document.customIcons.find((icon) => icon.id === activeIconId);
        const name = coreIcon?.name ?? customIcon?.name ?? 'Node';

        store.executeCommand({
          type: 'upsertNode',
          viewId: activeView.id,
          id,
          name,
          icon: activeIconId,
          tile
        });
        store.setSelection({
          nodeIds: [id],
          zoneIds: [],
          connectorIds: [],
          textBoxIds: []
        });
        triggerTilePulses([tile], coreIcon?.accentColor);
        markNodeEntered(id);
        return;
      }

      if (tool === 'zone') {
        const startTile = screenToTile(
          { x: event.clientX, y: event.clientY },
          rect,
          store.viewport,
          DEFAULT_TILE_SIZE
        );
        const nextDraft: ZoneDraftState = { startTile, currentTile: startTile };
        zoneDraftRef.current = nextDraft;
        setZoneDraft(nextDraft);
        event.currentTarget.setPointerCapture?.(event.pointerId);
        return;
      }

      if (tool === 'text') {
        const tile = screenToTile(
          { x: event.clientX, y: event.clientY },
          rect,
          store.viewport,
          DEFAULT_TILE_SIZE
        );
        const id = createElementId('text');
        store.executeCommand({
          type: 'upsertTextBox',
          viewId: activeView.id,
          id,
          tile,
          content: 'Text',
          fontSize: 16,
          orientation: 'X'
        });
        store.setSelection({
          nodeIds: [],
          zoneIds: [],
          connectorIds: [],
          textBoxIds: [id]
        });
        triggerTilePulses([tile]);
        return;
      }

      if (tool === 'connector' && connectorDraftRef.current) {
        // Clicking empty canvas cancels an active click-mode connector draft.
        connectorDraftRef.current = null;
        connectorInteractionRef.current = null;
        setConnectorDraft(null);
      }
    },
    [
      activeIconId,
      activeView,
      document.customIcons,
      emptyDragBehavior,
      getCanvasRect,
      isSpacePanning,
      markNodeEntered,
      tool,
      triggerTilePulses
    ]
  );

  const handleCanvasPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const store = useEditorStore.getState();
      const rect = getCanvasRect();

      if (panRef.current) {
        const dx = event.clientX - panRef.current.startClientX;
        const dy = event.clientY - panRef.current.startClientY;
        store.setViewport({
          panX: panRef.current.originPanX + dx,
          panY: panRef.current.originPanY + dy
        });
        return;
      }

      if (marqueeRef.current) {
        const endX = event.clientX - rect.left;
        const endY = event.clientY - rect.top;
        const dist = Math.hypot(endX - marqueeRef.current.startX, endY - marqueeRef.current.startY);
        if (dist >= DRAG_THRESHOLD_PX) {
          if (!marqueeRef.current.isDragging) {
            marqueeRef.current.isDragging = true;
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }
          setMarqueeRect({
            startX: marqueeRef.current.startX,
            startY: marqueeRef.current.startY,
            endX,
            endY
          });
        }
        return;
      }

      if (zoneDraftRef.current) {
        const currentTile = screenToTile(
          { x: event.clientX, y: event.clientY },
          rect,
          store.viewport,
          DEFAULT_TILE_SIZE
        );
        if (
          currentTile.x !== zoneDraftRef.current.currentTile.x ||
          currentTile.y !== zoneDraftRef.current.currentTile.y
        ) {
          const nextDraft: ZoneDraftState = {
            startTile: zoneDraftRef.current.startTile,
            currentTile
          };
          zoneDraftRef.current = nextDraft;
          setZoneDraft(nextDraft);
        }
        return;
      }

      if (connectorDraftRef.current) {
        const worldPt = screenToWorld({ x: event.clientX, y: event.clientY }, rect, store.viewport);
        const nextDraft: ConnectorDraft = {
          ...connectorDraftRef.current,
          targetWorld: worldPt,
          hoveredTargetNodeId: store.hoveredNodeId
        };
        connectorDraftRef.current = nextDraft;
        setConnectorDraft(nextDraft);
        return;
      }

      if (tool === 'node' || tool === 'zone' || tool === 'text') {
        const nextTile = screenToTile(
          { x: event.clientX, y: event.clientY },
          rect,
          store.viewport,
          DEFAULT_TILE_SIZE
        );
        setHoverTile((prev) =>
          prev && prev.x === nextTile.x && prev.y === nextTile.y ? prev : nextTile
        );
      }
    },
    [getCanvasRect, tool]
  );

  const handleCanvasPointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const store = useEditorStore.getState();

      if (panRef.current) {
        panRef.current = null;
        setIsPanning(false);
        return;
      }

      if (marqueeRef.current) {
        const activeMarquee = marqueeRef.current;
        marqueeRef.current = null;
        const rect = getCanvasRect();

        if (activeMarquee.isDragging && activeView) {
          const finalRect: MarqueeRect = {
            startX: activeMarquee.startX,
            startY: activeMarquee.startY,
            endX: event.clientX - rect.left,
            endY: event.clientY - rect.top
          };
          const hitNodeIds = getMarqueeIntersectingNodes(
            finalRect,
            rect,
            store.viewport,
            activeView.items,
            DEFAULT_TILE_SIZE
          );

          if (activeMarquee.shiftKey) {
            const merged = Array.from(new Set([...store.selection.nodeIds, ...hitNodeIds]));
            store.setSelection({ nodeIds: merged });
          } else {
            store.setSelection({
              nodeIds: hitNodeIds,
              zoneIds: [],
              connectorIds: [],
              textBoxIds: []
            });
          }

          // Prevent the synthetic click right after marquee drag from selecting an underlying zone.
          suppressClickRef.current = true;
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
        } else if (!activeMarquee.startedOnElement && !activeMarquee.shiftKey) {
          store.clearSelection();
        }

        setMarqueeRect(null);
        return;
      }

      if (zoneDraftRef.current && activeView) {
        const finishedZone = zoneDraftRef.current;
        zoneDraftRef.current = null;
        setZoneDraft(null);

        const { from, to } = normalizeBounds(finishedZone.startTile, finishedZone.currentTile);
        const id = createElementId('zone');
        const defaultColor = document.colors[0]?.id ?? 'blue';
        store.executeCommand({
          type: 'upsertZone',
          viewId: activeView.id,
          id,
          from,
          to,
          color: defaultColor,
          label: 'Zone'
        });
        store.setSelection({
          nodeIds: [],
          zoneIds: [id],
          connectorIds: [],
          textBoxIds: []
        });
        triggerZonePulse(from, to, colorMap.get(defaultColor));
        return;
      }

      if (connectorInteractionRef.current?.isPointerDown) {
        const interaction = connectorInteractionRef.current;
        interaction.isPointerDown = false;
        const draggedDistance = Math.hypot(
          event.clientX - interaction.downClientX,
          event.clientY - interaction.downClientY
        );
        if (store.hoveredNodeId && store.hoveredNodeId !== interaction.sourceNodeId) {
          commitConnector(interaction.sourceNodeId, store.hoveredNodeId);
          connectorDraftRef.current = null;
          connectorInteractionRef.current = null;
          setConnectorDraft(null);
          return;
        }
        // Quick-connect drags or far drags released on empty space cancel the draft cleanly.
        if (interaction.dragOnly || draggedDistance > 16) {
          connectorDraftRef.current = null;
          connectorInteractionRef.current = null;
          setConnectorDraft(null);
        }
      }
    },
    [activeView, colorMap, commitConnector, document.colors, getCanvasRect, triggerZonePulse]
  );

  const handleCanvasPointerLeave = useCallback(() => {
    if (!zoneDraftRef.current) {
      setHoverTile(null);
    }
  }, []);

  return {
    isPanning,
    marqueeRect,
    hoverTile,
    dragDropTile,
    rawDragTile,
    draggingNodeTiles,
    setDraggingNodeTiles,
    zoneDraft,
    connectorDraft,
    shouldSuppressClick,
    registerDragCancel,
    cancelActiveInteractions,
    handleConnectorNodePointerDown,
    handleConnectorNodePointerUp,
    handleStartQuickConnect,
    handleConnectFromNode,
    handleCanvasDragOver,
    handleCanvasDragLeave,
    handleCanvasDrop,
    handleCanvasPointerDown,
    handleCanvasPointerMove,
    handleCanvasPointerUp,
    handleCanvasPointerLeave
  };
}
