import {
  ASSUMED_AVAILABLE,
  DEFAULT_MODEL_OPTIONS,
  fetchModelAvailability,
  getDisabledHint,
  getModel,
  getModelCapabilities,
  isModelConfigured,
  type ModelAvailability,
  type ModelOption,
  type ModelOptions,
} from './models.js';
import {
  buildChain,
  DEFAULT_SESSION_TITLE,
  getDefaultSystemPrompt,
  getHistoryMessages,
  imageHistorySummary,
  isBareContinuation,
  isDefaultSessionTitle,
  isImageTurnActive,
  isImageTurnTerminal,
  isTurnActive,
  titleFor,
} from './chain.js';
import { t } from './i18n.js';
import { truncateMessages } from './context.js';
import { chat, getChatError, isRateLimitError, BackendUnreachableError, StreamIdleError, StreamNoTextError, type ChatOptions } from './llm.js';
import {
  cancelImageJob,
  createImageJob,
  getImageJob,
  retryImageJob as retryImageJobRequest,
  streamImageJob,
} from './image-jobs.js';
import { loadAutoFallback, saveAutoFallback } from './prefs.js';
import { memoryPersistence } from './types.js';
import { sessionToStored } from './session-export.js';
import { mergeAdjacentUserMessages, userMessage, validateChatMessages } from './messages.js';
import type {
  ChatMessage,
  ChatSendOptions,
  ChatRetryState,
  ChatAction,
  ChatTurn,
  FaithfulnessInfo,
  FaithfulnessIssue,
  GenerationParams,
  GeneratedImage,
  GetEnv,
  IChatTurn,
  ImageAsset,
  ImageJobRequest,
  ImageJobSnapshot,
  ImageJobStatus,
  ImageSessionState,
  ImageTurn,
  ModelKey,
  PersistedTurn,
  Provider,
  RetrievalInfo,
  RetrievalSource,
  RetrievalWebSource,
  StoredSession,
  TextTurn,
  TurnPersistence,
} from './types.js';

/**
 * 会话生命周期事件（埋点用）：只包含模型、耗时、计数等元数据，
 * 不包含问题/回答正文、附件 URL 或会话 ID。
 */
export type ChatStoreEvent =
  | { type: 'send'; modelKey: ModelKey; questionLength: number; hasAttachments: boolean }
  | { type: 'first_token'; modelKey: ModelKey; latencyMs: number; autoSwitched: boolean }
  | { type: 'complete'; modelKey: ModelKey; durationMs: number; autoSwitched: boolean }
  | { type: 'stop'; modelKey: ModelKey }
  | { type: 'error'; modelKey: ModelKey; reason: 'rate_limit' | 'idle' | 'no_text' | 'network' | 'context' | 'other' }
  | { type: 'fallback'; from: ModelKey; to: ModelKey; reason: 'rate_limit' | 'idle' | 'no_text' | 'content' }
  | { type: 'session_new' };

/** 内存中的会话：turns 为完整 UI 态（含 streaming / retryState）。 */
export interface SessionState {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  selectedModel: ModelKey;
  /** 是否置顶：置顶会话排在最前，其次按 updatedAt 倒序。 */
  pinned?: boolean;
  turns: IChatTurn[];
}

export interface ChatStoreOptions {
  /** 会话持久化实现；默认内存（刷新即丢）。 */
  persistence?: TurnPersistence;
  /** 读取环境变量的注入函数（直连模式下用于取 key）。 */
  getEnv?: GetEnv;
  /** 自定义模型白名单（默认内置 9 个模型）。 */
  modelOptions?: ModelOptions;
  /** 直连模式下判断某个模型是否已配置 key；覆盖默认的「读环境变量」逻辑。 */
  isConfigured?: (key: ModelKey) => boolean;
  /** 初始选中的模型；显式传入时也作为新会话的默认模型（不传则新会话沿用当前选择）。 */
  defaultModel?: ModelKey;
  /** 深链指定的会话 id：加载后优先选中；不存在时回落到最近会话。 */
  initialSessionId?: string;
  /**
   * 每次请求读取生成参数（temperature / maxTokens）；设置修改后无需重建 store。
   * 不传或返回 undefined 时使用平台默认值。
   */
  getGenerationParams?: () => GenerationParams | undefined;
  /** 生命周期事件回调（埋点用）；事件不含正文与附件地址。 */
  onEvent?: (event: ChatStoreEvent) => void;
  /** 代理模式（OpenAI 兼容端点）：key 由服务端注入。 */
  proxyBaseURL?: string;
  /**
   * 服务端原生对话端点（如 `/api/chat`）。传入后与 client 走同一条通道：
   * key / 模型 ID 由服务端决定，请求头带 X-Client-Id，错误带上游 status 与业务码。
   */
  chatEndpoint?: string;
  /**
   * 独立图片任务端点；不传时由 chatEndpoint 推导（`/api/chat` → `/api/image-jobs`）。
   * 直连模式没有服务端任务端点，图片显式操作不可用。
   */
  imageJobEndpoint?: string;
  /**
   * 是否开启图片编辑；默认关闭，避免调用付费编辑模型产生费用。
   * 关闭时不展示改图入口，也不创建 edit 任务（服务端会再次校验）。
   */
  imageEditEnabled?: boolean;
  /** 按模型返回 baseURL（优先级高于 proxyBaseURL）。 */
  baseURL?: (key: ModelKey) => string | undefined;
  /** 按模型返回 key（直连模式）。 */
  apiKey?: (key: ModelKey) => string | undefined;
  /** 上游流式空闲超时；较慢的多模态模型可由调用方调整。 */
  idleTimeoutMs?: number;
  /**
   * 模型可用性接口（默认：走服务端通道时为 `/api/models`，直连模式不拉取）。
   * 传 null 表示完全不拉取，按「全部可用」处理。
   */
  availabilityURL?: string | null;
  /** 初始可用性（不传则先用「全部可用」，再异步拉取真实值）。 */
  availability?: ModelAvailability;
  /** 初始「自动切换模型」开关（不传则读浏览器偏好，默认开启）。 */
  autoFallback?: boolean;
  /** 「自动切换」偏好的落盘函数（默认写 localStorage）。 */
  persistAutoFallback?: (enabled: boolean) => void;
  /** 服务端通道附加请求字段（如知识库选择）；由调用方决定字段名。 */
  getRequestBody?: () => Record<string, unknown> | undefined;
  /**
   * 自定义系统提示词；每次请求时读取，返回空则使用内置默认提示词。
   * 由调用方负责持久化，core 不感知存储位置。
   */
  getSystemPrompt?: () => string | undefined;
  /** 检索事件的额外回调（轮次上已自动记录 retrieval，这里可用于埋点）。 */
  onRetrieval?: (value: unknown) => void;
}

export interface ChatStoreState {
  ready: boolean;
  sessions: SessionState[];
  sessionId: string | null;
  turns: IChatTurn[];
  isStreaming: boolean;
  /** 正文已结束、严格模式仍在质检：输入区已恢复，但请求尚未关闭。 */
  checking: boolean;
  notice: string;
  selectedModel: ModelKey;
  /** 「自动切换模型」开关：关闭后只使用当前所选模型，繁忙时仅重试/报错。 */
  autoFallback: boolean;
  /** 各模型在服务端的可用性（是否已配置 key）；走服务端通道时由 /api/models 下发。 */
  availability: ModelAvailability;
  /** 可用性接口是否可达；false 表示后端未启动或网络不通。 */
  reachable: boolean;
  /** 图片编辑开关（由调用方传入，默认关闭）。 */
  imageEditEnabled: boolean;
  /**
   * 后台生成完但用户还没看过的会话 id（会话列表未读标记）。
   * 只在内存里维护：刷新后流本来就断了，没必要持久化。
   */
  unreadIds: string[];
}

export interface ChatStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ChatStoreState;
  getState: () => ChatStoreState;
  readonly ready: boolean;
  readonly sessions: SessionState[];
  readonly sessionId: string | null;
  readonly turns: IChatTurn[];
  readonly isStreaming: boolean;
  readonly checking: boolean;
  readonly notice: string;
  readonly selectedModel: ModelKey;
  readonly autoFallback: boolean;
  readonly availability: ModelAvailability;
  readonly reachable: boolean;
  readonly imageEditEnabled: boolean;
  /** 有后台回复完成、但用户还没打开过的会话 id。 */
  readonly unreadIds: string[];
  /** 发送一条消息；modelOverride 用于信息型降级（由 UI 判定后传入）。 */
  send: (question: string, modelOverride?: ModelKey, options?: ChatSendOptions) => Promise<boolean>;
  /** 显式生成一张图（澄清按钮「再生成一张」/ 图片工具栏）。 */
  generateImage: (instruction: string) => Promise<boolean>;
  /** 显式基于某张图修改；assetId 必须是当前会话中可见的产物。 */
  editImage: (assetId: string, instruction: string) => Promise<boolean>;
  /** 停止生成；不传则停当前会话，传 sessionId 可停指定会话（如删除会话时）。 */
  stop: (sessionId?: string) => void;
  /** 重试指定轮次（不传则最后一轮）；只对 error / stopped 轮生效，后续轮次一并丢弃。 */
  retry: (id?: string) => void;
  /** 删除指定轮次及其之后的所有轮次（上下文一并清除）；流式进行中先停止。 */
  deleteTurn: (id: string) => void;
  /** 编辑指定轮次的问题：历史保持不变，编辑后的内容作为新提问追加到末尾发送。 */
  editTurn: (id: string, newQuestion: string) => Promise<boolean>;
  newSession: () => void;
  switchSession: (id: string) => void;
  /** 重命名会话；空白标题忽略，最长 60 字。 */
  renameSession: (id: string, title: string) => void;
  /** 置顶/取消置顶；不传 pinned 时切换当前状态。 */
  pinSession: (id: string, pinned?: boolean) => void;
  deleteSession: (id: string) => void;
  switchModel: (key: ModelKey) => void;
  clear: () => void;
  /** 切换「自动切换模型」并落盘（全局偏好，不随会话走）。 */
  setAutoFallback: (enabled: boolean) => void;
  /** 重新拉取模型可用性（后端 key 变更后无需刷新页面）。 */
  refreshAvailability: () => Promise<void>;
}

function createSession(selectedModel: ModelKey = 'zhipu'): SessionState {
  const now = Date.now();
  return { id: crypto.randomUUID(), title: t(DEFAULT_SESSION_TITLE), createdAt: now, updatedAt: now, selectedModel, turns: [] };
}

/** 会话排序：置顶优先，其次最近更新。 */
function sortSessions(sessions: SessionState[]): SessionState[] {
  return [...sessions].sort((a, b) =>
    Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt);
}

/** 校验并保留服务端检索事件；结构不符时忽略，兼容旧服务端。 */
function parseRetrieval(value: unknown): RetrievalInfo | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as { mode?: unknown; sources?: unknown; webSources?: unknown; notice?: unknown };
  if (typeof record.mode !== 'string' || !Array.isArray(record.sources)) return undefined;
  const sources = record.sources.filter(item => item && typeof item === 'object') as RetrievalSource[];
  const notice = typeof record.notice === 'string' && record.notice ? record.notice : undefined;
  // 联网来源单独校验：标题和链接缺一不可，否则前端渲染出没有跳转的空卡片。
  const webSources = Array.isArray(record.webSources)
    ? record.webSources.filter((item): item is RetrievalWebSource => {
      if (!item || typeof item !== 'object') return false;
      const source = item as { title?: unknown; url?: unknown };
      return typeof source.title === 'string' && typeof source.url === 'string';
    })
    : undefined;
  return {
    mode: record.mode,
    sources,
    ...(webSources && webSources.length > 0 ? { webSources } : {}),
    ...(notice ? { notice } : {}),
  };
}

const FAITHFULNESS_STATUSES: readonly FaithfulnessInfo['status'][] = ['passed', 'regenerated', 'failed', 'skipped'];

/** 校验并保留服务端质检事件；结构不符时忽略，兼容旧服务端。 */
function parseFaithfulness(value: unknown): FaithfulnessInfo | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as { status?: unknown; issues?: unknown; reason?: unknown };
  if (typeof record.status !== 'string' || !FAITHFULNESS_STATUSES.includes(record.status as FaithfulnessInfo['status'])) {
    return undefined;
  }
  const issues = Array.isArray(record.issues)
    ? (record.issues.filter(item => item && typeof item === 'object' && typeof (item as { sentence?: unknown }).sentence === 'string') as FaithfulnessIssue[])
    : undefined;
  return {
    status: record.status as FaithfulnessInfo['status'],
    issues: issues && issues.length > 0 ? issues : undefined,
    reason: typeof record.reason === 'string' && record.reason ? record.reason : undefined,
  };
}

const IMAGE_JOB_STATUSES: readonly ImageJobStatus[] = ['queued', 'running', 'succeeded', 'failed', 'canceled', 'interrupted'];

/** 旧画图轮没有 job 状态：有图视为成功，失败/停止分别映射为 failed/canceled。 */
function legacyImageStatus(turn: PersistedTurn): ImageJobStatus {
  if (typeof turn.status === 'string' && IMAGE_JOB_STATUSES.includes(turn.status as ImageJobStatus)) {
    return turn.status as ImageJobStatus;
  }
  if (turn.images?.length || turn.assets?.length) return 'succeeded';
  return turn.status === 'stopped' ? 'canceled' : 'failed';
}

/** 旧画图轮只有 url/name，没有 assetId：生成稳定的 legacy id，仅用于展示与本地重试。 */
function legacyAssets(turn: PersistedTurn): ImageAsset[] {
  if (turn.assets?.length) return turn.assets;
  const createdAt = turn.questionAt ?? turn.createdAt ?? 0;
  return (turn.images ?? []).map((image, index) => ({
    id: `legacy_${turn.id}_${index}`,
    url: image.url,
    name: image.name,
    size: image.size,
    width: image.width,
    height: image.height,
    createdAt,
  }));
}

/** 持久化轮次 → UI 轮次：v1 无 kind 的文本轮、kind=image+images 的旧画图轮都在这里归一化。 */
function fromPersisted(turn: PersistedTurn): ChatTurn {
  if (turn.kind === 'image') {
    const createdAt = turn.createdAt ?? turn.questionAt ?? 0;
    const assets = legacyAssets(turn);
    const status = legacyImageStatus(turn);
    return {
      kind: 'image',
      id: turn.id,
      question: turn.question,
      jobId: turn.jobId ?? `legacy_${turn.id}`,
      operation: turn.operation ?? 'generate',
      status,
      assets,
      modelLabel: turn.modelLabel,
      resolvedPrompt: turn.resolvedPrompt,
      degraded: turn.degraded,
      referenceAssetId: turn.referenceAssetId,
      referenceTurnId: turn.referenceTurnId,
      error: typeof turn.error === 'object'
        ? turn.error
        : turn.error ? { message: turn.error } : undefined,
      retryOf: turn.retryOf,
      questionAt: turn.questionAt ?? createdAt,
      answerAt: turn.answerAt,
      createdAt,
      completedAt: turn.completedAt ?? (status === 'succeeded' ? turn.answerAt : undefined),
    };
  }
  return {
    kind: 'text',
    id: turn.id,
    question: turn.question,
    content: turn.content,
    answer: typeof turn.answer === 'string' ? turn.answer : '',
    status: (String(turn.status) === 'streaming' ? 'stopped' : turn.status) as TextTurn['status'],
    error: typeof turn.error === 'string' ? turn.error : undefined,
    modelKey: turn.modelKey,
    modelLabel: turn.modelLabel,
    actions: turn.actions,
    autoSwitched: turn.autoSwitched,
    switchedFrom: turn.switchedFrom,
    reasoning: turn.reasoning,
    retrieval: turn.retrieval,
    faithfulness: turn.faithfulness,
    questionAt: turn.questionAt ?? 0,
    answerAt: turn.answerAt,
  };
}

/** 结构化图片状态：只认最近几轮内的图片，避免很久以前的图污染当前话题。 */
function imageStateFor(turns: ChatTurn[]): ImageSessionState | undefined {
  const start = Math.max(0, turns.length - 4);
  for (let i = turns.length - 1; i >= start; i--) {
    const turn = turns[i];
    if (turn.kind !== 'image') continue;
    return {
      jobId: turn.jobId,
      status: turn.status,
      operation: turn.operation,
      resolvedPrompt: turn.resolvedPrompt,
      assetId: turn.assets[turn.assets.length - 1]?.id,
    };
  }
  return undefined;
}

/** 服务端 job 快照 → 图片轮：文本轮在收到第一个 job 事件时原地升级为图片轮。 */
function mergeJobIntoTurn(turn: ChatTurn, job: ImageJobSnapshot): ChatTurn {
  const assets = job.assets ?? (turn.kind === 'image' ? turn.assets : []);
  const base: ImageTurn = turn.kind === 'image'
    ? turn
    : {
      kind: 'image',
      id: turn.id,
      question: turn.question,
      jobId: job.id,
      operation: job.operation,
      status: job.status,
      assets: [],
      questionAt: turn.questionAt,
      createdAt: job.createdAt ?? Date.now(),
    };
  return {
    ...base,
    jobId: job.id || base.jobId,
    operation: job.operation,
    status: job.status,
    assets,
    modelLabel: job.modelLabel ?? base.modelLabel,
    resolvedPrompt: job.resolvedPrompt ?? base.resolvedPrompt,
    degraded: job.degraded ?? base.degraded,
    referenceAssetId: job.referenceAssetId ?? base.referenceAssetId,
    error: job.error ?? (job.status === 'succeeded' ? undefined : base.error),
    answerAt: base.answerAt ?? Date.now(),
    completedAt: isTerminalImageStatus(job.status) ? (job.completedAt ?? Date.now()) : base.completedAt,
  };
}

function isTerminalImageStatus(status: ImageJobStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'canceled' || status === 'interrupted';
}

/** 图片轮没有收到终态事件就断流：按取消/失败收敛，避免一直停在 running。 */
function settleImageTurn(turn: ImageTurn, aborted: boolean, fallbackMessage: string): ImageTurn {
  if (isImageTurnTerminal(turn)) return turn;
  return {
    ...turn,
    status: aborted ? 'canceled' : 'failed',
    error: aborted ? turn.error : (turn.error ?? { message: fallbackMessage }),
    completedAt: Date.now(),
  };
}

/** 旧版 kind/images 事件 → 图片轮；id 用 legacy 前缀，编辑引用不可用但展示与本地重试正常。 */
function mergeLegacyImagesIntoTurn(turn: ChatTurn, images: GeneratedImage[], modelLabel?: string): ChatTurn {
  const base: ImageTurn = turn.kind === 'image'
    ? turn
    : {
      kind: 'image',
      id: turn.id,
      question: turn.question,
      jobId: `legacy_${turn.id}`,
      operation: 'generate',
      status: 'running',
      assets: [],
      questionAt: turn.questionAt,
      createdAt: Date.now(),
    };
  const existing = new Set(base.assets.map(asset => asset.url));
  const added = images
    .filter(image => !existing.has(image.url))
    .map<ImageAsset>((image, index) => ({
      id: `legacy_${base.id}_${base.assets.length + index}`,
      url: image.url,
      name: image.name,
      size: image.size,
      width: image.width,
      height: image.height,
      createdAt: Date.now(),
    }));
  const assets = [...base.assets, ...added];
  return {
    ...base,
    modelLabel: modelLabel ?? base.modelLabel,
    status: assets.length > 0 && !isImageTurnActive(base) ? 'succeeded' : base.status,
    assets,
    answerAt: base.answerAt ?? Date.now(),
    completedAt: assets.length > 0 ? (base.completedAt ?? Date.now()) : base.completedAt,
  };
}

/** 按白名单生成「全部可用/全部不可用」的可用性对象。 */
function emptyAvailability(options: readonly ModelOption[], value: boolean): ModelAvailability {
  const record = { ...ASSUMED_AVAILABLE };
  for (const key of Object.keys(record) as ModelKey[]) record[key] = value;
  // 只保留白名单里的模型，避免自定义白名单时多出无关项。
  for (const key of Object.keys(record) as ModelKey[]) {
    if (!options.some(option => option.key === key)) delete record[key];
  }
  return record;
}

/** 服务端真实 jobId：legacy_/pending_ 前缀是本地迁移或尚未落库的占位。 */
function isServerJobId(id: string): boolean {
  return Boolean(id) && !id.startsWith('legacy_') && !id.startsWith('pending_');
}

/** 从聊天端点推导图片任务端点；自定义路径不猜，调用方需显式传 imageJobEndpoint。 */
function deriveImageJobEndpoint(chatEndpoint?: string): string | undefined {
  if (!chatEndpoint) return undefined;
  const trimmed = chatEndpoint.replace(/\/+$/, '');
  if (trimmed.endsWith('/api/chat')) {
    return `${trimmed.slice(0, -'/api/chat'.length)}/api/image-jobs`;
  }
  return undefined;
}

export function createChatStore(options: ChatStoreOptions = {}): ChatStore {
  const {
    persistence = memoryPersistence,
    modelOptions = DEFAULT_MODEL_OPTIONS,
    defaultModel = 'zhipu',
    proxyBaseURL,
    chatEndpoint,
  } = options;
  /** 只有调用方显式配置时才覆盖新会话模型，否则沿用当前选择。 */
  const preferredDefaultModel = options.defaultModel;
  const getEnv = options.getEnv ?? (() => undefined);
  // 服务端通道：key 由服务端持有，浏览器无从判断是否存在，一律视为已配置。
  const serverManaged = Boolean(chatEndpoint || proxyBaseURL);
  const configured = options.isConfigured ?? (
    serverManaged ? () => true : (key: ModelKey) => isModelConfigured(key, getEnv, modelOptions)
  );
  const availabilityURL = options.availabilityURL === null
    ? null
    : options.availabilityURL ?? (serverManaged ? '/api/models' : null);
  const persistAutoFallback = options.persistAutoFallback ?? saveAutoFallback;
  const imageJobEndpoint = options.imageJobEndpoint ?? deriveImageJobEndpoint(chatEndpoint);

  const initialAvailability = options.availability ?? (serverManaged
    ? { ...ASSUMED_AVAILABLE }
    : emptyAvailability(modelOptions, false));
  if (!options.availability && !serverManaged) {
    // 直连模式：本地能判断 key 是否配置，直接用环境变量推出可用性。
    for (const option of modelOptions) initialAvailability[option.key] = configured(option.key);
  }

  let state: ChatStoreState = {
    ready: false,
    sessions: [],
    sessionId: null,
    turns: [],
    isStreaming: false,
    checking: false,
    notice: '',
    selectedModel: defaultModel,
    autoFallback: options.autoFallback ?? loadAutoFallback(),
    availability: initialAvailability,
    reachable: true,
    imageEditEnabled: options.imageEditEnabled ?? false,
    unreadIds: [],
  };
  /**
   * 每个会话各自持有流：切到别的会话只是换视图，原会话的请求继续跑。
   * 同一会话内仍只允许一个流（checking 阶段除外）。
   */
  const streams = new Map<string, { controller: AbortController; checking: boolean }>();
  const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const listeners = new Set<() => void>();
  const emit = () => { for (const l of listeners) l(); };
  /** 埋点事件：回调异常不能影响对话本身。 */
  const emitEvent = (event: ChatStoreEvent) => {
    try { options.onEvent?.(event); } catch { /* 埋点失败静默 */ }
  };
  const errorReason = (error: unknown, provider: Provider): 'rate_limit' | 'idle' | 'no_text' | 'network' | 'other' => {
    if (error instanceof StreamIdleError) return 'idle';
    if (error instanceof StreamNoTextError) return 'no_text';
    if (isRateLimitError(error, provider)) return 'rate_limit';
    if (error instanceof Error && /APIConnection|APITimeout/.test(`${error.name} ${error.constructor.name}`)) return 'network';
    return 'other';
  };
  const set = (patch: Partial<ChatStoreState> | ((prev: ChatStoreState) => Partial<ChatStoreState>)) => {
    const resolved = typeof patch === 'function' ? patch(state) : patch;
    const next = { ...state, ...resolved };
    // 只有会话数组变化时才排序：避免流式 `{}` 更新无谓地创建新数组。
    if ('sessions' in resolved) next.sessions = sortSessions(next.sessions);
    // turns 与 selectedModel 均为派生字段：跟随当前会话。
    const current = next.sessions.find(s => s.id === next.sessionId);
    next.turns = current?.turns ?? [];
    next.selectedModel = current?.selectedModel ?? next.selectedModel;
    // isStreaming / checking 跟随当前会话：后台会话的流不影响当前输入区。
    const active = next.sessionId ? streams.get(next.sessionId) : undefined;
    next.isStreaming = Boolean(active) && next.turns.some(isTurnActive);
    next.checking = Boolean(active?.checking);
    // 未读标记：后台会话的轮次从「生成中」变为终态（完成/失败/停止）才算新回复，
    // 打开该会话（成为当前会话）即视为已读；当前会话自己的回复从不标未读。
    const unread = new Set(next.unreadIds);
    const wasGenerating = new Set(state.sessions
      .filter(s => s.turns.some(isTurnActive))
      .map(s => s.id));
    for (const session of next.sessions) {
      if (session.id === next.sessionId) {
        unread.delete(session.id);
        continue;
      }
      const generating = session.turns.some(isTurnActive);
      if (!generating && wasGenerating.has(session.id)) unread.add(session.id);
    }
    next.unreadIds = next.sessions.filter(s => unread.has(s.id)).map(s => s.id);
    state = next;
    emit();
  };

  /** 立即持久化指定会话（空会话不落盘：懒持久化）。 */
  const persistNow = (sid: string | null) => {
    if (!sid) return;
    const session = state.sessions.find(s => s.id === sid);
    if (!session) return;
    const stored: StoredSession = sessionToStored(session);
    if (stored.turns.length === 0) {
      void persistence.delete(stored.id).catch(() => {});
      return;
    }
    return persistence.save(stored).catch(() => {});
  };

  /** 常规内容变化防抖持久化（400ms），流式高频更新不会频繁写库；按会话各自计时。 */
  const schedulePersist = (sid: string | null) => {
    if (!sid || !state.ready) return;
    const pending = persistTimers.get(sid);
    if (pending) clearTimeout(pending);
    persistTimers.set(sid, setTimeout(() => { persistTimers.delete(sid); void persistNow(sid); }, 400));
  };

  /** 取消指定会话的防抖持久化（删除或立即落盘前调用，避免旧状态晚到覆盖）。 */
  const cancelPersist = (sid: string) => {
    const pending = persistTimers.get(sid);
    if (pending) { clearTimeout(pending); persistTimers.delete(sid); }
  };

  /**
   * 更新指定会话的 turns。
   * 流式回调必须绑定发起时的会话：否则切到别的会话后内容会写到当前会话上。
   */
  const updateTurnsFor = (sid: string | null, updater: (turns: IChatTurn[]) => IChatTurn[]) => {
    if (!sid) return;
    set(prev => ({ sessions: prev.sessions.map(s => s.id === sid ? { ...s, turns: updater(s.turns) } : s) }));
    schedulePersist(sid);
  };

  /** 更新当前会话 turns（不刷新 updatedAt，避免流式期间列表抖动）。 */
  const updateTurns = (updater: (turns: IChatTurn[]) => IChatTurn[]) => updateTurnsFor(state.sessionId, updater);

  /** 更新指定会话元信息（title / updatedAt / selectedModel / pinned）。 */
  const updateSession = (sid: string | null, patch: Partial<Pick<SessionState, 'title' | 'updatedAt' | 'selectedModel' | 'pinned'>>) => {
    if (!sid) return;
    set(prev => ({ sessions: prev.sessions.map(s => s.id === sid ? { ...s, ...patch } : s) }));
    schedulePersist(sid);
  };

  /** 更新当前会话元信息。 */
  const updateCurrent = (patch: Partial<Pick<SessionState, 'title' | 'updatedAt' | 'selectedModel' | 'pinned'>>) => updateSession(state.sessionId, patch);

  async function run(question: string, retryId?: string, modelOverride?: ModelKey, sendOptions?: ChatSendOptions): Promise<boolean> {
    const trimmed = question.trim();
    if (!trimmed) return false;
    const { sessionId: sid, sessions, selectedModel: selected, availability, autoFallback } = state;
    if (!sid) return false;
    const running = streams.get(sid);
    if (running) {
      // 正文已完成、只剩质检时可以继续提问：放弃本轮质检，让新问题立即开始。
      // 其他会话的流不阻塞本会话（各自独立）。
      if (!running.checking) return false;
      stop(sid);
    }
    const currentSession = sessions.find(s => s.id === sid) ?? null;
    // 显式图片操作（重新生成 / 基于此图修改）：直接走 Image Job，不经过文本模型与降级链。
    if (sendOptions?.image) {
      return runImageJob(trimmed, sendOptions.image, retryId);
    }
    const latestTurn = currentSession && currentSession.turns.length > 0
      ? currentSession.turns[currentSession.turns.length - 1]
      : undefined;
    // 图片轮之后的「继续」：失败/中断/取消直接重试原 job；成功则先澄清要做什么，不猜画面。
    if (isBareContinuation(trimmed) && latestTurn?.kind === 'image') {
      if (latestTurn.status === 'failed' || latestTurn.status === 'interrupted' || latestTurn.status === 'canceled') {
        return retryImageJob(latestTurn);
      }
      if (latestTurn.status === 'succeeded') {
        appendImageClarification(trimmed, latestTurn);
        return true;
      }
    }
    const content = sendOptions?.content;
    const history = getHistoryMessages(currentSession?.turns ?? [], { retryId, currentQuestion: trimmed });
    const imageState = imageStateFor(currentSession?.turns ?? []);
    const customSystemPrompt = options.getSystemPrompt?.()?.trim();
    const baseSystemPrompt = customSystemPrompt || getDefaultSystemPrompt();
    // 图片摘要并入首条 system：上游只接受开头唯一一条 system，不能追加第二条。
    const imageSummary = imageHistorySummary(currentSession?.turns ?? []);
    const systemMessage: ChatMessage = imageSummary
      ? { role: 'system', content: `${baseSystemPrompt}\n\n${t('【图片会话摘要】最近生成过图片：{prompt}', { prompt: imageSummary })}` }
      : { role: 'system', content: baseSystemPrompt };
    // 生成参数在每次发送时读取：设置页保存后下一轮立即生效，失败切换模型时沿用同一组参数。
    const generation = options.getGenerationParams?.();
    const baseMessages: ChatMessage[] = mergeAdjacentUserMessages([systemMessage, ...history, userMessage(content ?? trimmed)]);
    const requestModel = modelOverride ?? selected;
    const model = getModel(requestModel, modelOptions);
    // 白名单里标记为不可对话（视觉/OCR/多模态）的模型直接拒绝，不发请求。
    if (!model.chat_enabled) {
      set({ notice: t('{model} {reason}。请先在模型列表里切换其他模型。', {
        model: model.label,
        reason: getDisabledHint(requestModel, modelOptions) ?? t('暂不可用于对话'),
      }) });
      return false;
    }
    if (!availability[requestModel]) {
      set({ notice: t('服务端尚未配置 {provider} 的 API key，请在 server 环境变量中配置后重启服务；当前不会发送请求。', {
        provider: t(model.providerLabel),
      }) });
      return false;
    }
    try {
      validateChatMessages(baseMessages, getModelCapabilities(requestModel, modelOptions), { allowRelativeImageURLs: Boolean(chatEndpoint), allowDocumentReferences: Boolean(chatEndpoint) });
    } catch (error) {
      set({ notice: error instanceof Error ? error.message : t('消息格式不正确。') });
      return false;
    }
    const controller = new AbortController();
    streams.set(sid, { controller, checking: false });
    // 所有回调只认这一条流：会话切换不影响它，被 stop / 替换后才失效。
    const isCurrent = () => streams.get(sid)?.controller === controller;
    const id = retryId || crypto.randomUUID();
    // 信息型消息主动降级：调用方已传 modelOverride='qwen'，用用户所选模型（selected）识别并在轮内分隔线提示。
    const downgraded = modelOverride === 'qwen' && selected !== 'qwen' && !retryId;
    const nextTurn: TextTurn = {
      kind: 'text',
      id, question: trimmed, content, answer: '', status: 'streaming', modelKey: requestModel,
      autoSwitched: downgraded,
      switchedFrom: downgraded ? getModel(selected, modelOptions).label : undefined,
      questionAt: Date.now(),
    };
    updateTurnsFor(sid, previous => retryId
      ? previous.map(turn => turn.id === retryId ? nextTurn : turn)
      : [...previous, nextTurn]);
    // 首问时设置会话标题并更新时间戳。
    if (!currentSession || isDefaultSessionTitle(currentSession.title)) {
      updateSession(sid, { title: titleFor(trimmed), updatedAt: Date.now() });
    }
    set({ notice: '' });
    emitEvent({
      type: 'send',
      modelKey: requestModel,
      questionLength: trimmed.length,
      hasAttachments: Boolean(content?.some(part => part.type !== 'text')),
    });
    if (downgraded) emitEvent({ type: 'fallback', from: selected, to: requestModel, reason: 'content' });

    let answer = '';
    let answerCompleted = false;
    let lastError: unknown;
    const startedAt = Date.now();
    let firstTokenEmitted = false;
    let terminalEmitted = false;
    let lastCandidate: ModelKey = requestModel;
    const chain = buildChain(requestModel, trimmed, availability, autoFallback, modelOptions).filter(key => {
      try {
        validateChatMessages(baseMessages, getModelCapabilities(key, modelOptions), { allowRelativeImageURLs: Boolean(chatEndpoint), allowDocumentReferences: Boolean(chatEndpoint) });
        return true;
      } catch { return false; }
    });
    // 每条候选模型按自己的窗口截断（兜底模型只有 32K，不能沿用主力模型裁剪后的上下文）。
    let droppedTurns = 0;
    try {
      for (let i = 0; i < chain.length; i++) {
        if (controller.signal.aborted) break;
        if (i > 0) {
          // 换模型重发同一轮：清空上一个候选留下的残稿，避免两个模型的回答拼接。
          answer = '';
          updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text' ? { ...turn, answer: '', reasoning: '' } : turn));
        }
        const candidate = chain[i];
        lastCandidate = candidate;
        const candidateModel = getModel(candidate, modelOptions);
        let messagesToSend: ChatMessage[];
        try {
          const truncated = truncateMessages(baseMessages, candidateModel.contextWindow);
          messagesToSend = truncated.messages;
          if (truncated.droppedTurns > droppedTurns) {
            droppedTurns = truncated.droppedTurns;
            set({ notice: t('上下文接近上限，已自动丢弃最早的 {turns} 轮对话以适配 {model} 的窗口。', {
              turns: droppedTurns,
              model: candidateModel.label,
            }) });
          }
        } catch (error) {
          // 备用模型窗口更小、装不下整段内容：跳过它，继续找能装下的候选。
          if (i > 0) continue;
          // 首选模型就装不下：单轮内容本身超限，截断解决不了，记录为错误轮。
          if (isCurrent()) {
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text' ? {
              ...turn,
              status: 'error',
              error: error instanceof Error ? error.message : t('内容超过上下文上限，请精简后重试。'),
              retryState: undefined,
            } : turn));
            streams.delete(sid);
            set({});
          }
          emitEvent({ type: 'error', modelKey: requestModel, reason: 'context' });
          return false;
        }
        const autoSwitched = (candidate !== requestModel) || downgraded;
        let reasoning = '';
        // 限流切换不再弹顶部通知：在轮内以「模型已从 X 更改为 Y」分隔线展示（switchedFrom 只记最初请求的模型）。
        if (candidate !== requestModel && !downgraded) {
          updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text'
            ? { ...turn, switchedFrom: turn.switchedFrom ?? getModel(requestModel, modelOptions).label }
            : turn));
        }
        updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text' ? { ...turn, modelKey: candidate, autoSwitched, reasoning: '' } : turn));
        // 通道选择：chatEndpoint（服务端原生）> proxyBaseURL（OpenAI 兼容代理）> 直连。
        const effectiveBase = chatEndpoint ? undefined : options.baseURL ? options.baseURL(candidate) : proxyBaseURL;
        const usingProxy = Boolean(chatEndpoint || effectiveBase);
        const chatOptions: ChatOptions = {
          modelKey: candidate,
          signal: controller.signal,
          getEnv,
          modelOptions,
          idleTimeoutMs: options.idleTimeoutMs,
          chatEndpoint,
          temperature: generation?.temperature,
          maxTokens: generation?.maxTokens,
          baseURL: effectiveBase,
          // 直连模式没有 key 时 llm.ts 会给出明确错误；代理模式无需 key。
          apiKey: chatEndpoint ? undefined : options.apiKey ? options.apiKey(candidate) : usingProxy ? 'server-managed' : undefined,
          localOnly: !usingProxy,
          // 中间候选遇限流立即失败以便切换；最后一个候选保留完整退避作为兜底。
          rateLimitRetries: i === chain.length - 1 ? undefined : 0,
          onRetryState: (retryState: ChatRetryState | null) => {
            if (!isCurrent()) return;
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text' ? { ...turn, retryState: retryState ?? undefined } : turn));
          },
          onReasoning: text => {
            if (!isCurrent()) return;
            reasoning += text;
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text' ? { ...turn, reasoning } : turn));
          },
          getRequestBody: () => {
            const body = options.getRequestBody?.();
            // 结构化图片状态：服务端据此判断改图/文本，不再从历史 user 文案里回扫画图指令。
            return { ...body, imageProtocol: 2, ...(imageState ? { imageState } : {}) };
          },
          onRetrieval: value => {
            if (!isCurrent()) return;
            options.onRetrieval?.(value);
            const info = parseRetrieval(value);
            if (!info) return;
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text' ? { ...turn, retrieval: info } : turn));
          },
          onAnswerDone: () => {
            if (!isCurrent()) return;
            // 正文已经结束，后续只可能是质检/重生成：先恢复输入区，避免一直显示“停止生成”。
            answerCompleted = true;
            const active = streams.get(sid);
            if (active) active.checking = true;
            set({});
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text'
              ? { ...turn, status: 'complete' }
              : turn));
            updateSession(sid, { updatedAt: Date.now() });
          },
          onReplaceText: text => {
            if (!isCurrent()) return;
            // 质检未通过时服务端重生成整段回答：覆盖已展示的流式正文。
            answer = text;
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text' ? { ...turn, answer } : turn));
          },
          onFaithfulness: value => {
            if (!isCurrent()) return;
            const info = parseFaithfulness(value);
            if (!info) return;
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text' ? { ...turn, faithfulness: info } : turn));
          },
          onTurnMeta: meta => {
            if (!isCurrent()) return;
            // 旧服务端仍用 kind=image 声明本轮；升级为图片轮，保持向后兼容。
            if (meta.kind !== 'image' && !meta.modelLabel) return;
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id
              ? {
                ...(turn.kind === 'image' ? turn : {
                  kind: 'image' as const,
                  id: turn.id,
                  question: turn.question,
                  jobId: `legacy_${turn.id}`,
                  operation: 'generate' as const,
                  status: 'running' as const,
                  assets: [],
                  questionAt: turn.questionAt,
                  createdAt: Date.now(),
                }),
                modelLabel: meta.modelLabel ?? (turn.kind === 'image' ? turn.modelLabel : undefined),
              }
              : turn));
          },
          onImages: images => {
            if (!isCurrent()) return;
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id
              ? mergeLegacyImagesIntoTurn(turn, images)
              : turn));
          },
          onImageJob: job => {
            if (!isCurrent()) return;
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id ? mergeJobIntoTurn(turn, job) : turn));
          },
          onImageAsset: asset => {
            if (!isCurrent()) return;
            updateTurnsFor(sid, previous => previous.map(turn => {
              if (turn.id !== id) return turn;
              if (turn.kind !== 'image') return turn;
              if (turn.assets.some(item => item.id === asset.id)) return turn;
              return { ...turn, assets: [...turn.assets, asset], answerAt: turn.answerAt ?? Date.now() };
            }));
          },
        };
        try {
          await chat(messagesToSend, text => {
            if (!firstTokenEmitted) {
              firstTokenEmitted = true;
              emitEvent({ type: 'first_token', modelKey: candidate, latencyMs: Date.now() - startedAt, autoSwitched });
            }
            if (!isCurrent()) return;
            answer += text;
            updateTurnsFor(sid, previous => previous.map(turn => turn.id === id && turn.kind === 'text' ? { ...turn, answer, answerAt: turn.answerAt ?? Date.now() } : turn));
          }, chatOptions);
          if (!terminalEmitted) {
            terminalEmitted = true;
            // 正文已完成（质检阶段）被 abort 仍算完成，避免把 chat_complete 误记成 stop。
            emitEvent(answerCompleted || !controller.signal.aborted
              ? { type: 'complete', modelKey: candidate, durationMs: Date.now() - startedAt, autoSwitched }
              : { type: 'stop', modelKey: candidate });
          }
          if (isCurrent()) {
            updateTurnsFor(sid, previous => previous.map(turn => {
              if (turn.id !== id) return turn;
              if (turn.kind === 'image') return settleImageTurn(turn, controller.signal.aborted, t('生图未完成，请重试。'));
              return { ...turn, status: controller.signal.aborted ? 'stopped' : 'complete', retryState: undefined, modelKey: candidate, autoSwitched, reasoning };
            }));
          }
          updateSession(sid, { updatedAt: Date.now() });
          return true;
        } catch (error) {
          if (controller.signal.aborted) break;
          // 正文已完成，后续质检断流不应重发整个回答或把这一轮标记为失败。
          if (answerCompleted) {
            if (!terminalEmitted) {
              terminalEmitted = true;
              emitEvent({ type: 'complete', modelKey: candidate, durationMs: Date.now() - startedAt, autoSwitched });
            }
            break;
          }
          const switchable = isRateLimitError(error, candidateModel.provider)
            || error instanceof StreamIdleError
            || error instanceof StreamNoTextError;
          if (switchable && i < chain.length - 1) {
            emitEvent({
              type: 'fallback',
              from: candidate,
              to: chain[i + 1],
              reason: error instanceof StreamIdleError ? 'idle' : error instanceof StreamNoTextError ? 'no_text' : 'rate_limit',
            });
            continue; // 限流且还有备用：换下一个模型重发同一轮
          }
          lastError = error;
          break;
        }
      }
      if (!answerCompleted && !terminalEmitted) {
        terminalEmitted = true;
        if (controller.signal.aborted) {
          emitEvent({ type: 'stop', modelKey: lastCandidate });
        } else if (lastError !== undefined) {
          emitEvent({
            type: 'error',
            modelKey: lastCandidate,
            reason: errorReason(lastError, getModel(lastCandidate, modelOptions).provider),
          });
        }
      }
      if (isCurrent() && !answerCompleted) {
        updateTurnsFor(sid, previous => previous.map(turn => {
          if (turn.id !== id) return turn;
          if (turn.kind === 'image') {
            return settleImageTurn(turn, controller.signal.aborted, getChatError(lastError, getModel(requestModel, modelOptions).provider));
          }
          return {
            ...turn,
            status: controller.signal.aborted ? 'stopped' : 'error',
            error: controller.signal.aborted ? undefined : getChatError(lastError, getModel(requestModel, modelOptions).provider),
            retryState: undefined,
          };
        }));
        updateSession(sid, { updatedAt: Date.now() });
      }
    } finally {
      if (isCurrent()) {
        // 流式内容防抖写入，终态立即落盘，避免回复完成后刷新仍读到 streaming 副本。
        const pending = persistTimers.get(sid);
        if (pending) { clearTimeout(pending); persistTimers.delete(sid); }
        await persistNow(sid);
        streams.delete(sid);
        set({});
      }
    }
    return false;
  }

  /**
   * 图片任务通道：显式操作（重新生成 / 基于此图修改 / 失败重试）都走这里。
   * 请求仍由 `/api/chat` facade 承接，但客户端只认结构化 job/asset 事件，
   * 不进入文本模型与降级链；重试复用服务端 job，不重新猜提示词。
   */
  async function runImageJob(question: string, request: ImageJobRequest, retryId?: string, referenceTurnId?: string): Promise<boolean> {
    const trimmed = question.trim();
    const sid = state.sessionId;
    if (!sid) return false;
    // 编辑是唯一可能产生额外费用的操作：未开启时在统一入口拒绝，覆盖显式改图、重试与内部调用。
    if (request.operation === 'edit' && !state.imageEditEnabled) {
      set({ notice: t('图片编辑功能暂未开启。') });
      return false;
    }
    if (!imageJobEndpoint) {
      set({ notice: t('当前模式不支持图片任务，请通过服务端通道使用。') });
      return false;
    }
    const running = streams.get(sid);
    if (running) {
      if (!running.checking) return false;
      stop(sid);
    }
    const turnId = retryId ?? crypto.randomUUID();
    const existing = state.turns.find(turn => turn.id === turnId);
    const isRetry = Boolean(request.retryJobId);
    const now = Date.now();
    const nextTurn: ImageTurn = existing?.kind === 'image'
      ? {
        ...existing,
        status: 'queued',
        error: undefined,
        completedAt: undefined,
        assets: isRetry ? existing.assets : [],
        referenceAssetId: request.referenceAssetId ?? existing.referenceAssetId,
        referenceTurnId: referenceTurnId ?? existing.referenceTurnId,
      }
      : {
        kind: 'image',
        id: turnId,
        question: trimmed,
        jobId: request.retryJobId ?? `pending_${turnId}`,
        operation: request.operation,
        status: 'queued',
        assets: [],
        referenceAssetId: request.referenceAssetId,
        referenceTurnId,
        questionAt: now,
        createdAt: now,
      };
    const controller = new AbortController();
    streams.set(sid, { controller, checking: false });
    const isCurrent = () => streams.get(sid)?.controller === controller;
    updateTurnsFor(sid, previous => retryId
      ? previous.map(turn => turn.id === turnId ? nextTurn : turn)
      : [...previous, nextTurn]);
    const currentSession = state.sessions.find(session => session.id === sid);
    if (!currentSession || isDefaultSessionTitle(currentSession.title)) {
      updateSession(sid, { title: titleFor(trimmed), updatedAt: now });
    }
    set({ notice: '' });
    emitEvent({ type: 'send', modelKey: state.selectedModel, questionLength: trimmed.length, hasAttachments: false });

    const payload: ImageJobRequest = {
      operation: request.operation,
      instruction: request.instruction || trimmed,
      referenceAssetId: request.referenceAssetId,
      clientRequestId: request.clientRequestId ?? crypto.randomUUID(),
    };
    try {
      const api = { endpoint: imageJobEndpoint, signal: controller.signal };
      // 显式操作走独立 Job API：创建/重试后任务在服务端后台执行，再订阅事件流。
      const created = request.retryJobId
        ? await retryImageJobRequest(request.retryJobId, api)
        : await createImageJob({ ...payload, turnId, sessionId: sid }, api);
      if (!isCurrent()) return true;
      updateTurnsFor(sid, previous => previous.map(turn => turn.id === turnId ? mergeJobIntoTurn(turn, created) : turn));
      await streamImageJob(created.id, {
        onJob: job => {
          if (!isCurrent()) return;
          updateTurnsFor(sid, previous => previous.map(turn => turn.id === turnId ? mergeJobIntoTurn(turn, job) : turn));
        },
        onAsset: asset => {
          if (!isCurrent()) return;
          updateTurnsFor(sid, previous => previous.map(turn => {
            if (turn.id !== turnId || turn.kind !== 'image') return turn;
            if (turn.assets.some(item => item.id === asset.id)) return turn;
            return { ...turn, assets: [...turn.assets, asset], answerAt: turn.answerAt ?? Date.now() };
          }));
        },
      }, api);
      if (isCurrent()) {
        updateTurnsFor(sid, previous => previous.map(turn => turn.id === turnId && turn.kind === 'image'
          ? settleImageTurn(turn, controller.signal.aborted, t('生图未完成，请重试。'))
          : turn));
        updateSession(sid, { updatedAt: Date.now() });
      }
      return true;
    } catch (error) {
      if (controller.signal.aborted) {
        updateTurnsFor(sid, previous => previous.map(turn => turn.id === turnId && turn.kind === 'image'
          ? settleImageTurn(turn, true, '')
          : turn));
        return true;
      }
      updateTurnsFor(sid, previous => previous.map(turn => turn.id === turnId && turn.kind === 'image'
        ? { ...turn, status: 'failed', error: { message: getChatError(error, getModel(state.selectedModel, modelOptions).provider) }, completedAt: Date.now() }
        : turn));
      return false;
    } finally {
      if (isCurrent()) {
        const pending = persistTimers.get(sid);
        if (pending) { clearTimeout(pending); persistTimers.delete(sid); }
        await persistNow(sid);
        streams.delete(sid);
        set({});
      }
    }
  }

  /** 失败/中断/取消的图片轮：优先重试服务端 job；已完成或 legacy 轮则按原画面重新生成。 */
  function retryImageJob(turn: ImageTurn): Promise<boolean> {
    const retryable = turn.status === 'failed' || turn.status === 'interrupted' || turn.status === 'canceled';
    const hasJob = retryable && isServerJobId(turn.jobId);
    return runImageJob(turn.question, hasJob
      ? {
        operation: turn.operation,
        instruction: turn.resolvedPrompt ?? turn.question,
        referenceAssetId: turn.referenceAssetId,
        retryJobId: turn.jobId,
      }
      : {
        operation: 'generate',
        instruction: turn.resolvedPrompt ?? turn.question,
      }, turn.id);
  }

  /**
   * 成功后输入裸「继续」：不猜是再画一张、改图还是继续文字，先给出结构化选项。
   * 选项以按钮渲染；用户也可以直接用自然语言表达。
   */
  function appendImageClarification(question: string, imageTurn: ImageTurn) {
    const sid = state.sessionId;
    if (!sid) return;
    const now = Date.now();
    const asset = imageTurn.assets[imageTurn.assets.length - 1];
    const actions: ChatAction[] = [];
    if (asset) {
      actions.push({ kind: 'regenerate_image', jobId: imageTurn.jobId, prompt: imageTurn.resolvedPrompt ?? imageTurn.question });
      if (state.imageEditEnabled) {
        actions.push({ kind: 'edit_image', jobId: imageTurn.jobId, assetId: asset.id, prompt: imageTurn.resolvedPrompt ?? imageTurn.question });
      }
    }
    actions.push({ kind: 'continue_text' });
    const turn: TextTurn = {
      kind: 'text',
      id: crypto.randomUUID(),
      question,
      answer: t('你想接下来做什么？'),
      status: 'complete',
      modelLabel: t('图片助手'),
      actions,
      questionAt: now,
      answerAt: now,
    };
    updateTurnsFor(sid, previous => [...previous, turn]);
    updateSession(sid, { updatedAt: now });
    set({ notice: '' });
  }

  /** 显式生成：用于澄清按钮「再生成一张」或图片工具栏。 */
  function generateImage(instruction: string): Promise<boolean> {
    const trimmed = instruction.trim();
    if (!trimmed) return Promise.resolve(false);
    return runImageJob(trimmed, { operation: 'generate', instruction: trimmed });
  }

  /** 显式改图：直接引用 asset，不经过自然语言路由。 */
  function editImage(assetId: string, instruction: string): Promise<boolean> {
    const trimmed = instruction.trim();
    if (!trimmed) return Promise.resolve(false);
    const source = state.turns.find(turn => turn.kind === 'image' && turn.assets.some(asset => asset.id === assetId));
    return runImageJob(trimmed, { operation: 'edit', instruction: trimmed, referenceAssetId: assetId }, undefined, source?.id);
  }

  /** 停止指定会话的流（默认当前会话）；不影响其他会话仍在进行的回答。 */
  function stop(targetSessionId?: string, options?: { persist?: boolean }) {
    const sid = targetSessionId ?? state.sessionId;
    if (!sid) return;
    const active = streams.get(sid);
    if (!active) return;
    // 图片任务在服务端后台执行：先显式取消，再断开事件流；否则停止只会退订、生图仍在继续。
    const session = state.sessions.find(item => item.id === sid);
    const activeImage = session?.turns.find((turn): turn is ImageTurn => turn.kind === 'image'
      && isImageTurnActive(turn)
      && isServerJobId(turn.jobId));
    if (activeImage && imageJobEndpoint) {
      void cancelImageJob(activeImage.jobId, { endpoint: imageJobEndpoint }).catch(() => {});
    }
    active.controller.abort();
    streams.delete(sid);
    updateTurnsFor(sid, turns => turns.map(turn => {
      if (turn.kind === 'image') {
        return isImageTurnActive(turn) ? settleImageTurn(turn, true, '') : turn;
      }
      return turn.status === 'streaming' ? { ...turn, status: 'stopped', retryState: undefined } : turn;
    }));
    if (options?.persist !== false) {
      // run() 的 finally 因流已移除不会再落盘终态；这里立即保存，避免停止后快速关页留下 streaming 副本。
      cancelPersist(sid);
      void persistNow(sid);
    }
    set({});
  }

  function newSession() {
    persistNow(state.sessionId);
    const fresh = createSession(preferredDefaultModel ?? state.selectedModel);
    set(prev => ({ sessions: [fresh, ...prev.sessions], sessionId: fresh.id, notice: '' }));
    emitEvent({ type: 'session_new' });
  }

  function switchSession(id: string) {
    if (id === state.sessionId) return;
    // 只换视图；原会话的流继续跑（内容写给发起会话，不会串台）。
    persistNow(state.sessionId);
    set({ sessionId: id, notice: '' });
  }

  function renameSession(id: string, title: string) {
    const trimmed = title.trim().slice(0, 60);
    if (!trimmed) return;
    const target = state.sessions.find(session => session.id === id);
    if (!target || target.title === trimmed) return;
    // 更新时间戳，保证多端同步时重命名不会被较旧的副本覆盖。
    updateSession(id, { title: trimmed, updatedAt: Date.now() });
  }

  function pinSession(id: string, pinned?: boolean) {
    const target = state.sessions.find(session => session.id === id);
    if (!target) return;
    const next = pinned ?? !target.pinned;
    if (Boolean(target.pinned) === next) return;
    // 与重命名一致：更新时间戳，让多端同步以本次置顶/取消置顶为准。
    updateSession(id, { pinned: next, updatedAt: Date.now() });
  }

  function deleteSession(id: string) {
    stop(id, { persist: false });
    cancelPersist(id);
    if (id === state.sessionId) {
      const rest = state.sessions.filter(s => s.id !== id);
      void persistence.delete(id).catch(() => {});
      if (rest.length > 0) {
        set({ sessions: rest, sessionId: rest[0].id, notice: '' });
      } else {
        const fresh = createSession(state.selectedModel);
        set({ sessions: [fresh], sessionId: fresh.id, notice: '' });
      }
    } else {
      void persistence.delete(id).catch(() => {});
      set(prev => ({ sessions: prev.sessions.filter(s => s.id !== id), notice: '' }));
    }
  }

  /** 兼容旧语义：清空当前会话内容（等价于新开对话）。 */
  function clear() {
    newSession();
  }

  function retry(id?: string) {
    const turns = state.turns;
    const index = id ? turns.findIndex(turn => turn.id === id) : turns.length - 1;
    if (index < 0) return;
    const target = turns[index];
    // 进行中的轮次不可重试；失败/停止/取消/中断等终态都可以。
    if (!target || isTurnActive(target)) return;
    // 重试非最后一轮：后续轮次基于旧回答生成，上下文已变，一并丢弃。
    if (index !== turns.length - 1) updateTurns(previous => previous.slice(0, index + 1));
    if (target.kind === 'image') {
      void retryImageJob(target);
      return;
    }
    const hasImages = target.content?.some(part => part.type === 'image_url') ?? false;
    void run(target.question, target.id, hasImages ? target.modelKey : undefined, { content: target.content });
  }

  /** 删除指定轮次及其之后的内容：上下文连续性要求后续轮次一并移除。 */
  function deleteTurn(id: string) {
    const sid = state.sessionId;
    if (!sid) return;
    const currentSession = state.sessions.find(s => s.id === sid);
    if (!currentSession) return;
    const index = currentSession.turns.findIndex(t => t.id === id);
    if (index === -1) return;
    // 该轮（或任一后续轮）正在流式时先中止，避免半截内容残留。
    stop(undefined, { persist: false });
    const remaining = currentSession.turns.slice(0, index);
    updateTurns(() => remaining);
    if (remaining.length === 0) {
      // 删除首问（或唯一轮）即删除全部：标题回默认值。
      updateCurrent({ title: t(DEFAULT_SESSION_TITLE), updatedAt: Date.now() });
    } else {
      // 删除的是非首问轮：首条消息未变，标题保持；仅更新时间戳。
      updateCurrent({ updatedAt: Date.now() });
    }
    // 立即保存截断后的状态，避免删除后马上关页又按防抖把旧轮次写回。
    cancelPersist(sid);
    void persistNow(sid);
  }

  /**
   * 编辑指定轮次的问题：不改动既有轮次，把编辑后的内容作为新提问追加到会话末尾并发送。
   * 历史保持连续，避免删除该轮之后的内容。
   */
  async function editTurn(id: string, newQuestion: string): Promise<boolean> {
    const trimmed = newQuestion.trim();
    if (!trimmed) return false;
    const sid = state.sessionId;
    if (!sid) return false;
    const currentSession = state.sessions.find(s => s.id === sid);
    if (!currentSession) return false;
    // id 只用于确认被编辑的轮次仍然存在（界面数据过期时忽略保存）。
    if (!currentSession.turns.some(turn => turn.id === id)) return false;
    if (streams.has(sid)) {
      set({ notice: t('当前正在回复中，请等回复结束后再编辑。') });
      return false;
    }
    return run(trimmed);
  }

  function switchModel(key: ModelKey) {
    if (key === state.selectedModel) return;
    const model = getModel(key, modelOptions); // 只接受白名单中的模型。
    if (!model.chat_enabled) {
      set({ notice: t('{model} {reason}。', {
        model: model.label,
        reason: getDisabledHint(key, modelOptions) ?? t('暂不可用于对话'),
      }) });
      return;
    }
    stop();
    updateCurrent({ selectedModel: key });
    set({ notice: '' });
  }

  function setAutoFallback(enabled: boolean) {
    set({ autoFallback: enabled });
    persistAutoFallback(enabled);
  }

  /** 拉取服务端模型可用性；失败时保持原值（不阻塞对话）。 */
  async function refreshAvailability(): Promise<void> {
    if (!availabilityURL) return;
    const result = await fetchModelAvailability(availabilityURL);
    set({ availability: result.availability, reachable: result.reachable });
  }

  /** 已恢复但仍在执行的图片任务：轮询状态，直到终态；避免刷新后一直停在 running。 */
  const recoveryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  async function reconcileImageJob(sid: string, jobId: string): Promise<void> {
    if (!imageJobEndpoint || recoveryTimers.has(jobId)) return;
    try {
      const job = await getImageJob(jobId, { endpoint: imageJobEndpoint });
      updateTurnsFor(sid, turns => turns.map(turn => turn.kind === 'image' && turn.jobId === jobId
        ? mergeJobIntoTurn(turn, job)
        : turn));
    } catch (error) {
      // 后端不可达时保留本地状态；明确的任务失效（404/过期）收敛为 failed，允许重试。
      if (!(error instanceof BackendUnreachableError)) {
        updateTurnsFor(sid, turns => turns.map(turn => turn.kind === 'image' && turn.jobId === jobId
          ? settleImageTurn(turn, false, t('图片任务已失效，请重试。'))
          : turn));
      }
      return;
    }
    const current = state.sessions.find(session => session.id === sid)
      ?.turns.find((turn): turn is ImageTurn => turn.kind === 'image' && turn.jobId === jobId);
    if (!current || !isImageTurnActive(current)) return;
    const timer = setTimeout(() => {
      recoveryTimers.delete(jobId);
      void reconcileImageJob(sid, jobId);
    }, 3000);
    recoveryTimers.set(jobId, timer);
  }

  function reconcileImageJobs(): void {
    if (!imageJobEndpoint) return;
    for (const session of state.sessions) {
      for (const turn of session.turns) {
        if (turn.kind === 'image' && isImageTurnActive(turn) && isServerJobId(turn.jobId)) {
          void reconcileImageJob(session.id, turn.jobId);
        }
      }
    }
  }

  /** 初始加载：会话与可用性并行；会话持久化不可用退化为内存单会话。 */
  const init = async () => {
    void refreshAvailability();
    try {
      const list = await persistence.load();
      const restored = list.map(s => ({ ...s, turns: s.turns.map(fromPersisted) }));
      if (restored.length > 0) {
        const initial = (options.initialSessionId && restored.find(s => s.id === options.initialSessionId)) || restored[0];
        set({ sessions: restored, sessionId: initial.id, ready: true, selectedModel: initial.selectedModel });
      } else {
        const fresh = createSession(defaultModel);
        set({ sessions: [fresh], sessionId: fresh.id, ready: true });
      }
    } catch {
      const fresh = createSession(defaultModel);
      set({ sessions: [fresh], sessionId: fresh.id, ready: true });
    }
    // 刷新/多端打开后，继续跟踪服务端仍在执行的图片任务。
    reconcileImageJobs();
  };
  void init();

  const getSnapshot = () => state;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  const api: ChatStore = {
    subscribe,
    getSnapshot,
    getState: () => state,
    get ready() { return state.ready; },
    get sessions() { return state.sessions; },
    get sessionId() { return state.sessionId; },
    get turns() { return state.turns; },
    get isStreaming() { return state.isStreaming; },
    get checking() { return state.checking; },
    get notice() { return state.notice; },
    get selectedModel() { return state.selectedModel; },
    get autoFallback() { return state.autoFallback; },
    get availability() { return state.availability; },
    get reachable() { return state.reachable; },
    get imageEditEnabled() { return state.imageEditEnabled; },
    get unreadIds() { return state.unreadIds; },
    send: (question, modelOverride, sendOptions) => run(question, undefined, modelOverride, sendOptions),
    generateImage,
    editImage,
    stop,
    retry,
    deleteTurn,
    editTurn,
    newSession,
    switchSession,
    renameSession,
    pinSession,
    deleteSession,
    switchModel,
    clear,
    setAutoFallback,
    refreshAvailability,
  };
  return api;
}
