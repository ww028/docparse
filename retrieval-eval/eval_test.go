package retrievaleval_test

import (
	"context"
	"errors"
	"testing"

	eval "github.com/ww028/docparse/retrieval-eval"
)

func TestEvaluateRanksDistinctDocuments(t *testing.T) {
	cases := []eval.Case{
		{ID: "rank-two", Query: "甲", ExpectedIDs: []string{"known"}},
		{ID: "outside-top-k", Query: "乙", ExpectedIDs: []string{"missing"}},
	}
	report, err := eval.Evaluate(context.Background(), cases, 2, func(_ context.Context, query string) ([]string, error) {
		if query == "甲" {
			return []string{"other", "other", "known"}, nil
		}
		return []string{"one", "two", "missing"}, nil
	})
	if err != nil || report.HitRate != 0.5 || report.MRR != 0.25 || report.Cases[0].FirstRank != 2 || report.Cases[1].FirstRank != 0 {
		t.Fatalf("unexpected report %+v, %v", report, err)
	}
}

func TestEvaluatePreservesRetrieverError(t *testing.T) {
	cause := errors.New("index unavailable")
	_, err := eval.Evaluate(context.Background(), []eval.Case{{ID: "case", ExpectedIDs: []string{"doc"}}}, 1, func(context.Context, string) ([]string, error) {
		return nil, cause
	})
	if !errors.Is(err, cause) {
		t.Fatalf("error was not preserved: %v", err)
	}
}

func TestFitAndMeasureThreeScoreBands(t *testing.T) {
	input := []eval.ScoreCase{
		{Score: .8, Expected: eval.High},
		{Score: .1, Expected: eval.Low},
		{Score: .35, Expected: eval.Medium},
		{Score: .35, Expected: eval.Medium},
	}
	fit, err := eval.FitThresholds(input)
	if err != nil || fit.Accuracy != 1 || fit.Thresholds != (eval.Thresholds{Lower: .35, Upper: .8}) {
		t.Fatalf("unexpected fit: %+v, %v", fit, err)
	}
	holdout, err := eval.MeasureThresholds([]eval.ScoreCase{
		{Score: .4, Expected: eval.High},
		{Score: .2, Expected: eval.Low},
	}, fit.Thresholds)
	if err != nil || holdout.Accuracy != .5 || holdout.Confusion[eval.High][eval.Medium] != 1 {
		t.Fatalf("unexpected holdout: %+v, %v", holdout, err)
	}
}

func TestFitCannotSplitIdenticalScores(t *testing.T) {
	fit, err := eval.FitThresholds([]eval.ScoreCase{
		{Score: .5, Expected: eval.Low},
		{Score: .5, Expected: eval.High},
	})
	if err != nil || fit.Accuracy != .5 {
		t.Fatalf("identical scores were split: %+v, %v", fit, err)
	}
}
