package adminauth

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	MinStrongPasswordLen = 10
	MaxStrongPasswordLen = 64
)

var weakPasswordBlacklist = map[string]struct{}{
	"password123!":  {},
	"password@123":  {},
	"p@ssword123":   {},
	"p@ssw0rd123":   {},
	"admin@123456":  {},
	"admin123456!":  {},
	"admin@12345":   {},
	"qwerty12345!":  {},
	"qwerty@12345":  {},
	"qwerty123!":    {},
	"luckplay@2026": {},
	"luckplay123!":  {},
	"luckplay@123":  {},
	"1234567890a!":  {},
	"abc1234567!":   {},
	"welcome123!":   {},
	"test@123456":   {},
}

// ValidatePasswordStrength enforces S10.1 admin password policy:
//   - 10..64 characters (no whitespace)
//   - contains uppercase (A-Z), lowercase (a-z), digit (0-9), and regular punctuation/symbol
//   - not in common weak password blacklist or obvious sequential patterns
//   - does not contain username (case-insensitive, when username len >= 3)
func ValidatePasswordStrength(password, username string) error {
	length := utf8.RuneCountInString(password)
	if length < MinStrongPasswordLen || length > MaxStrongPasswordLen {
		return fmt.Errorf("%w: password length must be between %d and %d characters", ErrWeakPassword, MinStrongPasswordLen, MaxStrongPasswordLen)
	}

	var hasUpper, hasLower, hasDigit, hasSymbol bool
	for _, r := range password {
		switch {
		case unicode.IsSpace(r):
			return fmt.Errorf("%w: password must not contain whitespace", ErrWeakPassword)
		case r >= 'A' && r <= 'Z':
			hasUpper = true
		case r >= 'a' && r <= 'z':
			hasLower = true
		case r >= '0' && r <= '9':
			hasDigit = true
		case unicode.IsPunct(r) || unicode.IsSymbol(r):
			hasSymbol = true
		}
	}
	if !hasUpper || !hasLower || !hasDigit || !hasSymbol {
		return fmt.Errorf("%w: password must include uppercase, lowercase, digit, and symbol", ErrWeakPassword)
	}

	lower := strings.ToLower(password)
	if _, banned := weakPasswordBlacklist[lower]; banned {
		return fmt.Errorf("%w: password is in weak password blacklist", ErrWeakPassword)
	}
	if hasSequentialRun(lower, 5) || strings.Contains(lower, "qwerty") || strings.Contains(lower, "asdfgh") || strings.Contains(lower, "zxcvbn") {
		return fmt.Errorf("%w: password contains weak sequential characters", ErrWeakPassword)
	}

	u := strings.ToLower(strings.TrimSpace(username))
	if len(u) >= 3 && strings.Contains(lower, u) {
		return fmt.Errorf("%w: password must not contain username", ErrWeakPassword)
	}
	return nil
}

func hasSequentialRun(s string, minRun int) bool {
	if len(s) < minRun {
		return false
	}
	asc, desc := 1, 1
	for i := 1; i < len(s); i++ {
		prev, curr := s[i-1], s[i]
		isSameAlphaNumClass := (prev >= '0' && prev <= '9' && curr >= '0' && curr <= '9') ||
			(prev >= 'a' && prev <= 'z' && curr >= 'a' && curr <= 'z')
		if isSameAlphaNumClass && curr == prev+1 {
			asc++
			desc = 1
		} else if isSameAlphaNumClass && prev == curr+1 {
			desc++
			asc = 1
		} else {
			asc = 1
			desc = 1
		}
		if asc >= minRun || desc >= minRun {
			return true
		}
	}
	return false
}
