// Package retrievaleval scores ranked document IDs against labeled cases.
package retrievaleval

import (
	"context"
	"fmt"
)

// Case identifies a query and one or more acceptable source documents.
type Case struct {
	ID          string
	Query       string
	ExpectedIDs []string
}

// Retrieve returns document IDs ordered from most to least relevant.
type Retrieve func(context.Context, string) ([]string, error)

type Result struct {
	ID        string
	FirstRank int // One-based rank after deduplication; zero means no hit in top k.
}

type Report struct {
	K       int
	Cases   []Result
	HitRate float64
	MRR     float64
}

// Evaluate reports hit rate and mean reciprocal rank at k. Duplicate IDs do
// not consume extra ranks. Cases without labels are invalid.
func Evaluate(ctx context.Context, cases []Case, k int, retrieve Retrieve) (Report, error) {
	if k < 1 || len(cases) == 0 || retrieve == nil {
		return Report{}, fmt.Errorf("retrievaleval: expected at least one case, positive k and a retriever")
	}
	caseIDs := make(map[string]bool, len(cases))
	for _, item := range cases {
		if item.ID == "" || caseIDs[item.ID] || len(item.ExpectedIDs) == 0 {
			return Report{}, fmt.Errorf("retrievaleval: invalid or duplicate case %q", item.ID)
		}
		caseIDs[item.ID] = true
		for _, id := range item.ExpectedIDs {
			if id == "" {
				return Report{}, fmt.Errorf("retrievaleval: empty document label in case %q", item.ID)
			}
		}
	}
	result := Report{K: k, Cases: make([]Result, 0, len(cases))}
	for _, item := range cases {
		if err := ctx.Err(); err != nil {
			return Report{}, err
		}
		ids, err := retrieve(ctx, item.Query)
		if err != nil {
			return Report{}, fmt.Errorf("retrievaleval: case %q: %w", item.ID, err)
		}
		match := Result{ID: item.ID, FirstRank: firstRank(ids, item.ExpectedIDs, k)}
		result.Cases = append(result.Cases, match)
		if match.FirstRank > 0 {
			result.HitRate++
			result.MRR += 1 / float64(match.FirstRank)
		}
	}
	result.HitRate /= float64(len(cases))
	result.MRR /= float64(len(cases))
	return result, nil
}

func firstRank(ids, expected []string, k int) int {
	want := make(map[string]bool, len(expected))
	for _, id := range expected {
		want[id] = true
	}
	seen := make(map[string]bool)
	for _, id := range ids {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		if want[id] {
			return len(seen)
		}
		if len(seen) == k {
			return 0
		}
	}
	return 0
}
