import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createEmptyDiagram,
  type DiagramDocument,
  type DiagramMeta,
  type DiagramRecord,
  diagramDocumentSchema,
  safeIdSchema
} from '@draftcube/core';
import { z } from 'zod';

const diagramRecordSchema = z.object({
  id: safeIdSchema,
  revision: z.number().int().nonnegative(),
  updatedAt: z.string().min(1),
  document: diagramDocumentSchema
});

const diagramMetaSchema = z.object({
  id: safeIdSchema,
  title: z.string().min(1),
  revision: z.number().int().nonnegative(),
  updatedAt: z.string().min(1),
  sizeBytes: z.number().int().nonnegative()
});

const installedPackIconSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  keywords: z.array(z.string()).default([]),
  isIsometric: z.boolean().default(false)
});

const installedPackManifestSchema = z.object({
  id: safeIdSchema,
  name: z.string().min(1),
  license: z.string().min(1),
  attribution: z.string().min(1),
  icons: z.array(installedPackIconSchema)
});

/** Lightweight metadata summary of an icon inside an installed icon pack (without raw SVG data URL). */
export interface PackIconSummary {
  id: string;
  name: string;
  category: string;
  keywords: string[];
  isIsometric: boolean;
  packId: string;
  packName: string;
  license: string;
}

/** Lightweight summary of an installed icon pack without heavy icon asset URLs. */
export interface InstalledPackSummary {
  id: string;
  name: string;
  license: string;
  attribution: string;
  iconCount: number;
  icons: PackIconSummary[];
}

/** Input payload for creating a new diagram in a backend. */
export interface CreateDiagramInput {
  id?: string;
  title: string;
  description?: string;
  document?: DiagramDocument;
}

/** Persistence abstraction used by the MCP server for diagram CRUD and optional icon pack discovery. */
export interface DiagramBackend {
  listDiagrams(): Promise<DiagramMeta[]>;
  getDiagram(id: string): Promise<DiagramRecord | null>;
  createDiagram(input: CreateDiagramInput): Promise<DiagramRecord>;
  saveDiagram(id: string, document: DiagramDocument): Promise<DiagramRecord>;
  deleteDiagram(id: string): Promise<boolean>;
  listInstalledPacks?: () => Promise<InstalledPackSummary[]>;
}

/** Error raised by `RemoteServerBackend` when the upstream HTTP API returns an error status. */
export class RemoteBackendError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RemoteBackendError';
    this.status = status;
  }
}

/** Configuration options for {@link RemoteServerBackend}. */
export interface RemoteServerBackendOptions {
  baseUrl: string;
  authToken?: string;
  fetchFn?: typeof fetch;
}

const isEnoent = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: unknown }).code === 'ENOENT';

const buildInitialDocument = (input: CreateDiagramInput, id: string): DiagramDocument => {
  if (input.document) {
    return diagramDocumentSchema.parse({
      ...input.document,
      id,
      title: input.title,
      ...(input.description !== undefined ? { description: input.description } : {})
    });
  }

  const base = createEmptyDiagram(input.title, id);
  if (input.description !== undefined) {
    return diagramDocumentSchema.parse({
      ...base,
      description: input.description
    });
  }
  return base;
};

const toInstalledPackSummary = (
  pack: z.infer<typeof installedPackManifestSchema>
): InstalledPackSummary => ({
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

/**
 * Local filesystem backend storing each diagram as an atomic `<id>.json`
 * `DiagramRecord` envelope inside a single directory.
 */
export class LocalDirectoryBackend implements DiagramBackend {
  private readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
  }

  private resolveSafeFilePath(rawId: string): { id: string; filePath: string } {
    const id = safeIdSchema.parse(rawId);
    const filePath = path.resolve(this.dataDir, `${id}.json`);
    // Defense-in-depth containment check in addition to safeIdSchema allowlist.
    if (!filePath.startsWith(`${this.dataDir}${path.sep}`)) {
      throw new Error(`Invalid diagram path for id "${rawId}".`);
    }
    return { id, filePath };
  }

  private async writeRecordAtomic(filePath: string, record: DiagramRecord): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    const tempPath = `${filePath}.${crypto.randomUUID()}.tmp`;
    const serialized = `${JSON.stringify(record, null, 2)}\n`;
    try {
      await fs.writeFile(tempPath, serialized, 'utf8');
      await fs.rename(tempPath, filePath);
    } catch (error) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async listDiagrams(): Promise<DiagramMeta[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.dataDir);
    } catch (error) {
      if (isEnoent(error)) {
        return [];
      }
      throw error;
    }

    const metas: DiagramMeta[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) {
        continue;
      }
      const idCandidate = entry.slice(0, -'.json'.length);
      if (!safeIdSchema.safeParse(idCandidate).success) {
        continue;
      }
      const filePath = path.resolve(this.dataDir, entry);
      if (!filePath.startsWith(`${this.dataDir}${path.sep}`)) {
        continue;
      }
      try {
        const [raw, stat] = await Promise.all([fs.readFile(filePath, 'utf8'), fs.stat(filePath)]);
        const record = diagramRecordSchema.parse(JSON.parse(raw));
        metas.push({
          id: record.id,
          title: record.document.title,
          revision: record.revision,
          updatedAt: record.updatedAt,
          sizeBytes: stat.size
        });
      } catch {
        // Ignore unreadable or non-diagram JSON files in the data directory.
      }
    }

    metas.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    return metas;
  }

  async getDiagram(rawId: string): Promise<DiagramRecord | null> {
    const { filePath } = this.resolveSafeFilePath(rawId);
    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (error) {
      if (isEnoent(error)) {
        return null;
      }
      throw error;
    }
    return diagramRecordSchema.parse(JSON.parse(raw));
  }

  async createDiagram(input: CreateDiagramInput): Promise<DiagramRecord> {
    const rawId = input.id ?? crypto.randomUUID();
    const { id, filePath } = this.resolveSafeFilePath(rawId);

    const existing = await this.getDiagram(id);
    if (existing) {
      throw new Error(`Diagram "${id}" already exists.`);
    }

    const document = buildInitialDocument(input, id);
    const record: DiagramRecord = {
      id,
      revision: 1,
      updatedAt: new Date().toISOString(),
      document
    };
    await this.writeRecordAtomic(filePath, record);
    return record;
  }

  async saveDiagram(rawId: string, document: DiagramDocument): Promise<DiagramRecord> {
    const { id, filePath } = this.resolveSafeFilePath(rawId);
    const existing = await this.getDiagram(id);
    const validatedDoc = diagramDocumentSchema.parse({
      ...document,
      id
    });
    const record: DiagramRecord = {
      id,
      revision: (existing?.revision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
      document: validatedDoc
    };
    await this.writeRecordAtomic(filePath, record);
    return record;
  }

  async deleteDiagram(rawId: string): Promise<boolean> {
    const { filePath } = this.resolveSafeFilePath(rawId);
    try {
      await fs.unlink(filePath);
      return true;
    } catch (error) {
      if (isEnoent(error)) {
        return false;
      }
      throw error;
    }
  }

  async listInstalledPacks(): Promise<InstalledPackSummary[]> {
    const packsDir = path.resolve(this.dataDir, 'packs');
    let entries: string[];
    try {
      entries = await fs.readdir(packsDir);
    } catch (error) {
      if (isEnoent(error)) {
        return [];
      }
      throw error;
    }

    const packs: InstalledPackSummary[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) {
        continue;
      }
      const idCandidate = entry.slice(0, -'.json'.length);
      if (!safeIdSchema.safeParse(idCandidate).success) {
        continue;
      }
      const filePath = path.resolve(packsDir, entry);
      if (!filePath.startsWith(`${packsDir}${path.sep}`)) {
        continue;
      }
      try {
        const raw = await fs.readFile(filePath, 'utf8');
        const parsed = installedPackManifestSchema.parse(JSON.parse(raw));
        packs.push(toInstalledPackSummary(parsed));
      } catch {
        // Ignore unreadable or malformed pack JSON files.
      }
    }

    packs.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return packs;
  }
}

/**
 * HTTP client backend delegating diagram persistence to `@draftcube/server`
 * so MCP mutations trigger atomic saves and live WebSocket broadcasts.
 */
export class RemoteServerBackend implements DiagramBackend {
  private readonly baseUrl: string;
  private readonly authToken?: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: RemoteServerBackendOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.authToken = options.authToken;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  private buildHeaders(hasJsonBody: boolean): Headers {
    const headers = new Headers();
    headers.set('Accept', 'application/json');
    if (hasJsonBody) {
      headers.set('Content-Type', 'application/json');
    }
    if (this.authToken) {
      headers.set('Authorization', `Bearer ${this.authToken}`);
    }
    return headers;
  }

  private async readErrorMessage(response: Response): Promise<string> {
    const fallback = `HTTP ${response.status} ${response.statusText}`.trim();
    try {
      const text = await response.text();
      if (!text) {
        return fallback;
      }
      try {
        const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
        if (typeof parsed.message === 'string' && parsed.message.length > 0) {
          return parsed.message;
        }
        if (typeof parsed.error === 'string' && parsed.error.length > 0) {
          return parsed.error;
        }
      } catch {
        // Response body is plain text rather than JSON.
      }
      return text;
    } catch {
      return fallback;
    }
  }

  private async requestJson(pathname: string, init: RequestInit): Promise<unknown> {
    const response = await this.fetchFn(`${this.baseUrl}${pathname}`, init);
    if (!response.ok) {
      const message = await this.readErrorMessage(response);
      throw new RemoteBackendError(response.status, message);
    }
    return response.json();
  }

  async listDiagrams(): Promise<DiagramMeta[]> {
    const payload = await this.requestJson('/api/diagrams', {
      method: 'GET',
      headers: this.buildHeaders(false)
    });

    if (Array.isArray(payload)) {
      return z.array(diagramMetaSchema).parse(payload);
    }
    const wrapped = z.object({ diagrams: z.array(diagramMetaSchema) }).parse(payload);
    return wrapped.diagrams;
  }

  async getDiagram(rawId: string): Promise<DiagramRecord | null> {
    const id = safeIdSchema.parse(rawId);
    const response = await this.fetchFn(`${this.baseUrl}/api/diagrams/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers: this.buildHeaders(false)
    });

    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      const message = await this.readErrorMessage(response);
      throw new RemoteBackendError(response.status, message);
    }

    const payload = await response.json();
    return diagramRecordSchema.parse(payload);
  }

  async createDiagram(input: CreateDiagramInput): Promise<DiagramRecord> {
    const id = input.id !== undefined ? safeIdSchema.parse(input.id) : undefined;
    const document = buildInitialDocument(input, id ?? crypto.randomUUID());

    const payload = await this.requestJson('/api/diagrams', {
      method: 'POST',
      headers: this.buildHeaders(true),
      body: JSON.stringify(document)
    });

    return diagramRecordSchema.parse(payload);
  }

  async saveDiagram(rawId: string, document: DiagramDocument): Promise<DiagramRecord> {
    const id = safeIdSchema.parse(rawId);
    const validatedDoc = diagramDocumentSchema.parse({
      ...document,
      id
    });

    const payload = await this.requestJson(`/api/diagrams/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: this.buildHeaders(true),
      body: JSON.stringify(validatedDoc)
    });

    return diagramRecordSchema.parse(payload);
  }

  async deleteDiagram(rawId: string): Promise<boolean> {
    const id = safeIdSchema.parse(rawId);
    const response = await this.fetchFn(`${this.baseUrl}/api/diagrams/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: this.buildHeaders(false)
    });

    if (response.status === 404) {
      return false;
    }
    if (!response.ok) {
      const message = await this.readErrorMessage(response);
      throw new RemoteBackendError(response.status, message);
    }
    return true;
  }

  async listInstalledPacks(): Promise<InstalledPackSummary[]> {
    let listPayload: unknown;
    try {
      const response = await this.fetchFn(`${this.baseUrl}/api/packs`, {
        method: 'GET',
        headers: this.buildHeaders(false)
      });
      if (!response.ok) {
        return [];
      }
      listPayload = await response.json();
    } catch {
      return [];
    }

    const packListEntrySchema = z.object({
      id: safeIdSchema,
      installed: z.boolean().optional()
    });

    let entries: Array<z.infer<typeof packListEntrySchema>>;
    if (Array.isArray(listPayload)) {
      const parsed = z.array(packListEntrySchema).safeParse(listPayload);
      if (!parsed.success) {
        return [];
      }
      entries = parsed.data;
    } else {
      const parsed = z.object({ packs: z.array(packListEntrySchema) }).safeParse(listPayload);
      if (!parsed.success) {
        return [];
      }
      entries = parsed.data.packs;
    }

    const installedEntries = entries.filter((entry) => entry.installed !== false);
    const packs: InstalledPackSummary[] = [];

    for (const entry of installedEntries) {
      try {
        const detailResponse = await this.fetchFn(
          `${this.baseUrl}/api/packs/${encodeURIComponent(entry.id)}`,
          {
            method: 'GET',
            headers: this.buildHeaders(false)
          }
        );
        if (!detailResponse.ok) {
          continue;
        }
        const detailPayload: unknown = await detailResponse.json();
        const parsedPack = installedPackManifestSchema.safeParse(detailPayload);
        if (!parsedPack.success) {
          continue;
        }
        packs.push(toInstalledPackSummary(parsedPack.data));
      } catch {
        // Best-effort: skip packs that fail to load individually.
      }
    }

    return packs;
  }
}
