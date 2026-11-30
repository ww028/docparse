import { getModel, type ModelOptions } from './models.js';
import { t } from './i18n.js';
import type { ChatTurn, ImageJobStatus, ImageTurn, ModelKey, PersistedTurn, StoredSession } from './types.js';

/** 导出所需的最小会话结构：SessionState 与 StoredSession 都能直接传入。 */
export interface ExportableSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  selectedModel: ModelKey;
  pinned?: boolean;
  turns: ChatTurn[];
}

/** 轮次转持久化结构：流式中途导出时按已停止/已取消处理，避免出现无法恢复的状态。 */
export function serializeTurn(turn: ChatTurn): PersistedTurn {
  if (turn.kind === 'image') {
    return {
      kind: 'image',
      id: turn.id,
      question: turn.question,
      // 任务在服务端后台执行：保留 queued/running，刷新后由状态查询恢复，不误标为取消。
      status: turn.status,
      modelLabel: turn.modelLabel,
      jobId: turn.jobId,
      operation: turn.operation,
      referenceAssetId: turn.referenceAssetId,
      referenceTurnId: turn.referenceTurnId,
      resolvedPrompt: turn.resolvedPrompt,
      degraded: turn.degraded,
      assets: turn.assets,
      retryOf: turn.retryOf,
      error: turn.error,
      questionAt: turn.questionAt,
      answerAt: turn.answerAt,
      createdAt: turn.createdAt,
      completedAt: turn.completedAt,
    };
  }
  return {
    kind: 'text',
    id: turn.id,
    question: turn.question,
    content: turn.content,
    answer: turn.answer,
    status: turn.status === 'streaming' ? 'stopped' : turn.status,
    error: turn.error,
    modelKey: turn.modelKey,
    modelLabel: turn.modelLabel,
    actions: turn.actions,
    autoSwitched: turn.autoSwitched,
    switchedFrom: turn.switchedFrom,
    reasoning: turn.reasoning,
    retrieval: turn.retrieval,
    faithfulness: turn.faithfulness,
    questionAt: turn.questionAt,
    answerAt: turn.answerAt,
  };
}

/** 转成持久化/导出的会话结构。 */
export function sessionToStored(session: ExportableSession): StoredSession {
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    selectedModel: session.selectedModel,
    pinned: Boolean(session.pinned),
    schemaVersion: 2,
    turns: session.turns.map(serializeTurn),
  };
}

function formatTime(timestamp: number): string {
  if (!timestamp) return '-';
  return new Date(timestamp).toLocaleString();
}

function modelLabel(key: ModelKey, options?: ModelOptions): string {
  try {
    return getModel(key, options).label;
  } catch {
    return key;
  }
}

const IMAGE_STATUS_LABELS: Record<ImageJobStatus, string> = {
  queued: '排队中',
  running: '生成图片中',
  succeeded: '已完成',
  failed: '请求失败',
  canceled: '已取消',
  interrupted: '已中断',
};

function statusLabel(turn: ChatTurn): string {
  if (turn.kind === 'image') return t(IMAGE_STATUS_LABELS[turn.status]);
  const labels: Record<Extract<ChatTurn, { kind: 'text' }>['status'], string> = {
    streaming: '生成中',
    complete: '已完成',
    stopped: '已停止',
    error: '请求失败',
  };
  // 流式中途导出按已停止处理，避免文件里出现无法恢复的“生成中”。
  return t(labels[turn.status === 'streaming' ? 'stopped' : turn.status]);
}

function attachmentCount(turn: ChatTurn): number {
  return turn.kind === 'text'
    ? turn.content?.filter(part => part.type === 'image_url' || part.type === 'document').length ?? 0
    : 0;
}

function imageTurnPrompt(turn: ImageTurn): string {
  return turn.resolvedPrompt || turn.question;
}

/** 导出为 Markdown：标题、元信息、每轮问题与回答；不包含附件签名 URL。 */
export function sessionToMarkdown(session: ExportableSession, options?: { modelOptions?: ModelOptions }): string {
  const lines: string[] = [
    `# ${session.title || session.id}`,
    '',
    `- ${t('会话 ID')}: ${session.id}`,
    `- ${t('创建时间')}: ${formatTime(session.createdAt)}`,
    `- ${t('更新时间')}: ${formatTime(session.updatedAt)}`,
    `- ${t('默认模型')}: ${modelLabel(session.selectedModel, options?.modelOptions)}`,
  ];

  for (const turn of session.turns) {
    lines.push('', '---', '', `## ${t('用户')}`, '', turn.question || '-');
    const attachments = attachmentCount(turn);
    if (attachments > 0) lines.push('', `> ${t('附件：{count} 个', { count: attachments })}`);
    if (turn.kind === 'image') {
      if (turn.assets.length > 0) {
        lines.push('', `> ${t('生成图片：{count} 张（见文件管理）', { count: turn.assets.length })}`);
        lines.push('', `> ${t('画面描述')}: ${imageTurnPrompt(turn)}`);
      }
      lines.push(
        '',
        `## ${t('助手')} · ${turn.modelLabel ?? t('生图模型')} · ${statusLabel(turn)}`,
        '',
        turn.assets.length > 0 ? t('（图片已生成）') : t('（暂无正文）'),
      );
      if (turn.error?.message) lines.push('', `> ${t('错误')}: ${turn.error.message}`);
      continue;
    }
    const label = turn.modelLabel ?? modelLabel(turn.modelKey ?? session.selectedModel, options?.modelOptions);
    lines.push(
      '',
      `## ${t('助手')} · ${label} · ${statusLabel(turn)}`,
      '',
      turn.answer || t('（暂无正文）'),
    );
    if (turn.error) lines.push('', `> ${t('错误')}: ${turn.error}`);
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

/** 导出为 JSON：结构与服务端持久化一致，便于备份与再导入。 */
export function sessionToJSON(session: ExportableSession): string {
  return `${JSON.stringify(sessionToStored(session), null, 2)}\n`;
}
