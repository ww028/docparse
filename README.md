# docparse and reusable packages

This repository hosts small libraries that can be used independently.
The original Go package stays at the repository root and keeps its existing
import path and release tags.

| Module | Location | Distribution |
| --- | --- | --- |
| `docparse` | Repository root | `go get github.com/ww028/docparse@v0.1.0` |
| `pageparse` | [`pageparse/`](pageparse/) | `go get github.com/ww028/docparse/pageparse@v0.1.0` |
| `retrieval-eval` | [`retrieval-eval/`](retrieval-eval/) | `go get github.com/ww028/docparse/retrieval-eval@v0.1.0` |
| `text-retrieval` | [`text-retrieval/`](text-retrieval/) | `go get github.com/ww028/docparse/text-retrieval@v0.1.0` |
| `jsonl-event-store` | [`jsonl-event-store/`](jsonl-event-store/) | `go get github.com/ww028/docparse/jsonl-event-store@v0.1.0` |
| `assetstore` | [`assetstore/`](assetstore/) | `go get github.com/ww028/docparse/assetstore@v0.1.0` |
| `jobstate` | [`jobstate/`](jobstate/) | `go get github.com/ww028/docparse/jobstate@v0.1.0` |
| `snapshot-share` | [`snapshot-share/`](snapshot-share/) | `go get github.com/ww028/docparse/snapshot-share@v0.1.0` |
| `@ww028/browser-error-reporter` | [`packages/browser-error-reporter/`](packages/browser-error-reporter/) | Source preview; npm workspace |
| `@ww028/wx-chunked-transport` | [`packages/wx-chunked-transport/`](packages/wx-chunked-transport/) | Source preview; npm workspace |
| `@allen-wei/model-hub-core` | [`packages/core/`](packages/core/) | [npm](https://www.npmjs.com/package/@allen-wei/model-hub-core) |
| `@allen-wei/model-hub-react` | [`packages/react/`](packages/react/) | [npm](https://www.npmjs.com/package/@allen-wei/model-hub-react) |
| `@allen-wei/model-hub-ui` | [`packages/ui/`](packages/ui/) | [npm](https://www.npmjs.com/package/@allen-wei/model-hub-ui) |

Subdirectory Go releases use tags such as `pageparse/v0.1.0` and
`retrieval-eval/v0.1.0`. npm packages build and version independently.
Every module can be tested from its own directory.

## ModelHub chat libraries

`core` provides streaming chat and session state without a UI framework.
`react` adds hooks and IndexedDB persistence; `ui` adds chat components,
Markdown rendering, and themes. Applications can use only the layers they need.
See each package README for its API and integration details.

Use Node.js 24 to build and test from this repository:

```sh
npm ci --registry=https://registry.npmjs.org/
npm test
```

`npm run build:chat` builds the three chat libraries in dependency order.
The npm links point to published releases, which may lag the source here.

## Document extraction (`docparse`)

独立 Go 模块，将 TXT、Markdown、DOCX 或 XLSX 转成按原文顺序排列的文本块及来源位置。仅依赖 Go 标准库和 `golang.org/x/text`，不需要运行 ModelHub、安装 Office 或配置模型。

```go
import "github.com/ww028/docparse"

func extract(data []byte, mimeType string) ([]docparse.Block, error) {
    format, err := docparse.Detect(data, mimeType)
    if err != nil {
        return nil, err
    }
    return docparse.Parse(data, format)
}
```

调用方已经知道格式时，可直接传 `docparse.TXT`、`docparse.Markdown`、`docparse.DOCX` 或 `docparse.XLSX`。`Detect` 按 MIME 检查编码或容器，不代替完整解析。两个入口都限制输入为 20 MiB。错误不返回部分结果；不支持的格式可通过 `errors.Is(err, docparse.ErrUnsupportedFormat)` 判断。

`Block.Number` 从 1 开始；`Heading` 和 `Location` 用于显示来源，`StartLine`/`EndLine` 用于文本行号。XLSX 保留原始值、公式表达式和已有缓存，公式不会被重新计算。旧 DOC 与 PDF/OCR 目前由 ModelHub 服务处理，不属于此包。

## 安装

需使用 Go 1.27 或以上版本。

```sh
go get github.com/ww028/docparse@v0.1.0
```

在源码目录运行 `go test ./...`。本项目采用 [MIT License](LICENSE)。
