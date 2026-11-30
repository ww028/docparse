import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarkdownContent } from '../src/MarkdownContent';

describe('MarkdownContent 增强渲染', () => {
  it('围栏代码块带语言标签与复制入口', () => {
    render(<MarkdownContent content={'```ts\nconst answer: number = 42;\n```'} />);
    expect(screen.getByText('ts')).toBeTruthy();
    expect(screen.getByLabelText('复制代码')).toBeTruthy();
    expect(screen.getByText(/const/)).toBeTruthy();
  });

  it('行内与块级公式渲染为 KaTeX', () => {
    const { container } = render(
      <MarkdownContent content={'质能方程 $E = mc^2$ 可以写成：\n\n$$\nE = mc^2\n$$'} />,
    );
    expect(container.querySelectorAll('.katex').length).toBeGreaterThan(0);
  });

  it('未知语言回退为纯文本，不抛错', () => {
    render(<MarkdownContent content={'```made-up-lang\nhello\n```'} />);
    expect(screen.getByText('made-up-lang')).toBeTruthy();
    expect(screen.getByText('hello')).toBeTruthy();
  });
});
