package siteconfig

import (
	"context"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
)

func TestPhonePolicyPublishFence(t *testing.T) {
	m := miniredis.RunT(t)
	rc := redis.NewClient(&redis.Options{Addr: m.Addr()})
	defer rc.Close()
	ctx := context.Background()
	s := Service{phoneRedis: rc}
	first, err := s.fencePhonePolicy(ctx, "TH", "1")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.fencePhonePolicy(ctx, "TH", "2"); err == nil {
		t.Fatal("concurrent writer")
	}
	if _, _, err = s.PhonePolicy(ctx, "TH"); err == nil {
		t.Fatal("reader passed fence")
	}
	m.FastForward(31 * time.Second)
	second, err := s.fencePhonePolicy(ctx, "TH", "2")
	if err != nil {
		t.Fatal(err)
	}
	if first() == nil {
		t.Fatal("stale unlock")
	}
	if err = second(); err != nil {
		t.Fatal(err)
	}
	if rc.Get(ctx, PhonePolicyKey("TH")).Val() != "reload:2" {
		t.Fatal("wrong generation")
	}
}
