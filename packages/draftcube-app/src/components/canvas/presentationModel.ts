import type { DiagramView, ViewNode } from '@draftcube/core';

/** Element visibility mask for a given progressive reveal step in presentation mode. */
export interface RevealVisibility {
  zoneIds: ReadonlySet<string>;
  nodeIds: ReadonlySet<string>;
  connectorIds: ReadonlySet<string>;
  textBoxIds: ReadonlySet<string>;
}

/** Precomputed progressive reveal plan for a single diagram view. */
export interface PresentationRevealPlan {
  /** Total number of reveal steps (`>= 1`). */
  totalStages: number;
  /** Computes visible element IDs for a 1-based `step` clamped to `[1, totalStages]`. */
  getVisibleElements: (step: number) => RevealVisibility;
}

const sortNodesByDepth = (nodes: readonly ViewNode[]): ViewNode[] =>
  [...nodes].sort((a, b) => {
    const depthDiff = a.tile.x + a.tile.y - (b.tile.x + b.tile.y);
    if (depthDiff !== 0) return depthDiff;
    if (a.tile.x !== b.tile.x) return a.tile.x - b.tile.x;
    return a.id.localeCompare(b.id);
  });

/**
 * Computes a deterministic progressive reveal sequence for a diagram view:
 * 1. Zones (spatial context)
 * 2. Depth-sorted nodes revealed one-by-one alongside connectors whose endpoints are both visible
 * 3. Text box annotations
 *
 * @param view - Active diagram view to stage for progressive reveal.
 * @returns Reveal plan with total stage count and step-to-visibility resolver.
 */
export const computeRevealPlan = (view: DiagramView): PresentationRevealPlan => {
  const stages: Array<{
    zoneIds?: string[];
    nodeIds?: string[];
    textBoxIds?: string[];
  }> = [];

  if (view.zones.length > 0) {
    stages.push({ zoneIds: view.zones.map((z) => z.id) });
  }

  for (const node of sortNodesByDepth(view.items)) {
    stages.push({ nodeIds: [node.id] });
  }

  if (view.textBoxes.length > 0) {
    stages.push({ textBoxIds: view.textBoxes.map((tb) => tb.id) });
  }

  const totalStages = Math.max(1, stages.length);

  const getVisibleElements = (rawStep: number): RevealVisibility => {
    const clampedStep = Math.max(1, Math.min(totalStages, Math.floor(rawStep)));
    const zoneIds = new Set<string>();
    const nodeIds = new Set<string>();
    const textBoxIds = new Set<string>();

    for (let i = 0; i < Math.min(clampedStep, stages.length); i += 1) {
      const stage = stages[i];
      if (!stage) continue;
      for (const id of stage.zoneIds ?? []) zoneIds.add(id);
      for (const id of stage.nodeIds ?? []) nodeIds.add(id);
      for (const id of stage.textBoxIds ?? []) textBoxIds.add(id);
    }

    const connectorIds = new Set<string>();
    const viewNodeIds = new Set(view.items.map((node) => node.id));
    for (const connector of view.connectors) {
      const referencedNodeIds = connector.anchors
        .map((anchor) => anchor.ref.item)
        .filter((id): id is string => typeof id === 'string' && viewNodeIds.has(id));

      if (referencedNodeIds.length === 0) {
        if (clampedStep >= totalStages) {
          connectorIds.add(connector.id);
        }
        continue;
      }

      if (referencedNodeIds.every((id) => nodeIds.has(id))) {
        connectorIds.add(connector.id);
      }
    }

    return { zoneIds, nodeIds, connectorIds, textBoxIds };
  };

  return { totalStages, getVisibleElements };
};
