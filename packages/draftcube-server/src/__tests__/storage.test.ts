import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEmptyDiagram } from '@draftcube/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileSystemStorage, InvalidIdError, RevisionConflictError } from '../storage/fsStorage.js';

describe('FileSystemStorage', () => {
  let tempDir: string;
  let storage: FileSystemStorage;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftcube-storage-test-'));
    storage = new FileSystemStorage(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('reports ready for a writable directory and not ready when path is a file', async () => {
    expect(await storage.isReady()).toBe(true);

    const fileAsDir = path.join(tempDir, 'not-a-dir');
    await fs.writeFile(fileAsDir, 'occupied', 'utf-8');
    const brokenStorage = new FileSystemStorage(fileAsDir);
    expect(await brokenStorage.isReady()).toBe(false);
  });

  it('performs atomic write, read, list, revision increment, and delete', async () => {
    const doc1 = createEmptyDiagram('Architecture V1', 'arch-1');
    const saved1 = await storage.saveDiagram('arch-1', doc1);
    expect(saved1.id).toBe('arch-1');
    expect(saved1.revision).toBe(1);
    expect(saved1.document.title).toBe('Architecture V1');

    const doc2 = createEmptyDiagram('Architecture V2', 'arch-1');
    const saved2 = await storage.saveDiagram('arch-1', doc2);
    expect(saved2.revision).toBe(2);
    expect(saved2.document.title).toBe('Architecture V2');

    const fetched = await storage.getDiagram('arch-1');
    expect(fetched).not.toBeNull();
    expect(fetched?.revision).toBe(2);
    expect(fetched?.document.title).toBe('Architecture V2');

    const list = await storage.listDiagrams();
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe('arch-1');
    expect(list[0]?.revision).toBe(2);
    expect(list[0]?.sizeBytes).toBeGreaterThan(0);

    // Ensure no leftover temporary atomic-write files remain on disk.
    const diagramFiles = await fs.readdir(path.join(tempDir, 'diagrams'));
    expect(diagramFiles).toEqual(['arch-1.json']);

    expect(await storage.deleteDiagram('arch-1')).toBe(true);
    expect(await storage.deleteDiagram('arch-1')).toBe(false);
    expect(await storage.getDiagram('arch-1')).toBeNull();
    expect(await storage.listDiagrams()).toEqual([]);
  });

  it('enforces optimistic revision checks when expectedRevision is provided', async () => {
    const doc = createEmptyDiagram('Optimistic Locking', 'lock-1');
    const first = await storage.saveDiagram('lock-1', doc, 0);
    expect(first.revision).toBe(1);

    await expect(
      storage.saveDiagram('lock-1', createEmptyDiagram('Stale Update', 'lock-1'), 0)
    ).rejects.toBeInstanceOf(RevisionConflictError);

    const second = await storage.saveDiagram(
      'lock-1',
      createEmptyDiagram('Valid Update', 'lock-1'),
      1
    );
    expect(second.revision).toBe(2);
    expect(second.document.title).toBe('Valid Update');
  });

  it('rejects path traversal and unsafe identifiers across diagram and asset operations', async () => {
    const badIds = ['../etc/passwd', 'a/b', '..', '.', 'foo\\bar', 'bad\0id', '-leading-dash', ''];
    const doc = createEmptyDiagram('Evil');

    for (const badId of badIds) {
      await expect(storage.getDiagram(badId)).rejects.toBeInstanceOf(InvalidIdError);
      await expect(storage.saveDiagram(badId, doc)).rejects.toBeInstanceOf(InvalidIdError);
      await expect(storage.deleteDiagram(badId)).rejects.toBeInstanceOf(InvalidIdError);
      await expect(storage.getAsset(badId)).rejects.toBeInstanceOf(InvalidIdError);
      await expect(
        storage.saveAsset(badId, { name: 'Bad', url: '/ok.png' })
      ).rejects.toBeInstanceOf(InvalidIdError);
      await expect(storage.deleteAsset(badId)).rejects.toBeInstanceOf(InvalidIdError);
    }
  });

  it('stores, lists, and deletes custom icon assets and rejects unsafe URLs', async () => {
    const saved = await storage.saveAsset('custom-db', {
      name: 'Database',
      url: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E',
      isIsometric: true,
      collection: 'infra'
    });
    expect(saved.id).toBe('custom-db');
    expect(saved.collection).toBe('infra');

    const fetched = await storage.getAsset('custom-db');
    expect(fetched?.name).toBe('Database');

    const listed = await storage.listAssets();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe('custom-db');

    await expect(
      storage.saveAsset('xss-icon', {
        name: 'XSS',
        url: 'javascript:alert(1)'
      })
    ).rejects.toThrow();

    const standaloneSvgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    )}`;
    const savedStandalone = await storage.saveAsset('standalone-icon', {
      name: 'Standalone Icon',
      url: standaloneSvgUrl
    });
    expect(savedStandalone.id).toBe('standalone-icon');

    await expect(
      storage.saveAsset('xss-svg', {
        name: 'XSS SVG',
        url: 'data:image/svg+xml;utf8,<svg><script>alert(1)</script></svg>'
      })
    ).rejects.toThrow();

    await expect(
      storage.saveAsset('xss-onload', {
        name: 'XSS Onload',
        url: 'data:image/svg+xml;utf8,<svg onload="alert(1)"></svg>'
      })
    ).rejects.toThrow();

    await expect(
      storage.saveAsset('xss-foreign-object', {
        name: 'XSS ForeignObject',
        url: 'data:image/svg+xml;utf8,<svg><foreignObject></foreignObject></svg>'
      })
    ).rejects.toThrow();

    expect(await storage.deleteAsset('standalone-icon')).toBe(true);
    expect(await storage.deleteAsset('custom-db')).toBe(true);
    expect(await storage.deleteAsset('custom-db')).toBe(false);
  });
});
