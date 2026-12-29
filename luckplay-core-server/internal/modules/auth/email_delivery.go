package auth

import (
	"context"
	"luckplay-core-server/internal/platform/idgen"
)

// EmailDelivery shares delivery accounting with phone OTP without importing antiabuse.
type EmailDelivery interface {
	SendEmailOTP(context.Context, string, string, idgen.ID, OTPSendRequest) error
	BlockEmailOTP(context.Context, string, string, string, string)
	RecordVerified(context.Context, string)
}

func (s *Service) SetEmailDelivery(d EmailDelivery) { s.delivery = d }

func SendEmailChallenge(ctx context.Context, d EmailDelivery, store OTPStore, hub HubClient, key, purpose string, user idgen.ID, req OTPSendRequest) error {
	if d != nil {
		return d.SendEmailOTP(ctx, key, purpose, user, req)
	}
	if hub == nil {
		return ErrOTPDeliveryFailed
	}
	if err := store.Save(ctx, key, req.Code, OTPTTL, OTPMaxAttempts); err != nil {
		return err
	}
	if err := hub.SendOTP(ctx, req); err != nil {
		_ = store.Delete(ctx, key)
		return ErrOTPDeliveryFailed
	}
	return nil
}
func ConsumeChallenge(ctx context.Context, d EmailDelivery, store OTPStore, key, code string) error {
	id, err := store.ConsumeTracked(ctx, key, code)
	if err == nil && d != nil && id != "" {
		d.RecordVerified(ctx, id)
	}
	return err
}
