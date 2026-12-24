package playernotif

import (
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

const (
	ConsumerInboxNotifier   = "player_inbox_notifier"
	ConsumerBroadcastFanout = "player_broadcast_fanout"

	EventShortageChoiceRequired = "SHORTAGE_CHOICE_REQUIRED"
	EventCashoutLegFailed       = "CASHOUT_LEG_FAILED"
	EventParcelShipped          = "PARCEL_SHIPPED"
	EventShortageCompensated    = "SHORTAGE_COMPENSATED"
	EventCashoutPaid            = "CASHOUT_PAID"
	EventTopupSettled           = "TOPUP_SETTLED"
	EventMarketingRewardGranted = "MARKETING_REWARD_GRANTED"
	EventPlayerBroadcastCreated = "PLAYER_BROADCAST_CREATED"

	CategoryActionRequired = "ACTION_REQUIRED"
	CategoryOrder          = "ORDER"
	CategoryWallet         = "WALLET"
	CategoryReward         = "REWARD"
	CategorySystem         = "SYSTEM"

	PriorityUrgent = "URGENT"
	PriorityNormal = "NORMAL"

	PopupKindAnnouncement   = "ANNOUNCEMENT"
	PopupKindCampaignPoster = "CAMPAIGN_POSTER"
	PopupKindMaintenance    = "MAINTENANCE"

	PopupScopeAllUsers = "ALL_USERS"
	PopupScopeLoggedIn = "LOGGED_IN"
	PopupScopeTargeted = "TARGETED"

	PopupFreqOnce      = "ONCE"
	PopupFreqDailyOnce = "DAILY_ONCE"

	PopupStatusDraft     = "DRAFT"
	PopupStatusPublished = "PUBLISHED"
	PopupStatusArchived  = "ARCHIVED"

	SendScopeSingle       = "SINGLE"
	SendScopeBatchUIDs    = "BATCH_UIDS"
	SendScopeAllSiteUsers = "ALL_SITE_USERS"

	BatchStatusQueued    = "QUEUED"
	BatchStatusSending   = "SENDING"
	BatchStatusCompleted = "COMPLETED"
	BatchStatusFailed    = "FAILED"

	ClearScopeReadOnly = "READ_ONLY"
	ClearScopeAll      = "ALL"

	MaxBatchItemIDs  = 100
	MaxBatchTargetUI = 200
)

var (
	ErrInvalidInput    = errors.New("playernotif: invalid input")
	ErrNotFound        = errors.New("playernotif: record not found")
	ErrForbidden       = errors.New("playernotif: forbidden")
	ErrVersionConflict = errors.New("playernotif: version conflict")
	ErrMissingLocale   = errors.New("playernotif: missing required site language translation")
	ErrInvalidRoute    = errors.New("playernotif: action or redirect route is not in whitelist")
	ErrUnknownTargets  = errors.New("playernotif: one or more target public_uids do not exist in site")
)

var allowedRoutePrefixes = []string{
	"/packs",
	"/vault",
	"/orders",
	"/rewards",
	"/cashier",
	"/faq",
	"/profile",
}

// ValidateWhitelistRoute guarantees zero open-redirects or script injection.
func ValidateWhitelistRoute(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", nil
	}
	if len(s) > 128 || !strings.HasPrefix(s, "/") || strings.HasPrefix(s, "//") {
		return "", ErrInvalidRoute
	}
	lower := strings.ToLower(s)
	if strings.Contains(lower, "javascript:") || strings.Contains(lower, "data:") || strings.Contains(s, "\\") {
		return "", ErrInvalidRoute
	}
	u, err := url.Parse(s)
	if err != nil || u.Scheme != "" || u.Host != "" {
		return "", ErrInvalidRoute
	}
	path := u.Path
	matched := false
	for _, p := range allowedRoutePrefixes {
		if path == p || strings.HasPrefix(path, p+"/") {
			matched = true
			break
		}
	}
	if !matched {
		return "", ErrInvalidRoute
	}
	return s, nil
}

func IsValidCategory(cat string) bool {
	switch cat {
	case CategoryActionRequired, CategoryOrder, CategoryWallet, CategoryReward, CategorySystem:
		return true
	default:
		return false
	}
}

func IsValidPriority(prio string) bool {
	return prio == PriorityUrgent || prio == PriorityNormal
}

func IsValidPopupKind(k string) bool {
	return k == PopupKindAnnouncement || k == PopupKindCampaignPoster || k == PopupKindMaintenance
}

func IsValidPopupScope(s string) bool {
	return s == PopupScopeAllUsers || s == PopupScopeLoggedIn || s == PopupScopeTargeted
}

func IsValidPopupFreq(f string) bool {
	return f == PopupFreqOnce || f == PopupFreqDailyOnce
}

func IsValidSendScope(s string) bool {
	return s == SendScopeSingle || s == SendScopeBatchUIDs || s == SendScopeAllSiteUsers
}

type PlayerNotification struct {
	ID           idgen.ID          `json:"id"`
	SiteCode     string            `json:"site_code"`
	Category     string            `json:"category"`
	NotifType    string            `json:"notif_type"`
	Priority     string            `json:"priority"`
	TitleKey     string            `json:"title_key,omitempty"`
	BodyKey      string            `json:"body_key,omitempty"`
	Params       map[string]any    `json:"params"`
	Title        string            `json:"title,omitempty"`
	Body         string            `json:"body,omitempty"`
	TitleI18n    map[string]string `json:"title_i18n,omitempty"`
	BodyI18n     map[string]string `json:"body_i18n,omitempty"`
	ActionRoute  string            `json:"action_route,omitempty"`
	ActionParams map[string]any    `json:"action_params,omitempty"`
	RefType      string            `json:"ref_type,omitempty"`
	RefID        string            `json:"ref_id,omitempty"`
	IsRead       bool              `json:"is_read"`
	ReadAt       *time.Time        `json:"read_at,omitempty"`
	CreatedAt    time.Time         `json:"created_at"`
}

type NotificationSummary struct {
	UnreadCount       int                 `json:"unread_count"`
	UrgentUnreadCount int                 `json:"urgent_unread_count"`
	LatestUrgent      *PlayerNotification `json:"latest_urgent,omitempty"`
}

type ListNotificationsFilter struct {
	Category   string
	UnreadOnly bool
	Locale     string
	CursorID   uint64
	Limit      int
}

type ListNotificationsResult struct {
	Items             []PlayerNotification `json:"items"`
	NextCursor        string               `json:"next_cursor,omitempty"`
	HasMore           bool                 `json:"has_more"`
	UnreadCount       int                  `json:"unread_count"`
	UrgentUnreadCount int                  `json:"urgent_unread_count"`
}

type BatchIDsRequest struct {
	IDs []idgen.ID `json:"ids"`
}

type ReadAllRequest struct {
	Category string `json:"category,omitempty"`
}

type ClearNotificationsRequest struct {
	Scope    string `json:"scope"` // READ_ONLY | ALL
	Category string `json:"category,omitempty"`
}

type PublicPopup struct {
	ID               idgen.ID  `json:"id"`
	PopupCode        string    `json:"popup_code"`
	PopupKind        string    `json:"popup_kind"`
	TargetScope      string    `json:"target_scope"`
	Title            string    `json:"title"`
	Body             string    `json:"body"`
	CTALabel         string    `json:"cta_label,omitempty"`
	ImageURL         string    `json:"image_url,omitempty"`
	RedirectRoute    string    `json:"redirect_route,omitempty"`
	DisplayFrequency string    `json:"display_frequency"`
	Priority         int       `json:"priority"`
	StartsAt         time.Time `json:"starts_at"`
	EndsAt           time.Time `json:"ends_at"`
}

type PublicPopupsResponse struct {
	Items         []PublicPopup `json:"items"`
	SiteCode      string        `json:"site_code"`
	SiteLocalDate string        `json:"site_local_date"`
	ServerTimeUTC time.Time     `json:"server_time_utc"`
}

type AdminPopup struct {
	ID               idgen.ID          `json:"id"`
	SiteCode         string            `json:"site_code"`
	PopupCode        string            `json:"popup_code"`
	PopupKind        string            `json:"popup_kind"`
	TargetScope      string            `json:"target_scope"`
	TargetUIDs       []string          `json:"target_uids,omitempty"`
	TargetCount      int               `json:"target_count"`
	DismissalCount   int               `json:"dismissal_count"`
	TitleEN          string            `json:"title_en"`
	TitleI18n        map[string]string `json:"title_i18n"`
	BodyEN           string            `json:"body_en"`
	BodyI18n         map[string]string `json:"body_i18n"`
	CTALabelEN       string            `json:"cta_label_en"`
	CTALabelI18n     map[string]string `json:"cta_label_i18n"`
	ImageURL         string            `json:"image_url"`
	ResolvedImageURL string            `json:"resolved_image_url,omitempty"`
	RedirectRoute    string            `json:"redirect_route"`
	DisplayFrequency string            `json:"display_frequency"`
	Priority         int               `json:"priority"`
	StartsAt         time.Time         `json:"starts_at"`
	EndsAt           time.Time         `json:"ends_at"`
	Status           string            `json:"status"`
	SyncToInbox      bool              `json:"sync_to_inbox"`
	Version          uint64            `json:"version"`
	UpdatedAt        time.Time         `json:"updated_at"`
}

type UpsertPopupRequest struct {
	SiteCode         string            `json:"site_code"`
	PopupCode        string            `json:"popup_code,omitempty"`
	PopupKind        string            `json:"popup_kind"`
	TargetScope      string            `json:"target_scope"`
	TargetUIDs       []string          `json:"target_uids,omitempty"`
	TitleEN          string            `json:"title_en"`
	TitleI18n        map[string]string `json:"title_i18n"`
	BodyEN           string            `json:"body_en"`
	BodyI18n         map[string]string `json:"body_i18n"`
	CTALabelEN       string            `json:"cta_label_en,omitempty"`
	CTALabelI18n     map[string]string `json:"cta_label_i18n,omitempty"`
	ImageURL         string            `json:"image_url,omitempty"`
	RedirectRoute    string            `json:"redirect_route,omitempty"`
	DisplayFrequency string            `json:"display_frequency"`
	Priority         int               `json:"priority"`
	StartsAt         string            `json:"starts_at"` // RFC3339 or site-local "YYYY-MM-DD HH:MM" / "YYYY-MM-DDTHH:MM"
	EndsAt           string            `json:"ends_at"`
	SyncToInbox      bool              `json:"sync_to_inbox"`
	ExpectedVersion  uint64            `json:"expected_version,omitempty"`
}

type SendPlayerMessageRequest struct {
	SiteCode       string            `json:"site_code"`
	SendScope      string            `json:"send_scope"` // SINGLE | BATCH_UIDS | ALL_SITE_USERS
	TargetUIDs     []string          `json:"target_uids,omitempty"`
	Category       string            `json:"category"`
	Priority       string            `json:"priority"`
	TitleEN        string            `json:"title_en"`
	TitleI18n      map[string]string `json:"title_i18n"`
	BodyEN         string            `json:"body_en"`
	BodyI18n       map[string]string `json:"body_i18n"`
	ActionRoute    string            `json:"action_route,omitempty"`
	IdempotencyKey string            `json:"idempotency_key,omitempty"`
}

type MessageBatchView struct {
	ID             idgen.ID          `json:"id"`
	BatchNo        string            `json:"batch_no"`
	SiteCode       string            `json:"site_code"`
	SendScope      string            `json:"send_scope"`
	Category       string            `json:"category"`
	Priority       string            `json:"priority"`
	TitleEN        string            `json:"title_en"`
	TitleI18n      map[string]string `json:"title_i18n"`
	BodyEN         string            `json:"body_en"`
	BodyI18n       map[string]string `json:"body_i18n"`
	ActionRoute    string            `json:"action_route"`
	SourcePopupID  *idgen.ID         `json:"source_popup_id,omitempty"`
	TargetUIDs     []string          `json:"target_uids,omitempty"`
	TargetCount    int               `json:"target_count"`
	DeliveredCount int               `json:"delivered_count"`
	Status         string            `json:"status"`
	CreateBy       string            `json:"create_by"`
	CreatedAt      time.Time         `json:"created_at"`
}

type AutoRuleInfo struct {
	EventType   string `json:"event_type"`
	Category    string `json:"category"`
	Priority    string `json:"priority"`
	SourceLabel string `json:"source_label"`
	Description string `json:"description"`
	ActionRoute string `json:"action_route"`
}

type ListBatchesResult struct {
	Items     []MessageBatchView `json:"items"`
	AutoRules []AutoRuleInfo     `json:"auto_rules"`
}

func StandardAutoRules() []AutoRuleInfo {
	return []AutoRuleInfo{
		{
			EventType:   EventShortageChoiceRequired,
			Category:    CategoryActionRequired,
			Priority:    PriorityUrgent,
			SourceLabel: "履约采购",
			Description: "仓库标记先挂卡缺货待玩家 48h 二选一（点击直达发货页并拉起缺货选择）",
			ActionRoute: "/orders?tab=shipping",
		},
		{
			EventType:   EventCashoutLegFailed,
			Category:    CategoryActionRequired,
			Priority:    PriorityUrgent,
			SourceLabel: "折现打款",
			Description: "某条打款腿确认失败，提醒玩家前往更换收款账户",
			ActionRoute: "/orders?tab=cashout",
		},
		{
			EventType:   EventParcelShipped,
			Category:    CategoryOrder,
			Priority:    PriorityNormal,
			SourceLabel: "盲发履约",
			Description: "实物包裹已录入运单号发出（携带脱敏运单号）",
			ActionRoute: "/orders?tab=shipping",
		},
		{
			EventType:   EventShortageCompensated,
			Category:    CategoryOrder,
			Priority:    PriorityNormal,
			SourceLabel: "缺货补偿",
			Description: "缺货现金赔付单或运费保价退差已生成",
			ActionRoute: "/orders?tab=shipping",
		},
		{
			EventType:   EventCashoutPaid,
			Category:    CategoryWallet,
			Priority:    PriorityNormal,
			SourceLabel: "折现结算",
			Description: "折现订单全额打款成功通知",
			ActionRoute: "/orders?tab=cashout",
		},
		{
			EventType:   EventTopupSettled,
			Category:    CategoryWallet,
			Priority:    PriorityNormal,
			SourceLabel: "充值入账",
			Description: "法币或 USDT 充值异步回调入账完成通知",
			ActionRoute: "/orders?tab=top-up",
		},
		{
			EventType:   EventMarketingRewardGranted,
			Category:    CategoryReward,
			Priority:    PriorityNormal,
			SourceLabel: "营销福利",
			Description: "首充赠金、周签、好友邀请返佣或后台定向直发到账",
			ActionRoute: "/rewards",
		},
	}
}

func pickLocalized(m map[string]string, locale, fallback string) string {
	loc := strings.TrimSpace(locale)
	if m != nil {
		if v := strings.TrimSpace(m[loc]); v != "" {
			return v
		}
		if v := strings.TrimSpace(m["en"]); v != "" {
			return v
		}
		for _, k := range []string{"zh-Hans", "zh-Hant", "th"} {
			if v := strings.TrimSpace(m[k]); v != "" {
				return v
			}
		}
	}
	return strings.TrimSpace(fallback)
}

func mustMarshalJSON(v any, empty string) string {
	if v == nil {
		return empty
	}
	raw, err := json.Marshal(v)
	if err != nil {
		return empty
	}
	return string(raw)
}
