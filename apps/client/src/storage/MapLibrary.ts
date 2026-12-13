import {
  CUSTOM_MAP_ID_PATTERN,
  CUSTOM_MAP_LIMITS,
  parseCustomMapMeta,
  type CustomMapMeta,
} from '@lifesim/shared';

const DB_NAME = 'lifesim';
const DB_VERSION = 1;
const META_STORE = 'map-meta';
const DATA_STORE = 'map-data';

export type StorageErrorReason = 'unavailable' | 'quota' | 'limit' | 'not-found' | 'failed';

export class StorageError extends Error {
  override readonly name = 'StorageError';
  constructor(
    readonly reason: StorageErrorReason,
    message: string,
  ) {
    super(message);
  }
}

export interface StoredMap {
  readonly meta: CustomMapMeta;
  /** Raw Tiled JSON — untrusted: validate (MapDocument.fromTiled / parseWorldMap) before use. */
  readonly map: unknown;
}

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB request failed'));
    };
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => {
      resolve();
    };
    tx.onerror = () => {
      reject(tx.error ?? new Error('IndexedDB transaction failed'));
    };
    tx.onabort = () => {
      reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    };
  });
}

function toStorageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return new StorageError('quota', 'The browser is out of storage space for maps.');
  }
  return new StorageError('failed', 'Could not access saved maps.');
}

const assertId = (id: string): void => {
  if (!CUSTOM_MAP_ID_PATTERN.test(id) || id.length > 64) {
    throw new StorageError('not-found', 'Invalid map id');
  }
};

/**
 * Maps made in the editor, stored in this browser (IndexedDB, origin-scoped). Metadata and map
 * data live in separate stores so listing never loads whole maps. Everything read back is
 * treated as untrusted and validated.
 */
export class MapLibrary {
  private db: Promise<IDBDatabase> | undefined;

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new StorageError('unavailable', 'This browser cannot store maps.'));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(DATA_STORE)) db.createObjectStore(DATA_STORE);
      };
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(new StorageError('unavailable', 'Saved maps are unavailable in this browser.'));
      };
    }).catch((error: unknown) => {
      this.db = undefined; // allow a retry later
      throw toStorageError(error);
    });
    return this.db;
  }

  /** Saved maps, most recently edited first. Malformed entries are skipped. */
  async list(): Promise<CustomMapMeta[]> {
    try {
      const db = await this.open();
      const tx = db.transaction(META_STORE, 'readonly');
      const raw = await promisify(tx.objectStore(META_STORE).getAll());
      return raw
        .map(parseCustomMapMeta)
        .filter((m): m is CustomMapMeta => m !== null)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    } catch (error: unknown) {
      throw toStorageError(error);
    }
  }

  async load(id: string): Promise<StoredMap> {
    assertId(id);
    try {
      const db = await this.open();
      const tx = db.transaction([META_STORE, DATA_STORE], 'readonly');
      const [rawMeta, map] = await Promise.all([
        promisify<unknown>(tx.objectStore(META_STORE).get(id)),
        promisify<unknown>(tx.objectStore(DATA_STORE).get(id)),
      ]);
      const meta = parseCustomMapMeta(rawMeta);
      if (!meta || meta.id !== id || map === undefined) {
        throw new StorageError('not-found', 'That map no longer exists.');
      }
      return { meta, map };
    } catch (error: unknown) {
      throw toStorageError(error);
    }
  }

  /** Creates or overwrites a map. New maps are refused once the library is full. */
  async save(meta: CustomMapMeta, map: Record<string, unknown>): Promise<void> {
    const valid = parseCustomMapMeta(meta);
    if (!valid) throw new StorageError('failed', 'Invalid map details.');
    try {
      const db = await this.open();
      const tx = db.transaction([META_STORE, DATA_STORE], 'readwrite');
      const finished = done(tx);
      const metaStore = tx.objectStore(META_STORE);
      const exists = (await promisify(metaStore.getKey(valid.id))) !== undefined;
      if (!exists && (await promisify(metaStore.count())) >= CUSTOM_MAP_LIMITS.MAX_MAPS) {
        tx.abort();
        await finished.catch(() => undefined);
        throw new StorageError(
          'limit',
          `You can keep up to ${CUSTOM_MAP_LIMITS.MAX_MAPS} maps. Delete one to save another.`,
        );
      }
      metaStore.put(valid);
      tx.objectStore(DATA_STORE).put(map, valid.id);
      await finished;
    } catch (error: unknown) {
      throw toStorageError(error);
    }
    // Ask the browser not to evict the user's work under storage pressure (best effort; the
    // StorageManager API is missing on insecure origins).
    try {
      void navigator.storage.persist().catch(() => undefined);
    } catch {
      // not supported
    }
  }

  async remove(id: string): Promise<void> {
    assertId(id);
    try {
      const db = await this.open();
      const tx = db.transaction([META_STORE, DATA_STORE], 'readwrite');
      const finished = done(tx);
      tx.objectStore(META_STORE).delete(id);
      tx.objectStore(DATA_STORE).delete(id);
      await finished;
    } catch (error: unknown) {
      throw toStorageError(error);
    }
  }
}

/** A fresh, unguessable map id (never derived from user input). */
export function newMapId(): string {
  return crypto.randomUUID();
}
