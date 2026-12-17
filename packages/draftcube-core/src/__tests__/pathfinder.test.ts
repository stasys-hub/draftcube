import { describe, expect, it } from 'vitest';
import { findPath, tileKey } from '../pathfinder.js';
import type { Coords } from '../schema/diagram.js';

const pathCost = (path: readonly Coords[]): number => {
  let cost = 0;
  for (let i = 1; i < path.length; i += 1) {
    const prev = path[i - 1];
    const curr = path[i];
    if (!prev || !curr) continue;
    const dx = Math.abs(curr.x - prev.x);
    const dy = Math.abs(curr.y - prev.y);
    cost += dx === 1 && dy === 1 ? Math.SQRT2 : 1;
  }
  return cost;
};

describe('pathfinder (8-directional A*)', () => {
  it('returns single-tile path when start equals goal', () => {
    const path = findPath({
      gridSize: { width: 5, height: 5 },
      from: { x: 2, y: 3 },
      to: { x: 2, y: 3 }
    });
    expect(path).toEqual([{ x: 2, y: 3 }]);
  });

  it('finds an optimal diagonal path in open space', () => {
    const path = findPath({
      gridSize: { width: 6, height: 6 },
      from: { x: 0, y: 0 },
      to: { x: 4, y: 4 }
    });
    expect(path).toHaveLength(5);
    expect(path[0]).toEqual({ x: 0, y: 0 });
    expect(path[path.length - 1]).toEqual({ x: 4, y: 4 });
    expect(pathCost(path)).toBeCloseTo(4 * Math.SQRT2, 6);
  });

  it('routes cleanly around blocked obstacles without stepping on them', () => {
    const blocked = new Set([
      tileKey({ x: 2, y: 0 }),
      tileKey({ x: 2, y: 1 }),
      tileKey({ x: 2, y: 2 }),
      tileKey({ x: 2, y: 3 })
    ]);
    const path = findPath({
      gridSize: { width: 6, height: 6 },
      from: { x: 0, y: 1 },
      to: { x: 4, y: 1 },
      blocked
    });

    expect(path.length).toBeGreaterThan(0);
    expect(path[0]).toEqual({ x: 0, y: 1 });
    expect(path[path.length - 1]).toEqual({ x: 4, y: 1 });

    for (const step of path) {
      expect(blocked.has(tileKey(step))).toBe(false);
    }

    // Optimal route skirts just below (2,3) via (2,4)
    expect(pathCost(path)).toBeCloseTo(2 + 4 * Math.SQRT2, 5);
  });

  it('prevents squeezing through solid diagonal walls and returns [] when unreachable', () => {
    const wall = new Set([
      tileKey({ x: 2, y: 0 }),
      tileKey({ x: 1, y: 1 }),
      tileKey({ x: 0, y: 2 })
    ]);
    const path = findPath({
      gridSize: { width: 3, height: 3 },
      from: { x: 0, y: 0 },
      to: { x: 2, y: 2 },
      blocked: wall
    });
    expect(path).toEqual([]);
  });

  it('returns [] when from/to is out of bounds or blocked', () => {
    expect(
      findPath({
        gridSize: { width: 5, height: 5 },
        from: { x: -1, y: 0 },
        to: { x: 2, y: 2 }
      })
    ).toEqual([]);

    expect(
      findPath({
        gridSize: { width: 5, height: 5 },
        from: { x: 0, y: 0 },
        to: { x: 5, y: 2 }
      })
    ).toEqual([]);

    expect(
      findPath({
        gridSize: { width: 0, height: 5 },
        from: { x: 0, y: 0 },
        to: { x: 0, y: 0 }
      })
    ).toEqual([]);

    expect(
      findPath({
        gridSize: { width: 5, height: 5 },
        from: { x: 0, y: 0 },
        to: { x: 4, y: 4 },
        blocked: new Set([tileKey({ x: 4, y: 4 })])
      })
    ).toEqual([]);
  });
});
