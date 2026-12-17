import type { Coords } from '@draftcube/core';
import { useCallback, useEffect, useRef, useState } from 'react';

/** Single expanding isometric diamond ripple rendered on tile snap or placement. */
export interface SnapPulseEntry {
  /** Unique ephemeral pulse identifier. */
  id: number;
  /** Top-left tile bound (equals `to` for single-tile node/text snaps). */
  from: Coords;
  /** Bottom-right tile bound (equals `from` for single-tile node/text snaps). */
  to: Coords;
  /** CSS stroke/fill accent color for the ripple. */
  accent?: string;
}

const PULSE_DURATION_MS = 380;
const ENTER_DURATION_MS = 280;
const MAX_CONCURRENT_PULSES = 12;

/**
 * Manages transient snap-pulse ripples and newly-placed node pop-in IDs with automatic
 * timeout cleanup so micro-interaction feedback never leaks timers or DOM nodes.
 *
 * @returns Active pulses, recently placed node IDs, and trigger helpers.
 */
export function useSnapPulses() {
  const [pulses, setPulses] = useState<SnapPulseEntry[]>([]);
  const [recentNodeIds, setRecentNodeIds] = useState<ReadonlySet<string>>(() => new Set());
  const nextIdRef = useRef(1);
  const timersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timerId of timers) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  const scheduleCleanup = useCallback((delayMs: number, callback: () => void) => {
    const timerId = window.setTimeout(() => {
      timersRef.current.delete(timerId);
      callback();
    }, delayMs);
    timersRef.current.add(timerId);
  }, []);

  /** Triggers one or more single-tile snap ripples at the given coordinates. */
  const triggerTilePulses = useCallback(
    (tiles: readonly Coords[], accent?: string) => {
      if (tiles.length === 0) return;

      const created: SnapPulseEntry[] = tiles.slice(0, MAX_CONCURRENT_PULSES).map((tile) => {
        const id = nextIdRef.current;
        nextIdRef.current += 1;
        return {
          id,
          from: { x: tile.x, y: tile.y },
          to: { x: tile.x, y: tile.y },
          ...(accent !== undefined ? { accent } : {})
        };
      });

      const createdIds = new Set(created.map((entry) => entry.id));
      setPulses((prev) => [...prev, ...created].slice(-MAX_CONCURRENT_PULSES));

      scheduleCleanup(PULSE_DURATION_MS, () => {
        setPulses((prev) => prev.filter((entry) => !createdIds.has(entry.id)));
      });
    },
    [scheduleCleanup]
  );

  /** Triggers a zone-sized snap ripple matching a rectangular isometric footprint. */
  const triggerZonePulse = useCallback(
    (from: Coords, to: Coords, accent?: string) => {
      const id = nextIdRef.current;
      nextIdRef.current += 1;
      const entry: SnapPulseEntry = {
        id,
        from: { x: from.x, y: from.y },
        to: { x: to.x, y: to.y },
        ...(accent !== undefined ? { accent } : {})
      };

      setPulses((prev) => [...prev, entry].slice(-MAX_CONCURRENT_PULSES));

      scheduleCleanup(PULSE_DURATION_MS, () => {
        setPulses((prev) => prev.filter((candidate) => candidate.id !== id));
      });
    },
    [scheduleCleanup]
  );

  /** Marks a newly placed node ID for a short drop-in pop animation. */
  const markNodeEntered = useCallback(
    (nodeId: string) => {
      setRecentNodeIds((prev) => {
        const next = new Set(prev);
        next.add(nodeId);
        return next;
      });

      scheduleCleanup(ENTER_DURATION_MS, () => {
        setRecentNodeIds((prev) => {
          if (!prev.has(nodeId)) return prev;
          const next = new Set(prev);
          next.delete(nodeId);
          return next;
        });
      });
    },
    [scheduleCleanup]
  );

  return {
    pulses,
    recentNodeIds,
    triggerTilePulses,
    triggerZonePulse,
    markNodeEntered
  };
}
