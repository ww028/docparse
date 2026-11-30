// 随包注册 UI 英文词表；切换 core 的 setLocale('en-US') 后组件文案自动生效。
import './i18n/en-US';

export { ChatWidget, type ChatMode, type ChatWidgetProps } from './ChatWidget';
export { ChatPanel, type ChatPanelProps } from './ChatPanel';
export { Sidebar, MobileTopbar, type BrandConfig } from './Sidebar';
export { MarkdownContent } from './LazyMarkdownContent';
export { ModelSelector } from './ModelSelector';
export { ModelTipPanel, type ModelTipPanelProps } from './ModelTipPanel';
export { ErrorFallback, type ErrorFallbackProps } from './ErrorFallback';
export {
  compute_tip_position,
  tip_viewport_padding,
  tip_anchor_gap,
  type tip_position,
  type tip_rect,
  type tip_size,
} from './model-tip';
