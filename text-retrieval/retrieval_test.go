package textretrieval_test

import (
	"reflect"
	"strings"
	"testing"

	textretrieval "github.com/ww028/docparse/text-retrieval"
)

func TestSelectRanksBeforeReturningInReadingOrder(t *testing.T) {
	sources := []textretrieval.Source{
		{Number: 1, Text: "INVOICE"},
		{Number: 2, Text: "其他事项"},
		{Number: 3, Text: "发票金额"},
	}
	got, partial := textretrieval.Select(sources, "发票金额 invoice invoice", 11)
	want := []textretrieval.Match{
		{Number: 1, Text: "INVOICE", Score: 1},
		{Number: 3, Text: "发票金额", Score: 3},
	}
	if !partial || !reflect.DeepEqual(got, want) {
		t.Fatalf("matches = %+v, partial = %v; want %+v, true", got, partial, want)
	}
}

func TestSelectFallbackCoversSourcesBeforeLaterWindows(t *testing.T) {
	first := strings.Repeat("甲", 1600)
	sources := []textretrieval.Source{
		{Number: 1, Text: first + "末段"},
		{Number: 2, Text: "乙"},
	}
	got, partial := textretrieval.Select(sources, "未知词", 1805)
	want := []textretrieval.Match{
		{Number: 1, Text: first},
		{Number: 1, Text: strings.Repeat("甲", 200) + "末段"},
		{Number: 2, Text: "乙"},
	}
	if partial || !reflect.DeepEqual(got, want) {
		t.Fatalf("unexpected fallback: numbers and sizes %v, partial = %v", positions(got), partial)
	}
	got, partial = textretrieval.Select(sources, "", 1802)
	if !partial || !reflect.DeepEqual(got, []textretrieval.Match{want[0], want[2]}) {
		t.Fatalf("fallback should spend the budget on first windows: %v, partial = %v", positions(got), partial)
	}
}

func positions(matches []textretrieval.Match) [][2]int {
	var result [][2]int
	for _, match := range matches {
		result = append(result, [2]int{match.Number, len([]rune(match.Text))})
	}
	return result
}
