import type { Ref } from 'react';
import { t } from '@allen-wei/model-hub-core';
import type { tip_position } from './model-tip';
import styles from './styles/model-selector.module.css';

export interface ModelTipPanelProps {
  /** 模型展示名（如 GLM-4.7-Flash）。 */
  name: string;
  /** 平台标签（如 智谱 / 硅基流动）。 */
  platform: string;
  /** 特性胶囊。 */
  tags: readonly string[];
  /** 要点列表。 */
  points: readonly string[];
  /** 平台侧完整 model ID。 */
  modelId: string;
  /** 视觉/OCR 等暂不开放对话的原因（不传则不渲染）。 */
  disabledHint?: string;
  /** 视口坐标（compute_tip_position 计算结果）。 */
  position: tip_position;
  /** 用于定位测量的浮层 ref。 */
  panelRef?: Ref<HTMLDivElement>;
}

/**
 * 模型提示浮层：标题 + 平台胶囊 → 特性胶囊 → 要点 → （禁用原因）→ 分隔线 → 完整 model ID。
 * fixed 定位，坐标由调用方按 compute_tip_position 计算；宽度固定、内容自动换行，禁止截断与省略号。
 * 通过 CSS Modules 和主题变量设置样式。
 */
export function ModelTipPanel({
  name,
  platform,
  tags,
  points,
  modelId,
  disabledHint,
  position,
  panelRef,
}: ModelTipPanelProps) {
  return (
    <div
      ref={panelRef}
      role="tooltip"
      aria-label={t('{name} 模型说明', { name })}
      style={{ left: position.left, top: position.top, maxWidth: 'calc(100vw - 16px)' }}
      className={styles.tipPanel}
    >
      <div className={styles.popoverHead}>
        <span className={styles.popoverTitle}>{name}</span>
        <span className={styles.provider}>{t(platform)}</span>
      </div>
      <div className={styles.tags}>
        {tags.map(tag => (
          <span key={tag} className={styles.tag}>{t(tag)}</span>
        ))}
      </div>
      <ul className={styles.points}>
        {points.map(point => (
          <li key={point} className={styles.point}>
            <span className={styles.pointDot} aria-hidden="true">·</span>
            <span>{t(point)}</span>
          </li>
        ))}
      </ul>
      {disabledHint && <div className={styles.popoverHint}>{disabledHint}</div>}
      <div className={styles.modelId}>{modelId}</div>
    </div>
  );
}
