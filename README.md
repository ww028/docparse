# docparse · 文档处理、检索与应用组件

这里有 13 个可以独立接入的包：把文档或网页转成纯文本，从文本中选出相关片段，评估检索效果，或者给应用加上本地存储、任务状态和聊天界面。按场景选择即可，无需部署整个仓库。

| 场景 | 选哪个包 | 可以拿到什么 |
| --- | --- | --- |
| 读取 TXT、Markdown、DOCX、XLSX | [docparse](#docparse) | 按原文顺序排列的文本块，附标题、行号或单元格位置 |
| 从 HTML 提取文章 | [pageparse](#pageparse) | 标题、正文纯文本及来源 URL |
| 给搜索或问答挑选文本片段 | [text-retrieval](#text-retrieval) | 字符预算内的相关片段及原文位置 |
| 评估已有检索系统 | [retrieval-eval](#retrieval-eval) | Hit Rate@K、MRR@K、逐查询首命中排名；另有分数阈值校准 |
| 本地记录事件和日志 | [jsonl-event-store](#jsonl-event-store) | 按 UTC 日期分文件，支持尾部读取和过期清理 |
| 保存附件或生成的文件 | [assetstore](#assetstore) | 按命名空间和内容去重的本地存储，支持配额和空闲过期 |
| 跟踪后台任务进度 | [jobstate](#jobstate) | 任务状态、进度、取消和重试；可导出快照以便恢复 |
| 分享报告或只读预览 | [snapshot-share](#snapshot-share) | 不可变的 JSON 快照和可撤销、可过期的分享引用 |
| 自己管理 AI 对话和会话 | [model-hub-core](#model-hub-core) | 无框架依赖的流式对话、模型切换和会话状态 |
| 用 React 自己做聊天界面 | [model-hub-react](#model-hub-react) | React Hooks 和 IndexedDB 会话持久化 |
| 直接嵌入聊天界面 | [model-hub-ui](#model-hub-ui) | 支持全屏、弹窗和侧栏的组件，内置 Markdown 和主题 |
| 收集浏览器错误 | [browser-error-reporter](#browser-error-reporter) | 去重后的错误指纹，由调用方决定如何发送 |
| 在微信小程序接收流式响应 | [wx-chunked-transport](#wx-chunked-transport) | 封装 `wx.request` 分块响应，处理跨分块的 UTF-8 字符 |

## Go：文档解析与检索

需要 Go 1.27 或以上版本。在应用的 Go 模块目录里执行对应的 `go get`，只安装你需要的包。

### docparse

```sh
go get github.com/ww028/docparse@v0.1.0
```

```go
import "github.com/ww028/docparse"

func readNotes() ([]docparse.Block, error) {
	return docparse.Parse([]byte("# 交付计划\n\n周五完成验收。"), docparse.Markdown)
}
```

已知格式时直接传给 `Parse`；只有 MIME 类型时，可先用 `Detect(data, contentType)`。`Block.Number` 从 1 开始，`Location` 可用于回跳原文。输入最多 20 MiB；Excel 公式不重新计算，PDF、OCR 和旧版 `.doc` 不在包的支持范围内。

### pageparse

```sh
go get github.com/ww028/docparse/pageparse@v0.1.0
```

```go
import "github.com/ww028/docparse/pageparse"

func readArticle() (pageparse.Article, error) {
	html := []byte(`<html><head><title>交付计划</title></head><body><article>
<h1>交付计划</h1>
<p>项目组将于周五交付首批材料。请各模块负责人在交付前检查文件版本、目录清单和交付说明，并将缺失的资料补齐。</p>
<p>验收小组会在下周一完成初审并公布结果。需要补充的材料将在验收记录中逐项列出，补交后由原验收人员复核。</p>
</article></body></html>`)
	return pageparse.Extract(html, "text/html; charset=utf-8", nil)
}
```

HTML 由应用自行获取；也可把来源 `*url.URL` 作为第三个参数。包不会请求网络或执行页面脚本。见 [pageparse 文档](pageparse/README.md)。

### text-retrieval

```sh
go get github.com/ww028/docparse/text-retrieval@v0.1.0
```

```go
import "github.com/ww028/docparse/text-retrieval"

func passages() ([]textretrieval.Match, bool) {
	return textretrieval.Select([]textretrieval.Source{
		{Number: 1, Text: "交付当周完成验收。"},
		{Number: 2, Text: "付款日期为 12 月 15 日。"},
	}, "付款日期", 18)
}
```

按关键词选片段，按原文顺序返回；`Match.Number` 对应输入的页码或块号。第二个返回值表示有片段未能放入字符预算。适合已有文本、无需向量索引的场景。见 [text-retrieval 文档](text-retrieval/README.md)。

### retrieval-eval

```sh
go get github.com/ww028/docparse/retrieval-eval@v0.1.0
```

```go
import (
	"context"

	"github.com/ww028/docparse/retrieval-eval"
)

func evaluate() (retrievaleval.Report, error) {
	cases := []retrievaleval.Case{
		{ID: "q1", Query: "付款日期", ExpectedIDs: []string{"invoice"}},
	}
	return retrievaleval.Evaluate(context.Background(), cases, 3,
		func(_ context.Context, _ string) ([]string, error) {
			// 示例固定返回两个结果，实际接入时替换为你的检索函数。
			return []string{"shipping", "invoice"}, nil
		}) // 首命中排第 2，HitRate = 1，MRR = 0.5。
}
```

这个包测量检索效果，搜索策略由应用提供。见 [retrieval-eval 文档](retrieval-eval/README.md)。

## Go：本地存储与任务

下面的磁盘存储适用于单进程应用。文件校验、访问控制和 HTTP 接口由应用负责。

### jsonl-event-store

```sh
go get github.com/ww028/docparse/jsonl-event-store@v0.1.0
```

```go
import (
	"encoding/json"
	"time"

	"github.com/ww028/docparse/jsonl-event-store"
)

func recordEvent(dir string) ([]json.RawMessage, bool, error) {
	events, err := jsonlevents.Open(dir, 7) // 保留 7 个 UTC 日期。
	if err != nil {
		return nil, false, err
	}
	now := time.Now().UTC()
	if err := events.Append(now, map[string]string{"type": "import_completed"}); err != nil {
		return nil, false, err
	}
	return events.Recent(now, 10)
}
```

应用定期调用 `Prune` 清理旧文件。见 [jsonl-event-store 文档](jsonl-event-store/README.md)。

### assetstore

```sh
go get github.com/ww028/docparse/assetstore@v0.1.0
```

```go
import "github.com/ww028/docparse/assetstore"

func saveAttachment(dir, namespace string, data []byte) (string, bool, error) {
	assets, err := assetstore.Open(dir, assetstore.Options{MaxObjectBytes: 5 << 20})
	if err != nil {
		return "", false, err
	}
	return assets.Put(namespace, data) // 返回内容 ID 和是否重复。
}
```

服务启动时创建并复用 store；`namespace` 由应用完成授权后提供，读取用 `Get(namespace, id)`。见 [assetstore 文档](assetstore/README.md)。

### jobstate

```sh
go get github.com/ww028/docparse/jobstate@v0.1.0
```

```go
import "github.com/ww028/docparse/jobstate"

func trackImport() (jobstate.Job, error) {
	jobs, err := jobstate.Open(nil)
	if err != nil {
		return jobstate.Job{}, err
	}
	if _, _, err := jobs.Create("import-1", 2); err != nil {
		return jobstate.Job{}, err
	}
	job, err := jobs.Start("import-1")
	if err != nil {
		return jobstate.Job{}, err
	}
	// 实际工作由应用执行。每次更新都带上 Start 返回的 Attempt。
	if _, err := jobs.Progress(job.ID, job.Attempt, 1); err != nil {
		return jobstate.Job{}, err
	}
	return jobs.Finish(job.ID, job.Attempt, jobstate.Succeeded)
}
```

它管理状态，不启动 worker 或调度任务。应用可持久化 `Snapshot()`，重启时传给 `Open`。见 [jobstate 文档](jobstate/README.md)。

### snapshot-share

```sh
go get github.com/ww028/docparse/snapshot-share@v0.1.0
```

```go
import (
	"time"

	"github.com/ww028/docparse/snapshot-share"
)

func shareReport(shares *snapshotshare.Store, ownerID string) (string, error) {
	return shares.Create(ownerID, map[string]string{"title": "周报"})
}

func openShares(dir string) (*snapshotshare.Store, error) {
	return snapshotshare.Open(dir, snapshotshare.Options{TTL: 24 * time.Hour})
}
```

应用把引用放进自己的分享链接，用 `Read(ref)` 返回快照，用 `Revoke(ownerID, ref)` 撤销。引用在到期或撤销前可由持有者读取，创建时只放允许公开的字段。见 [snapshot-share 文档](snapshot-share/README.md)。

## TypeScript / JavaScript：AI 对话与客户端工具

下面三层按需选：只要状态和流式请求用 core；自己写 React 界面用 react；直接嵌入聊天窗口用 ui。三包已发布到 npm，仓库源码可能比当前发布版本更新。

这些聊天示例都使用你自己的 `/api/chat`：客户端发送 `POST` JSON `{ messages, modelKey }`，服务端用 `text/event-stream` 回传 `data: {"text":"片段"}\n\n`，结束时发送 `data: {"done":true}\n\n`。模型密钥留在服务端。

### model-hub-core

```sh
npm install @allen-wei/model-hub-core
```

```ts
import { createChatStore } from '@allen-wei/model-hub-core';

const store = createChatStore({ chatEndpoint: '/api/chat' });
await store.send('帮我总结交付计划。');
```

适合原生 JS 或自选框架。见 [core 文档](packages/core/README.md)。

### model-hub-react

```sh
npm install @allen-wei/model-hub-react react react-dom
```

```tsx
import { useChat } from '@allen-wei/model-hub-react';

export function AskButton() {
  const { store, turns, isStreaming } = useChat({ chatEndpoint: '/api/chat' });
  return (
    <>
      <button disabled={isStreaming} onClick={() => void store.send('今天的交付任务是什么？')}>
        {isStreaming ? '回答中…' : '提问'}
      </button>
      {turns.map(turn => (
        <p key={turn.id}>{'answer' in turn ? turn.answer : '附件消息'}</p>
      ))}
    </>
  );
}
```

`useChat` 同时提供 `turns` 供自定义界面渲染。见 [react 文档](packages/react/README.md)。

### model-hub-ui

```sh
npm install @allen-wei/model-hub-ui react react-dom
```

```tsx
import { ChatWidget } from '@allen-wei/model-hub-ui';

export function HelpChat() {
  return (
    <ChatWidget
      mode="modal"
      chatEndpoint="/api/chat"
      trigger={<button>打开 AI 助手</button>}
    />
  );
}
```

适用于支持 CSS Modules 的前端构建工具（如 Vite），React 和 React DOM 需 18 或以上。见 [ui 文档](packages/ui/README.md)。

### browser-error-reporter

源码已公开，尚未发 npm。在本仓库执行 `npm ci` 和 `npm run build -w packages/browser-error-reporter`，将生成的 `dist/index.js`、`dist/index.d.ts` 和包内的 `LICENSE` 复制到应用的 `vendor/browser-error-reporter/`。

```ts
import { createErrorReporter } from './vendor/browser-error-reporter/index.js';

const reporter = createErrorReporter({
  getRoute: () => '/orders/:id',
  send: report => console.info(report), // 接入时换成应用自己的上报函数。
});
const uninstall = reporter.install(); // 应用卸载时调用 uninstall()。
```

默认不采集原始错误消息或堆栈。见 [browser-error-reporter 文档](packages/browser-error-reporter/README.md)。

### wx-chunked-transport

源码已公开，尚未发 npm。将 [`index.cjs`](packages/wx-chunked-transport/index.cjs) 复制为小程序中的 `vendor/wx-chunked-transport/index.js`，并在同目录保留该包的 `LICENSE`。请求使用小程序已配置的 HTTPS 域名。

```js
const { createWxTransport } = require('./vendor/wx-chunked-transport/index.js');
const transport = createWxTransport(wx);

async function readStream(url, onChunk) {
  const response = await transport.request({ url, headers: { Accept: 'text/event-stream' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  await response.streamText(onChunk);
}
```

收到的是文本块，SSE 事件解析由应用处理；不支持分块的运行时会回退到整段响应。仓库用 `wx.request` 请求桩测试，上线前需验证目标微信版本和真机。见 [wx-chunked-transport 文档](packages/wx-chunked-transport/README.md)。

## 从源码运行

- Go：在相应模块目录执行 `go test ./...`。`docparse` 仍在仓库根目录并使用 `v0.1.0` 这类标签；子模块使用 `pageparse/v0.1.0` 这类带目录前缀的标签。
- JavaScript：在根目录用 Node.js 24 执行 `npm ci` 和 `npm test`。只想构建聊天三包可执行 `npm run build:chat`。

许可证：[MIT](LICENSE)。第三方代码的许可见对应模块目录。
