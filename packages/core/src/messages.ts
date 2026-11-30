import type { ChatMessage, ImageMessage, ModelCapability } from './types.js';
import { t } from './i18n.js';

export function userMessage(content: string | ImageMessage['content']): ChatMessage {
  return typeof content === 'string' ? { role: 'user', content } : { role: 'user', content };
}

function toContentParts(content: string | ImageMessage['content']): ImageMessage['content'] {
  return typeof content === 'string' ? [{ type: 'text', text: content }] : content;
}

/** 单条消息允许的图片数，与服务端 `/api/chat` 校验保持一致。 */
const MAX_IMAGES_PER_MESSAGE = 4;

function countImages(content: string | ImageMessage['content']): number {
  return typeof content === 'string' ? 0 : content.filter(part => part.type === 'image_url').length;
}

/**
 * 合并相邻的 user 消息。
 * 停止/失败轮次没有助手正文时，历史里会留下连续的提问；合并后既保留全部提问，
 * 又满足平台对 user/assistant 角色交替的要求。
 * 合并后图片超过单条消息上限时保持两条，避免触发服务端校验失败。
 */
export function mergeAdjacentUserMessages(messages: ChatMessage[]): ChatMessage[] {
  const merged: ChatMessage[] = [];
  for (const message of messages) {
    const previous = merged[merged.length - 1];
    if (previous?.role !== 'user' || message.role !== 'user'
      || countImages(previous.content) + countImages(message.content) > MAX_IMAGES_PER_MESSAGE) {
      merged.push(message);
      continue;
    }
    // 两条都是纯文本时保持字符串结构；含图片/文档时合并为多模态数组。
    merged[merged.length - 1] = typeof previous.content === 'string' && typeof message.content === 'string'
      ? { role: 'user', content: `${previous.content}\n\n${message.content}` }
      : userMessage([...toContentParts(previous.content), { type: 'text', text: '\n\n' }, ...toContentParts(message.content)]);
  }
  return merged;
}

/** 只检查模型输入协议；不读取文件，不上传或存储图片。 */
export function validateChatMessages(
  messages: ChatMessage[],
  capabilities: readonly ModelCapability[],
  options: { allowRelativeImageURLs?: boolean; allowDocumentReferences?: boolean } = {},
): void {
  if (!messages.length) throw new Error(t('消息不能为空。'));
  let hasImage = false;
  for (const message of messages) {
    if (typeof message.content === 'string') continue;
    if (message.role !== 'user' || !Array.isArray(message.content) || !message.content.length) {
      throw new Error(t('图片消息必须是非空的 user 内容数组。'));
    }
    for (const part of message.content) {
      if (part.type === 'text' && typeof part.text === 'string') continue;
      if (part.type === 'document') {
        if (!options.allowDocumentReferences) throw new Error(t('文档引用需要配置支持文档解析的服务端 chatEndpoint。'));
        if (typeof part.document?.url !== 'string' || !/^(?:https?:\/\/|\/(?!\/))/.test(part.document.url) || /[\\\s]/.test(part.document.url)
          || typeof part.document.name !== 'string' || !part.document.name.trim() || part.document.name.length > 200) {
          throw new Error(t('文档引用需要有效的上传地址和文件名。'));
        }
        continue;
      }
      if (part.type !== 'image_url' || typeof part.image_url?.url !== 'string') {
        throw new Error(t('消息内容仅支持 text、image_url 和 document。'));
      }
      const { url, detail } = part.image_url;
      let validURL = false;
      try {
        const parsed = new URL(url);
        validURL = parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch { /* data URL 在下方单独校验。 */ }
      const validData = /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/]+={0,2}$/i.test(url);
      // 代理可接收同源稳定引用并负责解析；平台直连仍要求绝对地址。
      const validRelative = options.allowRelativeImageURLs && /^\/(?!\/)/.test(url) && !/[\\\s]/.test(url);
      if (!validURL && !validData && !validRelative) {
        throw new Error(t('图片需要 HTTP(S) URL 或完整的 Base64 图片 data URL，不能使用本地路径或 blob URL。'));
      }
      if (detail !== undefined && !['auto', 'low', 'high'].includes(detail)) {
        throw new Error(t('图片 detail 仅支持 auto、low 或 high。'));
      }
      hasImage = true;
    }
  }
  if (hasImage && !capabilities.includes('image')) {
    throw new Error(t('当前模型不支持图片输入，请选择具备 image 能力的模型。'));
  }
  if (!hasImage && !capabilities.includes('text')) {
    throw new Error(t('当前模型需要图片输入。'));
  }
}
