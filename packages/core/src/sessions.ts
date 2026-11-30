import { clientIdHeaders } from './client-id.js';
import { getChatTransport } from './transport.js';
import type { StoredSession, TurnPersistence } from './types.js';

/**
 * 服务端会话持久化（`/api/sessions`）：
 * - 未登录按匿名 `X-Client-Id` 隔离；登录后服务端以 Cookie 为准，按账号 `u_<uid>` 同步；
 * - 服务端不可达时落到 `fallback`（如浏览器 IndexedDB），恢复后自动补传；
 * - 首次接入会把 `legacy` 里「服务端没有 / 比服务端新」的会话补传上去，用户不丢历史；
 * - 服务端返回的删除墓碑会清掉本地旧副本，避免其它设备把已删除的会话重新上传。
 */
export interface ServerPersistenceOptions {
  /** 会话接口前缀，默认 `/api/sessions`（同源部署时无需修改）。 */
  apiBase?: string;
  /** 服务端失败时的兜底存储（通常是 IndexedDB）。 */
  fallback?: TurnPersistence;
  /** 待迁移的旧副本；默认与 fallback 相同。 */
  legacy?: TurnPersistence;
  /** 告警输出口，默认 console.warn（便于宿主统一收集）。 */
  onWarn?: (message: string, error?: unknown) => void;
}

function sortSessions(list: StoredSession[]): StoredSession[] {
  return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 服务端会话墓碑：记录删除时间（毫秒），用于压住其它设备的本地副本。 */
export interface SessionTombstone {
  id: string;
  deletedAt: number;
}

/** 过滤服务端返回的墓碑，容忍旧服务端没有该字段或字段格式异常。 */
function parseTombstones(raw: unknown): SessionTombstone[] {
  if (!Array.isArray(raw)) return [];
  const result: SessionTombstone[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { id, deletedAt } = item as { id?: unknown; deletedAt?: unknown };
    if (typeof id === 'string' && id && typeof deletedAt === 'number' && Number.isFinite(deletedAt)) {
      result.push({ id, deletedAt });
    }
  }
  return result;
}

export function createServerPersistence(options: ServerPersistenceOptions = {}): TurnPersistence {
  const apiBase = options.apiBase ?? '/api/sessions';
  const warn = options.onWarn ?? ((message: string, error?: unknown) => console.warn(`[model-hub] ${message}`, error));
  const fallback = options.fallback;
  const legacy = options.legacy ?? fallback;

  async function apiList(): Promise<{ sessions: StoredSession[]; deleted: SessionTombstone[] }> {
    let lastError: unknown;
    // 网关限流/抖动重试一次：失败就直接回退本地会让列表看起来「少了一半」。
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const resp = await getChatTransport().request({
          url: apiBase,
          method: 'GET',
          headers: { Accept: 'application/json', ...clientIdHeaders() },
          cache: 'no-store',
        });
        if (!resp.ok) throw new Error(`读取会话失败（HTTP ${resp.status}）`);
        const body = await resp.json() as { sessions?: StoredSession[]; deleted?: unknown };
        return {
          sessions: Array.isArray(body.sessions) ? body.sessions : [],
          deleted: parseTombstones(body.deleted),
        };
      } catch (error) {
        lastError = error;
        if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 400));
      }
    }
    throw lastError;
  }

  async function apiPut(session: StoredSession): Promise<void> {
    const resp = await getChatTransport().request({
      url: `${apiBase}/${encodeURIComponent(session.id)}`,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...clientIdHeaders() },
      body: JSON.stringify(session),
    });
    if (!resp.ok) throw new Error(`保存会话失败（HTTP ${resp.status}）`);
  }

  async function apiDelete(id: string): Promise<void> {
    const resp = await getChatTransport().request({
      url: `${apiBase}/${encodeURIComponent(id)}`,
      method: 'DELETE',
      headers: clientIdHeaders(),
    });
    if (!resp.ok && resp.status !== 404) throw new Error(`删除会话失败（HTTP ${resp.status}）`);
  }

  /**
   * 把本地副本里「服务端没有」或「比服务端新」的会话补传上去（首次迁移与离线回写都走这里）。
   * 补传失败时以服务端结果为准，避免因为一条脏数据卡住整个加载。
   */
  async function reconcile(serverList: StoredSession[], localList: StoredSession[]): Promise<StoredSession[]> {
    if (localList.length === 0) return serverList;
    const serverMap = new Map(serverList.map(session => [session.id, session]));
    const pending = localList.filter(session => {
      const remote = serverMap.get(session.id);
      return !remote || session.updatedAt > remote.updatedAt;
    });
    if (pending.length === 0) return serverList;
    const uploaded: StoredSession[] = [];
    const failed: StoredSession[] = [];
    for (const session of pending) {
      try {
        await apiPut(session);
        uploaded.push(session);
      } catch (error) {
        failed.push(session);
        warn('本地会话补传失败，保留本地副本', error);
      }
    }
    const uploadedIds = new Set(uploaded.map(session => session.id));
    const merged = [...serverList.filter(session => !uploadedIds.has(session.id)), ...uploaded];
    // 补传失败的本地副本也要出现在本次加载结果里，否则用户会以为会话丢了；下次 load 会继续尝试补传。
    const presentIds = new Set(merged.map(session => session.id));
    for (const session of failed) {
      if (!presentIds.has(session.id)) merged.push(session);
    }
    return sortSessions(merged);
  }

  async function loadLocal(): Promise<StoredSession[]> {
    if (!legacy) return [];
    try {
      return await legacy.load();
    } catch {
      return [];
    }
  }

  /**
   * 把服务端的完整列表镜像到本地副本。
   * 没有这一步时，本地只存着「保存失败过的会话」，服务端一抖动（限流 503）列表就会
   * 从十几条缩成两三条，看起来像数据丢了。镜像后离线与抖动都能拿到全量。
   */
  async function mirror(list: StoredSession[]): Promise<void> {
    if (!fallback) return;
    for (const session of list) {
      await fallback.save(session).catch(() => undefined);
    }
  }

  return {
    /** 读取全部会话（服务端优先，离线时用本地副本），按 updatedAt 倒序。 */
    async load(): Promise<StoredSession[]> {
      const localList = await loadLocal();
      try {
        const { sessions: serverList, deleted } = await apiList();
        const tombstones = new Map(deleted.map(tombstone => [tombstone.id, tombstone.deletedAt]));
        const kept: StoredSession[] = [];
        const removed: string[] = [];
        for (const session of localList) {
          const deletedAt = tombstones.get(session.id);
          // 墓碑晚于本地修改：以服务端删除为准；反之视为「删除后又改过」，保留并补传。
          if (deletedAt === undefined || session.updatedAt > deletedAt) kept.push(session);
          else removed.push(session.id);
        }
        if (removed.length > 0 && legacy) {
          await Promise.all(removed.map(id => legacy.delete(id).catch(() => undefined)));
        }
        const merged = sortSessions(await reconcile(serverList, kept));
        await mirror(merged);
        return merged;
      } catch (error) {
        if (localList.length > 0) {
          warn('服务端不可用，使用本地副本', error);
          return sortSessions(localList);
        }
        throw error;
      }
    },

    /** 保存（新增或覆盖）一个会话：服务端失败时落本地副本，避免离线丢内容。 */
    async save(session: StoredSession): Promise<void> {
      try {
        await apiPut(session);
      } catch (error) {
        if (fallback) await fallback.save(session).catch(() => undefined);
        throw error;
      }
    },

    /** 删除一个会话（服务端 + 本地副本一起删，避免离线副本把它复活）。 */
    async delete(id: string): Promise<void> {
      try {
        await apiDelete(id);
      } finally {
        if (fallback) await fallback.delete(id).catch(() => undefined);
      }
    },
  };
}
