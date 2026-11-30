import type { TaskType } from './types.js';

/** 翻译任务词：命中即优先路由到翻译专用模型（判定顺序在信息型之前）。 */
const TRANSLATE_WORDS = /翻译|译成|译为|译一下|中译英|英译中|translate|translation/i;

/** 数学关键词（避免“多少”等口语误判）。 */
const MATH_KEYWORDS = /计算|算式|方程|等式|求导|导数|积分|微分|概率|统计|几何|三角函数|求和|平均数|百分比|公式|证明|换算|数学|汇率|利息|预算|单价|总额/;

/** 数学公式符号（不含连字符与尖括号：避免「GLM-4.7」「a<b」这类文本被误判为数学题）。 */
const MATH_SYMBOLS = /[+*/=×÷^√∑∫∞π±]/;

/**
 * 推理型任务词（一票否决「信息型」判定，即使消息很长也要走强模型）。
 * 只保留强推理词，避免误伤普通信息文本中的内容词（如“产品定位”中的“定位”）。
 */
const REASONING_WORDS = /为什么|怎么|如何|分析|解释|原因|对比|优劣|评估|优化|修复|解决|推导|证明|设计|规划|建议|推荐|预测|判断|推理|差异|计算|算式|方程|积分|求导|检查|审查|排查|找出|哪里/;

/** 理解型任务动词（强「信息型」信号：这类任务只需正确理解内容）。 */
const UNDERSTAND_WORDS = /总结|概括|记住|记录|翻译|整理|提取|转述|保存|备注|理解|解读|告知|列出|抄录|背诵/;

/**
 * 按问题文本推断任务类型（轻量启发式，用于专项路由、限流时选择备用模型与信息型消息主动降级）：
 * - translate：命中翻译任务词，路由到翻译专用模型；
 * - inform：信息转储/理解型——无推理意图且（长文本 ≥200 字符 或 含理解型任务动词），不以问号结尾；
 * - math：含数学关键词/公式符号，或出现 ≥2 组独立数字（数字密集），路由到数学/逻辑专用模型；
 * - multilingual：中文字符占比低于 35% 且非中文内容足够长（英文/日文等）；
 * - general：其他。
 */
export function detectTaskType(question: string): TaskType {
  const text = question.trim();
  if (!text) return 'general';
  if (TRANSLATE_WORDS.test(text)) return 'translate';
  const endsWithQuestion = /[?？]\s*$/.test(text);
  const reasoning = REASONING_WORDS.test(text);
  const longText = text.length >= 200;
  const understand = UNDERSTAND_WORDS.test(text);
  // 信息型判定优先：无推理意图，且（长文本或理解型动词），不以问号结尾。
  if (!reasoning && !endsWithQuestion && (longText || understand)) return 'inform';
  const digits = text.match(/\d+(?:\.\d+)?/g) || [];
  if (MATH_KEYWORDS.test(text) || MATH_SYMBOLS.test(text) || digits.length >= 2) return 'math';
  let cjk = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code >= 0x4e00 && code <= 0x9fff) cjk++;
  }
  const cjkRatio = cjk / Math.max(1, text.length);
  if (cjkRatio < 0.35 && text.length - cjk >= 6) return 'multilingual';
  return 'general';
}
