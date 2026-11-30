import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useChatStore } from '@allen-wei/model-hub-react';
import {
  buildContextUsage,
  DEFAULT_MODEL_OPTIONS,
  getDisabledHint,
  getHistoryMessages,
  getModel,
  t,
  type ChatAction,
  type ChatStore,
  type ContextUsage,
  type IChatTurn,
  type ImageJobStatus,
  type ImageMessage,
  type ImageTurn,
  type ModelKey,
  type ModelOptions,
} from '@allen-wei/model-hub-core';
import { ModelSelector } from './ModelSelector';
import { AutoFallbackSwitch } from './AutoFallbackSwitch';
import { MarkdownContent } from './LazyMarkdownContent';
import { splitFollowUps } from './follow-ups';
import { useCopy } from './use-copy';
import { handleModalKeyDown } from './focus';
import styles from './styles/chat-panel.module.css';

function formatTime(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 上下文占用百分比：小于 1% 显示 "<1%"，其余四舍五入。 */
function formatPercent(ratio: number): string {
  const percent = ratio * 100;
  if (percent > 0 && percent < 1) return '<1%';
  return `${Math.round(percent)}%`;
}

/** 上下文接近上限时弹窗提示的阈值（与 client 一致）。 */
const LIMIT_DIALOG_RATIO = 0.9;
/** 输入框随内容增高的上限（px）：超过后不再变高，内部改为细滚动条（与 client 一致）。 */
const MAX_TEXTAREA_HEIGHT = 200;
/** 距底部多少像素内仍视为“在底部”：手动上滑超过该距离后暂停自动滚动。 */
const SCROLL_BOTTOM_THRESHOLD = 48;

export interface ChatPanelProps {
  store: ChatStore;
  modelOptions?: ModelOptions;
  className?: string;
  /** modal / sidebar 模式下的关闭入口；全屏模式不传则不渲染顶部标题栏。 */
  onClose?: () => void;
  /** 紧凑模式（弹窗/侧边栏等窄容器）：消息流与输入区使用更小边距。 */
  compact?: boolean;
  /** 标题水平居中（弹窗模式使用；侧边栏保持左对齐）。 */
  headerCentered?: boolean;
  /** 安全提示移到标题栏下方（弹窗模式使用；默认在输入区底部）。 */
  noteUnderHeader?: boolean;
  /** 隐藏模型选择器（面向访客的固定场景，如求职助手页）。 */
  hideModelSelector?: boolean;
  /** 隐藏「自动切换模型」开关（访客场景默认隐藏，保持界面简洁）。 */
  hideAutoFallback?: boolean;
  /** 空状态的标题与说明（不传则用通用文案）。 */
  emptyTitle?: string;
  emptyDesc?: string;
  /** 空态顶部 eyebrow 小字（默认 MODELHUB / LOCAL；传 null 隐藏）。 */
  emptyKicker?: string | null;
  /** 空态预设问题按钮：点击即发送该问题。 */
  suggestions?: string[];
  /** 输入区扩展由调用方提供；文件获取和业务交互不进入公共组件。 */
  composerContent?: ReactNode;
  composerActions?: ReactNode;
  composerMessageContent?: ImageMessage['content'];
  hideKeyboardHint?: boolean;
  sendDisabled?: boolean;
  onSend?: (text: string, modelKey?: ModelKey) => Promise<boolean>;
  /** 输入框内粘贴图片或文件：公共组件只透传 File，校验、上传与展示由调用方处理。 */
  onPasteFiles?: (files: File[]) => void;
  /** 正拖着文件悬停在窗口上：撑高输入框作为投放区，并提示可投放。 */
  dropActive?: boolean;
  renderUserContent?: (turn: IChatTurn) => ReactNode;
  /** 回答正文后的扩展区（如检索模式与引用来源）；公共组件不感知业务结构。 */
  renderAssistantExtra?: (turn: IChatTurn) => ReactNode;
}

/**
 * 对话面板：消息流（时间戳、思考过程、Markdown 正文、流式状态、错误重试）
 * + 输入区（自动切换开关、模型选择、上下文占用环）。
 * 纯展示层：所有状态与动作来自 store。
 */
export function ChatPanel({
  store,
  modelOptions,
  className,
  onClose,
  compact,
  headerCentered,
  noteUnderHeader,
  hideModelSelector,
  hideAutoFallback,
  emptyTitle,
  emptyDesc,
  emptyKicker,
  suggestions,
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
}: ChatPanelProps) {
  const state = useChatStore(store);
  const { turns, isStreaming, checking, notice, selectedModel, availability, reachable, autoFallback, sessions, sessionId, ready, imageEditEnabled } = state;
  const [draft, setDraft] = useState('');
  const [limitDialog, setLimitDialog] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const limitDialogRef = useRef<HTMLDivElement>(null);
  /** 是否跟随最新内容；用户手动向上滚动后暂停，回到底部后恢复。 */
  const stickToBottomRef = useRef(true);
  const lastTurn = turns[turns.length - 1];
  const current = sessions.find(s => s.id === sessionId);

  const options = modelOptions ?? DEFAULT_MODEL_OPTIONS;
  const selected = getModel(selectedModel, options);
  const selectedDisabled = !selected.chat_enabled;
  const selectedUnavailable = !availability[selectedModel];

  // 仅在「生成中 → 结束」的瞬间聚焦输入框；历史恢复/切换会话时不要自动弹键盘。
  const wasStreamingRef = useRef(false);
  useEffect(() => {
    if (wasStreamingRef.current && !isStreaming) textareaRef.current?.focus();
    wasStreamingRef.current = isStreaming;
  }, [isStreaming]);
  // 输入框随内容自适应高度：先从 auto 重新量起（删除内容或发送后能回落），再封顶 200px（与 client 一致）。
  const autoResizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }, []);
  useEffect(() => { autoResizeTextarea(); }, [draft, autoResizeTextarea]);
  const scrollToEnd = useCallback(() => {
    // jsdom 等测试环境未实现 scrollIntoView，做能力探测而非直接调用。
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, []);
  const handleMessagesScroll = useCallback(() => {
    const el = messagesRef.current;
    if (!el) return;
    // 只有用户回到底部附近才恢复跟随；上滑阅读历史时不再被新内容拉回。
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_BOTTOM_THRESHOLD;
  }, []);
  useEffect(() => {
    // 切换会话时回到最新消息并重置跟随状态。
    stickToBottomRef.current = true;
    scrollToEnd();
  }, [sessionId, scrollToEnd]);
  useEffect(() => {
    if (stickToBottomRef.current) scrollToEnd();
  }, [turns, scrollToEnd]);
  // 上下文弹窗打开后把焦点移入容器，键盘用户可直接 Tab 到选项。
  useEffect(() => {
    if (limitDialog !== null) limitDialogRef.current?.focus();
  }, [limitDialog]);

  // 上下文占用：与发送共用同一份历史组装，按当前模型窗口估算。
  const usage = buildContextUsage(getHistoryMessages(turns, { currentQuestion: draft }), draft, selected.contextWindow,
    composerMessageContent ? [...composerMessageContent, { type: 'text', text: draft }] : undefined);
  // 接近上限时建议切换到的更大窗口模型（服务端已配置且窗口大于当前；无则返回 null）。
  const suggestModel = useMemo<ModelKey | null>(() => {
    if (usage.ratio < LIMIT_DIALOG_RATIO) return null;
    const currentWindow = getModel(selectedModel, options).contextWindow;
    const bigger = options.filter(option => option.key !== selectedModel
      && option.contextWindow > currentWindow
      && availability[option.key]
      && option.chat_enabled);
    if (!bigger.length) return null;
    return bigger.reduce((best, option) => (option.contextWindow > best.contextWindow ? option : best)).key;
  }, [usage, selectedModel, availability, options]);

  /** 用 ref 持有 onSend，保证 doSend 引用稳定（Turn memo 才能生效）。 */
  const onSendRef = useRef(onSend);
  useEffect(() => { onSendRef.current = onSend; }, [onSend]);

  const doSend = useCallback(async (text: string, modelKey?: ModelKey, clearDraft = false) => {
    // 主动发送时回到最新消息，重新开启跟随。
    stickToBottomRef.current = true;
    const ok = await (onSendRef.current ? onSendRef.current(text, modelKey) : store.send(text, modelKey));
    if (!ok || !clearDraft) return;
    // 发送成功才清空草稿，且只清空本次发送的内容：失败时保留，避免覆盖用户新输入。
    setDraft(previous => (previous.trim() === text.trim() ? '' : previous));
  }, [store]);

  const handleAsk = useCallback((text: string) => { void doSend(text); }, [doSend]);
  // 图片产物 id → URL：图片轮只保存 referenceAssetId，参考缩略图/改图入口需要回查地址。
  const assetUrls = useMemo(() => {
    const map = new Map<string, string>();
    for (const turn of turns) {
      if (turn.kind !== 'image') continue;
      for (const asset of turn.assets) map.set(asset.id, asset.url);
    }
    return map;
  }, [turns]);
  const resolveAssetUrl = useCallback((id: string) => assetUrls.get(id), [assetUrls]);

  const send = async () => {
    const text = draft.trim();
    if (!text || isStreaming || sendDisabled) return;
    // 接近上下文上限且有更大窗口的备用模型：先问用户是否切换。
    if (usage.ratio >= LIMIT_DIALOG_RATIO && suggestModel) {
      setLimitDialog(text);
      return;
    }
    await doSend(text, undefined, true);
  };

  return (
    <div className={`${styles.panel} ${className ?? ''}`}>
      {onClose && (
        <>
          <div className={`${styles.header} ${headerCentered ? styles.headerCentered : ''}`}>
            <span className={styles.title} title={current?.title}>
              {current?.title ?? t('新对话')}
            </span>
            <button type="button" className={styles.close} onClick={onClose} aria-label={t('关闭')}>
              ×
            </button>
          </div>
          {noteUnderHeader && (
            <div className={styles.headerNote}>{t('模型回答可能有误，请核实重要信息。不要发送密码或敏感数据。')}</div>
          )}
        </>
      )}
      {/* 常驻 live region：内容插入时读屏会播报，空态不占视觉空间。 */}
      <div className={styles.noticeRegion} role="status" aria-live="polite">
        {notice && <div className={styles.notice}>{notice}</div>}
      </div>
      <div
        className={`${styles.messages} ${compact ? styles.messagesCompact : ''}`}
        ref={messagesRef}
        onScroll={handleMessagesScroll}
      >
        <div className={styles.thread}>
          {turns.length === 0 ? (
            ready ? (
              <div className={styles.empty}>
                <div className={styles.emptyIcon}>
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                </div>
                {emptyKicker !== null && (
                  <span className={styles.emptyKicker}>{emptyKicker ?? 'MODELHUB / LOCAL'}</span>
                )}
                <h1 className={styles.emptyTitle}>{emptyTitle ?? t('从一个问题开始')}</h1>
                <p className={styles.emptyDesc}>
                  {emptyDesc ?? t('提问、讨论思路，或一起梳理代码。')}
                </p>
                {suggestions && suggestions.length > 0 && (
                  <div className={styles.suggestions}>
                    {suggestions.map(s => (
                      <button
                        key={s}
                        type="button"
                        className={styles.suggestionChip}
                        disabled={isStreaming}
                        onClick={() => void doSend(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
                {!reachable && (
                  <div className={styles.emptyHint}>
                    <div className={styles.emptyHintTitle}>{t('无法连接对话服务')}</div>
                    <p className={styles.emptyHintBody}>
                      {t('chatEndpoint 对应的服务端接口暂不可达：请确认代理配置与后端服务已就绪，然后刷新页面。')}
                    </p>
                  </div>
                )}
                {reachable && selectedDisabled && (
                  <div className={styles.emptyHint}>
                    <div className={styles.emptyHintTitle}>{t('该模型暂未开放对话')}</div>
                    <p className={styles.emptyHintBody}>
                      {t('{model}：{reason}。请切换到其他模型继续对话。', {
                        model: selected.label,
                        reason: getDisabledHint(selectedModel, options) ?? t('暂不可用于对话'),
                      })}
                    </p>
                  </div>
                )}
                {reachable && !selectedDisabled && selectedUnavailable && (
                  <div className={styles.emptyHint}>
                    <div className={styles.emptyHintTitle}>{t('服务端未配置该模型 key')}</div>
                    <p className={styles.emptyHintBody}>
                      {t('{model} 使用的 key 未在服务端环境变量中配置，请配置后重启后端，或切换到其他模型。', {
                        model: selected.label,
                      })}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className={styles.loading}>{t('加载会话中…')}</div>
            )
          ) : (
            turns.map(turn => (
              <div key={turn.id} className={styles.turnGroup}>
                <Turn
                  turn={turn}
                  isStreaming={isStreaming || checking}
                  modelOptions={options}
                  onRetry={store.retry}
                  onEditTurn={store.editTurn}
                  onDeleteTurn={store.deleteTurn}
                  onAsk={handleAsk}
                  onGenerateImage={store.generateImage}
                  onEditImage={store.editImage}
                  imageEditEnabled={imageEditEnabled}
                  onFocusInput={() => textareaRef.current?.focus()}
                  resolveAssetUrl={resolveAssetUrl}
                  renderUserContent={renderUserContent}
                  renderAssistantExtra={renderAssistantExtra}
                />
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>
      </div>
      <div className={`${styles.inputBar} ${compact ? styles.inputBarCompact : ''}`}>
        <div className={styles.composerWrap}>
          <form
            className={`${styles.composer} ${dropActive ? styles.composerDrop : ''}`}
            onSubmit={e => {
              e.preventDefault();
              void send();
            }}
          >
            <label htmlFor="mh-question" className={styles.srOnly}>{t('输入消息')}</label>
            {composerContent}
            <textarea
              ref={textareaRef}
              id="mh-question"
              className={styles.textarea}
              rows={1}
              placeholder={dropActive ? t('将文件拖放到此处') : t('输入你的问题…')}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onPaste={e => {
                if (!onPasteFiles) return;
                const clipboard = e.clipboardData;
                if (!clipboard) return;
                const files = Array.from(clipboard.files);
                if (!files.length) {
                  // 部分浏览器从文件管理器复制时不填 files，只给 kind=file 的 item。
                  for (const item of Array.from(clipboard.items)) {
                    if (item.kind !== 'file') continue;
                    const file = item.getAsFile();
                    if (file) files.push(file);
                  }
                }
                if (!files.length) return;
                // 粘贴的是图片/文件而不是文本：交给调用方走既有上传流程。
                e.preventDefault();
                onPasteFiles(files);
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  void send();
                }
              }}
              disabled={isStreaming}
            />
            <div className={styles.controlsRow}>
              <div className={styles.controlsLeft}>
                {composerActions}
                {!hideKeyboardHint && <span className={styles.hint}>{t('Enter 发送 · Shift + Enter 换行')}</span>}
              </div>
              <div className={styles.actions}>
                {/* 窄屏一行放不下：用量环与自动降级是次要信息，收起后模型选择器才有完整宽度，
                    否则 .actions 被压到 min-width:0 后内容会溢到左侧图标上（实测地球图标被开关压住）。 */}
                <div className={styles.hideNarrow}>
                  <ContextRing usage={usage} modelLabel={selected.label} />
                </div>
                {!hideAutoFallback && (
                  <div className={styles.hideNarrow}>
                    <AutoFallbackSwitch checked={autoFallback} onChange={store.setAutoFallback} />
                  </div>
                )}
                {!hideModelSelector && (
                  <ModelSelector
                    value={selectedModel}
                    onChange={store.switchModel}
                    modelOptions={options}
                    availability={availability}
                    disabled={isStreaming}
                  />
                )}
                {isStreaming ? (
                  <button type="button" className={styles.stopBtn} onClick={() => store.stop()} aria-label={t('停止生成')}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <rect x="6" y="6" width="12" height="12" rx="2" />
                    </svg>
                    <span className={styles.btnText}>{t('停止生成')}</span>
                  </button>
                ) : (
                  <button type="submit" className={styles.sendBtn} disabled={!draft.trim() || sendDisabled} aria-label={t('发送')}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 19V5" />
                      <path d="m5 12 7-7 7 7" />
                    </svg>
                    <span className={styles.btnText}>{t('发送')}</span>
                  </button>
                )}
              </div>
            </div>
          </form>
          {!noteUnderHeader && (
            <p className={styles.footerNote}>{t('模型回答可能有误，请核实重要信息。不要发送密码或敏感数据。')}</p>
          )}
        </div>
      </div>
      {limitDialog !== null && suggestModel && (
        <div
          className={styles.dialogMask}
          onMouseDown={event => { if (event.target === event.currentTarget) setLimitDialog(null); }}
        >
          <div
            ref={limitDialogRef}
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="mh-context-limit-title"
            aria-describedby="mh-context-limit-body"
            tabIndex={-1}
            onKeyDown={event => handleModalKeyDown(event, limitDialogRef.current, () => setLimitDialog(null))}
          >
            <div className={styles.dialogTitle} id="mh-context-limit-title">{t('接近上下文上限')}</div>
            <p className={styles.dialogBody} id="mh-context-limit-body">
              {t('当前对话已接近 {model} 上下文上限（{used} / {limit} tokens），继续对话将自动截断早期内容。建议切换至 {suggested}（{window} tokens 窗口）获得更好体验。', {
                model: selected.label,
                used: usage.used.toLocaleString(),
                limit: usage.limit.toLocaleString(),
                suggested: getModel(suggestModel, options).label,
                window: getModel(suggestModel, options).contextWindow.toLocaleString(),
              })}
            </p>
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={styles.dialogSecondary}
                onClick={() => {
                  const text = limitDialog;
                  setLimitDialog(null);
                  void doSend(text, undefined, true);
                }}
              >
                {t('仍用当前模型')}
              </button>
              <button
                type="button"
                className={styles.dialogPrimary}
                onClick={() => {
                  const text = limitDialog;
                  setLimitDialog(null);
                  store.switchModel(suggestModel);
                  void doSend(text, suggestModel, true);
                }}
              >
                {t('切换到 {model} 继续', { model: getModel(suggestModel, options).label })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const TEXT_STATUS_LABELS: Record<'streaming' | 'complete' | 'stopped' | 'error', string> = {
  streaming: '生成中',
  complete: '已完成',
  stopped: '已停止',
  error: '请求失败',
};

const IMAGE_STATUS_LABELS: Record<ImageJobStatus, string> = {
  queued: '图片排队中',
  running: '生成图片中',
  succeeded: '已完成',
  failed: '生成失败',
  canceled: '已取消',
  interrupted: '已中断',
};

/** 图片轮没有正文：状态占位文案由 job 状态决定，不再用「（图片已生成）」冒充回答。 */
function imageTurnPlaceholder(turn: ImageTurn): string {
  switch (turn.status) {
    case 'queued': return t('图片排队中…');
    case 'running': return t('正在生成图片…');
    case 'failed': return t('生成失败，可重新生成。');
    case 'canceled': return t('生成已取消。');
    case 'interrupted': return t('生成被中断，可重试。');
    default: return t('未收到图片，请重试。');
  }
}

/** 限流后的重试倒计时：按钮在倒计时结束前保持禁用。 */
function useCountdown(seconds: number): number {
  const [remaining, setRemaining] = useState(seconds);
  useEffect(() => {
    setRemaining(seconds);
    if (seconds <= 0) return;
    const timer = setInterval(() => {
      setRemaining(value => (value <= 1 ? 0 : value - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [seconds]);
  return remaining;
}

function chatActionLabel(action: ChatAction): string {
  switch (action.kind) {
    case 'regenerate_image': return t('再生成一张');
    case 'edit_image': return t('基于这张图修改');
    default: return t('继续文字对话');
  }
}

const Turn = memo(function Turn({ turn, isStreaming, modelOptions, onRetry, onEditTurn, onDeleteTurn, onAsk, onGenerateImage, onEditImage, imageEditEnabled, onFocusInput, resolveAssetUrl, renderUserContent, renderAssistantExtra }: {
  turn: IChatTurn;
  isStreaming: boolean;
  modelOptions: ModelOptions;
  onRetry: (id: string) => void;
  onEditTurn?: (id: string, question: string) => Promise<boolean>;
  onDeleteTurn?: (id: string) => void;
  /** 点击「可以接着问」里的备选问题：直接作为下一轮提问发送。 */
  onAsk: (question: string) => void;
  /** 结构化图片操作：直接创建任务，不经过自然语言路由。 */
  onGenerateImage: (instruction: string) => Promise<boolean>;
  onEditImage: (assetId: string, instruction: string) => Promise<boolean>;
  /** 图片编辑开关：关闭时隐藏改图入口与澄清里的改图选项。 */
  imageEditEnabled: boolean;
  /** 澄清选项「继续文字对话」：把焦点交回输入框。 */
  onFocusInput?: () => void;
  /** assetId → 图片地址；图片轮只保存引用 id，参考缩略图需要回查。 */
  resolveAssetUrl?: (assetId: string) => string | undefined;
  renderUserContent?: (turn: IChatTurn) => ReactNode;
  renderAssistantExtra?: (turn: IChatTurn) => ReactNode;
}) {
  const label = turn.kind === 'image'
    ? t(IMAGE_STATUS_LABELS[turn.status])
    : turn.retryState
      ? turn.retryState.phase === 'waiting' ? t('等待重试') : t('正在重试')
      : t(TEXT_STATUS_LABELS[turn.status]);
  const reasoningRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = reasoningRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turn.kind === 'text' ? turn.reasoning : '']);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(turn.question);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // 「基于此图修改」：本地内联输入，提交后直接创建 edit job。
  const [editTarget, setEditTarget] = useState<{ id: string; url: string } | null>(null);
  const [editDraft, setEditDraft] = useState('');
  // 澄清选项里点击「基于这张图修改」后展开的输入框。
  const [clarifyTarget, setClarifyTarget] = useState<{ id: string; url: string } | null>(null);
  const [clarifyDraft, setClarifyDraft] = useState('');
  const retryAfter = turn.kind === 'image' ? turn.error?.retryAfterSeconds ?? 0 : 0;
  const retryCountdown = useCountdown(retryAfter);

  // 自定义模型白名单可能不含历史轮次的模型：用白名单查找，缺失时回退原始 key，不能 throw。
  // 图片轮次由服务端下发 modelLabel（如 Kolors），不显示用户当前选择的文本模型。
  const modelLabel = turn.kind === 'image'
    ? turn.modelLabel ?? t('生图模型')
    : turn.modelLabel ?? modelOptions.find(option => option.key === turn.modelKey)?.label ?? turn.modelKey ?? '';
  // 生成结束后把末尾「可以接着问」剥成按钮；生成中保持原文，避免列表跳动。
  const followUps = useMemo(
    () => (turn.kind === 'text' && turn.status === 'complete'
      ? splitFollowUps(turn.answer)
      : { body: turn.kind === 'text' ? turn.answer : '', items: [] as string[] }),
    [turn],
  );

  /** 保存编辑：立即还原消息气泡，编辑后的内容由 store 追加到会话末尾重新发送。 */
  function saveEdit() {
    if (!draft.trim()) return;
    setEditing(false);
    void onEditTurn?.(turn.id, draft);
  }

  function cancelEdit() {
    setDraft(turn.question);
    setEditing(false);
  }

  function openImageEdit(assetId: string) {
    setEditTarget({ id: assetId, url: resolveAssetUrl?.(assetId) ?? '' });
    setEditDraft('');
  }

  function submitImageEdit() {
    if (!editTarget || !editDraft.trim()) return;
    const instruction = editDraft.trim();
    setEditTarget(null);
    setEditDraft('');
    void onEditImage(editTarget.id, instruction);
  }

  function runChatAction(action: ChatAction) {
    if (action.kind === 'regenerate_image') {
      if (action.prompt) void onGenerateImage(action.prompt);
      return;
    }
    if (action.kind === 'edit_image') {
      if (!action.assetId) return;
      setClarifyTarget({ id: action.assetId, url: resolveAssetUrl?.(action.assetId) ?? '' });
      setClarifyDraft('');
      return;
    }
    onFocusInput?.();
  }

  function submitClarifyEdit() {
    if (!clarifyTarget || !clarifyDraft.trim()) return;
    const instruction = clarifyDraft.trim();
    setClarifyTarget(null);
    setClarifyDraft('');
    void onEditImage(clarifyTarget.id, instruction);
  }

  const editable = !isStreaming && (turn.kind === 'text'
    ? turn.status !== 'streaming'
    : turn.status !== 'queued' && turn.status !== 'running');
  const canRetry = turn.kind === 'image'
    ? turn.status === 'failed' || turn.status === 'canceled' || turn.status === 'interrupted' || (turn.status === 'succeeded' && turn.assets.length === 0)
    : turn.status === 'error' || turn.status === 'stopped';
  const imageHasContent = turn.kind === 'image' && turn.assets.length > 0;
  const textHasContent = turn.kind === 'text' && Boolean(turn.answer);
  const referenceUrl = turn.kind === 'image' && turn.referenceAssetId
    ? resolveAssetUrl?.(turn.referenceAssetId)
    : undefined;

  return (
    <>
      <div className={styles.turnUser}>
        {renderUserContent?.(turn)}
        {editing ? (
          <div className={styles.editWrap}>
            <textarea
              className={styles.editInput}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              rows={Math.min(Math.max(draft.split('\n').length, 2), 6)}
              aria-label={t('编辑问题')}
            />
            <div className={styles.editActions}>
              <button type="button" className={styles.editSave} disabled={!draft.trim()} onClick={saveEdit}>{t('保存')}</button>
              <button type="button" className={styles.editCancel} onClick={cancelEdit}>{t('取消')}</button>
            </div>
          </div>
        ) : (
          <div className={styles.bubbleUser}>{turn.question}</div>
        )}
        <span className={styles.metaUserRow}>
          <span className={styles.timeUser}>{formatTime(turn.questionAt)}</span>
          {editable && !editing && (
            <span className={styles.turnActions}>
              <CopyButton text={turn.question} label={t('复制问题')} />
              <button
                type="button"
                className={styles.turnActionBtn}
                title={t('编辑问题')}
                aria-label={t('编辑问题')}
                onClick={() => { setDraft(turn.question); setEditing(true); }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                </svg>
              </button>
              <button
                type="button"
                className={styles.turnActionBtn}
                title={t('删除这条消息及之后的内容')}
                aria-label={t('删除这条消息及之后的内容')}
                onClick={() => setConfirmDelete(true)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 6h18" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                  <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  <path d="M10 11v6" />
                  <path d="M14 11v6" />
                </svg>
              </button>
            </span>
          )}
        </span>
        {confirmDelete && (
          <div className={styles.confirmPop} role="alertdialog" aria-label={t('删除确认')}>
            <p className={styles.confirmText}>{t('删除这条消息及之后的内容？')}</p>
            <div className={styles.confirmActions}>
              <button type="button" className={styles.confirmCancel} onClick={() => setConfirmDelete(false)}>{t('取消')}</button>
              <button
                type="button"
                className={styles.confirmDanger}
                onClick={() => { setConfirmDelete(false); onDeleteTurn?.(turn.id); }}
              >
                {t('删除')}
              </button>
            </div>
          </div>
        )}
      </div>
      {turn.kind === 'text' && turn.switchedFrom && turn.modelKey && (
        <div className={styles.switchDivider}>
          <span className={styles.switchLine} aria-hidden="true" />
          {t('模型已从 {from} 更改为 {model}', { from: turn.switchedFrom, model: modelLabel })}
          <span className={styles.switchInfo}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4" />
              <path d="M12 8h.01" />
            </svg>
            <span className={styles.switchPopover} role="tooltip">
              {t('当前模型繁忙（限流）或问题类型更适合更快模型时，会自动切换模型以保证回复速度。本条回答由 {model} 生成。', {
                model: modelLabel,
              })}
            </span>
          </span>
          <span className={styles.switchLine} aria-hidden="true" />
        </div>
      )}
      <div className={styles.turnAssistant}>
        <div className={styles.metaRow}>
          <span className={styles.modelLabel}>{modelLabel}</span>
          {turn.kind === 'image' && (
            <span className={styles.status}>{turn.operation === 'edit' ? t('基于此图修改') : t('生成图片')}</span>
          )}
          <span className={styles.status}>{label}</span>
        </div>
        <span className={styles.srOnly} role="status" aria-live="polite">
          {turn.kind === 'image'
            ? t('{model} {status}', { model: modelLabel, status: t(IMAGE_STATUS_LABELS[turn.status]) })
            : turn.status === 'streaming'
              ? t('{model} 正在生成回答', { model: modelLabel })
              : turn.status === 'complete'
                ? t('{model} 回答已完成', { model: modelLabel })
                : turn.status === 'error'
                  ? t('回答失败，可重新生成')
                  : t('回答已停止')}
        </span>
        {turn.kind === 'text' && turn.reasoning && (
          <details open={turn.status === 'streaming'} className={styles.reasoning}>
            <summary className={styles.reasoningSummary}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 4a4 4 0 0 0-4 4c0 1.1-.9 2-2 2a2 2 0 0 0 0 4c1.1 0 2 .9 2 2a4 4 0 0 0 8 0c0-1.1.9-2 2-2a2 2 0 0 0 0-4c-1.1 0-2-.9-2-2a4 4 0 0 0-4-4z" />
                <path d="M12 4v16" />
              </svg>
              {t('思考过程')}
              {turn.status === 'streaming' && <span className={styles.pulse}>…</span>}
            </summary>
            <div
              ref={reasoningRef}
              className={`${styles.reasoningBody} ${turn.status === 'streaming' ? styles.autoScroll : ''}`}
            >
              {turn.reasoning}
            </div>
          </details>
        )}
        {turn.kind === 'image' ? (
          <>
            {turn.degraded === 'prompt_only' && (
              <p className={styles.degradedNote}>{t('提示词重绘 · 非像素级编辑')}</p>
            )}
            {referenceUrl && (
              <div className={styles.referenceThumb}>
                <span>{t('参考图')}</span>
                <a href={referenceUrl} target="_blank" rel="noreferrer">
                  <img src={referenceUrl} alt={t('参考图')} loading="lazy" />
                </a>
              </div>
            )}
            {turn.assets.length > 0 && (
              <div className={styles.generatedImages} aria-label={t('生成的图片')}>
                {turn.assets.map(asset => (
                  <div key={asset.id} className={styles.generatedImageWrap}>
                    <a
                      href={asset.url}
                      target="_blank"
                      rel="noreferrer"
                      download={asset.name}
                      className={styles.generatedImage}
                      title={asset.name ?? t('生成的图片')}
                    >
                      <img src={asset.url} alt={asset.name ?? t('生成的图片')} loading="lazy" />
                    </a>
                    {turn.status === 'succeeded' && imageEditEnabled && (
                      <button
                        type="button"
                        className={styles.imageEditBtn}
                        disabled={isStreaming}
                        onClick={() => openImageEdit(asset.id)}
                      >
                        {t('基于此图修改')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {turn.assets.length === 0 && <p className={styles.status}>{imageTurnPlaceholder(turn)}</p>}
            {editTarget && (
              <div className={styles.imageEdit}>
                {editTarget.url && <img src={editTarget.url} alt={t('参考图')} className={styles.imageEditPreview} />}
                <textarea
                  className={styles.imageEditInput}
                  value={editDraft}
                  onChange={event => setEditDraft(event.target.value)}
                  placeholder={t('描述要怎么改，例如：改成远景、换成夜晚…')}
                  rows={2}
                  aria-label={t('改图要求')}
                />
                <div className={styles.imageEditActions}>
                  <button type="button" className={styles.imageEditSubmit} disabled={!editDraft.trim()} onClick={submitImageEdit}>
                    {t('生成')}
                  </button>
                  <button type="button" className={styles.imageEditCancel} onClick={() => setEditTarget(null)}>
                    {t('取消')}
                  </button>
                </div>
              </div>
            )}
            {turn.resolvedPrompt && (
              <details className={styles.imagePrompt}>
                <summary>{t('画面描述')}</summary>
                <p>{turn.resolvedPrompt}</p>
              </details>
            )}
            {turn.error && (
              <p role="alert" className={styles.error}>
                {turn.error.message}
                {turn.error.retryAfterSeconds
                  ? ` ${t('{seconds} 秒后可重试。', { seconds: turn.error.retryAfterSeconds })}`
                  : ''}
              </p>
            )}
          </>
        ) : turn.answer ? (
          <>
            <div className={styles.answer}>
              <MarkdownContent
                content={followUps.body}
                fallback={<div className={styles.answerSkeleton} aria-hidden="true" />}
              />
            </div>
          </>
        ) : turn.retryState ? (
          <p className={styles.status}>
            {turn.retryState.phase === 'waiting'
              ? t('模型繁忙，{seconds} 秒后自动重试（{attempt}/{max}）。可点击“停止生成”取消等待。', {
                seconds: turn.retryState.remainingSeconds,
                attempt: turn.retryState.attempt,
                max: turn.retryState.maxRetries,
              })
              : t('正在进行第 {attempt}/{max} 次自动重试…', {
                attempt: turn.retryState.attempt,
                max: turn.retryState.maxRetries,
              })}
          </p>
        ) : (
          <p className={styles.status}>
            {turn.status === 'streaming' && t('正在思考…')}
            {turn.status === 'stopped' && t('生成已停止，尚未收到正文。')}
            {turn.status === 'error' && t('尚未收到回复。')}
          </p>
        )}
        {renderAssistantExtra?.(turn)}
        {turn.kind === 'text' && turn.actions && turn.actions.length > 0 && (
          <div className={styles.chatActions} aria-label={t('可选操作')}>
            {turn.actions.filter(action => action.kind !== 'edit_image' || imageEditEnabled).map(action => (
              <button
                key={`${action.kind}-${action.assetId ?? action.jobId ?? ''}`}
                type="button"
                className={styles.chatAction}
                disabled={isStreaming}
                onClick={() => runChatAction(action)}
              >
                {chatActionLabel(action)}
              </button>
            ))}
          </div>
        )}
        {clarifyTarget && (
          <div className={styles.imageEdit}>
            {clarifyTarget.url && <img src={clarifyTarget.url} alt={t('参考图')} className={styles.imageEditPreview} />}
            <textarea
              className={styles.imageEditInput}
              value={clarifyDraft}
              onChange={event => setClarifyDraft(event.target.value)}
              placeholder={t('描述要怎么改，例如：改成远景、换成夜晚…')}
              rows={2}
              aria-label={t('改图要求')}
            />
            <div className={styles.imageEditActions}>
              <button type="button" className={styles.imageEditSubmit} disabled={!clarifyDraft.trim()} onClick={submitClarifyEdit}>
                {t('生成')}
              </button>
              <button type="button" className={styles.imageEditCancel} onClick={() => setClarifyTarget(null)}>
                {t('取消')}
              </button>
            </div>
          </div>
        )}
        {turn.kind === 'text' && followUps.items.length > 0 && (
          <div className={styles.followUps}>
            <span className={styles.followUpsLabel}>{t('可以接着问')}</span>
            <div className={styles.followUpsList}>
              {followUps.items.map(item => (
                <button
                  key={item}
                  type="button"
                  className={styles.followUpChip}
                  disabled={isStreaming}
                  onClick={() => onAsk(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        )}
        <span className={styles.metaAssistantRow}>
          <span className={styles.timeAssistant}>{formatTime(turn.answerAt)}</span>
          {(textHasContent || imageHasContent) && turn.status !== 'streaming' && (
            <span className={styles.turnActions}>
              {turn.kind === 'text' && turn.answer ? <CopyButton text={turn.answer} label={t('复制回复')} /> : null}
              {((turn.kind === 'text' && turn.status === 'complete') || (turn.kind === 'image' && turn.status === 'succeeded')) && (
                <button
                  type="button"
                  className={styles.turnActionBtn}
                  title={t('重新生成')}
                  aria-label={t('重新生成')}
                  disabled={isStreaming}
                  onClick={() => onRetry(turn.id)}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                    <path d="M3 3v5h5" />
                  </svg>
                </button>
              )}
            </span>
          )}
        </span>
        {turn.kind === 'text' && turn.error && <p role="alert" className={styles.error}>{turn.error}</p>}
        {!isStreaming && canRetry && (
          <button
            type="button"
            className={styles.retry}
            disabled={retryCountdown > 0}
            onClick={() => onRetry(turn.id)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </svg>
            {retryCountdown > 0 ? t('{seconds} 秒后可重试', { seconds: retryCountdown }) : t('重新生成')}
          </button>
        )}
      </div>
    </>
  );
});

/** 问题和回复共用复制交互；复制完整原文，保留 Markdown。 */
function CopyButton({ text, label }: { text: string; label: string }) {
  const { copied, copy } = useCopy();

  return (
    <button
      type="button"
      className={styles.turnActionBtn}
      title={copied ? t('已复制') : label}
      aria-label={copied ? t('已复制') : label}
      onClick={() => void copy(text)}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={copied ? '2.5' : '2'} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {copied ? <path d="M20 6 9 17l-5-5" /> : (
          <>
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </>
        )}
      </svg>
    </button>
  );
}

function ContextRing({ usage, modelLabel }: { usage: ContextUsage; modelLabel: string }) {
  const R = 10;
  const CIRCUMFERENCE = 2 * Math.PI * R;
  const color = usage.exceeds ? 'var(--mh-color-error)' : usage.ratio >= 0.85 ? 'var(--mh-color-warn)' : 'var(--mh-color-accent)';
  const dash = CIRCUMFERENCE * usage.ratio;
  const lines = [
    `${usage.used.toLocaleString()} / ${usage.limit.toLocaleString()} tokens · ${formatPercent(usage.ratio)}`,
    t('模型 {model} 上下文窗口', { model: modelLabel }),
  ];
  if (usage.exceeds) lines.push(t('已超出窗口，发送时将自动截断早期对话。'));
  else if (usage.ratio >= 0.85) lines.push(t('接近上限，发送时将自动截断早期对话。'));
  return (
    <div className={styles.ringWrap} aria-label={t('上下文占用')}>
      <svg width="18" height="18" viewBox="0 0 24 24" style={{ color }} role="img" aria-label={t('上下文占用 {percent}', { percent: formatPercent(usage.ratio) })}>
        <circle cx="12" cy="12" r={R} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
        <circle cx="12" cy="12" r={R} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${dash} ${CIRCUMFERENCE}`} transform="rotate(-90 12 12)" />
      </svg>
      <div className={styles.ringPopover}>
        {lines.map(line => <div key={line}>{line}</div>)}
      </div>
    </div>
  );
}
