import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatStore, ChatStoreEvent, TurnPersistence } from '../src/store';
import { createChatStore } from '../src/store';
import type { StoredSession } from '../src/types';

const mocks = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock('../src/llm', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/llm')>();
  return { ...actual, chat: mocks.chat };
});

const jobMocks = vi.hoisted(() => ({
  create: vi.fn(),
  retry: vi.fn(),
  cancel: vi.fn(),
  get: vi.fn(),
  stream: vi.fn(),
}));
vi.mock('../src/image-jobs', () => ({
  createImageJob: jobMocks.create,
  retryImageJob: jobMocks.retry,
  cancelImageJob: jobMocks.cancel,
  getImageJob: jobMocks.get,
  streamImageJob: jobMocks.stream,
}));

/** 限流错误（zhipu 1305），isRateLimitError 走真实实现识别。 */
const rateLimitError = () => Object.assign(new Error('上游繁忙'), { status: 429, error: { code: '1305' } });
/** 流式成功：逐段回调正文。 */
const streamOk = async (_messages: unknown, onChunk: (t: string) => void) => { onChunk('你好'); onChunk('世界'); };
/** 流式带思考。 */
const streamWithReasoning = async (_messages: unknown, onChunk: (t: string) => void, opts: { onReasoning?: (t: string) => void }) => {
  opts.onReasoning?.('思考中…');
  onChunk('答案');
};

const LONG_TEXT = '以下是提供给模型的背景资料，请记住并稍后根据它回答问题。'.repeat(10);

let store: ChatStore;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.chat.mockImplementation(streamOk);
  jobMocks.create.mockImplementation(async (input: { operation: 'generate' | 'edit'; instruction: string; referenceAssetId?: string }) => ({
    id: 'job_created',
    operation: input.operation,
    status: 'queued',
    resolvedPrompt: input.instruction,
    referenceAssetId: input.referenceAssetId,
    assets: [],
  }));
  jobMocks.retry.mockImplementation(async (id: string) => ({
    id, operation: 'generate', status: 'queued', assets: [],
  }));
  jobMocks.stream.mockResolvedValue(undefined);
  jobMocks.cancel.mockResolvedValue(undefined);
  jobMocks.get.mockRejectedValue(new Error('job not found'));
});
afterEach(() => { store = undefined as unknown as ChatStore; });

async function ready(s: ChatStore) {
  await vi.waitFor(() => expect(s.getState().ready).toBe(true));
}

describe('createChatStore（框架无关会话状态机）', () => {
  it('未配置 key 时不发送请求，仅提示', async () => {
    store = createChatStore({ isConfigured: () => false });
    await ready(store);
    await expect(store.send('你好')).resolves.toBe(false);
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(store.getState().notice).toContain('尚未配置');
    expect(store.getState().turns).toHaveLength(0);
  });

  it('发送成功：追加完整轮次、首问设标题、恢复可再发', async () => {
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const ok = await store.send('介绍一下上海');
    expect(ok).toBe(true);
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    const turn = store.getState().turns[0];
    expect(turn.status).toBe('complete');
    expect(turn.answer).toBe('你好世界');
    expect(turn.modelKey).toBe('zhipu');
    expect(store.getState().sessions[0].title).toBe('介绍一下上海');
    expect(store.getState().isStreaming).toBe(false);
    // 再发一轮：上下文带上前一轮完整历史
    await store.send('再问一个问题');
    const [history] = mocks.chat.mock.calls[1];
    expect(history).toContainEqual({ role: 'user', content: '介绍一下上海' });
    expect(history).toContainEqual({ role: 'assistant', content: '你好世界' });
    expect(history.at(-1)).toEqual({ role: 'user', content: '再问一个问题' });
  });

  it('图片轮的后续请求带上结构化 imageState（不再用 imageContext）', async () => {
    store = createChatStore({ isConfigured: () => true, chatEndpoint: '/api/chat' });
    await ready(store);
    await store.send('先聊一句');
    const before = (mocks.chat.mock.calls[0][2] as { getRequestBody?: () => Record<string, unknown> | undefined })
      .getRequestBody?.();
    expect(before?.imageProtocol).toBe(2);
    expect(before?.imageState).toBeUndefined();
    expect(before?.imageContext).toBeUndefined();

    // 模拟结构化图片任务：job 事件先于 done 到达。
    mocks.chat.mockImplementationOnce(async (_messages, _onChunk, opts: {
      onImageJob?: (job: {
        id: string;
        operation: 'generate' | 'edit';
        status: 'queued' | 'running' | 'succeeded' | 'failed';
        assets?: Array<{ id: string; url: string; createdAt: number }>;
        resolvedPrompt?: string;
      }) => void;
    }) => {
      opts.onImageJob?.({ id: 'job_1', operation: 'generate', status: 'queued' });
      opts.onImageJob?.({ id: 'job_1', operation: 'generate', status: 'running' });
      opts.onImageJob?.({
        id: 'job_1', operation: 'generate', status: 'succeeded',
        resolvedPrompt: '一只猫坐在飘窗上', assets: [{ id: 'asset_1', url: '/api/images/a/b?token=x', createdAt: 1 }],
      });
    });
    await store.send('画一只猫');
    expect(store.getState().turns[1]).toMatchObject({
      kind: 'image', jobId: 'job_1', status: 'succeeded', assets: [{ id: 'asset_1' }],
    });

    mocks.chat.mockImplementation(streamOk);
    await store.send('改成远景呢？');
    const followUp = (mocks.chat.mock.calls[2][2] as { getRequestBody?: () => Record<string, unknown> | undefined })
      .getRequestBody?.();
    expect(followUp).toMatchObject({
      imageProtocol: 2,
      imageState: {
        jobId: 'job_1', status: 'succeeded', operation: 'generate', resolvedPrompt: '一只猫坐在飘窗上', assetId: 'asset_1',
      },
    });
    // 图片摘要并入首条 system：上游只接受开头唯一一条 system。
    const messages = mocks.chat.mock.calls[2][0] as Array<{ role: string; content: string }>;
    expect(messages.filter(message => message.role === 'system')).toHaveLength(1);
    expect(messages[0]).toMatchObject({ role: 'system' });
    expect(messages[0].content).toContain('【图片会话摘要】最近生成过图片：一只猫坐在飘窗上');
  });

  it('画图失败后输入「继续吧」：重试同一个 job，不与「继续」拼接', async () => {
    store = createChatStore({ isConfigured: () => true, chatEndpoint: '/api/chat' });
    await ready(store);
    mocks.chat.mockImplementationOnce(async (_messages, _onChunk, opts: {
      onImageJob?: (job: {
        id: string;
        operation: 'generate';
        status: 'queued' | 'running' | 'failed';
        error?: { message: string };
      }) => void;
    }) => {
      opts.onImageJob?.({ id: 'job_fail', operation: 'generate', status: 'running' });
      opts.onImageJob?.({ id: 'job_fail', operation: 'generate', status: 'failed', error: { message: '生图服务每分钟最多 2 次，请稍后重试。' } });
    });
    await store.send('画一只猫在飘窗上');
    const failed = store.getState().turns[0];
    expect(failed.kind).toBe('image');
    expect(failed.status).toBe('failed');
    expect(failed.kind === 'image' ? failed.jobId : '').toBe('job_fail');
    expect(failed.kind === 'image' ? failed.error?.message : '').toContain('每分钟最多 2 次');

    // 失败后「继续」走独立 Job API 的 retry，不再把问题与「继续」拼成新请求。
    jobMocks.retry.mockResolvedValueOnce({ id: 'job_fail', operation: 'generate', status: 'queued', assets: [] });
    jobMocks.stream.mockImplementationOnce(async (_id: string, handlers: {
      onJob?: (job: { id: string; operation: 'generate'; status: 'succeeded'; assets: Array<{ id: string; url: string; createdAt: number }> }) => void;
    }) => {
      handlers.onJob?.({ id: 'job_fail', operation: 'generate', status: 'succeeded', assets: [{ id: 'asset_2', url: '/api/images/c/d?token=y', createdAt: 2 }] });
    });
    await store.send('继续吧');
    // 同一轮重试：不新增轮次，也不创建新的 generate 任务。
    expect(store.getState().turns).toHaveLength(1);
    expect(jobMocks.retry).toHaveBeenCalledWith('job_fail', expect.objectContaining({ endpoint: '/api/image-jobs' }));
    expect(jobMocks.create).not.toHaveBeenCalled();
    expect(store.getState().turns[0]).toMatchObject({ kind: 'image', status: 'succeeded' });
  });

  it('图片成功后输入「继续吧」：不猜画面，直接澄清选项', async () => {
    store = createChatStore({ isConfigured: () => true, chatEndpoint: '/api/chat', imageEditEnabled: true });
    await ready(store);
    mocks.chat.mockImplementationOnce(async (_messages, _onChunk, opts: {
      onImageJob?: (job: {
        id: string;
        operation: 'generate';
        status: 'succeeded';
        assets?: Array<{ id: string; url: string; createdAt: number }>;
      }) => void;
    }) => {
      opts.onImageJob?.({ id: 'job_ok', operation: 'generate', status: 'succeeded', assets: [{ id: 'asset_1', url: '/api/images/a/b?token=x', createdAt: 1 }] });
    });
    await store.send('画一只猫');
    const calls = mocks.chat.mock.calls.length;
    await store.send('继续吧');
    // 不向服务端发新请求，也不生成新图：追加一条本地澄清回答。
    expect(mocks.chat.mock.calls.length).toBe(calls);
    const last = store.getState().turns.at(-1);
    expect(last?.kind).toBe('text');
    expect(last?.kind === 'text' ? last.answer : '').toContain('你想接下来做什么');
    expect(last?.kind === 'text' ? last.actions : undefined).toEqual([
      { kind: 'regenerate_image', jobId: 'job_ok', prompt: '画一只猫' },
      { kind: 'edit_image', jobId: 'job_ok', assetId: 'asset_1', prompt: '画一只猫' },
      { kind: 'continue_text' },
    ]);
  });

  it('显式生成：走独立 Job API 创建任务，不经过文本模型', async () => {
    store = createChatStore({ isConfigured: () => true, chatEndpoint: '/api/chat' });
    await ready(store);
    jobMocks.create.mockResolvedValueOnce({ id: 'job_gen', operation: 'generate', status: 'queued', assets: [] });
    jobMocks.stream.mockImplementationOnce(async (_id: string, handlers: {
      onJob?: (job: { id: string; operation: 'generate'; status: 'succeeded'; assets: Array<{ id: string; url: string; createdAt: number }> }) => void;
    }) => {
      handlers.onJob?.({
        id: 'job_gen', operation: 'generate', status: 'succeeded',
        assets: [{ id: 'asset_gen', url: '/api/images/a/b?token=x', createdAt: 1 }],
      });
    });
    await store.generateImage('一只橘猫坐在窗台上');
    expect(jobMocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'generate', instruction: '一只橘猫坐在窗台上' }),
      expect.objectContaining({ endpoint: '/api/image-jobs' }),
    );
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(store.getState().turns[0]).toMatchObject({
      kind: 'image', jobId: 'job_gen', operation: 'generate', status: 'succeeded',
    });
  });

  it('图片编辑默认关闭：拒绝改图且澄清不含 edit_image', async () => {
    store = createChatStore({ isConfigured: () => true, chatEndpoint: '/api/chat' });
    await ready(store);
    expect(store.getState().imageEditEnabled).toBe(false);
    jobMocks.create.mockResolvedValueOnce({ id: 'job_ok', operation: 'generate', status: 'queued', assets: [] });
    jobMocks.stream.mockImplementationOnce(async (_id: string, handlers: {
      onJob?: (job: { id: string; operation: 'generate'; status: 'succeeded'; assets: Array<{ id: string; url: string; createdAt: number }> }) => void;
    }) => {
      handlers.onJob?.({ id: 'job_ok', operation: 'generate', status: 'succeeded', assets: [{ id: 'asset_1', url: '/api/images/a/b?token=x', createdAt: 1 }] });
    });
    await store.generateImage('画一只猫');
    await expect(store.editImage('asset_1', '改成远景')).resolves.toBe(false);
    expect(jobMocks.create).toHaveBeenCalledTimes(1);
    expect(store.getState().notice).toContain('图片编辑功能暂未开启');
    await store.send('继续吧');
    const last = store.getState().turns.at(-1);
    expect(last?.kind === 'text' ? last.actions : undefined).toEqual([
      { kind: 'regenerate_image', jobId: 'job_ok', prompt: '画一只猫' },
      { kind: 'continue_text' },
    ]);
  });

  it('显式改图：引用指定 assetId 与来源轮次，走独立 Job API', async () => {
    store = createChatStore({ isConfigured: () => true, chatEndpoint: '/api/chat', imageEditEnabled: true });
    await ready(store);
    jobMocks.create.mockResolvedValueOnce({ id: 'job_src', operation: 'generate', status: 'queued', assets: [] });
    jobMocks.stream.mockImplementationOnce(async (_id: string, handlers: {
      onJob?: (job: { id: string; operation: 'generate'; status: 'succeeded'; assets: Array<{ id: string; url: string; createdAt: number }> }) => void;
    }) => {
      handlers.onJob?.({
        id: 'job_src', operation: 'generate', status: 'succeeded',
        assets: [{ id: 'asset_src', url: '/api/images/a/b?token=x', createdAt: 1 }],
      });
    });
    await store.generateImage('一只橘猫坐在窗台上');
    const sourceId = store.getState().turns[0].id;

    jobMocks.create.mockResolvedValueOnce({
      id: 'job_edit', operation: 'edit', status: 'queued', referenceAssetId: 'asset_src', assets: [],
    });
    jobMocks.stream.mockImplementationOnce(async (_id: string, handlers: {
      onJob?: (job: {
        id: string;
        operation: 'edit';
        status: 'succeeded';
        referenceAssetId?: string;
        degraded?: string;
        assets: Array<{ id: string; url: string; createdAt: number }>;
      }) => void;
    }) => {
      handlers.onJob?.({
        id: 'job_edit', operation: 'edit', status: 'succeeded', referenceAssetId: 'asset_src',
        degraded: 'prompt_only',
        assets: [{ id: 'asset_edit', url: '/api/images/c/d?token=y', createdAt: 2 }],
      });
    });
    await store.editImage('asset_src', '改成远景');
    expect(jobMocks.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'edit', instruction: '改成远景', referenceAssetId: 'asset_src' }),
      expect.objectContaining({ endpoint: '/api/image-jobs' }),
    );
    expect(store.getState().turns[1]).toMatchObject({
      kind: 'image', jobId: 'job_edit', operation: 'edit',
      referenceAssetId: 'asset_src', referenceTurnId: sourceId, degraded: 'prompt_only',
    });
  });

  it('getSystemPrompt：自定义系统提示词随请求发送，空白回退默认', async () => {
    let prompt = '你是测试助手，只回答一个字。';
    store = createChatStore({ isConfigured: () => true, getSystemPrompt: () => prompt });
    await ready(store);
    await store.send('你好');
    const [messages] = mocks.chat.mock.calls[0];
    expect(messages[0]).toEqual({ role: 'system', content: '你是测试助手，只回答一个字。' });

    prompt = '   ';
    await store.send('第二问');
    const [second] = mocks.chat.mock.calls[1];
    expect(second[0].role).toBe('system');
    expect(second[0].content).toContain('严谨的助手');
  });

  it('defaultModel：显式配置时新会话使用默认模型，未配置时沿用当前模型', async () => {
    store = createChatStore({ isConfigured: () => true, defaultModel: 'qwen' });
    await ready(store);
    expect(store.getState().sessions[0].selectedModel).toBe('qwen');
    store.switchModel('zhipu');
    store.newSession();
    expect(store.getState().sessions[0].selectedModel).toBe('qwen');

    const noDefault = createChatStore({ isConfigured: () => true });
    await ready(noDefault);
    noDefault.switchModel('xing');
    noDefault.newSession();
    expect(noDefault.getState().sessions[0].selectedModel).toBe('xing');
  });

  it('getGenerationParams：每次发送读取并透传 temperature / maxTokens', async () => {
    let params = { temperature: 0.2, maxTokens: 1024 };
    store = createChatStore({ isConfigured: () => true, getGenerationParams: () => params });
    await ready(store);
    await store.send('第一问');
    const first = mocks.chat.mock.calls[0][2] as { temperature?: number; maxTokens?: number };
    expect(first.temperature).toBe(0.2);
    expect(first.maxTokens).toBe(1024);

    // 设置页修改后无需重建 store：下一次发送读取新值。
    params = { temperature: 1.2, maxTokens: 4096 };
    await store.send('第二问');
    const second = mocks.chat.mock.calls[1][2] as { temperature?: number; maxTokens?: number };
    expect(second.temperature).toBe(1.2);
    expect(second.maxTokens).toBe(4096);
  });

  it('思考过程增量写入轮次', async () => {
    mocks.chat.mockImplementation(streamWithReasoning);
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('思考一个问题');
    expect(store.getState().turns[0].reasoning).toBe('思考中…');
    expect(store.getState().turns[0].answer).toBe('答案');
  });

  it('onEvent：发送 / 首字 / 完成 / 新建会话，且事件不含正文', async () => {
    const events: ChatStoreEvent[] = [];
    store = createChatStore({ isConfigured: () => true, onEvent: event => events.push(event) });
    await ready(store);
    expect(events).toEqual([]);

    await store.send('介绍一下上海');
    expect(events.map(event => event.type)).toEqual(['send', 'first_token', 'complete']);
    const send = events[0] as Extract<ChatStoreEvent, { type: 'send' }>;
    expect(send.modelKey).toBe('zhipu');
    expect(send.questionLength).toBe(6);
    expect(send.hasAttachments).toBe(false);
    const complete = events[2] as Extract<ChatStoreEvent, { type: 'complete' }>;
    expect(complete.durationMs).toBeGreaterThanOrEqual(0);
    expect(complete.autoSwitched).toBe(false);
    expect(JSON.stringify(events)).not.toContain('上海');

    store.newSession();
    expect(events.at(-1)?.type).toBe('session_new');
  });

  it('onEvent：限流切换上报 fallback，停止与失败分别上报 stop / error', async () => {
    const events: ChatStoreEvent[] = [];
    store = createChatStore({ isConfigured: () => true, onEvent: event => events.push(event) });
    await ready(store);
    // 首个模型 1305，切到备用模型成功
    mocks.chat
      .mockImplementationOnce(async () => { throw rateLimitError(); })
      .mockImplementationOnce(async (_m: unknown, onChunk: (t: string) => void) => { onChunk('备用回答'); });
    await store.send('限流问题');
    const fallback = events.find(event => event.type === 'fallback') as Extract<ChatStoreEvent, { type: 'fallback' }>;
    expect(fallback).toMatchObject({ from: 'zhipu', reason: 'rate_limit' });
    expect(fallback.to).not.toBe('zhipu');

    // 用户停止
    let resolveStream: (() => void) | undefined;
    mocks.chat.mockImplementation(async (_m: unknown, onChunk: (t: string) => void) => {
      onChunk('开头');
      await new Promise<void>(resolve => { resolveStream = resolve; });
    });
    const sending = store.send('会停下来的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.stop();
    resolveStream?.();
    await sending;
    expect(events.at(-1)).toMatchObject({ type: 'stop' });

    // 全部失败
    mocks.chat.mockImplementation(async () => { throw rateLimitError(); });
    await store.send('失败问题');
    expect(events.at(-1)).toMatchObject({ type: 'error', reason: 'rate_limit' });
  });

  it('信息型消息主动降级：自动用 Qwen，轮次标记 autoSwitched + switchedFrom，不再弹顶部通知', async () => {
    mocks.chat.mockImplementation(async (_m: unknown, onChunk: (t: string) => void) => { onChunk('已理解'); });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send(LONG_TEXT, 'qwen');
    const turn = store.getState().turns[0];
    expect(turn.modelKey).toBe('qwen');
    expect(turn.autoSwitched).toBe(true);
    expect(turn.switchedFrom).toBeTruthy();
    expect(turn.switchedFrom).not.toBe('Qwen');
    expect(store.getState().notice).toBe('');
  });

  it('限流自动切换：zhipu 1305 → 切到备用模型成功，轮次标记切换', async () => {
    mocks.chat
      .mockImplementationOnce(async () => { throw rateLimitError(); })
      .mockImplementationOnce(async (_m: unknown, onChunk: (t: string) => void) => { onChunk('备用模型回答'); });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const ok = await store.send('讲个笑话');
    expect(ok).toBe(true);
    expect(mocks.chat).toHaveBeenCalledTimes(2);
    const firstOptions = mocks.chat.mock.calls[0][2] as { modelKey?: string };
    const secondOptions = mocks.chat.mock.calls[1][2] as { modelKey?: string };
    expect(firstOptions.modelKey).toBe('zhipu');
    expect(secondOptions.modelKey).not.toBe('zhipu');
    const turn = store.getState().turns[0];
    expect(turn.status).toBe('complete');
    expect(turn.autoSwitched).toBe(true);
    expect(turn.switchedFrom).toBe('GLM-4.7-Flash');
    expect(store.getState().notice).toBe('');
    expect(turn.answer).toBe('备用模型回答');
  });

  it('切换候选模型时清空上一个模型的残稿，回答不拼接', async () => {
    mocks.chat
      .mockImplementationOnce(async (_m: unknown, onChunk: (t: string) => void) => { onChunk('上一个模型的半截'); throw rateLimitError(); })
      .mockImplementationOnce(async (_m: unknown, onChunk: (t: string) => void) => { onChunk('新模型的完整回答'); });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('讲个笑话');
    expect(store.getState().turns[0].answer).toBe('新模型的完整回答');
  });

  it('备用链全部失败：轮次置为 error 并给出可读错误文案', async () => {
    mocks.chat.mockImplementation(async () => { throw rateLimitError(); });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('一个问题');
    const turn = store.getState().turns[0];
    expect(turn.status).toBe('error');
    expect(turn.error).toContain('1305');
  });

  it('stop：流式轮次置为 stopped，isStreaming 复位', async () => {
    let resolveStream: (() => void) | undefined;
    mocks.chat.mockImplementation(async (_m: unknown, onChunk: (t: string) => void) => {
      onChunk('开头');
      await new Promise<void>(resolve => { resolveStream = resolve; });
    });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sending = store.send('会停下来的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.stop();
    resolveStream?.();
    await sending;
    expect(store.getState().isStreaming).toBe(false);
    expect(store.getState().turns[0].status).toBe('stopped');
  });

  it('停止后发送「继续」：历史保留原提问，不会丢上下文', async () => {
    let resolveStream: (() => void) | undefined;
    mocks.chat.mockImplementation(async () => {
      await new Promise<void>(resolve => { resolveStream = resolve; });
    });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sending = store.send('帮我看看');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.stop();
    resolveStream?.();
    await sending;
    mocks.chat.mockImplementation(streamOk);
    await store.send('继续');
    const [messages] = mocks.chat.mock.calls.at(-1)!;
    // 两条提问合并为一条 user 消息，且不发送空 assistant。
    expect(messages.at(-1)).toEqual({ role: 'user', content: '帮我看看\n\n继续' });
    expect(messages.some((message: { role: string }) => message.role === 'assistant')).toBe(false);
  });

  it('多次中断后编辑成新问题：历史里的旧提问全部作废', async () => {
    let resolveStream: (() => void) | undefined;
    mocks.chat.mockImplementation(async () => {
      await new Promise<void>(resolve => { resolveStream = resolve; });
    });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const firstSend = store.send('詹姆斯是谁？');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.stop();
    resolveStream?.();
    await firstSend;
    const first = store.getState().turns[0];

    const continueSend = store.send('继续');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.stop();
    resolveStream?.();
    await continueSend;

    mocks.chat.mockImplementation(streamOk);
    await store.editTurn(first.id, '科比是谁？');
    const [messages] = mocks.chat.mock.calls.at(-1)!;
    // 只有 system + 当前新问题；被中断的“詹姆斯”“继续”都不在上下文里。
    expect(messages).toHaveLength(2);
    expect(messages.at(-1)).toEqual({ role: 'user', content: '科比是谁？' });
  });

  it('retry：复用原轮次 id 重新生成', async () => {
    // 备用链全部限流 → 轮次置为 error（可重试）
    mocks.chat.mockImplementation(async () => { throw rateLimitError(); });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('重试我');
    const failed = store.getState().turns[0];
    expect(failed.status).toBe('error');
    // 重试时平台恢复：同一轮复用 id 重新生成
    mocks.chat.mockImplementation(streamOk);
    store.retry();
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(false));
    const retried = store.getState().turns[0];
    expect(retried.id).toBe(failed.id);
    expect(retried.status).toBe('complete');
    expect(retried.answer).toBe('你好世界');
  });

  it('retry(id)：重试中间失败轮时丢弃其后的轮次，只保留到该轮', async () => {
    mocks.chat.mockImplementation(async () => { throw rateLimitError(); });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('会失败的问题');
    const failedId = store.getState().turns[0].id;
    expect(store.getState().turns[0].status).toBe('error');
    mocks.chat.mockImplementation(streamOk);
    await store.send('后续问题');
    expect(store.getState().turns).toHaveLength(2);
    store.retry(failedId);
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(false));
    const turns = store.getState().turns;
    expect(turns).toHaveLength(1);
    expect(turns[0].id).toBe(failedId);
    expect(turns[0].status).toBe('complete');
  });

  it('retry：已完成轮次可重新生成，不存在的 id 不触发请求', async () => {
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('正常完成');
    mocks.chat.mockClear();
    store.retry('no-such-id');
    expect(mocks.chat).not.toHaveBeenCalled();
    store.retry(store.getState().turns[0].id);
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(false));
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    expect(store.getState().turns[0].status).toBe('complete');
  });

  it('newSession / switchSession / deleteSession 会话管理', async () => {
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('第一会话的问题');
    const firstId = store.getState().sessionId;
    store.newSession();
    const secondId = store.getState().sessionId;
    expect(secondId).not.toBe(firstId);
    expect(store.getState().sessions).toHaveLength(2);
    expect(store.getState().turns).toHaveLength(0);
    store.switchSession(firstId);
    expect(store.getState().sessionId).toBe(firstId);
    expect(store.getState().turns).toHaveLength(1);
    // 重命名：忽略空白，超长截断，空标题不生效
    store.renameSession(firstId, '  重命名后的会话  ');
    expect(store.getState().sessions.find(s => s.id === firstId)?.title).toBe('重命名后的会话');
    store.renameSession(firstId, '   ');
    expect(store.getState().sessions.find(s => s.id === firstId)?.title).toBe('重命名后的会话');
    store.renameSession(firstId, 'x'.repeat(80));
    expect(store.getState().sessions.find(s => s.id === firstId)?.title).toHaveLength(60);
    // 删除当前会话后自动落到剩余会话
    store.switchSession(secondId);
    store.deleteSession(secondId);
    expect(store.getState().sessionId).toBe(firstId);
    expect(store.getState().sessions).toHaveLength(1);
    // 删除全部后自动新建
    store.deleteSession(firstId);
    expect(store.getState().sessions).toHaveLength(1);
    expect(store.getState().turns).toHaveLength(0);
  });

  it('proxy 模式：baseURL 覆盖为代理接口，key 由 apiKey 注入', async () => {
    mocks.chat.mockImplementation(streamOk);
    store = createChatStore({
      isConfigured: () => true,
      proxyBaseURL: 'https://proxy.example.com/chat',
      apiKey: () => 'proxy-key',
    });
    await ready(store);
    await store.send('代理测试');
    const options = mocks.chat.mock.calls[0][2] as { baseURL?: string; apiKey?: string };
    expect(options.baseURL).toBe('https://proxy.example.com/chat');
    expect(options.apiKey).toBe('proxy-key');
  });

  it('baseURL 函数：按模型返回代理路径（浏览器同源代理规避 CORS）', async () => {
    mocks.chat.mockImplementation(streamOk);
    store = createChatStore({
      isConfigured: () => true,
      apiKey: () => 'k',
      baseURL: key => (key === 'zhipu' ? '/api/zhipu' : undefined),
    });
    await ready(store);
    await store.send('代理测试');
    const options = mocks.chat.mock.calls[0][2] as { baseURL?: string };
    expect(options.baseURL).toBe('/api/zhipu');
    // 切换模型后 baseURL 按模型映射
    store.switchModel('qwen');
    await store.send('直连测试');
    const second = mocks.chat.mock.calls[1][2] as { baseURL?: string };
    expect(second.baseURL).toBeUndefined();
  });

  it('switchModel 切换当前会话模型并保留上下文', async () => {
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('第一问');
    store.switchModel('qwen');
    expect(store.getState().selectedModel).toBe('qwen');
    await store.send('第二问');
    const [history, , options] = mocks.chat.mock.calls[1];
    expect((options as { modelKey?: string }).modelKey).toBe('qwen');
    expect(history).toContainEqual({ role: 'user', content: '第一问' });
  });
});

describe('持久化（TurnPersistence 注入）', () => {
  const saved: StoredSession[] = [];
  let persistence: TurnPersistence;
  beforeEach(() => { saved.length = 0; });

  it('完成轮次后落盘（PersistedTurn 剔除瞬时字段），空会话不落盘', async () => {
    persistence = {
      load: async () => [],
      save: async s => { saved.push(s); },
      delete: async id => { const i = saved.findIndex(s => s.id === id); if (i >= 0) saved.splice(i, 1); },
    };
    store = createChatStore({ isConfigured: () => true, persistence });
    await ready(store);
    await store.send('落盘测试');
    await vi.waitFor(() => expect(saved.length).toBe(1));
    const stored = saved[0];
    expect(stored.turns[0].status).toBe('complete');
    expect(stored.turns[0]).not.toHaveProperty('retryState');
    expect(stored.turns[0]).not.toHaveProperty('questionAt', undefined);
    // 新会话（空 turns）不落盘：saved 中不出现空轮次会话
    store.newSession();
    const newId = store.getState().sessionId;
    await vi.waitFor(() => expect(saved.some(s => s.turns.length === 0)).toBe(false));
    expect(saved.find(s => s.id === newId)).toBeUndefined();
  });

  it('刷新后恢复 running 图片任务：查询 Job API 并更新为 succeeded', async () => {
    persistence = {
      load: async () => [{
        id: 's-live', title: '画图', createdAt: 1, updatedAt: 1, selectedModel: 'zhipu',
        turns: [{
          kind: 'image', id: 't1', question: '画一只猫', jobId: 'job_live', operation: 'generate',
          status: 'running', assets: [], questionAt: 1, createdAt: 1,
        }],
      }],
      save: async () => {},
      delete: async () => {},
    };
    jobMocks.get.mockResolvedValueOnce({
      id: 'job_live', operation: 'generate', status: 'succeeded',
      resolvedPrompt: '一只猫', assets: [{ id: 'asset_live', url: '/api/images/a/b?token=x', createdAt: 1 }],
    });
    store = createChatStore({ isConfigured: () => true, chatEndpoint: '/api/chat', persistence });
    await ready(store);
    await vi.waitFor(() => expect(store.getState().turns[0]).toMatchObject({
      kind: 'image', status: 'succeeded', assets: [{ id: 'asset_live' }],
    }));
    expect(jobMocks.get).toHaveBeenCalledWith('job_live', expect.objectContaining({ endpoint: '/api/image-jobs' }));
  });

  it('删除正在生成的会话：delete 之后不会再被 stop 落盘写回', async () => {
    const events: string[] = [];
    persistence = {
      load: async () => [],
      save: async s => { events.push(`save:${s.id}`); },
      delete: async id => { events.push(`delete:${id}`); },
    };
    mocks.chat.mockImplementation(async (_messages: unknown, _onChunk: unknown, opts: { signal?: AbortSignal }) => {
      await new Promise<void>((_, reject) => {
        opts.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    });
    store = createChatStore({ isConfigured: () => true, persistence });
    await ready(store);
    const sid = store.getState().sessionId!;
    void store.send('会被删除的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.deleteSession(sid);
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(events).toContain(`delete:${sid}`);
    expect(events.at(-1)).toBe(`delete:${sid}`);
    expect(events.filter(event => event === `save:${sid}`)).toHaveLength(0);
  });

  it('忠实度质检：replaceText 覆盖回答，faithfulness 写入轮次并持久化', async () => {
    persistence = {
      load: async () => [],
      save: async s => { saved.push(s); },
      delete: async () => {},
    };
    mocks.chat.mockImplementation(async (
      _messages: unknown,
      onChunk: (t: string) => void,
      opts: { onReplaceText?: (t: string) => void; onFaithfulness?: (v: unknown) => void },
    ) => {
      onChunk('资料没有提到的内容。');
      // 非法状态应被忽略，不覆盖轮次上的有效结果。
      opts.onFaithfulness?.({ status: 'unknown' });
      opts.onReplaceText?.('只依据资料的回答 [1]');
      opts.onFaithfulness?.({ status: 'regenerated', issues: [{ sentence: '资料没有提到的内容。', reason: '资料未提及' }] });
    });
    store = createChatStore({ isConfigured: () => true, persistence });
    await ready(store);
    await store.send('严格依据资料回答');
    const turn = store.getState().turns[0];
    expect(turn.answer).toBe('只依据资料的回答 [1]');
    expect(turn.faithfulness).toEqual({
      status: 'regenerated',
      issues: [{ sentence: '资料没有提到的内容。', reason: '资料未提及' }],
    });
    await vi.waitFor(() => expect(saved.length).toBe(1));
    expect(saved[0].turns[0].answer).toBe('只依据资料的回答 [1]');
    expect(saved[0].turns[0].faithfulness?.status).toBe('regenerated');
  });

  it('正文结束即恢复输入区，质检结果在后台回写', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let markDone!: () => void;
    const answerDone = new Promise<void>(resolve => { markDone = resolve; });
    mocks.chat.mockImplementation(async (
      _messages: unknown,
      onChunk: (t: string) => void,
      opts: { onAnswerDone?: () => void; onFaithfulness?: (v: unknown) => void },
    ) => {
      onChunk('完整回答');
      opts.onAnswerDone?.();
      markDone();
      await gate;
      opts.onFaithfulness?.({ status: 'passed' });
    });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sending = store.send('严格依据资料回答');
    await answerDone;
    expect(store.getState().isStreaming).toBe(false);
    expect(store.getState().checking).toBe(true);
    expect(store.getState().turns[0].status).toBe('complete');
    release();
    await sending;
    expect(store.getState().checking).toBe(false);
    expect(store.getState().turns[0].faithfulness?.status).toBe('passed');
  });

  it('启动时从持久化恢复最近会话', async () => {
    const storedSession: StoredSession = {
      id: 'restored-1',
      title: '恢复的会话',
      createdAt: 100,
      updatedAt: 200,
      selectedModel: 'qwen',
      turns: [{ id: 't1', question: '旧问题', answer: '旧回答', status: 'complete', questionAt: 100, answerAt: 150 }],
    };
    persistence = {
      load: async () => [storedSession],
      save: async s => { saved.push(s); },
      delete: async () => {},
    };
    store = createChatStore({ isConfigured: () => true, persistence });
    await ready(store);
    expect(store.getState().sessionId).toBe('restored-1');
    expect(store.getState().selectedModel).toBe('qwen');
    expect(store.getState().turns).toHaveLength(1);
    expect(store.getState().turns[0].answer).toBe('旧回答');
    // 新问题带上恢复的历史
    await store.send('新问题');
    const [history] = mocks.chat.mock.calls[0];
    expect(history).toContainEqual({ role: 'user', content: '旧问题' });
    expect(history).toContainEqual({ role: 'assistant', content: '旧回答' });
  });

  it('initialSessionId：深链恢复时选中指定会话，而不是最近会话', async () => {
    const sessions: StoredSession[] = [
      {
        id: 'recent',
        title: '最近会话',
        createdAt: 300,
        updatedAt: 400,
        selectedModel: 'zhipu',
        turns: [{ id: 't2', question: '最近问题', answer: '最近回答', status: 'complete', questionAt: 300, answerAt: 350 }],
      },
      {
        id: 'linked',
        title: '深链会话',
        createdAt: 100,
        updatedAt: 200,
        selectedModel: 'qwen',
        turns: [{ id: 't1', question: '深链问题', answer: '深链回答', status: 'complete', questionAt: 100, answerAt: 150 }],
      },
    ];
    persistence = {
      load: async () => sessions,
      save: async s => { saved.push(s); },
      delete: async () => {},
    };
    store = createChatStore({ isConfigured: () => true, persistence, initialSessionId: 'linked' });
    await ready(store);
    expect(store.getState().sessionId).toBe('linked');
    expect(store.getState().selectedModel).toBe('qwen');
    expect(store.getState().turns[0].answer).toBe('深链回答');

    // 不存在的深链 id 回退到最近会话
    store = createChatStore({ isConfigured: () => true, persistence, initialSessionId: 'missing' });
    await ready(store);
    expect(store.getState().sessionId).toBe('recent');
  });

  it('置顶：排在未置顶会话之前、切换状态并持久化 pinned', async () => {
    const sessions: StoredSession[] = [
      {
        id: 'recent',
        title: '最近会话',
        createdAt: 300,
        updatedAt: 400,
        selectedModel: 'zhipu',
        turns: [{ id: 't2', question: '最近问题', answer: '最近回答', status: 'complete', questionAt: 300, answerAt: 350 }],
      },
      {
        id: 'older',
        title: '较早会话',
        createdAt: 100,
        updatedAt: 200,
        selectedModel: 'zhipu',
        turns: [{ id: 't1', question: '较早问题', answer: '较早回答', status: 'complete', questionAt: 100, answerAt: 150 }],
      },
    ];
    persistence = {
      load: async () => sessions,
      save: async s => { saved.push(s); },
      delete: async () => {},
    };
    store = createChatStore({ isConfigured: () => true, persistence });
    await ready(store);
    expect(store.getState().sessions.map(s => s.id)).toEqual(['recent', 'older']);

    store.pinSession('older');
    expect(store.getState().sessions.map(s => s.id)).toEqual(['older', 'recent']);
    expect(store.getState().sessions[0].pinned).toBe(true);
    await vi.waitFor(() => expect(saved.some(s => s.id === 'older' && s.pinned === true)).toBe(true));

    store.pinSession('older');
    expect(store.getState().sessions.find(s => s.id === 'older')?.pinned).toBe(false);
  });
});

describe('deleteTurn（删除轮次及之后）', () => {
  beforeEach(async () => {
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('问题一');
    await store.send('问题二');
    await store.send('问题三');
  });

  it('删除最后一轮：仅移除该轮，其余保留', () => {
    const { turns } = store.getState();
    store.deleteTurn(turns[2].id);
    const after = store.getState().turns;
    expect(after.map(t => t.question)).toEqual(['问题一', '问题二']);
    expect(store.getState().sessions[0].title).toBe('问题一');
  });

  it('删除中间轮：该轮及之后全部截断，标题不变', () => {
    const { turns } = store.getState();
    store.deleteTurn(turns[1].id);
    const after = store.getState().turns;
    expect(after.map(t => t.question)).toEqual(['问题一']);
    expect(store.getState().isStreaming).toBe(false);
    expect(store.getState().sessions[0].title).toBe('问题一');
  });

  it('删除首问（该轮及之后全删）：标题回「新对话」', () => {
    const { turns } = store.getState();
    store.deleteTurn(turns[0].id);
    const after = store.getState().turns;
    expect(after).toHaveLength(0);
    expect(store.getState().sessions[0].title).toBe('新对话');
  });

  it('不存在的 id：无操作', () => {
    store.deleteTurn('no-such-id');
    expect(store.getState().turns).toHaveLength(3);
  });

  it('流式进行中删除：先停止再截断，无残留流式轮', async () => {
    mocks.chat.mockImplementation(async () => new Promise(() => {}));
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    void store.send('挂起的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.deleteTurn(store.getState().turns[0].id);
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(false));
    expect(store.getState().turns).toHaveLength(0);
    expect(store.getState().sessions[0].title).toBe('新对话');
  });
});

describe('editTurn（编辑问题后追加到末尾重新发送）', () => {
  beforeEach(async () => {
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('问题一');
    await store.send('问题二');
    await store.send('问题三');
  });

  it('编辑中间轮：原有轮次全部保留，编辑内容作为新提问追加到末尾', async () => {
    const before = store.getState().turns;
    const ok = await store.editTurn(before[1].id, '问题二改');
    expect(ok).toBe(true);
    const { turns } = store.getState();
    expect(turns).toHaveLength(4);
    // 历史一条不动：原问题与回答都不受编辑影响。
    expect(turns[0]).toMatchObject({ id: before[0].id, question: '问题一', answer: '你好世界' });
    expect(turns[1]).toMatchObject({ id: before[1].id, question: '问题二', answer: '你好世界' });
    expect(turns[2]).toMatchObject({ id: before[2].id, question: '问题三' });
    // 编辑后的内容是新轮次，追加在末尾并完成生成。
    expect(turns[3].question).toBe('问题二改');
    expect(turns[3].id).not.toBe(before[1].id);
    expect(turns[3].status).toBe('complete');
    const [history] = mocks.chat.mock.calls[3];
    expect(history).toContainEqual({ role: 'user', content: '问题一' });
    expect(history).toContainEqual({ role: 'user', content: '问题二' });
    expect(history).toContainEqual({ role: 'user', content: '问题三' });
    expect(history.at(-1)).toEqual({ role: 'user', content: '问题二改' });
  });

  it('编辑首问：追加到末尾，原首问与会话标题保持不变', async () => {
    const title = store.getState().sessions[0].title;
    const first = store.getState().turns[0];
    await store.editTurn(first.id, '问题一改');
    const { turns, sessions } = store.getState();
    expect(turns).toHaveLength(4);
    expect(turns[0]).toMatchObject({ id: first.id, question: '问题一' });
    expect(turns[3].question).toBe('问题一改');
    expect(sessions[0].title).toBe(title);
  });

  it('空文本 / 不存在的 id / 流式中：拒绝且不改动', async () => {
    const { turns } = store.getState();
    await expect(store.editTurn(turns[0].id, '   ')).resolves.toBe(false);
    await expect(store.editTurn('no-such-id', '问题')).resolves.toBe(false);
    expect(store.getState().turns).toHaveLength(3);
    mocks.chat.mockImplementation(async () => new Promise(() => {}));
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    void store.send('挂起的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    const id = store.getState().turns[0].id;
    await expect(store.editTurn(id, '改')).resolves.toBe(false);
    expect(store.getState().notice).toContain('回复结束后再编辑');
    expect(store.getState().turns).toHaveLength(1);
    expect(store.getState().turns[0].question).toBe('挂起的问题');
  });
});

describe('会话切换与流式隔离', () => {
  /** 可控流：先吐一段，等外界放行再吐第二段并结束。 */
  function gatedStream() {
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    mocks.chat.mockImplementation(async (_messages: unknown, onChunk: (t: string) => void) => {
      onChunk('第一段');
      await gate;
      onChunk('第二段');
    });
    return { release };
  }

  it('切到别的会话不中断：内容仍写回发起会话', async () => {
    const { release } = gatedStream();
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sourceId = store.getState().sessionId!;

    void store.send('第一条');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));

    // 新开对话（等价于切走）：原会话的流不能被打断
    store.newSession();
    const nextId = store.getState().sessionId!;
    expect(nextId).not.toBe(sourceId);
    expect(store.getState().isStreaming).toBe(false); // 新会话没有流，输入区可用
    expect(store.getState().turns).toHaveLength(0);

    release();
    await vi.waitFor(() => {
      const source = store.getState().sessions.find(s => s.id === sourceId)!;
      expect(source.turns[0].status).toBe('complete');
    });

    const source = store.getState().sessions.find(s => s.id === sourceId)!;
    expect(source.turns[0].answer).toBe('第一段第二段');
    // 新会话不会串入内容
    const next = store.getState().sessions.find(s => s.id === nextId)!;
    expect(next.turns).toHaveLength(0);
  });

  it('切回仍在生成的会话：恢复“生成中”，可继续停止', async () => {
    const { release } = gatedStream();
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sourceId = store.getState().sessionId!;

    void store.send('第一条');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));

    store.newSession();
    expect(store.getState().isStreaming).toBe(false);

    store.switchSession(sourceId);
    expect(store.getState().isStreaming).toBe(true);

    release();
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(false));
    expect(store.getState().turns[0].status).toBe('complete');
  });

  it('两个会话可以各有一条流，互不打断', async () => {
    const { release } = gatedStream();
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const firstId = store.getState().sessionId!;

    void store.send('会话一的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));

    store.newSession();
    const secondId = store.getState().sessionId!;
    void store.send('会话二的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));

    // 两条流都在，切回第一个会话仍应看到生成中
    store.switchSession(firstId);
    expect(store.getState().isStreaming).toBe(true);
    store.switchSession(secondId);
    expect(store.getState().isStreaming).toBe(true);

    release();
    await vi.waitFor(() => {
      const first = store.getState().sessions.find(s => s.id === firstId)!;
      const second = store.getState().sessions.find(s => s.id === secondId)!;
      expect(first.turns[0].status).toBe('complete');
      expect(second.turns[0].status).toBe('complete');
    });
  });

  it('停止只影响当前会话，后台会话继续生成', async () => {
    const { release } = gatedStream();
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const firstId = store.getState().sessionId!;

    void store.send('会话一的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));

    store.newSession();
    const secondId = store.getState().sessionId!;
    void store.send('会话二的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));

    // 停在会话二
    store.stop();
    const second = store.getState().sessions.find(s => s.id === secondId)!;
    expect(second.turns[0].status).toBe('stopped');
    expect(store.getState().isStreaming).toBe(false);

    // 会话一不受影响
    const first = store.getState().sessions.find(s => s.id === firstId)!;
    expect(first.turns[0].status).toBe('streaming');
    store.switchSession(firstId);
    expect(store.getState().isStreaming).toBe(true);

    release();
    await vi.waitFor(() => {
      const done = store.getState().sessions.find(s => s.id === firstId)!;
      expect(done.turns[0].status).toBe('complete');
    });
  });

  it('异常轮不会把发送状态卡住：是 error 而不是 streaming', async () => {
    mocks.chat.mockImplementation(async () => { throw new Error('上游挂了'); });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('会失败的问题');
    expect(store.getState().turns[0].status).toBe('error');
    expect(store.getState().isStreaming).toBe(false);
    expect(store.getState().checking).toBe(false);
  });
});

describe('未读标记（unreadIds）', () => {
  /** 可控流：等外界放行后才结束。 */
  function gatedStream() {
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    mocks.chat.mockImplementation(async (_messages: unknown, onChunk: (t: string) => void) => {
      onChunk('第一段');
      await gate;
      onChunk('第二段');
    });
    return { release };
  }

  it('后台会话生成完 → 标记未读；打开后清除', async () => {
    const { release } = gatedStream();
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sourceId = store.getState().sessionId!;

    void store.send('第一条');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    // 生成过程中不算未读（侧栏显示转圈）
    expect(store.getState().unreadIds).toEqual([]);

    store.newSession();
    expect(store.getState().unreadIds).toEqual([]); // 还没生成完，不能提前标记

    release();
    await vi.waitFor(() => expect(store.getState().unreadIds).toEqual([sourceId]));

    // 打开即已读
    store.switchSession(sourceId);
    expect(store.getState().unreadIds).toEqual([]);

    // 再切走也不会重新冒出来
    store.newSession();
    expect(store.getState().unreadIds).toEqual([]);
  });

  it('当前会话自己生成完不标未读', async () => {
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('当前会话的问题');
    expect(store.getState().turns[0].status).toBe('complete');
    expect(store.getState().unreadIds).toEqual([]);
  });

  it('后台会话生成失败也算「有新内容」，同样标未读', async () => {
    let fail: () => void = () => {};
    const gate = new Promise<void>((_, reject) => { fail = () => reject(new Error('上游挂了')); });
    mocks.chat.mockImplementation(async () => { await gate; });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sourceId = store.getState().sessionId!;

    void store.send('会失败的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.newSession();
    fail();
    await vi.waitFor(() => expect(store.getState().unreadIds).toEqual([sourceId]));
    const source = store.getState().sessions.find(s => s.id === sourceId)!;
    expect(source.turns[0].status).toBe('error');
  });

  it('删除未读会话后从标记里移除', async () => {
    const { release } = gatedStream();
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sourceId = store.getState().sessionId!;

    void store.send('第一条');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.newSession();
    release();
    await vi.waitFor(() => expect(store.getState().unreadIds).toEqual([sourceId]));

    store.deleteSession(sourceId);
    expect(store.getState().unreadIds).toEqual([]);
  });
});

describe('未读标记（unreadIds）', () => {
  /** 可控流：等外界放行后才结束。 */
  function gatedStream() {
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    mocks.chat.mockImplementation(async (_messages: unknown, onChunk: (t: string) => void) => {
      onChunk('第一段');
      await gate;
      onChunk('第二段');
    });
    return { release };
  }

  it('后台会话生成完 → 标记未读；打开后清除', async () => {
    const { release } = gatedStream();
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sourceId = store.getState().sessionId!;

    void store.send('第一条');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    // 生成过程中不算未读（侧栏显示转圈）
    expect(store.getState().unreadIds).toEqual([]);

    store.newSession();
    expect(store.getState().unreadIds).toEqual([]); // 还没生成完，不能提前标记

    release();
    await vi.waitFor(() => expect(store.getState().unreadIds).toEqual([sourceId]));

    // 打开即已读
    store.switchSession(sourceId);
    expect(store.getState().unreadIds).toEqual([]);

    // 再切走也不会重新冒出来
    store.newSession();
    expect(store.getState().unreadIds).toEqual([]);
  });

  it('当前会话自己生成完不标未读', async () => {
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    await store.send('当前会话的问题');
    expect(store.getState().turns[0].status).toBe('complete');
    expect(store.getState().unreadIds).toEqual([]);
  });

  it('后台会话生成失败也算「有新内容」，同样标未读', async () => {
    let fail: () => void = () => {};
    const gate = new Promise<void>((_, reject) => { fail = () => reject(new Error('上游挂了')); });
    mocks.chat.mockImplementation(async () => { await gate; });
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sourceId = store.getState().sessionId!;

    void store.send('会失败的问题');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.newSession();
    fail();
    await vi.waitFor(() => expect(store.getState().unreadIds).toEqual([sourceId]));
    const source = store.getState().sessions.find(s => s.id === sourceId)!;
    expect(source.turns[0].status).toBe('error');
  });

  it('删除未读会话后从标记里移除', async () => {
    const { release } = gatedStream();
    store = createChatStore({ isConfigured: () => true });
    await ready(store);
    const sourceId = store.getState().sessionId!;

    void store.send('第一条');
    await vi.waitFor(() => expect(store.getState().isStreaming).toBe(true));
    store.newSession();
    release();
    await vi.waitFor(() => expect(store.getState().unreadIds).toEqual([sourceId]));

    store.deleteSession(sourceId);
    expect(store.getState().unreadIds).toEqual([]);
  });
});
