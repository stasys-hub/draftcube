import { describe, expect, it } from 'vitest';
import { applyCommand, applyCommands } from '../commands.js';
import { isTileInsideZone, normalizeBounds } from '../geometry.js';
import { autoLayout, placeInZone, placeRelativeTo } from '../layout.js';
import { tileKey } from '../pathfinder.js';
import { createEmptyDiagram, type DiagramDocument } from '../schema/diagram.js';

const assertZeroNodeCollisions = (doc: DiagramDocument): void => {
  const view = doc.views[0];
  expect(view).toBeDefined();
  if (!view) return;
  const seen = new Set<string>();
  for (const node of view.items) {
    const key = tileKey(node.tile);
    expect(seen.has(key)).toBe(false);
    seen.add(key);
  }
};

describe('layout engine', () => {
  it('placeInZone prefers interior tiles with 1-tile padding, falls back to edges, and expands when full', () => {
    let { document } = applyCommands(createEmptyDiagram('Zone Placement'), [
      { type: 'upsertZone', id: 'z1', from: { x: 0, y: 0 }, to: { x: 3, y: 3 } }
    ]);

    const first = placeInZone(document, 'z1');
    // Interior of 0..3 x 0..3 is 1..2 x 1..2
    expect(first).toEqual({ x: 1, y: 1 });
    document = applyCommand(document, {
      type: 'upsertNode',
      id: 'n1',
      name: 'N1',
      tile: first
    }).document;

    const second = placeInZone(document, 'z1');
    expect(second).toEqual({ x: 2, y: 1 });

    // Fill a tiny 2x2 zone completely (no interior) and verify edge + expansion
    let { document: smallDoc } = applyCommands(createEmptyDiagram('Tiny Zone'), [
      { type: 'upsertZone', id: 'tiny', from: { x: 0, y: 0 }, to: { x: 1, y: 1 } }
    ]);

    const placedTiles: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const tile = placeInZone(smallDoc, 'tiny');
      const key = tileKey(tile);
      expect(placedTiles).not.toContain(key);
      placedTiles.push(key);
      smallDoc = applyCommand(smallDoc, {
        type: 'upsertNode',
        id: `m${i}`,
        name: `M${i}`,
        tile
      }).document;
    }
    assertZeroNodeCollisions(smallDoc);
  });

  it('placeRelativeTo places collision-free tiles in all 4 cardinal directions with configurable gap', () => {
    const { document } = applyCommands(createEmptyDiagram('Relative'), [
      { type: 'upsertNode', id: 'center', name: 'Center', tile: { x: 5, y: 5 } },
      { type: 'upsertNode', id: 'blocker', name: 'Blocker', tile: { x: 7, y: 5 } }
    ]);

    expect(placeRelativeTo(document, 'center', 'north', 2)).toEqual({ x: 5, y: 3 });
    expect(placeRelativeTo(document, 'center', 'south', 3)).toEqual({ x: 5, y: 8 });
    expect(placeRelativeTo(document, 'center', 'west', 2)).toEqual({ x: 3, y: 5 });
    // (7, 5) is blocked, so east with gap=2 advances to (8, 5)
    expect(placeRelativeTo(document, 'center', 'east', 2)).toEqual({ x: 8, y: 5 });
  });

  it('autoLayout layered places topological layers left-to-right and breaks cycles gracefully', () => {
    const { document } = applyCommands(createEmptyDiagram('Layered'), [
      { type: 'upsertNode', id: 'client', name: 'Client', tile: { x: 0, y: 0 } },
      { type: 'upsertNode', id: 'api', name: 'API', tile: { x: 0, y: 1 } },
      { type: 'upsertNode', id: 'worker', name: 'Worker', tile: { x: 0, y: 2 } },
      { type: 'upsertNode', id: 'db', name: 'DB', tile: { x: 0, y: 3 } },
      { type: 'connectNodes', id: 'c1', sourceItemId: 'client', targetItemId: 'api' },
      { type: 'connectNodes', id: 'c2', sourceItemId: 'api', targetItemId: 'db' },
      { type: 'connectNodes', id: 'c3', sourceItemId: 'api', targetItemId: 'worker' },
      // Cycle back edge: worker -> api
      { type: 'connectNodes', id: 'c4', sourceItemId: 'worker', targetItemId: 'api' }
    ]);

    const laidOut = autoLayout(document, 'main', 'layered');
    assertZeroNodeCollisions(laidOut);

    const pos = new Map(laidOut.views[0]?.items.map((i) => [i.id, i.tile]));
    const clientX = pos.get('client')?.x ?? -1;
    const apiX = pos.get('api')?.x ?? -1;
    const dbX = pos.get('db')?.x ?? -1;
    const workerX = pos.get('worker')?.x ?? -1;

    expect(clientX).toBeLessThan(apiX);
    expect(apiX).toBeLessThan(dbX);
    expect(apiX).toBeLessThan(workerX);
  });

  it('autoLayout grid produces compact collision-free packing', () => {
    const { document } = applyCommands(createEmptyDiagram('Grid'), [
      { type: 'upsertNode', id: 'n1', name: '1', tile: { x: 10, y: 10 } },
      { type: 'upsertNode', id: 'n2', name: '2', tile: { x: 11, y: 10 } },
      { type: 'upsertNode', id: 'n3', name: '3', tile: { x: 12, y: 10 } },
      { type: 'upsertNode', id: 'n4', name: '4', tile: { x: 13, y: 10 } },
      { type: 'upsertNode', id: 'n5', name: '5', tile: { x: 14, y: 10 } }
    ]);

    const laidOut = autoLayout(document, undefined, 'grid');
    assertZeroNodeCollisions(laidOut);
    expect(laidOut.views[0]?.items).toHaveLength(5);
  });

  it('autoLayout zone-grouped preserves membership, auto-resizes zones with 1-tile padding, and separates unzoned nodes', () => {
    const { document } = applyCommands(createEmptyDiagram('Zone Grouped'), [
      { type: 'upsertZone', id: 'z1', from: { x: 0, y: 0 }, to: { x: 10, y: 10 }, label: 'Zone 1' },
      { type: 'upsertZone', id: 'z2', from: { x: 2, y: 2 }, to: { x: 8, y: 8 }, label: 'Zone 2' },
      { type: 'upsertNode', id: 'a1', name: 'A1', tile: { x: 1, y: 1 } }, // in z1 only
      { type: 'upsertNode', id: 'a2', name: 'A2', tile: { x: 1, y: 5 } }, // in z1 only
      { type: 'upsertNode', id: 'b1', name: 'B1', tile: { x: 4, y: 4 } }, // in z2 (smaller overlapping zone)
      { type: 'upsertNode', id: 'u1', name: 'Unzoned', tile: { x: 20, y: 20 } }
    ]);

    const laidOut = autoLayout(document, 'main', 'zone-grouped');
    assertZeroNodeCollisions(laidOut);

    const view = laidOut.views[0];
    expect(view).toBeDefined();
    if (!view) return;

    const z1 = view.zones.find((z) => z.id === 'z1');
    const z2 = view.zones.find((z) => z.id === 'z2');
    const a1 = view.items.find((n) => n.id === 'a1');
    const a2 = view.items.find((n) => n.id === 'a2');
    const b1 = view.items.find((n) => n.id === 'b1');
    const u1 = view.items.find((n) => n.id === 'u1');

    expect(z1 && z2 && a1 && a2 && b1 && u1).toBeDefined();
    if (!z1 || !z2 || !a1 || !a2 || !b1 || !u1) return;

    // Membership preserved
    expect(isTileInsideZone(a1.tile, z1)).toBe(true);
    expect(isTileInsideZone(a2.tile, z1)).toBe(true);
    expect(isTileInsideZone(b1.tile, z2)).toBe(true);

    // Unzoned node remains outside all zones
    expect(isTileInsideZone(u1.tile, z1)).toBe(false);
    expect(isTileInsideZone(u1.tile, z2)).toBe(false);

    // Zones do not overlap
    const n1 = normalizeBounds(z1.from, z1.to);
    const n2 = normalizeBounds(z2.from, z2.to);
    const zonesOverlap =
      n1.from.x <= n2.to.x && n1.to.x >= n2.from.x && n1.from.y <= n2.to.y && n1.to.y >= n2.from.y;
    expect(zonesOverlap).toBe(false);

    // Tight 1-tile padding around member nodes
    expect(b1.tile.x - n2.from.x).toBe(1);
    expect(n2.to.x - b1.tile.x).toBe(1);
    expect(b1.tile.y - n2.from.y).toBe(1);
    expect(n2.to.y - b1.tile.y).toBe(1);
  });
});
