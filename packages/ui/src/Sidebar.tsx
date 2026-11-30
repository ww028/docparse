import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useChatStore } from '@allen-wei/model-hub-react';
import { DEFAULT_MODEL_OPTIONS, isTurnActive, t, type ChatStore, type ModelOptions, type SessionState } from '@allen-wei/model-hub-core';
import { handleModalKeyDown } from './focus';
import { exportSessionFile } from './session-export';
import styles from './styles/chat-sidebar.module.css';

export interface BrandConfig {
  /** 品牌名称（默认 ModelHub）。 */
  title?: string;
  /** 品牌 logo 图片 URL（不传则使用默认圆形图标，样式与 client 一致）。 */
  logoUrl?: string;
}

interface SidebarProps {
  store: ChatStore;
  brand?: BrandConfig;
  /** 桌面侧边栏宽度（px），默认 256；弹窗等窄容器可传入更小值。 */
  width?: number;
  /** 会话列表底部区域（账号入口等），由调用方注入。 */
  footer?: ReactNode;
  /** 模型白名单：导出 Markdown 时用于把 modelKey 转成展示名。 */
  modelOptions?: ModelOptions;
  /** 分享会话：传入后「更多操作」显示分享入口。 */
  onShareSession?: (session: SessionState) => void;
}

/** 窄屏顶栏（与 client HomePage 一致）：菜单按钮｜当前会话标题｜新对话按钮。 */
export function MobileTopbar({ store, footer, modelOptions, onShareSession }: {
  store: ChatStore;
  footer?: ReactNode;
  modelOptions?: ModelOptions;
  onShareSession?: (session: SessionState) => void;
}) {
  const { sessions, sessionId } = useChatStore(store);
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    toggleRef.current?.focus();
  };
  // 打开抽屉后把焦点移入，关闭/选择会话后回到菜单按钮。
  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);
  const sessionTitle = sessions.find(session => session.id === sessionId)?.title ?? t('新对话');
  return (
    <>
      <header className={styles.topbar}>
        <button
          ref={toggleRef}
          type="button"
          onClick={() => setOpen(v => !v)}
          aria-label={t('会话列表')}
          aria-expanded={open}
          className={styles.iconBtn}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="4" x2="20" y1="12" y2="12" />
            <line x1="4" x2="20" y1="6" y2="6" />
            <line x1="4" x2="20" y1="18" y2="18" />
          </svg>
        </button>
        <span className={styles.topbarTitle}>{sessionTitle}</span>
        <button
          type="button"
          onClick={store.newSession}
          aria-label={t('新对话')}
          className={styles.iconBtn}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M8 12h8" />
            <path d="M12 8v8" />
          </svg>
        </button>
      </header>
      {/* 窄屏会话列表抽屉（覆盖式，与 client 同款：左滑出 288px） */}
      {open && (
        <>
          <div className={styles.overlay} onClick={close} />
          <div
            ref={panelRef}
            className={styles.overlayPanel}
            role="dialog"
            aria-modal="true"
            aria-label={t('会话列表')}
            tabIndex={-1}
            onKeyDown={event => handleModalKeyDown(event, panelRef.current, close)}
          >
            <SessionListBody store={store} modelOptions={modelOptions} onShareSession={onShareSession} onNavigate={close} />
            {footer && (
              <div className={styles.footer}>
                {footer}
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}

function SessionRenameForm({ initial, onSave, onCancel }: {
  initial: string;
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  // 回车保存与失焦保存可能连续触发，只允许落一次。
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const title = value.trim();
    if (save && title) onSave(title);
    else onCancel();
  };
  return (
    <form
      className={styles.renameForm}
      onClick={event => event.stopPropagation()}
      onSubmit={event => { event.preventDefault(); finish(true); }}
    >
      <input
        className={styles.renameInput}
        value={value}
        autoFocus
        maxLength={60}
        aria-label={t('会话名称')}
        onChange={event => setValue(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={event => {
          // 输入框嵌在 role=button 的会话行内，回车不能继续触发整行切换。
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            finish(true);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            finish(false);
          }
        }}
      />
    </form>
  );
}

function SessionListBody({ store, modelOptions = DEFAULT_MODEL_OPTIONS, onShareSession, onNavigate }: {
  store: ChatStore;
  modelOptions?: ModelOptions;
  onShareSession?: (session: SessionState) => void;
  onNavigate?: () => void;
}) {
  const { ready, sessions, sessionId, unreadIds } = useChatStore(store);
  const { switchSession, newSession, deleteSession, renameSession, pinSession } = store;
  const unread = new Set(unreadIds);
  const [query, setQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const keyword = query.trim().toLowerCase();
  const visibleSessions = useMemo(
    () => (keyword ? sessions.filter(session => session.title.toLowerCase().includes(keyword)) : sessions),
    [sessions, keyword],
  );

  // 点击行外关闭操作菜单；菜单本身与触发按钮都带 data-session-menu，不会被误关。
  useEffect(() => {
    if (!menuId) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!(event.target as Element | null)?.closest('[data-session-menu]')) setMenuId(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [menuId]);
  return (
    <>
      <button type="button" onClick={() => { setMenuId(null); newSession(); onNavigate?.(); }} className={styles.newChat}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12h14" />
          <path d="M12 5v14" />
        </svg>
        {t('新对话')}
      </button>
      <div className={styles.sectionTitle}>{t('会话列表')}</div>
      <input
        type="search"
        className={styles.search}
        value={query}
        aria-label={t('搜索会话')}
        placeholder={t('搜索会话…')}
        onChange={event => setQuery(event.target.value)}
      />
      <div className={styles.list}>
        {!ready ? (
          <p className={styles.listHint}>{t('加载中…')}</p>
        ) : sessions.length === 0 ? (
          <p className={styles.listHint}>{t('暂无会话')}</p>
        ) : visibleSessions.length === 0 ? (
          <p className={styles.listHint}>{t('没有匹配的会话')}</p>
        ) : visibleSessions.map(session => {
          const active = session.id === sessionId;
          // 正在生成（含思考阶段）：文本轮 streaming 或图片任务 queued/running。
          const generating = session.turns.some(isTurnActive);
          // 已生成完、用户还没打开过：仅在非当前会话上提示。
          const unreadMark = !generating && !active && unread.has(session.id);
          const pinned = Boolean(session.pinned);
          const menuOpen = menuId === session.id;
          return (
            <div key={session.id} className={styles.itemWrap}>
              <div
                role="button"
                tabIndex={0}
                onClick={() => { switchSession(session.id); onNavigate?.(); }}
                onKeyDown={e => {
                  // 行内还有重命名输入框等子元素；只处理行本身获得焦点的按键。
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchSession(session.id); onNavigate?.(); }
                }}
                className={`${styles.item} ${active ? styles.itemActive : ''}`}
                aria-busy={generating || undefined}
              >
                {generating ? (
                  <span className={styles.spinner} role="status" aria-label={t('正在生成回复')} />
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                )}
                {renamingId === session.id ? (
                  <SessionRenameForm
                    initial={session.title}
                    onSave={title => { renameSession(session.id, title); setRenamingId(null); }}
                    onCancel={() => setRenamingId(null)}
                  />
                ) : (
                  <span className={styles.itemTitle} title={session.title}>{session.title}</span>
                )}
                {unreadMark && <span className={styles.unreadDot} role="img" aria-label={t('有新回复')} />}
                <button
                  type="button"
                  aria-label={pinned
                    ? t('取消置顶会话 {title}', { title: session.title })
                    : t('置顶会话 {title}', { title: session.title })}
                  title={pinned ? t('取消置顶') : t('置顶')}
                  aria-pressed={pinned}
                  onClick={e => { e.stopPropagation(); setMenuId(null); pinSession(session.id); }}
                  onKeyDown={e => e.stopPropagation()}
                  className={`${styles.action} ${pinned ? styles.actionActive : ''}`}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill={pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 17v5" />
                    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
                  </svg>
                </button>
                <button
                  type="button"
                  data-session-menu
                  aria-label={t('会话更多操作 {title}', { title: session.title })}
                  title={t('更多操作')}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={e => { e.stopPropagation(); setMenuId(menuOpen ? null : session.id); }}
                  onKeyDown={e => e.stopPropagation()}
                  className={styles.action}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="1" />
                    <circle cx="19" cy="12" r="1" />
                    <circle cx="5" cy="12" r="1" />
                  </svg>
                </button>
              </div>
              {menuOpen && (
                <div className={styles.itemMenu} role="menu" data-session-menu>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.menuItem}
                    onClick={() => { setRenamingId(session.id); setMenuId(null); }}
                  >
                    {t('重命名')}
                  </button>
                  {onShareSession && session.turns.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      onClick={() => { setMenuId(null); onShareSession(session); }}
                    >
                      {t('分享会话')}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.menuItem}
                    onClick={() => { exportSessionFile(session, 'markdown', modelOptions); setMenuId(null); }}
                  >
                    {t('导出 Markdown')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.menuItem}
                    onClick={() => { exportSessionFile(session, 'json'); setMenuId(null); }}
                  >
                    {t('导出 JSON')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`${styles.menuItem} ${styles.menuDelete}`}
                    onClick={() => { deleteSession(session.id); setMenuId(null); }}
                  >
                    {t('删除')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

/** 会话列表侧边栏（与 client HomePage 一致）：桌面完整列表 + 窄屏抽屉由 MobileTopbar 负责。 */
export function Sidebar({ store, brand, width = 256, footer, modelOptions, onShareSession }: SidebarProps) {
  const title = brand?.title ?? 'ModelHub';
  const logoUrl = brand?.logoUrl;

  const brandMark = (
    <div className={styles.brand}>
      {logoUrl ? (
        <img src={logoUrl} alt={title} className={styles.brandImg} />
      ) : (
        <div className={styles.brandIcon}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
          </svg>
        </div>
      )}
      <span className={styles.brandName}>{title}</span>
    </div>
  );

  return (
    <div className={styles.root}>
      {/* 桌面端完整侧边栏 */}
      <aside className={styles.desktop} style={width !== 256 ? { width } : undefined}>
        {brandMark}
        <SessionListBody store={store} modelOptions={modelOptions} onShareSession={onShareSession} />
        {footer && <div className={styles.footer}>{footer}</div>}
      </aside>
    </div>
  );
}
