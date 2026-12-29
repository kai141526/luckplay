package antiabuse

import (
	"context"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
)

// Core uses a single Redis primary. Global provider and probe keys span sites. Compare the validated snapshot inside the
// atomic reservation, so a concurrent policy publish cannot admit stale rules.
var reservePhone = redis.NewScript(`
if redis.call('GET',KEYS[1]) ~= ARGV[1] then return {-1,0} end
if redis.call('HEXISTS',KEYS[2],'ready')==0 then return {-2,0,0} end
if ARGV[14]~='' and redis.call('GET',KEYS[6])~=ARGV[14] then return {-1,0,0} end
local now=tonumber(ARGV[2])
local cooldown=tonumber(ARGV[3])
local reason=0
local retry=0
if ARGV[9]=='1' then reason=6 end
for i=1,4 do
 if reason==0 and tonumber(redis.call('HGET',KEYS[2],ARGV[9+i]) or '0')>=tonumber(ARGV[4+i]) then
  reason=i
  retry=tonumber(ARGV[4])-now
 end
end
for i=1,3 do
 local last=tonumber(redis.call('GET',KEYS[i+2]) or '0')
 if (reason==0 or reason==5) and now-last<cooldown then
  reason=5
  retry=math.max(retry,last+cooldown-now)
 end
end
if ARGV[15]~='' and reason==0 then
 if redis.call('EXISTS',KEYS[7])==1 then reason=5;retry=60 end
 if tonumber(redis.call('GET',KEYS[8]) or '0')>=10 then reason=1 end
 if reason==0 then
  redis.call('SET',KEYS[7],'1','EX',60)
  redis.call('INCR',KEYS[8])
  redis.call('EXPIRE',KEYS[8],172800)
 end
end
if reason~=0 then
 local field=ARGV[15]~='' and 'admin_blocked' or 'blocked'
 local count=redis.call('HINCRBY',KEYS[2],field,1)
 redis.call('EXPIRE',KEYS[2],172800)
 if count>100 and redis.call('HSETNX',KEYS[2],field..':flush:'..math.floor(now/10),1)==0 then count=0 end
return {reason,retry,count}
end
for i=1,4 do redis.call('HINCRBY',KEYS[2],ARGV[9+i],1) end
redis.call('EXPIRE',KEYS[2],172800)
for i=3,5 do redis.call('SET',KEYS[i],ARGV[2],'EX',3601) end
return {0,0,0}
`)

type deliveryAttempt struct {
	emailPurpose                     string
	options                          smsOptions
	providerRaw, callingCode, admin  string
	receipt                          auth.DeliveryResult
	site, phone, device, masked, day string
	user                             idgen.ID
	policy                           siteconfig.PhonePolicySnapshot
	id                               idgen.ID
}

func (a *deliveryAttempt) reserve(ctx context.Context, client *redis.Client, raw string, now time.Time) (int, int, int64, error) {
	c := a.policy.Config
	loc, err := time.LoadLocation(a.policy.Zone)
	if err != nil || a.policy.Zone == "" || (a.device == "" && a.admin == "") || client == nil {
		return 0, 0, 0, ErrOTPDeliveryFailed
	}
	local := now.In(loc)
	a.day = local.Format("2006-01-02")
	end := time.Date(local.Year(), local.Month(), local.Day()+1, 0, 0, 0, 0, loc)
	prefix := "lp:phone:{" + a.site + "}:" + c.PhoneOTPChannel + ":"
	user, phone, device := "u:"+a.user.String(), "t:"+a.phone, "d:"+a.device
	paused := 0
	if c.SMSPaused && c.PhoneOTPChannel == "PHONE_SMS_OTP" {
		paused = 1
	}
	keys := []string{siteconfig.PhonePolicyKey(a.site), prefix + a.day, prefix + user, prefix + phone, prefix + device}
	if a.providerRaw != "" {
		keys = append(keys, siteconfig.ProviderPolicyKey)
	}
	if a.admin != "" {
		if a.providerRaw == "" {
			return 0, 0, 0, ErrOTPDeliveryFailed
		}
		user = "admin:" + a.admin
		device = "test:" + a.admin
		keys[2] = prefix + user
		keys[4] = prefix + device
		keys = append(keys, "lp:otp:probe:phone:"+a.phone, "lp:otp:probe:admin:"+a.admin+":"+now.UTC().Format(time.DateOnly))
		c.PhoneDailyUserCap = 10
		c.PhoneDailyDeviceCap = 10
	}
	result, err := reservePhone.Run(ctx, client, keys,
		raw, now.Unix(), c.PhoneCooldownSec, end.Unix(), c.PhoneDailyUserCap, c.PhoneDailyTargetCap, c.PhoneDailyDeviceCap, c.PhoneDailyChannelCap, paused, user, phone, device, "total", a.providerRaw, a.admin).Int64Slice()
	if err != nil || len(result) != 3 {
		return 0, 0, 0, ErrOTPDeliveryFailed
	}
	if result[0] < 0 && result[0] != -2 {
		return 0, 0, 0, ErrOTPDeliveryFailed
	}
	return int(result[0]), int(result[1]), result[2], nil
}

func (s *Service) phoneSnapshot(ctx context.Context, site, device string) (siteconfig.PhonePolicySnapshot, string, error) {
	if s.sites == nil || strings.TrimSpace(device) == "" {
		return siteconfig.PhonePolicySnapshot{}, "", ErrOTPDeliveryFailed
	}
	return s.sites.PhonePolicy(ctx, site)
}

// On a missing daily hash, never grant a second budget after eviction or restart.
// The database check is only needed on cold start, not for each reservation.
var initDay = redis.NewScript(`
if redis.call('EXISTS',KEYS[1])==0 then
 redis.call('HSET',KEYS[1],'ready',1)
 redis.call('EXPIRE',KEYS[1],172800)
end
return 1`)

func (s *Service) reserveDay(ctx context.Context, a *deliveryAttempt, raw string) (int, int, int64, error) {
	client := s.sites.PhoneRedis()
	now := s.clock()
	reason, retry, count, err := a.reserve(ctx, client, raw, now)
	if err != nil || reason != -2 {
		return reason, retry, count, err
	}
	if s.db == nil {
		return 0, 0, 0, ErrOTPDeliveryFailed
	}
	channel := a.policy.Config.PhoneOTPChannel
	key := phoneDayKey(a.site, channel, a.day)
	var exists int
	err = s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM br_otp_delivery_logs WHERE site_code=? AND channel=? AND record_kind='SEND' AND is_delete=0 AND business_date=? LIMIT 1)`, a.site, channel, a.day).Scan(&exists)
	if err != nil || exists != 0 {
		return 0, 0, 0, ErrOTPDeliveryFailed
	}
	if initDay.Run(ctx, client, []string{key}).Err() != nil {
		return 0, 0, 0, ErrOTPDeliveryFailed
	}
	reason, retry, count, err = a.reserve(ctx, client, raw, now)
	if reason < 0 {
		return 0, 0, 0, ErrOTPDeliveryFailed
	}
	return reason, retry, count, err
}

func phoneDayKey(site, channel, day string) string {
	return "lp:phone:{" + site + "}:" + channel + ":" + day
}
