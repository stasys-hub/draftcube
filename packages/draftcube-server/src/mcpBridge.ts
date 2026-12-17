import { randomUUID } from 'node:crypto';
import {
  createEmptyDiagram,
  type DiagramDocument,
  type DiagramMeta,
  type DiagramRecord,
  diagramDocumentSchema
} from '@draftcube/core';
import type { CreateDiagramInput, DiagramBackend, InstalledPackSummary } from '@draftcube/mcp';
import type { PackManager } from './packs/packManager.js';
import type { StorageDriver } from './storage/fsStorage.js';
import type { LiveSyncHub } from './ws/hub.js';

/**
 * Bridges `@draftcube/server`'s `StorageDriver`, `LiveSyncHub`, and optional `PackManager`
 * to `@draftcube/mcp`'s `DiagramBackend` so mutations issued over Streamable HTTP `/mcp`
 * persist atomically, broadcast real-time updates to connected browser WebSocket sessions,
 * and expose installed server icon packs.
 */
export class ServerMcpBackend implements DiagramBackend {
  private readonly storage: StorageDriver;
  private readonly hub: LiveSyncHub;
  private readonly packManager: PackManager | undefined;

  constructor(storage: StorageDriver, hub: LiveSyncHub, packManager?: PackManager) {
    this.storage = storage;
    this.hub = hub;
    this.packManager = packManager;
  }

  async listDiagrams(): Promise<DiagramMeta[]> {
    return this.storage.listDiagrams();
  }

  async getDiagram(id: string): Promise<DiagramRecord | null> {
    return this.storage.getDiagram(id);
  }

  async createDiagram(input: CreateDiagramInput): Promise<DiagramRecord> {
    const id = input.id ?? `diagram-${randomUUID().slice(0, 8)}`;
    const existing = await this.storage.getDiagram(id);
    if (existing) {
      throw new Error(`Diagram "${id}" already exists.`);
    }

    const base = input.document
      ? diagramDocumentSchema.parse({
          ...input.document,
          id,
          title: input.title,
          ...(input.description !== undefined ? { description: input.description } : {})
        })
      : diagramDocumentSchema.parse({
          ...createEmptyDiagram(input.title, id),
          ...(input.description !== undefined ? { description: input.description } : {})
        });

    const record = await this.storage.saveDiagram(id, base, 0);
    this.hub.broadcastSync(record);
    return record;
  }

  async saveDiagram(id: string, document: DiagramDocument): Promise<DiagramRecord> {
    const record = await this.storage.saveDiagram(id, document);
    this.hub.broadcastSync(record);
    return record;
  }

  async deleteDiagram(id: string): Promise<boolean> {
    const deleted = await this.storage.deleteDiagram(id);
    if (deleted) {
      this.hub.broadcastDeleted(id);
    }
    return deleted;
  }

  async listInstalledPacks(): Promise<InstalledPackSummary[]> {
    if (!this.packManager) {
      return [];
    }

    const packSummaries = await this.packManager.listPacks();
    const installedIds = packSummaries.filter((pack) => pack.installed).map((pack) => pack.id);
    const installedPacks: InstalledPackSummary[] = [];

    for (const packId of installedIds) {
      const pack = await this.packManager.getInstalledPack(packId);
      if (!pack) {
        continue;
      }
      installedPacks.push({
        id: pack.id,
        name: pack.name,
        license: pack.license,
        attribution: pack.attribution,
        iconCount: pack.icons.length,
        icons: pack.icons.map((icon) => ({
          id: icon.id,
          name: icon.name,
          category: icon.category,
          keywords: [...icon.keywords],
          isIsometric: icon.isIsometric,
          packId: pack.id,
          packName: pack.name,
          license: pack.license
        }))
      });
    }

    return installedPacks;
  }
}
