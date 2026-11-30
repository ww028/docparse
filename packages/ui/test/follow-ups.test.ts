import { describe, expect, it } from 'vitest';
import { splitFollowUps } from '../src/follow-ups';

describe('splitFollowUps 解析「可以接着问」', () => {
  it('把末尾编号列表拆成按钮数据，正文不含引导语', () => {
    const answer = [
      '重构是为了省内存。',
      '',
      '可以接着问：',
      '1. 重构前后内存差多少？',
      '2. 灰度切换怎么保证数据一致？',
      '3. 还踩过哪些坑？',
    ].join('\n');
    const { body, items } = splitFollowUps(answer);
    expect(body).toBe('重构是为了省内存。');
    expect(items).toEqual(['重构前后内存差多少？', '灰度切换怎么保证数据一致？', '还踩过哪些坑？']);
  });

  it('兼容 **加粗** 引导语与中文序号、无序列表', () => {
    const bold = splitFollowUps('正文\n\n**可以接着问：**\n1. A\n2. B');
    expect(bold.items).toEqual(['A', 'B']);
    expect(bold.body).toBe('正文');

    const bullets = splitFollowUps('正文\n\n可以接着问\n- 甲\n- 乙');
    expect(bullets.items).toEqual(['甲', '乙']);
  });

  it('去掉正文与引导语之间的分隔线', () => {
    const { body } = splitFollowUps('正文内容\n\n---\n\n可以接着问：\n1. A');
    expect(body).toBe('正文内容');
  });

  it('没有引导语或引导语后没有列表：原样返回，不误伤正文', () => {
    const plain = '就是一段普通回答。';
    expect(splitFollowUps(plain)).toEqual({ body: plain, items: [] });

    const noList = '正文\n\n可以接着问：\n（暂无）';
    expect(splitFollowUps(noList).items).toEqual([]);
    expect(splitFollowUps(noList).body).toBe(noList);
  });

  it('空字符串安全', () => {
    expect(splitFollowUps('')).toEqual({ body: '', items: [] });
  });
});
