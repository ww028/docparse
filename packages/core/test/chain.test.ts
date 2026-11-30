import { describe, expect, it } from 'vitest';
import {
  buildChain,
  canUseModel,
  getHistoryMessages,
  imageHistorySummary,
  isBareContinuation,
  main_failover_chain,
  specialty_route_for,
  titleFor,
  SYSTEM_MESSAGE,
} from '../src/chain';
import { ASSUMED_AVAILABLE, DEFAULT_MODEL_OPTIONS } from '../src/models';
import type { ChatTurn, ImageTurn, ModelKey } from '../src/types';

/** 全部可用的可用性表。 */
const allAvailable = (): Record<ModelKey, boolean> =>
  Object.fromEntries(DEFAULT_MODEL_OPTIONS.map(m => [m.key, true])) as Record<ModelKey, boolean>;

describe('主链与专项路由（main_failover_chain / specialty_routes）', () => {
  it('主链排序：zhipu → glm_z1_9b → qwen → xing（推理模型排最后）', () => {
    expect([...main_failover_chain]).toEqual(['zhipu', 'glm_z1_9b', 'qwen', 'xing']);
  });

  it('专项路由：数学 → DeepSeek-R1-8B，翻译 → Hunyuan-MT，其余无路由', () => {
    expect(specialty_route_for('math')).toBe('deepseek_r1_8b');
    expect(specialty_route_for('translate')).toBe('hunyuan_mt');
    expect(specialty_route_for('general')).toBeNull();
    expect(specialty_route_for('inform')).toBeNull();
    expect(specialty_route_for('multilingual')).toBeNull();
  });
});

describe('尝试链构建（buildChain）', () => {
  it('autoFallback=false：只保留当前所选模型，不做任何切换', () => {
    expect(buildChain('zhipu', '3x+5=14，求 x', allAvailable(), false)).toEqual(['zhipu']);
  });

  it('全可用 + 无专项：当前模型优先，其余按主链顺序去重', () => {
    expect(buildChain('zhipu', '讲个笑话', allAvailable(), true)).toEqual([
      'zhipu', 'glm_z1_9b', 'qwen', 'xing',
    ]);
    // 所选模型不在链首时：先所选，再从主链按序补齐（跳过已含的自身）
    expect(buildChain('xing', '讲个笑话', allAvailable(), true)).toEqual([
      'xing', 'zhipu', 'glm_z1_9b', 'qwen',
    ]);
  });

  it('数学问题：专项模型 DeepSeek-R1-8B 排在所选模型之前', () => {
    expect(buildChain('zhipu', '3x+5=14，求 x', allAvailable(), true)).toEqual([
      'deepseek_r1_8b', 'zhipu', 'glm_z1_9b', 'qwen', 'xing',
    ]);
  });

  it('翻译问题：专项模型 Hunyuan-MT 排在所选模型之前', () => {
    expect(buildChain('zhipu', '请把下面这段翻译成英文：今天天气很好。', allAvailable(), true)).toEqual([
      'hunyuan_mt', 'zhipu', 'glm_z1_9b', 'qwen', 'xing',
    ]);
  });

  it('未配置 key 的模型不进链（所选模型除外——不越过用户选择）', () => {
    const availability = { ...allAvailable(), qwen: false, glm_z1_9b: false };
    expect(buildChain('zhipu', '讲个笑话', availability, true)).toEqual(['zhipu', 'xing']);
  });

  it('专项模型不可用时直接跳过，回退到所选模型 + 主链', () => {
    const availability = { ...allAvailable(), deepseek_r1_8b: false };
    expect(buildChain('zhipu', '3x+5=14，求 x', availability, true)).toEqual([
      'zhipu', 'glm_z1_9b', 'qwen', 'xing',
    ]);
  });

  it('chat_enabled=false 的模型（视觉/OCR）不进链', () => {
    // qwen3_5_4b 在白名单里但禁用对话，即便 availability 标 true 也不可用
    expect(canUseModel('qwen3_5_4b', allAvailable())).toBe(false);
    expect(canUseModel('paddle_ocr_vl', allAvailable())).toBe(false);
    expect(canUseModel('zhipu', ASSUMED_AVAILABLE)).toBe(true);
  });
});

describe('多轮历史（getHistoryMessages）', () => {
  const mk = (id: string, status: 'complete' | 'streaming' | 'stopped' | 'error', answer = `答${id}`, question = `问${id}`): ChatTurn => ({
    kind: 'text', id, question, answer, status, questionAt: 0,
  });

  it('完成轮按 user/assistant 展开，跳过流式轮与重试轮；作废的空正文提问不累积', () => {
    const turns = [mk('1', 'complete'), mk('2', 'streaming'), mk('3', 'complete'), mk('4', 'error', '')];
    expect(getHistoryMessages(turns, { retryId: '3', currentQuestion: '科比是谁？' })).toEqual([
      { role: 'user', content: '问1' },
      { role: 'assistant', content: '答1' },
    ]);
  });

  it('停止轮有半截正文时保留，供下一轮续写', () => {
    expect(getHistoryMessages([mk('1', 'stopped', '半截回答')], { currentQuestion: '科比是谁？' })).toEqual([
      { role: 'user', content: '问1' },
      { role: 'assistant', content: '半截回答' },
    ]);
  });

  it('停止后输入「继续」：待回答提问进入历史', () => {
    expect(getHistoryMessages([mk('1', 'stopped', '')], { currentQuestion: '继续' })).toEqual([
      { role: 'user', content: '问1' },
    ]);
  });

  it('中断后直接问新问题：旧提问视为作废，不进入历史', () => {
    expect(getHistoryMessages([mk('1', 'stopped', '')], { currentQuestion: '科比是谁？' })).toEqual([]);
  });

  it('多个独立中断提问：继续只带最新一组，旧组作废', () => {
    const turns = [mk('1', 'stopped', ''), mk('2', 'stopped', '')];
    expect(getHistoryMessages(turns, { currentQuestion: '继续' })).toEqual([
      { role: 'user', content: '问2' },
    ]);
  });

  it('中断后连续「继续」：同一待回答线程整体保留并合并', () => {
    const turns = [mk('1', 'stopped', ''), mk('2', 'stopped', '', '继续')];
    expect(getHistoryMessages(turns, { currentQuestion: '继续' })).toEqual([
      { role: 'user', content: '问1\n\n继续' },
    ]);
  });

  it('停止后继续得到回答：下一轮历史仍保留原提问', () => {
    const turns = [
      mk('1', 'complete'),
      mk('2', 'stopped', ''),
      mk('3', 'complete', '这是回答', '继续'),
    ];
    expect(getHistoryMessages(turns, { currentQuestion: '新问题' })).toEqual([
      { role: 'user', content: '问1' },
      { role: 'assistant', content: '答1' },
      { role: 'user', content: '问2\n\n继续' },
      { role: 'assistant', content: '这是回答' },
    ]);
  });

  it('中断后编辑成新问题：旧提问与历史「继续」都不进入上下文', () => {
    const turns = [mk('1', 'stopped', '', '詹姆斯是谁？'), mk('2', 'stopped', '', '继续')];
    expect(getHistoryMessages(turns, { currentQuestion: '科比是谁？' })).toEqual([]);
  });

  it('已完成轮始终保留，其后的中断提问按新问题作废', () => {
    const turns = [mk('1', 'complete'), mk('2', 'stopped', ''), mk('3', 'stopped', '', '继续')];
    expect(getHistoryMessages(turns, { currentQuestion: '科比是谁？' })).toEqual([
      { role: 'user', content: '问1' },
      { role: 'assistant', content: '答1' },
    ]);
  });

  it('图片轮不进入 user/assistant 占位，摘要单独提供', () => {
    const imageTurn: ImageTurn = {
      kind: 'image',
      id: '2',
      question: '画一只梅花鹿在大雪天在梅花丛中的图片',
      jobId: 'job_1',
      operation: 'generate',
      status: 'succeeded',
      assets: [{ id: 'asset_1', url: '/api/images/a/b?token=x', name: '生成图 梅花鹿 1', createdAt: 1 }],
      resolvedPrompt: '一只梅花鹿站在大雪覆盖的梅花丛中',
      questionAt: 0,
      createdAt: 0,
    };
    const turns = [mk('1', 'complete'), imageTurn];
    // 文本历史只保留 Text Turn；图片轮不产生「（图片已生成）」占位。
    expect(getHistoryMessages(turns, { currentQuestion: '画一个远景版本的' })).toEqual([
      { role: 'user', content: '问1' },
      { role: 'assistant', content: '答1' },
    ]);
    // 摘要由调用方并入首条 system，避免上游出现第二条 system。
    expect(imageHistorySummary(turns)).toBe('一只梅花鹿站在大雪覆盖的梅花丛中');
  });

  it('失败或进行中的图片轮不写摘要，也不阻断文本历史', () => {
    const failed: ImageTurn = {
      kind: 'image',
      id: '2',
      question: '画一只猫',
      jobId: 'job_2',
      operation: 'generate',
      status: 'failed',
      assets: [],
      error: { message: '限流' },
      questionAt: 0,
      createdAt: 0,
    };
    const running: ImageTurn = {
      ...failed,
      id: '3',
      jobId: 'job_3',
      status: 'running',
    };
    expect(getHistoryMessages([mk('1', 'complete'), failed], { currentQuestion: '继续聊' })).toEqual([
      { role: 'user', content: '问1' },
      { role: 'assistant', content: '答1' },
    ]);
    expect(getHistoryMessages([mk('1', 'complete'), running], { currentQuestion: '继续聊' })).toEqual([
      { role: 'user', content: '问1' },
      { role: 'assistant', content: '答1' },
    ]);
    expect(imageHistorySummary([mk('1', 'complete'), failed, running])).toBe('');
  });
});

describe('裸继续指令（isBareContinuation）', () => {
  it('只认整句继续，不把带内容的问题误判', () => {
    expect(isBareContinuation('继续')).toBe(true);
    expect(isBareContinuation(' 继续！')).toBe(true);
    expect(isBareContinuation('go on')).toBe(true);
    expect(isBareContinuation('继续讲讲科比')).toBe(false);
    expect(isBareContinuation('科比是谁？')).toBe(false);
  });
});

describe('会话标题（titleFor）', () => {
  it('首条消息前 30 字，超出加省略号', () => {
    expect(titleFor('你好')).toBe('你好');
    expect(titleFor('   ')).toBe('新对话');
    expect(titleFor('')).toBe('新对话');
    expect(titleFor('字'.repeat(35))).toBe('字'.repeat(30) + '…');
  });
});

describe('系统提示', () => {
  it('SYSTEM_MESSAGE 固定为中文严谨助手', () => {
    expect(SYSTEM_MESSAGE).toEqual({ role: 'system', content: '你是一个严谨的助手，用中文回答。' });
  });
});
