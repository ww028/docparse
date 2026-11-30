// Package assetstore stores content-addressed blobs in a single application directory.
package assetstore

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"
)

var (
	ErrNotFound = errors.New("assetstore: asset not found")
	ErrQuota    = errors.New("assetstore: storage quota reached")
	ErrTooLarge = errors.New("assetstore: asset exceeds size limit")
)

type Options struct {
	MaxObjectBytes    int64 // Zero uses 20 MiB.
	MaxNamespaceBytes int64 // Zero means unlimited.
	MaxTotalBytes     int64 // Zero means unlimited.
	IdleTTL           time.Duration
	Now               func() time.Time
}

type Store struct {
	dir  string
	opts Options
	mu   sync.Mutex
}

// Open requires a dedicated directory trusted by the application. Use one
// store per directory; concurrent processes are not supported.
func Open(dir string, opts Options) (*Store, error) {
	if dir == "" || opts.MaxObjectBytes < 0 || opts.MaxNamespaceBytes < 0 || opts.MaxTotalBytes < 0 || opts.IdleTTL < 0 {
		return nil, errors.New("assetstore: invalid directory or limits")
	}
	if opts.MaxObjectBytes == 0 {
		opts.MaxObjectBytes = 20 << 20
	}
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, err
	}
	return &Store{dir: dir, opts: opts}, nil
}

func digest(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func validID(id string) bool {
	if len(id) != sha256.Size*2 {
		return false
	}
	for _, ch := range id {
		if !(ch >= '0' && ch <= '9' || ch >= 'a' && ch <= 'f') {
			return false
		}
	}
	return true
}

func (s *Store) expired(info os.FileInfo, now time.Time) bool {
	return s.opts.IdleTTL > 0 && now.Sub(info.ModTime()) >= s.opts.IdleTTL
}

// Put writes a blob atomically or renews an existing same-content blob in
// the given namespace. The byte slice is not kept after the call.
func (s *Store) Put(namespace string, data []byte) (id string, duplicate bool, err error) {
	if namespace == "" {
		return "", false, errors.New("assetstore: namespace is required")
	}
	size := int64(len(data))
	if size > s.opts.MaxObjectBytes {
		return "", false, ErrTooLarge
	}
	owner, id := digest([]byte(namespace)), digest(data)
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.opts.Now()
	own, total, _, err := s.scan(owner, now)
	if err != nil {
		return "", false, err
	}
	path := filepath.Join(s.dir, owner, id)
	info, err := os.Lstat(path)
	if err == nil && info.Mode().IsRegular() {
		if err := os.Chtimes(path, now, now); err != nil {
			return "", false, err
		}
		return id, true, nil
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", false, err
	}
	if err == nil {
		return "", false, errors.New("assetstore: destination is not a regular file")
	}
	if over(s.opts.MaxNamespaceBytes, own, size) || over(s.opts.MaxTotalBytes, total, size) {
		return "", false, ErrQuota
	}
	parent := filepath.Dir(path)
	if err := os.MkdirAll(parent, 0o750); err != nil {
		return "", false, err
	}
	tmp, err := os.CreateTemp(parent, ".asset-*")
	if err != nil {
		return "", false, err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err := errors.Join(err, tmp.Close()); err != nil {
		return "", false, err
	}
	if err := os.Chtimes(tmp.Name(), now, now); err != nil {
		return "", false, err
	}
	return id, false, os.Rename(tmp.Name(), path)
}

func over(limit, used, size int64) bool { return limit > 0 && size > limit-used }

// Get reads a blob without renewing it. The namespace must be established by
// the caller; the content ID is not an authorization token.
func (s *Store) Get(namespace, id string) ([]byte, error) {
	if namespace == "" || !validID(id) {
		return nil, ErrNotFound
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	path := filepath.Join(s.dir, digest([]byte(namespace)), id)
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || s.expired(info, s.opts.Now()) {
		return nil, ErrNotFound
	}
	if info.Size() > s.opts.MaxObjectBytes {
		return nil, ErrTooLarge
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return io.ReadAll(io.LimitReader(file, info.Size()))
}

// Delete removes an asset in the specified namespace.
func (s *Store) Delete(namespace, id string) error {
	if namespace == "" || !validID(id) {
		return ErrNotFound
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	path := filepath.Join(s.dir, digest([]byte(namespace)), id)
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) || (err == nil && !info.Mode().IsRegular()) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	return os.Remove(path)
}

// Sweep removes expired assets and returns the number removed.
func (s *Store) Sweep() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _, n, err := s.scan("", s.opts.Now())
	return n, err
}

func (s *Store) scan(owner string, now time.Time) (own, total int64, removed int, err error) {
	dirs, err := os.ReadDir(s.dir)
	if err != nil {
		return 0, 0, 0, err
	}
	for _, dir := range dirs {
		if !dir.IsDir() || !validID(dir.Name()) {
			continue
		}
		path := filepath.Join(s.dir, dir.Name())
		files, err := os.ReadDir(path)
		if err != nil {
			return own, total, removed, err
		}
		for _, file := range files {
			if !file.Type().IsRegular() || !validID(file.Name()) {
				continue
			}
			info, err := file.Info()
			if err != nil {
				return own, total, removed, err
			}
			if s.expired(info, now) {
				if err := os.Remove(filepath.Join(path, file.Name())); err != nil {
					return own, total, removed, err
				}
				removed++
				continue
			}
			total += info.Size()
			if dir.Name() == owner {
				own += info.Size()
			}
		}
	}
	return own, total, removed, nil
}
