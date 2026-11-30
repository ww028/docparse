import { t } from '@allen-wei/model-hub-core';
import styles from './styles/error-fallback.module.css';

export interface ErrorFallbackProps {
  /** 捕获到的错误（ErrorBoundary 的 error）。 */
  error: unknown;
  /** 重试回调（ErrorBoundary 的 resetErrorBoundary）。 */
  resetErrorBoundary?: () => void;
  /** 标题文案（默认「页面出错了」）。 */
  title?: string;
}

/**
 * 错误边界兜底页：标题 + 错误信息 + 重试按钮，占满视口居中。
 * 不依赖 react-error-boundary——类型兼容其 FallbackProps（error + resetErrorBoundary），
 * 宿主可配合任意 ErrorBoundary 实现使用。
 */
export function ErrorFallback({ error, resetErrorBoundary, title }: ErrorFallbackProps) {
  return (
    <div className={styles.wrap}>
      <h1 className={styles.title}>{title ?? t('页面出错了')}</h1>
      <pre className={styles.message}>{error instanceof Error ? error.message : String(error)}</pre>
      {resetErrorBoundary && (
        <button type="button" className={styles.retry} onClick={resetErrorBoundary}>
          {t('重试')}
        </button>
      )}
    </div>
  );
}
