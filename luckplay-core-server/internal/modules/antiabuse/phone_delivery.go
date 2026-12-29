package antiabuse

import (
	"context"
	"errors"
	"log"
	"time"

	"luckplay-core-server/internal/modules/auth"
)

func (a *deliveryAttempt) channel() string {
	if a.emailPurpose != "" {
		return auth.ProviderEmailOTP
	}
	return a.policy.Config.PhoneOTPChannel
}
func (a *deliveryAttempt) purpose() string {
	if a.emailPurpose != "" {
		return a.emailPurpose
	}
	if a.admin != "" {
		return "ADMIN_TEST"
	}
	return "PHONE_VERIFY"
}

var ErrSMSPaused = errors.New("sms paused")

func (s *Service) insertAttempt(ctx context.Context, a *deliveryAttempt, kind, status, reason string) error {
	id, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	a.id = id
	_, err = s.db.ExecContext(ctx, `INSERT INTO br_otp_delivery_logs
 (id,request_no,site_code,channel,business_date,purpose,provider,policy_version,user_id,target_hmac,device_hmac,target_masked,record_kind,delivery_status,reason_code,create_by,update_by)
 VALUES(?,?,?,?,?,?,'UNROUTED',?,NULLIF(?,0),UNHEX(?),UNHEX(NULLIF(?,'')),?,?,?,?, 'sys:otp','sys:otp')`, id, id.String(), a.site, a.channel(), a.day, a.purpose(), a.policy.Version, a.user, a.phone, a.device, a.masked, kind, status, reason)
	return err
}
func (s *Service) recordBlocked(ctx context.Context, a *deliveryAttempt, reason int, count int64) {
	s.recordBlockedReason(ctx, a, []string{"", "ACCOUNT", "TARGET", "DEVICE", "CHANNEL", "COOLDOWN", "PAUSED"}[reason], count)
}
func (s *Service) recordBlockedReason(ctx context.Context, a *deliveryAttempt, reason string, count int64) {
	if s.db == nil || count <= 0 {
		return
	}
	// Bounded samples, independent of the full aggregate.
	if count <= 100 {
		_ = s.insertAttempt(ctx, a, "BLOCK", "BLOCKED", reason)
	}
	if count > 100 {
		// At most one trailing snapshot per 10s window across the whole cluster.
		// Read the final value, including requests that arrived after the first.
		snapshot := *a
		time.AfterFunc(10*time.Second, func() {
			bg, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			key := phoneDayKey(snapshot.site, snapshot.channel(), snapshot.day)
			field := "blocked"
			if snapshot.admin != "" {
				field = "admin_blocked"
			}
			latest, err := s.sites.PhoneRedis().HGet(bg, key, field).Int64()
			if err == nil && latest > count {
				s.saveBlocked(bg, &snapshot, latest)
			}
		})
	}
	s.saveBlocked(ctx, a, count)
}
func (s *Service) saveBlocked(ctx context.Context, a *deliveryAttempt, count int64) {
	id, err := s.idGen.NextID()
	if err != nil {
		return
	}
	_, _ = s.db.ExecContext(ctx, `INSERT INTO br_otp_daily_stats(id,site_code,channel,business_date,purpose,provider,blocked_count,create_by,update_by)
 VALUES(?,?,?,?,?,'UNROUTED',?,'sys:otp','sys:otp') ON DUPLICATE KEY UPDATE blocked_count=GREATEST(blocked_count,?)`, id, a.site, a.channel(), a.day, a.purpose(), count, count)
}

func (s *Service) deliverOTP(ctx context.Context, a *deliveryAttempt, key string, ttl time.Duration, req auth.OTPSendRequest) error {
	if s.db == nil || s.hub == nil {
		return ErrOTPDeliveryFailed
	}
	if err := s.insertAttempt(ctx, a, "SEND", "RESERVED", ""); err != nil {
		return err
	}
	req.CallingCode = a.callingCode
	req.SenderID = a.options.SenderID
	req.TimeoutMS = a.options.TimeoutMS
	if a.admin == "" {
		if err := s.otps.SaveTracked(ctx, key, req.Code, ttl, auth.OTPMaxAttempts, a.id.String()); err != nil {
			_ = s.finishOTP(ctx, a, auth.DeliveryResult{Provider: "UNROUTED"}, "NOT_SENT", 0, 0)
			return err
		}
	}
	var result auth.DeliveryResult
	var sendErr error
	if sender, ok := s.hub.(interface {
		SendWithReceipt(context.Context, auth.OTPSendRequest) (auth.DeliveryResult, error)
	}); ok {
		result, sendErr = sender.SendWithReceipt(ctx, req)
	} else {
		sendErr = s.hub.SendOTP(ctx, req)
		result.Provider = "MOCK"
	}
	a.receipt = result
	state, accepted, unknown := "ACCEPTED", 1, 0
	if sendErr != nil {
		state, accepted, unknown = "UNKNOWN", 0, 1
	}
	if errors.Is(sendErr, auth.ErrOTPNotSubmitted) {
		state, unknown = "NOT_SENT", 0
	}
	if errors.Is(sendErr, auth.ErrOTPRejected) {
		state, unknown = "REJECTED", 0
	}
	if result.Provider == "" {
		result.Provider = "UNROUTED"
	}
	// Client disconnects must not discard the outcome of a paid request.
	finish, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	err := s.finishOTP(finish, a, result, state, accepted, unknown)
	if err != nil {
		log.Printf("OTP outcome persistence failed; reconcile delivery %s", a.id.String())
	}
	if sendErr != nil && a.admin == "" {
		cleanup, stop := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		defer stop()
		_ = s.otps.DeleteTracked(cleanup, key, a.id.String())
	}
	return sendErr
}
func (s *Service) finishOTP(ctx context.Context, a *deliveryAttempt, result auth.DeliveryResult, state string, accepted, unknown int) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	submitted, failed := 1, 0
	if state == "NOT_SENT" {
		submitted = 0
	}
	if state == "REJECTED" {
		failed = 1
	}
	res, err := tx.ExecContext(ctx, `UPDATE br_otp_delivery_logs SET provider=?,provider_message_id=NULLIF(?,''),delivery_status=?,submitted_at=IF(?=1,UTC_TIMESTAMP(6),NULL),accepted_at=IF(?=1,UTC_TIMESTAMP(6),NULL) WHERE id=? AND delivery_status='RESERVED'`, result.Provider, result.MessageID, state, submitted, accepted, a.id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrOTPDeliveryFailed
	}
	id, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO br_otp_daily_stats(id,site_code,channel,business_date,purpose,provider,submitted_count,accepted_count,unknown_count,failed_count,create_by,update_by)
 VALUES(?,?,?,?,?,?,?,?,?,?,'sys:otp','sys:otp') ON DUPLICATE KEY UPDATE submitted_count=submitted_count+?,accepted_count=accepted_count+?,unknown_count=unknown_count+?,failed_count=failed_count+?`, id, a.site, a.channel(), a.day, a.purpose(), result.Provider, submitted, accepted, unknown, failed, submitted, accepted, unknown, failed)
	if err != nil {
		return err
	}
	// Verification can race with the Hub response. The outcome update holds the row lock.
	if accepted == 1 {
		_, err = tx.ExecContext(ctx, `UPDATE br_otp_daily_stats d JOIN br_otp_delivery_logs l ON d.site_code=l.site_code AND d.channel=l.channel AND d.business_date=l.business_date AND d.purpose=l.purpose AND d.provider=l.provider SET d.verified_count=d.verified_count+1 WHERE l.id=? AND l.verified_at IS NOT NULL`, a.id)
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}
func (s *Service) RecordVerified(ctx context.Context, id string) {
	if id == "" || s.db == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	res, err := s.db.ExecContext(ctx, `UPDATE br_otp_delivery_logs SET verified_at=UTC_TIMESTAMP(6) WHERE id=? AND verified_at IS NULL AND delivery_status='RESERVED'`, id)
	if err != nil {
		return
	}
	if n, _ := res.RowsAffected(); n == 1 {
		return
	}
	_, _ = s.db.ExecContext(ctx, `UPDATE br_otp_delivery_logs l JOIN br_otp_daily_stats d
 ON d.site_code=l.site_code AND d.channel=l.channel AND d.business_date=l.business_date AND d.purpose=l.purpose AND d.provider=l.provider
 SET l.verified_at=UTC_TIMESTAMP(6),d.verified_count=d.verified_count+1 WHERE l.id=? AND l.verified_at IS NULL AND l.delivery_status='ACCEPTED'`, id)
}
