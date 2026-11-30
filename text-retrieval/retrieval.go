// Package textretrieval selects relevant excerpts without an index or model.
package textretrieval

import (
	"sort"
	"strings"
	"unicode"
)

const (
	windowRunes = 1600
	stepRunes   = 1400
)

// Source is an ordered unit of text, such as a page or parsed block.
// Use sequential one-based numbers when assigning source positions.
type Source struct {
	Number int
	Text   string
}

// Match retains the number of its source unit. Score is the number of
// occurrences of the distinct query terms, not a confidence estimate.
type Match struct {
	Number int
	Text   string
	Score  int
}

// Select chooses whole excerpts within a budget measured in Unicode code
// points. It ranks by keyword matches, gives earlier passages across sources
// priority on ties, and returns selected excerpts in source reading order.
// If there are no keyword matches, it still selects excerpts in fallback
// order. partial reports whether any excerpt did not fit.
func Select(sources []Source, query string, budget int) (matches []Match, partial bool) {
	terms := queryTerms(query)
	type candidate struct {
		Match
		order, size int
	}
	var candidates []candidate
	for _, source := range sources {
		runes := []rune(source.Text)
		for offset := 0; offset < len(runes); offset += stepRunes {
			end := min(offset+windowRunes, len(runes))
			text := string(runes[offset:end])
			lower := strings.ToLower(text)
			score := 0
			for term := range terms {
				score += strings.Count(lower, term)
			}
			candidates = append(candidates, candidate{
				Match: Match{Number: source.Number, Text: text, Score: score},
				order: (offset/stepRunes)*len(sources) + source.Number,
				size:  end - offset,
			})
		}
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].Score != candidates[j].Score {
			return candidates[i].Score > candidates[j].Score
		}
		return candidates[i].order < candidates[j].order
	})
	var selected []candidate
	for _, item := range candidates {
		if item.size > budget {
			continue
		}
		selected = append(selected, item)
		budget -= item.size
	}
	sort.SliceStable(selected, func(i, j int) bool {
		if selected[i].Number != selected[j].Number {
			return selected[i].Number < selected[j].Number
		}
		return selected[i].order < selected[j].order
	})
	for _, item := range selected {
		matches = append(matches, item.Match)
	}
	return matches, len(selected) < len(candidates)
}

// Match adjacent Han characters and case-insensitive non-Han words of at
// least two characters. Keep distinct terms so query repetition adds no weight.
func queryTerms(query string) map[string]struct{} {
	terms := make(map[string]struct{})
	var word []rune
	flush := func() {
		if len(word) > 1 {
			terms[string(word)] = struct{}{}
		}
		word = nil
	}
	var previous rune
	for _, r := range strings.ToLower(query) {
		if unicode.Is(unicode.Han, r) {
			flush()
			if previous != 0 {
				terms[string([]rune{previous, r})] = struct{}{}
			}
			previous = r
		} else {
			previous = 0
			if unicode.IsLetter(r) || unicode.IsDigit(r) {
				word = append(word, r)
			} else {
				flush()
			}
		}
	}
	flush()
	return terms
}
