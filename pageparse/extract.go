// Package pageparse extracts plain text from HTML without network access.
package pageparse

import (
	"bytes"
	"errors"
	"fmt"
	"github.com/ww028/docparse/pageparse/internal/boundedhtml"
	"io"
	"net/url"
	"strings"
	"unicode/utf8"

	readability "codeberg.org/readeck/go-readability/v2"
	"golang.org/x/net/html"
	"golang.org/x/net/html/charset"
)

// MaxInputBytes is the maximum size of the raw HTML document.
const MaxInputBytes = 2 << 20

var (
	ErrLimit       = errors.New("pageparse: resource limit exceeded")
	ErrInvalidHTML = errors.New("pageparse: invalid HTML")
	ErrNoArticle   = errors.New("pageparse: no readable article")
)

// Article is the title and normalized plain text extracted from a page.
type Article struct {
	Title     string `json:"title"`
	Text      string `json:"text"`
	SourceURL string `json:"sourceUrl,omitempty"`
	Length    int    `json:"length"` // Unicode code points in Text.
}

const (
	maxWebpageTextRunes = 100000
	maxWebpageDOMNodes  = 30000
)

// Extract accepts raw HTML, an optional Content-Type and an optional base URL.
// The base URL is used as metadata and for resolving relative references; it is never fetched.
func Extract(data []byte, contentType string, u *url.URL) (Article, error) {
	if len(data) > MaxInputBytes {
		return Article{}, ErrLimit
	}

	reader, err := charset.NewReader(bytes.NewReader(data), contentType)
	if err != nil {
		return Article{}, fmt.Errorf("%w: 无法识别网页编码。", ErrInvalidHTML)
	}
	decoded, err := io.ReadAll(io.LimitReader(reader, 4*MaxInputBytes+1))
	if err != nil || len(decoded) > 4*MaxInputBytes {
		return Article{}, fmt.Errorf("%w: 网页解码后的内容过大。", ErrLimit)
	}
	// 源码标签数限制只是第一层；HTML5 会隐式创建和复制节点。
	tokenizer := html.NewTokenizer(bytes.NewReader(decoded))
	elements := 0
	for {
		token := tokenizer.Next()
		if token == html.ErrorToken {
			if tokenizer.Err() != io.EOF {
				return Article{}, fmt.Errorf("%w: 网页 HTML 无法解析。", ErrInvalidHTML)
			}
			break
		}
		if token == html.StartTagToken || token == html.SelfClosingTagToken {
			elements++
			if elements > 20000 {
				return Article{}, fmt.Errorf("%w: 网页结构过于复杂，请使用更精简的文章页面。", ErrLimit)
			}
			// 在 Token() 分配属性数组之前检查，避免单个标签包含海量属性。
			_, more := tokenizer.TagName()
			for attributes := 0; more; {
				_, _, more = tokenizer.TagAttr()
				attributes++
				if attributes > 128 {
					return Article{}, fmt.Errorf("%w: 网页结构过于复杂，请使用更精简的文章页面。", ErrLimit)
				}
			}
		}
	}
	doc, err := boundedhtml.Parse(bytes.NewReader(decoded), boundedhtml.Limits{
		Nodes: maxWebpageDOMNodes, Depth: 512, Steps: 500000, Bytes: 16 << 20,
	})
	if errors.Is(err, boundedhtml.ErrLimit) {
		return Article{}, fmt.Errorf("%w: 网页结构过于复杂，请使用更精简的文章页面。", ErrLimit)
	}
	if err != nil {
		return Article{}, fmt.Errorf("%w: 网页 HTML 无法解析。", ErrInvalidHTML)
	}
	// 本接口只提取文本，不恢复 noscript 图片。Readability 会用不受限的
	// html.Parse 重新解析 noscript 文本，必须在交给它之前移除该入口。
	removeWebpageNoscripts(doc)
	parser := readability.NewParser()
	parser.MaxElemsToParse = maxWebpageDOMNodes
	parser.DisableJSONLD = true
	article, err := parser.ParseAndMutate(doc, u)
	if err != nil {
		return Article{}, fmt.Errorf("%w: 未能提取网页正文；页面可能需要 JavaScript、登录或验证码。", ErrNoArticle)
	}
	var text bytes.Buffer
	if err := article.RenderText(&text); err != nil {
		return Article{}, fmt.Errorf("%w: 网页没有可读取的正文。", ErrNoArticle)
	}
	lines := strings.Split(text.String(), "\n")
	var paragraphs []string
	for _, line := range lines {
		if line = strings.Join(strings.Fields(line), " "); line != "" {
			paragraphs = append(paragraphs, line)
		}
	}
	body := strings.Join(paragraphs, "\n\n")
	length := utf8.RuneCountInString(body)
	if length < 40 {
		return Article{}, fmt.Errorf("%w: 网页正文过少；页面可能需要 JavaScript、登录或验证码。", ErrNoArticle)
	}
	if length > maxWebpageTextRunes {
		return Article{}, fmt.Errorf("%w: 网页正文超过 100000 字，请使用更精简的文章页面。", ErrLimit)
	}
	title := strings.Join(strings.Fields(article.Title()), " ")
	if title == "" && u != nil {
		title = u.Hostname()
	}
	if runes := []rune(title); len(runes) > 200 {
		title = string(runes[:200])
	}
	articleText := Article{Title: title, Text: body, Length: length}
	if u != nil {
		articleText.SourceURL = u.String()
	}
	return articleText, nil
}

func removeWebpageNoscripts(node *html.Node) {
	for child := node.FirstChild; child != nil; {
		next := child.NextSibling
		if child.Type == html.ElementNode && child.Data == "noscript" {
			node.RemoveChild(child)
		} else {
			removeWebpageNoscripts(child)
		}
		child = next
	}
}
