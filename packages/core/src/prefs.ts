/**
 * 全局用户偏好（localStorage）。
 * 与会话数据分开放：偏好属于「这个浏览器怎么用」，不属于某个会话。
 * 所有读写都做容错——隐私模式 / 禁用存储时退回默认值，不影响对话。
 */

const AUTO_FALLBACK_KEY = 'modelhub:auto-fallback';

/** 自动切换模型的默认值：开启。优先用更强的模型，繁忙时自动降级。 */
export const DEFAULT_AUTO_FALLBACK = true;

function safeGet(key: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // 写不进去就用内存态，本次会话内开关仍然生效。
  }
}

/** 读取「自动切换模型」偏好：未设置或读不到时为开启。 */
export function loadAutoFallback(): boolean {
  const raw = safeGet(AUTO_FALLBACK_KEY);
  // 只有显式存过 '0' 才算关闭，其余（含脏数据）一律按默认开启。
  return raw === null ? DEFAULT_AUTO_FALLBACK : raw !== '0';
}

export function saveAutoFallback(enabled: boolean): void {
  safeSet(AUTO_FALLBACK_KEY, enabled ? '1' : '0');
}
