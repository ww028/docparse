// Package jobstate manages observable job lifecycles without running a queue.
package jobstate

import (
	"errors"
	"slices"
	"strings"
	"sync"
)

type State string

const (
	Queued      State = "queued"
	Running     State = "running"
	Succeeded   State = "succeeded"
	Failed      State = "failed"
	Canceled    State = "canceled"
	Interrupted State = "interrupted"
)

var (
	ErrNotFound          = errors.New("jobstate: job not found")
	ErrInvalidTransition = errors.New("jobstate: invalid state transition")
	ErrStaleAttempt      = errors.New("jobstate: attempt is no longer active")
	ErrInvalidProgress   = errors.New("jobstate: invalid progress")
	ErrConflict          = errors.New("jobstate: job ID already used with a different total")
)

type Job struct {
	ID      string `json:"id"`
	State   State  `json:"state"`
	Attempt uint64 `json:"attempt"`
	Done    int    `json:"done"`
	Total   int    `json:"total"`
}

type Store struct {
	mu       sync.Mutex
	jobs     map[string]Job
	watchers map[string]map[chan Job]struct{}
}

// Open restores previously captured records. Jobs active when the snapshot
// was taken become Interrupted; this store does not run or restart workers.
func Open(records []Job) (*Store, error) {
	s := &Store{jobs: make(map[string]Job, len(records)), watchers: make(map[string]map[chan Job]struct{})}
	for _, job := range records {
		if !valid(job) {
			return nil, errors.New("jobstate: invalid snapshot record")
		}
		if _, found := s.jobs[job.ID]; found {
			return nil, errors.New("jobstate: duplicate ID in snapshot")
		}
		if job.State == Running {
			job.State = Interrupted
		}
		s.jobs[job.ID] = job
	}
	return s, nil
}

func valid(job Job) bool {
	if strings.TrimSpace(job.ID) == "" || job.Done < 0 || job.Total < job.Done {
		return false
	}
	switch job.State {
	case Queued:
		return job.Done == 0
	case Running, Failed, Interrupted:
		return job.Attempt > 0
	case Succeeded:
		return job.Attempt > 0 && job.Done == job.Total
	case Canceled:
		return job.Attempt > 0 || job.Done == 0
	default:
		return false
	}
}

// Create is idempotent for the same stable ID and total. Namespace IDs
// before calling Store when multiple users share a process.
func (s *Store) Create(id string, total int) (Job, bool, error) {
	if strings.TrimSpace(id) == "" || total < 0 {
		return Job{}, false, errors.New("jobstate: expected an ID and nonnegative total")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if current, ok := s.jobs[id]; ok {
		if current.Total != total {
			return Job{}, false, ErrConflict
		}
		return current, false, nil
	}
	job := Job{ID: id, Total: total, State: Queued}
	s.jobs[id] = job
	return job, true, nil
}

func (s *Store) Get(id string) (Job, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	job, ok := s.jobs[id]
	return job, ok
}

func (s *Store) Start(id string) (Job, error) {
	return s.change(id, func(job *Job) error {
		if job.State != Queued || job.Attempt == ^uint64(0) {
			return ErrInvalidTransition
		}
		job.State = Running
		job.Attempt++
		return nil
	})
}

func (s *Store) Progress(id string, attempt uint64, done int) (Job, error) {
	return s.change(id, func(job *Job) error {
		if job.State != Running || job.Attempt != attempt {
			return ErrStaleAttempt
		}
		if done < job.Done || done > job.Total {
			return ErrInvalidProgress
		}
		job.Done = done
		return nil
	})
}

func (s *Store) Finish(id string, attempt uint64, result State) (Job, error) {
	return s.change(id, func(job *Job) error {
		if job.State != Running || job.Attempt != attempt {
			return ErrStaleAttempt
		}
		if result != Succeeded && result != Failed {
			return ErrInvalidTransition
		}
		job.State = result
		if result == Succeeded {
			job.Done = job.Total
		}
		return nil
	})
}

func (s *Store) Cancel(id string) (Job, error) {
	return s.change(id, func(job *Job) error {
		if job.State != Queued && job.State != Running {
			return ErrInvalidTransition
		}
		job.State = Canceled
		return nil
	})
}

func (s *Store) Retry(id string) (Job, error) {
	return s.change(id, func(job *Job) error {
		if job.State != Interrupted && job.State != Failed && job.State != Canceled {
			return ErrInvalidTransition
		}
		job.State, job.Done = Queued, 0
		return nil
	})
}

// Snapshot returns independent value records, ordered by ID. The caller is
// responsible for saving them and for any durability guarantees.
func (s *Store) Snapshot() []Job {
	s.mu.Lock()
	defer s.mu.Unlock()
	records := make([]Job, 0, len(s.jobs))
	for _, job := range s.jobs {
		records = append(records, job)
	}
	slices.SortFunc(records, func(a, b Job) int { return strings.Compare(a.ID, b.ID) })
	return records
}

// Watch returns the current value and later changes. Slow watchers receive
// the latest unread value rather than every intermediate progress update.
func (s *Store) Watch(id string) (Job, <-chan Job, func(), error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, ok := s.jobs[id]
	if !ok {
		return Job{}, nil, nil, ErrNotFound
	}
	ch := make(chan Job, 1)
	if s.watchers[id] == nil {
		s.watchers[id] = make(map[chan Job]struct{})
	}
	s.watchers[id][ch] = struct{}{}
	return current, ch, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if _, ok := s.watchers[id][ch]; !ok {
			return
		}
		delete(s.watchers[id], ch)
		if len(s.watchers[id]) == 0 {
			delete(s.watchers, id)
		}
		close(ch)
	}, nil
}

func (s *Store) change(id string, update func(*Job) error) (Job, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	job, ok := s.jobs[id]
	if !ok {
		return Job{}, ErrNotFound
	}
	if err := update(&job); err != nil {
		return Job{}, err
	}
	s.jobs[id] = job
	for ch := range s.watchers[id] {
		select {
		case <-ch:
		default:
		}
		ch <- job
	}
	return job, nil
}
