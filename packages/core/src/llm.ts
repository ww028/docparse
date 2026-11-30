import { getModel, getModelCapabilities, getModelKey, type ModelOption, type ModelOptions } from './models.js';
import { validateChatMessages } from './messages.js';
import { clientIdHeaders } from './client-id.js';
import { getChatTransport, type TransportResponse } from './transport.js';
import { t } from './i18n.js';
import {
  MAX_OUTPUT_TOKENS,
  MAX_TEMPERATURE,
  MIN_OUTPUT_TOKENS,
  MIN_TEMPERATURE,
  type ChatMessage,
  type ChatRetryState,
  type GeneratedImage,
  type GenerationParams,
  type GetEnv,
  type ImageAsset,
  type ImageJobSnapshot,
  type ModelKey,
  type Provider,
} from './types.js';

export type { ChatRetryState };

export type ChatOptions = GenerationParams & {
  /** 模型标识（默认 zhipu）。 */
  modelKey?: ModelKey;
  /** 显式 API key（优先于 getEnv 读取）。 */
  apiKey?: string;
  /** 显式平台 baseURL（优先于模型配置）。 */
  baseURL?: string;
  /** 显式模型 ID（优先于模型配置，用于运行时覆盖）。 */
  model?: string;
  /** 读取环境变量的注入函数（替代 import.meta.env / process.env）。 */
  getEnv?: GetEnv;
  /** 自定义模型白名单。 */
  modelOptions?: ModelOptions;
  /** 直连模式仅限本机：hostname 非回环地址时拒绝（默认 true）。非浏览器环境（hostname 为空）不校验，由使用方自行负责。 */
  localOnly?: boolean;
  /** 覆盖 hostname 判断（测试 / 服务端场景）。缺省取 globalThis.location?.hostname。 */
  hostname?: string;
  signal?: AbortSignal;
  onRetryState?: (state: ChatRetryState | null) => void;
  /** 模型思考过程增量回调（delta.reasoning_content / delta.reasoning）；平台不返回时不会触发。 */
  onReasoning?: (text: string) => void;
  /** 限流类错误（1305/429）的自动重试次数；0 表示首次遇到即失败（用于上层自动切换模型）。默认与 RETRY_DELAYS_MS 长度一致。 */
  rateLimitRetries?: number;
  /** 无流数据的超时毫秒数；OCR 等首段较慢的模型可由调用方调大，默认 20 秒。 */
  idleTimeoutMs?: number;
  /**
   * 正文首字节超时毫秒数：只收到 reasoning（思考）帧、迟迟不出正文时中断并交给上层切换模型。
   * 静默超时管不到这种情况——思考帧本身也算"有数据在流"。默认 60 秒，推理专项模型另有更宽的默认值。
   */
  firstTextTimeoutMs?: number;
  /**
   * 服务端对话接口（如 `/api/chat`）。传入后改走「服务端代理」通道：
   * key、模型 ID、上游地址全部由服务端持有，浏览器不发 key，也不需要 localOnly 保护。
   * 不传则走直连模式（openai SDK 逐平台调用，仅适合本机开发或已注入 key 的宿主）。
   */
  chatEndpoint?: string;
  /** 服务端通道的附加请求字段（如知识库选择）；由调用方决定字段名，公共包不感知业务。 */
  getRequestBody?: () => Record<string, unknown> | undefined;
  /** 服务端检索事件（正文开始前到达）；参数结构由调用方与服务端约定。 */
  onRetrieval?: (value: unknown) => void;
  /** 正文流结束（严格知识库模式下之后仍有质检事件，连接尚未关闭）。 */
  onAnswerDone?: () => void;
  /** 服务端忠实度质检结果（流末尾到达）；参数结构由调用方与服务端约定。 */
  onFaithfulness?: (value: unknown) => void;
  /** 质检未通过时服务端重生成的完整回答；到达时应覆盖已展示的正文。 */
  onReplaceText?: (text: string) => void;
  /** 对话内画图：服务端声明本轮类型与模型展示名（如 kind=image / Kolors）。 */
  onTurnMeta?: (meta: { kind?: 'image'; modelLabel?: string }) => void;
  /** 对话内画图：本轮生成结果；到达后应先于 done 处理。 */
  onImages?: (images: GeneratedImage[]) => void;
  /** 结构化图片任务：状态、提示词、引用与产物都通过 job 事件下发。 */
  onImageJob?: (job: ImageJobSnapshot) => void;
  /** 结构化图片产物：逐张到达，避免等整个 job 结束才展示。 */
  onImageAsset?: (asset: ImageAsset) => void;
};

export const RETRY_DELAYS_MS = [5_000, 10_000, 20_000] as const;

/**
 * 流式响应静默超时：连续超过该时长未收到任何数据块（正文或思考）视为卡住/断流，中断并交由上层切换模型。
 * 注意：必须大于服务端知识库检索总超时（KB_RETRIEVAL_TIMEOUT_SECONDS，默认 15s），
 * 否则首字节到达前就被误杀，触发自动切模型并重复计费。
 */
export const STREAM_IDLE_TIMEOUT_MS = 20_000;

/** 流式静默超时错误：模型连接后长时间无数据，应触发自动切换（区别于普通网络错误）。 */
export class StreamIdleError extends Error {
  constructor() {
    super(t('模型响应中断（长时间无数据），已尝试自动切换模型，请稍后再试。'));
    this.name = 'StreamIdleError';
  }
}

/**
 * 正文首字节超时默认值。
 * 静默超时只判断"有没有数据在流"，而推理模型会连续吐 reasoning 帧——帧一真在流，
 * 空转计时器就一直被重置，用户却一个正文字都看不到。这一层专门卡"有思考、没正文"。
 */
export const FIRST_TEXT_TIMEOUT_MS = 60_000;

/**
 * 需要长思考的推理专项模型：正文出现得更晚，给更宽的首字预算。
 * 普通对话模型不在此列——它们 60 秒还不出正文，基本就是卡住了。
 */
const FIRST_TEXT_TIMEOUT_BY_MODEL: Partial<Record<ModelKey, number>> = {
  deepseek_r1_8b: 180_000,
};

/** 正文首字节超时错误：只输出思考、没有正文，应触发自动切换（与静默超时同级别处理）。 */
export class StreamNoTextError extends Error {
  constructor() {
    super(t('模型长时间只输出思考过程、没有返回正文，已尝试自动切换模型。'));
    this.name = 'StreamNoTextError';
  }
}

/** 后端不可达：服务未启动、端口/代理配置错误或网络断开。 */
export class BackendUnreachableError extends Error {
  constructor() {
    super(t('无法连接后端服务，请确认 model-hub-server 已启动（开发环境经 Vite 代理 /api 转发）。'));
    this.name = 'BackendUnreachableError';
  }
}

/**
 * 服务端 / 平台返回的结构化错误。
 * `status` 是**上游**真实状态码（如 429），不是 HTTP 层可能出现的 502；
 * `error.code` 是平台业务码（如智谱 1305）。两者供 `getChatError` / `isRateLimitError` 判定。
 */
export type ChatServiceError = Error & { status?: number; error?: { code?: string } };

function serviceError(message: string, status?: number, code?: string): ChatServiceError {
  const error = new Error(message) as ChatServiceError;
  if (typeof status === 'number') error.status = status;
  if (code) error.error = { code };
  return error;
}

/** 生成参数范围校验：非法值明确报错，避免静默忽略导致设置页看起来不生效。 */
function validateGeneration({ temperature, maxTokens }: GenerationParams): void {
  if (temperature !== undefined
    && (!Number.isFinite(temperature) || temperature < MIN_TEMPERATURE || temperature > MAX_TEMPERATURE)) {
    throw new Error(t('temperature 需在 {min} 到 {max} 之间。', { min: MIN_TEMPERATURE, max: MAX_TEMPERATURE }));
  }
  if (maxTokens !== undefined
    && (!Number.isInteger(maxTokens) || maxTokens < MIN_OUTPUT_TOKENS || maxTokens > MAX_OUTPUT_TOKENS)) {
    throw new Error(t('maxTokens 需为 {min} 到 {max} 之间的整数。', { min: MIN_OUTPUT_TOKENS, max: MAX_OUTPUT_TOKENS }));
  }
}

/** 可取消的倒计时；按真实截止时间计算，避免后台标签页定时器节流累加误差。 */
function waitForRetry(
  delay: number,
  attempt: number,
  signal?: AbortSignal,
  onRetryState?: ChatOptions['onRetryState'],
): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const deadline = Date.now() + delay;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (ready: boolean) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      resolve(ready);
    };
    const cancel = () => finish(false);
    const tick = () => {
      if (signal?.aborted) { finish(false); return; }
      const remaining = Math.max(0, deadline - Date.now());
      if (!remaining) { finish(true); return; }
      onRetryState?.({ phase: 'waiting', attempt, maxRetries: RETRY_DELAYS_MS.length, remainingSeconds: Math.ceil(remaining / 1000) });
      if (signal?.aborted) { finish(false); return; }
      timer = setTimeout(tick, Math.min(1000, remaining));
    };
    signal?.addEventListener('abort', cancel, { once: true });
    tick();
  });
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * 将调用方传入的 baseURL 规范化为 SDK 可用的绝对 URL：
 * - http(s):// 绝对地址 → 原样返回（平台直连 URL / 自建代理接口）；
 * - 以 / 开头的相对路径（浏览器同源代理，如 '/api/zhipu'）→ 拼接当前页面 origin。
 *   openai SDK 内部用 new URL(path, baseURL) 构造请求地址，相对 baseURL 会抛
 *   "Failed to construct 'URL': Invalid URL"；非浏览器环境（无 location）原样返回，由调用方保证。
 */
function resolveBaseURL(raw: string | undefined): string | undefined {
  if (!raw || /^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/')) {
    const origin = typeof globalThis !== 'undefined' && globalThis.location ? globalThis.location.origin : '';
    return origin ? `${origin}${raw}` : raw;
  }
  return raw;
}

type ServerErrorPayload = { message?: string; status?: number; code?: string };

/** 把非 2xx 响应转换为带 status / code 的错误，保证上层错误提示与自动切换逻辑不变。 */
async function toServiceError(resp: TransportResponse): Promise<ChatServiceError> {
  let payload: { error?: ServerErrorPayload } | null = null;
  try {
    payload = await resp.json() as { error?: ServerErrorPayload };
  } catch {
    payload = null;
  }
  const detail = payload && typeof payload.error === 'object' && payload.error ? payload.error : undefined;
  // 注意：不能把 resp.status（后端统一 502）当作上游状态，否则 429 限流会被误判为不可切换错误。
  const upstreamStatus = typeof detail?.status === 'number' ? detail.status : undefined;
  const code = typeof detail?.code === 'string' ? detail.code : undefined;
  const message = typeof detail?.message === 'string' && detail.message.trim()
    ? detail.message.trim()
    : t('请求失败（HTTP {status}），请稍后重试。', { status: resp.status });
  // upstreamStatus 缺省表示这是后端自身的提示文案（如「服务端未配置 ZHIPU_API_KEY」），可直接展示。
  return serviceError(message, upstreamStatus, code);
}

type StreamHandlers = {
  onChunk: (text: string) => void;
  onReasoning?: (text: string) => void;
  onRetrieval?: (value: unknown) => void;
  onFaithfulness?: (value: unknown) => void;
  onReplaceText?: (text: string) => void;
  onTurnMeta?: ChatOptions['onTurnMeta'];
  onImages?: ChatOptions['onImages'];
  onImageJob?: ChatOptions['onImageJob'];
  onImageAsset?: ChatOptions['onImageAsset'];
  /** 正文流结束（之后可能还有质检事件，连接尚未关闭）。 */
  onAnswerDone?: () => void;
  onActivity: () => void;
  onText: () => void;
  onRetryState?: ChatOptions['onRetryState'];
};

/** 校验服务端下发的图片结果；结构不符的条目直接丢弃，避免坏数据进入会话。 */
function parseGeneratedImages(value: unknown): GeneratedImage[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const images = value.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const record = item as Record<string, unknown>;
    if (typeof record.url !== 'string' || !record.url || typeof record.name !== 'string' || !record.name) return [];
    return [{
      url: record.url,
      name: record.name,
      size: typeof record.size === 'number' ? record.size : undefined,
      width: typeof record.width === 'number' ? record.width : undefined,
      height: typeof record.height === 'number' ? record.height : undefined,
    } satisfies GeneratedImage];
  });
  return images.length > 0 ? images : undefined;
}

const IMAGE_JOB_STATUSES = new Set(['queued', 'running', 'succeeded', 'failed', 'canceled', 'interrupted']);

/** 校验单张资产；id/url 缺一不可，避免客户端无法引用或展示。 */
export function parseImageAsset(value: unknown): ImageAsset | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || !record.id || typeof record.url !== 'string' || !record.url) return undefined;
  return {
    id: record.id,
    url: record.url,
    name: typeof record.name === 'string' ? record.name : undefined,
    size: typeof record.size === 'number' ? record.size : undefined,
    width: typeof record.width === 'number' ? record.width : undefined,
    height: typeof record.height === 'number' ? record.height : undefined,
    model: typeof record.model === 'string' ? record.model : undefined,
    seed: typeof record.seed === 'number' ? record.seed : undefined,
    parentAssetId: typeof record.parentAssetId === 'string' ? record.parentAssetId : undefined,
    createdAt: typeof record.createdAt === 'number' ? record.createdAt : Date.now(),
  };
}

/** 校验 job 快照：id/operation/status 是客户端状态机的必要字段。 */
export function parseImageJob(value: unknown): ImageJobSnapshot | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || !record.id) return undefined;
  if (typeof record.operation !== 'string' || (record.operation !== 'generate' && record.operation !== 'edit')) return undefined;
  if (typeof record.status !== 'string' || !IMAGE_JOB_STATUSES.has(record.status)) return undefined;
  const assets = Array.isArray(record.assets)
    ? record.assets.flatMap(item => {
      const asset = parseImageAsset(item);
      return asset ? [asset] : [];
    })
    : undefined;
  const error = record.error && typeof record.error === 'object'
    ? (() => {
      const value = record.error as Record<string, unknown>;
      if (typeof value.message !== 'string' || !value.message) return undefined;
      return {
        message: value.message,
        retryAfterSeconds: typeof value.retryAfterSeconds === 'number' ? value.retryAfterSeconds : undefined,
      };
    })()
    : undefined;
  return {
    id: record.id,
    turnId: typeof record.turnId === 'string' ? record.turnId : undefined,
    operation: record.operation,
    status: record.status as ImageJobSnapshot['status'],
    assets,
    modelLabel: typeof record.modelLabel === 'string' ? record.modelLabel : undefined,
    resolvedPrompt: typeof record.resolvedPrompt === 'string' ? record.resolvedPrompt : undefined,
    degraded: typeof record.degraded === 'string' ? record.degraded : undefined,
    referenceAssetId: typeof record.referenceAssetId === 'string' ? record.referenceAssetId : undefined,
    error,
    attempts: typeof record.attempts === 'number' ? record.attempts : undefined,
    createdAt: typeof record.createdAt === 'number' ? record.createdAt : undefined,
    updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : undefined,
    completedAt: typeof record.completedAt === 'number' ? record.completedAt : undefined,
  };
}

/**
 * 解析服务端 SSE 流并按事件回调；返回结束标记。
 * SSE 事件格式：`data: {"text"}` / `{"reasoning"}` / `{"answerDone":true}` /
 * `{"checking":true}` / `{"replaceText"}` / `{"faithfulness"}` / `{"done":true,"finishReason"}` / `{"error"}`。
 */
async function consumeStream(resp: TransportResponse, handlers: StreamHandlers, signal: AbortSignal): Promise<{ finishReason: string | null }> {
  let buffer = '';
  let finishReason: string | null = null;

  const handleFrame = (frame: string) => {
    const trimmed = frame.trim();
    if (!trimmed) return;
    // 一个事件可能包含多行，只取 data: 行（兼容 CRLF 换行）。
    for (const line of trimmed.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      let data: {
        text?: string;
        reasoning?: string;
        answerDone?: boolean;
        checking?: boolean;
        replaceText?: string;
        faithfulness?: unknown;
        done?: boolean;
        finishReason?: string;
        error?: ServerErrorPayload;
        retrieval?: unknown;
        kind?: string;
        modelLabel?: string;
        images?: unknown;
        type?: string;
        job?: unknown;
        asset?: unknown;
      };
      try {
        data = JSON.parse(payload) as typeof data;
      } catch {
        continue;
      }
      if (data.error) {
        throw serviceError(
          typeof data.error.message === 'string' && data.error.message ? data.error.message : t('模型响应中断，请重试。'),
          typeof data.error.status === 'number' ? data.error.status : undefined,
          typeof data.error.code === 'string' ? data.error.code : undefined,
        );
      }
      if (data.answerDone) {
        handlers.onActivity();
        handlers.onAnswerDone?.();
      }
      if (data.checking) {
        // 质检/重生成期间的心跳：仅重置静默计时，不产生可见内容。
        handlers.onActivity();
      }
      if (data.retrieval !== undefined) {
        handlers.onActivity();
        handlers.onRetrieval?.(data.retrieval);
      }
      if (data.kind === 'image' || typeof data.modelLabel === 'string') {
        // 画图轮次没有正文，服务端用 kind 事件先声明本轮类型；
        // 这里同时当作“已收到内容”，让首字超时不会杀掉 10–30 秒的生图请求。
        handlers.onActivity();
        handlers.onText();
        handlers.onTurnMeta?.({
          kind: data.kind === 'image' ? 'image' : undefined,
          modelLabel: typeof data.modelLabel === 'string' && data.modelLabel ? data.modelLabel : undefined,
        });
      }
      if (data.type === 'job' && data.job !== undefined) {
        const job = parseImageJob(data.job);
        if (job) {
          handlers.onActivity();
          handlers.onText();
          handlers.onImageJob?.(job);
        }
      }
      if (data.type === 'asset' && data.asset !== undefined) {
        const asset = parseImageAsset(data.asset);
        if (asset) {
          handlers.onActivity();
          handlers.onText();
          handlers.onImageAsset?.(asset);
        }
      }
      if (data.images !== undefined) {
        const images = parseGeneratedImages(data.images);
        if (images) {
          handlers.onActivity();
          handlers.onText();
          handlers.onImages?.(images);
        }
      }
      if (typeof data.replaceText === 'string') {
        handlers.onActivity();
        handlers.onReplaceText?.(data.replaceText);
      }
      if (data.faithfulness !== undefined) {
        handlers.onActivity();
        handlers.onFaithfulness?.(data.faithfulness);
      }
      if (typeof data.reasoning === 'string' && data.reasoning) {
        handlers.onActivity();
        handlers.onReasoning?.(data.reasoning);
      }
      if (typeof data.text === 'string' && data.text) {
        handlers.onActivity();
        handlers.onText();
        handlers.onRetryState?.(null);
        handlers.onChunk(data.text);
      }
      if (data.done) finishReason = typeof data.finishReason === 'string' ? data.finishReason : '';
    }
  };

  // 分片回调：SSE 解析逻辑与原先 reader 循环一致；
  // 已收到结束标记或中止后忽略后续分片（等价于原先 break + cancel）。
  await resp.streamText((chunk) => {
    if (signal.aborted || finishReason !== null) return;
    handlers.onActivity();
    buffer += chunk;
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      if (signal.aborted || finishReason !== null) break;
      handleFrame(frame);
    }
  }, signal);

  // 末尾没有空行分隔的残留事件也要处理；用户中止后的残留分片不再解析。
  if (!signal.aborted && finishReason === null && buffer.trim()) handleFrame(buffer);
  return { finishReason };
}

/** 一次服务端通道尝试：POST {chatEndpoint}，SSE 逐段回调。 */
async function attemptServer(
  messages: ChatMessage[],
  onChunk: (text: string) => void,
  endpoint: string,
  modelKey: ModelKey,
  signal: AbortSignal,
  handlers: Omit<StreamHandlers, 'onChunk'>,
  generation: GenerationParams,
  extraBody?: Record<string, unknown>,
): Promise<void> {
  let resp: TransportResponse;
  const body: Record<string, unknown> = { ...extraBody, messages, modelKey };
  // 显式设置优先于扩展字段：避免业务扩展里同名字段悄悄覆盖用户配置。
  if (generation.temperature !== undefined) body.temperature = generation.temperature;
  if (generation.maxTokens !== undefined) body.maxTokens = generation.maxTokens;
  try {
    resp = await getChatTransport().request({
      url: endpoint,
      method: 'POST',
      // X-Client-Id 让服务端按浏览器做限流/配额（匿名标识，不是账号）；
      // 缺失时服务端会退化为按 IP 限流，不会因此报错。
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...clientIdHeaders() },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new BackendUnreachableError();
  }
  if (!resp.ok) throw await toServiceError(resp);
  const { finishReason } = await consumeStream(resp, { onChunk, ...handlers }, signal);
  if (signal.aborted) return;
  if (finishReason === null) throw new Error(t('响应未收到正常结束标记，可能发生断流。'));
  if (finishReason === 'length') throw new Error(t('回复达到长度限制，已保留收到的内容。'));
  if (finishReason && finishReason !== 'stop') {
    throw new Error(t('生成未正常完成（{reason}），已保留收到的内容。', { reason: finishReason }));
  }
}

/** 一次直连尝试：用 openai SDK 调平台接口，key 由调用方注入。 */
async function attemptDirect(
  messages: ChatMessage[],
  onChunk: (text: string) => void,
  ctx: {
    apiKey: string;
    baseURL: string | undefined;
    requestModel: string;
    signal: AbortSignal;
    onReasoning: ChatOptions['onReasoning'];
    onRetryState: ChatOptions['onRetryState'];
    markText: () => void;
    markActivity: () => void;
    temperature?: number;
    maxTokens?: number;
  },
): Promise<void> {
  const { default: OpenAI } = await import('openai');
  if (ctx.signal.aborted) return;
  const client = new OpenAI({
    baseURL: resolveBaseURL(ctx.baseURL),
    apiKey: ctx.apiKey,
    dangerouslyAllowBrowser: true,
    maxRetries: 0,
    timeout: 120_000,
  });
  const stream = await client.chat.completions.create(
    { model: ctx.requestModel, messages: messages.map(message => {
      if (typeof message.content === 'string') return { role: message.role, content: message.content };
      const content = message.content.map(part => {
        if (part.type === 'document') throw new Error(t('文档引用需要服务端 chatEndpoint。'));
        return part;
      });
      return { role: 'user' as const, content };
    }), stream: true,
      ...(ctx.temperature !== undefined ? { temperature: ctx.temperature } : {}),
      ...(ctx.maxTokens !== undefined ? { max_tokens: ctx.maxTokens } : {}),
    },
    { signal: ctx.signal },
  );
  let finishReason: string | null = null;
  for await (const chunk of stream) {
    if (ctx.signal.aborted) return;
    ctx.markActivity();
    const choice = chunk.choices[0];
    const delta = choice?.delta as { content?: string | null; reasoning_content?: string | null; reasoning?: string | null } | undefined;
    const reasoning = delta?.reasoning_content ?? delta?.reasoning;
    if (typeof reasoning === 'string' && reasoning) ctx.onReasoning?.(reasoning);
    const text = delta?.content;
    if (text) {
      ctx.markText();
      ctx.onRetryState?.(null);
      onChunk(text);
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;
  }
  if (ctx.signal.aborted) return;
  if (finishReason === 'length') throw new Error(t('回复达到长度限制，已保留收到的内容。'));
  if (finishReason && finishReason !== 'stop') {
    throw new Error(t('生成未正常完成（{reason}），已保留收到的内容。', { reason: finishReason }));
  }
  if (!finishReason) throw new Error(t('响应未收到正常结束标记，可能发生断流。'));
}

/**
 * 多模型流式对话调用（框架无关），支持两种通道：
 * - **服务端通道**（推荐）：传 `chatEndpoint`（如 `/api/chat`），key 与模型 ID 全部由服务端持有；
 * - **直连通道**：不传 chatEndpoint，用 openai SDK 直连平台，key 通过 apiKey / getEnv 注入，
 *   默认 localOnly=true 拒绝非回环地址，仅适合本机开发。
 */
export async function chat(
  messages: ChatMessage[],
  onChunk: (text: string) => void,
  {
    signal,
    onRetryState,
    onReasoning,
    modelKey = 'zhipu',
    apiKey,
    baseURL,
    model,
    getEnv,
    modelOptions,
    localOnly = true,
    hostname,
    rateLimitRetries,
    idleTimeoutMs = STREAM_IDLE_TIMEOUT_MS,
    firstTextTimeoutMs,
    chatEndpoint,
    getRequestBody,
    onRetrieval,
    onAnswerDone,
    onFaithfulness,
    onReplaceText,
    onTurnMeta,
    onImages,
    onImageJob,
    onImageAsset,
    temperature,
    maxTokens,
  }: ChatOptions = {},
): Promise<void> {
  if (!messages.length) throw new Error(t('消息不能为空。'));
  validateGeneration({ temperature, maxTokens });
  if (signal?.aborted) return;
  const selectedModel = getModel(modelKey, modelOptions);
  if (!Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0) throw new Error(t('idleTimeoutMs 必须是正数。'));
  // 调用方显式调大过静默超时的，说明这是慢任务（OCR / 长文档解析），首字预算跟着放宽，
  // 否则会把"合法但要算很久"的请求误杀。
  const firstTextDeadline = firstTextTimeoutMs
    ?? FIRST_TEXT_TIMEOUT_BY_MODEL[modelKey]
    ?? (idleTimeoutMs > STREAM_IDLE_TIMEOUT_MS ? idleTimeoutMs : FIRST_TEXT_TIMEOUT_MS);
  if (!Number.isFinite(firstTextDeadline) || firstTextDeadline <= 0) throw new Error(t('firstTextTimeoutMs 必须是正数。'));

  // 模式优先级：有 key 优先走直连；没 key 才走服务端代理；都没传明确报错。
  const env = getEnv ?? (() => undefined);
  const directKey = apiKey ?? getModelKey(modelKey, env, modelOptions);
  const useDirect = Boolean(directKey);
  const useProxy = !useDirect && Boolean(chatEndpoint);
  validateChatMessages(messages, getModelCapabilities(modelKey, modelOptions), { allowRelativeImageURLs: useProxy, allowDocumentReferences: useProxy });

  if (useDirect) {
    // 直连模式：检查是否允许非本机地址
    const host = hostname ?? (typeof globalThis !== 'undefined' && globalThis.location ? globalThis.location.hostname : '');
    if (localOnly && host && !LOCAL_HOSTS.has(host)) {
      throw new Error(t('前端直连仅限本机开发。联调或上线前请切换代理模式（key 收归服务端）。'));
    }
  } else if (!useProxy) {
    // 都没传：明确提示两种选择
    throw new Error(
      t('未配置对话通道。请二选一：\n1. 直连模式：传 apiKey 或通过 getEnv 提供 {keyEnv}（浏览器直连大模型，仅限本机开发）；\n2. 代理模式：传 chatEndpoint（如 \'/api/chat\'），由服务端持有 key 转发请求。', {
        keyEnv: selectedModel.keyEnv,
      })
    );
  }

  let hasText = false;
  const maxRateLimitRetries = rateLimitRetries ?? RETRY_DELAYS_MS.length;
  try {
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) return;
      if (attempt > 0) onRetryState?.({ phase: 'retrying', attempt, maxRetries: maxRateLimitRetries, remainingSeconds: 0 });
      if (signal?.aborted) return;

      // 内部信号：联动外部 signal（用户停止），并用于静默超时中断流。
      const internalController = new AbortController();
      const onOuterAbort = () => internalController.abort();
      if (signal) {
        if (signal.aborted) return;
        signal.addEventListener('abort', onOuterAbort, { once: true });
      }
      let idleAborted = false;
      let noTextAborted = false;
      let lastChunkAt = Date.now();
      const attemptStartedAt = Date.now();
      const idleTimer = setInterval(() => {
        const now = Date.now();
        if (now - lastChunkAt > idleTimeoutMs) {
          idleAborted = true;
          internalController.abort();
          return;
        }
        // 有思考没正文：reasoning 帧会不断重置上面那个计时器，必须单独卡一道。
        if (!hasText && now - attemptStartedAt > firstTextDeadline) {
          noTextAborted = true;
          internalController.abort();
        }
      }, 2_000);
      const markActivity = () => { lastChunkAt = Date.now(); };
      const markText = () => { hasText = true; };

      let retryDelay: number | null = null;
      try {
        if (useProxy) {
          await attemptServer(messages, onChunk, chatEndpoint!, modelKey, internalController.signal, {
            onReasoning,
            onRetryState,
            onRetrieval,
            onAnswerDone,
            onFaithfulness,
            onReplaceText,
            onTurnMeta,
            onImages,
            onImageJob,
            onImageAsset,
            onActivity: markActivity,
            onText: markText,
          }, { temperature, maxTokens }, getRequestBody?.());
        } else {
          await attemptDirect(messages, onChunk, {
            apiKey: directKey,
            baseURL: baseURL ?? selectedModel.baseURL,
            requestModel: model ?? selectedModel.model,
            signal: internalController.signal,
            onReasoning,
            onRetryState,
            markText,
            markActivity,
            temperature,
            maxTokens,
          });
        }
        if (signal?.aborted) return;
        // 首字超时（只吐思考）优先于静默超时判定：两者都是 abort，但原因不同。
        if (noTextAborted && !hasText) throw new StreamNoTextError();
        // 静默超时触发的 abort 会让 attemptServer/attemptDirect 正常返回（可能带半截正文），
        // 必须在这里显式转成 StreamIdleError，否则会被当成成功而静默截断回答。
        if (idleAborted) throw new StreamIdleError();
        if (!hasText) throw new Error(t('模型没有返回正文，请重试。'));
        return;
      } catch (error) {
        if (signal?.aborted) return;
        if (error instanceof StreamIdleError || error instanceof StreamNoTextError) throw error;
        if (noTextAborted && !hasText) throw new StreamNoTextError();
        if (idleAborted) throw new StreamIdleError();
        // 仅智谱业务码 1305 且正文为空时重试，避免重复答案。
        if (selectedModel.provider !== 'zhipu' || !(error instanceof Error) || !('status' in error) || error.status !== 429
          || getBusinessCode(error) !== '1305' || hasText) throw error;
        if (attempt >= maxRateLimitRetries || RETRY_DELAYS_MS[attempt] === undefined) {
          // 保持限流错误的结构化标识（status 429 + 业务码 1305），供上层识别并自动切换模型。
          throw serviceError(t('当前模型仍然繁忙，已自动重试并失败，等待上层切换模型或稍后再试。（错误码 1305）'), 429, '1305');
        }
        const baseDelay = RETRY_DELAYS_MS[attempt];
        retryDelay = Math.round(baseDelay * (1 + Math.random() * 0.2));
      } finally {
        clearInterval(idleTimer);
        signal?.removeEventListener('abort', onOuterAbort);
      }
      if (retryDelay === null) return;
      if (!await waitForRetry(retryDelay, attempt + 1, signal, onRetryState)) return;
    }
  } finally {
    onRetryState?.(null);
  }
}

const BUSINESS_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  '1113': '账户已欠费，请检查智谱账户余额并充值后重试。（错误码 1113）',
  '1302': '请求频率已达到限制，请降低发送频率，稍后重试。（错误码 1302）',
  '1305': '当前模型访问量过大，服务繁忙，请稍后重试，避免连续点击重新生成。（错误码 1305）',
  '1308': '已达到当前使用上限，请查看智谱控制台的限额与重置时间。（错误码 1308）',
  '1309': '编程套餐已到期，请检查智谱套餐状态。（错误码 1309）',
  '1310': '已达到每周或每月使用上限，请查看套餐限额与重置时间。（错误码 1310）',
  '1311': '当前订阅套餐未开放该模型权限，请核对套餐与模型配置。（错误码 1311）',
  '1313': '账户请求频率受到限制，请查看智谱控制台的使用策略提示。（错误码 1313）',
  '1314': '企业套餐已失效，请联系套餐管理员。（错误码 1314）',
  '1315': '当前 API key 仅限企业编程套餐场景，请更换适用于当前接口的 key。（错误码 1315）',
};

function getBusinessCode(error: Error): string | undefined {
  const payload = 'error' in error ? error.error : undefined;
  const payloadCode = payload && typeof payload === 'object' && 'code' in payload ? payload.code : undefined;
  const code = ('code' in error ? error.code : undefined) ?? payloadCode;
  // 仅显示数字业务码；不将上游原文、请求头或未知字段直接回显到页面。
  return (typeof code === 'string' || typeof code === 'number') && /^\d+$/.test(String(code))
    ? String(code) : undefined;
}

const PROVIDER_KEY_ENV: Readonly<Record<Provider, string>> = {
  zhipu: 'ZHIPU_API_KEY',
  siliconflow: 'SILICONFLOW_API_KEY',
};

export function getChatError(error: unknown, provider: Provider = 'zhipu'): string {
  if (!(error instanceof Error)) return t('请求失败，请重试。');
  if (error instanceof BackendUnreachableError) return error.message;
  // SDK 的 Error.name 可能仍是 "Error"，需同时检查实际类名。
  if (/APIConnection|APITimeout/.test(`${error.name} ${error.constructor.name}`)) {
    return t('连接失败，请检查网络和本地开发服务，确认能够访问上游接口。');
  }
  const platformKey = provider === 'siliconflow' ? '硅基流动' : '智谱';
  const platform = t(platformKey);
  const keyEnv = PROVIDER_KEY_ENV[provider];
  const status = 'status' in error && typeof error.status === 'number' ? error.status : undefined;
  if (provider === 'siliconflow') {
    if (status === 401) return t('硅基流动 API key 无效或已过期，请检查服务端环境变量 {keyEnv} 后重启服务。', { keyEnv });
    if (status === 403) return t('硅基流动拒绝访问，请检查账户状态与模型权限。');
    if (status === 429) return t('硅基流动请求受限，请查看平台限额与账户状态，稍后重试。（HTTP 429）');
    if (status === 400 || status === 404) return t('硅基流动请求参数或模型不可用，请核对所选模型的可用权限。');
    if (status) return t('硅基流动请求失败（HTTP {status}），请稍后重试。', { status });
    return error.message;
  }
  const code = getBusinessCode(error);
  if (code && Object.prototype.hasOwnProperty.call(BUSINESS_ERROR_MESSAGES, code)) return t(BUSINESS_ERROR_MESSAGES[code]);
  if (code && /^13(1[6-9]|2[01])$/.test(code)) {
    return t('已达到套餐使用上限或消费限额，请查看智谱控制台的限额与重置时间。（错误码 {code}）', { code });
  }
  if (status === 401) return t('API key 无效或已过期，请检查服务端环境变量 {keyEnv} 后重启服务。', { keyEnv });
  if (status === 429) {
    return code
      ? t('请求受限，具体原因尚未识别，请查看 {platform} 控制台后再重试。（错误码 {code}）', { platform, code })
      : t('请求受限，具体原因尚未识别，请查看 {platform} 控制台后再重试。（HTTP 429）', { platform });
  }
  if (status === 400 || status === 404) return t('请求参数或模型配置不正确，请核对服务端模型白名单与账号权限。');
  if (status) return t('服务请求失败（HTTP {status}），请稍后重试。', { status });
  // 无上游状态码：后端自身提示（如「服务端未配置 ZHIPU_API_KEY」「messages 不能为空」）可直接展示。
  return error.message;
}

/**
 * 判断错误是否属于「限流/繁忙」类，可触发自动切换模型：
 * 智谱业务码 1305（访问量过大）与 1302（请求频率限制）、硅基流动 HTTP 429。
 * 其他错误（401 无效 key、404 模型不可用、套餐上限等）一律不切换，切换了也没用。
 */
export function isRateLimitError(error: unknown, provider: Provider = 'zhipu'): boolean {
  if (!(error instanceof Error) || !('status' in error) || error.status !== 429) return false;
  if (provider === 'siliconflow') return true;
  const code = getBusinessCode(error);
  return code === '1305' || code === '1302';
}
