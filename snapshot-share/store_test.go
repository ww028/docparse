package snapshotshare

import (
	"errors"
	"testing"
	"time"
)

func TestReadFrozenSnapshotRevokeAndExpire(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	store, err := Open(dir, Options{TTL: time.Hour, Now: func() time.Time { return now }})
	if err != nil {
		t.Fatal(err)
	}
	payload := map[string]string{"title": "first"}
	ref, err := store.Create("owner", payload)
	if err != nil {
		t.Fatal(err)
	}
	payload["title"] = "changed"
	got, err := store.Read(ref)
	if err != nil || string(got.Data) != `{"title":"first"}` {
		t.Fatalf("snapshot changed: %s, %v", got.Data, err)
	}
	if err := store.Revoke("another", ref); !errors.Is(err, ErrNotFound) {
		t.Fatalf("wrong owner revoked snapshot: %v", err)
	}
	if err := store.Revoke("owner", ref); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Read(ref); !errors.Is(err, ErrNotFound) {
		t.Fatalf("revoked snapshot visible: %v", err)
	}
	second, err := store.Create("owner", payload)
	if err != nil {
		t.Fatal(err)
	}
	store, err = Open(dir, Options{Now: func() time.Time { return now }})
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Hour)
	if _, err := store.Read(second); !errors.Is(err, ErrNotFound) {
		t.Fatalf("stored expiry changed after reopen: %v", err)
	}
	if n, err := store.Prune(); err != nil || n != 1 {
		t.Fatalf("prune: %d, %v", n, err)
	}
}
