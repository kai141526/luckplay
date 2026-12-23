package reporting

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/big"
	"strconv"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/eventbus"
	"luckplay-core-server/internal/platform/idgen"
)

// RegisterConsumers wires both S6.3 wide-table consumers onto the S6.1 event bus.
func (s *Service) RegisterConsumers(bus *eventbus.Bus) error {
	if bus == nil {
		return nil
	}
	if err := bus.RegisterConsumer(ConsumerSiteHourly, SiteHourlyEventTypes, s.HandleSiteHourlyEvent); err != nil {
		return err
	}
	if err := bus.RegisterConsumer(ConsumerPackHourly, PackHourlyEventTypes, s.HandlePackHourlyEvent); err != nil {
		return err
	}
	return nil
}

// BackfillHistorical idempotently backfills ONLY historical dispatched outbox events
// that have NOT yet been applied in rpt_applied_events (safe against ArchiveSucceededDeliveries cleanup).
func (s *Service) BackfillHistorical(ctx context.Context, bus *eventbus.Bus) (int64, error) {
	if bus == nil || s.db == nil {
		return 0, nil
	}
	n1, err := s.backfillUnappliedForConsumer(ctx, bus, ConsumerSiteHourly, SiteHourlyEventTypes)
	if err != nil {
		return n1, err
	}
	n2, err := s.backfillUnappliedForConsumer(ctx, bus, ConsumerPackHourly, PackHourlyEventTypes)
	return n1 + n2, err
}

func (s *Service) backfillUnappliedForConsumer(ctx context.Context, bus *eventbus.Bus, consumerName string, eventTypes []string) (int64, error) {
	placeholders := make([]string, len(eventTypes))
	args := make([]any, 0, len(eventTypes)+1)
	args = append(args, consumerName)
	for i, et := range eventTypes {
		placeholders[i] = "?"
		args = append(args, et)
	}
	var minOcc, maxOcc sql.NullTime
	query := fmt.Sprintf(`
		SELECT MIN(e.occurred_at), MAX(e.occurred_at)
		FROM br_outbox_events e
		LEFT JOIN rpt_applied_events a ON a.consumer_name = ? AND a.event_id = e.id
		WHERE e.dispatched_at IS NOT NULL
		  AND e.is_delete = 0
		  AND e.event_type IN (%s)
		  AND a.event_id IS NULL`, strings.Join(placeholders, ","))
	if err := s.db.QueryRowContext(ctx, query, args...).Scan(&minOcc, &maxOcc); err != nil {
		return 0, err
	}
	if !minOcc.Valid || !maxOcc.Valid {
		return 0, nil
	}
	return bus.BackfillConsumer(ctx, consumerName, eventTypes, minOcc.Time.UTC(), maxOcc.Time.UTC())
}

func truncateUTCHour(t time.Time) time.Time {
	return t.UTC().Truncate(time.Hour)
}

// HandleSiteHourlyEvent idempotently projects all 6 core domain events into rpt_site_stats_hourly.
func (s *Service) HandleSiteHourlyEvent(ctx context.Context, ev eventbus.Event) error {
	if s.db == nil {
		return nil
	}
	siteCode := strings.ToUpper(strings.TrimSpace(ev.SiteCode))
	if siteCode == "" {
		return nil
	}

	var cur string
	var delta SiteStatsTotals
	var err error

	switch ev.EventType {
	case "TOPUP_SETTLED":
		cur, delta, err = s.extractTopupDelta(ev)
	case "PACK_DRAWN":
		var packDelta packDrawMetrics
		packDelta, err = s.extractPackDrawnMetrics(ctx, ev)
		if err == nil {
			cur = packDelta.currency
			delta = SiteStatsTotals{
				DrawOrderCount:      1,
				DrawPackQty:         packDelta.drawQty,
				DrawPaidMinor:       packDelta.paidMinor,
				DrawFreeMinor:       packDelta.freeMinor,
				DrawFreeLockedMinor: packDelta.freeLockedMinor,
				DrawGrossMinor:      packDelta.grossMinor,
				DrawGrossMicroUSD:   packDelta.grossMicroUSD,
				DrawFMVOutMinor:     packDelta.fmvOutMinor,
			}
		}
	case "BUYBACK_SOLD":
		cur, delta, err = s.extractSellbackDelta(ev)
	case "CASHOUT_PAID":
		cur, delta, err = s.extractCashoutDelta(ctx, ev)
	case "PARCEL_SHIPPED":
		cur, delta, err = s.extractParcelShippedDelta(ctx, siteCode, ev)
	case "SHORTAGE_COMPENSATED":
		cur, delta, err = s.extractShortageDelta(ctx, siteCode, ev)
	default:
		return nil
	}
	if err != nil {
		return err
	}
	cur = strings.ToUpper(strings.TrimSpace(cur))
	if cur == "" {
		cur, err = s.lookupSiteCurrency(ctx, siteCode)
		if err != nil {
			return err
		}
	}
	if len(cur) != 3 {
		return fmt.Errorf("reporting: invalid currency %q for event %s (%s)", cur, ev.ID.String(), ev.EventType)
	}

	bizHour := truncateUTCHour(ev.OccurredAt)
	now := s.clock().UTC().Truncate(time.Microsecond)

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	applied, err := markEventAppliedTx(ctx, tx, ConsumerSiteHourly, ev.ID, siteCode, ev.EventType, now)
	if err != nil {
		return err
	}
	if !applied {
		return tx.Commit()
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO rpt_site_stats_hourly (
			site_code, biz_hour_utc, currency,
			topup_count, topup_fiat_minor, topup_crypto_minor, topup_total_minor, topup_total_micro_usd,
			draw_order_count, draw_pack_qty, draw_paid_minor, draw_free_minor, draw_free_locked_minor,
			draw_gross_minor, draw_gross_micro_usd, draw_fmv_out_minor,
			sellback_count, sellback_paid_minor, sellback_free_minor, sellback_free_locked_minor,
			cashout_count, cashout_fiat_minor, cashout_crypto_minor, cashout_gross_minor, cashout_fee_minor,
			cashout_net_minor, cashout_net_micro_usd,
			ship_parcel_count, ship_fee_collected_minor, ship_insurance_reserve_minor,
			ship_cogs_micro_usd, ship_3pl_cost_micro_usd, shortage_comp_micro_usd,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (
			?, ?, ?,
			?, ?, ?, ?, ?,
			?, ?, ?, ?, ?,
			?, ?, ?,
			?, ?, ?, ?,
			?, ?, ?, ?, ?,
			?, ?,
			?, ?, ?,
			?, ?, ?,
			0, ?, ?, ?, ?
		)
		ON DUPLICATE KEY UPDATE
			topup_count                  = topup_count                  + VALUES(topup_count),
			topup_fiat_minor             = topup_fiat_minor             + VALUES(topup_fiat_minor),
			topup_crypto_minor           = topup_crypto_minor           + VALUES(topup_crypto_minor),
			topup_total_minor            = topup_total_minor            + VALUES(topup_total_minor),
			topup_total_micro_usd        = topup_total_micro_usd        + VALUES(topup_total_micro_usd),
			draw_order_count             = draw_order_count             + VALUES(draw_order_count),
			draw_pack_qty                = draw_pack_qty                + VALUES(draw_pack_qty),
			draw_paid_minor              = draw_paid_minor              + VALUES(draw_paid_minor),
			draw_free_minor              = draw_free_minor              + VALUES(draw_free_minor),
			draw_free_locked_minor       = draw_free_locked_minor       + VALUES(draw_free_locked_minor),
			draw_gross_minor             = draw_gross_minor             + VALUES(draw_gross_minor),
			draw_gross_micro_usd         = draw_gross_micro_usd         + VALUES(draw_gross_micro_usd),
			draw_fmv_out_minor           = draw_fmv_out_minor           + VALUES(draw_fmv_out_minor),
			sellback_count               = sellback_count               + VALUES(sellback_count),
			sellback_paid_minor          = sellback_paid_minor          + VALUES(sellback_paid_minor),
			sellback_free_minor          = sellback_free_minor          + VALUES(sellback_free_minor),
			sellback_free_locked_minor   = sellback_free_locked_minor   + VALUES(sellback_free_locked_minor),
			cashout_count                = cashout_count                + VALUES(cashout_count),
			cashout_fiat_minor           = cashout_fiat_minor           + VALUES(cashout_fiat_minor),
			cashout_crypto_minor         = cashout_crypto_minor         + VALUES(cashout_crypto_minor),
			cashout_gross_minor          = cashout_gross_minor          + VALUES(cashout_gross_minor),
			cashout_fee_minor            = cashout_fee_minor            + VALUES(cashout_fee_minor),
			cashout_net_minor            = cashout_net_minor            + VALUES(cashout_net_minor),
			cashout_net_micro_usd        = cashout_net_micro_usd        + VALUES(cashout_net_micro_usd),
			ship_parcel_count            = ship_parcel_count            + VALUES(ship_parcel_count),
			ship_fee_collected_minor     = ship_fee_collected_minor     + VALUES(ship_fee_collected_minor),
			ship_insurance_reserve_minor = ship_insurance_reserve_minor + VALUES(ship_insurance_reserve_minor),
			ship_cogs_micro_usd          = ship_cogs_micro_usd          + VALUES(ship_cogs_micro_usd),
			ship_3pl_cost_micro_usd      = ship_3pl_cost_micro_usd      + VALUES(ship_3pl_cost_micro_usd),
			shortage_comp_micro_usd      = shortage_comp_micro_usd      + VALUES(shortage_comp_micro_usd),
			update_by                    = VALUES(update_by),
			updated_at                   = VALUES(updated_at)`,
		siteCode, bizHour, cur,
		delta.TopupCount, delta.TopupFiatMinor, delta.TopupCryptoMinor, delta.TopupTotalMinor, delta.TopupTotalMicroUSD,
		delta.DrawOrderCount, delta.DrawPackQty, delta.DrawPaidMinor, delta.DrawFreeMinor, delta.DrawFreeLockedMinor,
		delta.DrawGrossMinor, delta.DrawGrossMicroUSD, delta.DrawFMVOutMinor,
		delta.SellbackCount, delta.SellbackPaidMinor, delta.SellbackFreeMinor, delta.SellbackFreeLockedMinor,
		delta.CashoutCount, delta.CashoutFiatMinor, delta.CashoutCryptoMinor, delta.CashoutGrossMinor, delta.CashoutFeeMinor,
		delta.CashoutNetMinor, delta.CashoutNetMicroUSD,
		delta.ShipParcelCount, delta.ShipFeeCollectedMinor, delta.ShipInsuranceReserveMinor,
		delta.ShipCOGSMicroUSD, delta.Ship3PLCostMicroUSD, delta.ShortageCompMicroUSD,
		ActorReporting, ActorReporting, now, now,
	)
	if err != nil {
		return err
	}
	return tx.Commit()
}

// HandlePackHourlyEvent idempotently projects PACK_DRAWN events into rpt_pack_stats_hourly.
func (s *Service) HandlePackHourlyEvent(ctx context.Context, ev eventbus.Event) error {
	if s.db == nil || ev.EventType != "PACK_DRAWN" {
		return nil
	}
	siteCode := strings.ToUpper(strings.TrimSpace(ev.SiteCode))
	if siteCode == "" {
		return nil
	}

	m, err := s.extractPackDrawnMetrics(ctx, ev)
	if err != nil {
		return err
	}
	if m.packID == 0 {
		return fmt.Errorf("reporting: missing pack_id for PACK_DRAWN event %s", ev.ID.String())
	}
	cur := strings.ToUpper(strings.TrimSpace(m.currency))
	if cur == "" {
		cur, err = s.lookupSiteCurrency(ctx, siteCode)
		if err != nil {
			return err
		}
	}

	bizHour := truncateUTCHour(ev.OccurredAt)
	now := s.clock().UTC().Truncate(time.Microsecond)

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	applied, err := markEventAppliedTx(ctx, tx, ConsumerPackHourly, ev.ID, siteCode, ev.EventType, now)
	if err != nil {
		return err
	}
	if !applied {
		return tx.Commit()
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO rpt_pack_stats_hourly (
			site_code, biz_hour_utc, pack_id, currency, pack_code, pack_display_name,
			draw_order_count, draw_qty, paid_sales_minor, free_sales_minor, free_locked_sales_minor,
			gross_sales_minor, gross_sales_micro_usd, fmv_granted_minor, theo_cost_micro_usd,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (
			?, ?, ?, ?, ?, ?,
			1, ?, ?, ?, ?,
			?, ?, ?, ?,
			0, ?, ?, ?, ?
		)
		ON DUPLICATE KEY UPDATE
			pack_code               = IF(VALUES(pack_code) <> '', VALUES(pack_code), pack_code),
			pack_display_name       = IF(VALUES(pack_display_name) <> '', VALUES(pack_display_name), pack_display_name),
			draw_order_count        = draw_order_count        + VALUES(draw_order_count),
			draw_qty                = draw_qty                + VALUES(draw_qty),
			paid_sales_minor        = paid_sales_minor        + VALUES(paid_sales_minor),
			free_sales_minor        = free_sales_minor        + VALUES(free_sales_minor),
			free_locked_sales_minor = free_locked_sales_minor + VALUES(free_locked_sales_minor),
			gross_sales_minor       = gross_sales_minor       + VALUES(gross_sales_minor),
			gross_sales_micro_usd   = gross_sales_micro_usd   + VALUES(gross_sales_micro_usd),
			fmv_granted_minor       = fmv_granted_minor       + VALUES(fmv_granted_minor),
			theo_cost_micro_usd     = theo_cost_micro_usd     + VALUES(theo_cost_micro_usd),
			update_by               = VALUES(update_by),
			updated_at              = VALUES(updated_at)`,
		siteCode, bizHour, m.packID, cur, eventbus.TruncateUTF8(m.packCode, 64), eventbus.TruncateUTF8(m.packDisplayName, 128),
		m.drawQty, m.paidMinor, m.freeMinor, m.freeLockedMinor,
		m.grossMinor, m.grossMicroUSD, m.fmvOutMinor, m.theoCostMicroUSD,
		ActorReporting, ActorReporting, now, now,
	)
	if err != nil {
		return err
	}
	return tx.Commit()
}

func markEventAppliedTx(ctx context.Context, tx *sql.Tx, consumerName string, eventID idgen.ID, siteCode, eventType string, now time.Time) (bool, error) {
	res, err := tx.ExecContext(ctx, `
		INSERT IGNORE INTO rpt_applied_events (
			consumer_name, event_id, site_code, event_type, applied_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		consumerName, eventID, siteCode, eventType, now, ActorReporting, ActorReporting, now, now,
	)
	if err != nil {
		return false, err
	}
	aff, err := res.RowsAffected()
	if err != nil {
		return false, err
	}
	return aff == 1, nil
}

// =========================================================================
// Event payload parsers with zero-scan PK fallback for historical backfill
// =========================================================================

type topupPayload struct {
	Rail              string `json:"rail"`
	CreditCurrency    string `json:"credit_currency"`
	CreditAmountMinor uint64 `json:"credit_amount_minor"`
	FrozenMicroUSD    uint64 `json:"frozen_micro_usd"`
}

func (s *Service) extractTopupDelta(ev eventbus.Event) (string, SiteStatsTotals, error) {
	var p topupPayload
	if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
		return "", SiteStatsTotals{}, err
	}
	d := SiteStatsTotals{
		TopupCount:         1,
		TopupTotalMinor:    p.CreditAmountMinor,
		TopupTotalMicroUSD: p.FrozenMicroUSD,
	}
	if strings.EqualFold(strings.TrimSpace(p.Rail), "CRYPTO_USDT") {
		d.TopupCryptoMinor = p.CreditAmountMinor
	} else {
		d.TopupFiatMinor = p.CreditAmountMinor
	}
	return p.CreditCurrency, d, nil
}

type packDrawPayloadItem struct {
	FrozenFMVMinor uint64 `json:"frozen_fmv_minor"`
}

type packDrawPayload struct {
	DrawOrderID          string                `json:"draw_order_id"`
	PackID               string                `json:"pack_id"`
	PackCode             string                `json:"pack_code"`
	PackDisplayName      string                `json:"pack_display_name"`
	Quantity             uint64                `json:"quantity"`
	Currency             string                `json:"currency"`
	TotalPriceMinor      uint64                `json:"total_price_minor"`
	TotalPriceMicroUSD   uint64                `json:"total_price_micro_usd"`
	PaidDebitMinor       uint64                `json:"paid_debit_minor"`
	FreeDebitMinor       uint64                `json:"free_debit_minor"`
	FreeLockedDebitMinor uint64                `json:"free_locked_debit_minor"`
	TotalFMVMinor        uint64                `json:"total_fmv_minor"`
	TheoCostMicroUSD     uint64                `json:"theo_cost_micro_usd"`
	Items                []packDrawPayloadItem `json:"items"`
}

type packDrawMetrics struct {
	packID           idgen.ID
	packCode         string
	packDisplayName  string
	currency         string
	drawQty          uint64
	paidMinor        uint64
	freeMinor        uint64
	freeLockedMinor  uint64
	grossMinor       uint64
	grossMicroUSD    uint64
	fmvOutMinor      uint64
	theoCostMicroUSD uint64
}

func (s *Service) extractPackDrawnMetrics(ctx context.Context, ev eventbus.Event) (packDrawMetrics, error) {
	var p packDrawPayload
	if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
		return packDrawMetrics{}, err
	}
	packID, _ := parseUintID(p.PackID)
	fmvOut := p.TotalFMVMinor
	if fmvOut == 0 && len(p.Items) > 0 {
		for _, it := range p.Items {
			fmvOut += it.FrozenFMVMinor
		}
	}
	m := packDrawMetrics{
		packID:           packID,
		packCode:         strings.TrimSpace(p.PackCode),
		packDisplayName:  strings.TrimSpace(p.PackDisplayName),
		currency:         strings.TrimSpace(p.Currency),
		drawQty:          p.Quantity,
		paidMinor:        p.PaidDebitMinor,
		freeMinor:        p.FreeDebitMinor,
		freeLockedMinor:  p.FreeLockedDebitMinor,
		grossMinor:       p.TotalPriceMinor,
		grossMicroUSD:    p.TotalPriceMicroUSD,
		fmvOutMinor:      fmvOut,
		theoCostMicroUSD: p.TheoCostMicroUSD,
	}

	// Historical Backfill single-PK fallback when legacy PACK_DRAWN lacks bucket split or micro_usd
	needsOrderLookup := (m.grossMinor > 0 && (m.paidMinor+m.freeMinor+m.freeLockedMinor) == 0) ||
		m.packDisplayName == "" ||
		(m.grossMinor > 0 && m.grossMicroUSD == 0)
	orderIDStr := strings.TrimSpace(p.DrawOrderID)
	if orderIDStr == "" {
		orderIDStr = strings.TrimSpace(ev.AggregateID)
	}
	orderID, _ := parseUintID(orderIDStr)

	if needsOrderLookup && orderID > 0 {
		var dbPackID idgen.ID
		var dbCode, dbName, dbCur string
		var dbQty, dbTotal, dbMicro, dbPaid, dbFree, dbLocked uint64
		err := s.db.QueryRowContext(ctx, `
			SELECT pack_id, pack_code, pack_display_name, currency, quantity,
			       total_price_minor, total_price_micro_usd, paid_debit_minor, free_debit_minor, free_locked_debit_minor
			FROM br_pack_draw_orders
			WHERE id = ? AND is_delete = 0`, orderID).Scan(
			&dbPackID, &dbCode, &dbName, &dbCur, &dbQty,
			&dbTotal, &dbMicro, &dbPaid, &dbFree, &dbLocked,
		)
		if err == nil {
			if m.packID == 0 {
				m.packID = dbPackID
			}
			if m.packCode == "" {
				m.packCode = dbCode
			}
			if m.packDisplayName == "" {
				m.packDisplayName = dbName
			}
			if m.currency == "" {
				m.currency = dbCur
			}
			if m.drawQty == 0 {
				m.drawQty = dbQty
			}
			if m.grossMinor == 0 {
				m.grossMinor = dbTotal
			}
			if m.grossMicroUSD == 0 {
				m.grossMicroUSD = dbMicro
			}
			if m.paidMinor+m.freeMinor+m.freeLockedMinor == 0 {
				m.paidMinor = dbPaid
				m.freeMinor = dbFree
				m.freeLockedMinor = dbLocked
			}
		} else if !errors.Is(err, sql.ErrNoRows) {
			return packDrawMetrics{}, err
		}
	}

	if m.theoCostMicroUSD == 0 && orderID > 0 {
		var sumTheo sql.NullInt64
		var sumFMV sql.NullInt64
		err := s.db.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(GREATEST(compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd)), 0),
			       COALESCE(SUM(frozen_fmv_minor), 0)
			FROM br_vault_items
			WHERE source_draw_id = ? AND is_delete = 0`, orderID).Scan(&sumTheo, &sumFMV)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return packDrawMetrics{}, err
		}
		if err == nil {
			if sumTheo.Valid && sumTheo.Int64 > 0 {
				m.theoCostMicroUSD = uint64(sumTheo.Int64)
			}
			if m.fmvOutMinor == 0 && sumFMV.Valid && sumFMV.Int64 > 0 {
				m.fmvOutMinor = uint64(sumFMV.Int64)
			}
		}
	}

	return m, nil
}

type sellbackPayload struct {
	Currency              string `json:"currency"`
	PaidCreditMinor       uint64 `json:"paid_credit_minor"`
	FreeCreditMinor       uint64 `json:"free_credit_minor"`
	FreeLockedCreditMinor uint64 `json:"free_locked_credit_minor"`
}

func (s *Service) extractSellbackDelta(ev eventbus.Event) (string, SiteStatsTotals, error) {
	var p sellbackPayload
	if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
		return "", SiteStatsTotals{}, err
	}
	return p.Currency, SiteStatsTotals{
		SellbackCount:           1,
		SellbackPaidMinor:       p.PaidCreditMinor,
		SellbackFreeMinor:       p.FreeCreditMinor,
		SellbackFreeLockedMinor: p.FreeLockedCreditMinor,
	}, nil
}

type cashoutPayload struct {
	OrderID          string `json:"order_id"`
	Currency         string `json:"currency"`
	GrossMinor       uint64 `json:"gross_minor"`
	GrossMicroUSD    uint64 `json:"gross_micro_usd"`
	FiatGrossMinor   uint64 `json:"fiat_gross_minor"`
	CryptoGrossMinor uint64 `json:"crypto_gross_minor"`
	TotalFeeMinor    uint64 `json:"total_fee_minor"`
	TotalNetMinor    uint64 `json:"total_net_minor"`
	TotalNetMicroUSD uint64 `json:"total_net_micro_usd"`
	PayableID        string `json:"payable_id"`
}

func (s *Service) extractCashoutDelta(ctx context.Context, ev eventbus.Event) (string, SiteStatsTotals, error) {
	var p cashoutPayload
	if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
		return "", SiteStatsTotals{}, err
	}
	fiatGross := p.FiatGrossMinor
	cryptoGross := p.CryptoGrossMinor
	netMicro := p.TotalNetMicroUSD

	orderIDStr := strings.TrimSpace(p.OrderID)
	if orderIDStr == "" {
		orderIDStr = strings.TrimSpace(ev.AggregateID)
	}
	orderID, _ := parseUintID(orderIDStr)

	// Historical Backfill single-PK fallback when legacy CASHOUT_PAID lacks per-rail gross split
	if fiatGross == 0 && cryptoGross == 0 && p.GrossMinor > 0 && orderID > 0 {
		rows, err := s.db.QueryContext(ctx, `
			SELECT rail, gross_minor FROM br_payout_legs
			WHERE order_id = ? AND status = 'COMPLETED' AND is_delete = 0`, orderID)
		if err != nil {
			return "", SiteStatsTotals{}, err
		}
		for rows.Next() {
			var rail string
			var g uint64
			if scanErr := rows.Scan(&rail, &g); scanErr != nil {
				_ = rows.Close()
				return "", SiteStatsTotals{}, scanErr
			}
			if strings.EqualFold(rail, "CRYPTO_USDT") {
				cryptoGross += g
			} else {
				fiatGross += g
			}
		}
		if err := rows.Err(); err != nil {
			_ = rows.Close()
			return "", SiteStatsTotals{}, err
		}
		_ = rows.Close()
	}
	if netMicro == 0 && p.TotalNetMinor > 0 && p.GrossMinor > 0 && p.GrossMicroUSD > 0 {
		num := new(big.Int).Mul(new(big.Int).SetUint64(p.TotalNetMinor), new(big.Int).SetUint64(p.GrossMicroUSD))
		netMicro = new(big.Int).Quo(num, new(big.Int).SetUint64(p.GrossMinor)).Uint64()
	}

	// Note: even when payable_id > 0 (shortage cash payout), we ONLY record cash outflow columns here
	// and NEVER touch shortage_comp_micro_usd so SHORTAGE_COMPENSATED is never double-counted.
	return p.Currency, SiteStatsTotals{
		CashoutCount:       1,
		CashoutFiatMinor:   fiatGross,
		CashoutCryptoMinor: cryptoGross,
		CashoutGrossMinor:  p.GrossMinor,
		CashoutFeeMinor:    p.TotalFeeMinor,
		CashoutNetMinor:    p.TotalNetMinor,
		CashoutNetMicroUSD: netMicro,
	}, nil
}

type parcelShippedPayload struct {
	ParcelID                  string `json:"parcel_id"`
	ParcelRef                 string `json:"parcel_ref"`
	Currency                  string `json:"currency"`
	ShipFeeCollectedMinor     uint64 `json:"ship_fee_collected_minor"`
	ShipInsuranceReserveMinor uint64 `json:"ship_insurance_reserve_minor"`
	ShipCOGSMicroUSD          uint64 `json:"ship_cogs_micro_usd"`
	Ship3PLCostMicroUSD       uint64 `json:"ship_3pl_cost_micro_usd"`
	ActualCarrierCostMinor    uint64 `json:"actual_carrier_cost_minor"`
	CarrierCostCurrency       string `json:"carrier_cost_currency"`
}

func (s *Service) extractParcelShippedDelta(ctx context.Context, siteCode string, ev eventbus.Event) (string, SiteStatsTotals, error) {
	var p parcelShippedPayload
	if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
		return "", SiteStatsTotals{}, err
	}
	cur := strings.TrimSpace(p.Currency)
	feeCollected := p.ShipFeeCollectedMinor
	insReserve := p.ShipInsuranceReserveMinor
	cogsMicro := p.ShipCOGSMicroUSD
	cost3PLMicro := p.Ship3PLCostMicroUSD
	actualCarrierMinor := p.ActualCarrierCostMinor
	carrierCur := strings.TrimSpace(p.CarrierCostCurrency)

	parcelID, _ := parseUintID(p.ParcelID)

	// Historical Backfill single-PK fallback when legacy PARCEL_SHIPPED lacks enriched fee/COGS fields
	if cur == "" {
		var row *sql.Row
		if parcelID > 0 {
			row = s.db.QueryRowContext(ctx, `
				SELECT id, currency, box_fee_minor, piece_fee_minor, voucher_discount_minor,
				       insurance_fee_minor, refunded_freight_minor, refunded_insurance_minor,
				       COALESCE(actual_carrier_cost_minor, 0), COALESCE(carrier_cost_currency, '')
				FROM br_shipment_parcels WHERE id = ? AND is_delete = 0`, parcelID)
		} else {
			ref := strings.TrimSpace(p.ParcelRef)
			if ref == "" {
				ref = strings.TrimSpace(ev.AggregateID)
			}
			row = s.db.QueryRowContext(ctx, `
				SELECT id, currency, box_fee_minor, piece_fee_minor, voucher_discount_minor,
				       insurance_fee_minor, refunded_freight_minor, refunded_insurance_minor,
				       COALESCE(actual_carrier_cost_minor, 0), COALESCE(carrier_cost_currency, '')
				FROM br_shipment_parcels WHERE parcel_ref = ? AND is_delete = 0`, ref)
		}
		var dbID idgen.ID
		var dbCur, dbCCur string
		var dbBox, dbPiece, dbVoucher, dbIns, dbRefFr, dbRefIns, dbCarrier int64
		if err := row.Scan(&dbID, &dbCur, &dbBox, &dbPiece, &dbVoucher, &dbIns, &dbRefFr, &dbRefIns, &dbCarrier, &dbCCur); err == nil {
			parcelID = dbID
			cur = dbCur
			netFr := dbBox + dbPiece - dbVoucher - dbRefFr
			if netFr < 0 {
				netFr = 0
			}
			netIns := dbIns - dbRefIns
			if netIns < 0 {
				netIns = 0
			}
			feeCollected = uint64(netFr)
			insReserve = uint64(netIns)
			if actualCarrierMinor == 0 && dbCarrier > 0 {
				actualCarrierMinor = uint64(dbCarrier)
			}
			if carrierCur == "" {
				carrierCur = dbCCur
			}
		} else if !errors.Is(err, sql.ErrNoRows) {
			return "", SiteStatsTotals{}, err
		}
	}

	if cogsMicro == 0 && parcelID > 0 {
		var sumCOGS sql.NullInt64
		err := s.db.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(GREATEST(v.compiled_max_cash_micro_usd, v.out_of_stock_comp_micro_usd)), 0)
			FROM br_shipment_parcel_items pi
			INNER JOIN br_vault_items v ON v.id = pi.vault_item_id
			WHERE pi.parcel_id = ? AND pi.item_active = 1 AND pi.is_delete = 0`, parcelID).Scan(&sumCOGS)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return "", SiteStatsTotals{}, err
		}
		if err == nil && sumCOGS.Valid && sumCOGS.Int64 > 0 {
			cogsMicro = uint64(sumCOGS.Int64)
		}
	}

	if cost3PLMicro == 0 && actualCarrierMinor > 0 {
		if strings.EqualFold(carrierCur, "USD") {
			cost3PLMicro = actualCarrierMinor * 10000
		} else if strings.EqualFold(carrierCur, cur) {
			var decimals uint8
			if err := s.db.QueryRowContext(ctx, `SELECT display_decimals FROM cnf_sites WHERE site_code = ? AND is_delete = 0`, siteCode).Scan(&decimals); err != nil {
				if !errors.Is(err, sql.ErrNoRows) {
					return "", SiteStatsTotals{}, err
				}
			} else {
				var sellMicro int64
				err := s.db.QueryRowContext(ctx, `
					SELECT sell_rate_micro FROM cnf_fx_rate_versions
					WHERE site_code = ? AND is_delete = 0 AND effective_at <= ?
					ORDER BY effective_at DESC, version DESC LIMIT 1`, siteCode, ev.OccurredAt.UTC()).Scan(&sellMicro)
				if err != nil && !errors.Is(err, sql.ErrNoRows) {
					return "", SiteStatsTotals{}, err
				}
				if err == nil && sellMicro > 0 {
					pow10 := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(decimals)), nil)
					num := new(big.Int).Mul(new(big.Int).SetUint64(actualCarrierMinor), big.NewInt(1_000_000_000_000))
					den := new(big.Int).Mul(big.NewInt(sellMicro), pow10)
					cost3PLMicro = new(big.Int).Quo(num, den).Uint64()
				}
			}
		} else if carrierCur != "" {
			log.Printf("[reporting] PARCEL_SHIPPED event %s uses third-party carrier_cost_currency=%s (site=%s cur=%s); leaving ship_3pl_cost_micro_usd=0",
				ev.ID.String(), carrierCur, siteCode, cur)
		}
	}

	return cur, SiteStatsTotals{
		ShipParcelCount:           1,
		ShipFeeCollectedMinor:     feeCollected,
		ShipInsuranceReserveMinor: insReserve,
		ShipCOGSMicroUSD:          cogsMicro,
		Ship3PLCostMicroUSD:       cost3PLMicro,
	}, nil
}

type shortagePayload struct {
	Currency       string `json:"currency"`
	Choice         string `json:"choice"`
	AmountMicroUSD uint64 `json:"amount_micro_usd"`
}

func (s *Service) extractShortageDelta(ctx context.Context, siteCode string, ev eventbus.Event) (string, SiteStatsTotals, error) {
	var p shortagePayload
	if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
		return "", SiteStatsTotals{}, err
	}
	var compMicro uint64
	// REPLACEMENT replaces the card in-kind without cash/credit compensation loss
	if !strings.EqualFold(strings.TrimSpace(p.Choice), "REPLACEMENT") {
		compMicro = p.AmountMicroUSD
	}
	cur := strings.TrimSpace(p.Currency)
	if cur == "" {
		var err error
		cur, err = s.lookupSiteCurrency(ctx, siteCode)
		if err != nil {
			return "", SiteStatsTotals{}, err
		}
	}
	return cur, SiteStatsTotals{
		ShortageCompMicroUSD: compMicro,
	}, nil
}

func (s *Service) lookupSiteCurrency(ctx context.Context, siteCode string) (string, error) {
	var cur string
	err := s.db.QueryRowContext(ctx, `SELECT currency FROM cnf_sites WHERE site_code = ? AND is_delete = 0`, siteCode).Scan(&cur)
	if err != nil {
		return "", err
	}
	return strings.ToUpper(strings.TrimSpace(cur)), nil
}

func parseUintID(raw string) (idgen.ID, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return 0, nil
	}
	v, err := strconv.ParseUint(s, 10, 64)
	if err != nil {
		return 0, err
	}
	return idgen.ID(v), nil
}
