package packstudio

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/margin"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

// StrategyACutoverOutcome reports the result of an automated S8.2 Strategy A cutover on one pack.
type StrategyACutoverOutcome struct {
	PackID             idgen.ID
	PublishedVersionNo uint32
	PoolVersionID      idgen.ID
	SkippedReason      string
	UnsolvableAlert    *margin.RiskAlert
}

// EmergencyHaltPackBySystem immediately transitions a PUBLISHED pack into DISABLED_RISK,
// sets manual_resume_required = 1, revokes all 30s SUPERSEDED grace windows (superseded_grace_until = NULL),
// and takes down all site listings. Never revives or alters non-PUBLISHED packs.
func (r *MySQLRepository) EmergencyHaltPackBySystem(ctx context.Context, packID idgen.ID, reason, actor string, nowUTC time.Time) (bool, error) {
	p, err := r.GetPack(ctx, packID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return false, nil
		}
		return false, err
	}
	if p.Status != PackStatusPublished {
		return false, nil
	}
	_, err = r.UnpublishTx(ctx, UnpublishTxParams{
		PackID:   packID,
		Mode:     UnpublishEmergencyHalt,
		Reason:   strings.TrimSpace(reason),
		NowUTC:   nowUTC.UTC(),
		Actor:    actor,
	})
	if err != nil {
		if errors.Is(err, ErrConflict) || errors.Is(err, ErrNotFound) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

// StrategyACutoverPack atomically rebalances an ACTIVE PUBLISHED VENDING pack using kernel/margin.RebalanceStrategyA,
// re-proves 100,000,000 integer weights and >= 5.5% net margin across every currently published site via CompileAndProve,
// and publishes immutable PoolVersion + 1 (transitioning old ACTIVE -> SUPERSEDED with 30s grace).
//
// Invariants enforced:
//   - T0-1: Strict Layer 3 -> Layer 4 lock order (retries up to 3x if key plan shifts; never locks Layer 3 after Layer 4).
//   - T0-5: Strictly skips non-PUBLISHED packs (NEVER auto-revives DISABLED_RISK or UNPUBLISHED packs).
//   - T0-5: Rebalances strictly against currently live ACTIVE pool items & published sites (never leaks unpublished draft edits).
//   - T0-5: On ErrStrategyAUnsolvable or margin breach, rolls back and returns UnsolvableAlert without publishing a broken pool.
//   - Strictly NEVER mutates br_vault_items.
func (r *MySQLRepository) StrategyACutoverPack(
	ctx context.Context,
	packID idgen.ID,
	actor string,
	nowUTC time.Time,
	nextPoolVersionID func() (idgen.ID, error),
	nextItemID func() (idgen.ID, error),
) (StrategyACutoverOutcome, error) {
	for attempt := 0; attempt < 3; attempt++ {
		// Step A: lock-free pre-fetch to construct the exact sorted Layer 3 lock key plan.
		prePack, err := r.GetPack(ctx, packID)
		if err != nil {
			if errors.Is(err, ErrNotFound) {
				return StrategyACutoverOutcome{PackID: packID, SkippedReason: "PACK_NOT_FOUND"}, nil
			}
			return StrategyACutoverOutcome{}, err
		}
		if prePack.Status != PackStatusPublished || prePack.ActivePoolVersionID == nil {
			return StrategyACutoverOutcome{PackID: packID, SkippedReason: "NOT_PUBLISHED"}, nil
		}
		if prePack.PackMode != PackModeVending {
			return StrategyACutoverOutcome{PackID: packID, SkippedReason: "NON_VENDING_MODE"}, nil
		}
		var preDraft DraftPoolConfig
		_ = json.Unmarshal(prePack.DraftPoolJSON, &preDraft)

		preItems, err := r.loadPoolVersionItems(ctx, *prePack.ActivePoolVersionID)
		if err != nil {
			return StrategyACutoverOutcome{}, err
		}
		if len(preItems) < 2 {
			return StrategyACutoverOutcome{PackID: packID, SkippedReason: "FEWER_THAN_2_ITEMS"}, nil
		}
		pubListings := filterPublishedListings(prePack.Listings)
		if len(pubListings) == 0 {
			return StrategyACutoverOutcome{PackID: packID, SkippedReason: "NO_PUBLISHED_SITES"}, nil
		}
		preLiveDraft := buildCutoverDraftFromActiveItems(preDraft.Tiers, preItems, nil)
		pubSites := make([]string, 0, len(pubListings))
		for _, l := range pubListings {
			pubSites = append(pubSites, l.SiteCode)
		}
		plan := buildLockKeyPlan(preLiveDraft, pubSites)

		outcome, retryNeeded, err := r.execStrategyACutoverTxOnce(ctx, packID, actor, nowUTC.UTC(), plan, nextPoolVersionID, nextItemID)
		if retryNeeded {
			continue
		}
		return outcome, err
	}
	return StrategyACutoverOutcome{PackID: packID, SkippedReason: "CONCURRENT_MODIFICATION_RETRY_EXHAUSTED"}, nil
}

func filterPublishedListings(all []PackSiteListing) []PackSiteListing {
	out := make([]PackSiteListing, 0, len(all))
	for _, l := range all {
		if l.IsPublished {
			out = append(out, l)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].SiteCode < out[j].SiteCode })
	return out
}

func parseLiveTiersFromActiveVersion(tierSummaryJSON json.RawMessage, fallbackDraftTiers []DraftTier) []DraftTier {
	if len(tierSummaryJSON) > 0 {
		var summaries []TierSummary
		if err := json.Unmarshal(tierSummaryJSON, &summaries); err == nil && len(summaries) > 0 {
			out := make([]DraftTier, 0, len(summaries))
			for _, ts := range summaries {
				out = append(out, DraftTier{
					TierCode:  ts.TierCode,
					Label:     ts.Label,
					Color:     ts.Color,
					SortOrder: ts.SortOrder,
				})
			}
			return out
		}
	}
	return fallbackDraftTiers
}

func buildCutoverDraftFromActiveItems(baseTiers []DraftTier, activeItems []PoolVersionItem, weightsBySKU map[int64]int64) DraftPoolConfig {
	tierByCode := make(map[string]DraftTier, len(baseTiers))
	for _, t := range baseTiers {
		tc := strings.ToUpper(strings.TrimSpace(t.TierCode))
		if tc != "" {
			tierByCode[tc] = t
		}
	}
	usedTiers := make(map[string]DraftTier)
	draftItems := make([]DraftPoolItem, 0, len(activeItems))
	for idx, it := range activeItems {
		tc := strings.ToUpper(strings.TrimSpace(it.TierCode))
		if tc == "" {
			tc = "COMMON"
		}
		if _, exists := usedTiers[tc]; !exists {
			if bt, ok := tierByCode[tc]; ok {
				usedTiers[tc] = bt
			} else {
				usedTiers[tc] = DraftTier{TierCode: tc, Label: tc, SortOrder: idx + 1}
			}
		}
		w := it.Weight
		if weightsBySKU != nil {
			if nw, ok := weightsBySKU[int64(it.SKUID)]; ok {
				w = nw
			}
		}
		draftItems = append(draftItems, DraftPoolItem{
			SKUID:        it.SKUID,
			WarehouseID:  it.WarehouseID,
			TierCode:     tc,
			ManualWeight: w,
		})
	}
	tiers := make([]DraftTier, 0, len(usedTiers))
	for _, t := range usedTiers {
		tiers = append(tiers, t)
	}
	sort.Slice(tiers, func(i, j int) bool {
		if tiers[i].SortOrder != tiers[j].SortOrder {
			return tiers[i].SortOrder < tiers[j].SortOrder
		}
		return tiers[i].TierCode < tiers[j].TierCode
	})
	return DraftPoolConfig{
		WeightMode: WeightModeManual,
		Tiers:      tiers,
		Items:      draftItems,
	}
}

func loadPoolVersionItemsTx(ctx context.Context, tx *sql.Tx, versionID idgen.ID) ([]PoolVersionItem, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT i.id, i.pool_version_id, i.sku_id, i.warehouse_id, i.supply_source, i.quota_revision, i.tier_code,
		       i.weight, i.ticket_start, i.ticket_end, i.fmv_snapshot_currency, i.fmv_snapshot_minor,
		       i.approved_price_version, i.c_max_micro_usd, i.compiled_max_cash_micro_usd,
		       i.compiled_max_credit_micro_usd, i.out_of_stock_comp_micro_usd, i.currency_caps_json,
		       s.sku_code, s.display_name
		FROM bd_pool_version_items i
		INNER JOIN bd_skus s ON s.id = i.sku_id
		WHERE i.pool_version_id = ? AND i.is_delete = 0
		ORDER BY i.ticket_start ASC`, versionID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]PoolVersionItem, 0)
	for rows.Next() {
		var it PoolVersionItem
		var src string
		var caps []byte
		if err := rows.Scan(
			&it.ID, &it.PoolVersionID, &it.SKUID, &it.WarehouseID, &src, &it.QuotaRevision, &it.TierCode,
			&it.Weight, &it.TicketStart, &it.TicketEnd, &it.FMVSnapshotCurrency, &it.FMVSnapshotMinor,
			&it.ApprovedPriceVersion, &it.CMaxMicroUSD, &it.CompiledMaxCashMicroUSD,
			&it.CompiledMaxCreditMicroUSD, &it.OutOfStockCompMicroUSD, &caps,
			&it.SKUCode, &it.SKUDisplayName,
		); err != nil {
			return nil, err
		}
		it.SupplySource = warehouse.SupplySource(src)
		it.CurrencyCapsJSON = json.RawMessage(caps)
		out = append(out, it)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) execStrategyACutoverTxOnce(
	ctx context.Context,
	packID idgen.ID,
	actor string,
	nowUTC time.Time,
	plan lockKeyPlan,
	nextPoolVersionID func() (idgen.ID, error),
	nextItemID func() (idgen.ID, error),
) (StrategyACutoverOutcome, bool, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return StrategyACutoverOutcome{}, false, err
	}
	defer func() { _ = tx.Rollback() }()

	// === T0-1 LAYER 3 LOCKS FIRST (strict ascending order) ===
	snap, err := loadCompileSnapshotQ(ctx, tx, plan, nowUTC, true)
	if err != nil {
		return StrategyACutoverOutcome{}, false, err
	}

	// === T0-1 LAYER 4 LOCKS SECOND: bd_packs -> bd_pack_site_listings -> bd_pool_versions ===
	lockedPack, err := scanPack(tx.QueryRowContext(ctx, `SELECT `+packSelectCols+` FROM bd_packs WHERE id = ? AND is_delete = 0 FOR UPDATE`, packID))
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return StrategyACutoverOutcome{PackID: packID, SkippedReason: "PACK_NOT_FOUND"}, false, nil
		}
		return StrategyACutoverOutcome{}, false, err
	}
	// T0-5: NEVER auto-revive DISABLED_RISK, UNPUBLISHED, or DRAFT packs!
	if lockedPack.Status != PackStatusPublished || lockedPack.ActivePoolVersionID == nil {
		return StrategyACutoverOutcome{PackID: packID, SkippedReason: "NOT_PUBLISHED"}, false, nil
	}
	if lockedPack.PackMode != PackModeVending {
		return StrategyACutoverOutcome{PackID: packID, SkippedReason: "NON_VENDING_MODE"}, false, nil
	}

	lmap, err := loadListingsQ(ctx, tx, []idgen.ID{packID}, true)
	if err != nil {
		return StrategyACutoverOutcome{}, false, err
	}
	pubListings := filterPublishedListings(lmap[packID])
	if len(pubListings) == 0 {
		return StrategyACutoverOutcome{PackID: packID, SkippedReason: "NO_PUBLISHED_SITES"}, false, nil
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT id, status FROM bd_pool_versions
		WHERE pack_id = ? AND status IN ('ACTIVE','SUPERSEDED') AND is_delete = 0
		ORDER BY id ASC FOR UPDATE`, packID)
	if err != nil {
		return StrategyACutoverOutcome{}, false, err
	}
	activeVerIDs := make([]idgen.ID, 0, 1)
	for rows.Next() {
		var vid idgen.ID
		var st string
		if err := rows.Scan(&vid, &st); err != nil {
			_ = rows.Close()
			return StrategyACutoverOutcome{}, false, err
		}
		if st == string(PoolStatusActive) {
			activeVerIDs = append(activeVerIDs, vid)
		}
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return StrategyACutoverOutcome{}, false, err
	}
	_ = rows.Close()

	if len(activeVerIDs) == 0 {
		return StrategyACutoverOutcome{PackID: packID, SkippedReason: "NO_ACTIVE_POOL_VERSION"}, false, nil
	}
	activeVer, err := scanPoolVersion(tx.QueryRowContext(ctx, `SELECT `+poolVerSelectCols+` FROM bd_pool_versions WHERE id = ? AND is_delete = 0`, *lockedPack.ActivePoolVersionID))
	if err != nil {
		return StrategyACutoverOutcome{}, false, err
	}
	if activeVer.Status != PoolStatusActive {
		return StrategyACutoverOutcome{PackID: packID, SkippedReason: "ACTIVE_VERSION_CHANGED"}, false, nil
	}
	activeItems, err := loadPoolVersionItemsTx(ctx, tx, activeVer.ID)
	if err != nil {
		return StrategyACutoverOutcome{}, false, err
	}

	var lockedDraft DraftPoolConfig
	_ = json.Unmarshal(lockedPack.DraftPoolJSON, &lockedDraft)
	liveTiers := parseLiveTiersFromActiveVersion(activeVer.TierSummaryJSON, lockedDraft.Tiers)
	probeDraft := buildCutoverDraftFromActiveItems(liveTiers, activeItems, nil)
	pubSites := make([]string, 0, len(pubListings))
	for _, l := range pubListings {
		pubSites = append(pubSites, l.SiteCode)
	}
	actualPlan := buildLockKeyPlan(probeDraft, pubSites)
	if !sameKeyPlan(plan, actualPlan) {
		// T0-1: NEVER acquire Layer 3 locks after Layer 4; rollback and retry!
		return StrategyACutoverOutcome{}, true, nil
	}

	// Step 1: Probe freshly-locked item C_max values using the exact compiler rules.
	// Note: if only margin fails on old weights, CompileAndProve still populates probeOut.Items with fresh CMaxMicroUSD.
	nextVerNo := lockedPack.LatestVersionNo + 1
	probeOut, blockReasons, probeErr := CompileAndProve(lockedPack, pubListings, probeDraft, nextVerNo, snap)
	if probeErr != nil && !errors.Is(probeErr, ErrMarginCheckFailed) {
		reason := probeErr.Error()
		if len(blockReasons) > 0 {
			reason = strings.Join(blockReasons, "; ")
		}
		return StrategyACutoverOutcome{
			PackID: packID,
			UnsolvableAlert: &margin.RiskAlert{
				Category: "STRATEGY_A_UNSOLVABLE",
				Severity: "WARN",
				RefID:    fmt.Sprintf("pack-%d", lockedPack.ID),
				Reason:   "pre-cutover item validation blocked: " + reason,
			},
		}, false, nil
	}

	newCMaxBySKU := make(map[int64]int64, len(probeOut.Items))
	for _, pi := range probeOut.Items {
		newCMaxBySKU[int64(pi.SKUID)] = pi.CMaxMicroUSD
	}

	// Step 2: Execute deterministic T0-5 Strategy A integer weight rebalancing.
	stratItems := make([]margin.StrategyAItem, 0, len(activeItems))
	for _, oldIt := range activeItems {
		newCMax, ok := newCMaxBySKU[int64(oldIt.SKUID)]
		if !ok {
			return StrategyACutoverOutcome{
				PackID: packID,
				UnsolvableAlert: &margin.RiskAlert{
					Category: "STRATEGY_A_UNSOLVABLE",
					Severity: "WARN",
					RefID:    fmt.Sprintf("pack-%d", lockedPack.ID),
					Reason:   fmt.Sprintf("missing fresh C_max for sku %s", oldIt.SKUID),
				},
			}, false, nil
		}
		stratItems = append(stratItems, margin.StrategyAItem{
			SKUId:               int64(oldIt.SKUID),
			InitialWeight:       oldIt.Weight,
			InitialCMaxMicroUSD: oldIt.CMaxMicroUSD,
			NewCMaxMicroUSD:     newCMax,
		})
	}

	stratRes, stratAlert, stratErr := margin.RebalanceStrategyA(int64(lockedPack.ID), stratItems, activeVer.ExpectedCostMicroUSD)
	if stratErr != nil || stratAlert != nil {
		if stratAlert == nil {
			stratAlert = &margin.RiskAlert{
				Category: "STRATEGY_A_UNSOLVABLE",
				Severity: "WARN",
				RefID:    fmt.Sprintf("pack-%d", lockedPack.ID),
				Reason:   stratErr.Error(),
			}
		}
		return StrategyACutoverOutcome{
			PackID:          packID,
			UnsolvableAlert: stratAlert,
		}, false, nil
	}

	// Step 3: Re-prove full 100,000,000 weights + >= 5.5% net margin across EVERY published site!
	rebalancedDraft := buildCutoverDraftFromActiveItems(liveTiers, activeItems, stratRes.NewWeightsBySKU)
	out, _, compileErr := CompileAndProve(lockedPack, pubListings, rebalancedDraft, nextVerNo, snap)
	if compileErr != nil {
		return StrategyACutoverOutcome{
			PackID: packID,
			UnsolvableAlert: &margin.RiskAlert{
				Category: "STRATEGY_A_UNSOLVABLE",
				Severity: "WARN",
				RefID:    fmt.Sprintf("pack-%d", lockedPack.ID),
				Reason:   "post-rebalance multi-site margin check failed: " + compileErr.Error(),
			},
		}, false, nil
	}

	newVerID, err := nextPoolVersionID()
	if err != nil {
		return StrategyACutoverOutcome{}, false, err
	}

	// Step 4: Atomically transition old ACTIVE -> SUPERSEDED (30s grace) and insert immutable PoolVersion + 1.
	graceUntil := nowUTC.Add(NormalGraceWindow)
	for _, oldID := range activeVerIDs {
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_pool_versions
			SET status = 'SUPERSEDED', superseded_grace_until = ?, update_by = ?
			WHERE id = ? AND status = 'ACTIVE'`, graceUntil, actor, oldID); err != nil {
			return StrategyACutoverOutcome{}, false, err
		}
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO bd_pool_versions (
			id, pack_id, version_no, pack_mode, pool_hash, status, total_weight, expected_cost_micro_usd,
			superseded_grace_until, halt_reason, manual_resume_required, margin_proof_json, tier_summary_json,
			create_by, update_by
		) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, NULL, '', 0, ?, ?, ?, ?)`,
		newVerID, lockedPack.ID, nextVerNo, string(lockedPack.PackMode), out.Compiled.PoolHash,
		out.Compiled.TotalWeight, out.ExpectedCostMicroUSDCeil,
		string(out.ProofJSON), string(out.TierJSON), actor, actor,
	); err != nil {
		return StrategyACutoverOutcome{}, false, err
	}

	for i := range out.Items {
		itemID, err := nextItemID()
		if err != nil {
			return StrategyACutoverOutcome{}, false, err
		}
		it := &out.Items[i]
		it.ID = itemID
		it.PoolVersionID = newVerID
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO bd_pool_version_items (
				id, pool_version_id, sku_id, warehouse_id, supply_source, quota_revision, tier_code,
				weight, ticket_start, ticket_end, fmv_snapshot_currency, fmv_snapshot_minor, approved_price_version,
				c_max_micro_usd, compiled_max_cash_micro_usd, compiled_max_credit_micro_usd, out_of_stock_comp_micro_usd,
				currency_caps_json, create_by, update_by
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			it.ID, it.PoolVersionID, it.SKUID, it.WarehouseID, string(it.SupplySource), it.QuotaRevision, it.TierCode,
			it.Weight, it.TicketStart, it.TicketEnd, it.FMVSnapshotCurrency, it.FMVSnapshotMinor, it.ApprovedPriceVersion,
			it.CMaxMicroUSD, it.CompiledMaxCashMicroUSD, it.CompiledMaxCreditMicroUSD, it.OutOfStockCompMicroUSD,
			string(it.CurrencyCapsJSON), actor, actor,
		); err != nil {
			return StrategyACutoverOutcome{}, false, err
		}
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_packs
		SET active_pool_version_id = ?, latest_version_no = ?, revision = revision + 1, update_by = ?
		WHERE id = ? AND revision = ?`,
		newVerID, nextVerNo, actor, lockedPack.ID, lockedPack.Revision,
	); err != nil {
		return StrategyACutoverOutcome{}, false, err
	}

	if err := tx.Commit(); err != nil {
		return StrategyACutoverOutcome{}, false, err
	}
	return StrategyACutoverOutcome{
		PackID:             lockedPack.ID,
		PublishedVersionNo: nextVerNo,
		PoolVersionID:      newVerID,
	}, false, nil
}
