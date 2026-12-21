import type { Connector, Coords, ViewNode } from '@draftcube/core';
import { describe, expect, it } from 'vitest';
import type { ViewportState } from '@/types/editor';
import {
  type CanvasRect,
  clampZoom,
  classifyWheelGesture,
  computeZoomedViewport,
  extractConnectorRoute,
  findClosestAnchorSegmentIndex,
  getIsoDiamondPoints,
  getMarqueeIntersectingNodes,
  getPolylineMidpoint,
  MAX_ZOOM,
  MIN_ZOOM,
  normalizeMarqueeRect,
  pruneRedundantWaypoints,
  screenToTile,
  screenToWorld,
  shadeHexColor,
  simplifyCollinearPoints,
  tileToWorld,
  trimSegmentEndpoint,
  worldToScreen
} from '../canvasMath';

describe('canvasMath', () => {
  const canvasRect: CanvasRect = {
    left: 64,
    top: 48,
    width: 1200,
    height: 800
  };

  describe('screenToWorld / worldToScreen / screenToTile / tileToWorld round-trips', () => {
    const viewports: ViewportState[] = [
      { panX: 0, panY: 0, zoom: 1 },
      { panX: 180, panY: -95, zoom: 0.5 },
      { panX: -320, panY: 210, zoom: 1.75 },
      { panX: 42, panY: -17, zoom: 0.25 },
      { panX: -120, panY: -80, zoom: 3.0 }
    ];

    const tiles: Coords[] = [
      { x: 0, y: 0 },
      { x: 3, y: 2 },
      { x: -4, y: 5 },
      { x: 7, y: -3 },
      { x: -6, y: -8 }
    ];

    it('round-trips tileToWorld -> worldToScreen -> screenToTile accurately across pan and zoom levels', () => {
      for (const viewport of viewports) {
        for (const tile of tiles) {
          const world = tileToWorld(tile);
          const screen = worldToScreen(world, canvasRect, viewport);
          const clientPoint = {
            x: screen.x + canvasRect.left,
            y: screen.y + canvasRect.top
          };

          const recoveredWorld = screenToWorld(clientPoint, canvasRect, viewport);
          expect(recoveredWorld.x).toBeCloseTo(world.x, 6);
          expect(recoveredWorld.y).toBeCloseTo(world.y, 6);

          const recoveredTile = screenToTile(clientPoint, canvasRect, viewport);
          expect(recoveredTile).toEqual(tile);
        }
      }
    });

    it('respects custom tileSize during round-trips', () => {
      const viewport: ViewportState = { panX: 55, panY: -30, zoom: 1.25 };
      const tile: Coords = { x: 4, y: -2 };
      const world = tileToWorld(tile, 80);
      const screen = worldToScreen(world, canvasRect, viewport);
      const clientPoint = { x: screen.x + canvasRect.left, y: screen.y + canvasRect.top };

      expect(screenToTile(clientPoint, canvasRect, viewport, 80)).toEqual(tile);
    });
  });

  describe('computeZoomedViewport', () => {
    it('pins the world coordinate under the cursor within 1e-6 across zoom operations', () => {
      const scenarios: Array<{
        viewport: ViewportState;
        nextZoom: number;
        pointerX: number;
        pointerY: number;
      }> = [
        { viewport: { panX: 0, panY: 0, zoom: 1 }, nextZoom: 1.8, pointerX: 250, pointerY: 140 },
        {
          viewport: { panX: 140, panY: -65, zoom: 1.5 },
          nextZoom: 0.6,
          pointerX: 980,
          pointerY: 610
        },
        {
          viewport: { panX: -220, panY: 185, zoom: 0.4 },
          nextZoom: 2.75,
          pointerX: 600,
          pointerY: 400
        },
        { viewport: { panX: 35, panY: 90, zoom: 2.2 }, nextZoom: 0.25, pointerX: 12, pointerY: 790 }
      ];

      for (const { viewport, nextZoom, pointerX, pointerY } of scenarios) {
        const localRect: CanvasRect = {
          left: 0,
          top: 0,
          width: canvasRect.width,
          height: canvasRect.height
        };
        const worldBefore = screenToWorld({ x: pointerX, y: pointerY }, localRect, viewport);

        const updated = computeZoomedViewport(
          viewport,
          nextZoom,
          pointerX,
          pointerY,
          canvasRect.width,
          canvasRect.height
        );

        const worldAfter = screenToWorld({ x: pointerX, y: pointerY }, localRect, updated);
        expect(Math.abs(worldAfter.x - worldBefore.x)).toBeLessThan(1e-6);
        expect(Math.abs(worldAfter.y - worldBefore.y)).toBeLessThan(1e-6);
        expect(updated.zoom).toBeCloseTo(clampZoom(nextZoom), 10);
      }
    });

    it('clamps zoom to [MIN_ZOOM, MAX_ZOOM] while still preserving cursor anchor', () => {
      const initial: ViewportState = { panX: 50, panY: -40, zoom: 1.0 };
      const localRect: CanvasRect = { left: 0, top: 0, width: 1000, height: 600 };

      const zoomedOut = computeZoomedViewport(initial, 0.01, 300, 200, 1000, 600);
      expect(zoomedOut.zoom).toBe(MIN_ZOOM);
      const beforeOut = screenToWorld({ x: 300, y: 200 }, localRect, initial);
      const afterOut = screenToWorld({ x: 300, y: 200 }, localRect, zoomedOut);
      expect(Math.abs(afterOut.x - beforeOut.x)).toBeLessThan(1e-6);
      expect(Math.abs(afterOut.y - beforeOut.y)).toBeLessThan(1e-6);

      const zoomedIn = computeZoomedViewport(initial, 10, 750, 450, 1000, 600);
      expect(zoomedIn.zoom).toBe(MAX_ZOOM);
      const beforeIn = screenToWorld({ x: 750, y: 450 }, localRect, initial);
      const afterIn = screenToWorld({ x: 750, y: 450 }, localRect, zoomedIn);
      expect(Math.abs(afterIn.x - beforeIn.x)).toBeLessThan(1e-6);
      expect(Math.abs(afterIn.y - beforeIn.y)).toBeLessThan(1e-6);
    });
  });

  describe('getIsoDiamondPoints', () => {
    it('computes exact diamond vertices for a 1x1 zone at origin', () => {
      const [top, right, bottom, left] = getIsoDiamondPoints({ x: 0, y: 0 }, { x: 0, y: 0 }, 100);
      expect(top).toEqual({ x: 0, y: -25 });
      expect(right).toEqual({ x: 50, y: 0 });
      expect(bottom).toEqual({ x: 0, y: 25 });
      expect(left).toEqual({ x: -50, y: 0 });
    });

    it('computes exact diamond vertices for an NxM zone and normalizes inverted corners', () => {
      // Covers x in [1..3] (3 tiles), y in [0..1] (2 tiles)
      const normal = getIsoDiamondPoints({ x: 1, y: 0 }, { x: 3, y: 1 }, 100);
      const inverted = getIsoDiamondPoints({ x: 3, y: 1 }, { x: 1, y: 0 }, 100);
      expect(inverted).toEqual(normal);

      const [top, right, bottom, left] = normal;
      // top tile (1, 0) center (50, 25) -> top vertex (50, 0)
      expect(top).toEqual({ x: 50, y: 0 });
      // right tile (3, 0) center (150, 75) -> right vertex (200, 75)
      expect(right).toEqual({ x: 200, y: 75 });
      // bottom tile (3, 1) center (100, 100) -> bottom vertex (100, 125)
      expect(bottom).toEqual({ x: 100, y: 125 });
      // left tile (1, 1) center (0, 50) -> left vertex (-50, 50)
      expect(left).toEqual({ x: -50, y: 50 });
    });
  });

  describe('getMarqueeIntersectingNodes', () => {
    const nodes: ViewNode[] = [
      { id: 'n-origin', tile: { x: 0, y: 0 } },
      { id: 'n-east', tile: { x: 2, y: 0 } },
      { id: 'n-south', tile: { x: 2, y: 2 } },
      { id: 'n-far', tile: { x: 8, y: -6 } }
    ];

    it('selects nodes inside the marquee and excludes nodes outside', () => {
      const viewport: ViewportState = { panX: 0, panY: 0, zoom: 1 };
      // Canvas center is (600, 400):
      // n-origin -> (600, 400)
      // n-east   -> (700, 450)
      // n-south  -> (600, 500)
      // n-far    -> (1300, 450)
      const hits = getMarqueeIntersectingNodes(
        { startX: 580, startY: 390, endX: 720, endY: 510 },
        canvasRect,
        viewport,
        nodes
      );

      expect(hits).toEqual(['n-origin', 'n-east', 'n-south']);
    });

    it('handles inverted marquee drag rectangles (bottom-right to top-left)', () => {
      const viewport: ViewportState = { panX: 0, panY: 0, zoom: 1 };
      const hits = getMarqueeIntersectingNodes(
        { startX: 720, startY: 460, endX: 590, endY: 395 },
        canvasRect,
        viewport,
        nodes
      );

      expect(hits).toEqual(['n-origin', 'n-east']);
    });

    it('accounts for active viewport pan and zoom', () => {
      const viewport: ViewportState = { panX: -100, panY: 50, zoom: 1.5 };
      const targetScreen = worldToScreen(tileToWorld({ x: 2, y: 2 }), canvasRect, viewport);
      const hits = getMarqueeIntersectingNodes(
        {
          startX: targetScreen.x - 10,
          startY: targetScreen.y - 10,
          endX: targetScreen.x + 10,
          endY: targetScreen.y + 10
        },
        canvasRect,
        viewport,
        nodes
      );

      expect(hits).toEqual(['n-south']);
    });
  });

  describe('auxiliary geometry helpers', () => {
    it('normalizes marquee rectangles cleanly', () => {
      expect(normalizeMarqueeRect({ startX: 300, startY: 200, endX: 100, endY: 50 })).toEqual({
        left: 100,
        top: 50,
        right: 300,
        bottom: 200,
        width: 200,
        height: 150
      });
    });

    it('simplifies collinear points while keeping corners', () => {
      const simplified = simplifyCollinearPoints([
        { x: 0, y: 0 },
        { x: 50, y: 25 },
        { x: 100, y: 50 },
        { x: 100, y: 100 }
      ]);
      expect(simplified).toEqual([
        { x: 0, y: 0 },
        { x: 100, y: 50 },
        { x: 100, y: 100 }
      ]);
    });

    it('computes polyline midpoint and trims endpoints safely', () => {
      const mid = getPolylineMidpoint([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 }
      ]);
      expect(mid).toEqual({ x: 100, y: 0 });

      const trimmed = trimSegmentEndpoint({ x: 0, y: 0 }, { x: 100, y: 0 }, 20);
      expect(trimmed.x).toBeCloseTo(80, 6);
      expect(trimmed.y).toBeCloseTo(0, 6);
    });

    it('shades hex colors and passes through CSS variables unchanged', () => {
      expect(shadeHexColor('#804020', 0.5)).toBe('#402010');
      expect(shadeHexColor('var(--accent)', 0.5)).toBe('var(--accent)');
    });
  });

  describe('connector path editing helpers', () => {
    it('finds the closest anchor-to-anchor segment index for a world point', () => {
      const anchors = [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 200, y: 100 }
      ];

      expect(findClosestAnchorSegmentIndex({ x: 40, y: 8 }, anchors)).toBe(0);
      expect(findClosestAnchorSegmentIndex({ x: 96, y: 55 }, anchors)).toBe(1);
      expect(findClosestAnchorSegmentIndex({ x: 165, y: 92 }, anchors)).toBe(2);
      expect(findClosestAnchorSegmentIndex({ x: 10, y: 10 }, [{ x: 0, y: 0 }])).toBe(0);
    });

    it('extracts editable endpoints and waypoints for item-to-item connectors', () => {
      const editableConnector: Connector = {
        id: 'conn-1',
        anchors: [
          { id: 'a0', ref: { item: 'node-a' } },
          { id: 'a1', ref: { tile: { x: 1, y: 2 } } },
          { id: 'a2', ref: { item: 'node-b' } }
        ],
        width: 10,
        style: 'SOLID',
        direction: 'FORWARD'
      };
      expect(extractConnectorRoute(editableConnector)).toEqual({
        sourceItemId: 'node-a',
        targetItemId: 'node-b',
        waypoints: [{ x: 1, y: 2 }]
      });

      const tileAnchoredConnector: Connector = {
        id: 'conn-2',
        anchors: [
          { id: 'a0', ref: { tile: { x: 0, y: 0 } } },
          { id: 'a1', ref: { item: 'node-b' } }
        ],
        width: 10,
        style: 'SOLID',
        direction: 'FORWARD'
      };
      expect(extractConnectorRoute(tileAnchoredConnector)).toBeNull();
    });

    it('prunes adjacent duplicate waypoints and waypoints overlapping endpoint tiles', () => {
      const sourceTile: Coords = { x: 0, y: 0 };
      const targetTile: Coords = { x: 4, y: 0 };

      expect(
        pruneRedundantWaypoints(
          [
            { x: 0, y: 0 },
            { x: 2, y: 1 },
            { x: 2, y: 1 },
            { x: 3, y: 1 },
            { x: 4, y: 0 }
          ],
          sourceTile,
          targetTile
        )
      ).toEqual([
        { x: 2, y: 1 },
        { x: 3, y: 1 }
      ]);
    });
  });

  describe('classifyWheelGesture', () => {
    const baseEvent = {
      deltaX: 0,
      deltaY: 0,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false
    };

    it('always zooms on ctrlKey (trackpad pinch) or metaKey across all modes', () => {
      for (const mode of ['auto', 'trackpad', 'mouse'] as const) {
        expect(classifyWheelGesture({ ...baseEvent, deltaY: -12, ctrlKey: true }, mode)).toEqual({
          type: 'zoom',
          deltaY: -12,
          isPinch: true
        });

        expect(classifyWheelGesture({ ...baseEvent, deltaY: 24, metaKey: true }, mode)).toEqual({
          type: 'zoom',
          deltaY: 24,
          isPinch: false
        });
      }
    });

    it('always zooms in mouse mode and always pans in trackpad mode', () => {
      expect(classifyWheelGesture({ ...baseEvent, deltaX: 14, deltaY: 18 }, 'mouse')).toEqual({
        type: 'zoom',
        deltaY: 18,
        isPinch: false
      });

      expect(classifyWheelGesture({ ...baseEvent, deltaY: 120 }, 'trackpad')).toEqual({
        type: 'pan',
        dx: 0,
        dy: -120
      });

      expect(classifyWheelGesture({ ...baseEvent, deltaY: 3, deltaMode: 1 }, 'trackpad')).toEqual({
        type: 'pan',
        dx: 0,
        dy: -48
      });

      expect(
        classifyWheelGesture({ ...baseEvent, deltaY: 40, shiftKey: true }, 'trackpad')
      ).toEqual({ type: 'pan', dx: -40, dy: 0 });
    });

    it('zooms on vertical-only pixel wheel ticks of any magnitude on non-Mac in auto mode', () => {
      // Diagonal two-finger swipe -> pan
      expect(
        classifyWheelGesture({ ...baseEvent, deltaX: 16, deltaY: -22 }, 'auto', { isMac: false })
      ).toEqual({
        type: 'pan',
        dx: -16,
        dy: 22
      });

      // Horizontal shift-scroll with mouse wheel -> pan
      expect(
        classifyWheelGesture({ ...baseEvent, deltaY: 120, shiftKey: true }, 'auto', {
          isMac: false
        })
      ).toEqual({
        type: 'pan',
        dx: -120,
        dy: 0
      });

      // Horizontal-only swipe with large deltaX -> pan
      expect(
        classifyWheelGesture({ ...baseEvent, deltaX: 80, deltaY: 0 }, 'auto', { isMac: false })
      ).toEqual({
        type: 'pan',
        dx: -80,
        dy: 0
      });

      // Linux/Wayland hi-res and desktop mouse wheel ticks -> zoom for any vertical-only deltaY
      for (const deltaY of [
        15, -15, 20, 24, -24, 30, 40, 48, -48, 53, -53, 53.33, -53.33, 60, 80, 100, -100, 120, 125,
        150, 240
      ]) {
        expect(classifyWheelGesture({ ...baseEvent, deltaY }, 'auto', { isMac: false })).toEqual({
          type: 'zoom',
          deltaY,
          isPinch: false
        });
      }

      // Firefox DOM_DELTA_LINE / DOM_DELTA_PAGE mouse wheel -> zoom
      expect(
        classifyWheelGesture({ ...baseEvent, deltaY: 3, deltaMode: 1 }, 'auto', { isMac: false })
      ).toEqual({
        type: 'zoom',
        deltaY: 3,
        isPinch: false
      });
      expect(
        classifyWheelGesture({ ...baseEvent, deltaY: -1, deltaMode: 2 }, 'auto', { isMac: false })
      ).toEqual({
        type: 'zoom',
        deltaY: -1,
        isPinch: false
      });
    });

    it('keeps small vertical pixel scrolls panning on Mac while zooming discrete >= 48px ticks', () => {
      // Gentle / fine vertical MacBook trackpad scrolls (< 48px) -> pan
      for (const deltaY of [12, 24, 42.5, -47.5]) {
        expect(classifyWheelGesture({ ...baseEvent, deltaY }, 'auto', { isMac: true })).toEqual({
          type: 'pan',
          dx: 0,
          dy: deltaY === 0 ? 0 : -deltaY
        });
      }

      // Discrete mouse wheel ticks (>= 48px) -> zoom
      for (const deltaY of [48, -48, 53, -53.33, 100, 120]) {
        expect(classifyWheelGesture({ ...baseEvent, deltaY }, 'auto', { isMac: true })).toEqual({
          type: 'zoom',
          deltaY,
          isPinch: false
        });
      }

      // Momentum tail stays panning on Mac
      expect(
        classifyWheelGesture({ ...baseEvent, deltaY: 120 }, 'auto', {
          isMac: true,
          isTrackpadPanActive: true
        })
      ).toEqual({ type: 'pan', dx: 0, dy: -120 });

      // Pinch zooms on Mac
      expect(
        classifyWheelGesture({ ...baseEvent, deltaY: -12, ctrlKey: true }, 'auto', { isMac: true })
      ).toEqual({ type: 'zoom', deltaY: -12, isPinch: true });
    });

    it('keeps trackpad momentum frames panning while a trackpad pan session is active', () => {
      expect(
        classifyWheelGesture({ ...baseEvent, deltaY: 120 }, 'auto', {
          isTrackpadPanActive: true,
          isMac: false
        })
      ).toEqual({ type: 'pan', dx: 0, dy: -120 });
    });
  });
});
