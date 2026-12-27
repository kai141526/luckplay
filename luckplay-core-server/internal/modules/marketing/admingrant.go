package marketing

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

// SearchTargetUsers returns strictly zero-PII player directory entries matched by public_uid prefix/substring.
func (s *Service) SearchTargetUsers(ctx context.Context, op adminauth.Operator, siteCode, query string) ([]TargetUserSearchRow, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	q := strings.ToUpper(strings.TrimSpace(query))
	if len(q) < 2 || len(q) > 32 {
		return []TargetUserSearchRow{}, nil
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, public_uid, site_code, is_frozen, first_deposit_completed, created_at
		FROM bd_users
		WHERE site_code = ? AND is_delete = 0 AND public_uid LIKE ?
		ORDER BY id DESC LIMIT 20`, site, "%"+q+"%")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]TargetUserSearchRow, 0)
	for rows.Next() {
		var u TargetUserSearchRow
		var fz, fd int
		if err := rows.Scan(&u.UserID, &u.PublicUID, &u.SiteCode, &fz, &fd, &u.CreatedAt); err != nil {
			return nil, err
		}
		u.IsFrozen = fz == 1
		u.FirstDepositCompleted = fd == 1
		out = append(out, u)
	}
	return out, rows.Err()
}

type CreateAdminGrantRequest struct {
	SiteCode          string          `json:"site_code"`
	TicketNo          string          `json:"ticket_no"`
	GrantType         string          `json:"grant_type"` // DIRECT_CREDIT | VOUCHER
	TargetUserID      idgen.ID        `json:"target_user_id"`
	TemplateID        *idgen.ID       `json:"template_id,omitempty"`
	AmountMinor       int64           `json:"amount_minor"` // credit amount or voucher display/cap
	VoucherType       string          `json:"voucher_type,omitempty"`
	VoucherTitle      string          `json:"voucher_title,omitempty"`
	BenefitSpecJSON   json.RawMessage `json:"benefit_spec_json,omitempty"`
	ExpireDays        int             `json:"expire_days,omitempty"`
	GuaranteeMicroUSD int64           `json:"guarantee_micro_usd,omitempty"`
	EscrowPoolCode    string          `json:"escrow_pool_code"`
	Reason            string          `json:"reason"`
}

type adminGrantVoucherPayload struct {
	VoucherType string          `json:"voucher_type"`
	Title       string          `json:"title"`
	ExpireDays  int             `json:"expire_days"`
	Spec        json.RawMessage `json:"spec"`
}

// CreateAdminGrant initiates a 1/2 maker-checker ticket for targeted voucher issuance or direct credit grant.
// Never credits wallet or issues voucher until a distinct checker approves via ApproveAdminGrant!
func (s *Service) CreateAdminGrant(ctx context.Context, maker adminauth.Operator, req CreateAdminGrantRequest, requestID string) (AdminGrant, error) {
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if !maker.CanAccessSite(site) {
		return AdminGrant{}, adminauth.ErrSiteForbidden
	}
	ticketNo := strings.ToUpper(strings.TrimSpace(req.TicketNo))
	if len(ticketNo) < 3 || len(ticketNo) > 64 {
		return AdminGrant{}, fmt.Errorf("%w: ticket_no must be 3..64 chars", ErrInvalidInput)
	}
	reason := strings.TrimSpace(req.Reason)
	if reason == "" || len(reason) > 255 {
		return AdminGrant{}, fmt.Errorf("%w: reason is required", ErrInvalidInput)
	}
	gType := strings.ToUpper(strings.TrimSpace(req.GrantType))
	if gType != AdminGrantTypeDirectCredit && gType != AdminGrantTypeVoucher {
		return AdminGrant{}, fmt.Errorf("%w: grant_type must be DIRECT_CREDIT or VOUCHER", ErrInvalidInput)
	}
	st, err := s.siteCfg.GetSiteForOperator(ctx, maker, site)
	if err != nil {
		return AdminGrant{}, err
	}

	// Verify target user exists, belongs to site, and is NOT frozen
	var uSite, uCur, uPubUID string
	var frozenInt int
	if err := s.db.QueryRowContext(ctx, `
		SELECT site_code, home_currency, public_uid, is_frozen
		FROM bd_users WHERE id = ? AND is_delete = 0`, req.TargetUserID).
		Scan(&uSite, &uCur, &uPubUID, &frozenInt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return AdminGrant{}, ErrNotFound
		}
		return AdminGrant{}, err
	}
	if uSite != site {
		return AdminGrant{}, adminauth.ErrSiteForbidden
	}
	if frozenInt == 1 {
		return AdminGrant{}, ErrAccountFrozen
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	fxSnap, hasFX := s.getLatestFXRate(ctx, site, now)
	poolCode := strings.ToUpper(strings.TrimSpace(req.EscrowPoolCode))

	var amountMinor, guaranteeMicro int64
	var specPayload json.RawMessage
	var actionType string
	var tplIDPtr *idgen.ID

	if gType == AdminGrantTypeDirectCredit {
		if req.AmountMinor <= 0 {
			return AdminGrant{}, fmt.Errorf("%w: amount_minor must be > 0", ErrInvalidInput)
		}
		amountMinor = req.AmountMinor
		guaranteeMicro, err = s.minorToMicroUSD(amountMinor, st.DisplayDecimals, fxSnap, hasFX, true)
		if err != nil {
			return AdminGrant{}, err
		}
		specPayload = []byte("{}")
		actionType = CoSignActionDirectCredit
	} else {
		actionType = CoSignActionGrantVoucher
		vType := strings.ToUpper(strings.TrimSpace(req.VoucherType))
		vTitle := strings.TrimSpace(req.VoucherTitle)
		vExpDays := req.ExpireDays
		vSpec := req.BenefitSpecJSON
		guaranteeMicro = req.GuaranteeMicroUSD
		amountMinor = req.AmountMinor

		if req.TemplateID != nil && *req.TemplateID != 0 {
			tpl, err := s.getVoucherTemplateByID(ctx, *req.TemplateID)
			if err != nil || tpl.SiteCode != site || tpl.Status != "ACTIVE" {
				return AdminGrant{}, fmt.Errorf("%w: voucher template not found or inactive", ErrInvalidInput)
			}
			tplIDPtr = req.TemplateID
			vType = tpl.VoucherType
			if vTitle == "" {
				vTitle = tpl.Name
			}
			if vExpDays <= 0 {
				vExpDays = tpl.DefaultExpireDays
			}
			vSpec = tpl.BenefitSpecJSON
			if guaranteeMicro <= 0 {
				guaranteeMicro = tpl.GuaranteeMicroUSD
			}
			if poolCode == "" {
				poolCode = tpl.EscrowPoolCode
			}
		}
		strat, ok := s.registry.GetVoucher(vType)
		if !ok {
			return AdminGrant{}, fmt.Errorf("%w: %s", ErrUnsupportedStrategy, vType)
		}
		normSpec, err := strat.ValidateAndNormalizeSpec(vSpec)
		if err != nil {
			return AdminGrant{}, err
		}
		if vExpDays < 1 || vExpDays > 365 {
			vExpDays = 30
		}
		if vTitle == "" {
			vTitle = vType
		}
		if vType == VoucherTypeTopupBonus {
			var sp TopupBonusSpec
			_ = json.Unmarshal(normSpec, &sp)
			if amountMinor <= 0 {
				amountMinor = sp.MaxBonusMinor
			}
		}
		if guaranteeMicro <= 0 {
			if amountMinor > 0 {
				guaranteeMicro, err = s.minorToMicroUSD(amountMinor, st.DisplayDecimals, fxSnap, hasFX, true)
				if err != nil {
					return AdminGrant{}, err
				}
			} else {
				guaranteeMicro = 5_000_000
			}
		}
		specPayload, _ = json.Marshal(adminGrantVoucherPayload{
			VoucherType: vType,
			Title:       vTitle,
			ExpireDays:  vExpDays,
			Spec:        normSpec,
		})
	}

	if err := s.verifyActiveEscrowPool(ctx, site, poolCode); err != nil {
		return AdminGrant{}, err
	}

	// Build deterministic 2/2 co-sign target digest binding ticket + user + amount + guarantee + pool + canonical JSON spec
	digestAmt := amountMinor
	if digestAmt <= 0 {
		digestAmt = guaranteeMicro
	}
	canonSpec := canonicalizeJSON(specPayload)
	destHash := sha256Hex(fmt.Sprintf("admingrant|%s|%s|%d|%s|%d|%d|%s|%s",
		site, gType, req.TargetUserID, poolCode, amountMinor, guaranteeMicro, canonSpec, reason))
	_, targetDigest, err := killswitch.ComputeTargetDigest(killswitch.CoSignTarget{
		SiteCode:    site,
		ActionType:  actionType,
		OrderID:     ticketNo,
		AmountMinor: digestAmt,
		Currency:    uCur,
		DestHash:    destHash,
	})
	if err != nil {
		return AdminGrant{}, err
	}

	authMode := "WEBAUTHN_HARDWARE"
	if s.allowDevDualCoSign {
		authMode = "DEV_DUAL_OPERATOR"
	}
	grantRowID, err := s.idGen.NextID()
	if err != nil {
		return AdminGrant{}, err
	}
	appID, err := s.idGen.NextID()
	if err != nil {
		return AdminGrant{}, err
	}
	appNo, err := generateBizRef("APRGRT", now)
	if err != nil {
		return AdminGrant{}, err
	}
	exp := now.Add(24 * time.Hour)
	actor := maker.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return AdminGrant{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO sys_maker_checker_approvals (
			id, approval_no, site_code, action_type, target_order_id, amount_minor, currency,
			dest_hash, target_digest, auth_mode, maker_operator_id, maker_signed_at,
			status, expires_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_CHECKER', ?, 0, ?, ?, ?, ?)`,
		appID, appNo, site, actionType, ticketNo, digestAmt, uCur,
		destHash, targetDigest, authMode, maker.ID, now, exp, actor, actor, now, now); err != nil {
		if isMySQLDup(err) {
			return AdminGrant{}, ErrDuplicateTicket
		}
		return AdminGrant{}, err
	}

	var tplArg any
	if tplIDPtr != nil {
		tplArg = *tplIDPtr
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO mkt_admin_grants (
			id, ticket_no, site_code, grant_type, target_user_id, target_public_uid, template_id,
			currency, amount_minor, benefit_spec_json, guarantee_micro_usd, escrow_pool_code,
			reason, approval_id, status, executed_bucket, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', '', 1, 0, ?, ?, ?, ?)`,
		grantRowID, ticketNo, site, gType, req.TargetUserID, uPubUID, tplArg,
		uCur, amountMinor, string(specPayload), guaranteeMicro, poolCode,
		reason, appID, actor, actor, now, now); err != nil {
		if isMySQLDup(err) {
			return AdminGrant{}, ErrDuplicateTicket
		}
		return AdminGrant{}, err
	}

	if err := tx.Commit(); err != nil {
		return AdminGrant{}, err
	}

	out := AdminGrant{
		ID:                grantRowID,
		TicketNo:          ticketNo,
		SiteCode:          site,
		GrantType:         gType,
		TargetUserID:      req.TargetUserID,
		TargetPublicUID:   uPubUID,
		TemplateID:        tplIDPtr,
		Currency:          uCur,
		AmountMinor:       amountMinor,
		BenefitSpecJSON:   specPayload,
		GuaranteeMicroUSD: guaranteeMicro,
		EscrowPoolCode:    poolCode,
		Reason:            reason,
		ApprovalID:        appID,
		MakerOperatorID:   maker.ID,
		Status:            "PENDING_APPROVAL",
		Version:           1,
		CreatedAt:         now,
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, maker, site, "ADMIN_GRANT_INITIATE", "ADMIN_GRANT", ticketNo, requestID, nil, out)
	}
	return out, nil
}

// ApproveAdminGrant verifies 2/2 distinct-operator approval and atomically dispenses credit or issues voucher.
func (s *Service) ApproveAdminGrant(ctx context.Context, checker adminauth.Operator, grantRowID idgen.ID, requestID string) (AdminGrant, error) {
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := checker.ActorTag()

	// Pre-read target_user_id & approval_id unlocked so we can strictly follow T0-1 lock order:
	// L1 (bd_users -> br_wallet_accounts) -> L5c (sys_maker_checker_approvals) -> L5d (mkt_admin_grants) -> L5e (br_treasury_escrow_pools)
	var preUserID, preApprovalID idgen.ID
	var preSite string
	if err := s.db.QueryRowContext(ctx, `
		SELECT site_code, target_user_id, approval_id
		FROM mkt_admin_grants WHERE id = ? AND is_delete = 0`, grantRowID).
		Scan(&preSite, &preUserID, &preApprovalID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return AdminGrant{}, ErrNotFound
		}
		return AdminGrant{}, err
	}
	if !checker.CanAccessSite(preSite) {
		return AdminGrant{}, adminauth.ErrSiteForbidden
	}
	if !s.allowDevDualCoSign {
		return AdminGrant{}, fmt.Errorf("%w: hardware WebAuthn co-sign verification required outside dev mode", ErrApprovalInvalidState)
	}
	fxSnap, hasFX := s.getLatestFXRate(ctx, preSite, now)

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return AdminGrant{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1a -> 1c] Lock bd_users(target_user_id) -> br_wallet_accounts(target_user_id) BEFORE any L5 lock
	var uSite, uCur string
	var frozenInt, firstDepInt int
	if err := tx.QueryRowContext(ctx, `
		SELECT site_code, home_currency, is_frozen, first_deposit_completed
		FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, preUserID).
		Scan(&uSite, &uCur, &frozenInt, &firstDepInt); err != nil {
		return AdminGrant{}, err
	}
	if frozenInt == 1 {
		return AdminGrant{}, ErrAccountFrozen
	}
	firstDepCompleted := firstDepInt == 1
	if err := s.lockOrInitWalletTx(ctx, tx, uSite, uCur, preUserID, actor, now); err != nil {
		return AdminGrant{}, err
	}

	// [T0-1 Layer 5c -> Layer 5d] Lock sys_maker_checker_approvals(id) BEFORE mkt_admin_grants(id)
	var appAction, appOrder, appCur, appDestHash, appStoredDigest, appStatus string
	var appAmt int64
	var makerID idgen.ID
	var appExp time.Time
	if err := tx.QueryRowContext(ctx, `
		SELECT action_type, target_order_id, amount_minor, currency, dest_hash, target_digest,
		       maker_operator_id, status, expires_at
		FROM sys_maker_checker_approvals WHERE id = ? AND is_delete = 0 FOR UPDATE`, preApprovalID).
		Scan(&appAction, &appOrder, &appAmt, &appCur, &appDestHash, &appStoredDigest, &makerID, &appStatus, &appExp); err != nil {
		return AdminGrant{}, err
	}
	if appStatus != "PENDING_CHECKER" {
		return AdminGrant{}, ErrApprovalInvalidState
	}

	// [T0-1 Layer 5d] Lock mkt_admin_grants(id)
	var g AdminGrant
	var tplID sql.NullInt64
	if err := tx.QueryRowContext(ctx, `
		SELECT id, ticket_no, site_code, grant_type, target_user_id, target_public_uid, template_id,
		       currency, amount_minor, benefit_spec_json, guarantee_micro_usd, escrow_pool_code,
		       reason, approval_id, status, version, created_at
		FROM mkt_admin_grants WHERE id = ? AND is_delete = 0 FOR UPDATE`, grantRowID).
		Scan(&g.ID, &g.TicketNo, &g.SiteCode, &g.GrantType, &g.TargetUserID, &g.TargetPublicUID, &tplID,
			&g.Currency, &g.AmountMinor, &g.BenefitSpecJSON, &g.GuaranteeMicroUSD, &g.EscrowPoolCode,
			&g.Reason, &g.ApprovalID, &g.Status, &g.Version, &g.CreatedAt); err != nil {
		return AdminGrant{}, err
	}
	if tplID.Valid && tplID.Int64 > 0 {
		tid := idgen.ID(tplID.Int64)
		g.TemplateID = &tid
	}
	if g.Status != "PENDING_APPROVAL" {
		return AdminGrant{}, ErrApprovalInvalidState
	}
	if !appExp.After(now) {
		_, _ = tx.ExecContext(ctx, `UPDATE sys_maker_checker_approvals SET status = 'EXPIRED', update_by = ?, updated_at = ? WHERE id = ?`, actor, now, g.ApprovalID)
		_, _ = tx.ExecContext(ctx, `UPDATE mkt_admin_grants SET status = 'EXPIRED', version = version + 1, update_by = ?, updated_at = ? WHERE id = ?`, actor, now, g.ID)
		_ = tx.Commit()
		return AdminGrant{}, ErrApprovalInvalidState
	}
	if checker.ID == makerID {
		return AdminGrant{}, ErrApprovalDistinctRequired
	}

	// Verify tamper-proof target digest against current mkt_admin_grants row (using canonical JSON to survive MySQL 8 JSON reformatting)
	expectedDigestAmt := g.AmountMinor
	if expectedDigestAmt <= 0 {
		expectedDigestAmt = g.GuaranteeMicroUSD
	}
	expectedDestHash := sha256Hex(fmt.Sprintf("admingrant|%s|%s|%d|%s|%d|%d|%s|%s",
		g.SiteCode, g.GrantType, g.TargetUserID, g.EscrowPoolCode, g.AmountMinor, g.GuaranteeMicroUSD, canonicalizeJSON(g.BenefitSpecJSON), g.Reason))
	_, recomputed, err := killswitch.ComputeTargetDigest(killswitch.CoSignTarget{
		SiteCode:    g.SiteCode,
		ActionType:  appAction,
		OrderID:     g.TicketNo,
		AmountMinor: expectedDigestAmt,
		Currency:    g.Currency,
		DestHash:    expectedDestHash,
	})
	if err != nil || expectedDigestAmt != appAmt || expectedDestHash != appDestHash || recomputed != appStoredDigest || appOrder != g.TicketNo {
		return AdminGrant{}, ErrApprovalDigestMismatch
	}

	// Execute grant (Layer 5 escrow pool consumed/reserved inside dispenser)
	var execGrantID idgen.ID
	var execVoucherID *idgen.ID
	var execBucket string

	if g.GrantType == AdminGrantTypeDirectCredit {
		var fxIDPtr *idgen.ID
		if hasFX {
			fxIDPtr = &fxSnap.ID
		}
		disp, err := s.dispenseCreditTx(ctx, tx, dispenseCreditParams{
			SiteCode:              g.SiteCode,
			Currency:              uCur,
			UserID:                g.TargetUserID,
			FirstDepositCompleted: firstDepCompleted,
			CampaignDomain:        GrantDomainAdminGrant,
			CampaignID:            g.TicketNo,
			TriggerRefType:        RefTypeAdminGrant,
			TriggerRefID:          g.ID.String(),
			WalletEntryType:       "ADMIN_DIRECT_CREDIT",
			AmountMinor:           g.AmountMinor,
			AmountMicroUSD:        g.GuaranteeMicroUSD,
			FXRateSnapshotID:      fxIDPtr,
			EscrowPoolCode:        g.EscrowPoolCode,
			DetailLabel:           fmt.Sprintf("Admin Grant %s: %s", g.TicketNo, g.Reason),
			IdempotencyKey:        "admingrant:" + g.ID.String(),
			Actor:                 actor,
			NowUTC:                now,
		})
		if err != nil {
			return AdminGrant{}, err
		}
		execGrantID = disp.GrantID
		execBucket = disp.CreditBucket
	} else {
		var vp adminGrantVoucherPayload
		if err := json.Unmarshal(g.BenefitSpecJSON, &vp); err != nil {
			return AdminGrant{}, err
		}
		vRes, err := s.issueVoucherTx(ctx, tx, issueVoucherParams{
			SiteCode:          g.SiteCode,
			Currency:          uCur,
			UserID:            g.TargetUserID,
			TemplateID:        g.TemplateID,
			VoucherType:       vp.VoucherType,
			Title:             vp.Title,
			BenefitSpecJSON:   vp.Spec,
			ExpireDays:        vp.ExpireDays,
			FaceValueMinor:    g.AmountMinor,
			GuaranteeMicroUSD: g.GuaranteeMicroUSD,
			EscrowPoolCode:    g.EscrowPoolCode,
			CampaignDomain:    GrantDomainAdminGrant,
			CampaignID:        g.TicketNo,
			SourceType:        SourceAdminGrant,
			SourceRefID:       "grant:" + g.ID.String(),
			TriggerRefType:    RefTypeAdminGrant,
			TriggerRefID:      g.ID.String(),
			DetailLabel:       fmt.Sprintf("Admin Voucher %s: %s", g.TicketNo, vp.Title),
			Actor:             actor,
			NowUTC:            now,
		})
		if err != nil {
			return AdminGrant{}, err
		}
		execGrantID = vRes.GrantID
		execVoucherID = &vRes.VoucherID
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE sys_maker_checker_approvals
		SET checker_operator_id = ?, checker_signed_at = ?, status = 'CONSUMED', consumed_at = ?, update_by = ?, updated_at = ?
		WHERE id = ?`, checker.ID, now, now, actor, now, g.ApprovalID); err != nil {
		return AdminGrant{}, err
	}
	var vchArg any
	if execVoucherID != nil {
		vchArg = *execVoucherID
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE mkt_admin_grants
		SET status = 'EXECUTED', executed_bucket = ?, executed_grant_id = ?, executed_voucher_id = ?,
		    executed_at = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, execBucket, execGrantID, vchArg, now, actor, now, g.ID); err != nil {
		return AdminGrant{}, err
	}

	if err := tx.Commit(); err != nil {
		return AdminGrant{}, err
	}

	g.MakerOperatorID = makerID
	chkID := checker.ID
	g.CheckerOperatorID = &chkID
	g.Status = "EXECUTED"
	g.ExecutedBucket = execBucket
	g.ExecutedGrantID = &execGrantID
	g.ExecutedVoucherID = execVoucherID
	g.ExecutedAt = &now
	g.Version++
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, checker, g.SiteCode, "ADMIN_GRANT_APPROVE", "ADMIN_GRANT", g.TicketNo, requestID, nil, g)
	}
	return g, nil
}

func (s *Service) RejectAdminGrant(ctx context.Context, op adminauth.Operator, grantRowID idgen.ID, requestID string) error {
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := op.ActorTag()

	// Pre-read site_code & approval_id unlocked so we strictly lock L5c BEFORE L5d (prevents AB-BA deadlock with ApproveAdminGrant).
	var preSite string
	var preAppID idgen.ID
	if err := s.db.QueryRowContext(ctx, `
		SELECT site_code, approval_id FROM mkt_admin_grants WHERE id = ? AND is_delete = 0`, grantRowID).
		Scan(&preSite, &preAppID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if !op.CanAccessSite(preSite) {
		return adminauth.ErrSiteForbidden
	}

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 5c] Lock sys_maker_checker_approvals(id) BEFORE Layer 5d mkt_admin_grants(id)
	var appStatus string
	if err := tx.QueryRowContext(ctx, `
		SELECT status FROM sys_maker_checker_approvals WHERE id = ? AND is_delete = 0 FOR UPDATE`, preAppID).
		Scan(&appStatus); err != nil {
		return err
	}
	var site, ticketNo, st string
	if err := tx.QueryRowContext(ctx, `
		SELECT site_code, ticket_no, status
		FROM mkt_admin_grants WHERE id = ? AND is_delete = 0 FOR UPDATE`, grantRowID).
		Scan(&site, &ticketNo, &st); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if st != "PENDING_APPROVAL" || appStatus != "PENDING_CHECKER" {
		return ErrApprovalInvalidState
	}
	if _, err := tx.ExecContext(ctx, `UPDATE sys_maker_checker_approvals SET status = 'REJECTED', update_by = ?, updated_at = ? WHERE id = ? AND status = 'PENDING_CHECKER'`, actor, now, preAppID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE mkt_admin_grants SET status = 'REJECTED', version = version + 1, update_by = ?, updated_at = ? WHERE id = ?`, actor, now, grantRowID); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, site, "ADMIN_GRANT_REJECT", "ADMIN_GRANT", ticketNo, requestID, nil, map[string]any{"status": "REJECTED"})
	}
	return nil
}

func (s *Service) ListAdminGrants(ctx context.Context, op adminauth.Operator, siteCode, grantType string) ([]AdminGrant, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	q := `SELECT g.id, g.ticket_no, g.site_code, g.grant_type, g.target_user_id, g.target_public_uid, g.template_id,
	             g.currency, g.amount_minor, g.benefit_spec_json, g.guarantee_micro_usd, g.escrow_pool_code,
	             g.reason, g.approval_id, a.maker_operator_id, a.checker_operator_id,
	             g.status, g.executed_bucket, g.executed_grant_id, g.executed_voucher_id, g.executed_at, g.version, g.created_at
	      FROM mkt_admin_grants g
	      JOIN sys_maker_checker_approvals a ON a.id = g.approval_id
	      WHERE g.site_code = ? AND g.is_delete = 0`
	args := []any{site}
	if gt := strings.ToUpper(strings.TrimSpace(grantType)); gt != "" {
		q += ` AND g.grant_type = ?`
		args = append(args, gt)
	}
	q += ` ORDER BY g.id DESC LIMIT 100`
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]AdminGrant, 0)
	for rows.Next() {
		var g AdminGrant
		var tplID, chkID, execGID, execVID sql.NullInt64
		var execAt sql.NullTime
		if err := rows.Scan(&g.ID, &g.TicketNo, &g.SiteCode, &g.GrantType, &g.TargetUserID, &g.TargetPublicUID, &tplID,
			&g.Currency, &g.AmountMinor, &g.BenefitSpecJSON, &g.GuaranteeMicroUSD, &g.EscrowPoolCode,
			&g.Reason, &g.ApprovalID, &g.MakerOperatorID, &chkID,
			&g.Status, &g.ExecutedBucket, &execGID, &execVID, &execAt, &g.Version, &g.CreatedAt); err != nil {
			return nil, err
		}
		if tplID.Valid {
			v := idgen.ID(tplID.Int64)
			g.TemplateID = &v
		}
		if chkID.Valid {
			v := idgen.ID(chkID.Int64)
			g.CheckerOperatorID = &v
		}
		if execGID.Valid {
			v := idgen.ID(execGID.Int64)
			g.ExecutedGrantID = &v
		}
		if execVID.Valid {
			v := idgen.ID(execVID.Int64)
			g.ExecutedVoucherID = &v
		}
		if execAt.Valid {
			t := execAt.Time.UTC()
			g.ExecutedAt = &t
		}
		out = append(out, g)
	}
	return out, rows.Err()
}
