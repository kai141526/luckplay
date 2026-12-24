package antiabuse

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strconv"
	"strings"
	"sync"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/adminnotif"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
)

type cachedPolicy struct {
	cfg       siteconfig.AntiAbusePolicyConfig
	hasPolicy bool
	expiresAt time.Time
}

type phoneRateEntry struct {
	lastSentAt time.Time
	dayKey     string
	dayCount   int
}

type Service struct {
	db         *sql.DB
	sites      *siteconfig.Service
	adminAuth  *adminauth.Service
	hub        auth.HubClient
	otps       auth.OTPStore
	idGen      *idgen.Generator
	piiHMACKey []byte
	adminNotif *adminnotif.Service
	clock      func() time.Time

	polMu    sync.RWMutex
	polCache map[string]cachedPolicy

	rlMu          sync.Mutex
	userPhoneRL   map[string]phoneRateEntry
	targetPhoneRL map[string]phoneRateEntry
}

func NewService(
	db *sql.DB,
	sites *siteconfig.Service,
	adminAuth *adminauth.Service,
	hub auth.HubClient,
	otps auth.OTPStore,
	idGen *idgen.Generator,
	piiHMACKey []byte,
	adminNotif *adminnotif.Service,
	clock func() time.Time,
) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if otps == nil {
		otps = auth.NewMemoryOTPStore(clock)
	}
	return &Service{
		db:            db,
		sites:         sites,
		adminAuth:     adminAuth,
		hub:           hub,
		otps:          otps,
		idGen:         idGen,
		piiHMACKey:    append([]byte(nil), piiHMACKey...),
		adminNotif:    adminNotif,
		clock:         clock,
		polCache:      make(map[string]cachedPolicy),
		userPhoneRL:   make(map[string]phoneRateEntry),
		targetPhoneRL: make(map[string]phoneRateEntry),
	}
}

func (s *Service) InvalidatePolicyCache(siteCode string) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	s.polMu.Lock()
	if sc == "" {
		s.polCache = make(map[string]cachedPolicy)
	} else {
		delete(s.polCache, sc)
	}
	s.polMu.Unlock()
}

// GetAntiAbusePolicy loads the active ANTI_ABUSE policy for a site (short 10s cache).
// If no ANTI_ABUSE policy has been published for the site yet, returns DefaultAntiAbusePolicy()
// (phone gate OFF, disposable email filter ON) with hasPolicy=false.
func (s *Service) GetAntiAbusePolicy(ctx context.Context, siteCode string) (siteconfig.AntiAbusePolicyConfig, bool, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" {
		return siteconfig.DefaultAntiAbusePolicy(), false, nil
	}
	now := s.clock().UTC()
	s.polMu.RLock()
	if c, ok := s.polCache[sc]; ok && now.Before(c.expiresAt) {
		s.polMu.RUnlock()
		return c.cfg, c.hasPolicy, nil
	}
	s.polMu.RUnlock()

	if s.sites == nil {
		return siteconfig.DefaultAntiAbusePolicy(), false, nil
	}
	pol, ok, err := s.sites.GetEffectivePolicy(ctx, sc, siteconfig.PurposeAntiAbuse, now)
	if err != nil {
		return siteconfig.DefaultAntiAbusePolicy(), false, err
	}
	cfg := siteconfig.DefaultAntiAbusePolicy()
	if ok {
		parsed, pErr := siteconfig.ParseAndValidateAntiAbusePolicy(pol.ConfigJSON)
		if pErr == nil {
			cfg = parsed
		}
	}
	s.polMu.Lock()
	s.polCache[sc] = cachedPolicy{
		cfg:       cfg,
		hasPolicy: ok,
		expiresAt: now.Add(10 * time.Second),
	}
	s.polMu.Unlock()
	return cfg, ok, nil
}

// CheckEmailAllowed rejects disposable / temporary email domains BEFORE OTP delivery (S8.6).
func (s *Service) CheckEmailAllowed(ctx context.Context, siteCode, email, riskIPHash string) error {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	cfg, _, err := s.GetAntiAbusePolicy(ctx, sc)
	if err != nil {
		// Do not fail open silently on policy error? Fallback to default disposable check.
		cfg = siteconfig.DefaultAntiAbusePolicy()
	}
	if !cfg.BlockDisposableEmail {
		return nil
	}
	blocked, domain := IsDisposableEmail(email, cfg.BlockedEmailDomains)
	if !blocked {
		return nil
	}
	s.recordSignalBestEffort(ctx, sc, 0, SignalDisposableEmailBlock, ComputeDomainHMAC(s.piiHMACKey, domain), 0, 0, map[string]any{
		"domain":       domain,
		"risk_ip_hint": shortHash(riskIPHash),
	}, "sys:auth_gate")
	return ErrDisposableEmailBlocked
}

// RecordLoginDevice records zero-PII device & Zone-1 IP fingerprint on login and checks device Sybil inheritance.
func (s *Service) RecordLoginDevice(ctx context.Context, siteCode string, userID idgen.ID, publicUID, deviceID, riskIPHash, clientType string) {
	if s == nil || s.db == nil || s.idGen == nil || userID == 0 {
		return
	}
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	devHash := ComputeDeviceHMAC(s.piiHMACKey, deviceID)
	if sc == "" || devHash == "" {
		return
	}
	ipHash := strings.TrimSpace(riskIPHash)
	if len(ipHash) > 64 {
		ipHash = ipHash[:64]
	}
	ct := strings.ToUpper(strings.TrimSpace(clientType))
	if ct == "" {
		ct = "WEB"
	}
	actor := "usr:" + strings.TrimSpace(publicUID)
	now := s.clock().UTC().Truncate(time.Microsecond)

	bgCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()

	rowID, err := s.idGen.NextID()
	if err != nil {
		return
	}
	_, err = s.db.ExecContext(bgCtx, `
		INSERT INTO br_user_device_fingerprints (
			id, site_code, user_id, device_id_hash, risk_ip_hash, client_type,
			hit_count, first_seen_at, last_seen_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE
			risk_ip_hash = IF(VALUES(risk_ip_hash) <> '', VALUES(risk_ip_hash), risk_ip_hash),
			client_type  = VALUES(client_type),
			hit_count    = hit_count + 1,
			last_seen_at = VALUES(last_seen_at),
			update_by    = VALUES(update_by),
			updated_at   = VALUES(updated_at)`,
		rowID, sc, userID, devHash, ipHash, ct, now, now, actor, actor, now, now)
	if err != nil {
		log.Printf("[antiabuse] upsert device fingerprint failed user=%d: %v", userID, err)
		return
	}

	// Ensure 1:1 risk profile row exists (idempotent)
	_, _ = s.db.ExecContext(bgCtx, `
		INSERT IGNORE INTO bd_user_risk_profiles (
			user_id, site_code, sybil_reasons_json, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, JSON_ARRAY(), ?, ?, ?, ?)`,
		userID, sc, actor, actor, now, now)

	// Device Sybil inheritance (Luka inheritSybilFlagFromDevice): if this device already has an unreviewed flagged Sybil peer, record signal & flag.
	var peerID idgen.ID
	err = s.db.QueryRowContext(bgCtx, `
		SELECT d.user_id
		FROM br_user_device_fingerprints d
		JOIN bd_user_risk_profiles r ON r.user_id = d.user_id AND r.is_delete = 0
		WHERE d.site_code = ? AND d.device_id_hash = ? AND d.user_id <> ? AND d.is_delete = 0
		  AND r.flagged_sybil = 1 AND r.sybil_reviewed = 0 AND r.is_internal_exempt = 0
		LIMIT 1`, sc, devHash, userID).Scan(&peerID)
	if err == nil && peerID > 0 {
		s.recordSignalBestEffort(bgCtx, sc, userID, SignalDeviceSybilInherit, devHash, peerID, ScoreCrowdedDevice, map[string]any{
			"device_hash_hint": shortHash(devHash),
		}, "sys:device_inherit")
		s.flagCollisionUserBestEffort(bgCtx, sc, userID, publicUID, SybilReason{
			Rule:   SignalDeviceSybilInherit,
			Points: ScoreCrowdedDevice,
			Detail: "shared_device_with_flagged_sybil",
		}, false)
	}
}

// RecordPayoutDestCollision is called when cashout detects a cross-user dest_hmac collision.
// Records the collision signal (+50), immediately flags the attempting user, restricts promos,
// sets account_mode='RISK_WATCH', and alerts ops on FALSE->TRUE transition.
func (s *Service) RecordPayoutDestCollision(ctx context.Context, siteCode string, userID idgen.ID, publicUID, destHMAC string, peerUserID idgen.ID) {
	if s == nil || s.db == nil || userID == 0 {
		return
	}
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	bgCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()

	s.recordSignalBestEffort(bgCtx, sc, userID, SignalPayoutDestCollision, destHMAC, peerUserID, ScorePayoutDestCollision, map[string]any{
		"dest_hash_hint": shortHash(destHMAC),
	}, "sys:payout_collision")
	s.flagCollisionUserBestEffort(bgCtx, sc, userID, publicUID, SybilReason{
		Rule:   SignalPayoutDestCollision,
		Points: ScorePayoutDestCollision,
		Detail: "attempted_duplicate_payout_account",
	}, true)
}

// EnforcePlayerWriteGate enforces Luka-grade Fail-Closed phone verification before value-moving writes,
// plus 30-minute phone OTP reauth before binding/modifying payout accounts.
func (s *Service) EnforcePlayerWriteGate(ctx context.Context, siteCode string, userID idgen.ID, method, path string) error {
	if s == nil || s.db == nil || userID == 0 {
		return nil
	}
	if IsWritePathOpenToUnverifiedPhone(method, path) {
		return nil
	}
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	cfg, _, err := s.GetAntiAbusePolicy(ctx, sc)
	if err != nil {
		return err
	}
	if !cfg.PhoneVerifyGateEnabled {
		return nil
	}

	var phoneVerified, isExempt int
	var phoneReauthAt sql.NullTime
	err = s.db.QueryRowContext(ctx, `
		SELECT phone_verified, is_internal_exempt, phone_reauth_at
		FROM bd_user_risk_profiles
		WHERE user_id = ? AND is_delete = 0`, userID).Scan(&phoneVerified, &isExempt, &phoneReauthAt)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if isExempt == 1 {
		return nil
	}
	if phoneVerified != 1 {
		return ErrPhoneVerificationRequired
	}
	if cfg.PhoneReauthPayoutMinutes > 0 && RequiresRecentPhoneReauth(method, path) {
		now := s.clock().UTC()
		if !phoneReauthAt.Valid || now.Sub(phoneReauthAt.Time.UTC()) > time.Duration(cfg.PhoneReauthPayoutMinutes)*time.Minute {
			return ErrPhoneReauthRequired
		}
	}
	return nil
}

// CheckPromoEligible blocks promo claims (redeem code, weekly check-in, referral bind/accrual)
// for accounts marked promo_restricted or unreviewed flagged_sybil.
func (s *Service) CheckPromoEligible(ctx context.Context, siteCode string, userID idgen.ID) error {
	if s == nil || s.db == nil || userID == 0 {
		return nil
	}
	var promoRest, flagged, reviewed, exempt int
	err := s.db.QueryRowContext(ctx, `
		SELECT promo_restricted, flagged_sybil, sybil_reviewed, is_internal_exempt
		FROM bd_user_risk_profiles
		WHERE user_id = ? AND is_delete = 0`, userID).Scan(&promoRest, &flagged, &reviewed, &exempt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	}
	if exempt == 1 {
		return nil
	}
	if promoRest == 1 || (flagged == 1 && reviewed == 0) {
		return ErrPromoRiskRestricted
	}
	return nil
}

func (s *Service) GetVerificationStatus(ctx context.Context, siteCode string, userID idgen.ID) (VerificationStatusDTO, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	cfg, _, err := s.GetAntiAbusePolicy(ctx, sc)
	if err != nil {
		return VerificationStatusDTO{}, err
	}
	out := VerificationStatusDTO{
		SiteCode:                 sc,
		PhoneGateEnabled:         cfg.PhoneVerifyGateEnabled,
		PhoneReauthWindowMinutes: cfg.PhoneReauthPayoutMinutes,
		PhoneOTPChannel:          cfg.PhoneOTPChannel,
		AllowedCallingCodes:      append([]string(nil), cfg.AllowedCallingCodes...),
	}
	if s.db != nil && userID > 0 {
		var pv, ex, pr, fs, rev int
		var masked string
		var pvat, prat sql.NullTime
		err = s.db.QueryRowContext(ctx, `
			SELECT phone_verified, is_internal_exempt, phone_masked, phone_verified_at, phone_reauth_at,
			       promo_restricted, flagged_sybil, sybil_reviewed
			FROM bd_user_risk_profiles
			WHERE user_id = ? AND is_delete = 0`, userID).Scan(&pv, &ex, &masked, &pvat, &prat, &pr, &fs, &rev)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return VerificationStatusDTO{}, err
		}
		out.PhoneVerified = pv == 1
		out.IsExempt = ex == 1
		out.PhoneMasked = masked
		out.PromoRestricted = pr == 1 || (fs == 1 && rev == 0 && ex == 0)
		out.FlaggedSybil = fs == 1 && rev == 0 && ex == 0
		if pvat.Valid {
			out.PhoneVerifiedAt = pvat.Time.UTC().Format(time.RFC3339)
		}
		if prat.Valid && cfg.PhoneReauthPayoutMinutes > 0 {
			until := prat.Time.UTC().Add(time.Duration(cfg.PhoneReauthPayoutMinutes) * time.Minute)
			if until.After(s.clock().UTC()) {
				out.PhoneReauthValidUntil = until.Format(time.RFC3339)
			}
		}
	}
	out.VerificationRequired = out.PhoneGateEnabled && !out.PhoneVerified && !out.IsExempt
	return out, nil
}

func phoneOTPStoreKey(siteCode string, userID idgen.ID, phoneHMAC string) string {
	return "phone_bind:" + siteCode + ":" + userID.String() + ":" + phoneHMAC
}

// RequestPhoneVerificationOTP sends a 6-digit WhatsApp/SMS OTP via Zone 3 (:18712) without holding any DB lock.
func (s *Service) RequestPhoneVerificationOTP(ctx context.Context, siteCode string, userID idgen.ID, publicUID, rawPhone, locale, riskIPHash string) (PhoneOTPRequestResult, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" || userID == 0 {
		return PhoneOTPRequestResult{}, ErrInvalidInput
	}
	cfg, _, err := s.GetAntiAbusePolicy(ctx, sc)
	if err != nil {
		return PhoneOTPRequestResult{}, err
	}
	e164, masked, err := NormalizeE164Phone(rawPhone, cfg.AllowedCallingCodes)
	if err != nil {
		return PhoneOTPRequestResult{}, err
	}
	phoneHMAC := ComputePhoneHMAC(s.piiHMACKey, e164)

	// Pre-check collision BEFORE wasting an external SMS/WhatsApp OTP credit!
	if s.db != nil {
		var ownerID idgen.ID
		err = s.db.QueryRowContext(ctx, `
			SELECT user_id FROM bd_user_identities
			WHERE provider_namespace = ? AND subject_key = ? AND is_delete = 0
			LIMIT 1`, ProviderPhoneBind, phoneHMAC).Scan(&ownerID)
		if err == nil && ownerID != userID {
			s.recordSignalBestEffort(ctx, sc, userID, SignalPhoneCollision, phoneHMAC, ownerID, ScorePhoneCollision, map[string]any{
				"phone_masked": masked,
			}, "sys:phone_collision")
			s.flagCollisionUserBestEffort(ctx, sc, userID, publicUID, SybilReason{
				Rule:   SignalPhoneCollision,
				Points: ScorePhoneCollision,
				Detail: "attempted_duplicate_phone_binding",
			}, true)
			return PhoneOTPRequestResult{}, ErrPhoneAlreadyBound
		} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return PhoneOTPRequestResult{}, err
		}
	}

	// Rate limit check (per-user cooldown + daily user cap + daily target cap)
	retrySec, rlErr := s.checkAndRecordPhoneRateLimit(sc, userID, phoneHMAC, cfg)
	if rlErr != nil {
		return PhoneOTPRequestResult{
			SiteCode:      sc,
			Channel:       cfg.PhoneOTPChannel,
			PhoneMasked:   masked,
			CooldownSec:   cfg.PhoneCooldownSec,
			RetryAfterSec: retrySec,
		}, rlErr
	}

	code, err := auth.GenerateOTPCode()
	if err != nil {
		return PhoneOTPRequestResult{}, err
	}
	ttl := 10 * time.Minute
	storeKey := phoneOTPStoreKey(sc, userID, phoneHMAC)
	if err := s.otps.Save(ctx, storeKey, code, ttl, auth.OTPMaxAttempts); err != nil {
		return PhoneOTPRequestResult{}, err
	}
	if s.hub == nil {
		_ = s.otps.Delete(ctx, storeKey)
		return PhoneOTPRequestResult{}, ErrOTPDeliveryFailed
	}
	if err := s.hub.SendOTP(ctx, auth.OTPSendRequest{
		Channel:     cfg.PhoneOTPChannel,
		Destination: e164,
		Code:        code,
		SiteCode:    sc,
		Locale:      strings.TrimSpace(locale),
		TTLSeconds:  int(ttl.Seconds()),
	}); err != nil {
		_ = s.otps.Delete(ctx, storeKey)
		return PhoneOTPRequestResult{}, ErrOTPDeliveryFailed
	}

	return PhoneOTPRequestResult{
		SiteCode:     sc,
		Channel:      cfg.PhoneOTPChannel,
		PhoneMasked:  masked,
		ExpiresInSec: int(ttl.Seconds()),
		CooldownSec:  cfg.PhoneCooldownSec,
	}, nil
}

func (s *Service) checkAndRecordPhoneRateLimit(siteCode string, userID idgen.ID, phoneHMAC string, cfg siteconfig.AntiAbusePolicyConfig) (int, error) {
	now := s.clock().UTC()
	dayKey := now.Format("2006-01-02")
	uKey := siteCode + ":" + userID.String()
	tKey := siteCode + ":" + phoneHMAC

	s.rlMu.Lock()
	defer s.rlMu.Unlock()

	ue := s.userPhoneRL[uKey]
	if ue.dayKey != dayKey {
		ue.dayKey = dayKey
		ue.dayCount = 0
	}
	if !ue.lastSentAt.IsZero() {
		elapsed := now.Sub(ue.lastSentAt)
		cd := time.Duration(cfg.PhoneCooldownSec) * time.Second
		if elapsed < cd {
			rem := int((cd - elapsed + time.Second - 1) / time.Second)
			if rem < 1 {
				rem = 1
			}
			return rem, ErrPhoneCooldown
		}
	}
	if ue.dayCount >= cfg.PhoneDailyUserCap {
		return 3600, ErrPhoneDailyLimit
	}

	te := s.targetPhoneRL[tKey]
	if te.dayKey != dayKey {
		te.dayKey = dayKey
		te.dayCount = 0
	}
	if te.dayCount >= cfg.PhoneDailyTargetCap {
		return 3600, ErrPhoneDailyLimit
	}

	ue.lastSentAt = now
	ue.dayCount++
	te.lastSentAt = now
	te.dayCount++
	s.userPhoneRL[uKey] = ue
	s.targetPhoneRL[tKey] = te
	return 0, nil
}

// VerifyPhoneOTP verifies the 6-digit phone OTP, enforces global 1-phone-1-account uniqueness,
// persists zero-PII identity & verification claim, and updates phone_verified + phone_reauth_at.
func (s *Service) VerifyPhoneOTP(ctx context.Context, siteCode string, userID idgen.ID, publicUID, rawPhone, rawCode string) (VerificationStatusDTO, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" || userID == 0 {
		return VerificationStatusDTO{}, ErrInvalidInput
	}
	cfg, _, err := s.GetAntiAbusePolicy(ctx, sc)
	if err != nil {
		return VerificationStatusDTO{}, err
	}
	e164, masked, err := NormalizeE164Phone(rawPhone, cfg.AllowedCallingCodes)
	if err != nil {
		return VerificationStatusDTO{}, err
	}
	code := strings.TrimSpace(rawCode)
	if len(code) != 6 {
		return VerificationStatusDTO{}, ErrOTPInvalid
	}
	phoneHMAC := ComputePhoneHMAC(s.piiHMACKey, e164)
	storeKey := phoneOTPStoreKey(sc, userID, phoneHMAC)
	if err := s.otps.VerifyAndConsume(ctx, storeKey, code); err != nil {
		return VerificationStatusDTO{}, ErrOTPInvalid
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "usr:" + strings.TrimSpace(publicUID)

	if s.db != nil {
		tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
		if err != nil {
			return VerificationStatusDTO{}, err
		}
		defer func() { _ = tx.Rollback() }()

		// [T0-1 Layer 1.1] Lock bd_users(id)
		var uSite string
		var frozenInt int
		if err := tx.QueryRowContext(ctx, `SELECT site_code, is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&uSite, &frozenInt); err != nil {
			return VerificationStatusDTO{}, ErrUserNotFound
		}
		if frozenInt == 1 {
			return VerificationStatusDTO{}, auth.ErrAccountFrozen
		}

		// Check if another user owns this phone_hmac
		var ownerID idgen.ID
		err = tx.QueryRowContext(ctx, `
			SELECT user_id FROM bd_user_identities
			WHERE provider_namespace = ? AND subject_key = ? AND is_delete = 0
			LIMIT 1`, ProviderPhoneBind, phoneHMAC).Scan(&ownerID)
		if err == nil && ownerID != userID {
			_ = tx.Rollback()
			s.recordSignalBestEffort(ctx, sc, userID, SignalPhoneCollision, phoneHMAC, ownerID, ScorePhoneCollision, map[string]any{
				"phone_masked": masked,
			}, "sys:phone_collision")
			s.flagCollisionUserBestEffort(ctx, sc, userID, publicUID, SybilReason{
				Rule:   SignalPhoneCollision,
				Points: ScorePhoneCollision,
				Detail: "attempted_duplicate_phone_binding",
			}, true)
			return VerificationStatusDTO{}, ErrPhoneAlreadyBound
		} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return VerificationStatusDTO{}, err
		}

		// If this user had a different previously bound phone, soft-delete it first so only 1 active PHONE_BIND exists per user
		if ownerID == 0 {
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_user_identities
				SET is_delete = 1, update_by = ?, updated_at = ?
				WHERE user_id = ? AND provider_namespace = ? AND is_delete = 0`,
				actor, now, userID, ProviderPhoneBind); err != nil {
				return VerificationStatusDTO{}, err
			}
			identID, err := s.idGen.NextID()
			if err != nil {
				return VerificationStatusDTO{}, err
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO bd_user_identities (
					id, user_id, provider_namespace, subject_key, verified_at,
					is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
				identID, userID, ProviderPhoneBind, phoneHMAC, now, actor, actor, now, now); err != nil {
				if isDupKeyErr(err) {
					return VerificationStatusDTO{}, ErrPhoneAlreadyBound
				}
				return VerificationStatusDTO{}, err
			}
		} else {
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_user_identities SET verified_at = ?, update_by = ?, updated_at = ?
				WHERE user_id = ? AND provider_namespace = ? AND subject_key = ? AND is_delete = 0`,
				now, actor, now, userID, ProviderPhoneBind, phoneHMAC); err != nil {
				return VerificationStatusDTO{}, err
			}
		}

		claimID, err := s.idGen.NextID()
		if err != nil {
			return VerificationStatusDTO{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO bd_user_verification_claims (
				id, user_id, claim_type, claim_hmac, assurance_level, verified_at,
				is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, 'MEDIUM', ?, 0, ?, ?, ?, ?)`,
			claimID, userID, ClaimTypePhoneVerified, phoneHMAC, now, actor, actor, now, now); err != nil {
			return VerificationStatusDTO{}, err
		}

		if _, err := tx.ExecContext(ctx, `
			INSERT INTO bd_user_risk_profiles (
				user_id, site_code, phone_verified, phone_verified_at, phone_reauth_at, phone_masked,
				sybil_reasons_json, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, 1, ?, ?, ?, JSON_ARRAY(), ?, ?, ?, ?)
			ON DUPLICATE KEY UPDATE
				phone_verified    = 1,
				phone_verified_at = COALESCE(phone_verified_at, VALUES(phone_verified_at)),
				phone_reauth_at   = VALUES(phone_reauth_at),
				phone_masked      = VALUES(phone_masked),
				version           = version + 1,
				update_by         = VALUES(update_by),
				updated_at        = VALUES(updated_at)`,
			userID, sc, now, now, masked, actor, actor, now, now); err != nil {
			return VerificationStatusDTO{}, err
		}

		if err := tx.Commit(); err != nil {
			return VerificationStatusDTO{}, err
		}
	}

	return s.GetVerificationStatus(ctx, sc, userID)
}

// --- Admin Management & Queries ---

func (s *Service) ListFlaggedUsers(ctx context.Context, op adminauth.Operator, siteCode, filterMode, queryUID string, limit int) ([]FlaggedUserRowDTO, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(sc) {
		return nil, adminauth.ErrSiteForbidden
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	where := []string{"u.site_code = ?", "u.is_delete = 0"}
	args := []any{sc}

	switch strings.ToUpper(strings.TrimSpace(filterMode)) {
	case "FLAGGED_UNREVIEWED", "":
		where = append(where, "COALESCE(r.flagged_sybil, 0) = 1", "COALESCE(r.sybil_reviewed, 0) = 0")
	case "FLAGGED_ALL":
		where = append(where, "COALESCE(r.flagged_sybil, 0) = 1")
	case "RESTRICTED":
		where = append(where, "(COALESCE(r.promo_restricted, 0) = 1 OR COALESCE(r.auto_restricted, 0) = 1 OR u.is_frozen = 1)")
	case "REVIEWED":
		where = append(where, "COALESCE(r.sybil_reviewed, 0) = 1")
	case "ALL":
		// all users with a risk profile or recent accounts
	}

	if q := strings.TrimSpace(queryUID); q != "" {
		where = append(where, "u.public_uid LIKE ?")
		args = append(args, "%"+q+"%")
	}
	args = append(args, limit)

	sqlStr := `
		SELECT u.id, u.public_uid, u.site_code, u.account_mode, u.is_frozen,
		       COALESCE(r.phone_verified, 0), COALESCE(r.phone_masked, ''), COALESCE(r.is_internal_exempt, 0),
		       COALESCE(r.sybil_score, 0), COALESCE(r.flagged_sybil, 0), COALESCE(r.sybil_reviewed, 0),
		       COALESCE(r.promo_restricted, 0), COALESCE(r.auto_restricted, 0), COALESCE(r.restriction_reason, ''),
		       COALESCE(r.sybil_reasons_json, JSON_ARRAY()), r.last_scored_at,
		       COALESCE(r.updated_at, u.updated_at),
		       (SELECT COUNT(1) FROM br_user_device_fingerprints d WHERE d.site_code = ? AND d.user_id = u.id AND d.is_delete = 0)
		FROM bd_users u
		LEFT JOIN bd_user_risk_profiles r ON r.user_id = u.id AND r.is_delete = 0
		WHERE ` + strings.Join(where, " AND ") + `
		ORDER BY COALESCE(r.sybil_score, 0) DESC, u.id DESC
		LIMIT ?`

	rows, err := s.db.QueryContext(ctx, sqlStr, append([]any{sc}, args...)...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]FlaggedUserRowDTO, 0, limit)
	for rows.Next() {
		var row FlaggedUserRowDTO
		var uid idgen.ID
		var fz, pv, ex, fs, rev, pr, ar int
		var reasonsRaw []byte
		var lastScored sql.NullTime
		var updatedAt time.Time
		if err := rows.Scan(
			&uid, &row.PublicUID, &row.SiteCode, &row.AccountMode, &fz,
			&pv, &row.PhoneMasked, &ex,
			&row.SybilScore, &fs, &rev,
			&pr, &ar, &row.RestrictionReason,
			&reasonsRaw, &lastScored, &updatedAt, &row.DeviceCount,
		); err != nil {
			return nil, err
		}
		row.UserID = uid.String()
		row.IsFrozen = fz == 1
		row.PhoneVerified = pv == 1
		row.IsInternalExempt = ex == 1
		row.FlaggedSybil = fs == 1
		row.SybilReviewed = rev == 1
		row.PromoRestricted = pr == 1
		row.AutoRestricted = ar == 1
		row.Reasons = parseReasons(reasonsRaw)
		if lastScored.Valid {
			row.LastScoredAt = lastScored.Time.UTC().Format(time.RFC3339)
		}
		row.UpdatedAt = updatedAt.UTC().Format(time.RFC3339)
		out = append(out, row)
	}
	return out, rows.Err()
}

func (s *Service) GetUserSignals(ctx context.Context, op adminauth.Operator, userID idgen.ID) (UserSignalsDetailDTO, error) {
	if userID == 0 {
		return UserSignalsDetailDTO{}, ErrInvalidInput
	}
	var prof FlaggedUserRowDTO
	var uid idgen.ID
	var fz, pv, ex, fs, rev, pr, ar int
	var reasonsRaw []byte
	var lastScored sql.NullTime
	var updatedAt time.Time
	err := s.db.QueryRowContext(ctx, `
		SELECT u.id, u.public_uid, u.site_code, u.account_mode, u.is_frozen,
		       COALESCE(r.phone_verified, 0), COALESCE(r.phone_masked, ''), COALESCE(r.is_internal_exempt, 0),
		       COALESCE(r.sybil_score, 0), COALESCE(r.flagged_sybil, 0), COALESCE(r.sybil_reviewed, 0),
		       COALESCE(r.promo_restricted, 0), COALESCE(r.auto_restricted, 0), COALESCE(r.restriction_reason, ''),
		       COALESCE(r.sybil_reasons_json, JSON_ARRAY()), r.last_scored_at,
		       COALESCE(r.updated_at, u.updated_at),
		       (SELECT COUNT(1) FROM br_user_device_fingerprints d WHERE d.user_id = u.id AND d.is_delete = 0)
		FROM bd_users u
		LEFT JOIN bd_user_risk_profiles r ON r.user_id = u.id AND r.is_delete = 0
		WHERE u.id = ? AND u.is_delete = 0`, userID).Scan(
		&uid, &prof.PublicUID, &prof.SiteCode, &prof.AccountMode, &fz,
		&pv, &prof.PhoneMasked, &ex,
		&prof.SybilScore, &fs, &rev,
		&pr, &ar, &prof.RestrictionReason,
		&reasonsRaw, &lastScored, &updatedAt, &prof.DeviceCount,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return UserSignalsDetailDTO{}, ErrUserNotFound
		}
		return UserSignalsDetailDTO{}, err
	}
	if !op.CanAccessSite(prof.SiteCode) {
		return UserSignalsDetailDTO{}, adminauth.ErrSiteForbidden
	}
	prof.UserID = uid.String()
	prof.IsFrozen = fz == 1
	prof.PhoneVerified = pv == 1
	prof.IsInternalExempt = ex == 1
	prof.FlaggedSybil = fs == 1
	prof.SybilReviewed = rev == 1
	prof.PromoRestricted = pr == 1
	prof.AutoRestricted = ar == 1
	prof.Reasons = parseReasons(reasonsRaw)
	if lastScored.Valid {
		prof.LastScoredAt = lastScored.Time.UTC().Format(time.RFC3339)
	}
	prof.UpdatedAt = updatedAt.UTC().Format(time.RFC3339)

	// Load recent signals
	sigRows, err := s.db.QueryContext(ctx, `
		SELECT e.id, e.site_code, e.user_id, e.signal_type, e.fingerprint_hash,
		       COALESCE(pu.public_uid, ''), e.points_hint, e.meta_json, e.created_at
		FROM br_risk_signal_events e
		LEFT JOIN bd_users pu ON pu.id = e.peer_user_id AND e.peer_user_id > 0
		WHERE e.site_code = ? AND (e.user_id = ? OR e.peer_user_id = ?) AND e.is_delete = 0
		ORDER BY e.id DESC LIMIT 50`, prof.SiteCode, userID, userID)
	if err != nil {
		return UserSignalsDetailDTO{}, err
	}
	defer func() { _ = sigRows.Close() }()
	signals := make([]SignalEventDTO, 0)
	for sigRows.Next() {
		var ev SignalEventDTO
		var eid, euid idgen.ID
		var fp string
		var metaRaw []byte
		var cat time.Time
		if err := sigRows.Scan(&eid, &ev.SiteCode, &euid, &ev.SignalType, &fp, &ev.PeerPublicUID, &ev.PointsHint, &metaRaw, &cat); err != nil {
			return UserSignalsDetailDTO{}, err
		}
		ev.ID = eid.String()
		ev.UserID = euid.String()
		ev.FingerprintHint = shortHash(fp)
		_ = json.Unmarshal(metaRaw, &ev.Meta)
		if ev.Meta == nil {
			ev.Meta = map[string]any{}
		}
		ev.CreatedAt = cat.UTC().Format(time.RFC3339)
		signals = append(signals, ev)
	}

	// Load shared device peers (zero PII)
	peerRows, err := s.db.QueryContext(ctx, `
		SELECT DISTINCT d2.user_id, u2.public_uid, d2.device_id_hash,
		       COALESCE(r2.flagged_sybil, 0), COALESCE(r2.sybil_reviewed, 0), u2.is_frozen
		FROM br_user_device_fingerprints d1
		JOIN br_user_device_fingerprints d2
		  ON d2.site_code = d1.site_code AND d2.device_id_hash = d1.device_id_hash AND d2.user_id <> d1.user_id AND d2.is_delete = 0
		JOIN bd_users u2 ON u2.id = d2.user_id AND u2.is_delete = 0
		LEFT JOIN bd_user_risk_profiles r2 ON r2.user_id = d2.user_id AND r2.is_delete = 0
		WHERE d1.site_code = ? AND d1.user_id = ? AND d1.is_delete = 0
		ORDER BY d2.user_id DESC LIMIT 50`, prof.SiteCode, userID)
	if err != nil {
		return UserSignalsDetailDTO{}, err
	}
	defer func() { _ = peerRows.Close() }()
	peers := make([]DeviceClusterPeerDTO, 0)
	for peerRows.Next() {
		var p DeviceClusterPeerDTO
		var puid idgen.ID
		var dh string
		var pfs, prev, pfz int
		if err := peerRows.Scan(&puid, &p.PublicUID, &dh, &pfs, &prev, &pfz); err != nil {
			return UserSignalsDetailDTO{}, err
		}
		p.UserID = puid.String()
		p.DeviceHash8 = shortHash(dh)
		p.FlaggedSybil = pfs == 1
		p.SybilReviewed = prev == 1
		p.IsFrozen = pfz == 1
		peers = append(peers, p)
	}

	return UserSignalsDetailDTO{
		Profile:     prof,
		Signals:     signals,
		SharedPeers: peers,
	}, nil
}

// ReviewUser allows Risk Approvers / Super Admins to whitelist, restrict promos, clear auto-restrict, or freeze an account.
func (s *Service) ReviewUser(ctx context.Context, op adminauth.Operator, userID idgen.ID, req ReviewActionInput, requestID string) (FlaggedUserRowDTO, error) {
	if userID == 0 || strings.TrimSpace(req.Reason) == "" {
		return FlaggedUserRowDTO{}, fmt.Errorf("%w: user_id and reason are required", ErrInvalidInput)
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := op.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return FlaggedUserRowDTO{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var siteCode, pubUID, accountMode string
	var frozenInt int
	if err := tx.QueryRowContext(ctx, `
		SELECT site_code, public_uid, account_mode, is_frozen
		FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&siteCode, &pubUID, &accountMode, &frozenInt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return FlaggedUserRowDTO{}, ErrUserNotFound
		}
		return FlaggedUserRowDTO{}, err
	}
	if !op.CanAccessSite(siteCode) {
		return FlaggedUserRowDTO{}, adminauth.ErrSiteForbidden
	}

	// Ensure profile row exists
	if _, err := tx.ExecContext(ctx, `
		INSERT IGNORE INTO bd_user_risk_profiles (
			user_id, site_code, sybil_reasons_json, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, JSON_ARRAY(), ?, ?, ?, ?)`,
		userID, siteCode, actor, actor, now, now); err != nil {
		return FlaggedUserRowDTO{}, err
	}

	var curRev, curPromo, curAuto, curFlagged int
	var curReason string
	if err := tx.QueryRowContext(ctx, `
		SELECT sybil_reviewed, promo_restricted, auto_restricted, flagged_sybil, restriction_reason
		FROM bd_user_risk_profiles WHERE user_id = ? FOR UPDATE`, userID).Scan(&curRev, &curPromo, &curAuto, &curFlagged, &curReason); err != nil {
		return FlaggedUserRowDTO{}, err
	}

	nextRev := curRev
	nextPromo := curPromo
	nextAuto := curAuto
	nextFlagged := curFlagged
	nextMode := accountMode
	nextFrozen := frozenInt
	nextReason := strings.TrimSpace(req.Reason)

	if req.SybilReviewed != nil {
		if *req.SybilReviewed {
			nextRev = 1
			nextFlagged = 0
			nextAuto = 0
			nextPromo = 0
			if nextMode == "RISK_WATCH" {
				nextMode = "NORMAL"
			}
		} else {
			nextRev = 0
		}
	}
	if req.PromoRestricted != nil {
		if *req.PromoRestricted {
			nextPromo = 1
		} else {
			nextPromo = 0
		}
	}
	if req.ClearAutoRestrict != nil && *req.ClearAutoRestrict {
		nextAuto = 0
	}
	if req.FreezeAccount != nil {
		if *req.FreezeAccount {
			nextFrozen = 1
		} else {
			nextFrozen = 0
		}
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_user_risk_profiles
		SET sybil_reviewed = ?, flagged_sybil = ?, promo_restricted = ?, auto_restricted = ?,
		    restriction_reason = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE user_id = ?`,
		nextRev, nextFlagged, nextPromo, nextAuto, nextReason, actor, now, userID); err != nil {
		return FlaggedUserRowDTO{}, err
	}

	if nextMode != accountMode || nextFrozen != frozenInt {
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_users SET account_mode = ?, is_frozen = ?, update_by = ?, updated_at = ?
			WHERE id = ?`, nextMode, nextFrozen, actor, now, userID); err != nil {
			return FlaggedUserRowDTO{}, err
		}
		if nextFrozen == 1 {
			_, _ = tx.ExecContext(ctx, `
				UPDATE bd_user_sessions SET revoked_at = ?, update_by = ?, updated_at = ?
				WHERE user_id = ? AND revoked_at IS NULL AND is_delete = 0`, now, actor, now, userID)
		}
	}

	if err := tx.Commit(); err != nil {
		return FlaggedUserRowDTO{}, err
	}

	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, siteCode, "RISK_SYBIL_REVIEW", "USER", pubUID, requestID, map[string]any{
			"sybil_reviewed": curRev == 1, "promo_restricted": curPromo == 1, "auto_restricted": curAuto == 1, "is_frozen": frozenInt == 1,
		}, map[string]any{
			"sybil_reviewed": nextRev == 1, "promo_restricted": nextPromo == 1, "auto_restricted": nextAuto == 1, "is_frozen": nextFrozen == 1, "reason": nextReason,
		})
	}

	detail, err := s.GetUserSignals(ctx, op, userID)
	if err != nil {
		return FlaggedUserRowDTO{}, err
	}
	return detail.Profile, nil
}

// AdminPhoneOverride lets authorized risk staff exempt internal test accounts or manually verify a player's phone.
func (s *Service) AdminPhoneOverride(ctx context.Context, op adminauth.Operator, userID idgen.ID, req PhoneOverrideInput, requestID string) (FlaggedUserRowDTO, error) {
	if userID == 0 || strings.TrimSpace(req.Reason) == "" {
		return FlaggedUserRowDTO{}, fmt.Errorf("%w: user_id and reason are required", ErrInvalidInput)
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := op.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return FlaggedUserRowDTO{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var siteCode, pubUID string
	if err := tx.QueryRowContext(ctx, `SELECT site_code, public_uid FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&siteCode, &pubUID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return FlaggedUserRowDTO{}, ErrUserNotFound
		}
		return FlaggedUserRowDTO{}, err
	}
	if !op.CanAccessSite(siteCode) {
		return FlaggedUserRowDTO{}, adminauth.ErrSiteForbidden
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT IGNORE INTO bd_user_risk_profiles (
			user_id, site_code, sybil_reasons_json, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, JSON_ARRAY(), ?, ?, ?, ?)`,
		userID, siteCode, actor, actor, now, now); err != nil {
		return FlaggedUserRowDTO{}, err
	}

	if req.IsInternalExempt != nil {
		val := 0
		if *req.IsInternalExempt {
			val = 1
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_user_risk_profiles SET is_internal_exempt = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE user_id = ?`, val, actor, now, userID); err != nil {
			return FlaggedUserRowDTO{}, err
		}
	}

	if req.MarkPhoneVerified != nil && *req.MarkPhoneVerified {
		masked := "+**ADMIN"
		if strings.TrimSpace(req.PhoneE164) != "" {
			e164, m, pErr := NormalizeE164Phone(req.PhoneE164, nil)
			if pErr != nil {
				return FlaggedUserRowDTO{}, pErr
			}
			masked = m
			phoneHMAC := ComputePhoneHMAC(s.piiHMACKey, e164)
			var otherID idgen.ID
			err = tx.QueryRowContext(ctx, `
				SELECT user_id FROM bd_user_identities
				WHERE provider_namespace = ? AND subject_key = ? AND is_delete = 0 LIMIT 1`,
				ProviderPhoneBind, phoneHMAC).Scan(&otherID)
			if err == nil && otherID != userID {
				return FlaggedUserRowDTO{}, ErrPhoneAlreadyBound
			}
			if otherID == 0 {
				_, _ = tx.ExecContext(ctx, `
					UPDATE bd_user_identities SET is_delete = 1, update_by = ?, updated_at = ?
					WHERE user_id = ? AND provider_namespace = ? AND is_delete = 0`, actor, now, userID, ProviderPhoneBind)
				identID, err := s.idGen.NextID()
				if err != nil {
					return FlaggedUserRowDTO{}, err
				}
				if _, err := tx.ExecContext(ctx, `
					INSERT INTO bd_user_identities (
						id, user_id, provider_namespace, subject_key, verified_at, is_delete, create_by, update_by, created_at, updated_at
					) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
					identID, userID, ProviderPhoneBind, phoneHMAC, now, actor, actor, now, now); err != nil {
					return FlaggedUserRowDTO{}, err
				}
			}
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_user_risk_profiles
			SET phone_verified = 1, phone_verified_at = COALESCE(phone_verified_at, ?), phone_reauth_at = ?, phone_masked = ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE user_id = ?`, now, now, masked, actor, now, userID); err != nil {
			return FlaggedUserRowDTO{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return FlaggedUserRowDTO{}, err
	}

	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, siteCode, "RISK_PHONE_OVERRIDE", "USER", pubUID, requestID, nil, map[string]any{
			"is_internal_exempt":  req.IsInternalExempt,
			"mark_phone_verified": req.MarkPhoneVerified,
			"reason":              strings.TrimSpace(req.Reason),
		})
	}

	detail, err := s.GetUserSignals(ctx, op, userID)
	if err != nil {
		return FlaggedUserRowDTO{}, err
	}
	return detail.Profile, nil
}

// --- Internal best-effort signal & flag helpers ---

func (s *Service) recordSignalBestEffort(ctx context.Context, siteCode string, userID idgen.ID, sigType, fpHash string, peerUserID idgen.ID, points int, meta map[string]any, actor string) {
	if s == nil || s.db == nil || s.idGen == nil || siteCode == "" {
		return
	}
	bgCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	sigID, err := s.idGen.NextID()
	if err != nil {
		return
	}
	if meta == nil {
		meta = map[string]any{}
	}
	metaBytes, _ := json.Marshal(meta)
	now := s.clock().UTC().Truncate(time.Microsecond)
	if len(fpHash) > 64 {
		fpHash = fpHash[:64]
	}
	_, err = s.db.ExecContext(bgCtx, `
		INSERT INTO br_risk_signal_events (
			id, site_code, user_id, signal_type, fingerprint_hash, peer_user_id, points_hint, meta_json,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		sigID, siteCode, userID, sigType, fpHash, peerUserID, points, string(metaBytes), actor, actor, now, now)
	if err != nil {
		log.Printf("[antiabuse] insert signal failed type=%s user=%d: %v", sigType, userID, err)
	}
}

func (s *Service) flagCollisionUserBestEffort(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, reason SybilReason, restrictPromo bool) {
	if s == nil || s.db == nil || userID == 0 {
		return
	}
	bgCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()

	cfg, _, _ := s.GetAntiAbusePolicy(bgCtx, siteCode)
	now := s.clock().UTC().Truncate(time.Microsecond)

	tx, err := s.db.BeginTx(bgCtx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return
	}
	defer func() { _ = tx.Rollback() }()

	_, _ = tx.ExecContext(bgCtx, `
		INSERT IGNORE INTO bd_user_risk_profiles (
			user_id, site_code, sybil_reasons_json, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, JSON_ARRAY(), 'sys:antiabuse', 'sys:antiabuse', ?, ?)`, userID, siteCode, now, now)

	var curScore, curFlagged, curReviewed, curExempt, curPromo int
	var reasonsRaw []byte
	if err := tx.QueryRowContext(bgCtx, `
		SELECT sybil_score, flagged_sybil, sybil_reviewed, is_internal_exempt, promo_restricted, sybil_reasons_json
		FROM bd_user_risk_profiles WHERE user_id = ? FOR UPDATE`, userID).Scan(
		&curScore, &curFlagged, &curReviewed, &curExempt, &curPromo, &reasonsRaw); err != nil {
		return
	}
	if curExempt == 1 || curReviewed == 1 {
		return
	}

	reasons := mergeReason(parseReasons(reasonsRaw), reason)
	newScore := sumReasonPoints(reasons)
	newFlagged := curFlagged
	if newScore >= cfg.SybilFlagThreshold {
		newFlagged = 1
	}
	newPromo := curPromo
	if restrictPromo && newFlagged == 1 {
		newPromo = 1
	}
	reasonsBytes, _ := json.Marshal(reasons)

	if _, err := tx.ExecContext(bgCtx, `
		UPDATE bd_user_risk_profiles
		SET sybil_score = ?, flagged_sybil = ?, promo_restricted = ?, sybil_reasons_json = ?,
		    restriction_reason = IF(restriction_reason = '', ?, restriction_reason),
		    last_scored_at = ?, version = version + 1, update_by = 'sys:antiabuse', updated_at = ?
		WHERE user_id = ?`,
		newScore, newFlagged, newPromo, string(reasonsBytes), reason.Rule+": "+reason.Detail, now, now, userID); err != nil {
		return
	}
	if newFlagged == 1 {
		_, _ = tx.ExecContext(bgCtx, `
			UPDATE bd_users SET account_mode = 'RISK_WATCH', update_by = 'sys:antiabuse', updated_at = ?
			WHERE id = ? AND account_mode = 'NORMAL' AND is_delete = 0`, now, userID)
	}
	if err := tx.Commit(); err != nil {
		return
	}

	if curFlagged == 0 && newFlagged == 1 {
		s.emitSybilAlert(bgCtx, siteCode, userID, publicUID, newScore, reason.Rule, newPromo == 1)
	}
}

func (s *Service) emitSybilAlert(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, score int, summary string, restricted bool) {
	if s.adminNotif == nil {
		return
	}
	uid := strings.TrimSpace(publicUID)
	if uid == "" {
		uid = userID.String()
	}
	restText := "NO"
	if restricted {
		restText = "PROMO_RESTRICTED"
	}
	s.adminNotif.EmitAlertBestEffort(ctx, adminnotif.EmitAlertInput{
		SiteCode:     siteCode,
		TemplateCode: TemplateSybilFlagged,
		Category:     TemplateSybilFlagged,
		Severity:     "WARN",
		RefType:      "USER",
		RefID:        uid,
		DedupKey:     "sybil_flag:" + siteCode + ":" + userID.String(),
		TargetParams: map[string]any{"uid": uid},
		Vars: map[string]any{
			"public_uid":      uid,
			"sybil_score":     strconv.Itoa(score),
			"reason_summary":  summary,
			"restricted_flag": restText,
			"ref_id":          uid,
		},
		Detail: map[string]any{
			"user_id":    userID.String(),
			"public_uid": uid,
			"score":      score,
			"summary":    summary,
			"restricted": restricted,
		},
	})
}

func parseReasons(raw []byte) []SybilReason {
	if len(raw) == 0 {
		return []SybilReason{}
	}
	var out []SybilReason
	if err := json.Unmarshal(raw, &out); err != nil || out == nil {
		return []SybilReason{}
	}
	return out
}

func mergeReason(existing []SybilReason, next SybilReason) []SybilReason {
	for i := range existing {
		if existing[i].Rule == next.Rule {
			if next.Points > existing[i].Points {
				existing[i].Points = next.Points
			}
			existing[i].Detail = next.Detail
			return existing
		}
	}
	return append(existing, next)
}

func sumReasonPoints(reasons []SybilReason) int {
	total := 0
	for _, r := range reasons {
		total += r.Points
	}
	return total
}

func shortHash(h string) string {
	s := strings.TrimSpace(h)
	if len(s) <= 12 {
		return s
	}
	return s[:12]
}

func isDupKeyErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "duplicate entry") || strings.Contains(msg, "error 1062")
}
