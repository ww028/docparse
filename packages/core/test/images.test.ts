import { afterEach, describe, expect, it, vi } from 'vitest';
import { chat } from '../src/llm';
import { DEFAULT_MODEL_OPTIONS, getModelCapabilities } from '../src/models';
import { validateChatMessages } from '../src/messages';
import { setChatTransport } from '../src/transport';
import type { ImageMessage } from '../src/types';

const mocks = vi.hoisted(() => ({ create: vi.fn(), init: vi.fn() }));
vi.mock('openai', () => ({
  default: class {
    chat = { completions: { create: mocks.create } };
    constructor(options: unknown) { mocks.init(options); }
  },
}));

const message: ImageMessage = {
  role: 'user',
  content: [
    { type: 'image_url', image_url: { url: 'https://example.org/document.png' } },
    { type: 'text', text: 'OCR:' },
  ],
};

afterEach(() => { vi.clearAllMocks(); setChatTransport(null); });

describe('图片模型协议', () => {
  it('调用方可声明自定义模型能力，未声明的旧配置保持文本能力', () => {
    const custom = [{ ...DEFAULT_MODEL_OPTIONS[0], model: 'custom-vision-model', capabilities: ['text', 'image'] as const }];
    expect(getModelCapabilities('zhipu', custom)).toEqual(['text', 'image']);
    expect(getModelCapabilities('zhipu')).toEqual(['text']);
  });
  it('文本模型拒绝图片且不创建 SDK', async () => {
    await expect(chat([message], vi.fn(), { modelKey: 'zhipu', apiKey: 'test-key' })).rejects.toThrow('不支持图片');
    expect(mocks.init).not.toHaveBeenCalled();
  });

  it('OCR 模型需要图片，Qwen 视觉模型可接受文字', () => {
    expect(() => validateChatMessages([{ role: 'user', content: '你好' }], getModelCapabilities('paddle_ocr_vl'))).toThrow('需要图片');
    expect(() => validateChatMessages([{ role: 'user', content: '你好' }], getModelCapabilities('qwen3_5_4b'))).not.toThrow();
  });

  it.each(['blob:http://localhost/photo', '/tmp/image.png', 'data:image/png;base64,', 'javascript:alert(1)'])('拒绝平台无法读取的图片地址 %s', url => {
    expect(() => validateChatMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url } }] }], ['image'])).toThrow('图片需要');
  });

  it('支持多个图片和 Base64 data URL', () => {
    expect(() => validateChatMessages([{
      role: 'user',
      content: [
        ...message.content,
        { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=', detail: 'high' } },
      ],
    }], ['image', 'ocr'])).not.toThrow();
  });

  it('直连保留图片协议、完整模型 ID 和流式结果', async () => {
    mocks.create.mockResolvedValue((async function* () {
      yield { choices: [{ delta: { content: '识别文字' }, finish_reason: 'stop' }] };
    })());
    const onChunk = vi.fn();
    await chat([message], onChunk, {
      modelKey: 'paddle_ocr_vl', apiKey: 'test-key', idleTimeoutMs: 120_000,
    });
    expect(mocks.create).toHaveBeenCalledWith({
      model: 'PaddlePaddle/PaddleOCR-VL-1.5', messages: [message], stream: true,
    }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(onChunk).toHaveBeenCalledWith('识别文字');
  });

  it('服务端通道保留图片内容，不发送本机 key', async () => {
    const request = vi.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => ({}),
      streamText: async (onText: (chunk: string) => void) => onText('data: {"text":"OCR"}\n\ndata: {"done":true,"finishReason":"stop"}\n\n'),
    });
    setChatTransport({ request });
    await chat([message], vi.fn(), { modelKey: 'deepseek_ocr', chatEndpoint: '/custom/chat' });
    const options = request.mock.calls[0][0];
    expect(options.url).toBe('/custom/chat');
    expect(JSON.parse(options.body)).toEqual({ modelKey: 'deepseek_ocr', messages: [message] });
    expect(options.headers).not.toHaveProperty('Authorization');
    expect(mocks.init).not.toHaveBeenCalled();
  });
});
