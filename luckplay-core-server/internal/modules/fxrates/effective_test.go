package fxrates

import (
	"context"
	"testing"
	"time"
)

func TestFutureVersionDoesNotDisplaceEffectiveRate(t *testing.T) {
	r := NewMemoryRepository(nil, false)
	at := time.Unix(1800000000, 0).UTC()
	r.bySite["TH"] = []RateVersion{{EffectiveAt: at}, {EffectiveAt: at.Add(time.Hour)}}
	for _, d := range []time.Duration{-time.Second, 0, time.Minute, time.Hour} {
		got, ok, err := r.GetRateAt(context.Background(), "TH", at.Add(d))
		want := at
		if d >= time.Hour {
			want = at.Add(time.Hour)
		}
		if err != nil || ok != (d >= 0) || (ok && !got.EffectiveAt.Equal(want)) {
			t.Fatalf("offset %s: %v %v %v", d, got, ok, err)
		}
	}
}
