import type { DiagramView } from './schema/diagram.js';

/** Semantic transition direction when navigating between two diagram views. */
export type ViewTransitionDirection = 'in' | 'out' | 'lateral';

/**
 * Returns the ordered breadcrumb trail from the top-most root view down to `viewId`.
 * Guards against corrupted cycles in `parentViewId` references so traversal always terminates.
 *
 * @param views - All views in the diagram document.
 * @param viewId - Target view ID.
 * @returns Ordered array `[rootView, ..., targetView]`, or `[]` if `viewId` does not exist.
 */
export const getViewBreadcrumbs = (
  views: readonly DiagramView[],
  viewId: string
): DiagramView[] => {
  const byId = new Map<string, DiagramView>(views.map((view) => [view.id, view]));
  const trail: DiagramView[] = [];
  const visited = new Set<string>();
  let current = byId.get(viewId);

  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    trail.push(current);
    current = current.parentViewId ? byId.get(current.parentViewId) : undefined;
  }

  return trail.reverse();
};

/**
 * Returns all direct child views whose `parentViewId` matches `parentViewId`.
 *
 * @param views - All views in the diagram document.
 * @param parentViewId - Parent view ID (or `undefined` for top-level root views).
 * @returns Direct child views preserving document order.
 */
export const getChildViews = (
  views: readonly DiagramView[],
  parentViewId?: string
): DiagramView[] => {
  const viewIds = new Set(views.map((view) => view.id));
  if (!parentViewId) {
    return views.filter((view) => !view.parentViewId || !viewIds.has(view.parentViewId));
  }
  return views.filter((view) => view.parentViewId === parentViewId);
};

/**
 * Returns the nesting depth of a view (`0` for root views, `1` for direct children, etc.).
 *
 * @param views - All views in the diagram document.
 * @param viewId - Target view ID.
 * @returns Zero-based nesting depth.
 */
export const getViewDepth = (views: readonly DiagramView[], viewId: string): number => {
  const trail = getViewBreadcrumbs(views, viewId);
  return Math.max(0, trail.length - 1);
};

/**
 * Checks whether assigning `candidateParentId` as the parent of `viewId` would introduce a cycle
 * (including self-parenting).
 *
 * @param views - All views in the diagram document.
 * @param viewId - View whose parent is being updated.
 * @param candidateParentId - Proposed `parentViewId`.
 * @returns `true` if setting this parent would create a cycle.
 */
export const wouldCreateViewCycle = (
  views: readonly DiagramView[],
  viewId: string,
  candidateParentId: string
): boolean => {
  if (viewId === candidateParentId) {
    return true;
  }
  const byId = new Map<string, DiagramView>(views.map((view) => [view.id, view]));
  const visited = new Set<string>([viewId]);
  let cursor = byId.get(candidateParentId);

  while (cursor) {
    if (visited.has(cursor.id)) {
      return true;
    }
    visited.add(cursor.id);
    cursor = cursor.parentViewId ? byId.get(cursor.parentViewId) : undefined;
  }

  return false;
};

/**
 * Infers whether switching from `fromViewId` to `toViewId` represents drilling deeper (`'in'`),
 * zooming back out to an ancestor (`'out'`), or switching laterally between unrelated/sibling views.
 *
 * @param views - All views in the diagram document.
 * @param fromViewId - Currently active view ID.
 * @param toViewId - Destination view ID.
 * @returns Inferred semantic transition direction.
 */
export const inferViewTransitionDirection = (
  views: readonly DiagramView[],
  fromViewId: string,
  toViewId: string
): ViewTransitionDirection => {
  if (fromViewId === toViewId) {
    return 'lateral';
  }

  const fromTrail = getViewBreadcrumbs(views, fromViewId);
  const toTrail = getViewBreadcrumbs(views, toViewId);

  if (toTrail.some((view) => view.id === fromViewId)) {
    return 'in';
  }
  if (fromTrail.some((view) => view.id === toViewId)) {
    return 'out';
  }

  const fromView = views.find((view) => view.id === fromViewId);
  if (fromView) {
    const linkedFromSource =
      fromView.items.some((item) => item.linkedViewId === toViewId) ||
      fromView.zones.some((zone) => zone.linkedViewId === toViewId);
    if (linkedFromSource) {
      return 'in';
    }
  }

  const toView = views.find((view) => view.id === toViewId);
  if (toView) {
    const linkedFromTarget =
      toView.items.some((item) => item.linkedViewId === fromViewId) ||
      toView.zones.some((zone) => zone.linkedViewId === fromViewId);
    if (linkedFromTarget) {
      return 'out';
    }
  }

  return 'lateral';
};
