import { createEmptyDiagram, type DiagramDocument, type ServerWsEvent } from '@draftcube/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiClient from '@/services/apiClient';
import { findNearestFreeTile, useEditorStore } from '@/store/editorStore';

const resetStore = (doc?: DiagramDocument) => {
  const base = doc ?? createEmptyDiagram('Test Diagram', 'test-diagram');
  useEditorStore.setState({
    clipboard: null,
    hoveredNodeId: null,
    tool: 'select',
    activeIconId: 'core:server',
    viewport: { panX: 0, panY: 0, zoom: 1 },
    syncMode: 'local',
    serverAvailable: false,
    savedDiagrams: [],
    lastError: null,
    remoteNotice: null
  });
  useEditorStore.getState().setDocument(base, {
    id: base.id ?? 'test-diagram',
    revision: 1,
    updatedAt: '2026-12-10T00:00:00.000Z',
    markClean: true
  });
};

describe('useEditorStore', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('command execution, transactions, and undo/redo', () => {
    it('executes commands, tracks dirty/validation state, and supports undo/redo', () => {
      const store = useEditorStore.getState();
      store.executeCommand({
        type: 'upsertNode',
        id: 'api',
        name: 'API Server',
        icon: 'core:server',
        tile: { x: 1, y: 2 }
      });

      let state = useEditorStore.getState();
      expect(state.dirty).toBe(true);
      expect(state.past).toHaveLength(1);
      expect(state.future).toHaveLength(0);
      expect(state.document.items).toHaveLength(1);
      expect(state.validationIssues).toEqual([]);

      state.undo();
      state = useEditorStore.getState();
      expect(state.document.items).toHaveLength(0);
      expect(state.past).toHaveLength(0);
      expect(state.future).toHaveLength(1);

      state.redo();
      state = useEditorStore.getState();
      expect(state.document.items).toHaveLength(1);
      expect(state.document.views[0]?.items[0]?.tile).toEqual({ x: 1, y: 2 });
      expect(state.past).toHaveLength(1);
      expect(state.future).toHaveLength(0);
    });

    it('collapses continuous drag moves inside a transaction into a single undo step', () => {
      const store = useEditorStore.getState();
      store.executeCommand({
        type: 'upsertNode',
        id: 'db',
        name: 'Database',
        icon: 'core:database',
        tile: { x: 0, y: 0 }
      });
      expect(useEditorStore.getState().past).toHaveLength(1);

      store.beginTransaction();
      store.executeCommand({ type: 'moveNodes', moves: [{ id: 'db', tile: { x: 1, y: 0 } }] });
      store.executeCommand({ type: 'moveNodes', moves: [{ id: 'db', tile: { x: 2, y: 1 } }] });
      store.executeCommand({ type: 'moveNodes', moves: [{ id: 'db', tile: { x: 4, y: 3 } }] });

      // While transaction is open, no intermediate undo entries are pushed.
      expect(useEditorStore.getState().past).toHaveLength(1);
      expect(useEditorStore.getState().document.views[0]?.items[0]?.tile).toEqual({ x: 4, y: 3 });

      store.commitTransaction();
      expect(useEditorStore.getState().past).toHaveLength(2);

      // Single undo restores the pre-drag coordinate directly.
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document.views[0]?.items[0]?.tile).toEqual({ x: 0, y: 0 });
      expect(useEditorStore.getState().past).toHaveLength(1);
    });

    it('skips pushing an undo snapshot when a committed transaction made no changes', () => {
      const store = useEditorStore.getState();
      store.beginTransaction();
      store.commitTransaction();
      expect(useEditorStore.getState().past).toHaveLength(0);
    });

    it('rolls back an active transaction without pushing history and restores dirty/future state', () => {
      const store = useEditorStore.getState();
      store.executeCommand({
        type: 'upsertNode',
        id: 'db',
        name: 'Database',
        icon: 'core:database',
        tile: { x: 0, y: 0 }
      });
      store.executeCommand({
        type: 'moveNodes',
        moves: [{ id: 'db', tile: { x: 2, y: 2 } }]
      });
      store.undo();

      expect(useEditorStore.getState().document.views[0]?.items[0]?.tile).toEqual({ x: 0, y: 0 });
      expect(useEditorStore.getState().past).toHaveLength(1);
      expect(useEditorStore.getState().future).toHaveLength(1);
      expect(useEditorStore.getState().rollbackTransaction()).toBe(false);

      useEditorStore.setState({ dirty: false });
      useEditorStore.getState().beginTransaction();
      useEditorStore.getState().executeCommand({
        type: 'moveNodes',
        moves: [{ id: 'db', tile: { x: 5, y: 4 } }]
      });
      expect(useEditorStore.getState().document.views[0]?.items[0]?.tile).toEqual({ x: 5, y: 4 });
      expect(useEditorStore.getState().dirty).toBe(true);

      const rolledBack = useEditorStore.getState().rollbackTransaction();
      expect(rolledBack).toBe(true);
      expect(useEditorStore.getState().document.views[0]?.items[0]?.tile).toEqual({ x: 0, y: 0 });
      expect(useEditorStore.getState().past).toHaveLength(1);
      expect(useEditorStore.getState().future).toHaveLength(1);
      expect(useEditorStore.getState().dirty).toBe(false);
      expect(useEditorStore.getState().rollbackTransaction()).toBe(false);
    });

    it('caps undo history at 100 entries', () => {
      const store = useEditorStore.getState();
      for (let i = 0; i < 105; i += 1) {
        store.executeCommand({
          type: 'upsertNode',
          id: `node-${i}`,
          name: `Node ${i}`,
          tile: { x: i, y: 0 }
        });
      }
      expect(useEditorStore.getState().past).toHaveLength(100);
    });
  });

  describe('selection, clipboard, duplication, and nudging', () => {
    beforeEach(() => {
      const store = useEditorStore.getState();
      store.executeCommands([
        {
          type: 'upsertZone',
          id: 'zone-1',
          from: { x: 0, y: 0 },
          to: { x: 5, y: 4 },
          color: 'blue',
          label: 'VPC'
        },
        {
          type: 'upsertNode',
          id: 'gw',
          name: 'Gateway',
          icon: 'core:gateway',
          tile: { x: 1, y: 2 }
        },
        {
          type: 'upsertNode',
          id: 'svc',
          name: 'Service',
          icon: 'core:server',
          tile: { x: 3, y: 2 }
        },
        {
          type: 'upsertNode',
          id: 'db',
          name: 'Database',
          icon: 'core:database',
          tile: { x: 5, y: 2 }
        },
        {
          type: 'connectNodes',
          id: 'c-gw-svc',
          sourceItemId: 'gw',
          targetItemId: 'svc',
          description: 'HTTP'
        },
        {
          type: 'connectNodes',
          id: 'c-svc-db',
          sourceItemId: 'svc',
          targetItemId: 'db',
          description: 'SQL'
        },
        {
          type: 'upsertTextBox',
          id: 'note-1',
          tile: { x: 2, y: 4 },
          content: 'Cluster Note'
        }
      ]);
      // Clear undo stack so tests inspect editing operations cleanly.
      useEditorStore.setState({ past: [], future: [] });
    });

    it('supports toggleNodeSelection, selectAll, clearSelection, and deleteSelection', () => {
      const store = useEditorStore.getState();
      store.toggleNodeSelection('gw');
      store.toggleNodeSelection('svc');
      expect(useEditorStore.getState().selection.nodeIds).toEqual(['gw', 'svc']);

      store.toggleNodeSelection('gw');
      expect(useEditorStore.getState().selection.nodeIds).toEqual(['svc']);

      store.selectAll();
      const sel = useEditorStore.getState().selection;
      expect(sel.nodeIds).toEqual(['gw', 'svc', 'db']);
      expect(sel.zoneIds).toEqual(['zone-1']);
      expect(sel.connectorIds).toEqual(['c-gw-svc', 'c-svc-db']);
      expect(sel.textBoxIds).toEqual(['note-1']);

      store.clearSelection();
      expect(useEditorStore.getState().selection).toEqual({
        nodeIds: [],
        zoneIds: [],
        connectorIds: [],
        textBoxIds: []
      });

      store.setSelection({ nodeIds: ['db'], textBoxIds: ['note-1'] });
      store.deleteSelection();

      const view = useEditorStore.getState().document.views[0];
      expect(view?.items.map((i) => i.id)).toEqual(['gw', 'svc']);
      expect(view?.textBoxes).toHaveLength(0);
      // Connector attached to deleted node 'db' is cascade-removed.
      expect(view?.connectors.map((c) => c.id)).toEqual(['c-gw-svc']);
      expect(useEditorStore.getState().selection.nodeIds).toEqual([]);
    });

    it('copies and pastes selection with unique remapped IDs, +2/+2 tile offset, and internal connectors only', () => {
      const store = useEditorStore.getState();
      // Select gw and svc (c-gw-svc has both endpoints selected; c-svc-db does not).
      store.setSelection({
        nodeIds: ['gw', 'svc'],
        zoneIds: ['zone-1'],
        textBoxIds: ['note-1']
      });
      store.copySelection();
      store.pasteClipboard();

      const state = useEditorStore.getState();
      const view = state.document.views[0];
      expect(view?.items).toHaveLength(5);
      expect(view?.zones).toHaveLength(2);
      expect(view?.textBoxes).toHaveLength(2);
      expect(view?.connectors).toHaveLength(3);

      // Selection now points to the newly pasted elements.
      expect(state.selection.nodeIds).toHaveLength(2);
      expect(state.selection.nodeIds[0]).not.toBe('gw');
      expect(state.selection.nodeIds[1]).not.toBe('svc');
      expect(state.selection.connectorIds).toHaveLength(1);

      const pastedNodes = state.selection.nodeIds.map((id) =>
        view?.items.find((vi) => vi.id === id)
      );
      expect(pastedNodes[0]?.tile).toEqual({ x: 3, y: 4 });
      expect(pastedNodes[1]?.tile).toEqual({ x: 5, y: 4 });

      const pastedZone = view?.zones.find((z) => z.id === state.selection.zoneIds[0]);
      expect(pastedZone?.from).toEqual({ x: 2, y: 2 });
      expect(pastedZone?.to).toEqual({ x: 7, y: 6 });

      const pastedTextBox = view?.textBoxes.find((tb) => tb.id === state.selection.textBoxIds[0]);
      expect(pastedTextBox?.tile).toEqual({ x: 4, y: 6 });

      const pastedConn = view?.connectors.find((c) => c.id === state.selection.connectorIds[0]);
      expect(pastedConn?.anchors[0]?.ref.item).toBe(state.selection.nodeIds[0]);
      expect(pastedConn?.anchors[1]?.ref.item).toBe(state.selection.nodeIds[1]);
    });

    it('duplicates selection in a single undoable step', () => {
      const store = useEditorStore.getState();
      store.setSelection({ nodeIds: ['gw'] });
      store.duplicateSelection();

      expect(useEditorStore.getState().document.views[0]?.items).toHaveLength(4);
      expect(useEditorStore.getState().past).toHaveLength(1);

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document.views[0]?.items).toHaveLength(3);
    });

    it('nudges selected nodes, zones, and textBoxes atomically in one undo step', () => {
      const store = useEditorStore.getState();
      store.setSelection({
        nodeIds: ['gw'],
        zoneIds: ['zone-1'],
        textBoxIds: ['note-1']
      });
      store.nudgeSelection(1, -1);

      const view = useEditorStore.getState().document.views[0];
      expect(view?.items.find((i) => i.id === 'gw')?.tile).toEqual({ x: 2, y: 1 });
      expect(view?.zones.find((z) => z.id === 'zone-1')?.from).toEqual({ x: 1, y: -1 });
      expect(view?.zones.find((z) => z.id === 'zone-1')?.to).toEqual({ x: 6, y: 3 });
      expect(view?.textBoxes.find((tb) => tb.id === 'note-1')?.tile).toEqual({ x: 3, y: 3 });
      expect(useEditorStore.getState().past).toHaveLength(1);

      useEditorStore.getState().undo();
      const restored = useEditorStore.getState().document.views[0];
      expect(restored?.items.find((i) => i.id === 'gw')?.tile).toEqual({ x: 1, y: 2 });
      expect(restored?.zones.find((z) => z.id === 'zone-1')?.from).toEqual({ x: 0, y: 0 });
    });
  });

  describe('viewport zoom-to-cursor and zoomToFit', () => {
    it('preserves the exact world coordinate under the pointer during zoomAtScreenPoint', () => {
      const canvasWidth = 1200;
      const canvasHeight = 800;
      const pointerX = 910;
      const pointerY = 235;

      useEditorStore.getState().setViewport({ panX: 45, panY: -30, zoom: 1.2 });

      const before = useEditorStore.getState().viewport;
      const worldXBefore = (pointerX - canvasWidth / 2 - before.panX) / before.zoom;
      const worldYBefore = (pointerY - canvasHeight / 2 - before.panY) / before.zoom;

      useEditorStore
        .getState()
        .zoomAtScreenPoint(2.1, pointerX, pointerY, canvasWidth, canvasHeight);

      const after = useEditorStore.getState().viewport;
      const worldXAfter = (pointerX - canvasWidth / 2 - after.panX) / after.zoom;
      const worldYAfter = (pointerY - canvasHeight / 2 - after.panY) / after.zoom;

      expect(after.zoom).toBe(2.1);
      expect(worldXAfter).toBeCloseTo(worldXBefore, 8);
      expect(worldYAfter).toBeCloseTo(worldYBefore, 8);
    });

    it('clamps zoom to [0.25, 3.0]', () => {
      const store = useEditorStore.getState();
      store.zoomAtScreenPoint(10, 400, 300, 800, 600);
      expect(useEditorStore.getState().viewport.zoom).toBe(3.0);

      store.zoomAtScreenPoint(0.05, 400, 300, 800, 600);
      expect(useEditorStore.getState().viewport.zoom).toBe(0.25);
    });

    it('resets viewport on empty diagram and centers/scales populated diagrams on zoomToFit', () => {
      const store = useEditorStore.getState();
      store.setViewport({ panX: 120, panY: -80, zoom: 2 });
      store.zoomToFit(1000, 700);
      expect(useEditorStore.getState().viewport).toEqual({ panX: 0, panY: 0, zoom: 1 });

      store.executeCommands([
        { type: 'upsertNode', id: 'a', name: 'A', tile: { x: 0, y: 0 } },
        { type: 'upsertNode', id: 'b', name: 'B', tile: { x: 10, y: 6 } }
      ]);
      store.zoomToFit(1000, 700);

      const vp = useEditorStore.getState().viewport;
      expect(vp.zoom).toBeGreaterThanOrEqual(0.25);
      expect(vp.zoom).toBeLessThanOrEqual(1.5);
      expect(vp.panX).not.toBe(0);
    });
  });

  describe('importJsonText, auto-layout, and remote sync', () => {
    it('imports valid v2 JSON documents', () => {
      const v2Doc = createEmptyDiagram('Imported V2', 'imp-v2');
      v2Doc.items.push({ id: 'n1', name: 'Edge', icon: 'core:gateway' });
      v2Doc.views[0]?.items.push({ id: 'n1', tile: { x: 2, y: 3 } });

      useEditorStore.getState().importJsonText(JSON.stringify(v2Doc));
      const state = useEditorStore.getState();
      expect(state.document.title).toBe('Imported V2');
      expect(state.document.items).toHaveLength(1);
      expect(state.dirty).toBe(true);
      expect(state.lastError).toBeNull();
    });

    it('falls back to legacy v1 Draftcube JSON conversion', () => {
      const legacyV1 = {
        title: 'Legacy V1',
        icons: [{ id: 'custom-1', name: 'Box', url: 'data:image/png;base64,AAA' }],
        items: [{ id: 'srv-1', name: 'Legacy Server', icon: 'custom-1' }],
        views: [
          {
            id: 'v1',
            name: 'Main',
            items: [{ id: 'srv-1', tile: { x: 1, y: 1 } }],
            rectangles: [{ id: 'rect-1', from: { x: 0, y: 0 }, to: { x: 3, y: 3 }, color: 'blue' }],
            connectors: [
              {
                id: 'c1',
                anchors: [
                  { id: 'a1', ref: { item: 'srv-1' } },
                  { id: 'a2', ref: { tile: { x: 2, y: 2 } } }
                ],
                showArrow: false
              }
            ]
          }
        ]
      };

      useEditorStore.getState().importJsonText(JSON.stringify(legacyV1));
      const state = useEditorStore.getState();
      expect(state.document.schemaVersion).toBe('2.0');
      expect(state.document.title).toBe('Legacy V1');
      expect(state.document.customIcons).toHaveLength(1);
      expect(state.document.views[0]?.zones).toHaveLength(1);
      expect(state.document.views[0]?.connectors[0]?.direction).toBe('NONE');
    });

    it('sets lastError and throws on invalid JSON input', () => {
      expect(() => useEditorStore.getState().importJsonText('{bad json')).toThrow();
      expect(useEditorStore.getState().lastError).toBeTruthy();
    });

    it('runs auto-layout as an undoable operation', () => {
      const store = useEditorStore.getState();
      store.executeCommands([
        { type: 'upsertNode', id: 'n1', name: 'N1', tile: { x: 5, y: 5 } },
        { type: 'upsertNode', id: 'n2', name: 'N2', tile: { x: 5, y: 6 } }
      ]);

      store.runAutoLayout('grid');
      const view = useEditorStore.getState().document.views[0];
      expect(view?.items[0]?.tile).not.toEqual({ x: 5, y: 5 });

      useEditorStore.getState().undo();
      const restored = useEditorStore.getState().document.views[0];
      expect(restored?.items[0]?.tile).toEqual({ x: 5, y: 5 });
      expect(restored?.items[1]?.tile).toEqual({ x: 5, y: 6 });
    });

    it('applies remote sync updates without touching viewport or ignoring newer revisions', () => {
      const store = useEditorStore.getState();
      store.setViewport({ panX: 150, panY: -75, zoom: 1.75 });

      const remoteDoc = createEmptyDiagram('Remote Updated', 'test-diagram');
      remoteDoc.items.push({ id: 'remote-node', name: 'Remote', icon: 'core:server' });
      remoteDoc.views[0]?.items.push({ id: 'remote-node', tile: { x: 3, y: 4 } });

      store.applyRemoteSync({
        id: 'test-diagram',
        revision: 5,
        updatedAt: '2026-12-10T12:00:00.000Z',
        document: remoteDoc
      });

      const state = useEditorStore.getState();
      expect(state.revision).toBe(5);
      expect(state.document.title).toBe('Remote Updated');
      expect(state.dirty).toBe(false);
      // Viewport must remain untouched during live remote sync.
      expect(state.viewport).toEqual({ panX: 150, panY: -75, zoom: 1.75 });

      // Stale revision is ignored.
      store.applyRemoteSync({
        id: 'test-diagram',
        revision: 3,
        updatedAt: '2026-12-10T11:00:00.000Z',
        document: createEmptyDiagram('Stale', 'test-diagram')
      });
      expect(useEditorStore.getState().revision).toBe(5);
      expect(useEditorStore.getState().document.title).toBe('Remote Updated');
    });

    it('adds and removes online custom icons cleanly, resetting activeIconId and node icon refs', () => {
      const store = useEditorStore.getState();
      store.addCustomIcon({
        id: 'iconify:lucide:server',
        name: 'Server',
        url: 'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%20width%3D%2210%22%20height%3D%2210%22%2F%3E%3C%2Fsvg%3E',
        collection: 'lucide',
        isIsometric: false
      });
      store.setActiveIconId('iconify:lucide:server');
      store.executeCommand({
        type: 'upsertNode',
        id: 'srv-online',
        name: 'Online Server',
        icon: 'iconify:lucide:server',
        tile: { x: 2, y: 2 }
      });

      expect(useEditorStore.getState().document.customIcons).toHaveLength(1);

      useEditorStore.getState().removeCustomIcon('iconify:lucide:server');

      const after = useEditorStore.getState();
      expect(after.document.customIcons).toHaveLength(0);
      expect(after.activeIconId).toBe('core:server');
      expect(after.document.items.find((i) => i.id === 'srv-online')?.icon).toBe('core:server');
    });

    it('prevents nudging or pasting nodes onto already occupied tiles', () => {
      const store = useEditorStore.getState();
      store.executeCommands([
        { type: 'upsertNode', id: 'a', name: 'A', tile: { x: 1, y: 1 } },
        { type: 'upsertNode', id: 'b', name: 'B', tile: { x: 2, y: 1 } },
        { type: 'upsertNode', id: 'c', name: 'C', tile: { x: 2, y: 2 } }
      ]);

      // Nudging 'a' right (+1, 0) into 'b' at (2, 1) must be blocked.
      store.setSelection({ nodeIds: ['a'], zoneIds: [], connectorIds: [], textBoxIds: [] });
      store.nudgeSelection(1, 0);
      const afterNudge = useEditorStore.getState().document.views[0]?.items;
      expect(afterNudge?.find((i) => i.id === 'a')?.tile).toEqual({ x: 1, y: 1 });

      // Duplicating 'a' (default offset +1,+1 -> (2,2) occupied by 'c') must step to free tile (3,3).
      store.duplicateSelection();
      const itemsAfterDup = useEditorStore.getState().document.views[0]?.items ?? [];
      const uniqueTiles = new Set(itemsAfterDup.map((i) => `${i.tile.x},${i.tile.y}`));
      expect(itemsAfterDup).toHaveLength(4);
      expect(uniqueTiles.size).toBe(4);
    });
  });

  describe('multi-view management actions', () => {
    it('creates fresh and duplicated views, switches activeViewId, renames, and deletes safely', () => {
      const store = useEditorStore.getState();
      store.executeCommands([
        { type: 'upsertNode', id: 'api', name: 'API', tile: { x: 2, y: 3 } },
        { type: 'upsertZone', id: 'z1', from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, label: 'Core' }
      ]);
      store.setSelection({ nodeIds: ['api'] });
      store.setHoveredNodeId('api');

      // Cannot delete the last remaining view.
      store.deleteView('main');
      expect(useEditorStore.getState().document.views).toHaveLength(1);

      // Create fresh view with default name ('View 2') and safe view-* ID.
      const v2Id = store.createView();
      expect(v2Id).toMatch(/^view-/);
      let state = useEditorStore.getState();
      expect(state.activeViewId).toBe(v2Id);
      expect(state.selection.nodeIds).toEqual([]);
      expect(state.hoveredNodeId).toBeNull();
      const v2 = state.document.views.find((v) => v.id === v2Id);
      expect(v2?.name).toBe('View 2');
      expect(v2?.items).toHaveLength(0);

      // Duplicate 'main' view -> '<SourceName> Copy' with cloned items & zones.
      const v3Id = store.createView(undefined, 'main');
      state = useEditorStore.getState();
      expect(state.activeViewId).toBe(v3Id);
      const v3 = state.document.views.find((v) => v.id === v3Id);
      expect(v3?.name).toBe('Main Copy');
      expect(v3?.items).toHaveLength(1);
      expect(v3?.zones).toHaveLength(1);

      // Rename view preserving existing description; blank rename is ignored.
      store.executeCommand({
        type: 'upsertView',
        id: v2Id,
        name: 'View 2',
        description: 'Service mesh topology'
      });
      store.renameView(v2Id, '   ');
      expect(useEditorStore.getState().document.views.find((v) => v.id === v2Id)?.name).toBe(
        'View 2'
      );
      store.renameView(v2Id, '  Mesh Topology  ');
      const renamedV2 = useEditorStore.getState().document.views.find((v) => v.id === v2Id);
      expect(renamedV2?.name).toBe('Mesh Topology');
      expect(renamedV2?.description).toBe('Service mesh topology');

      // setActiveView switches view and clears selection/hover.
      store.setSelection({ nodeIds: ['api'] });
      store.setHoveredNodeId('api');
      store.setActiveView('main');
      expect(useEditorStore.getState().activeViewId).toBe('main');
      expect(useEditorStore.getState().selection.nodeIds).toEqual([]);
      expect(useEditorStore.getState().hoveredNodeId).toBeNull();

      // Deleting active view moves activeViewId to nearest remaining view.
      store.setActiveView(v2Id);
      store.deleteView(v2Id);
      state = useEditorStore.getState();
      expect(state.document.views.map((v) => v.id)).toEqual(['main', v3Id]);
      expect(state.activeViewId).toBe(v3Id);
    });
  });

  describe('multi-select wrap, align, distribute, z-order, and free-tile helpers', () => {
    it('wraps selected nodes in a 1-tile padded zone and returns null when none are selected', () => {
      const store = useEditorStore.getState();
      expect(store.wrapSelectionInZone()).toBeNull();

      store.executeCommands([
        { type: 'upsertNode', id: 'n1', name: 'N1', tile: { x: 2, y: 4 } },
        { type: 'upsertNode', id: 'n2', name: 'N2', tile: { x: 5, y: 7 } }
      ]);
      store.setSelection({ nodeIds: ['n1', 'n2'] });

      const zoneId = store.wrapSelectionInZone();
      expect(zoneId).toBeTruthy();

      const state = useEditorStore.getState();
      const zone = state.document.views[0]?.zones.find((z) => z.id === zoneId);
      expect(zone).toBeDefined();
      expect(zone?.from).toEqual({ x: 1, y: 3 });
      expect(zone?.to).toEqual({ x: 6, y: 8 });
      expect(zone?.label).toBe('Group');
      expect(zone?.color).toBe('#38bdf8');
      expect(state.selection.zoneIds).toEqual([zoneId]);
      expect(state.selection.nodeIds).toEqual([]);
    });

    it('aligns selected nodes along x or y with collision avoidance and 1-step undo', () => {
      const store = useEditorStore.getState();
      store.executeCommands([
        { type: 'upsertNode', id: 'a', name: 'A', tile: { x: 1, y: 2 } },
        { type: 'upsertNode', id: 'b', name: 'B', tile: { x: 5, y: 4 } },
        { type: 'upsertNode', id: 'c', name: 'C', tile: { x: 3, y: 6 } },
        // Unselected blocker right on average X=3, Y=4!
        { type: 'upsertNode', id: 'blocker', name: 'Blocker', tile: { x: 3, y: 4 } }
      ]);
      useEditorStore.setState({ past: [], future: [] });

      store.setSelection({ nodeIds: ['a', 'b', 'c'] });
      store.alignSelectedNodes('x');

      let items = useEditorStore.getState().document.views[0]?.items ?? [];
      const a1 = items.find((i) => i.id === 'a')?.tile;
      const b1 = items.find((i) => i.id === 'b')?.tile;
      const c1 = items.find((i) => i.id === 'c')?.tile;
      const blocker1 = items.find((i) => i.id === 'blocker')?.tile;

      expect(a1?.x).toBe(3);
      expect(b1?.x).toBe(3);
      expect(c1?.x).toBe(3);
      expect(blocker1).toEqual({ x: 3, y: 4 });
      // Zero tile collisions across all 4 nodes.
      expect(new Set(items.map((i) => `${i.tile.x},${i.tile.y}`)).size).toBe(4);
      // Single undo step restores all aligned nodes.
      expect(useEditorStore.getState().past).toHaveLength(1);
      useEditorStore.getState().undo();
      items = useEditorStore.getState().document.views[0]?.items ?? [];
      expect(items.find((i) => i.id === 'a')?.tile).toEqual({ x: 1, y: 2 });
      expect(items.find((i) => i.id === 'b')?.tile).toEqual({ x: 5, y: 4 });
      expect(items.find((i) => i.id === 'c')?.tile).toEqual({ x: 3, y: 6 });

      // Align along 'y' (with collision on shared Y).
      useEditorStore.setState({ past: [], future: [] });
      store.setSelection({ nodeIds: ['a', 'b'] });
      store.alignSelectedNodes('y');
      items = useEditorStore.getState().document.views[0]?.items ?? [];
      expect(items.find((i) => i.id === 'a')?.tile.y).toBe(3);
      expect(items.find((i) => i.id === 'b')?.tile.y).toBe(3);
      expect(new Set(items.map((i) => `${i.tile.x},${i.tile.y}`)).size).toBe(4);
    });

    it('distributes 3+ selected nodes evenly along x and y with min step 2 and 1-step undo', () => {
      const store = useEditorStore.getState();
      store.executeCommands([
        { type: 'upsertNode', id: 'n1', name: 'N1', tile: { x: 1, y: 1 } },
        { type: 'upsertNode', id: 'n2', name: 'N2', tile: { x: 2, y: 2 } },
        { type: 'upsertNode', id: 'n3', name: 'N3', tile: { x: 3, y: 3 } },
        { type: 'upsertNode', id: 'unselected', name: 'Other', tile: { x: 3, y: 2 } }
      ]);
      useEditorStore.setState({ past: [], future: [] });

      store.setSelection({ nodeIds: ['n1', 'n2', 'n3'] });
      store.distributeSelectedNodes('x');

      let items = useEditorStore.getState().document.views[0]?.items ?? [];
      // Tight span (1..3) expands to min step of 2 (1, 3, 5); n2's ideal (3,2) is occupied by 'unselected' so it resolves cleanly.
      expect(items.find((i) => i.id === 'n1')?.tile).toEqual({ x: 1, y: 1 });
      expect(items.find((i) => i.id === 'n3')?.tile).toEqual({ x: 5, y: 3 });
      expect(items.find((i) => i.id === 'unselected')?.tile).toEqual({ x: 3, y: 2 });
      expect(new Set(items.map((i) => `${i.tile.x},${i.tile.y}`)).size).toBe(4);
      expect(useEditorStore.getState().past).toHaveLength(1);

      useEditorStore.getState().undo();
      items = useEditorStore.getState().document.views[0]?.items ?? [];
      expect(items.find((i) => i.id === 'n3')?.tile).toEqual({ x: 3, y: 3 });

      // Distribute along 'y' on wider span without blockers.
      store.executeCommands([{ type: 'moveNodes', moves: [{ id: 'n3', tile: { x: 3, y: 9 } }] }]);
      useEditorStore.setState({ past: [], future: [] });
      store.distributeSelectedNodes('y');
      items = useEditorStore.getState().document.views[0]?.items ?? [];
      expect(items.find((i) => i.id === 'n1')?.tile.y).toBe(1);
      expect(items.find((i) => i.id === 'n2')?.tile.y).toBe(5);
      expect(items.find((i) => i.id === 'n3')?.tile.y).toBe(9);
    });

    it('reorders selected elements to front or back in a single undo step', () => {
      const store = useEditorStore.getState();
      store.executeCommands([
        { type: 'upsertZone', id: 'z1', from: { x: 0, y: 0 }, to: { x: 2, y: 2 } },
        { type: 'upsertZone', id: 'z2', from: { x: 3, y: 0 }, to: { x: 5, y: 2 } },
        { type: 'upsertNode', id: 'n1', name: 'N1', tile: { x: 1, y: 1 } },
        { type: 'upsertNode', id: 'n2', name: 'N2', tile: { x: 4, y: 1 } },
        { type: 'upsertTextBox', id: 't1', tile: { x: 1, y: 3 }, content: 'T1' },
        { type: 'upsertTextBox', id: 't2', tile: { x: 4, y: 3 }, content: 'T2' }
      ]);
      useEditorStore.setState({ past: [], future: [] });

      store.setSelection({ zoneIds: ['z1'], nodeIds: ['n1'], textBoxIds: ['t1'] });
      store.reorderSelection('front');

      let view = useEditorStore.getState().document.views[0];
      expect(view?.zones.map((z) => z.id)).toEqual(['z2', 'z1']);
      expect(view?.items.map((i) => i.id)).toEqual(['n2', 'n1']);
      expect(view?.textBoxes.map((t) => t.id)).toEqual(['t2', 't1']);
      expect(useEditorStore.getState().past).toHaveLength(1);

      store.reorderSelection('back');
      view = useEditorStore.getState().document.views[0];
      expect(view?.zones.map((z) => z.id)).toEqual(['z1', 'z2']);
      expect(view?.items.map((i) => i.id)).toEqual(['n1', 'n2']);
      expect(view?.textBoxes.map((t) => t.id)).toEqual(['t1', 't2']);

      // Undo reverts back-reorder in 1 step.
      useEditorStore.getState().undo();
      view = useEditorStore.getState().document.views[0];
      expect(view?.zones.map((z) => z.id)).toEqual(['z2', 'z1']);
    });

    it('finds nearest collision-free tiles via findNearestFreeTile and store findFreeTileNear', () => {
      const occupied = new Set(['2,2', '3,2', '2,3']);
      expect(findNearestFreeTile({ x: 4, y: 4 }, occupied)).toEqual({ x: 4, y: 4 });
      const resolved = findNearestFreeTile({ x: 2, y: 2 }, occupied);
      expect(occupied.has(`${resolved.x},${resolved.y}`)).toBe(false);
      expect(Math.abs(resolved.x - 2) + Math.abs(resolved.y - 2)).toBe(1);

      const store = useEditorStore.getState();
      store.executeCommand({ type: 'upsertNode', id: 'n1', name: 'N1', tile: { x: 5, y: 5 } });
      const freeNear = store.findFreeTileNear({ x: 5, y: 5 });
      expect(freeNear).not.toEqual({ x: 5, y: 5 });
      expect(Math.max(Math.abs(freeNear.x - 5), Math.abs(freeNear.y - 5))).toBe(1);
    });
  });

  describe('starter templates', () => {
    it('creates, persists, and activates a diagram from a built-in template', async () => {
      const store = useEditorStore.getState();
      store.executeCommand({ type: 'upsertNode', id: 'old', name: 'Old', tile: { x: 0, y: 0 } });
      store.setSelection({ nodeIds: ['old'] });

      await store.createFromTemplate('microservices', 'Production Microservices');

      const state = useEditorStore.getState();
      expect(state.document.title).toBe('Production Microservices');
      expect(state.document.items.length).toBeGreaterThan(5);
      expect(state.activeViewId).toBe(state.document.views[0]?.id);
      expect(state.past).toEqual([]);
      expect(state.future).toEqual([]);
      expect(state.selection).toEqual({
        nodeIds: [],
        zoneIds: [],
        connectorIds: [],
        textBoxIds: []
      });
      expect(state.dirty).toBe(false);
      expect(state.savedDiagrams.some((d) => d.id === state.diagramId)).toBe(true);
    });

    it('throws when templateId is unknown', async () => {
      await expect(
        useEditorStore.getState().createFromTemplate('nonexistent-template')
      ).rejects.toThrow(/Unknown starter template/i);
    });

    it('populates the active view via applyTemplateToActiveView while preserving other views and supporting single-step undo', () => {
      const store = useEditorStore.getState();
      store.executeCommand({
        type: 'upsertNode',
        id: 'main-api',
        name: 'Main API',
        icon: 'core:server',
        tile: { x: 1, y: 1 }
      });

      const view2Id = store.createView('View 2');
      useEditorStore.setState({ past: [], future: [] });
      const originalDiagramId = useEditorStore.getState().diagramId;

      store.setSelection({ nodeIds: ['main-api'] });
      store.applyTemplateToActiveView('microservices');

      let state = useEditorStore.getState();
      expect(state.diagramId).toBe(originalDiagramId);
      expect(state.activeViewId).toBe(view2Id);
      expect(state.dirty).toBe(true);
      expect(state.past).toHaveLength(1);
      expect(state.future).toEqual([]);
      expect(state.selection).toEqual({
        nodeIds: [],
        zoneIds: [],
        connectorIds: [],
        textBoxIds: []
      });
      expect(state.validationIssues).toEqual([]);

      const mainView = state.document.views.find((v) => v.id === 'main');
      const view2 = state.document.views.find((v) => v.id === view2Id);
      expect(mainView?.items.map((n) => n.id)).toEqual(['main-api']);
      expect(view2?.items.length).toBeGreaterThan(5);

      // Single undo restores View 2 back to empty without altering Main.
      state.undo();
      state = useEditorStore.getState();
      expect(state.document.views.find((v) => v.id === view2Id)?.items).toEqual([]);
      expect(state.document.views.find((v) => v.id === 'main')?.items.map((n) => n.id)).toEqual([
        'main-api'
      ]);
      expect(state.validationIssues).toEqual([]);
    });

    it('allows applying the same starter template to both Main and View 2 with zero validation errors', () => {
      const store = useEditorStore.getState();
      store.applyTemplateToActiveView('kubernetes-cluster');
      const view2Id = store.createView('View 2');
      store.applyTemplateToActiveView('kubernetes-cluster');

      const state = useEditorStore.getState();
      const mainView = state.document.views.find((v) => v.id === 'main');
      const view2 = state.document.views.find((v) => v.id === view2Id);
      expect(mainView?.items.length).toBeGreaterThan(5);
      expect(view2?.items.length).toBe(mainView?.items.length);
      expect(state.validationIssues).toEqual([]);
    });
  });

  describe('storage initialization race safety', () => {
    it('preserves early user edits made while the initial server probe is in flight', async () => {
      const store = useEditorStore.getState();
      const initPromise = store.initializeStorage();

      // Simulate user placing a node before the async server status probe settles.
      store.executeCommand({
        type: 'upsertNode',
        id: 'early-node',
        name: 'Early Node',
        tile: { x: 8, y: 8 }
      });
      store.setSelection({ nodeIds: ['early-node'] });

      await initPromise;

      const state = useEditorStore.getState();
      expect(state.document.items.some((item) => item.id === 'early-node')).toBe(true);
      expect(state.selection.nodeIds).toEqual(['early-node']);
      expect(state.past).toHaveLength(1);
      expect(state.dirty).toBe(true);
    });
  });

  describe('catalog:changed live sync and remoteNotice', () => {
    it('tracks remoteNotice on catalog:changed events, refreshes diagrams list, and clears on dismiss, delete, or openDiagram', async () => {
      let onWsEvent: ((event: ServerWsEvent) => void) | undefined;

      const docA = createEmptyDiagram('Diagram A', 'diagram-a');
      const docB = createEmptyDiagram('Diagram B', 'diagram-b');

      vi.spyOn(apiClient, 'connectDiagramLiveSync').mockImplementation((options) => {
        onWsEvent = options.onEvent;
        options.onStatusChange?.('connected');
        return { disconnect: vi.fn() };
      });

      vi.spyOn(apiClient, 'getServerDiagram').mockImplementation(async (id) => {
        if (id === 'diagram-b') {
          return {
            id: 'diagram-b',
            revision: 1,
            updatedAt: '2026-12-11T00:01:00.000Z',
            document: docB
          };
        }
        return {
          id: 'diagram-a',
          revision: 1,
          updatedAt: '2026-12-11T00:00:00.000Z',
          document: docA
        };
      });

      const listSpy = vi.spyOn(apiClient, 'listServerDiagrams').mockResolvedValue([
        {
          id: 'diagram-a',
          title: 'Diagram A',
          revision: 1,
          updatedAt: '2026-12-11T00:00:00.000Z',
          sizeBytes: 120
        },
        {
          id: 'diagram-b',
          title: 'Diagram B',
          revision: 1,
          updatedAt: '2026-12-11T00:01:00.000Z',
          sizeBytes: 120
        }
      ]);

      useEditorStore.setState({ serverAvailable: true });
      await useEditorStore.getState().openDiagram('diagram-a');
      expect(onWsEvent).toBeDefined();

      // Creating the currently open diagram should not raise a remote notice.
      onWsEvent?.({
        type: 'catalog:changed',
        action: 'created',
        diagramId: 'diagram-a',
        title: 'Diagram A',
        revision: 1,
        updatedAt: '2026-12-11T00:00:00.000Z'
      });
      expect(useEditorStore.getState().remoteNotice).toBeNull();
      expect(listSpy).toHaveBeenCalledTimes(1);

      // Creating a different diagram sets remoteNotice and refreshes the list.
      onWsEvent?.({
        type: 'catalog:changed',
        action: 'created',
        diagramId: 'diagram-b',
        title: 'Diagram B',
        revision: 1,
        updatedAt: '2026-12-11T00:01:00.000Z'
      });
      expect(useEditorStore.getState().remoteNotice).toEqual({
        diagramId: 'diagram-b',
        title: 'Diagram B',
        action: 'created'
      });
      expect(listSpy).toHaveBeenCalledTimes(2);
      await vi.waitFor(() => {
        expect(useEditorStore.getState().savedDiagrams.some((d) => d.id === 'diagram-b')).toBe(
          true
        );
      });

      // dismissRemoteNotice clears the notice.
      useEditorStore.getState().dismissRemoteNotice();
      expect(useEditorStore.getState().remoteNotice).toBeNull();

      // Deleting the noticed diagram clears remoteNotice.
      onWsEvent?.({
        type: 'catalog:changed',
        action: 'created',
        diagramId: 'diagram-b',
        title: 'Diagram B'
      });
      expect(useEditorStore.getState().remoteNotice).not.toBeNull();

      onWsEvent?.({
        type: 'catalog:changed',
        action: 'deleted',
        diagramId: 'diagram-b'
      });
      expect(useEditorStore.getState().remoteNotice).toBeNull();

      // Opening the noticed diagram clears remoteNotice.
      onWsEvent?.({
        type: 'catalog:changed',
        action: 'created',
        diagramId: 'diagram-b',
        title: 'Diagram B'
      });
      expect(useEditorStore.getState().remoteNotice?.diagramId).toBe('diagram-b');

      await useEditorStore.getState().openDiagram('diagram-b');
      expect(useEditorStore.getState().diagramId).toBe('diagram-b');
      expect(useEditorStore.getState().remoteNotice).toBeNull();
    });
  });

  describe('canvas motionHint and draggingIconId state', () => {
    it('tracks motionHint across document loads, drags, discrete moves, undo/redo, auto-layout, and view switches', () => {
      const store = useEditorStore.getState();
      expect(store.motionHint).toBe('none');

      // Discrete command sets 'move'.
      store.executeCommand({
        type: 'upsertNode',
        id: 'n1',
        name: 'Gateway',
        tile: { x: 1, y: 1 }
      });
      expect(useEditorStore.getState().motionHint).toBe('move');

      // Drag transaction sets 'drag' during movement and 'move' on commit.
      useEditorStore.getState().beginTransaction();
      expect(useEditorStore.getState().motionHint).toBe('drag');
      useEditorStore.getState().executeCommand({
        type: 'moveNodes',
        moves: [{ id: 'n1', tile: { x: 3, y: 2 } }]
      });
      expect(useEditorStore.getState().motionHint).toBe('drag');
      useEditorStore.getState().commitTransaction();
      expect(useEditorStore.getState().motionHint).toBe('move');

      // Undo and Redo switch motionHint to 'history'.
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().motionHint).toBe('history');
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().motionHint).toBe('history');

      // Auto-layout switches motionHint to 'layout'.
      useEditorStore.getState().runAutoLayout('grid');
      expect(useEditorStore.getState().motionHint).toBe('layout');

      // Switching views or loading a fresh document resets motionHint to 'none'.
      const secondViewId = useEditorStore.getState().createView('Secondary');
      expect(useEditorStore.getState().motionHint).toBe('none');
      useEditorStore.getState().setActiveView(secondViewId);
      expect(useEditorStore.getState().motionHint).toBe('none');

      useEditorStore.getState().setDocument(createEmptyDiagram('Reloaded', 'reloaded'));
      expect(useEditorStore.getState().motionHint).toBe('none');
    });

    it('updates and clears draggingIconId cleanly', () => {
      expect(useEditorStore.getState().draggingIconId).toBeNull();
      useEditorStore.getState().setDraggingIconId('core:database');
      expect(useEditorStore.getState().draggingIconId).toBe('core:database');
      useEditorStore.getState().setDraggingIconId(null);
      expect(useEditorStore.getState().draggingIconId).toBeNull();
    });
  });
});
