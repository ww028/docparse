import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useChat, useChatStore } from '../src/use-chat';
import { createChatStore, type ChatStore } from '@allen-wei/model-hub-core';

describe('useChat（headless hooks）', () => {
  it('默认创建独立 store，ready 后存在会话', async () => {
    const { result } = renderHook(() => useChat({ isConfigured: () => false }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.store).toBeDefined();
    expect(result.current.sessionId).toBeTruthy();
    expect(result.current.sessions).toHaveLength(1);
  });

  it('store 动作驱动状态刷新（useSyncExternalStore 订阅生效）', async () => {
    const { result } = renderHook(() => useChat({ isConfigured: () => false }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const firstId = result.current.sessionId;
    act(() => result.current.store.newSession());
    expect(result.current.sessionId).not.toBe(firstId);
    expect(result.current.sessions).toHaveLength(2);
    expect(result.current.turns).toHaveLength(0);
  });

  it('未配置 key 时 send 不发送请求，仅提示', async () => {
    const { result } = renderHook(() => useChat({ isConfigured: () => false }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    let sent = true;
    await act(async () => { sent = await result.current.store.send('你好'); });
    expect(sent).toBe(false);
    expect(result.current.notice).toContain('尚未配置');
    expect(result.current.turns).toHaveLength(0);
  });

  it('传同一 store 时多实例共享会话状态', async () => {
    const shared = createChatStore({ isConfigured: () => false });
    const a = renderHook(() => useChat({ store: shared }));
    const b = renderHook(() => useChat({ store: shared }));
    await waitFor(() => expect(a.result.current.ready).toBe(true));
    const id = a.result.current.sessionId;
    act(() => b.result.current.store.newSession());
    expect(a.result.current.sessionId).not.toBe(id);
    expect(a.result.current.sessions).toHaveLength(2);
  });

  it('useChatStore 直接订阅任意 store', async () => {
    const store: ChatStore = createChatStore({ isConfigured: () => false });
    const { result } = renderHook(() => useChatStore(store));
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => store.switchModel('qwen'));
    expect(result.current.selectedModel).toBe('qwen');
  });
});
