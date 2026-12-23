package media

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"strings"
	"testing"
)

// Minimal pure-Go Code 39 encoder & optical scanline decoder used strictly in tests
// to prove that a real scannable slab barcode CAN be decoded before redaction and
// CANNOT be decoded back out on any scanline after Zone 3 redaction.
var code39Table = map[rune]string{
	'0': "nnnwwnwnn", '1': "wnnwnnnnw", '2': "nnwwnnnnw", '3': "wnwwnnnnn",
	'4': "nnnwwnnnw", '5': "wnnwwnnnn", '6': "nnwwwnnnn", '7': "nnnwnnwnw",
	'8': "wnnwnnwnn", '9': "nnwwnnwnn", '*': "nwnnwnwnn",
}

var code39Reverse = func() map[string]rune {
	m := make(map[string]rune, len(code39Table))
	for ch, pat := range code39Table {
		m[pat] = ch
	}
	return m
}()

func drawCode39(img *image.RGBA, x0, y0, barH, narrowW int, payload string) {
	full := "*" + payload + "*"
	wideW := narrowW * 3
	x := x0
	for idx, ch := range full {
		pat := code39Table[ch]
		for i, unit := range pat {
			w := narrowW
			if unit == 'w' {
				w = wideW
			}
			col := color.RGBA{R: 255, G: 255, B: 255, A: 255}
			if i%2 == 0 {
				col = color.RGBA{R: 0, G: 0, B: 0, A: 255}
			}
			draw.Draw(img, image.Rect(x, y0, x+w, y0+barH), image.NewUniform(col), image.Point{}, draw.Src)
			x += w
		}
		if idx < len(full)-1 {
			draw.Draw(img, image.Rect(x, y0, x+narrowW, y0+barH), image.NewUniform(color.RGBA{255, 255, 255, 255}), image.Point{}, draw.Src)
			x += narrowW
		}
	}
}

func scanCode39Line(img image.Image, y int) (string, bool) {
	b := img.Bounds()
	type run struct {
		black bool
		width int
	}
	var runs []run
	for x := b.Min.X; x < b.Max.X; x++ {
		r, g, bl, _ := img.At(x, y).RGBA()
		lum := (299*r + 587*g + 114*bl) / 1000
		isBlack := lum < 32768
		if len(runs) == 0 || runs[len(runs)-1].black != isBlack {
			runs = append(runs, run{black: isBlack, width: 1})
		} else {
			runs[len(runs)-1].width++
		}
	}
	// Strip leading/trailing white quiet zones
	for len(runs) > 0 && !runs[0].black {
		runs = runs[1:]
	}
	for len(runs) > 0 && !runs[len(runs)-1].black {
		runs = runs[:len(runs)-1]
	}
	// Code 39 has 9 bars/spaces per char separated by 1 narrow white space
	if len(runs) < 29 || (len(runs)+1)%10 != 0 {
		return "", false
	}
	minW, maxW := runs[0].width, runs[0].width
	for _, r := range runs {
		if r.width < minW {
			minW = r.width
		}
		if r.width > maxW {
			maxW = r.width
		}
	}
	if maxW < minW*2 {
		return "", false
	}
	thresh := (minW + maxW) / 2
	var sb strings.Builder
	for i := 0; i < len(runs); i += 10 {
		var pat [9]byte
		for j := 0; j < 9; j++ {
			if runs[i+j].width > thresh {
				pat[j] = 'w'
			} else {
				pat[j] = 'n'
			}
		}
		ch, ok := code39Reverse[string(pat[:])]
		if !ok {
			return "", false
		}
		sb.WriteRune(ch)
	}
	decoded := sb.String()
	if strings.HasPrefix(decoded, "*") && strings.HasSuffix(decoded, "*") && len(decoded) >= 3 {
		return decoded[1 : len(decoded)-1], true
	}
	return "", false
}

func injectJPEGAPP1(jpegBytes []byte, payload []byte) []byte {
	// Insert APP1 (0xFF 0xE1) right after SOI (0xFF 0xD8)
	var out bytes.Buffer
	out.Write(jpegBytes[:2])
	out.Write([]byte{0xFF, 0xE1})
	segLen := uint16(len(payload) + 2)
	_ = binary.Write(&out, binary.BigEndian, segLen)
	out.Write(payload)
	out.Write(jpegBytes[2:])
	return out.Bytes()
}

func injectPNGTextChunk(pngBytes []byte, chunkType string, payload []byte) []byte {
	// Insert custom chunk right before IEND (last 12 bytes)
	var out bytes.Buffer
	out.Write(pngBytes[:len(pngBytes)-12])
	_ = binary.Write(&out, binary.BigEndian, uint32(len(payload)))
	out.WriteString(chunkType)
	out.Write(payload)
	crc := crc32.NewIEEE()
	_, _ = crc.Write([]byte(chunkType))
	_, _ = crc.Write(payload)
	_ = binary.Write(&out, binary.BigEndian, crc.Sum32())
	out.Write(pngBytes[len(pngBytes)-12:])
	return out.Bytes()
}

func TestPureGoRedactor_StripsEXIFAndDestroysPSABarcode(t *testing.T) {
	// Synthesize a 600x900 PSA graded slab card image with a real Code 39 barcode in the slab header
	canvas := image.NewRGBA(image.Rect(0, 0, 600, 900))
	draw.Draw(canvas, canvas.Bounds(), image.NewUniform(color.RGBA{245, 245, 245, 255}), image.Point{}, draw.Src)
	certNo := "12345678"
	// Place barcode inside PSA header barcode band (x: 100..500, y: 130..175 => y_permille 144..194)
	drawCode39(canvas, 95, 132, 42, 2, certNo)

	// Confirm the synthetic barcode is genuinely scannable BEFORE redaction!
	preDecoded, ok := scanCode39Line(canvas, 150)
	if !ok || preDecoded != certNo {
		t.Fatalf("expected pre-redaction barcode scan to decode %q, got (%q, %v)", certNo, preDecoded, ok)
	}

	var jpgBuf bytes.Buffer
	if err := jpeg.Encode(&jpgBuf, canvas, &jpeg.Options{Quality: 95}); err != nil {
		t.Fatalf("jpeg encode: %v", err)
	}
	// Inject realistic EXIF + GPS + XMP APP1 segments
	dirtyJPEG := injectJPEGAPP1(jpgBuf.Bytes(), []byte("Exif\x00\x00MM\x00*\x00\x00\x00\x08GPSLatitude=13.7563N,100.5018E"))
	dirtyJPEG = injectJPEGAPP1(dirtyJPEG, []byte("http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta>SecretOwner</x:xmpmeta>"))
	if !HasResidualMetadata(dirtyJPEG) {
		t.Fatalf("expected dirty JPEG to report residual metadata before redaction")
	}

	redactor := NewPureGoRedactor()
	res, err := redactor.Redact(context.Background(), RedactRequest{
		ImageBase64: base64.StdEncoding.EncodeToString(dirtyJPEG),
		Grader:      "PSA",
	})
	if err != nil {
		t.Fatalf("Redact failed: %v", err)
	}
	if !res.EXIFStripped || res.MaskedRegions < 2 || res.Width != 600 || res.Height != 900 || res.MimeType != "image/jpeg" {
		t.Fatalf("unexpected redact response metadata: %+v", res)
	}

	cleanBytes, err := base64.StdEncoding.DecodeString(res.ImageBase64)
	if err != nil {
		t.Fatalf("decode output base64: %v", err)
	}
	if HasResidualMetadata(cleanBytes) {
		t.Fatalf("redacted JPEG still contains EXIF/GPS/XMP metadata!")
	}
	if bytes.Contains(cleanBytes, []byte("GPSLatitude")) || bytes.Contains(cleanBytes, []byte("SecretOwner")) {
		t.Fatalf("redacted JPEG leaked plaintext metadata strings!")
	}

	// Reverse barcode scan test across EVERY row of the redacted image: MUST NOT recover cert number!
	cleanImg, _, err := image.Decode(bytes.NewReader(cleanBytes))
	if err != nil {
		t.Fatalf("decode clean JPEG: %v", err)
	}
	for y := 0; y < cleanImg.Bounds().Dy(); y++ {
		if got, ok := scanCode39Line(cleanImg, y); ok && got == certNo {
			t.Fatalf("CRITICAL: cert barcode %q was still scannable on row y=%d after redaction!", certNo, y)
		}
	}
}

func TestPureGoRedactor_StripsPNGChunksAndAppliesExplicitRect(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 200, 200))
	draw.Draw(img, img.Bounds(), image.NewUniform(color.RGBA{255, 255, 255, 255}), image.Point{}, draw.Src)
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		t.Fatalf("png encode: %v", err)
	}
	dirtyPNG := injectPNGTextChunk(pngBuf.Bytes(), "tEXt", []byte("Author\x00WarehouseOperatorGPS"))
	dirtyPNG = injectPNGTextChunk(dirtyPNG, "eXIf", []byte("MM\x00*\x00\x00\x00\x08"))
	if !HasResidualMetadata(dirtyPNG) {
		t.Fatalf("expected dirty PNG to detect tEXt/eXIf")
	}

	res, err := NewPureGoRedactor().Redact(context.Background(), RedactRequest{
		ImageBase64:  base64.StdEncoding.EncodeToString(dirtyPNG),
		MaskColorHex: "#000000",
		MaskRects:    []MaskRect{{XPx: 10, YPx: 10, WPx: 50, HPx: 30}},
	})
	if err != nil {
		t.Fatalf("PNG redact failed: %v", err)
	}
	if res.MimeType != "image/png" || res.MaskedRegions != 1 {
		t.Fatalf("unexpected PNG result: %+v", res)
	}
	cleanBytes, _ := base64.StdEncoding.DecodeString(res.ImageBase64)
	if HasResidualMetadata(cleanBytes) {
		t.Fatalf("redacted PNG still contains tEXt/eXIf chunks")
	}
	decoded, _, err := image.Decode(bytes.NewReader(cleanBytes))
	if err != nil {
		t.Fatalf("decode clean PNG: %v", err)
	}
	r, g, b, a := decoded.At(25, 20).RGBA()
	if r != 0 || g != 0 || b != 0 || a != 65535 {
		t.Fatalf("expected opaque black mask at (25,20), got rgba(%d,%d,%d,%d)", r, g, b, a)
	}
}

func TestPureGoRedactor_RejectsInvalidAndCorruptPayloads(t *testing.T) {
	redactor := NewPureGoRedactor()
	if _, err := redactor.Redact(context.Background(), RedactRequest{ImageBase64: ""}); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("expected ErrInvalidRequest on empty payload, got %v", err)
	}
	if _, err := redactor.Redact(context.Background(), RedactRequest{ImageBase64: base64.StdEncoding.EncodeToString([]byte("not-an-image"))}); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("expected ErrInvalidImage on garbage bytes, got %v", err)
	}
}
