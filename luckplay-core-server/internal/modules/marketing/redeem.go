package marketing

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

func normalizeRedeemCode(raw string) string {
	return strings.ToUpper(strings.TrimSpace(raw))
}

func isValidRedeemCodeFormat(code string) bool {
	if len(code) < 4 || len(code) > 32 {
		return false
	}
	for i := 0; i < len(code); i++ {
		c := code[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

func maskRedeemCode(code string) string {
	if len(code) <= 4 {
		return "****"
	}
	return code[:2] + "****" + code[len(code)-2:]
}

func (s *Service) computeRedeemCodeHMAC(normCode string) string {
	mac := hmac.New(sha256.New, []byte(s.codeHMACKey))
	_, _ = mac.Write([]byte("luckplay:redeem-code:v1:" + normCode))
	return hex.EncodeToString(mac.Sum(nil))
}

type CreateRedeemCodeRequest struct {
	SiteCode            string    `json:"site_code"`
	PlainCode           string    `json:"plain_code"`
	CampaignLabel       string    `json:"campaign_label"`
	RewardMinor         int64     `json:"reward_minor"`
	RequireFirstDeposit bool      `json:"require_first_deposit"`
	MaxUses             int       `json:"max_uses"`
	EscrowPoolCode      string    `json:"escrow_pool_code"`
	StartsAtUTC         time.Time `json:"starts_at"`
	ExpiresAtUTC        time.Time `json:"expires_at"`
}

func (s *Service) CreateRedeemCode(ctx context.Context, op adminauth.Operator, req CreateRedeemCodeRequest, requestID string) (RedeemCode, error) {
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if !op.CanAccessSite(site) {
		return RedeemCode{}, adminauth.ErrSiteForbidden
	}
	code := normalizeRedeemCode(req.PlainCode)
	if !isValidRedeemCodeFormat(code) {
		return RedeemCode{}, fmt.Errorf("%w: code must be 4..32 uppercase alphanumeric chars", ErrInvalidInput)
	}
	label := strings.TrimSpace(req.CampaignLabel)
	if label == "" {
		label = "Promo Code"
	}
	if req.RewardMinor <= 0 || req.MaxUses < 1 {
		return RedeemCode{}, fmt.Errorf("%w: reward_minor > 0 and max_uses >= 1 required", ErrInvalidInput)
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	startsAt := req.StartsAtUTC.UTC().Truncate(time.Microsecond)
	if startsAt.IsZero() {
		startsAt = now
	}
	expiresAt := req.ExpiresAtUTC.UTC().Truncate(time.Microsecond)
	if !expiresAt.After(startsAt) || !expiresAt.After(now) {
		return RedeemCode{}, fmt.Errorf("%w: expires_at must be in the future and after starts_at", ErrInvalidInput)
	}
	poolCode := strings.ToUpper(strings.TrimSpace(req.EscrowPoolCode))
	if err := s.verifyActiveEscrowPool(ctx, site, poolCode); err != nil {
		return RedeemCode{}, err
	}
	st, err := s.siteCfg.GetSiteForOperator(ctx, op, site)
	if err != nil {
		return RedeemCode{}, err
	}

	id, err := s.idGen.NextID()
	if err != nil {
		return RedeemCode{}, err
	}
	codeHMAC := s.computeRedeemCodeHMAC(code)
	codeMask := maskRedeemCode(code)
	reqFDInt := 0
	if req.RequireFirstDeposit {
		reqFDInt = 1
	}
	actor := op.ActorTag()

	_, err = s.db.ExecContext(ctx, `
		INSERT INTO mkt_redeem_codes (
			id, site_code, code_hmac, code_mask, campaign_label, currency,
			reward_kind, reward_minor, reward_spec_json, require_first_deposit,
			max_uses, used_count, escrow_pool_code, starts_at, expires_at, status,
			version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, 'CREDIT', ?, '{}', ?, ?, 0, ?, ?, ?, 'ACTIVE', 1, 0, ?, ?, ?, ?)`,
		id, site, codeHMAC, codeMask, label, st.Currency,
		req.RewardMinor, reqFDInt, req.MaxUses, poolCode, startsAt, expiresAt,
		actor, actor, now, now)
	if err != nil {
		if isMySQLDup(err) {
			return RedeemCode{}, ErrDuplicateCode
		}
		return RedeemCode{}, err
	}

	out := RedeemCode{
		ID:                  id,
		SiteCode:            site,
		CodeMask:            codeMask,
		PlainCodeOnce:       code, // returned ONCE on creation, never persisted in plaintext
		CampaignLabel:       label,
		Currency:            st.Currency,
		RewardKind:          GrantKindCredit,
		RewardMinor:         req.RewardMinor,
		RewardSpecJSON:      []byte("{}"),
		RequireFirstDeposit: req.RequireFirstDeposit,
		MaxUses:             req.MaxUses,
		UsedCount:           0,
		EscrowPoolCode:      poolCode,
		StartsAt:            startsAt,
		EndsAt:              expiresAt,
		Status:              "ACTIVE",
		Version:             1,
		CreatedAt:           now,
	}
	if s.adminAuth != nil {
		auditCopy := out
		auditCopy.PlainCodeOnce = "" // never log plaintext code into audit logs!
		_ = s.adminAuth.RecordAudit(ctx, op, site, "REDEEM_CODE_CREATE", "REDEEM_CODE", id.String(), requestID, nil, auditCopy)
	}
	return out, nil
}

func (s *Service) ListRedeemCodes(ctx context.Context, op adminauth.Operator, siteCode string) ([]RedeemCode, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, site_code, code_mask, campaign_label, currency, reward_kind, reward_minor, reward_spec_json,
		       require_first_deposit, max_uses, used_count, escrow_pool_code, starts_at, expires_at, status, version, created_at
		FROM mkt_redeem_codes
		WHERE site_code = ? AND is_delete = 0
		ORDER BY id DESC LIMIT 100`, site)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]RedeemCode, 0)
	for rows.Next() {
		var c RedeemCode
		var reqFD int
		if err := rows.Scan(&c.ID, &c.SiteCode, &c.CodeMask, &c.CampaignLabel, &c.Currency, &c.RewardKind, &c.RewardMinor,
			&c.RewardSpecJSON, &reqFD, &c.MaxUses, &c.UsedCount, &c.EscrowPoolCode, &c.StartsAt, &c.EndsAt, &c.Status, &c.Version, &c.CreatedAt); err != nil {
			return nil, err
		}
		c.RequireFirstDeposit = reqFD == 1
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Service) ToggleRedeemCodeStatus(ctx context.Context, op adminauth.Operator, codeID idgen.ID, targetStatus, requestID string) (RedeemCode, error) {
	st := strings.ToUpper(strings.TrimSpace(targetStatus))
	if st != "ACTIVE" && st != "PAUSED" {
		return RedeemCode{}, fmt.Errorf("%w: status must be ACTIVE or PAUSED", ErrInvalidInput)
	}
	var site string
	if err := s.db.QueryRowContext(ctx, `SELECT site_code FROM mkt_redeem_codes WHERE id = ? AND is_delete = 0`, codeID).Scan(&site); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return RedeemCode{}, ErrNotFound
		}
		return RedeemCode{}, err
	}
	if !op.CanAccessSite(site) {
		return RedeemCode{}, adminauth.ErrSiteForbidden
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	if _, err := s.db.ExecContext(ctx, `
		UPDATE mkt_redeem_codes SET status = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND is_delete = 0`, st, op.ActorTag(), now, codeID); err != nil {
		return RedeemCode{}, err
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, site, "REDEEM_CODE_STATUS", "REDEEM_CODE", codeID.String(), requestID, nil, map[string]any{"status": st})
	}
	var c RedeemCode
	var reqFD int
	err := s.db.QueryRowContext(ctx, `
		SELECT id, site_code, code_mask, campaign_label, currency, reward_kind, reward_minor, reward_spec_json,
		       require_first_deposit, max_uses, used_count, escrow_pool_code, starts_at, expires_at, status, version, created_at
		FROM mkt_redeem_codes WHERE id = ?`, codeID).
		Scan(&c.ID, &c.SiteCode, &c.CodeMask, &c.CampaignLabel, &c.Currency, &c.RewardKind, &c.RewardMinor,
			&c.RewardSpecJSON, &reqFD, &c.MaxUses, &c.UsedCount, &c.EscrowPoolCode, &c.StartsAt, &c.EndsAt, &c.Status, &c.Version, &c.CreatedAt)
	c.RequireFirstDeposit = reqFD == 1
	return c, err
}

func (s *Service) ListRedeemCodeClaimsAdmin(ctx context.Context, op adminauth.Operator, codeID idgen.ID) ([]RedeemCodeClaim, error) {
	var site string
	if err := s.db.QueryRowContext(ctx, `SELECT site_code FROM mkt_redeem_codes WHERE id = ? AND is_delete = 0`, codeID).Scan(&site); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, claim_no, code_id, site_code, user_id, public_uid, code_mask, currency,
		       reward_kind, reward_minor, credit_bucket, wallet_entry_id, grant_id, claimed_at
		FROM mkt_redeem_code_claims
		WHERE code_id = ? AND is_delete = 0
		ORDER BY id DESC LIMIT 100`, codeID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	return scanRedeemClaims(rows)
}

func (s *Service) ListMyRedeemHistory(ctx context.Context, siteCode string, userID idgen.ID, cursorID idgen.ID, limit int) ([]RedeemCodeClaim, error) {
	if limit <= 0 || limit > MaxLimit {
		limit = DefaultLimit
	}
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	q := `SELECT id, claim_no, code_id, site_code, user_id, public_uid, code_mask, currency,
	             reward_kind, reward_minor, credit_bucket, wallet_entry_id, grant_id, claimed_at
	      FROM mkt_redeem_code_claims
	      WHERE site_code = ? AND user_id = ? AND is_delete = 0`
	args := []any{site, userID}
	if cursorID > 0 {
		q += ` AND id < ?`
		args = append(args, cursorID)
	}
	q += ` ORDER BY id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	return scanRedeemClaims(rows)
}

func scanRedeemClaims(rows *sql.Rows) ([]RedeemCodeClaim, error) {
	out := make([]RedeemCodeClaim, 0)
	for rows.Next() {
		var c RedeemCodeClaim
		var weID sql.NullInt64
		if err := rows.Scan(&c.ID, &c.ClaimNo, &c.CodeID, &c.SiteCode, &c.UserID, &c.PublicUID, &c.CodeMask,
			&c.Currency, &c.RewardKind, &c.RewardMinor, &c.CreditBucket, &weID, &c.GrantID, &c.ClaimedAt); err != nil {
			return nil, err
		}
		if weID.Valid && weID.Int64 > 0 {
			id := idgen.ID(weID.Int64)
			c.WalletEntryID = &id
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// RedeemCode lets a player redeem a single-rail promo code atomically:
//   - T0-1 lock order: bd_users -> br_wallet_accounts -> mkt_redeem_codes -> br_treasury_escrow_pools
//   - Atomic conditional update used_count < max_uses + UNIQUE(code_id, user_id)
//   - Routes to FREE (if first_deposit_completed=1) or FREE_LOCKED (if 0); NEVER touches fresh_paid or rail watermarks.
func (s *Service) RedeemCode(ctx context.Context, siteCode string, userID idgen.ID, publicUID, rawCode string) (RedeemCodeClaim, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if s.promoGate != nil {
		if err := s.promoGate(ctx, site, userID); err != nil {
			return RedeemCodeClaim{}, ErrPromoRiskRestricted
		}
	}
	code := normalizeRedeemCode(rawCode)
	if !isValidRedeemCodeFormat(code) {
		return RedeemCodeClaim{}, ErrRedeemCodeInvalid
	}
	st, err := s.siteRepo.GetSite(ctx, site)
	if err != nil || !st.IsEnabled {
		return RedeemCodeClaim{}, ErrNotFound
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	codeHMAC := s.computeRedeemCodeHMAC(code)
	fxSnap, hasFX := s.getLatestFXRate(ctx, site, now)
	actor := "usr:" + publicUID

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return RedeemCodeClaim{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] Lock bd_users(id)
	var uSite, uCur string
	var frozenInt, firstDepInt int
	if err := tx.QueryRowContext(ctx, `
		SELECT site_code, home_currency, is_frozen, first_deposit_completed
		FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).
		Scan(&uSite, &uCur, &frozenInt, &firstDepInt); err != nil {
		return RedeemCodeClaim{}, err
	}
	if uSite != site {
		return RedeemCodeClaim{}, ErrRedeemCodeInvalid
	}
	if frozenInt == 1 {
		return RedeemCodeClaim{}, ErrAccountFrozen
	}
	firstDepCompleted := firstDepInt == 1
	if err := s.lockOrInitWalletTx(ctx, tx, uSite, uCur, userID, actor, now); err != nil {
		return RedeemCodeClaim{}, err
	}

	// [T0-1 Layer 5d] Lock mkt_redeem_codes by code_hmac
	var codeID idgen.ID
	var cSite, cMask, cLabel, cCur, cRewardKind, cPool, cStatus string
	var cRewardMinor int64
	var cReqFD, cMaxUses, cUsedCount int
	var cStartsAt, cExpiresAt time.Time
	err = tx.QueryRowContext(ctx, `
		SELECT id, site_code, code_mask, campaign_label, currency, reward_kind, reward_minor,
		       require_first_deposit, max_uses, used_count, escrow_pool_code, starts_at, expires_at, status
		FROM mkt_redeem_codes
		WHERE code_hmac = ? AND is_delete = 0 FOR UPDATE`, codeHMAC).
		Scan(&codeID, &cSite, &cMask, &cLabel, &cCur, &cRewardKind, &cRewardMinor,
			&cReqFD, &cMaxUses, &cUsedCount, &cPool, &cStartsAt, &cExpiresAt, &cStatus)
	if errors.Is(err, sql.ErrNoRows) {
		return RedeemCodeClaim{}, ErrRedeemCodeInvalid
	}
	if err != nil {
		return RedeemCodeClaim{}, err
	}
	if cSite != site || cStatus != "ACTIVE" || now.Before(cStartsAt) || !cExpiresAt.After(now) {
		return RedeemCodeClaim{}, ErrRedeemCodeInvalid
	}
	if cReqFD == 1 && !firstDepCompleted {
		return RedeemCodeClaim{}, ErrRedeemRequiresFirstTopup
	}
	if cUsedCount >= cMaxUses {
		return RedeemCodeClaim{}, ErrRedeemCodeExhausted
	}

	// Verify user has not already redeemed this code
	var already int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM mkt_redeem_code_claims WHERE code_id = ? AND user_id = ?`, codeID, userID).Scan(&already); err != nil {
		return RedeemCodeClaim{}, err
	}
	if already > 0 {
		return RedeemCodeClaim{}, ErrRedeemCodeAlreadyUsed
	}

	// Atomic conditional increment guarding concurrency
	res, err := tx.ExecContext(ctx, `
		UPDATE mkt_redeem_codes
		SET used_count = used_count + 1, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'ACTIVE' AND used_count < max_uses`, actor, now, codeID)
	if err != nil {
		return RedeemCodeClaim{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return RedeemCodeClaim{}, ErrRedeemCodeExhausted
	}

	claimID, err := s.idGen.NextID()
	if err != nil {
		return RedeemCodeClaim{}, err
	}
	claimNo, err := generateBizRef("RDM", now)
	if err != nil {
		return RedeemCodeClaim{}, err
	}
	rewardMicro, err := s.minorToMicroUSD(cRewardMinor, st.DisplayDecimals, fxSnap, hasFX, true)
	if err != nil {
		return RedeemCodeClaim{}, err
	}
	var fxIDPtr *idgen.ID
	if hasFX {
		fxIDPtr = &fxSnap.ID
	}

	disp, err := s.dispenseCreditTx(ctx, tx, dispenseCreditParams{
		SiteCode:              site,
		Currency:              uCur,
		UserID:                userID,
		FirstDepositCompleted: firstDepCompleted,
		CampaignDomain:        GrantDomainRedeemCode,
		CampaignID:            codeID.String(),
		TriggerRefType:        RefTypeRedeemClaim,
		TriggerRefID:          claimID.String(),
		WalletEntryType:       "REDEEM_CODE",
		AmountMinor:           cRewardMinor,
		AmountMicroUSD:        rewardMicro,
		FXRateSnapshotID:      fxIDPtr,
		EscrowPoolCode:        cPool,
		DetailLabel:           fmt.Sprintf("Redeem Code %s (%s)", cMask, cLabel),
		IdempotencyKey:        fmt.Sprintf("redeem:%d:%d", codeID, userID),
		Actor:                 actor,
		NowUTC:                now,
	})
	if err != nil {
		return RedeemCodeClaim{}, err
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO mkt_redeem_code_claims (
			id, claim_no, code_id, site_code, user_id, public_uid, code_mask, currency,
			reward_kind, reward_minor, reward_micro_usd, credit_bucket, wallet_entry_id, grant_id, claimed_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CREDIT', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		claimID, claimNo, codeID, site, userID, publicUID, cMask, uCur,
		cRewardMinor, rewardMicro, disp.CreditBucket, disp.WalletEntryID, disp.GrantID, now,
		actor, actor, now, now); err != nil {
		if isMySQLDup(err) {
			return RedeemCodeClaim{}, ErrRedeemCodeAlreadyUsed
		}
		return RedeemCodeClaim{}, err
	}

	if err := tx.Commit(); err != nil {
		return RedeemCodeClaim{}, err
	}
	return RedeemCodeClaim{
		ID:            claimID,
		ClaimNo:       claimNo,
		CodeID:        codeID,
		SiteCode:      site,
		UserID:        userID,
		PublicUID:     publicUID,
		CodeMask:      cMask,
		Currency:      uCur,
		RewardKind:    GrantKindCredit,
		RewardMinor:   cRewardMinor,
		CreditBucket:  disp.CreditBucket,
		WalletEntryID: &disp.WalletEntryID,
		GrantID:       disp.GrantID,
		ClaimedAt:     now,
	}, nil
}
