import { clientIdHeaders } from './client-id.js';
import { t } from './i18n.js';
import { BackendUnreachableError, parseImageAsset, parseImageJob } from './llm.js';
import { getChatTransport } from './transport.js';
import type { ImageAsset, ImageJobRequest, ImageJobSnapshot } from './types.js';

/**
 * 独立图片任务 API 客户端（阶段 3）：
 * - 创建/重试后任务在服务端后台执行，客户端通过事件流或状态查询获取进度；
 * - 取消走显式接口，不依赖断开聊天连接；
 * - 只依赖 core 的 transport，浏览器与小程序共用同一实现。
 */

export interface ImageJobCreateInput extends ImageJobRequest {
  turnId?: string;
  sessionId?: string;
}

export interface ImageJobApiOptions {
  /** 如 `/api/image-jobs` 或 `https://host/api/image-jobs`。 */
  endpoint: string;
  signal?: AbortSignal;
}

export interface ImageJobStreamHandlers {
  onJob?: (job: ImageJobSnapshot) => void;
  onAsset?: (asset: ImageAsset) => void;
}

function jobURL(endpoint: string, path = ''): string {
  return `${endpoint.replace(/\/+$/, '')}${path}`;
}

async function readJobResponse(response: {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}): Promise<ImageJobSnapshot> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }
  const record = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
  if (!response.ok) {
    const error = record.error && typeof record.error === 'object'
      ? (record.error as { message?: unknown }).message
      : undefined;
    throw new Error(typeof error === 'string' && error
      ? error
      : t('图片任务请求失败（HTTP {status}）。', { status: response.status }));
  }
  const job = parseImageJob(record.job ?? record);
  if (!job) throw new Error(t('图片任务响应格式不正确。'));
  return job;
}

async function requestJob(
  method: 'GET' | 'POST',
  url: string,
  options: ImageJobApiOptions,
  body?: unknown,
): Promise<ImageJobSnapshot> {
  let response;
  try {
    response = await getChatTransport().request({
      url,
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...clientIdHeaders(),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new BackendUnreachableError();
  }
  return readJobResponse(response);
}

export function createImageJob(input: ImageJobCreateInput, options: ImageJobApiOptions): Promise<ImageJobSnapshot> {
  return requestJob('POST', jobURL(options.endpoint), options, input);
}

export function getImageJob(id: string, options: ImageJobApiOptions): Promise<ImageJobSnapshot> {
  return requestJob('GET', jobURL(options.endpoint, `/${encodeURIComponent(id)}`), options);
}

export function retryImageJob(id: string, options: ImageJobApiOptions): Promise<ImageJobSnapshot> {
  return requestJob('POST', jobURL(options.endpoint, `/${encodeURIComponent(id)}/retry`), options);
}

export function cancelImageJob(id: string, options: ImageJobApiOptions): Promise<ImageJobSnapshot> {
  return requestJob('POST', jobURL(options.endpoint, `/${encodeURIComponent(id)}/cancel`), options);
}

/** 订阅任务事件，直到 done 或中止。 */
export async function streamImageJob(
  id: string,
  handlers: ImageJobStreamHandlers,
  options: ImageJobApiOptions,
): Promise<void> {
  let response;
  try {
    response = await getChatTransport().request({
      url: jobURL(options.endpoint, `/${encodeURIComponent(id)}/events`),
      method: 'GET',
      headers: { Accept: 'text/event-stream', ...clientIdHeaders() },
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new BackendUnreachableError();
  }
  if (!response.ok) {
    let message = t('图片任务请求失败（HTTP {status}）。', { status: response.status });
    try {
      const payload = await response.json() as { error?: { message?: unknown } };
      if (payload.error && typeof payload.error.message === 'string' && payload.error.message) {
        message = payload.error.message;
      }
    } catch {
      // 非 JSON 错误响应：保留 HTTP 状态文案。
    }
    throw new Error(message);
  }

  let buffer = '';
  let done = false;
  let errorMessage = '';
  const handleFrame = (frame: string) => {
    for (const line of frame.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      let data: {
        type?: string;
        job?: unknown;
        asset?: unknown;
        done?: boolean;
        error?: { message?: unknown };
      };
      try {
        data = JSON.parse(payload) as typeof data;
      } catch {
        continue;
      }
      if (data.error && typeof data.error.message === 'string' && data.error.message) {
        errorMessage = data.error.message;
      }
      if (data.type === 'job') {
        const job = parseImageJob(data.job);
        if (job) handlers.onJob?.(job);
      }
      if (data.type === 'asset') {
        const asset = parseImageAsset(data.asset);
        if (asset) handlers.onAsset?.(asset);
      }
      if (data.done) done = true;
    }
  };

  await response.streamText(chunk => {
    if (options.signal?.aborted || done) return;
    buffer += chunk;
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      if (done || options.signal?.aborted) break;
      handleFrame(frame);
    }
  }, options.signal);
  if (!options.signal?.aborted && !done && buffer.trim()) handleFrame(buffer);
  if (options.signal?.aborted) return;
  if (!done) throw new Error(errorMessage || t('图片任务事件中断，请重新查询状态。'));
}
