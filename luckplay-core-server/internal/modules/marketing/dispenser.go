package marketing

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

// ==================== Unified Reward Dispenser & Voucher Issuer ====================

type dispenseCreditParams struct {
	SiteCode              string
	Currency              string
	UserID                idgen.ID
	FirstDepositCompleted bool
	CampaignDomain        string
	CampaignID            string
	TriggerRefType        string
	TriggerRefID          string
	WalletEntryType       string // e.g. MARKETING_BONUS / WEEKLY_CHECKIN / REDEEM_CODE / ADMIN_DIRECT_CREDIT
	AmountMinor           int64
	AmountMicroUSD        int64
	FXRateSnapshotID      *idgen.ID
	EscrowPoolCode        string
	DetailLabel           string
	IdempotencyKey        string
	Actor                 string
	NowUTC                time.Time
}

type dispenseCreditResult struct {
	CreditBucket        string
	WalletEntryID       idgen.ID
	EscrowReservationID idgen.ID
	GrantID             idgen.ID
	GrantNo             string
}

// lockOrInitWalletTx enforces T0-1 Layer 1 lock ordering (bd_users -> br_wallet_accounts) BEFORE any Layer 5c/5d locks.
// Uses atomic INSERT ... ON DUPLICATE KEY UPDATE to avoid race errors on first-ever wallet creation.
func (s *Service) lockOrInitWalletTx(ctx context.Context, tx *sql.Tx, siteCode, currency string, userID idgen.ID, actor string, nowUTC time.Time) error {
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_wallet_accounts (
			user_id, site_code, currency,
			paid_balance_minor, paid_balance_micro_usd,
			free_balance_minor, free_balance_micro_usd,
			free_locked_balance_minor, free_locked_balance_micro_usd,
			fresh_paid_remaining_minor, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 1, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE version = version`,
		userID, siteCode, currency, actor, actor, nowUTC, nowUTC); err != nil {
		return err
	}
	var dummy int64
	return tx.QueryRowContext(ctx, `
		SELECT free_balance_minor FROM br_wallet_accounts WHERE user_id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&dummy)
}

// dispenseCreditTx is the SINGLE authoritative marketing credit writer inside an open transaction.
// Precondition (T0-1): caller MUST have already locked bd_users(user_id) and br_wallet_accounts(user_id) in Layer 1
// and verified bd_users.is_frozen == 0.
// Invariants enforced:
//   - Routes strictly to FREE (if first_deposit_completed=1) or FREE_LOCKED (if 0).
//   - NEVER modifies paid_balance_minor, fresh_paid_remaining_minor, or br_user_rail_net_deposits.
//   - Atomically consumes br_treasury_escrow_pools (Layer 5e), writes immutable br_wallet_lot_entries,
//     writes mkt_reward_grants, and stages zero-PII MARKETING_REWARD_GRANTED outbox event.
func (s *Service) dispenseCreditTx(ctx context.Context, tx *sql.Tx, p dispenseCreditParams) (dispenseCreditResult, error) {
	if p.AmountMinor <= 0 || p.AmountMicroUSD <= 0 {
		return dispenseCreditResult{}, fmt.Errorf("%w: credit amount must be > 0", ErrInvalidInput)
	}
	bucket := "FREE_LOCKED"
	if p.FirstDepositCompleted {
		bucket = "FREE"
	}

	// Read already-locked Layer 1 wallet row (caller MUST have called lockOrInitWalletTx in Layer 1).
	var freeMinor, freeMicro, freeLockedMinor, freeLockedMicro int64
	if err := tx.QueryRowContext(ctx, `
		SELECT free_balance_minor, free_balance_micro_usd, free_locked_balance_minor, free_locked_balance_micro_usd
		FROM br_wallet_accounts
		WHERE user_id = ? AND is_delete = 0`, p.UserID).
		Scan(&freeMinor, &freeMicro, &freeLockedMinor, &freeLockedMicro); err != nil {
		return dispenseCreditResult{}, err
	}

	// Consume escrow budget (T0-1 Layer 5)
	escResID, err := s.consumeDirectEscrowTx(ctx, tx, p.SiteCode, p.EscrowPoolCode, p.UserID, p.CampaignDomain, p.TriggerRefID, p.AmountMicroUSD, "escrow:"+p.IdempotencyKey, p.Actor, p.NowUTC)
	if err != nil {
		return dispenseCreditResult{}, err
	}

	var balanceAfterMinor int64
	if bucket == "FREE" {
		freeMinor += p.AmountMinor
		freeMicro += p.AmountMicroUSD
		balanceAfterMinor = freeMinor
	} else {
		freeLockedMinor += p.AmountMinor
		freeLockedMicro += p.AmountMicroUSD
		balanceAfterMinor = freeLockedMinor
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_wallet_accounts
		SET free_balance_minor = ?, free_balance_micro_usd = ?,
		    free_locked_balance_minor = ?, free_locked_balance_micro_usd = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE user_id = ?`,
		freeMinor, freeMicro, freeLockedMinor, freeLockedMicro, p.Actor, p.NowUTC, p.UserID); err != nil {
		return dispenseCreditResult{}, err
	}

	walletEntryID, err := s.idGen.NextID()
	if err != nil {
		return dispenseCreditResult{}, err
	}
	var fxArg any
	if p.FXRateSnapshotID != nil && *p.FXRateSnapshotID != 0 {
		fxArg = *p.FXRateSnapshotID
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_wallet_lot_entries (
			id, site_code, user_id, entry_type, bucket, direction, currency,
			amount_minor, amount_micro_usd, balance_after_minor, fx_rate_snapshot_id,
			ref_type, ref_id, idempotency_key, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, 'CREDIT', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		walletEntryID, p.SiteCode, p.UserID, p.WalletEntryType, bucket, p.Currency,
		p.AmountMinor, p.AmountMicroUSD, balanceAfterMinor, fxArg,
		p.TriggerRefType, p.TriggerRefID, "wallet:"+p.IdempotencyKey, p.Actor, p.Actor, p.NowUTC, p.NowUTC); err != nil {
		return dispenseCreditResult{}, err
	}

	grantID, grantNo, err := s.insertRewardGrantTx(ctx, tx, rewardGrantInsert{
		SiteCode:            p.SiteCode,
		UserID:              p.UserID,
		CampaignDomain:      p.CampaignDomain,
		CampaignID:          p.CampaignID,
		TriggerRefType:      p.TriggerRefType,
		TriggerRefID:        p.TriggerRefID,
		GrantKind:           GrantKindCredit,
		Currency:            p.Currency,
		FaceValueMinor:      p.AmountMinor,
		CostMicroUSD:        p.AmountMicroUSD,
		CreditBucket:        bucket,
		WalletEntryID:       &walletEntryID,
		EscrowPoolCode:      p.EscrowPoolCode,
		EscrowReservationID: escResID,
		DetailLabel:         p.DetailLabel,
		IdempotencyKey:      p.IdempotencyKey,
		Actor:               p.Actor,
		NowUTC:              p.NowUTC,
	})
	if err != nil {
		return dispenseCreditResult{}, err
	}

	return dispenseCreditResult{
		CreditBucket:        bucket,
		WalletEntryID:       walletEntryID,
		EscrowReservationID: escResID,
		GrantID:             grantID,
		GrantNo:             grantNo,
	}, nil
}

type issueVoucherParams struct {
	SiteCode          string
	Currency          string
	UserID            idgen.ID
	TemplateID        *idgen.ID
	VoucherType       string
	Title             string
	BenefitSpecJSON   json.RawMessage
	ExpireDays        int
	ExpiresAtOverride *time.Time
	FaceValueMinor    int64
	GuaranteeMicroUSD int64
	EscrowPoolCode    string
	CampaignDomain    string
	CampaignID        string
	SourceType        string
	SourceRefID       string
	ReissuedFromID    *idgen.ID
	ExistingEscResID  *idgen.ID // non-nil when shortage reissue inherits restored reservation
	TriggerRefType    string
	TriggerRefID      string
	DetailLabel       string
	Actor             string
	NowUTC            time.Time
}

type issueVoucherResult struct {
	VoucherID           idgen.ID
	VoucherNo           string
	EscrowReservationID idgen.ID
	GrantID             idgen.ID
	GrantNo             string
	ExpiresAt           time.Time
}

// issueVoucherTx validates strategy spec, reserves escrow guarantee, inserts mkt_user_vouchers,
// writes unified mkt_reward_grants, and stages outbox event.
func (s *Service) issueVoucherTx(ctx context.Context, tx *sql.Tx, p issueVoucherParams) (issueVoucherResult, error) {
	strat, ok := s.registry.GetVoucher(p.VoucherType)
	if !ok {
		return issueVoucherResult{}, fmt.Errorf("%w: %s", ErrUnsupportedStrategy, p.VoucherType)
	}
	normSpec, err := strat.ValidateAndNormalizeSpec(p.BenefitSpecJSON)
	if err != nil {
		return issueVoucherResult{}, err
	}
	if p.GuaranteeMicroUSD <= 0 {
		return issueVoucherResult{}, fmt.Errorf("%w: guarantee_micro_usd must be > 0", ErrInvalidInput)
	}
	var expiresAt time.Time
	if p.ExpiresAtOverride != nil {
		expiresAt = p.ExpiresAtOverride.UTC().Truncate(time.Microsecond)
	} else {
		days := p.ExpireDays
		if days < 1 || days > 365 {
			days = 30
		}
		expiresAt = p.NowUTC.UTC().Add(time.Duration(days) * 24 * time.Hour).Truncate(time.Microsecond)
	}

	voucherID, err := s.idGen.NextID()
	if err != nil {
		return issueVoucherResult{}, err
	}
	voucherNo, err := generateBizRef("VCH", p.NowUTC)
	if err != nil {
		return issueVoucherResult{}, err
	}

	var escResID idgen.ID
	if p.ExistingEscResID != nil && *p.ExistingEscResID != 0 {
		escResID = *p.ExistingEscResID
	} else {
		escResID, err = s.reserveEscrowTx(ctx, tx, p.SiteCode, p.EscrowPoolCode, p.UserID, p.SourceType, p.SourceRefID, p.GuaranteeMicroUSD, "escrow:vch:"+p.SourceType+":"+p.SourceRefID, p.Actor, p.NowUTC)
		if err != nil {
			return issueVoucherResult{}, err
		}
	}

	var tplArg, reissueArg any
	if p.TemplateID != nil && *p.TemplateID != 0 {
		tplArg = *p.TemplateID
	}
	if p.ReissuedFromID != nil && *p.ReissuedFromID != 0 {
		reissueArg = *p.ReissuedFromID
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO mkt_user_vouchers (
			id, voucher_no, site_code, user_id, template_id, currency, apply_domain, voucher_type,
			title, benefit_spec_json, guarantee_micro_usd, escrow_pool_code, escrow_reservation_id,
			source_type, source_ref_id, reissued_from_id, status,
			locked_ref_type, locked_ref_id, used_ref_type, used_ref_id, used_discount_minor,
			expires_at, void_reason, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', '', '', '', '', 0, ?, '', 1, 0, ?, ?, ?, ?)`,
		voucherID, voucherNo, p.SiteCode, p.UserID, tplArg, p.Currency, strat.ApplyDomain(), strat.VoucherType(),
		strings.TrimSpace(p.Title), string(normSpec), p.GuaranteeMicroUSD, p.EscrowPoolCode, escResID,
		p.SourceType, p.SourceRefID, reissueArg, expiresAt, p.Actor, p.Actor, p.NowUTC, p.NowUTC); err != nil {
		return issueVoucherResult{}, err
	}

	faceMinor := p.FaceValueMinor
	if faceMinor <= 0 {
		faceMinor = 1 // guarantee-backed waiver (e.g. 1-box waiver without fixed minor cap)
	}
	grantID, grantNo, err := s.insertRewardGrantTx(ctx, tx, rewardGrantInsert{
		SiteCode:            p.SiteCode,
		UserID:              p.UserID,
		CampaignDomain:      p.CampaignDomain,
		CampaignID:          p.CampaignID,
		TriggerRefType:      p.TriggerRefType,
		TriggerRefID:        p.TriggerRefID,
		GrantKind:           GrantKindVoucher,
		Currency:            p.Currency,
		FaceValueMinor:      faceMinor,
		CostMicroUSD:        p.GuaranteeMicroUSD,
		VoucherID:           &voucherID,
		EscrowPoolCode:      p.EscrowPoolCode,
		EscrowReservationID: escResID,
		DetailLabel:         p.DetailLabel,
		IdempotencyKey:      "grant:vch:" + p.SourceType + ":" + p.SourceRefID,
		Actor:               p.Actor,
		NowUTC:              p.NowUTC,
	})
	if err != nil {
		return issueVoucherResult{}, err
	}

	return issueVoucherResult{
		VoucherID:           voucherID,
		VoucherNo:           voucherNo,
		EscrowReservationID: escResID,
		GrantID:             grantID,
		GrantNo:             grantNo,
		ExpiresAt:           expiresAt,
	}, nil
}

type rewardGrantInsert struct {
	SiteCode            string
	UserID              idgen.ID
	CampaignDomain      string
	CampaignID          string
	TriggerRefType      string
	TriggerRefID        string
	GrantKind           string
	Currency            string
	FaceValueMinor      int64
	CostMicroUSD        int64
	CreditBucket        string
	WalletEntryID       *idgen.ID
	VoucherID           *idgen.ID
	EscrowPoolCode      string
	EscrowReservationID idgen.ID
	DetailLabel         string
	IdempotencyKey      string
	Actor               string
	NowUTC              time.Time
}

func (s *Service) insertRewardGrantTx(ctx context.Context, tx *sql.Tx, in rewardGrantInsert) (idgen.ID, string, error) {
	grantID, err := s.idGen.NextID()
	if err != nil {
		return 0, "", err
	}
	grantNo, err := generateBizRef("GRT", in.NowUTC)
	if err != nil {
		return 0, "", err
	}
	var weArg, vchArg any
	if in.WalletEntryID != nil && *in.WalletEntryID != 0 {
		weArg = *in.WalletEntryID
	}
	if in.VoucherID != nil && *in.VoucherID != 0 {
		vchArg = *in.VoucherID
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO mkt_reward_grants (
			id, grant_no, site_code, user_id, campaign_domain, campaign_id,
			trigger_ref_type, trigger_ref_id, grant_kind, currency,
			face_value_minor, cost_micro_usd, credit_bucket, wallet_entry_id, voucher_id,
			escrow_pool_code, escrow_reservation_id, detail_label, idempotency_key,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		grantID, grantNo, in.SiteCode, in.UserID, in.CampaignDomain, in.CampaignID,
		in.TriggerRefType, in.TriggerRefID, in.GrantKind, in.Currency,
		in.FaceValueMinor, in.CostMicroUSD, in.CreditBucket, weArg, vchArg,
		in.EscrowPoolCode, in.EscrowReservationID, in.DetailLabel, in.IdempotencyKey,
		in.Actor, in.Actor, in.NowUTC, in.NowUTC); err != nil {
		return 0, "", err
	}

	// Stage zero-PII domain event into br_outbox_events for S6 event bus observability
	obID, err := s.idGen.NextID()
	if err != nil {
		return 0, "", err
	}
	payload, err := json.Marshal(map[string]any{
		"grant_id":         grantID.String(),
		"grant_no":         grantNo,
		"site_code":        in.SiteCode,
		"user_id":          in.UserID.String(),
		"campaign_domain":  in.CampaignDomain,
		"campaign_id":      in.CampaignID,
		"grant_kind":       in.GrantKind,
		"currency":         in.Currency,
		"face_value_minor": in.FaceValueMinor,
		"cost_micro_usd":   in.CostMicroUSD,
		"credit_bucket":    in.CreditBucket,
		"escrow_pool_code": in.EscrowPoolCode,
	})
	if err != nil {
		return 0, "", err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_outbox_events (
			id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
			payload_json, occurred_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'MARKETING_GRANT', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		obID, in.SiteCode, grantID.String(), EventMarketingRewardGranted, "outbox:"+in.IdempotencyKey,
		string(payload), in.NowUTC, in.Actor, in.Actor, in.NowUTC, in.NowUTC); err != nil {
		return 0, "", err
	}
	return grantID, grantNo, nil
}

// VoidVoucher allows an authorized operator to void an AVAILABLE voucher and release its escrow reservation.
func (s *Service) VoidVoucher(ctx context.Context, op adminauth.Operator, voucherID idgen.ID, reason, requestID string) (UserVoucher, error) {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		return UserVoucher{}, fmt.Errorf("%w: void reason is required", ErrInvalidInput)
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := op.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return UserVoucher{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 Layer 4.5 -> Layer 5: lock mkt_user_vouchers -> br_treasury_escrow_pools
	var v UserVoucher
	var tplID, escResID, reissueID sql.NullInt64
	var usedAt, voidedAt sql.NullTime
	err = tx.QueryRowContext(ctx, `
		SELECT id, voucher_no, site_code, user_id, template_id, currency, apply_domain, voucher_type,
		       title, benefit_spec_json, guarantee_micro_usd, escrow_pool_code, escrow_reservation_id,
		       source_type, source_ref_id, reissued_from_id, status, locked_ref_type, locked_ref_id,
		       used_ref_type, used_ref_id, used_discount_minor, expires_at, used_at, voided_at, void_reason, version, created_at
		FROM mkt_user_vouchers
		WHERE id = ? AND is_delete = 0 FOR UPDATE`, voucherID).
		Scan(&v.ID, &v.VoucherNo, &v.SiteCode, &v.UserID, &tplID, &v.Currency, &v.ApplyDomain, &v.VoucherType,
			&v.Title, &v.BenefitSpecJSON, &v.GuaranteeMicroUSD, &v.EscrowPoolCode, &escResID,
			&v.SourceType, &v.SourceRefID, &reissueID, &v.Status, &v.LockedRefType, &v.LockedRefID,
			&v.UsedRefType, &v.UsedRefID, &v.UsedDiscountMinor, &v.ExpiresAt, &usedAt, &voidedAt, &v.VoidReason, &v.Version, &v.CreatedAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return UserVoucher{}, ErrNotFound
		}
		return UserVoucher{}, err
	}
	if !op.CanAccessSite(v.SiteCode) {
		return UserVoucher{}, adminauth.ErrSiteForbidden
	}
	if v.Status != VoucherStatusAvailable {
		return UserVoucher{}, ErrVoucherCannotVoid
	}
	if escResID.Valid && escResID.Int64 > 0 {
		rid := idgen.ID(escResID.Int64)
		v.EscrowReservationID = &rid
		if err := s.releaseEscrowReservationTx(ctx, tx, rid, actor, now); err != nil {
			return UserVoucher{}, err
		}
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE mkt_user_vouchers
		SET status = 'VOIDED', voided_at = ?, void_reason = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, now, reason, actor, now, voucherID); err != nil {
		return UserVoucher{}, err
	}
	if err := tx.Commit(); err != nil {
		return UserVoucher{}, err
	}
	v.Status = VoucherStatusVoided
	v.VoidedAt = &now
	v.VoidReason = reason
	v.Version++
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, v.SiteCode, "VOUCHER_VOID", "VOUCHER", v.VoucherNo, requestID, nil, map[string]any{
			"voucher_id": v.ID, "reason": reason,
		})
	}
	return v, nil
}
