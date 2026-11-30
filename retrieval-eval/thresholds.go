package retrievaleval

import (
	"fmt"
	"math"
	"slices"
)

// Band is the expected or predicted bucket of a retrieval score.
type Band uint8

const (
	Low Band = iota
	Medium
	High
)

type ScoreCase struct {
	Score    float64
	Expected Band
}

// Thresholds defines two inclusive lower cutoffs: scores below Lower are
// Low, scores between Lower and Upper are Medium, and scores at or above
// Upper are High. A +Inf cutoff disables that transition for finite scores.
type Thresholds struct {
	Lower, Upper float64
}

func (t Thresholds) Classify(score float64) Band {
	if score >= t.Upper {
		return High
	}
	if score >= t.Lower {
		return Medium
	}
	return Low
}

type Calibration struct {
	Thresholds Thresholds
	Accuracy   float64
	Confusion  [3][3]int // Rows are expected bands; columns are predicted bands.
}

// MeasureThresholds measures preselected cutoffs against labeled scores.
// Use a separate set of cases to check cutoffs obtained from FitThresholds.
func MeasureThresholds(cases []ScoreCase, cutoffs Thresholds) (Calibration, error) {
	if err := validateScores(cases); err != nil {
		return Calibration{}, err
	}
	if math.IsNaN(cutoffs.Lower) || math.IsNaN(cutoffs.Upper) || cutoffs.Lower > cutoffs.Upper {
		return Calibration{}, fmt.Errorf("retrievaleval: invalid score cutoffs")
	}
	return measure(cases, cutoffs), nil
}

// FitThresholds finds cutoffs that maximize correctly classified cases.
// Identical scores cannot be split. Ties keep the first cutoffs encountered
// in ascending upper-then-lower order. This fitting set is not a holdout.
func FitThresholds(cases []ScoreCase) (Calibration, error) {
	if err := validateScores(cases); err != nil {
		return Calibration{}, err
	}
	ordered := slices.Clone(cases)
	slices.SortFunc(ordered, func(a, b ScoreCase) int {
		if a.Score < b.Score {
			return -1
		}
		if a.Score > b.Score {
			return 1
		}
		return 0
	})
	totalHigh := 0
	for _, item := range ordered {
		if item.Expected == High {
			totalHigh++
		}
	}
	// At upper split j, maximize lowBefore(i)-mediumBefore(i) over i <= j.
	// Add mediumBefore(j) and highAfter(j) to obtain the total correct count.
	var prefix [3]int
	bestLowGain, bestCorrect := math.MinInt, -1
	bestLower := 0.0
	var cutoffs Thresholds
	for i := 0; ; {
		cut := math.Inf(1)
		if i < len(ordered) {
			cut = ordered[i].Score
		}
		gain := prefix[Low] - prefix[Medium]
		if gain > bestLowGain {
			bestLowGain, bestLower = gain, cut
		}
		correct := bestLowGain + prefix[Medium] + totalHigh - prefix[High]
		if correct > bestCorrect {
			bestCorrect, cutoffs = correct, Thresholds{Lower: bestLower, Upper: cut}
		}
		if i == len(ordered) {
			break
		}
		for i < len(ordered) && ordered[i].Score == cut {
			prefix[ordered[i].Expected]++
			i++
		}
	}
	return measure(cases, cutoffs), nil
}

func validateScores(cases []ScoreCase) error {
	if len(cases) == 0 {
		return fmt.Errorf("retrievaleval: expected at least one labeled score")
	}
	for i, item := range cases {
		if math.IsNaN(item.Score) || math.IsInf(item.Score, 0) || item.Expected > High {
			return fmt.Errorf("retrievaleval: invalid labeled score at index %d", i)
		}
	}
	return nil
}

func measure(cases []ScoreCase, cutoffs Thresholds) Calibration {
	result := Calibration{Thresholds: cutoffs}
	correct := 0
	for _, item := range cases {
		predicted := cutoffs.Classify(item.Score)
		result.Confusion[item.Expected][predicted]++
		if predicted == item.Expected {
			correct++
		}
	}
	result.Accuracy = float64(correct) / float64(len(cases))
	return result
}
