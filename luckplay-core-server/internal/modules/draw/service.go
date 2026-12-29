package draw

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/margin"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

type Service struct {
	repo            Repository
	idGen           *idgen.Generator
	cipher          *SeedCipher
	resolver        MediaURLResolver
	clock           func() time.Time
	onDrawCommitted func(ctx context.Context, siteCode string)
}

func (s *Service) SetOnDrawCommitted(fn func(ctx context.Context, siteCode string)) {
	s.onDrawCommitted = fn
}

func NewService(repo Repository, idGen *idgen.Generator, seedEncKey []byte, resolver MediaURLResolver, clock func() time.Time) (*Service, error) {
	c, err := NewSeedCipher(seedEncKey)
	if err != nil {
		return nil, err
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if mysql, ok := repo.(*MySQLRepository); ok {
		mysql.deadlineGen = idGen
	}
	return &Service{
		repo:     repo,
		idGen:    idGen,
		cipher:   c,
		resolver: resolver,
		clock:    clock,
	}, nil
}

func generateCode(prefix string, nowUTC time.Time) (string, error) {
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return fmt.Sprintf("%s%s%s", prefix, nowUTC.UTC().Format("20060102"), strings.ToUpper(hex.EncodeToString(b[:]))), nil
}

func (s *Service) resolveMediaURL(key string) string {
	if s.resolver == nil {
		return key
	}
	return s.resolver.ResolvePublicURL(key)
}

func (s *Service) buildNewSeedMaterial() (idgen.ID, []byte, string, string, error) {
	sid, err := s.idGen.NextID()
	if err != nil {
		return 0, nil, "", "", err
	}
	plain, hash, err := GenerateServerSeed()
	if err != nil {
		return 0, nil, "", "", err
	}
	cipherBytes, err := s.cipher.Encrypt(plain)
	if err != nil {
		return 0, nil, "", "", err
	}
	clientSeed, err := GenerateDefaultClientSeed()
	if err != nil {
		return 0, nil, "", "", err
	}
	return sid, cipherBytes, hash, clientSeed, nil
}

// GetSeeds returns the player's current ACTIVE seed (commitment hash only, NEVER plaintext) and REVEALED history.
func (s *Service) GetSeeds(ctx context.Context, userID idgen.ID, userPublicUID, siteCode string) (SeedsResponse, error) {
	sid, cipherBytes, hash, defClient, err := s.buildNewSeedMaterial()
	if err != nil {
		return SeedsResponse{}, err
	}
	active, history, err := s.repo.GetOrInitActiveAndHistorySeeds(ctx, userID, siteCode, "usr:"+userPublicUID, sid, cipherBytes, hash, defClient, s.clock().UTC())
	if err != nil {
		return SeedsResponse{}, err
	}
	histDTO := make([]SeedSummaryDTO, 0, len(history))
	for _, h := range history {
		histDTO = append(histDTO, ToSeedSummaryDTO(h))
	}
	return SeedsResponse{
		AlgoID:  margin.FairnessAlgoID,
		Active:  ToSeedSummaryDTO(active),
		History: histDTO,
	}, nil
}

// UpdateClientSeed updates the player's current ACTIVE client_seed (affects future draws only).
func (s *Service) UpdateClientSeed(ctx context.Context, userID idgen.ID, userPublicUID, siteCode, rawClientSeed string) (SeedSummaryDTO, error) {
	clean, err := ValidateClientSeed(rawClientSeed)
	if err != nil {
		return SeedSummaryDTO{}, err
	}
	// Ensure user has an active seed initialized first
	if _, err := s.GetSeeds(ctx, userID, userPublicUID, siteCode); err != nil {
		return SeedSummaryDTO{}, err
	}
	updated, err := s.repo.UpdateClientSeed(ctx, userID, clean, "usr:"+userPublicUID, s.clock().UTC())
	if err != nil {
		return SeedSummaryDTO{}, err
	}
	return ToSeedSummaryDTO(updated), nil
}

// RotateSeed atomically reveals the previous ACTIVE seed's server_seed_plain and activates a fresh seed (next_nonce=0).
func (s *Service) RotateSeed(ctx context.Context, userID idgen.ID, userPublicUID, siteCode string, expectedID idgen.ID) (RotateSeedResponse, error) {
	if _, err := s.GetSeeds(ctx, userID, userPublicUID, siteCode); err != nil {
		return RotateSeedResponse{}, err
	}
	sid, cipherBytes, hash, defClient, err := s.buildNewSeedMaterial()
	if err != nil {
		return RotateSeedResponse{}, err
	}
	revealed, active, err := s.repo.RotateSeed(ctx, userID, siteCode, "usr:"+userPublicUID, s.cipher, expectedID, sid, cipherBytes, hash, defClient, s.clock().UTC())
	if err != nil {
		return RotateSeedResponse{}, err
	}
	return RotateSeedResponse{
		AlgoID:   margin.FairnessAlgoID,
		Revealed: ToSeedSummaryDTO(revealed),
		Active:   ToSeedSummaryDTO(active),
	}, nil
}

func (s *Service) toReceipt(b StoredDrawBundle) DrawReceipt {
	dtos := make([]vaultdisp.VaultItemDTO, 0, len(b.Items))
	for _, it := range b.Items {
		dtos = append(dtos, vaultdisp.ToPlayerDTO(it, s.resolveMediaURL))
	}
	return DrawReceipt{
		Order:                      ToDrawOrderDTO(b.Order),
		Items:                      dtos,
		WalletPlayableBalanceMinor: b.WalletMinor,
		Currency:                   b.Currency,
		DisplaySymbol:              b.DisplaySym,
		DisplayDecimals:            b.DisplayDec,
		Replayed:                   b.Replayed,
	}
}

func assertIdempotencyMatch(in ExecuteDrawInput, existing DrawOrder) error {
	if existing.PackID != in.PackID ||
		existing.Quantity != in.Quantity ||
		existing.PoolVersionNo != in.ExpectedPoolVersion ||
		existing.UnitPriceMinor != in.ExpectedUnitPriceMinor {
		return ErrIdempotencyConflict
	}
	return nil
}

// DrawPack executes the single-transaction atomic pack draw following T0-1..T0-6.
func (s *Service) DrawPack(ctx context.Context, in ExecuteDrawInput) (DrawReceipt, error) {
	in.SiteCode = strings.ToUpper(strings.TrimSpace(in.SiteCode))
	in.IdempotencyKey = strings.TrimSpace(in.IdempotencyKey)
	if in.UserID == 0 || in.PackID == 0 || in.SiteCode == "" ||
		in.Quantity < MinDrawQuantity || in.Quantity > MaxDrawQuantity ||
		in.ExpectedPoolVersion == 0 || in.ExpectedUnitPriceMinor == 0 ||
		in.ExpectedUnitPriceMinor > uint64(math.MaxInt64)/uint64(in.Quantity) ||
		len(in.IdempotencyKey) < 8 || len(in.IdempotencyKey) > 128 {
		return DrawReceipt{}, ErrInvalidInput
	}

	// Fast-path idempotency replay before acquiring any locks
	if existing, found, err := s.repo.FindOrderByIdempotencyKey(ctx, in.UserID, in.IdempotencyKey); err != nil {
		return DrawReceipt{}, err
	} else if found {
		if err := assertIdempotencyMatch(in, existing.Order); err != nil {
			return DrawReceipt{}, err
		}
		return s.toReceipt(existing), nil
	}

	nowUTC := s.clock().UTC()
	preload, err := s.repo.PreloadPoolForDraw(ctx, in.PackID, in.ExpectedPoolVersion, in.SiteCode, in.ExpectedUnitPriceMinor, nowUTC)
	if err != nil {
		return DrawReceipt{}, err
	}

	// Pre-generate all Snowflake IDs and readable codes outside the DB transaction
	orderID, err := s.idGen.NextID()
	if err != nil {
		return DrawReceipt{}, err
	}
	orderNo, err := generateCode("DRW", nowUTC)
	if err != nil {
		return DrawReceipt{}, err
	}
	itemIDs := make([]idgen.ID, in.Quantity)
	itemNos := make([]string, in.Quantity)
	feedIDs := make([]idgen.ID, in.Quantity)
	for i := 0; i < int(in.Quantity); i++ {
		if itemIDs[i], err = s.idGen.NextID(); err != nil {
			return DrawReceipt{}, err
		}
		if itemNos[i], err = generateCode("VLT", nowUTC); err != nil {
			return DrawReceipt{}, err
		}
		if feedIDs[i], err = s.idGen.NextID(); err != nil {
			return DrawReceipt{}, err
		}
	}
	walletLotIDs := make([]idgen.ID, 3)
	for i := range walletLotIDs {
		if walletLotIDs[i], err = s.idGen.NextID(); err != nil {
			return DrawReceipt{}, err
		}
	}
	outboxID, err := s.idGen.NextID()
	if err != nil {
		return DrawReceipt{}, err
	}
	alertID, err := s.idGen.NextID()
	if err != nil {
		return DrawReceipt{}, err
	}
	newSeedID, newSeedCipher, newSeedHash, newClientSeed, err := s.buildNewSeedMaterial()
	if err != nil {
		return DrawReceipt{}, err
	}

	bundle, stockOut, err := s.repo.ExecuteDrawTx(ctx, ExecuteDrawTxParams{
		Input:         in,
		Preload:       preload,
		OrderID:       orderID,
		OrderNo:       orderNo,
		ItemIDs:       itemIDs,
		ItemNos:       itemNos,
		FeedIDs:       feedIDs,
		WalletLotIDs:  walletLotIDs,
		OutboxID:      outboxID,
		AlertID:       alertID,
		NewSeedID:     newSeedID,
		NewSeedCipher: newSeedCipher,
		NewSeedHash:   newSeedHash,
		NewClientSeed: newClientSeed,
		SeedCipher:    s.cipher,
		NowUTC:        nowUTC,
	})
	if err != nil {
		// Concurrent identical Idempotency-Key race: replay committed order cleanly
		if errors.Is(err, errDuplicateIdemRace) {
			if existing, found, e2 := s.repo.FindOrderByIdempotencyKey(ctx, in.UserID, in.IdempotencyKey); e2 == nil && found {
				if e3 := assertIdempotencyMatch(in, existing.Order); e3 != nil {
					return DrawReceipt{}, e3
				}
				return s.toReceipt(existing), nil
			}
		}
		// Stock-out occurred: main tx already rolled back cleanly; run independent short tx to hard-stop pools & alert (T0-4)
		if stockOut != nil {
			haltAlertID, _ := s.idGen.NextID()
			_ = s.repo.HaltPoolsForDepletedSKU(ctx, *stockOut, in.SiteCode, haltAlertID, "sys:draw_stock_guard", s.clock().UTC())
		}
		return DrawReceipt{}, err
	}
	if s.onDrawCommitted != nil && !bundle.Replayed {
		s.onDrawCommitted(ctx, bundle.Order.SiteCode)
	}
	return s.toReceipt(bundle), nil
}

// GetDrawFairness returns complete Provably Fair proof data for offline client verification.
// Invariant T0-5: server_seed_plain is ONLY populated once the seed has been rotated to REVEALED.
func (s *Service) GetDrawFairness(ctx context.Context, userID, drawID idgen.ID) (DrawFairnessDTO, error) {
	if userID == 0 || drawID == 0 {
		return DrawFairnessDTO{}, ErrInvalidInput
	}
	return s.drawProof(ctx, userID, drawID, "")
}

var drawNoPattern = regexp.MustCompile("^DRW[0-9]{8}[A-F0-9]{12}$")

func (s *Service) GetDrawFairnessByRef(ctx context.Context, userID idgen.ID, ref string) (DrawFairnessDTO, error) {
	ref = strings.ToUpper(strings.TrimSpace(ref))
	if userID != 0 && drawNoPattern.MatchString(ref) {
		return s.drawProof(ctx, userID, 0, ref)
	}
	id, err := idgen.ParseID(ref)
	if err != nil {
		return DrawFairnessDTO{}, ErrInvalidInput
	}
	return s.GetDrawFairness(ctx, userID, id)
}
func (s *Service) drawProof(ctx context.Context, userID, drawID idgen.ID, orderNo string) (DrawFairnessDTO, error) {
	data, err := s.repo.GetDrawFairnessData(ctx, userID, drawID, orderNo)
	if err != nil {
		return DrawFairnessDTO{}, err
	}
	plain := ""
	if data.Seed.Status == SeedStatusRevealed {
		plain = data.Seed.ServerSeedPlain
	}
	poolItems := make([]FairnessPoolItem, 0, len(data.PoolItems))
	for _, pi := range data.PoolItems {
		poolItems = append(poolItems, FairnessPoolItem{
			SKUID:       pi.SKUID,
			SKUCode:     pi.SKUCode,
			SKUName:     pi.SKUDisplayName,
			TierCode:    pi.TierCode,
			Weight:      pi.Weight,
			TicketStart: pi.TicketStart,
			TicketEnd:   pi.TicketEnd,
		})
	}
	hits := make([]FairnessDrawHit, 0, len(data.VaultItems))
	for _, vi := range data.VaultItems {
		display := vaultdisp.ToPlayerDTO(vi, s.resolveMediaURL)
		hits = append(hits, FairnessDrawHit{
			FrontImageURL:  display.Snapshot.FrontImageURL,
			FrozenFMVMinor: vi.FrozenFMVMinor,
			Currency:       vi.Currency,
			VaultItemID:    vi.ID,
			ItemNo:         vi.ItemNo,
			DrawNonce:      vi.DrawNonce,
			TicketNo:       vi.TicketNo,
			TierCode:       vi.TierCode,
			SKUID:          vi.SKUID,
			SKUCode:        vi.SKUCode,
			SKUName:        vi.SKUName,
		})
	}
	return DrawFairnessDTO{
		DrawID:          data.Order.ID,
		OrderNo:         data.Order.OrderNo,
		PackID:          data.Order.PackID,
		PackCode:        data.Order.PackCode,
		PackDisplayName: data.Order.PackDisplayName,
		AlgoID:          data.Order.AlgoID,
		SeedID:          data.Seed.ID,
		SeedStatus:      data.Seed.Status,
		ServerSeedHash:  data.Order.ServerSeedHash,
		ServerSeedPlain: plain,
		ClientSeed:      data.Order.ClientSeed,
		NonceStart:      data.Order.NonceStart,
		Quantity:        data.Order.Quantity,
		PoolVersionID:   data.Order.PoolVersionID,
		PoolVersionNo:   data.Order.PoolVersionNo,
		PoolHash:        data.Order.PoolHash,
		TotalWeight:     data.TotalWeight,
		PoolItems:       poolItems,
		Hits:            hits,
		CreatedAt:       data.Order.CreatedAt,
	}, nil
}
