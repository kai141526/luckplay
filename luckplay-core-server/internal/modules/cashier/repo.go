package cashier

import (
	"context"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/kernel/solvency"
	"luckplay-core-server/internal/platform/idgen"
)

type CreateAttemptResult struct {
	Attempt  PaymentAttempt
	Existing bool
}

type SettleAttemptParams struct {
	AttemptID             idgen.ID
	Callback              PayinCallbackMessage
	PaidAtUTC             time.Time
	NowUTC                time.Time
	QualifiesFirstDeposit bool
	CooldownSeconds       int64
	Actor                 string
	NewID                 func() (idgen.ID, error)
}

// Repository encapsulates all atomic DB operations for wallets, rail watermarks, payment attempts,
// treasury solvency, and transactional outbox events.
type Repository interface {
	// Read-only player queries (100% Zone 2 MySQL, zero 3rd-party calls)
	GetWalletAccount(ctx context.Context, userID idgen.ID) (ledger.Account, bool, error)
	GetUserSummaryState(ctx context.Context, userID idgen.ID) (siteCode, homeCurrency string, isFrozen, firstDepCompleted bool, activePrimaryRail string, err error)
	ListTopupAttemptsCursor(ctx context.Context, siteCode string, userID idgen.ID, cursorID idgen.ID, limit int) ([]PaymentAttempt, error)
	FindAttemptByNo(ctx context.Context, attemptNo string) (PaymentAttempt, error)

	// 3-phase lock-free topup creation (§5.10.3)
	CreateInitiatedAttemptTx(ctx context.Context, attempt PaymentAttempt, actor string) (CreateAttemptResult, error)
	MarkAttemptPendingPayTx(ctx context.Context, attemptID idgen.ID, providerCode, providerOrderNo, cashierURL, actor string, nowUTC time.Time) (PaymentAttempt, error)
	MarkAttemptCreateFailedTx(ctx context.Context, attemptID idgen.ID, reason, actor string, nowUTC time.Time) error
	MarkAttemptExpiredTx(ctx context.Context, attemptID idgen.ID, actor string, nowUTC time.Time) error

	// Atomic settlement obeying strict T0-1 Global Lock Order:
	// bd_users(id) -> br_wallet_accounts(user_id) -> br_user_rail_net_deposits(user_id, rail)
	// -> br_payment_attempts(id) -> br_treasury_solvency(site_code) -> br_rail_cover_buckets(site_code, rail)
	SettlePayinCallbackTx(ctx context.Context, params SettleAttemptParams) (SettlementOutcome, error)

	// Admin reserve seeding & inspection (:9443)
	SeedTreasuryReserveTx(ctx context.Context, siteCode string, rail ledger.Rail, addMicroUSD int64, actor string, nowUTC time.Time) (TreasurySeedResult, error)
	ListTreasurySnapshots(ctx context.Context) ([]solvency.SiteState, []solvency.RailCoverBucket, error)

	// Admin payment anomaly audit & manual refund closeout (:9443)
	FindAttemptByID(ctx context.Context, attemptID idgen.ID) (PaymentAttempt, error)
	ListAdminPaymentAnomalies(ctx context.Context, filter ListPaymentAnomaliesFilter, nowUTC time.Time) ([]PaymentAnomalyItem, PaymentAnomalySummary, error)
	CreatePaymentAnomalyResolutionTx(ctx context.Context, rec PaymentAnomalyResolution) (PaymentAnomalyResolution, error)

	// Inspection helpers for verification/tests
	GetRailWatermark(ctx context.Context, userID idgen.ID, rail ledger.Rail) (ledger.RailWatermarkState, bool, error)
	ListOutboxEventsByAggregate(ctx context.Context, aggregateType, aggregateID string) ([]OutboxEventRow, error)
}
