import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { type DiagramRecord, type ServerWsEvent, safeIdSchema } from '@draftcube/core';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { normalizeBasePath } from '../config.js';

/** Configuration options for `LiveSyncHub`. */
export interface LiveSyncHubOptions {
  /** Optional Bearer token required for WebSocket upgrade requests. */
  authToken?: string;
  /** Optional URL prefix stripped before matching `/ws/diagrams/:id`. */
  basePath?: string;
}

const clientPingSchema = z.object({
  type: z.literal('ping')
});

/**
 * Constant-time token comparison using SHA-256 digests so token length is never leaked.
 */
export const verifyBearerToken = (expected: string, candidate: string | undefined): boolean => {
  if (!candidate) {
    return false;
  }
  const expectedDigest = createHash('sha256').update(expected).digest();
  const candidateDigest = createHash('sha256').update(candidate).digest();
  return timingSafeEqual(expectedDigest, candidateDigest);
};

const extractTokenFromRequest = (request: IncomingMessage, url: URL): string | undefined => {
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  const queryToken = url.searchParams.get('token');
  return queryToken ?? undefined;
};

const rejectUpgrade = (socket: Duplex, statusCode: number, reason: string): void => {
  socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
};

const rawDataToString = (data: RawData): string => {
  if (typeof data === 'string') {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString('utf8');
  }
  return data.toString('utf8');
};

/**
 * Manages per-diagram WebSocket rooms and broadcasts live `ServerWsEvent` updates
 * on `/ws/diagrams/:id`.
 */
export class LiveSyncHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<WebSocket>>();
  private readonly authToken: string | undefined;
  private readonly basePath: string;

  constructor(options: LiveSyncHubOptions = {}) {
    this.authToken = options.authToken;
    this.basePath = options.basePath ? normalizeBasePath(options.basePath) : '';
    this.wss = new WebSocketServer({ noServer: true });
  }

  /**
   * Handles an HTTP `upgrade` request on `/ws/diagrams/:id`, enforcing diagram ID
   * validation and optional Bearer token authentication.
   */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    let pathname = url.pathname;
    if (this.basePath && pathname.startsWith(`${this.basePath}/`)) {
      pathname = pathname.slice(this.basePath.length);
    }

    const match = /^\/ws\/diagrams\/([^/]+)$/.exec(pathname);
    if (!match?.[1]) {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    let diagramId: string;
    try {
      diagramId = decodeURIComponent(match[1]);
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (!safeIdSchema.safeParse(diagramId).success) {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (this.authToken) {
      const candidate = extractTokenFromRequest(request, url);
      if (!verifyBearerToken(this.authToken, candidate)) {
        rejectUpgrade(socket, 401, 'Unauthorized');
        return;
      }
    }

    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.registerClient(diagramId, ws);
    });
  }

  /**
   * Broadcasts a `diagram:sync` event to all clients subscribed to `record.id` and
   * notifies all connected workspace clients via `catalog:changed`.
   */
  broadcastSync(record: DiagramRecord): void {
    this.broadcast(record.id, {
      type: 'diagram:sync',
      diagramId: record.id,
      revision: record.revision,
      updatedAt: record.updatedAt,
      document: record.document
    });
    this.broadcastCatalogChanged({
      action: record.revision <= 1 ? 'created' : 'updated',
      diagramId: record.id,
      title: record.document.title,
      revision: record.revision,
      updatedAt: record.updatedAt
    });
  }

  /**
   * Broadcasts a `diagram:deleted` event to all clients subscribed to `diagramId` and
   * notifies all connected workspace clients via `catalog:changed`.
   */
  broadcastDeleted(diagramId: string): void {
    this.broadcast(diagramId, {
      type: 'diagram:deleted',
      diagramId
    });
    this.broadcastCatalogChanged({
      action: 'deleted',
      diagramId
    });
  }

  /**
   * Broadcasts a workspace-wide `catalog:changed` event to every open WebSocket client
   * across all diagram rooms.
   */
  broadcastCatalogChanged(
    event: Omit<Extract<ServerWsEvent, { type: 'catalog:changed' }>, 'type'>
  ): void {
    const payload: ServerWsEvent = {
      type: 'catalog:changed',
      ...event
    };
    const serialized = JSON.stringify(payload);
    for (const room of this.rooms.values()) {
      for (const client of room) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(serialized);
        }
      }
    }
  }

  /**
   * Returns the number of connected WebSocket clients (for a specific diagram or total).
   */
  getClientCount(diagramId?: string): number {
    if (diagramId !== undefined) {
      return this.rooms.get(diagramId)?.size ?? 0;
    }
    let total = 0;
    for (const room of this.rooms.values()) {
      total += room.size;
    }
    return total;
  }

  /**
   * Terminates all active WebSocket connections and closes the underlying `WebSocketServer`.
   */
  async close(): Promise<void> {
    for (const room of this.rooms.values()) {
      for (const client of room) {
        client.terminate();
      }
    }
    this.rooms.clear();

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }

  private registerClient(diagramId: string, ws: WebSocket): void {
    let room = this.rooms.get(diagramId);
    if (!room) {
      room = new Set<WebSocket>();
      this.rooms.set(diagramId, room);
    }
    room.add(ws);

    const cleanup = () => {
      const currentRoom = this.rooms.get(diagramId);
      if (!currentRoom) {
        return;
      }
      currentRoom.delete(ws);
      if (currentRoom.size === 0) {
        this.rooms.delete(diagramId);
      }
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);
    ws.on('message', (data) => {
      this.handleClientMessage(ws, data);
    });
  }

  private handleClientMessage(ws: WebSocket, data: RawData): void {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawDataToString(data));
    } catch {
      this.sendEvent(ws, { type: 'error', message: 'Invalid JSON payload.' });
      return;
    }

    if (clientPingSchema.safeParse(parsedJson).success) {
      this.sendEvent(ws, { type: 'pong', timestamp: new Date().toISOString() });
      return;
    }

    this.sendEvent(ws, { type: 'error', message: 'Unsupported message type.' });
  }

  private broadcast(diagramId: string, event: ServerWsEvent): void {
    const room = this.rooms.get(diagramId);
    if (!room || room.size === 0) {
      return;
    }
    const serialized = JSON.stringify(event);
    for (const client of room) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  }

  private sendEvent(ws: WebSocket, event: ServerWsEvent): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  }
}
