// Package snapshotshare stores immutable JSON snapshots with opaque references.
package snapshotshare

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var (
	ErrNotFound = errors.New("snapshotshare: snapshot not found")
	ErrTooLarge = errors.New("snapshotshare: snapshot exceeds size limit")
)

type Options struct {
	TTL      time.Duration // Zero disables expiry; the lifetime is fixed at creation.
	MaxBytes int64         // Encoded record limit; zero uses 2 MiB.
	Now      func() time.Time
}

// Snapshot omits the internal owner used to authorize revocation.
type Snapshot struct {
	CreatedAt time.Time       `json:"createdAt"`
	ExpiresAt time.Time       `json:"expiresAt,omitzero"`
	Data      json.RawMessage `json:"data"`
}

type record struct {
	Snapshot
	Owner string `json:"owner"`
}

type Store struct {
	dir  string
	opts Options
	mu   sync.Mutex
}

// Open requires one store per trusted application directory.
func Open(dir string, opts Options) (*Store, error) {
	if dir == "" || opts.TTL < 0 || opts.MaxBytes < 0 || opts.MaxBytes > 1<<30 {
		return nil, errors.New("snapshotshare: invalid directory or limits")
	}
	if opts.MaxBytes == 0 {
		opts.MaxBytes = 2 << 20
	}
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, err
	}
	return &Store{dir: dir, opts: opts}, nil
}

func validToken(token string) bool {
	if len(token) != 32 {
		return false
	}
	decoded, err := base64.RawURLEncoding.Strict().DecodeString(token)
	return err == nil && len(decoded) == 24
}

func (s *Store) path(token string) string { return filepath.Join(s.dir, token+".json") }

// Create snapshots a value already approved for sharing. The returned
// reference gives its holder read access until expiration or revocation.
func (s *Store) Create(owner string, value any) (string, error) {
	if strings.TrimSpace(owner) == "" {
		return "", errors.New("snapshotshare: owner is required")
	}
	payload, err := json.Marshal(value)
	if err != nil {
		return "", err
	}
	at := s.opts.Now().UTC()
	entry := record{Snapshot: Snapshot{CreatedAt: at, Data: payload}, Owner: owner}
	if s.opts.TTL > 0 {
		entry.ExpiresAt = at.Add(s.opts.TTL)
	}
	data, err := json.Marshal(entry)
	if err != nil {
		return "", err
	}
	if int64(len(data)) > s.opts.MaxBytes {
		return "", ErrTooLarge
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var entropy [24]byte
	if _, err := rand.Read(entropy[:]); err != nil {
		return "", err
	}
	token := base64.RawURLEncoding.EncodeToString(entropy[:])
	if _, err := os.Lstat(s.path(token)); !errors.Is(err, fs.ErrNotExist) {
		if err != nil {
			return "", err
		}
		return "", errors.New("snapshotshare: duplicate reference")
	}
	tmp, err := os.CreateTemp(s.dir, ".snapshot-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err := errors.Join(err, tmp.Close()); err != nil {
		return "", err
	}
	if err := os.Rename(tmp.Name(), s.path(token)); err != nil {
		return "", err
	}
	return token, nil
}

func (s *Store) read(token string) (record, error) {
	if !validToken(token) {
		return record{}, ErrNotFound
	}
	path := s.path(token)
	info, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) || (err == nil && !info.Mode().IsRegular()) {
		return record{}, ErrNotFound
	}
	if err != nil {
		return record{}, err
	}
	file, err := os.Open(path)
	if err != nil {
		return record{}, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, s.opts.MaxBytes+1))
	if err != nil {
		return record{}, err
	}
	if int64(len(data)) > s.opts.MaxBytes {
		return record{}, ErrTooLarge
	}
	var entry record
	if err := json.Unmarshal(data, &entry); err != nil {
		return record{}, err
	}
	if entry.Owner == "" || entry.CreatedAt.IsZero() || len(entry.Data) == 0 {
		return record{}, errors.New("snapshotshare: incomplete record")
	}
	return entry, nil
}

func expired(entry record, now time.Time) bool {
	return !entry.ExpiresAt.IsZero() && !now.Before(entry.ExpiresAt)
}

// Read resolves a live reference without disclosing the owner.
func (s *Store) Read(token string) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry, err := s.read(token)
	if err != nil {
		return Snapshot{}, err
	}
	if expired(entry, s.opts.Now()) {
		return Snapshot{}, ErrNotFound
	}
	return entry.Snapshot, nil
}

// Revoke removes a snapshot of the supplied owner. Wrong ownership is
// deliberately indistinguishable from an absent reference.
func (s *Store) Revoke(owner, token string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry, err := s.read(token)
	if err != nil {
		return err
	}
	if entry.Owner != owner {
		return ErrNotFound
	}
	return os.Remove(s.path(token))
}

// Prune removes expired snapshots in the dedicated directory.
func (s *Store) Prune() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.opts.Now()
	files, err := os.ReadDir(s.dir)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, file := range files {
		token, ok := strings.CutSuffix(file.Name(), ".json")
		if !ok || !file.Type().IsRegular() || !validToken(token) {
			continue
		}
		entry, err := s.read(token)
		if err != nil {
			return n, err
		}
		if expired(entry, now) {
			if err := os.Remove(s.path(token)); err != nil {
				return n, err
			}
			n++
		}
	}
	return n, nil
}
