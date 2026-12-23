package adminnotif

import (
	"encoding/json"
	"errors"

	"luckplay-core-server/internal/platform/idgen"
)

const (
	EventTypeAdminAlertCreated = "ADMIN_ALERT_CREATED"
	ConsumerExternalDispatch   = "admin_notif_external_dispatch"

	SeverityInfo     = "INFO"
	SeverityWarn     = "WARN"
	SeverityCritical = "CRITICAL"

	StatusOpen     = "OPEN"
	StatusAcked    = "ACKED"
	StatusResolved = "RESOLVED"

	ModeReserved    = "RESERVED"
	ModeMockSandbox = "MOCK_SANDBOX"
	ModeLive        = "LIVE"

	HealthUnchecked   = "UNCHECKED"
	HealthReady       = "READY"
	HealthUnavailable = "UNAVAILABLE"

	DispatchPending        = "PENDING"
	DispatchSent           = "SENT"
	DispatchMockSent       = "MOCK_SENT"
	DispatchCooldownDedup  = "COOLDOWN_DEDUPED"
	DispatchFailed         = "FAILED"
	DispatchSkipped        = "SKIPPED"
)

var (
	ErrNotFound       = errors.New("adminnotif: resource not found")
	ErrTemplateLocked = errors.New("adminnotif: critical template is locked and cannot be disabled")
	ErrInvalidInput   = errors.New("adminnotif: invalid input")
	ErrForbidden      = errors.New("adminnotif: access forbidden")
)

type NotificationSummaryDTO struct {
	UnreadCount       int    `json:"unread_count"`
	CriticalOpenCount int    `json:"critical_open_count"`
	AckedCount        int    `json:"acked_count"`
	ResolvedCount     int    `json:"resolved_count"`
	TotalCount        int    `json:"total_count"`
	LatestCriticalID  string `json:"latest_critical_id,omitempty"`
}

type NotificationDispatchDTO struct {
	ChannelCode  string `json:"channel_code"`
	Status       string `json:"status"`
	AttemptCount uint8  `json:"attempt_count"`
	ErrorSummary string `json:"error_summary,omitempty"`
	SentAt       string `json:"sent_at,omitempty"`
}

type NotificationItemDTO struct {
	ID             idgen.ID                  `json:"id"`
	SiteCode       string                    `json:"site_code"`
	Category       string                    `json:"category"`
	TemplateCode   string                    `json:"template_code"`
	Severity       string                    `json:"severity"`
	RefType        string                    `json:"ref_type"`
	RefID          string                    `json:"ref_id"`
	Title          string                    `json:"title"`
	Body           string                    `json:"body"`
	TargetView     string                    `json:"target_view"`
	TargetParams   map[string]any            `json:"target_params,omitempty"`
	Status         string                    `json:"status"`
	ReadByMe       bool                      `json:"read_by_me"`
	AckedBy        *idgen.ID                 `json:"acked_by,omitempty"`
	AckedByName    string                    `json:"acked_by_name,omitempty"`
	AckedAt        string                    `json:"acked_at,omitempty"`
	ResolvedBy     *idgen.ID                 `json:"resolved_by,omitempty"`
	ResolvedByName string                    `json:"resolved_by_name,omitempty"`
	ResolvedAt     string                    `json:"resolved_at,omitempty"`
	ResolveNote    string                    `json:"resolve_note,omitempty"`
	Dispatches     []NotificationDispatchDTO `json:"dispatches"`
	CreatedAt      string                    `json:"created_at"`
}

type ListNotificationsFilter struct {
	SiteCode  string
	Severity  string
	Status    string
	ReadState string // ALL | UNREAD | READ
	Query     string
	Locale    string
	CursorID  uint64
	Limit     int
}

type ListNotificationsResult struct {
	Items      []NotificationItemDTO `json:"items"`
	NextCursor string                `json:"next_cursor,omitempty"`
	HasMore    bool                  `json:"has_more"`
}

type TemplateDTO struct {
	ID               idgen.ID          `json:"id"`
	TemplateCode     string            `json:"template_code"`
	DisplayName      string            `json:"display_name"`
	Severity         string            `json:"severity"`
	TargetView       string            `json:"target_view"`
	AllowedVars      []string          `json:"allowed_vars"`
	TitleI18n        map[string]string `json:"title_i18n"`
	BodyI18n         map[string]string `json:"body_i18n"`
	CooldownSec      uint32            `json:"cooldown_sec"`
	VisibleRoles     []string          `json:"visible_roles"`
	ExtraOperatorIDs []string          `json:"extra_operator_ids"`
	ExternalChannels []string          `json:"external_channels"`
	IsLockedEnabled  bool              `json:"is_locked_enabled"`
	IsEnabled        bool              `json:"is_enabled"`
	UpdatedAt        string            `json:"updated_at"`
}

// UpdateTemplateInput intentionally omits template_code & target_view so locked routing can never be tampered with.
type UpdateTemplateInput struct {
	TitleI18n        map[string]string `json:"title_i18n"`
	BodyI18n         map[string]string `json:"body_i18n"`
	CooldownSec      uint32            `json:"cooldown_sec"`
	VisibleRoles     []string          `json:"visible_roles"`
	ExtraOperatorIDs []string          `json:"extra_operator_ids"`
	ExternalChannels []string          `json:"external_channels"`
	IsEnabled        bool              `json:"is_enabled"`
}

type RoleOptionDTO struct {
	RoleCode    string `json:"role_code"`
	RoleName    string `json:"role_name"`
	Description string `json:"description"`
}

type OperatorOptionDTO struct {
	ID           idgen.ID `json:"id"`
	Username     string   `json:"username"`
	DisplayName  string   `json:"display_name"`
	IsSuperAdmin bool     `json:"is_super_admin"`
	AllowedSites []string `json:"allowed_sites"`
}

type AudienceOptionsDTO struct {
	Roles     []RoleOptionDTO     `json:"roles"`
	Operators []OperatorOptionDTO `json:"operators"`
}

type ChannelDTO struct {
	ID             idgen.ID       `json:"id"`
	ChannelCode    string         `json:"channel_code"`
	DisplayName    string         `json:"display_name"`
	ProviderNote   string         `json:"provider_note"`
	AdapterMode    string         `json:"adapter_mode"`
	MinSeverity    string         `json:"min_severity"`
	TargetSummary  string         `json:"target_summary"`
	ConfigJSON     map[string]any `json:"config_json"`
	IsEnabled      bool           `json:"is_enabled"`
	HealthStatus   string         `json:"health_status"`
	HealthError    string         `json:"health_error,omitempty"`
	LastCheckedAt  string         `json:"last_checked_at,omitempty"`
	LastTestAt     string         `json:"last_test_at,omitempty"`
	LastTestStatus string         `json:"last_test_status,omitempty"`
	UpdatedAt      string         `json:"updated_at"`
}

type UpdateChannelInput struct {
	AdapterMode   string         `json:"adapter_mode"`
	MinSeverity   string         `json:"min_severity"`
	TargetSummary string         `json:"target_summary"`
	ConfigJSON    map[string]any `json:"config_json,omitempty"`
	IsEnabled     bool           `json:"is_enabled"`
}

type ToggleChannelInput struct {
	IsEnabled bool `json:"is_enabled"`
}

type ResolveAlertInput struct {
	ResolveNote string `json:"resolve_note"`
}

type EmitAlertInput struct {
	SiteCode     string
	TemplateCode string
	Category     string
	Severity     string
	RefType      string
	RefID        string
	DedupKey     string
	TargetParams map[string]any
	Vars         map[string]any
	Detail       map[string]any
	Actor        string
}

type ProbeResultDTO struct {
	Channel         ChannelDTO `json:"channel"`
	OK              bool       `json:"ok"`
	RequiredEnvVars []string   `json:"required_env_vars,omitempty"`
	MissingEnvVars  []string   `json:"missing_env_vars,omitempty"`
	Reason          string     `json:"reason,omitempty"`
}

type TestChannelResultDTO struct {
	Channel       ChannelDTO `json:"channel"`
	Status        string     `json:"status"`
	ProviderMsgID string     `json:"provider_msg_id,omitempty"`
	PreviewText   string     `json:"preview_text,omitempty"`
	ErrorSummary  string     `json:"error_summary,omitempty"`
}

type alertEventPayload struct {
	AlertID      string `json:"alert_id"`
	SiteCode     string `json:"site_code"`
	TemplateCode string `json:"template_code"`
	Severity     string `json:"severity"`
	RefID        string `json:"ref_id"`
	DedupKey     string `json:"dedup_key"`
}

func severityRank(sev string) int {
	switch sev {
	case SeverityCritical:
		return 3
	case SeverityWarn:
		return 2
	case SeverityInfo:
		return 1
	default:
		return 0
	}
}

func unmarshalStringSlice(raw []byte) []string {
	if len(raw) == 0 {
		return []string{}
	}
	var out []string
	if err := json.Unmarshal(raw, &out); err != nil || out == nil {
		return []string{}
	}
	return out
}

func unmarshalStringMap(raw []byte) map[string]string {
	out := map[string]string{}
	if len(raw) == 0 {
		return out
	}
	_ = json.Unmarshal(raw, &out)
	return out
}

func unmarshalAnyMap(raw []byte) map[string]any {
	out := map[string]any{}
	if len(raw) == 0 {
		return out
	}
	_ = json.Unmarshal(raw, &out)
	return out
}
