import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  applyCommands,
  createEmptyDiagram,
  getChildViews,
  getViewBreadcrumbs,
  getViewDepth,
  inferViewTransitionDirection,
  validateDiagram,
  wouldCreateViewCycle
} from '../index.js';

describe('Hierarchical drill-down views (ADR-0013)', () => {
  it('computes breadcrumbs, child views, depth, and transition directions cleanly', () => {
    const base = createEmptyDiagram('C4 Platform');
    const { document } = applyCommands(base, [
      {
        type: 'upsertView',
        id: 'services',
        name: 'Services Mesh',
        parentViewId: 'main'
      },
      {
        type: 'upsertView',
        id: 'orders',
        name: 'Orders Internals',
        parentViewId: 'services'
      },
      {
        type: 'upsertView',
        id: 'billing',
        name: 'Billing Internals',
        parentViewId: 'services'
      },
      {
        type: 'upsertView',
        id: 'deployment',
        name: 'Deployment'
      }
    ]);

    expect(getViewBreadcrumbs(document.views, 'orders').map((v) => v.id)).toEqual([
      'main',
      'services',
      'orders'
    ]);
    expect(getViewDepth(document.views, 'main')).toBe(0);
    expect(getViewDepth(document.views, 'services')).toBe(1);
    expect(getViewDepth(document.views, 'orders')).toBe(2);

    expect(getChildViews(document.views).map((v) => v.id)).toEqual(['main', 'deployment']);
    expect(getChildViews(document.views, 'services').map((v) => v.id)).toEqual([
      'orders',
      'billing'
    ]);

    expect(inferViewTransitionDirection(document.views, 'main', 'services')).toBe('in');
    expect(inferViewTransitionDirection(document.views, 'main', 'orders')).toBe('in');
    expect(inferViewTransitionDirection(document.views, 'orders', 'main')).toBe('out');
    expect(inferViewTransitionDirection(document.views, 'orders', 'billing')).toBe('lateral');
    expect(inferViewTransitionDirection(document.views, 'main', 'deployment')).toBe('lateral');

    expect(wouldCreateViewCycle(document.views, 'main', 'orders')).toBe(true);
    expect(wouldCreateViewCycle(document.views, 'orders', 'orders')).toBe(true);
    expect(wouldCreateViewCycle(document.views, 'billing', 'deployment')).toBe(false);
  });

  it('preserves linkedViewId on node/zone edits, clears on null, and cleans up on removeView', () => {
    const base = createEmptyDiagram('Drill-down Commands');
    const { document: step1 } = applyCommands(base, [
      { type: 'upsertView', id: 'child-1', name: 'Orders Detail', parentViewId: 'main' },
      { type: 'upsertView', id: 'grandchild-1', name: 'Worker Detail', parentViewId: 'child-1' },
      {
        type: 'upsertNode',
        viewId: 'main',
        id: 'orders-svc',
        name: 'Orders Service',
        tile: { x: 2, y: 2 },
        linkedViewId: 'child-1'
      },
      {
        type: 'upsertZone',
        viewId: 'main',
        id: 'mesh-zone',
        from: { x: 1, y: 1 },
        to: { x: 4, y: 4 },
        label: 'Services Mesh',
        linkedViewId: 'child-1'
      }
    ]);

    expect(step1.views[0]?.items[0]?.linkedViewId).toBe('child-1');
    expect(step1.views[0]?.zones[0]?.linkedViewId).toBe('child-1');
    expect(validateDiagram(step1)).toEqual([]);

    // Moving / renaming without passing linkedViewId preserves the existing link.
    const { document: step2 } = applyCommands(step1, [
      {
        type: 'upsertNode',
        viewId: 'main',
        id: 'orders-svc',
        name: 'Orders Service v2',
        tile: { x: 3, y: 2 }
      },
      {
        type: 'upsertZone',
        viewId: 'main',
        id: 'mesh-zone',
        from: { x: 1, y: 1 },
        to: { x: 5, y: 5 },
        label: 'Services Mesh v2'
      }
    ]);
    expect(step2.views[0]?.items[0]?.linkedViewId).toBe('child-1');
    expect(step2.views[0]?.zones[0]?.linkedViewId).toBe('child-1');

    // Removing the linked child view clears element links and promotes grandchild to main.
    const { document: step3 } = applyCommand(step2, { type: 'removeView', id: 'child-1' });
    expect(step3.views[0]?.items[0]?.linkedViewId).toBeUndefined();
    expect(step3.views[0]?.zones[0]?.linkedViewId).toBeUndefined();
    const promoted = step3.views.find((v) => v.id === 'grandchild-1');
    expect(promoted?.parentViewId).toBe('main');
    expect(validateDiagram(step3)).toEqual([]);

    // Explicit null clears a link cleanly.
    const { document: step4 } = applyCommand(step2, {
      type: 'upsertNode',
      viewId: 'main',
      id: 'orders-svc',
      name: 'Orders Service v2',
      tile: { x: 3, y: 2 },
      linkedViewId: null
    });
    expect(step4.views[0]?.items[0]?.linkedViewId).toBeUndefined();
  });

  it('rejects hierarchy cycles and self-links in commands and flags them in validateDiagram', () => {
    const base = createEmptyDiagram('Cycle Safety');
    const { document: withChild } = applyCommand(base, {
      type: 'upsertView',
      id: 'child',
      name: 'Child',
      parentViewId: 'main'
    });

    expect(() =>
      applyCommand(withChild, {
        type: 'upsertView',
        id: 'main',
        name: 'Main',
        parentViewId: 'child'
      })
    ).toThrow(/cycle/i);

    expect(() =>
      applyCommand(withChild, {
        type: 'upsertNode',
        viewId: 'main',
        id: 'gw',
        name: 'Gateway',
        tile: { x: 0, y: 0 },
        linkedViewId: 'main'
      })
    ).toThrow(/own view/i);

    // Manually construct corrupted documents to verify validateDiagram catches every invariant.
    const corrupted = structuredClone(withChild);
    const mainView = corrupted.views[0];
    if (!mainView) {
      throw new Error('Expected main view');
    }
    mainView.parentViewId = 'child'; // main <-> child cycle
    corrupted.items.push({ id: 'n1', name: 'Node 1', icon: 'core:server' });
    mainView.items.push({ id: 'n1', tile: { x: 0, y: 0 }, linkedViewId: 'ghost-view' });
    mainView.zones.push({
      id: 'z1',
      from: { x: 0, y: 0 },
      to: { x: 1, y: 1 },
      linkedViewId: 'main'
    });

    const issues = validateDiagram(corrupted);
    const codes = issues.map((issue) => issue.code);
    expect(codes).toContain('VIEW_HIERARCHY_CYCLE');
    expect(codes).toContain('MISSING_LINKED_VIEW');
    expect(codes).toContain('SELF_LINKED_VIEW');

    // Breadcrumb helper still terminates cleanly even on corrupted cyclic documents.
    expect(getViewBreadcrumbs(corrupted.views, 'child').length).toBeLessThanOrEqual(2);
  });
});
