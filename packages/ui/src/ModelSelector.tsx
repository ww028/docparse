import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ModelAvailability, ModelKey, ModelOptions } from '@allen-wei/model-hub-core';
import { getDisabledHint, getModel, t } from '@allen-wei/model-hub-core';
import { compute_tip_position, type tip_position } from './model-tip';
import { ModelTipPanel } from './ModelTipPanel';
import styles from './styles/model-selector.module.css';

interface ModelSelectorProps {
  value: ModelKey;
  onChange: (key: ModelKey) => void;
  modelOptions: ModelOptions;
  disabled?: boolean;
  /** 服务端各模型是否已配置 key；未配置与未开放的模型置灰不可选（不影响浮层展示）。 */
  availability?: ModelAvailability;
}

/** 鼠标移出下拉后延迟关闭浮层，留出移到浮层上的时间。 */
const hover_close_delay = 150;

/** 模型选择器：按钮 + 上弹下拉 + 悬停时视口感知的能力浮层（与 client 交互一致）。 */
export function ModelSelector({ value, onChange, modelOptions, disabled, availability }: ModelSelectorProps) {
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState<{ key: ModelKey; el: HTMLElement } | null>(null);
  const [tipPosition, setTipPosition] = useState<tip_position>({ left: 0, top: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | null>(null);
  const selected = getModel(value, modelOptions);

  const cancelHoverClear = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const scheduleHoverClear = useCallback(() => {
    cancelHoverClear();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setHovered(null);
    }, hover_close_delay);
  }, [cancelHoverClear]);

  const updateTipPosition = useCallback(() => {
    if (!hovered) return;
    const panel = panelRef.current;
    if (!panel) return;
    const anchor = hovered.el.getBoundingClientRect();
    const rect = panel.getBoundingClientRect();
    setTipPosition(compute_tip_position(
      { left: anchor.left, right: anchor.right, top: anchor.top, bottom: anchor.bottom },
      { width: rect.width || 288, height: rect.height || 220 },
      { width: window.innerWidth, height: window.innerHeight },
    ));
  }, [hovered]);

  // 浮层渲染出来后再按实际尺寸定位，避免贴边被裁切。
  useLayoutEffect(() => { updateTipPosition(); }, [updateTipPosition]);

  // 页面滚动或窗口变化时重新定位，保证浮层始终完整可见。
  useEffect(() => {
    if (!hovered) return;
    window.addEventListener('resize', updateTipPosition);
    window.addEventListener('scroll', updateTipPosition, true);
    return () => {
      window.removeEventListener('resize', updateTipPosition);
      window.removeEventListener('scroll', updateTipPosition, true);
    };
  }, [hovered, updateTipPosition]);

  /** 关闭下拉并清空浮层状态（点击外部、选中模型时调用）。 */
  const closeDropdown = useCallback(() => {
    setOpen(false);
    setHovered(null);
    cancelHoverClear();
  }, [cancelHoverClear]);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) closeDropdown();
    }
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [open, closeDropdown]);

  useEffect(() => () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
  }, []);

  const hoveredModel = open && hovered ? getModel(hovered.key, modelOptions) : null;

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        type="button"
        onClick={() => { if (open) closeDropdown(); else setOpen(true); }}
        disabled={disabled}
        aria-label={t('选择模型')}
        aria-expanded={open}
        className={styles.button}
      >
        <span className={styles.buttonLabel}>{selected.label}</span>
        <svg
          className={open ? styles.chevronOpen : styles.chevron}
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      <div
        onMouseLeave={scheduleHoverClear}
        className={`${styles.dropdown} ${open ? '' : styles.hidden}`}
        role="listbox"
        aria-label={t('模型列表')}
      >
        {modelOptions.map(model => {
          const active = model.key === value;
          const available = availability ? availability[model.key] !== false : true;
          const selectable = available && model.chat_enabled;
          const hint = !available
            ? t('服务端未配置该模型 API key')
            : model.chat_enabled ? undefined : t(model.disabled_hint ?? '暂不可对话');
          return (
            <button
              type="button"
              role="option"
              aria-selected={active}
              aria-disabled={!selectable || undefined}
              title={hint}
              key={model.key}
              onMouseEnter={event => { cancelHoverClear(); setHovered({ key: model.key, el: event.currentTarget }); }}
              onClick={() => {
                if (!selectable) return;
                onChange(model.key);
                closeDropdown();
              }}
              className={`${styles.item} ${active ? styles.itemActive : ''} ${selectable ? '' : styles.itemDisabled}`}
            >
              <span className={styles.itemLabel}>
                <span>{model.label}</span>
                {!available && <span className={styles.badge}>{t('未配置')}</span>}
                {available && !model.chat_enabled && <span className={styles.badge}>{t('未开放')}</span>}
              </span>
              {active && (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={styles.check} aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              )}
            </button>
          );
        })}
      </div>

      {hoveredModel && (
        <div onMouseEnter={cancelHoverClear} onMouseLeave={scheduleHoverClear}>
          <ModelTipPanel
            name={hoveredModel.label}
            platform={hoveredModel.providerLabel}
            tags={hoveredModel.tags}
            points={hoveredModel.points}
            modelId={hoveredModel.model}
            disabledHint={hoveredModel.chat_enabled ? undefined : (getDisabledHint(hoveredModel.key, modelOptions) ?? t('暂不可用于对话'))}
            position={tipPosition}
            panelRef={panelRef}
          />
        </div>
      )}
    </div>
  );
}
