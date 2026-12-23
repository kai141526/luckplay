package vault

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

type Service struct {
	repo     Repository
	idgen    *idgen.Generator
	resolver MediaURLResolver
	clock    func() time.Time
}

func NewService(repo Repository, gen *idgen.Generator, resolver MediaURLResolver, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		repo:     repo,
		idgen:    gen,
		resolver: resolver,
		clock:    clock,
	}
}

func (s *Service) resolveMedia(key string) string {
	trimmed := strings.TrimSpace(key)
	if trimmed == "" || s.resolver == nil {
		return trimmed
	}
	return s.resolver.ResolvePublicURL(trimmed)
}

func (s *Service) decorateSnapshot(raw json.RawMessage) vaultdisp.ItemSnapshot {
	var snap vaultdisp.ItemSnapshot
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &snap)
	}
	// P2-2: Defense-in-depth T0-6 strip on read path
	if snap.Attributes != nil {
		delete(snap.Attributes, "internal_condition")
		delete(snap.Attributes, "cert_number")
	}
	snap.FrontImageURL = s.resolveMedia(snap.FrontImageURL)
	snap.BackImageURL = s.resolveMedia(snap.BackImageURL)
	return snap
}

func (s *Service) toVaultItemDTO(it vaultdisp.VaultItem, nowUTC time.Time) VaultItemDTO {
	shipExpiredEff := it.ShipExpired || !nowUTC.UTC().Before(it.ShipDeadlineAt.UTC())
	canSellback := it.Status == vaultdisp.StatusKept
	canCashout := it.Status == vaultdisp.StatusKept && it.ReleaseUnlocked
	canShip := it.Status == vaultdisp.StatusKept && it.ReleaseUnlocked && !shipExpiredEff

	return VaultItemDTO{
		ID:                     it.ID,
		ItemNo:                 it.ItemNo,
		SiteCode:               it.SiteCode,
		SKUID:                  it.SKUID,
		SKUCode:                it.SKUCode,
		SKUName:                it.SKUName,
		IPCode:                 it.IPCode,
		SKUType:                it.SKUType,
		SourceDrawID:           it.SourceDrawID,
		TierCode:               it.TierCode,
		TicketNo:               it.TicketNo,
		DrawNonce:              it.DrawNonce,
		Status:                 it.Status,
		OriginLineage:          it.OriginLineage,
		ReleaseUnlocked:        it.ReleaseUnlocked,
		ShipDeadlineAt:         it.ShipDeadlineAt,
		ShipExpired:            shipExpiredEff,
		CanSellback:            canSellback,
		CanCashout:             canCashout,
		CanShip:                canShip,
		Currency:               it.Currency,
		FrozenFMVMinor:         int64(it.FrozenFMVMinor),
		CompiledMaxCashMinor:   int64(it.CompiledMaxCashMinor),
		CompiledMaxCreditMinor: int64(it.CompiledMaxCreditMinor),
		ItemSnapshot:           s.decorateSnapshot(it.ItemSnapshotJSON),
		DisposedRef:            it.DisposedRef,
		DisposedAt:             it.DisposedAt,
		CreatedAt:              it.CreatedAt,
	}
}

func (s *Service) toSellbackOrderDTO(o SellbackOrder) SellbackOrderDTO {
	return SellbackOrderDTO{
		ID:                 o.ID,
		OrderNo:            o.OrderNo,
		SiteCode:           o.SiteCode,
		ItemCount:          o.ItemCount,
		Currency:           o.Currency,
		TotalFMVMinor:      o.TotalFMVMinor,
		TotalCreditMinor:   o.TotalCreditMinor,
		CoverSKUName:       o.CoverSKUName,
		CoverFrontImageURL: s.resolveMedia(o.CoverFrontImageURL),
		CreatedAt:          o.CreatedAt,
	}
}

func (s *Service) ListVaultItems(ctx context.Context, filter VaultListFilter) (VaultListResponse, error) {
	if filter.UserID == 0 || strings.TrimSpace(filter.SiteCode) == "" {
		return VaultListResponse{}, ErrInvalidInput
	}
	filter.SiteCode = strings.ToUpper(strings.TrimSpace(filter.SiteCode))
	filter.Status = strings.ToUpper(strings.TrimSpace(filter.Status))
	if filter.Status == "" {
		filter.Status = string(vaultdisp.StatusKept)
	}
	filter.IPCode = strings.ToUpper(strings.TrimSpace(filter.IPCode))
	filter.SKUType = strings.ToUpper(strings.TrimSpace(filter.SKUType))
	filter.TierCode = strings.ToUpper(strings.TrimSpace(filter.TierCode))
	filter.Query = strings.TrimSpace(filter.Query)
	if len(filter.Query) > 64 {
		filter.Query = filter.Query[:64]
	}

	items, nextCursor, hasMore, err := s.repo.ListVaultItems(ctx, filter)
	if err != nil {
		return VaultListResponse{}, err
	}
	keptCnt, keptFMV, keptCredit, err := s.repo.GetVaultKeptSummary(ctx, filter.SiteCode, filter.UserID)
	if err != nil {
		return VaultListResponse{}, err
	}
	siteMeta, err := s.repo.LoadSiteDisplayMeta(ctx, filter.SiteCode)
	if err != nil {
		return VaultListResponse{}, err
	}

	nowUTC := s.clock().UTC()
	dtos := make([]VaultItemDTO, 0, len(items))
	for _, it := range items {
		dtos = append(dtos, s.toVaultItemDTO(it, nowUTC))
	}
	return VaultListResponse{
		Items: dtos,
		Summary: VaultSummaryDTO{
			KeptCount:            keptCnt,
			KeptTotalFMVMinor:    keptFMV,
			KeptTotalCreditMinor: keptCredit,
			Currency:             siteMeta.Currency,
			DisplayDecimals:      siteMeta.DisplayDecimals,
			DisplaySymbol:        siteMeta.DisplaySymbol,
		},
		NextCursor: nextCursor,
		HasMore:    hasMore,
	}, nil
}

func generateSellbackOrderNo(nowUTC time.Time) string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	return "SBK" + nowUTC.UTC().Format("20060102") + strings.ToUpper(hex.EncodeToString(b[:]))
}

func (s *Service) SellBack(ctx context.Context, in ExecuteSellbackInput) (SellbackReceiptDTO, error) {
	if in.UserID == 0 || strings.TrimSpace(in.SiteCode) == "" {
		return SellbackReceiptDTO{}, ErrInvalidInput
	}
	in.SiteCode = strings.ToUpper(strings.TrimSpace(in.SiteCode))
	in.IdempotencyKey = strings.TrimSpace(in.IdempotencyKey)
	if in.IdempotencyKey == "" || len(in.IdempotencyKey) > 128 {
		return SellbackReceiptDTO{}, fmt.Errorf("%w: invalid Idempotency-Key", ErrInvalidInput)
	}
	if len(in.VaultItemIDs) == 0 || len(in.VaultItemIDs) > MaxSellbackBatchSize {
		return SellbackReceiptDTO{}, fmt.Errorf("%w: vault_item_ids length must be 1..%d", ErrInvalidInput, MaxSellbackBatchSize)
	}
	if in.ExpectedTotalCreditMinor <= 0 {
		return SellbackReceiptDTO{}, fmt.Errorf("%w: expected_total_credit_minor must be positive", ErrInvalidInput)
	}

	seen := make(map[idgen.ID]bool, len(in.VaultItemIDs))
	sortedIDs := make([]idgen.ID, 0, len(in.VaultItemIDs))
	for _, id := range in.VaultItemIDs {
		if id == 0 {
			return SellbackReceiptDTO{}, fmt.Errorf("%w: invalid vault_item_id", ErrInvalidInput)
		}
		if seen[id] {
			return SellbackReceiptDTO{}, ErrDuplicateItemIDs
		}
		seen[id] = true
		sortedIDs = append(sortedIDs, id)
	}
	sort.Slice(sortedIDs, func(i, j int) bool { return sortedIDs[i] < sortedIDs[j] })

	// Lock-free fast-path idempotency replay check
	if existing, found, err := s.repo.FindSellbackByIdem(ctx, in.UserID, in.IdempotencyKey); err != nil {
		return SellbackReceiptDTO{}, err
	} else if found {
		if err := assertSellbackIdemMatch(sortedIDs, in.ExpectedTotalCreditMinor, existing); err != nil {
			return SellbackReceiptDTO{}, err
		}
		return s.buildReceipt(existing), nil
	}

	nowUTC := s.clock().UTC()
	siteMeta, err := s.repo.LoadSiteDisplayMeta(ctx, in.SiteCode)
	if err != nil {
		return SellbackReceiptDTO{}, err
	}
	fxRate, err := s.repo.LoadEffectiveFX(ctx, in.SiteCode, nowUTC)
	if err != nil {
		return SellbackReceiptDTO{}, err
	}

	orderID, err := s.idgen.NextID()
	if err != nil {
		return SellbackReceiptDTO{}, err
	}
	orderItemIDs := make([]idgen.ID, len(sortedIDs))
	for i := range sortedIDs {
		orderItemIDs[i], err = s.idgen.NextID()
		if err != nil {
			return SellbackReceiptDTO{}, err
		}
	}
	var walletLotIDs [3]idgen.ID
	for i := 0; i < 3; i++ {
		walletLotIDs[i], err = s.idgen.NextID()
		if err != nil {
			return SellbackReceiptDTO{}, err
		}
	}
	outboxID, err := s.idgen.NextID()
	if err != nil {
		return SellbackReceiptDTO{}, err
	}

	res, err := s.repo.ExecuteSellbackTx(ctx, SellbackTxParams{
		Input:         in,
		SortedItemIDs: sortedIDs,
		OrderID:       orderID,
		OrderNo:       generateSellbackOrderNo(nowUTC),
		OrderItemIDs:  orderItemIDs,
		WalletLotIDs:  walletLotIDs,
		OutboxEventID: outboxID,
		SiteMeta:      siteMeta,
		FXRate:        fxRate,
		NowUTC:        nowUTC,
	})
	if err != nil {
		return SellbackReceiptDTO{}, err
	}
	return s.buildReceipt(res), nil
}

func (s *Service) buildReceipt(res SellbackTxResult) SellbackReceiptDTO {
	return SellbackReceiptDTO{
		Order:                 s.toSellbackOrderDTO(res.Order),
		PlayableBalanceMinor:  res.PlayableBalanceMinor,
		SoldVaultItemIDs:      res.ItemIDs,
		ReleasedPhysicalCount: res.ReleasedPhysicalCount,
		ReleasedPreorderCount: res.ReleasedPreorderCount,
		ExpiredNoReleaseCount: res.ExpiredNoReleaseCount,
	}
}

func (s *Service) ListOrdersByTab(ctx context.Context, siteCode string, userID idgen.ID, tab string, cursor idgen.ID, limit int) (OrdersListResponse, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	tab = strings.ToLower(strings.TrimSpace(tab))
	switch tab {
	case "buyback":
		rows, next, more, err := s.repo.ListSellbackOrders(ctx, siteCode, userID, cursor, limit)
		if err != nil {
			return OrdersListResponse{}, err
		}
		dtos := make([]SellbackOrderDTO, 0, len(rows))
		for _, o := range rows {
			dtos = append(dtos, s.toSellbackOrderDTO(o))
		}
		return OrdersListResponse{Tab: tab, Items: dtos, NextCursor: next, HasMore: more}, nil
	case "top-up":
		rows, next, more, err := s.repo.ListTopupOrders(ctx, siteCode, userID, cursor, limit)
		if err != nil {
			return OrdersListResponse{}, err
		}
		return OrdersListResponse{Tab: tab, Items: rows, NextCursor: next, HasMore: more}, nil
	case "pulls":
		rows, next, more, err := s.repo.ListPullOrders(ctx, siteCode, userID, cursor, limit)
		if err != nil {
			return OrdersListResponse{}, err
		}
		return OrdersListResponse{Tab: tab, Items: rows, NextCursor: next, HasMore: more}, nil
	case "cashout":
		return OrdersListResponse{Tab: tab, SlotStatus: "PLANNED_S4", Items: []any{}, HasMore: false}, nil
	case "shipping":
		return OrdersListResponse{Tab: tab, SlotStatus: "PLANNED_S5", Items: []any{}, HasMore: false}, nil
	default:
		return OrdersListResponse{}, ErrInvalidOrderTab
	}
}

func (s *Service) ListSellbackOrderItems(ctx context.Context, siteCode string, userID, orderID, afterID idgen.ID, limit int) (SellbackItemsPageDTO, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	order, err := s.repo.GetSellbackOrder(ctx, siteCode, userID, orderID)
	if err != nil {
		return SellbackItemsPageDTO{}, err
	}
	items, next, more, err := s.repo.ListSellbackOrderItems(ctx, order.ID, afterID, limit)
	if err != nil {
		return SellbackItemsPageDTO{}, err
	}
	dtos := make([]SellbackOrderItemDTO, 0, len(items))
	for _, it := range items {
		dtos = append(dtos, SellbackOrderItemDTO{
			ID:             it.ID,
			VaultItemID:    it.VaultItemID,
			ItemNo:         it.ItemNo,
			SKUID:          it.SKUID,
			SKUName:        it.SKUName,
			IPCode:         it.IPCode,
			SKUType:        it.SKUType,
			TierCode:       it.TierCode,
			OriginLineage:  it.OriginLineage,
			Currency:       it.Currency,
			FrozenFMVMinor: it.FrozenFMVMinor,
			CreditMinor:    it.CreditMinor,
			ItemSnapshot:   s.decorateSnapshot(it.ItemSnapshotJSON),
			CreatedAt:      it.CreatedAt,
		})
	}
	return SellbackItemsPageDTO{
		Order:      s.toSellbackOrderDTO(order),
		Items:      dtos,
		NextCursor: next,
		HasMore:    more,
	}, nil
}
