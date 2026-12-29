package antiabuse

import (
	"context"
	"github.com/redis/go-redis/v9"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/platform/idgen"
	"strings"
	"time"
)

// The email limiter is independent of the site's phone policy. Only accounting is shared.
func (s *Service) emailAttempt(site, zone, address, purpose string, user idgen.ID) (deliveryAttempt, error) {
	loc, err := time.LoadLocation(zone)
	if err != nil || zone == "" {
		return deliveryAttempt{}, ErrInvalidInput
	}
	name, domain, _ := strings.Cut(address, "@")
	masked := "***@***"
	if len(domain) <= 80 && len(name) > 1 && name[0] < 128 {
		masked = name[:1] + "***@" + domain
	}
	a := deliveryAttempt{site: site, day: s.clock().In(loc).Format(time.DateOnly), user: user, phone: auth.ComputeSubjectKey(s.piiHMACKey, address), masked: masked, emailPurpose: purpose}

	return a, nil
}

func (s *Service) SendEmailOTP(ctx context.Context, key, purpose string, user idgen.ID, req auth.OTPSendRequest) error {
	if req.Channel != auth.ProviderEmailOTP || (purpose != "EMAIL_LOGIN" && purpose != "EMAIL_CHANGE_OLD" && purpose != "EMAIL_CHANGE_NEW") {
		return ErrInvalidInput
	}
	var zone string
	if err := s.db.QueryRowContext(ctx, "SELECT iana_timezone FROM cnf_sites WHERE site_code=? AND is_enabled=1 AND is_delete=0", req.SiteCode).Scan(&zone); err != nil {
		return err
	}
	a, err := s.emailAttempt(req.SiteCode, zone, req.Destination, purpose, user)
	if err != nil {
		return err
	}
	return s.deliverOTP(ctx, &a, key, auth.OTPTTL, req)
}

var countEmailBlocks = redis.NewScript(`
local count=redis.call('HINCRBY',KEYS[1],'blocked',1)
redis.call('EXPIRE',KEYS[1],172800)
if count>100 and redis.call('HSETNX',KEYS[1],'flush:'..ARGV[1],1)==0 then return 0 end
return count`)

func (s *Service) BlockEmailOTP(ctx context.Context, site, zone, address, reason string) {
	a, err := s.emailAttempt(site, zone, address, "EMAIL_LOGIN", 0)
	if err != nil || s.sites == nil || s.sites.PhoneRedis() == nil {
		return
	}
	key := phoneDayKey(site, auth.ProviderEmailOTP, a.day)
	count, err := countEmailBlocks.Run(ctx, s.sites.PhoneRedis(), []string{key}, s.clock().Unix()/10).Int64()
	if err == nil {
		s.recordBlockedReason(ctx, &a, reason, count)
	}
}
