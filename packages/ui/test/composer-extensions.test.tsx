import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createChatStore } from '@allen-wei/model-hub-core';
import { ChatWidget, type ChatMode } from '../src/ChatWidget';

it.each<ChatMode>(['fullscreen', 'modal', 'sidebar'])('扩展入口在 %s 布局中可委托发送并恢复被拒绝的草稿', async mode => {
  const store = createChatStore({ isConfigured: () => true, persistAutoFallback: () => {} });
  await vi.waitFor(() => expect(store.ready).toBe(true));
  const onSend = vi.fn(async () => false);
  render(<ChatWidget
    mode={mode}
    open
    store={store}
    hideKeyboardHint
    composerContent={<span>调用方附件区</span>}
    composerActions={<button type="button">调用方附件入口</button>}
    onSend={onSend}
  />);
  expect(screen.getByText('调用方附件区')).toBeTruthy();
  expect(screen.getByRole('button', { name: '调用方附件入口' })).toBeTruthy();
  expect(screen.queryByText(/Shift \+ Enter/)).toBeNull();
  const input = screen.getByRole('textbox', { name: '输入消息' });
  fireEvent.change(input, { target: { value: '读取附件' } });
  fireEvent.submit(input.closest('form')!);
  await waitFor(() => expect(onSend).toHaveBeenCalledWith('读取附件', undefined));
  await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe('读取附件'));
  expect(store.turns).toHaveLength(0);
});
