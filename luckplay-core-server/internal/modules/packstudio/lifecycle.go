package packstudio

import (
	"context"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

// Unpublish implements S2.4 pack unpublishing & emergency halt.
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

	updated, err := s.repo.UnpublishTx(ctx, UnpublishTxParams{
		PackID:           packID,
		ExpectedRevision: req.ExpectedRevision,
		Mode:             mode,
		Reason:           reason,
		SiteCodes:        req.SiteCodes,
		NowUTC:           s.clock().UTC(),
		Actor:            op.ActorTag(),
	})
	if err != nil {
		return Pack{}, err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, updated.OwnerSiteCode, "PACK_UNPUBLISH", "PACK", updated.ID.String(), requestID, nil, map[string]any{
			"pack_id":    updated.ID.String(),
			"mode":       mode,
			"reason":     reason,
			"site_codes": req.SiteCodes,
			"status":     updated.Status,
		})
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
