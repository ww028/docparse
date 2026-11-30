import { describe, expect, it } from 'vitest';
import {
  sessionToJSON,
  sessionToMarkdown,
  sessionToStored,
  type ExportableSession,
} from '../src/session-export';

const session: ExportableSession = {
  id: 's1',
  title: '导出测试会话',
  createdAt: Date.UTC(2026, 0, 2, 3, 4),
  updatedAt: Date.UTC(2026, 0, 3, 4, 5),
  selectedModel: 'zhipu',
  pinned: true,
  turns: [
    {
      kind: 'text',
      id: 't1',
      question: '这张图是什么？',
      content: [
        { type: 'text', text: '这张图是什么？' },
        { type: 'image_url', image_url: { url: 'https://private.example/image?sig=secret' } },
      ],
      answer: '是一张测试图片。',
      status: 'complete',
      modelKey: 'zhipu',
      questionAt: Date.UTC(2026, 0, 2, 3, 4),
      answerAt: Date.UTC(2026, 0, 2, 3, 5),
    },
    {
      kind: 'text',
      id: 't2',
      question: '继续',
      answer: '半截回答',
      status: 'streaming',
      modelKey: 'zhipu',
      questionAt: Date.UTC(2026, 0, 2, 3, 6),
    },
  ],
};

describe('会话导出', () => {
  it('sessionToStored：保留置顶状态，流式中途导出按已停止处理', () => {
    const stored = sessionToStored(session);
    expect(stored.id).toBe('s1');
    expect(stored.pinned).toBe(true);
    expect(stored.schemaVersion).toBe(2);
    expect(stored.turns[0].status).toBe('complete');
    expect(stored.turns[1].status).toBe('stopped');
    expect(stored.turns[1]).not.toHaveProperty('retryState');
  });

  it('Markdown：包含元信息与逐轮正文，不泄露附件签名 URL', () => {
    const markdown = sessionToMarkdown(session);
    expect(markdown).toContain('# 导出测试会话');
    expect(markdown).toContain('会话 ID: s1');
    expect(markdown).toContain('默认模型: GLM-4.7-Flash');
    expect(markdown).toContain('## 用户');
    expect(markdown).toContain('这张图是什么？');
    expect(markdown).toContain('附件：1 个');
    expect(markdown).toContain('## 助手 · GLM-4.7-Flash · 已完成');
    expect(markdown).toContain('是一张测试图片。');
    expect(markdown).toContain('## 助手 · GLM-4.7-Flash · 已停止');
    expect(markdown).toContain('半截回答');
    expect(markdown).not.toContain('private.example');
    expect(markdown).not.toContain('secret');
  });

  it('JSON：结构与服务端持久化一致', () => {
    const parsed = JSON.parse(sessionToJSON(session)) as Record<string, unknown>;
    expect(parsed.id).toBe('s1');
    expect(parsed.pinned).toBe(true);
    expect(Array.isArray(parsed.turns)).toBe(true);
    expect((parsed.turns as Array<{ status: string }>)[1].status).toBe('stopped');
  });
});
