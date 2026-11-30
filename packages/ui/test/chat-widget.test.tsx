import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatWidget } from '../src/ChatWidget';
import { createChatStore, DEFAULT_MODEL_OPTIONS } from '@allen-wei/model-hub-core';

describe('ChatWidget（三种布局 + 受控/非受控开合）', () => {
  it('fullscreen：对话面板（无标题栏）+ 会话列表侧边栏，模型选择含全部模型', async () => {
    render(<ChatWidget mode="fullscreen" isConfigured={() => false} />);
    expect(screen.getByText('ModelHub')).toBeTruthy();
    expect(screen.getByText('会话列表')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('从一个问题开始')).toBeTruthy());
    expect(screen.getByPlaceholderText(/输入你的问题/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('选择模型'));
    // 与 client 对齐后白名单共 9 个模型（含视觉/OCR 禁对话项），此处断言与 core 默认白名单一致
    expect(screen.getAllByRole('option')).toHaveLength(DEFAULT_MODEL_OPTIONS.length);
  });

  it('fullscreen：brand 支持自定义名称与 logo 图片（默认样式不变）', () => {
    render(
      <ChatWidget
        mode="fullscreen"
        brand={{ title: '我的应用', logoUrl: 'https://example.com/logo.png' }}
        isConfigured={() => false}
      />,
    );
    expect(screen.getByText('我的应用')).toBeTruthy();
    const imgs = screen.getAllByAltText('我的应用');
    expect(imgs.length).toBeGreaterThanOrEqual(1);
    expect(imgs[0].getAttribute('src')).toBe('https://example.com/logo.png');
  });

  it('modal 受控：open=false 不渲染，open=true 渲染，遮罩点击回调', () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <ChatWidget mode="modal" open={false} onOpenChange={onOpenChange} isConfigured={() => false} />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<ChatWidget mode="modal" open={true} onOpenChange={onOpenChange} isConfigured={() => false} />);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('modal 非受控 + trigger：点击触发打开，关闭按钮收起', () => {
    render(
      <ChatWidget
        mode="modal"
        defaultOpen={false}
        trigger={<button type="button">打开对话</button>}
        isConfigured={() => false}
      />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByText('打开对话'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('关闭'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sidebar：渲染侧栏面板并提供关闭入口', () => {
    render(<ChatWidget mode="sidebar" open isConfigured={() => false} />);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByLabelText('关闭')).toBeTruthy();
  });

  it('共享 store：多组件实例共享同一会话状态', async () => {
    const shared = createChatStore({ isConfigured: () => false });
    render(<ChatWidget mode="modal" open store={shared} />);
    await waitFor(() => expect(shared.getState().ready).toBe(true));
    act(() => shared.newSession());
    expect(screen.getAllByText('新对话').length).toBeGreaterThanOrEqual(1);
    expect(shared.getState().sessions).toHaveLength(2);
  });

  it('侧边栏支持搜索与重命名会话', async () => {
    const shared = createChatStore({ isConfigured: () => false });
    render(<ChatWidget mode="fullscreen" store={shared} />);
    await waitFor(() => expect(shared.getState().ready).toBe(true));

    const search = screen.getByLabelText('搜索会话');
    fireEvent.change(search, { target: { value: '不存在的会话' } });
    expect(screen.getByText('没有匹配的会话')).toBeTruthy();
    fireEvent.change(search, { target: { value: '' } });

    fireEvent.click(screen.getByLabelText(/^会话更多操作/));
    fireEvent.click(screen.getByText('重命名'));
    const renameInput = screen.getByLabelText('会话名称');
    fireEvent.change(renameInput, { target: { value: '重命名后的会话' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });
    await waitFor(() => expect(shared.getState().sessions[0].title).toBe('重命名后的会话'));
  });

  it('重命名输入框里按空格不会切换会话', async () => {
    const shared = createChatStore({ isConfigured: () => false });
    const switchSpy = vi.spyOn(shared, 'switchSession');
    render(<ChatWidget mode="fullscreen" store={shared} />);
    await waitFor(() => expect(shared.getState().ready).toBe(true));
    fireEvent.click(screen.getByLabelText(/^会话更多操作/));
    fireEvent.click(screen.getByText('重命名'));
    const renameInput = screen.getByLabelText('会话名称');
    fireEvent.keyDown(renameInput, { key: ' ' });
    expect(switchSpy).not.toHaveBeenCalled();
  });

  it('侧边栏支持置顶会话', async () => {
    const shared = createChatStore({ isConfigured: () => false });
    render(<ChatWidget mode="fullscreen" store={shared} />);
    await waitFor(() => expect(shared.getState().ready).toBe(true));
    fireEvent.click(screen.getByLabelText(/^置顶会话/));
    await waitFor(() => expect(shared.getState().sessions[0].pinned).toBe(true));
    expect(screen.getByLabelText(/^取消置顶会话/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/^取消置顶会话/));
    await waitFor(() => expect(shared.getState().sessions[0].pinned).toBe(false));
  });

  it('未配置 key 时发送不发起请求，仅提示', async () => {
    render(<ChatWidget mode="fullscreen" isConfigured={() => false} />);
    // 等待 store 初始化完成（会带上持久化的会话 id），否则 send 会因无当前会话直接返回。
    await waitFor(() => expect(screen.getByText('从一个问题开始')).toBeTruthy());
    const input = screen.getByPlaceholderText(/输入你的问题/);
    fireEvent.change(input, { target: { value: '你好' } });
    fireEvent.click(screen.getByText('发送'));
    await waitFor(() => expect(screen.getByText(/尚未配置/)).toBeTruthy());
  });
});
