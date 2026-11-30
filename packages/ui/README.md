# @allen-wei/model-hub-ui

开箱即用的 AI 对话组件，支持三种布局模式，样式隔离，零 UI 框架依赖。

## 安装

```bash
npm install @allen-wei/model-hub-ui
```

依赖：React >= 18

## 快速开始

### 服务端代理模式（推荐）

key 完全由服务端持有，浏览器不暴露：

```tsx
import { ChatWidget } from '@allen-wei/model-hub-ui';

// 弹窗模式
<ChatWidget
  mode="modal"
  chatEndpoint="https://your-server.com/api/chat"
  trigger={<button>AI 助手</button>}
/>
```

### 直连模式（仅本机开发）

key 通过 `getEnv` 注入，仅限本地调试使用，生产环境请改用 `chatEndpoint`：

```tsx
<ChatWidget
  mode="fullscreen"
  getEnv={(key) => import.meta.env[key]}
/>
```

## 深色主题

`ChatWidget` 会自动加载主题样式。组件颜色全部走 `tokens.css` 的 CSS 变量。设置根节点属性即可启用内置深色主题：

```ts
document.documentElement.dataset.theme = 'dark'; // 或 'light'
```

也可以在 `:root` 覆盖 `--mh-color-*` 变量做品牌定制。消费端可自行记录「浅色 / 深色 / 跟随系统」偏好，
跟随系统时用 `matchMedia('(prefers-color-scheme: dark)')` 切换属性。

## 按需加载与 MarkdownContent

`react-markdown`、KaTeX 与 Prism 体积较大，`MarkdownContent` 会在内部动态加载渲染链：
空态不下载，首次出现历史消息或流式正文时才加载，之后复用同一分包。

根入口的 `MarkdownContent` 仍是普通组件，调用方无需自己包 `Suspense`；
`ChatPanel` 会传入一行骨架作为加载占位。需要单独使用时可从根入口或子路径导入：

```tsx
import { MarkdownContent } from '@allen-wei/model-hub-ui';
// 或
import { MarkdownContent } from '@allen-wei/model-hub-ui/MarkdownContent';
```

## 国际化

组件文案跟随 `@allen-wei/model-hub-core` 的全局语言：

```ts
import { setLocale } from '@allen-wei/model-hub-core';

setLocale('en-US'); // 默认 zh-CN
```

包内已注册 UI 英文词表；未翻译条目回退中文。切换语言后若组件未重新渲染，
由宿主按语言重新挂载对话区域即可（client 的实现是 `<Routes key={locale}>`）。

## 三种布局模式

### 1. 全屏模式（page）

占满容器，适合独立页面：

```tsx
<div style={{ height: '100vh' }}>
  <ChatWidget mode="fullscreen" chatEndpoint="/api/chat" />
</div>
```

### 2. 弹窗模式（modal）

点击触发器弹出居中对话框，支持受控 + 非受控：

```tsx
// 非受控
<ChatWidget
  mode="modal"
  chatEndpoint="/api/chat"
  trigger={<button>打开 AI</button>}
/>

// 受控
const [open, setOpen] = useState(false);
<button onClick={() => setOpen(true)}>打开</button>
<ChatWidget
  mode="modal"
  open={open}
  onOpenChange={setOpen}
  chatEndpoint="/api/chat"
/>
```

### 3. 侧边栏模式（sidebar）

从右侧滑入的抽屉式对话：

```tsx
<ChatWidget
  mode="sidebar"
  chatEndpoint="/api/chat"
  trigger={<button>AI 助手</button>}
/>
```

## 主要 Props

| 属性 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `mode` | `'fullscreen' \| 'modal' \| 'sidebar'` | 必填 | 布局模式 |
| `chatEndpoint` | `string` | - | 服务端对话接口地址（推荐） |
| `apiKey` | `(key: ModelKey) => string` | - | 直连模式注入 key |
| `getEnv` | `(name: string) => string` | - | 从环境变量读取 key |
| `open` | `boolean` | - | 受控开合 |
| `defaultOpen` | `boolean` | `false` | 非受控初始状态 |
| `onOpenChange` | `(open: boolean) => void` | - | 开合回调 |
| `trigger` | `ReactNode` | - | 触发器（modal/sidebar 模式） |
| `store` | `ChatStore` | - | 共享 store，多实例会话同步 |
| `brand` | `{ name?: string; logo?: string }` | - | 自定义品牌名和 logo |
| `sidebarFooter` | `ReactNode` | - | 会话列表底部区域（账号入口等），桌面侧边栏与窄屏抽屉共用 |
| `suggestions` | `string[]` | - | 空状态预设问题 |
| `defaultModel` | `ModelKey` | `'zhipu'` | 默认选中模型 |
| `composerContent` | `ReactNode` | - | 文字输入框上方的调用方内容 |
| `composerActions` | `ReactNode` | - | 输入区左侧的调用方动作入口 |
| `composerMessageContent` | `ImageMessage['content']` | - | 待发送 text/image_url/document 的前端上下文估算（不含 PDF 全文；文字输入自动加入） |
| `hideKeyboardHint` | `boolean` | `false` | 隐藏快捷键提示 |
| `sendDisabled` | `boolean` | `false` | 调用方准备内容期间禁用发送 |
| `onSend` | `(text, modelKey?) => Promise<boolean>` | - | 委托调用方发送，返回 false 保留文字草稿，返回 true 后清空本次发送内容 |
| `onPasteFiles` | `(files: File[]) => void` | - | 输入框粘贴图片/文件时透传 File；不传则保留默认文本粘贴 |
| `dropActive` | `boolean` | `false` | 拖拽文件悬停时撑高输入框作为投放区，并把占位文案换成「将文件拖放到此处」 |
| `renderUserContent` | `(turn: IChatTurn) => ReactNode` | - | 用户问题上方的调用方内容渲染 |

这些扩展同时适用于 `ChatPanel` 和 `ChatWidget` 的三种布局。文件获取、预览、删除与任务路由
由调用方处理，公共 UI 不附带上传业务；未传扩展时保持原有文本界面。

client 首页用这些入口实现图片与 PDF 附件：`composerActions` 放置上传菜单，
`onPasteFiles` 把输入框内粘贴的图片/文件接入同一上传流程，
`composerContent` 展示缩略图/文件名与解析状态，`sendDisabled` 在上传或解析期间禁用发送，
`onSend` 调用 `store.send(text, modelKey, { content })`，`renderUserContent` 读取
`turn.content` 展示已发送图片和 PDF 链接。公共组件不内置 `/api/images`、
`/api/documents` 请求、数量/大小限制或 PDF OCR；它们属于消费端业务。

## 样式定制

所有配色通过 CSS 变量覆盖：

```css
:root {
  --mh-color-primary: #2563eb;
  --mh-color-bg: #ffffff;
  --mh-radius: 12px;
}
```

## 相关包

- `@allen-wei/model-hub-core` — 框架无关对话逻辑
- `@allen-wei/model-hub-react` — React hooks 绑定

## License

[MIT](LICENSE)
