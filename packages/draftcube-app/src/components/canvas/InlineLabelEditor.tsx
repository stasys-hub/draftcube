import {
  type Coords,
  computeNodeLabelLayout,
  DEFAULT_TILE_SIZE,
  normalizeBounds
} from '@draftcube/core';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import type { ViewportState } from '@/types/editor';
import { type CanvasRect, tileToWorld, worldToScreen } from './canvasMath';

/** Discriminated target descriptor for inline canvas label editing. */
export type InlineEditTarget =
  | {
      kind: 'node';
      id: string;
      initialValue: string;
      tile: Coords;
      labelHeight?: number;
      iconScale?: number;
      descHeight?: number;
    }
  | {
      kind: 'zone';
      id: string;
      initialValue: string;
      from: Coords;
      to: Coords;
    }
  | {
      kind: 'textBox';
      id: string;
      initialValue: string;
      tile: Coords;
      fontSize: number;
    };

/** Props for {@link InlineLabelEditor}. */
export interface InlineLabelEditorProps {
  /** Target element metadata and initial text value. */
  target: InlineEditTarget;
  /** Active canvas pan/zoom viewport state. */
  viewport: ViewportState;
  /** Live canvas container dimensions in CSS pixels. */
  canvasSize: { width: number; height: number };
  /** Full horizontal width of one isometric tile in world pixels. */
  tileSize?: number;
  /** Invoked when editing commits via Enter or blur. */
  onCommit: (nextValue: string) => void;
  /** Invoked when editing cancels via Escape without mutating state. */
  onCancel: () => void;
}

const EDGE_MARGIN_X = 96;
const EDGE_MARGIN_Y = 24;

/**
 * Floating positioned `<input>` overlay for inline editing of node names, zone labels, and
 * text box content directly on the isometric canvas.
 */
export function InlineLabelEditor({
  target,
  viewport,
  canvasSize,
  tileSize = DEFAULT_TILE_SIZE,
  onCommit,
  onCancel
}: InlineLabelEditorProps) {
  const [value, setValue] = useState(target.initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const finishedRef = useRef(false);

  useEffect(() => {
    setValue(target.initialValue);
    finishedRef.current = false;
  }, [target]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const screenPos = useMemo(() => {
    const localRect: CanvasRect = {
      left: 0,
      top: 0,
      width: canvasSize.width,
      height: canvasSize.height
    };
    const halfH = tileSize / 4;

    let worldPt: { x: number; y: number };
    if (target.kind === 'node') {
      const center = tileToWorld(target.tile, tileSize);
      const baseHalfH = halfH * 0.62;
      const scale = target.iconScale ?? 1;
      const activeHalfH = Math.max(baseHalfH * 0.85, baseHalfH * scale);
      const { labelY } = computeNodeLabelLayout({
        centerY: center.y,
        activeHalfH,
        labelHeight: target.labelHeight,
        descHeight: target.descHeight ?? 0
      });
      worldPt = {
        x: center.x,
        y: labelY
      };
    } else if (target.kind === 'zone') {
      const { from } = normalizeBounds(target.from, target.to);
      const topCenter = tileToWorld(from, tileSize);
      worldPt = {
        x: topCenter.x,
        y: topCenter.y - halfH + 22
      };
    } else {
      worldPt = tileToWorld(target.tile, tileSize);
    }

    const projected = worldToScreen(worldPt, localRect, viewport);
    const maxX = Math.max(EDGE_MARGIN_X, canvasSize.width - EDGE_MARGIN_X);
    const maxY = Math.max(EDGE_MARGIN_Y, canvasSize.height - EDGE_MARGIN_Y);

    return {
      x: Math.max(EDGE_MARGIN_X, Math.min(projected.x, maxX)),
      y: Math.max(EDGE_MARGIN_Y, Math.min(projected.y, maxY))
    };
  }, [canvasSize.height, canvasSize.width, target, tileSize, viewport]);

  const commit = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onCommit(value);
  };

  const cancel = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onCancel();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // Stop propagation so canvas shortcuts (Delete, Backspace, V, C, etc.) never fire while typing.
    event.stopPropagation();

    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    }
  };

  const ariaLabel =
    target.kind === 'node'
      ? 'Edit node label'
      : target.kind === 'zone'
        ? 'Edit zone label'
        : 'Edit text box';

  return (
    <input
      ref={inputRef}
      type="text"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={handleKeyDown}
      onBlur={commit}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      aria-label={ariaLabel}
      data-testid="inline-label-editor"
      style={{
        left: screenPos.x,
        top: screenPos.y,
        transform: 'translate(-50%, -50%)'
      }}
      className={cn(
        'absolute z-40 h-7 min-w-[140px] max-w-[260px] rounded-md border-2 border-[var(--accent)]',
        'bg-[var(--surface-elevated)] px-2 text-center text-xs font-semibold text-[var(--text-primary)]',
        'shadow-lg focus:outline-none'
      )}
    />
  );
}
