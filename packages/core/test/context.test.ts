import { describe, expect, it } from 'vitest';
import { estimateTokens, estimateMessagesTokens, truncateMessages, buildContextUsage } from '../src/context';

const LONG_CHINESE = '汉'.repeat(100);
const LONG_ENGLISH = 'a'.repeat(400);

describe('上下文估算与截断（context.ts）', () => {
  it('estimateTokens：中文约 1 token/字，英文约 4 字符/token', () => {
    expect(estimateTokens(LONG_CHINESE)).toBe(100);
    expect(estimateTokens(LONG_ENGLISH)).toBe(100);
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('你好 hello')).toBe(2 + Math.ceil(6 / 4));
  });

  it('estimateMessagesTokens：累加各消息并计入固定开销', () => {
    const messages = [
      { role: 'system' as const, content: '你好' },
      { role: 'user' as const, content: 'hello' },
    ];
    expect(estimateMessagesTokens(messages)).toBe(estimateTokens('你好') + estimateTokens('hello') + 4 * 2);
  });

  it('truncateMessages：不超限时原样返回、不丢轮', () => {
    const messages = [
      { role: 'system' as const, content: 's' },
      { role: 'user' as const, content: '问题一' },
      { role: 'assistant' as const, content: '回答一' },
      { role: 'user' as const, content: '问题二' },
    ];
    const result = truncateMessages(messages, 10_000);
    expect(result.droppedTurns).toBe(0);
    expect(result.messages).toEqual(messages);
  });

  it('truncateMessages：超限时从最早对话对开始丢弃，直到不超', () => {
    const system = { role: 'system' as const, content: 's' };
    const makeTurn = (n: number) => [
      { role: 'user' as const, content: `问题${n}` + '很长的内容'.repeat(60) },
      { role: 'assistant' as const, content: `回答${n}` + '很长的内容'.repeat(60) },
    ];
    const messages = [system, ...makeTurn(1), ...makeTurn(2), ...makeTurn(3), { role: 'user' as const, content: '当前问题' }];
    const limit = estimateTokens('很长的内容'.repeat(60)) * 2 * 2 + 60; // 只能容纳约 2 轮
    const result = truncateMessages(messages, limit);
    expect(result.droppedTurns).toBeGreaterThan(0);
    expect(result.messages[0]).toEqual(system);
    expect(result.messages[result.messages.length - 1].content).toBe('当前问题');
    expect(estimateMessagesTokens(result.messages)).toBeLessThanOrEqual(limit * 0.95 + 10);
  });

  it('truncateMessages：单轮内容即超限时抛错', () => {
    const messages = [
      { role: 'system' as const, content: 's' },
      { role: 'user' as const, content: '超长内容'.repeat(1000) },
    ];
    expect(() => truncateMessages(messages, 100)).toThrow(/上下文上限/);
  });

  it('buildContextUsage：按历史 + 输入计算占用、占比与超限标记', () => {
    const history = [
      { role: 'user' as const, content: '问题一' },
      { role: 'assistant' as const, content: '回答一' },
    ];
    const usage = buildContextUsage(history, '当前输入', 10_000);
    expect(usage.limit).toBe(10_000);
    expect(usage.used).toBeGreaterThan(estimateTokens('问题一') + estimateTokens('回答一') + estimateTokens('当前输入'));
    expect(usage.ratio).toBeGreaterThan(0);
    expect(usage.ratio).toBeLessThan(1);
    expect(usage.exceeds).toBe(false);

    const over = buildContextUsage(history, 'x'.repeat(50_000), 10_000);
    expect(over.exceeds).toBe(true);
    expect(over.ratio).toBe(1);
  });
});
