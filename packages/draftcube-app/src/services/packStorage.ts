import type { RegisteredIconPack } from '@/services/iconPacks';

/** Legacy `localStorage` key migrated automatically into IndexedDB when available. */
export const INSTALLED_PACKS_STORAGE_KEY = 'draftcube-v2-installed-packs';
const LEGACY_INSTALLED_PACKS_STORAGE_KEY = 'fossflow-v2-installed-packs';

const IDB_DATABASE_NAME = 'draftcube-icon-packs';
const IDB_DATABASE_VERSION = 1;
const IDB_STORE_NAME = 'packs';

const isValidStoredPack = (value: unknown): value is RegisteredIconPack => {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    value.id.trim().length > 0 &&
    Array.isArray((value as { icons?: unknown }).icons)
  );
};

const parseLegacyPacksJson = (raw: string): Record<string, RegisteredIconPack> => {
  const parsed: unknown = JSON.parse(raw);
  const mapped: Record<string, RegisteredIconPack> = {};

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (isValidStoredPack(item)) {
        mapped[item.id] = item;
      }
    }
    return mapped;
  }

  if (typeof parsed === 'object' && parsed !== null) {
    for (const [key, value] of Object.entries(parsed)) {
      if (isValidStoredPack(value)) {
        mapped[value.id || key] = value;
      }
    }
  }

  return mapped;
};

const readLegacyLocalStoragePacks = (): Record<string, RegisteredIconPack> => {
  if (typeof localStorage === 'undefined') {
    return {};
  }
  try {
    const raw =
      localStorage.getItem(INSTALLED_PACKS_STORAGE_KEY) ??
      localStorage.getItem(LEGACY_INSTALLED_PACKS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    return parseLegacyPacksJson(raw);
  } catch {
    return {};
  }
};

const writeLegacyLocalStoragePacks = (packs: Record<string, RegisteredIconPack>): void => {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    if (Object.keys(packs).length === 0) {
      localStorage.removeItem(INSTALLED_PACKS_STORAGE_KEY);
    } else {
      localStorage.setItem(INSTALLED_PACKS_STORAGE_KEY, JSON.stringify(packs));
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Storage quota exceeded';
    throw new Error(`Failed to persist installed icon packs locally: ${reason}`);
  }
};

const openPacksDatabase = async (): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.open !== 'function') {
    return null;
  }

  return new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(IDB_DATABASE_NAME, IDB_DATABASE_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME, { keyPath: 'id' });
        }
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onerror = () => {
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
};

const runIdbTransaction = async <T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> => {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, mode);
    const store = tx.objectStore(IDB_STORE_NAME);
    const request = operation(store);

    let resultValue: T;
    request.onsuccess = () => {
      resultValue = request.result;
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB request failed.'));
    };

    tx.oncomplete = () => {
      resolve(resultValue);
    };
    tx.onerror = () => {
      reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    };
    tx.onabort = () => {
      reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
    };
  });
};

/**
 * Migrates any legacy `localStorage` icon packs into IndexedDB once and removes the
 * oversized `localStorage` entry so diagram auto-saves keep full quota headroom.
 */
const migrateLegacyPacksToIdb = async (db: IDBDatabase): Promise<void> => {
  const legacyPacks = readLegacyLocalStoragePacks();
  const entries = Object.values(legacyPacks);
  if (entries.length === 0) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
    const store = tx.objectStore(IDB_STORE_NAME);
    for (const pack of entries) {
      store.put(pack);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to migrate packs to IndexedDB.'));
    tx.onabort = () => reject(tx.error ?? new Error('Migration transaction aborted.'));
  });

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(INSTALLED_PACKS_STORAGE_KEY);
    } catch {
      // Ignore cleanup errors if storage is read-only.
    }
  }
};

/**
 * Reads all locally persisted optional icon packs from IndexedDB, falling back to
 * `localStorage` in environments without IndexedDB support.
 *
 * @returns Map of pack ID to `RegisteredIconPack`.
 */
export const readStoredPacks = async (): Promise<Record<string, RegisteredIconPack>> => {
  const db = await openPacksDatabase();
  if (!db) {
    return readLegacyLocalStoragePacks();
  }

  try {
    await migrateLegacyPacksToIdb(db);
    const records = await runIdbTransaction<unknown[]>(db, 'readonly', (store) => store.getAll());
    const mapped: Record<string, RegisteredIconPack> = {};
    for (const record of records) {
      if (isValidStoredPack(record)) {
        mapped[record.id] = record;
      }
    }
    return mapped;
  } catch {
    return readLegacyLocalStoragePacks();
  } finally {
    db.close();
  }
};

/**
 * Persists a single optional icon pack in IndexedDB (or `localStorage` fallback when
 * IndexedDB is unavailable).
 *
 * @param pack - Pack payload to persist.
 * @throws {Error} When local persistence fails.
 */
export const putStoredPack = async (pack: RegisteredIconPack): Promise<void> => {
  const db = await openPacksDatabase();
  if (!db) {
    const existing = readLegacyLocalStoragePacks();
    existing[pack.id] = pack;
    writeLegacyLocalStoragePacks(existing);
    return;
  }

  try {
    await migrateLegacyPacksToIdb(db);
    await runIdbTransaction(db, 'readwrite', (store) => store.put(pack));
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'IndexedDB write failed';
    throw new Error(`Failed to persist installed icon pack locally: ${reason}`);
  } finally {
    db.close();
  }
};

/**
 * Deletes a locally persisted optional icon pack by ID.
 *
 * @param packId - Identifier of the pack to remove.
 */
export const deleteStoredPack = async (packId: string): Promise<void> => {
  const db = await openPacksDatabase();
  if (!db) {
    const existing = readLegacyLocalStoragePacks();
    if (Object.hasOwn(existing, packId)) {
      delete existing[packId];
      writeLegacyLocalStoragePacks(existing);
    }
    return;
  }

  try {
    await runIdbTransaction(db, 'readwrite', (store) => store.delete(packId));
  } finally {
    db.close();
  }
};
