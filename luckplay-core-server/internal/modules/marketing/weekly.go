package marketing

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/tz"
)

// siteWeekBounds computes the current site-local Monday date (YYYY-MM-DD), day_no (1=Mon..7=Sun),
// and the exact UTC [mondayStartUTC, nextMondayStartUTC) half-open interval.
func siteWeekBounds(nowUTC time.Time, ianaTZ string) (weekStartStr string, dayNo int, startUTC, endUTC time.Time, err error) {
	loc, err := tz.LoadLocation(ianaTZ)
	if err != nil {
		return "", 0, time.Time{}, time.Time{}, err
	}
	local := nowUTC.UTC().In(loc)
	wd := int(local.Weekday())
	if wd == 0 {
		wd = 7 // Sunday -> 7
	}
	dayNo = wd
	monLocal := time.Date(local.Year(), local.Month(), local.Day()-(dayNo-1), 0, 0, 0, 0, loc)
	nextMonLocal := monLocal.AddDate(0, 0, 7)
	return monLocal.Format("2006-01-02"), dayNo, monLocal.UTC(), nextMonLocal.UTC(), nil
}

func validateMondayDate(dateStr string) (time.Time, error) {
	t, err := time.Parse("2006-01-02", strings.TrimSpace(dateStr))
	if err != nil {
		return time.Time{}, fmt.Errorf("%w: week_start_date must be YYYY-MM-DD", ErrInvalidInput)
	}
	if t.Weekday() != time.Monday {
		return time.Time{}, fmt.Errorf("%w: week_start_date must be a Monday", ErrInvalidInput)
	}
	return t, nil
}

func (s *Service) validateWeeklyDays(days []WeeklyDayConfig) ([]WeeklyDayConfig, error) {
	if len(days) != 7 {
		return nil, fmt.Errorf("%w: weekly login must define exactly 7 days (1..7)", ErrInvalidInput)
	}
	seen := make(map[int]bool, 7)
	norm := make([]WeeklyDayConfig, 7)
	for _, d := range days {
		if d.DayNo < 1 || d.DayNo > 7 || seen[d.DayNo] {
			return nil, fmt.Errorf("%w: invalid or duplicate day_no %d", ErrInvalidInput, d.DayNo)
		}
		seen[d.DayNo] = true
		rt := strings.ToUpper(strings.TrimSpace(d.RewardType))
		d.RewardType = rt
		switch rt {
		case WeeklyRewardCredits:
			if d.AmountMinor <= 0 {
				return nil, fmt.Errorf("%w: day %d CREDITS requires amount_minor > 0", ErrInvalidInput, d.DayNo)
			}
		case WeeklyRewardShipping1Box:
			if d.ExpireDays < 1 || d.ExpireDays > 365 {
				d.ExpireDays = 30
			}
			specBytes := d.BenefitSpecJSON
			if len(specBytes) == 0 {
				specBytes, _ = json.Marshal(Shipping1BoxSpec{WaiveBoxes: 1, MaxDiscountMinor: d.AmountMinor})
			}
			normSpec, err := (Shipping1BoxFreeStrategy{}).ValidateAndNormalizeSpec(specBytes)
			if err != nil {
				return nil, fmt.Errorf("%w: day %d shipping voucher spec: %v", ErrInvalidInput, d.DayNo, err)
			}
			d.BenefitSpecJSON = normSpec
		case WeeklyRewardTopupBonus:
			if d.ExpireDays < 1 || d.ExpireDays > 365 {
				d.ExpireDays = 14
			}
			normSpec, err := (TopupBonusVoucherStrategy{}).ValidateAndNormalizeSpec(d.BenefitSpecJSON)
			if err != nil {
				return nil, fmt.Errorf("%w: day %d topup bonus voucher spec: %v", ErrInvalidInput, d.DayNo, err)
			}
			d.BenefitSpecJSON = normSpec
			var sp TopupBonusSpec
			_ = json.Unmarshal(normSpec, &sp)
			if d.AmountMinor <= 0 {
				d.AmountMinor = sp.MaxBonusMinor
			}
		default:
			return nil, fmt.Errorf("%w: unsupported weekly reward_type %q (FREE_PULL forbidden in V1)", ErrInvalidInput, rt)
		}
		norm[d.DayNo-1] = d
	}
	return norm, nil
}

func computeWeeklySubsidyStats(minTopupMinor int64, days []WeeklyDayConfig) (fullCostMinor int64, subsidyBps int64, warn bool) {
	for _, d := range days {
		if d.AmountMinor > 0 {
			fullCostMinor += d.AmountMinor
		}
	}
	if minTopupMinor > 0 && fullCostMinor > 0 {
		q := new(big.Int).Quo(new(big.Int).Mul(big.NewInt(fullCostMinor), big.NewInt(10000)), big.NewInt(minTopupMinor))
		if q.IsInt64() {
			subsidyBps = q.Int64()
		}
		warn = subsidyBps > 1000 // > 10.00% warning
	}
	return fullCostMinor, subsidyBps, warn
}

type UpsertWeeklyWeekRequest struct {
	SiteCode       string            `json:"site_code"`
	WeekStartDate  string            `json:"week_start_date"`
	MinTopupMinor  int64             `json:"min_topup_minor"`
	EscrowPoolCode string            `json:"escrow_pool_code"`
	Days           []WeeklyDayConfig `json:"days"`
	Status         string            `json:"status"` // DRAFT | ACTIVE | PAUSED
}

func (s *Service) ListWeeklyWeeks(ctx context.Context, op adminauth.Operator, siteCode string) ([]WeeklyLoginWeek, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	st, err := s.siteCfg.GetSiteForOperator(ctx, op, site)
	if err != nil {
		return nil, err
	}
	curMon, curDayNo, _, _, err := siteWeekBounds(s.clock().UTC(), st.IANATimezone)
	if err != nil {
		return nil, err
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT id, site_code, DATE_FORMAT(week_start_date, '%Y-%m-%d'), currency, min_topup_minor,
		       escrow_pool_code, days_config_json, status, version, created_at, updated_at
		FROM mkt_weekly_login_weeks
		WHERE site_code = ? AND is_delete = 0
		ORDER BY week_start_date DESC LIMIT 20`, site)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]WeeklyLoginWeek, 0)
	for rows.Next() {
		var w WeeklyLoginWeek
		var daysRaw string
		if err := rows.Scan(&w.ID, &w.SiteCode, &w.WeekStartDate, &w.Currency, &w.MinTopupMinor,
			&w.EscrowPoolCode, &daysRaw, &w.Status, &w.Version, &w.CreatedAt, &w.UpdatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(daysRaw), &w.Days)
		w.FullClaimCostMinor, w.SubsidyRateBps, w.SubsidyWarningExceeded = computeWeeklySubsidyStats(w.MinTopupMinor, w.Days)
		out = append(out, w)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Populate locked_days per week (past week = all 1..7; current week = past days + any day with >=1 claim)
	for i := range out {
		w := &out[i]
		if w.WeekStartDate < curMon {
			w.LockedDays = []int{1, 2, 3, 4, 5, 6, 7}
			continue
		}
		lockedSet := make(map[int]bool)
		if w.WeekStartDate == curMon {
			for d := 1; d < curDayNo; d++ {
				lockedSet[d] = true
			}
		}
		cRows, err := s.db.QueryContext(ctx, `SELECT DISTINCT day_no FROM mkt_weekly_login_claims WHERE week_id = ? AND is_delete = 0`, w.ID)
		if err == nil {
			for cRows.Next() {
				var dn int
				if cRows.Scan(&dn) == nil {
					lockedSet[dn] = true
				}
			}
			_ = cRows.Close()
		}
		for d := 1; d <= 7; d++ {
			if lockedSet[d] {
				w.LockedDays = append(w.LockedDays, d)
			}
		}
	}
	return out, nil
}

// UpsertWeeklyWeek creates or updates a site-timezone weekly login schedule while strictly protecting
// past weeks, past days of the current week, and any day already claimed by at least one player.
func (s *Service) UpsertWeeklyWeek(ctx context.Context, op adminauth.Operator, req UpsertWeeklyWeekRequest, requestID string) (WeeklyLoginWeek, error) {
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if !op.CanAccessSite(site) {
		return WeeklyLoginWeek{}, adminauth.ErrSiteForbidden
	}
	if _, err := validateMondayDate(req.WeekStartDate); err != nil {
		return WeeklyLoginWeek{}, err
	}
	if req.MinTopupMinor < 0 {
		return WeeklyLoginWeek{}, fmt.Errorf("%w: min_topup_minor must be >= 0", ErrInvalidInput)
	}
	poolCode := strings.ToUpper(strings.TrimSpace(req.EscrowPoolCode))
	if poolCode == "" {
		return WeeklyLoginWeek{}, fmt.Errorf("%w: escrow_pool_code required", ErrInvalidInput)
	}
	status := strings.ToUpper(strings.TrimSpace(req.Status))
	if status == "" {
		status = "DRAFT"
	}
	if status != "DRAFT" && status != "ACTIVE" && status != "PAUSED" {
		return WeeklyLoginWeek{}, fmt.Errorf("%w: invalid weekly status", ErrInvalidInput)
	}
	normDays, err := s.validateWeeklyDays(req.Days)
	if err != nil {
		return WeeklyLoginWeek{}, err
	}

	st, err := s.siteCfg.GetSiteForOperator(ctx, op, site)
	if err != nil {
		return WeeklyLoginWeek{}, err
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	curMon, curDayNo, _, _, err := siteWeekBounds(now, st.IANATimezone)
	if err != nil {
		return WeeklyLoginWeek{}, err
	}
	if req.WeekStartDate < curMon {
		return WeeklyLoginWeek{}, ErrWeeklyLockedDayImmutable
	}

	if err := s.verifyActiveEscrowPool(ctx, site, poolCode); err != nil {
		return WeeklyLoginWeek{}, err
	}

	daysJSON, err := json.Marshal(normDays)
	if err != nil {
		return WeeklyLoginWeek{}, err
	}
	actor := op.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return WeeklyLoginWeek{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var existID idgen.ID
	var existDaysRaw string
	var existVer uint64
	err = tx.QueryRowContext(ctx, `
		SELECT id, days_config_json, version
		FROM mkt_weekly_login_weeks
		WHERE site_code = ? AND week_start_date = ? AND is_delete = 0 FOR UPDATE`, site, req.WeekStartDate).
		Scan(&existID, &existDaysRaw, &existVer)

	var finalID idgen.ID
	var finalVer uint64
	if errors.Is(err, sql.ErrNoRows) {
		finalID, err = s.idGen.NextID()
		if err != nil {
			return WeeklyLoginWeek{}, err
		}
		finalVer = 1
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO mkt_weekly_login_weeks (
				id, site_code, week_start_date, currency, min_topup_minor, escrow_pool_code,
				days_config_json, status, version, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`,
			finalID, site, req.WeekStartDate, st.Currency, req.MinTopupMinor, poolCode,
			string(daysJSON), status, actor, actor, now, now); err != nil {
			return WeeklyLoginWeek{}, err
		}
	} else if err != nil {
		return WeeklyLoginWeek{}, err
	} else {
		// Enforce locked-day immutability (past days in current week + any day already claimed)
		var oldDays []WeeklyDayConfig
		_ = json.Unmarshal([]byte(existDaysRaw), &oldDays)
		claimedDays := make(map[int]bool)
		cRows, err := tx.QueryContext(ctx, `SELECT DISTINCT day_no FROM mkt_weekly_login_claims WHERE week_id = ? AND is_delete = 0`, existID)
		if err != nil {
			return WeeklyLoginWeek{}, err
		}
		for cRows.Next() {
			var dn int
			if cRows.Scan(&dn) == nil {
				claimedDays[dn] = true
			}
		}
		_ = cRows.Close()

		for i := 0; i < 7 && i < len(oldDays); i++ {
			dn := i + 1
			isLocked := claimedDays[dn] || (req.WeekStartDate == curMon && dn < curDayNo)
			if isLocked {
				if oldDays[i].RewardType != normDays[i].RewardType ||
					oldDays[i].AmountMinor != normDays[i].AmountMinor ||
					canonicalizeJSON(oldDays[i].BenefitSpecJSON) != canonicalizeJSON(normDays[i].BenefitSpecJSON) {
					return WeeklyLoginWeek{}, fmt.Errorf("%w: day %d is locked", ErrWeeklyLockedDayImmutable, dn)
				}
			}
		}
		finalID = existID
		finalVer = existVer + 1
		if _, err := tx.ExecContext(ctx, `
			UPDATE mkt_weekly_login_weeks
			SET min_topup_minor = ?, escrow_pool_code = ?, days_config_json = ?, status = ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, req.MinTopupMinor, poolCode, string(daysJSON), status, actor, now, existID); err != nil {
			return WeeklyLoginWeek{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return WeeklyLoginWeek{}, err
	}

	fullCost, subBps, warn := computeWeeklySubsidyStats(req.MinTopupMinor, normDays)
	out := WeeklyLoginWeek{
		ID:                     finalID,
		SiteCode:               site,
		WeekStartDate:          req.WeekStartDate,
		Currency:               st.Currency,
		MinTopupMinor:          req.MinTopupMinor,
		EscrowPoolCode:         poolCode,
		Days:                   normDays,
		Status:                 status,
		Version:                finalVer,
		FullClaimCostMinor:     fullCost,
		SubsidyRateBps:         subBps,
		SubsidyWarningExceeded: warn,
		UpdatedAt:              now,
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, site, "WEEKLY_LOGIN_UPSERT", "WEEKLY_WEEK", req.WeekStartDate, requestID, nil, out)
	}
	return out, nil
}

// ==================== Player Weekly Check-in Claim (Authoritative In-Lock Top-up Verification) ====================

type ClaimWeeklyCheckinInput struct {
	UserID             idgen.ID
	UserPublicUID      string
	SiteCode           string
	ExpectedWeekStart  string `json:"expected_week_start"`
	ExpectedDayNo      int    `json:"expected_day_no"`
	ExpectedRewardType string `json:"expected_reward_type"`
}

// ClaimWeeklyCheckin atomically verifies weekly paid top-up progress inside the user lock (NO outbox lag!),
// prevents double-claims via UNIQUE(site_code, week_start_date, user_id, day_no), consumes/reserves escrow,
// and dispenses credits (FREE/FREE_LOCKED) or vouchers via the unified dispenser.
func (s *Service) ClaimWeeklyCheckin(ctx context.Context, in ClaimWeeklyCheckinInput) (WeeklyLoginClaim, error) {
	site := strings.ToUpper(strings.TrimSpace(in.SiteCode))
	if s.promoGate != nil {
		if err := s.promoGate(ctx, site, in.UserID); err != nil {
			return WeeklyLoginClaim{}, ErrPromoRiskRestricted
		}
	}
	st, err := s.siteRepo.GetSite(ctx, site)
	if err != nil || !st.IsEnabled {
		return WeeklyLoginClaim{}, ErrNotFound
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	weekStartStr, todayNo, weekStartUTC, weekEndUTC, err := siteWeekBounds(now, st.IANATimezone)
	if err != nil {
		return WeeklyLoginClaim{}, err
	}
	if strings.TrimSpace(in.ExpectedWeekStart) != weekStartStr || in.ExpectedDayNo != todayNo {
		return WeeklyLoginClaim{}, ErrWeeklyDayChanged
	}

	// Look up active FX snapshot for converting minor -> micro_usd when granting credits/vouchers
	fxSnap, hasFX := s.getLatestFXRate(ctx, site, now)
	actor := "usr:" + in.UserPublicUID

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return WeeklyLoginClaim{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] Lock bd_users(id) -> br_wallet_accounts(user_id)
	var uSite, uCur string
	var frozenInt, firstDepInt int
	if err := tx.QueryRowContext(ctx, `
		SELECT site_code, home_currency, is_frozen, first_deposit_completed
		FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, in.UserID).
		Scan(&uSite, &uCur, &frozenInt, &firstDepInt); err != nil {
		return WeeklyLoginClaim{}, err
	}
	if uSite != site {
		return WeeklyLoginClaim{}, ErrNotFound
	}
	if frozenInt == 1 {
		return WeeklyLoginClaim{}, ErrAccountFrozen
	}
	firstDepCompleted := firstDepInt == 1
	if err := s.lockOrInitWalletTx(ctx, tx, uSite, uCur, in.UserID, actor, now); err != nil {
		return WeeklyLoginClaim{}, err
	}

	// [T0-1 Layer 5d] Lock mkt_weekly_login_weeks
	var weekID idgen.ID
	var minTopup int64
	var poolCode, daysRaw, status string
	err = tx.QueryRowContext(ctx, `
		SELECT id, min_topup_minor, escrow_pool_code, days_config_json, status
		FROM mkt_weekly_login_weeks
		WHERE site_code = ? AND week_start_date = ? AND is_delete = 0 FOR UPDATE`, site, weekStartStr).
		Scan(&weekID, &minTopup, &poolCode, &daysRaw, &status)
	if errors.Is(err, sql.ErrNoRows) || status != "ACTIVE" {
		return WeeklyLoginClaim{}, ErrWeeklyNotConfigured
	}
	if err != nil {
		return WeeklyLoginClaim{}, err
	}

	var days []WeeklyDayConfig
	if err := json.Unmarshal([]byte(daysRaw), &days); err != nil || len(days) < todayNo {
		return WeeklyLoginClaim{}, ErrWeeklyNotConfigured
	}
	dayCfg := days[todayNo-1]
	if !strings.EqualFold(strings.TrimSpace(in.ExpectedRewardType), dayCfg.RewardType) {
		return WeeklyLoginClaim{}, ErrWeeklyDayChanged
	}

	// Authoritative in-lock query of player's settled paid top-ups in this site-TZ week (zero async lag!)
	var paidSum int64
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(credit_amount_minor), 0)
		FROM br_payment_attempts
		WHERE site_code = ? AND user_id = ? AND purpose = 'TOPUP' AND status = 'SETTLED' AND is_delete = 0
		  AND COALESCE(paid_at, settled_at, created_at) >= ? AND COALESCE(paid_at, settled_at, created_at) < ?`,
		site, in.UserID, weekStartUTC, weekEndUTC).Scan(&paidSum); err != nil {
		return WeeklyLoginClaim{}, err
	}
	// Subtract any chargeback reversals in this week for the user
	var cbSum int64
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(amount_minor), 0)
		FROM br_user_rail_net_deposit_events
		WHERE site_code = ? AND user_id = ? AND event_type = 'CHARGEBACK_REVERSAL' AND is_delete = 0
		  AND created_at >= ? AND created_at < ?`,
		site, in.UserID, weekStartUTC, weekEndUTC).Scan(&cbSum); err != nil {
		return WeeklyLoginClaim{}, err
	}
	qualifyingTopup := paidSum - cbSum
	if qualifyingTopup < 0 {
		qualifyingTopup = 0
	}
	if qualifyingTopup < minTopup {
		return WeeklyLoginClaim{}, ErrWeeklyTopupThreshold
	}

	// Check duplicate claim before dispensing
	var dupCnt int
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM mkt_weekly_login_claims
		WHERE site_code = ? AND week_start_date = ? AND user_id = ? AND day_no = ?`,
		site, weekStartStr, in.UserID, todayNo).Scan(&dupCnt); err != nil {
		return WeeklyLoginClaim{}, err
	}
	if dupCnt > 0 {
		return WeeklyLoginClaim{}, ErrWeeklyAlreadyClaimed
	}

	claimID, err := s.idGen.NextID()
	if err != nil {
		return WeeklyLoginClaim{}, err
	}
	idemKey := fmt.Sprintf("weekly:%s:%s:%d:d%d", site, weekStartStr, in.UserID, todayNo)
	snapJSON, _ := json.Marshal(dayCfg)

	var rewardMinor, costMicro int64
	var creditBucket string
	var voucherID, walletEntryID *idgen.ID
	var grantID idgen.ID

	switch dayCfg.RewardType {
	case WeeklyRewardCredits:
		rewardMinor = dayCfg.AmountMinor
		costMicro, err = s.minorToMicroUSD(rewardMinor, st.DisplayDecimals, fxSnap, hasFX, true)
		if err != nil {
			return WeeklyLoginClaim{}, err
		}
		var fxIDPtr *idgen.ID
		if hasFX {
			fxIDPtr = &fxSnap.ID
		}
		disp, err := s.dispenseCreditTx(ctx, tx, dispenseCreditParams{
			SiteCode:              site,
			Currency:              uCur,
			UserID:                in.UserID,
			FirstDepositCompleted: firstDepCompleted,
			CampaignDomain:        GrantDomainWeeklyCheckin,
			CampaignID:            weekStartStr,
			TriggerRefType:        RefTypeWeeklyClaim,
			TriggerRefID:          claimID.String(),
			WalletEntryType:       "WEEKLY_CHECKIN",
			AmountMinor:           rewardMinor,
			AmountMicroUSD:        costMicro,
			FXRateSnapshotID:      fxIDPtr,
			EscrowPoolCode:        poolCode,
			DetailLabel:           fmt.Sprintf("Weekly Check-in %s Day %d", weekStartStr, todayNo),
			IdempotencyKey:        idemKey,
			Actor:                 actor,
			NowUTC:                now,
		})
		if err != nil {
			return WeeklyLoginClaim{}, err
		}
		creditBucket = disp.CreditBucket
		walletEntryID = &disp.WalletEntryID
		grantID = disp.GrantID

	case WeeklyRewardShipping1Box, WeeklyRewardTopupBonus:
		rewardMinor = dayCfg.AmountMinor
		costMicro = dayCfg.GuaranteeMicroUSD
		if costMicro <= 0 {
			if rewardMinor > 0 {
				costMicro, err = s.minorToMicroUSD(rewardMinor, st.DisplayDecimals, fxSnap, hasFX, true)
				if err != nil {
					return WeeklyLoginClaim{}, err
				}
			} else {
				costMicro = 5_000_000 // $5 conservative 1-box waiver guarantee fallback
			}
		}
		vRes, err := s.issueVoucherTx(ctx, tx, issueVoucherParams{
			SiteCode:          site,
			Currency:          uCur,
			UserID:            in.UserID,
			TemplateID:        dayCfg.TemplateID,
			VoucherType:       dayCfg.RewardType,
			Title:             fmt.Sprintf("Weekly Check-in Day %d Voucher", todayNo),
			BenefitSpecJSON:   dayCfg.BenefitSpecJSON,
			ExpireDays:        dayCfg.ExpireDays,
			FaceValueMinor:    rewardMinor,
			GuaranteeMicroUSD: costMicro,
			EscrowPoolCode:    poolCode,
			CampaignDomain:    GrantDomainWeeklyCheckin,
			CampaignID:        weekStartStr,
			SourceType:        SourceWeeklyCheckin,
			SourceRefID:       fmt.Sprintf("wk:%s:%d:d%d", weekStartStr, in.UserID, todayNo),
			TriggerRefType:    RefTypeWeeklyClaim,
			TriggerRefID:      claimID.String(),
			DetailLabel:       fmt.Sprintf("Weekly Check-in %s Day %d Voucher", weekStartStr, todayNo),
			Actor:             actor,
			NowUTC:            now,
		})
		if err != nil {
			return WeeklyLoginClaim{}, err
		}
		voucherID = &vRes.VoucherID
		grantID = vRes.GrantID

	default:
		return WeeklyLoginClaim{}, ErrUnsupportedStrategy
	}

	var vchArg, weArg any
	if voucherID != nil {
		vchArg = *voucherID
	}
	if walletEntryID != nil {
		weArg = *walletEntryID
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO mkt_weekly_login_claims (
			id, week_id, site_code, week_start_date, user_id, day_no, reward_type, currency,
			reward_minor, cost_micro_usd, credit_bucket, voucher_id, wallet_entry_id, grant_id,
			qualifying_topup_minor, reward_snapshot_json, claimed_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		claimID, weekID, site, weekStartStr, in.UserID, todayNo, dayCfg.RewardType, uCur,
		rewardMinor, costMicro, creditBucket, vchArg, weArg, grantID,
		qualifyingTopup, string(snapJSON), now, actor, actor, now, now); err != nil {
		if isMySQLDup(err) {
			return WeeklyLoginClaim{}, ErrWeeklyAlreadyClaimed
		}
		return WeeklyLoginClaim{}, err
	}

	if err := tx.Commit(); err != nil {
		return WeeklyLoginClaim{}, err
	}
	return WeeklyLoginClaim{
		ID:                   claimID,
		WeekID:               weekID,
		SiteCode:             site,
		WeekStartDate:        weekStartStr,
		UserID:               in.UserID,
		DayNo:                todayNo,
		RewardType:           dayCfg.RewardType,
		Currency:             uCur,
		RewardMinor:          rewardMinor,
		CostMicroUSD:         costMicro,
		CreditBucket:         creditBucket,
		VoucherID:            voucherID,
		WalletEntryID:        walletEntryID,
		GrantID:              grantID,
		QualifyingTopupMinor: qualifyingTopup,
		RewardSnapshotJSON:   snapJSON,
		ClaimedAt:            now,
	}, nil
}
