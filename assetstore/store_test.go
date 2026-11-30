package assetstore

import (
	"errors"
	"testing"
	"time"
)

func TestDedupQuotaNamespaceAndExpiry(t *testing.T) {
	now := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	dir := t.TempDir()
	opts := Options{IdleTTL: time.Hour, MaxNamespaceBytes: 5, MaxTotalBytes: 8, Now: func() time.Time { return now }}
	store, err := Open(dir, opts)
	if err != nil {
		t.Fatal(err)
	}
	id, duplicate, err := store.Put("one", []byte("abcde"))
	if err != nil || duplicate {
		t.Fatalf("put: %q, %v, %v", id, duplicate, err)
	}
	now = now.Add(30 * time.Minute)
	if got, duplicate, err := store.Put("one", []byte("abcde")); err != nil || !duplicate || got != id {
		t.Fatalf("dedup: %q, %v, %v", got, duplicate, err)
	}
	if _, err := store.Get("two", id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cross-namespace lookup: %v", err)
	}
	for _, input := range []struct{ namespace, data string }{{"one", "1"}, {"two", "more"}} {
		if _, _, err := store.Put(input.namespace, []byte(input.data)); !errors.Is(err, ErrQuota) {
			t.Fatalf("quota not enforced: %v", err)
		}
	}
	store, err = Open(dir, opts)
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(30 * time.Minute)
	if data, err := store.Get("one", id); err != nil || string(data) != "abcde" {
		t.Fatalf("renewed asset after reopen: %q, %v", data, err)
	}
	now = now.Add(30 * time.Minute)
	if n, err := store.Sweep(); err != nil || n != 1 {
		t.Fatalf("sweep: %d, %v", n, err)
	}
	if _, err := store.Get("one", id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expired asset still exists: %v", err)
	}
}
