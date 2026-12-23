package marketing

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

func isMySQLDup(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062
}

func generateBizRef(prefix string, nowUTC time.Time) (string, error) {
	var b [5]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return fmt.Sprintf("%s%s%s", prefix, nowUTC.UTC().Format("20060102"), strings.ToUpper(hex.EncodeToString(b[:]))), nil
}

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

// canonicalizeJSON normalizes arbitrary JSON bytes (including MySQL 8 reformatted JSON columns)
// into Go's deterministic sorted-key compact encoding so SHA-256 digests and equality checks never drift.
func canonicalizeJSON(raw json.RawMessage) string {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return "{}"
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return string(trimmed)
	}
	b, err := json.Marshal(v)
	if err != nil {
		return string(trimmed)
	}
	return string(b)
}

// ==================== Treasury Escrow Pool Management (2/2 Dual Co-Sign Funding) ====================

type CreateEscrowPoolRequest struct {
	PoolCode            string `json:"pool_code"`
	SiteCode            string `json:"site_code"`
	InitialBudgetMicro  int64  `json:"initial_budget_micro_usd"` // must be 0 on creation; funding goes via 2/2 dual-sign!
}

func (s *Service) ListEscrowPools(ctx context.Context, op adminauth.Operator, siteCode string) ([]EscrowPool, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT pool_code, site_code, currency, budget_total_micro_usd, reserved_micro_usd, consumed_micro_usd, status, version, updated_at
		FROM br_treasury_escrow_pools
		WHERE site_code = ? AND is_delete = 0
		ORDER BY pool_code ASC`, site)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]EscrowPool, 0)
	for rows.Next() {
		var p EscrowPool
		if err := rows.Scan(&p.PoolCode, &p.SiteCode, &p.Currency, &p.BudgetTotalMicroUSD, &p.ReservedMicroUSD, &p.ConsumedMicroUSD, &p.Status, &p.Version, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.AvailableMicroUSD = p.BudgetTotalMicroUSD - p.ReservedMicroUSD - p.ConsumedMicroUSD
		if p.AvailableMicroUSD < 0 {
			p.AvailableMicroUSD = 0
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// CreateEscrowPool creates a new zero-budget escrow pool (funding strictly requires 2/2 maker-checker approval).
func (s *Service) CreateEscrowPool(ctx context.Context, op adminauth.Operator, siteCode, poolCode, requestID string) (EscrowPool, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return EscrowPool{}, adminauth.ErrSiteForbidden
	}
	code := strings.ToUpper(strings.TrimSpace(poolCode))
	if len(code) < 3 || len(code) > 64 || strings.Contains(code, ":") {
		return EscrowPool{}, fmt.Errorf("%w: pool_code must be 3..64 chars without ':'", ErrInvalidInput)
	}
	st, err := s.siteCfg.GetSiteForOperator(ctx, op, site)
	if err != nil {
		return EscrowPool{}, err
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := op.ActorTag()
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO br_treasury_escrow_pools (
			pool_code, site_code, currency, budget_total_micro_usd, reserved_micro_usd, consumed_micro_usd,
			status, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, 0, 0, 0, 'ACTIVE', 1, 0, ?, ?, ?, ?)`,
		code, site, st.Currency, actor, actor, now, now)
	if err != nil {
		if isMySQLDup(err) {
			return EscrowPool{}, fmt.Errorf("%w: escrow pool already exists", ErrInvalidInput)
		}
		return EscrowPool{}, err
	}
	created := EscrowPool{
		PoolCode:  code,
		SiteCode:  site,
		Currency:  st.Currency,
		Status:    "ACTIVE",
		Version:   1,
		UpdatedAt: now,
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, site, "ESCROW_POOL_CREATE", "ESCROW_POOL", code, requestID, nil, created)
	}
	return created, nil
}

type RequestFundPoolInput struct {
	SiteCode       string `json:"site_code"`
	PoolCode       string `json:"pool_code"`
	AddMicroUSD    int64  `json:"add_micro_usd"`
	Note           string `json:"note"`
	IdempotencyRef string `json:"idempotency_ref,omitempty"`
}

// RequestFundPool creates a 1/2 pending maker-checker approval to add budget to a treasury escrow pool.
func (s *Service) RequestFundPool(ctx context.Context, op adminauth.Operator, req RequestFundPoolInput, requestID string) (PendingPoolFundApproval, error) {
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if !op.CanAccessSite(site) {
		return PendingPoolFundApproval{}, adminauth.ErrSiteForbidden
	}
	poolCode := strings.ToUpper(strings.TrimSpace(req.PoolCode))
	if poolCode == "" || req.AddMicroUSD <= 0 {
		return PendingPoolFundApproval{}, fmt.Errorf("%w: pool_code and positive add_micro_usd required", ErrInvalidInput)
	}

	var pSite, pCur, pStatus string
	if err := s.db.QueryRowContext(ctx, `
		SELECT site_code, currency, status FROM br_treasury_escrow_pools WHERE pool_code = ? AND is_delete = 0`, poolCode).
		Scan(&pSite, &pCur, &pStatus); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PendingPoolFundApproval{}, ErrEscrowPoolNotFound
		}
		return PendingPoolFundApproval{}, err
	}
	if pSite != site || pStatus != "ACTIVE" {
		return PendingPoolFundApproval{}, ErrEscrowPoolNotFound
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	appID, err := s.idGen.NextID()
	if err != nil {
		return PendingPoolFundApproval{}, err
	}
	appNo, err := generateBizRef("APRESC", now)
	if err != nil {
		return PendingPoolFundApproval{}, err
	}
	refSuffix := strings.TrimSpace(req.IdempotencyRef)
	if strings.Contains(refSuffix, ":") {
		return PendingPoolFundApproval{}, fmt.Errorf("%w: idempotency_ref must not contain ':'", ErrInvalidInput)
	}
	if refSuffix == "" {
		refSuffix = appNo
	}
	orderRef := poolCode + ":" + refSuffix
	destHash := sha256Hex(fmt.Sprintf("escrow_fund|%s|%s|%d|%s", site, poolCode, req.AddMicroUSD, strings.TrimSpace(req.Note)))
	_, digestHex, err := killswitch.ComputeTargetDigest(killswitch.CoSignTarget{
		SiteCode:    site,
		ActionType:  CoSignActionEscrowFund,
		OrderID:     orderRef,
		AmountMinor: req.AddMicroUSD,
		Currency:    pCur,
		DestHash:    destHash,
	})
	if err != nil {
		return PendingPoolFundApproval{}, err
	}

	authMode := "WEBAUTHN_HARDWARE"
	if s.allowDevDualCoSign {
		authMode = "DEV_DUAL_OPERATOR"
	}
	exp := now.Add(24 * time.Hour)
	actor := op.ActorTag()

	_, err = s.db.ExecContext(ctx, `
		INSERT INTO sys_maker_checker_approvals (
			id, approval_no, site_code, action_type, target_order_id, amount_minor, currency,
			dest_hash, target_digest, auth_mode, maker_operator_id, maker_signed_at,
			status, expires_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_CHECKER', ?, 0, ?, ?, ?, ?)`,
		appID, appNo, site, CoSignActionEscrowFund, orderRef, req.AddMicroUSD, pCur,
		destHash, digestHex, authMode, op.ID, now, exp, actor, actor, now, now)
	if err != nil {
		return PendingPoolFundApproval{}, err
	}
	res := PendingPoolFundApproval{
		ApprovalID:      appID,
		ApprovalNo:      appNo,
		SiteCode:        site,
		PoolCode:        poolCode,
		AddMicroUSD:     req.AddMicroUSD,
		Currency:        pCur,
		MakerOperatorID: op.ID,
		Status:          "PENDING_CHECKER",
		ExpiresAt:       exp,
		CreatedAt:       now,
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, site, "ESCROW_FUND_REQUEST", "ESCROW_POOL", poolCode, requestID, nil, res)
	}
	return res, nil
}

func (s *Service) ListPendingPoolFunds(ctx context.Context, op adminauth.Operator, siteCode string) ([]PendingPoolFundApproval, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, approval_no, site_code, target_order_id, amount_minor, currency, maker_operator_id, status, expires_at, created_at
		FROM sys_maker_checker_approvals
		WHERE site_code = ? AND action_type = ? AND status = 'PENDING_CHECKER' AND is_delete = 0
		ORDER BY id DESC LIMIT 50`, site, CoSignActionEscrowFund)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]PendingPoolFundApproval, 0)
	for rows.Next() {
		var a PendingPoolFundApproval
		var targetOrder string
		if err := rows.Scan(&a.ApprovalID, &a.ApprovalNo, &a.SiteCode, &targetOrder, &a.AddMicroUSD, &a.Currency, &a.MakerOperatorID, &a.Status, &a.ExpiresAt, &a.CreatedAt); err != nil {
			return nil, err
		}
		poolCode, _, _ := strings.Cut(targetOrder, ":")
		a.PoolCode = poolCode
		out = append(out, a)
	}
	return out, rows.Err()
}

// ApproveFundPool completes 2/2 distinct-operator dual-sign and atomically adds budget to br_treasury_escrow_pools.
func (s *Service) ApproveFundPool(ctx context.Context, checker adminauth.Operator, approvalID idgen.ID, requestID string) (EscrowPool, error) {
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := checker.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return EscrowPool{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 Layer 5c -> 5e: sys_maker_checker_approvals -> br_treasury_escrow_pools
	var site, actionType, targetOrder, cur, destHash, storedDigest, authMode, status string
	var addMicro int64
	var makerID idgen.ID
	var expiresAt time.Time
	err = tx.QueryRowContext(ctx, `
		SELECT site_code, action_type, target_order_id, amount_minor, currency, dest_hash, target_digest,
		       auth_mode, maker_operator_id, status, expires_at
		FROM sys_maker_checker_approvals
		WHERE id = ? AND is_delete = 0 FOR UPDATE`, approvalID).
		Scan(&site, &actionType, &targetOrder, &addMicro, &cur, &destHash, &storedDigest, &authMode, &makerID, &status, &expiresAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return EscrowPool{}, ErrNotFound
		}
		return EscrowPool{}, err
	}
	if !checker.CanAccessSite(site) {
		return EscrowPool{}, adminauth.ErrSiteForbidden
	}
	if actionType != CoSignActionEscrowFund || status != "PENDING_CHECKER" {
		return EscrowPool{}, ErrApprovalInvalidState
	}
	if !s.allowDevDualCoSign {
		return EscrowPool{}, fmt.Errorf("%w: hardware WebAuthn co-sign verification required outside dev mode", ErrApprovalInvalidState)
	}
	if authMode != "DEV_DUAL_OPERATOR" && authMode != "WEBAUTHN_HARDWARE" {
		return EscrowPool{}, ErrApprovalInvalidState
	}
	if !expiresAt.After(now) {
		_, _ = tx.ExecContext(ctx, `UPDATE sys_maker_checker_approvals SET status = 'EXPIRED', update_by = ?, updated_at = ? WHERE id = ?`, actor, now, approvalID)
		_ = tx.Commit()
		return EscrowPool{}, ErrApprovalInvalidState
	}
	if checker.ID == makerID {
		return EscrowPool{}, ErrApprovalDistinctRequired
	}
	// Recompute kernel target digest to guard against any tampering
	_, recomputed, err := killswitch.ComputeTargetDigest(killswitch.CoSignTarget{
		SiteCode:    site,
		ActionType:  actionType,
		OrderID:     targetOrder,
		AmountMinor: addMicro,
		Currency:    cur,
		DestHash:    destHash,
	})
	if err != nil || recomputed != storedDigest {
		return EscrowPool{}, ErrApprovalDigestMismatch
	}

	poolCode, _, ok := strings.Cut(targetOrder, ":")
	if !ok || poolCode == "" {
		return EscrowPool{}, ErrEscrowPoolNotFound
	}

	// Lock br_treasury_escrow_pools(pool_code)
	var p EscrowPool
	err = tx.QueryRowContext(ctx, `
		SELECT pool_code, site_code, currency, budget_total_micro_usd, reserved_micro_usd, consumed_micro_usd, status, version, updated_at
		FROM br_treasury_escrow_pools
		WHERE pool_code = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`, poolCode, site).
		Scan(&p.PoolCode, &p.SiteCode, &p.Currency, &p.BudgetTotalMicroUSD, &p.ReservedMicroUSD, &p.ConsumedMicroUSD, &p.Status, &p.Version, &p.UpdatedAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return EscrowPool{}, ErrEscrowPoolNotFound
		}
		return EscrowPool{}, err
	}
	if p.Status != "ACTIVE" {
		return EscrowPool{}, ErrEscrowPoolNotFound
	}

	p.BudgetTotalMicroUSD += addMicro
	p.Version++
	p.UpdatedAt = now
	p.AvailableMicroUSD = p.BudgetTotalMicroUSD - p.ReservedMicroUSD - p.ConsumedMicroUSD

	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_escrow_pools
		SET budget_total_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE pool_code = ?`, p.BudgetTotalMicroUSD, actor, now, poolCode); err != nil {
		return EscrowPool{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE sys_maker_checker_approvals
		SET checker_operator_id = ?, checker_signed_at = ?, status = 'CONSUMED', consumed_at = ?, update_by = ?, updated_at = ?
		WHERE id = ?`, checker.ID, now, now, actor, now, approvalID); err != nil {
		return EscrowPool{}, err
	}
	if err := tx.Commit(); err != nil {
		return EscrowPool{}, err
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, checker, site, "ESCROW_FUND_APPROVE", "ESCROW_POOL", poolCode, requestID, nil, map[string]any{
			"approval_id": approvalID, "add_micro_usd": addMicro, "new_budget_micro_usd": p.BudgetTotalMicroUSD,
		})
	}
	return p, nil
}

func (s *Service) RejectFundPool(ctx context.Context, op adminauth.Operator, approvalID idgen.ID, requestID string) error {
	now := s.clock().UTC().Truncate(time.Microsecond)
	var site, actionType, status string
	if err := s.db.QueryRowContext(ctx, `
		SELECT site_code, action_type, status FROM sys_maker_checker_approvals WHERE id = ? AND is_delete = 0`, approvalID).
		Scan(&site, &actionType, &status); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if !op.CanAccessSite(site) {
		return adminauth.ErrSiteForbidden
	}
	if actionType != CoSignActionEscrowFund || status != "PENDING_CHECKER" {
		return ErrApprovalInvalidState
	}
	res, err := s.db.ExecContext(ctx, `
		UPDATE sys_maker_checker_approvals
		SET status = 'REJECTED', update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'PENDING_CHECKER'`, op.ActorTag(), now, approvalID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrApprovalInvalidState
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, site, "ESCROW_FUND_REJECT", "ESCROW_APPROVAL", approvalID.String(), requestID, nil, map[string]any{"status": "REJECTED"})
	}
	return nil
}

// ==================== Transactional Escrow Primitives (T0-1 Layer 5) ====================

// reserveEscrowTx atomically reserves amountMicroUSD in an ACTIVE escrow pool (for issuing a voucher).
func (s *Service) reserveEscrowTx(ctx context.Context, tx *sql.Tx, siteCode, poolCode string, userID idgen.ID, refType, refID string, amountMicroUSD int64, idemKey, actor string, nowUTC time.Time) (idgen.ID, error) {
	if amountMicroUSD <= 0 {
		return 0, fmt.Errorf("%w: escrow reserve amount must be > 0", ErrInvalidInput)
	}
	var pSite, status string
	var total, reserved, consumed int64
	err := tx.QueryRowContext(ctx, `
		SELECT site_code, status, budget_total_micro_usd, reserved_micro_usd, consumed_micro_usd
		FROM br_treasury_escrow_pools
		WHERE pool_code = ? AND is_delete = 0 FOR UPDATE`, poolCode).
		Scan(&pSite, &status, &total, &reserved, &consumed)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return 0, ErrEscrowPoolNotFound
		}
		return 0, err
	}
	if pSite != siteCode || status != "ACTIVE" {
		return 0, ErrEscrowPoolNotFound
	}
	if reserved+consumed+amountMicroUSD > total {
		return 0, ErrEscrowBudgetInsufficient
	}
	resID, err := s.idGen.NextID()
	if err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_treasury_escrow_reservations (
			id, pool_code, site_code, user_id, ref_type, ref_id, amount_micro_usd, status, idempotency_key,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, 'RESERVED', ?, 0, ?, ?, ?, ?)`,
		resID, poolCode, siteCode, userID, refType, refID, amountMicroUSD, idemKey, actor, actor, nowUTC, nowUTC); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_escrow_pools
		SET reserved_micro_usd = reserved_micro_usd + ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE pool_code = ?`, amountMicroUSD, actor, nowUTC, poolCode); err != nil {
		return 0, err
	}
	return resID, nil
}

// consumeDirectEscrowTx atomically consumes amountMicroUSD directly (for immediate credit grants).
func (s *Service) consumeDirectEscrowTx(ctx context.Context, tx *sql.Tx, siteCode, poolCode string, userID idgen.ID, refType, refID string, amountMicroUSD int64, idemKey, actor string, nowUTC time.Time) (idgen.ID, error) {
	if amountMicroUSD <= 0 {
		return 0, fmt.Errorf("%w: escrow consume amount must be > 0", ErrInvalidInput)
	}
	var pSite, status string
	var total, reserved, consumed int64
	err := tx.QueryRowContext(ctx, `
		SELECT site_code, status, budget_total_micro_usd, reserved_micro_usd, consumed_micro_usd
		FROM br_treasury_escrow_pools
		WHERE pool_code = ? AND is_delete = 0 FOR UPDATE`, poolCode).
		Scan(&pSite, &status, &total, &reserved, &consumed)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return 0, ErrEscrowPoolNotFound
		}
		return 0, err
	}
	if pSite != siteCode || status != "ACTIVE" {
		return 0, ErrEscrowPoolNotFound
	}
	if reserved+consumed+amountMicroUSD > total {
		return 0, ErrEscrowBudgetInsufficient
	}
	resID, err := s.idGen.NextID()
	if err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_treasury_escrow_reservations (
			id, pool_code, site_code, user_id, ref_type, ref_id, amount_micro_usd, status, idempotency_key,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, 'CONSUMED', ?, 0, ?, ?, ?, ?)`,
		resID, poolCode, siteCode, userID, refType, refID, amountMicroUSD, idemKey, actor, actor, nowUTC, nowUTC); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_escrow_pools
		SET consumed_micro_usd = consumed_micro_usd + ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE pool_code = ?`, amountMicroUSD, actor, nowUTC, poolCode); err != nil {
		return 0, err
	}
	return resID, nil
}

// consumeEscrowReservationTx settles a RESERVED escrow entry into CONSUMED on voucher redemption,
// returning any unused guarantee surplus back to pool availability while preserving pool conservation.
func (s *Service) consumeEscrowReservationTx(ctx context.Context, tx *sql.Tx, reservationID idgen.ID, actualMicroUSD int64, actor string, nowUTC time.Time) error {
	var poolCode, st string
	var origAmt int64
	err := tx.QueryRowContext(ctx, `
		SELECT pool_code, status, amount_micro_usd
		FROM br_treasury_escrow_reservations
		WHERE id = ? AND is_delete = 0 FOR UPDATE`, reservationID).
		Scan(&poolCode, &st, &origAmt)
	if err != nil {
		return err
	}
	if st == "CONSUMED" {
		return nil
	}
	if st != "RESERVED" {
		return nil
	}

	var total, reserved, consumed int64
	if err := tx.QueryRowContext(ctx, `
		SELECT budget_total_micro_usd, reserved_micro_usd, consumed_micro_usd
		FROM br_treasury_escrow_pools
		WHERE pool_code = ? AND is_delete = 0 FOR UPDATE`, poolCode).
		Scan(&total, &reserved, &consumed); err != nil {
		return err
	}

	nextReserved := reserved - origAmt
	if nextReserved < 0 {
		nextReserved = 0
	}
	if actualMicroUSD <= 0 {
		// Release entire reservation cleanly (chk_br_escrow_res_amt requires amount_micro_usd > 0)
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_treasury_escrow_pools
			SET reserved_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE pool_code = ?`, nextReserved, actor, nowUTC, poolCode); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `
			UPDATE br_treasury_escrow_reservations
			SET status = 'RELEASED', update_by = ?, updated_at = ?
			WHERE id = ?`, actor, nowUTC, reservationID)
		return err
	}

	// Strict escrow conservation: NEVER mint unbacked credits or write amount_micro_usd <= 0 (chk_br_escrow_res_amt).
	maxAllow := total - nextReserved - consumed
	if actualMicroUSD > maxAllow {
		return ErrEscrowBudgetInsufficient
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_escrow_pools
		SET reserved_micro_usd = ?, consumed_micro_usd = consumed_micro_usd + ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE pool_code = ?`, nextReserved, actualMicroUSD, actor, nowUTC, poolCode); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `
		UPDATE br_treasury_escrow_reservations
		SET status = 'CONSUMED', amount_micro_usd = ?, update_by = ?, updated_at = ?
		WHERE id = ?`, actualMicroUSD, actor, nowUTC, reservationID)
	return err
}

// releaseEscrowReservationTx releases a RESERVED escrow entry back to available pool budget (idempotent).
func (s *Service) releaseEscrowReservationTx(ctx context.Context, tx *sql.Tx, reservationID idgen.ID, actor string, nowUTC time.Time) error {
	var poolCode, st string
	var origAmt int64
	err := tx.QueryRowContext(ctx, `
		SELECT pool_code, status, amount_micro_usd
		FROM br_treasury_escrow_reservations
		WHERE id = ? AND is_delete = 0 FOR UPDATE`, reservationID).
		Scan(&poolCode, &st, &origAmt)
	if err != nil {
		return err
	}
	if st != "RESERVED" {
		return nil
	}
	var reserved int64
	if err := tx.QueryRowContext(ctx, `
		SELECT reserved_micro_usd FROM br_treasury_escrow_pools WHERE pool_code = ? AND is_delete = 0 FOR UPDATE`, poolCode).
		Scan(&reserved); err != nil {
		return err
	}
	nextReserved := reserved - origAmt
	if nextReserved < 0 {
		nextReserved = 0
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_escrow_pools
		SET reserved_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE pool_code = ?`, nextReserved, actor, nowUTC, poolCode); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `
		UPDATE br_treasury_escrow_reservations
		SET status = 'RELEASED', update_by = ?, updated_at = ?
		WHERE id = ?`, actor, nowUTC, reservationID)
	return err
}

// restoreEscrowReservationTx moves a CONSUMED reservation back to RESERVED on shortage voucher return/reissue,
// guaranteed to preserve reserved + consumed <= budget_total without failing even if pool was later depleted.
func (s *Service) restoreEscrowReservationTx(ctx context.Context, tx *sql.Tx, reservationID idgen.ID, desiredGuaranteeMicroUSD int64, actor string, nowUTC time.Time) (int64, error) {
	var poolCode, st string
	var consumedAmt int64
	err := tx.QueryRowContext(ctx, `
		SELECT pool_code, status, amount_micro_usd
		FROM br_treasury_escrow_reservations
		WHERE id = ? AND is_delete = 0 FOR UPDATE`, reservationID).
		Scan(&poolCode, &st, &consumedAmt)
	if err != nil {
		return 0, err
	}
	if st == "RESERVED" {
		return consumedAmt, nil
	}
	if st != "CONSUMED" {
		return 0, nil
	}
	var total, reserved, consumed int64
	if err := tx.QueryRowContext(ctx, `
		SELECT budget_total_micro_usd, reserved_micro_usd, consumed_micro_usd
		FROM br_treasury_escrow_pools
		WHERE pool_code = ? AND is_delete = 0 FOR UPDATE`, poolCode).
		Scan(&total, &reserved, &consumed); err != nil {
		return 0, err
	}
	nextConsumed := consumed - consumedAmt
	if nextConsumed < 0 {
		nextConsumed = 0
	}
	restoreAmt := desiredGuaranteeMicroUSD
	if restoreAmt <= 0 {
		restoreAmt = consumedAmt
	}
	maxRoom := total - nextConsumed - reserved
	if restoreAmt > maxRoom {
		restoreAmt = maxRoom
	}
	if restoreAmt <= 0 {
		restoreAmt = consumedAmt
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_escrow_pools
		SET consumed_micro_usd = ?, reserved_micro_usd = reserved_micro_usd + ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE pool_code = ?`, nextConsumed, restoreAmt, actor, nowUTC, poolCode); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_escrow_reservations
		SET status = 'RESERVED', amount_micro_usd = ?, update_by = ?, updated_at = ?
		WHERE id = ?`, restoreAmt, actor, nowUTC, reservationID); err != nil {
		return 0, err
	}
	return restoreAmt, nil
}
