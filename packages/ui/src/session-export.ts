import {
  sessionToJSON,
  sessionToMarkdown,
  type ExportableSession,
  type ModelOptions,
} from '@allen-wei/model-hub-core';

export type SessionExportFormat = 'markdown' | 'json';

function safeFileName(session: ExportableSession): string {
  const base = (session.title || `session-${session.id.slice(0, 8)}`)
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return base || `session-${session.id.slice(0, 8)}`;
}

/** 生成并触发下载；返回实际文件名。 */
export function exportSessionFile(
  session: ExportableSession,
  format: SessionExportFormat,
  modelOptions?: ModelOptions,
): string {
  const content = format === 'json'
    ? sessionToJSON(session)
    : sessionToMarkdown(session, { modelOptions });
  const filename = `${safeFileName(session)}.${format === 'json' ? 'json' : 'md'}`;
  const blob = new Blob([content], {
    type: format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // 部分浏览器在 click 返回后仍需短暂保留 URL，延迟回收。
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
