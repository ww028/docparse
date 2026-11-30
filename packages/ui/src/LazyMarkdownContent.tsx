import { Component, lazy, Suspense, type ReactNode } from 'react';
import './i18n/en-US';

/**
 * Markdown 渲染链（react-markdown + KaTeX + Prism）体积较大，按需加载。
 *
 * 根入口继续导出 `MarkdownContent`，调用方无需自己包 Suspense；
 * 真正的实现模块只被动态导入，打包时才能拆成独立分包。
 */
const LazyMarkdownContent = lazy(async () => {
  const module = await import('./MarkdownContent');
  return { default: module.MarkdownContent };
});

/** 分包加载失败时降级为纯文本，避免整棵对话树被一个 chunk 拖垮。 */
class MarkdownErrorBoundary extends Component<{ content: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{this.props.content}</div>;
    }
    return this.props.children;
  }
}

export function MarkdownContent({ content, fallback = null }: {
  content: string;
  /** 分包加载期间的占位内容（默认不渲染）。 */
  fallback?: ReactNode;
}) {
  return (
    <MarkdownErrorBoundary content={content}>
      <Suspense fallback={fallback}>
        <LazyMarkdownContent content={content} />
      </Suspense>
    </MarkdownErrorBoundary>
  );
}
