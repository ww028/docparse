package docparse_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	"github.com/ww028/docparse"
)

func ExampleParse() {
	data := []byte("# 合同\n付款期限为本月底。")
	format, err := docparse.Detect(data, "text/markdown; charset=utf-8")
	if err != nil {
		panic(err)
	}
	blocks, err := docparse.Parse(data, format)
	if err != nil {
		panic(err)
	}
	fmt.Println(blocks[0].Heading, blocks[0].Location)
	// Output: 合同 第 1–2 行
}

func TestBlockJSONCompatibility(t *testing.T) {
	const cached = `[{"number":1,"text":"合同","heading":"期限","location":"第 2–2 行","startLine":2,"endLine":2}]`
	var blocks []docparse.Block
	if err := json.Unmarshal([]byte(cached), &blocks); err != nil {
		t.Fatal(err)
	}
	want := docparse.Block{Number: 1, Text: "合同", Heading: "期限", Location: "第 2–2 行", StartLine: 2, EndLine: 2}
	if len(blocks) != 1 || blocks[0] != want {
		t.Fatalf("old cache block no longer decodes: %+v", blocks)
	}
	got, err := json.Marshal(blocks)
	if err != nil || string(got) != cached {
		t.Fatalf("block schema changed: %s, %v", got, err)
	}
}

func TestPublicEntryPointsRejectUnsupportedAndOversizedInput(t *testing.T) {
	if format, err := docparse.Detect([]byte("text"), "application/octet-stream"); format != "" || !errors.Is(err, docparse.ErrUnsupportedFormat) {
		t.Fatalf("unexpected detection: %q, %v", format, err)
	}
	if blocks, err := docparse.Parse([]byte("text"), docparse.Format("pdf")); blocks != nil || !errors.Is(err, docparse.ErrUnsupportedFormat) {
		t.Fatalf("unexpected parse result: %v, %v", blocks, err)
	}
	oversized := make([]byte, docparse.MaxInputBytes+1)
	if format, err := docparse.Detect(oversized, "text/plain"); format != "" || err == nil || errors.Is(err, docparse.ErrUnsupportedFormat) {
		t.Fatalf("oversized input went through detection: %q, %v", format, err)
	}
	if blocks, err := docparse.Parse(oversized, docparse.TXT); blocks != nil || err == nil || errors.Is(err, docparse.ErrUnsupportedFormat) {
		t.Fatalf("oversized input went through parsing: %v, %v", blocks, err)
	}
}
