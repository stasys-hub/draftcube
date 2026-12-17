import {
  type Connector,
  type Coords,
  DEFAULT_TILE_SIZE,
  type DiagramDocument,
  type DiagramView,
  formatNodeDescriptionLines,
  getCoreIcon,
  resolveEffectiveIconScale,
  type TextBox,
  type ViewNode,
  type Zone
} from '@draftcube/core';
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { copyDiagramPngToClipboard, copyDiagramSvgToClipboard } from '@/services/exportService';
import { getAllCatalogIcons } from '@/services/iconPacks';
import { useEditorStore } from '@/store/editorStore';
import type { CanvasContextMenuState } from './CanvasContextMenu';
import {
  buildConnectNodesCommand,
  type CanvasRect,
  createElementId,
  extractConnectorRoute,
  screenToTile
} from './canvasMath';
import type { InlineEditTarget } from './InlineLabelEditor';

export interface UseCanvasContextMenuOptions {
  /** Active diagram view, if resolved. */
  activeView: DiagramView | undefined;
  /** Current diagram document. */
  document: DiagramDocument;
  /** Whether node descriptions are currently displayed beneath node titles. */
  showNodeDescriptions: boolean;
  /** Returns the current bounding rect of the canvas container. */
  getCanvasRect: () => CanvasRect;
  /** Triggers tile snap pulse animations when elements are inserted from the context menu. */
  triggerTilePulses: (tiles: readonly Coords[], color?: string) => void;
  /** Marks a newly placed node so it plays its entrance animation. */
  markNodeEntered: (nodeId: string) => void;
}

export interface UseCanvasContextMenuResult {
  contextMenu: CanvasContextMenuState | null;
  inlineEditTarget: InlineEditTarget | null;
  toastMessage: string | null;
  closeContextMenu: () => void;
  closeInlineEdit: () => void;
  dismissOverlays: () => void;
  openNodeInlineEdit: (nodeId: string) => void;
  openZoneInlineEdit: (zoneId: string) => void;
  openTextBoxInlineEdit: (textBoxId: string) => void;
  handleInlineEditCommit: (rawValue: string) => void;
  handleAddNodeAtTile: (rawTile: Coords) => void;
  handleAddTextBoxAtTile: (tile: Coords) => void;
  handleCopySvg: () => void;
  handleCopyPng: () => void;
  handleNodeContextMenu: (viewNode: ViewNode, event: React.MouseEvent<SVGGElement>) => void;
  handleZoneContextMenu: (zone: Zone, event: React.MouseEvent<SVGPolygonElement>) => void;
  handleConnectorContextMenu: (connector: Connector, event: React.MouseEvent<SVGGElement>) => void;
  handleTextBoxContextMenu: (textBox: TextBox, event: React.MouseEvent<SVGGElement>) => void;
  handleCanvasContextMenu: (event: React.MouseEvent<HTMLDivElement>) => void;
  handleResetConnectorPath: (connectorId: string) => void;
}

/**
 * Manages canvas right-click context menus, inline label editing, contextual creation/reset
 * actions, and clipboard export status toasts.
 *
 * @param options - Active view/document state and canvas measurement callbacks.
 * @returns Overlay state and target-aware context/inline-edit handlers.
 */
export function useCanvasContextMenu({
  activeView,
  document,
  showNodeDescriptions,
  getCanvasRect,
  triggerTilePulses,
  markNodeEntered
}: UseCanvasContextMenuOptions): UseCanvasContextMenuResult {
  const [contextMenu, setContextMenu] = useState<CanvasContextMenuState | null>(null);
  const [inlineEditTarget, setInlineEditTarget] = useState<InlineEditTarget | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Clear any pending status toast timer on unmount.
  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(message);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage(null);
    }, 2200);
  }, []);

  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const closeInlineEdit = useCallback(() => setInlineEditTarget(null), []);
  const dismissOverlays = useCallback(() => {
    setContextMenu(null);
    setInlineEditTarget(null);
  }, []);

  const openNodeInlineEdit = useCallback(
    (nodeId: string) => {
      if (!activeView) return;
      const viewNode = activeView.items.find((vi) => vi.id === nodeId);
      if (!viewNode) return;
      const item = document.items.find((entry) => entry.id === nodeId);
      const customIcon = item
        ? document.customIcons.find((icon) => icon.id === item.icon)
        : undefined;
      const effectiveScale = resolveEffectiveIconScale(customIcon?.scale, viewNode.iconScale);
      const descLines = showNodeDescriptions ? formatNodeDescriptionLines(item?.description) : [];
      const descHeight = descLines.length > 0 ? descLines.length * 11.5 + 6 : 0;
      setInlineEditTarget({
        kind: 'node',
        id: nodeId,
        initialValue: item?.name ?? nodeId,
        tile: { x: viewNode.tile.x, y: viewNode.tile.y },
        ...(viewNode.labelHeight !== undefined ? { labelHeight: viewNode.labelHeight } : {}),
        ...(effectiveScale !== 1 ? { iconScale: effectiveScale } : {}),
        descHeight
      });
    },
    [activeView, document.customIcons, document.items, showNodeDescriptions]
  );

  const openZoneInlineEdit = useCallback(
    (zoneId: string) => {
      if (!activeView) return;
      const zone = activeView.zones.find((z) => z.id === zoneId);
      if (!zone) return;
      setInlineEditTarget({
        kind: 'zone',
        id: zone.id,
        initialValue: zone.label ?? '',
        from: { x: zone.from.x, y: zone.from.y },
        to: { x: zone.to.x, y: zone.to.y }
      });
    },
    [activeView]
  );

  const openTextBoxInlineEdit = useCallback(
    (textBoxId: string) => {
      if (!activeView) return;
      const tb = activeView.textBoxes.find((entry) => entry.id === textBoxId);
      if (!tb) return;
      setInlineEditTarget({
        kind: 'textBox',
        id: tb.id,
        initialValue: tb.content,
        tile: { x: tb.tile.x, y: tb.tile.y },
        fontSize: tb.fontSize
      });
    },
    [activeView]
  );

  const handleInlineEditCommit = useCallback(
    (rawValue: string) => {
      const target = inlineEditTarget;
      setInlineEditTarget(null);
      if (!target) return;

      const store = useEditorStore.getState();
      const view =
        store.document.views.find((v) => v.id === store.activeViewId) ?? store.document.views[0];
      if (!view) return;

      const trimmed = rawValue.trim();

      if (target.kind === 'node') {
        if (!trimmed || trimmed === target.initialValue) return;
        const viewNode = view.items.find((vi) => vi.id === target.id);
        if (!viewNode) return;
        const item = store.document.items.find((entry) => entry.id === target.id);
        store.executeCommand({
          type: 'upsertNode',
          viewId: view.id,
          id: target.id,
          name: trimmed,
          icon: item?.icon ?? 'core:server',
          ...(item?.description !== undefined ? { description: item.description } : {}),
          ...(item?.tags !== undefined ? { tags: [...item.tags] } : {}),
          tile: viewNode.tile,
          ...(viewNode.labelHeight !== undefined ? { labelHeight: viewNode.labelHeight } : {}),
          ...(viewNode.iconScale !== undefined ? { iconScale: viewNode.iconScale } : {})
        });
        return;
      }

      if (target.kind === 'zone') {
        if (trimmed === target.initialValue) return;
        const zone = view.zones.find((z) => z.id === target.id);
        if (!zone) return;
        store.executeCommand({
          type: 'upsertZone',
          viewId: view.id,
          id: zone.id,
          from: zone.from,
          to: zone.to,
          ...(zone.color !== undefined ? { color: zone.color } : {}),
          label: trimmed
        });
        return;
      }

      if (!trimmed || trimmed === target.initialValue) return;
      const tb = view.textBoxes.find((entry) => entry.id === target.id);
      if (!tb) return;
      store.executeCommand({
        type: 'upsertTextBox',
        viewId: view.id,
        id: tb.id,
        tile: tb.tile,
        content: trimmed,
        fontSize: tb.fontSize,
        orientation: tb.orientation
      });
    },
    [inlineEditTarget]
  );

  const handleAddNodeAtTile = useCallback(
    (rawTile: Coords) => {
      if (!activeView) return;
      const store = useEditorStore.getState();
      const tile = store.findFreeTileNear(rawTile);
      const catalogIcons = getAllCatalogIcons(store.document.customIcons);
      const matched = catalogIcons.find((icon) => icon.id === store.activeIconId);
      const coreIcon = getCoreIcon(store.activeIconId);
      const customIcon = store.document.customIcons.find((icon) => icon.id === store.activeIconId);
      const name = matched?.name ?? coreIcon?.name ?? customIcon?.name ?? 'Node';
      const id = createElementId('node');

      store.executeCommand({
        type: 'upsertNode',
        viewId: activeView.id,
        id,
        name,
        icon: store.activeIconId,
        tile
      });
      store.setSelection({
        nodeIds: [id],
        zoneIds: [],
        connectorIds: [],
        textBoxIds: []
      });
      triggerTilePulses([tile], matched?.accentColor ?? coreIcon?.accentColor);
      markNodeEntered(id);
    },
    [activeView, markNodeEntered, triggerTilePulses]
  );

  const handleAddTextBoxAtTile = useCallback(
    (tile: Coords) => {
      if (!activeView) return;
      const store = useEditorStore.getState();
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
      setInlineEditTarget({
        kind: 'textBox',
        id,
        initialValue: 'Text',
        tile,
        fontSize: 16
      });
      triggerTilePulses([tile]);
    },
    [activeView, triggerTilePulses]
  );

  const handleCopySvg = useCallback(() => {
    void copyDiagramSvgToClipboard(useEditorStore.getState().document)
      .then(() => {
        showToast('SVG copied to clipboard.');
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : 'Failed to copy SVG.';
        useEditorStore.getState().setServerState({ lastError: message });
      });
  }, [showToast]);

  const handleCopyPng = useCallback(() => {
    void copyDiagramPngToClipboard(useEditorStore.getState().document)
      .then(() => {
        showToast('PNG copied to clipboard.');
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : 'Failed to copy PNG.';
        useEditorStore.getState().setServerState({ lastError: message });
      });
  }, [showToast]);

  const handleNodeContextMenu = useCallback(
    (viewNode: ViewNode, event: React.MouseEvent<SVGGElement>) => {
      const store = useEditorStore.getState();
      if (!store.selection.nodeIds.includes(viewNode.id)) {
        store.setSelection({
          nodeIds: [viewNode.id],
          zoneIds: [],
          connectorIds: [],
          textBoxIds: []
        });
      }
      setContextMenu({
        clientX: event.clientX,
        clientY: event.clientY,
        target: { kind: 'node', nodeId: viewNode.id }
      });
    },
    []
  );

  const handleZoneContextMenu = useCallback(
    (zone: Zone, event: React.MouseEvent<SVGPolygonElement>) => {
      const store = useEditorStore.getState();
      if (!store.selection.zoneIds.includes(zone.id)) {
        store.setSelection({
          nodeIds: [],
          zoneIds: [zone.id],
          connectorIds: [],
          textBoxIds: []
        });
      }
      setContextMenu({
        clientX: event.clientX,
        clientY: event.clientY,
        target: { kind: 'zone', zoneId: zone.id }
      });
    },
    []
  );

  const handleConnectorContextMenu = useCallback(
    (connector: Connector, event: React.MouseEvent<SVGGElement>) => {
      const store = useEditorStore.getState();
      if (!store.selection.connectorIds.includes(connector.id)) {
        store.setSelection({
          nodeIds: [],
          zoneIds: [],
          connectorIds: [connector.id],
          textBoxIds: []
        });
      }
      setContextMenu({
        clientX: event.clientX,
        clientY: event.clientY,
        target: {
          kind: 'connector',
          connectorId: connector.id,
          hasCustomWaypoints: connector.anchors.length > 2
        }
      });
    },
    []
  );

  const handleResetConnectorPath = useCallback((connectorId: string) => {
    const store = useEditorStore.getState();
    const view =
      store.document.views.find((v) => v.id === store.activeViewId) ?? store.document.views[0];
    if (!view) return;
    const connector = view.connectors.find((c) => c.id === connectorId);
    if (!connector) return;
    const route = extractConnectorRoute(connector);
    if (!route) return;
    store.executeCommand(
      buildConnectNodesCommand(view.id, connector, route.sourceItemId, route.targetItemId, [])
    );
  }, []);

  const handleTextBoxContextMenu = useCallback(
    (textBox: TextBox, event: React.MouseEvent<SVGGElement>) => {
      const store = useEditorStore.getState();
      if (!store.selection.textBoxIds.includes(textBox.id)) {
        store.setSelection({
          nodeIds: [],
          zoneIds: [],
          connectorIds: [],
          textBoxIds: [textBox.id]
        });
      }
      setContextMenu({
        clientX: event.clientX,
        clientY: event.clientY,
        target: { kind: 'textBox', textBoxId: textBox.id }
      });
    },
    []
  );

  const handleCanvasContextMenu = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const store = useEditorStore.getState();
      const tile = screenToTile(
        { x: event.clientX, y: event.clientY },
        getCanvasRect(),
        store.viewport,
        DEFAULT_TILE_SIZE
      );
      setContextMenu({
        clientX: event.clientX,
        clientY: event.clientY,
        target: { kind: 'canvas', tile }
      });
    },
    [getCanvasRect]
  );

  return {
    contextMenu,
    inlineEditTarget,
    toastMessage,
    closeContextMenu,
    closeInlineEdit,
    dismissOverlays,
    openNodeInlineEdit,
    openZoneInlineEdit,
    openTextBoxInlineEdit,
    handleInlineEditCommit,
    handleAddNodeAtTile,
    handleAddTextBoxAtTile,
    handleCopySvg,
    handleCopyPng,
    handleNodeContextMenu,
    handleZoneContextMenu,
    handleConnectorContextMenu,
    handleTextBoxContextMenu,
    handleCanvasContextMenu,
    handleResetConnectorPath
  };
}
