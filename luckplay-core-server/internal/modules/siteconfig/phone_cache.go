package siteconfig

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
)

// PhonePolicySnapshot is shared by all Core instances. No credentials here.
type PhonePolicySnapshot struct {
	Config  AntiAbusePolicyConfig
	Version uint64
	Zone    string
}

func (s *Service) SetPhoneRedis(client *redis.Client) { s.phoneRedis = client }
func (s *Service) PhoneRedis() *redis.Client          { return s.phoneRedis }
func PhonePolicyKey(site string) string               { return "lp:phone:{" + site + "}:policy" }

var fillPhonePolicy = redis.NewScript(`
if (redis.call('GET',KEYS[1]) or '') ~= ARGV[1] then return 0 end
redis.call('SET',KEYS[1],ARGV[2],'EX',300)
return 1`)

func (s *Service) PhonePolicy(ctx context.Context, site string) (PhonePolicySnapshot, string, error) {
	var v PhonePolicySnapshot
	site = normalizeSiteCode(site)
	if !isValidSiteCode(site) {
		return v, "", ErrInvalidSiteInput
	}
	if s.phoneRedis == nil {
		return v, "", errors.New("phone redis unavailable")
	}
	k := PhonePolicyKey(site)
	cached, err := s.phoneRedis.Get(ctx, k).Result()
	if err != nil && err != redis.Nil {
		return v, "", err
	}
	if strings.HasPrefix(cached, "pending:") {
		return v, "", errors.New("phone policy updating")
	}
	if len(cached) > 0 && cached[0] == '{' {
		err = json.Unmarshal([]byte(cached), &v)
		return v, cached, err
	}
	p, ok, err := s.GetEffectivePolicy(ctx, site, PurposeAntiAbuse, s.clock())
	if err != nil || !ok {
		return v, "", errors.New("phone policy unavailable")
	}
	v.Config, err = ParseAndValidateAntiAbusePolicy(p.ConfigJSON)
	if err != nil {
		return v, "", err
	}
	info, err := s.repo.GetSite(ctx, site)
	if err != nil {
		return v, "", err
	}
	if !info.IsEnabled {
		return v, "", errors.New("site disabled")
	}
	v.Zone = info.IANATimezone
	v.Version = p.Version
	buf, err := json.Marshal(v)
	if err != nil {
		return v, "", err
	}
	stored, err := fillPhonePolicy.Run(ctx, s.phoneRedis, []string{k}, cached, string(buf)).Int()
	if err == nil && stored == 0 && s.phoneRedis.Get(ctx, k).Val() == string(buf) {
		return v, string(buf), nil
	}
	if err != nil || stored != 1 {
		return v, "", errors.New("phone policy changed, retry")
	}
	return v, string(buf), nil
}

// One writer per site. An expired writer cannot release another writer's fence.
var beginPhonePublish = redis.NewScript(`
if string.sub(redis.call("GET",KEYS[1]) or "",1,8)=="pending:" then return 0 end
redis.call("SET",KEYS[1],ARGV[1],"EX",30)
return 1`)

func (s *Service) fencePhonePolicy(ctx context.Context, code, token string) (func() error, error) {
	return s.fenceKey(ctx, PhonePolicyKey(code), token)
}

const ProviderPolicyKey = "lp:otp:provider:UEASYTEL:config"

func (s *Service) BeginProviderWrite(ctx context.Context) (func() error, error) {
	if s.phoneRedis == nil {
		return nil, errors.New("redis unavailable")
	}
	id, err := s.idgen.NextID()
	if err != nil {
		return nil, err
	}
	return s.fenceKey(ctx, ProviderPolicyKey, id.String())
}
func (s *Service) fenceKey(ctx context.Context, k, token string) (func() error, error) {
	stamp := "pending:" + token
	n, err := beginPhonePublish.Run(ctx, s.phoneRedis, []string{k}, stamp).Int()
	if err != nil {
		return nil, err
	}
	if n != 1 {
		return nil, ErrVersionConflict
	}
	return func() error {
		cleanup, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		ok, err := fillPhonePolicy.Run(cleanup, s.phoneRedis, []string{k}, stamp, "reload:"+token).Int()
		if err != nil {
			return err
		}
		if ok != 1 {
			return errors.New("phone cache fence expired")
		}
		return nil
	}, nil
}

func (s *Service) beginSiteChange(ctx context.Context, site string) (func() error, error) {
	release, err := s.BeginProviderWrite(ctx)
	if err != nil {
		return nil, err
	}
	id, err := s.idgen.NextID()
	if err != nil {
		_ = release()
		return nil, err
	}
	refresh, err := s.fencePhonePolicy(ctx, site, id.String())
	if err != nil {
		_ = release()
		return nil, err
	}
	return func() error { return errors.Join(refresh(), release()) }, nil
}
