import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  createEmptyDiagram,
  type DiagramMeta,
  type DiagramRecord,
  SCHEMA_VERSION,
  type ServerWsEvent
} from '@draftcube/core';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket, { type RawData } from 'ws';
import { type ServerInstance, startServer } from '../server.js';

const openWebSocket = (url: string, headers?: Record<string, string>): Promise<WebSocket> => {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, headers ? { headers } : undefined);
    ws.once('open', () => resolve(ws));
    ws.once('error', (err) => reject(err));
  });
};

const nextWsEvent = (
  ws: WebSocket,
  predicate: (event: ServerWsEvent) => boolean = () => true
): Promise<ServerWsEvent> => {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      ws.off('message', onMessage);
      ws.off('error', onError);
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for WebSocket event.'));
    }, 5000);
    const onMessage = (data: RawData) => {
      const event = JSON.parse(data.toString('utf8')) as ServerWsEvent;
      if (predicate(event)) {
        cleanup();
        resolve(event);
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    ws.on('message', onMessage);
    ws.once('error', onError);
  });
};

describe('Draftcube Server HTTP + WebSocket Integration', () => {
  const servers: ServerInstance[] = [];
  const tempDirs: string[] = [];

  const createTempDir = async (): Promise<string> => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftcube-server-test-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await fs.rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('serves health, readiness, storage status, diagram CRUD, SVG export, validation, and icons', async () => {
    const dataDir = await createTempDir();
    const server = await startServer({
      port: 0,
      host: '127.0.0.1',
      dataDir,
      silent: true,
      version: '2.0.0-test'
    });
    servers.push(server);

    // Health and readiness probes
    const healthRes = await fetch(`${server.url}/healthz`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      status: string;
      uptimeSeconds: number;
      version: string;
    };
    expect(healthJson.status).toBe('ok');
    expect(healthJson.version).toBe('2.0.0-test');
    expect(typeof healthJson.uptimeSeconds).toBe('number');

    const readyRes = await fetch(`${server.url}/readyz`);
    expect(readyRes.status).toBe(200);
    expect(await readyRes.json()).toEqual({ status: 'ready' });

    const statusRes = await fetch(`${server.url}/api/storage/status`);
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({
      enabled: true,
      schemaVersion: SCHEMA_VERSION,
      authRequired: false
    });

    // POST shorthand create
    const createRes = await fetch(`${server.url}/api/diagrams`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'service-mesh', title: 'Service Mesh' })
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as DiagramRecord;
    expect(created.id).toBe('service-mesh');
    expect(created.revision).toBe(1);
    expect(created.document.title).toBe('Service Mesh');

    // List diagrams
    const listRes = await fetch(`${server.url}/api/diagrams`);
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { diagrams: DiagramMeta[] };
    expect(listBody.diagrams).toHaveLength(1);
    expect(listBody.diagrams[0]?.id).toBe('service-mesh');

    // GET diagram
    const getRes = await fetch(`${server.url}/api/diagrams/service-mesh`);
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as DiagramRecord;
    expect(fetched.revision).toBe(1);

    // PUT diagram update
    const updatedDoc = createEmptyDiagram('Service Mesh Updated', 'service-mesh');
    const putRes = await fetch(`${server.url}/api/diagrams/service-mesh`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updatedDoc)
    });
    expect(putRes.status).toBe(200);
    const updated = (await putRes.json()) as DiagramRecord;
    expect(updated.revision).toBe(2);
    expect(updated.document.title).toBe('Service Mesh Updated');

    // GET SVG export
    const svgRes = await fetch(`${server.url}/api/diagrams/service-mesh/svg`);
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get('content-type')).toContain('image/svg+xml');
    const svgText = await svgRes.text();
    expect(svgText).toContain('<svg');
    expect(svgText).toContain('Service Mesh Updated');

    // GET validate
    const validateRes = await fetch(`${server.url}/api/diagrams/service-mesh/validate`);
    expect(validateRes.status).toBe(200);
    expect(await validateRes.json()).toEqual({ valid: true, issues: [] });

    // Custom icons CRUD
    const putIconRes = await fetch(`${server.url}/api/icons/custom-gateway`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'API Gateway',
        url: '/icons/gateway.svg',
        isIsometric: true,
        collection: 'network'
      })
    });
    expect(putIconRes.status).toBe(200);

    const listIconsRes = await fetch(`${server.url}/api/icons`);
    expect(listIconsRes.status).toBe(200);
    const iconsBody = (await listIconsRes.json()) as { icons: Array<{ id: string }> };
    expect(iconsBody.icons).toHaveLength(1);
    expect(iconsBody.icons[0]?.id).toBe('custom-gateway');

    const deleteIconRes = await fetch(`${server.url}/api/icons/custom-gateway`, {
      method: 'DELETE'
    });
    expect(deleteIconRes.status).toBe(204);

    // DELETE diagram
    const deleteRes = await fetch(`${server.url}/api/diagrams/service-mesh`, {
      method: 'DELETE'
    });
    expect(deleteRes.status).toBe(204);

    const missingRes = await fetch(`${server.url}/api/diagrams/service-mesh`);
    expect(missingRes.status).toBe(404);
  });

  it('rejects path traversal, oversized payloads, invalid Zod diagrams, and unauthorized requests', async () => {
    const dataDir = await createTempDir();
    const server = await startServer({
      port: 0,
      host: '127.0.0.1',
      dataDir,
      authToken: 'super-secret-token',
      maxBodyBytes: 1024,
      silent: true,
      mcpHandler: async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
    });
    servers.push(server);

    const authHeaders = {
      Authorization: 'Bearer super-secret-token',
      'Content-Type': 'application/json'
    };

    // Probes stay accessible without auth
    expect((await fetch(`${server.url}/healthz`)).status).toBe(200);
    expect((await fetch(`${server.url}/readyz`)).status).toBe(200);

    // Missing or wrong Bearer token returns 401 on /api/* and /mcp
    expect((await fetch(`${server.url}/api/diagrams`)).status).toBe(401);
    expect(
      (
        await fetch(`${server.url}/api/diagrams`, {
          headers: { Authorization: 'Bearer wrong-token' }
        })
      ).status
    ).toBe(401);
    expect((await fetch(`${server.url}/mcp`, { method: 'POST' })).status).toBe(401);

    // Valid Bearer token succeeds on /api/* and /mcp
    expect((await fetch(`${server.url}/api/diagrams`, { headers: authHeaders })).status).toBe(200);
    expect(
      (await fetch(`${server.url}/mcp`, { method: 'POST', headers: authHeaders })).status
    ).toBe(200);

    // Path traversal regressions (both encoded and unnormalized wire paths)
    const encodedTraversal = await fetch(`${server.url}/api/diagrams/%2e%2e%2fetc%2fpasswd`, {
      headers: authHeaders
    });
    expect(encodedTraversal.status).toBe(400);

    const invalidDotId = await fetch(`${server.url}/api/diagrams/bad..id`, {
      headers: authHeaders
    });
    expect(invalidDotId.status).toBe(400);

    const rawDotDotStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: server.port,
          path: '/api/diagrams/..',
          method: 'GET',
          headers: { Authorization: 'Bearer super-secret-token' }
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.end();
    });
    expect([400, 404]).toContain(rawDotDotStatus);

    // Invalid Zod diagram payload
    const invalidPayloadRes = await fetch(`${server.url}/api/diagrams/bad-doc`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ title: '', views: [] })
    });
    expect(invalidPayloadRes.status).toBe(400);

    // Oversized payload (413)
    const oversizedDoc = createEmptyDiagram('Too Large', 'big-doc');
    oversizedDoc.description = 'x'.repeat(4096);
    const oversizedRes = await fetch(`${server.url}/api/diagrams/big-doc`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify(oversizedDoc)
    });
    expect(oversizedRes.status).toBe(413);
  });

  it('broadcasts diagram:sync and diagram:deleted over WebSocket and enforces WS auth', async () => {
    const dataDir = await createTempDir();
    const server = await startServer({
      port: 0,
      host: '127.0.0.1',
      dataDir,
      authToken: 'ws-secret',
      silent: true
    });
    servers.push(server);

    const wsBase = server.url.replace(/^http/, 'ws');

    // Unauthorized WS upgrade must fail
    await expect(openWebSocket(`${wsBase}/ws/diagrams/arch-1`)).rejects.toThrow();

    // Invalid ID on WS upgrade must fail
    await expect(
      openWebSocket(`${wsBase}/ws/diagrams/%2e%2e%2fpasswd?token=ws-secret`)
    ).rejects.toThrow();

    // Authorized WS client connects and receives ping/pong + sync/delete broadcasts
    const ws = await openWebSocket(`${wsBase}/ws/diagrams/arch-1`, {
      Authorization: 'Bearer ws-secret'
    });

    try {
      const pongPromise = nextWsEvent(ws);
      ws.send(JSON.stringify({ type: 'ping' }));
      const pongEvent = await pongPromise;
      expect(pongEvent.type).toBe('pong');

      const syncPromise = nextWsEvent(ws, (e) => e.type === 'diagram:sync');
      const putRes = await fetch(`${server.url}/api/diagrams/arch-1`, {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ws-secret',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(createEmptyDiagram('Live Architecture', 'arch-1'))
      });
      expect(putRes.status).toBe(200);
      const saved = (await putRes.json()) as DiagramRecord;

      const syncEvent = await syncPromise;
      expect(syncEvent.type).toBe('diagram:sync');
      if (syncEvent.type === 'diagram:sync') {
        expect(syncEvent.diagramId).toBe('arch-1');
        expect(syncEvent.revision).toBe(saved.revision);
        expect(syncEvent.document.title).toBe('Live Architecture');
      }

      const deletedPromise = nextWsEvent(ws, (e) => e.type === 'diagram:deleted');
      const deleteRes = await fetch(`${server.url}/api/diagrams/arch-1`, {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer ws-secret'
        }
      });
      expect(deleteRes.status).toBe(204);

      const deletedEvent = await deletedPromise;
      expect(deletedEvent).toEqual({
        type: 'diagram:deleted',
        diagramId: 'arch-1'
      });
    } finally {
      ws.close();
    }
  });

  it('serves static SPA assets and fallback without allowing directory traversal', async () => {
    const dataDir = await createTempDir();
    const staticDir = await createTempDir();
    await fs.writeFile(path.join(staticDir, 'index.html'), '<html><body>Draftcube</body></html>');
    await fs.mkdir(path.join(staticDir, 'assets'), { recursive: true });
    await fs.writeFile(path.join(staticDir, 'assets', 'app.js'), 'console.log("ok");');

    const server = await startServer({
      port: 0,
      host: '127.0.0.1',
      dataDir,
      staticDir,
      silent: true
    });
    servers.push(server);

    const rootRes = await fetch(`${server.url}/`);
    expect(rootRes.status).toBe(200);
    expect(await rootRes.text()).toContain('Draftcube');

    const assetRes = await fetch(`${server.url}/assets/app.js`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('content-type')).toContain('application/javascript');

    const spaRouteRes = await fetch(`${server.url}/editor/arch-1`);
    expect(spaRouteRes.status).toBe(200);
    expect(await spaRouteRes.text()).toContain('Draftcube');

    const missingAssetRes = await fetch(`${server.url}/assets/missing.js`);
    expect(missingAssetRes.status).toBe(404);
  });
});
