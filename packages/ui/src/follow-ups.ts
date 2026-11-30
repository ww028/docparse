/**
 * 把回答末尾的「可以接着问：」备选问题从正文里拆出来。
 *
 * 后端 persona 要求模型在每次回答末尾追加一段：
 *
 *   可以接着问：
 *   1. xxx
 *   2. yyy
 *
 * 这里把这 2-4 条解析成按钮数据，正文只保留引导语之前的部分，
 * 由界面渲染成可点击的追问 chip（点击即发送）。
 *
 * 只认「可以接着问」+ 紧随其后的有序/无序列表，避免误伤正文里偶然出现的小标题。
 */

// 行首可选标题井号 + 可选加粗星号（冒号可能在 **里面或外面**）+ 中文/英文冒号
const MARKER = /^[ \t]*(?:#{1,6}[ \t]*)?\*{0,2}[ \t]*可以接着问[ \t]*[:：]?[ \t]*\*{0,2}[ \t]*$/m;
const LIST_ITEM = /^[ \t]*(?:\d+[.、)]|[-*+])[ \t]+(.+?)[ \t]*$/;

export interface FollowUps {
  /** 去掉备选问题后的正文。 */
  body: string;
  /** 备选问题（已去掉序号，最多 5 条）。 */
  items: string[];
}

export function splitFollowUps(answer: string): FollowUps {
  if (!answer) return { body: '', items: [] };
  const match = MARKER.exec(answer);
  if (!match) return { body: answer, items: [] };

  const before = answer.slice(0, match.index);
  const after = answer.slice(match.index + match[0].length);

  const items: string[] = [];
  for (const rawLine of after.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const item = LIST_ITEM.exec(rawLine);
    if (!item) break; // 列表结束（后续可能是别的段落）
    const text = item[1].replace(/[ \t]+$/, '');
    if (text) items.push(text);
    if (items.length >= 5) break;
  }

  // 没解析出列表：保持原文，别把有效内容吃掉
  if (items.length === 0) return { body: answer, items: [] };

  const body = before.replace(/[\s\u200b]*(?:-{3,}|\*{3,}|_{3,})?[\s\u200b]*$/, '').trimEnd();
  return { body, items };
}
