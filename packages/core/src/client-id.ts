/**
 * 匿名客户端标识（不是账号）：首次访问生成一个随机 id 存在 localStorage，
 * 之后每次请求带 `X-Client-Id`，服务端据此把会话数据与限流配额按浏览器隔离。
 * 同一浏览器同一域名下多标签页共用同一个 id；换设备/清站点数据会得到新的 id。
 *
 * 服务端 `/api/sessions` 和 `/api/chat` 可以读取此标识来区分匿名客户端。
 */
const STORAGE_KEY = 'modelhub:client-id';
const VALID_ID = /^[A-Za-z0-9_-]{8,64}$/;

let memoryId: string | null = null;

/** 生成 UUID v4；非安全上下文（http 局域网）没有 randomUUID，用 getRandomValues 兜底。 */
function randomId(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 读取（必要时生成并持久化）匿名客户端标识；localStorage 不可用时退化为内存态。 */
export function getClientId(): string {
  if (memoryId) return memoryId;
  try {
    const stored = globalThis.localStorage.getItem(STORAGE_KEY);
    if (stored && VALID_ID.test(stored)) {
      memoryId = stored;
      return stored;
    }
    const created = randomId();
    globalThis.localStorage.setItem(STORAGE_KEY, created);
    memoryId = created;
    return created;
  } catch {
    memoryId = randomId();
    return memoryId;
  }
}

/** 请求头：会话接口与对话接口用它区分不同浏览器。 */
export function clientIdHeaders(): Record<string, string> {
  return { 'X-Client-Id': getClientId() };
}

/** 仅供测试：清掉内存缓存，重新从 localStorage 读取。 */
export function resetClientIdCache(): void {
  memoryId = null;
}
