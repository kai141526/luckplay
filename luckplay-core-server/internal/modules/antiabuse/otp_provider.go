package antiabuse

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/nyaruka/phonenumbers"
	"github.com/redis/go-redis/v9"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/httpx"
)

type providerRules struct {
	Options *smsOptions `json:"config_json"`
	Enabled bool        `json:"is_enabled"`
	Sync    bool        `json:"auto_sync_sites"`
	Allow   []string    `json:"manual_allow_codes"`
	Deny    []string    `json:"manual_deny_codes"`
	Version uint64      `json:"version"`
}
type providerSnapshot struct {
	providerRules
	Sources   map[string][]string `json:"sources"`
	Effective []string            `json:"effective"`
}

var regionsByCode = func() map[string][]string {
	m := map[string][]string{}
	for region := range phonenumbers.GetSupportedRegions() {
		n := phonenumbers.GetCountryCodeForRegion(region)
		if n <= 0 {
			continue
		}
		code := "+" + strconv.Itoa(n)
		m[code] = append(m[code], region)
	}
	for _, regions := range m {
		slices.Sort(regions)
	}
	return m
}()

func (c *providerSnapshot) resolve() error {
	enabled := map[string]bool{}
	if c.Sync {
		for code := range c.Sources {
			if len(regionsByCode[code]) > 0 {
				enabled[code] = true
			}
		}
	}
	for _, codes := range [][]string{c.Allow, c.Deny} {
		if codes == nil || len(codes) > len(regionsByCode) {
			return ErrInvalidInput
		}
		seen := map[string]bool{}
		for _, code := range codes {
			if len(regionsByCode[code]) == 0 || seen[code] {
				return ErrInvalidInput
			}
			seen[code] = true
		}
		slices.Sort(codes)
	}
	for _, code := range c.Allow {
		enabled[code] = true
	}
	for _, code := range c.Deny {
		delete(enabled, code)
	}
	c.Effective = []string{}
	if c.Enabled {
		for code := range enabled {
			c.Effective = append(c.Effective, code)
		}
	}
	slices.Sort(c.Effective)
	return nil
}

func (s *Service) loadProvider(ctx context.Context) (providerSnapshot, error) {
	var v providerSnapshot
	if s.db == nil {
		return v, ErrOTPDeliveryFailed
	}
	var allow, deny, options []byte
	err := s.db.QueryRowContext(ctx, `SELECT is_enabled,auto_sync_sites,manual_allow_codes,manual_deny_codes,config_json,version FROM cnf_otp_provider_configs WHERE channel='SMS' AND provider_code='UEASYTEL' AND is_delete=0`).Scan(&v.Enabled, &v.Sync, &allow, &deny, &options, &v.Version)
	if err == nil && (json.Unmarshal(options, &v.Options) != nil || !v.Options.valid()) {
		return v, ErrInvalidInput
	}
	if err != nil {
		return v, err
	}
	if json.Unmarshal(allow, &v.Allow) != nil || json.Unmarshal(deny, &v.Deny) != nil {
		return v, ErrInvalidInput
	}
	rows, err := s.db.QueryContext(ctx, `SELECT s.site_code,p.config_json FROM cnf_sites s JOIN cnf_site_policies p ON p.site_code=s.site_code
 WHERE s.is_delete=0 AND s.is_enabled=1 AND p.is_active=1 AND p.is_delete=0 AND p.purpose='ANTI_ABUSE' AND p.effective_at<=? ORDER BY s.site_code`, s.clock().UTC())
	if err != nil {
		return v, err
	}
	defer rows.Close()
	v.Sources = map[string][]string{}
	for rows.Next() {
		var site string
		var raw []byte
		if err = rows.Scan(&site, &raw); err != nil {
			return v, err
		}
		// Never inherit the legacy default +66 when the site has no explicit codes.
		var declared struct {
			Codes []string `json:"allowed_calling_codes"`
		}
		if json.Unmarshal(raw, &declared) != nil || len(declared.Codes) == 0 {
			continue
		}
		cfg, e := siteconfig.ParseAndValidateAntiAbusePolicy(raw)
		if e != nil {
			continue
		}
		for _, code := range cfg.AllowedCallingCodes {
			if len(regionsByCode[code]) > 0 {
				v.Sources[code] = append(v.Sources[code], site)
			}
		}
	}
	if err = rows.Err(); err != nil {
		return v, err
	}
	err = v.resolve()
	return v, err
}

// Cache the resolved snapshot. A concurrent publish changes the marker,
// preventing an old database read from repopulating a superseded snapshot.
var cacheProvider = redis.NewScript(`
local previous=redis.call("GET",KEYS[1]) or ""
if previous==ARGV[2] then return 1 end
if previous~=ARGV[1] then return 0 end
redis.call("SET",KEYS[1],ARGV[2],"EX",300)
return 1`)

func (s *Service) provider(ctx context.Context) (providerSnapshot, string, error) {
	var v providerSnapshot
	rc := s.sites.PhoneRedis()
	if rc == nil {
		return v, "", ErrOTPDeliveryFailed
	}
	k := siteconfig.ProviderPolicyKey
	raw, err := rc.Get(ctx, k).Result()
	if err != nil && err != redis.Nil {
		return v, "", err
	}
	if strings.HasPrefix(raw, "pending:") {
		return v, "", siteconfig.ErrVersionConflict
	}
	if strings.HasPrefix(raw, "{") {
		err = json.Unmarshal([]byte(raw), &v)
		return v, raw, err
	}
	v, err = s.loadProvider(ctx)
	if err != nil {
		return v, "", err
	}
	b, err := json.Marshal(v)
	if err != nil {
		return v, "", err
	}
	if cacheProvider.Run(ctx, rc, []string{k}, raw, string(b)).Val() != int64(1) {
		return v, "", ErrOTPDeliveryFailed
	}
	return v, string(b), nil
}

func (s *Service) authorizeSMS(ctx context.Context, a *deliveryAttempt, phone string) error {
	v, raw, err := s.provider(ctx)
	if err != nil {
		return ErrOTPDeliveryFailed
	}
	if !v.Enabled {
		return ErrSMSPaused
	}
	for _, cc := range v.Effective {
		if strings.HasPrefix(phone, cc) && (a.admin != "" || slices.Contains(a.policy.Config.AllowedCallingCodes, cc)) {
			a.providerRaw = raw
			if v.Options != nil {
				a.options = *v.Options
			}
			a.callingCode = cc
			return nil
		}
	}
	return ErrPhoneCallingCodeDenied
}

func (s *Service) saveProvider(ctx context.Context, op adminauth.Operator, in providerRules, rid string) error {
	if !op.IsSuperAdmin {
		return adminauth.ErrSiteForbidden
	}
	if s.db == nil || s.adminAuth == nil {
		return ErrOTPDeliveryFailed
	}
	if in.Version == 0 {
		return ErrInvalidInput
	}
	next := providerSnapshot{providerRules: in}
	if err := next.resolve(); err != nil {
		return err
	}
	release, err := s.sites.BeginProviderWrite(ctx)
	if err != nil {
		return err
	}
	write := func() error {
		prev, err := s.loadProvider(ctx)
		if err != nil {
			return err
		}
		if prev.Version != in.Version {
			return siteconfig.ErrVersionConflict
		}
		if next.Options == nil {
			next.Options = prev.Options
		}
		if !next.Options.valid() {
			return ErrInvalidInput
		}
		options, _ := json.Marshal(next.Options)
		allow, _ := json.Marshal(next.Allow)
		deny, _ := json.Marshal(next.Deny)
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		defer tx.Rollback()
		result, err := tx.ExecContext(ctx, `UPDATE cnf_otp_provider_configs SET is_enabled=?,auto_sync_sites=?,manual_allow_codes=?,manual_deny_codes=?,config_json=?,version=version+1,update_by=?
 WHERE channel='SMS' AND provider_code='UEASYTEL' AND version=? AND is_delete=0`, in.Enabled, in.Sync, allow, deny, options, op.ActorTag(), in.Version)
		if err != nil {
			return err
		}
		if n, _ := result.RowsAffected(); n != 1 {
			return siteconfig.ErrVersionConflict
		}
		next.Version++
		auditID, err := s.idGen.NextID()
		if err != nil {
			return err
		}
		before, _ := json.Marshal(prev.providerRules)
		after, _ := json.Marshal(next.providerRules)
		_, err = tx.ExecContext(ctx, `INSERT INTO sys_audit_logs
   (id,operator_id,site_code,action,resource_type,resource_id,request_id,before_json,after_json,is_delete,create_by,update_by,created_at)
   VALUES(?,?,'GLOBAL','OTP_PROVIDER_UPDATE','OTP_PROVIDER','UEASYTEL',?,?,?,0,?,?,?)`, auditID, op.ID, rid, before, after, op.ActorTag(), op.ActorTag(), s.clock().UTC())
		if err != nil {
			return err
		}
		return tx.Commit()
	}
	return errors.Join(write(), release())
}

func (h *HTTPHandler) handleProvider(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok || !ac.Operator.IsSuperAdmin {
		httpx.WriteError(w, r, 403, "SUPER_ADMIN_REQUIRED", "global provider settings require super admin")
		return
	}
	if r.Method == http.MethodPut {
		var in providerRules
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
		dec.DisallowUnknownFields()
		if dec.Decode(&in) != nil || dec.Decode(new(any)) != io.EOF {
			h.writeAdminError(w, r, ErrInvalidInput)
			return
		}
		if err := h.svc.saveProvider(r.Context(), ac.Operator, in, httpx.RequestIDFromContext(r.Context())); err != nil {
			h.writeAdminError(w, r, err)
			return
		}
	}
	v, _, err := h.svc.provider(r.Context())
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"config": v, "regions": regionsByCode})
}

func (h *HTTPHandler) handleProviderTest(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok || !ac.Operator.IsSuperAdmin {
		httpx.WriteError(w, r, 403, "SUPER_ADMIN_REQUIRED", "test requires super admin")
		return
	}
	var input struct {
		Site    string `json:"site_code"`
		Phone   string `json:"phone"`
		Version uint64 `json:"version"`
		Confirm bool   `json:"confirm"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	dec.DisallowUnknownFields()
	decodeErr := dec.Decode(&input)
	input.Site = strings.ToUpper(strings.TrimSpace(input.Site))
	if decodeErr != nil || !input.Confirm || input.Site == "" || !ac.Operator.CanAccessSite(input.Site) {
		h.writeAdminError(w, r, ErrInvalidInput)
		return
	}
	s := h.svc
	ctx := r.Context()
	if s.adminAuth == nil || s.hub == nil || s.db == nil {
		httpx.WriteError(w, r, 503, "SMS_NOT_READY", "test unavailable")
		return
	}
	snap, raw, err := s.sites.PhonePolicy(ctx, input.Site)
	if err != nil || snap.Config.PhoneOTPChannel != "PHONE_SMS_OTP" || snap.Config.SMSPaused {
		httpx.WriteError(w, r, 409, "SMS_NOT_ACTIVE", "select and enable SMS in site policy")
		return
	}
	// Test only: skip the player registration whitelist, never the provider list.
	phone, masked, err := NormalizeE164Phone(input.Phone, nil)
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	a := deliveryAttempt{site: input.Site, policy: snap, masked: masked, phone: ComputePhoneHMAC(s.piiHMACKey, phone), admin: ac.Operator.ID.String()}
	if err = s.authorizeSMS(ctx, &a, phone); err != nil {
		h.writePlayerError(w, r, err, 0)
		return
	}
	var v providerSnapshot
	if json.Unmarshal([]byte(a.providerRaw), &v) != nil || v.Version != input.Version {
		h.writeAdminError(w, r, siteconfig.ErrVersionConflict)
		return
	}
	reason, retry, blocked, err := s.reserveDay(ctx, &a, raw)
	if err != nil {
		h.writePlayerError(w, r, err, 0)
		return
	}
	if reason != 0 {
		s.recordBlocked(ctx, &a, reason, blocked)
		if reason == 5 {
			h.writePlayerError(w, r, ErrPhoneCooldown, retry)
		} else {
			h.writePlayerError(w, r, ErrPhoneDailyLimit, 0)
		}
		return
	}
	if err = s.adminAuth.RecordAudit(ctx, ac.Operator, input.Site, "OTP_ADMIN_TEST", "OTP_PROVIDER", "UEASYTEL", httpx.RequestIDFromContext(ctx), nil, map[string]any{"target": masked, "version": input.Version}); err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	if err = s.deliverOTP(ctx, &a, "", 0, auth.OTPSendRequest{AdminTest: true, SiteCode: input.Site, Channel: "PHONE_SMS_OTP", Destination: phone}); err != nil {
		code := "SMS_RESULT_UNKNOWN"
		if errors.Is(err, auth.ErrOTPNotSubmitted) {
			code = "SMS_NOT_SUBMITTED"
		}
		if errors.Is(err, auth.ErrOTPRejected) {
			code = "SMS_REJECTED"
		}
		httpx.WriteError(w, r, 502, code, "check the delivery record before retrying")
		return
	}
	httpx.WriteOK(w, r, map[string]any{"provider": a.receipt.Provider, "target": masked, "status": "ACCEPTED"})
}
