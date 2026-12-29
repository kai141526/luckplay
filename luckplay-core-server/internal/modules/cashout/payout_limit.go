package cashout

import "fmt"

type payoutLimitError struct {
	reason        string
	actual, limit int64
	site          SiteContext
}

func (e *payoutLimitError) Error() string { return e.reason }
func (e *payoutLimitError) Unwrap() error { return ErrSplitUnsatisfiable }

// Format minor units as decimal digits without converting money to floating point.
func (e *payoutLimitError) amount(minor int64) string {
	n := int(e.site.DisplayDecimals)
	digits := fmt.Sprintf("%0*d", n+1, minor)
	if n > 0 {
		split := len(digits) - n
		digits = digits[:split] + "." + digits[split:]
	}
	if e.site.DisplaySymbol != "" {
		return e.site.DisplaySymbol + digits
	}
	return e.site.Currency + " " + digits
}
