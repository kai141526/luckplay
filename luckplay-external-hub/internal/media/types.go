package media

import "context"

const (
	MaxInputImageBytes = 10 << 20 // 10 MiB decoded binary cap
	MaxImageDimension  = 8192     // Guard against decompression bombs
	MaxImagePixels     = 33_554_432
	BackendPureGo      = "purego-inmemory-v1"
)

// MaskRect specifies a rectangular region to redact with an opaque fill.
// Either permille coordinates (0..1000, pure integer) or pixel coordinates may be provided.
type MaskRect struct {
	XPermille int `json:"x_permille,omitempty"`
	YPermille int `json:"y_permille,omitempty"`
	WPermille int `json:"w_permille,omitempty"`
	HPermille int `json:"h_permille,omitempty"`

	XPx int `json:"x_px,omitempty"`
	YPx int `json:"y_px,omitempty"`
	WPx int `json:"w_px,omitempty"`
	HPx int `json:"h_px,omitempty"`
}

type RedactRequest struct {
	ImageBase64  string     `json:"image_base64"`
	OutputFormat string     `json:"output_format,omitempty"` // "jpeg" | "png" (defaults to source format)
	Grader       string     `json:"grader,omitempty"`        // "PSA" | "BGS" | "CGC" | "SGC" | "TAG" | "ARS" | "RAW"
	MaskRects    []MaskRect `json:"mask_rects,omitempty"`
	MaskColorHex string     `json:"mask_color_hex,omitempty"` // Default "#111827"
}

type RedactResponse struct {
	ImageBase64   string `json:"image_base64"`
	MimeType      string `json:"mime_type"`
	Width         int    `json:"width"`
	Height        int    `json:"height"`
	ByteSize      int    `json:"byte_size"`
	SHA256        string `json:"sha256"`
	EXIFStripped  bool   `json:"exif_stripped"`
	MaskedRegions int    `json:"masked_regions"`
	Backend       string `json:"backend"`
}

// ImageRedactor abstracts the Zone 3 in-memory metadata-stripping & cert/barcode masking engine.
// The default PureGoRedactor runs identically on Windows & Linux with zero CGO; Linux containers
// may optionally register a libvips CGO backend implementing this same interface without changing callers.
type ImageRedactor interface {
	Redact(ctx context.Context, req RedactRequest) (RedactResponse, error)
}
