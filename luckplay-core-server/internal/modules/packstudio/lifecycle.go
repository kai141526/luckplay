package packstudio

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sort"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

const ActionPackUnpublish = "PACK_UNPUBLISH"

// BuildUnpublishCoSignTarget constructs the deterministic 2/2 maker-checker payload for manual pack unpublishing.
// DestHash = sha256("PACK_UNPUBLISH|<pack_id>|<mode>|<sorted_upper_sites_csv>"), AmountMinor = max(1, latest_version_no).
func BuildUnpublishCoSignTarget(siteCode string, packID idgen.ID, latestVersionNo uint32, mode UnpublishMode, siteCodes []string) killswitch.CoSignTarget {
	normSite := strings.ToUpper(strings.TrimSpace(siteCode))
	if normSite == "" {
		normSite = "GLOBAL"
	}
	normSites := make([]string, 0, len(siteCodes))
	seen := make(map[string]bool, len(siteCodes))
	if mode != UnpublishEmergencyHalt {
		for _, sc := range siteCodes {
			u := strings.ToUpper(strings.TrimSpace(sc))
			if u != "" && !seen[u] {
				seen[u] = true
				normSites = append(normSites, u)
			}
		}
		sort.Strings(normSites)
	}
	canonicalDest := fmt.Sprintf("PACK_UNPUBLISH|%s|%s|%s", packID.String(), strings.ToUpper(strings.TrimSpace(string(mode))), strings.Join(normSites, ","))
	sum := sha256.Sum256([]byte(canonicalDest))
	verAmt := int64(latestVersionNo)
	if verAmt <= 0 {
		verAmt = 1
	}
	return killswitch.CoSignTarget{
		SiteCode:    normSite,
		ActionType:  ActionPackUnpublish,
		OrderID:     packID.String(),
		AmountMinor: verAmt,
		Currency:    "USD",
		DestHash:    hex.EncodeToString(sum[:]),
	}
}

// Unpublish implements S2.4 pack unpublishing & emergency halt with optional/enforced 2/2 maker-checker dual-sign.
// EMERGENCY_HALT immediately transitions active bd_pool_versions to DISABLED_RISK,
// sets manual_resume_required=1, revokes all 30s grace windows (superseded_grace_until=NULL),
// and takes down all site listings for the pack.
func (s *Service) Unpublish(ctx context.Context, op adminauth.Operator, packID idgen.ID, req UnpublishPackRequest, requestID string) (Pack, error) {
	existing, err := s.repo.GetPack(ctx, packID)
	if err != nil {
		return Pack{}, err
	}
	if !canAccessOwnerSite(op, existing.OwnerSiteCode) {
		return Pack{}, adminauth.ErrSiteForbidden
	}
	mode := UnpublishMode(strings.ToUpper(strings.TrimSpace(string(req.Mode))))
	if mode != UnpublishEmergencyHalt && mode != UnpublishGracefulOffline {
		return Pack{}, fmt.Errorf("%w: mode must be EMERGENCY_HALT or GRACEFUL_OFFLINE", ErrInvalidInput)
	}
	reason := strings.TrimSpace(req.Reason)
	if reason == "" || len(reason) > 255 {
		return Pack{}, fmt.Errorf("%w: reason is required (max 255 chars)", ErrInvalidInput)
	}
	for _, sc := range req.SiteCodes {
		if !op.CanAccessSite(strings.ToUpper(strings.TrimSpace(sc))) {
			return Pack{}, adminauth.ErrSiteForbidden
		}
	}

	coSignSite := existing.OwnerSiteCode
	if coSignSite == "GLOBAL" && len(req.SiteCodes) == 1 && mode != UnpublishEmergencyHalt {
		coSignSite = strings.ToUpper(strings.TrimSpace(req.SiteCodes[0]))
	}
	target := BuildUnpublishCoSignTarget(coSignSite, packID, existing.LatestVersionNo, mode, req.SiteCodes)
	_, targetDigest, err := killswitch.ComputeTargetDigest(target)
	if err != nil {
		return Pack{}, ErrInvalidCoSign
	}
	needCoSign := s.requireUnpublishCoSign || (req.ApprovalID != nil && !req.ApprovalID.IsZero())
	if needCoSign && (req.ApprovalID == nil || req.ApprovalID.IsZero()) {
		return Pack{}, ErrCoSignRequired
	}

	updated, err := s.repo.UnpublishTx(ctx, UnpublishTxParams{
		PackID:             packID,
		ExpectedRevision:   req.ExpectedRevision,
		Mode:               mode,
		Reason:             reason,
		SiteCodes:          req.SiteCodes,
		ApprovalID:         req.ApprovalID,
		RequireCoSign:      needCoSign,
		AllowDevDualCoSign: s.allowDevDualCoSign,
		CoSignSiteCode:     target.SiteCode,
		CoSignActionType:   target.ActionType,
		CoSignTargetDigest: targetDigest,
		NowUTC:             s.clock().UTC(),
		Actor:              op.ActorTag(),
	})
	if err != nil {
		return Pack{}, err
	}
	if s.auth != nil {
		auditDetail := map[string]any{
			"pack_id":    updated.ID.String(),
			"pack_code":  updated.PackCode,
			"mode":       mode,
			"reason":     reason,
			"site_codes": req.SiteCodes,
			"status":     updated.Status,
		}
		if req.ApprovalID != nil && !req.ApprovalID.IsZero() {
			auditDetail["approval_id"] = req.ApprovalID.String()
		}
		_ = s.auth.RecordAudit(ctx, op, updated.OwnerSiteCode, "PACK_UNPUBLISH", "PACK", updated.ID.String(), requestID, nil, auditDetail)
	}
	return s.decoratePack(updated), nil
}

// Relist implements S2.4: re-validates full 1e8 weights + >= 5.5% margin + SKU prices/images/supply,
// mints immutable version_no + 1, and restores published status.
func (s *Service) Relist(ctx context.Context, op adminauth.Operator, packID idgen.ID, req RelistPackRequest, requestID string) (PublishReceipt, error) {
	return s.publishOrRelistInternal(ctx, op, packID, req.ExpectedRevision, req.SiteCodes, "PACK_RELIST", requestID)
}

// DeleteDraft implements S2.4 soft-delete guard: strictly allows deleting ONLY pure drafts with
// draw_count == 0 AND zero historical bd_pool_versions; all others fail with 409 ErrHistoryImmutable.
func (s *Service) DeleteDraft(ctx context.Context, op adminauth.Operator, packID idgen.ID, requestID string) error {
	existing, err := s.repo.GetPack(ctx, packID)
	if err != nil {
		return err
	}
	if !canAccessOwnerSite(op, existing.OwnerSiteCode) {
		return adminauth.ErrSiteForbidden
	}
	if err := s.repo.SoftDeleteDraftPack(ctx, packID, op.ActorTag()); err != nil {
		return err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, existing.OwnerSiteCode, "PACK_DRAFT_DELETE", "PACK", existing.ID.String(), requestID, nil, map[string]any{
			"pack_id":   existing.ID.String(),
			"pack_code": existing.PackCode,
		})
	}
	return nil
}

// ValidateDrawVersion checks whether a draw request targeting (pack_id, site_code, expected_version_no)
// is currently permitted (ACTIVE, or SUPERSEDED within its 30s normal grace window).
// Returns ErrPoolHalted immediately when EMERGENCY_HALT revoked the grace window.
func (s *Service) ValidateDrawVersion(ctx context.Context, packID idgen.ID, siteCode string, expectedVersionNo uint32, atUTC time.Time) (PoolVersion, error) {
	if atUTC.IsZero() {
		atUTC = s.clock().UTC()
	}
	return s.repo.ValidateDrawVersion(ctx, packID, siteCode, expectedVersionNo, atUTC)
}
