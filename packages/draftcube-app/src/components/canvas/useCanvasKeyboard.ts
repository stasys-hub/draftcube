import { useEffect, useRef, useState } from 'react';
import { useEditorStore } from '@/store/editorStore';
import type { EditorTool } from '@/types/editor';

export interface UseCanvasKeyboardOptions {
  /**
   * Optional callback invoked on `Escape` to cancel active connector or zone drafts.
   * Return `true` if a draft was cancelled so selection is preserved until a second `Escape`.
   */
  onCancelDraft?: () => boolean;
  /** Optional callback invoked on `F` in presentation mode to fit the active view to screen. */
  onFitCanvas?: () => void;
}

export interface UseCanvasKeyboardResult {
  /** Whether the user is currently holding Spacebar for temporary canvas panning. */
  isSpacePanning: boolean;
}

const TOOL_SHORTCUTS: Readonly<Record<string, EditorTool>> = {
  v: 'select',
  h: 'pan',
  n: 'node',
  r: 'zone',
  c: 'connector',
  t: 'text'
};

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName.toLowerCase();
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.closest('[contenteditable="true"]') !== null;
};

/**
 * Registers global diagramming keyboard shortcuts (tool switching, Spacebar temporary pan,
 * undo/redo, clipboard, deletion, nudging, command palette, shortcuts modal, and Escape cancel)
 * while ignoring keystrokes inside form fields or contentEditable elements.
 *
 * @param options - Optional callbacks for cancelling in-progress canvas drafts.
 * @returns Reactive `isSpacePanning` state while Spacebar is held.
 */
export function useCanvasKeyboard(options: UseCanvasKeyboardOptions = {}): UseCanvasKeyboardResult {
  const [isSpacePanning, setIsSpacePanning] = useState(false);
  const cancelDraftRef = useRef(options.onCancelDraft);
  cancelDraftRef.current = options.onCancelDraft;
  const fitCanvasRef = useRef(options.onFitCanvas);
  fitCanvasRef.current = options.onFitCanvas;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) {
        return;
      }

      const store = useEditorStore.getState();
      const hasPrimaryMod = event.metaKey || event.ctrlKey;
      const lowerKey = event.key.toLowerCase();

      // Dedicated keyboard controls while step-through presentation mode is active (ADR-0008).
      if (store.presentation.active) {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (window.document.fullscreenElement) {
            void window.document.exitFullscreen?.().catch(() => undefined);
          }
          store.exitPresentation();
          return;
        }
        if (event.altKey && event.key === 'ArrowUp') {
          event.preventDefault();
          store.drillOutToParent();
          return;
        }
        if (hasPrimaryMod || event.altKey) {
          return;
        }
        if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.code === 'Space') {
          event.preventDefault();
          store.stepPresentation(1);
          return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
          event.preventDefault();
          store.stepPresentation(-1);
          return;
        }
        if (event.key === 'Home') {
          event.preventDefault();
          const firstView = store.document.views[0];
          if (firstView) store.jumpPresentationToView(firstView.id);
          return;
        }
        if (event.key === 'End') {
          event.preventDefault();
          const lastView = store.document.views[store.document.views.length - 1];
          if (lastView) store.jumpPresentationToView(lastView.id);
          return;
        }
        if (lowerKey === 'r') {
          event.preventDefault();
          store.setPresentationReveal(!store.presentation.progressiveReveal);
          return;
        }
        if (lowerKey === 'f') {
          event.preventDefault();
          fitCanvasRef.current?.();
          return;
        }
        return;
      }

      // Temporary Spacebar pan works from any tool without replacing `store.tool`.
      if (event.code === 'Space' && !hasPrimaryMod && !event.altKey) {
        event.preventDefault();
        if (!event.repeat) {
          setIsSpacePanning(true);
        }
        return;
      }

      // Primary-modifier shortcuts (Ctrl/Cmd + ...)
      if (hasPrimaryMod && !event.altKey) {
        if (lowerKey === 's') {
          event.preventDefault();
          void store.saveCurrentDiagram().catch(() => undefined);
          return;
        }
        if (lowerKey === 'k') {
          event.preventDefault();
          store.setCommandPaletteOpen(!store.commandPaletteOpen);
          return;
        }
        if (event.key === '\\' || event.code === 'Backslash') {
          event.preventDefault();
          store.toggleSidebar();
          return;
        }
        if (lowerKey === 'z') {
          event.preventDefault();
          if (event.shiftKey) {
            store.redo();
          } else {
            store.undo();
          }
          return;
        }
        if (lowerKey === 'y') {
          event.preventDefault();
          store.redo();
          return;
        }
        if (lowerKey === 'c') {
          event.preventDefault();
          store.copySelection();
          return;
        }
        if (lowerKey === 'v') {
          event.preventDefault();
          store.pasteClipboard();
          return;
        }
        if (lowerKey === 'd') {
          event.preventDefault();
          store.duplicateSelection();
          return;
        }
        if (lowerKey === 'a') {
          event.preventDefault();
          store.selectAll();
          return;
        }
        return;
      }

      if (event.altKey) {
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          store.drillOutToParent();
        }
        return;
      }

      if (event.key === 'Enter' && !event.shiftKey) {
        const { selection } = store;
        const activeView =
          store.document.views.find((v) => v.id === store.activeViewId) ?? store.document.views[0];
        if (
          activeView &&
          store.activeModal === null &&
          !store.commandPaletteOpen &&
          selection.connectorIds.length === 0 &&
          selection.textBoxIds.length === 0
        ) {
          if (selection.nodeIds.length === 1 && selection.zoneIds.length === 0) {
            const linked = activeView.items.find(
              (vi) => vi.id === selection.nodeIds[0]
            )?.linkedViewId;
            if (linked && store.document.views.some((v) => v.id === linked)) {
              event.preventDefault();
              store.drillIntoView(linked);
              return;
            }
          }
          if (selection.zoneIds.length === 1 && selection.nodeIds.length === 0) {
            const linked = activeView.zones.find(
              (z) => z.id === selection.zoneIds[0]
            )?.linkedViewId;
            if (linked && store.document.views.some((v) => v.id === linked)) {
              event.preventDefault();
              store.drillIntoView(linked);
              return;
            }
          }
        }
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        const cancelledDraft = cancelDraftRef.current?.() ?? false;
        if (cancelledDraft) {
          return;
        }
        if (store.rollbackTransaction()) {
          return;
        }
        if (store.commandPaletteOpen) {
          store.setCommandPaletteOpen(false);
          return;
        }
        if (store.activeModal !== null) {
          store.setActiveModal(null);
          return;
        }
        if (store.validationOpen) {
          store.setValidationOpen(false);
          return;
        }
        if (store.tool !== 'select') {
          store.setTool('select');
          return;
        }
        store.clearSelection();
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        const hasSelection =
          store.selection.nodeIds.length > 0 ||
          store.selection.zoneIds.length > 0 ||
          store.selection.connectorIds.length > 0 ||
          store.selection.textBoxIds.length > 0;
        if (event.key === 'Backspace' && !hasSelection) {
          const activeView = store.document.views.find((v) => v.id === store.activeViewId);
          if (activeView?.parentViewId) {
            event.preventDefault();
            store.drillOutToParent();
            return;
          }
        }
        event.preventDefault();
        store.deleteSelection();
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        store.nudgeSelection(0, -1);
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        store.nudgeSelection(0, 1);
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        store.nudgeSelection(-1, 0);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        store.nudgeSelection(1, 0);
        return;
      }

      if (event.key === '?') {
        event.preventDefault();
        store.setActiveModal(store.activeModal === 'shortcuts' ? null : 'shortcuts');
        return;
      }

      if (lowerKey === 'p' && event.shiftKey) {
        event.preventDefault();
        store.enterPresentation();
        return;
      }

      const nextTool = TOOL_SHORTCUTS[lowerKey];
      if (nextTool && !event.shiftKey) {
        event.preventDefault();
        store.setTool(nextTool);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        setIsSpacePanning(false);
      }
    };

    const handleWindowBlur = () => {
      setIsSpacePanning(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, []);

  return { isSpacePanning };
}
