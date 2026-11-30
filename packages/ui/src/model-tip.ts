/** 浮层与视口边缘的最小间距（px）。 */
export const tip_viewport_padding = 8;
/** 浮层与触发选项之间的间距（px）。 */
export const tip_anchor_gap = 12;

export type tip_rect = { left: number; right: number; top: number; bottom: number };
export type tip_size = { width: number; height: number };

export type tip_position = { left: number; top: number };

/**
 * 计算提示浮层的视口坐标（`position: fixed`）：
 * 1. 优先在选项左侧展开，左侧放不下（贴左边缘）则反向到右侧；
 * 2. 右侧仍超出视口时整体左移，保证浮层完整可见；
 * 3. 垂直方向与选项底边对齐，超出上下边缘时夹到安全区内。
 */
export function compute_tip_position(anchor: tip_rect, panel: tip_size, viewport: tip_size): tip_position {
  const max_left = viewport.width - tip_viewport_padding - panel.width;
  let left = anchor.left - tip_anchor_gap - panel.width;
  const fits_left = left >= tip_viewport_padding;
  if (!fits_left) left = anchor.right + tip_anchor_gap;
  if (left > max_left) left = max_left;
  if (left < tip_viewport_padding) left = tip_viewport_padding;

  const max_top = viewport.height - tip_viewport_padding - panel.height;
  let top = anchor.bottom - panel.height;
  if (top > max_top) top = max_top;
  if (top < tip_viewport_padding) top = tip_viewport_padding;

  return { left: Math.round(left), top: Math.round(top) };
}
