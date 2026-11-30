package pageparse_test

import (
	"errors"
	"net/url"
	"strings"
	"testing"

	"github.com/ww028/docparse/pageparse"
	"golang.org/x/text/encoding/simplifiedchinese"
)

func TestExtractArticleFromGBK(t *testing.T) {
	const text = "这是一段用于说明文章正文提取的示例。文章由若干段落组成，标题和正文需要保留，而导航菜单不属于文章内容。"
	html := `<html><head><meta charset="gbk"><title>阅读手册</title></head><body><nav>首页导航菜单</nav><article><p>` + text + `</p><p>` + text + `</p></article></body></html>`
	raw, err := simplifiedchinese.GBK.NewEncoder().Bytes([]byte(html))
	if err != nil {
		t.Fatal(err)
	}
	base, err := url.Parse("https://example.org/guide")
	if err != nil {
		t.Fatal(err)
	}
	article, err := pageparse.Extract(raw, "", base)
	if err != nil {
		t.Fatal(err)
	}
	if article.Title != "阅读手册" || article.SourceURL != base.String() || !strings.Contains(article.Text, text+"\n\n"+text) || strings.Contains(article.Text, "首页导航菜单") || article.Length != len([]rune(article.Text)) {
		t.Fatalf("unexpected article: %+v", article)
	}
	html = strings.Replace(html, `charset="gbk"`, `charset="utf-8"`, 1)
	if result, err := pageparse.Extract([]byte(html), "", nil); err != nil || result.Title != article.Title || result.SourceURL != "" {
		t.Fatalf("optional base URL: %+v, %v", result, err)
	}
}

func TestExtractRejectsInputBeyondLimit(t *testing.T) {
	article, err := pageparse.Extract(make([]byte, pageparse.MaxInputBytes+1), "text/html", nil)
	if !errors.Is(err, pageparse.ErrLimit) || article != (pageparse.Article{}) {
		t.Fatalf("unexpected result: %+v, %v", article, err)
	}
}
