import { useEffect, useState, type ReactNode } from 'react';
import { useChat } from '@allen-wei/model-hub-react';
import type {
  ChatStore,
  GetEnv,
  ModelKey,
  ModelOptions,
  SessionState,
  TurnPersistence,
} from '@allen-wei/model-hub-core';
import { ChatPanel, type ChatPanelProps } from './ChatPanel';
import { Sidebar, MobileTopbar, type BrandConfig } from './Sidebar';
import styles from './styles/chat-widget.module.css';
import './styles/tokens.css';

export type ChatMode = 'fullscreen' | 'modal' | 'sidebar';

export interface ChatWidgetProps extends Pick<ChatPanelProps,
  'composerContent' | 'composerActions' | 'composerMessageContent' | 'hideKeyboardHint' | 'sendDisabled' | 'onSend' | 'onPasteFiles' | 'dropActive' | 'renderUserContent' | 'renderAssistantExtra'> {
  /** 布局模式：fullscreen 全屏 / modal 弹窗（560×640）/ sidebar 侧边栏（400px）。 */
  mode: ChatMode;
  /** 受控开合（modal / sidebar）。 */
  open?: boolean;
  /** 非受控开合的初始值（默认 false）。 */
  defaultOpen?: boolean;
  /** 开合状态变化回调。 */
  onOpenChange?: (open: boolean) => void;
  /** 自定义触发器（modal / sidebar 点击打开；不传时仍可通过受控 open 控制）。 */
  trigger?: ReactNode;
  /** 共享 store：多实例共享会话时由调用方传入（默认每组件实例独立会话）。 */
  store?: ChatStore;
  /** 全屏模式的品牌区：可自定义名称与 logo 图片（默认 ModelHub + 圆形图标，样式与 client 一致）。 */
  brand?: BrandConfig;
  /** 分享会话（由宿主实现创建链接/复制/提示）；传入后会话「更多操作」显示分享入口。 */
  onShareSession?: (session: SessionState) => void;
  getEnv?: GetEnv;
  apiKey?: (key: ModelKey) => string | undefined;
  modelOptions?: ModelOptions;
  persistence?: TurnPersistence;
  isConfigured?: (key: ModelKey) => boolean;
  defaultModel?: ModelKey;
  /** 代理模式：覆盖所有模型的 baseURL（key 收归服务端）。 */
  proxyBaseURL?: string;
  /** 服务端原生对话接口（如 `/api/chat`）：key 与模型 ID 全部由服务端持有，优先于 proxyBaseURL。 */
  chatEndpoint?: string;
  /** 按模型返回 baseURL（优先于 proxyBaseURL）：浏览器消费方可用同源代理路径规避平台 CORS。 */
  baseURL?: (key: ModelKey) => string | undefined;
  /** 空状态的标题与说明（不传则用通用文案）。 */
  emptyTitle?: string;
  emptyDesc?: string;
  /** 空态顶部 eyebrow 小字（默认 MODELHUB / LOCAL；传 null 隐藏）。 */
  emptyKicker?: string | null;
  /** 空态预设问题按钮：点击即发送该问题。 */
  suggestions?: string[];
  /** 会话列表底部区域（账号入口等），桌面侧边栏与窄屏抽屉共用。 */
  sidebarFooter?: ReactNode;
  className?: string;
}

/**
 * 开箱即用的对话组件入口。
 * - direct 直连：调用方通过 getEnv / apiKey 注入 key（仅限本机开发，部署前请改用代理模式）；
 * - proxy 代理：传入 proxyBaseURL 指向自建代理接口，key 由服务端保管，组件侧无需注入。
 * 样式隔离：CSS Modules + CSS 变量（Design Tokens），不引入任何框架外依赖。
 */
/**
 * 弹窗尺寸：按窗口宽度自适应（70%），宽高比 4:3，最小 800×600；
 * 高度上限 = min(窗口宽度 × 80%, 窗口高度 × 85%)，比例始终尽量保持 4:3。
 */
function computeModalSize() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxW = vw - 32;
  const maxH = Math.min(Math.round(vw * 0.8), Math.round(vh * 0.85));
  let w = Math.round(vw * 0.7);
  let h = Math.round(w * 0.75);
  if (h > maxH) {
    h = maxH;
    w = Math.round(h * 4 / 3);
  }
  if (w > maxW) {
    w = maxW;
    h = Math.round(w * 0.75);
  }
  w = Math.max(w, Math.min(800, maxW));
  h = Math.max(h, Math.min(600, maxH));
  if (w > maxW) w = maxW;
  if (h > maxH) h = maxH;
  return { width: w, height: h };
}

export function ChatWidget(props: ChatWidgetProps) {
  const {
    mode,
    open,
    defaultOpen = false,
    onOpenChange,
    trigger,
    store: externalStore,
    brand,
    className,
    emptyTitle,
    emptyDesc,
    emptyKicker,
    suggestions,
    sidebarFooter,
    onShareSession,
    composerContent,
    composerActions,
    composerMessageContent,
    hideKeyboardHint,
    sendDisabled,
    onSend,
    onPasteFiles,
    dropActive,
    renderUserContent,
    renderAssistantExtra,
    ...storeOptions
  } = props;
  const chat = useChat({ ...storeOptions, store: externalStore });
  const panelExtensions = { composerContent, composerActions, composerMessageContent, hideKeyboardHint, sendDisabled, onSend, onPasteFiles, dropActive, renderUserContent, renderAssistantExtra };
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const [modalSize, setModalSize] = useState(() => computeModalSize());
  const controlled = open !== undefined;
  const openState = controlled ? open : internalOpen;
  const setOpen = (next: boolean) => {
    if (!controlled) setInternalOpen(next);
    onOpenChange?.(next);
  };
  useEffect(() => {
    const onResize = () => setModalSize(computeModalSize());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // 键盘兜底：写 --mh-app-height 让容器收缩到键盘上方，输入框不被键盘盖住。
  // 注意不要用它处理「工具栏遮挡」——全屏布局下页面不滚动，iOS Safari 不会折叠工具栏，
  // innerHeight / visualViewport.height 会停在工具栏收起后的大视口值（偏大 70~80px），
  // 拿它当高度反而会把输入框推到工具栏下面。工具栏由 CSS 的 100svh 兜底。
  // Android：键盘只缩视觉视口、布局视口不变，容器跟随 visualViewport 高度；
  //         键盘导致的大幅收缩（<75%）交给 viewport meta 的 interactive-widget=resizes-content。
  // iOS：键盘会同时滚动页面，容器再收缩容易与系统顶起叠加，因此只在键盘场景写入。
  useEffect(() => {
    if (mode !== 'fullscreen') return;
    if (!window.visualViewport) return;
    const vv = window.visualViewport;
    const isAndroid = /Android/i.test(navigator.userAgent);
    const root = document.documentElement;
    const update = () => {
      const vvHeight = Math.round(vv.height);
      const base = window.innerHeight || vvHeight;
      const keyboardOpen = vvHeight / base < 0.75;
      if (isAndroid) {
        if (!keyboardOpen) root.style.setProperty('--mh-app-height', `${vvHeight}px`);
        return;
      }
      if (keyboardOpen) root.style.setProperty('--mh-app-height', `${vvHeight}px`);
      else root.style.removeProperty('--mh-app-height');
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    update();
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      root.style.removeProperty('--mh-app-height');
    };
  }, [mode]);
  // modal / sidebar 的打开触发器（非受控点击打开；受控时通过 onOpenChange 通知父组件）。
  const triggerNode = trigger ? (
    <div className={styles.trigger} onClick={() => setOpen(true)}>{trigger}</div>
  ) : null;

  if (mode === 'fullscreen') {
    return (
      <div className={`${styles.fullscreen} ${className ?? ''}`}>
        <Sidebar store={chat.store} brand={brand} footer={sidebarFooter} modelOptions={storeOptions.modelOptions} onShareSession={onShareSession} />
        <main className={styles.main} data-chat-layout="workspace">
          <MobileTopbar store={chat.store} footer={sidebarFooter} modelOptions={storeOptions.modelOptions} onShareSession={onShareSession} />
          <ChatPanel {...panelExtensions} store={chat.store} modelOptions={storeOptions.modelOptions} emptyTitle={emptyTitle} emptyDesc={emptyDesc} emptyKicker={emptyKicker} suggestions={suggestions} />
        </main>
      </div>
    );
  }

  if (mode === 'modal') {
    if (!openState) return triggerNode;
    return (
      <>
        {triggerNode}
        <div className={styles.modalMask} onClick={() => setOpen(false)}>
          <div
            className={styles.modal}
            style={{ width: modalSize.width, height: modalSize.height }}
            role="dialog"
            aria-modal="true"
            onClick={e => e.stopPropagation()}
          >
            <Sidebar store={chat.store} brand={brand} width={170} footer={sidebarFooter} modelOptions={storeOptions.modelOptions} onShareSession={onShareSession} />
            <main className={styles.main}>
              <ChatPanel
                {...panelExtensions}
                store={chat.store}
                modelOptions={storeOptions.modelOptions}
                emptyTitle={emptyTitle}
                emptyDesc={emptyDesc}
                emptyKicker={emptyKicker}
                suggestions={suggestions}
                onClose={() => setOpen(false)}
                compact
                headerCentered
                noteUnderHeader
              />
            </main>
          </div>
        </div>
      </>
    );
  }

  // sidebar
  if (!openState) return triggerNode;
  return (
    <>
      {triggerNode}
      <div className={styles.sidebarMask} onClick={() => setOpen(false)} />
      <div className={`${styles.sidebar} ${className ?? ''}`} role="dialog" aria-modal="true">
        <ChatPanel
          {...panelExtensions}
          store={chat.store}
          modelOptions={storeOptions.modelOptions}
          emptyTitle={emptyTitle}
          emptyDesc={emptyDesc}
          emptyKicker={emptyKicker}
          suggestions={suggestions}
          onClose={() => setOpen(false)}
          compact
        />
      </div>
    </>
  );
}
