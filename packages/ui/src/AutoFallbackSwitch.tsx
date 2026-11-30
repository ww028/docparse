import { useId, useRef, useState } from 'react';
import { t } from '@allen-wei/model-hub-core';
import styles from './styles/auto-fallback-switch.module.css';

export function AutoFallbackSwitch({ checked, onChange }: {
  checked: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const [showTip, setShowTip] = useState(false);
  const [tipPosition, setTipPosition] = useState({ left: 0, top: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tipId = useId();
  const revealTip = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(240, window.innerWidth - 32);
    setTipPosition({
      left: Math.max(16, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 16)),
      top: rect.top - 10,
    });
    setShowTip(true);
  };
  return (
    <span className={styles.wrap} onMouseEnter={revealTip} onMouseLeave={() => setShowTip(false)}>
      <button
        type="button"
        role="switch"
        aria-label={t('模型自动切换')}
        aria-checked={checked}
        aria-describedby={showTip ? tipId : undefined}
        className={styles.button}
        ref={buttonRef}
        onClick={() => onChange(!checked)}
        onFocus={revealTip}
        onBlur={() => setShowTip(false)}
      >
        <span className={styles.track} aria-hidden="true" />
      </button>
      {showTip && (
        <span id={tipId} role="tooltip" className={styles.tip} style={tipPosition}>
          <strong>{t('模型自动切换')}</strong>
          {checked
            ? t('已开启：模型繁忙时自动换用其他可用模型，并按问题类型选择模型。')
            : t('已关闭：不自动降级到备用模型，繁忙时仅重试。')}
        </span>
      )}
    </span>
  );
}
