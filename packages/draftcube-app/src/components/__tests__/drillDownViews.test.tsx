import { createEmptyDiagram } from '@draftcube/core';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IsometricCanvas } from '@/components/canvas/IsometricCanvas';
import { RightInspector } from '@/components/hud/RightInspector';
import { ViewTabsBar } from '@/components/hud/ViewTabsBar';
import { useEditorStore } from '@/store/editorStore';

const resetStoreWithSampleNodeAndZone = () => {
  const doc = createEmptyDiagram('Drill-Down Test');
  doc.items.push({ id: 'orders', name: 'Orders Service', icon: 'core:container' });
  const rootView = doc.views[0];
  if (!rootView) {
    throw new Error('Expected initial root view');
  }
  rootView.name = 'Overview';
  rootView.items.push({ id: 'orders', tile: { x: 2, y: 2 } });
  rootView.zones.push({
    id: 'mesh',
    from: { x: 1, y: 1 },
    to: { x: 4, y: 4 },
    label: 'Services Mesh',
    color: 'blue'
  });

  useEditorStore.getState().setDocument(doc, { id: 'drill-test', markClean: true });
};

describe('Hierarchical drill-down views UI & store (ADR-0013)', () => {
  beforeEach(() => {
    resetStoreWithSampleNodeAndZone();
  });

  afterEach(() => {
    cleanup();
  });

  it('creates a zoom-in detail view from RightInspector, shows breadcrumbs, and zooms back out', () => {
    useEditorStore.getState().setSelection({ nodeIds: ['orders'] });

    render(
      <>
        <ViewTabsBar />
        <RightInspector />
      </>
    );

    // Clicking "+ Create Zoom-In View" creates a linked child view and navigates into it.
    fireEvent.click(screen.getByTestId('inspector-create-detail-view-btn'));

    const stateAfterCreate = useEditorStore.getState();
    expect(stateAfterCreate.document.views).toHaveLength(2);
    const childView = stateAfterCreate.document.views[1];
    expect(childView).toBeDefined();
    if (!childView) return;
    expect(childView.name).toBe('Orders Service');
    expect(childView.parentViewId).toBe('main');
    expect(stateAfterCreate.activeViewId).toBe(childView.id);
    expect(stateAfterCreate.viewTransition?.direction).toBe('in');
    expect(stateAfterCreate.document.views[0]?.items[0]?.linkedViewId).toBe(childView.id);

    // ViewTabsBar now shows Zoom Out + Overview breadcrumb trail.
    expect(screen.getByTestId('view-zoom-out-btn')).toBeInTheDocument();
    expect(screen.getByTestId('view-breadcrumbs')).toHaveTextContent('Overview');

    // Clicking Zoom Out returns to Overview with a zoom-out transition.
    fireEvent.click(screen.getByTestId('view-zoom-out-btn'));
    expect(useEditorStore.getState().activeViewId).toBe('main');
    expect(useEditorStore.getState().viewTransition?.direction).toBe('out');
    expect(screen.queryByTestId('view-zoom-out-btn')).not.toBeInTheDocument();

    // Selecting the node again shows the "Zoom into Orders Service" primary button.
    act(() => {
      useEditorStore.getState().setSelection({ nodeIds: ['orders'] });
    });
    expect(screen.getByTestId('inspector-zoom-in-btn')).toHaveTextContent(
      'Zoom into Orders Service'
    );

    // Undo reverts both the view creation and node link atomically in one step.
    act(() => {
      useEditorStore.getState().undo();
    });
    expect(useEditorStore.getState().document.views).toHaveLength(1);
    expect(useEditorStore.getState().document.views[0]?.items[0]?.linkedViewId).toBeUndefined();
  });

  it('renders canvas drill-in badges on linked nodes and zones and supports badge click + keyboard drill-out', () => {
    const store = useEditorStore.getState();
    const nodeDetailId = store.createLinkedViewForNode('orders');
    expect(nodeDetailId).toBeTruthy();

    // Zoom out and also link the zone to a second child view.
    useEditorStore.getState().drillOutToParent();
    const zoneDetailId = useEditorStore.getState().createLinkedViewForZone('mesh');
    expect(zoneDetailId).toBeTruthy();
    useEditorStore.getState().drillOutToParent();

    render(<IsometricCanvas />);

    const nodeBadge = screen.getByTestId('node-drill-badge-orders');
    const zoneBadge = screen.getByTestId('zone-drill-badge-mesh');
    expect(nodeBadge).toBeInTheDocument();
    expect(zoneBadge).toBeInTheDocument();

    // Clicking the node badge drills into the node's detail view.
    fireEvent.click(nodeBadge);
    expect(useEditorStore.getState().activeViewId).toBe(nodeDetailId);
    expect(useEditorStore.getState().viewTransition?.direction).toBe('in');

    // Alt+ArrowUp zooms back out to the parent Overview.
    fireEvent.keyDown(window, { key: 'ArrowUp', altKey: true });
    expect(useEditorStore.getState().activeViewId).toBe('main');
    expect(useEditorStore.getState().viewTransition?.direction).toBe('out');

    // Clicking the zone badge drills into the zone's detail view.
    fireEvent.click(screen.getByTestId('zone-drill-badge-mesh'));
    expect(useEditorStore.getState().activeViewId).toBe(zoneDetailId);
  });

  it('zooms back out to parent view when scrolling out past minimum zoom, with momentum cooldown', () => {
    // Build a 3-level hierarchy: Overview (main) -> Orders Service -> Worker Detail.
    const level1Id = useEditorStore.getState().createLinkedViewForNode('orders');
    expect(level1Id).toBeTruthy();
    if (!level1Id) return;

    const level2Id = useEditorStore.getState().createView('Worker Detail', undefined, level1Id);
    expect(useEditorStore.getState().activeViewId).toBe(level2Id);

    render(<IsometricCanvas />);
    const canvas = screen.getByTestId('isometric-canvas');

    // Above MIN_ZOOM, scrolling out reduces zoom without leaving the current view.
    act(() => {
      useEditorStore.getState().setViewport({ zoom: 0.6 });
    });
    fireEvent.wheel(canvas, { deltaY: 120, clientX: 400, clientY: 300 });
    expect(useEditorStore.getState().activeViewId).toBe(level2Id);
    expect(useEditorStore.getState().viewport.zoom).toBeLessThan(0.6);

    // At MIN_ZOOM (0.25), continued scroll-out crosses the overscroll threshold and drills up one level.
    act(() => {
      useEditorStore.getState().setViewport({ zoom: 0.25 });
    });
    fireEvent.wheel(canvas, { deltaY: 100, clientX: 400, clientY: 300 });
    expect(useEditorStore.getState().activeViewId).toBe(level2Id);

    fireEvent.wheel(canvas, { deltaY: 100, clientX: 400, clientY: 300 });
    expect(useEditorStore.getState().activeViewId).toBe(level1Id);
    expect(useEditorStore.getState().viewTransition?.direction).toBe('out');

    // Immediate trackpad momentum ticks at MIN_ZOOM during cooldown must NOT skip straight to main.
    act(() => {
      useEditorStore.getState().setViewport({ zoom: 0.25 });
    });
    fireEvent.wheel(canvas, { deltaY: 120, clientX: 400, clientY: 300 });
    fireEvent.wheel(canvas, { deltaY: 120, clientX: 400, clientY: 300 });
    expect(useEditorStore.getState().activeViewId).toBe(level1Id);
  });

  it('opens sub-views hierarchy popover from top navbar tab, highlights linked node on hover, and jumps directly to nested views', () => {
    const ordersViewId = useEditorStore.getState().createLinkedViewForNode('orders');
    expect(ordersViewId).toBeTruthy();
    if (!ordersViewId) return;

    const workerViewId = useEditorStore
      .getState()
      .createView('Orders Worker', undefined, ordersViewId);
    useEditorStore.getState().setActiveView('main');
    const meshViewId = useEditorStore.getState().createLinkedViewForZone('mesh');
    expect(meshViewId).toBeTruthy();
    useEditorStore.getState().drillOutToParent();

    render(<ViewTabsBar />);

    const trigger = screen.getByTestId('view-subviews-trigger-main');
    expect(trigger).toBeInTheDocument();
    fireEvent.click(trigger);

    const popover = screen.getByTestId('view-subviews-popover');
    expect(popover).toBeInTheDocument();
    expect(popover).toHaveTextContent('Node: Orders Service');
    expect(popover).toHaveTextContent('Zone: Services Mesh');
    expect(popover).toHaveTextContent('Orders Worker');

    // Hovering a node-linked sub-view highlights its parent node on the canvas.
    const ordersItem = screen.getByTestId(`view-subview-item-${ordersViewId}`);
    fireEvent.mouseEnter(ordersItem);
    expect(useEditorStore.getState().hoveredNodeId).toBe('orders');
    fireEvent.mouseLeave(ordersItem);
    expect(useEditorStore.getState().hoveredNodeId).toBeNull();

    // Clicking a 2nd-level nested view jumps straight into it with a zoom-in transition.
    fireEvent.click(screen.getByTestId(`view-subview-item-${workerViewId}`));
    expect(useEditorStore.getState().activeViewId).toBe(workerViewId);
    expect(useEditorStore.getState().viewTransition?.direction).toBe('in');
    expect(screen.queryByTestId('view-subviews-popover')).not.toBeInTheDocument();
  });
});
