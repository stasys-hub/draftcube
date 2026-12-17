import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyCommand, createEmptyDiagram } from '@draftcube/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalDirectoryBackend, type RemoteBackendError, RemoteServerBackend } from '../backend.js';
import { createMcpHttpHandler } from '../httpHandler.js';

describe('LocalDirectoryBackend', () => {
  let tempDir: string;
  let backend: LocalDirectoryBackend;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftcube-local-backend-'));
    backend = new LocalDirectoryBackend(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('performs atomic writes, bumps revisions, and cleans up temp files', async () => {
    const emptyList = await backend.listDiagrams();
    expect(emptyList).toEqual([]);

    const created = await backend.createDiagram({
      id: 'arch-1',
      title: 'Initial Architecture'
    });
    expect(created.id).toBe('arch-1');
    expect(created.revision).toBe(1);

    const { document: updatedDoc } = applyCommand(created.document, {
      type: 'upsertNode',
      id: 'web',
      name: 'Web Server',
      icon: 'core:server',
      tile: { x: 2, y: 3 }
    });

    const saved = await backend.saveDiagram('arch-1', updatedDoc);
    expect(saved.revision).toBe(2);
    expect(saved.document.items).toHaveLength(1);

    const files = await fs.readdir(tempDir);
    expect(files).toEqual(['arch-1.json']);

    const list = await backend.listDiagrams();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: 'arch-1',
      title: 'Initial Architecture',
      revision: 2
    });
    expect(list[0]?.sizeBytes).toBeGreaterThan(0);

    await expect(backend.createDiagram({ id: 'arch-1', title: 'Duplicate' })).rejects.toThrowError(
      /already exists/
    );

    expect(await backend.deleteDiagram('arch-1')).toBe(true);
    expect(await backend.deleteDiagram('arch-1')).toBe(false);
    expect(await backend.getDiagram('arch-1')).toBeNull();
  });

  it('rejects path-traversal and malformed diagram IDs', async () => {
    const badIds = ['../etc/passwd', '../../secret', 'sub/dir', '.hidden', ''];
    const doc = createEmptyDiagram('Test');

    for (const badId of badIds) {
      await expect(backend.getDiagram(badId)).rejects.toThrow();
      await expect(backend.createDiagram({ id: badId, title: 'Bad' })).rejects.toThrow();
      await expect(backend.saveDiagram(badId, doc)).rejects.toThrow();
      await expect(backend.deleteDiagram(badId)).rejects.toThrow();
    }
  });

  it('lists installed icon packs safely with raw SVG urls stripped', async () => {
    expect(await backend.listInstalledPacks()).toEqual([]);

    const packsDir = path.join(tempDir, 'packs');
    await fs.mkdir(packsDir, { recursive: true });
    await fs.writeFile(
      path.join(packsDir, 'custom-cloud.json'),
      JSON.stringify({
        id: 'custom-cloud',
        name: 'Custom Cloud Pack',
        license: 'MIT',
        attribution: 'Test Author',
        icons: [
          {
            id: 'custom-cloud:k8s',
            name: 'Kubernetes',
            category: 'container',
            keywords: ['k8s', 'pod'],
            url: 'data:image/svg+xml;utf8,<svg/>',
            isIsometric: true
          }
        ]
      }),
      'utf8'
    );
    await fs.writeFile(path.join(packsDir, 'broken.json'), '{not-valid-json', 'utf8');
    await fs.writeFile(path.join(packsDir, 'notes.txt'), 'ignore me', 'utf8');

    const packs = await backend.listInstalledPacks();
    expect(packs).toEqual([
      {
        id: 'custom-cloud',
        name: 'Custom Cloud Pack',
        license: 'MIT',
        attribution: 'Test Author',
        iconCount: 1,
        icons: [
          {
            id: 'custom-cloud:k8s',
            name: 'Kubernetes',
            category: 'container',
            keywords: ['k8s', 'pod'],
            isIsometric: true,
            packId: 'custom-cloud',
            packName: 'Custom Cloud Pack',
            license: 'MIT'
          }
        ]
      }
    ]);
    expect(packs[0]?.icons[0]).not.toHaveProperty('url');
  });
});

describe('RemoteServerBackend', () => {
  it('sends Bearer auth headers and maps CRUD endpoints accurately', async () => {
    const sampleDoc = createEmptyDiagram('Remote Diagram', 'remote-1');
    const sampleRecord = {
      id: 'remote-1',
      revision: 3,
      updatedAt: '2026-12-10T18:00:00.000Z',
      document: sampleDoc
    };

    const fetchMock = vi.fn<typeof fetch>();
    const backend = new RemoteServerBackend({
      baseUrl: 'http://localhost:3000/',
      authToken: 'secret-token',
      fetchFn: fetchMock
    });

    // listDiagrams
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            id: 'remote-1',
            title: 'Remote Diagram',
            revision: 3,
            updatedAt: '2026-12-10T18:00:00.000Z',
            sizeBytes: 256
          }
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const list = await backend.listDiagrams();
    expect(list).toHaveLength(1);
    const [listUrl, listInit] = fetchMock.mock.calls[0] ?? [];
    expect(listUrl).toBe('http://localhost:3000/api/diagrams');
    expect(new Headers(listInit?.headers).get('Authorization')).toBe('Bearer secret-token');

    // getDiagram (200 and 404)
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(sampleRecord), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    const fetched = await backend.getDiagram('remote-1');
    expect(fetched?.revision).toBe(3);

    fetchMock.mockResolvedValueOnce(new Response('Not found', { status: 404 }));
    expect(await backend.getDiagram('missing-id')).toBeNull();

    // createDiagram
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ...sampleRecord, revision: 1 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    const created = await backend.createDiagram({ id: 'remote-1', title: 'Remote Diagram' });
    expect(created.revision).toBe(1);
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('POST');

    // saveDiagram
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ...sampleRecord, revision: 4 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    const saved = await backend.saveDiagram('remote-1', sampleDoc);
    expect(saved.revision).toBe(4);
    expect(fetchMock.mock.calls[4]?.[0]).toBe('http://localhost:3000/api/diagrams/remote-1');
    expect(fetchMock.mock.calls[4]?.[1]?.method).toBe('PUT');

    // deleteDiagram (204 and 404)
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await backend.deleteDiagram('remote-1')).toBe(true);

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await backend.deleteDiagram('remote-1')).toBe(false);
  });

  it('propagates HTTP error status and message without leaking on unauthorized responses', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Invalid Bearer token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    const backend = new RemoteServerBackend({
      baseUrl: 'http://localhost:3000',
      fetchFn: fetchMock
    });

    await expect(backend.listDiagrams()).rejects.toMatchObject({
      name: 'RemoteBackendError',
      status: 401,
      message: 'Invalid Bearer token'
    } satisfies Partial<RemoteBackendError>);

    await expect(backend.getDiagram('../bad')).rejects.toThrow();
  });

  it('fetches installed packs best-effort, strips icon urls, and falls back to [] on 404', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const backend = new RemoteServerBackend({
      baseUrl: 'http://localhost:3000',
      fetchFn: fetchMock
    });

    // 404 from /api/packs returns []
    fetchMock.mockResolvedValueOnce(new Response('Not found', { status: 404 }));
    expect(await backend.listInstalledPacks()).toEqual([]);

    // Network error returns []
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await backend.listInstalledPacks()).toEqual([]);

    // Populated /api/packs + /api/packs/:id strips url
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          packs: [
            { id: 'simple-icons-infra', installed: true },
            { id: 'not-installed', installed: false }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'simple-icons-infra',
          name: 'Simple Icons',
          license: 'CC0-1.0',
          attribution: 'Simple Icons Contributors',
          icons: [
            {
              id: 'simple-icons-infra:postgresql',
              name: 'PostgreSQL',
              category: 'database',
              keywords: ['sql', 'postgres'],
              url: 'data:image/svg+xml;charset=utf-8,<svg/>',
              isIsometric: false
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const packs = await backend.listInstalledPacks();
    expect(packs).toHaveLength(1);
    expect(packs[0]?.icons[0]).toEqual({
      id: 'simple-icons-infra:postgresql',
      name: 'PostgreSQL',
      category: 'database',
      keywords: ['sql', 'postgres'],
      isIsometric: false,
      packId: 'simple-icons-infra',
      packName: 'Simple Icons',
      license: 'CC0-1.0'
    });
    expect(packs[0]?.icons[0]).not.toHaveProperty('url');
  });
});

describe('createMcpHttpHandler', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftcube-mcp-http-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('handles Streamable HTTP initialize, tools/list, and tools/call requests', async () => {
    const backend = new LocalDirectoryBackend(tempDir);
    const handler = createMcpHttpHandler({ backend });

    const postRpc = async (body: unknown) =>
      handler(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream'
          },
          body: JSON.stringify(body)
        })
      );

    // 1. initialize
    const initResponse = await postRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'http-test-client', version: '1.0.0' }
      }
    });
    expect(initResponse.status).toBe(200);
    const initJson = (await initResponse.json()) as {
      result?: { serverInfo?: { name: string } };
    };
    expect(initJson.result?.serverInfo?.name).toBe('draftcube-mcp');

    // 2. tools/list
    const toolsResponse = await postRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {}
    });
    expect(toolsResponse.status).toBe(200);
    const toolsJson = (await toolsResponse.json()) as {
      result?: { tools?: Array<{ name: string }> };
    };
    expect(toolsJson.result?.tools?.some((tool) => tool.name === 'create_diagram')).toBe(true);
    expect(toolsJson.result?.tools?.some((tool) => tool.name === 'export_svg')).toBe(true);

    // 3. tools/call create_diagram
    const callResponse = await postRpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'create_diagram',
        arguments: { id: 'http-doc', title: 'HTTP Created Diagram' }
      }
    });
    expect(callResponse.status).toBe(200);
    const persisted = await backend.getDiagram('http-doc');
    expect(persisted?.document.title).toBe('HTTP Created Diagram');
  });
});
