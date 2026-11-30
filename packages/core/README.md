# @allen-wei/model-hub-core

框架无关的 AI 对话核心逻辑：多模型流式调用、限流自动切换、上下文管理、任务检测、会话状态机。不含 UI，key 由调用方注入。

文档问答扩展：`ChatSendOptions.content` 支持 `{type: 'document', document: {url, name}}`。引用由配置的服务端 `chatEndpoint` 校验并解析；core 不上传、读取或解析文件。文档类型不直接发送给模型平台。上传接口、解析状态和预览由消费端实现。

## 安装

```bash
npm install @allen-wei/model-hub-core
```

零框架依赖，可在浏览器、Node.js、Worker 等环境运行。

## 核心 API

### createChatStore

```ts
import { createChatStore } from '@allen-wei/model-hub-core';

const store = createChatStore({
  chatEndpoint: '/api/chat',  // 服务端代理（推荐）
  // 或直连模式：
  // getEnv: (name) => process.env[name],
});

store.send('你好');
```

`chatEndpoint` 由调用方提供。客户端向它发送 `POST` JSON `{ messages, modelKey }`，
后端用 `text/event-stream` 逐段返回 `data: {"text":"片段"}\n\n`，最后发送
`data: {"done":true}\n\n`。后端负责鉴权、模型密钥以及附件的访问校验。
若不需要代理，可以用下方 `chat` 示例在服务端直连兼容 OpenAI API 的模型。

### 个性化选项

```ts
const store = createChatStore({
  chatEndpoint: '/api/chat',
  // 每次请求读取，返回空则使用内置默认提示词
  getSystemPrompt: () => localStorage.getItem('my-system-prompt') ?? undefined,
  // 显式传入时，它也作为「新对话」的默认模型；不传则沿用当前会话选择
  defaultModel: 'qwen',
});
```

### chat（低层调用）

```ts
import { chat } from '@allen-wei/model-hub-core';

await chat(
  [{ role: 'user', content: '你好' }],
  (text) => process.stdout.write(text),
  {
    modelKey: 'zhipu',
    getEnv: (name) => process.env[name],
  },
);
```

### 图片 / OCR 调用

包只提供模型能力：图片获取、上传、存储、预览、任务提示词和识别后的业务处理由调用方负责。
调用方通过 `getModelCapabilities(key)` 查询 `text` / `image` / `ocr` 能力，
并把 HTTP(S) URL 或完整 Base64 图片 data URL 作为 `image_url` 传入。支持同一消息包含多张图片。
`chatEndpoint` 服务端通道也接受 `/uploads/...` 这类同源相对引用，由消费方后端解析为模型可访问地址。
平台直连仍要求绝对 HTTP(S) URL 或 data URL；包不承担上传、存储和签名业务。
调用方可通过 `modelOptions` 覆盖模型配置和 `capabilities`；旧配置未声明能力时默认按文本模型处理。

```ts
import { chat, type ImageMessage } from '@allen-wei/model-hub-core';

const message: ImageMessage = {
  role: 'user',
  content: [
    { type: 'image_url', image_url: { url: imageURL } },
    { type: 'text', text: recognitionPrompt },
  ],
};
await chat([message], onChunk, {
  modelKey: 'paddle_ocr_vl',
  apiKey, // 由调用方注入；浏览器直连默认仅允许回环地址
  idleTimeoutMs: 120_000, // 按模型首段响应时间配置，默认 20 秒
});
```

当前图片模型：`paddle_ocr_vl`、`deepseek_ocr`、`qwen3_5_4b`。
提示词由调用方按模型要求提供，平台说明见
[硅基流动多模态文档](https://docs.siliconflow.cn/cn/userguide/capabilities/multimodal-vision)。
OCR 专用模型需要图片，纯文本模型拒绝图片。`chat_enabled` 继续控制文本会话 UI 和备用链，
不会因为图片能力开放而把 OCR 模型加入文本降级链。

`chat` 的输入扩展为 `ChatMessage[]`，原有 `Msg`（字符串消息）、文本 store 和 React/UI 包保持兼容。
不提供文件读取、上传、业务路由或 OCR 专属 UI。调用方后端必须支持数组 `content`。
使用服务端通道时，由后端决定接受上传后的同源引用、外部 URL 或 Base64，以及如何校验图片访问权限。

### 文档引用 / PDF 问答

`DocumentContentPart` 为 `{ type: 'document', document: { url, name } }`，只在显式
`chatEndpoint` 服务端通道使用。后端负责解释文档引用；直接使用平台 SDK 时会拒绝该类型。
调用方先通过自己的上传接口取得文档引用，并等待后端解析完成：

```ts
await store.send(question, 'qwen', {
  content: [
    { type: 'document', document: { url: uploadedPDFURL, name: '材料.pdf' } },
    { type: 'text', text: question },
  ],
});
```

`uploadedPDFURL` 是调用方上传接口返回的稳定引用，不是本地路径。低层 `chat()` 也可在
`chatEndpoint` 通道发送该内容。服务端以缓存的文字片段进行问答，文字模型即可处理；
若同一请求或历史另含图片，仍须选择支持图片的模型。

### store 多模态上下文

调用方在 `modelOptions` 中为可对话的图文模型设置 `chat_enabled: true`，并自行决定选用哪个
模型。`store.send` 的第三个参数接收完整 user 内容，不读取文件或生成任务提示词：

```ts
await store.send(question, imageModelKey, {
  content: [
    { type: 'image_url', image_url: { url: imageURL } },
    { type: 'text', text: question },
  ],
});
```

可选 `content` 保存在 `IChatTurn` / `PersistedTurn` 中，参与追问上下文及持久化；允许混合
`TextContentPart` / `ImageContentPart` / `DocumentContentPart`。兼容类型名 `ImageMessage` 的数组也包含文档引用。
编辑时保留图片和文档并替换文字，
含图会话重试使用原轮模型。备用链只保留支持当前输入的模型，无法接受图片的模型会在
新增轮次前拒绝输入。旧 `store.send(question, modelOverride?)` 保持兼容。
图片 token 使用粗略预算，不按 Base64 字符数估算；回复终态立即保存，流式更新仍防抖。
自动截断旧轮次时保留文档引用，避免追问因来源轮次被丢弃而失去文件。前端估算不包含 PDF 全文，
实际检索片段和文档窗口预算由后端控制。

### DEFAULT_MODEL_OPTIONS

内置 9 个模型，包括主问答链、推理/翻译专项及三个图片/OCR 模型：

```ts
import { DEFAULT_MODEL_OPTIONS, getModel } from '@allen-wei/model-hub-core';

const model = getModel('zhipu', DEFAULT_MODEL_OPTIONS);
// { label: 'GLM-4.7-Flash', contextWindow: 200000, ... }
```

公共默认配置中的 Qwen3.5-4B 与 OCR 模型不参与普通文本备用链。调用方可通过
`modelOptions` 显式设置 `chat_enabled` 和可用性；仅声明 text + image 能力不会自动将模型加入会话 UI。

### createServerPersistence

服务端会话持久化适配器，默认对接 `/api/sessions`：

- `GET /api/sessions` 返回 `{ sessions: StoredSession[], deleted?: { id: string; deletedAt: number }[] }`。
- `PUT /api/sessions/:id` 接收 `StoredSession` JSON。
- `DELETE /api/sessions/:id` 删除会话，客户端也将 404 视为已删除。

```ts
import { createServerPersistence } from '@allen-wei/model-hub-core';

const persistence = createServerPersistence({
  apiBase: '/api/sessions', // 默认值；同源部署无需修改
  fallback: indexedDB,      // 可选：服务端不可达时落本地
});
```

- 未登录按 `X-Client-Id` 隔离；登录后服务端以 Cookie 为准，按账号同步，调用方无需改参数。
- 首次加载会把 `legacy`（默认同 `fallback`）里服务端没有或比服务端新的会话补传，不丢历史。
- 服务端不可达时读写落到 `fallback`，恢复后下次加载继续补传。
- 服务端 `deleted` 墓碑用于多端删除同步：本地 `updatedAt <= deletedAt` 删除，
  `updatedAt > deletedAt` 视为删除后又在本地修改，保留并补传，避免旧缓存把会话复活。

## 国际化（i18n）

- 默认中文；`setLocale('en-US')` 切换为英文，`getLocale()` 读取当前语言。
- `t(source, params?)` 以中文原文为 key，支持 `{name}` 占位符；未注册词条回退中文。
- `registerTranslations(locale, catalog)` 追加或覆盖词表；包内已注册模型元数据、错误提示与默认提示词。
- `translateFor(locale, source, params?)` 按指定语言翻译，不受当前全局语言影响。
- 默认系统提示词通过 `getDefaultSystemPrompt()` 读取，会随语言变化；`SYSTEM_MESSAGE` 保留兼容。

```ts
import { setLocale, t } from '@allen-wei/model-hub-core';

setLocale('en-US');
t('新对话'); // "New chat"
```

## 主要能力

- 流式对话（SSE）+ 静默超时检测
- 多模型 failover 自动切换
- 指数退避重试（5s / 10s / 20s）
- 上下文窗口自动截断
- 任务类型检测（代码 / 数学 / 长文 / 通用）
- 会话状态机（发送 / 停止 / 重试 / 切换 / 删除）

## License

[MIT](LICENSE)
