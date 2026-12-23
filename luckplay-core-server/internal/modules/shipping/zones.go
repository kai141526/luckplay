package shipping

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"

	"luckplay-core-server/internal/modules/shipping/calculator"
	"luckplay-core-server/internal/platform/idgen"
)

var (
	reZoneCode   = regexp.MustCompile(`^[A-Z0-9_-]{2,32}$`)
	rePostalCode = regexp.MustCompile(`^[A-Za-z0-9 -]{2,16}$`)
)

func (s *Service) resolveWarehouseForSite(ctx context.Context, siteCode string, warehouseID idgen.ID) (idgen.ID, string, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	site, err := s.cfg.GetActiveSite(ctx, siteCode)
	if err != nil {
		return 0, "", ErrSiteUnavailable
	}
	if warehouseID != 0 {
		var mapped int
		err := s.db.QueryRowContext(ctx, `
			SELECT COUNT(1)
			FROM cnf_site_warehouses sw
			JOIN bd_warehouses w ON w.id = sw.warehouse_id
			WHERE sw.site_code = ? AND sw.warehouse_id = ? AND sw.is_enabled = 1 AND sw.is_delete = 0 AND w.is_enabled = 1 AND w.is_delete = 0`,
			siteCode, warehouseID).Scan(&mapped)
		if err != nil {
			return 0, "", err
		}
		if mapped == 0 {
			return 0, "", ErrWarehouseUnavailable
		}
		return warehouseID, site.Currency, nil
	}

	// Default mapped warehouse for this site
	var defWH idgen.ID
	err = s.db.QueryRowContext(ctx, `
		SELECT sw.warehouse_id
		FROM cnf_site_warehouses sw
		JOIN bd_warehouses w ON w.id = sw.warehouse_id
		WHERE sw.site_code = ? AND sw.is_enabled = 1 AND sw.is_delete = 0 AND w.is_enabled = 1 AND w.is_delete = 0
		ORDER BY sw.is_default DESC, sw.warehouse_id ASC
		LIMIT 1`, siteCode).Scan(&defWH)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return 0, "", ErrWarehouseUnavailable
		}
		return 0, "", err
	}
	return defWH, site.Currency, nil
}

func (s *Service) ListShippingZones(ctx context.Context, siteCode string, warehouseID idgen.ID, includeInactive bool) ([]ShippingZone, idgen.ID, string, error) {
	whID, cur, err := s.resolveWarehouseForSite(ctx, siteCode, warehouseID)
	if err != nil {
		return nil, 0, "", err
	}
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	query := `
		SELECT id, site_code, warehouse_id, zone_code, zone_name, zone_name_i18n,
		       postal_start, postal_end, box_slot_capacity, currency,
		       card_box_fee_minor, sealed_piece_fee_minor, insurance_rate_bps, insurance_min_minor,
		       gateway_fee_config_json, version, is_active, updated_at
		FROM cnf_shipping_zones
		WHERE site_code = ? AND warehouse_id = ? AND is_delete = 0`
	if !includeInactive {
		query += ` AND is_active = 1`
	}
	query += ` ORDER BY is_active DESC, postal_start ASC, id ASC`

	rows, err := s.db.QueryContext(ctx, query, siteCode, whID)
	if err != nil {
		return nil, 0, "", err
	}
	defer func() { _ = rows.Close() }()

	out := make([]ShippingZone, 0, 8)
	for rows.Next() {
		z, err := scanShippingZone(rows)
		if err != nil {
			return nil, 0, "", err
		}
		out = append(out, z)
	}
	return out, whID, cur, rows.Err()
}

func scanShippingZone(row interface{ Scan(...any) error }) (ShippingZone, error) {
	var z ShippingZone
	var i18nBytes, gwBytes []byte
	var boxFee, pieceFee sql.NullInt64
	var isAct uint8
	err := row.Scan(
		&z.ID, &z.SiteCode, &z.WarehouseID, &z.ZoneCode, &z.ZoneName, &i18nBytes,
		&z.PostalStart, &z.PostalEnd, &z.BoxSlotCapacity, &z.Currency,
		&boxFee, &pieceFee, &z.InsuranceRateBps, &z.InsuranceMinMinor,
		&gwBytes, &z.Version, &isAct, &z.UpdatedAt,
	)
	if err != nil {
		return ShippingZone{}, err
	}
	z.IsActive = isAct == 1
	z.UpdatedAt = z.UpdatedAt.UTC()
	if boxFee.Valid {
		v := boxFee.Int64
		z.CardBoxFeeMinor = &v
	}
	if pieceFee.Valid {
		v := pieceFee.Int64
		z.SealedPieceFeeMinor = &v
	}
	z.ZoneNameI18n = map[string]string{}
	if len(i18nBytes) > 0 {
		_ = json.Unmarshal(i18nBytes, &z.ZoneNameI18n)
	}
	if len(gwBytes) > 0 && string(gwBytes) != "null" {
		var gw calculator.GatewayFeeConfig
		if err := json.Unmarshal(gwBytes, &gw); err == nil {
			z.GatewayFeeConfig = &gw
		}
	}
	return z, nil
}

// SaveShippingZones atomically upserts/deletes shipping zone rows for a site+warehouse.
// Enforces:
// - Optimistic locking via expected_version on existing rows.
// - Leading-zero-preserving string postal ranges [postal_start, postal_end].
// - Strict zero-overlap SQL verification across all resulting active rows in (site_code, warehouse_id).
// - NULL preserved for unconfigured card_box_fee_minor / sealed_piece_fee_minor (never silently 0).
func (s *Service) SaveShippingZones(ctx context.Context, siteCode string, req SaveZonesRequest, actor string) ([]ShippingZone, error) {
	if len(req.Zones) == 0 {
		return nil, fmt.Errorf("%w: zones list is empty", ErrInvalidInput)
	}
	whID, currency, err := s.resolveWarehouseForSite(ctx, siteCode, req.WarehouseID)
	if err != nil {
		return nil, err
	}
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC()

	// Validate inputs up front
	for idx, it := range req.Zones {
		if it.Delete {
			if it.ID == 0 {
				return nil, fmt.Errorf("%w: row %d delete requires id", ErrInvalidInput, idx)
			}
			continue
		}
		zc := strings.ToUpper(strings.TrimSpace(it.ZoneCode))
		if !reZoneCode.MatchString(zc) {
			return nil, fmt.Errorf("%w: invalid zone_code %q", ErrInvalidInput, it.ZoneCode)
		}
		if strings.TrimSpace(it.ZoneName) == "" {
			return nil, fmt.Errorf("%w: zone_name is required for %s", ErrInvalidInput, zc)
		}
		pStart := strings.TrimSpace(it.PostalStart)
		pEnd := strings.TrimSpace(it.PostalEnd)
		if !rePostalCode.MatchString(pStart) || !rePostalCode.MatchString(pEnd) || pStart > pEnd {
			return nil, fmt.Errorf("%w: invalid postal range [%q, %q] for %s", ErrInvalidInput, pStart, pEnd, zc)
		}
		capSlots := it.BoxSlotCapacity
		if capSlots == 0 {
			capSlots = calculator.DefaultBoxSlotCapacity
		}
		if capSlots < 1 || capSlots > 100 {
			return nil, fmt.Errorf("%w: box_slot_capacity must be 1..100", ErrInvalidInput)
		}
		if it.CardBoxFeeMinor != nil && *it.CardBoxFeeMinor < 0 {
			return nil, fmt.Errorf("%w: negative card_box_fee_minor", ErrInvalidInput)
		}
		if it.SealedPieceFeeMinor != nil && *it.SealedPieceFeeMinor < 0 {
			return nil, fmt.Errorf("%w: negative sealed_piece_fee_minor", ErrInvalidInput)
		}
		if it.InsuranceRateBps > calculator.MaxInsuranceRateBps {
			return nil, fmt.Errorf("%w: insurance_rate_bps exceeds max %d", ErrInvalidInput, calculator.MaxInsuranceRateBps)
		}
		if it.InsuranceMinMinor < 0 {
			return nil, fmt.Errorf("%w: negative insurance_min_minor", ErrInvalidInput)
		}
		if it.GatewayFeeConfig != nil && (it.GatewayFeeConfig.FixedMinor < 0 || it.GatewayFeeConfig.RateBps > 2000) {
			return nil, fmt.Errorf("%w: invalid gateway_fee_config", ErrInvalidInput)
		}
	}

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	// P2-3 fix: Lock parent cnf_site_warehouses row FIRST to serialize concurrent inserts into an empty warehouse
	var whDummy int
	if err := tx.QueryRowContext(ctx, `
		SELECT 1 FROM cnf_site_warehouses
		WHERE site_code = ? AND warehouse_id = ? AND is_enabled = 1 AND is_delete = 0 FOR UPDATE`,
		siteCode, whID).Scan(&whDummy); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrWarehouseUnavailable
		}
		return nil, err
	}

	// Lock all existing rows for this (site_code, warehouse_id) in id ASC order (T0-1 Layer 2)
	existingRows, err := tx.QueryContext(ctx, `
		SELECT id, site_code, warehouse_id, zone_code, zone_name, zone_name_i18n,
		       postal_start, postal_end, box_slot_capacity, currency,
		       card_box_fee_minor, sealed_piece_fee_minor, insurance_rate_bps, insurance_min_minor,
		       gateway_fee_config_json, version, is_active, updated_at
		FROM cnf_shipping_zones
		WHERE site_code = ? AND warehouse_id = ? AND is_delete = 0
		ORDER BY id ASC FOR UPDATE`, siteCode, whID)
	if err != nil {
		return nil, err
	}
	existingByID := make(map[idgen.ID]ShippingZone)
	for existingRows.Next() {
		z, err := scanShippingZone(existingRows)
		if err != nil {
			_ = existingRows.Close()
			return nil, err
		}
		existingByID[z.ID] = z
	}
	_ = existingRows.Close()

	// Apply deletes / updates / inserts
	for _, it := range req.Zones {
		if it.Delete {
			ex, ok := existingByID[it.ID]
			if !ok {
				return nil, ErrZoneNotFound
			}
			if it.ExpectedVersion == 0 || ex.Version != it.ExpectedVersion {
				return nil, ErrZoneVersionConflict
			}
			res, err := tx.ExecContext(ctx, `
				UPDATE cnf_shipping_zones
				SET is_active = 0, is_delete = 1, version = version + 1, update_by = ?, updated_at = ?
				WHERE id = ? AND site_code = ? AND warehouse_id = ? AND version = ? AND is_delete = 0`,
				actor, now, it.ID, siteCode, whID, ex.Version)
			if err != nil {
				return nil, err
			}
			if n, _ := res.RowsAffected(); n != 1 {
				return nil, ErrZoneVersionConflict
			}
			continue
		}

		zc := strings.ToUpper(strings.TrimSpace(it.ZoneCode))
		zn := strings.TrimSpace(it.ZoneName)
		pStart := strings.TrimSpace(it.PostalStart)
		pEnd := strings.TrimSpace(it.PostalEnd)
		capSlots := it.BoxSlotCapacity
		if capSlots == 0 {
			capSlots = calculator.DefaultBoxSlotCapacity
		}
		i18nMap := it.ZoneNameI18n
		if i18nMap == nil {
			i18nMap = map[string]string{}
		}
		if strings.TrimSpace(i18nMap["en"]) == "" {
			i18nMap["en"] = zn
		}
		i18nJSON, err := json.Marshal(i18nMap)
		if err != nil {
			return nil, err
		}
		var gwArg any
		if it.GatewayFeeConfig != nil {
			b, err := json.Marshal(it.GatewayFeeConfig)
			if err != nil {
				return nil, err
			}
			gwArg = b
		}
		var boxArg, pieceArg any
		if it.CardBoxFeeMinor != nil {
			boxArg = *it.CardBoxFeeMinor
		}
		if it.SealedPieceFeeMinor != nil {
			pieceArg = *it.SealedPieceFeeMinor
		}
		isAct := 0
		if it.IsActive {
			isAct = 1
		}

		if it.ID != 0 {
			ex, ok := existingByID[it.ID]
			if !ok {
				return nil, ErrZoneNotFound
			}
			if it.ExpectedVersion == 0 || ex.Version != it.ExpectedVersion {
				return nil, ErrZoneVersionConflict
			}
			res, err := tx.ExecContext(ctx, `
				UPDATE cnf_shipping_zones
				SET zone_code = ?, zone_name = ?, zone_name_i18n = ?,
				    postal_start = ?, postal_end = ?, box_slot_capacity = ?, currency = ?,
				    card_box_fee_minor = ?, sealed_piece_fee_minor = ?,
				    insurance_rate_bps = ?, insurance_min_minor = ?, gateway_fee_config_json = ?,
				    is_active = ?, version = version + 1, update_by = ?, updated_at = ?
				WHERE id = ? AND site_code = ? AND warehouse_id = ? AND version = ? AND is_delete = 0`,
				zc, zn, i18nJSON, pStart, pEnd, capSlots, currency,
				boxArg, pieceArg, it.InsuranceRateBps, it.InsuranceMinMinor, gwArg,
				isAct, actor, now, it.ID, siteCode, whID, ex.Version)
			if err != nil {
				return nil, err
			}
			if n, _ := res.RowsAffected(); n != 1 {
				return nil, ErrZoneVersionConflict
			}
		} else {
			newID, err := s.idGen.NextID()
			if err != nil {
				return nil, err
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO cnf_shipping_zones (
					id, site_code, warehouse_id, zone_code, zone_name, zone_name_i18n,
					postal_start, postal_end, box_slot_capacity, currency,
					card_box_fee_minor, sealed_piece_fee_minor, insurance_rate_bps, insurance_min_minor,
					gateway_fee_config_json, version, is_active, is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?, ?, ?)`,
				newID, siteCode, whID, zc, zn, i18nJSON,
				pStart, pEnd, capSlots, currency,
				boxArg, pieceArg, it.InsuranceRateBps, it.InsuranceMinMinor,
				gwArg, isAct, actor, actor, now, now); err != nil {
				return nil, err
			}
		}
	}

	// Direct SQL zero-overlap verification on all active rows for (site_code, warehouse_id)
	var overlapCount int
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(1)
		FROM cnf_shipping_zones a
		JOIN cnf_shipping_zones b
		  ON a.site_code = b.site_code
		 AND a.warehouse_id = b.warehouse_id
		 AND a.id < b.id
		WHERE a.site_code = ? AND a.warehouse_id = ?
		  AND a.is_active = 1 AND a.is_delete = 0
		  AND b.is_active = 1 AND b.is_delete = 0
		  AND a.postal_start <= b.postal_end
		  AND b.postal_start <= a.postal_end`, siteCode, whID).Scan(&overlapCount); err != nil {
		return nil, err
	}
	if overlapCount > 0 {
		return nil, ErrPostalRangeOverlap
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	zones, _, _, err := s.ListShippingZones(ctx, siteCode, whID, true)
	return zones, err
}

// MatchTest tests postal matching and fee computation for Admin bottom test bar.
func (s *Service) MatchTest(ctx context.Context, siteCode string, req MatchTestRequest) (MatchTestResponse, error) {
	zones, whID, _, err := s.ListShippingZones(ctx, siteCode, req.WarehouseID, false)
	if err != nil {
		return MatchTestResponse{}, err
	}
	rules := make([]calculator.ZoneRule, len(zones))
	for i, z := range zones {
		rules[i] = z.ToCalcRule()
	}
	matchedRule, err := calculator.MatchUniqueZone(rules, req.PostalCode)
	if err != nil {
		var zu *calculator.ZoneUnavailableError
		if errors.As(err, &zu) {
			return MatchTestResponse{
				Matched: false,
				Reason:  zu.Reason,
				Message: zu.Message,
			}, nil
		}
		return MatchTestResponse{}, err
	}
	var matchedZone *ShippingZone
	for i := range zones {
		if zones[i].ID == matchedRule.ID {
			z := zones[i]
			matchedZone = &z
			break
		}
	}

	// Build synthetic items if caller specified slots/pieces/fmv
	items := make([]calculator.QuoteItemInput, 0, 2)
	fmv := req.FMVMinor
	if fmv <= 0 {
		fmv = 10000
	}
	if req.SlotUnits > 0 {
		items = append(items, calculator.QuoteItemInput{
			VaultItemID:    1,
			Version:        1,
			SiteCode:       strings.ToUpper(strings.TrimSpace(siteCode)),
			WarehouseID:    whID,
			BillingMode:    calculator.BillingModeSlotBox,
			SlotUnits:      req.SlotUnits,
			FrozenFMVMinor: fmv,
		})
	}
	if req.PieceUnits > 0 {
		pieceFMV := fmv
		if req.SlotUnits > 0 {
			pieceFMV = fmv
		}
		items = append(items, calculator.QuoteItemInput{
			VaultItemID:    2,
			Version:        1,
			SiteCode:       strings.ToUpper(strings.TrimSpace(siteCode)),
			WarehouseID:    whID,
			BillingMode:    calculator.BillingModePerPiece,
			PieceUnits:     req.PieceUnits,
			FrozenFMVMinor: pieceFMV,
		})
	}
	if len(items) == 0 {
		// Default sample: 1 graded slab (5 slots)
		items = append(items, calculator.QuoteItemInput{
			VaultItemID:    1,
			Version:        1,
			SiteCode:       strings.ToUpper(strings.TrimSpace(siteCode)),
			WarehouseID:    whID,
			BillingMode:    calculator.BillingModeSlotBox,
			SlotUnits:      5,
			FrozenFMVMinor: fmv,
		})
	}

	q, err := calculator.ComputeQuote(req.PostalCode, matchedRule, items, nil)
	if err != nil {
		var zu *calculator.ZoneUnavailableError
		if errors.As(err, &zu) {
			return MatchTestResponse{
				Matched: false,
				Zone:    matchedZone,
				Reason:  zu.Reason,
				Message: zu.Message,
			}, nil
		}
		return MatchTestResponse{}, err
	}
	return MatchTestResponse{
		Matched:           true,
		Zone:              matchedZone,
		BoxCount:          q.BoxCount,
		PieceCount:        q.PieceCount,
		BoxFeeMinor:       q.BoxFeeMinor,
		PieceFeeMinor:     q.PieceFeeMinor,
		InsuranceFeeMinor: q.InsuranceFeeMinor,
		GatewayFeeMinor:   q.GatewayFeeMinor,
		PayableFeeMinor:   q.PayableFeeMinor,
	}, nil
}

// Helper for deterministic postal overlap checking in unit tests or UI preflight.
func HasPostalOverlap(zones []ShippingZone) bool {
	active := make([]ShippingZone, 0, len(zones))
	for _, z := range zones {
		if z.IsActive {
			active = append(active, z)
		}
	}
	sort.Slice(active, func(i, j int) bool {
		if active[i].PostalStart != active[j].PostalStart {
			return active[i].PostalStart < active[j].PostalStart
		}
		return active[i].PostalEnd < active[j].PostalEnd
	})
	for i := 1; i < len(active); i++ {
		if active[i].PostalStart <= active[i-1].PostalEnd {
			return true
		}
	}
	return false
}
