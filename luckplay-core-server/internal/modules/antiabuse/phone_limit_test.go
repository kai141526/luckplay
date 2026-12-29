package antiabuse

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
)

func TestPhoneQuotaDimensions(t *testing.T) {
	ctx := context.Background()
	m := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: m.Addr()})
	defer client.Close()
	now := time.Date(2026, 12, 29, 16, 30, 0, 0, time.UTC)
	for dim := 1; dim <= 3; dim++ {
		m.FlushAll()
		m.Set(siteconfig.PhonePolicyKey("TH"), "v1")
		key := "lp:phone:{TH}:PHONE_SMS_OTP:2026-12-29"
		m.HSet(key, "ready", "1")
		cfg := siteconfig.DefaultAntiAbusePolicy()
		cfg.PhoneOTPChannel = "PHONE_SMS_OTP"
		a := deliveryAttempt{site: "TH", policy: siteconfig.PhonePolicySnapshot{Config: cfg, Zone: "Asia/Bangkok"}}
		for i := 1; i <= 6; i++ {
			a.user = idgen.ID(i)
			a.phone = fmt.Sprint(i)
			a.device = fmt.Sprint(i)
			switch dim {
			case 1:
				a.user = 10
			case 2:
				a.phone = "one"
			case 3:
				a.device = "one"
			}
			reason, _, _, err := a.reserve(ctx, client, "v1", now.Add(time.Duration(i)*time.Minute))
			if err != nil || (i <= 5 && reason != 0) || (i == 6 && reason != dim) {
				t.Fatalf("dim=%d send=%d result=%d err=%v", dim, i, reason, err)
			}
		}
		if m.HGet(key, "total") != "5" {
			t.Fatal("incorrect quota")
		}
		m.Set(siteconfig.PhonePolicyKey("TH"), "v2")
		if _, _, _, err := a.reserve(ctx, client, "v1", now); err == nil {
			t.Fatal("stale rule")
		}
		a.policy.Config.SMSPaused = true
		if reason, _, _, _ := a.reserve(ctx, client, "v2", now); reason != 6 {
			t.Fatal("pause ignored")
		}
		a.policy.Config.SMSPaused = false
		if reason, _, _, _ := a.reserve(ctx, client, "v2", now.Add(time.Hour)); reason != -2 || a.day != "2026-12-30" {
			t.Fatal("day boundary")
		}
	}
}
func TestPhoneConcurrentAndChange(t *testing.T) {
	ctx := context.Background()
	m := miniredis.RunT(t)
	m.Set(siteconfig.PhonePolicyKey("TH"), "v1")
	now := time.Date(2026, 12, 29, 1, 0, 0, 0, time.UTC)
	key := "lp:phone:{TH}:PHONE_SMS_OTP:2026-12-29"
	m.HSet(key, "ready", "1")
	cfg := siteconfig.DefaultAntiAbusePolicy()
	cfg.PhoneOTPChannel = "PHONE_SMS_OTP"
	cfg.PhoneDailyChannelCap = 3
	clients := []*redis.Client{redis.NewClient(&redis.Options{Addr: m.Addr()}), redis.NewClient(&redis.Options{Addr: m.Addr()})}
	defer clients[0].Close()
	defer clients[1].Close()
	var wg sync.WaitGroup
	var sent atomic.Int32
	attempt := func(i int) deliveryAttempt {
		return deliveryAttempt{site: "TH", user: idgen.ID(i), phone: fmt.Sprint(i), device: fmt.Sprint(i), policy: siteconfig.PhonePolicySnapshot{Config: cfg, Zone: "Asia/Bangkok"}}
	}
	for i := 1; i <= 30; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			a := attempt(i)
			r, _, _, err := a.reserve(ctx, clients[i%2], "v1", now)
			if err != nil {
				t.Error(err)
			} else if r == 0 {
				sent.Add(1)
			}
		}(i)
	}
	wg.Wait()
	if sent.Load() != 3 {
		t.Fatal(sent.Load())
	}
	cfg.PhoneDailyChannelCap = 5
	m.Set(siteconfig.PhonePolicyKey("TH"), "v2")
	for i := 31; i <= 33; i++ {
		a := attempt(i)
		r, _, _, err := a.reserve(ctx, clients[1], "v2", now)
		if err != nil || (i < 33 && r != 0) || (i == 33 && r != 4) {
			t.Fatal(i, r, err)
		}
	}
}
func TestOTPPageMySQL(t *testing.T) {
	dsn := os.Getenv("OTP_TEST_LOCAL_DSN")
	if dsn == "" {
		t.Skip("isolated mysql only")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	s := Service{db: db}
	ctx := context.Background()
	for _, kind := range []string{"SEND", "BLOCK", "daily", "policy"} {
		p, err := s.otpPage(ctx, "TH", "WHATSAPP_OTP", kind, "", 1, time.Date(2026, 12, 24, 10, 0, 0, 0, time.UTC))
		if err != nil {
			t.Fatal(kind, err)
		}
		if kind != "BLOCK" && len(p.Rows) != 1 {
			t.Fatal(kind, p)
		}
		if p.Next != "" {
			n, err := s.otpPage(ctx, "TH", "WHATSAPP_OTP", kind, p.Next, 1, time.Now())
			if err != nil || len(n.Rows) == 0 || n.Rows[0][1] == p.Rows[0][1] && kind != "daily" {
				t.Fatal(kind, n, err)
			}
		}
	}
}
