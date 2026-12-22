package mediastore

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"path"
	"regexp"
	"strings"
)

var (
	ErrInvalidKey        = errors.New("invalid media storage key")
	ErrNotFound          = errors.New("media object not found")
	ErrUnsupportedMedia  = errors.New("unsupported media type or corrupted file header")
	ErrFileTooLarge      = errors.New("media file exceeds allowed size limit")
	ErrUnsafeSVG         = errors.New("svg contains disallowed active script or event handler")
)

type MediaType string

const (
	MediaTypeImage    MediaType = "IMAGE"
	MediaTypeVideo    MediaType = "VIDEO"
	MediaTypeIcon     MediaType = "ICON"
	MediaTypeDocument MediaType = "DOCUMENT"
)

const (
	MaxImageBytes    = 10 << 20 // 10 MiB
	MaxIconBytes     = 2 << 20  // 2 MiB
	MaxVideoBytes    = 50 << 20 // 50 MiB
	MaxDocumentBytes = 10 << 20 // 10 MiB
)

// ObjectStore abstracts local filesystem (dev) and Cloudflare R2 / S3-compatible buckets (prod).
type ObjectStore interface {
	Put(ctx context.Context, key string, contentType string, data []byte) error
	Move(ctx context.Context, srcKey, dstKey string) error
	Open(ctx context.Context, key string) (io.ReadCloser, error)
	Delete(ctx context.Context, key string) error
}

// CleanKey enforces strict relative keys under tmp/ or perm/ with zero path traversal.
func CleanKey(raw string) (string, error) {
	k := strings.TrimSpace(raw)
	if k == "" || strings.ContainsAny(k, "\\\x00\r\n") {
		return "", ErrInvalidKey
	}
	if strings.HasPrefix(k, "/") || strings.Contains(k, "://") {
		return "", ErrInvalidKey
	}
	cleaned := path.Clean(k)
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") || cleaned != k {
		return "", ErrInvalidKey
	}
	if !strings.HasPrefix(cleaned, "tmp/") && !strings.HasPrefix(cleaned, "perm/") {
		return "", ErrInvalidKey
	}
	return cleaned, nil
}

// BuildTempKey builds tmp/{site}/{yyyy}/{mm}/{id}.{ext}.
func BuildTempKey(siteCode string, year int, month int, idStr string, ext string) string {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site == "" {
		site = "GLOBAL"
	}
	return fmt.Sprintf("tmp/%s/%04d/%02d/%s.%s", site, year, month, idStr, strings.TrimPrefix(ext, "."))
}

// PromoteKey converts a tmp/... key to its canonical perm/... key.
func PromoteKey(tmpKey string) (string, error) {
	cleaned, err := CleanKey(tmpKey)
	if err != nil {
		return "", err
	}
	if !strings.HasPrefix(cleaned, "tmp/") {
		return "", ErrInvalidKey
	}
	return "perm/" + strings.TrimPrefix(cleaned, "tmp/"), nil
}

// ResolvePublicURL builds the browser-ready URL from PUBLIC_MEDIA_BASE_URL + relative perm/... key.
func ResolvePublicURL(publicBaseURL, relKey string) string {
	k := strings.TrimSpace(relKey)
	if k == "" {
		return ""
	}
	if strings.HasPrefix(k, "http://") || strings.HasPrefix(k, "https://") || strings.HasPrefix(k, "/") {
		return k
	}
	base := strings.TrimRight(strings.TrimSpace(publicBaseURL), "/")
	if base == "" {
		return "/api/v1/public/media/" + k
	}
	return base + "/" + k
}

type DetectedMedia struct {
	MediaType MediaType
	MimeType  string
	Ext       string
	ByteSize  int
	SHA256    string
	Meta      map[string]any
}

var (
	reUnsafeSVGTag  = regexp.MustCompile(`(?i)<\s*(?:script|foreignobject|iframe|object|embed)\b`)
	reUnsafeSVGAttr = regexp.MustCompile(`(?i)\bon[a-z]+\s*=|javascript\s*:|data\s*:\s*text/html`)
)

// ValidateAndSniff validates magic bytes, enforces type-specific size caps, and rejects unsafe SVGs.
func ValidateAndSniff(filename string, data []byte) (DetectedMedia, error) {
	if len(data) == 0 {
		return DetectedMedia{}, ErrUnsupportedMedia
	}

	var mt MediaType
	var mimeType, ext string

	switch {
	case len(data) >= 8 && bytes.Equal(data[:8], []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a}):
		mt, mimeType, ext = MediaTypeImage, "image/png", "png"
	case len(data) >= 3 && data[0] == 0xff && data[1] == 0xd8 && data[2] == 0xff:
		mt, mimeType, ext = MediaTypeImage, "image/jpeg", "jpg"
	case len(data) >= 12 && bytes.Equal(data[:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")):
		mt, mimeType, ext = MediaTypeImage, "image/webp", "webp"
	case len(data) >= 6 && (bytes.Equal(data[:6], []byte("GIF87a")) || bytes.Equal(data[:6], []byte("GIF89a"))):
		mt, mimeType, ext = MediaTypeImage, "image/gif", "gif"
	case len(data) >= 12 && bytes.Equal(data[4:8], []byte("ftyp")) && (bytes.Contains(data[8:min(len(data), 24)], []byte("avif")) || bytes.Contains(data[8:min(len(data), 24)], []byte("avis"))):
		mt, mimeType, ext = MediaTypeImage, "image/avif", "avif"
	case len(data) >= 4 && data[0] == 0x00 && data[1] == 0x00 && data[2] == 0x01 && data[3] == 0x00:
		mt, mimeType, ext = MediaTypeIcon, "image/x-icon", "ico"
	case len(data) >= 12 && bytes.Equal(data[4:8], []byte("ftyp")):
		mt, mimeType, ext = MediaTypeVideo, "video/mp4", "mp4"
	case len(data) >= 4 && data[0] == 0x1a && data[1] == 0x45 && data[2] == 0xdf && data[3] == 0xa3:
		mt, mimeType, ext = MediaTypeVideo, "video/webm", "webm"
	case isSVGPayload(filename, data):
		if reUnsafeSVGTag.Match(data) || reUnsafeSVGAttr.Match(data) {
			return DetectedMedia{}, ErrUnsafeSVG
		}
		mt, mimeType, ext = MediaTypeIcon, "image/svg+xml", "svg"
	case len(data) >= 5 && bytes.Equal(data[:5], []byte("%PDF-")):
		mt, mimeType, ext = MediaTypeDocument, "application/pdf", "pdf"
	default:
		return DetectedMedia{}, ErrUnsupportedMedia
	}

	limit := MaxImageBytes
	switch mt {
	case MediaTypeIcon:
		limit = MaxIconBytes
	case MediaTypeVideo:
		limit = MaxVideoBytes
	case MediaTypeDocument:
		limit = MaxDocumentBytes
	}
	if len(data) > limit {
		return DetectedMedia{}, ErrFileTooLarge
	}

	meta := map[string]any{}
	if mt == MediaTypeImage && (ext == "png" || ext == "jpg" || ext == "gif") {
		if cfg, _, err := image.DecodeConfig(bytes.NewReader(data)); err == nil && cfg.Width > 0 && cfg.Height > 0 {
			meta["width"] = cfg.Width
			meta["height"] = cfg.Height
		}
	}

	sum := sha256.Sum256(data)
	return DetectedMedia{
		MediaType: mt,
		MimeType:  mimeType,
		Ext:       ext,
		ByteSize:  len(data),
		SHA256:    hex.EncodeToString(sum[:]),
		Meta:      meta,
	}, nil
}

func isSVGPayload(filename string, data []byte) bool {
	head := strings.TrimSpace(string(data[:min(len(data), 512)]))
	lower := strings.ToLower(head)
	if strings.HasPrefix(lower, "<svg") || (strings.HasPrefix(lower, "<?xml") && strings.Contains(lower, "<svg")) {
		return true
	}
	if strings.HasSuffix(strings.ToLower(strings.TrimSpace(filename)), ".svg") && strings.Contains(lower, "<svg") {
		return true
	}
	return false
}
