import type { ChatMessage, DocumentContentPart, ImageMessage } from './types.js';
import { mergeAdjacentUserMessages, userMessage } from './messages.js';
import { getDefaultSystemPrompt } from './chain.js';
import { t } from './i18n.js';

/**
 * 粗略估算一段文本的 token 数：
 * 中文/全角字符约 1 token，其余字符约 4 字符 1 token。
 * 仅用于上下文占用占比与自动截断判断，不代表平台真实 tokenizer 精确值。
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3000 && code <= 0x30ff) || (code >= 0xff00 && code <= 0xffef)) cjk++;
  }
  return Math.ceil(cjk + (text.length - cjk) / 4);
}

/** 估算整组消息的 token 数（每条消息加固定开销近似）。 */
export function estimateMessagesTokens(messages: ChatMessage[]): number {
  return messages.reduce((sum, m) => sum + (typeof m.content === 'string'
    ? estimateTokens(m.content)
    : m.content.reduce((total, part) => total + (part.type === 'text' ? estimateTokens(part.text) : part.type === 'document' ? 128 : 1024), 0)) + 4, 0);
}

/** 自动截断：保留 system 与最新一条 user，从最旧对话对开始丢弃，直到估算占用不超窗口（留 5% 安全余量）。 */
export function truncateMessages(messages: ChatMessage[], limit: number): { messages: ChatMessage[]; droppedTurns: number } {
  const safeLimit = limit * 0.95;
  if (estimateMessagesTokens(messages) <= safeLimit) return { messages, droppedTurns: 0 };
  const system = messages[0];
  let lastUser = messages[messages.length - 1];
  // 丢弃旧轮次时保留会话文档引用，解析内容仍由服务端按本轮问题选取。
  const references = new Map<string, DocumentContentPart>();
  for (const message of messages) {
    if (typeof message.content !== 'string') {
      for (const part of message.content) if (part.type === 'document') references.set(part.document.url, part);
    }
  }
  if (references.size && lastUser.role === 'user') {
    const content = typeof lastUser.content === 'string' ? [{ type: 'text' as const, text: lastUser.content }] : lastUser.content.filter(part => part.type !== 'document');
    lastUser = userMessage([...references.values(), ...content]);
  }
  const head = messages.slice(1, -1);
  let dropped = 0;
  while (head.length >= 2 && estimateMessagesTokens([system, ...head, lastUser]) > safeLimit) {
    head.splice(0, 2);
    dropped++;
  }
  if (estimateMessagesTokens([system, ...head, lastUser]) > safeLimit) {
    throw new Error(t('当前内容已超过模型上下文上限（约 {limit} tokens），请精简内容或开启新对话。', {
      limit: limit.toLocaleString(),
    }));
  }
  return { messages: [system, ...head, lastUser], droppedTurns: dropped };
}

export interface ContextUsage {
  used: number;
  limit: number;
  ratio: number;
  exceeds: boolean;
}

/**
 * 计算「历史 + 当前输入」的上下文占用情况（含 system prompt 与消息开销）。
 * history 由 `getHistoryMessages` 生成，与真正发送的消息保持一致。
 */
export function buildContextUsage(history: ChatMessage[], draft: string, limit: number, content?: ImageMessage['content']): ContextUsage {
  const messages = mergeAdjacentUserMessages([
    { role: 'system', content: getDefaultSystemPrompt() },
    ...history,
    userMessage(content ?? draft),
  ]);
  const used = estimateMessagesTokens(messages);
  const ratio = limit > 0 ? Math.min(1, used / limit) : 1;
  return { used, limit, ratio, exceeds: used >= limit };
}
