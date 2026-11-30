import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/** 可参与 Tab 循环的元素（禁用项与容器自身排除）。 */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * 轻量弹层键盘处理：Esc 关闭 + Tab 在容器内循环。
 * 不依赖第三方焦点库，适用于抽屉、确认框等小型浮层。
 */
export function handleModalKeyDown(
  event: ReactKeyboardEvent<HTMLElement>,
  container: HTMLElement | null,
  onClose: () => void,
) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    onClose();
    return;
  }
  if (event.key !== 'Tab' || !container) return;

  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  if (nodes.length === 0) {
    event.preventDefault();
    container.focus();
    return;
  }

  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === container)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}
