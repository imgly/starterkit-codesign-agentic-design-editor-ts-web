// The designs and their chats in IndexedDB: one record and one card per design, under the page path and CE.SDK version.

import { cardKey, cardRange, designKey, type DesignTile } from './designs.js';

export interface SavedDesign {
  scene: string;
  messages: readonly unknown[];
  savedAt: number;
}

const DB = 'agentic-design-editor';
const STORE = 'designs';

export function recordKey(pathname: string, cesdkVersion: string): string {
  return `${pathname.replace(/index\.html$/, '')}@${cesdkVersion}`;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('IndexedDB did not open'));
  });
}

/** One transaction; its result counts once the transaction is durable, not when a request succeeds. */
async function run<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => () => T
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const result = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result());
      tx.onabort = () =>
        reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      tx.onerror = () =>
        reject(tx.error ?? new Error('IndexedDB request failed'));
    });
  } finally {
    db.close();
  }
}

const one =
  <T>(req: IDBRequest) =>
  () =>
    req.result as T;

export const loadDesign = (key: string) =>
  run<SavedDesign | undefined>('readonly', (s) => one(s.get(key))).catch(
    () => undefined
  );
export const saveDesign = (key: string, design: SavedDesign) =>
  run<unknown>('readwrite', (s) => one(s.put(design, key)));
export const forgetDesign = (key: string) =>
  run<unknown>('readwrite', (s) => one(s.delete(key)));

export const saveTile = (base: string, tile: DesignTile) =>
  run<unknown>('readwrite', (s) => one(s.put(tile, cardKey(base, tile.id))));

/** The page's designs as the overview lists them; none when IndexedDB is gone. */
export const loadTiles = (base: string) => {
  const { lower, upper } = cardRange(base);
  return run<DesignTile[]>('readonly', (s) =>
    one(s.getAll(IDBKeyRange.bound(lower, upper)))
  ).catch(() => []);
};

/** A design's record and its card, together. */
export const deleteDesign = (base: string, id: string) =>
  run<unknown>('readwrite', (s) => {
    s.delete(designKey(base, id));
    return one(s.delete(cardKey(base, id)));
  });
