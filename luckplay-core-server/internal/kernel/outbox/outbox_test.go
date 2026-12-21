package outbox

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"
)

func TestOutboxIdempotencyAndSiteIsolation(t *testing.T) {
	store := NewStore()
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)

	buf := NewTxBuffer()
	if err := buf.StageForSite("TH", "DRAW_ORDER", "ord-1", "PACK_DRAWN", "idem-1", map[string]any{"price_minor": 10000}, now); err != nil {
		t.Fatalf("StageForSite failed: %v", err)
	}
	committed, err := store.CommitBuffer(buf)
	if err != nil || len(committed) != 1 || committed[0].SiteCode != "TH" {
		t.Fatalf("unexpected commit result: %+v, err=%v", committed, err)
	}

	// Identical replay succeeds idempotently
	replayed, err := store.CommitBuffer(buf)
	if err != nil || replayed[0].EventID != committed[0].EventID {
		t.Fatalf("expected idempotent replay, got %+v, err=%v", replayed, err)
	}

	// Same idempotency_key with different SiteCode must fail conflict
	conflictBuf := NewTxBuffer()
	_ = conflictBuf.StageForSite("SG", "DRAW_ORDER", "ord-1", "PACK_DRAWN", "idem-1", map[string]any{"price_minor": 10000}, now)
	if _, err := store.CommitBuffer(conflictBuf); !errors.Is(err, ErrIdempotencyConflict) {
		t.Fatalf("expected ErrIdempotencyConflict on site mismatch, got %v", err)
	}

	if err := store.MarkDispatched(committed[0].EventID, now.Add(time.Second)); err != nil {
		t.Fatalf("MarkDispatched failed: %v", err)
	}
	if len(store.ListUndispatched(10)) != 0 {
		t.Fatalf("expected 0 undispatched events")
	}
}

func TestOutboxBoundConfigVersionAndConcurrency(t *testing.T) {
	ctx := WithBoundConfigVersion(context.Background(), 42)
	if got := BoundConfigVersion(ctx); got != 42 {
		t.Fatalf("expected bound version 42, got %d", got)
	}
	if got := BoundConfigVersion(nil); got != 0 {
		t.Fatalf("expected 0 for nil context, got %d", got)
	}

	store := NewStore()
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			b := NewTxBuffer()
			_ = b.StageForSite("TH", "WALLET", fmt.Sprintf("u-%d", idx), "CREDITED", fmt.Sprintf("k-%d", idx), map[string]int{"i": idx}, time.Now().UTC())
			if _, err := store.CommitBuffer(b); err != nil {
				t.Errorf("concurrent commit failed: %v", err)
			}
		}(i)
	}
	wg.Wait()
	if len(store.All()) != 20 {
		t.Fatalf("expected 20 events, got %d", len(store.All()))
	}
}
