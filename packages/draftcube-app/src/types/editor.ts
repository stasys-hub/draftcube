import type {
  Connector,
  ConnectorCategory,
  Coords,
  CustomIcon,
  DiagramCommand,
  DiagramDocument,
  DiagramMeta,
  LayoutStrategy,
  NodeItem,
  OverlayNetwork,
  TextBox,
  ValidationIssue,
  ViewNode,
  Zone
} from '@draftcube/core';

export type EditorTool = 'select' | 'pan' | 'node' | 'zone' | 'connector' | 'text';

/** Primary canvas-companion tabs hosted inside the unified left WorkspacePanel (ADR-0009). */
export type WorkspacePanelTab = 'icons' | 'layers' | 'ai';

/** Task-focused workspace modals launched from the App Menu or Command Palette (ADR-0009). */
export type WorkspaceModal = 'diagrams' | 'io' | 'settings' | 'shortcuts';

export type ThemeMode = 'dark' | 'light';

export type EmptyDragBehavior = 'marquee' | 'pan';

/** Controls whether wheel/trackpad scroll events auto-detect, pan, or zoom the canvas. */
export type WheelBehavior = 'auto' | 'trackpad' | 'mouse';

/** Controls connector label pill density on the canvas (UI view state, not persisted in document). */
export type ConnectorLabelMode = 'compact' | 'full' | 'hover';

export type SyncMode = 'local' | 'server-connected' | 'server-syncing' | 'server-offline';

/**
 * Hint describing the most recent document change so the canvas can pick an appropriate
 * transform tween duration (`none` on load/view-switch, short on drags, smooth on undo/layout).
 */
export type CanvasMotionHint = 'none' | 'drag' | 'move' | 'history' | 'layout';

export interface SelectionState {
  nodeIds: string[];
  zoneIds: string[];
  connectorIds: string[];
  textBoxIds: string[];
}

export interface ViewportState {
  /** World-origin offset in screen pixels relative to the canvas center. */
  panX: number;
  panY: number;
  /** Zoom scale factor (`0.25` to `3.0`). */
  zoom: number;
}

export interface EditorSettings {
  theme: ThemeMode;
  showGrid: boolean;
  projectFlatIcons: boolean;
  showNodeDescriptions: boolean;
  emptyDragBehavior: EmptyDragBehavior;
  wheelBehavior: WheelBehavior;
  sidebarCollapsed: boolean;
}

export interface ClipboardPayload {
  items: NodeItem[];
  viewNodes: ViewNode[];
  zones: Zone[];
  connectors: Connector[];
  textBoxes: TextBox[];
}

export interface IconCatalogEntry {
  id: string;
  name: string;
  packId: string;
  category: string;
  keywords: readonly string[];
  accentColor: string;
  glyph?: string;
  url?: string;
  isIsometric?: boolean;
}

export interface IconPack {
  id: string;
  name: string;
  license: string;
  attribution?: string;
  icons: readonly IconCatalogEntry[];
}

export interface LocalDiagramSummary {
  id: string;
  title: string;
  revision: number;
  updatedAt: string;
  source: 'local' | 'server';
}

export interface RemoteDiagramNotice {
  diagramId: string;
  title: string;
  action: 'created' | 'updated';
}

/** Ephemeral directional zoom animation cue played when drilling into or out of linked views (ADR-0013). */
export interface ViewTransitionState {
  direction: 'in' | 'out';
  seq: number;
}

/** Distraction-free step-through presentation mode state (ADR-0008). */
export interface PresentationState {
  active: boolean;
  progressiveReveal: boolean;
  revealStep: number;
  returnViewId: string | null;
  returnViewport: ViewportState | null;
}

export interface EditorStoreState {
  // Persisted diagram document & history
  diagramId: string;
  revision: number;
  updatedAt: string;
  document: DiagramDocument;
  activeViewId: string;
  past: DiagramDocument[];
  future: DiagramDocument[];
  dirty: boolean;

  // Ephemeral interaction state
  tool: EditorTool;
  activeIconId: string;
  /** Icon ID currently being dragged from the Icons panel onto the canvas, if any. */
  draggingIconId: string | null;
  /** Motion profile for canvas transform transitions driven by the latest state mutation. */
  motionHint: CanvasMotionHint;
  /** Latest drill-in / drill-out transition cue for canvas view animations (ADR-0013). */
  viewTransition: ViewTransitionState | null;
  selection: SelectionState;
  hoveredNodeId: string | null;
  hoveredConnectorId: string | null;
  viewport: ViewportState;
  clipboard: ClipboardPayload | null;

  // Shell & UI state (ADR-0009)
  leftPanelTab: WorkspacePanelTab;
  activeModal: WorkspaceModal | null;
  validationOpen: boolean;
  commandPaletteOpen: boolean;
  settings: EditorSettings;
  presentation: PresentationState;
  /** Whether zone network badges and node IP/sub-labels are displayed (UI view state, not persisted in document). */
  showNetworkBadges: boolean;
  /** Connector link categories currently hidden on the canvas (UI view state, not persisted in document). */
  hiddenConnectorCategories: ConnectorCategory[];
  /** Whether overlay dots and the overlay legend are displayed (UI view state, not persisted in document). */
  showOverlays: boolean;
  /** Connector label pill display density (UI view state, not persisted in document). */
  connectorLabelMode: ConnectorLabelMode;

  // Storage / sync state
  syncMode: SyncMode;
  serverAvailable: boolean;
  savedDiagrams: LocalDiagramSummary[];
  validationIssues: ValidationIssue[];
  lastError: string | null;
  /** Epoch timestamp (ms) of the most recent explicit save, used for subtle save confirmation feedback. */
  lastSavedAt: number | null;
  remoteNotice: RemoteDiagramNotice | null;
  /** True when viewing a stateless `#s=v1...` URL snapshot isolated from workspace persistence (ADR-0010). */
  sharedSnapshotMode: boolean;

  // Document command & history actions
  executeCommand: (command: DiagramCommand) => void;
  executeCommands: (commands: DiagramCommand[]) => void;
  beginTransaction: () => void;
  commitTransaction: () => void;
  /**
   * Aborts an open drag/slider transaction and restores the pre-transaction document snapshot
   * without pushing a history entry. Returns `true` if an active transaction was rolled back.
   */
  rollbackTransaction: () => boolean;
  undo: () => void;
  redo: () => void;
  runAutoLayout: (strategy: LayoutStrategy) => void;
  /** Populates the currently active view with a built-in starter template in one undoable step. */
  applyTemplateToActiveView: (templateId: string) => void;
  /** Replaces the active view contents with an imported diagram's primary view in one undoable step. */
  applyDocumentToActiveView: (imported: DiagramDocument) => void;
  /** Persists and activates an imported diagram document as a brand-new saved diagram. */
  createFromDocument: (imported: DiagramDocument) => Promise<void>;
  setDocument: (
    document: DiagramDocument,
    meta?: { id?: string; revision?: number; updatedAt?: string; markClean?: boolean }
  ) => void;
  applyRemoteSync: (record: {
    id: string;
    revision: number;
    updatedAt: string;
    document: DiagramDocument;
  }) => void;
  importJsonText: (rawJson: string) => void;
  addCustomIcon: (icon: CustomIcon) => void;
  removeCustomIcon: (iconId: string) => void;
  /** Creates or updates a document-level overlay network (undoable). */
  upsertOverlay: (overlay: OverlayNetwork) => void;
  /** Removes a document-level overlay network and cleans stale node references (undoable). */
  removeOverlay: (id: string) => void;
  /** Atomically updates a zone's CIDR and rewrites matching member node IPv4 addresses (undoable). */
  renumberZoneSubnet: (zoneId: string, newCidr: string, updateGateway?: boolean) => void;

  // Selection, clipboard & keyboard editing actions
  setSelection: (next: Partial<SelectionState>) => void;
  toggleNodeSelection: (nodeId: string) => void;
  selectAll: () => void;
  clearSelection: () => void;
  deleteSelection: () => void;
  copySelection: () => void;
  pasteClipboard: () => void;
  duplicateSelection: () => void;
  nudgeSelection: (dx: number, dy: number) => void;
  /** Wraps selected nodes in a 1-tile-padded bounding zone and returns the new zone ID, or `null` if no nodes are selected. */
  wrapSelectionInZone: (label?: string, color?: string) => string | null;
  /** Aligns 2+ selected nodes along `'x'` or `'y'` without tile collisions in a single undo step. */
  alignSelectedNodes: (axis: 'x' | 'y') => void;
  /** Distributes 3+ selected nodes evenly along `'x'` or `'y'` without tile collisions in a single undo step. */
  distributeSelectedNodes: (axis: 'x' | 'y') => void;
  /** Sends all selected elements on the active view to `'front'` or `'back'` z-order in a single undo step. */
  reorderSelection: (position: 'front' | 'back') => void;
  /** Returns the nearest collision-free tile to `tile` on the active view. */
  findFreeTileNear: (tile: Coords) => Coords;

  /** Hydrates a sanitized shared URL snapshot in isolated preview mode (no auto-save / no WebSocket sync). */
  loadSharedSnapshot: (document: DiagramDocument) => void;
  /** Saves the active shared snapshot as a brand-new copy in the workspace and exits snapshot mode. */
  saveSharedSnapshotCopy: () => Promise<void>;
  /** Dismisses the active shared snapshot, clears the URL hash, and restores the workspace diagram. */
  dismissSharedSnapshot: () => Promise<void>;

  // Multi-view & hierarchical drill-down actions (ADR-0013)
  /** Switches the active view if `viewId` exists in the document, clearing selection and hover state. */
  setActiveView: (viewId: string) => void;
  /** Creates (or duplicates) a view, switches to it, clears selection, and returns the new view ID. */
  createView: (name?: string, duplicateFromViewId?: string, parentViewId?: string) => string;
  /** Renames an existing view while preserving its description. */
  renameView: (viewId: string, name: string) => void;
  /** Deletes a view when at least two views exist and updates `activeViewId` to its parent or nearest remaining view. */
  deleteView: (viewId: string) => void;
  /** Drills into a target detail view with a zoom-in transition (ADR-0013). */
  drillIntoView: (targetViewId: string) => void;
  /** Zooms out from the active view to its `parentViewId` with a zoom-out transition (ADR-0013). */
  drillOutToParent: () => void;
  /** Atomically creates a child detail view for a node, links it, and zooms into it. */
  createLinkedViewForNode: (nodeId: string) => string | null;
  /** Atomically creates a child detail view for a zone, links it, and zooms into it. */
  createLinkedViewForZone: (zoneId: string) => string | null;
  /** Links or unlinks a node to an existing target view in the document. */
  linkNodeToView: (nodeId: string, targetViewId: string | null) => void;
  /** Links or unlinks a zone to an existing target view in the document. */
  linkZoneToView: (zoneId: string, targetViewId: string | null) => void;
  /** Updates a view's `parentViewId` (`null` detaches it to root) while preventing cycles. */
  setViewParent: (viewId: string, parentViewId: string | null) => void;

  // Viewport & tool actions
  setTool: (tool: EditorTool) => void;
  setActiveIconId: (iconId: string) => void;
  setDraggingIconId: (iconId: string | null) => void;
  setHoveredNodeId: (nodeId: string | null) => void;
  setHoveredConnectorId: (connectorId: string | null) => void;
  setViewport: (next: Partial<ViewportState>) => void;
  zoomAtScreenPoint: (
    nextZoom: number,
    pointerX: number,
    pointerY: number,
    canvasWidth: number,
    canvasHeight: number
  ) => void;
  zoomToFit: (canvasWidth: number, canvasHeight: number) => void;

  // UI & settings actions
  setLeftPanelTab: (tab: WorkspacePanelTab) => void;
  setActiveModal: (modal: WorkspaceModal | null) => void;
  setValidationOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  updateSettings: (patch: Partial<EditorSettings>) => void;
  toggleSidebar: () => void;
  setShowNetworkBadges: (show: boolean) => void;
  toggleConnectorCategoryVisibility: (category: ConnectorCategory) => void;
  resetConnectorLayerFilters: () => void;
  setShowOverlays: (show: boolean) => void;
  setConnectorLabelMode: (mode: ConnectorLabelMode) => void;

  // Presentation mode actions (ADR-0008)
  /** Enters distraction-free presentation mode, snapshotting current view and viewport to restore on exit. */
  enterPresentation: (options?: { progressiveReveal?: boolean }) => void;
  /** Exits presentation mode and restores the pre-presentation view and viewport. */
  exitPresentation: () => void;
  /** Enables or disables progressive z-order reveal within each view during presentation. */
  setPresentationReveal: (enabled: boolean) => void;
  /** Advances (`+1`) or rewinds (`-1`) one reveal step or view; returns `true` if state changed. */
  stepPresentation: (delta: 1 | -1) => boolean;
  /** Jumps presentation directly to the specified view at reveal step 1. */
  jumpPresentationToView: (viewId: string) => void;

  // Storage & server actions
  initializeStorage: () => Promise<void>;
  refreshDiagramsList: () => Promise<void>;
  createNewDiagram: (title?: string) => Promise<void>;
  /** Instantiates a starter template diagram, persists it, and activates it cleanly. */
  createFromTemplate: (templateId: string, title?: string) => Promise<void>;
  openDiagram: (id: string) => Promise<void>;
  saveCurrentDiagram: () => Promise<void>;
  deleteDiagramById: (id: string) => Promise<void>;
  dismissRemoteNotice: () => void;
  setServerState: (patch: {
    syncMode?: SyncMode;
    serverAvailable?: boolean;
    savedDiagrams?: DiagramMeta[];
    lastError?: string | null;
  }) => void;
}
