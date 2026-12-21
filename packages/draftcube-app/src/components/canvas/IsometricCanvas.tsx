import { type Coords, DEFAULT_TILE_SIZE, isTileInsideZone } from '@draftcube/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEditorStore } from '@/store/editorStore';
import { CanvasContextMenu } from './CanvasContextMenu';
import { CanvasGrid } from './CanvasGrid';
import { ConnectorLabelLayer } from './ConnectorLabelLayer';
import { type ConnectorDraft, ConnectorLayer } from './ConnectorLayer';
import {
  type CanvasRect,
  formatSvgPoints,
  getIsoDiamondPoints,
  normalizeMarqueeRect,
  resolveDiagramColor
} from './canvasMath';
import { routeViewConnectors } from './connectorRouting';
import { InlineLabelEditor } from './InlineLabelEditor';
import { NodeLayer } from './NodeLayer';
import { PlacementGhost } from './PlacementGhost';
import { computeRevealPlan } from './presentationModel';
import { SnapPulseLayer } from './SnapPulseLayer';
import { TextBoxLayer } from './TextBoxLayer';
import { useCanvasContextMenu } from './useCanvasContextMenu';
import { useCanvasKeyboard } from './useCanvasKeyboard';
import { useCanvasPointer } from './useCanvasPointer';
import { useSnapPulses } from './useSnapPulses';
import { ZoneLayer } from './ZoneLayer';

/**
 * Full-viewport interactive isometric SVG canvas supporting zoom-to-cursor, multi-mode panning,
 * marquee multi-select, creation tools (`node`, `zone`, `connector`, `text`), and silky-smooth
 * single-transform pan/zoom rendering.
 */
export function IsometricCanvas() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cancelInteractionRef = useRef<() => boolean>(() => false);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 1200,
    height: 800
  });

  const document = useEditorStore((s) => s.document);
  const activeViewId = useEditorStore((s) => s.activeViewId);
  const tool = useEditorStore((s) => s.tool);
  const activeIconId = useEditorStore((s) => s.activeIconId);
  const draggingIconId = useEditorStore((s) => s.draggingIconId);
  const motionHint = useEditorStore((s) => s.motionHint);
  const viewTransition = useEditorStore((s) => s.viewTransition);
  const selection = useEditorStore((s) => s.selection);
  const hoveredNodeId = useEditorStore((s) => s.hoveredNodeId);
  const hoveredConnectorId = useEditorStore((s) => s.hoveredConnectorId);
  const viewport = useEditorStore((s) => s.viewport);
  const clipboard = useEditorStore((s) => s.clipboard);
  const settings = useEditorStore((s) => s.settings);
  const showNetworkBadges = useEditorStore((s) => s.showNetworkBadges);
  const hiddenConnectorCategories = useEditorStore((s) => s.hiddenConnectorCategories);
  const showOverlays = useEditorStore((s) => s.showOverlays);
  const connectorLabelMode = useEditorStore((s) => s.connectorLabelMode);
  const presentation = useEditorStore((s) => s.presentation);
  const drillIntoView = useEditorStore((s) => s.drillIntoView);
  const isPresenting = presentation.active;
  const effectiveTool = isPresenting ? 'pan' : tool;

  const activeView = useMemo(
    () => document.views.find((v) => v.id === activeViewId) ?? document.views[0],
    [activeViewId, document.views]
  );

  const linkedViewNames = useMemo(
    () => new Map<string, string>(document.views.map((view) => [view.id, view.name])),
    [document.views]
  );

  const lastTransitionSeqRef = useRef<number>(0);

  const colorMap = useMemo(
    () => new Map<string, string>(document.colors.map((c) => [c.id, c.value])),
    [document.colors]
  );

  // Measure container viewport dimensions synchronously via ResizeObserver.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const updateSize = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasSize({ width: rect.width, height: rect.height });
      }
    };

    updateSize();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }

    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const getCanvasRect = useCallback((): CanvasRect => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      };
    }
    return {
      left: 0,
      top: 0,
      width: canvasSize.width,
      height: canvasSize.height
    };
  }, [canvasSize.height, canvasSize.width]);

  const handleCancelDraft = useCallback(() => cancelInteractionRef.current(), []);
  const handleFitCanvas = useCallback(() => {
    const rect = getCanvasRect();
    useEditorStore.getState().zoomToFit(rect.width, rect.height);
  }, [getCanvasRect]);
  const { isSpacePanning } = useCanvasKeyboard({
    onCancelDraft: handleCancelDraft,
    onFitCanvas: handleFitCanvas
  });
  const { pulses, recentNodeIds, triggerTilePulses, triggerZonePulse, markNodeEntered } =
    useSnapPulses();

  // Auto-fit the active view cleanly whenever entering presentation mode or switching slides.
  useEffect(() => {
    if (!isPresenting || !activeView) return;
    useEditorStore.getState().zoomToFit(canvasSize.width, canvasSize.height);
  }, [activeView, canvasSize.height, canvasSize.width, isPresenting]);

  // Auto-fit cleanly whenever drilling into or zooming out of a linked detail view (ADR-0013).
  useEffect(() => {
    if (!viewTransition || viewTransition.seq === lastTransitionSeqRef.current) return;
    lastTransitionSeqRef.current = viewTransition.seq;
    useEditorStore.getState().zoomToFit(canvasSize.width, canvasSize.height);
  }, [canvasSize.height, canvasSize.width, viewTransition]);

  const contextMenuState = useCanvasContextMenu({
    activeView,
    document,
    showNodeDescriptions: settings.showNodeDescriptions,
    getCanvasRect,
    triggerTilePulses,
    markNodeEntered
  });

  const pointer = useCanvasPointer({
    containerRef,
    canvasSize,
    activeView,
    document,
    colorMap,
    tool: effectiveTool,
    activeIconId,
    emptyDragBehavior: settings.emptyDragBehavior,
    isSpacePanning,
    getCanvasRect,
    triggerTilePulses,
    triggerZonePulse,
    markNodeEntered,
    onDismissOverlays: contextMenuState.dismissOverlays
  });

  cancelInteractionRef.current = pointer.cancelActiveInteractions;

  const revealVisibility = useMemo(() => {
    if (!isPresenting || !presentation.progressiveReveal || !activeView) {
      return null;
    }
    return computeRevealPlan(activeView).getVisibleElements(presentation.revealStep);
  }, [activeView, isPresenting, presentation.progressiveReveal, presentation.revealStep]);

  const renderedZones = useMemo(() => {
    if (!activeView) return [];
    if (!revealVisibility) return activeView.zones;
    return activeView.zones.filter((zone) => revealVisibility.zoneIds.has(zone.id));
  }, [activeView, revealVisibility]);

  const renderedNodes = useMemo(() => {
    if (!activeView) return [];
    if (!revealVisibility) return activeView.items;
    return activeView.items.filter((node) => revealVisibility.nodeIds.has(node.id));
  }, [activeView, revealVisibility]);

  const renderedConnectors = useMemo(() => {
    if (!activeView) return [];
    const base = revealVisibility
      ? activeView.connectors.filter((conn) => revealVisibility.connectorIds.has(conn.id))
      : activeView.connectors;
    if (hiddenConnectorCategories.length === 0) return base;
    const hiddenSet = new Set(hiddenConnectorCategories);
    return base.filter((conn) => !conn.category || !hiddenSet.has(conn.category));
  }, [activeView, hiddenConnectorCategories, revealVisibility]);

  const renderedTextBoxes = useMemo(() => {
    if (!activeView) return [];
    if (!revealVisibility) return activeView.textBoxes;
    return activeView.textBoxes.filter((tb) => revealVisibility.textBoxIds.has(tb.id));
  }, [activeView, revealVisibility]);

  // Route connectors once so ConnectorLayer (lines) and ConnectorLabelLayer (top overlay) share geometry.
  const routedConnectors = useMemo(
    () => routeViewConnectors(renderedConnectors, renderedNodes, DEFAULT_TILE_SIZE),
    [renderedConnectors, renderedNodes]
  );

  const cx = canvasSize.width / 2;
  const cy = canvasSize.height / 2;

  const isHoverTileOccupied = Boolean(
    pointer.hoverTile &&
      effectiveTool === 'node' &&
      activeView?.items.some(
        (vi) => vi.tile.x === pointer.hoverTile?.x && vi.tile.y === pointer.hoverTile?.y
      )
  );

  const cursorClass = pointer.isPanning
    ? 'cursor-grabbing'
    : isSpacePanning || effectiveTool === 'pan'
      ? 'cursor-grab'
      : isHoverTileOccupied
        ? 'cursor-not-allowed'
        : effectiveTool === 'node' ||
            effectiveTool === 'zone' ||
            effectiveTool === 'connector' ||
            effectiveTool === 'text'
          ? 'cursor-crosshair'
          : 'cursor-default';

  const normalizedMarquee = pointer.marqueeRect ? normalizeMarqueeRect(pointer.marqueeRect) : null;
  const zoneDraftPoints = pointer.zoneDraft
    ? formatSvgPoints(
        getIsoDiamondPoints(
          pointer.zoneDraft.startTile,
          pointer.zoneDraft.currentTile,
          DEFAULT_TILE_SIZE
        )
      )
    : null;

  const dropTargetZoneIds = useMemo<ReadonlySet<string>>(() => {
    if (!activeView || activeView.zones.length === 0) return new Set();
    let probeTiles: readonly Coords[] = [];
    if (pointer.draggingNodeTiles && pointer.draggingNodeTiles.length > 0) {
      probeTiles = pointer.draggingNodeTiles;
    } else if (pointer.dragDropTile) {
      probeTiles = [pointer.dragDropTile];
    } else if (
      pointer.hoverTile &&
      !isHoverTileOccupied &&
      !pointer.zoneDraft &&
      (tool === 'node' || tool === 'text')
    ) {
      probeTiles = [pointer.hoverTile];
    }
    if (probeTiles.length === 0) return new Set();

    const matched = new Set<string>();
    for (const zone of activeView.zones) {
      if (probeTiles.some((tile) => isTileInsideZone(tile, zone))) {
        matched.add(zone.id);
      }
    }
    return matched;
  }, [
    activeView,
    isHoverTileOccupied,
    pointer.dragDropTile,
    pointer.draggingNodeTiles,
    pointer.hoverTile,
    pointer.zoneDraft,
    tool
  ]);

  const effectiveConnectorDraft = useMemo<ConnectorDraft | null>(() => {
    if (!pointer.connectorDraft) return null;
    return {
      ...pointer.connectorDraft,
      hoveredTargetNodeId: hoveredNodeId ?? pointer.connectorDraft.hoveredTargetNodeId
    };
  }, [hoveredNodeId, pointer.connectorDraft]);

  const sceneKey = `${document.id}:${activeView?.id ?? 'none'}`;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Canvas wrapper delegates pointer/context/drop gestures while inner SVG carries role="application".
    <div
      ref={containerRef}
      className={`w-full h-full relative overflow-hidden select-none ${cursorClass}`}
      style={{ backgroundColor: 'var(--surface-canvas)', touchAction: 'none' }}
      data-testid="isometric-canvas"
      data-presentation-mode={isPresenting ? 'true' : undefined}
      onPointerDown={pointer.handleCanvasPointerDown}
      onPointerMove={pointer.handleCanvasPointerMove}
      onPointerUp={pointer.handleCanvasPointerUp}
      onPointerCancel={pointer.handleCanvasPointerUp}
      onPointerLeave={pointer.handleCanvasPointerLeave}
      onContextMenu={
        isPresenting ? (event) => event.preventDefault() : contextMenuState.handleCanvasContextMenu
      }
      onDragOver={isPresenting ? undefined : pointer.handleCanvasDragOver}
      onDragLeave={isPresenting ? undefined : pointer.handleCanvasDragLeave}
      onDrop={isPresenting ? undefined : pointer.handleCanvasDrop}
      onAuxClick={(event) => {
        if (event.button === 1) {
          event.preventDefault();
        }
      }}
    >
      <svg
        className="w-full h-full block"
        role="application"
        aria-label={document.title || 'Isometric architecture diagram canvas'}
        data-motion-mode={motionHint}
      >
        <title>{document.title || 'Isometric architecture diagram canvas'}</title>

        <CanvasGrid
          canvasWidth={canvasSize.width}
          canvasHeight={canvasSize.height}
          viewport={viewport}
          showGrid={settings.showGrid}
          tileSize={DEFAULT_TILE_SIZE}
        />

        {activeView && (
          <g
            className={isPresenting && !pointer.isPanning ? 'draftcube-camera-smooth' : undefined}
            transform={`translate(${cx + viewport.panX}, ${cy + viewport.panY}) scale(${viewport.zoom})`}
          >
            <g
              key={`view-transition:${viewTransition?.seq ?? 0}`}
              data-view-transition={viewTransition?.direction}
              className={
                viewTransition
                  ? viewTransition.direction === 'in'
                    ? 'draftcube-view-zoom-in'
                    : 'draftcube-view-zoom-out'
                  : undefined
              }
            >
              <ZoneLayer
                key={`zones:${sceneKey}`}
                zones={renderedZones}
                viewId={activeView.id}
                colorMap={colorMap}
                tool={effectiveTool}
                selectedZoneIds={isPresenting ? [] : selection.zoneIds}
                getCanvasRect={getCanvasRect}
                shouldSuppressClick={pointer.shouldSuppressClick}
                isSpacePanning={isSpacePanning}
                onZoneDoubleClick={(zone) => {
                  if (zone.linkedViewId && linkedViewNames.has(zone.linkedViewId)) {
                    drillIntoView(zone.linkedViewId);
                    return;
                  }
                  contextMenuState.openZoneInlineEdit(zone.id);
                }}
                onZoneContextMenu={
                  isPresenting ? undefined : contextMenuState.handleZoneContextMenu
                }
                dropTargetZoneIds={isPresenting ? undefined : dropTargetZoneIds}
                onZoneLand={triggerZonePulse}
                registerDragCancel={pointer.registerDragCancel}
                linkedViewNames={linkedViewNames}
                onDrillIntoView={drillIntoView}
                tileSize={DEFAULT_TILE_SIZE}
                showNetworkBadges={showNetworkBadges}
              />

              {!isPresenting && zoneDraftPoints && (
                <polygon
                  points={zoneDraftPoints}
                  fill="var(--accent-soft)"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  strokeLinejoin="round"
                  pointerEvents="none"
                  data-zone-draft="true"
                />
              )}

              <ConnectorLayer
                connectors={renderedConnectors}
                viewNodes={renderedNodes}
                viewId={activeView.id}
                colorMap={colorMap}
                tool={effectiveTool}
                selectedConnectorIds={isPresenting ? [] : selection.connectorIds}
                connectorDraft={isPresenting ? null : effectiveConnectorDraft}
                getCanvasRect={getCanvasRect}
                isSpacePanning={isSpacePanning}
                onConnectorContextMenu={
                  isPresenting ? undefined : contextMenuState.handleConnectorContextMenu
                }
                registerDragCancel={pointer.registerDragCancel}
                routedEntries={routedConnectors}
                renderLabels={false}
                tileSize={DEFAULT_TILE_SIZE}
              />

              {!isPresenting && <SnapPulseLayer pulses={pulses} tileSize={DEFAULT_TILE_SIZE} />}

              <NodeLayer
                key={`nodes:${sceneKey}`}
                viewNodes={renderedNodes}
                items={document.items}
                customIcons={document.customIcons}
                viewId={activeView.id}
                tool={effectiveTool}
                selectedNodeIds={isPresenting ? [] : selection.nodeIds}
                hoveredNodeId={isPresenting ? null : hoveredNodeId}
                connectorDraft={isPresenting ? null : effectiveConnectorDraft}
                getCanvasRect={getCanvasRect}
                isSpacePanning={isSpacePanning}
                onConnectorNodePointerDown={pointer.handleConnectorNodePointerDown}
                onConnectorNodePointerUp={pointer.handleConnectorNodePointerUp}
                onNodeDoubleClick={(viewNode) => {
                  if (viewNode.linkedViewId && linkedViewNames.has(viewNode.linkedViewId)) {
                    drillIntoView(viewNode.linkedViewId);
                    return;
                  }
                  contextMenuState.openNodeInlineEdit(viewNode.id);
                }}
                onNodeContextMenu={
                  isPresenting ? undefined : contextMenuState.handleNodeContextMenu
                }
                onStartQuickConnect={pointer.handleStartQuickConnect}
                onNodeDragTilesChange={pointer.setDraggingNodeTiles}
                onNodeDragLand={triggerTilePulses}
                recentNodeIds={recentNodeIds}
                registerDragCancel={pointer.registerDragCancel}
                linkedViewNames={linkedViewNames}
                onDrillIntoView={drillIntoView}
                tileSize={DEFAULT_TILE_SIZE}
                projectFlatIcons={settings.projectFlatIcons}
                showNodeDescriptions={settings.showNodeDescriptions}
                overlays={document.overlays}
                colorMap={colorMap}
                showNetworkBadges={showNetworkBadges}
                showOverlays={showOverlays}
              />

              <ConnectorLabelLayer
                routedEntries={routedConnectors}
                viewNodes={renderedNodes}
                items={document.items}
                customIcons={document.customIcons}
                colorMap={colorMap}
                selectedConnectorIds={isPresenting ? [] : selection.connectorIds}
                tileSize={DEFAULT_TILE_SIZE}
                projectFlatIcons={settings.projectFlatIcons}
                showNodeDescriptions={settings.showNodeDescriptions}
                showNetworkBadges={showNetworkBadges}
                hiddenConnectorCategories={hiddenConnectorCategories}
                labelMode={connectorLabelMode}
                hoveredConnectorId={isPresenting ? null : hoveredConnectorId}
              />

              {!isPresenting && (
                <PlacementGhost
                  tool={tool}
                  hoverTile={pointer.hoverTile}
                  isHoverTileOccupied={isHoverTileOccupied}
                  dragDropTile={pointer.dragDropTile}
                  rawDragTile={pointer.rawDragTile}
                  activeIconId={activeIconId}
                  draggingIconId={draggingIconId}
                  customIcons={document.customIcons}
                  hasZoneDraft={Boolean(pointer.zoneDraft)}
                  tileSize={DEFAULT_TILE_SIZE}
                  projectFlatIcons={settings.projectFlatIcons}
                />
              )}

              <TextBoxLayer
                key={`text:${sceneKey}`}
                textBoxes={renderedTextBoxes}
                viewId={activeView.id}
                tool={effectiveTool}
                selectedTextBoxIds={isPresenting ? [] : selection.textBoxIds}
                getCanvasRect={getCanvasRect}
                isSpacePanning={isSpacePanning}
                onTextBoxDoubleClick={(tb) => contextMenuState.openTextBoxInlineEdit(tb.id)}
                onTextBoxContextMenu={
                  isPresenting ? undefined : contextMenuState.handleTextBoxContextMenu
                }
                onTextBoxLand={(tile) => triggerTilePulses([tile])}
                registerDragCancel={pointer.registerDragCancel}
                tileSize={DEFAULT_TILE_SIZE}
              />
            </g>
          </g>
        )}
      </svg>

      {!isPresenting &&
        normalizedMarquee &&
        normalizedMarquee.width > 0 &&
        normalizedMarquee.height > 0 && (
          <div
            className="pointer-events-none absolute rounded-sm"
            data-testid="canvas-marquee"
            style={{
              left: normalizedMarquee.left,
              top: normalizedMarquee.top,
              width: normalizedMarquee.width,
              height: normalizedMarquee.height,
              border: '1px solid var(--accent)',
              backgroundColor: 'var(--accent-soft)'
            }}
          />
        )}

      {!isPresenting && contextMenuState.inlineEditTarget && (
        <InlineLabelEditor
          key={`${contextMenuState.inlineEditTarget.kind}:${contextMenuState.inlineEditTarget.id}`}
          target={contextMenuState.inlineEditTarget}
          viewport={viewport}
          canvasSize={canvasSize}
          tileSize={DEFAULT_TILE_SIZE}
          onCommit={contextMenuState.handleInlineEditCommit}
          onCancel={contextMenuState.closeInlineEdit}
        />
      )}

      {!isPresenting && contextMenuState.contextMenu && (
        <CanvasContextMenu
          state={contextMenuState.contextMenu}
          selection={selection}
          hasClipboard={clipboard !== null}
          onClose={contextMenuState.closeContextMenu}
          onRenameNode={contextMenuState.openNodeInlineEdit}
          onConnectFromNode={pointer.handleConnectFromNode}
          onRenameZone={contextMenuState.openZoneInlineEdit}
          onResetConnectorPath={contextMenuState.handleResetConnectorPath}
          onEditTextBox={contextMenuState.openTextBoxInlineEdit}
          onAddNodeAtTile={contextMenuState.handleAddNodeAtTile}
          onAddTextBoxAtTile={contextMenuState.handleAddTextBoxAtTile}
          onCopySvg={contextMenuState.handleCopySvg}
          onCopyPng={contextMenuState.handleCopyPng}
          onZoomToFit={handleFitCanvas}
        />
      )}

      {showOverlays && document.overlays.length > 0 && (
        <aside
          aria-label="Overlay networks legend"
          data-testid="overlay-legend"
          className={`pointer-events-auto fixed z-20 flex max-w-[320px] flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/92 px-2.5 py-1.5 shadow-sm backdrop-blur-md ${
            isPresenting || settings.sidebarCollapsed
              ? 'bottom-16 left-3 md:bottom-3'
              : 'bottom-16 left-3 md:bottom-14 md:left-[280px] lg:left-[300px] 2xl:bottom-3'
          }`}
        >
          {document.overlays.map((overlay) => {
            const dotColor = resolveDiagramColor(overlay.color, colorMap, '#6366f1');
            return (
              <div
                key={overlay.id}
                data-overlay-legend-id={overlay.id}
                className="flex items-center gap-1.5 text-[10px] font-medium text-[var(--text-primary)]"
                title={overlay.cidr ? `${overlay.name} (${overlay.cidr})` : overlay.name}
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: dotColor }}
                />
                <span className="truncate">{overlay.name}</span>
                {overlay.cidr && (
                  <span className="font-mono text-[9.5px] text-[var(--text-muted)]">
                    {overlay.cidr}
                  </span>
                )}
              </div>
            );
          })}
        </aside>
      )}

      {contextMenuState.toastMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="canvas-status-toast"
          className="pointer-events-none absolute bottom-16 left-1/2 z-40 -translate-x-1/2 rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-lg backdrop-blur-md"
        >
          {contextMenuState.toastMessage}
        </div>
      )}
    </div>
  );
}
