import {
  applyCommands,
  applyTemplateToView,
  autoLayout,
  type ConnectorCategory,
  type Coords,
  type CustomIcon,
  createDiagramFromTemplate,
  createEmptyDiagram,
  DEFAULT_TILE_SIZE,
  type DiagramCommand,
  type DiagramDocument,
  type DiagramMeta,
  type DiagramView,
  diagramDocumentSchema,
  getDiagramBounds,
  getTileBounds,
  importLegacyV1Diagram,
  inferViewTransitionDirection,
  isoToScreen,
  type LayoutStrategy,
  normalizeBounds,
  type OverlayNetwork,
  SAFE_ID_REGEX,
  SCHEMA_VERSION,
  validateDiagram,
  wouldCreateViewCycle
} from '@draftcube/core';
import { create } from 'zustand';
import { computeRevealPlan } from '@/components/canvas/presentationModel';
import {
  checkServerStatus,
  connectDiagramLiveSync,
  createServerDiagram,
  deleteServerDiagram,
  getServerDiagram,
  type LiveSyncHandle,
  listServerDiagrams,
  saveServerDiagram
} from '@/services/apiClient';
import { sanitizeSvgDataUrl } from '@/services/iconPacks';
import {
  clearShareHashFromUrl,
  decodeSharedSnapshotFromHash,
  sanitizeSharedDiagram
} from '@/services/shareService';
import type {
  ClipboardPayload,
  ConnectorLabelMode,
  EditorSettings,
  EditorStoreState,
  EditorTool,
  LocalDiagramSummary,
  PresentationState,
  SelectionState,
  SyncMode,
  ViewportState,
  WorkspaceModal,
  WorkspacePanelTab
} from '@/types/editor';

const MAX_HISTORY = 100;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3.0;
const ZOOM_TO_FIT_MAX = 1.5;
const ZOOM_TO_FIT_PADDING = 80;
const PASTE_TILE_OFFSET = 2;
const LOCAL_DEBOUNCE_MS = 250;

const SETTINGS_STORAGE_KEY = 'draftcube-v2-settings';
const LOCAL_DIAGRAMS_STORAGE_KEY = 'draftcube-v2-diagrams';
const LOCAL_ACTIVE_ID_STORAGE_KEY = 'draftcube-v2-active-diagram';

/** One-time silent read fallback from pre-rebrand browser storage keys (ADR-0014). */
const LEGACY_STORAGE_KEY_FALLBACKS: Readonly<Record<string, string>> = {
  [SETTINGS_STORAGE_KEY]: 'fossflow-v2-settings',
  [LOCAL_DIAGRAMS_STORAGE_KEY]: 'fossflow-v2-diagrams',
  [LOCAL_ACTIVE_ID_STORAGE_KEY]: 'fossflow-v2-active-diagram'
};

const EMPTY_SELECTION: SelectionState = {
  nodeIds: [],
  zoneIds: [],
  connectorIds: [],
  textBoxIds: []
};

const DEFAULT_SETTINGS: EditorSettings = {
  theme: 'dark',
  showGrid: true,
  projectFlatIcons: true,
  showNodeDescriptions: true,
  emptyDragBehavior: 'marquee',
  wheelBehavior: 'auto',
  sidebarCollapsed: false
};

const DEFAULT_PRESENTATION: PresentationState = {
  active: false,
  progressiveReveal: false,
  revealStep: 1,
  returnViewId: null,
  returnViewport: null
};

interface StoredLocalDiagram {
  id: string;
  revision: number;
  updatedAt: string;
  document: DiagramDocument;
}

let activeTransactionBase: DiagramDocument | null = null;
let activeTransactionBaseFuture: DiagramDocument[] = [];
let activeTransactionBaseDirty = false;
let activeSyncHandle: LiveSyncHandle | null = null;
let localPersistTimer: ReturnType<typeof setTimeout> | null = null;

const clearActiveTransaction = (): void => {
  activeTransactionBase = null;
  activeTransactionBaseFuture = [];
  activeTransactionBaseDirty = false;
};

const clampZoom = (zoom: number): number => {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
};

const dedupIds = (ids: readonly string[]): string[] => Array.from(new Set(ids));

const normalizeZero = (value: number): number => (value === 0 ? 0 : value);

/**
 * Finds the closest integer isometric tile to `tile` that is not present in
 * `occupiedTiles` (keyed as `"x,y"`), searching outward in Euclidean-sorted rings.
 *
 * @param tile - Preferred target tile coordinates.
 * @param occupiedTiles - Set of occupied `"x,y"` tile keys to avoid.
 * @returns Nearest collision-free integer tile coordinates.
 */
export const findNearestFreeTile = (tile: Coords, occupiedTiles: ReadonlySet<string>): Coords => {
  const baseX = normalizeZero(Math.round(tile.x));
  const baseY = normalizeZero(Math.round(tile.y));
  if (!occupiedTiles.has(`${baseX},${baseY}`)) {
    return { x: baseX, y: baseY };
  }

  for (let radius = 1; ; radius += 1) {
    const candidates: Array<{ dx: number; dy: number; distSq: number }> = [];
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        candidates.push({ dx, dy, distSq: dx * dx + dy * dy });
      }
    }
    candidates.sort((a, b) => a.distSq - b.distSq || a.dy - b.dy || a.dx - b.dx);
    for (const candidate of candidates) {
      const x = normalizeZero(baseX + candidate.dx);
      const y = normalizeZero(baseY + candidate.dy);
      if (!occupiedTiles.has(`${x},${y}`)) {
        return { x, y };
      }
    }
  }
};

const findNearestFreeTileOnLine = (
  fixedCoord: number,
  startCoord: number,
  fixedAxis: 'x' | 'y',
  occupiedTiles: ReadonlySet<string>
): Coords => {
  const fixed = normalizeZero(fixedCoord);
  const start = normalizeZero(startCoord);
  for (let offset = 0; ; offset += 1) {
    const candidates = offset === 0 ? [start] : [start + offset, start - offset];
    for (const rawCoord of candidates) {
      const coord = normalizeZero(rawCoord);
      const tile: Coords = fixedAxis === 'x' ? { x: fixed, y: coord } : { x: coord, y: fixed };
      if (!occupiedTiles.has(`${tile.x},${tile.y}`)) {
        return tile;
      }
    }
  }
};

const allocatePrefixedId = (
  prefix: string,
  startIndex: number,
  existingIds: ReadonlySet<string>
): string => {
  let index = Math.max(1, startIndex);
  let candidate = `${prefix}-${index}`;
  while (existingIds.has(candidate)) {
    index += 1;
    candidate = `${prefix}-${index}`;
  }
  return candidate;
};

const resolveActiveView = (doc: DiagramDocument, viewId: string): DiagramView => {
  const found = doc.views.find((v) => v.id === viewId) ?? doc.views[0];
  if (!found) {
    throw new Error('Diagram contains no views.');
  }
  return found;
};

const pruneSelection = (
  selection: SelectionState,
  doc: DiagramDocument,
  viewId: string
): SelectionState => {
  const view = doc.views.find((v) => v.id === viewId) ?? doc.views[0];
  if (!view) return { ...EMPTY_SELECTION };

  const nodeIdsSet = new Set(view.items.map((item) => item.id));
  const zoneIdsSet = new Set(view.zones.map((zone) => zone.id));
  const connectorIdsSet = new Set(view.connectors.map((conn) => conn.id));
  const textBoxIdsSet = new Set(view.textBoxes.map((tb) => tb.id));

  return {
    nodeIds: selection.nodeIds.filter((id) => nodeIdsSet.has(id)),
    zoneIds: selection.zoneIds.filter((id) => zoneIdsSet.has(id)),
    connectorIds: selection.connectorIds.filter((id) => connectorIdsSet.has(id)),
    textBoxIds: selection.textBoxIds.filter((id) => textBoxIdsSet.has(id))
  };
};

const makeUniqueId = (rawBase: string, existingIds: Set<string>): string => {
  const cleanBase = rawBase.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/^[^a-zA-Z0-9]+/, '') || 'item';
  const candidateBase = `${cleanBase}-copy`.slice(0, 120);
  if (SAFE_ID_REGEX.test(candidateBase) && !existingIds.has(candidateBase)) {
    existingIds.add(candidateBase);
    return candidateBase;
  }

  let index = 2;
  while (true) {
    const suffix = `-${index}`;
    const candidate = `${candidateBase.slice(0, 128 - suffix.length)}${suffix}`;
    if (!existingIds.has(candidate)) {
      existingIds.add(candidate);
      return candidate;
    }
    index += 1;
  }
};

const makeSafeDiagramId = (title: string): string => {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'diagram';
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${slug}-${suffix}`;
};

const createStarterDiagram = (): DiagramDocument => {
  const base = createEmptyDiagram('Cloud Web Architecture', 'starter-vpc');
  const { document } = applyCommands(base, [
    {
      type: 'upsertZone',
      viewId: 'main',
      id: 'zone-vpc',
      from: { x: 0, y: 0 },
      to: { x: 6, y: 4 },
      color: 'blue',
      label: 'Production VPC'
    },
    {
      type: 'upsertNode',
      viewId: 'main',
      id: 'web-gateway',
      name: 'API Gateway',
      icon: 'core:gateway',
      tile: { x: 1, y: 2 }
    },
    {
      type: 'upsertNode',
      viewId: 'main',
      id: 'api-server',
      name: 'App Server',
      icon: 'core:server',
      tile: { x: 3, y: 2 }
    },
    {
      type: 'upsertNode',
      viewId: 'main',
      id: 'primary-db',
      name: 'PostgreSQL',
      icon: 'core:database',
      tile: { x: 5, y: 2 }
    },
    {
      type: 'connectNodes',
      viewId: 'main',
      id: 'conn-gw-api',
      sourceItemId: 'web-gateway',
      targetItemId: 'api-server',
      description: 'HTTPS',
      animated: true
    },
    {
      type: 'connectNodes',
      viewId: 'main',
      id: 'conn-api-db',
      sourceItemId: 'api-server',
      targetItemId: 'primary-db',
      description: 'SQL'
    }
  ]);
  return document;
};

const safeLocalStorageGet = (key: string): string | null => {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const direct = window.localStorage.getItem(key);
    if (direct !== null) return direct;
    const legacyKey = LEGACY_STORAGE_KEY_FALLBACKS[key];
    if (!legacyKey) return null;
    const legacyValue = window.localStorage.getItem(legacyKey);
    if (legacyValue !== null) {
      window.localStorage.setItem(key, legacyValue);
      return legacyValue;
    }
    return null;
  } catch {
    return null;
  }
};

const safeLocalStorageSet = (key: string, value: string): void => {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
};

const loadStoredSettings = (): EditorSettings => {
  const raw = safeLocalStorageGet(SETTINGS_STORAGE_KEY);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(raw) as Partial<EditorSettings>;
    return {
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      showGrid: typeof parsed.showGrid === 'boolean' ? parsed.showGrid : true,
      projectFlatIcons:
        typeof parsed.projectFlatIcons === 'boolean' ? parsed.projectFlatIcons : true,
      showNodeDescriptions:
        typeof parsed.showNodeDescriptions === 'boolean' ? parsed.showNodeDescriptions : true,
      emptyDragBehavior: parsed.emptyDragBehavior === 'pan' ? 'pan' : 'marquee',
      wheelBehavior:
        parsed.wheelBehavior === 'trackpad' || parsed.wheelBehavior === 'mouse'
          ? parsed.wheelBehavior
          : 'auto',
      sidebarCollapsed:
        typeof parsed.sidebarCollapsed === 'boolean' ? parsed.sidebarCollapsed : false
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
};

const saveStoredSettings = (settings: EditorSettings): void => {
  safeLocalStorageSet(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
};

const loadLocalDiagramsMap = (): Record<string, StoredLocalDiagram> => {
  const raw = safeLocalStorageGet(LOCAL_DIAGRAMS_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, StoredLocalDiagram>;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const valid: Record<string, StoredLocalDiagram> = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== 'object') continue;
      const docResult = diagramDocumentSchema.safeParse(entry.document);
      if (!docResult.success) continue;
      valid[id] = {
        id,
        revision: typeof entry.revision === 'number' ? entry.revision : 1,
        updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date().toISOString(),
        document: docResult.data
      };
    }
    return valid;
  } catch {
    return {};
  }
};

const saveLocalDiagramsMap = (records: Record<string, StoredLocalDiagram>): void => {
  safeLocalStorageSet(LOCAL_DIAGRAMS_STORAGE_KEY, JSON.stringify(records));
};

const toLocalSummaries = (records: Record<string, StoredLocalDiagram>): LocalDiagramSummary[] => {
  return Object.values(records)
    .map((entry) => ({
      id: entry.id,
      title: entry.document.title,
      revision: entry.revision,
      updatedAt: entry.updatedAt,
      source: 'local' as const
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
};

const toServerSummaries = (metas: readonly DiagramMeta[]): LocalDiagramSummary[] => {
  return metas.map((meta) => ({
    id: meta.id,
    title: meta.title,
    revision: meta.revision,
    updatedAt: meta.updatedAt,
    source: 'server' as const
  }));
};

const scheduleLocalPersist = (getState: () => EditorStoreState): void => {
  if (localPersistTimer !== null) {
    clearTimeout(localPersistTimer);
    localPersistTimer = null;
  }
  if (getState().sharedSnapshotMode) return;
  localPersistTimer = setTimeout(() => {
    localPersistTimer = null;
    const state = getState();
    if (state.serverAvailable || state.sharedSnapshotMode) return;
    const records = loadLocalDiagramsMap();
    records[state.diagramId] = {
      id: state.diagramId,
      revision: state.revision,
      updatedAt: state.updatedAt,
      document: state.document
    };
    saveLocalDiagramsMap(records);
    safeLocalStorageSet(LOCAL_ACTIVE_ID_STORAGE_KEY, state.diagramId);
  }, LOCAL_DEBOUNCE_MS);
};

const disconnectLiveSync = (): void => {
  if (activeSyncHandle) {
    activeSyncHandle.disconnect();
    activeSyncHandle = null;
  }
};

const initialDocument = createEmptyDiagram('Untitled', 'untitled');

/**
 * Single Zustand store backing the Draftcube v2 editor document, command history,
 * selection/clipboard, viewport math, settings, and local/server persistence.
 */
export const useEditorStore = create<EditorStoreState>((set, get) => {
  const connectToServerDiagram = (diagramId: string): void => {
    disconnectLiveSync();
    activeSyncHandle = connectDiagramLiveSync({
      diagramId,
      onEvent: (event) => {
        if (event.type === 'diagram:sync') {
          get().applyRemoteSync({
            id: event.diagramId,
            revision: event.revision,
            updatedAt: event.updatedAt,
            document: event.document
          });
        } else if (event.type === 'diagram:deleted') {
          if (event.diagramId === get().diagramId) {
            set({ lastError: `Diagram "${event.diagramId}" was deleted remotely.` });
            void get().refreshDiagramsList();
          }
        } else if (event.type === 'catalog:changed') {
          void get().refreshDiagramsList();
          if (event.action === 'created' && event.diagramId !== get().diagramId) {
            set({
              remoteNotice: {
                diagramId: event.diagramId,
                title: event.title ?? event.diagramId,
                action: 'created'
              }
            });
          } else if (
            event.action === 'deleted' &&
            get().remoteNotice?.diagramId === event.diagramId
          ) {
            set({ remoteNotice: null });
          }
        }
      },
      onStatusChange: (status) => {
        let syncMode: SyncMode;
        if (status === 'connected') {
          syncMode = 'server-connected';
        } else if (status === 'connecting' || status === 'reconnecting') {
          syncMode = 'server-syncing';
        } else {
          syncMode = get().serverAvailable ? 'server-offline' : 'local';
        }
        set({ syncMode });
      }
    });
  };

  const persistAndActivateNewDiagram = async (
    doc: DiagramDocument,
    localId: string
  ): Promise<void> => {
    if (get().serverAvailable) {
      try {
        const created = await createServerDiagram(doc);
        const metas = await listServerDiagrams();
        get().setDocument(created.document, {
          id: created.id,
          revision: created.revision,
          updatedAt: created.updatedAt,
          markClean: true
        });
        set({
          savedDiagrams: toServerSummaries(metas),
          syncMode: 'server-connected',
          sharedSnapshotMode: false,
          lastError: null
        });
        clearShareHashFromUrl();
        safeLocalStorageSet(LOCAL_ACTIVE_ID_STORAGE_KEY, created.id);
        connectToServerDiagram(created.id);
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to create diagram.';
        set({ lastError: message, syncMode: 'server-offline' });
        throw error;
      }
    }

    const now = new Date().toISOString();
    const localMap = loadLocalDiagramsMap();
    localMap[localId] = {
      id: localId,
      revision: 1,
      updatedAt: now,
      document: doc
    };
    saveLocalDiagramsMap(localMap);
    safeLocalStorageSet(LOCAL_ACTIVE_ID_STORAGE_KEY, localId);
    clearShareHashFromUrl();

    get().setDocument(doc, {
      id: localId,
      revision: 1,
      updatedAt: now,
      markClean: true
    });
    set({
      savedDiagrams: toLocalSummaries(localMap),
      syncMode: 'local',
      sharedSnapshotMode: false
    });
  };

  return {
    diagramId: 'untitled',
    revision: 1,
    updatedAt: new Date().toISOString(),
    document: initialDocument,
    activeViewId: 'main',
    past: [],
    future: [],
    dirty: false,

    tool: 'select',
    activeIconId: 'core:server',
    draggingIconId: null,
    motionHint: 'none',
    viewTransition: null,
    selection: { ...EMPTY_SELECTION },
    hoveredNodeId: null,
    hoveredConnectorId: null,
    viewport: { panX: 0, panY: 0, zoom: 1 },
    clipboard: null,

    leftPanelTab: 'icons',
    activeModal: null,
    validationOpen: false,
    commandPaletteOpen: false,
    settings: { ...DEFAULT_SETTINGS },
    presentation: { ...DEFAULT_PRESENTATION },
    showNetworkBadges: true,
    hiddenConnectorCategories: [],
    showOverlays: true,
    connectorLabelMode: 'compact',

    syncMode: 'local',
    serverAvailable: false,
    savedDiagrams: [],
    validationIssues: validateDiagram(initialDocument),
    lastError: null,
    lastSavedAt: null,
    remoteNotice: null,
    sharedSnapshotMode: false,

    executeCommand: (command: DiagramCommand) => {
      get().executeCommands([command]);
    },

    executeCommands: (commands: DiagramCommand[]) => {
      if (commands.length === 0) return;

      const state = get();
      let result: ReturnType<typeof applyCommands>;
      try {
        result = applyCommands(state.document, commands);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to apply command.';
        set({ lastError: message });
        throw error;
      }

      const { document: nextDoc, previous } = result;
      const nextIssues = validateDiagram(nextDoc);
      const nextActiveViewId = nextDoc.views.some((v) => v.id === state.activeViewId)
        ? state.activeViewId
        : (nextDoc.views[0]?.id ?? 'main');

      if (activeTransactionBase !== null) {
        set({
          document: nextDoc,
          activeViewId: nextActiveViewId,
          future: [],
          dirty: true,
          motionHint: 'drag',
          validationIssues: nextIssues,
          lastError: null
        });
        return;
      }

      const nextPast = [...state.past, previous].slice(-MAX_HISTORY);
      set({
        document: nextDoc,
        activeViewId: nextActiveViewId,
        past: nextPast,
        future: [],
        dirty: true,
        motionHint: 'move',
        validationIssues: nextIssues,
        lastError: null
      });
      scheduleLocalPersist(get);
    },

    beginTransaction: () => {
      if (activeTransactionBase === null) {
        const state = get();
        activeTransactionBase = structuredClone(state.document);
        activeTransactionBaseFuture = state.future;
        activeTransactionBaseDirty = state.dirty;
        set({ motionHint: 'drag' });
      }
    },

    commitTransaction: () => {
      if (activeTransactionBase === null) return;
      const baseSnapshot = activeTransactionBase;
      clearActiveTransaction();

      const state = get();
      // Skip pushing an undo entry when a drag/transaction produced zero state changes.
      if (JSON.stringify(baseSnapshot) === JSON.stringify(state.document)) {
        return;
      }

      const nextPast = [...state.past, baseSnapshot].slice(-MAX_HISTORY);
      set({
        past: nextPast,
        future: [],
        dirty: true,
        motionHint: 'move'
      });
      scheduleLocalPersist(get);
    },

    rollbackTransaction: () => {
      if (activeTransactionBase === null) return false;
      const baseSnapshot = activeTransactionBase;
      const baseFuture = activeTransactionBaseFuture;
      const baseDirty = activeTransactionBaseDirty;
      clearActiveTransaction();

      const state = get();
      const nextActiveViewId = baseSnapshot.views.some((v) => v.id === state.activeViewId)
        ? state.activeViewId
        : (baseSnapshot.views[0]?.id ?? 'main');

      set({
        document: baseSnapshot,
        activeViewId: nextActiveViewId,
        future: baseFuture,
        dirty: baseDirty,
        motionHint: 'move',
        selection: pruneSelection(state.selection, baseSnapshot, nextActiveViewId),
        validationIssues: validateDiagram(baseSnapshot),
        lastError: null
      });
      return true;
    },

    undo: () => {
      clearActiveTransaction();
      const state = get();
      if (state.past.length === 0) return;

      const previous = state.past[state.past.length - 1];
      if (!previous) return;

      const nextPast = state.past.slice(0, -1);
      const nextFuture = [structuredClone(state.document), ...state.future].slice(0, MAX_HISTORY);
      const nextActiveViewId = previous.views.some((v) => v.id === state.activeViewId)
        ? state.activeViewId
        : (previous.views[0]?.id ?? 'main');

      set({
        document: previous,
        activeViewId: nextActiveViewId,
        past: nextPast,
        future: nextFuture,
        dirty: true,
        motionHint: 'history',
        selection: pruneSelection(state.selection, previous, nextActiveViewId),
        validationIssues: validateDiagram(previous),
        lastError: null
      });
      scheduleLocalPersist(get);
    },

    redo: () => {
      clearActiveTransaction();
      const state = get();
      if (state.future.length === 0) return;

      const nextDoc = state.future[0];
      if (!nextDoc) return;

      const nextFuture = state.future.slice(1);
      const nextPast = [...state.past, structuredClone(state.document)].slice(-MAX_HISTORY);
      const nextActiveViewId = nextDoc.views.some((v) => v.id === state.activeViewId)
        ? state.activeViewId
        : (nextDoc.views[0]?.id ?? 'main');

      set({
        document: nextDoc,
        activeViewId: nextActiveViewId,
        past: nextPast,
        future: nextFuture,
        dirty: true,
        motionHint: 'history',
        selection: pruneSelection(state.selection, nextDoc, nextActiveViewId),
        validationIssues: validateDiagram(nextDoc),
        lastError: null
      });
      scheduleLocalPersist(get);
    },

    runAutoLayout: (strategy: LayoutStrategy) => {
      clearActiveTransaction();
      const state = get();
      const previous = structuredClone(state.document);
      const nextDoc = autoLayout(state.document, state.activeViewId, strategy);
      const nextPast = [...state.past, previous].slice(-MAX_HISTORY);

      set({
        document: nextDoc,
        past: nextPast,
        future: [],
        dirty: true,
        motionHint: 'layout',
        validationIssues: validateDiagram(nextDoc),
        lastError: null
      });
      scheduleLocalPersist(get);
    },

    applyTemplateToActiveView: (templateId: string) => {
      clearActiveTransaction();
      const state = get();
      const previous = structuredClone(state.document);
      let nextDoc: DiagramDocument;
      try {
        nextDoc = applyTemplateToView(state.document, state.activeViewId, templateId);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to apply template.';
        set({ lastError: message });
        throw error;
      }

      const nextPast = [...state.past, previous].slice(-MAX_HISTORY);

      set({
        document: nextDoc,
        past: nextPast,
        future: [],
        dirty: true,
        motionHint: 'layout',
        selection: { ...EMPTY_SELECTION },
        hoveredNodeId: null,
        hoveredConnectorId: null,
        validationIssues: validateDiagram(nextDoc),
        lastError: null
      });
      scheduleLocalPersist(get);
    },

    applyDocumentToActiveView: (imported: DiagramDocument) => {
      clearActiveTransaction();
      const sourceView = imported.views[0];
      if (!sourceView) {
        set({ lastError: 'Imported diagram does not contain a view.' });
        return;
      }

      const state = get();
      const previous = structuredClone(state.document);
      const nextDoc = structuredClone(state.document);
      const targetView = nextDoc.views.find((v) => v.id === state.activeViewId) ?? nextDoc.views[0];
      if (!targetView) return;

      const existingItemMap = new Map(nextDoc.items.map((item) => [item.id, item]));
      for (const item of imported.items) {
        existingItemMap.set(item.id, structuredClone(item));
      }
      nextDoc.items = Array.from(existingItemMap.values());

      const existingColorIds = new Set(nextDoc.colors.map((c) => c.id));
      for (const color of imported.colors) {
        if (!existingColorIds.has(color.id)) {
          nextDoc.colors.push(structuredClone(color));
        }
      }

      const existingOverlayIds = new Set(nextDoc.overlays.map((o) => o.id));
      for (const overlay of imported.overlays) {
        if (!existingOverlayIds.has(overlay.id)) {
          nextDoc.overlays.push(structuredClone(overlay));
        }
      }

      targetView.items = structuredClone(sourceView.items);
      targetView.zones = structuredClone(sourceView.zones);
      targetView.connectors = structuredClone(sourceView.connectors);
      targetView.textBoxes = structuredClone(sourceView.textBoxes);

      const nextPast = [...state.past, previous].slice(-MAX_HISTORY);
      set({
        document: nextDoc,
        past: nextPast,
        future: [],
        dirty: true,
        motionHint: 'layout',
        selection: { ...EMPTY_SELECTION },
        hoveredNodeId: null,
        hoveredConnectorId: null,
        validationIssues: validateDiagram(nextDoc),
        lastError: null
      });
      scheduleLocalPersist(get);
    },

    setDocument: (document, meta) => {
      clearActiveTransaction();
      const state = get();
      const nextId = meta?.id ?? document.id ?? state.diagramId;
      const nextRevision = meta?.revision ?? state.revision;
      const nextUpdatedAt = meta?.updatedAt ?? new Date().toISOString();
      const nextActiveViewId = document.views[0]?.id ?? 'main';

      set({
        diagramId: nextId,
        revision: nextRevision,
        updatedAt: nextUpdatedAt,
        document,
        activeViewId: nextActiveViewId,
        past: [],
        future: [],
        dirty: !meta?.markClean,
        motionHint: 'none',
        viewTransition: null,
        selection: { ...EMPTY_SELECTION },
        hoveredNodeId: null,
        presentation: { ...DEFAULT_PRESENTATION },
        validationIssues: validateDiagram(document),
        lastError: null
      });
    },

    applyRemoteSync: (record) => {
      const state = get();
      if (record.id !== state.diagramId) return;
      if (record.revision < state.revision) return;

      clearActiveTransaction();
      const nextActiveViewId = record.document.views.some((v) => v.id === state.activeViewId)
        ? state.activeViewId
        : (record.document.views[0]?.id ?? 'main');

      const updatedSummaries = state.savedDiagrams.map((summary) =>
        summary.id === record.id
          ? {
              ...summary,
              title: record.document.title,
              revision: record.revision,
              updatedAt: record.updatedAt
            }
          : summary
      );

      // Update document and revision without resetting user's viewport or triggering a save loop.
      set({
        revision: record.revision,
        updatedAt: record.updatedAt,
        document: record.document,
        activeViewId: nextActiveViewId,
        dirty: false,
        motionHint: 'move',
        selection: pruneSelection(state.selection, record.document, nextActiveViewId),
        validationIssues: validateDiagram(record.document),
        savedDiagrams: updatedSummaries,
        lastError: null
      });
    },

    importJsonText: (rawJson: string) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawJson);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Invalid JSON syntax.';
        set({ lastError: message });
        throw new Error(`Invalid JSON: ${message}`);
      }

      let imported: DiagramDocument;
      const isExplicitV2 =
        typeof parsed === 'object' &&
        parsed !== null &&
        !Array.isArray(parsed) &&
        (parsed as { schemaVersion?: unknown }).schemaVersion === SCHEMA_VERSION;

      if (isExplicitV2) {
        const v2Parsed = diagramDocumentSchema.safeParse(parsed);
        if (!v2Parsed.success) {
          const message = v2Parsed.error.issues[0]?.message ?? 'Invalid v2 diagram document.';
          set({ lastError: message });
          throw v2Parsed.error;
        }
        imported = v2Parsed.data;
      } else {
        try {
          imported = importLegacyV1Diagram(parsed);
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : 'JSON does not match Draftcube v1 or v2 schema.';
          set({ lastError: message });
          throw error;
        }
      }

      activeTransactionBase = null;
      const state = get();
      const previous = structuredClone(state.document);
      const nextPast = [...state.past, previous].slice(-MAX_HISTORY);
      const nextActiveViewId = imported.views[0]?.id ?? 'main';

      set({
        document: imported,
        activeViewId: nextActiveViewId,
        past: nextPast,
        future: [],
        dirty: true,
        motionHint: 'none',
        selection: { ...EMPTY_SELECTION },
        validationIssues: validateDiagram(imported),
        lastError: null
      });
      scheduleLocalPersist(get);
    },

    addCustomIcon: (icon: CustomIcon) => {
      const sanitizedUrl = icon.url.trim().toLowerCase().startsWith('data:image/svg+xml')
        ? sanitizeSvgDataUrl(icon.url) || icon.url
        : icon.url;
      get().executeCommand({
        type: 'upsertCustomIcon',
        icon: { ...icon, url: sanitizedUrl }
      });
    },

    removeCustomIcon: (iconId: string) => {
      get().executeCommand({
        type: 'removeCustomIcon',
        id: iconId
      });
      if (get().activeIconId === iconId) {
        set({ activeIconId: 'core:server' });
      }
    },

    upsertOverlay: (overlay: OverlayNetwork) => {
      get().executeCommand({
        type: 'upsertOverlay',
        overlay
      });
    },

    removeOverlay: (id: string) => {
      get().executeCommand({
        type: 'removeOverlay',
        id
      });
    },

    renumberZoneSubnet: (zoneId: string, newCidr: string, updateGateway = true) => {
      get().executeCommand({
        type: 'renumberZoneSubnet',
        viewId: get().activeViewId,
        zoneId,
        newCidr,
        updateGateway
      });
    },

    setSelection: (next: Partial<SelectionState>) => {
      set({
        selection: {
          nodeIds: dedupIds(next.nodeIds ?? []),
          zoneIds: dedupIds(next.zoneIds ?? []),
          connectorIds: dedupIds(next.connectorIds ?? []),
          textBoxIds: dedupIds(next.textBoxIds ?? [])
        }
      });
    },

    toggleNodeSelection: (nodeId: string) => {
      const state = get();
      const exists = state.selection.nodeIds.includes(nodeId);
      const nextNodeIds = exists
        ? state.selection.nodeIds.filter((id) => id !== nodeId)
        : [...state.selection.nodeIds, nodeId];
      set({
        selection: {
          ...state.selection,
          nodeIds: nextNodeIds
        }
      });
    },

    selectAll: () => {
      const state = get();
      const view = resolveActiveView(state.document, state.activeViewId);
      set({
        selection: {
          nodeIds: view.items.map((item) => item.id),
          zoneIds: view.zones.map((zone) => zone.id),
          connectorIds: view.connectors.map((conn) => conn.id),
          textBoxIds: view.textBoxes.map((tb) => tb.id)
        }
      });
    },

    clearSelection: () => {
      set({ selection: { ...EMPTY_SELECTION } });
    },

    deleteSelection: () => {
      const { selection, activeViewId } = get();
      const hasAny =
        selection.nodeIds.length > 0 ||
        selection.zoneIds.length > 0 ||
        selection.connectorIds.length > 0 ||
        selection.textBoxIds.length > 0;
      if (!hasAny) return;

      get().executeCommand({
        type: 'removeElements',
        viewId: activeViewId,
        nodeIds: [...selection.nodeIds],
        zoneIds: [...selection.zoneIds],
        connectorIds: [...selection.connectorIds],
        textBoxIds: [...selection.textBoxIds]
      });
      set({ selection: { ...EMPTY_SELECTION } });
    },

    copySelection: () => {
      const state = get();
      const view = resolveActiveView(state.document, state.activeViewId);
      const selectedNodes = new Set(state.selection.nodeIds);
      const selectedZones = new Set(state.selection.zoneIds);
      const selectedTextBoxes = new Set(state.selection.textBoxIds);

      const viewNodes = structuredClone(view.items.filter((vi) => selectedNodes.has(vi.id)));
      const items = structuredClone(
        state.document.items.filter((item) => selectedNodes.has(item.id))
      );
      const zones = structuredClone(view.zones.filter((zone) => selectedZones.has(zone.id)));
      const textBoxes = structuredClone(
        view.textBoxes.filter((tb) => selectedTextBoxes.has(tb.id))
      );

      // Copy connectors only when all of their node-item endpoints are part of the selection.
      const connectors = structuredClone(
        view.connectors.filter((conn) => {
          const itemRefs = conn.anchors
            .map((anchor) => anchor.ref.item)
            .filter((id): id is string => Boolean(id));
          return itemRefs.length >= 2 && itemRefs.every((id) => selectedNodes.has(id));
        })
      );

      if (
        viewNodes.length === 0 &&
        zones.length === 0 &&
        textBoxes.length === 0 &&
        connectors.length === 0
      ) {
        return;
      }

      const payload: ClipboardPayload = {
        items,
        viewNodes,
        zones,
        connectors,
        textBoxes
      };
      set({ clipboard: payload });
    },

    pasteClipboard: () => {
      const state = get();
      if (!state.clipboard) return;

      const view = resolveActiveView(state.document, state.activeViewId);
      const existingNodeIds = new Set([
        ...state.document.items.map((item) => item.id),
        ...view.items.map((vi) => vi.id)
      ]);
      const existingZoneIds = new Set(view.zones.map((z) => z.id));
      const existingConnectorIds = new Set(view.connectors.map((c) => c.id));
      const existingTextBoxIds = new Set(view.textBoxes.map((tb) => tb.id));

      const itemById = new Map(state.clipboard.items.map((item) => [item.id, item]));
      const nodeIdMap = new Map<string, string>();
      const commands: DiagramCommand[] = [];

      const newNodeIds: string[] = [];
      const newZoneIds: string[] = [];
      const newConnectorIds: string[] = [];
      const newTextBoxIds: string[] = [];

      // Choose the smallest positive paste offset that avoids colliding with any existing node tile.
      const occupiedTiles = new Set(view.items.map((vi) => `${vi.tile.x},${vi.tile.y}`));
      let pasteOffset = PASTE_TILE_OFFSET;
      if (state.clipboard.viewNodes.length > 0) {
        while (
          state.clipboard.viewNodes.some((vn) =>
            occupiedTiles.has(`${vn.tile.x + pasteOffset},${vn.tile.y + pasteOffset}`)
          )
        ) {
          pasteOffset += 1;
        }
      }

      for (const viewNode of state.clipboard.viewNodes) {
        const newId = makeUniqueId(viewNode.id, existingNodeIds);
        nodeIdMap.set(viewNode.id, newId);
        newNodeIds.push(newId);

        const targetTile = {
          x: viewNode.tile.x + pasteOffset,
          y: viewNode.tile.y + pasteOffset
        };
        occupiedTiles.add(`${targetTile.x},${targetTile.y}`);

        const sourceItem = itemById.get(viewNode.id);
        commands.push({
          type: 'upsertNode',
          viewId: state.activeViewId,
          id: newId,
          name: sourceItem?.name ?? viewNode.id,
          icon: sourceItem?.icon ?? 'core:server',
          ...(sourceItem?.description !== undefined ? { description: sourceItem.description } : {}),
          ...(sourceItem?.tags !== undefined ? { tags: [...sourceItem.tags] } : {}),
          ...(sourceItem?.ip !== undefined ? { ip: sourceItem.ip } : {}),
          ...(sourceItem?.subtitle !== undefined ? { subtitle: sourceItem.subtitle } : {}),
          ...(sourceItem?.overlays !== undefined ? { overlays: [...sourceItem.overlays] } : {}),
          tile: targetTile,
          ...(viewNode.labelHeight !== undefined ? { labelHeight: viewNode.labelHeight } : {}),
          ...(viewNode.iconScale !== undefined ? { iconScale: viewNode.iconScale } : {})
        });
      }

      for (const zone of state.clipboard.zones) {
        const newId = makeUniqueId(zone.id, existingZoneIds);
        newZoneIds.push(newId);
        commands.push({
          type: 'upsertZone',
          viewId: state.activeViewId,
          id: newId,
          from: {
            x: zone.from.x + pasteOffset,
            y: zone.from.y + pasteOffset
          },
          to: {
            x: zone.to.x + pasteOffset,
            y: zone.to.y + pasteOffset
          },
          ...(zone.color !== undefined ? { color: zone.color } : {}),
          ...(zone.label !== undefined ? { label: zone.label } : {}),
          ...(zone.network !== undefined ? { network: structuredClone(zone.network) } : {})
        });
      }

      for (const tb of state.clipboard.textBoxes) {
        const newId = makeUniqueId(tb.id, existingTextBoxIds);
        newTextBoxIds.push(newId);
        commands.push({
          type: 'upsertTextBox',
          viewId: state.activeViewId,
          id: newId,
          tile: {
            x: tb.tile.x + pasteOffset,
            y: tb.tile.y + pasteOffset
          },
          content: tb.content,
          fontSize: tb.fontSize,
          orientation: tb.orientation
        });
      }

      for (const conn of state.clipboard.connectors) {
        const itemAnchors = conn.anchors
          .map((anchor) => anchor.ref.item)
          .filter((id): id is string => Boolean(id));
        const rawSourceId = itemAnchors[0];
        const rawTargetId = itemAnchors[itemAnchors.length - 1];
        if (!rawSourceId || !rawTargetId) continue;

        const mappedSource = nodeIdMap.get(rawSourceId);
        const mappedTarget = nodeIdMap.get(rawTargetId);
        if (!mappedSource || !mappedTarget) continue;

        const waypoints = conn.anchors
          .slice(1, -1)
          .map((anchor) => anchor.ref.tile)
          .filter((tile): tile is { x: number; y: number } => Boolean(tile))
          .map((tile) => ({
            x: tile.x + pasteOffset,
            y: tile.y + pasteOffset
          }));

        const newId = makeUniqueId(conn.id, existingConnectorIds);
        newConnectorIds.push(newId);
        commands.push({
          type: 'connectNodes',
          viewId: state.activeViewId,
          id: newId,
          sourceItemId: mappedSource,
          targetItemId: mappedTarget,
          ...(waypoints.length > 0 ? { waypoints } : {}),
          ...(conn.color !== undefined ? { color: conn.color } : {}),
          width: conn.width,
          style: conn.style,
          direction: conn.direction,
          ...(conn.description !== undefined ? { description: conn.description } : {}),
          ...(conn.labelPosition !== undefined ? { labelPosition: conn.labelPosition } : {}),
          ...(conn.category !== undefined ? { category: conn.category } : {}),
          ...(conn.speed !== undefined ? { speed: conn.speed } : {})
        });
      }

      if (commands.length === 0) return;

      get().executeCommands(commands);
      set({
        selection: {
          nodeIds: newNodeIds,
          zoneIds: newZoneIds,
          connectorIds: newConnectorIds,
          textBoxIds: newTextBoxIds
        }
      });
    },

    duplicateSelection: () => {
      get().copySelection();
      get().pasteClipboard();
    },

    nudgeSelection: (dx: number, dy: number) => {
      const stepX = Math.round(dx);
      const stepY = Math.round(dy);
      if (stepX === 0 && stepY === 0) return;

      const state = get();
      const view = resolveActiveView(state.document, state.activeViewId);
      const selectedNodes = new Set(state.selection.nodeIds);
      const selectedZones = new Set(state.selection.zoneIds);
      const selectedTextBoxes = new Set(state.selection.textBoxIds);

      const commands: DiagramCommand[] = [];

      const moves = view.items
        .filter((vi) => selectedNodes.has(vi.id))
        .map((vi) => ({
          id: vi.id,
          tile: { x: vi.tile.x + stepX, y: vi.tile.y + stepY }
        }));
      if (moves.length > 0) {
        const stationaryOccupied = new Set(
          view.items
            .filter((vi) => !selectedNodes.has(vi.id))
            .map((vi) => `${vi.tile.x},${vi.tile.y}`)
        );
        const wouldCollide = moves.some((move) =>
          stationaryOccupied.has(`${move.tile.x},${move.tile.y}`)
        );
        if (!wouldCollide) {
          commands.push({
            type: 'moveNodes',
            viewId: state.activeViewId,
            moves
          });
        }
      }

      for (const zone of view.zones) {
        if (!selectedZones.has(zone.id)) continue;
        commands.push({
          type: 'upsertZone',
          viewId: state.activeViewId,
          id: zone.id,
          from: { x: zone.from.x + stepX, y: zone.from.y + stepY },
          to: { x: zone.to.x + stepX, y: zone.to.y + stepY },
          ...(zone.color !== undefined ? { color: zone.color } : {}),
          ...(zone.label !== undefined ? { label: zone.label } : {}),
          ...(zone.network !== undefined ? { network: structuredClone(zone.network) } : {})
        });
      }

      for (const tb of view.textBoxes) {
        if (!selectedTextBoxes.has(tb.id)) continue;
        commands.push({
          type: 'upsertTextBox',
          viewId: state.activeViewId,
          id: tb.id,
          tile: { x: tb.tile.x + stepX, y: tb.tile.y + stepY },
          content: tb.content,
          fontSize: tb.fontSize,
          orientation: tb.orientation
        });
      }

      if (commands.length === 0) return;
      get().executeCommands(commands);
    },

    wrapSelectionInZone: (label = 'Group', color = '#38bdf8') => {
      const state = get();
      const view = resolveActiveView(state.document, state.activeViewId);
      const selectedNodeSet = new Set(state.selection.nodeIds);
      const selectedNodes = view.items.filter((vi) => selectedNodeSet.has(vi.id));
      if (selectedNodes.length === 0) return null;

      const bounds = getTileBounds(selectedNodes.map((node) => node.tile));
      if (!bounds) return null;

      const existingZoneIds = new Set(view.zones.map((zone) => zone.id));
      const zoneId = allocatePrefixedId('zone-group', view.zones.length + 1, existingZoneIds);
      const resolvedLabel = label.trim() || 'Group';
      const resolvedColor = color.trim() || '#38bdf8';

      get().executeCommand({
        type: 'upsertZone',
        viewId: state.activeViewId,
        id: zoneId,
        from: { x: bounds.minX - 1, y: bounds.minY - 1 },
        to: { x: bounds.maxX + 1, y: bounds.maxY + 1 },
        label: resolvedLabel,
        color: resolvedColor
      });

      set({
        selection: {
          ...EMPTY_SELECTION,
          zoneIds: [zoneId]
        }
      });
      return zoneId;
    },

    alignSelectedNodes: (axis: 'x' | 'y') => {
      const state = get();
      const view = resolveActiveView(state.document, state.activeViewId);
      const selectedSet = new Set(state.selection.nodeIds);
      const selectedNodes = view.items.filter((vi) => selectedSet.has(vi.id));
      if (selectedNodes.length < 2) return;

      const otherAxis: 'x' | 'y' = axis === 'x' ? 'y' : 'x';
      const sorted = [...selectedNodes].sort(
        (a, b) =>
          a.tile[otherAxis] - b.tile[otherAxis] ||
          a.tile[axis] - b.tile[axis] ||
          a.id.localeCompare(b.id)
      );

      const avgCoord = Math.round(
        sorted.reduce((sum, node) => sum + node.tile[axis], 0) / sorted.length
      );
      const fixedCoord = normalizeZero(avgCoord);

      const occupied = new Set(
        view.items.filter((vi) => !selectedSet.has(vi.id)).map((vi) => `${vi.tile.x},${vi.tile.y}`)
      );

      const moves: Array<{ id: string; tile: Coords }> = [];
      let changed = false;

      for (const node of sorted) {
        const targetTile = findNearestFreeTileOnLine(
          fixedCoord,
          node.tile[otherAxis],
          axis,
          occupied
        );
        occupied.add(`${targetTile.x},${targetTile.y}`);
        moves.push({ id: node.id, tile: targetTile });
        if (targetTile.x !== node.tile.x || targetTile.y !== node.tile.y) {
          changed = true;
        }
      }

      if (!changed) return;
      get().executeCommand({
        type: 'moveNodes',
        viewId: state.activeViewId,
        moves
      });
    },

    distributeSelectedNodes: (axis: 'x' | 'y') => {
      const state = get();
      const view = resolveActiveView(state.document, state.activeViewId);
      const selectedSet = new Set(state.selection.nodeIds);
      const selectedNodes = view.items.filter((vi) => selectedSet.has(vi.id));
      if (selectedNodes.length < 3) return;

      const otherAxis: 'x' | 'y' = axis === 'x' ? 'y' : 'x';
      const sorted = [...selectedNodes].sort(
        (a, b) =>
          a.tile[axis] - b.tile[axis] ||
          a.tile[otherAxis] - b.tile[otherAxis] ||
          a.id.localeCompare(b.id)
      );

      const firstNode = sorted[0];
      const lastNode = sorted[sorted.length - 1];
      if (!firstNode || !lastNode) return;

      const firstCoord = firstNode.tile[axis];
      const lastCoord = lastNode.tile[axis];
      const minSpan = (sorted.length - 1) * 2;
      const effectiveSpan = Math.max(lastCoord - firstCoord, minSpan);

      const occupied = new Set(
        view.items.filter((vi) => !selectedSet.has(vi.id)).map((vi) => `${vi.tile.x},${vi.tile.y}`)
      );

      const moves: Array<{ id: string; tile: Coords }> = [];
      let changed = false;

      sorted.forEach((node, index) => {
        const idealCoord = normalizeZero(
          Math.round(firstCoord + (index / (sorted.length - 1)) * effectiveSpan)
        );
        const preferredTile: Coords =
          axis === 'x' ? { x: idealCoord, y: node.tile.y } : { x: node.tile.x, y: idealCoord };
        const resolvedTile = findNearestFreeTile(preferredTile, occupied);
        occupied.add(`${resolvedTile.x},${resolvedTile.y}`);
        moves.push({ id: node.id, tile: resolvedTile });
        if (resolvedTile.x !== node.tile.x || resolvedTile.y !== node.tile.y) {
          changed = true;
        }
      });

      if (!changed) return;
      get().executeCommand({
        type: 'moveNodes',
        viewId: state.activeViewId,
        moves
      });
    },

    reorderSelection: (position: 'front' | 'back') => {
      const { selection, activeViewId } = get();
      const commands: DiagramCommand[] = [];

      if (selection.zoneIds.length > 0) {
        commands.push({
          type: 'reorderElements',
          viewId: activeViewId,
          elementType: 'zone',
          ids: [...selection.zoneIds],
          position
        });
      }
      if (selection.nodeIds.length > 0) {
        commands.push({
          type: 'reorderElements',
          viewId: activeViewId,
          elementType: 'node',
          ids: [...selection.nodeIds],
          position
        });
      }
      if (selection.connectorIds.length > 0) {
        commands.push({
          type: 'reorderElements',
          viewId: activeViewId,
          elementType: 'connector',
          ids: [...selection.connectorIds],
          position
        });
      }
      if (selection.textBoxIds.length > 0) {
        commands.push({
          type: 'reorderElements',
          viewId: activeViewId,
          elementType: 'textBox',
          ids: [...selection.textBoxIds],
          position
        });
      }

      if (commands.length === 0) return;
      get().executeCommands(commands);
    },

    findFreeTileNear: (tile: Coords): Coords => {
      const state = get();
      const view = resolveActiveView(state.document, state.activeViewId);
      const occupied = new Set(view.items.map((vi) => `${vi.tile.x},${vi.tile.y}`));
      return findNearestFreeTile(tile, occupied);
    },

    setActiveView: (viewId: string) => {
      const state = get();
      if (!state.document.views.some((v) => v.id === viewId)) return;
      const inferred = inferViewTransitionDirection(
        state.document.views,
        state.activeViewId,
        viewId
      );
      const nextSeq = (state.viewTransition?.seq ?? 0) + 1;
      set({
        activeViewId: viewId,
        motionHint: 'none',
        viewTransition: inferred === 'lateral' ? null : { direction: inferred, seq: nextSeq },
        selection: { ...EMPTY_SELECTION },
        hoveredNodeId: null,
        hoveredConnectorId: null
      });
    },

    createView: (name?: string, duplicateFromViewId?: string, parentViewId?: string): string => {
      const state = get();
      const existingViewIds = new Set(state.document.views.map((v) => v.id));
      const newViewId = allocatePrefixedId(
        'view',
        state.document.views.length + 1,
        existingViewIds
      );
      const sourceView = duplicateFromViewId
        ? state.document.views.find((v) => v.id === duplicateFromViewId)
        : undefined;
      const resolvedParentId =
        parentViewId && state.document.views.some((v) => v.id === parentViewId)
          ? parentViewId
          : sourceView?.parentViewId;

      const trimmedName = name?.trim();
      const resolvedName =
        trimmedName && trimmedName.length > 0
          ? trimmedName
          : sourceView
            ? `${sourceView.name} Copy`
            : `View ${state.document.views.length + 1}`;

      get().executeCommand({
        type: 'upsertView',
        id: newViewId,
        name: resolvedName,
        ...(sourceView ? { duplicateFromViewId: sourceView.id } : {}),
        ...(resolvedParentId ? { parentViewId: resolvedParentId } : {})
      });

      const nextSeq = (state.viewTransition?.seq ?? 0) + 1;
      set({
        activeViewId: newViewId,
        motionHint: 'none',
        viewTransition:
          resolvedParentId && resolvedParentId === state.activeViewId
            ? { direction: 'in', seq: nextSeq }
            : null,
        selection: { ...EMPTY_SELECTION },
        hoveredNodeId: null,
        hoveredConnectorId: null
      });
      return newViewId;
    },

    renameView: (viewId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const targetView = get().document.views.find((v) => v.id === viewId);
      if (!targetView) return;

      get().executeCommand({
        type: 'upsertView',
        id: targetView.id,
        name: trimmed,
        ...(targetView.description !== undefined ? { description: targetView.description } : {})
      });
    },

    deleteView: (viewId: string) => {
      const state = get();
      if (state.document.views.length <= 1) return;

      const targetIdx = state.document.views.findIndex((v) => v.id === viewId);
      if (targetIdx < 0) return;

      const targetView = state.document.views[targetIdx];
      const remaining = state.document.views.filter((v) => v.id !== viewId);
      const parentFallback =
        targetView?.parentViewId && remaining.some((v) => v.id === targetView.parentViewId)
          ? remaining.find((v) => v.id === targetView.parentViewId)
          : undefined;
      const nearestView =
        parentFallback ?? remaining[Math.min(targetIdx, remaining.length - 1)] ?? remaining[0];
      const wasActive = state.activeViewId === viewId;

      get().executeCommand({
        type: 'removeView',
        id: viewId
      });

      if (wasActive && nearestView) {
        const nextSeq = (state.viewTransition?.seq ?? 0) + 1;
        set({
          activeViewId: nearestView.id,
          motionHint: 'none',
          viewTransition: parentFallback ? { direction: 'out', seq: nextSeq } : null,
          selection: { ...EMPTY_SELECTION },
          hoveredNodeId: null,
          hoveredConnectorId: null
        });
      }
    },

    drillIntoView: (targetViewId: string) => {
      const state = get();
      if (targetViewId === state.activeViewId) return;
      if (!state.document.views.some((v) => v.id === targetViewId)) return;
      const nextSeq = (state.viewTransition?.seq ?? 0) + 1;
      set({
        activeViewId: targetViewId,
        motionHint: 'none',
        viewTransition: { direction: 'in', seq: nextSeq },
        selection: { ...EMPTY_SELECTION },
        hoveredNodeId: null,
        hoveredConnectorId: null,
        ...(state.presentation.active
          ? {
              presentation: {
                ...state.presentation,
                revealStep: 1
              }
            }
          : {})
      });
    },

    drillOutToParent: () => {
      const state = get();
      const activeView = resolveActiveView(state.document, state.activeViewId);
      const parentId = activeView.parentViewId;
      if (!parentId || !state.document.views.some((v) => v.id === parentId)) return;
      const nextSeq = (state.viewTransition?.seq ?? 0) + 1;
      set({
        activeViewId: parentId,
        motionHint: 'none',
        viewTransition: { direction: 'out', seq: nextSeq },
        selection: { ...EMPTY_SELECTION },
        hoveredNodeId: null,
        hoveredConnectorId: null,
        ...(state.presentation.active
          ? {
              presentation: {
                ...state.presentation,
                revealStep: 1
              }
            }
          : {})
      });
    },

    createLinkedViewForNode: (nodeId: string): string | null => {
      const state = get();
      const activeView = resolveActiveView(state.document, state.activeViewId);
      const viewNode = activeView.items.find((vi) => vi.id === nodeId);
      const item = state.document.items.find((entry) => entry.id === nodeId);
      if (!viewNode || !item) return null;

      const existingViewIds = new Set(state.document.views.map((v) => v.id));
      const newViewId = allocatePrefixedId(
        'view',
        state.document.views.length + 1,
        existingViewIds
      );
      const viewName = item.name.trim() || `View ${state.document.views.length + 1}`;

      get().executeCommands([
        {
          type: 'upsertView',
          id: newViewId,
          name: viewName,
          parentViewId: activeView.id
        },
        {
          type: 'upsertNode',
          viewId: activeView.id,
          id: item.id,
          name: item.name,
          icon: item.icon,
          ...(item.description !== undefined ? { description: item.description } : {}),
          ...(item.tags !== undefined ? { tags: [...item.tags] } : {}),
          tile: viewNode.tile,
          ...(viewNode.labelHeight !== undefined ? { labelHeight: viewNode.labelHeight } : {}),
          ...(viewNode.iconScale !== undefined ? { iconScale: viewNode.iconScale } : {}),
          linkedViewId: newViewId
        }
      ]);

      const nextSeq = (get().viewTransition?.seq ?? 0) + 1;
      set({
        activeViewId: newViewId,
        motionHint: 'none',
        viewTransition: { direction: 'in', seq: nextSeq },
        selection: { ...EMPTY_SELECTION },
        hoveredNodeId: null
      });
      return newViewId;
    },

    createLinkedViewForZone: (zoneId: string): string | null => {
      const state = get();
      const activeView = resolveActiveView(state.document, state.activeViewId);
      const zone = activeView.zones.find((z) => z.id === zoneId);
      if (!zone) return null;

      const existingViewIds = new Set(state.document.views.map((v) => v.id));
      const newViewId = allocatePrefixedId(
        'view',
        state.document.views.length + 1,
        existingViewIds
      );
      const viewName = zone.label?.trim() || `Zone Detail ${state.document.views.length + 1}`;

      get().executeCommands([
        {
          type: 'upsertView',
          id: newViewId,
          name: viewName,
          parentViewId: activeView.id
        },
        {
          type: 'upsertZone',
          viewId: activeView.id,
          id: zone.id,
          from: zone.from,
          to: zone.to,
          ...(zone.color !== undefined ? { color: zone.color } : {}),
          ...(zone.label !== undefined ? { label: zone.label } : {}),
          linkedViewId: newViewId
        }
      ]);

      const nextSeq = (get().viewTransition?.seq ?? 0) + 1;
      set({
        activeViewId: newViewId,
        motionHint: 'none',
        viewTransition: { direction: 'in', seq: nextSeq },
        selection: { ...EMPTY_SELECTION },
        hoveredNodeId: null
      });
      return newViewId;
    },

    linkNodeToView: (nodeId: string, targetViewId: string | null) => {
      const state = get();
      const activeView = resolveActiveView(state.document, state.activeViewId);
      const viewNode = activeView.items.find((vi) => vi.id === nodeId);
      const item = state.document.items.find((entry) => entry.id === nodeId);
      if (!viewNode || !item) return;

      const commands: DiagramCommand[] = [];
      if (targetViewId !== null) {
        if (targetViewId === activeView.id) return;
        const targetView = state.document.views.find((v) => v.id === targetViewId);
        if (!targetView) return;
        if (
          !targetView.parentViewId &&
          !wouldCreateViewCycle(state.document.views, targetView.id, activeView.id)
        ) {
          commands.push({
            type: 'upsertView',
            id: targetView.id,
            name: targetView.name,
            ...(targetView.description !== undefined
              ? { description: targetView.description }
              : {}),
            parentViewId: activeView.id
          });
        }
      }

      commands.push({
        type: 'upsertNode',
        viewId: activeView.id,
        id: item.id,
        name: item.name,
        icon: item.icon,
        ...(item.description !== undefined ? { description: item.description } : {}),
        ...(item.tags !== undefined ? { tags: [...item.tags] } : {}),
        tile: viewNode.tile,
        ...(viewNode.labelHeight !== undefined ? { labelHeight: viewNode.labelHeight } : {}),
        ...(viewNode.iconScale !== undefined ? { iconScale: viewNode.iconScale } : {}),
        linkedViewId: targetViewId
      });

      get().executeCommands(commands);
    },

    linkZoneToView: (zoneId: string, targetViewId: string | null) => {
      const state = get();
      const activeView = resolveActiveView(state.document, state.activeViewId);
      const zone = activeView.zones.find((z) => z.id === zoneId);
      if (!zone) return;

      const commands: DiagramCommand[] = [];
      if (targetViewId !== null) {
        if (targetViewId === activeView.id) return;
        const targetView = state.document.views.find((v) => v.id === targetViewId);
        if (!targetView) return;
        if (
          !targetView.parentViewId &&
          !wouldCreateViewCycle(state.document.views, targetView.id, activeView.id)
        ) {
          commands.push({
            type: 'upsertView',
            id: targetView.id,
            name: targetView.name,
            ...(targetView.description !== undefined
              ? { description: targetView.description }
              : {}),
            parentViewId: activeView.id
          });
        }
      }

      commands.push({
        type: 'upsertZone',
        viewId: activeView.id,
        id: zone.id,
        from: zone.from,
        to: zone.to,
        ...(zone.color !== undefined ? { color: zone.color } : {}),
        ...(zone.label !== undefined ? { label: zone.label } : {}),
        linkedViewId: targetViewId
      });

      get().executeCommands(commands);
    },

    setViewParent: (viewId: string, parentViewId: string | null) => {
      const state = get();
      const targetView = state.document.views.find((v) => v.id === viewId);
      if (!targetView) return;
      if (parentViewId !== null) {
        if (!state.document.views.some((v) => v.id === parentViewId)) return;
        if (wouldCreateViewCycle(state.document.views, viewId, parentViewId)) return;
      }

      get().executeCommand({
        type: 'upsertView',
        id: targetView.id,
        name: targetView.name,
        ...(targetView.description !== undefined ? { description: targetView.description } : {}),
        parentViewId
      });
    },

    setTool: (tool: EditorTool) => set({ tool }),

    setActiveIconId: (activeIconId: string) => set({ activeIconId }),

    setDraggingIconId: (draggingIconId: string | null) => set({ draggingIconId }),

    setHoveredNodeId: (hoveredNodeId: string | null) => set({ hoveredNodeId }),

    setHoveredConnectorId: (hoveredConnectorId: string | null) => set({ hoveredConnectorId }),

    setViewport: (next: Partial<ViewportState>) => {
      const current = get().viewport;
      set({
        viewport: {
          panX: next.panX ?? current.panX,
          panY: next.panY ?? current.panY,
          zoom: next.zoom !== undefined ? clampZoom(next.zoom) : current.zoom
        }
      });
    },

    zoomAtScreenPoint: (
      nextZoom: number,
      pointerX: number,
      pointerY: number,
      canvasWidth: number,
      canvasHeight: number
    ) => {
      const { panX, panY, zoom } = get().viewport;
      const clampedZoom = clampZoom(nextZoom);
      const centerX = canvasWidth / 2;
      const centerY = canvasHeight / 2;

      // Keep the world coordinate currently under (pointerX, pointerY) pinned after scaling.
      const worldX = (pointerX - centerX - panX) / zoom;
      const worldY = (pointerY - centerY - panY) / zoom;

      set({
        viewport: {
          panX: pointerX - centerX - worldX * clampedZoom,
          panY: pointerY - centerY - worldY * clampedZoom,
          zoom: clampedZoom
        }
      });
    },

    zoomToFit: (canvasWidth: number, canvasHeight: number) => {
      const state = get();
      const view = resolveActiveView(state.document, state.activeViewId);
      const bounds = getDiagramBounds(view);

      if (!bounds || canvasWidth <= 0 || canvasHeight <= 0) {
        set({ viewport: { panX: 0, panY: 0, zoom: 1 } });
        return;
      }

      const halfW = DEFAULT_TILE_SIZE / 2;
      const halfH = DEFAULT_TILE_SIZE / 4;
      let minSX = Number.POSITIVE_INFINITY;
      let minSY = Number.POSITIVE_INFINITY;
      let maxSX = Number.NEGATIVE_INFINITY;
      let maxSY = Number.NEGATIVE_INFINITY;

      const expandScreenBounds = (
        x: number,
        y: number,
        padX: number,
        padTop: number,
        padBot: number
      ) => {
        if (x - padX < minSX) minSX = x - padX;
        if (x + padX > maxSX) maxSX = x + padX;
        if (y - padTop < minSY) minSY = y - padTop;
        if (y + padBot > maxSY) maxSY = y + padBot;
      };

      for (const item of view.items) {
        const pt = isoToScreen(item.tile, DEFAULT_TILE_SIZE);
        expandScreenBounds(pt.x, pt.y, halfW * 0.85, halfH + 40, halfH + 28);
      }
      for (const zone of view.zones) {
        const { from, to } = normalizeBounds(zone.from, zone.to);
        const top = isoToScreen(from, DEFAULT_TILE_SIZE);
        const right = isoToScreen({ x: to.x, y: from.y }, DEFAULT_TILE_SIZE);
        const bottom = isoToScreen(to, DEFAULT_TILE_SIZE);
        const left = isoToScreen({ x: from.x, y: to.y }, DEFAULT_TILE_SIZE);
        expandScreenBounds(top.x, top.y - halfH, 16, 16, 8);
        expandScreenBounds(right.x + halfW, right.y, 16, 8, 8);
        expandScreenBounds(bottom.x, bottom.y + halfH, 16, 8, 16);
        expandScreenBounds(left.x - halfW, left.y, 16, 8, 8);
      }
      for (const tb of view.textBoxes) {
        const pt = isoToScreen(tb.tile, DEFAULT_TILE_SIZE);
        expandScreenBounds(pt.x, pt.y, 60, 24, 24);
      }
      for (const conn of view.connectors) {
        for (const anchor of conn.anchors) {
          if (anchor.ref.tile) {
            const pt = isoToScreen(anchor.ref.tile, DEFAULT_TILE_SIZE);
            expandScreenBounds(pt.x, pt.y, 12, 12, 12);
          }
        }
      }

      if (!Number.isFinite(minSX)) {
        const top = isoToScreen({ x: bounds.minX, y: bounds.minY }, DEFAULT_TILE_SIZE);
        const bottom = isoToScreen({ x: bounds.maxX, y: bounds.maxY }, DEFAULT_TILE_SIZE);
        minSX = Math.min(top.x, bottom.x) - halfW;
        maxSX = Math.max(top.x, bottom.x) + halfW;
        minSY = Math.min(top.y, bottom.y) - halfH;
        maxSY = Math.max(top.y, bottom.y) + halfH;
      }

      const contentWidth = Math.max(100, maxSX - minSX);
      const contentHeight = Math.max(100, maxSY - minSY);
      const availWidth = Math.max(80, canvasWidth - ZOOM_TO_FIT_PADDING * 2);
      const availHeight = Math.max(80, canvasHeight - ZOOM_TO_FIT_PADDING * 2);

      const targetZoom = Math.min(
        ZOOM_TO_FIT_MAX,
        clampZoom(Math.min(availWidth / contentWidth, availHeight / contentHeight))
      );

      const midX = (minSX + maxSX) / 2;
      const midY = (minSY + maxSY) / 2;

      set({
        viewport: {
          panX: -midX * targetZoom,
          panY: -midY * targetZoom,
          zoom: targetZoom
        }
      });
    },

    setLeftPanelTab: (leftPanelTab: WorkspacePanelTab) => {
      const current = get().settings;
      if (current.sidebarCollapsed) {
        const nextSettings: EditorSettings = {
          ...current,
          sidebarCollapsed: false
        };
        saveStoredSettings(nextSettings);
        set({ leftPanelTab, settings: nextSettings });
        return;
      }
      set({ leftPanelTab });
    },

    setActiveModal: (activeModal: WorkspaceModal | null) =>
      set((state) => ({
        activeModal,
        validationOpen: activeModal !== null ? false : state.validationOpen
      })),

    setValidationOpen: (validationOpen: boolean) => set({ validationOpen }),

    setCommandPaletteOpen: (commandPaletteOpen: boolean) => set({ commandPaletteOpen }),

    updateSettings: (patch: Partial<EditorSettings>) => {
      const nextSettings: EditorSettings = {
        ...get().settings,
        ...patch
      };
      saveStoredSettings(nextSettings);
      set({ settings: nextSettings });
    },

    toggleSidebar: () => {
      const current = get().settings;
      const nextSettings: EditorSettings = {
        ...current,
        sidebarCollapsed: !current.sidebarCollapsed
      };
      saveStoredSettings(nextSettings);
      set({ settings: nextSettings });
    },

    setShowNetworkBadges: (showNetworkBadges: boolean) => set({ showNetworkBadges }),

    toggleConnectorCategoryVisibility: (category: ConnectorCategory) => {
      const current = get().hiddenConnectorCategories;
      const exists = current.includes(category);
      const next = exists ? current.filter((item) => item !== category) : [...current, category];
      set({ hiddenConnectorCategories: next });
    },

    resetConnectorLayerFilters: () => set({ hiddenConnectorCategories: [] }),

    setShowOverlays: (showOverlays: boolean) => set({ showOverlays }),

    setConnectorLabelMode: (connectorLabelMode: ConnectorLabelMode) => set({ connectorLabelMode }),

    enterPresentation: (options) => {
      clearActiveTransaction();
      const state = get();
      set({
        presentation: {
          active: true,
          progressiveReveal: options?.progressiveReveal ?? false,
          revealStep: 1,
          returnViewId: state.activeViewId,
          returnViewport: { ...state.viewport }
        },
        selection: { ...EMPTY_SELECTION },
        hoveredNodeId: null,
        hoveredConnectorId: null,
        activeModal: null,
        validationOpen: false,
        commandPaletteOpen: false
      });
    },

    exitPresentation: () => {
      const state = get();
      if (!state.presentation.active) return;
      const returnViewId =
        state.presentation.returnViewId &&
        state.document.views.some((v) => v.id === state.presentation.returnViewId)
          ? state.presentation.returnViewId
          : state.activeViewId;
      const returnViewport = state.presentation.returnViewport
        ? { ...state.presentation.returnViewport }
        : state.viewport;
      set({
        activeViewId: returnViewId,
        viewport: returnViewport,
        presentation: { ...DEFAULT_PRESENTATION },
        motionHint: 'none'
      });
    },

    setPresentationReveal: (enabled: boolean) => {
      const state = get();
      if (!state.presentation.active) return;
      set({
        presentation: {
          ...state.presentation,
          progressiveReveal: enabled,
          revealStep: 1
        }
      });
    },

    stepPresentation: (delta: 1 | -1) => {
      const state = get();
      if (!state.presentation.active) return false;
      const views = state.document.views;
      if (views.length === 0) return false;

      const currentIdx = Math.max(
        0,
        views.findIndex((v) => v.id === state.activeViewId)
      );
      const currentView = views[currentIdx];
      if (!currentView) return false;

      const currentPlan = computeRevealPlan(currentView);
      const { progressiveReveal, revealStep } = state.presentation;

      if (delta === 1) {
        if (progressiveReveal && revealStep < currentPlan.totalStages) {
          set({
            presentation: {
              ...state.presentation,
              revealStep: revealStep + 1
            }
          });
          return true;
        }
        const nextView = views[currentIdx + 1];
        if (!nextView) return false;
        const nextDir = inferViewTransitionDirection(views, currentView.id, nextView.id);
        const nextSeq = (state.viewTransition?.seq ?? 0) + 1;
        set({
          activeViewId: nextView.id,
          presentation: {
            ...state.presentation,
            revealStep: 1
          },
          viewTransition: nextDir === 'lateral' ? null : { direction: nextDir, seq: nextSeq },
          motionHint: 'none'
        });
        return true;
      }

      if (progressiveReveal && revealStep > 1) {
        set({
          presentation: {
            ...state.presentation,
            revealStep: revealStep - 1
          }
        });
        return true;
      }

      const prevView = views[currentIdx - 1];
      if (!prevView) return false;
      const prevPlan = computeRevealPlan(prevView);
      const prevDir = inferViewTransitionDirection(views, currentView.id, prevView.id);
      const prevSeq = (state.viewTransition?.seq ?? 0) + 1;
      set({
        activeViewId: prevView.id,
        presentation: {
          ...state.presentation,
          revealStep: progressiveReveal ? prevPlan.totalStages : 1
        },
        viewTransition: prevDir === 'lateral' ? null : { direction: prevDir, seq: prevSeq },
        motionHint: 'none'
      });
      return true;
    },

    jumpPresentationToView: (viewId: string) => {
      const state = get();
      if (!state.presentation.active) return;
      if (!state.document.views.some((v) => v.id === viewId)) return;
      const dir = inferViewTransitionDirection(state.document.views, state.activeViewId, viewId);
      const nextSeq = (state.viewTransition?.seq ?? 0) + 1;
      set({
        activeViewId: viewId,
        presentation: {
          ...state.presentation,
          revealStep: 1
        },
        viewTransition: dir === 'lateral' ? null : { direction: dir, seq: nextSeq },
        motionHint: 'none'
      });
    },

    loadSharedSnapshot: (rawDocument: DiagramDocument) => {
      disconnectLiveSync();
      if (localPersistTimer !== null) {
        clearTimeout(localPersistTimer);
        localPersistTimer = null;
      }
      clearActiveTransaction();
      const sanitized = sanitizeSharedDiagram(rawDocument);
      const ephemeralId = `shared-snapshot-${Date.now().toString(36)}`;
      get().setDocument(sanitized, {
        id: ephemeralId,
        revision: 1,
        updatedAt: new Date().toISOString(),
        markClean: true
      });
      set({
        sharedSnapshotMode: true,
        lastError: null
      });
    },

    saveSharedSnapshotCopy: async () => {
      const currentDoc = get().document;
      clearShareHashFromUrl();
      set({ sharedSnapshotMode: false });
      await get().createFromDocument(currentDoc);
      set({ lastSavedAt: Date.now() });
    },

    dismissSharedSnapshot: async () => {
      clearShareHashFromUrl();
      set({
        sharedSnapshotMode: false,
        dirty: false,
        past: [],
        future: [],
        lastError: null
      });
      await get().initializeStorage();
    },

    initializeStorage: async () => {
      const settings = loadStoredSettings();
      set({ settings });

      // Check for a stateless `#s=v1...` URL snapshot before touching workspace storage.
      const rawHash = typeof window !== 'undefined' ? window.location.hash : '';
      let sharedDoc: DiagramDocument | null = null;
      let sharedDecodeError: string | null = null;
      if (rawHash) {
        try {
          sharedDoc = await decodeSharedSnapshotFromHash(rawHash);
        } catch (error) {
          sharedDecodeError =
            error instanceof Error ? error.message : 'Failed to decode shared snapshot link.';
        }
      }

      const status = await checkServerStatus();
      if (status.available) {
        try {
          const metas = await listServerDiagrams();
          const summaries = toServerSummaries(metas);
          set({
            serverAvailable: true,
            syncMode: 'server-connected',
            savedDiagrams: summaries,
            lastError: sharedDecodeError
          });

          if (sharedDoc) {
            get().loadSharedSnapshot(sharedDoc);
            return;
          }

          if (metas.length > 0) {
            const preferredId = safeLocalStorageGet(LOCAL_ACTIVE_ID_STORAGE_KEY);
            const target =
              (preferredId ? metas.find((m) => m.id === preferredId) : undefined) ?? metas[0];
            if (target) {
              await get().openDiagram(target.id);
              if (sharedDecodeError) {
                set({ lastError: sharedDecodeError });
              }
              return;
            }
          }

          const starter = createStarterDiagram();
          const created = await createServerDiagram(starter);
          const refreshed = await listServerDiagrams();
          get().setDocument(created.document, {
            id: created.id,
            revision: created.revision,
            updatedAt: created.updatedAt,
            markClean: true
          });
          set({
            savedDiagrams: toServerSummaries(refreshed),
            syncMode: 'server-connected',
            lastError: sharedDecodeError
          });
          safeLocalStorageSet(LOCAL_ACTIVE_ID_STORAGE_KEY, created.id);
          connectToServerDiagram(created.id);
          return;
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'Failed to connect to diagram server.';
          set({
            serverAvailable: true,
            syncMode: 'server-offline',
            lastError: sharedDecodeError ?? message
          });
        }
      }

      // Local browser storage mode (when server is unavailable or unreachable).
      disconnectLiveSync();
      const localMap = loadLocalDiagramsMap();

      if (sharedDoc) {
        set({
          serverAvailable: false,
          syncMode: 'local',
          savedDiagrams: toLocalSummaries(localMap)
        });
        get().loadSharedSnapshot(sharedDoc);
        return;
      }

      if (Object.keys(localMap).length === 0) {
        const starter = createStarterDiagram();
        const now = new Date().toISOString();
        localMap['starter-vpc'] = {
          id: 'starter-vpc',
          revision: 1,
          updatedAt: now,
          document: starter
        };
        saveLocalDiagramsMap(localMap);
      }

      const preferredId = safeLocalStorageGet(LOCAL_ACTIVE_ID_STORAGE_KEY);
      const summaries = toLocalSummaries(localMap);
      const targetId =
        (preferredId && localMap[preferredId] ? preferredId : undefined) ??
        summaries[0]?.id ??
        'starter-vpc';
      const targetRecord = localMap[targetId];

      const currentState = get();
      const hasPendingUserEdits = currentState.dirty || currentState.past.length > 0;
      if (targetRecord && !hasPendingUserEdits) {
        // Avoid overwriting early canvas edits made while the initial server probe was in flight.
        get().setDocument(targetRecord.document, {
          id: targetRecord.id,
          revision: targetRecord.revision,
          updatedAt: targetRecord.updatedAt,
          markClean: true
        });
        safeLocalStorageSet(LOCAL_ACTIVE_ID_STORAGE_KEY, targetRecord.id);
      }

      set({
        serverAvailable: false,
        syncMode: 'local',
        savedDiagrams: summaries,
        ...(sharedDecodeError ? { lastError: sharedDecodeError } : {})
      });
    },

    refreshDiagramsList: async () => {
      if (get().serverAvailable) {
        try {
          const metas = await listServerDiagrams();
          set({
            savedDiagrams: toServerSummaries(metas),
            syncMode: 'server-connected',
            lastError: null,
            lastSavedAt: Date.now()
          });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'Failed to refresh server diagrams.';
          set({ syncMode: 'server-offline', lastError: message });
        }
        return;
      }

      const localMap = loadLocalDiagramsMap();
      set({ savedDiagrams: toLocalSummaries(localMap) });
    },

    createNewDiagram: async (title = 'Untitled Diagram') => {
      const cleanTitle = title.trim() || 'Untitled Diagram';
      const id = makeSafeDiagramId(cleanTitle);
      const doc = createEmptyDiagram(cleanTitle, id);
      await persistAndActivateNewDiagram(doc, id);
    },

    createFromTemplate: async (templateId: string, title?: string) => {
      const normalizedTitle = title?.trim() || undefined;
      const templateDoc = createDiagramFromTemplate(templateId, normalizedTitle);
      const id = makeSafeDiagramId(templateDoc.title);
      const doc: DiagramDocument = { ...templateDoc, id };
      await persistAndActivateNewDiagram(doc, id);
    },

    createFromDocument: async (imported: DiagramDocument) => {
      const id = makeSafeDiagramId(imported.title || 'Imported Diagram');
      const doc: DiagramDocument = { ...structuredClone(imported), id };
      await persistAndActivateNewDiagram(doc, id);
    },

    openDiagram: async (id: string) => {
      clearShareHashFromUrl();
      if (get().serverAvailable) {
        try {
          const record = await getServerDiagram(id);
          get().setDocument(record.document, {
            id: record.id,
            revision: record.revision,
            updatedAt: record.updatedAt,
            markClean: true
          });
          safeLocalStorageSet(LOCAL_ACTIVE_ID_STORAGE_KEY, record.id);
          connectToServerDiagram(record.id);
          set((state) => ({
            syncMode: 'server-connected',
            sharedSnapshotMode: false,
            lastError: null,
            remoteNotice: state.remoteNotice?.diagramId === record.id ? null : state.remoteNotice
          }));
          return;
        } catch (error) {
          const message =
            error instanceof Error ? error.message : `Failed to open diagram "${id}".`;
          set({ lastError: message, syncMode: 'server-offline' });
          throw error;
        }
      }

      const localMap = loadLocalDiagramsMap();
      const record = localMap[id];
      if (!record) {
        const message = `Diagram "${id}" not found in local storage.`;
        set({ lastError: message });
        throw new Error(message);
      }

      safeLocalStorageSet(LOCAL_ACTIVE_ID_STORAGE_KEY, record.id);
      get().setDocument(record.document, {
        id: record.id,
        revision: record.revision,
        updatedAt: record.updatedAt,
        markClean: true
      });
      set((state) => ({
        sharedSnapshotMode: false,
        remoteNotice: state.remoteNotice?.diagramId === record.id ? null : state.remoteNotice
      }));
    },

    saveCurrentDiagram: async () => {
      const state = get();
      if (state.sharedSnapshotMode) {
        await get().saveSharedSnapshotCopy();
        return;
      }
      if (state.serverAvailable) {
        set({ syncMode: 'server-syncing' });
        try {
          const saved = await saveServerDiagram(state.diagramId, state.document);
          const metas = await listServerDiagrams();
          set({
            revision: saved.revision,
            updatedAt: saved.updatedAt,
            dirty: false,
            savedDiagrams: toServerSummaries(metas),
            syncMode: 'server-connected',
            lastError: null,
            lastSavedAt: Date.now()
          });
          return;
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Failed to save diagram.';
          set({ syncMode: 'server-offline', lastError: message });
          throw error;
        }
      }

      const now = new Date().toISOString();
      const nextRevision = state.revision + 1;
      const localMap = loadLocalDiagramsMap();
      localMap[state.diagramId] = {
        id: state.diagramId,
        revision: nextRevision,
        updatedAt: now,
        document: state.document
      };
      saveLocalDiagramsMap(localMap);
      safeLocalStorageSet(LOCAL_ACTIVE_ID_STORAGE_KEY, state.diagramId);

      set({
        revision: nextRevision,
        updatedAt: now,
        dirty: false,
        savedDiagrams: toLocalSummaries(localMap),
        lastError: null,
        lastSavedAt: Date.now()
      });
    },

    deleteDiagramById: async (id: string) => {
      const state = get();
      if (state.serverAvailable) {
        try {
          await deleteServerDiagram(id);
          const metas = await listServerDiagrams();
          const summaries = toServerSummaries(metas);
          set({
            savedDiagrams: summaries,
            syncMode: 'server-connected',
            lastError: null,
            lastSavedAt: Date.now()
          });
          if (id === state.diagramId) {
            disconnectLiveSync();
            const fallback = metas[0];
            if (fallback) {
              await get().openDiagram(fallback.id);
            } else {
              await get().createNewDiagram('Untitled Diagram');
            }
          }
          return;
        } catch (error) {
          const message =
            error instanceof Error ? error.message : `Failed to delete diagram "${id}".`;
          set({ lastError: message, syncMode: 'server-offline' });
          throw error;
        }
      }

      const localMap = loadLocalDiagramsMap();
      delete localMap[id];
      saveLocalDiagramsMap(localMap);
      const summaries = toLocalSummaries(localMap);
      set({ savedDiagrams: summaries });

      if (id === state.diagramId) {
        const nextEntry = summaries[0];
        if (nextEntry) {
          await get().openDiagram(nextEntry.id);
        } else {
          await get().createNewDiagram('Untitled Diagram');
        }
      }
    },

    dismissRemoteNotice: () => set({ remoteNotice: null }),

    setServerState: (patch) => {
      const next: Partial<EditorStoreState> = {};
      if (patch.syncMode !== undefined) next.syncMode = patch.syncMode;
      if (patch.serverAvailable !== undefined) next.serverAvailable = patch.serverAvailable;
      if (patch.savedDiagrams !== undefined) {
        next.savedDiagrams = toServerSummaries(patch.savedDiagrams);
      }
      if (patch.lastError !== undefined) next.lastError = patch.lastError;
      set(next);
    }
  };
});
