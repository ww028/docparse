import { memoryPersistence, type StoredSession, type TurnPersistence } from '@allen-wei/model-hub-core';

/**
 * 浏览器 IndexedDB 会话持久化（TurnPersistence 实现）。
 * 多会话列表在刷新后保留；服务端落地时替换为后端 API 实现即可，store 与 UI 不变。
 * 能力检测：`indexedDB` 不可用（隐私模式 / 老环境 / SSR 首帧）时降级 memory，不抛错。
 */
const DB_NAME = 'model-hub';
const STORE = 'sessions';
const VERSION = 1;

function supportsIndexedDB(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** 读取全部会话，按 updatedAt 倒序（最近的在最前）。 */
export async function loadSessions(): Promise<StoredSession[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => {
      const list = (req.result as StoredSession[]).sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveSession(session: StoredSession): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(session);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteSession(id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export const indexedDBPersistence: TurnPersistence = supportsIndexedDB()
  ? {
      load: loadSessions,
      save: saveSession,
      delete: deleteSession,
    }
  : memoryPersistence;
