// Package jsonlevents keeps single-process event logs in daily UTC JSONL files.
package jsonlevents

import (
	"bufio"
	"bytes"
	"container/list"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const dayLayout = "2006-01-02"
const MaxEventBytes = 1 << 20
const MaxRecentEvents = 20000
const MaxRecentBytes = 16 << 20

var ErrEventTooLarge = errors.New("jsonlevents: event exceeds 1 MiB")
var ErrInvalidEvent = errors.New("jsonlevents: invalid JSON event")

type Store struct {
	dir  string
	days int
	mu   sync.Mutex
}

// Open opens an application-owned directory. A zero retentionDays disables
// pruning. Do not share a directory between Store instances or processes.
func Open(dir string, retentionDays int) (*Store, error) {
	if dir == "" || retentionDays < 0 {
		return nil, errors.New("jsonlevents: a directory and nonnegative retention are required")
	}
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, err
	}
	return &Store{dir: dir, days: retentionDays}, nil
}

func dayKey(at time.Time) string { return at.UTC().Format(dayLayout) }

func (s *Store) path(at time.Time) string { return filepath.Join(s.dir, dayKey(at)+".jsonl") }

// Append writes one JSON value to the file for at's UTC day.
func (s *Store) Append(at time.Time, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if len(data) > MaxEventBytes {
		return ErrEventTooLarge
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	file, err := os.OpenFile(s.path(at), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o640)
	if err != nil {
		return err
	}
	_, err = file.Write(append(data, '\n'))
	return errors.Join(err, file.Close())
}

// Recent returns a day's most recent records in write order. It retains at
// most limit events and MaxRecentBytes of encoded JSON. An absent day is empty.
func (s *Store) Recent(day time.Time, limit int) ([]json.RawMessage, bool, error) {
	if limit <= 0 || limit > MaxRecentEvents {
		return nil, false, errors.New("jsonlevents: invalid event limit")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	file, err := os.Open(s.path(day))
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	defer file.Close()
	var tail list.List
	var used int
	var truncated bool
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 32<<10), MaxEventBytes+2)
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		if len(line) > MaxEventBytes {
			return nil, false, ErrEventTooLarge
		}
		if !json.Valid(line) {
			return nil, false, ErrInvalidEvent
		}
		for tail.Len() >= limit || used+len(line) > MaxRecentBytes {
			used -= len(tail.Remove(tail.Front()).(json.RawMessage))
			truncated = true
		}
		tail.PushBack(json.RawMessage(bytes.Clone(line)))
		used += len(line)
	}
	if err := scanner.Err(); err != nil {
		return nil, false, err
	}
	out := make([]json.RawMessage, 0, tail.Len())
	for e := tail.Front(); e != nil; e = e.Next() {
		out = append(out, e.Value.(json.RawMessage))
	}
	return out, truncated, nil
}

// Prune keeps today and the preceding retentionDays-1 UTC days. Non-matching
// filenames are ignored. Call this on the application's maintenance schedule.
func (s *Store) Prune(now time.Time) (int, error) {
	if s.days == 0 {
		return 0, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return 0, err
	}
	cutoff := dayKey(now.UTC().AddDate(0, 0, 1-s.days))
	n := 0
	for _, entry := range entries {
		if !entry.Type().IsRegular() || filepath.Ext(entry.Name()) != ".jsonl" {
			continue
		}
		day := entry.Name()[:len(entry.Name())-len(".jsonl")]
		if _, err := time.Parse(dayLayout, day); err != nil || day >= cutoff {
			continue
		}
		if err := os.Remove(filepath.Join(s.dir, entry.Name())); err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}
