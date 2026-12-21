import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  type CustomIcon,
  type DiagramDocument,
  type DiagramMeta,
  type DiagramRecord,
  diagramDocumentSchema,
  safeIdSchema
} from '@draftcube/core';
import { z } from 'zod';

const SAFE_IMAGE_DATA_URL_PREFIX = /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)(;[^,]*)?,/i;
const SAFE_HTTP_URL_PREFIX = /^https?:\/\//i;

/** Matches active scripting or forbidden HTML constructs inside SVG payloads. */
export const UNSAFE_SVG_PATTERN =
  /<script[\s>]|<foreignObject[\s>]|<iframe[\s>]|javascript:|\son[a-z]+\s*=/i;

const hasUnsafeSvgPayload = (url: string): boolean => {
  const lower = url.toLowerCase();
  if (!lower.startsWith('data:image/svg+xml')) {
    return false;
  }
  const commaIndex = url.indexOf(',');
  if (commaIndex === -1) {
    return true;
  }
  const header = lower.slice(0, commaIndex);
  const rawPayload = url.slice(commaIndex + 1);
  let decoded = '';
  try {
    decoded = header.includes(';base64')
      ? Buffer.from(rawPayload, 'base64').toString('utf8')
      : decodeURIComponent(rawPayload);
  } catch {
    return true;
  }
  return UNSAFE_SVG_PATTERN.test(decoded);
};

const isSafeAssetUrl = (url: string): boolean => {
  if (SAFE_HTTP_URL_PREFIX.test(url) || url.startsWith('/')) {
    return true;
  }
  if (SAFE_IMAGE_DATA_URL_PREFIX.test(url)) {
    return !hasUnsafeSvgPayload(url);
  }
  return false;
};

/** Zod schema validating custom icon asset payloads accepted by the storage layer and REST API. */
export const iconAssetPayloadSchema = z.object({
  id: safeIdSchema.optional(),
  name: z.string().trim().min(1).max(128),
  url: z
    .string()
    .trim()
    .min(1)
    .max(1024 * 1024)
    .refine(isSafeAssetUrl, {
      message: 'Icon URL must use http(s), a relative path, or a safe data:image/* URI.'
    }),
  isIsometric: z.boolean().default(true),
  collection: z.string().trim().min(1).max(64).default('custom')
});

/** Input payload when creating or updating a custom icon asset. */
export type IconAssetPayload = z.input<typeof iconAssetPayloadSchema>;

/** Persisted custom icon asset record. */
export interface IconAssetRecord extends CustomIcon {
  updatedAt: string;
}

/** Error thrown when a supplied diagram or asset ID violates the safe ID allowlist or containment rules. */
export class InvalidIdError extends Error {
  readonly id: string;

  constructor(id: string) {
    super(`Invalid identifier "${id}".`);
    this.name = 'InvalidIdError';
    this.id = id;
  }
}

/** Error thrown when an optimistic concurrency check (`expectedRevision`) fails. */
export class RevisionConflictError extends Error {
  readonly id: string;
  readonly expectedRevision: number;
  readonly actualRevision: number;

  constructor(id: string, expectedRevision: number, actualRevision: number) {
    super(
      `Revision conflict for diagram "${id}": expected ${expectedRevision}, found ${actualRevision}.`
    );
    this.name = 'RevisionConflictError';
    this.id = id;
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

/** Pluggable persistence backend for Draftcube diagrams and custom icon assets. */
export interface StorageDriver {
  /** Verifies that the underlying storage backend is accessible and writable. */
  isReady(): Promise<boolean>;
  /** Lists metadata for all stored diagrams sorted by `updatedAt` descending. */
  listDiagrams(): Promise<DiagramMeta[]>;
  /** Retrieves a stored diagram by ID, or `null` if it does not exist. */
  getDiagram(id: string): Promise<DiagramRecord | null>;
  /**
   * Saves a diagram atomically and increments its revision counter.
   * Rejects with `RevisionConflictError` if `expectedRevision` does not match the current revision.
   */
  saveDiagram(
    id: string,
    document: DiagramDocument,
    expectedRevision?: number
  ): Promise<DiagramRecord>;
  /** Deletes a stored diagram by ID. Returns `true` if deleted, `false` if missing. */
  deleteDiagram(id: string): Promise<boolean>;
  /** Lists all stored custom icon assets sorted by name ascending. */
  listAssets(): Promise<IconAssetRecord[]>;
  /** Persists a custom icon asset atomically under `id`. */
  saveAsset(id: string, payload: IconAssetPayload): Promise<IconAssetRecord>;
  /** Retrieves a stored custom icon asset by ID, or `null` if missing. */
  getAsset(id: string): Promise<IconAssetRecord | null>;
  /** Deletes a stored custom icon asset by ID. Returns `true` if deleted, `false` if missing. */
  deleteAsset(id: string): Promise<boolean>;
}

const diagramEnvelopeSchema = z.object({
  id: safeIdSchema,
  revision: z.number().int().positive(),
  updatedAt: z.string().min(1),
  document: diagramDocumentSchema
});

const iconAssetRecordSchema = z.object({
  id: safeIdSchema,
  name: z.string().min(1),
  url: z.string().min(1),
  isIsometric: z.boolean(),
  collection: z.string().min(1),
  updatedAt: z.string().min(1)
});

const isErrnoException = (error: unknown): error is NodeJS.ErrnoException =>
  typeof error === 'object' && error !== null && 'code' in error;

/**
 * Local filesystem `StorageDriver` storing JSON envelopes in `<dataDir>/diagrams` and
 * custom icons in `<dataDir>/icons` using atomic temp-file + rename writes and strict
 * canonical path containment checks.
 */
export class FileSystemStorage implements StorageDriver {
  private readonly rootDir: string;
  private readonly diagramsDir: string;
  private readonly iconsDir: string;
  private readonly locks = new Map<string, Promise<void>>();

  /**
   * Creates a new `FileSystemStorage` rooted at `dataDir`.
   *
   * @param dataDir - Base directory path where `diagrams/` and `icons/` subdirectories live.
   */
  constructor(dataDir: string) {
    this.rootDir = path.resolve(dataDir);
    this.diagramsDir = path.join(this.rootDir, 'diagrams');
    this.iconsDir = path.join(this.rootDir, 'icons');
  }

  /** Returns the canonical root data directory path. */
  getRootDir(): string {
    return this.rootDir;
  }

  async isReady(): Promise<boolean> {
    try {
      await fs.mkdir(this.diagramsDir, { recursive: true });
      await fs.mkdir(this.iconsDir, { recursive: true });
      await fs.access(this.diagramsDir, fsConstants.R_OK | fsConstants.W_OK);
      await fs.access(this.iconsDir, fsConstants.R_OK | fsConstants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  async listDiagrams(): Promise<DiagramMeta[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.diagramsDir);
    } catch (error) {
      if (isErrnoException(error) && error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    const diagrams: DiagramMeta[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) {
        continue;
      }
      const id = entry.slice(0, -'.json'.length);
      if (!safeIdSchema.safeParse(id).success) {
        continue;
      }
      const filePath = this.resolveSafePath(this.diagramsDir, id, '.json');
      try {
        const [stat, raw] = await Promise.all([fs.stat(filePath), fs.readFile(filePath, 'utf-8')]);
        const record = diagramEnvelopeSchema.parse(JSON.parse(raw));
        diagrams.push({
          id: record.id,
          title: record.document.title,
          revision: record.revision,
          updatedAt: record.updatedAt,
          sizeBytes: stat.size
        });
      } catch (error) {
        if (isErrnoException(error) && error.code === 'ENOENT') {
          continue;
        }
        throw error;
      }
    }

    diagrams.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return diagrams;
  }

  async getDiagram(id: string): Promise<DiagramRecord | null> {
    const filePath = this.resolveSafePath(this.diagramsDir, id, '.json');
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      return diagramEnvelopeSchema.parse(JSON.parse(raw));
    } catch (error) {
      if (isErrnoException(error) && error.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async saveDiagram(
    id: string,
    document: DiagramDocument,
    expectedRevision?: number
  ): Promise<DiagramRecord> {
    const filePath = this.resolveSafePath(this.diagramsDir, id, '.json');
    const validatedDocument = diagramDocumentSchema.parse({ ...document, id });

    return this.withLock(`diagram:${id}`, async () => {
      const existing = await this.getDiagram(id);
      const currentRevision = existing?.revision ?? 0;

      if (expectedRevision !== undefined && currentRevision !== expectedRevision) {
        throw new RevisionConflictError(id, expectedRevision, currentRevision);
      }

      const record: DiagramRecord = {
        id,
        revision: currentRevision + 1,
        updatedAt: new Date().toISOString(),
        document: validatedDocument
      };

      await this.writeJsonAtomic(filePath, record);
      return record;
    });
  }

  async deleteDiagram(id: string): Promise<boolean> {
    const filePath = this.resolveSafePath(this.diagramsDir, id, '.json');
    return this.withLock(`diagram:${id}`, async () => {
      try {
        await fs.unlink(filePath);
        return true;
      } catch (error) {
        if (isErrnoException(error) && error.code === 'ENOENT') {
          return false;
        }
        throw error;
      }
    });
  }

  async listAssets(): Promise<IconAssetRecord[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.iconsDir);
    } catch (error) {
      if (isErrnoException(error) && error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    const assets: IconAssetRecord[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) {
        continue;
      }
      const id = entry.slice(0, -'.json'.length);
      if (!safeIdSchema.safeParse(id).success) {
        continue;
      }
      const filePath = this.resolveSafePath(this.iconsDir, id, '.json');
      try {
        const raw = await fs.readFile(filePath, 'utf-8');
        assets.push(iconAssetRecordSchema.parse(JSON.parse(raw)));
      } catch (error) {
        if (isErrnoException(error) && error.code === 'ENOENT') {
          continue;
        }
        throw error;
      }
    }

    assets.sort((a, b) => a.name.localeCompare(b.name));
    return assets;
  }

  async saveAsset(id: string, payload: IconAssetPayload): Promise<IconAssetRecord> {
    const filePath = this.resolveSafePath(this.iconsDir, id, '.json');
    const parsedPayload = iconAssetPayloadSchema.parse(payload);

    return this.withLock(`asset:${id}`, async () => {
      const record: IconAssetRecord = {
        id,
        name: parsedPayload.name,
        url: parsedPayload.url,
        isIsometric: parsedPayload.isIsometric,
        collection: parsedPayload.collection,
        updatedAt: new Date().toISOString()
      };
      await this.writeJsonAtomic(filePath, record);
      return record;
    });
  }

  async getAsset(id: string): Promise<IconAssetRecord | null> {
    const filePath = this.resolveSafePath(this.iconsDir, id, '.json');
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      return iconAssetRecordSchema.parse(JSON.parse(raw));
    } catch (error) {
      if (isErrnoException(error) && error.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async deleteAsset(id: string): Promise<boolean> {
    const filePath = this.resolveSafePath(this.iconsDir, id, '.json');
    return this.withLock(`asset:${id}`, async () => {
      try {
        await fs.unlink(filePath);
        return true;
      } catch (error) {
        if (isErrnoException(error) && error.code === 'ENOENT') {
          return false;
        }
        throw error;
      }
    });
  }

  private resolveSafePath(baseDir: string, id: string, extension: string): string {
    if (!safeIdSchema.safeParse(id).success) {
      throw new InvalidIdError(id);
    }
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(resolvedBase, `${id}${extension}`);
    if (!resolvedTarget.startsWith(`${resolvedBase}${path.sep}`)) {
      throw new InvalidIdError(id);
    }
    return resolvedTarget;
  }

  private async writeJsonAtomic(targetPath: string, data: unknown): Promise<void> {
    const dir = path.dirname(targetPath);
    await fs.mkdir(dir, { recursive: true });
    const tempPath = path.join(dir, `${path.basename(targetPath)}.tmp.${randomUUID()}`);
    const serialized = JSON.stringify(data, null, 2);

    try {
      await fs.writeFile(tempPath, serialized, 'utf-8');
      await fs.rename(tempPath, targetPath);
    } catch (error) {
      await fs.unlink(tempPath).catch(() => undefined);
      throw error;
    }
  }

  // Serializes read-modify-write operations per entity key inside this process.
  private async withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.locks.set(key, chained);

    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.locks.get(key) === chained) {
        this.locks.delete(key);
      }
    }
  }
}
