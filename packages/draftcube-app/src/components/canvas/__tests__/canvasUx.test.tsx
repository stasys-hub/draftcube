import { createEmptyDiagram, type DiagramDocument } from '@draftcube/core';
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IconsPanel } from '@/components/sidebar/panels/IconsPanel';
import { useEditorStore } from '@/store/editorStore';
import { IsometricCanvas } from '../IsometricCanvas';

const buildTestDocument = (): DiagramDocument => {
  const base = createEmptyDiagram('Canvas UX Test', 'canvas-ux');
  return {
    ...base,
    items: [
      {
        id: 'node-a',
        name: 'API Gateway',
        icon: 'core:gateway',
        description: 'Edge ingress',
        tags: ['edge']
      },
      {
        id: 'node-b',
        name: 'App Server',
        icon: 'core:server'
      }
    ],
    views: [
      {
        id: 'main',
        name: 'Main',
        items: [
          { id: 'node-a', tile: { x: 0, y: 0 }, labelHeight: 16 },
          { id: 'node-b', tile: { x: 2, y: 0 } }
        ],
        zones: [
          {
            id: 'zone-1',
            from: { x: -1, y: -1 },
            to: { x: 3, y: 2 },
            color: 'blue',
            label: 'Core VPC'
          }
        ],
        connectors: [],
        textBoxes: [
          {
            id: 'tb-1',
            tile: { x: 0, y: 2 },
            content: 'Cluster Note',
            fontSize: 16,
            orientation: 'X'
          }
        ]
      }
    ]
  };
};

const createMockDataTransfer = (seed: Record<string, string> = {}) => {
  const store = new Map<string, string>(Object.entries(seed));
  return {
    effectAllowed: 'uninitialized',
    dropEffect: 'none',
    get types() {
      return Array.from(store.keys());
    },
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
    getData: (type: string) => store.get(type) ?? ''
  };
};

// jsdom omits DragEvent mouse coordinates from plain Event, so attach clientX/clientY explicitly.
const fireDragEvent = (
  element: Element,
  type: 'dragOver' | 'drop',
  options: {
    clientX: number;
    clientY: number;
    dataTransfer: ReturnType<typeof createMockDataTransfer>;
  }
) => {
  const event = createEvent[type](element, { dataTransfer: options.dataTransfer });
  Object.defineProperty(event, 'clientX', { value: options.clientX });
  Object.defineProperty(event, 'clientY', { value: options.clientY });
  fireEvent(element, event);
};

describe('Wave 3A Canvas Interactive UX', () => {
  const initialSnapshot = useEditorStore.getState();

  beforeEach(() => {
    useEditorStore.setState({
      ...initialSnapshot,
      diagramId: 'canvas-ux',
      revision: 1,
      document: buildTestDocument(),
      activeViewId: 'main',
      past: [],
      future: [],
      dirty: false,
      tool: 'select',
      activeIconId: 'core:server',
      selection: { nodeIds: [], zoneIds: [], connectorIds: [], textBoxIds: [] },
      hoveredNodeId: null,
      viewport: { panX: 0, panY: 0, zoom: 1 },
      clipboard: null,
      leftPanelTab: 'icons',
      activeModal: null,
      validationOpen: false,
      commandPaletteOpen: false,
      lastError: null
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe('Drag-and-drop icons from IconsPanel onto IsometricCanvas', () => {
    it('drags an icon from IconsPanel, previews ghost tile on dragOver, and places a node on drop', () => {
      render(
        <div className="flex h-[800px] w-[1400px]">
          <IconsPanel />
          <IsometricCanvas />
        </div>
      );

      const dbTile = screen.getByTitle('Database');
      expect(dbTile).toHaveAttribute('draggable', 'true');

      const dataTransfer = createMockDataTransfer();
      fireEvent.dragStart(dbTile, { dataTransfer });

      expect(dataTransfer.getData('application/x-draftcube-icon')).toBe('core:database');
      expect(dataTransfer.getData('text/plain')).toBe('core:database');
      expect(dataTransfer.effectAllowed).toBe('copy');

      const canvas = screen.getByTestId('isometric-canvas');
      // (600, 500) maps to tile (2, 2) in default 1200x800 canvas with pan=(0,0), zoom=1.
      fireDragEvent(canvas, 'dragOver', { clientX: 600, clientY: 500, dataTransfer });
      expect(dataTransfer.dropEffect).toBe('copy');
      expect(canvas.querySelector('[data-drag-ghost-tile="true"]')).toBeInTheDocument();

      fireDragEvent(canvas, 'drop', { clientX: 600, clientY: 500, dataTransfer });

      expect(canvas.querySelector('[data-drag-ghost-tile="true"]')).not.toBeInTheDocument();

      const state = useEditorStore.getState();
      const view = state.document.views[0];
      expect(view?.items).toHaveLength(3);

      const droppedViewNode = view?.items.find((vi) => vi.tile.x === 2 && vi.tile.y === 2);
      expect(droppedViewNode).toBeDefined();

      const droppedItem = state.document.items.find((item) => item.id === droppedViewNode?.id);
      expect(droppedItem?.name).toBe('Database');
      expect(droppedItem?.icon).toBe('core:database');
      expect(state.selection.nodeIds).toEqual([droppedViewNode?.id]);
      expect(state.activeIconId).toBe('core:database');
    });

    it('snaps dropped icon to nearest free tile when target tile is occupied', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const dataTransfer = createMockDataTransfer({
        'application/x-draftcube-icon': 'core:cache',
        'text/plain': 'core:cache'
      });

      // (600, 400) maps to tile (0, 0), which is already occupied by node-a.
      fireDragEvent(canvas, 'drop', { clientX: 600, clientY: 400, dataTransfer });

      const view = useEditorStore.getState().document.views[0];
      expect(view?.items).toHaveLength(3);
      const added = view?.items.find((vi) => vi.id !== 'node-a' && vi.id !== 'node-b');
      expect(added).toBeDefined();
      expect(added?.tile).not.toEqual({ x: 0, y: 0 });
    });
  });

  describe('Right-click context menu', () => {
    it('opens empty canvas context menu and executes Add Node Here', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');

      fireEvent.contextMenu(canvas, { clientX: 600, clientY: 500 });
      const menu = screen.getByRole('menu');
      expect(menu).toBeInTheDocument();

      const pasteItem = screen.getByRole('menuitem', { name: /Paste/i });
      expect(pasteItem).toBeDisabled();

      fireEvent.click(screen.getByRole('menuitem', { name: 'Add Node Here' }));
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();

      const view = useEditorStore.getState().document.views[0];
      expect(view?.items).toHaveLength(3);
      expect(view?.items.some((vi) => vi.tile.x === 2 && vi.tile.y === 2)).toBe(true);
    });

    it('opens node context menu, duplicates node, and deletes node', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const nodeEl = canvas.querySelector('[data-node-id="node-a"]');
      expect(nodeEl).not.toBeNull();

      fireEvent.contextMenu(nodeEl as Element, { clientX: 610, clientY: 410 });
      expect(screen.getByRole('menuitem', { name: /Rename/i })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Connect from here' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('menuitem', { name: /Duplicate/i }));
      expect(useEditorStore.getState().document.views[0]?.items).toHaveLength(3);

      // Right-click node-b and delete it.
      const nodeB = canvas.querySelector('[data-node-id="node-b"]');
      fireEvent.contextMenu(nodeB as Element, { clientX: 700, clientY: 450 });
      fireEvent.click(screen.getByRole('menuitem', { name: /Delete/i }));
      expect(
        useEditorStore.getState().document.views[0]?.items.some((vi) => vi.id === 'node-b')
      ).toBe(false);
    });

    it('preserves multi-selection on right-click and executes Wrap in Zone', () => {
      useEditorStore.getState().setSelection({
        nodeIds: ['node-a', 'node-b'],
        zoneIds: [],
        connectorIds: [],
        textBoxIds: []
      });

      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const nodeEl = canvas.querySelector('[data-node-id="node-a"]');
      expect(nodeEl).not.toBeNull();

      fireEvent.contextMenu(nodeEl as Element, { clientX: 605, clientY: 405 });
      expect(useEditorStore.getState().selection.nodeIds).toEqual(['node-a', 'node-b']);
      expect(screen.getByRole('menuitem', { name: 'Wrap in Zone' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Align Iso X' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('menuitem', { name: 'Wrap in Zone' }));
      const zones = useEditorStore.getState().document.views[0]?.zones ?? [];
      expect(zones).toHaveLength(2);
    });

    it('dismisses context menu on Escape', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      fireEvent.contextMenu(canvas, { clientX: 600, clientY: 500 });
      expect(screen.getByRole('menu')).toBeInTheDocument();

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('supports Connect from here, Rename, Add Text Box Here, and Copy SVG toast from context menu', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true
      });

      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const nodeA = canvas.querySelector('[data-node-id="node-a"]') as Element;
      const nodeB = canvas.querySelector('[data-node-id="node-b"]') as Element;

      // Connect from here (click-target mode) -> click nodeB
      fireEvent.contextMenu(nodeA, { clientX: 600, clientY: 400 });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Connect from here' }));
      expect(canvas.querySelector('[data-connector-draft="true"]')).toBeInTheDocument();
      fireEvent.pointerDown(nodeB, { button: 0, clientX: 700, clientY: 450 });
      expect(useEditorStore.getState().document.views[0]?.connectors).toHaveLength(1);

      // Connector context menu
      const connEl = canvas.querySelector('[data-connector-id]') as Element;
      fireEvent.contextMenu(connEl, { clientX: 650, clientY: 425 });
      expect(screen.getByRole('menuitem', { name: 'Bring to Front' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Send to Back' })).toBeInTheDocument();
      fireEvent.keyDown(window, { key: 'Escape' });

      // Add Text Box Here -> places textbox and opens InlineLabelEditor immediately
      fireEvent.contextMenu(canvas, { clientX: 600, clientY: 500 });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Add Text Box Here' }));
      const tbInput = screen.getByTestId('inline-label-editor') as HTMLInputElement;
      fireEvent.change(tbInput, { target: { value: 'New Callout' } });
      fireEvent.keyDown(tbInput, { key: 'Enter' });
      expect(useEditorStore.getState().document.views[0]?.textBoxes).toHaveLength(2);
      expect(
        useEditorStore
          .getState()
          .document.views[0]?.textBoxes.some((tb) => tb.content === 'New Callout')
      ).toBe(true);

      // Copy SVG to Clipboard -> shows status toast
      fireEvent.contextMenu(canvas, { clientX: 600, clientY: 500 });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Copy SVG to Clipboard' }));
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(await screen.findByTestId('canvas-status-toast')).toHaveTextContent(
        'SVG copied to clipboard.'
      );
    });
  });

  describe('Double-click inline label editing', () => {
    it('edits node label on double-click + Enter while preserving metadata, and cancels on Escape', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const nodeEl = canvas.querySelector('[data-node-id="node-a"]');
      expect(nodeEl).not.toBeNull();

      // Open editor and cancel with Escape -> no mutation.
      fireEvent.doubleClick(nodeEl as Element);
      const cancelInput = screen.getByTestId('inline-label-editor') as HTMLInputElement;
      expect(cancelInput.value).toBe('API Gateway');
      fireEvent.change(cancelInput, { target: { value: 'Should Revert' } });
      fireEvent.keyDown(cancelInput, { key: 'Escape' });

      expect(screen.queryByTestId('inline-label-editor')).not.toBeInTheDocument();
      expect(
        useEditorStore.getState().document.items.find((item) => item.id === 'node-a')?.name
      ).toBe('API Gateway');

      // Re-open, type including Delete/c keys (should not trigger canvas shortcuts), and commit via Enter.
      fireEvent.doubleClick(nodeEl as Element);
      const commitInput = screen.getByTestId('inline-label-editor') as HTMLInputElement;
      fireEvent.keyDown(commitInput, { key: 'Delete' });
      fireEvent.keyDown(commitInput, { key: 'c' });
      expect(useEditorStore.getState().tool).toBe('select');

      fireEvent.change(commitInput, { target: { value: 'Edge Proxy' } });
      fireEvent.keyDown(commitInput, { key: 'Enter' });

      expect(screen.queryByTestId('inline-label-editor')).not.toBeInTheDocument();
      const updatedItem = useEditorStore
        .getState()
        .document.items.find((item) => item.id === 'node-a');
      const updatedViewNode = useEditorStore
        .getState()
        .document.views[0]?.items.find((vi) => vi.id === 'node-a');
      expect(updatedItem?.name).toBe('Edge Proxy');
      expect(updatedItem?.icon).toBe('core:gateway');
      expect(updatedItem?.description).toBe('Edge ingress');
      expect(updatedItem?.tags).toEqual(['edge']);
      expect(updatedViewNode?.labelHeight).toBe(16);
    });

    it('edits zone and textBox labels inline via double-click', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');

      const zonePoly = canvas.querySelector('polygon[data-zone-id="zone-1"]');
      expect(zonePoly).not.toBeNull();
      fireEvent.doubleClick(zonePoly as Element);
      const zoneInput = screen.getByTestId('inline-label-editor');
      fireEvent.change(zoneInput, { target: { value: 'DMZ Subnet' } });
      fireEvent.keyDown(zoneInput, { key: 'Enter' });
      expect(
        useEditorStore.getState().document.views[0]?.zones.find((z) => z.id === 'zone-1')?.label
      ).toBe('DMZ Subnet');

      const tbEl = canvas.querySelector('[data-textbox-id="tb-1"]');
      expect(tbEl).not.toBeNull();
      fireEvent.doubleClick(tbEl as Element);
      const tbInput = screen.getByTestId('inline-label-editor');
      fireEvent.change(tbInput, { target: { value: 'Updated Note' } });
      fireEvent.keyDown(tbInput, { key: 'Enter' });
      expect(
        useEditorStore.getState().document.views[0]?.textBoxes.find((tb) => tb.id === 'tb-1')
          ?.content
      ).toBe('Updated Note');
    });
  });

  describe('Quick-connect handles on node hover/selection', () => {
    it('shows quick-connect handle on node hover and creates a connector on drag-release over target node', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const sourceNode = canvas.querySelector('[data-node-id="node-a"]');
      const targetNode = canvas.querySelector('[data-node-id="node-b"]');
      expect(sourceNode).not.toBeNull();
      expect(targetNode).not.toBeNull();

      fireEvent.pointerEnter(sourceNode as Element);
      const handle = screen.getByTestId('quick-connect-handle-node-a');
      expect(handle).toHaveAttribute('aria-label', 'Connect from API Gateway');

      fireEvent.pointerDown(handle, { button: 0, clientX: 630, clientY: 390 });
      fireEvent.pointerMove(canvas, { clientX: 700, clientY: 450 });
      expect(canvas.querySelector('[data-connector-draft="true"]')).toBeInTheDocument();

      fireEvent.pointerUp(targetNode as Element, { button: 0, clientX: 700, clientY: 450 });

      const state = useEditorStore.getState();
      expect(state.tool).toBe('select');
      expect(canvas.querySelector('[data-connector-draft="true"]')).not.toBeInTheDocument();
      const connectors = state.document.views[0]?.connectors ?? [];
      expect(connectors).toHaveLength(1);
      expect(connectors[0]?.anchors[0]?.ref.item).toBe('node-a');
      expect(connectors[0]?.anchors[1]?.ref.item).toBe('node-b');
    });

    it('cancels quick-connect cleanly when released on empty canvas space', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const sourceNode = canvas.querySelector('[data-node-id="node-a"]');
      expect(sourceNode).not.toBeNull();

      fireEvent.pointerEnter(sourceNode as Element);
      const handle = screen.getByTestId('quick-connect-handle-node-a');

      fireEvent.pointerDown(handle, { button: 0, clientX: 630, clientY: 390 });
      fireEvent.pointerMove(canvas, { clientX: 900, clientY: 700 });
      fireEvent.pointerLeave(sourceNode as Element);
      fireEvent.pointerUp(canvas, { button: 0, clientX: 900, clientY: 700 });

      expect(useEditorStore.getState().document.views[0]?.connectors).toHaveLength(0);
      expect(canvas.querySelector('[data-connector-draft="true"]')).not.toBeInTheDocument();
    });
  });

  describe('Elevated node label height and dotted stem', () => {
    it('renders a dotted vertical stem when labelHeight > 0 and omits it when labelHeight is 0 or unset', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');

      // node-a has labelHeight: 16 -> stem line rendered with dotted stroke-dasharray
      const nodeA = canvas.querySelector('[data-node-id="node-a"]');
      const stemA = nodeA?.querySelector('[data-label-stem="true"]');
      expect(stemA).toBeInTheDocument();
      expect(stemA).toHaveAttribute('stroke-dasharray', '0 5.5');

      // node-b has no labelHeight -> no stem rendered
      const nodeB = canvas.querySelector('[data-node-id="node-b"]');
      expect(nodeB?.querySelector('[data-label-stem="true"]')).not.toBeInTheDocument();

      // Reset node-a labelHeight to 0 -> stem disappears
      act(() => {
        useEditorStore.getState().executeCommand({
          type: 'upsertNode',
          viewId: 'main',
          id: 'node-a',
          name: 'API Gateway',
          icon: 'core:gateway',
          tile: { x: 0, y: 0 },
          labelHeight: 0
        });
      });
      expect(
        canvas.querySelector('[data-node-id="node-a"] [data-label-stem="true"]')
      ).not.toBeInTheDocument();
    });
  });

  describe('Draggable connector paths and waypoints', () => {
    const seedConnector = (waypoints: Array<{ x: number; y: number }> = []) => {
      act(() => {
        const store = useEditorStore.getState();
        store.executeCommand({
          type: 'connectNodes',
          viewId: 'main',
          id: 'conn-ab',
          sourceItemId: 'node-a',
          targetItemId: 'node-b',
          waypoints,
          style: 'DASHED',
          direction: 'BIDIRECTIONAL',
          color: 'emerald',
          description: 'gRPC'
        });
        useEditorStore.setState({ past: [], future: [] });
      });
    };

    it('renders midpoint handles on selection and inserts a waypoint in 1 undoable step when dragged', () => {
      seedConnector();
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');

      expect(canvas.querySelector('[data-connector-midpoint]')).not.toBeInTheDocument();

      const connEl = canvas.querySelector('[data-connector-id="conn-ab"]') as Element;
      expect(connEl).not.toBeNull();

      // Click without dragging (> 4px) selects the connector without creating a waypoint.
      fireEvent.pointerDown(connEl, { button: 0, clientX: 650, clientY: 425 });
      fireEvent.pointerUp(window, { clientX: 650, clientY: 425 });

      expect(useEditorStore.getState().selection.connectorIds).toEqual(['conn-ab']);
      expect(useEditorStore.getState().past).toHaveLength(0);

      const midpointHandle = canvas.querySelector('[data-connector-midpoint="conn-ab:0"]');
      expect(midpointHandle).toBeInTheDocument();

      // Drag midpoint handle across multiple tiles -> commits as 1 undoable step.
      fireEvent.pointerDown(midpointHandle as Element, { button: 0, clientX: 650, clientY: 425 });
      fireEvent.pointerMove(window, { clientX: 650, clientY: 475 });
      fireEvent.pointerMove(window, { clientX: 600, clientY: 450 });
      fireEvent.pointerUp(window, { clientX: 600, clientY: 450 });

      const afterDrag = useEditorStore.getState();
      expect(afterDrag.past).toHaveLength(1);
      const updatedConn = afterDrag.document.views[0]?.connectors.find((c) => c.id === 'conn-ab');
      expect(updatedConn?.anchors).toHaveLength(3);
      expect(updatedConn?.anchors[1]?.ref.tile).toEqual({ x: 1, y: 1 });
      expect(canvas.querySelector('[data-connector-waypoint="conn-ab:0"]')).toBeInTheDocument();
      expect(canvas.querySelectorAll('[data-connector-midpoint]')).toHaveLength(2);

      // Single undo restores the unbent auto-routed connector.
      act(() => {
        useEditorStore.getState().undo();
      });
      const revertedConn = useEditorStore
        .getState()
        .document.views[0]?.connectors.find((c) => c.id === 'conn-ab');
      expect(revertedConn?.anchors).toHaveLength(2);
    });

    it('drags directly on a connector line to bend it in 1 undoable step', () => {
      seedConnector();
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const connEl = canvas.querySelector('[data-connector-id="conn-ab"]') as Element;

      fireEvent.pointerDown(connEl, { button: 0, clientX: 650, clientY: 425 });
      fireEvent.pointerMove(window, { clientX: 600, clientY: 450 });
      fireEvent.pointerUp(window, { clientX: 600, clientY: 450 });

      const state = useEditorStore.getState();
      expect(state.past).toHaveLength(1);
      const conn = state.document.views[0]?.connectors.find((c) => c.id === 'conn-ab');
      expect(conn?.anchors).toHaveLength(3);
      expect(conn?.anchors[1]?.ref.tile).toEqual({ x: 1, y: 1 });
    });

    it('drags an existing waypoint to a new tile and removes it on double-click', () => {
      seedConnector([{ x: 1, y: 1 }]);
      act(() => {
        useEditorStore.getState().setSelection({
          nodeIds: [],
          zoneIds: [],
          connectorIds: ['conn-ab'],
          textBoxIds: []
        });
      });

      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const wpHandle = canvas.querySelector('[data-connector-waypoint="conn-ab:0"]') as Element;
      expect(wpHandle).toBeInTheDocument();

      // Drag waypoint from (1, 1) [600, 450] to (2, 2) [600, 500].
      fireEvent.pointerDown(wpHandle, { button: 0, clientX: 600, clientY: 450 });
      fireEvent.pointerMove(window, { clientX: 600, clientY: 500 });
      fireEvent.pointerUp(window, { clientX: 600, clientY: 500 });

      const movedState = useEditorStore.getState();
      expect(movedState.past).toHaveLength(1);
      const movedConn = movedState.document.views[0]?.connectors.find((c) => c.id === 'conn-ab');
      expect(movedConn?.anchors[1]?.ref.tile).toEqual({ x: 2, y: 2 });

      // Double-click removes the waypoint cleanly.
      const movedHandle = canvas.querySelector('[data-connector-waypoint="conn-ab:0"]') as Element;
      fireEvent.doubleClick(movedHandle);

      const removedConn = useEditorStore
        .getState()
        .document.views[0]?.connectors.find((c) => c.id === 'conn-ab');
      expect(removedConn?.anchors).toHaveLength(2);
      expect(canvas.querySelector('[data-connector-waypoint]')).not.toBeInTheDocument();
    });

    it('shows Reset Path in connector context menu only when bent and clears waypoints while preserving styling', () => {
      seedConnector([
        { x: 1, y: 1 },
        { x: 2, y: 1 }
      ]);
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const connEl = canvas.querySelector('[data-connector-id="conn-ab"]') as Element;

      fireEvent.contextMenu(connEl, { clientX: 620, clientY: 440 });
      const resetItem = screen.getByRole('menuitem', { name: 'Reset Path' });
      expect(resetItem).toBeInTheDocument();

      fireEvent.click(resetItem);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();

      const resetConn = useEditorStore
        .getState()
        .document.views[0]?.connectors.find((c) => c.id === 'conn-ab');
      expect(resetConn?.anchors).toHaveLength(2);
      expect(resetConn?.style).toBe('DASHED');
      expect(resetConn?.direction).toBe('BIDIRECTIONAL');
      expect(resetConn?.color).toBe('emerald');
      expect(resetConn?.description).toBe('gRPC');

      // Right-clicking an unbent connector omits Reset Path.
      fireEvent.contextMenu(connEl, { clientX: 650, clientY: 425 });
      expect(screen.queryByRole('menuitem', { name: 'Reset Path' })).not.toBeInTheDocument();
    });
  });

  describe('Canvas micro-interactions (placement ghosts, snap pulses, target highlights, motion modes)', () => {
    it('renders a lifted icon ghost preview on node hover, warns on occupied tiles, and highlights containing zone as drop target', () => {
      act(() => {
        const store = useEditorStore.getState();
        store.setTool('node');
        store.setActiveIconId('core:database');
      });

      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');

      // (600, 450) maps to tile (1, 1), which is free and inside zone-1 (-1,-1 to 3,2).
      fireEvent.pointerMove(canvas, { clientX: 600, clientY: 450 });

      const ghost = canvas.querySelector('[data-placement-ghost="node"]');
      expect(ghost).toBeInTheDocument();
      expect(ghost?.querySelector('[data-hover-tile="true"]')).toBeInTheDocument();
      expect(ghost?.querySelector('[data-occupied="true"]')).not.toBeInTheDocument();
      expect(ghost?.querySelector('image')).toBeInTheDocument();
      expect(ghost?.textContent).toContain('Database');

      // Zone containing the hovered tile is highlighted as an active drop target.
      const zoneGroup = canvas.querySelector('g[data-zone-id="zone-1"]');
      expect(zoneGroup).toHaveAttribute('data-drop-target', 'true');

      // (600, 400) maps to tile (0, 0), occupied by node-a -> collision indicator shown, zone not drop-targeted.
      fireEvent.pointerMove(canvas, { clientX: 600, clientY: 400 });
      expect(
        canvas.querySelector('[data-hover-tile="true"][data-occupied="true"]')
      ).toBeInTheDocument();
      expect(zoneGroup).not.toHaveAttribute('data-drop-target', 'true');
    });

    it('previews the exact dragged sidebar icon on dragOver and highlights snapped avoidance on occupied tiles', () => {
      render(
        <div className="flex h-[800px] w-[1400px]">
          <IconsPanel />
          <IsometricCanvas />
        </div>
      );

      const dbTile = screen.getByTitle('Database');
      const dataTransfer = createMockDataTransfer();
      fireEvent.dragStart(dbTile, { dataTransfer });
      expect(useEditorStore.getState().draggingIconId).toBe('core:database');

      const canvas = screen.getByTestId('isometric-canvas');
      // Dragging over occupied tile (0, 0) at (600, 400) snaps to nearest free tile & shows avoided-tile indicator.
      fireDragEvent(canvas, 'dragOver', { clientX: 600, clientY: 400, dataTransfer });

      const dragGhost = canvas.querySelector('[data-placement-ghost="drag"]');
      expect(dragGhost).toBeInTheDocument();
      expect(dragGhost?.textContent).toContain('Database');
      expect(dragGhost?.querySelector('[data-snap-avoided-tile="true"]')).toBeInTheDocument();

      fireEvent.dragEnd(dbTile);
      expect(useEditorStore.getState().draggingIconId).toBeNull();
    });

    it('emits a snap pulse and enter animation on node placement and cleans both up after the motion window', () => {
      vi.useFakeTimers();
      try {
        act(() => {
          const store = useEditorStore.getState();
          store.setTool('node');
          store.setActiveIconId('core:cache');
        });

        render(<IsometricCanvas />);
        const canvas = screen.getByTestId('isometric-canvas');

        // Place node at free tile (2, 2) -> (600, 500).
        fireEvent.pointerDown(canvas, { button: 0, clientX: 600, clientY: 500 });

        const pulse = canvas.querySelector('[data-snap-pulse="true"]');
        expect(pulse).toBeInTheDocument();
        expect(pulse).toHaveAttribute('data-snap-tile', '2,2');
        expect(canvas.querySelector('.draftcube-node-enter')).toBeInTheDocument();

        act(() => {
          vi.advanceTimersByTime(450);
        });

        expect(canvas.querySelector('[data-snap-pulse="true"]')).not.toBeInTheDocument();
        expect(canvas.querySelector('.draftcube-node-enter')).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it('highlights connect target candidates, locks on hovered target, and snaps the draft connector stroke', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');

      // Start connector draft from node-a via context menu -> Connect from here.
      const nodeA = canvas.querySelector('[data-node-id="node-a"]') as Element;
      const nodeB = canvas.querySelector('[data-node-id="node-b"]') as Element;
      fireEvent.contextMenu(nodeA, { clientX: 600, clientY: 400 });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Connect from here' }));

      // node-b displays an inviting candidate ring before hover.
      expect(nodeB.querySelector('[data-connect-candidate="true"]')).toBeInTheDocument();
      expect(canvas.querySelector('[data-connector-draft="true"]')).not.toHaveAttribute(
        'data-connector-snapped',
        'true'
      );

      // Hovering node-b locks on the target ring and snaps the draft connector.
      fireEvent.pointerEnter(nodeB);
      expect(nodeB).toHaveAttribute('data-connect-target', 'true');
      expect(
        canvas.querySelector('[data-connector-draft="true"][data-connector-snapped="true"]')
      ).toBeInTheDocument();
    });

    it('applies CSS transform positioning and updates svg data-motion-mode across move, undo, and auto-layout', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const svg = canvas.querySelector('svg[role="application"]');
      const nodeA = canvas.querySelector('[data-node-id="node-a"]') as SVGGElement;

      expect(nodeA).toHaveClass('draftcube-animated-transform');
      expect(nodeA.style.transform).toContain('translate(');

      act(() => {
        useEditorStore.getState().executeCommand({
          type: 'moveNodes',
          viewId: 'main',
          moves: [{ id: 'node-a', tile: { x: 1, y: 1 } }]
        });
      });
      expect(svg).toHaveAttribute('data-motion-mode', 'move');

      act(() => {
        useEditorStore.getState().undo();
      });
      expect(svg).toHaveAttribute('data-motion-mode', 'history');

      act(() => {
        useEditorStore.getState().runAutoLayout('grid');
      });
      expect(svg).toHaveAttribute('data-motion-mode', 'layout');
    });

    it('renders the viewport grid corner vignette mask, scaled node visuals, and repositioned connector labels', () => {
      act(() => {
        const store = useEditorStore.getState();
        store.executeCommands([
          {
            type: 'upsertNode',
            viewId: 'main',
            id: 'node-a',
            name: 'API Gateway',
            icon: 'core:gateway',
            tile: { x: 0, y: 0 },
            iconScale: 1.5
          },
          {
            type: 'connectNodes',
            viewId: 'main',
            id: 'conn-ab',
            sourceItemId: 'node-a',
            targetItemId: 'node-b',
            description: 'gRPC',
            labelPosition: 0.25
          }
        ]);
      });

      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');

      // Grid vignette mask is applied with soft non-zero edge opacity.
      const gridRect = canvas.querySelector('[data-canvas-grid="true"]');
      expect(gridRect).toHaveAttribute('mask', 'url(#draftcube-grid-vignette-mask)');
      const vignetteMask = canvas.querySelector('[data-grid-vignette="true"]');
      expect(vignetteMask).toBeInTheDocument();

      // Node renders with effective icon scale attribute and proportionally larger <image>.
      const nodeA = canvas.querySelector('[data-node-id="node-a"]');
      const nodeB = canvas.querySelector('[data-node-id="node-b"]');
      expect(nodeA).toHaveAttribute('data-icon-scale', '1.5');
      const widthA = Number(nodeA?.querySelector('image')?.getAttribute('width'));
      const widthB = Number(nodeB?.querySelector('image')?.getAttribute('width'));
      expect(widthA).toBeCloseTo(widthB * 1.5, 1);

      // Connector label carries custom labelPosition and shifts when updated.
      const labelBefore = canvas.querySelector('[data-connector-label="conn-ab"]');
      expect(labelBefore).toHaveAttribute('data-label-position', '0.25');
      const xBefore = Number(labelBefore?.querySelector('text')?.getAttribute('x'));

      act(() => {
        useEditorStore.getState().executeCommand({
          type: 'connectNodes',
          viewId: 'main',
          id: 'conn-ab',
          sourceItemId: 'node-a',
          targetItemId: 'node-b',
          description: 'gRPC',
          labelPosition: 0.8
        });
      });

      const labelAfter = canvas.querySelector('[data-connector-label="conn-ab"]');
      expect(labelAfter).toHaveAttribute('data-label-position', '0.8');
      const xAfter = Number(labelAfter?.querySelector('text')?.getAttribute('x'));
      expect(xAfter).toBeGreaterThan(xBefore);
    });
  });

  describe('Code-review regressions: live connector metadata and Escape drag rollback', () => {
    it('preserves concurrent connector style/color updates arriving mid-waypoint drag', () => {
      act(() => {
        useEditorStore.getState().executeCommand({
          type: 'connectNodes',
          viewId: 'main',
          id: 'conn-live',
          sourceItemId: 'node-a',
          targetItemId: 'node-b',
          style: 'SOLID',
          color: 'blue',
          description: 'HTTP'
        });
        useEditorStore.getState().setSelection({
          nodeIds: [],
          zoneIds: [],
          connectorIds: ['conn-live'],
          textBoxIds: []
        });
      });

      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const midpointHandle = canvas.querySelector(
        '[data-connector-midpoint="conn-live:0"]'
      ) as SVGCircleElement;
      expect(midpointHandle).not.toBeNull();

      // Start dragging the segment midpoint.
      fireEvent.pointerDown(midpointHandle, { button: 0, clientX: 650, clientY: 425 });
      fireEvent.pointerMove(window, { clientX: 600, clientY: 500 });

      // Simulate a concurrent live-sync / MCP edit updating style and color while the drag is active.
      act(() => {
        const current = useEditorStore.getState();
        const nextDoc = structuredClone(current.document);
        const conn = nextDoc.views[0]?.connectors.find((c) => c.id === 'conn-live');
        if (conn) {
          conn.style = 'DASHED';
          conn.color = 'green';
          conn.description = 'gRPC';
        }
        useEditorStore.setState({ document: nextDoc });
      });

      // Continue moving to another tile and release.
      fireEvent.pointerMove(window, { clientX: 550, clientY: 525 });
      fireEvent.pointerUp(window, { clientX: 550, clientY: 525 });

      const updated = useEditorStore
        .getState()
        .document.views[0]?.connectors.find((c) => c.id === 'conn-live');
      expect(updated?.style).toBe('DASHED');
      expect(updated?.color).toBe('green');
      expect(updated?.description).toBe('gRPC');
      expect(updated?.anchors.length).toBe(3);
    });

    it('cancels an active node drag on Escape, rolling back position without adding history', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const nodeA = canvas.querySelector('[data-node-id="node-a"]') as SVGGElement;
      expect(nodeA).not.toBeNull();

      // (600, 400) is tile (0, 0); move to (600, 500) -> tile (2, 2).
      fireEvent.pointerDown(nodeA, { button: 0, clientX: 600, clientY: 400 });
      fireEvent.pointerMove(window, { clientX: 600, clientY: 500 });

      expect(
        useEditorStore.getState().document.views[0]?.items.find((n) => n.id === 'node-a')?.tile
      ).toEqual({ x: 2, y: 2 });

      // Press Escape mid-drag to cancel and roll back.
      fireEvent.keyDown(window, { key: 'Escape' });

      expect(
        useEditorStore.getState().document.views[0]?.items.find((n) => n.id === 'node-a')?.tile
      ).toEqual({ x: 0, y: 0 });
      expect(useEditorStore.getState().past).toHaveLength(0);
      expect(useEditorStore.getState().selection.nodeIds).toEqual(['node-a']);

      // Subsequent pointer moves and pointerup from the abandoned drag have no effect.
      fireEvent.pointerMove(window, { clientX: 700, clientY: 500 });
      fireEvent.pointerUp(window, { clientX: 700, clientY: 500 });
      expect(
        useEditorStore.getState().document.views[0]?.items.find((n) => n.id === 'node-a')?.tile
      ).toEqual({ x: 0, y: 0 });
      expect(useEditorStore.getState().past).toHaveLength(0);
    });

    it('cancels an active zone resize on Escape and restores original bounds', () => {
      useEditorStore.getState().setSelection({
        nodeIds: [],
        zoneIds: ['zone-1'],
        connectorIds: [],
        textBoxIds: []
      });

      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const resizeHandle = canvas.querySelector(
        '[data-zone-handle="zone-1:to"]'
      ) as SVGCircleElement;
      expect(resizeHandle).not.toBeNull();

      fireEvent.pointerDown(resizeHandle, { button: 0, clientX: 650, clientY: 525 });
      fireEvent.pointerMove(window, { clientX: 700, clientY: 600 });

      const resized = useEditorStore.getState().document.views[0]?.zones[0];
      expect(resized?.to).not.toEqual({ x: 3, y: 2 });

      fireEvent.keyDown(window, { key: 'Escape' });

      const restored = useEditorStore.getState().document.views[0]?.zones[0];
      expect(restored?.from).toEqual({ x: -1, y: -1 });
      expect(restored?.to).toEqual({ x: 3, y: 2 });
      expect(useEditorStore.getState().past).toHaveLength(0);
    });
  });

  describe('ADR-0008 Animated connectors and step-through presentation mode', () => {
    it('renders directional animated flow classes and solid base track on animated connectors', () => {
      act(() => {
        useEditorStore.getState().executeCommands([
          {
            type: 'connectNodes',
            viewId: 'main',
            id: 'conn-anim-fwd',
            sourceItemId: 'node-a',
            targetItemId: 'node-b',
            style: 'SOLID',
            direction: 'FORWARD',
            animated: true
          },
          {
            type: 'connectNodes',
            viewId: 'main',
            id: 'conn-anim-bwd',
            sourceItemId: 'node-b',
            targetItemId: 'node-a',
            style: 'DOTTED',
            direction: 'BACKWARD',
            animated: true
          }
        ]);
      });

      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');

      const fwdGroup = canvas.querySelector('[data-connector-id="conn-anim-fwd"]');
      expect(fwdGroup).toHaveAttribute('data-animated', 'true');
      expect(fwdGroup?.querySelector('.draftcube-connector-flow-forward')).toBeInTheDocument();

      const bwdGroup = canvas.querySelector('[data-connector-id="conn-anim-bwd"]');
      expect(bwdGroup).toHaveAttribute('data-animated', 'true');
      expect(bwdGroup?.querySelector('.draftcube-connector-flow-backward')).toBeInTheDocument();
    });

    it('steps across views and progressive reveal stages in presentation mode and restores state on Escape', () => {
      act(() => {
        const store = useEditorStore.getState();
        store.executeCommand({
          type: 'connectNodes',
          viewId: 'main',
          id: 'conn-pres',
          sourceItemId: 'node-a',
          targetItemId: 'node-b',
          animated: true
        });
        store.createView('Second Slide');
        store.setActiveView('main');
        store.setViewport({ panX: 42, panY: -18, zoom: 1.25 });
      });

      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');

      // Enter presentation via Shift+P
      fireEvent.keyDown(window, { key: 'P', shiftKey: true });
      expect(useEditorStore.getState().presentation.active).toBe(true);
      expect(canvas).toHaveAttribute('data-presentation-mode', 'true');

      // Enable progressive reveal via R: stage 1 shows zone-1 only, nodes hidden.
      fireEvent.keyDown(window, { key: 'r' });
      expect(useEditorStore.getState().presentation.progressiveReveal).toBe(true);
      expect(canvas.querySelector('[data-zone-id="zone-1"]')).toBeInTheDocument();
      expect(canvas.querySelector('[data-node-id="node-a"]')).not.toBeInTheDocument();

      // Advance step by step: node-a -> node-b + conn-pres -> tb-1 -> Second Slide
      fireEvent.keyDown(window, { key: 'ArrowRight' });
      expect(canvas.querySelector('[data-node-id="node-a"]')).toBeInTheDocument();
      expect(canvas.querySelector('[data-connector-id="conn-pres"]')).not.toBeInTheDocument();

      fireEvent.keyDown(window, { key: 'ArrowRight' });
      expect(canvas.querySelector('[data-node-id="node-b"]')).toBeInTheDocument();
      expect(canvas.querySelector('[data-connector-id="conn-pres"]')).toBeInTheDocument();

      fireEvent.keyDown(window, { key: 'ArrowRight' });
      expect(canvas.querySelector('[data-textbox-id="tb-1"]')).toBeInTheDocument();

      // Next ArrowRight advances to Second Slide
      fireEvent.keyDown(window, { key: 'ArrowRight' });
      expect(useEditorStore.getState().activeViewId).not.toBe('main');

      // Escape exits presentation and restores original view & viewport
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(useEditorStore.getState().presentation.active).toBe(false);
      expect(useEditorStore.getState().activeViewId).toBe('main');
      expect(useEditorStore.getState().viewport).toEqual({ panX: 42, panY: -18, zoom: 1.25 });
    });
  });

  describe('Connector label overlay & collision avoidance', () => {
    it('renders connector label pills in a top overlay after nodes and shifts colliding default labels', () => {
      act(() => {
        const store = useEditorStore.getState();
        store.executeCommands([
          {
            type: 'upsertNode',
            viewId: 'main',
            id: 'node-c',
            name: 'Node C',
            icon: 'core:server',
            tile: { x: 1, y: -2 }
          },
          {
            type: 'upsertNode',
            viewId: 'main',
            id: 'node-d',
            name: 'Node D',
            icon: 'core:server',
            tile: { x: 1, y: 2 }
          },
          {
            type: 'connectNodes',
            viewId: 'main',
            id: 'conn-h',
            sourceItemId: 'node-a',
            targetItemId: 'node-b',
            description: 'HTTPS'
          },
          {
            type: 'connectNodes',
            viewId: 'main',
            id: 'conn-v',
            sourceItemId: 'node-c',
            targetItemId: 'node-d',
            description: 'gRPC'
          }
        ]);
      });

      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      const nodesGroup = canvas.querySelector('g.draftcube-nodes');
      const labelsGroup = canvas.querySelector('g.draftcube-connector-labels');
      expect(nodesGroup).toBeInTheDocument();
      expect(labelsGroup).toBeInTheDocument();
      // Connector label overlay paints after NodeLayer in SVG DOM order so pills never hide behind nodes.
      expect(
        Boolean(
          nodesGroup &&
            labelsGroup &&
            nodesGroup.compareDocumentPosition(labelsGroup) & Node.DOCUMENT_POSITION_FOLLOWING
        )
      ).toBe(true);

      const labelH = canvas.querySelector('[data-connector-label="conn-h"]');
      const labelV = canvas.querySelector('[data-connector-label="conn-v"]');
      expect(labelH).toBeInTheDocument();
      expect(labelV).toBeInTheDocument();
      const posH = Number(labelH?.getAttribute('data-label-position'));
      const posV = Number(labelV?.getAttribute('data-label-position'));
      expect(posH === 0.5 && posV === 0.5).toBe(false);
    });
  });

  describe('Trackpad Pan & Wheel Zoom', () => {
    it('pans on two-finger trackpad swipes, keeps momentum panning, and zooms on pinch or mouse wheel in auto mode', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 800,
        height: 600,
        right: 800,
        bottom: 600,
        toJSON: () => ({})
      } as DOMRect);

      // Two-finger diagonal swipe -> pan without changing zoom
      fireEvent.wheel(canvas, { deltaX: 18, deltaY: -24, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport).toEqual({ panX: -18, panY: 24, zoom: 1 });

      // Momentum tail frame hitting deltaY=120 right after swipe stays in pan mode
      fireEvent.wheel(canvas, { deltaX: 0, deltaY: 120, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport).toEqual({ panX: -18, panY: -96, zoom: 1 });

      // Trackpad pinch (ctrlKey: true) -> zooms in
      fireEvent.wheel(canvas, { deltaY: -20, ctrlKey: true, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport.zoom).toBeGreaterThan(1);
    });

    it('zooms on discrete and Linux/Wayland hi-res mouse wheel ticks on non-Mac in auto mode', () => {
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64');
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 800,
        height: 600,
        right: 800,
        bottom: 600,
        toJSON: () => ({})
      } as DOMRect);

      for (const tick of [-15, -24, -30, -40, -53, -53.33, -100, -120, -125, -150]) {
        act(() => {
          useEditorStore.getState().setViewport({ panX: 0, panY: 0, zoom: 1 });
        });
        fireEvent.wheel(canvas, { deltaX: 0, deltaY: tick, clientX: 400, clientY: 300 });
        expect(useEditorStore.getState().viewport.zoom).toBeGreaterThan(1);
      }
    });

    it('pans on fine vertical Mac trackpad frames, keeps momentum panning, and zooms on >= 48px or pinch', () => {
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 800,
        height: 600,
        right: 800,
        bottom: 600,
        toJSON: () => ({})
      } as DOMRect);

      // Small vertical MacBook trackpad frames (< 48px) pan and latch the pan session
      fireEvent.wheel(canvas, { deltaX: 0, deltaY: -12, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport).toEqual({ panX: 0, panY: 12, zoom: 1 });

      fireEvent.wheel(canvas, { deltaX: 0, deltaY: -24, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport).toEqual({ panX: 0, panY: 36, zoom: 1 });

      // Follow-up momentum frame >= 48px stays in pan mode
      fireEvent.wheel(canvas, { deltaX: 0, deltaY: -60, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport).toEqual({ panX: 0, panY: 96, zoom: 1 });

      // ctrlKey pinch always zooms
      fireEvent.wheel(canvas, { deltaY: -20, ctrlKey: true, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport.zoom).toBeGreaterThan(1);
    });

    it('zooms on discrete >= 48px wheel ticks on Mac when no trackpad pan session is active', () => {
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 800,
        height: 600,
        right: 800,
        bottom: 600,
        toJSON: () => ({})
      } as DOMRect);

      fireEvent.wheel(canvas, { deltaX: 0, deltaY: -48, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport.zoom).toBeGreaterThan(1);
    });

    it('does not let Shift+wheel horizontal pan latch trackpad momentum over a following vertical mouse wheel tick', () => {
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64');
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 800,
        height: 600,
        right: 800,
        bottom: 600,
        toJSON: () => ({})
      } as DOMRect);

      // Shift+wheel pans horizontally
      fireEvent.wheel(canvas, {
        deltaX: 0,
        deltaY: 120,
        shiftKey: true,
        clientX: 400,
        clientY: 300
      });
      expect(useEditorStore.getState().viewport).toEqual({ panX: -120, panY: 0, zoom: 1 });

      // Releasing Shift and scrolling a vertical mouse notch immediately zooms
      fireEvent.wheel(canvas, { deltaX: 0, deltaY: -24, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport.zoom).toBeGreaterThan(1);
    });

    it('respects explicit trackpad and mouse wheelBehavior settings', () => {
      render(<IsometricCanvas />);
      const canvas = screen.getByTestId('isometric-canvas');
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 800,
        height: 600,
        right: 800,
        bottom: 600,
        toJSON: () => ({})
      } as DOMRect);

      // Explicit trackpad mode: even notch-like deltaY=120 pans
      act(() => {
        useEditorStore.getState().updateSettings({ wheelBehavior: 'trackpad' });
      });
      fireEvent.wheel(canvas, { deltaX: 0, deltaY: 120, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport).toEqual({ panX: 0, panY: -120, zoom: 1 });

      // Explicit mouse mode: even small diagonal swipe zooms
      act(() => {
        useEditorStore.getState().updateSettings({ wheelBehavior: 'mouse' });
      });
      fireEvent.wheel(canvas, { deltaX: 10, deltaY: -15, clientX: 400, clientY: 300 });
      expect(useEditorStore.getState().viewport.zoom).toBeGreaterThan(1);
    });
  });
});
