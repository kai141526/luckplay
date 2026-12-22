package idgen

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
)

var (
	ErrInvalidID = errors.New("idgen: invalid snowflake ID")
)

// ID is a strong-typed 64-bit Snowflake identifier (Blueprint §1.4).
// It ALWAYS serializes as a JSON string to eliminate JavaScript 2^53-1 precision loss
// and implements database/sql driver.Valuer & sql.Scanner for MySQL BIGINT UNSIGNED.
type ID uint64

func (id ID) Uint64() uint64 {
	return uint64(id)
}

func (id ID) String() string {
	return strconv.FormatUint(uint64(id), 10)
}

func (id ID) IsZero() bool {
	return id == 0
}

// ParseID parses a base-10 positive 63-bit Snowflake ID string (1..math.MaxInt64).
func ParseID(raw string) (ID, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return 0, ErrInvalidID
	}
	v, err := strconv.ParseUint(s, 10, 64)
	if err != nil || v == 0 || v > math.MaxInt64 {
		return 0, fmt.Errorf("%w: out of 63-bit snowflake range", ErrInvalidID)
	}
	return ID(v), nil
}

// MarshalJSON always emits a quoted JSON string (e.g. "1870745238912345601").
func (id ID) MarshalJSON() ([]byte, error) {
	return []byte(`"` + id.String() + `"`), nil
}

// UnmarshalJSON parses a quoted JSON decimal string (or null -> 0) and rejects bare numbers.
func (id *ID) UnmarshalJSON(data []byte) error {
	trimmed := strings.TrimSpace(string(data))
	if trimmed == "null" {
		*id = 0
		return nil
	}
	var s string
	if err := json.Unmarshal(data, &s); err != nil {
		return fmt.Errorf("%w: ID must be encoded as a JSON string", ErrInvalidID)
	}
	if strings.TrimSpace(s) == "" {
		*id = 0
		return nil
	}
	parsed, err := ParseID(s)
	if err != nil {
		return err
	}
	*id = parsed
	return nil
}

// Value implements driver.Valuer for MySQL BIGINT UNSIGNED columns.
// Enforces Snowflake's 63-bit invariant (<= math.MaxInt64) so negative int64 wraparound is impossible.
func (id ID) Value() (driver.Value, error) {
	if uint64(id) > math.MaxInt64 {
		return nil, fmt.Errorf("%w: exceeds 63-bit snowflake range", ErrInvalidID)
	}
	return int64(id), nil
}

// Scan implements sql.Scanner for MySQL BIGINT UNSIGNED columns (allows 0 for root/unset sentinel like parent_id=0).
func (id *ID) Scan(src any) error {
	if src == nil {
		*id = 0
		return nil
	}
	switch v := src.(type) {
	case int64:
		if v < 0 {
			return fmt.Errorf("%w: negative db value %d", ErrInvalidID, v)
		}
		*id = ID(v)
		return nil
	case uint64:
		if v > math.MaxInt64 {
			return fmt.Errorf("%w: db value exceeds 63-bit snowflake range", ErrInvalidID)
		}
		*id = ID(v)
		return nil
	case []byte:
		return id.scanDecimalString(string(v))
	case string:
		return id.scanDecimalString(v)
	default:
		return fmt.Errorf("%w: unsupported scan type %T", ErrInvalidID, src)
	}
}

func (id *ID) scanDecimalString(raw string) error {
	s := strings.TrimSpace(raw)
	if s == "" {
		*id = 0
		return nil
	}
	v, err := strconv.ParseUint(s, 10, 64)
	if err != nil || v > math.MaxInt64 {
		return fmt.Errorf("%w: db value %q out of 63-bit snowflake range", ErrInvalidID, raw)
	}
	*id = ID(v)
	return nil
}
