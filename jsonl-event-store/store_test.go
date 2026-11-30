package jsonlevents

import (
	"testing"
	"time"
)

func TestRecentAndRetentionAcrossReopen(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir, 2)
	if err != nil {
		t.Fatal(err)
	}
	day := time.Date(2024, 6, 10, 3, 0, 0, 0, time.FixedZone("local", 8*3600))
	if err := store.Append(day.AddDate(0, 0, -2), "expired"); err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"first", "second", "third"} {
		if err := store.Append(day, value); err != nil {
			t.Fatal(err)
		}
	}
	store, err = Open(dir, 2)
	if err != nil {
		t.Fatal(err)
	}
	n, err := store.Prune(day)
	if err != nil || n != 1 {
		t.Fatalf("prune = %d, %v", n, err)
	}
	got, truncated, err := store.Recent(day.UTC(), 2)
	if err != nil || !truncated || len(got) != 2 || string(got[0]) != `"second"` || string(got[1]) != `"third"` {
		t.Fatalf("recent = %s, %v, %v", got, truncated, err)
	}
}
