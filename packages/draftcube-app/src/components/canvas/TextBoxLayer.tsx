import { type Coords, DEFAULT_TILE_SIZE, isoToScreen, type TextBox } from '@draftcube/core';
import type React from 'react';
import { useEffect, useMemo, useRef } from 'react';
import { useEditorStore } from '@/store/editorStore';
import type { EditorTool } from '@/types/editor';
import { type CanvasRect, screenToTile } from './canvasMath';

export interface TextBoxLayerProps {
  /** Text boxes belonging to the active diagram view. */
  textBoxes: readonly TextBox[];
  /** Active diagram view ID for command dispatches. */
  viewId: string;
  /** Currently active editor tool. */
  tool: EditorTool;
  /** Selected text box IDs from editor selection state. */
  selectedTextBoxIds: readonly string[];
  /** Getter returning the live canvas bounding rect for pointer-to-tile projection. */
  getCanvasRect: () => CanvasRect;
  /** Whether temporary Spacebar panning is currently active. */
  isSpacePanning: boolean;
  /** Invoked on double-click on a text box in `select` mode to edit content inline. */
  onTextBoxDoubleClick?: (textBox: TextBox, event: React.MouseEvent<SVGGElement>) => void;
  /** Invoked on right-click (`contextmenu`) on a text box. */
  onTextBoxContextMenu?: (textBox: TextBox, event: React.MouseEvent<SVGGElement>) => void;
  /** Invoked when a text box drag finishes on a new tile to trigger a snap pulse. */
  onTextBoxLand?: (tile: Coords) => void;
  /** Registers an active drag cancellation handler so pressing `Escape` rolls back the drag. */
  registerDragCancel?: (cancel: (() => void) | null) => void;
  /** Full horizontal width of one isometric tile in world pixels. */
  tileSize?: number;
}

interface ActiveTextDrag {
  textBox: TextBox;
  originTile: Coords;
  startTile: Coords;
  lastTile: Coords;
  didMove: boolean;
}

/**
 * Renders diagram text boxes with selection highlighting and tile-snapped drag-to-move support.
 */
export function TextBoxLayer({
  textBoxes,
  viewId,
  tool,
  selectedTextBoxIds,
  getCanvasRect,
  isSpacePanning,
  onTextBoxDoubleClick,
  onTextBoxContextMenu,
  onTextBoxLand,
  registerDragCancel,
  tileSize = DEFAULT_TILE_SIZE
}: TextBoxLayerProps) {
  const dragRef = useRef<ActiveTextDrag | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const selectedSet = useMemo(() => new Set(selectedTextBoxIds), [selectedTextBoxIds]);
  const canInteract = tool === 'select' && !isSpacePanning;

  const handlePointerDown = (event: React.PointerEvent<SVGGElement>, textBox: TextBox) => {
    if (!canInteract || event.button !== 0) return;
    event.stopPropagation();

    const store = useEditorStore.getState();

    if (event.shiftKey) {
      const exists = store.selection.textBoxIds.includes(textBox.id);
      const nextIds = exists
        ? store.selection.textBoxIds.filter((id) => id !== textBox.id)
        : [...store.selection.textBoxIds, textBox.id];
      store.setSelection({ textBoxIds: nextIds });
      return;
    }

    store.setSelection({
      nodeIds: [],
      zoneIds: [],
      connectorIds: [],
      textBoxIds: [textBox.id]
    });

    const originTile = screenToTile(
      { x: event.clientX, y: event.clientY },
      getCanvasRect(),
      store.viewport,
      tileSize
    );

    cleanupRef.current?.();

    dragRef.current = {
      textBox,
      originTile,
      startTile: { x: textBox.tile.x, y: textBox.tile.y },
      lastTile: { x: textBox.tile.x, y: textBox.tile.y },
      didMove: false
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const active = dragRef.current;
      if (!active) return;

      const currentStore = useEditorStore.getState();
      const pointerTile = screenToTile(
        { x: moveEvent.clientX, y: moveEvent.clientY },
        getCanvasRect(),
        currentStore.viewport,
        tileSize
      );

      const nextTile: Coords = {
        x: active.startTile.x + (pointerTile.x - active.originTile.x),
        y: active.startTile.y + (pointerTile.y - active.originTile.y)
      };

      if (nextTile.x === active.lastTile.x && nextTile.y === active.lastTile.y) {
        return;
      }

      if (!active.didMove) {
        active.didMove = true;
        currentStore.beginTransaction();
      }

      active.lastTile = nextTile;

      const currentView =
        currentStore.document.views.find((v) => v.id === viewId) ?? currentStore.document.views[0];
      const liveTextBox = currentView?.textBoxes.find((tb) => tb.id === active.textBox.id);
      const source = liveTextBox ?? active.textBox;

      currentStore.executeCommand({
        type: 'upsertTextBox',
        viewId,
        id: source.id,
        tile: nextTile,
        content: source.content,
        fontSize: source.fontSize,
        orientation: source.orientation
      });
    };

    const teardown = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      cleanupRef.current = null;
      registerDragCancel?.(null);
    };

    const cancelDrag = () => {
      teardown();
      const active = dragRef.current;
      dragRef.current = null;
      if (active?.didMove) {
        useEditorStore.getState().rollbackTransaction();
      }
    };

    const finishDrag = () => {
      teardown();

      const finished = dragRef.current;
      dragRef.current = null;
      if (finished?.didMove) {
        useEditorStore.getState().commitTransaction();
        onTextBoxLand?.(finished.lastTile);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    cleanupRef.current = finishDrag;
    registerDragCancel?.(cancelDrag);
  };

  return (
    <g className="draftcube-text-boxes">
      {textBoxes.map((tb) => {
        const center = isoToScreen(tb.tile, tileSize);
        const fontSize = Math.max(10, Math.min(48, tb.fontSize));
        const boxWidth = Math.max(54, tb.content.length * (fontSize * 0.58) + 22);
        const boxHeight = fontSize + 16;
        const x = -boxWidth / 2;
        const y = -boxHeight / 2;
        const isSelected = selectedSet.has(tb.id);

        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: SVG text box primitive relies on canvas application keyboard navigation and pointer/context gestures.
          <g
            key={tb.id}
            data-textbox-id={tb.id}
            data-orientation={tb.orientation}
            className="draftcube-animated-transform"
            style={{
              transform: `translate(${center.x}px, ${center.y}px)`,
              cursor: canInteract ? 'move' : undefined,
              pointerEvents: canInteract ? 'auto' : 'none'
            }}
            onPointerDown={(event) => handlePointerDown(event, tb)}
            onDoubleClick={(event) => {
              if (!canInteract) return;
              event.stopPropagation();
              onTextBoxDoubleClick?.(tb, event);
            }}
            onContextMenu={(event) => {
              if (!onTextBoxContextMenu) return;
              event.preventDefault();
              event.stopPropagation();
              onTextBoxContextMenu(tb, event);
            }}
          >
            {isSelected && (
              <rect
                x={x - 3}
                y={y - 3}
                width={boxWidth + 6}
                height={boxHeight + 6}
                rx={8}
                fill="var(--accent-soft)"
                stroke="var(--accent)"
                strokeWidth={1.5}
                pointerEvents="none"
              />
            )}
            <rect
              x={x}
              y={y}
              width={boxWidth}
              height={boxHeight}
              rx={6}
              fill="var(--surface-elevated)"
              fillOpacity={0.95}
              stroke={isSelected ? 'var(--accent)' : 'var(--border-strong)'}
              strokeWidth={isSelected ? 1.75 : 1.2}
            />
            <text
              x={0}
              y={fontSize * 0.35}
              textAnchor="middle"
              fontSize={fontSize}
              fontWeight={600}
              fill="var(--text-primary)"
              pointerEvents="none"
              style={{ userSelect: 'none' }}
            >
              {tb.content}
            </text>
          </g>
        );
      })}
    </g>
  );
}
