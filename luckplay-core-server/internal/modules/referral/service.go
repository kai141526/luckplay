package referral

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/marketing"
	"luckplay-core-server/internal/modules/marketing/mktport"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/tz"
)

const (
	BindWindowDuration = 5 * time.Minute
	CodeLength         = 8
	codeAlphabet       = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	GrantDomainRef     = "REFERRAL"
)

var (
	ErrInvalidInput        = errors.New("referral: invalid input")
	ErrNotFound            = errors.New("referral: not found")
	ErrReferralPaused      = errors.New("referral: referral program is paused or unconfigured for this site")
	ErrCodeNotFound        = errors.New("referral: referral code not found")
	ErrSelfReferral        = errors.New("referral: cannot bind your own referral code")
	ErrMutualReferral      = errors.New("referral: mutual referral between two accounts is forbidden")
	ErrSiteMismatch        = errors.New("referral: cross-site referral is forbidden")
	ErrAlreadyBound        = errors.New("referral: referral code already bound to this account")
	ErrBindWindowExpired   = errors.New("referral: referral code can only be bound within 5 minutes of registration")
	ErrFirstDepositDone    = errors.New("referral: referral code cannot be bound after first deposit")
	ErrAccountFrozen       = errors.New("referral: account is frozen")
	ErrNothingToClaim      = errors.New("referral: no claimable referral rebate available")
	ErrEscrowPoolInvalid   = errors.New("referral: escrow pool not found or inactive")
	ErrFXUnavailable       = errors.New("referral: active FX rate unavailable")
	ErrPromoRiskRestricted = errors.New("referral: account is restricted from promotional rewards")
)

type Config struct {
	InviteeBonusEnabled   bool      `json:"invitee_bonus_enabled"`
	InviteeBonusBps       int64     `json:"invitee_bonus_bps"`
	InviteeBonusCapMinor  int64     `json:"invitee_bonus_cap_minor"`
	ID                    idgen.ID  `json:"id"`
	SiteCode              string    `json:"site_code"`
	Currency              string    `json:"currency"`
	IsEnabled             bool      `json:"is_enabled"`
	RebateBps             int64     `json:"rebate_bps"`
	MonthlyFriendCap      int64     `json:"monthly_friend_cap"`
	MonthlyRebateCapMinor int64     `json:"monthly_rebate_cap_minor"`
	EscrowPoolCode        string    `json:"escrow_pool_code"`
	Version               uint64    `json:"version"`
	UpdatedAt             time.Time `json:"updated_at"`
}

type PublicOffer struct {
	InviteeBonusEnabled   bool   `json:"invitee_bonus_enabled"`
	InviteeBonusBps       int64  `json:"invitee_bonus_bps"`
	InviteeBonusCapMinor  int64  `json:"invitee_bonus_cap_minor"`
	SiteCode              string `json:"site_code"`
	Currency              string `json:"currency"`
	DisplaySymbol         string `json:"display_symbol"`
	DisplayDecimals       uint8  `json:"display_decimals"`
	Enabled               bool   `json:"enabled"`
	RebateBps             int64  `json:"rebate_bps"`
	MonthlyFriendCap      int64  `json:"monthly_friend_cap"`
	MonthlyRebateCapMinor int64  `json:"monthly_rebate_cap_minor"`
}

type FriendRow struct {
	BindingID            idgen.ID  `json:"binding_id"`
	FriendPublicUID      string    `json:"friend_public_uid"`
	DisplayName          string    `json:"display_name"`
	BoundAt              time.Time `json:"bound_at"`
	MonthPaidTopupMinor  int64     `json:"month_paid_topup_minor"`
	MonthPaidDrawMinor   int64     `json:"month_paid_draw_minor"`
	MonthQualifyingBase  int64     `json:"month_qualifying_base_minor"`
	MonthAccruedBase     int64     `json:"month_accrued_base_minor"`
	MonthClaimedRebate   int64     `json:"month_claimed_rebate_minor"`
	MonthClaimableRebate int64     `json:"month_claimable_rebate_minor"`
}

type Summary struct {
	SiteCode                string    `json:"site_code"`
	Currency                string    `json:"currency"`
	DisplaySymbol           string    `json:"display_symbol"`
	DisplayDecimals         uint8     `json:"display_decimals"`
	ProgramEnabled          bool      `json:"program_enabled"`
	RebateBps               int64     `json:"rebate_bps"`
	MyReferralCode          string    `json:"my_referral_code"`
	BoundInviterUID         string    `json:"bound_inviter_uid,omitempty"`
	CanBindNow              bool      `json:"can_bind_now"`
	BindWindowExpiresAt     time.Time `json:"bind_window_expires_at"`
	MonthKey                string    `json:"month_key"`
	TotalFriendsCount       int64     `json:"total_friends_count"`
	MonthQualifiedFriends   int64     `json:"month_qualified_friends"`
	MonthlyFriendCap        int64     `json:"monthly_friend_cap"`
	MonthClaimedRebateMinor int64     `json:"month_claimed_rebate_minor"`
	MonthlyRebateCapMinor   int64     `json:"monthly_rebate_cap_minor"`
	MonthClaimableMinor     int64     `json:"month_claimable_minor"`
}

type ClaimResult struct {
	MonthKey            string `json:"month_key"`
	Currency            string `json:"currency"`
	ClaimedMinor        int64  `json:"claimed_minor"`
	ClaimedFriendsCount int    `json:"claimed_friends_count"`
	CreditBucket        string `json:"credit_bucket"`
}

type AdminBindingRow struct {
	ID           idgen.ID  `json:"id"`
	SiteCode     string    `json:"site_code"`
	InviterUID   string    `json:"inviter_uid"`
	InviteeUID   string    `json:"invitee_uid"`
	ReferralCode string    `json:"referral_code"`
	BoundAt      time.Time `json:"bound_at"`
}

type AdminAccrualRow struct {
	ID           idgen.ID  `json:"id"`
	AccrualNo    string    `json:"accrual_no"`
	SiteCode     string    `json:"site_code"`
	MonthKey     string    `json:"month_key"`
	InviterUID   string    `json:"inviter_uid"`
	InviteeUID   string    `json:"invitee_uid"`
	Currency     string    `json:"currency"`
	BaseMinor    int64     `json:"base_minor"`
	RebateBps    int64     `json:"rebate_bps"`
	RebateMinor  int64     `json:"rebate_minor"`
	CostMicroUSD int64     `json:"cost_micro_usd"`
	CreditBucket string    `json:"credit_bucket"`
	CreatedAt    time.Time `json:"created_at"`
}

type Service struct {
	db        *sql.DB
	idGen     *idgen.Generator
	siteRepo  siteconfig.Repository
	fxSvc     *fxrates.Service
	adminAuth *adminauth.Service
	dispenser mktport.CreditDispenserPort
	clock     func() time.Time
	promoGate func(ctx context.Context, siteCode string, userID idgen.ID) error
}

func (s *Service) SetPromoGate(fn func(ctx context.Context, siteCode string, userID idgen.ID) error) {
	s.promoGate = fn
}

func NewService(
	db *sql.DB,
	idGen *idgen.Generator,
	siteRepo siteconfig.Repository,
	fxSvc *fxrates.Service,
	adminAuth *adminauth.Service,
	dispenser mktport.CreditDispenserPort,
	clock func() time.Time,
) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		db:        db,
		idGen:     idGen,
		siteRepo:  siteRepo,
		fxSvc:     fxSvc,
		adminAuth: adminAuth,
		dispenser: dispenser,
		clock:     clock,
	}
}

func isMySQLDup(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062
}

func generateCode() (string, error) {
	var b [CodeLength]byte
	max := big.NewInt(int64(len(codeAlphabet)))
	for i := 0; i < CodeLength; i++ {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		b[i] = codeAlphabet[n.Int64()]
	}
	return string(b[:]), nil
}

// ComputeRebateMinor computes floor(baseMinor * rebateBps / 10000) with zero floats.
func ComputeRebateMinor(baseMinor, rebateBps int64) int64 {
	if baseMinor <= 0 || rebateBps <= 0 {
		return 0
	}
	num := new(big.Int).Mul(big.NewInt(baseMinor), big.NewInt(rebateBps))
	q := new(big.Int).Quo(num, big.NewInt(10000))
	if !q.IsInt64() {
		return 0
	}
	return q.Int64()
}

// SiteMonthBounds computes site-local natural month YYYY-MM and its exact UTC [start, end) interval.
func SiteMonthBounds(nowUTC time.Time, ianaTZ string) (monthKey string, startUTC, endUTC time.Time, err error) {
	loc, err := tz.LoadLocation(ianaTZ)
	if err != nil {
		return "", time.Time{}, time.Time{}, err
	}
	local := nowUTC.UTC().In(loc)
	firstDay := time.Date(local.Year(), local.Month(), 1, 0, 0, 0, 0, loc)
	nextMonth := firstDay.AddDate(0, 1, 0)
	return firstDay.Format("2006-01"), firstDay.UTC(), nextMonth.UTC(), nil
}

// MaskAnonymousName formats a safe display name when nickname is empty or hidden by moderation.
func MaskAnonymousName(publicUID, nickname string, hidden bool) string {
	if !hidden && strings.TrimSpace(nickname) != "" {
		return strings.TrimSpace(nickname)
	}
	suffix := publicUID
	if len(suffix) > 4 {
		suffix = suffix[len(suffix)-4:]
	}
	return "Player #" + suffix
}

func (s *Service) GetPublicOffer(ctx context.Context, siteCode string) (PublicOffer, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	st, err := s.siteRepo.GetSite(ctx, site)
	if err != nil || !st.IsEnabled {
		return PublicOffer{}, ErrNotFound
	}
	out := PublicOffer{
		SiteCode:        site,
		Currency:        st.Currency,
		DisplaySymbol:   st.DisplaySymbol,
		DisplayDecimals: st.DisplayDecimals,
	}
	var enabledInt int
	err = s.db.QueryRowContext(ctx, `
		SELECT is_enabled, rebate_bps, monthly_friend_cap, monthly_rebate_cap_minor,invitee_bonus_enabled,invitee_bonus_bps,invitee_bonus_cap_minor
		FROM mkt_referral_configs WHERE site_code = ? AND is_delete = 0`, site).
		Scan(&enabledInt, &out.RebateBps, &out.MonthlyFriendCap, &out.MonthlyRebateCapMinor, &out.InviteeBonusEnabled, &out.InviteeBonusBps, &out.InviteeBonusCapMinor)
	if err == nil {
		out.Enabled = enabledInt == 1
		if !out.Enabled || !out.InviteeBonusEnabled {
			out.InviteeBonusEnabled = false
			out.InviteeBonusBps = 0
			out.InviteeBonusCapMinor = 0
		}
	}
	return out, nil
}

func (s *Service) GetOrCreateMyCode(ctx context.Context, siteCode string, userID idgen.ID, publicUID string) (string, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	var existing string
	err := s.db.QueryRowContext(ctx, `
		SELECT referral_code FROM mkt_referral_codes WHERE user_id = ? AND is_delete = 0`, userID).Scan(&existing)
	if err == nil {
		return existing, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "usr:" + publicUID
	for attempt := 0; attempt < 5; attempt++ {
		code, err := generateCode()
		if err != nil {
			return "", err
		}
		id, err := s.idGen.NextID()
		if err != nil {
			return "", err
		}
		_, err = s.db.ExecContext(ctx, `
			INSERT INTO mkt_referral_codes (id, user_id, site_code, referral_code, is_delete, create_by, update_by, created_at, updated_at)
			VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)`, id, userID, site, code, actor, actor, now, now)
		if err == nil {
			return code, nil
		}
		if isMySQLDup(err) {
			if err2 := s.db.QueryRowContext(ctx, `SELECT referral_code FROM mkt_referral_codes WHERE user_id = ? AND is_delete = 0`, userID).Scan(&existing); err2 == nil {
				return existing, nil
			}
			continue
		}
		return "", err
	}
	return "", fmt.Errorf("%w: failed to allocate unique referral code", ErrInvalidInput)
}

// BindReferralCode binds a one-time single-tier inviter within 5 minutes of registration and BEFORE first deposit.
func (s *Service) BindReferralCode(ctx context.Context, siteCode string, inviteeID idgen.ID, inviteePublicUID, rawCode string) (string, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if s.promoGate != nil {
		if err := s.promoGate(ctx, site, inviteeID); err != nil {
			return "", ErrPromoRiskRestricted
		}
	}
	code := strings.ToUpper(strings.TrimSpace(rawCode))
	if len(code) < 4 || len(code) > 16 {
		return "", ErrCodeNotFound
	}
	now := s.clock().UTC().Truncate(time.Microsecond)

	// Check site referral program enabled (if paused, return ErrReferralPaused without failing registration)
	var enabledInt int
	if err := s.db.QueryRowContext(ctx, `
		SELECT is_enabled FROM mkt_referral_configs WHERE site_code = ? AND is_delete = 0`, site).Scan(&enabledInt); err != nil || enabledInt != 1 {
		return "", ErrReferralPaused
	}

	// Lookup inviter by referral_code
	var inviterID idgen.ID
	var inviterSite, inviterPublicUID string
	err := s.db.QueryRowContext(ctx, `
		SELECT c.user_id, c.site_code, u.public_uid
		FROM mkt_referral_codes c
		JOIN bd_users u ON u.id = c.user_id AND u.is_delete = 0
		WHERE c.referral_code = ? AND c.is_delete = 0`, code).Scan(&inviterID, &inviterSite, &inviterPublicUID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrCodeNotFound
	}
	if err != nil {
		return "", err
	}
	if inviterID == inviteeID {
		return "", ErrSelfReferral
	}
	if inviterSite != site {
		return "", ErrSiteMismatch
	}

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1a] Lock both inviter & invitee bd_users rows in strict id ASC order
	// to guarantee zero deadlocks and zero concurrent mutual-binding race (A->B vs B->A).
	lowID, highID := inviterID, inviteeID
	if inviteeID < inviterID {
		lowID, highID = inviteeID, inviterID
	}
	uRows, err := tx.QueryContext(ctx, `
		SELECT id, site_code, is_frozen, first_deposit_completed, created_at
		FROM bd_users WHERE id IN (?, ?) AND is_delete = 0
		ORDER BY id ASC FOR UPDATE`, lowID, highID)
	if err != nil {
		return "", err
	}
	var inviterFound, inviteeFound bool
	var inviterFrozen int
	var uSite string
	var frozenInt, firstDepInt int
	var uCreated time.Time
	for uRows.Next() {
		var uid idgen.ID
		var rowSite string
		var rowFrozen, rowFirstDep int
		var rowCreated time.Time
		if err := uRows.Scan(&uid, &rowSite, &rowFrozen, &rowFirstDep, &rowCreated); err != nil {
			_ = uRows.Close()
			return "", err
		}
		if uid == inviterID {
			inviterFound = true
			inviterFrozen = rowFrozen
			inviterSite = rowSite
		}
		if uid == inviteeID {
			inviteeFound = true
			uSite = rowSite
			frozenInt = rowFrozen
			firstDepInt = rowFirstDep
			uCreated = rowCreated
		}
	}
	_ = uRows.Close()
	if !inviterFound {
		return "", ErrCodeNotFound
	}
	if !inviteeFound {
		return "", ErrNotFound
	}
	if uSite != site || inviterSite != site {
		return "", ErrSiteMismatch
	}
	if frozenInt == 1 || inviterFrozen == 1 {
		return "", ErrAccountFrozen
	}
	if firstDepInt == 1 {
		return "", ErrFirstDepositDone
	}
	if now.Sub(uCreated.UTC()) > BindWindowDuration {
		return "", ErrBindWindowExpired
	}

	// Reject mutual referral (inviter already bound invitee as inviter's inviter)
	var mutualCnt int
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM mkt_referral_bindings
		WHERE inviter_user_id = ? AND invitee_user_id = ? AND is_delete = 0`, inviteeID, inviterID).Scan(&mutualCnt); err != nil {
		return "", err
	}
	if mutualCnt > 0 {
		return "", ErrMutualReferral
	}

	bindID, err := s.idGen.NextID()
	if err != nil {
		return "", err
	}
	actor := "usr:" + inviteePublicUID
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO mkt_referral_bindings (
			id, site_code, inviter_user_id, invitee_user_id, referral_code, bound_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		bindID, site, inviterID, inviteeID, code, now, actor, actor, now, now); err != nil {
		if isMySQLDup(err) {
			return "", ErrAlreadyBound
		}
		return "", err
	}

	if err := tx.Commit(); err != nil {
		return "", err
	}
	return inviterPublicUID, nil
}

type friendMonthMetrics struct {
	BindingID       idgen.ID
	FriendUserID    idgen.ID
	FriendPublicUID string
	DisplayName     string
	BoundAt         time.Time
	PaidTopupMinor  int64
	PaidDrawMinor   int64
	QualifyingBase  int64
	AccruedBase     int64
	ClaimedRebate   int64
	DeltaBase       int64
	AlreadyCounted  bool
}

type dbQuerier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func (s *Service) computeFriendsMonthMetrics(ctx context.Context, q dbQuerier, siteCode string, inviterID idgen.ID, monthKey string, startUTC, endUTC time.Time) ([]friendMonthMetrics, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT b.id, b.invitee_user_id, u.public_uid, COALESCE(p.nickname, ''), COALESCE(p.nickname_hidden, 0), b.bound_at
		FROM mkt_referral_bindings b
		JOIN bd_users u ON u.id = b.invitee_user_id AND u.is_delete = 0
		LEFT JOIN bd_user_profiles p ON p.user_id = b.invitee_user_id AND p.is_delete = 0
		WHERE b.site_code = ? AND b.inviter_user_id = ? AND b.is_delete = 0
		ORDER BY b.id ASC`, siteCode, inviterID)
	if err != nil {
		return nil, err
	}
	friends := make([]friendMonthMetrics, 0)
	for rows.Next() {
		var fm friendMonthMetrics
		var nick string
		var hiddenInt int
		if err := rows.Scan(&fm.BindingID, &fm.FriendUserID, &fm.FriendPublicUID, &nick, &hiddenInt, &fm.BoundAt); err != nil {
			_ = rows.Close()
			return nil, err
		}
		fm.DisplayName = MaskAnonymousName(fm.FriendPublicUID, nick, hiddenInt == 1)
		friends = append(friends, fm)
	}
	_ = rows.Close()

	for i := range friends {
		f := &friends[i]
		// Authoritative net paid top-ups in month: settled TOPUP - chargeback reversals
		var paidTopup, chargebacks int64
		if err := q.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(credit_amount_minor), 0)
			FROM br_payment_attempts
			WHERE site_code = ? AND user_id = ? AND purpose = 'TOPUP' AND status = 'SETTLED' AND is_delete = 0
			  AND COALESCE(paid_at, settled_at, created_at) >= ? AND COALESCE(paid_at, settled_at, created_at) < ?`,
			siteCode, f.FriendUserID, startUTC, endUTC).Scan(&paidTopup); err != nil {
			return nil, err
		}
		if err := q.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(amount_minor), 0)
			FROM br_user_rail_net_deposit_events
			WHERE site_code = ? AND user_id = ? AND event_type = 'CHARGEBACK_REVERSAL' AND is_delete = 0
			  AND created_at >= ? AND created_at < ?`,
			siteCode, f.FriendUserID, startUTC, endUTC).Scan(&chargebacks); err != nil {
			return nil, err
		}
		netTopup := paidTopup - chargebacks
		if netTopup < 0 {
			netTopup = 0
		}
		f.PaidTopupMinor = netTopup

		// Authoritative fresh paid pack draw spend in month (strictly paid_debit_minor, NEVER free/sellback inflation)
		var paidDraw int64
		if err := q.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(paid_debit_minor), 0)
			FROM br_pack_draw_orders
			WHERE site_code = ? AND user_id = ? AND is_delete = 0
			  AND created_at >= ? AND created_at < ?`,
			siteCode, f.FriendUserID, startUTC, endUTC).Scan(&paidDraw); err != nil {
			return nil, err
		}
		f.PaidDrawMinor = paidDraw

		// Qualifying base = min(net paid top-up, paid pack draw spend)
		qBase := netTopup
		if paidDraw < qBase {
			qBase = paidDraw
		}
		f.QualifyingBase = qBase

		// Already accrued this month for this friend
		var accBase, accReb int64
		var accCnt int
		if err := q.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(base_minor), 0), COALESCE(SUM(rebate_minor), 0), COUNT(*)
			FROM mkt_referral_accruals
			WHERE site_code = ? AND inviter_user_id = ? AND invitee_user_id = ? AND month_key = ? AND is_delete = 0`,
			siteCode, inviterID, f.FriendUserID, monthKey).Scan(&accBase, &accReb, &accCnt); err != nil {
			return nil, err
		}
		f.AccruedBase = accBase
		f.ClaimedRebate = accReb
		f.AlreadyCounted = accCnt > 0
		if qBase > accBase {
			f.DeltaBase = qBase - accBase
		}
	}
	return friends, nil
}

func (s *Service) GetMySummaryAndFriends(ctx context.Context, siteCode string, userID idgen.ID, publicUID string) (Summary, []FriendRow, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	st, err := s.siteRepo.GetSite(ctx, site)
	if err != nil || !st.IsEnabled {
		return Summary{}, nil, ErrNotFound
	}
	now := s.clock().UTC()
	monthKey, startUTC, endUTC, err := SiteMonthBounds(now, st.IANATimezone)
	if err != nil {
		return Summary{}, nil, err
	}
	myCode, err := s.GetOrCreateMyCode(ctx, site, userID, publicUID)
	if err != nil {
		return Summary{}, nil, err
	}

	var uFirstDep int
	var uCreated time.Time
	if err := s.db.QueryRowContext(ctx, `
		SELECT first_deposit_completed, created_at FROM bd_users WHERE id = ? AND is_delete = 0`, userID).
		Scan(&uFirstDep, &uCreated); err != nil {
		return Summary{}, nil, err
	}

	var boundInviterUID string
	_ = s.db.QueryRowContext(ctx, `
		SELECT u.public_uid
		FROM mkt_referral_bindings b
		JOIN bd_users u ON u.id = b.inviter_user_id
		WHERE b.invitee_user_id = ? AND b.is_delete = 0`, userID).Scan(&boundInviterUID)

	var cfg Config
	var enabledInt int
	cfgOK := s.db.QueryRowContext(ctx, `
		SELECT id, is_enabled, rebate_bps, monthly_friend_cap, monthly_rebate_cap_minor, escrow_pool_code
		FROM mkt_referral_configs WHERE site_code = ? AND is_delete = 0`, site).
		Scan(&cfg.ID, &enabledInt, &cfg.RebateBps, &cfg.MonthlyFriendCap, &cfg.MonthlyRebateCapMinor, &cfg.EscrowPoolCode) == nil
	cfg.IsEnabled = cfgOK && enabledInt == 1

	var mqFriends, mqAccrued int64
	_ = s.db.QueryRowContext(ctx, `
		SELECT qualified_friends_count, accrued_rebate_minor
		FROM mkt_referral_monthly_quotas
		WHERE site_code = ? AND inviter_user_id = ? AND month_key = ? AND is_delete = 0`,
		site, userID, monthKey).Scan(&mqFriends, &mqAccrued)

	metrics, err := s.computeFriendsMonthMetrics(ctx, s.db, site, userID, monthKey, startUTC, endUTC)
	if err != nil {
		return Summary{}, nil, err
	}

	// Simulate monthly friend cap & monthly rebate cap to show exact claimable amount
	remFriends := cfg.MonthlyFriendCap - mqFriends
	if remFriends < 0 {
		remFriends = 0
	}
	remRebate := cfg.MonthlyRebateCapMinor - mqAccrued
	if remRebate < 0 {
		remRebate = 0
	}
	var totalClaimable int64
	friendRows := make([]FriendRow, 0, len(metrics))
	for _, fm := range metrics {
		var claimable int64
		if cfg.IsEnabled && fm.DeltaBase > 0 && remRebate > 0 {
			if fm.AlreadyCounted || remFriends > 0 {
				rawReb := ComputeRebateMinor(fm.DeltaBase, cfg.RebateBps)
				if rawReb > 0 {
					if rawReb > remRebate {
						rawReb = remRebate
					}
					claimable = rawReb
					remRebate -= rawReb
					if !fm.AlreadyCounted {
						remFriends--
					}
					totalClaimable += claimable
				}
			}
		}
		friendRows = append(friendRows, FriendRow{
			BindingID:            fm.BindingID,
			FriendPublicUID:      fm.FriendPublicUID,
			DisplayName:          fm.DisplayName,
			BoundAt:              fm.BoundAt,
			MonthPaidTopupMinor:  fm.PaidTopupMinor,
			MonthPaidDrawMinor:   fm.PaidDrawMinor,
			MonthQualifyingBase:  fm.QualifyingBase,
			MonthAccruedBase:     fm.AccruedBase,
			MonthClaimedRebate:   fm.ClaimedRebate,
			MonthClaimableRebate: claimable,
		})
	}

	winExp := uCreated.UTC().Add(BindWindowDuration)
	canBind := cfg.IsEnabled && boundInviterUID == "" && uFirstDep == 0 && now.Before(winExp)

	return Summary{
		SiteCode:                site,
		Currency:                st.Currency,
		DisplaySymbol:           st.DisplaySymbol,
		DisplayDecimals:         st.DisplayDecimals,
		ProgramEnabled:          cfg.IsEnabled,
		RebateBps:               cfg.RebateBps,
		MyReferralCode:          myCode,
		BoundInviterUID:         boundInviterUID,
		CanBindNow:              canBind,
		BindWindowExpiresAt:     winExp,
		MonthKey:                monthKey,
		TotalFriendsCount:       int64(len(metrics)),
		MonthQualifiedFriends:   mqFriends,
		MonthlyFriendCap:        cfg.MonthlyFriendCap,
		MonthClaimedRebateMinor: mqAccrued,
		MonthlyRebateCapMinor:   cfg.MonthlyRebateCapMinor,
		MonthClaimableMinor:     totalClaimable,
	}, friendRows, nil
}

// ClaimMyRebates atomically calculates and dispenses all claimable current-month referral rebates
// strictly respecting T0-1 lock order: L1 (bd_users -> br_wallet_accounts) -> L5d (mkt_referral_*) -> L5e (br_treasury_escrow_pools).
func (s *Service) ClaimMyRebates(ctx context.Context, siteCode string, inviterID idgen.ID, inviterPublicUID string) (ClaimResult, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if s.promoGate != nil {
		if err := s.promoGate(ctx, site, inviterID); err != nil {
			return ClaimResult{}, ErrPromoRiskRestricted
		}
	}
	st, err := s.siteRepo.GetSite(ctx, site)
	if err != nil || !st.IsEnabled {
		return ClaimResult{}, ErrNotFound
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	monthKey, startUTC, endUTC, err := SiteMonthBounds(now, st.IANATimezone)
	if err != nil {
		return ClaimResult{}, err
	}
	fxRate, fxOK, err := s.fxSvc.GetEffectiveRate(ctx, site, now)
	if err != nil || !fxOK || fxRate.SellRateMicro <= 0 {
		return ClaimResult{}, ErrFXUnavailable
	}
	actor := "usr:" + inviterPublicUID

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return ClaimResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1a -> 1c] Lock bd_users -> br_wallet_accounts BEFORE any L5d/L5e lock
	var uSite, uCur string
	var frozenInt, firstDepInt int
	if err := tx.QueryRowContext(ctx, `
		SELECT site_code, home_currency, is_frozen, first_deposit_completed
		FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, inviterID).
		Scan(&uSite, &uCur, &frozenInt, &firstDepInt); err != nil {
		return ClaimResult{}, err
	}
	if uSite != site {
		return ClaimResult{}, ErrSiteMismatch
	}
	if frozenInt == 1 {
		return ClaimResult{}, ErrAccountFrozen
	}
	if err := s.dispenser.LockOrInitWalletTx(ctx, tx, uSite, uCur, inviterID, actor, now); err != nil {
		return ClaimResult{}, err
	}
	firstDepCompleted := firstDepInt == 1

	// [T0-1 Layer 5d] Lock mkt_referral_configs + mkt_referral_monthly_quotas
	var enabledInt int
	var rebateBps, friendCap, rebateCap int64
	var poolCode string
	err = tx.QueryRowContext(ctx, `
		SELECT is_enabled, rebate_bps, monthly_friend_cap, monthly_rebate_cap_minor, escrow_pool_code
		FROM mkt_referral_configs WHERE site_code = ? AND is_delete = 0 FOR UPDATE`, site).
		Scan(&enabledInt, &rebateBps, &friendCap, &rebateCap, &poolCode)
	if errors.Is(err, sql.ErrNoRows) || enabledInt != 1 {
		return ClaimResult{}, ErrReferralPaused
	}
	if err != nil {
		return ClaimResult{}, err
	}

	mqID, err := s.idGen.NextID()
	if err != nil {
		return ClaimResult{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO mkt_referral_monthly_quotas (
			id, site_code, inviter_user_id, month_key, currency,
			qualified_friends_count, accrued_rebate_minor, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, 0, 0, 1, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE version = version`,
		mqID, site, inviterID, monthKey, uCur, actor, actor, now, now); err != nil {
		return ClaimResult{}, err
	}
	var lockedMQID idgen.ID
	var mqFriends, mqAccrued int64
	if err := tx.QueryRowContext(ctx, `
		SELECT id, qualified_friends_count, accrued_rebate_minor
		FROM mkt_referral_monthly_quotas
		WHERE site_code = ? AND inviter_user_id = ? AND month_key = ? AND is_delete = 0 FOR UPDATE`,
		site, inviterID, monthKey).Scan(&lockedMQID, &mqFriends, &mqAccrued); err != nil {
		return ClaimResult{}, err
	}

	metrics, err := s.computeFriendsMonthMetrics(ctx, tx, site, inviterID, monthKey, startUTC, endUTC)
	if err != nil {
		return ClaimResult{}, err
	}

	remFriends := friendCap - mqFriends
	if remFriends < 0 {
		remFriends = 0
	}
	remRebate := rebateCap - mqAccrued
	if remRebate < 0 {
		remRebate = 0
	}

	var totalClaimed int64
	var newlyQualifiedFriends int64
	claimedFriendEntries := 0
	var finalBucket string
	fxID := fxRate.ID

	for _, fm := range metrics {
		if fm.DeltaBase <= 0 || remRebate <= 0 {
			continue
		}
		if !fm.AlreadyCounted && remFriends <= 0 {
			continue
		}
		rebMinor := ComputeRebateMinor(fm.DeltaBase, rebateBps)
		if rebMinor <= 0 {
			continue
		}
		if rebMinor > remRebate {
			rebMinor = remRebate
		}
		costMicro := marketing.ConvertMinorToMicroUSDByFX(rebMinor, st.DisplayDecimals, fxRate.SellRateMicro, true)
		if costMicro <= 0 {
			costMicro = 1
		}

		accID, err := s.idGen.NextID()
		if err != nil {
			return ClaimResult{}, err
		}
		accNo := fmt.Sprintf("REF%s%016X", now.Format("20060102"), uint64(accID))
		idem := fmt.Sprintf("referral:%s:%d:%d:%d", monthKey, inviterID, fm.FriendUserID, accID)

		dispOut, err := s.dispenser.DispenseMarketingCreditTx(ctx, tx, mktport.DispenseCreditInput{
			SiteCode:              site,
			Currency:              uCur,
			UserID:                inviterID,
			FirstDepositCompleted: firstDepCompleted,
			CampaignDomain:        GrantDomainRef,
			CampaignID:            "REFERRAL:" + monthKey,
			TriggerRefType:        "REFERRAL_ACCRUAL",
			TriggerRefID:          accID.String(),
			WalletEntryType:       "REFERRAL_REBATE",
			AmountMinor:           rebMinor,
			AmountMicroUSD:        costMicro,
			FXRateSnapshotID:      &fxID,
			EscrowPoolCode:        poolCode,
			DetailLabel:           fmt.Sprintf("Referral Rebate %s (%s)", monthKey, fm.FriendPublicUID),
			IdempotencyKey:        idem,
			Actor:                 actor,
			NowUTC:                now,
		})
		if err != nil {
			return ClaimResult{}, err
		}

		if _, err := tx.ExecContext(ctx, `
			INSERT INTO mkt_referral_accruals (
				id, accrual_no, site_code, month_key, inviter_user_id, invitee_user_id, binding_id,
				currency, base_minor, rebate_bps, rebate_minor, cost_micro_usd, credit_bucket,
				grant_id, idempotency_key, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
			accID, accNo, site, monthKey, inviterID, fm.FriendUserID, fm.BindingID,
			uCur, fm.DeltaBase, rebateBps, rebMinor, costMicro, dispOut.CreditBucket,
			dispOut.GrantID, idem, actor, actor, now, now); err != nil {
			return ClaimResult{}, err
		}

		remRebate -= rebMinor
		totalClaimed += rebMinor
		claimedFriendEntries++
		finalBucket = dispOut.CreditBucket
		if !fm.AlreadyCounted {
			remFriends--
			newlyQualifiedFriends++
		}
	}

	if totalClaimed <= 0 {
		return ClaimResult{}, ErrNothingToClaim
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE mkt_referral_monthly_quotas
		SET qualified_friends_count = qualified_friends_count + ?,
		    accrued_rebate_minor = accrued_rebate_minor + ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, newlyQualifiedFriends, totalClaimed, actor, now, lockedMQID); err != nil {
		return ClaimResult{}, err
	}

	if err := tx.Commit(); err != nil {
		return ClaimResult{}, err
	}
	return ClaimResult{
		MonthKey:            monthKey,
		Currency:            uCur,
		ClaimedMinor:        totalClaimed,
		ClaimedFriendsCount: claimedFriendEntries,
		CreditBucket:        finalBucket,
	}, nil
}

// ==================== Admin Referral Config & Audit ====================

type UpsertConfigRequest struct {
	InviteeBonusEnabled   bool   `json:"invitee_bonus_enabled"`
	InviteeBonusBps       int64  `json:"invitee_bonus_bps"`
	InviteeBonusCapMinor  int64  `json:"invitee_bonus_cap_minor"`
	SiteCode              string `json:"site_code"`
	IsEnabled             bool   `json:"is_enabled"`
	RebateBps             int64  `json:"rebate_bps"`
	MonthlyFriendCap      int64  `json:"monthly_friend_cap"`
	MonthlyRebateCapMinor int64  `json:"monthly_rebate_cap_minor"`
	EscrowPoolCode        string `json:"escrow_pool_code"`
}

func (s *Service) GetAdminConfig(ctx context.Context, op adminauth.Operator, siteCode string) (*Config, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	var c Config
	var en int
	err := s.db.QueryRowContext(ctx, `
		SELECT id, site_code, currency, is_enabled, rebate_bps, monthly_friend_cap, monthly_rebate_cap_minor, escrow_pool_code, version, updated_at,invitee_bonus_enabled,invitee_bonus_bps,invitee_bonus_cap_minor
		FROM mkt_referral_configs WHERE site_code = ? AND is_delete = 0`, site).
		Scan(&c.ID, &c.SiteCode, &c.Currency, &en, &c.RebateBps, &c.MonthlyFriendCap, &c.MonthlyRebateCapMinor, &c.EscrowPoolCode, &c.Version, &c.UpdatedAt, &c.InviteeBonusEnabled, &c.InviteeBonusBps, &c.InviteeBonusCapMinor)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	c.IsEnabled = en == 1
	return &c, nil
}

func (s *Service) UpsertAdminConfig(ctx context.Context, op adminauth.Operator, req UpsertConfigRequest, requestID string) (Config, error) {
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if !op.CanAccessSite(site) {
		return Config{}, adminauth.ErrSiteForbidden
	}
	if req.InviteeBonusBps < 0 || req.InviteeBonusBps > 10000 || req.InviteeBonusCapMinor < 0 || req.InviteeBonusCapMinor > 9007199254740991 || (req.InviteeBonusEnabled && (req.InviteeBonusBps == 0 || req.InviteeBonusCapMinor == 0)) {
		return Config{}, fmt.Errorf("%w: invitee bonus requires 1..10000 bps and a positive cap in minor units", ErrInvalidInput)
	}
	if req.RebateBps < 1 || req.RebateBps > 2000 || req.MonthlyFriendCap < 1 || req.MonthlyRebateCapMinor <= 0 {
		return Config{}, fmt.Errorf("%w: rebate_bps in 1..2000, monthly_friend_cap>=1, monthly_rebate_cap_minor>0 required", ErrInvalidInput)
	}
	poolCode := strings.ToUpper(strings.TrimSpace(req.EscrowPoolCode))
	var pStatus string
	if err := s.db.QueryRowContext(ctx, `
		SELECT status FROM br_treasury_escrow_pools WHERE pool_code = ? AND site_code = ? AND is_delete = 0`, poolCode, site).
		Scan(&pStatus); err != nil || pStatus != "ACTIVE" {
		return Config{}, ErrEscrowPoolInvalid
	}
	st, err := s.siteRepo.GetSite(ctx, site)
	if err != nil {
		return Config{}, ErrNotFound
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := op.ActorTag()
	enInt := 0
	if req.IsEnabled {
		enInt = 1
	}

	var existID idgen.ID
	var existVer uint64
	err = s.db.QueryRowContext(ctx, `SELECT id, version FROM mkt_referral_configs WHERE site_code = ? AND is_delete = 0`, site).Scan(&existID, &existVer)
	if errors.Is(err, sql.ErrNoRows) {
		newID, err := s.idGen.NextID()
		if err != nil {
			return Config{}, err
		}
		if _, err := s.db.ExecContext(ctx, `
			INSERT INTO mkt_referral_configs (
				id, site_code, currency, is_enabled, rebate_bps, monthly_friend_cap, monthly_rebate_cap_minor,
				escrow_pool_code, version, is_delete, create_by, update_by, created_at, updated_at,invitee_bonus_enabled,invitee_bonus_bps,invitee_bonus_cap_minor
 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?,?,?,?)`,
			newID, site, st.Currency, enInt, req.RebateBps, req.MonthlyFriendCap, req.MonthlyRebateCapMinor,
			poolCode, actor, actor, now, now, req.InviteeBonusEnabled, req.InviteeBonusBps, req.InviteeBonusCapMinor); err != nil {
			return Config{}, err
		}
		existID = newID
		existVer = 1
	} else if err == nil {
		if _, err := s.db.ExecContext(ctx, `
			UPDATE mkt_referral_configs
			SET is_enabled = ?, rebate_bps = ?, monthly_friend_cap = ?, monthly_rebate_cap_minor = ?,
			    escrow_pool_code = ?, version = version + 1, update_by = ?, updated_at = ?,invitee_bonus_enabled=?,invitee_bonus_bps=?,invitee_bonus_cap_minor=?
			WHERE id = ?`, enInt, req.RebateBps, req.MonthlyFriendCap, req.MonthlyRebateCapMinor, poolCode, actor, now, req.InviteeBonusEnabled, req.InviteeBonusBps, req.InviteeBonusCapMinor, existID); err != nil {
			return Config{}, err
		}
		existVer++
	} else {
		return Config{}, err
	}

	out := Config{
		ID:                  existID,
		SiteCode:            site,
		Currency:            st.Currency,
		IsEnabled:           req.IsEnabled,
		InviteeBonusEnabled: req.InviteeBonusEnabled, InviteeBonusBps: req.InviteeBonusBps, InviteeBonusCapMinor: req.InviteeBonusCapMinor,
		RebateBps:             req.RebateBps,
		MonthlyFriendCap:      req.MonthlyFriendCap,
		MonthlyRebateCapMinor: req.MonthlyRebateCapMinor,
		EscrowPoolCode:        poolCode,
		Version:               existVer,
		UpdatedAt:             now,
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, site, "REFERRAL_CONFIG_UPSERT", "REFERRAL_CONFIG", site, requestID, nil, out)
	}
	return out, nil
}

func (s *Service) ListAdminBindings(ctx context.Context, op adminauth.Operator, siteCode string, limit int) ([]AdminBindingRow, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT b.id, b.site_code, u1.public_uid, u2.public_uid, b.referral_code, b.bound_at
		FROM mkt_referral_bindings b
		JOIN bd_users u1 ON u1.id = b.inviter_user_id
		JOIN bd_users u2 ON u2.id = b.invitee_user_id
		WHERE b.site_code = ? AND b.is_delete = 0
		ORDER BY b.id DESC LIMIT ?`, site, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]AdminBindingRow, 0)
	for rows.Next() {
		var r AdminBindingRow
		if err := rows.Scan(&r.ID, &r.SiteCode, &r.InviterUID, &r.InviteeUID, &r.ReferralCode, &r.BoundAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Service) ListAdminAccruals(ctx context.Context, op adminauth.Operator, siteCode string, limit int) ([]AdminAccrualRow, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT a.id, a.accrual_no, a.site_code, a.month_key, u1.public_uid, u2.public_uid,
		       a.currency, a.base_minor, a.rebate_bps, a.rebate_minor, a.cost_micro_usd, a.credit_bucket, a.created_at
		FROM mkt_referral_accruals a
		JOIN bd_users u1 ON u1.id = a.inviter_user_id
		JOIN bd_users u2 ON u2.id = a.invitee_user_id
		WHERE a.site_code = ? AND a.is_delete = 0
		ORDER BY a.id DESC LIMIT ?`, site, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]AdminAccrualRow, 0)
	for rows.Next() {
		var r AdminAccrualRow
		if err := rows.Scan(&r.ID, &r.AccrualNo, &r.SiteCode, &r.MonthKey, &r.InviterUID, &r.InviteeUID,
			&r.Currency, &r.BaseMinor, &r.RebateBps, &r.RebateMinor, &r.CostMicroUSD, &r.CreditBucket, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}
