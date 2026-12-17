import type { Coords } from '@draftcube/core';
import {
  AlignHorizontalJustifyCenter,
  AlignVerticalJustifyCenter,
  ArrowDownToLine,
  ArrowUpToLine,
  BoxSelect,
  CheckSquare,
  ClipboardPaste,
  Columns3,
  Copy,
  FileCode2,
  GitBranchPlus,
  Image as ImageIcon,
  Maximize2,
  Pencil,
  PlusSquare,
  RotateCcw,
  Rows3,
  Trash2,
  Type,
  ZoomIn
} from 'lucide-react';
import type React from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FLOATING_SURFACE_CLASS } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useEditorStore } from '@/store/editorStore';
import type { SelectionState } from '@/types/editor';

/** Target element or empty canvas location for the right-click context menu. */
export type ContextMenuTarget =
  | { kind: 'node'; nodeId: string }
  | { kind: 'zone'; zoneId: string }
  | { kind: 'connector'; connectorId: string; hasCustomWaypoints?: boolean }
  | { kind: 'textBox'; textBoxId: string }
  | { kind: 'canvas'; tile: Coords };

/** Active context menu screen coordinates and target descriptor. */
export interface CanvasContextMenuState {
  clientX: number;
  clientY: number;
  target: ContextMenuTarget;
}

/** Props for {@link CanvasContextMenu}. */
export interface CanvasContextMenuProps {
  /** Active menu position and target element. */
  state: CanvasContextMenuState;
  /** Current editor selection state. */
  selection: SelectionState;
  /** Whether the editor clipboard currently has pasteable contents. */
  hasClipboard: boolean;
  /** Closes the context menu. */
  onClose: () => void;
  /** Opens the inline label editor for a single node. */
  onRenameNode: (nodeId: string) => void;
  /** Starts live connector placement from the given node. */
  onConnectFromNode: (nodeId: string) => void;
  /** Opens the inline label editor for a zone. */
  onRenameZone: (zoneId: string) => void;
  /** Clears custom waypoints on a connector so it returns to auto-routing. */
  onResetConnectorPath?: (connectorId: string) => void;
  /** Opens the inline label editor for a text box. */
  onEditTextBox: (textBoxId: string) => void;
  /** Places the active icon at the right-clicked canvas tile. */
  onAddNodeAtTile: (tile: Coords) => void;
  /** Places a new text box at the right-clicked canvas tile and enters inline editing. */
  onAddTextBoxAtTile: (tile: Coords) => void;
  /** Copies SVG markup to the system clipboard. */
  onCopySvg: () => void;
  /** Rasterizes and copies PNG image to the system clipboard. */
  onCopyPng: () => void;
  /** Fits all diagram elements into the viewport. */
  onZoomToFit: () => void;
}

type MenuEntry =
  | {
      kind: 'item';
      id: string;
      label: string;
      icon: React.ReactNode;
      shortcut?: string;
      disabled?: boolean;
      danger?: boolean;
      onSelect: () => void;
    }
  | { kind: 'separator'; id: string };

const VIEWPORT_PADDING = 8;
const FALLBACK_MENU_WIDTH = 228;
const FALLBACK_ROW_HEIGHT = 32;

/**
 * Viewport-clamped, keyboard-navigable right-click context menu for canvas elements
 * (nodes, zones, connectors, text boxes) and empty canvas actions.
 */
export function CanvasContextMenu({
  state,
  selection,
  hasClipboard,
  onClose,
  onRenameNode,
  onConnectFromNode,
  onRenameZone,
  onResetConnectorPath,
  onEditTextBox,
  onAddNodeAtTile,
  onAddTextBoxAtTile,
  onCopySvg,
  onCopyPng,
  onZoomToFit
}: CanvasContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>({
    left: state.clientX,
    top: state.clientY
  });

  const entries = useMemo<MenuEntry[]>(() => {
    const store = useEditorStore.getState();

    const runAndClose = (fn: () => void) => () => {
      onClose();
      fn();
    };

    if (state.target.kind === 'node') {
      const nodeCount = selection.nodeIds.length;
      const singleNodeId = selection.nodeIds[0] ?? state.target.nodeId;
      const items: MenuEntry[] = [];

      if (nodeCount <= 1) {
        const activeView =
          store.document.views.find((v) => v.id === store.activeViewId) ?? store.document.views[0];
        const targetViewNode = activeView?.items.find((vi) => vi.id === singleNodeId);
        const linkedView = targetViewNode?.linkedViewId
          ? store.document.views.find((v) => v.id === targetViewNode.linkedViewId)
          : undefined;

        items.push(
          linkedView
            ? {
                kind: 'item',
                id: 'zoom-into-node-view',
                label: `Zoom into ${linkedView.name}`,
                icon: <ZoomIn className="h-3.5 w-3.5" />,
                shortcut: 'Enter',
                onSelect: runAndClose(() => store.drillIntoView(linkedView.id))
              }
            : {
                kind: 'item',
                id: 'create-node-detail-view',
                label: 'Create Zoom-In View',
                icon: <ZoomIn className="h-3.5 w-3.5" />,
                onSelect: runAndClose(() => {
                  store.createLinkedViewForNode(singleNodeId);
                })
              },
          {
            kind: 'item',
            id: 'rename-node',
            label: 'Rename',
            icon: <Pencil className="h-3.5 w-3.5" />,
            shortcut: linkedView ? undefined : 'Dbl-Click',
            onSelect: runAndClose(() => onRenameNode(singleNodeId))
          },
          {
            kind: 'item',
            id: 'connect-from-here',
            label: 'Connect from here',
            icon: <GitBranchPlus className="h-3.5 w-3.5" />,
            onSelect: runAndClose(() => onConnectFromNode(singleNodeId))
          },
          { kind: 'separator', id: 'sep-node-primary' }
        );
      }

      items.push(
        {
          kind: 'item',
          id: 'duplicate-node',
          label: 'Duplicate',
          icon: <Copy className="h-3.5 w-3.5" />,
          shortcut: '⌘D',
          onSelect: runAndClose(() => store.duplicateSelection())
        },
        {
          kind: 'item',
          id: 'bring-front-node',
          label: 'Bring to Front',
          icon: <ArrowUpToLine className="h-3.5 w-3.5" />,
          onSelect: runAndClose(() => store.reorderSelection('front'))
        },
        {
          kind: 'item',
          id: 'send-back-node',
          label: 'Send to Back',
          icon: <ArrowDownToLine className="h-3.5 w-3.5" />,
          onSelect: runAndClose(() => store.reorderSelection('back'))
        }
      );

      if (nodeCount >= 2) {
        items.push(
          { kind: 'separator', id: 'sep-node-multi' },
          {
            kind: 'item',
            id: 'wrap-in-zone',
            label: 'Wrap in Zone',
            icon: <BoxSelect className="h-3.5 w-3.5" />,
            onSelect: runAndClose(() => {
              store.wrapSelectionInZone();
            })
          },
          {
            kind: 'item',
            id: 'align-iso-x',
            label: 'Align Iso X',
            icon: <AlignHorizontalJustifyCenter className="h-3.5 w-3.5" />,
            onSelect: runAndClose(() => store.alignSelectedNodes('x'))
          },
          {
            kind: 'item',
            id: 'align-iso-y',
            label: 'Align Iso Y',
            icon: <AlignVerticalJustifyCenter className="h-3.5 w-3.5" />,
            onSelect: runAndClose(() => store.alignSelectedNodes('y'))
          }
        );
      }

      if (nodeCount >= 3) {
        items.push(
          {
            kind: 'item',
            id: 'distribute-iso-x',
            label: 'Distribute Iso X',
            icon: <Columns3 className="h-3.5 w-3.5" />,
            onSelect: runAndClose(() => store.distributeSelectedNodes('x'))
          },
          {
            kind: 'item',
            id: 'distribute-iso-y',
            label: 'Distribute Iso Y',
            icon: <Rows3 className="h-3.5 w-3.5" />,
            onSelect: runAndClose(() => store.distributeSelectedNodes('y'))
          }
        );
      }

      items.push(
        { kind: 'separator', id: 'sep-node-delete' },
        {
          kind: 'item',
          id: 'delete-node',
          label: 'Delete',
          icon: <Trash2 className="h-3.5 w-3.5" />,
          shortcut: 'Del',
          danger: true,
          onSelect: runAndClose(() => store.deleteSelection())
        }
      );

      return items;
    }

    if (state.target.kind === 'zone') {
      const targetZoneId = selection.zoneIds[0] ?? state.target.zoneId;
      const activeView =
        store.document.views.find((v) => v.id === store.activeViewId) ?? store.document.views[0];
      const targetZone = activeView?.zones.find((z) => z.id === targetZoneId);
      const linkedView = targetZone?.linkedViewId
        ? store.document.views.find((v) => v.id === targetZone.linkedViewId)
        : undefined;

      return [
        linkedView
          ? {
              kind: 'item',
              id: 'zoom-into-zone-view',
              label: `Zoom into ${linkedView.name}`,
              icon: <ZoomIn className="h-3.5 w-3.5" />,
              shortcut: 'Enter',
              onSelect: runAndClose(() => store.drillIntoView(linkedView.id))
            }
          : {
              kind: 'item',
              id: 'create-zone-detail-view',
              label: 'Create Zoom-In View',
              icon: <ZoomIn className="h-3.5 w-3.5" />,
              onSelect: runAndClose(() => {
                store.createLinkedViewForZone(targetZoneId);
              })
            },
        {
          kind: 'item',
          id: 'rename-zone',
          label: 'Rename Zone',
          icon: <Pencil className="h-3.5 w-3.5" />,
          shortcut: linkedView ? undefined : 'Dbl-Click',
          onSelect: runAndClose(() => onRenameZone(targetZoneId))
        },
        { kind: 'separator', id: 'sep-zone-edit' },
        {
          kind: 'item',
          id: 'duplicate-zone',
          label: 'Duplicate',
          icon: <Copy className="h-3.5 w-3.5" />,
          shortcut: '⌘D',
          onSelect: runAndClose(() => store.duplicateSelection())
        },
        {
          kind: 'item',
          id: 'bring-front-zone',
          label: 'Bring to Front',
          icon: <ArrowUpToLine className="h-3.5 w-3.5" />,
          onSelect: runAndClose(() => store.reorderSelection('front'))
        },
        {
          kind: 'item',
          id: 'send-back-zone',
          label: 'Send to Back',
          icon: <ArrowDownToLine className="h-3.5 w-3.5" />,
          onSelect: runAndClose(() => store.reorderSelection('back'))
        },
        { kind: 'separator', id: 'sep-zone-delete' },
        {
          kind: 'item',
          id: 'delete-zone',
          label: 'Delete',
          icon: <Trash2 className="h-3.5 w-3.5" />,
          shortcut: 'Del',
          danger: true,
          onSelect: runAndClose(() => store.deleteSelection())
        }
      ];
    }

    if (state.target.kind === 'connector') {
      const targetConnectorId = state.target.connectorId;
      const activeView =
        store.document.views.find((v) => v.id === store.activeViewId) ?? store.document.views[0];
      const targetConnector = activeView?.connectors.find((c) => c.id === targetConnectorId);
      const hasCustomWaypoints =
        state.target.hasCustomWaypoints ??
        (targetConnector ? targetConnector.anchors.length > 2 : false);

      const items: MenuEntry[] = [];
      if (hasCustomWaypoints && onResetConnectorPath) {
        items.push(
          {
            kind: 'item',
            id: 'reset-conn-path',
            label: 'Reset Path',
            icon: <RotateCcw className="h-3.5 w-3.5" />,
            onSelect: runAndClose(() => onResetConnectorPath(targetConnectorId))
          },
          { kind: 'separator', id: 'sep-conn-path' }
        );
      }

      items.push(
        {
          kind: 'item',
          id: 'bring-front-conn',
          label: 'Bring to Front',
          icon: <ArrowUpToLine className="h-3.5 w-3.5" />,
          onSelect: runAndClose(() => store.reorderSelection('front'))
        },
        {
          kind: 'item',
          id: 'send-back-conn',
          label: 'Send to Back',
          icon: <ArrowDownToLine className="h-3.5 w-3.5" />,
          onSelect: runAndClose(() => store.reorderSelection('back'))
        },
        { kind: 'separator', id: 'sep-conn-delete' },
        {
          kind: 'item',
          id: 'delete-conn',
          label: 'Delete',
          icon: <Trash2 className="h-3.5 w-3.5" />,
          shortcut: 'Del',
          danger: true,
          onSelect: runAndClose(() => store.deleteSelection())
        }
      );

      return items;
    }

    if (state.target.kind === 'textBox') {
      const targetTextBoxId = selection.textBoxIds[0] ?? state.target.textBoxId;
      return [
        {
          kind: 'item',
          id: 'edit-textbox',
          label: 'Edit Text',
          icon: <Pencil className="h-3.5 w-3.5" />,
          shortcut: 'Dbl-Click',
          onSelect: runAndClose(() => onEditTextBox(targetTextBoxId))
        },
        { kind: 'separator', id: 'sep-tb-edit' },
        {
          kind: 'item',
          id: 'duplicate-tb',
          label: 'Duplicate',
          icon: <Copy className="h-3.5 w-3.5" />,
          shortcut: '⌘D',
          onSelect: runAndClose(() => store.duplicateSelection())
        },
        {
          kind: 'item',
          id: 'bring-front-tb',
          label: 'Bring to Front',
          icon: <ArrowUpToLine className="h-3.5 w-3.5" />,
          onSelect: runAndClose(() => store.reorderSelection('front'))
        },
        {
          kind: 'item',
          id: 'send-back-tb',
          label: 'Send to Back',
          icon: <ArrowDownToLine className="h-3.5 w-3.5" />,
          onSelect: runAndClose(() => store.reorderSelection('back'))
        },
        { kind: 'separator', id: 'sep-tb-delete' },
        {
          kind: 'item',
          id: 'delete-tb',
          label: 'Delete',
          icon: <Trash2 className="h-3.5 w-3.5" />,
          shortcut: 'Del',
          danger: true,
          onSelect: runAndClose(() => store.deleteSelection())
        }
      ];
    }

    const canvasTile = state.target.tile;
    return [
      {
        kind: 'item',
        id: 'add-node-here',
        label: 'Add Node Here',
        icon: <PlusSquare className="h-3.5 w-3.5" />,
        onSelect: runAndClose(() => onAddNodeAtTile(canvasTile))
      },
      {
        kind: 'item',
        id: 'add-textbox-here',
        label: 'Add Text Box Here',
        icon: <Type className="h-3.5 w-3.5" />,
        onSelect: runAndClose(() => onAddTextBoxAtTile(canvasTile))
      },
      { kind: 'separator', id: 'sep-canvas-insert' },
      {
        kind: 'item',
        id: 'paste-here',
        label: 'Paste',
        icon: <ClipboardPaste className="h-3.5 w-3.5" />,
        shortcut: '⌘V',
        disabled: !hasClipboard,
        onSelect: runAndClose(() => store.pasteClipboard())
      },
      {
        kind: 'item',
        id: 'select-all',
        label: 'Select All',
        icon: <CheckSquare className="h-3.5 w-3.5" />,
        shortcut: '⌘A',
        onSelect: runAndClose(() => store.selectAll())
      },
      { kind: 'separator', id: 'sep-canvas-export' },
      {
        kind: 'item',
        id: 'copy-svg',
        label: 'Copy SVG to Clipboard',
        icon: <FileCode2 className="h-3.5 w-3.5" />,
        onSelect: runAndClose(() => onCopySvg())
      },
      {
        kind: 'item',
        id: 'copy-png',
        label: 'Copy PNG to Clipboard',
        icon: <ImageIcon className="h-3.5 w-3.5" />,
        onSelect: runAndClose(() => onCopyPng())
      },
      { kind: 'separator', id: 'sep-canvas-view' },
      {
        kind: 'item',
        id: 'zoom-to-fit',
        label: 'Zoom to Fit',
        icon: <Maximize2 className="h-3.5 w-3.5" />,
        onSelect: runAndClose(() => onZoomToFit())
      }
    ];
  }, [
    hasClipboard,
    onAddNodeAtTile,
    onAddTextBoxAtTile,
    onClose,
    onConnectFromNode,
    onCopyPng,
    onCopySvg,
    onEditTextBox,
    onRenameNode,
    onRenameZone,
    onResetConnectorPath,
    onZoomToFit,
    selection.nodeIds,
    selection.textBoxIds,
    selection.zoneIds,
    state.target
  ]);

  // Clamp menu placement within viewport bounds so edges never clip off-screen.
  useLayoutEffect(() => {
    const menuEl = menuRef.current;
    const rect = menuEl?.getBoundingClientRect();
    const menuWidth = rect && rect.width > 0 ? rect.width : FALLBACK_MENU_WIDTH;
    const estimatedHeight = entries.length * FALLBACK_ROW_HEIGHT + 12;
    const menuHeight = rect && rect.height > 0 ? rect.height : estimatedHeight;
    const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800;

    const maxLeft = Math.max(VIEWPORT_PADDING, vw - menuWidth - VIEWPORT_PADDING);
    const maxTop = Math.max(VIEWPORT_PADDING, vh - menuHeight - VIEWPORT_PADDING);

    setPosition({
      left: Math.max(VIEWPORT_PADDING, Math.min(state.clientX, maxLeft)),
      top: Math.max(VIEWPORT_PADDING, Math.min(state.clientY, maxTop))
    });
  }, [entries.length, state.clientX, state.clientY]);

  useEffect(() => {
    menuRef.current?.focus();

    const handleOutsidePointerDown = (event: PointerEvent) => {
      const menuEl = menuRef.current;
      if (menuEl && event.target instanceof Node && menuEl.contains(event.target)) {
        return;
      }
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };

    const handleViewportChange = () => {
      onClose();
    };

    // Capture phase ensures clicks on stopPropagation canvas elements still dismiss an open menu.
    window.addEventListener('pointerdown', handleOutsidePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('blur', handleViewportChange);

    return () => {
      window.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('blur', handleViewportChange);
    };
  }, [onClose]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const menuEl = menuRef.current;
    if (!menuEl) return;

    const buttons = Array.from(
      menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
    );
    if (buttons.length === 0) return;

    const currentIndex =
      document.activeElement instanceof HTMLButtonElement
        ? buttons.indexOf(document.activeElement)
        : -1;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = buttons[(currentIndex + 1) % buttons.length];
      next?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = buttons[(currentIndex - 1 + buttons.length) % buttons.length];
      prev?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      buttons[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      buttons[buttons.length - 1]?.focus();
    }
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      tabIndex={-1}
      aria-label="Canvas context menu"
      data-testid="canvas-context-menu"
      style={{ left: position.left, top: position.top }}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={handleMenuKeyDown}
      className={cn(
        'fixed z-50 min-w-[224px] p-1.5 text-xs text-[var(--text-primary)] focus:outline-none',
        FLOATING_SURFACE_CLASS,
        'border-[var(--border-strong)]'
      )}
    >
      {entries.map((entry) => {
        if (entry.kind === 'separator') {
          return (
            <hr key={entry.id} className="my-1 h-px w-full border-0 bg-[var(--border-subtle)]" />
          );
        }

        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onClick={entry.onSelect}
            className={cn(
              'flex w-full items-center justify-between gap-4 rounded-xl px-2.5 py-1.5 text-left font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
              entry.disabled
                ? 'cursor-not-allowed opacity-40'
                : entry.danger
                  ? 'cursor-pointer text-rose-400 hover:bg-rose-500/15 focus-visible:bg-rose-500/15'
                  : 'cursor-pointer text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] focus-visible:bg-[var(--surface-subtle)]'
            )}
          >
            <span className="flex items-center gap-2">
              <span
                className={cn(
                  'shrink-0',
                  entry.danger ? 'text-rose-400' : 'text-[var(--text-secondary)]'
                )}
              >
                {entry.icon}
              </span>
              <span>{entry.label}</span>
            </span>
            {entry.shortcut && (
              <kbd className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                {entry.shortcut}
              </kbd>
            )}
          </button>
        );
      })}
    </div>
  );
}
