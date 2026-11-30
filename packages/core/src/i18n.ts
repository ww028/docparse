/**
 * 轻量 i18n 运行时（框架无关）。
 *
 * 设计取舍：
 * - 以「中文原文」作为 key：存量文案无需先改写成抽象 key，未翻译的条目自动回退中文；
 * - 词表按包拆分（core / ui / client 各自注册），避免一个巨型词表跨层耦合；
 * - 默认 zh-CN，切换语言只影响之后渲染的文案，不改变已生成的会话内容。
 */

export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const;
export type Locale = typeof SUPPORTED_LOCALES[number];
export type MessageParams = Record<string, string | number>;
export type MessageCatalog = Record<string, string>;

const catalogs: Record<Locale, MessageCatalog> = {
  'zh-CN': {},
  'en-US': {},
};

let currentLocale: Locale = 'zh-CN';
const listeners = new Set<(locale: Locale) => void>();

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function getLocale(): Locale {
  return currentLocale;
}

/** 切换全局语言；非法值忽略。 */
export function setLocale(locale: Locale): void {
  if (!isLocale(locale) || locale === currentLocale) return;
  currentLocale = locale;
  for (const listener of listeners) listener(locale);
}

/** 订阅语言变化（React 之外的宿主可用于强制刷新）。 */
export function subscribeLocale(listener: (locale: Locale) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 注册/覆盖某个语言的词表；同一 key 后注册的优先。 */
export function registerTranslations(locale: Locale, messages: MessageCatalog): void {
  if (!isLocale(locale)) return;
  Object.assign(catalogs[locale], messages);
}

function interpolate(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key];
    return value === undefined ? match : String(value);
  });
}

/** 按指定语言翻译（只读，不受全局当前语言影响）。 */
export function translateFor(locale: Locale, source: string, params?: MessageParams): string {
  const template = catalogs[locale]?.[source] ?? source;
  return interpolate(template, params);
}

/** 按当前语言翻译；找不到词条时回退中文原文。 */
export function t(source: string, params?: MessageParams): string {
  return translateFor(currentLocale, source, params);
}
