import { beforeEach, expect, it, vi } from 'vitest';
import { createChatStore } from '../src/store';
import { DEFAULT_MODEL_OPTIONS } from '../src/models';
import { estimateMessagesTokens, truncateMessages } from '../src/context';
import type { ChatMessage, ImageMessage, StoredSession } from '../src/types';

const mocks = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock('../src/llm', async importOriginal => ({
  ...await importOriginal<typeof import('../src/llm')>(),
  chat: mocks.chat,
}));
const content: ImageMessage['content'] = [
  { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } },
  { type: 'text', text: '读图' },
];
const modelOptions = DEFAULT_MODEL_OPTIONS.map(model => model.key === 'qwen3_5_4b' ? { ...model, chat_enabled: true } : model);
const create = (extra = {}) => createChatStore({
  modelOptions, defaultModel: 'qwen3_5_4b', isConfigured: () => true,
  persistAutoFallback: () => {}, ...extra,
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.chat.mockImplementation(async (_messages: unknown, onChunk: (text: string) => void) => onChunk('结果'));
});

it('图片历史持久化、刷新恢复、追问及编辑均保留图片', async () => {
  let saved: StoredSession | undefined;
  const persistence = { load: async () => saved ? [saved] : [], save: async (session: StoredSession) => { saved = session; }, delete: async () => {} };
  const store = create({ persistence });
  await vi.waitFor(() => expect(store.ready).toBe(true));
  expect(await store.send('读图', undefined, { content })).toBe(true);
  store.newSession(); // 立即保存原会话
  expect(saved?.turns[0].content).toEqual(content);
  const restored = create({ persistence });
  await vi.waitFor(() => expect(restored.ready).toBe(true));
  expect(await restored.send('金额多少')).toBe(true);
  expect(mocks.chat.mock.calls.at(-1)?.[0]).toContainEqual({ role: 'user', content });
  const first = restored.turns[0];
  await restored.editTurn(first.id, '只读标题');
  // 编辑不改写原轮次：图片仍留在历史里，编辑后的文本作为新提问追加到末尾。
  expect(restored.turns).toHaveLength(3);
  expect(restored.turns[0].content).toEqual(content);
  expect(mocks.chat.mock.calls.at(-1)?.[0]).toContainEqual({ role: 'user', content });
  expect(mocks.chat.mock.calls.at(-1)?.[0].at(-1)).toEqual({ role: 'user', content: '只读标题' });
});

it('图片请求失败时不降级到文本模型，重试沿用图片和原模型', async () => {
  const store = create({ autoFallback: true });
  await vi.waitFor(() => expect(store.ready).toBe(true));
  mocks.chat.mockRejectedValueOnce(Object.assign(new Error('繁忙'), { status: 429 }));
  expect(await store.send('读图', undefined, { content })).toBe(false);
  expect(mocks.chat).toHaveBeenCalledTimes(1);
  store.switchModel('zhipu');
  store.retry();
  await vi.waitFor(() => expect(store.turns[0].status).toBe('complete'));
  expect(mocks.chat.mock.calls[1][1]).toBeTypeOf('function');
  expect(mocks.chat.mock.calls[1][0].at(-1)).toEqual({ role: 'user', content });
  expect(mocks.chat.mock.calls[1][2].modelKey).toBe('qwen3_5_4b');
});

it('文本模型拒收图片，不新增轮次或调用上游', async () => {
  const store = create({ defaultModel: 'zhipu' });
  await vi.waitFor(() => expect(store.ready).toBe(true));
  expect(await store.send('读图', undefined, { content })).toBe(false);
  expect(store.notice).toContain('不支持图片');
  expect(store.turns).toHaveLength(0);
  expect(mocks.chat).not.toHaveBeenCalled();
});

it('图片预算不按 Base64 长度计费，超限时按完整问答对截断', () => {
  const messages: ChatMessage[] = [
    { role: 'system', content: '规则' },
    { role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${'A'.repeat(100_000)}` } }] },
    { role: 'assistant', content: '结果' },
    { role: 'user', content: '追问' },
  ];
  expect(estimateMessagesTokens(messages)).toBeLessThan(1100);
  expect(truncateMessages(messages, 100)).toEqual({ messages: [messages[0], messages[3]], droppedTurns: 1 });
});
