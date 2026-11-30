// Package boundedhtml preserves x/net/html tree-building semantics with
// construction limits. The Node and tokenizer types remain upstream types.
package boundedhtml

//go:generate go run generate.go

import (
	"errors"
	"io"
	"unsafe"

	"golang.org/x/net/html"
)

type Node = html.Node
type Attribute = html.Attribute
type Token = html.Token
type TokenType = html.TokenType
type Tokenizer = html.Tokenizer

const (
	ErrorToken          = html.ErrorToken
	TextToken           = html.TextToken
	StartTagToken       = html.StartTagToken
	EndTagToken         = html.EndTagToken
	SelfClosingTagToken = html.SelfClosingTagToken
	CommentToken        = html.CommentToken
	DoctypeToken        = html.DoctypeToken
	TextNode            = html.TextNode
	DocumentNode        = html.DocumentNode
	ElementNode         = html.ElementNode
	CommentNode         = html.CommentNode
	DoctypeNode         = html.DoctypeNode
	scopeMarkerNode     = html.RawNode + 1
)

var scopeMarker = Node{Type: scopeMarkerNode}
var NewTokenizer = html.NewTokenizer

// Limits count every allocation, including detached and reconstructed nodes.
// Bytes also charges shared strings conservatively, and repeated concatenation.
type Limits struct {
	Nodes, Depth, Steps, Bytes int
}

var ErrLimit = errors.New("HTML tree construction budget exceeded")

type budget struct {
	limits              Limits
	nodes, steps, bytes int
}

// Parse never exposes a partially built document on failure. Internal
// budget exhaustion unwinds the synchronous builder; unrelated panics propagate.
func Parse(r io.Reader, limits Limits) (doc *Node, err error) {
	if limits.Nodes < 1 || limits.Depth < 1 || limits.Steps < 1 || limits.Bytes < 1 {
		return nil, ErrLimit
	}
	p := &parser{
		tokenizer: NewTokenizer(r),
		scripting: true, framesetOK: true, im: initialIM,
		budget: budget{limits: limits},
	}
	defer func() {
		if value := recover(); value != nil {
			if value != ErrLimit {
				panic(value)
			}
			doc, err = nil, ErrLimit
		}
	}()
	p.doc = p.newNode(Node{Type: DocumentNode})
	if err := p.parse(); err != nil {
		return nil, err
	}
	// Adoption and foster-parenting can move nodes independently of the
	// parser stacks. Check actual tree depth before downstream recursion.
	type entry struct {
		node  *Node
		depth int
	}
	stack := []entry{{p.doc, 0}}
	for len(stack) > 0 {
		item := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if item.depth > limits.Depth {
			return nil, ErrLimit
		}
		for child := item.node.FirstChild; child != nil; child = child.NextSibling {
			stack = append(stack, entry{child, item.depth + 1})
		}
	}
	return p.doc, nil
}

func (p *parser) step() {
	p.budget.steps++
	if p.budget.steps > p.budget.limits.Steps ||
		len(p.oe) > p.budget.limits.Depth || len(p.afe) > p.budget.limits.Depth ||
		len(p.templateStack) > p.budget.limits.Depth {
		panic(ErrLimit)
	}
}

func (p *parser) spend(size int) {
	if size > p.budget.limits.Bytes-p.budget.bytes {
		panic(ErrLimit)
	}
	p.budget.bytes += size
}

func (p *parser) account(n Node) {
	p.budget.nodes++
	if p.budget.nodes > p.budget.limits.Nodes {
		panic(ErrLimit)
	}
	p.spend(int(unsafe.Sizeof(Node{})) + len(n.Attr)*int(unsafe.Sizeof(Attribute{})) +
		len(n.Data) + len(n.Namespace))
	for _, attr := range n.Attr {
		p.spend(len(attr.Key) + len(attr.Val) + len(attr.Namespace))
	}
}

func (p *parser) newNode(n Node) *Node {
	p.account(n)
	return &n
}

func (p *parser) cloneNode(n *Node) *Node {
	// Charge before allocating the copied attribute slice.
	copy := Node{Type: n.Type, DataAtom: n.DataAtom, Data: n.Data, Attr: n.Attr}
	p.account(copy)
	copy.Attr = append([]Attribute(nil), n.Attr...)
	return &copy
}

func (p *parser) concat(left, right string) string {
	p.spend(len(left) + len(right))
	return left + right
}
