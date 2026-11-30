# pageparse

Offline HTML article extraction for Go 1.27+. Input is raw HTML, a Content-Type
hint if available, and an optional base URL. Output contains the title, plain
text, source URL and Unicode length. The library never opens the source URL
or executes scripts.

```go
article, err := pageparse.Extract(htmlBytes, "text/html; charset=utf-8", baseURL)
```

Import `github.com/ww028/docparse/pageparse`. The parser supports legacy HTML
encodings and limits raw and decoded bytes, DOM size, depth and work. It uses
Readability for main content heuristics, so it works best on article pages;
JavaScript rendering, authentication, network requests and caching are
outside this module. Errors can be classified with `errors.Is`.

The internal tree builder incorporates BSD-licensed Go Authors code under
[`internal/boundedhtml/LICENSE`](internal/boundedhtml/LICENSE). The surrounding
module is MIT licensed.
