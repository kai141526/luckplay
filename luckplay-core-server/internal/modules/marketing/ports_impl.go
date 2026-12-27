package marketing

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/marketing/mktport"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
)

// Compile-time assertions that *Service implements all anti-corruption ports.
var (
	_ mktport.TopupBenefitPort    = (*Service)(nil)
	_ mktport.ShippingBenefitPort = (*Service)(nil)
	_ mktport.CreditDispenserPort = (*Service)(nil)
)

// ==================== TopupBenefitPort Implementation (for cashier) ====================

// loadFirstDepositPolicy reads the active FIRST_DEPOSIT policy using the provided dbQuerier (tx or s.db)
// so transactional callers NEVER borrow a second connection from the pool while holding locks (P1-3).
func (s *Service) loadFirstDepositPolicy(ctx context.Context, q dbQuerier, siteCode string, nowUTC time.Time) (siteconfig.FirstDepositPolicyConfig, bool, error) {
	if q == nil {
		return siteconfig.FirstDepositPolicyConfig{}, false, nil
	}
	var cfgRaw string
	var effectiveAt time.Time
	err := q.QueryRowContext(ctx, `
		SELECT config_json, effective_at
		FROM cnf_site_policies
		WHERE site_code = ? AND purpose = ? AND is_active = 1 AND is_delete = 0
		ORDER BY version DESC LIMIT 1`, siteCode, siteconfig.PurposeFirstDeposit).
		Scan(&cfgRaw, &effectiveAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return siteconfig.FirstDepositPolicyConfig{}, false, nil
		}
		return siteconfig.FirstDepositPolicyConfig{}, false, err
	}
	if effectiveAt.After(nowUTC) {
		return siteconfig.FirstDepositPolicyConfig{}, false, nil
	}
	parsed, err := siteconfig.ParseAndValidateFirstDepositPolicy(json.RawMessage(cfgRaw))
	if err != nil {
		return siteconfig.FirstDepositPolicyConfig{}, false, nil
	}
	return parsed, true, nil
}

// Keep the S8.6 gate inside the caller's transaction. This affects marketing
// gifts only. Cashier independently settles principal and unlocks the wallet.
func (s *Service) eligibleFirstDepositPolicy(ctx context.Context, q dbQuerier, site string, user idgen.ID, now time.Time) (siteconfig.FirstDepositPolicyConfig, bool, error) {
	fd, ok, err := s.loadFirstDepositPolicy(ctx, q, site, now)
	if err != nil || !ok || !fd.Enabled {
		return fd, ok, err
	}
	var blocked bool
	err = q.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM bd_user_risk_profiles WHERE user_id=?
 AND is_delete=0 AND is_internal_exempt=0 AND (promo_restricted=1 OR (flagged_sybil=1 AND sybil_reviewed=0)))`, user).Scan(&blocked)
	if err != nil || blocked {
		return siteconfig.FirstDepositPolicyConfig{}, false, err
	}
	return fd, true, nil
}

// The referral code itself is never proof of eligibility. Read the authenticated
// player's binding and both switches again in the payment transaction. Only
// a qualifying first deposit participates, even when the general gift is off.
func (s *Service) inviteeCandidate(ctx context.Context, q dbQuerier, site string, user idgen.ID, amount int64, fd siteconfig.FirstDepositPolicyConfig) (BonusCandidate, error) {
	var c BonusCandidate
	if !fd.Enabled || amount < fd.MinQualifyingMinor {
		return c, nil
	}
	var bps, capMinor int64
	var binding idgen.ID
	err := q.QueryRowContext(ctx, `SELECT b.id,c.invitee_bonus_bps,c.invitee_bonus_cap_minor,c.escrow_pool_code
 FROM mkt_referral_bindings b JOIN mkt_referral_configs c ON c.site_code=b.site_code
 WHERE b.invitee_user_id=? AND b.site_code=? AND b.is_delete=0 AND b.inviter_user_id<>b.invitee_user_id
 AND c.is_delete=0 AND c.is_enabled=1 AND c.invitee_bonus_enabled=1`, user, site).Scan(&binding, &bps, &capMinor, &c.EscrowPoolCode)
	if errors.Is(err, sql.ErrNoRows) {
		return c, nil
	}
	if err != nil {
		return c, err
	}
	if bps < 1 || bps > 10000 || capMinor <= 0 {
		return c, nil
	}
	c.Source = "INVITEE_FIRST_DEPOSIT"
	c.CampaignID = binding.String()
	c.Label = "Invitee first deposit bonus"
	c.BonusMinor = CalcCappedBpsBonusMinor(amount, fd.MinQualifyingMinor, bps, capMinor)
	c.Priority = 4 // Preserve the existing offer on equal value.
	return c, nil
}

func (s *Service) QuoteTopupBenefit(ctx context.Context, in mktport.TopupBenefitQuoteInput) (mktport.TopupBenefitQuote, error) {
	site := strings.ToUpper(strings.TrimSpace(in.SiteCode))
	now := in.NowUTC.UTC()
	candidates := make([]BonusCandidate, 0, 3)

	var shipVoucherCount int64
	// 1. First-deposit welcome perk (only if not yet completed)
	if !in.FirstDepositCompleted {
		fd, ok, err := s.eligibleFirstDepositPolicy(ctx, s.db, site, in.UserID, now)
		if err != nil {
			return mktport.TopupBenefitQuote{}, err
		}
		if c, e := s.inviteeCandidate(ctx, s.db, site, in.UserID, in.CreditAmountMinor, fd); e != nil {
			return mktport.TopupBenefitQuote{}, e
		} else if c.BonusMinor > 0 {
			candidates = append(candidates, c)
		}
		if ok && fd.Enabled && fd.BonusEnabled && in.CreditAmountMinor >= fd.MinQualifyingMinor {
			if fd.BonusBps > 0 && fd.MaxBonusMinor > 0 {
				b := CalcCappedBpsBonusMinor(in.CreditAmountMinor, fd.MinQualifyingMinor, fd.BonusBps, fd.MaxBonusMinor)
				if b > 0 {
					candidates = append(candidates, BonusCandidate{
						Source:         GrantDomainFirstDeposit,
						CampaignID:     "FIRST_DEPOSIT",
						Label:          "First Deposit Welcome Bonus",
						EscrowPoolCode: fd.EscrowPoolCode,
						BonusMinor:     b,
						Priority:       1,
					})
				}
			}
			shipVoucherCount = fd.BonusShippingVouchers
		}
	}

	// 2. Active TOPUP_BONUS_PERIOD campaign
	if cmp, rule, ok, err := s.findActiveTopupPeriod(ctx, s.db, site, now); err == nil && ok {
		usedCnt, err := s.countUserCampaignGrants(ctx, s.db, site, in.UserID, GrantDomainTopupPeriod, cmp.ID.String())
		if err == nil && usedCnt < rule.MaxUsesPerUser {
			b := CalcCappedBpsBonusMinor(in.CreditAmountMinor, rule.MinTopupMinor, rule.BonusBps, rule.MaxBonusMinor)
			if b > 0 {
				candidates = append(candidates, BonusCandidate{
					Source:         GrantDomainTopupPeriod,
					CampaignID:     cmp.ID.String(),
					Label:          cmp.Title,
					EscrowPoolCode: cmp.EscrowPoolCode,
					BonusMinor:     b,
					Priority:       2,
				})
			}
		}
	}

	// 3. Optional user-selected TOPUP_BONUS voucher
	var selectedVoucherID *idgen.ID
	if in.VoucherID != nil && *in.VoucherID != 0 {
		v, err := s.getVoucherByID(ctx, s.db, *in.VoucherID)
		if err != nil || v.SiteCode != site || v.UserID != in.UserID || v.ApplyDomain != ApplyDomainTopup ||
			v.VoucherType != VoucherTypeTopupBonus || v.Status != VoucherStatusAvailable || !v.ExpiresAt.After(now) {
			return mktport.TopupBenefitQuote{}, ErrVoucherNotEligible
		}
		var spec TopupBonusSpec
		if err := json.Unmarshal(v.BenefitSpecJSON, &spec); err != nil {
			return mktport.TopupBenefitQuote{}, ErrVoucherNotEligible
		}
		if in.CreditAmountMinor < spec.MinTopupMinor {
			return mktport.TopupBenefitQuote{}, ErrVoucherNotEligible
		}
		b := CalcCappedBpsBonusMinor(in.CreditAmountMinor, spec.MinTopupMinor, spec.BonusBps, spec.MaxBonusMinor)
		if b > 0 {
			vid := uint64(v.ID)
			candidates = append(candidates, BonusCandidate{
				Source:         GrantDomainTopupVoucher,
				CampaignID:     v.ID.String(),
				Label:          v.Title,
				EscrowPoolCode: v.EscrowPoolCode,
				BonusMinor:     b,
				Priority:       3,
				VoucherID:      &vid,
			})
			selectedVoucherID = in.VoucherID
		}
	}

	best, found := ArbitrateBestOfTopupBonus(candidates)
	out := mktport.TopupBenefitQuote{
		ShippingVouchers: shipVoucherCount,
	}
	if found {
		out.WinningSource = best.Source
		out.WinningCampaignID = best.CampaignID
		out.WinningLabel = best.Label
		out.BonusMinor = best.BonusMinor
		if best.Source == GrantDomainTopupVoucher && selectedVoucherID != nil {
			out.VoucherApplied = true
			out.VoucherID = selectedVoucherID
		}
	}
	return out, nil
}

// LockTopupVoucherTx locks an AVAILABLE TOPUP_BONUS voucher to a newly created top-up attempt (Layer 5d)
// and enforces min_topup_minor consistency with QuoteTopupBenefit.
func (s *Service) LockTopupVoucherTx(ctx context.Context, tx *sql.Tx, siteCode string, userID, voucherID, attemptID idgen.ID, creditAmountMinor int64, actor string, nowUTC time.Time) error {
	var vSite, domain, vType, st string
	var vUser idgen.ID
	var specRaw json.RawMessage
	var exp time.Time
	err := tx.QueryRowContext(ctx, `
		SELECT site_code, user_id, apply_domain, voucher_type, benefit_spec_json, status, expires_at
		FROM mkt_user_vouchers
		WHERE id = ? AND is_delete = 0 FOR UPDATE`, voucherID).
		Scan(&vSite, &vUser, &domain, &vType, &specRaw, &st, &exp)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrVoucherNotEligible
		}
		return err
	}
	if vSite != siteCode || vUser != userID || domain != ApplyDomainTopup || vType != VoucherTypeTopupBonus ||
		st != VoucherStatusAvailable || !exp.After(nowUTC) {
		return ErrVoucherNotEligible
	}
	var spec TopupBonusSpec
	if err := json.Unmarshal(specRaw, &spec); err != nil || creditAmountMinor < spec.MinTopupMinor {
		return ErrVoucherNotEligible
	}
	_, err = tx.ExecContext(ctx, `
		UPDATE mkt_user_vouchers
		SET status = 'LOCKED', locked_ref_type = ?, locked_ref_id = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, RefTypePaymentAttempt, attemptID.String(), actor, nowUTC, voucherID)
	return err
}

// ReleaseTopupVoucherTx unlocks any TOPUP_BONUS voucher locked to a failed/expired payment attempt (Layer 4.5 -> 5).
func (s *Service) ReleaseTopupVoucherTx(ctx context.Context, tx *sql.Tx, attemptID idgen.ID, actor string, nowUTC time.Time) error {
	var vid idgen.ID
	var escResID sql.NullInt64
	var exp time.Time
	err := tx.QueryRowContext(ctx, `
		SELECT id, escrow_reservation_id, expires_at
		FROM mkt_user_vouchers
		WHERE locked_ref_type = ? AND locked_ref_id = ? AND status = 'LOCKED' AND is_delete = 0
		ORDER BY id ASC LIMIT 1 FOR UPDATE`, RefTypePaymentAttempt, attemptID.String()).
		Scan(&vid, &escResID, &exp)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if exp.After(nowUTC) {
		_, err = tx.ExecContext(ctx, `
			UPDATE mkt_user_vouchers
			SET status = 'AVAILABLE', locked_ref_type = '', locked_ref_id = '', version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, actor, nowUTC, vid)
		return err
	}
	// Expired while locked -> mark EXPIRED and release escrow reservation
	if _, err := tx.ExecContext(ctx, `
		UPDATE mkt_user_vouchers
		SET status = 'EXPIRED', locked_ref_type = '', locked_ref_id = '', version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, actor, nowUTC, vid); err != nil {
		return err
	}
	if escResID.Valid && escResID.Int64 > 0 {
		return s.releaseEscrowReservationTx(ctx, tx, idgen.ID(escResID.Int64), actor, nowUTC)
	}
	return nil
}

// SettleTopupBenefitTx runs inside cashier's top-up settlement transaction (Layer 4.5 -> Layer 5).
// Evaluates FirstDeposit / Active TopupBonusPeriod / Locked TopupVoucher by Best-Of (non-stacking),
// grants the winning bonus into FREE/FREE_LOCKED, releases any non-winning locked voucher, and issues
// first-deposit welcome shipping vouchers if configured. Gracefully skips if escrow budget is depleted
// so real-money player top-up settlement is NEVER blocked by marketing budget exhaustion!
func (s *Service) SettleTopupBenefitTx(ctx context.Context, tx *sql.Tx, in mktport.TopupBenefitSettleInput) (mktport.TopupBenefitSettleResult, error) {
	var out mktport.TopupBenefitSettleResult
	site := strings.ToUpper(strings.TrimSpace(in.SiteCode))
	now := in.NowUTC.UTC()
	candidates := make([]BonusCandidate, 0, 3)

	// Load optional FIRST_DEPOSIT policy ON tx (zero secondary s.db connection inside open tx!)
	var fdPolicy siteconfig.FirstDepositPolicyConfig
	var hasFD bool
	if in.JustUnlockedFirstDep {
		fd, ok, err := s.eligibleFirstDepositPolicy(ctx, tx, site, in.UserID, now)
		if err != nil {
			return out, err
		}
		if c, e := s.inviteeCandidate(ctx, tx, site, in.UserID, in.CreditAmountMinor, fd); e != nil {
			return out, e
		} else if c.BonusMinor > 0 {
			candidates = append(candidates, c)
		}
		if ok && fd.Enabled && fd.BonusEnabled && in.CreditAmountMinor >= fd.MinQualifyingMinor {
			fdPolicy = fd
			hasFD = true
			if fd.BonusBps > 0 && fd.MaxBonusMinor > 0 {
				b := CalcCappedBpsBonusMinor(in.CreditAmountMinor, fd.MinQualifyingMinor, fd.BonusBps, fd.MaxBonusMinor)
				if b > 0 {
					candidates = append(candidates, BonusCandidate{
						Source:         GrantDomainFirstDeposit,
						CampaignID:     "FIRST_DEPOSIT",
						Label:          "First Deposit Welcome Bonus",
						EscrowPoolCode: fd.EscrowPoolCode,
						BonusMinor:     b,
						Priority:       1,
					})
				}
			}
		}
	}

	// Check active TOPUP_BONUS_PERIOD
	if cmp, rule, ok, err := s.findActiveTopupPeriod(ctx, tx, site, now); err == nil && ok {
		usedCnt, err := s.countUserCampaignGrants(ctx, tx, site, in.UserID, GrantDomainTopupPeriod, cmp.ID.String())
		if err == nil && usedCnt < rule.MaxUsesPerUser {
			b := CalcCappedBpsBonusMinor(in.CreditAmountMinor, rule.MinTopupMinor, rule.BonusBps, rule.MaxBonusMinor)
			if b > 0 {
				candidates = append(candidates, BonusCandidate{
					Source:         GrantDomainTopupPeriod,
					CampaignID:     cmp.ID.String(),
					Label:          cmp.Title,
					EscrowPoolCode: cmp.EscrowPoolCode,
					BonusMinor:     b,
					Priority:       2,
				})
			}
		}
	}

	// Lock any TOPUP_BONUS voucher bound to this payment attempt (Layer 4.5)
	var lockedVoucher *UserVoucher
	var lv UserVoucher
	var escResID sql.NullInt64
	err := tx.QueryRowContext(ctx, `
		SELECT id, voucher_no, site_code, user_id, currency, apply_domain, voucher_type, title,
		       benefit_spec_json, guarantee_micro_usd, escrow_pool_code, escrow_reservation_id, expires_at
		FROM mkt_user_vouchers
		WHERE locked_ref_type = ? AND locked_ref_id = ? AND status = 'LOCKED' AND is_delete = 0
		ORDER BY id ASC LIMIT 1 FOR UPDATE`, RefTypePaymentAttempt, in.AttemptID.String()).
		Scan(&lv.ID, &lv.VoucherNo, &lv.SiteCode, &lv.UserID, &lv.Currency, &lv.ApplyDomain, &lv.VoucherType, &lv.Title,
			&lv.BenefitSpecJSON, &lv.GuaranteeMicroUSD, &lv.EscrowPoolCode, &escResID, &lv.ExpiresAt)
	if err == nil {
		if escResID.Valid && escResID.Int64 > 0 {
			rid := idgen.ID(escResID.Int64)
			lv.EscrowReservationID = &rid
		}
		lockedVoucher = &lv
		var spec TopupBonusSpec
		if json.Unmarshal(lv.BenefitSpecJSON, &spec) == nil && in.CreditAmountMinor >= spec.MinTopupMinor {
			b := CalcCappedBpsBonusMinor(in.CreditAmountMinor, spec.MinTopupMinor, spec.BonusBps, spec.MaxBonusMinor)
			if b > 0 {
				vid := uint64(lv.ID)
				candidates = append(candidates, BonusCandidate{
					Source:         GrantDomainTopupVoucher,
					CampaignID:     lv.ID.String(),
					Label:          lv.Title,
					EscrowPoolCode: lv.EscrowPoolCode,
					BonusMinor:     b,
					Priority:       3,
					VoucherID:      &vid,
				})
			}
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return out, err
	}

	best, found := ArbitrateBestOfTopupBonus(candidates)
	voucherWon := false
	if found && best.BonusMinor > 0 {
		bonusMicro := ProportionalMicroUSD(best.BonusMinor, in.CreditAmountMinor, in.FrozenMicroUSD)
		if bonusMicro > 0 {
			if best.Source == GrantDomainTopupVoucher && lockedVoucher != nil {
				// Wrap BOTH voucher reservation consume and fallback dispense in SAVEPOINT so escrow exhaustion
				// NEVER aborts real-money player top-up settlement (P0-3)!
				if _, err := tx.ExecContext(ctx, `SAVEPOINT sp_mkt_topup_bonus`); err != nil {
					return out, err
				}
				var bucket string
				var vErr error
				if lockedVoucher.EscrowReservationID != nil && *lockedVoucher.EscrowReservationID != 0 {
					vErr = s.consumeEscrowReservationTx(ctx, tx, *lockedVoucher.EscrowReservationID, bonusMicro, in.Actor, now)
					if vErr == nil {
						bucket, _, vErr = s.creditWalletWithoutEscrowTx(ctx, tx, in, best, bonusMicro, lockedVoucher.EscrowReservationID)
					}
				} else {
					var dispRes dispenseCreditResult
					dispRes, vErr = s.dispenseCreditTx(ctx, tx, dispenseCreditParams{
						SiteCode:              site,
						Currency:              in.Currency,
						UserID:                in.UserID,
						FirstDepositCompleted: in.FirstDepositCompleted,
						CampaignDomain:        best.Source,
						CampaignID:            best.CampaignID,
						TriggerRefType:        RefTypePaymentAttempt,
						TriggerRefID:          in.AttemptID.String(),
						WalletEntryType:       "MARKETING_TOPUP_VOUCHER",
						AmountMinor:           best.BonusMinor,
						AmountMicroUSD:        bonusMicro,
						FXRateSnapshotID:      in.FXRateSnapshotID,
						EscrowPoolCode:        best.EscrowPoolCode,
						DetailLabel:           best.Label,
						IdempotencyKey:        "topup_bonus:" + in.AttemptID.String(),
						Actor:                 in.Actor,
						NowUTC:                now,
					})
					if vErr == nil {
						bucket = dispRes.CreditBucket
					}
				}
				if vErr != nil {
					if errors.Is(vErr, ErrEscrowBudgetInsufficient) || errors.Is(vErr, ErrEscrowPoolNotFound) {
						_, _ = tx.ExecContext(ctx, `ROLLBACK TO SAVEPOINT sp_mkt_topup_bonus`)
					} else {
						return out, vErr
					}
				} else {
					if _, err := tx.ExecContext(ctx, `
						UPDATE mkt_user_vouchers
						SET status = 'USED', locked_ref_type = '', locked_ref_id = '',
						    used_ref_type = ?, used_ref_id = ?, used_discount_minor = ?, used_at = ?,
						    version = version + 1, update_by = ?, updated_at = ?
						WHERE id = ?`, RefTypePaymentAttempt, in.AttemptID.String(), best.BonusMinor, now, in.Actor, now, lockedVoucher.ID); err != nil {
						return out, err
					}
					_, _ = tx.ExecContext(ctx, `RELEASE SAVEPOINT sp_mkt_topup_bonus`)
					voucherWon = true
					out.BonusGrantedMinor = best.BonusMinor
					out.BonusMicroUSD = bonusMicro
					out.CreditBucket = bucket
					out.WinningSource = best.Source
				}
			} else {
				// Use SAVEPOINT so marketing escrow exhaustion never aborts a real-money player top-up!
				if _, err := tx.ExecContext(ctx, `SAVEPOINT sp_mkt_topup_bonus`); err != nil {
					return out, err
				}
				dispRes, derr := s.dispenseCreditTx(ctx, tx, dispenseCreditParams{
					SiteCode:              site,
					Currency:              in.Currency,
					UserID:                in.UserID,
					FirstDepositCompleted: in.FirstDepositCompleted,
					CampaignDomain:        best.Source,
					CampaignID:            best.CampaignID,
					TriggerRefType:        RefTypePaymentAttempt,
					TriggerRefID:          in.AttemptID.String(),
					WalletEntryType:       "MARKETING_TOPUP_BONUS",
					AmountMinor:           best.BonusMinor,
					AmountMicroUSD:        bonusMicro,
					FXRateSnapshotID:      in.FXRateSnapshotID,
					EscrowPoolCode:        best.EscrowPoolCode,
					DetailLabel:           best.Label,
					IdempotencyKey:        "topup_bonus:" + in.AttemptID.String(),
					Actor:                 in.Actor,
					NowUTC:                now,
				})
				if derr != nil {
					if errors.Is(derr, ErrEscrowBudgetInsufficient) || errors.Is(derr, ErrEscrowPoolNotFound) {
						_, _ = tx.ExecContext(ctx, `ROLLBACK TO SAVEPOINT sp_mkt_topup_bonus`)
					} else {
						return out, derr
					}
				} else {
					_, _ = tx.ExecContext(ctx, `RELEASE SAVEPOINT sp_mkt_topup_bonus`)
					out.BonusGrantedMinor = best.BonusMinor
					out.BonusMicroUSD = bonusMicro
					out.CreditBucket = dispRes.CreditBucket
					out.WinningSource = best.Source
				}
			}
		}
	}

	// If player had locked a TOPUP_BONUS voucher that did NOT win Best-Of, unlock it cleanly!
	if lockedVoucher != nil && !voucherWon {
		if err := s.ReleaseTopupVoucherTx(ctx, tx, in.AttemptID, in.Actor, now); err != nil {
			return out, err
		}
	}

	// Issue first-deposit welcome shipping voucher(s) if configured (isolated via savepoint)
	if hasFD && fdPolicy.BonusShippingVouchers > 0 && fdPolicy.EscrowPoolCode != "" {
		specJSON, _ := json.Marshal(Shipping1BoxSpec{WaiveBoxes: 1, MaxDiscountMinor: 0})
		for i := int64(1); i <= fdPolicy.BonusShippingVouchers; i++ {
			spName := fmt.Sprintf("sp_mkt_fd_vch_%d", i)
			if _, err := tx.ExecContext(ctx, "SAVEPOINT "+spName); err != nil {
				return out, err
			}
			vRes, verr := s.issueVoucherTx(ctx, tx, issueVoucherParams{
				SiteCode:          site,
				Currency:          in.Currency,
				UserID:            in.UserID,
				VoucherType:       VoucherTypeShipping1BoxFree,
				Title:             "First Deposit Free 1-Box Shipping Voucher",
				BenefitSpecJSON:   specJSON,
				ExpireDays:        int(fdPolicy.ShippingVoucherExpireDays),
				FaceValueMinor:    1,
				GuaranteeMicroUSD: fdPolicy.ShippingVoucherGuaranteeMicroUSD,
				EscrowPoolCode:    fdPolicy.EscrowPoolCode,
				CampaignDomain:    GrantDomainFirstDeposit,
				CampaignID:        "FIRST_DEPOSIT",
				SourceType:        SourceFirstDeposit,
				SourceRefID:       fmt.Sprintf("fd:%s:%d", in.AttemptID.String(), i),
				TriggerRefType:    RefTypePaymentAttempt,
				TriggerRefID:      in.AttemptID.String(),
				DetailLabel:       "First Deposit Free 1-Box Shipping Voucher",
				Actor:             in.Actor,
				NowUTC:            now,
			})
			if verr != nil {
				if errors.Is(verr, ErrEscrowBudgetInsufficient) || errors.Is(verr, ErrEscrowPoolNotFound) {
					_, _ = tx.ExecContext(ctx, "ROLLBACK TO SAVEPOINT "+spName)
					break
				}
				return out, verr
			}
			_, _ = tx.ExecContext(ctx, "RELEASE SAVEPOINT "+spName)
			out.ShippingVoucherIDs = append(out.ShippingVoucherIDs, vRes.VoucherID)
		}
	}

	return out, nil
}

// creditWalletWithoutEscrowTx credits wallet & writes unified reward grant when escrow reservation was already consumed by voucher redemption.
func (s *Service) creditWalletWithoutEscrowTx(ctx context.Context, tx *sql.Tx, in mktport.TopupBenefitSettleInput, best BonusCandidate, bonusMicro int64, escResID *idgen.ID) (string, idgen.ID, error) {
	bucket := "FREE_LOCKED"
	if in.FirstDepositCompleted {
		bucket = "FREE"
	}
	var freeMinor, freeMicro, freeLockedMinor, freeLockedMicro int64
	if err := tx.QueryRowContext(ctx, `
		SELECT free_balance_minor, free_balance_micro_usd, free_locked_balance_minor, free_locked_balance_micro_usd
		FROM br_wallet_accounts WHERE user_id = ? AND is_delete = 0 FOR UPDATE`, in.UserID).
		Scan(&freeMinor, &freeMicro, &freeLockedMinor, &freeLockedMicro); err != nil {
		return "", 0, err
	}
	var balAfter int64
	if bucket == "FREE" {
		freeMinor += best.BonusMinor
		freeMicro += bonusMicro
		balAfter = freeMinor
	} else {
		freeLockedMinor += best.BonusMinor
		freeLockedMicro += bonusMicro
		balAfter = freeLockedMinor
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_wallet_accounts
		SET free_balance_minor = ?, free_balance_micro_usd = ?,
		    free_locked_balance_minor = ?, free_locked_balance_micro_usd = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE user_id = ?`, freeMinor, freeMicro, freeLockedMinor, freeLockedMicro, in.Actor, in.NowUTC, in.UserID); err != nil {
		return "", 0, err
	}
	entryID, err := s.idGen.NextID()
	if err != nil {
		return "", 0, err
	}
	var fxArg any
	if in.FXRateSnapshotID != nil && *in.FXRateSnapshotID != 0 {
		fxArg = *in.FXRateSnapshotID
	}
	idem := "topup_bonus:" + in.AttemptID.String()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_wallet_lot_entries (
			id, site_code, user_id, entry_type, bucket, direction, currency,
			amount_minor, amount_micro_usd, balance_after_minor, fx_rate_snapshot_id,
			ref_type, ref_id, idempotency_key, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, 'MARKETING_TOPUP_VOUCHER', ?, 'CREDIT', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		entryID, in.SiteCode, in.UserID, bucket, in.Currency,
		best.BonusMinor, bonusMicro, balAfter, fxArg,
		RefTypePaymentAttempt, in.AttemptID.String(), "wallet:"+idem, in.Actor, in.Actor, in.NowUTC, in.NowUTC); err != nil {
		return "", 0, err
	}
	var rid idgen.ID
	if escResID != nil {
		rid = *escResID
	}
	var vidPtr *idgen.ID
	if best.VoucherID != nil {
		v := idgen.ID(*best.VoucherID)
		vidPtr = &v
	}
	if _, _, err := s.insertRewardGrantTx(ctx, tx, rewardGrantInsert{
		SiteCode:            in.SiteCode,
		UserID:              in.UserID,
		CampaignDomain:      best.Source,
		CampaignID:          best.CampaignID,
		TriggerRefType:      RefTypePaymentAttempt,
		TriggerRefID:        in.AttemptID.String(),
		GrantKind:           GrantKindCredit,
		Currency:            in.Currency,
		FaceValueMinor:      best.BonusMinor,
		CostMicroUSD:        bonusMicro,
		CreditBucket:        bucket,
		WalletEntryID:       &entryID,
		VoucherID:           vidPtr,
		EscrowPoolCode:      best.EscrowPoolCode,
		EscrowReservationID: rid,
		DetailLabel:         best.Label,
		IdempotencyKey:      idem,
		Actor:               in.Actor,
		NowUTC:              in.NowUTC,
	}); err != nil {
		return "", 0, err
	}
	return bucket, entryID, nil
}

// ==================== ShippingBenefitPort Implementation (for shipping & fulfillment) ====================

func (s *Service) previewShippingVoucherWithQuerier(ctx context.Context, q dbQuerier, siteCode string, userID, voucherID idgen.ID, boxCount int, boxFeeUnitMinor int64, nowUTC time.Time) (mktport.ShippingVoucherPreview, error) {
	if boxCount <= 0 {
		return mktport.ShippingVoucherPreview{}, ErrShippingVoucherNeedsBox
	}
	v, err := s.getVoucherByID(ctx, q, voucherID)
	if err != nil {
		return mktport.ShippingVoucherPreview{}, ErrVoucherNotEligible
	}
	if v.SiteCode != strings.ToUpper(strings.TrimSpace(siteCode)) || v.UserID != userID ||
		v.ApplyDomain != ApplyDomainShipping || v.VoucherType != VoucherTypeShipping1BoxFree ||
		v.Status != VoucherStatusAvailable || !v.ExpiresAt.After(nowUTC) {
		return mktport.ShippingVoucherPreview{}, ErrVoucherNotEligible
	}
	discount, maxCap, err := ComputeShippingDiscountMinor(v.BenefitSpecJSON, boxCount, boxFeeUnitMinor)
	if err != nil {
		return mktport.ShippingVoucherPreview{}, err
	}
	return mktport.ShippingVoucherPreview{
		VoucherID:     v.ID,
		VoucherNo:     v.VoucherNo,
		VoucherType:   v.VoucherType,
		OneBoxFree:    maxCap == 0,
		MaxCapMinor:   maxCap,
		DiscountMinor: discount,
		ExpiresAtUTC:  v.ExpiresAt,
	}, nil
}

func (s *Service) PreviewShippingVoucher(ctx context.Context, siteCode string, userID, voucherID idgen.ID, boxCount int, boxFeeUnitMinor int64, nowUTC time.Time) (mktport.ShippingVoucherPreview, error) {
	return s.previewShippingVoucherWithQuerier(ctx, s.db, siteCode, userID, voucherID, boxCount, boxFeeUnitMinor, nowUTC)
}

func (s *Service) PreviewShippingVoucherTx(ctx context.Context, tx *sql.Tx, siteCode string, userID, voucherID idgen.ID, boxCount int, boxFeeUnitMinor int64, nowUTC time.Time) (mktport.ShippingVoucherPreview, error) {
	return s.previewShippingVoucherWithQuerier(ctx, tx, siteCode, userID, voucherID, boxCount, boxFeeUnitMinor, nowUTC)
}

func (s *Service) LockOrConsumeShippingVoucherTx(ctx context.Context, tx *sql.Tx, siteCode string, userID, voucherID, parcelID idgen.ID, boxCount int, discountMinor, discountMicroUSD int64, consumeNow bool, actor string, nowUTC time.Time) error {
	if boxCount <= 0 {
		return ErrShippingVoucherNeedsBox
	}
	var vSite, domain, vType, st string
	var vUser idgen.ID
	var guaranteeMicro int64
	var escResID sql.NullInt64
	var exp time.Time
	err := tx.QueryRowContext(ctx, `
		SELECT site_code, user_id, apply_domain, voucher_type, guarantee_micro_usd, status, escrow_reservation_id, expires_at
		FROM mkt_user_vouchers
		WHERE id = ? AND is_delete = 0 FOR UPDATE`, voucherID).
		Scan(&vSite, &vUser, &domain, &vType, &guaranteeMicro, &st, &escResID, &exp)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrVoucherNotEligible
		}
		return err
	}
	if vSite != siteCode || vUser != userID || domain != ApplyDomainShipping || vType != VoucherTypeShipping1BoxFree ||
		st != VoucherStatusAvailable || !exp.After(nowUTC) {
		return ErrVoucherNotEligible
	}
	if consumeNow {
		if _, err := tx.ExecContext(ctx, `
			UPDATE mkt_user_vouchers
			SET status = 'USED', locked_ref_type = '', locked_ref_id = '',
			    used_ref_type = ?, used_ref_id = ?, used_discount_minor = ?, used_at = ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, RefTypeShipmentParcel, parcelID.String(), discountMinor, nowUTC, actor, nowUTC, voucherID); err != nil {
			return err
		}
		if escResID.Valid && escResID.Int64 > 0 {
			effMicro := discountMicroUSD
			// P0-3 fix: when 0-payable parcel has positive discountMinor but FX wasn't loaded, consume full reserved guarantee
			// rather than falsely releasing escrow at $0 cost!
			if discountMinor > 0 && effMicro <= 0 {
				effMicro = guaranteeMicro
			}
			return s.consumeEscrowReservationTx(ctx, tx, idgen.ID(escResID.Int64), effMicro, actor, nowUTC)
		}
		return nil
	}
	_, err = tx.ExecContext(ctx, `
		UPDATE mkt_user_vouchers
		SET status = 'LOCKED', locked_ref_type = ?, locked_ref_id = ?, used_discount_minor = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, RefTypeShipmentParcel, parcelID.String(), discountMinor, actor, nowUTC, voucherID)
	return err
}

func (s *Service) ConsumeLockedShippingVoucherTx(ctx context.Context, tx *sql.Tx, parcelID idgen.ID, discountMinor, discountMicroUSD int64, actor string, nowUTC time.Time) error {
	var vid idgen.ID
	var escResID sql.NullInt64
	err := tx.QueryRowContext(ctx, `
		SELECT id, escrow_reservation_id
		FROM mkt_user_vouchers
		WHERE locked_ref_type = ? AND locked_ref_id = ? AND status = 'LOCKED' AND is_delete = 0
		ORDER BY id ASC LIMIT 1 FOR UPDATE`, RefTypeShipmentParcel, parcelID.String()).
		Scan(&vid, &escResID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE mkt_user_vouchers
		SET status = 'USED', locked_ref_type = '', locked_ref_id = '',
		    used_ref_type = ?, used_ref_id = ?, used_discount_minor = ?, used_at = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, RefTypeShipmentParcel, parcelID.String(), discountMinor, nowUTC, actor, nowUTC, vid); err != nil {
		return err
	}
	if escResID.Valid && escResID.Int64 > 0 {
		return s.consumeEscrowReservationTx(ctx, tx, idgen.ID(escResID.Int64), discountMicroUSD, actor, nowUTC)
	}
	return nil
}

func (s *Service) ReleaseLockedShippingVoucherTx(ctx context.Context, tx *sql.Tx, parcelID idgen.ID, actor string, nowUTC time.Time) error {
	var vid idgen.ID
	var escResID sql.NullInt64
	var exp time.Time
	err := tx.QueryRowContext(ctx, `
		SELECT id, escrow_reservation_id, expires_at
		FROM mkt_user_vouchers
		WHERE locked_ref_type = ? AND locked_ref_id = ? AND status = 'LOCKED' AND is_delete = 0
		ORDER BY id ASC LIMIT 1 FOR UPDATE`, RefTypeShipmentParcel, parcelID.String()).
		Scan(&vid, &escResID, &exp)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if exp.After(nowUTC) {
		_, err = tx.ExecContext(ctx, `
			UPDATE mkt_user_vouchers
			SET status = 'AVAILABLE', locked_ref_type = '', locked_ref_id = '', used_discount_minor = 0,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, actor, nowUTC, vid)
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE mkt_user_vouchers
		SET status = 'EXPIRED', locked_ref_type = '', locked_ref_id = '', used_discount_minor = 0,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, actor, nowUTC, vid); err != nil {
		return err
	}
	if escResID.Valid && escResID.Int64 > 0 {
		return s.releaseEscrowReservationTx(ctx, tx, idgen.ID(escResID.Int64), actor, nowUTC)
	}
	return nil
}

// HandleShortageVoucherTx executes the S7.1 shortage voucher closure inside fulfillment's shortage transaction:
// When the last card box disappears from a mixed or card-only parcel:
//   - If original voucher has NOT expired -> restore original voucher to AVAILABLE + restore escrow reservation (RETURN_ORIGINAL)
//   - If original voucher HAS expired -> mark original REFUNDED_REISSUED and idempotently issue 1 equivalent 7-day voucher
//     protected by UNIQUE(reissued_from_id) + UNIQUE(source_type, source_ref_id) (REISSUE_7D).
func (s *Service) HandleShortageVoucherTx(ctx context.Context, tx *sql.Tx, siteCode string, userID, voucherID, parcelID, payableID idgen.ID, actor string, nowUTC time.Time) (string, *idgen.ID, error) {
	var v UserVoucher
	var tplID, escResID sql.NullInt64
	err := tx.QueryRowContext(ctx, `
		SELECT id, voucher_no, site_code, user_id, template_id, currency, apply_domain, voucher_type,
		       title, benefit_spec_json, guarantee_micro_usd, escrow_pool_code, escrow_reservation_id,
		       status, used_ref_type, used_ref_id, expires_at
		FROM mkt_user_vouchers
		WHERE id = ? AND is_delete = 0 FOR UPDATE`, voucherID).
		Scan(&v.ID, &v.VoucherNo, &v.SiteCode, &v.UserID, &tplID, &v.Currency, &v.ApplyDomain, &v.VoucherType,
			&v.Title, &v.BenefitSpecJSON, &v.GuaranteeMicroUSD, &v.EscrowPoolCode, &escResID,
			&v.Status, &v.UsedRefType, &v.UsedRefID, &v.ExpiresAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "NONE", nil, nil
		}
		return "NONE", nil, err
	}
	// Idempotency: if voucher is no longer USED by this parcel (already returned/reissued on earlier item shortage), no-op!
	if v.Status != VoucherStatusUsed || v.UsedRefType != RefTypeShipmentParcel || v.UsedRefID != parcelID.String() {
		return "NONE", nil, nil
	}

	var escIDPtr *idgen.ID
	restoredAmt := v.GuaranteeMicroUSD
	if escResID.Valid && escResID.Int64 > 0 {
		rid := idgen.ID(escResID.Int64)
		escIDPtr = &rid
		amt, err := s.restoreEscrowReservationTx(ctx, tx, rid, v.GuaranteeMicroUSD, actor, nowUTC)
		if err != nil {
			return "NONE", nil, err
		}
		if amt > 0 {
			restoredAmt = amt
		}
	}

	if v.ExpiresAt.After(nowUTC) {
		// Return original unexpired voucher cleanly & sync restored guarantee_micro_usd
		if _, err := tx.ExecContext(ctx, `
			UPDATE mkt_user_vouchers
			SET status = 'AVAILABLE', guarantee_micro_usd = ?, used_ref_type = '', used_ref_id = '', used_discount_minor = 0, used_at = NULL,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, restoredAmt, actor, nowUTC, voucherID); err != nil {
			return "NONE", nil, err
		}
		return "RETURN_ORIGINAL", nil, nil
	}

	// Original voucher expired -> mark REFUNDED_REISSUED & idempotently issue 7-day replacement
	if _, err := tx.ExecContext(ctx, `
		UPDATE mkt_user_vouchers
		SET status = 'REFUNDED_REISSUED', version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, actor, nowUTC, voucherID); err != nil {
		return "NONE", nil, err
	}

	var tplPtr *idgen.ID
	if tplID.Valid && tplID.Int64 > 0 {
		tid := idgen.ID(tplID.Int64)
		tplPtr = &tid
	}
	reissueExp := nowUTC.UTC().Add(7 * 24 * time.Hour).Truncate(time.Microsecond)
	vRes, err := s.issueVoucherTx(ctx, tx, issueVoucherParams{
		SiteCode:          v.SiteCode,
		Currency:          v.Currency,
		UserID:            userID,
		TemplateID:        tplPtr,
		VoucherType:       v.VoucherType,
		Title:             v.Title + " (7-Day Shortage Reissue)",
		BenefitSpecJSON:   v.BenefitSpecJSON,
		ExpiresAtOverride: &reissueExp,
		FaceValueMinor:    1,
		GuaranteeMicroUSD: restoredAmt,
		EscrowPoolCode:    v.EscrowPoolCode,
		CampaignDomain:    "SHORTAGE_REISSUE",
		CampaignID:        "SHORTAGE_REISSUE:" + parcelID.String(),
		SourceType:        SourceShortageReissue7,
		SourceRefID:       "reissue:" + voucherID.String(),
		ReissuedFromID:    &voucherID,
		ExistingEscResID:  escIDPtr,
		TriggerRefType:    "SHORTAGE_PAYABLE",
		TriggerRefID:      payableID.String(),
		DetailLabel:       "Shortage 7-Day Shipping Voucher Reissue",
		Actor:             actor,
		NowUTC:            nowUTC,
	})
	if err != nil {
		return "NONE", nil, err
	}
	newID := vRes.VoucherID
	return "REISSUE_7D", &newID, nil
}

// ==================== CreditDispenserPort Implementation (for S7.2 referral) ====================

func (s *Service) LockOrInitWalletTx(ctx context.Context, tx *sql.Tx, siteCode, currency string, userID idgen.ID, actor string, nowUTC time.Time) error {
	return s.lockOrInitWalletTx(ctx, tx, siteCode, currency, userID, actor, nowUTC)
}

func (s *Service) DispenseMarketingCreditTx(ctx context.Context, tx *sql.Tx, in mktport.DispenseCreditInput) (mktport.DispenseCreditOutput, error) {
	res, err := s.dispenseCreditTx(ctx, tx, dispenseCreditParams{
		SiteCode:              in.SiteCode,
		Currency:              in.Currency,
		UserID:                in.UserID,
		FirstDepositCompleted: in.FirstDepositCompleted,
		CampaignDomain:        in.CampaignDomain,
		CampaignID:            in.CampaignID,
		TriggerRefType:        in.TriggerRefType,
		TriggerRefID:          in.TriggerRefID,
		WalletEntryType:       in.WalletEntryType,
		AmountMinor:           in.AmountMinor,
		AmountMicroUSD:        in.AmountMicroUSD,
		FXRateSnapshotID:      in.FXRateSnapshotID,
		EscrowPoolCode:        in.EscrowPoolCode,
		DetailLabel:           in.DetailLabel,
		IdempotencyKey:        in.IdempotencyKey,
		Actor:                 in.Actor,
		NowUTC:                in.NowUTC,
	})
	if err != nil {
		return mktport.DispenseCreditOutput{}, err
	}
	return mktport.DispenseCreditOutput{
		CreditBucket:        res.CreditBucket,
		WalletEntryID:       res.WalletEntryID,
		EscrowReservationID: res.EscrowReservationID,
		GrantID:             res.GrantID,
		GrantNo:             res.GrantNo,
	}, nil
}
