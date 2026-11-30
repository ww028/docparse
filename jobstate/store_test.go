package jobstate

import (
	"errors"
	"testing"
)

func TestRestoreRetryAndIgnoreStaleWorker(t *testing.T) {
	s, err := Open(nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, created, err := s.Create("import", 10); err != nil || !created {
		t.Fatalf("create: %v, %v", created, err)
	}
	if _, created, err := s.Create("import", 10); err != nil || created {
		t.Fatalf("idempotent create: %v, %v", created, err)
	}
	old, err := s.Start("import")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Progress(old.ID, old.Attempt, 4); err != nil {
		t.Fatal(err)
	}
	s, err = Open(s.Snapshot())
	if err != nil {
		t.Fatal(err)
	}
	resumed, events, unsubscribe, err := s.Watch(old.ID)
	if err != nil || resumed.State != Interrupted || resumed.Done != 4 {
		t.Fatalf("restore: %+v, %v", resumed, err)
	}
	defer unsubscribe()
	if _, err := s.Retry(old.ID); err != nil {
		t.Fatal(err)
	}
	active, err := s.Start(old.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Finish(old.ID, old.Attempt, Succeeded); !errors.Is(err, ErrStaleAttempt) {
		t.Fatalf("stale worker finalized new attempt: %v", err)
	}
	if _, err := s.Cancel(old.ID); err != nil {
		t.Fatal(err)
	}
	if latest := <-events; latest.State != Canceled || latest.Attempt != active.Attempt || latest.Done != 0 {
		t.Fatalf("watcher did not receive the latest terminal state: %+v", latest)
	}
	if _, err := s.Progress(active.ID, active.Attempt, 1); !errors.Is(err, ErrStaleAttempt) {
		t.Fatalf("canceled worker updated progress: %v", err)
	}
}
