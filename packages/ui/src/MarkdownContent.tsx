import { Children, isValidElement, memo, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { t } from '@allen-wei/model-hub-core';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import type { TokenStream } from 'prismjs';
import Prism from './prism-languages';
import { useCopy } from './use-copy';
import styles from './styles/markdown.module.css';
import 'katex/dist/katex.min.css';

/** Prism token 类型 → 样式类；未覆盖的类型按普通文本渲染。 */
const TOKEN_CLASSES: Record<string, string> = {
  comment: styles.tokenComment,
  prolog: styles.tokenComment,
  doctype: styles.tokenComment,
  cdata: styles.tokenComment,
  punctuation: styles.tokenPunctuation,
  operator: styles.tokenOperator,
  keyword: styles.tokenKeyword,
  'class-name': styles.tokenKeyword,
  string: styles.tokenString,
  char: styles.tokenString,
  regex: styles.tokenString,
  'attr-value': styles.tokenString,
  number: styles.tokenNumber,
  boolean: styles.tokenNumber,
  function: styles.tokenFunction,
  variable: styles.tokenVariable,
  property: styles.tokenProperty,
  tag: styles.tokenProperty,
  constant: styles.tokenProperty,
  symbol: styles.tokenProperty,
  selector: styles.tokenProperty,
  'attr-name': styles.tokenProperty,
  builtin: styles.tokenProperty,
};

function renderToken(token: TokenStream, key: number): ReactNode {
  if (typeof token === 'string') return token;
  if (Array.isArray(token)) return token.map((child, index) => renderToken(child, index));
  return <span key={key} className={TOKEN_CLASSES[token.type]}>{renderToken(token.content, 0)}</span>;
}

const LANGUAGE_ALIASES: Record<string, string> = {
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  yml: 'yaml',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  md: 'markdown',
  'c++': 'cpp',
  cxx: 'cpp',
  dockerfile: 'docker',
};

/** Prism 未注册的语言统一按纯文本渲染，避免运行时告警或空白。 */
function resolveLanguage(language?: string): string {
  if (!language) return 'plain';
  const normalized = LANGUAGE_ALIASES[language.toLowerCase()] ?? language.toLowerCase();
  // 只认 Prism 自身注册的语言，避免 constructor / __proto__ 等原型键被当成语法。
  return Object.prototype.hasOwnProperty.call(Prism.languages, normalized) ? normalized : 'plain';
}

/** 取出 React 子节点中的纯文本（代码块内容可能是数组或嵌套节点）。 */
function toText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(toText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return toText(node.props.children);
  return '';
}

function CodeBlock({ code, language }: { code: string; language?: string }) {
  const { copied, copy } = useCopy();
  const label = language?.toLowerCase() || 'text';
  const grammar = Prism.languages[resolveLanguage(language)];
  const tokens = grammar ? Prism.tokenize(code, grammar) : [code];

  return (
    <div className={styles.block}>
      <div className={styles.toolbar}>
        <span className={styles.language}>{label}</span>
        <button
          type="button"
          className={styles.copy}
          aria-label={copied ? t('已复制代码') : t('复制代码')}
          onClick={() => void copy(code)}
        >
          {copied ? t('已复制') : t('复制')}
        </button>
      </div>
      <pre className={styles.pre}>
        <code className={styles.code}>{tokens.map((token, index) => renderToken(token, index))}</code>
      </pre>
    </div>
  );
}

/** 围栏代码块交给 CodeBlock；行内 code 保持 ReactMarkdown 默认渲染。 */
const renderPre: NonNullable<Components['pre']> = ({ children }) => {
  const child = Children.toArray(children).find(isValidElement);
  if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
    const match = /language-([\w+#.-]+)/.exec(child.props.className ?? '');
    return <CodeBlock code={toText(child.props.children).replace(/\n$/, '')} language={match?.[1]} />;
  }
  return <pre>{children}</pre>;
};

const components: Components = {
  pre: renderPre,
  // 原始 HTML 被 skipHtml 禁用；外链统一新窗口打开。
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
  // 外链图片会泄露 referer，且当前没有图片展示能力：降级为文字占位。
  img: ({ alt }) => <span>{t('[图片：{name}]', { name: alt || t('未加载') })}</span>,
};

/**
 * 回答正文的 Markdown 渲染：
 * - GFM（表格 / 删除线 / 任务列表）+ KaTeX 公式；
 * - 围栏代码块带语法高亮、语言标签与一键复制；
 * - `skipHtml` 不渲染原始 HTML，避免模型输出注入；
 * - memo：流式期间只有正在生成的那一轮内容变化，历史轮次不重复解析。
 */
export const MarkdownContent = memo(function MarkdownContent({ content }: { content: string }) {
  return (
    <div className={styles.markdown}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
        skipHtml
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
