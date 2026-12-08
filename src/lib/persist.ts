import { RasterLayer } from '../types';
import { GeoTIFFData } from './geotiff-utils';

/**
 * IndexedDB cache so the workflow survives page reloads (refresh, dev
 * updates): the loaded polygons, the selection and the fetched Sentinel-2
 * series are saved as they change and restored on startup. Typed arrays
 * (band data) clone natively into IndexedDB; canvases do not, so scenes are
 * stripped of their `image` canvas on save (the map uses the derived
 * `dataUrl` string, the analysis uses `bandData`) and get a 1×1 placeholder
 * back on restore.
 */

const DB_NAME = 'ppca-cache';
const STORE = 'kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * One connection for the whole session. Transactions on one connection that
 * share a store run in the order they were created, so the writes land in the
 * order they were asked: a save that set off just before Reset cannot land
 * after Reset's clear (with a connection per call they could race).
 */
let shared: Promise<IDBDatabase> | null = null;
function getDb(): Promise<IDBDatabase> {
  if (!shared) {
    shared = openDb().then(
      db => {
        const drop = () => {
          db.close();
          shared = null;
        };
        db.onversionchange = drop;
        db.onclose = () => (shared = null);
        return db;
      },
      e => {
        shared = null;
        throw e;
      }
    );
  }
  return shared;
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await getDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}

export async function cacheSet(key: string, value: any): Promise<void> {
  try {
    await withStore('readwrite', s => s.put(value, key));
  } catch (e) {
    // Quota or clone failure — the app still works, it just won't survive a
    // reload. Don't break the workflow over it.
    console.warn(`Cache write failed for "${key}":`, e);
  }
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const v = await withStore<T>('readonly', s => s.get(key) as IDBRequest<T>);
    return v ?? null;
  } catch (e) {
    console.warn(`Cache read failed for "${key}":`, e);
    return null;
  }
}

/** The keys of a value stored in parts: `${key}.00000`, `${key}.00001`… (padded so they sort in order). */
const partKey = (key: string, i: number) => `${key}.${String(i).padStart(5, '0')}`;
const partsOf = (key: string) => IDBKeyRange.bound(`${key}.`, `${key}.\uffff`);

/**
 * Chrome refuses a single IndexedDB value over 127 MiB, and a big series or
 * pixel table passes that: such things are stored as a head under `key` and
 * parts under their own keys, all in one transaction, which also removes the
 * parts of whatever was stored there before. Each part must stay under the
 * limit on its own (a typed-array view counts its whole buffer: slice it).
 */
export async function cacheSetParts(key: string, head: Record<string, any>, parts: any[]): Promise<void> {
  try {
    const db = await getDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.delete(partsOf(key));
      parts.forEach((part, i) => store.put(part, partKey(key, i)));
      store.put({ ...head, parts: parts.length }, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
    });
  } catch (e) {
    console.warn(`Cache write failed for "${key}":`, e);
  }
}

/** A head and its parts, as cacheSetParts stored them; parts is [] for a value stored whole. */
export async function cacheGetParts<T extends Record<string, any>>(key: string): Promise<{ head: T; parts: any[] } | null> {
  const head = await cacheGet<T & { parts?: number }>(key);
  if (!head) return null;
  if (typeof head.parts !== 'number' || head.parts === 0) return { head, parts: [] };
  try {
    const parts = await withStore<any[]>('readonly', s => s.getAll(partsOf(key)));
    return parts.length === head.parts ? { head, parts } : null;
  } catch (e) {
    console.warn(`Cache read failed for "${key}":`, e);
    return null;
  }
}

export async function cacheDelete(key: string): Promise<void> {
  try {
    await withStore('readwrite', s => {
      s.delete(partsOf(key));
      return s.delete(key);
    });
  } catch {
    /* ignore */
  }
}

export async function cacheClear(): Promise<void> {
  try {
    await withStore('readwrite', s => s.clear());
  } catch {
    /* ignore */
  }
}

// ----- Scene (de)serialization ------------------------------------------------

const stripGrid = (g: GeoTIFFData): any => ({ ...g, image: null });

const placeholderCanvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 1;
  return c;
};

/** Shallow copies without the canvases — cheap, band arrays are shared. */
export function serializeScenes(scenes: RasterLayer[]): any[] {
  return scenes.map(s => ({
    ...s,
    data: stripGrid(s.data),
    analysisGrids: s.analysisGrids?.map(stripGrid),
  }));
}

export function reviveScenes(raw: any[]): RasterLayer[] {
  return raw.map(s => ({
    ...s,
    data: { ...s.data, image: placeholderCanvas() },
    analysisGrids: s.analysisGrids?.map((g: any) => ({ ...g, image: placeholderCanvas() })),
  }));
}
