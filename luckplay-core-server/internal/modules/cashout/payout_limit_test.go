package cashout

import (
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPublicPayoutLimit(t *testing.T) {
	for _, tc := range []struct{ lang, want string }{{"zh-Hans", "最低"}, {"zh-Hant", "最低"}, {"th", "ขั้นต่ำ"}, {"", "minimum"}, {"xx", "minimum"}} {
		r := httptest.NewRequest("POST", "/api/v1/cashout/quote", nil)
		r.Header.Set("X-Player-Locale", tc.lang)
		w := httptest.NewRecorder()
		e := &payoutLimitError{"PAYOUT_BELOW_MINIMUM", 6300, 10000, SiteContext{DisplaySymbol: "฿", DisplayDecimals: 2}}
		if !errors.Is(e, ErrSplitUnsatisfiable) {
			t.Fatal("lost business code")
		}
		writeCashoutErr(w, r, e)
		s := w.Body.String()
		for _, part := range []string{tc.want, "฿63.00", "฿100.00", "CASHOUT_SPLIT_UNSATISFIABLE", "PAYOUT_BELOW_MINIMUM"} {
			if w.Code != 422 || !strings.Contains(s, part) {
				t.Fatal(s)
			}
		}
		if strings.Contains(s, "leg 1") || strings.Contains(s, "min_payout_minor") {
			t.Fatal(s)
		}
	}
}
