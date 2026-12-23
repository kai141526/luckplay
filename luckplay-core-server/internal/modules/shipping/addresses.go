package shipping

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"luckplay-core-server/internal/modules/shipping/calculator"
	"luckplay-core-server/internal/platform/idgen"
)

func validateAddressInput(in UpsertAddressInput) (UpsertAddressInput, error) {
	in.PostalCode = strings.TrimSpace(in.PostalCode)
	in.Label = strings.TrimSpace(in.Label)
	in.Payload.RecipientName = strings.TrimSpace(in.Payload.RecipientName)
	in.Payload.Phone = strings.TrimSpace(in.Payload.Phone)
	in.Payload.AddressLine1 = strings.TrimSpace(in.Payload.AddressLine1)
	in.Payload.AddressLine2 = strings.TrimSpace(in.Payload.AddressLine2)
	in.Payload.City = strings.TrimSpace(in.Payload.City)
	in.Payload.StateProvince = strings.TrimSpace(in.Payload.StateProvince)
	in.Payload.CountryCode = strings.ToUpper(strings.TrimSpace(in.Payload.CountryCode))

	if !rePostalCode.MatchString(in.PostalCode) {
		return UpsertAddressInput{}, fmt.Errorf("%w: invalid postal_code", ErrInvalidInput)
	}
	if len(in.Label) > 32 {
		return UpsertAddressInput{}, fmt.Errorf("%w: label too long (max 32)", ErrInvalidInput)
	}
	if in.Label == "" {
		in.Label = "Home"
	}
	if in.Payload.RecipientName == "" || len(in.Payload.RecipientName) > 96 {
		return UpsertAddressInput{}, fmt.Errorf("%w: recipient_name is required", ErrInvalidInput)
	}
	if len(in.Payload.Phone) < 6 || len(in.Payload.Phone) > 32 {
		return UpsertAddressInput{}, fmt.Errorf("%w: valid phone is required", ErrInvalidInput)
	}
	if in.Payload.AddressLine1 == "" || len(in.Payload.AddressLine1) > 200 {
		return UpsertAddressInput{}, fmt.Errorf("%w: address_line1 is required", ErrInvalidInput)
	}
	if in.Payload.City == "" || in.Payload.StateProvince == "" {
		return UpsertAddressInput{}, fmt.Errorf("%w: city and state_province are required", ErrInvalidInput)
	}
	return in, nil
}

func (s *Service) isPostalSupportedForSite(ctx context.Context, siteCode, postalCode string) bool {
	zones, _, _, err := s.ListShippingZones(ctx, siteCode, 0, false)
	if err != nil || len(zones) == 0 {
		return false
	}
	rules := make([]calculator.ZoneRule, len(zones))
	for i, z := range zones {
		rules[i] = z.ToCalcRule()
	}
	_, err = calculator.MatchUniqueZone(rules, postalCode)
	return err == nil
}

// ListPlayerAddresses returns the caller's own addresses decrypted in RAM (never stored plaintext in DB).
func (s *Service) ListPlayerAddresses(ctx context.Context, siteCode string, userID idgen.ID) ([]PlayerAddress, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	zones, _, _, _ := s.ListShippingZones(ctx, siteCode, 0, false)
	rules := make([]calculator.ZoneRule, len(zones))
	for i, z := range zones {
		rules[i] = z.ToCalcRule()
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT id, site_code, postal_code, label, cipher_blob, is_default, updated_at
		FROM bd_user_addresses
		WHERE site_code = ? AND user_id = ? AND is_delete = 0
		ORDER BY is_default DESC, id DESC`, siteCode, userID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]PlayerAddress, 0, 4)
	for rows.Next() {
		var a PlayerAddress
		var blob []byte
		var isDef uint8
		if err := rows.Scan(&a.ID, &a.SiteCode, &a.PostalCode, &a.Label, &blob, &isDef, &a.UpdatedAt); err != nil {
			return nil, err
		}
		payload, err := s.crypto.DecryptAddress(a.SiteCode, userID, blob)
		if err != nil {
			return nil, err
		}
		a.IsDefault = isDef == 1
		a.Payload = payload
		a.UpdatedAt = a.UpdatedAt.UTC()
		_, matchErr := calculator.MatchUniqueZone(rules, a.PostalCode)
		a.ShippingSupported = matchErr == nil
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Service) CreatePlayerAddress(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, in UpsertAddressInput) (PlayerAddress, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	if _, err := s.cfg.GetActiveSite(ctx, siteCode); err != nil {
		return PlayerAddress{}, ErrSiteUnavailable
	}
	in, err := validateAddressInput(in)
	if err != nil {
		return PlayerAddress{}, err
	}
	if in.Payload.CountryCode == "" {
		in.Payload.CountryCode = siteCode
	}
	blob, err := s.crypto.EncryptAddress(siteCode, userID, in.Payload)
	if err != nil {
		return PlayerAddress{}, err
	}

	actor := "usr:" + strings.TrimSpace(publicUID)
	now := s.clock().UTC()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return PlayerAddress{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Lock player row first (T0-1 Layer 1) to serialize address limit & atomic single default
	var isFrozen uint8
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&isFrozen); err != nil {
		return PlayerAddress{}, err
	}
	if isFrozen == 1 {
		return PlayerAddress{}, ErrAccountFrozen
	}

	var count int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM bd_user_addresses WHERE user_id = ? AND is_delete = 0`, userID).Scan(&count); err != nil {
		return PlayerAddress{}, err
	}
	if count >= MaxAddressesPerUser {
		return PlayerAddress{}, ErrAddressLimitExceeded
	}

	makeDefault := in.IsDefault || count == 0
	if makeDefault {
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_user_addresses
			SET is_default = 0, update_by = ?, updated_at = ?
			WHERE user_id = ? AND is_default = 1 AND is_delete = 0`, actor, now, userID); err != nil {
			return PlayerAddress{}, err
		}
	}

	addrID, err := s.idGen.NextID()
	if err != nil {
		return PlayerAddress{}, err
	}
	defInt := 0
	if makeDefault {
		defInt = 1
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO bd_user_addresses (
			id, site_code, user_id, postal_code, label, cipher_blob, key_version,
			is_default, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		addrID, siteCode, userID, in.PostalCode, in.Label, blob, addressKeyVersion,
		defInt, actor, actor, now, now); err != nil {
		return PlayerAddress{}, err
	}
	if err := tx.Commit(); err != nil {
		return PlayerAddress{}, err
	}

	return PlayerAddress{
		ID:                addrID,
		SiteCode:          siteCode,
		PostalCode:        in.PostalCode,
		Label:             in.Label,
		IsDefault:         makeDefault,
		ShippingSupported: s.isPostalSupportedForSite(ctx, siteCode, in.PostalCode),
		Payload:           in.Payload,
		UpdatedAt:         now,
	}, nil
}

func (s *Service) UpdatePlayerAddress(ctx context.Context, siteCode string, userID, addrID idgen.ID, publicUID string, in UpsertAddressInput) (PlayerAddress, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	in, err := validateAddressInput(in)
	if err != nil {
		return PlayerAddress{}, err
	}
	if in.Payload.CountryCode == "" {
		in.Payload.CountryCode = siteCode
	}
	blob, err := s.crypto.EncryptAddress(siteCode, userID, in.Payload)
	if err != nil {
		return PlayerAddress{}, err
	}
	actor := "usr:" + strings.TrimSpace(publicUID)
	now := s.clock().UTC()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return PlayerAddress{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var isFrozen uint8
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&isFrozen); err != nil {
		return PlayerAddress{}, err
	}
	if isFrozen == 1 {
		return PlayerAddress{}, ErrAccountFrozen
	}

	var existingDef uint8
	if err := tx.QueryRowContext(ctx, `
		SELECT is_default FROM bd_user_addresses
		WHERE id = ? AND user_id = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`,
		addrID, userID, siteCode).Scan(&existingDef); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PlayerAddress{}, ErrAddressNotFound
		}
		return PlayerAddress{}, err
	}

	wantDefault := in.IsDefault
	if wantDefault && existingDef == 0 {
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_user_addresses
			SET is_default = 0, update_by = ?, updated_at = ?
			WHERE user_id = ? AND is_default = 1 AND is_delete = 0`, actor, now, userID); err != nil {
			return PlayerAddress{}, err
		}
	}
	defInt := 0
	if wantDefault {
		defInt = 1
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_user_addresses
		SET postal_code = ?, label = ?, cipher_blob = ?, key_version = ?, is_default = ?, update_by = ?, updated_at = ?
		WHERE id = ? AND user_id = ? AND is_delete = 0`,
		in.PostalCode, in.Label, blob, addressKeyVersion, defInt, actor, now, addrID, userID); err != nil {
		return PlayerAddress{}, err
	}

	if err := tx.Commit(); err != nil {
		return PlayerAddress{}, err
	}

	return PlayerAddress{
		ID:                addrID,
		SiteCode:          siteCode,
		PostalCode:        in.PostalCode,
		Label:             in.Label,
		IsDefault:         wantDefault,
		ShippingSupported: s.isPostalSupportedForSite(ctx, siteCode, in.PostalCode),
		Payload:           in.Payload,
		UpdatedAt:         now,
	}, nil
}

func (s *Service) DeletePlayerAddress(ctx context.Context, siteCode string, userID, addrID idgen.ID, publicUID string) error {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	actor := "usr:" + strings.TrimSpace(publicUID)
	now := s.clock().UTC()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var isFrozen uint8
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&isFrozen); err != nil {
		return err
	}
	if isFrozen == 1 {
		return ErrAccountFrozen
	}

	var wasDef uint8
	if err := tx.QueryRowContext(ctx, `
		SELECT is_default FROM bd_user_addresses
		WHERE id = ? AND user_id = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`,
		addrID, userID, siteCode).Scan(&wasDef); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrAddressNotFound
		}
		return err
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_user_addresses
		SET is_default = 0, is_delete = 1, update_by = ?, updated_at = ?
		WHERE id = ? AND user_id = ? AND is_delete = 0`, actor, now, addrID, userID); err != nil {
		return err
	}

	// Promote most recent remaining address to default if deleted address was default
	if wasDef == 1 {
		var promoteID idgen.ID
		err := tx.QueryRowContext(ctx, `
			SELECT id FROM bd_user_addresses
			WHERE user_id = ? AND site_code = ? AND is_delete = 0
			ORDER BY id DESC LIMIT 1 FOR UPDATE`, userID, siteCode).Scan(&promoteID)
		if err == nil {
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_user_addresses SET is_default = 1, update_by = ?, updated_at = ?
				WHERE id = ?`, actor, now, promoteID); err != nil {
				return err
			}
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}

	return tx.Commit()
}
