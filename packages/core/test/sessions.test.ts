import { afterEach, describe, expect, it } from 'vitest';
import {
  createServerPersistence,
  setChatTransport,
  type ChatTransport,
  type StoredSession,
  type TurnPersistence,
} from '../src/index.js';

function session(id: string, updatedAt: number): StoredSession {
  return { id, title: id, createdAt: updatedAt, updatedAt, selectedModel: 'qwen', turns: [] };
}

function memoryStore(initial: StoredSession[] = []): TurnPersistence & { items: Map<string, StoredSession> } {
  const items = new Map(initial.map(item => [item.id, item]));
  return {
    items,
    load: async () => [...items.values()],
    save: async item => { items.set(item.id, item); },
    delete: async id => { items.delete(id); },
  };
}

function fakeTransport(handler: (url: string, method: string) => { status?: number; body?: unknown }) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const transport: ChatTransport = {
    async request(req) {
      calls.push({ url: req.url, method: req.method, body: req.body });
      const { status = 200, body } = handler(req.url, req.method);
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        streamText: async () => {},
      };
    },
  };
  setChatTransport(transport);
  return calls;
}

afterEach(() => {
  setChatTransport(null);
});

describe('createServerPersistence 删除墓碑', () => {
  it('本地副本早于删除时间时清理，晚于删除时间时保留并补传', async () => {
    const local = memoryStore([
      session('deleted-old', 1000),
      session('deleted-but-edited', 5000),
      session('server-only', 900),
    ]);
    const writes: string[] = [];
    fakeTransport((url, method) => {
      if (method === 'GET') {
        return {
          body: {
            sessions: [session('server-only', 900)],
            deleted: [
              { id: 'deleted-old', deletedAt: 2000 },
              { id: 'deleted-but-edited', deletedAt: 3000 },
            ],
          },
        };
      }
      writes.push(url);
      return { status: 204 };
    });
    const persistence = createServerPersistence({ fallback: local });
    const list = await persistence.load();

    expect(list.map(item => item.id)).toEqual(['deleted-but-edited', 'server-only']);
    expect(local.items.has('deleted-old')).toBe(false);
    expect(writes).toEqual(['/api/sessions/deleted-but-edited']);
  });

  it('旧服务端不返回 deleted 字段时保持原有合并行为', async () => {
    const local = memoryStore([session('local-newer', 2000), session('local-older', 100)]);
    fakeTransport(() => ({ body: { sessions: [session('local-older', 900)] } }));
    const persistence = createServerPersistence({ fallback: local });
    const list = await persistence.load();
    expect(list.map(item => item.id)).toEqual(['local-newer', 'local-older']);
  });

  it('服务端不可用时回落到本地副本，不误删', async () => {
    const local = memoryStore([session('offline', 1200)]);
    fakeTransport(() => ({ status: 503, body: { error: { message: 'down' } } }));
    const persistence = createServerPersistence({ fallback: local, onWarn: () => undefined });
    const list = await persistence.load();
    expect(list.map(item => item.id)).toEqual(['offline']);
    expect(local.items.has('offline')).toBe(true);
  });
});

describe('createServerPersistence 本地镜像', () => {
  it('读取成功时把服务端全量镜像到本地，服务端再抖动也不会缩水', async () => {
    // 本地原本只有一条「保存失败过」的会话，服务端有 4 条。
    const local = memoryStore([session('local-stale', 100)]);
    const server = [
      session('s1', 4000),
      session('s2', 3000),
      session('s3', 2000),
      session('s4', 1000),
    ];
    let down = false;
    fakeTransport((_url, method) => {
      if (down) return { status: 503, body: { error: { message: 'rate limited' } } };
      if (method === 'GET') return { body: { sessions: server } };
      return { status: 204 };
    });
    const persistence = createServerPersistence({ fallback: local, onWarn: () => undefined });

    const first = await persistence.load();
    expect(first.map(item => item.id)).toEqual(['s1', 's2', 's3', 's4', 'local-stale']);
    // 镜像写回本地
    expect([...local.items.keys()].sort()).toEqual(['local-stale', 's1', 's2', 's3', 's4']);

    // 刷新时服务端 503：不应只剩本地那一条，应该还是全量
    down = true;
    const offline = await persistence.load();
    expect(offline.map(item => item.id)).toEqual(['s1', 's2', 's3', 's4', 'local-stale']);
  });

  it('服务端失败会重试一次，第二次成功则按服务端结果返回', async () => {
    const local = memoryStore([session('local-only', 100)]);
    let calls = 0;
    fakeTransport((_url, method) => {
      if (method === 'GET') {
        calls += 1;
        return calls === 1
          ? { status: 503, body: { error: { message: 'now' } } }
          : { body: { sessions: [session('s1', 5000), session('s2', 4000)] } };
      }
      return { status: 204 };
    });
    const persistence = createServerPersistence({ fallback: local, onWarn: () => undefined });
    const list = await persistence.load();
    expect(calls).toBe(2);
    expect(list.map(item => item.id)).toEqual(['s1', 's2', 'local-only']);
  });
});

describe('createServerPersistence 本地镜像', () => {
  it('读取成功时把服务端全量镜像到本地，服务端再抖动也不会缩水', async () => {
    // 本地原本只有一条「保存失败过」的会话，服务端有 4 条。
    const local = memoryStore([session('local-stale', 100)]);
    const server = [
      session('s1', 4000),
      session('s2', 3000),
      session('s3', 2000),
      session('s4', 1000),
    ];
    let down = false;
    fakeTransport((_url, method) => {
      if (down) return { status: 503, body: { error: { message: 'rate limited' } } };
      if (method === 'GET') return { body: { sessions: server } };
      return { status: 204 };
    });
    const persistence = createServerPersistence({ fallback: local, onWarn: () => undefined });

    const first = await persistence.load();
    expect(first.map(item => item.id)).toEqual(['s1', 's2', 's3', 's4', 'local-stale']);
    // 镜像写回本地
    expect([...local.items.keys()].sort()).toEqual(['local-stale', 's1', 's2', 's3', 's4']);

    // 刷新时服务端 503：不应只剩本地那一条，应该还是全量
    down = true;
    const offline = await persistence.load();
    expect(offline.map(item => item.id)).toEqual(['s1', 's2', 's3', 's4', 'local-stale']);
  });

  it('服务端失败会重试一次，第二次成功则按服务端结果返回', async () => {
    const local = memoryStore([session('local-only', 100)]);
    let calls = 0;
    fakeTransport((_url, method) => {
      if (method === 'GET') {
        calls += 1;
        return calls === 1
          ? { status: 503, body: { error: { message: 'now' } } }
          : { body: { sessions: [session('s1', 5000), session('s2', 4000)] } };
      }
      return { status: 204 };
    });
    const persistence = createServerPersistence({ fallback: local, onWarn: () => undefined });
    const list = await persistence.load();
    expect(calls).toBe(2);
    expect(list.map(item => item.id)).toEqual(['s1', 's2', 'local-only']);
  });
});
