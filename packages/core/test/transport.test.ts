import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chat, getChatTransport, setChatTransport, type ChatTransport } from '../src/index.js';

const messages = [{ role: 'user' as const, content: '你好' }];

/** 组装一段 SSE 文本流。 */
function sse(...frames: string[]): string {
  return frames.join('\n\n') + '\n\n';
}

describe('ChatTransport 传输适配器', () => {
  beforeEach(() => {
    setChatTransport(null);
  });
  afterEach(() => {
    setChatTransport(null);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('默认传输为浏览器 fetch 实现，可注入后恢复', () => {
    expect(getChatTransport()).toBeDefined();
    const fake: ChatTransport = { request: vi.fn() };
    setChatTransport(fake);
    expect(getChatTransport()).toBe(fake);
    setChatTransport(null);
    expect(getChatTransport()).toBeDefined();
  });

  it('代理模式下自定义 transport 生效：SSE 解析、分片回调、结束标记', async () => {
    const request = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
      streamText: async (onChunk: (chunk: string) => void) => {
        // 模拟 wx.connectSocket 分片：正文拆成两片 + done 结束
        onChunk('data: {"text":"你"}');
        onChunk('\n\ndata: {"text":"好"}');
        onChunk('\n\ndata: {"done":true,"finishReason":"stop"}\n\n');
      },
    }));
    setChatTransport({ request });

    const chunks: string[] = [];
    await chat(messages, (text) => chunks.push(text), {
      chatEndpoint: '/api/chat',
      getEnv: () => undefined,
    });

    expect(chunks).toEqual(['你', '好']);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: '/api/chat',
      method: 'POST',
      headers: expect.objectContaining({ Accept: 'text/event-stream' }),
    }));
  });

  it('质检事件：answerDone 先结束生成态，checking 不产生正文，replaceText 覆盖回答，faithfulness 触发回调', async () => {
    const request = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
      streamText: async (onChunk: (chunk: string) => void) => {
        onChunk('data: {"text":"原回答"}\n\n');
        onChunk('data: {"answerDone":true}\n\n');
        onChunk('data: {"checking":true}\n\n');
        onChunk('data: {"replaceText":"只依据资料的回答 [1]","faithfulness":{"status":"regenerated","issues":[{"sentence":"原回答","reason":"资料未提及"}]}}\n\n');
        onChunk('data: {"done":true,"finishReason":"stop"}\n\n');
      },
    }));
    setChatTransport({ request });

    const chunks: string[] = [];
    const replacements: string[] = [];
    const reports: unknown[] = [];
    let answerDone = 0;
    await chat(messages, (text) => chunks.push(text), {
      chatEndpoint: '/api/chat',
      getEnv: () => undefined,
      onAnswerDone: () => { answerDone += 1; },
      onReplaceText: text => replacements.push(text),
      onFaithfulness: value => reports.push(value),
    });

    expect(answerDone).toBe(1);
    expect(chunks).toEqual(['原回答']);
    expect(replacements).toEqual(['只依据资料的回答 [1]']);
    expect(reports).toEqual([{ status: 'regenerated', issues: [{ sentence: '原回答', reason: '资料未提及' }] }]);
  });

  it('画图事件：kind/modelLabel 先声明轮次，images 即使没有正文也视为有效结果', async () => {
    const request = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
      streamText: async (onChunk: (chunk: string) => void) => {
        onChunk(sse(
          'data: {"kind":"image","modelLabel":"Kolors（可图）"}',
          'data: {"images":[{"url":"/api/images/a/b?token=x","name":"生成图 1","size":100,"width":1024,"height":1024}]}',
          'data: {"answerDone":true}',
          'data: {"done":true,"finishReason":"stop"}',
        ));
      },
    }));
    setChatTransport({ request });

    const metas: unknown[] = [];
    const images: unknown[] = [];
    await chat(messages, vi.fn(), {
      chatEndpoint: '/api/chat',
      getEnv: () => undefined,
      onTurnMeta: meta => metas.push(meta),
      onImages: value => images.push(value),
    });

    expect(metas).toEqual([{ kind: 'image', modelLabel: 'Kolors（可图）' }]);
    expect(images).toEqual([[
      { url: '/api/images/a/b?token=x', name: '生成图 1', size: 100, width: 1024, height: 1024 },
    ]]);
  });

  it('自定义 transport 返回非 2xx 时转换为结构化错误（status 透传）', async () => {
    const request = vi.fn(async () => ({
      ok: false,
      status: 502,
      json: async () => ({ error: { status: 429, code: '1305', message: '模型繁忙' } }),
    }));
    setChatTransport({ request });

    await expect(chat(messages, vi.fn(), {
      chatEndpoint: '/api/chat',
      getEnv: () => undefined,
      rateLimitRetries: 0,
    })).rejects.toMatchObject({ status: 429, error: { code: '1305' } });
  });

  it('SSE 兼容 CRLF 换行（\r\n\r\n 分帧、\r\n 分行）', async () => {
    const request = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
      streamText: async (onChunk: (chunk: string) => void) => {
        onChunk('data: {"text":"第一段"}\r\n\r\n');
        onChunk('data: {"text":"第二段"}\r\n\r\ndata: {"done":true,"finishReason":"stop"}\r\n\r\n');
      },
    }));
    setChatTransport({ request });

    const chunks: string[] = [];
    await chat(messages, (text) => chunks.push(text), {
      chatEndpoint: '/api/chat',
      getEnv: () => undefined,
    });

    expect(chunks).toEqual(['第一段', '第二段']);
  });

  it('已有正文后静默超时：抛 StreamIdleError，不能把半截回答当成完整回复', async () => {
    vi.useFakeTimers();
    const request = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
      streamText: async (onChunk: (chunk: string) => void, signal?: AbortSignal) => {
        onChunk('data: {"text":"半截"}\n\n');
        // 模拟浏览器 reader：abort 后 streamText 正常返回，而不是抛错。
        await new Promise<void>(resolve => { signal?.addEventListener('abort', () => resolve(), { once: true }); });
      },
    }));
    setChatTransport({ request });
    const { StreamIdleError } = await import('../src/llm.js');

    const chunks: string[] = [];
    const pending = chat(messages, (text) => chunks.push(text), {
      chatEndpoint: '/api/chat',
      getEnv: () => undefined,
      idleTimeoutMs: 1000,
    }).catch(error => error);
    await vi.advanceTimersByTimeAsync(3000);

    expect(await pending).toBeInstanceOf(StreamIdleError);
    expect(chunks).toEqual(['半截']);
  });

  it('只吐思考没有正文：抛 StreamNoTextError，交由上层切换模型', async () => {
    vi.useFakeTimers();
    const request = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
      streamText: async (onChunk: (chunk: string) => void, signal?: AbortSignal) => {
        // 持续吐 reasoning：静默计时器会被不断重置，只有「正文首字」这道能拦住。
        onChunk('data: {"reasoning":"让我想想"}\n\n');
        await new Promise<void>(resolve => { signal?.addEventListener('abort', () => resolve(), { once: true }); });
      },
    }));
    setChatTransport({ request });
    const { StreamNoTextError } = await import('../src/llm.js');

    const chunks: string[] = [];
    const pending = chat(messages, (text) => chunks.push(text), {
      chatEndpoint: '/api/chat',
      getEnv: () => undefined,
      idleTimeoutMs: 60_000,     // 静默超时永远不触发
      firstTextTimeoutMs: 2_000, // 只卡正文首字
    }).catch(error => error);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await pending).toBeInstanceOf(StreamNoTextError);
    expect(chunks).toEqual([]);
  });

  it('推理专项模型默认给更宽的首字预算：静默超时仍先兜底', async () => {
    const { FIRST_TEXT_TIMEOUT_MS } = await import('../src/llm.js');
    expect(FIRST_TEXT_TIMEOUT_MS).toBe(60_000);
  });

  it('默认浏览器 transport 走全局 fetch：分片解码与回调', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"text":"第一段"}\n\ndata: {"text":"第二段"}\n\n'));
        controller.enqueue(new TextEncoder().encode('data: {"done":true,"finishReason":"stop"}\n\n'));
        controller.close();
      },
    });
    const fetchMock = vi.fn(async () => new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const chunks: string[] = [];
    await chat(messages, (text) => chunks.push(text), {
      chatEndpoint: '/api/chat',
      getEnv: () => undefined,
    });

    expect(chunks).toEqual(['第一段', '第二段']);
    expect(fetchMock).toHaveBeenCalled();
  });
});
