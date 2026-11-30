/**
 * 内置模型标识。消费方的代理应使用相同的标识。
 * - chat_enabled 为 false 的模型不参与文本会话；低层图片调用按模型能力判断。
 */
export type ModelKey =
  | 'zhipu' | 'xing' | 'glm_z1_9b' | 'qwen' | 'deepseek_r1_8b'
  | 'qwen3_5_4b' | 'paddle_ocr_vl' | 'deepseek_ocr' | 'hunyuan_mt';

/** 平台标识：智谱 / 硅基流动。 */
export type Provider = 'zhipu' | 'siliconflow';

/** 对话消息。 */
export type Msg = { role: 'user' | 'assistant' | 'system'; content: string };

/** 模型能力声明；调用方据此选择模型，业务路由由调用方决定。 */
export type ModelCapability = 'text' | 'image' | 'ocr';
export type TextContentPart = { type: 'text'; text: string };
/** 图片由调用方准备：公网 HTTP(S) URL 或完整 data:image/...;base64,... URL。 */
export type ImageContentPart = {
  type: 'image_url';
  image_url: { url: string; detail?: 'auto' | 'low' | 'high' };
};
/** 文档引用由服务端解析为模型文本；公共包不负责上传、存储或 PDF 解析。 */
export type DocumentContentPart = {
  type: 'document';
  document: { url: string; name: string };
};
export type ImageMessage = {
  role: 'user';
  content: (TextContentPart | ImageContentPart | DocumentContentPart)[];
};
/** 文本与多模态消息共用的模型协议。 */
export type ChatMessage = Msg | ImageMessage;

/**
 * 服务端在对话内生成的图片（画图意图）。
 * url 是本服务的稳定地址；name/size/width/height 用于展示与下载。
 */
export interface GeneratedImage {
  url: string;
  name: string;
  size?: number;
  width?: number;
  height?: number;
}
export interface ChatSendOptions {
  /** 调用方准备的完整 user 内容；不传时沿用 question 字符串。 */
  content?: ImageMessage['content'];
  /** 显式图片操作（如 UI 的「重新生成 / 基于此图修改」）；不经过自然语言路由。 */
  image?: ImageJobRequest;
}

/**
 * 生成参数：temperature 控制发散程度，maxTokens 限制单轮输出长度。
 * 字段缺省时使用平台默认值；取值范围与服务端 `/api/chat` 校验一致。
 */
export interface GenerationParams {
  temperature?: number;
  maxTokens?: number;
}

export const MIN_TEMPERATURE = 0;
export const MAX_TEMPERATURE = 2;
export const MIN_OUTPUT_TOKENS = 128;
export const MAX_OUTPUT_TOKENS = 8192;

/** 任务类型（用于专项路由、备用链选择与信息型降级）。 */
export type TaskType = 'math' | 'multilingual' | 'general' | 'inform' | 'translate';

/** 读取环境变量的注入函数（替代 import.meta.env / process.env，由调用方提供）。 */
export type GetEnv = (key: string) => string | undefined;

/** 限流重试的 UI 状态。 */
export type ChatRetryState = {
  phase: 'waiting' | 'retrying';
  attempt: number;
  maxRetries: number;
  remainingSeconds: number;
};

/** 检索来源：服务端知识库/文档检索返回的引用片段，字段由调用方按需解释。 */
export interface RetrievalSource {
  /** 来源标识（如知识库 ID、文档 ID）。 */
  id?: string;
  documentId?: string;
  documentName?: string;
  headingPath?: string;
  location?: string;
  page?: number;
  score?: number;
  text?: string;
  [key: string]: unknown;
}

/** 联网搜索来源：与知识库来源分开，字段是标题/链接/站点，不是文档与相似度。 */
export interface RetrievalWebSource {
  title: string;
  url: string;
  site?: string;
  date?: string;
}

/** 检索结果：mode 由服务端决定（如严格/混合/通用/联网），前端用于展示徽标与来源。 */
export interface RetrievalInfo {
  mode: string;
  sources: RetrievalSource[];
  /** 本轮联网搜索的来源；仅开启联网且搜到结果时存在。 */
  webSources?: RetrievalWebSource[];
  /** 本轮为什么没用上知识库或联网（如检索超时后降级）；为空表示正常。 */
  notice?: string;
}

/** 忠实度质检发现的无依据表述（sentence 为答案原文中的句子）。 */
export interface FaithfulnessIssue {
  sentence: string;
  reason?: string;
}

/**
 * 忠于资料的质检结果（仅严格知识库模式产生）：
 * - passed：全部表述有资料依据；
 * - regenerated：发现无依据内容，已按资料重生成并替换正文；
 * - failed：发现无依据内容，但重生成失败（保留原回答）；
 * - skipped：未执行质检（关闭、模型不可用或质检服务异常）。
 */
export interface FaithfulnessInfo {
  status: 'passed' | 'regenerated' | 'failed' | 'skipped';
  issues?: FaithfulnessIssue[];
  reason?: string;
}

/** 生图任务状态：失败/取消/中断都是可重试的终态，不再伪装成聊天失败。 */
export type ImageJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled' | 'interrupted';

/** 图片资产：不可变产物，追问/编辑只通过 id 引用，不从文案里猜「上一张」。 */
export interface ImageAsset {
  id: string;
  url: string;
  name?: string;
  size?: number;
  width?: number;
  height?: number;
  model?: string;
  seed?: number;
  parentAssetId?: string;
  createdAt: number;
}

export interface ImageJobError {
  message: string;
  /** 限流时的建议等待秒数；前端展示倒计时后可重试。 */
  retryAfterSeconds?: number;
}

export type ImageOperation = 'generate' | 'edit';

/** 服务端下发的任务快照：客户端只依赖这个结构，不再从 SSE 文案推断状态。 */
export interface ImageJobSnapshot {
  id: string;
  turnId?: string;
  operation: ImageOperation;
  status: ImageJobStatus;
  assets?: ImageAsset[];
  modelLabel?: string;
  resolvedPrompt?: string;
  /** 图片任务降级标记：prompt_only 表示没有图片编辑模型，基于参考提示词重绘。 */
  degraded?: string;
  referenceAssetId?: string;
  error?: ImageJobError;
  attempts?: number;
  createdAt?: number;
  updatedAt?: number;
  completedAt?: number;
}

/** 显式图片操作：UI 的「重新生成 / 基于此图修改」直接构造它，不经过自然语言路由。 */
export interface ImageJobRequest {
  operation: ImageOperation;
  instruction: string;
  referenceAssetId?: string;
  /** 重试已有任务时使用；与 operation/instruction 互斥。 */
  retryJobId?: string;
  /** 幂等键：重复提交同一操作不会生成多张图。 */
  clientRequestId?: string;
}

/** 客户端带给服务端路由的结构化图片状态；不依赖文本历史回扫。 */
export interface ImageSessionState {
  jobId: string;
  status: ImageJobStatus;
  operation: ImageOperation;
  resolvedPrompt?: string;
  assetId?: string;
}

/** 显式 UI 操作：按钮直接产生任务，不经过自然语言路由。 */
export type ChatActionKind = 'regenerate_image' | 'edit_image' | 'continue_text';

export interface ChatAction {
  kind: ChatActionKind;
  /** 关联的图片任务；用于重新生成或定位参考图。 */
  jobId?: string;
  /** edit_image 时的参考资产 id。 */
  assetId?: string;
  /** regenerate_image 时使用的完整画面描述。 */
  prompt?: string;
}

/** 文本轮（tagged union 的一半）。 */
export interface TextTurn {
  kind: 'text';
  id: string;
  question: string;
  content?: ImageMessage['content'];
  answer: string;
  status: 'streaming' | 'complete' | 'stopped' | 'error';
  error?: string;
  retryState?: ChatRetryState;
  modelKey?: ModelKey;
  /** 本地系统消息（如图片会话澄清）的展示名；普通模型回答不设置。 */
  modelLabel?: string;
  /** 图片会话澄清等场景的结构化操作按钮；普通回答不设置。 */
  actions?: ChatAction[];
  /** 本轮回答使用的检索结果（知识库模式与来源）；无检索时不存在。 */
  retrieval?: RetrievalInfo;
  /** 本轮忠实度质检结果；仅严格知识库模式且服务端执行了质检时存在。 */
  faithfulness?: FaithfulnessInfo;
  /** 本轮是否因限流自动切换过模型（回答实际由 modelKey 对应模型生成）。 */
  autoSwitched?: boolean;
  /** 自动切换前的原模型标签（限流切换 / 信息型降级时记录，用于在问答之间展示「模型已从 X 更改为 Y」分隔线）。 */
  switchedFrom?: string;
  /** 模型思考过程（仅平台返回 reasoning 字段时存在；不参与多轮上下文）。 */
  reasoning?: string;
  /** 提问时间（毫秒时间戳）。 */
  questionAt: number;
  /** 回复开始时间（收到首个流式内容的时间；未收到回复的轮次无此字段）。 */
  answerAt?: number;
}

/** 图片轮（tagged union 的另一半）：状态、引用与产物都是结构化字段。 */
export interface ImageTurn {
  kind: 'image';
  id: string;
  question: string;
  jobId: string;
  operation: ImageOperation;
  status: ImageJobStatus;
  assets: ImageAsset[];
  modelLabel?: string;
  /** 最终提示词：重试与审计使用，不再重新猜。 */
  resolvedPrompt?: string;
  /** prompt_only：没有图片编辑模型，按参考提示词重绘而非像素级编辑。 */
  degraded?: string;
  referenceAssetId?: string;
  referenceTurnId?: string;
  error?: ImageJobError;
  /** 重试来源 jobId；job 被复用时不设置。 */
  retryOf?: string;
  /** 提问时间（毫秒时间戳）。 */
  questionAt: number;
  /** 首次收到任务/产物事件的时间。 */
  answerAt?: number;
  createdAt: number;
  completedAt?: number;
}

export type ChatTurn = TextTurn | ImageTurn;

/** 兼容旧命名：会话与 UI 统一使用 ChatTurn。 */
export type IChatTurn = ChatTurn;

/** 持久化轮次：剔除流式中的瞬时字段（streaming 状态、retryState）。 */
export type PersistedTurnStatus = 'complete' | 'stopped' | 'error';

/**
 * 磁盘格式（v1/v2 兼容）：
 * - v1 文本轮没有 kind；v1 画图轮是 kind=image + images；
 * - v2 文本轮 kind=text，图片轮 kind=image + jobId/operation/status/assets。
 * 读取时由 store.fromPersisted 归一化，写入时由 session-export.serializeTurn 生成 v2。
 */
export interface PersistedTurn {
  kind?: 'text' | 'image';
  id: string;
  question: string;
  content?: ImageMessage['content'];
  answer?: string;
  status: PersistedTurnStatus | ImageJobStatus;
  error?: string | ImageJobError;
  modelKey?: ModelKey;
  modelLabel?: string;
  /** 图片会话澄清等结构化操作按钮；刷新后仍可点击。 */
  actions?: ChatAction[];
  autoSwitched?: boolean;
  /** 同 TextTurn.retrieval：持久化后刷新仍能展示模式与来源。 */
  retrieval?: RetrievalInfo;
  /** 同 TextTurn.faithfulness：持久化后刷新仍能展示质检结果。 */
  faithfulness?: FaithfulnessInfo;
  /** 同 TextTurn.switchedFrom：自动切换前的原模型标签。 */
  switchedFrom?: string;
  reasoning?: string;
  jobId?: string;
  operation?: ImageOperation;
  referenceAssetId?: string;
  referenceTurnId?: string;
  resolvedPrompt?: string;
  /** 同 ImageTurn.degraded：prompt_only 降级标记。 */
  degraded?: string;
  assets?: ImageAsset[];
  retryOf?: string;
  /** v1 画图轮产物；读取时映射为 ImageAsset。 */
  images?: GeneratedImage[];
  /** 提问时间（毫秒时间戳）。 */
  questionAt?: number;
  /** 回复开始时间（收到首个流式内容的时间；未收到回复的轮次无此字段）。 */
  answerAt?: number;
  createdAt?: number;
  completedAt?: number;
}

export interface StoredSession {
  id: string;
  /** 会话标题：首条用户消息截断（无消息时用 '新对话'）。 */
  title: string;
  createdAt: number;
  updatedAt: number;
  selectedModel: ModelKey;
  /** 是否置顶；旧数据缺省为 false。 */
  pinned?: boolean;
  /** 存储结构版本：缺省为 v1，新写入为 2。 */
  schemaVersion?: 1 | 2;
  turns: PersistedTurn[];
}

/**
 * 会话持久化适配器：store 只认这三个动作，具体存哪里由调用方注入
 * （服务端 `/api/sessions`、浏览器 IndexedDB、或两者组合的离线兜底）。
 */
export interface TurnPersistence {
  load(): Promise<StoredSession[]>;
  save(session: StoredSession): Promise<void>;
  delete(id: string): Promise<void>;
}

/** 内存实现：默认值，不做任何持久化（刷新即丢，适合一次性的嵌入场景）。 */
export const memoryPersistence: TurnPersistence = {
  load: async () => [],
  save: async () => {},
  delete: async () => {},
};
