/**
 * 传输适配器（ChatTransport）。
 *
 * core 的网络能力（对话 SSE 流 / 模型可用性 / 服务端会话）统一走这里：
 * - 默认实现 browserTransport = 浏览器 fetch（与改造前行为完全一致）；
 * - 小程序等无 fetch / ReadableStream 的环境可在入口调用 setChatTransport 注入
 *   平台实现（如 wx.request + wx.connectSocket），core 业务逻辑零改动。
 *
 * 职责边界：transport 只负责「发请求 + 拿响应 + 读分片」，
 * SSE 语义解析（data: 行、事件类型、finishReason）仍留在 core。
 */

import { t } from './i18n.js';

export interface TransportRequest {
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  /** 浏览器 fetch 的缓存策略（如 'no-store'）；无此概念的环境忽略。 */
  cache?: RequestInit['cache'];
}

export interface TransportResponse {
  ok: boolean;
  status: number;
  /** 读取完整响应体并解析为 JSON（错误响应体也走这里，如服务端错误载荷）。 */
  json(): Promise<unknown>;
  /**
   * 读取流式文本响应，逐分片回调已解码文本（SSE 场景）。
   * signal aborted 时停止读取并正常返回；读取异常向上抛。
   */
  streamText(onChunk: (chunk: string) => void, signal?: AbortSignal): Promise<void>;
}

export interface ChatTransport {
  request(req: TransportRequest): Promise<TransportResponse>;
}

/** 默认实现：浏览器 fetch。与原 core 直连 fetch 的行为逐项保持一致。 */
const browserTransport: ChatTransport = {
  async request({ url, method, headers, body, signal, cache }) {
    const resp = await fetch(url, { method, headers, body, signal, cache });
    return {
      ok: resp.ok,
      status: resp.status,
      json: () => resp.json(),
      async streamText(onChunk, streamSignal) {
        const reader = resp.body?.getReader();
        if (!reader) throw new Error(t('当前环境不支持流式响应，请更换浏览器后重试。'));
        const decoder = new TextDecoder();
        try {
          for (;;) {
            if (streamSignal?.aborted) break;
            const { done, value } = await reader.read();
            if (done) break;
            if (streamSignal?.aborted) break;
            onChunk(decoder.decode(value, { stream: true }));
          }
          // flush 解码器尾部：多字节字符被切在两个分片时，最后一个分片可能尚未输出。
          if (!streamSignal?.aborted) {
            const tail = decoder.decode();
            if (tail) onChunk(tail);
          }
        } finally {
          try { await reader.cancel(); } catch { /* 流已关闭 */ }
        }
      },
    };
  },
};

let activeTransport: ChatTransport = browserTransport;

/** 注入平台传输实现（小程序 wx transport 等）；传入 null 恢复浏览器默认实现。 */
export function setChatTransport(transport: ChatTransport | null): void {
  activeTransport = transport ?? browserTransport;
}

/** 当前传输实现（默认 browserTransport）。 */
export function getChatTransport(): ChatTransport {
  return activeTransport;
}
