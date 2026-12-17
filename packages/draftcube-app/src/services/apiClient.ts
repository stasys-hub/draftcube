import type { DiagramDocument, DiagramMeta, DiagramRecord, ServerWsEvent } from '@draftcube/core';

export const AUTH_TOKEN_STORAGE_KEY = 'draftcube-auth-token';

const BASE_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30_000;
const MAX_RECONNECT_ATTEMPTS = 10;
const PING_INTERVAL_MS = 30_000;

export interface ServerStatusResult {
  available: boolean;
  authRequired: boolean;
}

export type LiveSyncConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface LiveSyncHandle {
  disconnect: () => void;
}

export interface ConnectDiagramLiveSyncOptions {
  diagramId: string;
  baseUrl?: string;
  onEvent: (event: ServerWsEvent) => void;
  onStatusChange?: (status: LiveSyncConnectionStatus) => void;
}

/** HTTP error returned by `@draftcube/server` endpoints. */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const normalizeBaseUrl = (baseUrl?: string): string => {
  if (!baseUrl) {
    return '';
  }
  return baseUrl.replace(/\/+$/, '');
};

/**
 * Reads an optional Bearer token from `localStorage` under `'draftcube-auth-token'`.
 */
export const getStoredAuthToken = (): string | undefined => {
  if (typeof window === 'undefined' || !window.localStorage) {
    return undefined;
  }
  try {
    const token = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY)?.trim();
    return token && token.length > 0 ? token : undefined;
  } catch {
    return undefined;
  }
};

const buildHeaders = (includeJsonContentType: boolean): HeadersInit => {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getStoredAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
};

const extractErrorMessage = async (response: Response, fallback: string): Promise<string> => {
  try {
    const data = (await response.json()) as { error?: unknown };
    if (typeof data.error === 'string' && data.error.trim().length > 0) {
      return data.error;
    }
  } catch {
    // Ignore non-JSON error responses and fall back to status text.
  }
  return response.statusText ? `${fallback} (${response.status} ${response.statusText})` : fallback;
};

const requestJson = async <T>(
  path: string,
  init: RequestInit = {},
  baseUrl?: string
): Promise<T> => {
  const url = `${normalizeBaseUrl(baseUrl)}${path}`;
  const response = await fetch(url, {
    ...init,
    headers: {
      ...buildHeaders(Boolean(init.body)),
      ...(init.headers ?? {})
    }
  });

  if (!response.ok) {
    const message = await extractErrorMessage(response, `Request failed: ${path}`);
    throw new ApiError(message, response.status);
  }

  return (await response.json()) as T;
};

/**
 * Checks whether `@draftcube/server` is reachable and whether authentication is required.
 *
 * @param baseUrl - Optional server base URL (defaults to same-origin relative requests).
 * @returns Server availability and authentication status.
 */
export const checkServerStatus = async (baseUrl?: string): Promise<ServerStatusResult> => {
  const url = `${normalizeBaseUrl(baseUrl)}/api/storage/status`;
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: buildHeaders(false)
    });

    if (response.status === 401) {
      return { available: true, authRequired: true };
    }

    if (!response.ok) {
      return { available: false, authRequired: false };
    }

    const data = (await response.json()) as { enabled?: unknown; authRequired?: unknown };
    return {
      available: Boolean(data.enabled),
      authRequired: Boolean(data.authRequired)
    };
  } catch {
    return { available: false, authRequired: false };
  }
};

/**
 * Lists all diagram summaries stored on `@draftcube/server`.
 *
 * @param baseUrl - Optional server base URL.
 * @returns Array of `DiagramMeta` entries.
 */
export const listServerDiagrams = async (baseUrl?: string): Promise<DiagramMeta[]> => {
  const data = await requestJson<{ diagrams: DiagramMeta[] }>(
    '/api/diagrams',
    { method: 'GET' },
    baseUrl
  );
  return data.diagrams ?? [];
};

/**
 * Fetches a single persisted diagram record by ID from `@draftcube/server`.
 *
 * @param id - Safe diagram identifier.
 * @param baseUrl - Optional server base URL.
 * @returns Full `DiagramRecord` envelope.
 */
export const getServerDiagram = async (id: string, baseUrl?: string): Promise<DiagramRecord> => {
  return requestJson<DiagramRecord>(
    `/api/diagrams/${encodeURIComponent(id)}`,
    { method: 'GET' },
    baseUrl
  );
};

/**
 * Creates a new diagram on `@draftcube/server`.
 *
 * @param doc - Valid v2 `DiagramDocument`.
 * @param baseUrl - Optional server base URL.
 * @returns Newly created `DiagramRecord`.
 */
export const createServerDiagram = async (
  doc: DiagramDocument,
  baseUrl?: string
): Promise<DiagramRecord> => {
  return requestJson<DiagramRecord>(
    '/api/diagrams',
    {
      method: 'POST',
      body: JSON.stringify({ document: doc })
    },
    baseUrl
  );
};

/**
 * Persists updates to an existing diagram on `@draftcube/server`.
 *
 * @param id - Safe diagram identifier.
 * @param doc - Valid v2 `DiagramDocument`.
 * @param expectedRevision - Optional optimistic concurrency revision number.
 * @param baseUrl - Optional server base URL.
 * @returns Updated `DiagramRecord`.
 */
export const saveServerDiagram = async (
  id: string,
  doc: DiagramDocument,
  expectedRevision?: number,
  baseUrl?: string
): Promise<DiagramRecord> => {
  const query =
    expectedRevision !== undefined
      ? `?expectedRevision=${encodeURIComponent(expectedRevision)}`
      : '';
  return requestJson<DiagramRecord>(
    `/api/diagrams/${encodeURIComponent(id)}${query}`,
    {
      method: 'PUT',
      body: JSON.stringify({ document: doc })
    },
    baseUrl
  );
};

/**
 * Deletes a diagram by ID from `@draftcube/server`.
 *
 * @param id - Safe diagram identifier.
 * @param baseUrl - Optional server base URL.
 */
export const deleteServerDiagram = async (id: string, baseUrl?: string): Promise<void> => {
  const url = `${normalizeBaseUrl(baseUrl)}/api/diagrams/${encodeURIComponent(id)}`;
  const response = await fetch(url, {
    method: 'DELETE',
    headers: buildHeaders(false)
  });

  if (!response.ok) {
    const message = await extractErrorMessage(response, 'Failed to delete diagram.');
    throw new ApiError(message, response.status);
  }
};

const buildWebSocketUrl = (diagramId: string, baseUrl?: string): string => {
  const normalized = normalizeBaseUrl(baseUrl);
  let wsOrigin: string;

  if (normalized.startsWith('https://')) {
    wsOrigin = `wss://${normalized.slice('https://'.length)}`;
  } else if (normalized.startsWith('http://')) {
    wsOrigin = `ws://${normalized.slice('http://'.length)}`;
  } else if (typeof window !== 'undefined' && window.location) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    wsOrigin = `${protocol}//${window.location.host}${normalized}`;
  } else {
    wsOrigin = `ws://127.0.0.1${normalized}`;
  }

  const token = getStoredAuthToken();
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${wsOrigin}/ws/diagrams/${encodeURIComponent(diagramId)}${query}`;
};

const isServerWsEvent = (value: unknown): value is ServerWsEvent => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const type = (value as { type?: unknown }).type;
  return (
    type === 'diagram:sync' ||
    type === 'diagram:deleted' ||
    type === 'catalog:changed' ||
    type === 'pong' ||
    type === 'error'
  );
};

/**
 * Opens a WebSocket live-sync subscription on `/ws/diagrams/:id`, handles
 * `diagram:sync` / `diagram:deleted` / `catalog:changed` / `pong` events, and automatically
 * reconnects with exponential backoff until `disconnect()` is called.
 *
 * @param options - Diagram ID, optional server base URL, and event/status callbacks.
 * @returns Handle with `disconnect()` to close the socket and stop reconnecting.
 */
export const connectDiagramLiveSync = (options: ConnectDiagramLiveSyncOptions): LiveSyncHandle => {
  const { diagramId, baseUrl, onEvent, onStatusChange } = options;

  if (typeof WebSocket === 'undefined') {
    onStatusChange?.('disconnected');
    return { disconnect: () => undefined };
  }

  let disposed = false;
  let attempt = 0;
  let activeSocket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const openSocket = () => {
    if (disposed) return;

    onStatusChange?.(attempt === 0 ? 'connecting' : 'reconnecting');
    const socket = new WebSocket(buildWebSocketUrl(diagramId, baseUrl));
    activeSocket = socket;

    socket.onopen = () => {
      if (disposed) {
        socket.close();
        return;
      }
      attempt = 0;
      onStatusChange?.('connected');
      pingTimer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping' }));
        }
      }, PING_INTERVAL_MS);
    };

    socket.onmessage = (messageEvent) => {
      if (disposed || typeof messageEvent.data !== 'string') {
        return;
      }
      try {
        const parsed: unknown = JSON.parse(messageEvent.data);
        if (isServerWsEvent(parsed)) {
          onEvent(parsed);
        }
      } catch {
        // Ignore malformed frames from non-conforming peers.
      }
    };

    socket.onerror = () => {
      // Browser WebSocket fires 'close' after 'error'; reconnect logic runs in onclose.
    };

    socket.onclose = () => {
      clearTimers();
      if (activeSocket === socket) {
        activeSocket = null;
      }
      if (disposed) {
        onStatusChange?.('disconnected');
        return;
      }

      if (attempt >= MAX_RECONNECT_ATTEMPTS) {
        onStatusChange?.('disconnected');
        return;
      }

      const delayMs = Math.min(MAX_RECONNECT_DELAY_MS, BASE_RECONNECT_DELAY_MS * 2 ** attempt);
      attempt += 1;
      onStatusChange?.('reconnecting');
      reconnectTimer = setTimeout(openSocket, delayMs);
    };
  };

  openSocket();

  return {
    disconnect: () => {
      if (disposed) return;
      disposed = true;
      clearTimers();
      if (
        activeSocket &&
        (activeSocket.readyState === WebSocket.OPEN ||
          activeSocket.readyState === WebSocket.CONNECTING)
      ) {
        activeSocket.close();
      }
      activeSocket = null;
      onStatusChange?.('disconnected');
    }
  };
};
