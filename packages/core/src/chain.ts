import { getModel, isChatEnabled, type ModelAvailability, type ModelOptions } from './models.js';
import { detectTaskType } from './task-detect.js';
import { mergeAdjacentUserMessages, userMessage } from './messages.js';
import { SUPPORTED_LOCALES, t, translateFor } from './i18n.js';
import type { ChatMessage, ChatTurn, ImageTurn, ModelKey, Msg, TaskType } from './types.js';

/** 默认会话标题的中文原文（同时作为词表 key）。 */
export const DEFAULT_SESSION_TITLE = '新对话';

/** 是否为某个语言下的默认标题（切换语言后旧标题也应被识别）。 */
export function isDefaultSessionTitle(title: string): boolean {
  return SUPPORTED_LOCALES.some(locale => title === translateFor(locale, DEFAULT_SESSION_TITLE));
}

/** 会话标题：首条用户消息前 30 字，超出加省略号。 */
export function titleFor(question: string): string {
  const trimmed = question.trim();
  if (!trimmed) return t(DEFAULT_SESSION_TITLE);
  return trimmed.length > 30 ? `${trimmed.slice(0, 30)}…` : trimmed;
}

/**
 * 主问答链路（failover 顺序）：
 * 付费主力 GLM-4.7-Flash → 工具型轻量 GLM-Z1-9B → 兜底 Qwen2.5-7B（32K，靠逐候选截断保护）
 * → 长上下文救火 Xing4.0-29B。
 *
 * **Xing 必须排在最后**：它是推理模型，实测限流切换过去后 119 秒仍在吐 reasoning、一个正文字都没有，
 * 用户等于干等；而空转超时对「有帧在流」不生效（reasoning 帧也算活动）。它只在前面几档
 * 全部失败、或内容超出 32K 窗口时才作为长上下文兜底出场。
 */
export const main_failover_chain: readonly ModelKey[] = ['zhipu', 'glm_z1_9b', 'qwen', 'xing'];

/** 专项路由：按任务类型主动使用专用模型（数学/逻辑 → 推理模型；翻译 → 翻译模型）。 */
export const specialty_routes: ReadonlyArray<{ task: TaskType; model: ModelKey }> = [
  { task: 'math', model: 'deepseek_r1_8b' },
  { task: 'translate', model: 'hunyuan_mt' },
];

export function specialty_route_for(task: TaskType): ModelKey | null {
  return specialty_routes.find(route => route.task === task)?.model ?? null;
}

/** 本轮可用的模型：服务端已配置 key，且前端标记为可对话（视觉/OCR 模型待功能接入）。 */
export function canUseModel(
  key: ModelKey,
  availability: ModelAvailability,
  options?: ModelOptions,
): boolean {
  return Boolean(availability[key]) && isChatEnabled(key, options);
}

/**
 * 构建尝试链（按能力排序）：
 * 1. 专项任务先试专用模型（数学/逻辑 → DeepSeek-R1-8B，翻译 → Hunyuan-MT-7B）；
 * 2. 其次是用户当前所选模型（不越过用户选择强行改答案）；
 * 3. 最后按 `main_failover_chain` 依次兜底，已试过的自动去重。
 * 不可用（未配 key / 暂未开放对话）的模型直接跳过；`autoFallback` 为 false 时只保留当前模型。
 */
export function buildChain(
  selected: ModelKey,
  question: string,
  availability: ModelAvailability,
  autoFallback = true,
  options?: ModelOptions,
): ModelKey[] {
  if (!autoFallback) return [selected];
  const route = specialty_route_for(detectTaskType(question));
  const order: ModelKey[] = [...(route ? [route] : []), selected, ...main_failover_chain];
  const chain: ModelKey[] = [];
  for (const key of order) {
    if (chain.includes(key)) continue;
    if (key !== selected && !canUseModel(key, availability, options)) continue;
    chain.push(key);
  }
  return chain;
}

/** 裸“继续”指令：整句只有继续/接着等，避免把“继续讲讲科比”误判成继续。 */
const CONTINUATION_PROMPTS = new Set([
  '继续', '接着', '继续吧', '接着吧', '继续回答', '接着说', '继续生成', '接着生成', '续写', '然后呢', '接着呢',
  'continue', 'goon', 'keepgoing', 'resume',
]);

/** 判断一条输入是否只是“继续上一问”的指令（忽略空白与标点）。 */
export function isBareContinuation(question: string): boolean {
  const normalized = question
    .trim()
    .toLowerCase()
    .replace(/[\s。，、！？；：,.!?;:~～…“”"‘’'（）()「」『』]+/g, '');
  return CONTINUATION_PROMPTS.has(normalized);
}

export interface HistoryOptions {
  /** 正在重新生成、应排除的轮次 id。 */
  retryId?: string;
  /** 当前待发送的输入：只有它是“继续”类指令时，才带上最后一组待回答提问。 */
  currentQuestion?: string;
}

/** 图片任务是否仍在进行（排队或生成中）。 */
export function isImageTurnActive(turn: ChatTurn): boolean {
  return turn.kind === 'image' && (turn.status === 'queued' || turn.status === 'running');
}

/** 轮次是否仍在进行：文本按 streaming，图片按 queued/running。 */
export function isTurnActive(turn: ChatTurn): boolean {
  return turn.kind === 'text' ? turn.status === 'streaming' : isImageTurnActive(turn);
}

/** 图片任务是否已有终态（成功/失败/取消/中断）。 */
export function isImageTurnTerminal(turn: ImageTurn): boolean {
  return !isImageTurnActive(turn);
}

/** 图片轮进入文本历史的摘要：只写一句最近画面，不暴露占位文案，也不参与图片路由。 */
export function imageTurnSummary(turn: ImageTurn): string {
  return (turn.resolvedPrompt || turn.question).trim();
}

/**
 * 最近一次成功图片的画面摘要。
 * 摘要由调用方并入首条 system 消息：上游只接受开头唯一一条 system，
 * 不能把摘要作为第二条 system 追加到历史末尾。
 */
export function imageHistorySummary(turns: ChatTurn[]): string {
  const start = Math.max(0, turns.length - 4);
  let latest = '';
  for (let i = start; i < turns.length; i++) {
    const turn = turns[i];
    if (turn.kind === 'image' && turn.status === 'succeeded' && turn.assets.length > 0) {
      latest = imageTurnSummary(turn);
    }
  }
  return latest;
}

/**
 * 轮次 → 多轮上下文：
 * - 只有 TextTurn 按 user/assistant 展开；图片轮不再用「（图片已生成）」占位，
 *   也不作为 user/assistant 消息进入文本历史（摘要由 imageHistorySummary 提供）；
 * - 空正文文本轮按“待回答线程”分组，只有当前输入是裸“继续”指令时才带上最后一组，
 *   否则视为已被新提问作废，避免中断的提问无限累积；
 * - 空 assistant 不发送，连续 user 消息合并，保证角色交替。
 * `retryId` 对应的轮次正在被重新生成覆盖，不进入历史。
 */
export function getHistoryMessages(turns: ChatTurn[], options: HistoryOptions = {}): ChatMessage[] {
  const { retryId, currentQuestion = '' } = options;
  const kept: ChatTurn[] = [];
  // 最近一组未回答提问：普通提问开启新的一组，后续裸“继续”并入同一组。
  let pending: ChatTurn[] = [];
  for (const turn of turns) {
    if (isTurnActive(turn) || turn.id === retryId) continue;
    if (turn.kind === 'image') continue;
    if (turn.answer.trim()) {
      // 有正文的“继续”轮是上一组待回答提问的回答：先把原提问并回历史，再结束 pending。
      if (isBareContinuation(turn.question) && pending.length > 0) kept.push(...pending);
      kept.push(turn);
      pending = [];
      continue;
    }
    if (isBareContinuation(turn.question) && pending.length > 0) pending.push(turn);
    else pending = [turn];
  }
  // 当前输入不是继续：上一组待回答提问视为已作废（编辑或直接换新问题都属于这种情况）。
  if (pending.length > 0 && isBareContinuation(currentQuestion)) kept.push(...pending);
  const messages = kept.flatMap<ChatMessage>(turn => {
    const text = turn as Extract<ChatTurn, { kind: 'text' }>;
    const pair: ChatMessage[] = [userMessage(text.content ?? text.question)];
    if (text.answer.trim()) pair.push({ role: 'assistant', content: text.answer });
    return pair;
  });
  return mergeAdjacentUserMessages(messages);
}

export const SYSTEM_MESSAGE: Msg = { role: 'system', content: '你是一个严谨的助手，用中文回答。' };

/** 默认系统提示词：跟随当前语言；调用方自定义提示词时不应使用。 */
export function getDefaultSystemPrompt(): string {
  return t(SYSTEM_MESSAGE.content);
}

/** 便捷函数：从 ModelKey 取模型展示信息（供 UI 层使用，与 store 解耦）。 */
export function describeModel(key: ModelKey, options?: ModelOptions) {
  return getModel(key, options);
}
