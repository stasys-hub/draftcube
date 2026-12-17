import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ServerWsEvent } from '@draftcube/core';
import { createMcpHttpHandler, RemoteServerBackend } from '@draftcube/mcp';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket, { type RawData } from 'ws';
import { ServerMcpBackend } from '../mcpBridge.js';
import { FileSystemPackManager } from '../packs/packManager.js';
import { type ServerInstance, startServer } from '../server.js';
import { FileSystemStorage } from '../storage/fsStorage.js';
import { LiveSyncHub } from '../ws/hub.js';

const waitForWsMessage = (
  ws: WebSocket,
  predicate: (event: ServerWsEvent) => boolean = () => true,
  timeoutMs: number = 5000
): Promise<ServerWsEvent> => {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      ws.off('message', onMessage);
      ws.off('error', onError);
    };

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for WebSocket event'));
    }, timeoutMs);

    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };

    const onMessage = (data: RawData) => {
      const event = JSON.parse(data.toString('utf8')) as ServerWsEvent;
      if (predicate(event)) {
        cleanup();
        resolve(event);
      }
    };

    ws.on('message', onMessage);
    ws.once('error', onError);
  });
};

const callMcpRpc = async <T>(
  serverUrl: string,
  authToken: string,
  method: string,
  params: Record<string, unknown>
): Promise<{ result: T; status: number }> => {
  const response = await fetch(`${serverUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${authToken}`
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      params
    })
  });

  const payload = (await response.json()) as {
    result?: T;
    error?: { message?: string };
  };

  if (!response.ok || payload.error || payload.result === undefined) {
    throw new Error(`MCP "${method}" failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  return { status: response.status, result: payload.result };
};

const callMcpTool = async (
  serverUrl: string,
  authToken: string,
  name: string,
  args: Record<string, unknown>
): Promise<{ result: Record<string, unknown>; status: number }> => {
  const { status, result } = await callMcpRpc<{
    content?: Array<{ type: string; text?: string }>;
    isError?: boolean;
  }>(serverUrl, authToken, 'tools/call', {
    name,
    arguments: args
  });

  if (result.isError) {
    throw new Error(`MCP tool "${name}" returned error: ${JSON.stringify(result)}`);
  }

  const text = result.content?.[0]?.text ?? '{}';
  return { status, result: JSON.parse(text) as Record<string, unknown> };
};

describe('End-to-end MCP <-> Server <-> WebSocket live sync', () => {
  let tmpDir: string | undefined;
  let server: ServerInstance | undefined;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = undefined;
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = undefined;
    }
  });

  it('enforces Bearer auth on /mcp and broadcasts live WebSocket updates with matching revisions', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftcube-mcp-live-'));
    const authToken = 'live-sync-secret';

    server = await startServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: tmpDir,
      authToken,
      silent: true
    });

    // Unauthenticated /mcp call must be rejected with 401
    const unauthRes = await fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    });
    expect(unauthRes.status).toBe(401);

    // Subscribe a browser-like WebSocket client to diagram "prod-arch"
    const wsUrl = `${server.url.replace(/^http/, 'ws')}/ws/diagrams/prod-arch?token=${authToken}`;
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    try {
      // 1. Create diagram via Streamable HTTP MCP and confirm live WS sync arrives with revision 1
      const createSyncPromise = waitForWsMessage(ws, (e) => e.type === 'diagram:sync');
      const created = await callMcpTool(server.url, authToken, 'create_diagram', {
        id: 'prod-arch',
        title: 'Production Architecture'
      });
      expect(created.result.revision).toBe(1);

      const createEvent = await createSyncPromise;
      expect(createEvent.type).toBe('diagram:sync');
      if (createEvent.type === 'diagram:sync') {
        expect(createEvent.diagramId).toBe('prod-arch');
        expect(createEvent.revision).toBe(1);
        expect(createEvent.document.title).toBe('Production Architecture');
      }

      // 2. Add zone + semantic nodes + connector via MCP and verify revision increments live
      const zoneSyncPromise = waitForWsMessage(ws, (e) => e.type === 'diagram:sync');
      await callMcpTool(server.url, authToken, 'upsert_zone', {
        diagramId: 'prod-arch',
        id: 'vpc',
        label: 'Production VPC',
        from: { x: 0, y: 0 },
        to: { x: 6, y: 6 },
        color: 'blue'
      });
      const zoneEvent = await zoneSyncPromise;
      expect(zoneEvent.type).toBe('diagram:sync');
      if (zoneEvent.type === 'diagram:sync') {
        expect(zoneEvent.revision).toBe(2);
        expect(zoneEvent.document.views[0]?.zones).toHaveLength(1);
      }

      const apiSyncPromise = waitForWsMessage(ws, (e) => e.type === 'diagram:sync');
      await callMcpTool(server.url, authToken, 'upsert_node', {
        diagramId: 'prod-arch',
        id: 'api',
        name: 'API Server',
        icon: 'core:server',
        zoneId: 'vpc'
      });
      const apiEvent = await apiSyncPromise;
      expect(apiEvent.type).toBe('diagram:sync');
      if (apiEvent.type === 'diagram:sync') {
        expect(apiEvent.revision).toBe(3);
        expect(apiEvent.document.items).toHaveLength(1);
      }

      const dbSyncPromise = waitForWsMessage(ws, (e) => e.type === 'diagram:sync');
      await callMcpTool(server.url, authToken, 'upsert_node', {
        diagramId: 'prod-arch',
        id: 'db',
        name: 'Postgres DB',
        icon: 'core:database',
        relativeTo: { nodeId: 'api', direction: 'east', gap: 2 }
      });
      await dbSyncPromise;

      const connSyncPromise = waitForWsMessage(ws, (e) => e.type === 'diagram:sync');
      await callMcpTool(server.url, authToken, 'connect_nodes', {
        diagramId: 'prod-arch',
        id: 'api-to-db',
        sourceItemId: 'api',
        targetItemId: 'db',
        description: 'SQL'
      });
      const connEvent = await connSyncPromise;
      expect(connEvent.type).toBe('diagram:sync');
      if (connEvent.type === 'diagram:sync') {
        expect(connEvent.revision).toBe(5);
        expect(connEvent.document.views[0]?.connectors).toHaveLength(1);
      }

      // 2b. batch_commands triggers a single atomic WebSocket diagram:sync event
      const batchSyncPromise = waitForWsMessage(ws, (e) => e.type === 'diagram:sync');
      const batchRes = await callMcpTool(server.url, authToken, 'batch_commands', {
        diagramId: 'prod-arch',
        commands: [
          {
            type: 'upsertNode',
            id: 'cache',
            name: 'Redis Cache',
            icon: 'core:cache',
            tile: { x: 4, y: 4 }
          },
          {
            type: 'connectNodes',
            id: 'api-to-cache',
            sourceItemId: 'api',
            targetItemId: 'cache',
            description: 'Cache Lookup'
          },
          {
            type: 'upsertTextBox',
            id: 'cache-note',
            tile: { x: 4, y: 6 },
            content: 'Low latency tier'
          }
        ]
      });
      expect(batchRes.result.revision).toBe(6);
      expect(batchRes.result.appliedCount).toBe(3);

      const batchEvent = await batchSyncPromise;
      expect(batchEvent.type).toBe('diagram:sync');
      if (batchEvent.type === 'diagram:sync') {
        expect(batchEvent.revision).toBe(6);
        expect(batchEvent.document.items).toHaveLength(3);
        expect(batchEvent.document.views[0]?.connectors).toHaveLength(2);
        expect(batchEvent.document.views[0]?.textBoxes).toHaveLength(1);
      }

      // 3. Validate and export real isometric SVG via MCP
      const validation = await callMcpTool(server.url, authToken, 'validate_diagram', {
        diagramId: 'prod-arch'
      });
      expect(validation.result.valid).toBe(true);

      const svgRes = await callMcpTool(server.url, authToken, 'export_svg', {
        diagramId: 'prod-arch'
      });
      expect(typeof svgRes.result.svg).toBe('string');
      expect(svgRes.result.svg).toContain('<svg');
      expect(svgRes.result.svg).toContain('Production VPC');
      expect(svgRes.result.svg).toContain('API Server');
      expect(svgRes.result.svg).toContain('Postgres DB');

      // 4. Verify RemoteServerBackend (used by stdio CLI) talks cleanly to the live server too
      const remoteBackend = new RemoteServerBackend({
        baseUrl: server.url,
        authToken
      });
      const fetched = await remoteBackend.getDiagram('prod-arch');
      expect(fetched?.revision).toBe(6);
      expect(fetched?.document.items).toHaveLength(3);

      const remoteSaveSync = waitForWsMessage(ws, (e) => e.type === 'diagram:sync');
      if (fetched) {
        const updated = await remoteBackend.saveDiagram('prod-arch', {
          ...fetched.document,
          title: 'Updated via Remote CLI'
        });
        expect(updated.revision).toBe(7);
      }
      const remoteEvent = await remoteSaveSync;
      expect(remoteEvent.type).toBe('diagram:sync');
      if (remoteEvent.type === 'diagram:sync') {
        expect(remoteEvent.revision).toBe(7);
        expect(remoteEvent.document.title).toBe('Updated via Remote CLI');
      }
    } finally {
      ws.close();
    }
  });

  it('exposes server-installed icon packs over /mcp via ServerMcpBackend with SVG URLs stripped', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftcube-mcp-packs-'));
    const authToken = 'packs-secret';
    const storage = new FileSystemStorage(tmpDir);
    const packManager = new FileSystemPackManager({ dataDir: tmpDir });
    const hub = new LiveSyncHub({ authToken });

    await packManager.saveCustomPack({
      id: 'custom-cncf',
      name: 'Custom CNCF Pack',
      description: 'CNCF infrastructure pack for test verification',
      license: 'Apache-2.0',
      licenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
      attribution: 'CNCF Test Attribution',
      sourceUrl: 'https://example.com/cncf-pack',
      noDerivatives: false,
      installedAt: '2026-12-11T00:00:00.000Z',
      icons: [
        {
          id: 'custom-cncf:envoy',
          name: 'Envoy Proxy',
          category: 'cloud-native',
          keywords: ['envoy', 'proxy', 'mesh'],
          url: 'data:image/svg+xml;charset=utf-8,<svg xmlns="http://www.w3.org/2000/svg"></svg>',
          isIsometric: true
        }
      ]
    });

    const bridgeBackend = new ServerMcpBackend(storage, hub, packManager);
    const installed = await bridgeBackend.listInstalledPacks();
    expect(installed).toHaveLength(1);
    expect(installed[0]?.icons[0]).not.toHaveProperty('url');

    server = await startServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: tmpDir,
      authToken,
      silent: true,
      storage,
      packManager,
      mcpHandler: createMcpHttpHandler({ backend: bridgeBackend })
    });

    try {
      const searchRes = await callMcpTool(server.url, authToken, 'search_icons', {
        query: 'envoy',
        category: 'cloud-native'
      });
      const icons = searchRes.result.icons as Array<{
        id: string;
        packId?: string;
        license?: string;
        url?: string;
      }>;
      expect(searchRes.result.count).toBe(1);
      expect(icons[0]).toMatchObject({
        id: 'custom-cncf:envoy',
        packId: 'custom-cncf',
        license: 'Apache-2.0'
      });
      expect(icons[0]).not.toHaveProperty('url');

      const catalogRpc = await callMcpRpc<{
        contents?: Array<{ text?: string }>;
      }>(server.url, authToken, 'resources/read', { uri: 'icons://catalog' });
      const catalog = JSON.parse(catalogRpc.result.contents?.[0]?.text ?? '{}') as {
        coreIcons: unknown[];
        installedPacks: Array<{
          id: string;
          icons: Array<{ id: string; url?: string }>;
        }>;
      };
      expect(catalog.coreIcons.length).toBeGreaterThan(0);
      expect(catalog.installedPacks).toHaveLength(1);
      expect(catalog.installedPacks[0]?.id).toBe('custom-cncf');
      expect(catalog.installedPacks[0]?.icons[0]).not.toHaveProperty('url');

      // RemoteServerBackend also reads /api/packs and strips SVG URLs
      const remoteBackend = new RemoteServerBackend({
        baseUrl: server.url,
        authToken
      });
      const remotePacks = await remoteBackend.listInstalledPacks();
      expect(remotePacks).toHaveLength(1);
      expect(remotePacks[0]?.icons[0]).toMatchObject({
        id: 'custom-cncf:envoy',
        packId: 'custom-cncf',
        license: 'Apache-2.0'
      });
      expect(remotePacks[0]?.icons[0]).not.toHaveProperty('url');
    } finally {
      await hub.close();
    }
  });

  it('broadcasts workspace-wide catalog:changed events across rooms when MCP creates, updates, or deletes a diagram', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftcube-mcp-catalog-'));
    const authToken = 'catalog-sync-secret';

    server = await startServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: tmpDir,
      authToken,
      silent: true
    });

    const wsUrl = `${server.url.replace(/^http/, 'ws')}/ws/diagrams/A?token=${authToken}`;
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    try {
      const createdPromise = waitForWsMessage(
        ws,
        (event) => event.type === 'catalog:changed' && event.diagramId === 'B'
      );
      await callMcpTool(server.url, authToken, 'create_diagram', {
        id: 'B',
        title: 'Diagram B'
      });

      const createdEvent = await createdPromise;
      expect(createdEvent).toEqual({
        type: 'catalog:changed',
        action: 'created',
        diagramId: 'B',
        title: 'Diagram B',
        revision: 1,
        updatedAt: expect.any(String)
      });

      const updatedPromise = waitForWsMessage(
        ws,
        (event) =>
          event.type === 'catalog:changed' && event.diagramId === 'B' && event.action === 'updated'
      );
      await callMcpTool(server.url, authToken, 'upsert_node', {
        diagramId: 'B',
        id: 'svc',
        name: 'Service',
        icon: 'core:server',
        tile: { x: 2, y: 2 }
      });

      const updatedEvent = await updatedPromise;
      expect(updatedEvent).toEqual({
        type: 'catalog:changed',
        action: 'updated',
        diagramId: 'B',
        title: 'Diagram B',
        revision: 2,
        updatedAt: expect.any(String)
      });

      const deletedPromise = waitForWsMessage(
        ws,
        (event) =>
          event.type === 'catalog:changed' && event.diagramId === 'B' && event.action === 'deleted'
      );
      const deleteRes = await fetch(`${server.url}/api/diagrams/B`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${authToken}`
        }
      });
      expect(deleteRes.status).toBe(204);

      const deletedEvent = await deletedPromise;
      expect(deletedEvent).toEqual({
        type: 'catalog:changed',
        action: 'deleted',
        diagramId: 'B'
      });
    } finally {
      ws.close();
    }
  });
});
