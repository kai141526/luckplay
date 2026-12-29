package adminauth

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

const (
	SessionIdleTTL     = 3 * time.Hour
	SessionAbsoluteTTL = 12 * time.Hour
	// TouchInterval limits session DB writes to at most once every 15 minutes on active requests.
	SessionTouchInterval = 15 * time.Minute
	AdminCookieName      = "__Host-luckplay_admin_session"
	DevAdminCookieName   = "luckplay_admin_session"

	ApprovalDefaultTTL = 30 * time.Minute
)

var (
	ErrInvalidCredentials   = errors.New("adminauth: invalid username or password")
	ErrOperatorDisabled     = errors.New("adminauth: operator account is disabled or locked")
	ErrSessionInvalid       = errors.New("adminauth: session missing, expired, or revoked")
	ErrPermissionDenied     = errors.New("adminauth: missing required RBAC permission")
	ErrSiteForbidden        = errors.New("adminauth: operator is not authorized for target site_code")
	ErrNotFound             = errors.New("adminauth: resource not found")
	ErrConflict             = errors.New("adminauth: resource already exists or state conflict")
	ErrDevCoSignDisabled    = errors.New("adminauth: dev dual-operator co-sign mode is disabled")
	ErrSameOperatorCoSign   = errors.New("adminauth: checker operator MUST be different from maker operator")
	ErrApprovalInvalid      = errors.New("adminauth: approval not found, expired, already consumed, or target_digest mismatch")
	ErrApprovalExpired      = errors.New("adminauth: approval expired")
	ErrWeakPassword         = errors.New("adminauth: password does not meet strength policy")
	ErrSuperAdminRequired   = errors.New("adminauth: super admin privilege is required")
	ErrCannotDisableSelf    = errors.New("adminauth: cannot disable or demote currently logged-in operator")
	ErrLastSuperAdmin       = errors.New("adminauth: cannot disable or demote the last active super admin")
	ErrProtectedResource    = errors.New("adminauth: built-in or protected resource cannot be modified")
	ErrInvalidInput         = errors.New("adminauth: invalid input")
)

type OperatorStatus string

const (
	OperatorActive   OperatorStatus = "ACTIVE"
	OperatorDisabled OperatorStatus = "DISABLED"
	OperatorLocked   OperatorStatus = "LOCKED"
)

type Operator struct {
	ID              idgen.ID       `json:"id"`
	Username        string         `json:"username"`
	DisplayName     string         `json:"display_name"`
	PasswordHash    string         `json:"-"`
	Status          OperatorStatus `json:"status"`
	IsSuperAdmin    bool           `json:"is_super_admin"`
	AllowedSites    []string       `json:"allowed_sites"`
	PreferredLocale string         `json:"preferred_locale"`
	LastLoginAt     *time.Time     `json:"last_login_at,omitempty"`
}

// ActorTag returns the zero-PII audit actor identifier required by Blueprint §1.5 ("op:<id>").
func (o Operator) ActorTag() string {
	return "op:" + o.ID.String()
}

// CanAccessSite checks whether the operator is authorized for siteCode (fail-closed even for super admin on empty site).
func (o Operator) CanAccessSite(siteCode string) bool {
	target := strings.ToUpper(strings.TrimSpace(siteCode))
	if target == "" {
		return false
	}
	if o.IsSuperAdmin {
		return true
	}
	for _, s := range o.AllowedSites {
		u := strings.ToUpper(strings.TrimSpace(s))
		if u == "*" || u == target {
			return true
		}
	}
	return false
}

type MenuItem struct {
	ID        idgen.ID        `json:"id"`
	ParentID  idgen.ID        `json:"parent_id"`
	MenuCode  string          `json:"menu_code"`
	PermCode  string          `json:"perm_code"`
	MenuType  string          `json:"menu_type"`
	TitleI18n json.RawMessage `json:"title_i18n"`
	RoutePath string          `json:"route_path"`
	SortOrder int             `json:"sort_order"`
}

type Session struct {
	ID                idgen.ID
	OperatorID        idgen.ID
	TokenHash         string
	IdleExpiresAt     time.Time
	AbsoluteExpiresAt time.Time
	RevokedAt         *time.Time
	RevokeReason      string
	LastSeenAt        time.Time
}

type AuthContext struct {
	Operator Operator
	Session  Session
	Perms    map[string]bool
	Menus    []MenuItem
}

func (a AuthContext) HasPerm(permCode string) bool {
	if a.Operator.IsSuperAdmin || permCode == "" {
		return true
	}
	return a.Perms[permCode]
}

type ApprovalStatus string

const (
	ApprovalPendingChecker ApprovalStatus = "PENDING_CHECKER"
	ApprovalApproved       ApprovalStatus = "APPROVED"
	ApprovalConsumed       ApprovalStatus = "CONSUMED"
	ApprovalRejected       ApprovalStatus = "REJECTED"
	ApprovalExpired        ApprovalStatus = "EXPIRED"
)

type ApprovalAuthMode string

const (
	AuthModeDevDualOperator  ApprovalAuthMode = "DEV_DUAL_OPERATOR"
	AuthModeWebAuthnHardware ApprovalAuthMode = "WEBAUTHN_HARDWARE"
)

type Approval struct {
	ID                idgen.ID         `json:"id"`
	ApprovalNo        string           `json:"approval_no"`
	SiteCode          string           `json:"site_code"`
	ActionType        string           `json:"action_type"`
	TargetOrderID     string           `json:"target_order_id"`
	AmountMinor       int64            `json:"amount_minor"`
	Currency          string           `json:"currency"`
	DestHash          string           `json:"dest_hash"`
	TargetDigest      string           `json:"target_digest"`
	AuthMode          ApprovalAuthMode `json:"auth_mode"`
	MakerOperatorID    idgen.ID         `json:"maker_operator_id"`
	MakerUsername      string           `json:"maker_username,omitempty"`
	MakerDisplayName   string           `json:"maker_display_name,omitempty"`
	MakerSignedAt      time.Time        `json:"maker_signed_at"`
	CheckerOperatorID  *idgen.ID        `json:"checker_operator_id,omitempty"`
	CheckerUsername    string           `json:"checker_username,omitempty"`
	CheckerDisplayName string           `json:"checker_display_name,omitempty"`
	CheckerSignedAt    *time.Time       `json:"checker_signed_at,omitempty"`
	Status            ApprovalStatus   `json:"status"`
	ExpiresAt         time.Time        `json:"expires_at"`
	ConsumedAt        *time.Time       `json:"consumed_at,omitempty"`
}

type AuditLogEntry struct {
	ID           idgen.ID
	OperatorID   idgen.ID
	SiteCode     string
	Action       string
	ResourceType string
	ResourceID   string
	RequestID    string
	BeforeJSON   []byte
	AfterJSON    []byte
	CreateBy     string
	CreatedAt    time.Time
}

type OperatorSummary struct {
	Operator
	RoleCodes []string `json:"role_codes"`
}

type RoleSummary struct {
	ID            idgen.ID   `json:"id"`
	RoleCode      string     `json:"role_code"`
	RoleName      string     `json:"role_name"`
	Description   string     `json:"description"`
	IsEnabled     bool       `json:"is_enabled"`
	Builtin       bool       `json:"builtin"`
	OperatorCount int        `json:"operator_count"`
	MenuIDs       []idgen.ID `json:"menu_ids"`
}

type MenuAdminItem struct {
	MenuItem
	IsEnabled bool `json:"is_enabled"`
	Protected bool `json:"protected"`
}

func isProtectedMenuCode(menuCode string) bool {
	code := strings.ToLower(strings.TrimSpace(menuCode))
	return code == "site_config_page" || code == "sys_sites_dir" || strings.HasPrefix(code, "sys_rbac") || strings.HasPrefix(code, "sys_op_") || strings.HasPrefix(code, "sys_role_") || strings.HasPrefix(code, "sys_menu_")
}

// Repository abstracts persistence for adminauth (implemented by MySQL database/sql and in-memory test store).
type Repository interface {
	CreateOperator(ctx context.Context, op Operator, roleCodes []string, actor string) error
	GetOperatorByUsername(ctx context.Context, username string) (Operator, error)
	GetOperatorByID(ctx context.Context, id idgen.ID) (Operator, error)
	ListOperators(ctx context.Context, search, status string) ([]OperatorSummary, error)
	GetOperatorRoleCodes(ctx context.Context, id idgen.ID) ([]string, error)
	UpdateOperator(ctx context.Context, op Operator, roleCodes []string, actor string) error
	UpdateOperatorPassword(ctx context.Context, id idgen.ID, passwordHash, revokeReason string, revokedAt time.Time, actor string) error
	UpdateOperatorStatus(ctx context.Context, id idgen.ID, status OperatorStatus, actor string) error
	UpdateOperatorStatusWithRevoke(ctx context.Context, id idgen.ID, status OperatorStatus, revokeReason string, revokedAt time.Time, actor string) error
	UpdateOperatorLastLogin(ctx context.Context, id idgen.ID, at time.Time) error
	ListOperatorMenusAndPerms(ctx context.Context, operatorID idgen.ID, isSuperAdmin bool) ([]MenuItem, map[string]bool, error)

	ListRoles(ctx context.Context) ([]RoleSummary, error)
	CreateRole(ctx context.Context, role RoleSummary, actor string) (RoleSummary, error)
	UpdateRole(ctx context.Context, role RoleSummary, actor string) (RoleSummary, error)
	ReplaceRoleMenus(ctx context.Context, roleID idgen.ID, menuIDs []idgen.ID, actor string) error

	ListAllMenus(ctx context.Context) ([]MenuAdminItem, error)
	UpdateMenu(ctx context.Context, id idgen.ID, titleI18n json.RawMessage, sortOrder int, isEnabled bool, actor string) (MenuAdminItem, error)

	CreateSession(ctx context.Context, sess Session, actor string) error
	GetSessionByTokenHash(ctx context.Context, tokenHash string) (Session, error)
	TouchSession(ctx context.Context, sessionID idgen.ID, newIdleExpiresAt, seenAt time.Time, actor string) error
	RevokeSession(ctx context.Context, sessionID idgen.ID, reason string, revokedAt time.Time, actor string) error
	RevokeAllOperatorSessions(ctx context.Context, operatorID idgen.ID, reason string, revokedAt time.Time, actor string) error

	CreateApproval(ctx context.Context, appr Approval, actor string, gen *idgen.Generator) error
	GetApprovalByID(ctx context.Context, id idgen.ID) (Approval, error)
	ListApprovals(ctx context.Context, siteCode string, limit int) ([]Approval, error)
	ConfirmApprovalChecker(ctx context.Context, id idgen.ID, checkerID idgen.ID, signedAt time.Time, actor string) (Approval, error)
	// ConsumeApproval atomically transitions an APPROVED, unexpired, digest-matching approval to CONSUMED exactly once.
	// When allowDevDualCoSign is false, DEV_DUAL_OPERATOR approvals MUST be rejected.
	ConsumeApproval(ctx context.Context, id idgen.ID, siteCode, actionType, targetDigest string, allowDevDualCoSign bool, now time.Time, actor string) (Approval, error)

	AppendAuditLog(ctx context.Context, entry AuditLogEntry) error
}

type authCtxKey struct{}

func WithAuthContext(ctx context.Context, ac AuthContext) context.Context {
	return context.WithValue(ctx, authCtxKey{}, ac)
}

func FromContext(ctx context.Context) (AuthContext, bool) {
	if ctx == nil {
		return AuthContext{}, false
	}
	v, ok := ctx.Value(authCtxKey{}).(AuthContext)
	return v, ok
}
