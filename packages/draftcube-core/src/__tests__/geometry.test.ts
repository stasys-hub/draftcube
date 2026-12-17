import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TILE_SIZE,
  getBoundsSize,
  getDiagramBounds,
  getTileBounds,
  isoToScreen,
  isTileInsideZone,
  normalizeBounds,
  screenToIso
} from '../geometry.js';
import type { DiagramView } from '../schema/diagram.js';

describe('geometry', () => {
  it('round-trips isoToScreen and screenToIso across positive, zero, and negative coordinates', () => {
    const samples = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 5, y: 8 },
      { x: -3, y: 7 },
      { x: 12, y: -9 },
      { x: -11, y: -15 }
    ];

    for (const tile of samples) {
      const screen = isoToScreen(tile);
      const back = screenToIso(screen);
      expect(back).toEqual(tile);
    }
  });

  it('supports custom tile sizes and avoids -0', () => {
    const origin = screenToIso(isoToScreen({ x: 0, y: 0 }, 80), 80);
    expect(Object.is(origin.x, -0)).toBe(false);
    expect(Object.is(origin.y, -0)).toBe(false);

    const tile = { x: -4, y: 6 };
    expect(screenToIso(isoToScreen(tile, 64), 64)).toEqual(tile);
    expect(isoToScreen({ x: 1, y: 0 }, DEFAULT_TILE_SIZE)).toEqual({ x: 50, y: 25 });
  });

  it('normalizes corners and computes tile bounds and grid size', () => {
    expect(normalizeBounds({ x: 8, y: -2 }, { x: 2, y: 5 })).toEqual({
      from: { x: 2, y: -2 },
      to: { x: 8, y: 5 }
    });

    expect(getTileBounds([])).toBeNull();

    const bounds = getTileBounds([
      { x: -3, y: 4 },
      { x: 5, y: -1 },
      { x: 0, y: 2 }
    ]);
    expect(bounds).toEqual({ minX: -3, minY: -1, maxX: 5, maxY: 4 });
    if (bounds) {
      expect(getBoundsSize(bounds)).toEqual({ width: 9, height: 6 });
    }
  });

  it('computes getDiagramBounds across nodes, zones, connector waypoints, and text boxes', () => {
    const emptyView: DiagramView = {
      id: 'empty',
      name: 'Empty',
      items: [],
      zones: [],
      connectors: [],
      textBoxes: []
    };
    expect(getDiagramBounds(emptyView)).toBeNull();

    const view: DiagramView = {
      id: 'main',
      name: 'Main',
      items: [{ id: 'n1', tile: { x: 2, y: 3 } }],
      zones: [{ id: 'z1', from: { x: 10, y: 1 }, to: { x: -4, y: 8 } }],
      connectors: [
        {
          id: 'c1',
          width: 10,
          style: 'SOLID',
          direction: 'FORWARD',
          anchors: [
            { id: 'a1', ref: { item: 'n1' } },
            { id: 'a2', ref: { tile: { x: 14, y: -5 } } },
            { id: 'a3', ref: { item: 'n1' } }
          ]
        }
      ],
      textBoxes: [
        { id: 'tb1', tile: { x: 0, y: 12 }, content: 'Note', fontSize: 16, orientation: 'X' }
      ]
    };

    expect(getDiagramBounds(view)).toEqual({
      minX: -4,
      minY: -5,
      maxX: 14,
      maxY: 12
    });
  });

  it('checks inclusive zone containment even when zone corners are unnormalized', () => {
    const zone = { id: 'z1', from: { x: 5, y: 6 }, to: { x: 1, y: 2 } };
    expect(isTileInsideZone({ x: 3, y: 4 }, zone)).toBe(true);
    expect(isTileInsideZone({ x: 1, y: 2 }, zone)).toBe(true);
    expect(isTileInsideZone({ x: 5, y: 6 }, zone)).toBe(true);
    expect(isTileInsideZone({ x: 0, y: 4 }, zone)).toBe(false);
    expect(isTileInsideZone({ x: 3, y: 7 }, zone)).toBe(false);
  });
});
