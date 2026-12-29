package adminauth

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/platform/idgen"
)

type ServiceConfig struct {
	AllowDevDualCoSign bool
	Clock              func() time.Time
}

type Service struct {
	repo  Repository
	idgen *idgen.Generator
	cfg   ServiceConfig
}

func NewService(repo Repository, gen *idgen.Generator, cfg ServiceConfig) *Service {
	if cfg.Clock == nil {
		cfg.Clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		repo:  repo,
		idgen: gen,
		cfg:   cfg,
	}
}

func (s *Service) nowUTC() time.Time {
	return s.cfg.Clock().UTC().Truncate(time.Microsecond)
}

func (s *Service) BootstrapOperator(ctx context.Context, username, displayName, password string, isSuperAdmin bool, allowedSites []string, roleCodes []string) (Operator, error) {
	u := strings.TrimSpace(username)
	if u == "" || strings.TrimSpace(displayName) == "" {
		return Operator{}, ErrInvalidCredentials
	}
	hash, err := HashPassword(password)
	if err != nil {
		return Operator{}, err
	}
	id, err := s.idgen.NextID()
	if err != nil {
		return Operator{}, err
	}
	if len(allowedSites) == 0 {
		allowedSites = []string{}
	}
	op := Operator{
		ID:              id,
		Username:        u,
		DisplayName:     strings.TrimSpace(displayName),
		PasswordHash:    hash,
		Status:          OperatorActive,
		IsSuperAdmin:    isSuperAdmin,
		AllowedSites:    allowedSites,
		PreferredLocale: "zh-Hans",
	}
	if err := s.repo.CreateOperator(ctx, op, roleCodes, "sys:bootstrap"); err != nil {
		return Operator{}, err
	}
	return op, nil
}

type LoginResult struct {
	Token     string     `json:"-"` // Carried exclusively via HttpOnly cookie on Web (Architecture §5.4)
	Operator  Operator   `json:"operator"`
	Perms     []string   `json:"perms"`
	Menus     []MenuItem `json:"menus"`
	ExpiresAt time.Time  `json:"expires_at"`
}

func (s *Service) Login(ctx context.Context, username, password string) (LoginResult, error) {
	op, err := s.repo.GetOperatorByUsername(ctx, strings.TrimSpace(username))
	if err != nil {
		return LoginResult{}, ErrInvalidCredentials
	}
	// Verify password BEFORE checking status to prevent unauthenticated account-status enumeration.
	if !VerifyPassword(password, op.PasswordHash) {
		return LoginResult{}, ErrInvalidCredentials
	}
	if op.Status != OperatorActive {
		return LoginResult{}, ErrOperatorDisabled
	}

	plainToken, tokenHash, err := GenerateOpaqueToken()
	if err != nil {
		return LoginResult{}, err
	}
	sessID, err := s.idgen.NextID()
	if err != nil {
		return LoginResult{}, err
	}
	now := s.nowUTC()
	sess := Session{
		ID:                sessID,
		OperatorID:        op.ID,
		TokenHash:         tokenHash,
		IdleExpiresAt:     now.Add(SessionIdleTTL),
		AbsoluteExpiresAt: now.Add(SessionAbsoluteTTL),
		LastSeenAt:        now,
	}
	if err := s.repo.CreateSession(ctx, sess, op.ActorTag()); err != nil {
		return LoginResult{}, err
	}
	_ = s.repo.UpdateOperatorLastLogin(ctx, op.ID, now)

	menus, permMap, err := s.repo.ListOperatorMenusAndPerms(ctx, op.ID, op.IsSuperAdmin)
	if err != nil {
		return LoginResult{}, err
	}
	perms := make([]string, 0, len(permMap))
	for p := range permMap {
		perms = append(perms, p)
	}
	return LoginResult{
		Token:     plainToken,
		Operator:  op,
		Perms:     perms,
		Menus:     menus,
		ExpiresAt: sess.IdleExpiresAt,
	}, nil
}

// Authenticate validates an opaque session token enforcing 3h idle sliding expiry,
// 12h absolute lifetime cap, and instant revocation when operator is disabled.
func (s *Service) Authenticate(ctx context.Context, plainToken string) (AuthContext, error) {
	if strings.TrimSpace(plainToken) == "" {
		return AuthContext{}, ErrSessionInvalid
	}
	hash := HashSessionToken(strings.TrimSpace(plainToken))
	sess, err := s.repo.GetSessionByTokenHash(ctx, hash)
	if err != nil {
		return AuthContext{}, ErrSessionInvalid
	}

	now := s.nowUTC()
	if sess.RevokedAt != nil {
		return AuthContext{}, ErrSessionInvalid
	}
	if !now.Before(sess.IdleExpiresAt) || !now.Before(sess.AbsoluteExpiresAt) {
		return AuthContext{}, ErrSessionInvalid
	}

	op, err := s.repo.GetOperatorByID(ctx, sess.OperatorID)
	if err != nil || op.Status != OperatorActive {
		return AuthContext{}, ErrOperatorDisabled
	}

	// Sliding 3h renewal bounded by 12h absolute cap, throttled to reduce DB writes.
	if now.Sub(sess.LastSeenAt) >= SessionTouchInterval {
		nextIdle := now.Add(SessionIdleTTL)
		if nextIdle.After(sess.AbsoluteExpiresAt) {
			nextIdle = sess.AbsoluteExpiresAt
		}
		_ = s.repo.TouchSession(ctx, sess.ID, nextIdle, now, op.ActorTag())
		sess.IdleExpiresAt = nextIdle
		sess.LastSeenAt = now
	}

	menus, perms, err := s.repo.ListOperatorMenusAndPerms(ctx, op.ID, op.IsSuperAdmin)
	if err != nil {
		return AuthContext{}, err
	}
	return AuthContext{
		Operator: op,
		Session:  sess,
		Perms:    perms,
		Menus:    menus,
	}, nil
}

func (s *Service) Logout(ctx context.Context, ac AuthContext) error {
	return s.repo.RevokeSession(ctx, ac.Session.ID, "LOGOUT", s.nowUTC(), ac.Operator.ActorTag())
}

// DisableOperator disables the account and immediately revokes all active sessions.
func (s *Service) DisableOperator(ctx context.Context, targetID idgen.ID, actor Operator) error {
	if err := s.repo.UpdateOperatorStatus(ctx, targetID, OperatorDisabled, actor.ActorTag()); err != nil {
		return err
	}
	return s.repo.RevokeAllOperatorSessions(ctx, targetID, "OPERATOR_DISABLED", s.nowUTC(), actor.ActorTag())
}

type CreateApprovalRequest struct {
	SiteCode      string `json:"site_code"`
	ActionType    string `json:"action_type"`
	TargetOrderID string `json:"target_order_id"`
	AmountMinor   int64  `json:"amount_minor"`
	Currency      string `json:"currency"`
	DestHash      string `json:"dest_hash"`
}

// CreateDevApproval creates a maker-signed 2/2 co-sign request (only when AllowDevDualCoSign is enabled).
func (s *Service) CreateDevApproval(ctx context.Context, maker Operator, req CreateApprovalRequest, requestID string) (Approval, error) {
	if !s.cfg.AllowDevDualCoSign {
		return Approval{}, ErrDevCoSignDisabled
	}
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if !maker.CanAccessSite(site) {
		return Approval{}, ErrSiteForbidden
	}

	target := killswitch.CoSignTarget{
		SiteCode:    site,
		ActionType:  strings.TrimSpace(req.ActionType),
		OrderID:     strings.TrimSpace(req.TargetOrderID),
		AmountMinor: req.AmountMinor,
		Currency:    strings.ToUpper(strings.TrimSpace(req.Currency)),
		DestHash:    strings.ToLower(strings.TrimSpace(req.DestHash)),
	}
	_, digestHex, err := killswitch.ComputeTargetDigest(target)
	if err != nil {
		return Approval{}, fmt.Errorf("%w: %v", ErrApprovalInvalid, err)
	}

	id, err := s.idgen.NextID()
	if err != nil {
		return Approval{}, err
	}
	now := s.nowUTC()
	appr := Approval{
		ID:              id,
		ApprovalNo:      "APR-" + id.String(),
		SiteCode:        target.SiteCode,
		ActionType:      target.ActionType,
		TargetOrderID:   target.OrderID,
		AmountMinor:     target.AmountMinor,
		Currency:        target.Currency,
		DestHash:        target.DestHash,
		TargetDigest:    digestHex,
		AuthMode:        AuthModeDevDualOperator,
		MakerOperatorID: maker.ID,
		MakerSignedAt:   now,
		Status:          ApprovalPendingChecker,
		ExpiresAt:       now.Add(ApprovalDefaultTTL),
	}
	if err := s.repo.CreateApproval(ctx, appr, maker.ActorTag(), s.idgen); err != nil {
		return Approval{}, err
	}
	_ = s.RecordAudit(ctx, maker, site, "APPROVAL_CREATE", "APPROVAL", appr.ApprovalNo, requestID, nil, appr)
	return appr, nil
}

// ConfirmDevApproval records the second distinct operator's confirmation on a pending approval.
func (s *Service) ConfirmDevApproval(ctx context.Context, checker Operator, approvalID idgen.ID, requestID string) (Approval, error) {
	if !s.cfg.AllowDevDualCoSign {
		return Approval{}, ErrDevCoSignDisabled
	}
	existing, err := s.repo.GetApprovalByID(ctx, approvalID)
	if err != nil {
		return Approval{}, ErrApprovalInvalid
	}
	if !checker.CanAccessSite(existing.SiteCode) {
		return Approval{}, ErrSiteForbidden
	}
	if existing.AuthMode != AuthModeDevDualOperator {
		return Approval{}, ErrApprovalInvalid
	}
	if existing.MakerOperatorID == checker.ID {
		return Approval{}, ErrSameOperatorCoSign
	}
	now := s.nowUTC()
	if existing.Status == ApprovalExpired {
		return Approval{}, ErrApprovalExpired
	}
	if existing.Status != ApprovalPendingChecker {
		return Approval{}, ErrApprovalInvalid
	}
	if !now.Before(existing.ExpiresAt) {
		// 扫描器尚未落库时也必须按截止时间拒绝。
		return Approval{}, ErrApprovalExpired
	}
	updated, err := s.repo.ConfirmApprovalChecker(ctx, approvalID, checker.ID, now, checker.ActorTag())
	if err != nil {
		return Approval{}, err
	}
	_ = s.RecordAudit(ctx, checker, updated.SiteCode, "APPROVAL_CONFIRM", "APPROVAL", updated.ApprovalNo, requestID, existing, updated)
	return updated, nil
}

// ConsumeApproval atomically validates and consumes a 2/2 approved record for a specific business target_digest.
func (s *Service) ConsumeApproval(ctx context.Context, approvalID idgen.ID, target killswitch.CoSignTarget, actor Operator) (Approval, error) {
	_, digestHex, err := killswitch.ComputeTargetDigest(target)
	if err != nil {
		return Approval{}, ErrApprovalInvalid
	}
	site := strings.ToUpper(strings.TrimSpace(target.SiteCode))
	return s.repo.ConsumeApproval(ctx, approvalID, site, strings.TrimSpace(target.ActionType), digestHex, s.cfg.AllowDevDualCoSign, s.nowUTC(), actor.ActorTag())
}

func (s *Service) ListApprovals(ctx context.Context, op Operator, siteCode string, limit int) ([]Approval, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, ErrSiteForbidden
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	return s.repo.ListApprovals(ctx, site, limit)
}

func (s *Service) RecordAudit(ctx context.Context, op Operator, siteCode, action, resourceType, resourceID, requestID string, before, after any) error {
	id, err := s.idgen.NextID()
	if err != nil {
		return err
	}
	var beforeBytes, afterBytes []byte
	if before != nil {
		beforeBytes, _ = json.Marshal(before)
	}
	if after != nil {
		afterBytes, _ = json.Marshal(after)
	}
	return s.repo.AppendAuditLog(ctx, AuditLogEntry{
		ID:           id,
		OperatorID:   op.ID,
		SiteCode:     strings.ToUpper(strings.TrimSpace(siteCode)),
		Action:       action,
		ResourceType: resourceType,
		ResourceID:   resourceID,
		RequestID:    requestID,
		BeforeJSON:   beforeBytes,
		AfterJSON:    afterBytes,
		CreateBy:     op.ActorTag(),
		CreatedAt:    s.nowUTC(),
	})
}
