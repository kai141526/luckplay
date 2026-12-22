package mediastore

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"io"
	"testing"
)

func makeTinyPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 6))
	img.Set(0, 0, color.RGBA{R: 255, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png encode failed: %v", err)
	}
	return buf.Bytes()
}

func TestValidateAndSniffMediaTypes(t *testing.T) {
	pngBytes := makeTinyPNG(t)
	det, err := ValidateAndSniff("card.png", pngBytes)
	if err != nil {
		t.Fatalf("expected png valid, got %v", err)
	}
	if det.MediaType != MediaTypeImage || det.MimeType != "image/png" || det.Ext != "png" {
		t.Fatalf("unexpected png detection: %+v", det)
	}
	if det.Meta["width"] != 4 || det.Meta["height"] != 6 {
		t.Fatalf("expected 4x6 meta, got %+v", det.Meta)
	}

	// Safe SVG passes
	safeSVG := []byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>`)
	svgDet, err := ValidateAndSniff("icon.svg", safeSVG)
	if err != nil {
		t.Fatalf("expected safe svg valid, got %v", err)
	}
	if svgDet.MediaType != MediaTypeIcon || svgDet.MimeType != "image/svg+xml" {
		t.Fatalf("unexpected svg detection: %+v", svgDet)
	}

	// Malicious SVG with script or onload MUST be rejected
	if _, err := ValidateAndSniff("xss.svg", []byte(`<svg><script>alert(1)</script></svg>`)); err != ErrUnsafeSVG {
		t.Fatalf("expected ErrUnsafeSVG for script tag, got %v", err)
	}
	if _, err := ValidateAndSniff("xss2.svg", []byte(`<svg onload="alert(1)"></svg>`)); err != ErrUnsafeSVG {
		t.Fatalf("expected ErrUnsafeSVG for onload handler, got %v", err)
	}

	// MP4 video header passes
	mp4Bytes := []byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0x00, 0x00, 0x02, 0x00}
	vidDet, err := ValidateAndSniff("clip.mp4", mp4Bytes)
	if err != nil || vidDet.MediaType != MediaTypeVideo || vidDet.MimeType != "video/mp4" {
		t.Fatalf("expected valid mp4 video, got %+v err=%v", vidDet, err)
	}
}

func TestLocalFSStoreLifecycleAndPathSafety(t *testing.T) {
	store, err := NewLocalFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("NewLocalFSStore failed: %v", err)
	}
	ctx := context.Background()

	// Path traversal MUST fail
	for _, bad := range []string{"../secret.txt", "tmp/../../etc/passwd", "/etc/passwd", "other/a.png", "tmp\\a.png"} {
		if _, err := CleanKey(bad); err != ErrInvalidKey {
			t.Fatalf("expected ErrInvalidKey for %q, got %v", bad, err)
		}
	}

	tmpKey := BuildTempKey("TH", 2026, 12, "12345", "png")
	permKey, err := PromoteKey(tmpKey)
	if err != nil || permKey != "perm/TH/2026/12/12345.png" {
		t.Fatalf("unexpected promote key: %q err=%v", permKey, err)
	}

	payload := makeTinyPNG(t)
	if err := store.Put(ctx, tmpKey, "image/png", payload); err != nil {
		t.Fatalf("Put failed: %v", err)
	}
	if err := store.Move(ctx, tmpKey, permKey); err != nil {
		t.Fatalf("Move failed: %v", err)
	}
	rc, err := store.Open(ctx, permKey)
	if err != nil {
		t.Fatalf("Open perm failed: %v", err)
	}
	got, _ := io.ReadAll(rc)
	_ = rc.Close()
	if !bytes.Equal(got, payload) {
		t.Fatalf("content mismatch after move")
	}
	if err := store.Delete(ctx, permKey); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	// Deleting again is idempotent
	if err := store.Delete(ctx, permKey); err != nil {
		t.Fatalf("idempotent Delete failed: %v", err)
	}

	if u := ResolvePublicURL("", permKey); u != "/api/v1/public/media/"+permKey {
		t.Fatalf("unexpected local url: %q", u)
	}
	if u := ResolvePublicURL("https://media.luckplay.com/", permKey); u != "https://media.luckplay.com/"+permKey {
		t.Fatalf("unexpected R2 url: %q", u)
	}
}
