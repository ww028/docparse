import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimitError } from 'openai/core/error';
import type { GetEnv } from '../src/types';

/** mock openai SDK（不访问真实平台），行为与客户版测试一致。 */
const mocks = vi.hoisted(() => ({ create: vi.fn(), init: vi.fn() }));
vi.mock('openai', () => {
  class APIError extends Error { status?: number; }
  class APIConnectionError extends APIError {}
  class OpenAI {
    static APIError = APIError;
    static APIConnectionError = APIConnectionError;
    chat = { completions: { create: mocks.create } };
    constructor(config: unknown) { mocks.init(config); }
  }
  return { default: OpenAI };
});

function stream(chunks: object[]) {
  return (async function* () { for (const chunk of chunks) yield chunk; })();
}
const delta = (content: string, finish_reason: string | null = null) => ({ choices: [{ delta: { content }, finish_reason }] });
const messages = [{ role: 'user' as const, content: '你好' }];

/** 注入式环境（替代客户版的 vi.stubEnv('VITE_*')）。 */
const env: Record<string, string> = { ZHIPU_API_KEY: 'test-placeholder-not-a-real-key', SILICONFLOW_API_KEY: '' };
const getEnv: GetEnv = key => env[key];

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  env.ZHIPU_API_KEY = 'test-placeholder-not-a-real-key';
  env.SILICONFLOW_API_KEY = '';
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('本地直连 API 封装（模拟 SDK，不访问真实平台）', () => {
  it('空 key 不创建 SDK、不发送请求', async () => {
    env.ZHIPU_API_KEY = '';
    const { chat } = await import('../src/llm');
    await expect(chat(messages, vi.fn(), { getEnv })).rejects.toThrow('未配置对话通道');
    expect(mocks.init).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('以指定模型调用并逐段输出正文，忽略空 choices', async () => {
    mocks.create.mockResolvedValue(stream([{ choices: [] }, delta('你'), delta('好'), delta('', 'stop')]));
    const { chat } = await import('../src/llm');
    const onChunk = vi.fn();
    const signal = new AbortController().signal;
    await chat(messages, onChunk, { signal, getEnv });
    expect(mocks.create).toHaveBeenCalledWith({ model: 'glm-4.7-flash', messages, stream: true }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(mocks.init).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: 'test-placeholder-not-a-real-key',
      baseURL: 'https://open.bigmodel.cn/api/paas/v4',
      dangerouslyAllowBrowser: true,
      maxRetries: 0,
    }));
    expect(onChunk.mock.calls).toEqual([['你'], ['好']]);
  });
  it('取消信号阻止继续输出', async () => {
    mocks.create.mockResolvedValue(stream([delta('第一段'), delta('不应输出'), delta('', 'stop')]));
    const { chat } = await import('../src/llm');
    const controller = new AbortController();
    const chunks: string[] = [];
    await chat(messages, text => { chunks.push(text); controller.abort(); }, { signal: controller.signal, getEnv });
    expect(chunks).toEqual(['第一段']);
  });
  it('异常断流不被当成完成', async () => {
    mocks.create.mockResolvedValue(stream([delta('部分内容')]));
    const { chat } = await import('../src/llm');
    await expect(chat(messages, vi.fn(), { getEnv })).rejects.toThrow('结束标记');
  });
  it('长度限制保留内容并报告异常', async () => {
    mocks.create.mockResolvedValue(stream([delta('部分内容'), delta('', 'length')]));
    const { chat } = await import('../src/llm');
    const onChunk = vi.fn();
    await expect(chat(messages, onChunk, { getEnv })).rejects.toThrow('长度限制');
    expect(onChunk).toHaveBeenCalledWith('部分内容');
  });
  it('空正文不能假装成功', async () => {
    mocks.create.mockResolvedValue(stream([delta('', 'stop')]));
    const { chat } = await import('../src/llm');
    await expect(chat(messages, vi.fn(), { getEnv })).rejects.toThrow('没有返回正文');
  });
  it('非本机地址拒绝直连（hostname 注入，替代原 window.location）', async () => {
    const { chat } = await import('../src/llm');
    await expect(chat(messages, vi.fn(), { getEnv, hostname: 'example.com' })).rejects.toThrow('仅限本机开发');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.init).not.toHaveBeenCalled();
  });
  it('相对 baseURL（同源代理路径）自动拼接 origin 为绝对 URL，规避 SDK Invalid URL', async () => {
    mocks.create.mockResolvedValue(stream([delta('代理成功'), delta('', 'stop')]));
    vi.stubGlobal('location', { origin: 'http://localhost:5173' });
    try {
      const { chat } = await import('../src/llm');
      await chat(messages, vi.fn(), { getEnv, baseURL: '/api/zhipu' });
      expect(mocks.init).toHaveBeenCalledWith(expect.objectContaining({ baseURL: 'http://localhost:5173/api/zhipu' }));
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('生产环境（非回环地址）拒绝直连（语义等价原 DEV=false 校验）', async () => {
    const { chat } = await import('../src/llm');
    await expect(chat(messages, vi.fn(), { getEnv, hostname: '192.168.1.10' })).rejects.toThrow('仅限本机开发');
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('localOnly=false 时允许非本机（代理/服务端场景由调用方负责）', async () => {
    mocks.create.mockResolvedValue(stream([delta('代理成功'), delta('', 'stop')]));
    const { chat } = await import('../src/llm');
    await expect(chat(messages, vi.fn(), { getEnv, hostname: 'example.com', localOnly: false })).resolves.toBeUndefined();
    expect(mocks.init).toHaveBeenCalled();
  });
  it('生成参数：直连模式透传 temperature 与 max_tokens', async () => {
    mocks.create.mockResolvedValue(stream([delta('好', 'stop')]));
    const { chat } = await import('../src/llm');
    await chat(messages, vi.fn(), { getEnv, temperature: 0.3, maxTokens: 2048 });
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ temperature: 0.3, max_tokens: 2048 }),
      expect.anything(),
    );
  });
  it('生成参数越界时明确报错，不发起请求', async () => {
    const { chat } = await import('../src/llm');
    await expect(chat(messages, vi.fn(), { getEnv, temperature: 3 })).rejects.toThrow('temperature');
    await expect(chat(messages, vi.fn(), { getEnv, maxTokens: 10 })).rejects.toThrow('maxTokens');
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe('服务端通道的生成参数', () => {
  afterEach(async () => {
    const { setChatTransport } = await import('../src/transport');
    setChatTransport(null);
  });

  it('写入请求体，且显式参数覆盖业务扩展字段', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const { setChatTransport } = await import('../src/transport');
    setChatTransport({
      async request(req) {
        bodies.push(JSON.parse(req.body ?? '{}') as Record<string, unknown>);
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
          async streamText(onChunk) {
            onChunk('data: {"text":"好"}\n\ndata: {"done":true,"finishReason":"stop"}\n\n');
          },
        };
      },
    });
    const { chat } = await import('../src/llm');
    await chat(messages, vi.fn(), {
      chatEndpoint: '/api/chat',
      getEnv: () => undefined,
      getRequestBody: () => ({ temperature: 1.5, knowledge_base_ids: ['kb-1'] }),
      temperature: 0.2,
      maxTokens: 1024,
    });
    expect(bodies[0]).toMatchObject({ temperature: 0.2, maxTokens: 1024, knowledge_base_ids: ['kb-1'] });
  });

  it('未设置生成参数时请求体不出现这两个字段', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const { setChatTransport } = await import('../src/transport');
    setChatTransport({
      async request(req) {
        bodies.push(JSON.parse(req.body ?? '{}') as Record<string, unknown>);
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
          async streamText(onChunk) {
            onChunk('data: {"text":"好"}\n\ndata: {"done":true,"finishReason":"stop"}\n\n');
          },
        };
      },
    });
    const { chat } = await import('../src/llm');
    await chat(messages, vi.fn(), { chatEndpoint: '/api/chat', getEnv: () => undefined });
    expect(bodies[0]).not.toHaveProperty('temperature');
    expect(bodies[0]).not.toHaveProperty('maxTokens');
  });
});

describe('1305 有限退避与取消', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0); });

  it('按 5、10、20 秒等待，原消息与同一取消信号用于全部尝试', async () => {
    const { chat } = await import('../src/llm');
    const busy = new RateLimitError(429, { code: '1305' }, undefined, new Headers());
    mocks.create.mockRejectedValueOnce(busy).mockRejectedValueOnce(busy).mockRejectedValueOnce(busy)
      .mockResolvedValueOnce(stream([delta('成功'), delta('', 'stop')]));
    const onChunk = vi.fn();
    const onRetryState = vi.fn();
    const controller = new AbortController();
    const promise = chat(messages, onChunk, { signal: controller.signal, onRetryState, getEnv });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(onRetryState).toHaveBeenCalledWith({ phase: 'waiting', attempt: 1, maxRetries: 3, remainingSeconds: 5 });
    await vi.advanceTimersByTimeAsync(4999);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.create).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.create).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(20_000);
    await promise;
    expect(mocks.create).toHaveBeenCalledTimes(4);
    for (const call of mocks.create.mock.calls) {
      expect(call[0]).toEqual({ model: 'glm-4.7-flash', messages, stream: true });
      expect(call[1]).toEqual(expect.objectContaining({ signal: expect.any(AbortSignal) }));
    }
    expect(onChunk).toHaveBeenCalledExactlyOnceWith('成功');
    expect(onRetryState).toHaveBeenLastCalledWith(null);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('等待采用正向随机抖动，不早于基础等待时间', async () => {
    vi.mocked(Math.random).mockReturnValue(0.5);
    const { chat } = await import('../src/llm');
    mocks.create.mockRejectedValueOnce(new RateLimitError(429, { code: '1305' }, undefined, new Headers()))
      .mockResolvedValueOnce(stream([delta('成功'), delta('', 'stop')]));
    const promise = chat(messages, vi.fn(), { getEnv });
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    await promise;
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it('等待期间取消立即结束且不再请求，不残留定时器', async () => {
    const { chat } = await import('../src/llm');
    mocks.create.mockRejectedValue(new RateLimitError(429, { code: '1305' }, undefined, new Headers()));
    const controller = new AbortController();
    const onRetryState = vi.fn();
    const promise = chat(messages, vi.fn(), { signal: controller.signal, onRetryState, getEnv });
    await vi.advanceTimersByTimeAsync(1000);
    expect(onRetryState).toHaveBeenLastCalledWith(expect.objectContaining({ remainingSeconds: 4 }));
    controller.abort();
    await promise;
    await vi.runAllTimersAsync();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(onRetryState).toHaveBeenLastCalledWith(null);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('已取消的请求不创建 SDK', async () => {
    const { chat } = await import('../src/llm');
    const controller = new AbortController();
    controller.abort();
    await chat(messages, vi.fn(), { signal: controller.signal, getEnv });
    expect(mocks.init).not.toHaveBeenCalled();
  });

  it('已输出部分正文后即使 1305 也不重发', async () => {
    const { chat } = await import('../src/llm');
    const busy = new RateLimitError(429, { code: '1305' }, undefined, new Headers());
    mocks.create.mockResolvedValue((async function* () { yield delta('部分正文'); throw busy; })());
    const onChunk = vi.fn();
    await expect(chat(messages, onChunk, { getEnv })).rejects.toBe(busy);
    expect(onChunk).toHaveBeenCalledExactlyOnceWith('部分正文');
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['1302', '1113', '1311', '1399'])('%s 不自动重试', async code => {
    const { chat } = await import('../src/llm');
    const error = new RateLimitError(429, { code }, undefined, new Headers());
    mocks.create.mockRejectedValue(error);
    await expect(chat(messages, vi.fn(), { getEnv })).rejects.toBe(error);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('网络错误不自动重试', async () => {
    const { chat } = await import('../src/llm');
    mocks.create.mockRejectedValue(new Error('Connection error'));
    await expect(chat(messages, vi.fn(), { getEnv })).rejects.toThrow('Connection error');
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
});

describe('智谱业务错误提示', () => {
  it.each([
    ['1305', '服务繁忙'],
    ['1302', '请求频率'],
    ['1113', '账户已欠费'],
    ['1308', '使用上限'],
    ['1309', '套餐已到期'],
    ['1310', '每周或每月'],
    ['1311', '模型权限'],
    ['1313', '使用策略'],
    ['1314', '企业套餐已失效'],
    ['1315', '企业编程套餐'],
    ...['1316', '1317', '1318', '1319', '1320', '1321'].map(code => [code, '消费限额']),
  ])('真实 SDK RateLimitError 的 %s 显示对应原因', async (code, expected) => {
    const { getChatError } = await import('../src/llm');
    const error = new RateLimitError(429, { code, message: '上游消息' }, undefined, new Headers());
    expect(getChatError(error)).toContain(expected);
    expect(getChatError(error)).toContain(code);
    if (code === '1305') expect(getChatError(error)).not.toMatch(/欠费|充值|额度/);
  });

  it('兼容嵌套的数字业务码', async () => {
    const { getChatError } = await import('../src/llm');
    const error = Object.assign(new Error('上游消息'), { status: 429, error: { code: 1305 } });
    expect(getChatError(error)).toContain('服务繁忙');
  });

  it('未知 429 保留数字业务码，不误判欠费，不回显上游敏感原文', async () => {
    const { getChatError } = await import('../src/llm');
    const error = new RateLimitError(429, { code: '1399', message: 'sensitive-upstream-detail' }, undefined, new Headers());
    expect(getChatError(error)).toContain('1399');
    expect(getChatError(error)).not.toMatch(/充值|欠费|sensitive-upstream-detail/);
  });

  it('缺失业务码时保留 HTTP 429，不回显未知非数字 code', async () => {
    const { getChatError } = await import('../src/llm');
    const error = Object.assign(new Error('secret-value'), { status: 429, code: 'secret-value' });
    expect(getChatError(error)).toContain('HTTP 429');
    expect(getChatError(error)).not.toContain('secret-value');
  });

  it('真实 1305 用尽有限重试后仍显示繁忙', async () => {
    vi.useFakeTimers();
    const { chat, getChatError } = await import('../src/llm');
    const upstream = new RateLimitError(429, { code: '1305', message: '该模型当前访问量过大' }, undefined, new Headers());
    mocks.create.mockRejectedValue(upstream);
    const caught = chat(messages, vi.fn(), { getEnv }).catch(error => error);
    await vi.runAllTimersAsync();
    expect(getChatError(await caught)).toContain('1305');
    expect(mocks.create).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('双平台调用与上下文', () => {
  it('Qwen 使用独立 key、平台完整 baseURL 和完整 API ID，原样发送历史', async () => {
    env.SILICONFLOW_API_KEY = 'siliconflow-test-not-real';
    const { chat } = await import('../src/llm');
    const history = [
      { role: 'system' as const, content: '中文回答' },
      { role: 'user' as const, content: '记住苹果' },
      { role: 'assistant' as const, content: '已记住苹果' },
      { role: 'user' as const, content: '刚才说了什么' },
    ];
    mocks.create.mockResolvedValue(stream([delta('苹果'), delta('', 'stop')]));
    await chat(history, vi.fn(), { modelKey: 'qwen', getEnv });
    expect(mocks.init).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: 'siliconflow-test-not-real',
      baseURL: 'https://api.siliconflow.cn/v1',
    }));
    expect(mocks.create).toHaveBeenCalledWith({ model: 'Qwen/Qwen2.5-7B-Instruct', messages: history, stream: true }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('硅基 key 缺失时不复用智谱 key，不请求', async () => {
    const { chat } = await import('../src/llm');
    await expect(chat(messages, vi.fn(), { modelKey: 'qwen', getEnv })).rejects.toThrow('SILICONFLOW_API_KEY');
    expect(mocks.init).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('切回 GLM 使用智谱 key 与平台 baseURL，保留同一消息数组', async () => {
    env.SILICONFLOW_API_KEY = 'siliconflow-test-not-real';
    const { chat } = await import('../src/llm');
    mocks.create.mockImplementation(async () => stream([delta('成功'), delta('', 'stop')]));
    await chat(messages, vi.fn(), { modelKey: 'qwen', getEnv });
    await chat(messages, vi.fn(), { modelKey: 'zhipu', getEnv });
    expect(mocks.init).toHaveBeenLastCalledWith(expect.objectContaining({
      apiKey: 'test-placeholder-not-a-real-key',
      baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    }));
    expect(mocks.create).toHaveBeenLastCalledWith({ model: 'glm-4.7-flash', messages, stream: true }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('Xing 复用硅基流动 key、baseURL 与完整 API ID', async () => {
    env.SILICONFLOW_API_KEY = 'siliconflow-test-not-real';
    const { chat } = await import('../src/llm');
    mocks.create.mockResolvedValue(stream([delta('你好'), delta('', 'stop')]));
    await chat(messages, vi.fn(), { modelKey: 'xing', getEnv });
    expect(mocks.init).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: 'siliconflow-test-not-real',
      baseURL: 'https://api.siliconflow.cn/v1',
    }));
    expect(mocks.create).toHaveBeenCalledWith({ model: 'XingChenAGI/Xing4.0-29B', messages, stream: true }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('硅基的同名业务码不触发智谱重试或映射', async () => {
    env.SILICONFLOW_API_KEY = 'siliconflow-test-not-real';
    const { chat, getChatError } = await import('../src/llm');
    const error = new RateLimitError(429, { code: '1305' }, undefined, new Headers());
    mocks.create.mockRejectedValue(error);
    await expect(chat(messages, vi.fn(), { modelKey: 'qwen', getEnv })).rejects.toBe(error);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(getChatError(error, 'siliconflow')).toContain('硅基流动');
    expect(getChatError(error, 'siliconflow')).not.toContain('1305');
  });
});

describe('限流自动切换（failover）相关能力', () => {
  it('rateLimitRetries=0 时首次 1305 立即失败，不做退避等待（供上层切换模型）', async () => {
    vi.useFakeTimers();
    const busy = new RateLimitError(429, { code: '1305' }, undefined, new Headers());
    mocks.create.mockRejectedValue(busy);
    const { chat } = await import('../src/llm');
    await expect(chat(messages, vi.fn(), { getEnv, rateLimitRetries: 0 })).rejects.toThrow('繁忙');
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
  it('rateLimitRetries=1 时只退避一次后失败', async () => {
    vi.useFakeTimers();
    const busy = new RateLimitError(429, { code: '1305' }, undefined, new Headers());
    mocks.create.mockRejectedValue(busy);
    const { chat } = await import('../src/llm');
    const caught = chat(messages, vi.fn(), { getEnv, rateLimitRetries: 1 }).catch(error => error);
    await vi.advanceTimersByTimeAsync(6000);
    expect(((await caught) as Error).message).toMatch(/繁忙/);
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });
  it('isRateLimitError：智谱 1305/1302 为限流类，401/404 与其他业务码不是', async () => {
    const { isRateLimitError } = await import('../src/llm');
    const withStatus = (status: number, code?: unknown) => Object.assign(new Error('上游错误'), status ? { status, error: { code } } : { error: { code } });
    expect(isRateLimitError(new RateLimitError(429, { code: '1305' }, undefined, new Headers()), 'zhipu')).toBe(true);
    expect(isRateLimitError(new RateLimitError(429, { code: '1302' }, undefined, new Headers()), 'zhipu')).toBe(true);
    expect(isRateLimitError(withStatus(401, 'invalid'), 'zhipu')).toBe(false);
    expect(isRateLimitError(withStatus(404), 'zhipu')).toBe(false);
    expect(isRateLimitError(new RateLimitError(429, { code: '1310' }, undefined, new Headers()), 'zhipu')).toBe(false);
    expect(isRateLimitError(new Error('普通错误'), 'zhipu')).toBe(false);
  });
  it('isRateLimitError：硅基流动 HTTP 429 即视为限流类', async () => {
    const { isRateLimitError } = await import('../src/llm');
    const withStatus = (status: number) => Object.assign(new Error('上游错误'), { status });
    expect(isRateLimitError(new RateLimitError(429, { code: '1305' }, undefined, new Headers()), 'siliconflow')).toBe(true);
    expect(isRateLimitError(withStatus(401), 'siliconflow')).toBe(false);
    expect(isRateLimitError(withStatus(404), 'siliconflow')).toBe(false);
  });
});

describe('思考过程（reasoning）流式提取', () => {
  it('delta.reasoning_content 增量回调，正文输出不受影响', async () => {
    const reasoningDelta = (content: string) => ({ choices: [{ delta: { reasoning_content: content } }] });
    mocks.create.mockResolvedValue(stream([
      reasoningDelta('先分析问题'),
      reasoningDelta('，再给出答案'),
      delta('答案来了', 'stop'),
    ]));
    const { chat } = await import('../src/llm');
    const onReasoning = vi.fn();
    const onChunk = vi.fn();
    await chat(messages, onChunk, { onReasoning, getEnv });
    expect(onReasoning.mock.calls).toEqual([['先分析问题'], ['，再给出答案']]);
    expect(onChunk.mock.calls).toEqual([['答案来了']]);
  });
  it('delta.reasoning 别名同样提取（兼容部分平台字段名）', async () => {
    const aliasDelta = (content: string) => ({ choices: [{ delta: { reasoning: content } }] });
    mocks.create.mockResolvedValue(stream([aliasDelta('思考中'), delta('正文', 'stop')]));
    const { chat } = await import('../src/llm');
    const onReasoning = vi.fn();
    await chat(messages, vi.fn(), { onReasoning, getEnv });
    expect(onReasoning).toHaveBeenCalledWith('思考中');
  });
  it('平台不返回 reasoning 时不触发回调', async () => {
    mocks.create.mockResolvedValue(stream([delta('正文', 'stop')]));
    const { chat } = await import('../src/llm');
    const onReasoning = vi.fn();
    await chat(messages, vi.fn(), { onReasoning, getEnv });
    expect(onReasoning).not.toHaveBeenCalled();
  });
});

describe('流式静默超时（StreamIdleError）', () => {
  it('静默超时错误具备可识别的名称与提示文案，可被上层当作可切换错误', async () => {
    const { StreamIdleError, getChatError } = await import('../src/llm');
    const err = new StreamIdleError();
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('StreamIdleError');
    expect(err.message).toContain('长时间无数据');
    expect(getChatError(err)).toContain('长时间无数据');
  });
  it('静默超时不是限流类错误（isRateLimitError 为 false，由上层单独识别）', async () => {
    const { StreamIdleError, isRateLimitError } = await import('../src/llm');
    expect(isRateLimitError(new StreamIdleError(), 'zhipu')).toBe(false);
  });
});
