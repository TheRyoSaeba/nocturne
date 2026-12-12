export type StoreName = 'tracks' | 'colours';

let opening: Promise<IDBDatabase | null> | null = null;

function database(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open('nocturne-analysis', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('tracks', { keyPath: 'id' });
        request.result.createObjectStore('colours', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

export async function readAll<T>(store: StoreName): Promise<T[]> {
  const db = await database();
  if (!db) return [];
  return new Promise((resolve) => {
    const request = db.transaction(store, 'readonly').objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => resolve([]);
  });
}

const pending: Record<StoreName, Map<string, object>> = { tracks: new Map(), colours: new Map() };
let timer: ReturnType<typeof setTimeout> | null = null;

async function flush(): Promise<void> {
  timer = null;
  const db = await database();
  if (!db) return;
  for (const name of Object.keys(pending) as StoreName[]) {
    if (!pending[name].size) continue;
    try {
      const store = db.transaction(name, 'readwrite').objectStore(name);
      for (const value of pending[name].values()) store.put(value);
      pending[name].clear();
    } catch {
    }
  }
}

export function write(store: StoreName, value: { id: string }): void {
  pending[store].set(value.id, value);
  timer ??= setTimeout(() => void flush(), 1500);
}

if (typeof window !== 'undefined') window.addEventListener('beforeunload', () => void flush());
