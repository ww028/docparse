package boundedhtml

import (
	"bytes"
	"errors"
	"strings"
	"testing"

	"golang.org/x/net/html"
)

func TestHTMLSemantics(t *testing.T) {
	const source = `<html><head><title>Guide</title></head><body><main><p>First paragraph<p>Second paragraph<table><tr><td>Cell</table></main>`
	upstream, err := html.Parse(strings.NewReader(source))
	if err != nil {
		t.Fatal(err)
	}
	result, err := Parse(strings.NewReader(source), Limits{100, 40, 1000, 32 << 10})
	if err != nil {
		t.Fatal(err)
	}
	var expected, actual bytes.Buffer
	if err := html.Render(&expected, upstream); err != nil {
		t.Fatal(err)
	}
	if err := html.Render(&actual, result); err != nil {
		t.Fatal(err)
	}
	if expected.String() != actual.String() {
		t.Fatalf("HTML structure changed: %q != %q", actual.String(), expected.String())
	}
}

func TestLimitsRejectOrdinaryDocumentWhenBudgetIsTooSmall(t *testing.T) {
	const source = `<html><body><article><h1>Title</h1><p>A paragraph of text.</p></article></body></html>`
	for _, limits := range []Limits{
		{2, 40, 1000, 32 << 10},
		{100, 2, 1000, 32 << 10},
		{100, 40, 2, 32 << 10},
		{100, 40, 1000, 2},
	} {
		doc, err := Parse(strings.NewReader(source), limits)
		if doc != nil || !errors.Is(err, ErrLimit) {
			t.Fatalf("expected budget error for %+v; got %v, %v", limits, doc, err)
		}
	}
}
