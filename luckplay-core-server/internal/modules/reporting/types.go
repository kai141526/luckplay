package reporting

import (
	"errors"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

const (
	ConsumerSiteHourly = "reporting_site_hourly"
	ConsumerPackHourly = "reporting_pack_hourly"
	ActorReporting     = "sys:reporting"
)

var (
	ErrSiteForbidden = errors.New("reporting: operator not authorized for site")
	ErrSiteNotFound  = errors.New("reporting: site not found")
	ErrInvalidInput  = errors.New("reporting: invalid query parameters")
)

var SiteHourlyEventTypes = []string{
	"TOPUP_SETTLED",
	"PACK_DRAWN",
	"BUYBACK_SOLD",
	"CASHOUT_PAID",
	"PARCEL_SHIPPED",
	"SHORTAGE_COMPENSATED",
}

var PackHourlyEventTypes = []string{
	"PACK_DRAWN",
}

type SiteStatsTotals struct {
	TopupCount                uint64 `json:"topup_count"`
	TopupFiatMinor            uint64 `json:"topup_fiat_minor"`
	TopupCryptoMinor          uint64 `json:"topup_crypto_minor"`
	TopupTotalMinor           uint64 `json:"topup_total_minor"`
	TopupTotalMicroUSD        uint64 `json:"topup_total_micro_usd"`
	DrawOrderCount            uint64 `json:"draw_order_count"`
	DrawPackQty               uint64 `json:"draw_pack_qty"`
	DrawPaidMinor             uint64 `json:"draw_paid_minor"`
	DrawFreeMinor             uint64 `json:"draw_free_minor"`
	DrawFreeLockedMinor       uint64 `json:"draw_free_locked_minor"`
	DrawGrossMinor            uint64 `json:"draw_gross_minor"`
	DrawGrossMicroUSD         uint64 `json:"draw_gross_micro_usd"`
	DrawFMVOutMinor           uint64 `json:"draw_fmv_out_minor"`
	SellbackCount             uint64 `json:"sellback_count"`
	SellbackPaidMinor         uint64 `json:"sellback_paid_minor"`
	SellbackFreeMinor         uint64 `json:"sellback_free_minor"`
	SellbackFreeLockedMinor   uint64 `json:"sellback_free_locked_minor"`
	CashoutCount              uint64 `json:"cashout_count"`
	CashoutFiatMinor          uint64 `json:"cashout_fiat_minor"`
	CashoutCryptoMinor        uint64 `json:"cashout_crypto_minor"`
	CashoutGrossMinor         uint64 `json:"cashout_gross_minor"`
	CashoutFeeMinor           uint64 `json:"cashout_fee_minor"`
	CashoutNetMinor           uint64 `json:"cashout_net_minor"`
	CashoutNetMicroUSD        uint64 `json:"cashout_net_micro_usd"`
	ShipParcelCount           uint64 `json:"ship_parcel_count"`
	ShipFeeCollectedMinor     uint64 `json:"ship_fee_collected_minor"`
	ShipInsuranceReserveMinor uint64 `json:"ship_insurance_reserve_minor"`
	ShipCOGSMicroUSD          uint64 `json:"ship_cogs_micro_usd"`
	Ship3PLCostMicroUSD       uint64 `json:"ship_3pl_cost_micro_usd"`
	ShortageCompMicroUSD      uint64 `json:"shortage_comp_micro_usd"`
}

func (t *SiteStatsTotals) Add(other SiteStatsTotals) {
	t.TopupCount += other.TopupCount
	t.TopupFiatMinor += other.TopupFiatMinor
	t.TopupCryptoMinor += other.TopupCryptoMinor
	t.TopupTotalMinor += other.TopupTotalMinor
	t.TopupTotalMicroUSD += other.TopupTotalMicroUSD
	t.DrawOrderCount += other.DrawOrderCount
	t.DrawPackQty += other.DrawPackQty
	t.DrawPaidMinor += other.DrawPaidMinor
	t.DrawFreeMinor += other.DrawFreeMinor
	t.DrawFreeLockedMinor += other.DrawFreeLockedMinor
	t.DrawGrossMinor += other.DrawGrossMinor
	t.DrawGrossMicroUSD += other.DrawGrossMicroUSD
	t.DrawFMVOutMinor += other.DrawFMVOutMinor
	t.SellbackCount += other.SellbackCount
	t.SellbackPaidMinor += other.SellbackPaidMinor
	t.SellbackFreeMinor += other.SellbackFreeMinor
	t.SellbackFreeLockedMinor += other.SellbackFreeLockedMinor
	t.CashoutCount += other.CashoutCount
	t.CashoutFiatMinor += other.CashoutFiatMinor
	t.CashoutCryptoMinor += other.CashoutCryptoMinor
	t.CashoutGrossMinor += other.CashoutGrossMinor
	t.CashoutFeeMinor += other.CashoutFeeMinor
	t.CashoutNetMinor += other.CashoutNetMinor
	t.CashoutNetMicroUSD += other.CashoutNetMicroUSD
	t.ShipParcelCount += other.ShipParcelCount
	t.ShipFeeCollectedMinor += other.ShipFeeCollectedMinor
	t.ShipInsuranceReserveMinor += other.ShipInsuranceReserveMinor
	t.ShipCOGSMicroUSD += other.ShipCOGSMicroUSD
	t.Ship3PLCostMicroUSD += other.Ship3PLCostMicroUSD
	t.ShortageCompMicroUSD += other.ShortageCompMicroUSD
}

type DailySiteRow struct {
	BizDate string          `json:"biz_date"` // YYYY-MM-DD in requested timezone offset
	Stats   SiteStatsTotals `json:"stats"`
}

type RailCoverView struct {
	Rail                        string `json:"rail"`
	UnencumberedReserveMicroUSD int64  `json:"unencumbered_reserve_micro_usd"`
	CommittedLiabilityMicroUSD  int64  `json:"committed_liability_micro_usd"`
	CoverBps                    int64  `json:"cover_bps"` // 11000 = 110.00%; -1 when liability == 0
	Infinite                    bool   `json:"infinite"`
	Healthy                     bool   `json:"healthy"` // >= 11000 bps or infinite
}

type SolvencySnapshot struct {
	SiteCode                          string          `json:"site_code"`
	UnencumberedReserveMicroUSD       int64           `json:"unencumbered_reserve_micro_usd"`
	EligibleKeptCeilingMicroUSD       int64           `json:"eligible_kept_ceiling_micro_usd"`
	LockedPromoCeilingMicroUSD        int64           `json:"locked_promo_ceiling_micro_usd"`
	OrderPreReservedMicroUSD          int64           `json:"order_pre_reserved_micro_usd"`
	InflightPayoutsMicroUSD           int64           `json:"inflight_payouts_micro_usd"`
	HoldPayablesMicroUSD              int64           `json:"hold_payables_micro_usd"`
	UnprocuredFuturesExposureMicroUSD int64           `json:"unprocured_futures_exposure_micro_usd"`
	TotalCashLiabilityMicroUSD        int64           `json:"total_cash_liability_micro_usd"`
	SiteCoverBps                      int64           `json:"site_cover_bps"` // 11000 = 110.00%; -1 when liability == 0
	Infinite                          bool            `json:"infinite"`
	Healthy                           bool            `json:"healthy"`
	ReconcileOnly                     bool            `json:"reconcile_only"`
	Rails                             []RailCoverView `json:"rails"`
	SnapshotAtUTC                     time.Time       `json:"snapshot_at_utc"`
}

type OverviewQuery struct {
	SiteCode        string
	FromDate        string // YYYY-MM-DD
	ToDate          string // YYYY-MM-DD
	TZOffsetMinutes *int   // Optional; defaults to site IANA timezone offset
}

type OverviewResult struct {
	SiteCode        string           `json:"site_code"`
	Currency        string           `json:"currency"`
	DisplaySymbol   string           `json:"display_symbol"`
	DisplayDecimals uint8            `json:"display_decimals"`
	SiteIANATZ      string           `json:"site_iana_timezone"`
	TZOffsetMinutes int              `json:"tz_offset_minutes"`
	FromDate        string           `json:"from_date"`
	ToDate          string           `json:"to_date"`
	WindowStartUTC  time.Time        `json:"window_start_utc"`
	WindowEndUTC    time.Time        `json:"window_end_utc"`
	Totals          SiteStatsTotals  `json:"totals"`
	DailySeries     []DailySiteRow   `json:"daily_series"`
	Solvency        SolvencySnapshot `json:"solvency_snapshot"`
}

type PackRTPItem struct {
	PackID               idgen.ID `json:"pack_id"`
	PackCode             string   `json:"pack_code"`
	PackDisplayName      string   `json:"pack_display_name"`
	Currency             string   `json:"currency"`
	DrawOrderCount       uint64   `json:"draw_order_count"`
	DrawQty              uint64   `json:"draw_qty"`
	PaidSalesMinor       uint64   `json:"paid_sales_minor"`
	FreeSalesMinor       uint64   `json:"free_sales_minor"`
	FreeLockedSalesMinor uint64   `json:"free_locked_sales_minor"`
	GrossSalesMinor      uint64   `json:"gross_sales_minor"`
	GrossSalesMicroUSD   uint64   `json:"gross_sales_micro_usd"`
	FMVGrantedMinor      uint64   `json:"fmv_granted_minor"`
	TheoCostMicroUSD     uint64   `json:"theo_cost_micro_usd"`
	RealisedRTPBps       int64    `json:"realised_rtp_bps"` // fmv_granted * 10000 / gross_sales
	FreeShareBps         int64    `json:"free_share_bps"`   // (free + free_locked) * 10000 / gross_sales
	TheoRTPBps           int64    `json:"theo_rtp_bps"`     // theo_cost_micro_usd * 10000 / gross_sales_micro_usd
}

type PackRTPResult struct {
	SiteCode        string        `json:"site_code"`
	Currency        string        `json:"currency"`
	DisplaySymbol   string        `json:"display_symbol"`
	DisplayDecimals uint8         `json:"display_decimals"`
	SiteIANATZ      string        `json:"site_iana_timezone"`
	TZOffsetMinutes int           `json:"tz_offset_minutes"`
	FromDate        string        `json:"from_date"`
	ToDate          string        `json:"to_date"`
	WindowStartUTC  time.Time     `json:"window_start_utc"`
	WindowEndUTC    time.Time     `json:"window_end_utc"`
	Items           []PackRTPItem `json:"items"`
}
