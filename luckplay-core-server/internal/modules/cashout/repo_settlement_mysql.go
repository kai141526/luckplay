package cashout

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/kernel/solvency"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

type whSKUKey struct {
	WarehouseID idgen.ID
	SKUID       idgen.ID
}

type quotaKey struct {
	WarehouseID idgen.ID
	SKUID       idgen.ID
	Revision    uint32
}

// PrepareLegDispatchTx executes Phase 1 of the §5.10 lock-free dispatch flow:
// Strictly follows T0-1 (Layer 1 bd_users -> Layer 2 order/leg -> Layer 5 solvency reconcile_only check),
// checks kill-switches & freeze (P1-3), sets irreversible first_dispatched_at if NULL, creates unique br_payout_attempts row,
// marks leg DISPATCHING, and commits BEFORE any external network call to external-hub.
func (r *MySQLRepository) PrepareLegDispatchTx(ctx context.Context, orderID, legID idgen.ID, allowRetryFailed bool, providerCode string, newID func() (idgen.ID, error), actor string, nowUTC time.Time) (DispatchPrep, bool, error) {
	var preUserID idgen.ID
	var preSite string
	if err := r.db.QueryRowContext(ctx, `SELECT user_id, site_code FROM br_buyback_orders WHERE id = ? AND is_delete = 0 LIMIT 1`, orderID).Scan(&preUserID, &preSite); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return DispatchPrep{}, false, ErrOrderNotFound
		}
		return DispatchPrep{}, false, err
	}

	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return DispatchPrep{}, false, err
	}
	defer func() { _ = tx.Rollback() }()

	if err := checkKillSwitchTx(ctx, tx, preSite); err != nil {
		return DispatchPrep{}, false, err
	}
	// [T0-1 Layer 1] Lock bd_users(id) & check freeze
	var isFrozen int
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, preUserID).Scan(&isFrozen); err != nil {
		return DispatchPrep{}, false, err
	}
	if isFrozen == 1 {
		return DispatchPrep{}, false, ErrAccountFrozen
	}

	// [T0-1 Layer 2] Lock br_buyback_orders -> br_payout_legs
	order, err := scanBuybackOrder(tx.QueryRowContext(ctx, `SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders WHERE id = ? AND is_delete = 0 FOR UPDATE`, orderID))
	if err != nil {
		return DispatchPrep{}, false, ErrOrderNotFound
	}
	if order.Status != OrderSettling {
		return DispatchPrep{}, false, ErrInvalidOrderTransition
	}
	leg, err := scanPayoutLeg(tx.QueryRowContext(ctx, `SELECT `+payoutLegSelectCols+` FROM br_payout_legs WHERE id = ? AND order_id = ? AND is_delete = 0 FOR UPDATE`, legID, orderID))
	if err != nil {
		return DispatchPrep{}, false, ErrLegNotFound
	}
	if leg.Status == LegUnknown {
		return DispatchPrep{}, false, ErrUnknownLegOnlyReconcile
	}
	if leg.Status == LegCompleted || leg.Status == LegDispatching {
		return DispatchPrep{}, false, nil
	}
	if leg.Status == LegFailedConfirmed && !allowRetryFailed {
		return DispatchPrep{}, false, ErrInvalidOrderTransition
	}
	if leg.Status != LegReadyDispatch && leg.Status != LegFailedConfirmed {
		return DispatchPrep{}, false, ErrInvalidOrderTransition
	}

	// [T0-1 Layer 5] Check br_treasury_solvency.reconcile_only
	siteSolv, err := lockOrInitSolvencyTx(ctx, tx, order.SiteCode, actor, nowUTC)
	if err != nil {
		return DispatchPrep{}, false, err
	}
	if siteSolv.ReconcileOnly {
		return DispatchPrep{}, false, ErrReconcileOnlyFreeze
	}

	attID, err := newID()
	if err != nil {
		return DispatchPrep{}, false, err
	}
	nextSeq := leg.AttemptCount + 1
	reqNo := fmt.Sprintf("%s-A%d", leg.LegNo, nextSeq)
	var netArg any
	if leg.Network != "" {
		netArg = leg.Network
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_payout_attempts (
			id, leg_id, order_id, site_code, attempt_seq, provider_code, provider_request_no, provider_tx_id,
			rail, channel_code, network, dest_hmac, wire_currency, wire_amount_minor,
			status, failure_code, failure_reason, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'INITIATED', '', '', 1, 0, ?, ?, ?, ?)`,
		attID, leg.ID, order.ID, order.SiteCode, nextSeq, providerCode, reqNo,
		string(leg.Rail), leg.ChannelCode, netArg, leg.DestHMAC, leg.WireCurrency, leg.WireAmountMinor,
		actor, actor, nowUTC, nowUTC,
	); err != nil {
		return DispatchPrep{}, false, err
	}

	// Set irreversible gate first_dispatched_at on the very first dispatch (T0-3)
	if order.FirstDispatchedAt == nil {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_buyback_orders
			SET first_dispatched_at = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ? AND first_dispatched_at IS NULL`, nowUTC, actor, nowUTC, order.ID); err != nil {
			return DispatchPrep{}, false, err
		}
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_payout_legs
		SET status = 'DISPATCHING', attempt_count = ?, latest_attempt_id = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, nextSeq, attID, actor, nowUTC, leg.ID); err != nil {
		return DispatchPrep{}, false, err
	}

	if err := tx.Commit(); err != nil {
		return DispatchPrep{}, false, err
	}
	return DispatchPrep{
		OrderNo:           order.OrderNo,
		LegID:             leg.ID,
		LegNo:             leg.LegNo,
		SiteCode:          order.SiteCode,
		AttemptID:         attID,
		AttemptSeq:        nextSeq,
		ProviderCode:      providerCode,
		ProviderRequestNo: reqNo,
		Rail:              leg.Rail,
		ChannelCode:       leg.ChannelCode,
		Network:           leg.Network,
		MaskedLabel:       leg.MaskedLabel,
		DestHMAC:          leg.DestHMAC,
		ProviderTokenRef:  leg.ProviderTokenRef,
		WireCurrency:      leg.WireCurrency,
		WireAmountMinor:   leg.WireAmountMinor,
	}, true, nil
}

// RecordDispatchOutcomeTx records Phase 3 non-terminal dispatch outcome (DISPATCHED or UNKNOWN on timeout).
// P0-1 fix: Strictly locks br_payout_legs(id) BEFORE br_payout_attempts(id) (T0-1 Layer 2), preventing deadlock with ApplyAttemptCallbackTx.
func (r *MySQLRepository) RecordDispatchOutcomeTx(ctx context.Context, legID, attemptID idgen.ID, status AttemptStatus, providerTxID, failCode, failReason, actor string, nowUTC time.Time) error {
	if legID == 0 {
		if err := r.db.QueryRowContext(ctx, `SELECT leg_id FROM br_payout_attempts WHERE id = ? AND is_delete = 0 LIMIT 1`, attemptID).Scan(&legID); err != nil {
			return err
		}
	}
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 2.2] Lock br_payout_legs(id) FIRST
	var legStatus string
	var latestAttID sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT status, latest_attempt_id FROM br_payout_legs WHERE id = ? AND is_delete = 0 FOR UPDATE`, legID).Scan(&legStatus, &latestAttID); err != nil {
		return err
	}
	// [T0-1 Layer 2.3] Lock br_payout_attempts(id) SECOND
	var attLegID idgen.ID
	var curStatus string
	if err := tx.QueryRowContext(ctx, `SELECT leg_id, status FROM br_payout_attempts WHERE id = ? AND is_delete = 0 FOR UPDATE`, attemptID).Scan(&attLegID, &curStatus); err != nil {
		return err
	}
	if attLegID != legID {
		return ErrLegNotFound
	}
	if AttemptStatus(curStatus) != AttemptInitiated {
		// Callback may have already finalized this attempt concurrently; never regress terminal state!
		return nil
	}
	var txArg any
	if strings.TrimSpace(providerTxID) != "" {
		txArg = strings.TrimSpace(providerTxID)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_payout_attempts
		SET status = ?, provider_tx_id = COALESCE(?, provider_tx_id), failure_code = ?, failure_reason = ?,
		    dispatched_at = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'INITIATED'`,
		string(status), txArg, strings.TrimSpace(failCode), strings.TrimSpace(failReason), nowUTC, actor, nowUTC, attemptID); err != nil {
		return err
	}
	if status == AttemptUnknown && LegStatus(legStatus) == LegDispatching && latestAttID.Valid && idgen.ID(latestAttID.Int64) == attemptID {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payout_legs
			SET status = 'UNKNOWN', last_failure_reason = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`,
			strings.TrimSpace(failReason), actor, nowUTC, legID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *MySQLRepository) GetLatestAttemptForReconcile(ctx context.Context, orderID, legID idgen.ID) (ReconcileTarget, error) {
	var t ReconcileTarget
	var railStr string
	err := r.db.QueryRowContext(ctx, `
		SELECT a.order_id, a.leg_id, a.id, a.site_code, a.provider_code, a.provider_request_no,
		       a.rail, a.channel_code, a.wire_currency, a.wire_amount_minor
		FROM br_payout_attempts a
		JOIN br_payout_legs l ON l.latest_attempt_id = a.id
		WHERE l.id = ? AND l.order_id = ? AND l.is_delete = 0 AND a.is_delete = 0 LIMIT 1`, legID, orderID).Scan(
		&t.OrderID, &t.LegID, &t.AttemptID, &t.SiteCode, &t.ProviderCode, &t.ProviderRequestNo,
		&railStr, &t.ChannelCode, &t.WireCurrency, &t.WireAmountMinor)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ReconcileTarget{}, ErrLegNotFound
		}
		return ReconcileTarget{}, err
	}
	t.Rail = ledger.Rail(railStr)
	return t, nil
}

// ApplyAttemptCallbackTx applies a payout receipt (from NATS pull or Reconcile query) in ONE strict T0-1 transaction:
// - Idempotent: duplicate callbacks on already finalized attempts return AlreadyProcessed=true with zero double release.
// - FAILED_CONFIRMED: marks attempt & leg FAILED_CONFIRMED; never releases vault items or watermarks.
// - UNKNOWN: marks attempt & leg UNKNOWN (only reconcile allowed, never auto-resend).
// - SUCCEEDED: settles leg watermark (ApplyLegSettled), deducts solvency & rail cover,
//   and ONLY when ALL legs of the order are COMPLETED flips vault item holds 1->0 (T0-4) and writes CASHOUT_PAID Outbox.
func (r *MySQLRepository) ApplyAttemptCallbackTx(ctx context.Context, cb PayoutCallbackMessage, newID func() (idgen.ID, error), actor string, nowUTC time.Time) (CallbackApplyResult, error) {
	cbStatus := strings.ToUpper(strings.TrimSpace(cb.Status))
	if cbStatus != "SUCCEEDED" && cbStatus != "FAILED_CONFIRMED" && cbStatus != "UNKNOWN" {
		return CallbackApplyResult{}, ErrInvalidInput
	}

	// Lock-free pre-lookup to gather primary keys before T0-1 lock sequence
	var attID, legID, orderID, userID idgen.ID
	var siteCode, orderCur string
	var prePayableID sql.NullInt64
	err := r.db.QueryRowContext(ctx, `
		SELECT a.id, a.leg_id, a.order_id, o.user_id, o.site_code, o.currency, o.payable_id
		FROM br_payout_attempts a
		JOIN br_buyback_orders o ON o.id = a.order_id
		WHERE a.provider_request_no = ? AND a.is_delete = 0 AND o.is_delete = 0 LIMIT 1`,
		strings.TrimSpace(cb.ProviderRequestNo)).Scan(&attID, &legID, &orderID, &userID, &siteCode, &orderCur, &prePayableID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return CallbackApplyResult{}, ErrLegNotFound
		}
		return CallbackApplyResult{}, err
	}

	// Pre-collect order vault item IDs for potential T0-4 terminal stock release
	var itemIDs []idgen.ID
	iRows, err := r.db.QueryContext(ctx, `SELECT vault_item_id FROM br_buyback_order_items WHERE order_id = ? AND is_active = 1 AND is_delete = 0 ORDER BY vault_item_id ASC`, orderID)
	if err != nil {
		return CallbackApplyResult{}, err
	}
	for iRows.Next() {
		var vid idgen.ID
		if err := iRows.Scan(&vid); err != nil {
			_ = iRows.Close()
			return CallbackApplyResult{}, err
		}
		itemIDs = append(itemIDs, vid)
	}
	_ = iRows.Close()

	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return CallbackApplyResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] Lock bd_users -> br_user_rail_net_deposits(FIAT, CRYPTO_USDT ASC)
	var dummy int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&dummy); err != nil {
		return CallbackApplyResult{}, err
	}
	fiatWM, err := lockOrInitRailNetTx(ctx, tx, userID, ledger.RailFiat, siteCode, orderCur, actor, nowUTC)
	if err != nil {
		return CallbackApplyResult{}, err
	}
	usdtWM, err := lockOrInitRailNetTx(ctx, tx, userID, ledger.RailCryptoUSDT, siteCode, orderCur, actor, nowUTC)
	if err != nil {
		return CallbackApplyResult{}, err
	}

	// [T0-1 Layer 2] Lock br_compensation_payables (if payable_id present) -> br_buyback_orders -> br_payout_legs(id ASC) -> br_payout_attempts(id)
	var lockedPayableID idgen.ID
	var lockedPayableAmtMicroUSD int64
	if prePayableID.Valid && prePayableID.Int64 > 0 {
		if err := tx.QueryRowContext(ctx, `
			SELECT id, amount_micro_usd FROM br_compensation_payables
			WHERE id = ? AND is_delete = 0 FOR UPDATE`, prePayableID.Int64).Scan(&lockedPayableID, &lockedPayableAmtMicroUSD); err != nil {
			return CallbackApplyResult{}, err
		}
	}
	order, err := scanBuybackOrder(tx.QueryRowContext(ctx, `SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders WHERE id = ? AND is_delete = 0 FOR UPDATE`, orderID))
	if err != nil {
		return CallbackApplyResult{}, ErrOrderNotFound
	}
	legRows, err := tx.QueryContext(ctx, `SELECT `+payoutLegSelectCols+` FROM br_payout_legs WHERE order_id = ? AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, orderID)
	if err != nil {
		return CallbackApplyResult{}, err
	}
	legs := make([]PayoutLeg, 0, 2)
	targetLegIdx := -1
	for legRows.Next() {
		l, err := scanPayoutLeg(legRows)
		if err != nil {
			_ = legRows.Close()
			return CallbackApplyResult{}, err
		}
		if l.ID == legID {
			targetLegIdx = len(legs)
		}
		legs = append(legs, l)
	}
	_ = legRows.Close()
	if targetLegIdx < 0 {
		return CallbackApplyResult{}, ErrLegNotFound
	}
	targetLeg := legs[targetLegIdx]

	var attStatusStr, attRail, attChannel, attWireCur string
	var attWireAmt int64
	if err := tx.QueryRowContext(ctx, `
		SELECT status, rail, channel_code, wire_currency, wire_amount_minor
		FROM br_payout_attempts WHERE id = ? AND is_delete = 0 FOR UPDATE`, attID).Scan(
		&attStatusStr, &attRail, &attChannel, &attWireCur, &attWireAmt); err != nil {
		return CallbackApplyResult{}, ErrLegNotFound
	}
	attStatus := AttemptStatus(attStatusStr)

	// Terminal idempotency guard
	if attStatus == AttemptSucceeded || attStatus == AttemptFailedConfirmed {
		return CallbackApplyResult{
			OrderID:          order.ID,
			LegID:            targetLeg.ID,
			OrderStatus:      order.Status,
			LegStatus:        targetLeg.Status,
			AlreadyProcessed: true,
		}, nil
	}

	// Semi-trusted domain cross-verification (§5.10.4)
	if cb.SiteCode != "" && !strings.EqualFold(cb.SiteCode, siteCode) {
		return CallbackApplyResult{}, ErrInvalidInput
	}
	if cb.Rail != "" && !strings.EqualFold(cb.Rail, attRail) {
		return CallbackApplyResult{}, ErrInvalidInput
	}
	if cb.WireCurrency != "" && !strings.EqualFold(cb.WireCurrency, attWireCur) {
		return CallbackApplyResult{}, ErrInvalidInput
	}
	if cb.WireAmountMinor > 0 && cb.WireAmountMinor != attWireAmt {
		return CallbackApplyResult{}, ErrInvalidInput
	}

	var txArg any
	if strings.TrimSpace(cb.ProviderTxID) != "" {
		txArg = strings.TrimSpace(cb.ProviderTxID)
	}

	// Handle UNKNOWN
	if cbStatus == "UNKNOWN" {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payout_attempts
			SET status = 'UNKNOWN', failure_code = ?, failure_reason = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, strings.TrimSpace(cb.FailureCode), strings.TrimSpace(cb.FailureReason), actor, nowUTC, attID); err != nil {
			return CallbackApplyResult{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payout_legs
			SET status = 'UNKNOWN', last_failure_reason = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ? AND latest_attempt_id = ?`, strings.TrimSpace(cb.FailureReason), actor, nowUTC, targetLeg.ID, attID); err != nil {
			return CallbackApplyResult{}, err
		}
		if err := tx.Commit(); err != nil {
			return CallbackApplyResult{}, err
		}
		return CallbackApplyResult{OrderID: order.ID, LegID: targetLeg.ID, OrderStatus: order.Status, LegStatus: LegUnknown}, nil
	}

	// Handle FAILED_CONFIRMED (never releases vault items or watermarks; allows retry or user-confirmed change-dest)
	if cbStatus == "FAILED_CONFIRMED" {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payout_attempts
			SET status = 'FAILED_CONFIRMED', provider_tx_id = COALESCE(?, provider_tx_id),
			    failure_code = ?, failure_reason = ?, finalized_at = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, txArg, strings.TrimSpace(cb.FailureCode), strings.TrimSpace(cb.FailureReason), nowUTC, actor, nowUTC, attID); err != nil {
			return CallbackApplyResult{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payout_legs
			SET status = 'FAILED_CONFIRMED', last_failure_reason = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ? AND latest_attempt_id = ?`, strings.TrimSpace(cb.FailureReason), actor, nowUTC, targetLeg.ID, attID); err != nil {
			return CallbackApplyResult{}, err
		}
		// Emit S8.5 light outbox event for player urgent inbox notification (zero PII)
		if obID, idErr := newID(); idErr == nil {
			failPayload, _ := json.Marshal(map[string]any{
				"order_id":     order.ID.String(),
				"order_no":     order.OrderNo,
				"leg_id":       targetLeg.ID.String(),
				"attempt_id":   attID.String(),
				"site_code":    order.SiteCode,
				"user_id":      order.UserID.String(),
				"rail":         string(targetLeg.Rail),
				"net_minor":    targetLeg.NetMinor,
				"currency":     order.Currency,
				"failure_code": strings.TrimSpace(cb.FailureCode),
			})
			_, _ = tx.ExecContext(ctx, `
				INSERT IGNORE INTO br_outbox_events (
					id, site_code, aggregate_type, aggregate_id, event_type,
					idempotency_key, payload_json, occurred_at, dispatched_at,
					is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, 'BUYBACK_ORDER', ?, 'CASHOUT_LEG_FAILED', ?, ?, ?, NULL, 0, ?, ?, ?, ?)`,
				obID, order.SiteCode, order.ID.String(), "outbox:cashout_leg_failed:"+attID.String(),
				string(failPayload), nowUTC, actor, actor, nowUTC, nowUTC)
		}
		if err := tx.Commit(); err != nil {
			return CallbackApplyResult{}, err
		}
		return CallbackApplyResult{OrderID: order.ID, LegID: targetLeg.ID, OrderStatus: order.Status, LegStatus: LegFailedConfirmed}, nil
	}

	// Handle SUCCEEDED
	if targetLeg.Status == LegCompleted {
		// Defensive guard against duplicate SUCCEEDED across retries
		return CallbackApplyResult{OrderID: order.ID, LegID: targetLeg.ID, OrderStatus: order.Status, LegStatus: LegCompleted, AlreadyProcessed: true}, nil
	}

	// Check whether ALL legs will now be COMPLETED
	allCompleted := true
	for i, l := range legs {
		if i == targetLegIdx {
			continue
		}
		if l.Status != LegCompleted {
			allCompleted = false
			break
		}
	}

	// [T0-1 Layer 3] ONLY when all legs reach COMPLETED and NOT a shortage cash compensation payable,
	// flip vault item holds 1 -> 0 and release stock/quota! (S5.4: payable_id != nil skips duplicate stock release)
	var releaseFuturesExposure int64
	if allCompleted && lockedPayableID == 0 && len(itemIDs) > 0 {
		items, err := r.disp.LockItemsForUpdate(ctx, tx, userID, itemIDs)
		if err != nil {
			return CallbackApplyResult{}, err
		}
		stateKeysSet := make(map[whSKUKey]bool)
		physReleaseCounts := make(map[whSKUKey]int64)
		quotaReleaseCounts := make(map[quotaKey]int64)

		disposedRef := "BUYBACK:" + order.ID.String()
		for _, it := range items {
			_, delta, err := r.disp.TransitionAndReleaseOnce(ctx, tx, it, vaultdisp.StatusCashoutCompleted, disposedRef, actor, nowUTC)
			if err != nil {
				return CallbackApplyResult{}, err
			}
			if delta.ReleasedPhysicalStock {
				k := whSKUKey{WarehouseID: delta.WarehouseID, SKUID: delta.SKUID}
				stateKeysSet[k] = true
				physReleaseCounts[k]++
			}
			if delta.ReleasedPreorderQuota {
				k := whSKUKey{WarehouseID: delta.WarehouseID, SKUID: delta.SKUID}
				stateKeysSet[k] = true
				qk := quotaKey{WarehouseID: delta.WarehouseID, SKUID: delta.SKUID, Revision: delta.QuotaRevision}
				quotaReleaseCounts[qk]++
				releaseFuturesExposure += int64(it.OutOfStockCompMicroUSD)
			}
		}

		// Layer 3 Pass 1: br_inv_sku_supply_state(warehouse_id, sku_id ASC)
		if len(stateKeysSet) > 0 {
			sks := make([]whSKUKey, 0, len(stateKeysSet))
			for k := range stateKeysSet {
				sks = append(sks, k)
			}
			sort.Slice(sks, func(i, j int) bool {
				if sks[i].WarehouseID != sks[j].WarehouseID {
					return sks[i].WarehouseID < sks[j].WarehouseID
				}
				return sks[i].SKUID < sks[j].SKUID
			})
			for _, k := range sks {
				var d int
				if err := tx.QueryRowContext(ctx, `SELECT 1 FROM br_inv_sku_supply_state WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0 FOR UPDATE`, k.WarehouseID, k.SKUID).Scan(&d); err != nil && !errors.Is(err, sql.ErrNoRows) {
					return CallbackApplyResult{}, err
				}
			}
		}
		// Layer 3 Pass 2: br_inv_supply_ledger(warehouse_id, sku_id ASC)
		if len(physReleaseCounts) > 0 {
			pks := make([]whSKUKey, 0, len(physReleaseCounts))
			for k := range physReleaseCounts {
				pks = append(pks, k)
			}
			sort.Slice(pks, func(i, j int) bool {
				if pks[i].WarehouseID != pks[j].WarehouseID {
					return pks[i].WarehouseID < pks[j].WarehouseID
				}
				return pks[i].SKUID < pks[j].SKUID
			})
			for _, k := range pks {
				qty := physReleaseCounts[k]
				var granted int64
				if err := tx.QueryRowContext(ctx, `SELECT granted_shippable FROM br_inv_supply_ledger WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0 FOR UPDATE`, k.WarehouseID, k.SKUID).Scan(&granted); err != nil {
					return CallbackApplyResult{}, err
				}
				if granted < qty {
					return CallbackApplyResult{}, fmt.Errorf("T0-4 inventory invariant: granted_shippable %d < release %d", granted, qty)
				}
				if _, err := tx.ExecContext(ctx, `
					UPDATE br_inv_supply_ledger
					SET granted_shippable = granted_shippable - ?, pool_allocated_available = pool_allocated_available + ?,
					    version = version + 1, update_by = ?, updated_at = ?
					WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0`, qty, qty, actor, nowUTC, k.WarehouseID, k.SKUID); err != nil {
					return CallbackApplyResult{}, err
				}
			}
		}
		// Layer 3 Pass 3: br_inv_futures_quota_ledger(warehouse_id, sku_id, supply_revision ASC)
		if len(quotaReleaseCounts) > 0 {
			qks := make([]quotaKey, 0, len(quotaReleaseCounts))
			for k := range quotaReleaseCounts {
				qks = append(qks, k)
			}
			sort.Slice(qks, func(i, j int) bool {
				if qks[i].WarehouseID != qks[j].WarehouseID {
					return qks[i].WarehouseID < qks[j].WarehouseID
				}
				if qks[i].SKUID != qks[j].SKUID {
					return qks[i].SKUID < qks[j].SKUID
				}
				return qks[i].Revision < qks[j].Revision
			})
			for _, k := range qks {
				qty := quotaReleaseCounts[k]
				var qGranted int64
				if err := tx.QueryRowContext(ctx, `SELECT quota_granted FROM br_inv_futures_quota_ledger WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0 FOR UPDATE`, k.WarehouseID, k.SKUID, k.Revision).Scan(&qGranted); err != nil {
					return CallbackApplyResult{}, err
				}
				if qGranted < qty {
					return CallbackApplyResult{}, fmt.Errorf("T0-4 quota invariant: quota_granted %d < release %d", qGranted, qty)
				}
				if _, err := tx.ExecContext(ctx, `
					UPDATE br_inv_futures_quota_ledger
					SET quota_granted = quota_granted - ?, version = version + 1, update_by = ?, updated_at = ?
					WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0`, qty, actor, nowUTC, k.WarehouseID, k.SKUID, k.Revision); err != nil {
					return CallbackApplyResult{}, err
				}
			}
		}
	}

	// [T0-1 Layer 5] Lock br_treasury_solvency -> br_rail_cover_buckets(targetLeg.Rail)
	siteSolv, err := lockOrInitSolvencyTx(ctx, tx, siteCode, actor, nowUTC)
	if err != nil {
		return CallbackApplyResult{}, err
	}
	if siteSolv.ReconcileOnly {
		return CallbackApplyResult{}, ErrReconcileOnlyFreeze
	}
	railCover, err := lockOrInitRailCoverTx(ctx, tx, siteCode, targetLeg.Rail, actor, nowUTC)
	if err != nil {
		return CallbackApplyResult{}, err
	}

	// Settle watermark for this leg if principal-backed
	if targetLeg.WatermarkReserveMinor > 0 && targetLeg.WatermarkReserveMicroUSD > 0 {
		if targetLeg.Rail == ledger.RailFiat {
			nextWM, err := fiatWM.ApplyLegSettled(targetLeg.WatermarkReserveMinor, targetLeg.WatermarkReserveMicroUSD)
			if err != nil {
				return CallbackApplyResult{}, err
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_user_rail_net_deposits
				SET settled_remaining_minor = ?, settled_remaining_micro_usd = ?,
				    inflight_reserved_minor = ?, inflight_reserved_micro_usd = ?,
				    chargeback_deficit_minor = ?, chargeback_deficit_micro_usd = ?,
				    version = version + 1, update_by = ?, updated_at = ?
				WHERE user_id = ? AND rail = 'FIAT'`,
				nextWM.SettledRemainingMinor, nextWM.SettledRemainingMicroUSD,
				nextWM.InflightReservedMinor, nextWM.InflightReservedMicroUSD,
				nextWM.ChargebackDeficitMinor, nextWM.ChargebackDeficitMicroUSD,
				actor, nowUTC, userID); err != nil {
				return CallbackApplyResult{}, err
			}
		} else {
			nextWM, err := usdtWM.ApplyLegSettled(targetLeg.WatermarkReserveMinor, targetLeg.WatermarkReserveMicroUSD)
			if err != nil {
				return CallbackApplyResult{}, err
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_user_rail_net_deposits
				SET settled_remaining_minor = ?, settled_remaining_micro_usd = ?,
				    inflight_reserved_minor = ?, inflight_reserved_micro_usd = ?,
				    chargeback_deficit_minor = ?, chargeback_deficit_micro_usd = ?,
				    version = version + 1, update_by = ?, updated_at = ?
				WHERE user_id = ? AND rail = 'CRYPTO_USDT'`,
				nextWM.SettledRemainingMinor, nextWM.SettledRemainingMicroUSD,
				nextWM.InflightReservedMinor, nextWM.InflightReservedMicroUSD,
				nextWM.ChargebackDeficitMinor, nextWM.ChargebackDeficitMicroUSD,
				actor, nowUTC, userID); err != nil {
				return CallbackApplyResult{}, err
			}
		}
		evID, err := newID()
		if err != nil {
			return CallbackApplyResult{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO br_user_rail_net_deposit_events (
				id, site_code, user_id, rail, event_type, currency,
				amount_minor, amount_micro_usd, ref_type, ref_id, idempotency_key,
				is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, 'LEG_SETTLED', ?, ?, ?, 'PAYOUT_LEG', ?, ?, 0, ?, ?, ?, ?)`,
			evID, siteCode, userID, string(targetLeg.Rail), orderCur,
			targetLeg.WatermarkReserveMinor, targetLeg.WatermarkReserveMicroUSD, targetLeg.ID.String(),
			"rail:cashout:settled:"+targetLeg.ID.String(), actor, actor, nowUTC, nowUTC); err != nil {
			return CallbackApplyResult{}, err
		}
	}

	// Update attempt & leg to terminal SUCCEEDED / COMPLETED
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_payout_attempts
		SET status = 'SUCCEEDED', provider_tx_id = COALESCE(?, provider_tx_id), finalized_at = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, txArg, nowUTC, actor, nowUTC, attID); err != nil {
		return CallbackApplyResult{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_payout_legs
		SET status = 'COMPLETED', settled_at = ?, last_failure_reason = '', version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, nowUTC, actor, nowUTC, targetLeg.ID); err != nil {
		return CallbackApplyResult{}, err
	}

	// P0-3 fix: Strict accounting invariant — NEVER silently clamp insufficient reserve or liability to 0!
	var nextSiteRes, nextSiteInf, nextSiteHold, nextSiteFut int64
	if lockedPayableID > 0 {
		// S5.4 shortage cash compensation settles hold_payables_micro_usd instead of inflight_payouts_micro_usd
		deductHold := lockedPayableAmtMicroUSD
		if deductHold <= 0 {
			deductHold = targetLeg.GrossMicroUSD
		}
		if siteSolv.UnencumberedReserveMicroUSD < targetLeg.GrossMicroUSD ||
			siteSolv.HoldPayablesMicroUSD < deductHold {
			return CallbackApplyResult{}, fmt.Errorf("%w: site solvency insufficient on compensation settle (site=%s res=%d hold=%d leg=%d)",
				solvency.ErrNegativeBucket, siteCode, siteSolv.UnencumberedReserveMicroUSD, siteSolv.HoldPayablesMicroUSD, targetLeg.GrossMicroUSD)
		}
		nextSiteRes = siteSolv.UnencumberedReserveMicroUSD - targetLeg.GrossMicroUSD
		nextSiteInf = siteSolv.InflightPayoutsMicroUSD
		nextSiteHold = siteSolv.HoldPayablesMicroUSD - deductHold
		nextSiteFut = siteSolv.UnprocuredFuturesExposureMicroUSD
	} else {
		if siteSolv.UnencumberedReserveMicroUSD < targetLeg.GrossMicroUSD ||
			siteSolv.InflightPayoutsMicroUSD < targetLeg.GrossMicroUSD ||
			siteSolv.UnprocuredFuturesExposureMicroUSD < releaseFuturesExposure {
			return CallbackApplyResult{}, fmt.Errorf("%w: site solvency insufficient on terminal payout settle (site=%s res=%d inf=%d fut=%d leg=%d)",
				solvency.ErrNegativeBucket, siteCode, siteSolv.UnencumberedReserveMicroUSD, siteSolv.InflightPayoutsMicroUSD, siteSolv.UnprocuredFuturesExposureMicroUSD, targetLeg.GrossMicroUSD)
		}
		nextSiteRes = siteSolv.UnencumberedReserveMicroUSD - targetLeg.GrossMicroUSD
		nextSiteInf = siteSolv.InflightPayoutsMicroUSD - targetLeg.GrossMicroUSD
		nextSiteHold = siteSolv.HoldPayablesMicroUSD
		nextSiteFut = siteSolv.UnprocuredFuturesExposureMicroUSD - releaseFuturesExposure
	}
	if railCover.UnencumberedReserveMicroUSD < targetLeg.GrossMicroUSD ||
		railCover.CommittedLiabilityMicroUSD < targetLeg.GrossMicroUSD {
		return CallbackApplyResult{}, fmt.Errorf("%w: rail cover bucket insufficient on terminal payout settle (site=%s rail=%s res=%d com=%d leg=%d)",
			solvency.ErrNegativeBucket, siteCode, targetLeg.Rail, railCover.UnencumberedReserveMicroUSD, railCover.CommittedLiabilityMicroUSD, targetLeg.GrossMicroUSD)
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_solvency
		SET unencumbered_reserve_micro_usd = ?, inflight_payouts_micro_usd = ?, hold_payables_micro_usd = ?, unprocured_futures_exposure_micro_usd = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE site_code = ?`, nextSiteRes, nextSiteInf, nextSiteHold, nextSiteFut, actor, nowUTC, siteCode); err != nil {
		return CallbackApplyResult{}, err
	}
	nextRailRes := railCover.UnencumberedReserveMicroUSD - targetLeg.GrossMicroUSD
	nextRailCom := railCover.CommittedLiabilityMicroUSD - targetLeg.GrossMicroUSD
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_rail_cover_buckets
		SET unencumbered_reserve_micro_usd = ?, committed_liability_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE site_code = ? AND rail = ?`, nextRailRes, nextRailCom, actor, nowUTC, siteCode, string(targetLeg.Rail)); err != nil {
		return CallbackApplyResult{}, err
	}

	finalOrderStatus := order.Status
	if allCompleted {
		finalOrderStatus = OrderCompleted
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_buyback_orders
			SET status = 'COMPLETED', completed_at = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, nowUTC, actor, nowUTC, order.ID); err != nil {
			return CallbackApplyResult{}, err
		}
		if lockedPayableID > 0 {
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_compensation_payables
				SET status = 'PAID', settled_at = ?, version = version + 1, update_by = ?, updated_at = ?
				WHERE id = ? AND status = 'CASH_PAYOUT_PENDING'`, nowUTC, actor, nowUTC, lockedPayableID); err != nil {
				return CallbackApplyResult{}, err
			}
		}
		// Write idempotent CASHOUT_PAID event to br_outbox_events (zero PII; enriched for S6.3 reporting)
		outboxID, err := newID()
		if err != nil {
			return CallbackApplyResult{}, err
		}
		var fiatGrossMinor, cryptoGrossMinor int64
		for _, l := range legs {
			if l.Rail == ledger.RailCryptoUSDT {
				cryptoGrossMinor += l.GrossMinor
			} else {
				fiatGrossMinor += l.GrossMinor
			}
		}
		totalNetMicroUSD := order.GrossMicroUSD
		if order.GrossMinor > 0 && order.TotalNetMinor >= 0 {
			num := new(big.Int).Mul(big.NewInt(order.TotalNetMinor), big.NewInt(order.GrossMicroUSD))
			totalNetMicroUSD = new(big.Int).Quo(num, big.NewInt(order.GrossMinor)).Int64()
		}
		payload, _ := json.Marshal(map[string]any{
			"order_id":            order.ID.String(),
			"order_no":            order.OrderNo,
			"site_code":           order.SiteCode,
			"user_id":             order.UserID.String(),
			"currency":            order.Currency,
			"item_count":          order.ItemCount,
			"gross_minor":         order.GrossMinor,
			"gross_micro_usd":     order.GrossMicroUSD,
			"fiat_gross_minor":    fiatGrossMinor,
			"crypto_gross_minor":  cryptoGrossMinor,
			"total_fee_minor":     order.TotalFeeMinor,
			"total_net_minor":     order.TotalNetMinor,
			"total_net_micro_usd": totalNetMicroUSD,
			"payable_id":          lockedPayableID.String(),
			"leg_count":           order.LegCount,
			"completed_at":        nowUTC.Format(time.RFC3339Nano),
		})
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO br_outbox_events (
				id, site_code, aggregate_type, aggregate_id, event_type,
				idempotency_key, payload_json, occurred_at, dispatched_at,
				is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, 'BUYBACK_ORDER', ?, 'CASHOUT_PAID', ?, ?, ?, NULL, 0, ?, ?, ?, ?)`,
			outboxID, order.SiteCode, order.ID.String(), "outbox:cashout_paid:"+order.ID.String(),
			string(payload), nowUTC, actor, actor, nowUTC, nowUTC); err != nil {
			if !isMySQLDup(err) {
				return CallbackApplyResult{}, err
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return CallbackApplyResult{}, err
	}
	return CallbackApplyResult{
		OrderID:     order.ID,
		LegID:       targetLeg.ID,
		OrderStatus: finalOrderStatus,
		LegStatus:   LegCompleted,
	}, nil
}

// ConfirmLegChangeDestTx lets the player confirm a new destination account, recomputed fee, and net payout
// on a FAILED_CONFIRMED leg (principal leg strictly restricted to the SAME rail!).
func (r *MySQLRepository) ConfirmLegChangeDestTx(ctx context.Context, site SiteContext, pol siteconfig.CashoutPolicyConfig, fx FXSnapshot, userID, orderID, legID idgen.ID, req ConfirmChangeDestRequest, actor string, nowUTC time.Time) (ChangeDestQuotePreview, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return ChangeDestQuotePreview{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] bd_users
	var isFrozen int
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`, userID, site.SiteCode).Scan(&isFrozen); err != nil {
		return ChangeDestQuotePreview{}, ErrAccountNotFound
	}
	if isFrozen == 1 {
		return ChangeDestQuotePreview{}, ErrAccountFrozen
	}
	// [T0-1 Layer 2] Lock new payout account -> order -> leg
	newAcc, err := scanPayoutAccount(tx.QueryRowContext(ctx, `
		SELECT `+payoutAccSelectCols+` FROM bd_user_payout_accounts
		WHERE id = ? AND user_id = ? AND site_code = ? AND status = 'ACTIVE' AND is_delete = 0 FOR UPDATE`,
		req.NewAccountID, userID, site.SiteCode))
	if err != nil {
		return ChangeDestQuotePreview{}, ErrAccountNotFound
	}
	chCfg, enabled := pol.FindEnabledChannel(newAcc.ChannelCode)
	if !enabled {
		return ChangeDestQuotePreview{}, ErrAccountChannelDisabled
	}

	order, err := scanBuybackOrder(tx.QueryRowContext(ctx, `SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders WHERE id = ? AND user_id = ? AND is_delete = 0 FOR UPDATE`, orderID, userID))
	if err != nil {
		return ChangeDestQuotePreview{}, ErrOrderNotFound
	}
	if order.Status != OrderSettling {
		return ChangeDestQuotePreview{}, ErrInvalidOrderTransition
	}
	leg, err := scanPayoutLeg(tx.QueryRowContext(ctx, `SELECT `+payoutLegSelectCols+` FROM br_payout_legs WHERE id = ? AND order_id = ? AND is_delete = 0 FOR UPDATE`, legID, orderID))
	if err != nil {
		return ChangeDestQuotePreview{}, ErrLegNotFound
	}
	if leg.Status != LegFailedConfirmed {
		return ChangeDestQuotePreview{}, ErrChangeDestNotAllowed
	}
	// T0-3: Principal-backed leg can ONLY reroute within the SAME rail!
	if leg.PrincipalRail != PrincipalOverflow && newAcc.Rail != leg.Rail {
		return ChangeDestQuotePreview{}, ErrChangeDestNotAllowed
	}
	if leg.GrossMinor < chCfg.MinPayoutMinor || (chCfg.MaxPayoutMinor > 0 && leg.GrossMinor > chCfg.MaxPayoutMinor) {
		return ChangeDestQuotePreview{}, ErrSplitUnsatisfiable
	}

	// P2-5 fix: Shortage cash compensation orders (payable_id IS NOT NULL) remain 0-fee even when rerouting a failed leg
	var isPayableOrder sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT payable_id FROM br_buyback_orders WHERE id = ?`, order.ID).Scan(&isPayableOrder); err != nil {
		return ChangeDestQuotePreview{}, err
	}
	var newFee int64
	if !isPayableOrder.Valid {
		newFee, err = ComputeChannelFeeMinor(newAcc.Rail, newAcc.Network, fx, site.DisplayDecimals)
		if err != nil {
			return ChangeDestQuotePreview{}, err
		}
	}
	if leg.GrossMinor <= newFee {
		return ChangeDestQuotePreview{}, ErrSplitUnsatisfiable
	}
	newNet := leg.GrossMinor - newFee
	if req.ExpectedNewFeeMinor != nil && *req.ExpectedNewFeeMinor != newFee {
		return ChangeDestQuotePreview{}, ErrAmountMismatch
	}
	if req.ExpectedNewNetMinor != nil && *req.ExpectedNewNetMinor != newNet {
		return ChangeDestQuotePreview{}, ErrAmountMismatch
	}
	newWireCur, newWireAmt, err := ComputeWireAmount(newAcc.Rail, site.Currency, newNet, fx, site.DisplayDecimals)
	if err != nil {
		return ChangeDestQuotePreview{}, err
	}

	digest := ComputeChangeDestDigest(order.ID, leg.ID, newAcc.ID, newAcc.DestHMAC, newFee, newNet, newWireCur, newWireAmt)
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_payout_legs
		SET status = 'CHANGE_DEST_PENDING_APPROVAL',
		    pending_new_account_id = ?, pending_new_fee_minor = ?, pending_new_net_minor = ?,
		    pending_new_wire_currency = ?, pending_new_wire_amount = ?,
		    pending_change_digest = ?, pending_user_confirmed_at = ?, pending_change_approval_id = NULL,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`,
		newAcc.ID, newFee, newNet, newWireCur, newWireAmt, digest, nowUTC, actor, nowUTC, leg.ID); err != nil {
		return ChangeDestQuotePreview{}, err
	}
	if err := tx.Commit(); err != nil {
		return ChangeDestQuotePreview{}, err
	}
	return ChangeDestQuotePreview{
		LegID:              leg.ID,
		OrderID:            order.ID,
		NewAccountID:       newAcc.ID,
		NewChannelCode:     newAcc.ChannelCode,
		NewMaskedLabel:     newAcc.MaskedLabel,
		NewFeeMinor:        newFee,
		NewNetMinor:        newNet,
		NewWireCurrency:    newWireCur,
		NewWireAmountMinor: newWireAmt,
		ChangeDigest:       digest,
	}, nil
}

// AdminApproveChangeDestTx enforces 2/2 distinct-operator co-sign for a user-confirmed destination change.
// P0-2, P1-2, P1-3 fixes:
// - Checks kill-switches, user freeze, and br_treasury_solvency.reconcile_only.
// - Strictly obeys T0-1 lock order: Layer 1 (bd_users -> br_payout_velocity_locks DEST_HASH ASC) -> Layer 2 (account -> order -> legs) -> Layer 5 (solvency -> rail cover buckets -> approval).
// - Verifies BOTH site-wide Cover >= 110% AND target rail Cover >= 110% on cross-rail reroute (zero silent clamping).
// - Reattributes 24h DEST_HASH velocity event from old dest_hmac to new dest_hmac upon 2nd-sign completion.
func (r *MySQLRepository) AdminApproveChangeDestTx(ctx context.Context, op adminauth.Operator, orderID, legID idgen.ID, allowDevDual bool, newID func() (idgen.ID, error), nowUTC time.Time) (BuybackOrder, bool, error) {
	if !allowDevDual {
		return BuybackOrder{}, false, fmt.Errorf("%w: hardware WebAuthn 2/2 co-sign required in production", ErrInvalidOrderTransition)
	}
	// Lock-free pre-lookup of all keys for T0-1 lock ordering
	var preUserID idgen.ID
	var preNewAccID sql.NullInt64
	var preSite, preOldDestHMAC string
	if err := r.db.QueryRowContext(ctx, `
		SELECT user_id, site_code, dest_hmac, pending_new_account_id
		FROM br_payout_legs WHERE id = ? AND order_id = ? AND is_delete = 0 LIMIT 1`, legID, orderID).Scan(
		&preUserID, &preSite, &preOldDestHMAC, &preNewAccID); err != nil {
		return BuybackOrder{}, false, ErrLegNotFound
	}
	if !op.CanAccessSite(preSite) {
		return BuybackOrder{}, false, adminauth.ErrSiteForbidden
	}
	if !preNewAccID.Valid || preNewAccID.Int64 == 0 {
		return BuybackOrder{}, false, ErrChangeDestUserConfirmFirst
	}
	var preNewDestHMAC string
	if err := r.db.QueryRowContext(ctx, `SELECT dest_hmac FROM bd_user_payout_accounts WHERE id = ? AND status = 'ACTIVE' AND is_delete = 0 LIMIT 1`, preNewAccID.Int64).Scan(&preNewDestHMAC); err != nil {
		return BuybackOrder{}, false, ErrAccountNotFound
	}

	destKeys := []string{preOldDestHMAC}
	if preNewDestHMAC != preOldDestHMAC {
		destKeys = append(destKeys, preNewDestHMAC)
		sort.Strings(destKeys)
	}

	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return BuybackOrder{}, false, err
	}
	defer func() { _ = tx.Rollback() }()

	if err := checkKillSwitchTx(ctx, tx, preSite); err != nil {
		return BuybackOrder{}, false, err
	}

	// [T0-1 Layer 1] Lock bd_users(id) -> br_payout_velocity_locks(DEST_HASH ASC)
	var isFrozen int
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, preUserID).Scan(&isFrozen); err != nil {
		return BuybackOrder{}, false, err
	}
	if isFrozen == 1 {
		return BuybackOrder{}, false, ErrAccountFrozen
	}
	for _, dh := range destKeys {
		if err := lockOrInitVelocityLockTx(ctx, tx, "DEST_HASH", dh, preSite, op.ActorTag(), nowUTC); err != nil {
			return BuybackOrder{}, false, err
		}
	}

	// [T0-1 Layer 2] Lock new account -> order -> all legs
	newAcc, err := scanPayoutAccount(tx.QueryRowContext(ctx, `SELECT `+payoutAccSelectCols+` FROM bd_user_payout_accounts WHERE id = ? AND status = 'ACTIVE' AND is_delete = 0 FOR UPDATE`, idgen.ID(preNewAccID.Int64)))
	if err != nil {
		return BuybackOrder{}, false, ErrAccountNotFound
	}
	order, err := scanBuybackOrder(tx.QueryRowContext(ctx, `SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders WHERE id = ? AND is_delete = 0 FOR UPDATE`, orderID))
	if err != nil {
		return BuybackOrder{}, false, ErrOrderNotFound
	}
	// Defense-in-depth ownership check under lock (P1-2)
	if newAcc.UserID != order.UserID || newAcc.SiteCode != order.SiteCode {
		return BuybackOrder{}, false, ErrAccountNotFound
	}
	legRows, err := tx.QueryContext(ctx, `SELECT `+payoutLegSelectCols+` FROM br_payout_legs WHERE order_id = ? AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, orderID)
	if err != nil {
		return BuybackOrder{}, false, err
	}
	var legs []PayoutLeg
	targetIdx := -1
	for legRows.Next() {
		l, err := scanPayoutLeg(legRows)
		if err != nil {
			_ = legRows.Close()
			return BuybackOrder{}, false, err
		}
		if l.ID == legID {
			targetIdx = len(legs)
		}
		legs = append(legs, l)
	}
	_ = legRows.Close()
	if targetIdx < 0 {
		return BuybackOrder{}, false, ErrLegNotFound
	}
	leg := legs[targetIdx]
	if leg.Status != LegChangeDestPendingApproval || leg.PendingNewAccountID == nil || leg.PendingNewFeeMinor == nil || leg.PendingNewNetMinor == nil || leg.PendingNewWireAmount == nil || leg.PendingUserConfirmedAt == nil {
		return BuybackOrder{}, false, ErrChangeDestUserConfirmFirst
	}
	// Defense-in-depth T0-3 principal-leg same-rail check under lock (P1-2)
	if leg.PrincipalRail != PrincipalOverflow && newAcc.Rail != leg.Rail {
		return BuybackOrder{}, false, ErrChangeDestNotAllowed
	}
	// Verify pending digest matches locked new account
	expectedDigest := ComputeChangeDestDigest(order.ID, leg.ID, newAcc.ID, newAcc.DestHMAC, *leg.PendingNewFeeMinor, *leg.PendingNewNetMinor, leg.PendingNewWireCurrency, *leg.PendingNewWireAmount)
	if expectedDigest != leg.PendingChangeDigest {
		return BuybackOrder{}, false, ErrQuoteStale
	}

	// [T0-1 Layer 5.1] ALWAYS lock br_treasury_solvency(site_code) first (checks reconcile_only + dual 110% cover) (P0-2 & P1-3 fix)
	siteSolv, err := lockOrInitSolvencyTx(ctx, tx, order.SiteCode, op.ActorTag(), nowUTC)
	if err != nil {
		return BuybackOrder{}, false, err
	}
	if siteSolv.ReconcileOnly {
		return BuybackOrder{}, false, ErrReconcileOnlyFreeze
	}

	target := BuildChangeDestCoSignTarget(order, leg, *leg.PendingNewNetMinor, expectedDigest)
	_, targetDigestHex, err := killswitch.ComputeTargetDigest(target)
	if err != nil {
		return BuybackOrder{}, false, err
	}

	// First signature: create PENDING_CHECKER record
	if leg.PendingChangeApprovalID == nil {
		aprID, err := newID()
		if err != nil {
			return BuybackOrder{}, false, err
		}
		aprNo := fmt.Sprintf("APR-RR-%s-%s", nowUTC.Format("20060102"), aprID.String())
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO sys_maker_checker_approvals (
				id, approval_no, site_code, action_type, target_order_id, amount_minor, currency,
				dest_hash, target_digest, auth_mode, maker_operator_id, maker_signed_at,
				status, expires_at, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DEV_DUAL_OPERATOR', ?, ?, 'PENDING_CHECKER', ?, 0, ?, ?, ?, ?)`,
			aprID, aprNo, target.SiteCode, target.ActionType, target.OrderID, target.AmountMinor, target.Currency,
			target.DestHash, targetDigestHex, op.ID, nowUTC, nowUTC.Add(24*time.Hour),
			op.ActorTag(), op.ActorTag(), nowUTC, nowUTC); err != nil {
			return BuybackOrder{}, false, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payout_legs SET pending_change_approval_id = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, aprID, op.ActorTag(), nowUTC, leg.ID); err != nil {
			return BuybackOrder{}, false, err
		}
		if err := tx.Commit(); err != nil {
			return BuybackOrder{}, false, err
		}
		out, err := r.GetOrderDetail(ctx, orderID)
		return out, false, err
	}

	// Second signature: [T0-1 Layer 5.2] Lock rail cover buckets if switching rails & enforce dual >= 110% Cover (P0-2 fix)
	if newAcc.Rail != leg.Rail {
		if !siteSolv.HasSufficientCover() {
			return BuybackOrder{}, false, ErrSolvencyGuardHold
		}
		fiatCover, err := lockOrInitRailCoverTx(ctx, tx, order.SiteCode, ledger.RailFiat, op.ActorTag(), nowUTC)
		if err != nil {
			return BuybackOrder{}, false, err
		}
		usdtCover, err := lockOrInitRailCoverTx(ctx, tx, order.SiteCode, ledger.RailCryptoUSDT, op.ActorTag(), nowUTC)
		if err != nil {
			return BuybackOrder{}, false, err
		}
		if leg.Rail == ledger.RailFiat && newAcc.Rail == ledger.RailCryptoUSDT {
			if fiatCover.CommittedLiabilityMicroUSD < leg.GrossMicroUSD {
				return BuybackOrder{}, false, solvency.ErrNegativeBucket
			}
			fiatCover.CommittedLiabilityMicroUSD -= leg.GrossMicroUSD
			usdtCover.CommittedLiabilityMicroUSD += leg.GrossMicroUSD
			if !usdtCover.HasSufficientCover() {
				return BuybackOrder{}, false, ErrSolvencyGuardHold
			}
		} else {
			if usdtCover.CommittedLiabilityMicroUSD < leg.GrossMicroUSD {
				return BuybackOrder{}, false, solvency.ErrNegativeBucket
			}
			usdtCover.CommittedLiabilityMicroUSD -= leg.GrossMicroUSD
			fiatCover.CommittedLiabilityMicroUSD += leg.GrossMicroUSD
			if !fiatCover.HasSufficientCover() {
				return BuybackOrder{}, false, ErrSolvencyGuardHold
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE br_rail_cover_buckets SET committed_liability_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ? WHERE site_code = ? AND rail = 'FIAT'`, fiatCover.CommittedLiabilityMicroUSD, op.ActorTag(), nowUTC, order.SiteCode); err != nil {
			return BuybackOrder{}, false, err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE br_rail_cover_buckets SET committed_liability_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ? WHERE site_code = ? AND rail = 'CRYPTO_USDT'`, usdtCover.CommittedLiabilityMicroUSD, op.ActorTag(), nowUTC, order.SiteCode); err != nil {
			return BuybackOrder{}, false, err
		}
	}

	// [T0-1 Layer 5.3] Lock sys_maker_checker_approvals(id)
	var makerID idgen.ID
	var storedDigest, aprStatus string
	var expiresAt time.Time
	if err := tx.QueryRowContext(ctx, `SELECT maker_operator_id, target_digest, status, expires_at FROM sys_maker_checker_approvals WHERE id = ? AND is_delete = 0 FOR UPDATE`, *leg.PendingChangeApprovalID).Scan(
		&makerID, &storedDigest, &aprStatus, &expiresAt); err != nil {
		return BuybackOrder{}, false, ErrInvalidOrderTransition
	}
	if makerID == op.ID {
		return BuybackOrder{}, false, ErrDistinctCoSignerRequired
	}
	if aprStatus != "PENDING_CHECKER" || nowUTC.After(expiresAt.UTC()) || storedDigest != targetDigestHex {
		return BuybackOrder{}, false, ErrInvalidOrderTransition
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE sys_maker_checker_approvals
		SET checker_operator_id = ?, checker_signed_at = ?, status = 'CONSUMED', consumed_at = ?, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'PENDING_CHECKER'`, op.ID, nowUTC, nowUTC, op.ActorTag(), nowUTC, *leg.PendingChangeApprovalID); err != nil {
		return BuybackOrder{}, false, err
	}

	// P1-2 fix: Reattribute 24h DEST_HASH velocity event to newAcc.DestHMAC so rerouting cannot evade 24h destination limits
	if newAcc.DestHMAC != leg.DestHMAC {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payout_velocity_events
			SET status = 'VOIDED', update_by = ?, updated_at = ?
			WHERE order_id = ? AND leg_id = ? AND lock_scope = 'DEST_HASH' AND status = 'ACTIVE'`,
			op.ActorTag(), nowUTC, order.ID, leg.ID); err != nil {
			return BuybackOrder{}, false, err
		}
		velID, err := newID()
		if err != nil {
			return BuybackOrder{}, false, err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO br_payout_velocity_events (
				id, lock_scope, subject_key, site_code, order_id, leg_id,
				gross_minor, gross_micro_usd, status, occurred_at,
				is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, 'DEST_HASH', ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, 0, ?, ?, ?, ?)`,
			velID, newAcc.DestHMAC, order.SiteCode, order.ID, leg.ID,
			leg.GrossMinor, leg.GrossMicroUSD, order.CreatedAt.UTC(),
			op.ActorTag(), op.ActorTag(), nowUTC, nowUTC); err != nil {
			return BuybackOrder{}, false, err
		}
	}

	var netArg any
	if newAcc.Network != "" {
		netArg = newAcc.Network
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_payout_legs
		SET rail = ?, payout_account_id = ?, channel_code = ?, network = ?, masked_label = ?, dest_hmac = ?, provider_token_ref = ?,
		    fee_minor = ?, net_minor = ?, wire_currency = ?, wire_amount_minor = ?,
		    status = 'READY_DISPATCH', last_failure_reason = '',
		    pending_new_account_id = NULL, pending_new_fee_minor = NULL, pending_new_net_minor = NULL,
		    pending_new_wire_currency = NULL, pending_new_wire_amount = NULL, pending_change_digest = NULL,
		    pending_user_confirmed_at = NULL, pending_change_approval_id = NULL,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`,
		string(newAcc.Rail), newAcc.ID, newAcc.ChannelCode, netArg, newAcc.MaskedLabel, newAcc.DestHMAC, newAcc.ProviderTokenRef,
		*leg.PendingNewFeeMinor, *leg.PendingNewNetMinor, leg.PendingNewWireCurrency, *leg.PendingNewWireAmount,
		op.ActorTag(), nowUTC, leg.ID); err != nil {
		return BuybackOrder{}, false, err
	}

	// Recompute order total_fee_minor & total_net_minor across all legs
	var sumFee, sumNet int64
	for i, l := range legs {
		if i == targetIdx {
			sumFee += *leg.PendingNewFeeMinor
			sumNet += *leg.PendingNewNetMinor
		} else {
			sumFee += l.FeeMinor
			sumNet += l.NetMinor
		}
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_buyback_orders SET total_fee_minor = ?, total_net_minor = ?, version = version + 1, update_by = ?, updated_at = ? WHERE id = ?`,
		sumFee, sumNet, op.ActorTag(), nowUTC, order.ID); err != nil {
		return BuybackOrder{}, false, err
	}

	if err := tx.Commit(); err != nil {
		return BuybackOrder{}, false, err
	}
	out, err := r.GetOrderDetail(ctx, orderID)
	return out, true, err
}
