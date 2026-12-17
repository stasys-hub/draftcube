import type { DiagramView } from '@draftcube/core';
import { describe, expect, it } from 'vitest';
import { computeRevealPlan } from '../presentationModel';

const sampleView: DiagramView = {
  id: 'main',
  name: 'Main Topology',
  zones: [{ id: 'z1', from: { x: 0, y: 0 }, to: { x: 4, y: 4 }, label: 'VPC' }],
  items: [
    { id: 'n-back', tile: { x: 0, y: 0 } },
    { id: 'n-front', tile: { x: 3, y: 2 } },
    { id: 'n-mid', tile: { x: 1, y: 1 } }
  ],
  connectors: [
    {
      id: 'c-1',
      anchors: [
        { id: 'a1', ref: { item: 'n-back' } },
        { id: 'a2', ref: { item: 'n-mid' } }
      ],
      width: 10,
      style: 'SOLID',
      direction: 'FORWARD',
      animated: true
    },
    {
      id: 'c-2',
      anchors: [
        { id: 'a3', ref: { item: 'n-mid' } },
        { id: 'a4', ref: { item: 'n-front' } }
      ],
      width: 10,
      style: 'DASHED',
      direction: 'FORWARD'
    }
  ],
  textBoxes: [{ id: 'tb-1', tile: { x: 0, y: 4 }, content: 'Note', fontSize: 16, orientation: 'X' }]
};

describe('computeRevealPlan', () => {
  it('stages zones, depth-sorted nodes with ready connectors, and text boxes in order', () => {
    const plan = computeRevealPlan(sampleView);
    // 1 (zones) + 3 (nodes) + 1 (text boxes) = 5 stages
    expect(plan.totalStages).toBe(5);

    const step1 = plan.getVisibleElements(1);
    expect(Array.from(step1.zoneIds)).toEqual(['z1']);
    expect(step1.nodeIds.size).toBe(0);
    expect(step1.connectorIds.size).toBe(0);
    expect(step1.textBoxIds.size).toBe(0);

    const step2 = plan.getVisibleElements(2);
    expect(Array.from(step2.nodeIds)).toEqual(['n-back']);
    expect(step2.connectorIds.size).toBe(0);

    const step3 = plan.getVisibleElements(3);
    expect(Array.from(step3.nodeIds)).toEqual(['n-back', 'n-mid']);
    // Connector c-1 appears as soon as both endpoints (n-back and n-mid) are visible.
    expect(Array.from(step3.connectorIds)).toEqual(['c-1']);

    const step4 = plan.getVisibleElements(4);
    expect(Array.from(step4.nodeIds)).toEqual(['n-back', 'n-mid', 'n-front']);
    expect(Array.from(step4.connectorIds)).toEqual(['c-1', 'c-2']);
    expect(step4.textBoxIds.size).toBe(0);

    const step5 = plan.getVisibleElements(5);
    expect(Array.from(step5.textBoxIds)).toEqual(['tb-1']);
  });

  it('returns at least 1 stage for an empty view and clamps out-of-range step numbers', () => {
    const emptyPlan = computeRevealPlan({
      id: 'empty',
      name: 'Empty',
      items: [],
      zones: [],
      connectors: [],
      textBoxes: []
    });
    expect(emptyPlan.totalStages).toBe(1);
    const vis = emptyPlan.getVisibleElements(99);
    expect(vis.nodeIds.size).toBe(0);
  });
});
