package antiabuse

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

type scanCandidate struct {
	userID        idgen.ID
	publicUID     string
	createdAt     time.Time
	lifetimePaid  int64
	isExempt      bool
	isReviewed    bool
	curFlagged    bool
	curAutoRest   bool
	curPromoRest  bool
	curReason     string
	reasons       map[string]SybilReason
	autoRestrict  bool
	promoRestrict bool
	restrictNote  string
}

func (c *scanCandidate) addReason(rule string, points int, detail string) {
	if c.reasons == nil {
		c.reasons = make(map[string]SybilReason)
	}
	if prev, ok := c.reasons[rule]; !ok || points > prev.Points {
		c.reasons[rule] = SybilReason{Rule: rule, Points: points, Detail: detail}
	}
}

func (c *scanCandidate) sortedReasonsAndScore() ([]SybilReason, int) {
	list := make([]SybilReason, 0, len(c.reasons))
	score := 0
	for _, r := range c.reasons {
		list = append(list, r)
		score += r.Points
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].Points != list[j].Points {
			return list[i].Points > list[j].Points
		}
		return list[i].Rule < list[j].Rule
	})
	return list, score
}

// RunSybilClusterScan implements the S8.6 30-minute anti-abuse Sybil cluster scoring job
// registered in S8.3 jobops (risk_sybil_cluster_scan), protected by MySQL GET_LOCK.
func (s *Service) RunSybilClusterScan(ctx context.Context, triggerSource, actor string) (map[string]any, error) {
	if s == nil || s.db == nil {
		return map[string]any{"skipped": true}, nil
	}

	// Acquire non-blocking MySQL advisory lock for single-flight across instances
	conn, err := s.db.Conn(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	var locked sql.NullInt64
	if err := conn.QueryRowContext(ctx, `SELECT GET_LOCK('lp:job:risk_sybil_cluster_scan', 0)`).Scan(&locked); err != nil {
		return nil, err
	}
	if !locked.Valid || locked.Int64 != 1 {
		return map[string]any{"skipped_already_running": true}, nil
	}
	defer func() {
		releaseCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_, _ = conn.ExecContext(releaseCtx, `SELECT RELEASE_LOCK('lp:job:risk_sybil_cluster_scan')`)
	}()

	siteRows, err := conn.QueryContext(ctx, `SELECT site_code FROM cnf_sites WHERE is_enabled = 1 AND is_delete = 0 ORDER BY site_code ASC`)
	if err != nil {
		return nil, err
	}
	var sites []string
	for siteRows.Next() {
		var sc string
		if err := siteRows.Scan(&sc); err != nil {
			_ = siteRows.Close()
			return nil, err
		}
		sites = append(sites, sc)
	}
	_ = siteRows.Close()

	totalScanned := 0
	newlyFlagged := 0
	cleared := 0
	restricted := 0

	for _, sc := range sites {
		st, err := s.scanSiteSybilClusters(ctx, conn, sc, actor)
		if err != nil {
			return nil, fmt.Errorf("sybil scan site %s: %w", sc, err)
		}
		totalScanned += st.scanned
		newlyFlagged += st.newlyFlagged
		cleared += st.cleared
		restricted += st.restricted
	}

	return map[string]any{
		"trigger_source": triggerSource,
		"sites_scanned":  len(sites),
		"users_scanned":  totalScanned,
		"newly_flagged":  newlyFlagged,
		"cleared":        cleared,
		"restricted":     restricted,
	}, nil
}

type siteScanStats struct {
	scanned      int
	newlyFlagged int
	cleared      int
	restricted   int
}

func (s *Service) scanSiteSybilClusters(ctx context.Context, conn *sql.Conn, siteCode, actor string) (siteScanStats, error) {
	cfg, _, err := s.GetAntiAbusePolicy(ctx, siteCode)
	if err != nil {
		return siteScanStats{}, err
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	if strings.TrimSpace(actor) == "" {
		actor = "sys:sybil_scan"
	}

	// 1. Load all active users + current risk profiles + lifetime settled topups for the site
	rows, err := conn.QueryContext(ctx, `
		SELECT u.id, u.public_uid, u.created_at,
		       COALESCE(r.is_internal_exempt, 0), COALESCE(r.sybil_reviewed, 0),
		       COALESCE(r.flagged_sybil, 0), COALESCE(r.auto_restricted, 0), COALESCE(r.promo_restricted, 0),
		       COALESCE(r.restriction_reason, ''),
		       COALESCE((SELECT SUM(pa.credit_amount_minor) FROM br_payment_attempts pa
		                 WHERE pa.site_code = ? AND pa.user_id = u.id
		                   AND pa.purpose = 'TOPUP' AND pa.status = 'SETTLED' AND pa.is_delete = 0), 0)
		FROM bd_users u
		LEFT JOIN bd_user_risk_profiles r ON r.user_id = u.id AND r.is_delete = 0
		WHERE u.site_code = ? AND u.is_delete = 0`, siteCode, siteCode)
	if err != nil {
		return siteScanStats{}, err
	}
	candidates := make(map[idgen.ID]*scanCandidate)
	for rows.Next() {
		c := &scanCandidate{reasons: make(map[string]SybilReason)}
		var ex, rev, flg, ar, pr int
		if err := rows.Scan(&c.userID, &c.publicUID, &c.createdAt, &ex, &rev, &flg, &ar, &pr, &c.curReason, &c.lifetimePaid); err != nil {
			_ = rows.Close()
			return siteScanStats{}, err
		}
		c.isExempt = ex == 1
		c.isReviewed = rev == 1
		c.curFlagged = flg == 1
		c.curAutoRest = ar == 1
		c.curPromoRest = pr == 1
		candidates[c.userID] = c
	}
	_ = rows.Close()

	stats := siteScanStats{scanned: len(candidates)}
	if len(candidates) == 0 {
		return stats, nil
	}

	// 2. Load collision signals (PAYOUT_DEST_COLLISION, PHONE_COLLISION, DEVICE_SYBIL_INHERIT)
	sigRows, err := conn.QueryContext(ctx, `
		SELECT user_id, signal_type, COUNT(1)
		FROM br_risk_signal_events
		WHERE site_code = ? AND user_id > 0 AND is_delete = 0
		  AND signal_type IN ('PAYOUT_DEST_COLLISION', 'PHONE_COLLISION', 'DEVICE_SYBIL_INHERIT')
		GROUP BY user_id, signal_type`, siteCode)
	if err != nil {
		return siteScanStats{}, err
	}
	for sigRows.Next() {
		var uid idgen.ID
		var sigType string
		var cnt int
		if err := sigRows.Scan(&uid, &sigType, &cnt); err != nil {
			_ = sigRows.Close()
			return siteScanStats{}, err
		}
		c := candidates[uid]
		if c == nil || c.isExempt || c.isReviewed {
			continue
		}
		switch sigType {
		case SignalPayoutDestCollision:
			c.addReason(SignalPayoutDestCollision, ScorePayoutDestCollision, fmt.Sprintf("payout_dest_collision_hits=%d", cnt))
			c.promoRestrict = true
		case SignalPhoneCollision:
			c.addReason(SignalPhoneCollision, ScorePhoneCollision, fmt.Sprintf("phone_collision_hits=%d", cnt))
			c.promoRestrict = true
		case SignalDeviceSybilInherit:
			c.addReason(SignalDeviceSybilInherit, ScoreCrowdedDevice, fmt.Sprintf("device_sybil_inherit_hits=%d", cnt))
		}
	}
	_ = sigRows.Close()

	// 3. Load all device fingerprints for the site
	devRows, err := conn.QueryContext(ctx, `
		SELECT device_id_hash, user_id, last_seen_at
		FROM br_user_device_fingerprints
		WHERE site_code = ? AND is_delete = 0`, siteCode)
	if err != nil {
		return siteScanStats{}, err
	}
	deviceUsers := make(map[string][]idgen.ID)
	userRecentDevices := make(map[idgen.ID]int)
	cutoff30d := now.Add(-30 * 24 * time.Hour)
	for devRows.Next() {
		var dh string
		var uid idgen.ID
		var lastSeen time.Time
		if err := devRows.Scan(&dh, &uid, &lastSeen); err != nil {
			_ = devRows.Close()
			return siteScanStats{}, err
		}
		c := candidates[uid]
		if c == nil || c.isExempt {
			continue
		}
		deviceUsers[dh] = append(deviceUsers[dh], uid)
		if lastSeen.After(cutoff30d) {
			userRecentDevices[uid]++
		}
	}
	_ = devRows.Close()

	// 4. Load referral edges for the site (to detect referral rings on shared devices)
	refEdges := make(map[idgen.ID]map[idgen.ID]bool)
	refRows, err := conn.QueryContext(ctx, `
		SELECT inviter_user_id, invitee_user_id
		FROM mkt_referral_bindings
		WHERE site_code = ? AND is_delete = 0`, siteCode)
	if err != nil {
		return siteScanStats{}, err
	}
	for refRows.Next() {
		var inviter, invitee idgen.ID
		if err := refRows.Scan(&inviter, &invitee); err != nil {
			_ = refRows.Close()
			return siteScanStats{}, err
		}
		if refEdges[inviter] == nil {
			refEdges[inviter] = make(map[idgen.ID]bool)
		}
		if refEdges[invitee] == nil {
			refEdges[invitee] = make(map[idgen.ID]bool)
		}
		refEdges[inviter][invitee] = true
		refEdges[invitee][inviter] = true
	}
	_ = refRows.Close()

	// 5. Evaluate Rule: MANY_DEVICES (+15, flag-only weight)
	for uid, devCnt := range userRecentDevices {
		c := candidates[uid]
		if c == nil || c.isExempt || c.isReviewed {
			continue
		}
		if devCnt >= cfg.SybilManyDevicesLimit {
			c.addReason("MANY_DEVICES", ScoreManyDevices, fmt.Sprintf("devices_30d=%d", devCnt))
		}
	}

	// 6. Evaluate Rules: CROWDED_DEVICE (+40, keep main / restrict rest) & REFERRAL_SHARED_DEVICE (+50)
	for dh, uids := range deviceUsers {
		// Filter non-exempt, non-reviewed members for crowding threshold (mirroring Luka)
		activeMembers := make([]*scanCandidate, 0, len(uids))
		allOnDevice := make(map[idgen.ID]bool, len(uids))
		for _, uid := range uids {
			allOnDevice[uid] = true
			if c := candidates[uid]; c != nil && !c.isExempt && !c.isReviewed {
				activeMembers = append(activeMembers, c)
			}
		}

		// Rule: REFERRAL_SHARED_DEVICE (>= SybilDeviceReferralLimit accounts on same device with referral edge)
		if len(activeMembers) >= cfg.SybilDeviceReferralLimit {
			for _, m := range activeMembers {
				hasEdgeOnDevice := false
				for peer := range refEdges[m.userID] {
					if allOnDevice[peer] {
						hasEdgeOnDevice = true
						break
					}
				}
				if hasEdgeOnDevice {
					m.addReason("REFERRAL_SHARED_DEVICE", ScoreReferralSharedDevice, fmt.Sprintf("device=%s_users=%d", shortHash(dh), len(activeMembers)))
					m.promoRestrict = true
				}
			}
		}

		// Rule: CROWDED_DEVICE (>= SybilDeviceCrowdLimit accounts on same device)
		if len(activeMembers) >= cfg.SybilDeviceCrowdLimit {
			// Rank by lifetimePaid DESC, createdAt ASC, userID ASC -> index 0 is main account
			sort.Slice(activeMembers, func(i, j int) bool {
				if activeMembers[i].lifetimePaid != activeMembers[j].lifetimePaid {
					return activeMembers[i].lifetimePaid > activeMembers[j].lifetimePaid
				}
				if !activeMembers[i].createdAt.Equal(activeMembers[j].createdAt) {
					return activeMembers[i].createdAt.Before(activeMembers[j].createdAt)
				}
				return activeMembers[i].userID < activeMembers[j].userID
			})
			mainUID := activeMembers[0].publicUID
			for idx, m := range activeMembers {
				m.addReason("CROWDED_DEVICE", ScoreCrowdedDevice, fmt.Sprintf("device=%s_users=%d_main=%s", shortHash(dh), len(activeMembers), mainUID))
				if idx > 0 && cfg.SybilAutoRestrictEnabled {
					m.autoRestrict = true
					m.promoRestrict = true
					m.restrictNote = fmt.Sprintf("Duplicate account on shared device %s (main=%s, cluster=%d)", shortHash(dh), mainUID, len(activeMembers))
				}
			}
		}
	}

	// 7. Persist score transitions per user (skip exempt/reviewed, alert ONLY on FALSE->TRUE transitions)
	type alertTask struct {
		uid        idgen.ID
		publicUID  string
		score      int
		summary    string
		restricted bool
	}
	var alerts []alertTask

	for _, c := range candidates {
		if c.isExempt || c.isReviewed {
			continue
		}
		reasonsList, totalScore := c.sortedReasonsAndScore()
		nextFlagged := totalScore >= cfg.SybilFlagThreshold
		nextAuto := c.curAutoRest || (nextFlagged && c.autoRestrict)
		nextPromo := c.curPromoRest || (nextFlagged && c.promoRestrict)

		// Skip writing untouched clean users with score 0 and no prior flag
		if totalScore == 0 && !c.curFlagged && !c.curAutoRest && !c.curPromoRest {
			continue
		}

		reasonsJSON, _ := json.Marshal(reasonsList)
		reasonNote := c.curReason
		if reasonNote == "" && c.restrictNote != "" {
			reasonNote = c.restrictNote
		} else if reasonNote == "" && len(reasonsList) > 0 {
			reasonNote = reasonsList[0].Rule + ": " + reasonsList[0].Detail
		}

		flInt, arInt, prInt := 0, 0, 0
		if nextFlagged {
			flInt = 1
		}
		if nextAuto {
			arInt = 1
		}
		if nextPromo {
			prInt = 1
		}

		_, err := conn.ExecContext(ctx, `
			INSERT INTO bd_user_risk_profiles (
				user_id, site_code, sybil_score, flagged_sybil, sybil_reasons_json,
				promo_restricted, auto_restricted, restriction_reason, last_scored_at,
				create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON DUPLICATE KEY UPDATE
				sybil_score        = VALUES(sybil_score),
				flagged_sybil      = VALUES(flagged_sybil),
				sybil_reasons_json = VALUES(sybil_reasons_json),
				promo_restricted   = VALUES(promo_restricted),
				auto_restricted    = VALUES(auto_restricted),
				restriction_reason = IF(restriction_reason = '', VALUES(restriction_reason), restriction_reason),
				last_scored_at     = VALUES(last_scored_at),
				version            = version + 1,
				update_by          = VALUES(update_by),
				updated_at         = VALUES(updated_at)`,
			c.userID, siteCode, totalScore, flInt, string(reasonsJSON),
			prInt, arInt, reasonNote, now, actor, actor, now, now)
		if err != nil {
			return siteScanStats{}, err
		}

		if nextFlagged {
			_, _ = conn.ExecContext(ctx, `
				UPDATE bd_users SET account_mode = 'RISK_WATCH', update_by = ?, updated_at = ?
				WHERE id = ? AND account_mode = 'NORMAL' AND is_delete = 0`, actor, now, c.userID)
		}

		if !c.curFlagged && nextFlagged {
			stats.newlyFlagged++
			var summaryParts []string
			for _, r := range reasonsList {
				summaryParts = append(summaryParts, fmt.Sprintf("%s(+%d)", r.Rule, r.Points))
			}
			alerts = append(alerts, alertTask{
				uid:        c.userID,
				publicUID:  c.publicUID,
				score:      totalScore,
				summary:    strings.Join(summaryParts, ", "),
				restricted: nextAuto || nextPromo,
			})
		} else if c.curFlagged && !nextFlagged {
			stats.cleared++
		}
		if !c.curAutoRest && nextAuto {
			stats.restricted++
		}
	}

	for _, a := range alerts {
		s.emitSybilAlert(ctx, siteCode, a.uid, a.publicUID, a.score, a.summary, a.restricted)
	}

	return stats, nil
}
