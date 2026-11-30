import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/ChatPanel';
import type { ChatStore, ChatStoreState, IChatTurn } from '@allen-wei/model-hub-core';

/** 自动切换分隔线：switchedFrom 轮次在问答之间展示「模型已从 X 更改为 Y」，且不再出现「自动切换」徽章。 */

function turn(patch: Partial<IChatTurn>): IChatTurn {
  return {
    kind: 'text',
    id: 't1', question: '你好', answer: '世界', status: 'complete',
    modelKey: 'xing', questionAt: Date.now(), answerAt: Date.now(),
    ...patch,
  } as IChatTurn;
}

function fakeStore(turns: IChatTurn[], patch: Partial<ChatStoreState> = {}): ChatStore {
  const state = {
    turns,
    isStreaming: false,
    checking: false,
    notice: '',
    selectedModel: 'zhipu',
    availability: { zhipu: true, xing: true },
    reachable: true,
    autoFallback: true,
    imageEditEnabled: true,
    sessions: [{ id: 's1', title: '新对话', createdAt: 0, updatedAt: 0, selectedModel: 'zhipu' as const, turns: [] }],
    sessionId: 's1',
    ready: true,
    ...patch,
  } as unknown as ChatStoreState;
  return {
    subscribe: () => () => {},
    getSnapshot: () => state,
    getState: () => state,
    send: vi.fn(async () => true),
    generateImage: vi.fn(async () => true),
    editImage: vi.fn(async () => true),
    stop: vi.fn(),
    retry: vi.fn(),
    editTurn: vi.fn(async () => true),
    deleteTurn: vi.fn(),
    switchModel: vi.fn(),
    setAutoFallback: vi.fn(),
  } as unknown as ChatStore;
}

describe('ChatPanel 自动切换分隔线', () => {
  it('switchedFrom 轮次：问答之间渲染「模型已从 X 更改为 Y」分隔线，无「自动切换」徽章', () => {
    render(<ChatPanel store={fakeStore([turn({ autoSwitched: true, switchedFrom: 'GLM-4.7-Flash' })])} />);
    expect(screen.getByText(/模型已从 GLM-4.7-Flash 更改为 Xing4\.0-29B/)).toBeTruthy();
    // 旧「自动切换」徽章已移除（开关 label 仍含同名义本，用类名判断）
    expect(document.querySelector('[class*="switchedBadge"]')).toBeNull();
    // ⓘ 说明浮层（jsdom 不应用 CSS，display:none 由样式层保证，这里验证内容与容器存在）
    const info = document.querySelector('[class*="switchInfo"]');
    expect(info).toBeTruthy();
    expect(info!.querySelector('[role="tooltip"]')?.textContent).toContain('自动切换模型以保证回复速度');
  });

  it('未切换模型的普通轮次：不渲染分隔线', () => {
    render(<ChatPanel store={fakeStore([turn({})])} />);
    expect(screen.queryByText(/模型已从/)).toBeNull();
  });

  it('降级轮（switchedFrom=原模型，modelKey=qwen）：同样渲染分隔线', () => {
    render(<ChatPanel store={fakeStore([turn({ modelKey: 'qwen', autoSwitched: true, switchedFrom: 'GLM-4.7-Flash' })])} />);
    expect(screen.getByText(/模型已从 GLM-4.7-Flash 更改为 Qwen2\.5-7B-Instruct/)).toBeTruthy();
  });
});

describe('ChatPanel 消息操作栏（复制/编辑/删除）', () => {
  const editBtn = () => document.querySelector('[title="编辑问题"]') as HTMLButtonElement;
  const editInput = () => document.querySelector('textarea[aria-label="编辑问题"]') as HTMLTextAreaElement;

  it('质检期间不提供编辑入口', () => {
    render(<ChatPanel store={fakeStore([turn({})], { checking: true })} />);
    expect(editBtn()).toBeNull();
  });

  it('非流式轮：渲染三个操作 icon，title 说明功能', () => {
    render(<ChatPanel store={fakeStore([turn({})])} />);
    const copy = document.querySelector('[title="复制问题"]');
    const edit = document.querySelector('[title="编辑问题"]');
    const del = document.querySelector('[title="删除这条消息及之后的内容"]');
    expect(copy).toBeTruthy();
    expect(edit).toBeTruthy();
    expect(del).toBeTruthy();
  });

  it('编辑：保存立即退出编辑态并调用 store.editTurn，不等生成结果', () => {
    const store = fakeStore([turn({ id: 't1', question: '你好' })]);
    const editTurn = (store as unknown as { editTurn: ReturnType<typeof vi.fn> }).editTurn;
    // 生成过程一直不返回：保存也必须马上还原气泡，不能卡在编辑态。
    editTurn.mockImplementation(() => new Promise(() => {}));
    render(<ChatPanel store={store} />);
    fireEvent.click(editBtn());
    expect(editInput()).toBeTruthy();
    expect(editInput().value).toBe('你好');
    // 修改文本后保存
    fireEvent.change(editInput(), { target: { value: '改后的问题' } });
    fireEvent.click(document.querySelector('[class*="editSave"]') as HTMLButtonElement);
    expect(editTurn).toHaveBeenCalledWith('t1', '改后的问题');
    expect(editInput()).toBeNull();
    expect(screen.getByText('你好')).toBeTruthy();
  });

  it('编辑取消：不调用 store，退出编辑态', () => {
    const store = fakeStore([turn({ id: 't1', question: '你好' })]);
    render(<ChatPanel store={store} />);
    fireEvent.click(editBtn());
    expect(editInput()).toBeTruthy();
    fireEvent.click(document.querySelector('[class*="editCancel"]') as HTMLButtonElement);
    expect((store as unknown as { editTurn: ReturnType<typeof vi.fn> }).editTurn).not.toHaveBeenCalled();
    expect(editInput()).toBeNull();
  });

  it('删除：先出现确认浮层，确认后调用 store.deleteTurn；取消则不动', () => {
    const store = fakeStore([turn({ id: 't1', question: '你好' })]);
    render(<ChatPanel store={store} />);
    fireEvent.click(document.querySelector('[title="删除这条消息及之后的内容"]') as HTMLButtonElement);
    expect(screen.getByText('删除这条消息及之后的内容？')).toBeTruthy();
    const del = (store as unknown as { deleteTurn: ReturnType<typeof vi.fn> }).deleteTurn;
    // 先取消
    fireEvent.click(document.querySelector('[class*="confirmCancel"]') as HTMLButtonElement);
    expect(del).not.toHaveBeenCalled();
    expect(screen.queryByText('删除这条消息及之后的内容？')).toBeNull();
    // 再确认
    fireEvent.click(document.querySelector('[title="删除这条消息及之后的内容"]') as HTMLButtonElement);
    fireEvent.click(document.querySelector('[class*="confirmDanger"]') as HTMLButtonElement);
    expect(del).toHaveBeenCalledWith('t1');
  });
});

describe('ChatPanel 可以接着问（备选问题按钮）', () => {
  const ANSWER = [
    '重构是为了在 2G 机器上省内存。',
    '',
    '可以接着问：',
    '1. 重构前后内存差多少？',
    '2. 灰度切换怎么保证数据一致？',
  ].join('\n');

  it('渲染成可点击按钮，正文只保留引导语之前的部分', async () => {
    render(<ChatPanel store={fakeStore([turn({ answer: ANSWER })])} />);
    expect(screen.getByText('可以接着问')).toBeTruthy();
    expect(screen.getByText('重构前后内存差多少？')).toBeTruthy();
    expect(screen.getByText('灰度切换怎么保证数据一致？')).toBeTruthy();
    // Markdown 渲染分包按需加载：等待正文出现后再做正文断言。
    expect(await screen.findByText('重构是为了在 2G 机器上省内存。')).toBeTruthy();
    // 原文里的编号列表不应再出现在正文中（否则等于按钮与清单重复展示）
    expect(document.body.textContent).not.toContain('1. 重构前后内存差多少');
  });

  it('点击按钮直接把该问题作为下一轮发送', () => {
    const store = fakeStore([turn({ answer: ANSWER })]);
    render(<ChatPanel store={store} />);
    fireEvent.click(screen.getByText('灰度切换怎么保证数据一致？'));
    expect(store.send).toHaveBeenCalledWith('灰度切换怎么保证数据一致？', undefined);
  });

  it('生成中不渲染备选问题按钮（避免流式过程中列表跳动）', () => {
    render(<ChatPanel store={fakeStore([turn({ answer: ANSWER, status: 'streaming' })])} />);
    expect(screen.queryByText('可以接着问')).toBeNull();
  });
});

describe('ChatPanel 粘贴图片/文件', () => {
  const textarea = () => document.getElementById('mh-question') as HTMLTextAreaElement;
  const image = () => new File(['x'], 'shot.png', { type: 'image/png' });

  it('粘贴文件：透传 File 并阻止默认粘贴', () => {
    const onPasteFiles = vi.fn();
    render(<ChatPanel store={fakeStore([])} onPasteFiles={onPasteFiles} />);
    const file = image();
    const handled = fireEvent.paste(textarea(), { clipboardData: { files: [file], items: [] } });
    expect(onPasteFiles).toHaveBeenCalledWith([file]);
    expect(handled).toBe(false);
  });

  it('files 为空时从 kind=file 的 item 读取（文件管理器复制场景）', () => {
    const onPasteFiles = vi.fn();
    render(<ChatPanel store={fakeStore([])} onPasteFiles={onPasteFiles} />);
    const file = image();
    fireEvent.paste(textarea(), { clipboardData: { files: [], items: [{ kind: 'file', getAsFile: () => file }] } });
    expect(onPasteFiles).toHaveBeenCalledWith([file]);
  });

  it('粘贴纯文本：不拦截默认行为', () => {
    const onPasteFiles = vi.fn();
    render(<ChatPanel store={fakeStore([])} onPasteFiles={onPasteFiles} />);
    const handled = fireEvent.paste(textarea(), { clipboardData: { files: [], items: [], getData: () => '你好' } });
    expect(onPasteFiles).not.toHaveBeenCalled();
    expect(handled).toBe(true);
  });
});

describe('ChatPanel 拖拽文件悬停提示', () => {
  it('拖放态：输入框增高成投放区，占位文案提示可投放', () => {
    render(<ChatPanel store={fakeStore([])} dropActive />);
    expect(screen.getByPlaceholderText('将文件拖放到此处')).toBeTruthy();
    expect(document.querySelector('[class*="composerDrop"]')).toBeTruthy();
  });

  it('默认态：保持原占位文案，输入框不增高', () => {
    render(<ChatPanel store={fakeStore([])} />);
    expect(screen.getByPlaceholderText('输入你的问题…')).toBeTruthy();
    expect(document.querySelector('[class*="composerDrop"]')).toBeNull();
  });
});

describe('ChatPanel 消息流自动跟随', () => {
  /** jsdom 没有布局：手动补齐滚动所需尺寸。 */
  function layout(el: HTMLElement, scrollTop: number) {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 400 });
    Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: scrollTop });
  }

  it('手动上滑暂停跟随，回到底部后恢复', () => {
    const proto = Element.prototype as unknown as { scrollIntoView?: () => void };
    const original = proto.scrollIntoView;
    const scrollIntoView = vi.fn();
    proto.scrollIntoView = scrollIntoView;
    try {
      const { rerender } = render(<ChatPanel store={fakeStore([turn({ id: 't1' })])} />);
      const messages = document.querySelector('[class*="messages"]') as HTMLElement;
      expect(messages).toBeTruthy();
      expect(scrollIntoView).toHaveBeenCalled();

      // 用户上滑阅读历史：后续新内容（流式增量）不再自动滚到底部。
      layout(messages, 100);
      fireEvent.scroll(messages);
      scrollIntoView.mockClear();
      rerender(<ChatPanel store={fakeStore([turn({ id: 't1' }), turn({ id: 't2' })])} />);
      expect(scrollIntoView).not.toHaveBeenCalled();

      // 用户回到底部：恢复跟随。
      layout(messages, 600);
      fireEvent.scroll(messages);
      rerender(<ChatPanel store={fakeStore([turn({ id: 't1' }), turn({ id: 't2' }), turn({ id: 't3' })])} />);
      expect(scrollIntoView).toHaveBeenCalled();
    } finally {
      proto.scrollIntoView = original;
    }
  });
});

describe('ChatPanel 图片任务显式操作', () => {
  const imageTurn = (): IChatTurn => ({
    kind: 'image',
    id: 'img1',
    question: '画一只猫',
    jobId: 'job_1',
    operation: 'generate',
    status: 'succeeded',
    assets: [{ id: 'asset_1', url: 'data:image/png;base64,AAAA', name: '生成图 猫 1', createdAt: 1 }],
    resolvedPrompt: '一只猫坐在窗台上',
    questionAt: 1,
    createdAt: 1,
  });

  it('点击「基于此图修改」展开输入并调用 editImage', () => {
    const store = fakeStore([imageTurn()]);
    render(<ChatPanel store={store} />);
    fireEvent.click(screen.getByRole('button', { name: '基于此图修改' }));
    fireEvent.change(screen.getByLabelText('改图要求'), { target: { value: '改成远景' } });
    fireEvent.click(screen.getByRole('button', { name: '生成', exact: true }));
    expect(store.editImage).toHaveBeenCalledWith('asset_1', '改成远景');
  });

  it('图片编辑关闭时隐藏改图入口与澄清里的改图选项', () => {
    const store = fakeStore([imageTurn(), turn({
      id: 't2',
      answer: '你想接下来做什么？',
      actions: [
        { kind: 'regenerate_image', jobId: 'job_1', prompt: '一只猫坐在窗台上' },
        { kind: 'edit_image', jobId: 'job_1', assetId: 'asset_1', prompt: '一只猫坐在窗台上' },
        { kind: 'continue_text' },
      ],
    })], { imageEditEnabled: false });
    render(<ChatPanel store={store} />);
    expect(screen.queryByRole('button', { name: '基于此图修改' })).toBeNull();
    expect(screen.queryByRole('button', { name: '基于这张图修改' })).toBeNull();
    expect(screen.getByRole('button', { name: '再生成一张' })).toBeTruthy();
  });

  it('澄清按钮：再生成一张直接调用 generateImage', () => {
    const store = fakeStore([turn({
      answer: '你想接下来做什么？',
      modelLabel: '图片助手',
      actions: [
        { kind: 'regenerate_image', jobId: 'job_1', prompt: '一只猫坐在窗台上' },
        { kind: 'edit_image', jobId: 'job_1', assetId: 'asset_1', prompt: '一只猫坐在窗台上' },
        { kind: 'continue_text' },
      ],
    })]);
    render(<ChatPanel store={store} />);
    fireEvent.click(screen.getByRole('button', { name: '再生成一张' }));
    expect(store.generateImage).toHaveBeenCalledWith('一只猫坐在窗台上');
  });

  it('prompt_only 降级显示可见标签', () => {
    render(<ChatPanel store={fakeStore([{ ...imageTurn(), degraded: 'prompt_only' }])} />);
    expect(screen.getByText('提示词重绘 · 非像素级编辑')).toBeTruthy();
  });
});
