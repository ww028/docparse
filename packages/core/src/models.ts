import type { GetEnv, ModelCapability, ModelKey, Provider } from './types.js';
import { getChatTransport } from './transport.js';
import { t } from './i18n.js';

/**
 * 内置模型配置，不读取环境变量。
 * baseURL 为平台完整入口；key 由调用方通过 getEnv / apiKey 注入，包内绝不内置。
 * 可通过 modelOptions 传入自定义白名单覆盖默认值。
 *
 * `chat_enabled` 控制文本会话 store / UI 和备用链；低层 chat 的图片输入由 capabilities 判断。
 */
export const DEFAULT_MODEL_OPTIONS = [
  {
    key: 'zhipu',
    provider: 'zhipu',
    label: 'GLM-4.7-Flash',
    providerLabel: '智谱',
    model: 'glm-4.7-flash',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    keyEnv: 'ZHIPU_API_KEY',
    description: '商用旗舰 · 200K 上下文 · Tools 工具调用',
    contextWindow: 200_000,
    chat_enabled: true,
    tags: ['商用旗舰', '200K 上下文', 'Tools 工具调用', '通用助手', '付费'],
    points: [
      '智谱 GLM 商用旗舰系列 Flash 版本，综合能力与稳定性最高',
      '200K 长上下文，支持长文档与多轮对话',
      '原生支持 Tools 工具调用，函数调用成熟可靠',
      '付费模型，主问答链路主力，承担复杂问答与兜底',
    ],
  },
  {
    key: 'xing',
    provider: 'siliconflow',
    label: 'Xing4.0-29B',
    providerLabel: '硅基流动',
    model: 'XingChenAGI/Xing4.0-29B',
    baseURL: 'https://api.siliconflow.cn/v1',
    keyEnv: 'SILICONFLOW_API_KEY',
    description: '29B MoE · 4B 激活 · 256K 上下文',
    contextWindow: 262_144,
    chat_enabled: true,
    tags: ['29B MoE', '4B 激活', '256K 上下文', 'Tools', 'Free'],
    points: [
      'MoE 架构，总参数 29B、单次激活 4B，兼顾能力与响应速度',
      '原生 256K 上下文，外推可达 512K，适合长文本处理',
      '支持 Tools 工具调用，具备复杂推理与长程任务执行能力',
      '免费模型，作为长上下文兜底（推理模型，首字较慢）',
    ],
  },
  {
    key: 'glm_z1_9b',
    provider: 'siliconflow',
    label: 'GLM-Z1-9B-0414',
    providerLabel: '硅基流动',
    model: 'THUDM/GLM-Z1-9B-0414',
    baseURL: 'https://api.siliconflow.cn/v1',
    keyEnv: 'SILICONFLOW_API_KEY',
    description: '9B 开源 · 128K 上下文 · 工具型降级',
    contextWindow: 131_072,
    chat_enabled: true,
    tags: ['9B 开源', '128K 上下文', 'Tools', 'RAG', 'Free'],
    points: [
      'GLM 系列 90 亿参数小模型，同规格开源模型中性能领先',
      '数学推理与通用任务表现出色，效率与效果平衡',
      '支持 Tools 工具调用、长文本处理与 RAG',
      '适合资源受限场景的轻量级部署，定位工具型降级',
    ],
  },
  {
    key: 'qwen',
    provider: 'siliconflow',
    label: 'Qwen2.5-7B-Instruct',
    providerLabel: '硅基流动',
    model: 'Qwen/Qwen2.5-7B-Instruct',
    baseURL: 'https://api.siliconflow.cn/v1',
    keyEnv: 'SILICONFLOW_API_KEY',
    description: '7B 开源 · 32K 上下文 · 兜底',
    contextWindow: 32_768,
    chat_enabled: true,
    tags: ['7B 开源', '32K 上下文', '29+ 语言', 'JSON 输出', 'Free'],
    points: [
      '阿里开源 7B 模型，编码与数学能力显著改进',
      '支持 29+ 种语言（含中英文），多语言任务表现均衡',
      '指令跟随与 JSON 结构化输出显著提升',
      '轻量可本地部署，成本低，适合通用助手与文案创作',
    ],
  },
  {
    key: 'deepseek_r1_8b',
    provider: 'siliconflow',
    label: 'DeepSeek-R1-0528-Qwen3-8B',
    providerLabel: '硅基流动',
    model: 'deepseek-ai/DeepSeek-R1-0528-Qwen3-8B',
    baseURL: 'https://api.siliconflow.cn/v1',
    keyEnv: 'SILICONFLOW_API_KEY',
    description: '8B 推理模型 · 128K 上下文 · 数学/逻辑专项',
    contextWindow: 131_072,
    chat_enabled: true,
    tags: ['8B 开源', '128K 上下文', '推理模型', '数学推理', 'Free'],
    points: [
      '由 DeepSeek-R1-0528 蒸馏思维链到 Qwen3 8B 获得',
      '开源模型中达到 SOTA，AIME 2024 超越 Qwen3 8B 10%',
      '数学推理、编程与通用逻辑基准表现出色',
      '适合数学、编程、逻辑推理专项任务',
    ],
  },
  {
    key: 'qwen3_5_4b',
    capabilities: ['text', 'image'],
    provider: 'siliconflow',
    label: 'Qwen3.5-4B',
    providerLabel: '硅基流动',
    model: 'Qwen/Qwen3.5-4B',
    baseURL: 'https://api.siliconflow.cn/v1',
    keyEnv: 'SILICONFLOW_API_KEY',
    description: '4B 多模态 · 256K 上下文 · 图片/视频理解',
    contextWindow: 262_144,
    chat_enabled: false,
    disabled_hint: '支持低层图片调用，文本会话暂不开放此模型',
    tags: ['4B 开源', '256K 上下文', '多模态', 'Tools', 'Free'],
    points: [
      'Qwen3.5 系列最轻量 Dense 模型，原生支持文/图/视频理解',
      '原生 256K 上下文，可扩展至约 100 万 token',
      '默认思考模式，支持工具调用，覆盖 201 种语言',
      '同规模指标超越 GPT-5-Nano 与 Gemini-2.5-Flash-Lite',
    ],
  },
  {
    key: 'paddle_ocr_vl',
    capabilities: ['image', 'ocr'],
    provider: 'siliconflow',
    label: 'PaddleOCR-VL-1.5',
    providerLabel: '硅基流动',
    model: 'PaddlePaddle/PaddleOCR-VL-1.5',
    baseURL: 'https://api.siliconflow.cn/v1',
    keyEnv: 'SILICONFLOW_API_KEY',
    description: '0.9B 视觉 OCR · 文档解析 · 印章识别',
    contextWindow: 32_768,
    chat_enabled: false,
    disabled_hint: '支持低层 OCR 调用，需要调用方提供图片',
    tags: ['0.9B 开源', '视觉 OCR', '文档解析', '印章识别', 'Free'],
    points: [
      'OmniDocBench v1.5 精度 94.5%，保持 SOTA',
      '支持文档元素异形框定位，扫描/倾斜/屏幕拍摄表现稳定',
      '集成印章识别与文本检测识别，关键指标领先',
      '适合复杂版面文档解析与入库',
    ],
  },
  {
    key: 'deepseek_ocr',
    capabilities: ['image', 'ocr'],
    provider: 'siliconflow',
    label: 'DeepSeek-OCR',
    providerLabel: '硅基流动',
    model: 'deepseek-ai/DeepSeek-OCR',
    baseURL: 'https://api.siliconflow.cn/v1',
    keyEnv: 'SILICONFLOW_API_KEY',
    description: '3B 视觉 OCR · 文档转 Markdown',
    contextWindow: 8_192,
    chat_enabled: false,
    disabled_hint: '支持低层 OCR 调用，需要调用方提供图片',
    tags: ['3B 开源', '8K 上下文', '视觉 OCR', 'Markdown', '限免'],
    points: [
      'DeepSeek 推出的视觉语言模型，专注 OCR 与上下文光学压缩',
      '高效处理文档并转换为 Markdown 等结构化文本',
      '探索从图像中压缩上下文信息的边界',
      '适合文档结构化提取与 Markdown 转换',
    ],
  },
  {
    key: 'hunyuan_mt',
    provider: 'siliconflow',
    label: 'Hunyuan-MT-7B',
    providerLabel: '硅基流动',
    model: 'tencent/Hunyuan-MT-7B',
    baseURL: 'https://api.siliconflow.cn/v1',
    keyEnv: 'SILICONFLOW_API_KEY',
    description: '7B 翻译模型 · 32K 上下文 · 33 语言',
    contextWindow: 32_768,
    chat_enabled: true,
    tags: ['7B 开源', '32K 上下文', '内容翻译', '33 语言', '限免'],
    points: [
      '腾讯混元 70 亿参数轻量翻译模型',
      '支持 33 种语言及 5 种中国少数民族语言互译',
      'WMT25 参与 31 个类别获 30 个第一',
      '计算效率高、易部署，适合多语言翻译场景',
    ],
  },
] as const;

/** 调用方可以覆盖模型 ID、地址及能力，不受内置配置的字面量类型限制。 */
export interface ModelOption {
  key: ModelKey;
  provider: Provider;
  label: string;
  providerLabel: string;
  model: string;
  baseURL: string;
  keyEnv: string;
  description: string;
  contextWindow: number;
  chat_enabled: boolean;
  disabled_hint?: string;
  capabilities?: readonly ModelCapability[];
  tags: readonly string[];
  points: readonly string[];
}
export type ModelOptions = readonly ModelOption[];

export function getModel(key: ModelKey, options: ModelOptions = DEFAULT_MODEL_OPTIONS): ModelOption {
  const model = options.find(item => item.key === key);
  if (!model) throw new Error(t('未识别的模型，请从模型列表重新选择。'));
  return model;
}

/** 旧配置未声明能力时按文本模型处理；不依赖具体模型 key。 */
export function getModelCapabilities(key: ModelKey, options: ModelOptions = DEFAULT_MODEL_OPTIONS): readonly ModelCapability[] {
  const model = getModel(key, options);
  return model.capabilities ?? ['text'];
}

/** 是否允许用于文本对话（视觉 / OCR / 多模态模型在功能接入前为 false）。 */
export function isChatEnabled(key: ModelKey, options: ModelOptions = DEFAULT_MODEL_OPTIONS): boolean {
  return getModel(key, options).chat_enabled;
}

/** 读取 `disabled_hint`（chat_enabled 为 false 时的原因），没有则返回 undefined。 */
export function getDisabledHint(key: ModelKey, options: ModelOptions = DEFAULT_MODEL_OPTIONS): string | undefined {
  const model = getModel(key, options);
  return model.chat_enabled || !model.disabled_hint ? undefined : t(model.disabled_hint);
}

/** 从调用方注入的环境读取 key（浏览器可传 import.meta.env，Node 可传 process.env 的包装）。 */
export function getModelKey(key: ModelKey, getEnv: GetEnv, options: ModelOptions = DEFAULT_MODEL_OPTIONS): string {
  return getEnv(getModel(key, options).keyEnv)?.trim() || '';
}

export function isModelConfigured(key: ModelKey, getEnv: GetEnv, options: ModelOptions = DEFAULT_MODEL_OPTIONS): boolean {
  return Boolean(getModelKey(key, getEnv, options));
}

/** 各模型在服务端是否已配置 API key；keys 与 `ModelKey` 一致。 */
export type ModelAvailability = Record<ModelKey, boolean>;

/** 后端不可用时按「全部可用」降级，实际请求会由后端返回明确错误。 */
export const ASSUMED_AVAILABLE: ModelAvailability = {
  zhipu: true,
  xing: true,
  glm_z1_9b: true,
  qwen: true,
  deepseek_r1_8b: true,
  qwen3_5_4b: true,
  paddle_ocr_vl: true,
  deepseek_ocr: true,
  hunyuan_mt: true,
};

export type ModelAvailabilityState = {
  availability: ModelAvailability;
  /** 后端 `/api/models` 是否可达；false 时界面上提示启动后端。 */
  reachable: boolean;
};

/**
 * 读取服务端模型可用性（GET /api/models）。
 * key 只存在于服务端环境变量，前端无法也不应自行判断是否配置。
 * 拉取失败不抛错：返回「全部可用 + reachable=false」，由具体请求给出真实错误。
 */
export async function fetchModelAvailability(
  url = '/api/models',
  signal?: AbortSignal,
): Promise<ModelAvailabilityState> {
  try {
    const resp = await getChatTransport().request({ url, method: 'GET', headers: { Accept: 'application/json' }, signal });
    if (!resp.ok) return { availability: ASSUMED_AVAILABLE, reachable: resp.status < 500 };
    const body = await resp.json() as { models?: { key?: string; available?: boolean }[] };
    const list = Array.isArray(body.models) ? body.models : [];
    if (!list.length) return { availability: ASSUMED_AVAILABLE, reachable: true };
    const availability: ModelAvailability = {
      zhipu: false,
      xing: false,
      glm_z1_9b: false,
      qwen: false,
      deepseek_r1_8b: false,
      qwen3_5_4b: false,
      paddle_ocr_vl: false,
      deepseek_ocr: false,
      hunyuan_mt: false,
    };
    for (const item of list) {
      if (!item || typeof item.key !== 'string') continue;
      if (item.key in availability) availability[item.key as ModelKey] = item.available !== false;
    }
    return { availability, reachable: true };
  } catch {
    // 网络失败或后端未启动：不阻塞界面，具体错误在发送时由后端/网络层给出。
    return { availability: ASSUMED_AVAILABLE, reachable: false };
  }
}

export type { ModelKey, Provider };
