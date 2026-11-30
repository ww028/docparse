# text-retrieval

Offline keyword selection for ordered text sources such as PDF pages or
document blocks. The module uses only the Go standard library and neither
loads files nor calls a model. It keeps the source number for each excerpt
so the caller can link back to the original content.

```go
import textretrieval "github.com/ww028/docparse/text-retrieval"

// In your retrieval function:
matches, partial := textretrieval.Select([]textretrieval.Source{
    {Number: 1, Text: "付款日期为 12 月 15 日。"},
    {Number: 2, Text: "交付当周完成验收。"},
}, "付款日期", 18)
```

Matches use adjacent Chinese characters and case-insensitive words. Selection
uses overlapping windows of up to 1,600 code points at a 1,400-point stride.
Whole excerpts are selected within the caller's code-point budget; they are
returned in reading order. A zero score means no keyword match, not that the
excerpt was discarded: earliest excerpts take priority when scores tie.

Install with Go 1.27 or newer:

```sh
go get github.com/ww028/docparse/text-retrieval@v0.1.0
```

Run `go test ./...` in this directory to test the standalone module.
Licensed under [MIT](LICENSE).
