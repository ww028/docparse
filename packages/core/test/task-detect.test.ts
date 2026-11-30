import { describe, expect, it } from 'vitest';
import { detectTaskType } from '../src/task-detect';

const LONG_TEXT = '这里是提供给你的背景资料。'.repeat(30); // 约 300 字符

describe('问题类型检测（task-detect.ts）', () => {
  it('数学：方程、公式符号、数字密集', () => {
    expect(detectTaskType('3x+5=14，求 x')).toBe('math');
    expect(detectTaskType('帮我计算一下 17 乘以 23')).toBe('math');
    expect(detectTaskType('积分 ∫x²dx 怎么算')).toBe('math');
    expect(detectTaskType('美元兑人民币汇率 1 美元 = 7.2 元，100 美元是多少')).toBe('math');
    expect(detectTaskType('今天气温 28 度，明天预计 31 度，升温多少')).toBe('math');
  });

  it('多语言：英文为主', () => {
    expect(detectTaskType('Explain quantum computing in simple terms')).toBe('multilingual');
    expect(detectTaskType('Write a haiku about the sea.')).toBe('multilingual');
  });

  it('通用：日常中文提问', () => {
    expect(detectTaskType('讲一个有趣的笑话')).toBe('general');
    expect(detectTaskType('介绍一下杭州有哪些值得去的地方')).toBe('general');
  });

  it('翻译：显式翻译意图优先于长度/理解型动词判定', () => {
    expect(detectTaskType(`请把下面这段翻译成英文：${LONG_TEXT}`)).toBe('translate');
    expect(detectTaskType('帮我翻译成中文：The quick brown fox jumps over the lazy dog.')).toBe('translate');
    expect(detectTaskType('把这句话翻译成日语')).toBe('translate');
  });

  it('信息型：长文本或理解型动词，且无推理意图', () => {
    expect(detectTaskType(`帮我总结一下这份材料：${LONG_TEXT}`)).toBe('inform');
    expect(detectTaskType(`请记住以下内容，稍后我会问你：${LONG_TEXT}`)).toBe('inform');
    expect(detectTaskType('帮我总结一下这篇文章的主旨')).toBe('inform');
    // 信息文本里的内容词（如“产品定位”）不触发推理否决
    expect(detectTaskType('以下是我提供的背景资料，请先记住：这是一段包含产品定位、目标用户和使用场景的说明，以及一些基本的业务规则和注意事项。'.repeat(3))).toBe('inform');
  });

  it('信息型否决：含推理意图即使很长也不降级', () => {
    expect(detectTaskType(`这段代码为什么 OOM，帮我分析一下：${LONG_TEXT}`)).toBe('general');
    expect(detectTaskType(`以下是需求文档：${LONG_TEXT}，有哪些需要注意的点？`)).toBe('general');
    expect(detectTaskType(`${LONG_TEXT}，请帮我优化这段文案。`)).toBe('general');
    // 问号结尾的长文本视为提问
    expect(detectTaskType(`${LONG_TEXT}，你记住了吗？`)).toBe('general');
  });

  it('边界：空串与混合', () => {
    expect(detectTaskType('')).toBe('general');
    expect(detectTaskType('   ')).toBe('general');
    expect(detectTaskType('Explain calculus in English')).toBe('multilingual');
    expect(detectTaskType('用英文解释一下微积分')).toBe('math');
  });

  it('连字符与尖括号不再当作数学符号：型号/版本、比较符不误判', () => {
    expect(detectTaskType('GLM-4.7 和别的模型比哪个好')).toBe('general');
    expect(detectTaskType('写 a<b 时浏览器怎么解析')).toBe('general');
  });
});
