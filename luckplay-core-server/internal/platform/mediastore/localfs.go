package mediastore

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// LocalFSStore stores media objects on local disk (Windows/Linux dev) under a fixed root directory.
// Production deployments swap this for an S3-compatible Cloudflare R2 implementation of ObjectStore.
type LocalFSStore struct {
	rootDir string
}

func NewLocalFSStore(rootDir string) (*LocalFSStore, error) {
	dir := strings.TrimSpace(rootDir)
	if dir == "" {
		dir = "./data/media"
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return nil, err
	}
	return &LocalFSStore{rootDir: abs}, nil
}

func (s *LocalFSStore) fullPath(key string) (string, error) {
	cleaned, err := CleanKey(key)
	if err != nil {
		return "", err
	}
	joined := filepath.Join(s.rootDir, filepath.FromSlash(cleaned))
	rel, err := filepath.Rel(s.rootDir, joined)
	if err != nil || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
		return "", ErrInvalidKey
	}
	return joined, nil
}

func (s *LocalFSStore) Put(_ context.Context, key string, _ string, data []byte) error {
	dst, err := s.fullPath(key)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	tmpFile, err := os.CreateTemp(filepath.Dir(dst), ".upload-*")
	if err != nil {
		return err
	}
	tmpPath := tmpFile.Name()
	if _, err := tmpFile.Write(data); err != nil {
		_ = tmpFile.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmpFile.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, dst); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

func (s *LocalFSStore) Move(_ context.Context, srcKey, dstKey string) error {
	src, err := s.fullPath(srcKey)
	if err != nil {
		return err
	}
	dst, err := s.fullPath(dstKey)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	if err := os.Rename(src, dst); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			// Idempotent: if destination already exists, treat move as already completed
			if _, statErr := os.Stat(dst); statErr == nil {
				return nil
			}
			return ErrNotFound
		}
		// Fallback copy + remove across volumes
		in, openErr := os.Open(src)
		if openErr != nil {
			return err
		}
		defer func() { _ = in.Close() }()
		raw, readErr := io.ReadAll(in)
		if readErr != nil {
			return readErr
		}
		if putErr := s.Put(context.Background(), dstKey, "", raw); putErr != nil {
			return putErr
		}
		_ = os.Remove(src)
	}
	return nil
}

func (s *LocalFSStore) Open(_ context.Context, key string) (io.ReadCloser, error) {
	p, err := s.fullPath(key)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return f, nil
}

func (s *LocalFSStore) Delete(_ context.Context, key string) error {
	p, err := s.fullPath(key)
	if err != nil {
		return err
	}
	err = os.Remove(p)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}
