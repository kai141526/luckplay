package media

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"strconv"
	"strings"
)

var (
	ErrInvalidImage   = errors.New("media: invalid or unsupported image")
	ErrImageTooLarge  = errors.New("media: image exceeds safety limits")
	ErrInvalidRequest = errors.New("media: invalid redact request")
)

// PureGoRedactor performs 100% in-memory image decoding, full EXIF/GPS/IPTC/XMP stripping,
// opaque cert-number & barcode region masking, and clean re-encoding with zero disk I/O.
type PureGoRedactor struct{}

func NewPureGoRedactor() *PureGoRedactor {
	return &PureGoRedactor{}
}

// GraderMaskTemplates defines canonical permille (0..1000) bounding boxes covering
// certification numbers and 1D/2D barcodes on graded card slabs.
func GraderMaskTemplates(grader string) []MaskRect {
	switch strings.ToUpper(strings.TrimSpace(grader)) {
	case "PSA":
		// PSA red/white top label: cert number (lower-right of label) + barcode band (bottom strip of label)
		return []MaskRect{
			{XPermille: 520, YPermille: 70, WPermille: 420, HPermille: 80},
			{XPermille: 80, YPermille: 135, WPermille: 840, HPermille: 75},
		}
	case "BGS":
		// BGS metallic top label: serial/cert number on lower-left + barcode on back/top strip
		return []MaskRect{
			{XPermille: 70, YPermille: 120, WPermille: 450, HPermille: 80},
			{XPermille: 520, YPermille: 120, WPermille: 410, HPermille: 80},
		}
	case "CGC":
		// CGC top label: cert number & barcode at bottom of label header
		return []MaskRect{
			{XPermille: 80, YPermille: 125, WPermille: 840, HPermille: 85},
		}
	case "SGC":
		// SGC tuxedo label: cert number & barcode in header lower band
		return []MaskRect{
			{XPermille: 80, YPermille: 125, WPermille: 840, HPermille: 85},
		}
	case "TAG", "ARS":
		// TAG / ARS transparent/bottom-or-top serial & QR bands
		return []MaskRect{
			{XPermille: 80, YPermille: 115, WPermille: 840, HPermille: 90},
			{XPermille: 650, YPermille: 820, WPermille: 280, HPermille: 120},
		}
	default:
		return nil
	}
}

func parseMaskColor(hexStr string) (color.RGBA, error) {
	s := strings.TrimSpace(hexStr)
	if s == "" {
		return color.RGBA{R: 0x11, G: 0x18, B: 0x27, A: 0xFF}, nil
	}
	s = strings.TrimPrefix(s, "#")
	if len(s) != 6 {
		return color.RGBA{}, fmt.Errorf("%w: mask_color_hex must be #RRGGBB", ErrInvalidRequest)
	}
	r, err1 := strconv.ParseUint(s[0:2], 16, 8)
	g, err2 := strconv.ParseUint(s[2:4], 16, 8)
	b, err3 := strconv.ParseUint(s[4:6], 16, 8)
	if err1 != nil || err2 != nil || err3 != nil {
		return color.RGBA{}, fmt.Errorf("%w: invalid mask_color_hex", ErrInvalidRequest)
	}
	return color.RGBA{R: uint8(r), G: uint8(g), B: uint8(b), A: 0xFF}, nil
}

func resolveRect(r MaskRect, bounds image.Rectangle) (image.Rectangle, bool) {
	w := bounds.Dx()
	h := bounds.Dy()
	var x0, y0, x1, y1 int
	if r.WPx > 0 && r.HPx > 0 {
		x0 = bounds.Min.X + r.XPx
		y0 = bounds.Min.Y + r.YPx
		x1 = x0 + r.WPx
		y1 = y0 + r.HPx
	} else if r.WPermille > 0 && r.HPermille > 0 {
		x0 = bounds.Min.X + (w*r.XPermille)/1000
		y0 = bounds.Min.Y + (h*r.YPermille)/1000
		x1 = bounds.Min.X + (w*(r.XPermille+r.WPermille))/1000
		y1 = bounds.Min.Y + (h*(r.YPermille+r.HPermille))/1000
	} else {
		return image.Rectangle{}, false
	}
	rect := image.Rect(x0, y0, x1, y1).Intersect(bounds)
	return rect, !rect.Empty()
}

func (r *PureGoRedactor) Redact(ctx context.Context, req RedactRequest) (RedactResponse, error) {
	if err := ctx.Err(); err != nil {
		return RedactResponse{}, err
	}
	rawB64 := strings.TrimSpace(req.ImageBase64)
	if rawB64 == "" {
		return RedactResponse{}, fmt.Errorf("%w: image_base64 is required", ErrInvalidRequest)
	}
	if base64.StdEncoding.DecodedLen(len(rawB64)) > MaxInputImageBytes+1024 {
		return RedactResponse{}, fmt.Errorf("%w: exceeds %d bytes", ErrImageTooLarge, MaxInputImageBytes)
	}
	rawBytes, err := base64.StdEncoding.DecodeString(rawB64)
	if err != nil {
		return RedactResponse{}, fmt.Errorf("%w: invalid base64 payload", ErrInvalidRequest)
	}
	if len(rawBytes) == 0 || len(rawBytes) > MaxInputImageBytes {
		return RedactResponse{}, fmt.Errorf("%w: decoded size %d out of bounds", ErrImageTooLarge, len(rawBytes))
	}

	// Pre-flight dimension check before pixel allocation (decompression bomb guard)
	cfg, srcFormat, err := image.DecodeConfig(bytes.NewReader(rawBytes))
	if err != nil {
		return RedactResponse{}, fmt.Errorf("%w: %v", ErrInvalidImage, err)
	}
	if srcFormat != "jpeg" && srcFormat != "png" {
		return RedactResponse{}, fmt.Errorf("%w: unsupported format %q (allowed: jpeg, png)", ErrInvalidImage, srcFormat)
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > MaxImageDimension || cfg.Height > MaxImageDimension || int64(cfg.Width)*int64(cfg.Height) > MaxImagePixels {
		return RedactResponse{}, fmt.Errorf("%w: dimensions %dx%d exceed limits", ErrImageTooLarge, cfg.Width, cfg.Height)
	}

	maskColor, err := parseMaskColor(req.MaskColorHex)
	if err != nil {
		return RedactResponse{}, err
	}

	outFmt := strings.ToLower(strings.TrimSpace(req.OutputFormat))
	if outFmt == "" {
		outFmt = srcFormat
	}
	if outFmt == "jpg" {
		outFmt = "jpeg"
	}
	if outFmt != "jpeg" && outFmt != "png" {
		return RedactResponse{}, fmt.Errorf("%w: unsupported output_format %q", ErrInvalidRequest, req.OutputFormat)
	}

	// Full in-memory decode into clean RGBA canvas (drops 100% of EXIF/GPS/IPTC/XMP/COM/tEXt/eXIf)
	srcImg, _, err := image.Decode(bytes.NewReader(rawBytes))
	if err != nil {
		return RedactResponse{}, fmt.Errorf("%w: decode failed: %v", ErrInvalidImage, err)
	}
	bounds := srcImg.Bounds()
	canvas := image.NewRGBA(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
	draw.Draw(canvas, canvas.Bounds(), srcImg, bounds.Min, draw.Src)

	// Collect grader template rects + caller explicit rects
	allRects := make([]MaskRect, 0, len(req.MaskRects)+3)
	if tmpl := GraderMaskTemplates(req.Grader); len(tmpl) > 0 {
		allRects = append(allRects, tmpl...)
	}
	allRects = append(allRects, req.MaskRects...)

	maskedCount := 0
	fill := image.NewUniform(maskColor)
	for _, mr := range allRects {
		if rect, ok := resolveRect(mr, canvas.Bounds()); ok {
			draw.Draw(canvas, rect, fill, image.Point{}, draw.Src)
			maskedCount++
		}
	}

	// Pure in-memory re-encode (zero metadata chunks)
	var outBuf bytes.Buffer
	var mimeType string
	switch outFmt {
	case "jpeg":
		mimeType = "image/jpeg"
		if err := jpeg.Encode(&outBuf, canvas, &jpeg.Options{Quality: 90}); err != nil {
			return RedactResponse{}, fmt.Errorf("media: jpeg encode failed: %w", err)
		}
	case "png":
		mimeType = "image/png"
		enc := png.Encoder{CompressionLevel: png.DefaultCompression}
		if err := enc.Encode(&outBuf, canvas); err != nil {
			return RedactResponse{}, fmt.Errorf("media: png encode failed: %w", err)
		}
	}

	outBytes := outBuf.Bytes()
	if HasResidualMetadata(outBytes) {
		return RedactResponse{}, errors.New("media: residual metadata detected after redaction")
	}
	sum := sha256.Sum256(outBytes)

	return RedactResponse{
		ImageBase64:   base64.StdEncoding.EncodeToString(outBytes),
		MimeType:      mimeType,
		Width:         canvas.Bounds().Dx(),
		Height:        canvas.Bounds().Dy(),
		ByteSize:      len(outBytes),
		SHA256:        hex.EncodeToString(sum[:]),
		EXIFStripped:  true,
		MaskedRegions: maskedCount,
		Backend:       BackendPureGo,
	}, nil
}

// HasResidualMetadata inspects raw JPEG or PNG binary structure for any EXIF, GPS, XMP,
// COM, IPTC, eXIf, tEXt, zTXt, or iTXt metadata segments/chunks.
func HasResidualMetadata(data []byte) bool {
	if len(data) >= 4 && data[0] == 0xFF && data[1] == 0xD8 {
		// JPEG marker walk
		i := 2
		for i+1 < len(data) {
			if data[i] != 0xFF {
				break
			}
			for i < len(data) && data[i] == 0xFF {
				i++
			}
			if i >= len(data) {
				break
			}
			marker := data[i]
			i++
			// SOS (0xDA) or EOI (0xD9) ends header segment table
			if marker == 0xDA || marker == 0xD9 {
				break
			}
			// Standalone markers
			if marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7) {
				continue
			}
			if i+2 > len(data) {
				break
			}
			segLen := int(binary.BigEndian.Uint16(data[i : i+2]))
			if segLen < 2 || i+segLen > len(data) {
				break
			}
			// Reject APP1 (EXIF/XMP), APP2 (ICC/FPXR), APP13 (IPTC/Photoshop), COM (0xFE)
			if marker == 0xE1 || marker == 0xE2 || marker == 0xED || marker == 0xFE {
				return true
			}
			i += segLen
		}
	}

	if len(data) >= 8 && bytes.Equal(data[:8], []byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}) {
		// PNG chunk walk
		i := 8
		for i+12 <= len(data) {
			chunkLen := int(binary.BigEndian.Uint32(data[i : i+4]))
			chunkType := string(data[i+4 : i+8])
			if chunkType == "eXIf" || chunkType == "tEXt" || chunkType == "iTXt" || chunkType == "zTXt" {
				return true
			}
			next := i + 12 + chunkLen
			if next <= i || next > len(data) {
				break
			}
			i = next
		}
	}

	if bytes.Contains(data, []byte("Exif\x00\x00")) || bytes.Contains(data, []byte("http://ns.adobe.com/xap/")) {
		return true
	}
	return false
}
