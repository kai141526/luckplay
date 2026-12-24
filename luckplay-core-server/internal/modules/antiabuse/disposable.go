package antiabuse

import "strings"

// builtinDisposableDomains covers common disposable / throwaway email providers
// commonly abused by bonus hunters. Subdomains of any entry are also blocked.
var builtinDisposableDomains = map[string]struct{}{
	"10minutemail.com":       {},
	"10minutemail.net":       {},
	"10minutemail.org":       {},
	"20minutemail.com":       {},
	"33mail.com":             {},
	"anonaddy.com":           {},
	"burnermail.io":          {},
	"byom.de":                {},
	"discard.email":          {},
	"dispostable.com":        {},
	"dodgeit.com":            {},
	"dropmail.me":            {},
	"emailondeck.com":        {},
	"fakeinbox.com":          {},
	"fakemail.net":           {},
	"fakemailgenerator.com":  {},
	"filzmail.com":           {},
	"getairmail.com":         {},
	"getnada.com":            {},
	"grr.la":                 {},
	"guerrillamail.biz":      {},
	"guerrillamail.com":      {},
	"guerrillamail.de":       {},
	"guerrillamail.info":     {},
	"guerrillamail.net":      {},
	"guerrillamail.org":      {},
	"guerrillamailblock.com": {},
	"harakirimail.com":       {},
	"inboxbear.com":          {},
	"incognitomail.org":      {},
	"jetable.org":            {},
	"linshiyouxiang.net":     {},
	"mail-temp.com":          {},
	"mailcatch.com":          {},
	"maildrop.cc":            {},
	"mailexpire.com":         {},
	"mailinator.com":         {},
	"mailinator.net":         {},
	"mailinator2.com":        {},
	"mailnesia.com":          {},
	"mailnull.com":           {},
	"mailsac.com":            {},
	"mailtemp.info":          {},
	"meltmail.com":           {},
	"mintemail.com":          {},
	"moakt.cc":               {},
	"moakt.co":               {},
	"moakt.com":              {},
	"mohmal.com":             {},
	"mytemp.email":           {},
	"nada.email":             {},
	"nada.ltd":               {},
	"nowmymail.com":          {},
	"pookmail.com":           {},
	"pokemail.net":           {},
	"put2.net":               {},
	"sharklasers.com":        {},
	"simplelogin.com":        {},
	"snapmail.cc":            {},
	"spam4.me":               {},
	"spambox.us":             {},
	"spamgourmet.com":        {},
	"spamhole.com":           {},
	"spaml.com":              {},
	"temp-mail.io":           {},
	"temp-mail.org":          {},
	"temp-mail.ru":           {},
	"tempail.com":            {},
	"tempemail.co":           {},
	"tempinbox.com":          {},
	"tempmail.com":           {},
	"tempmail.dev":           {},
	"tempmail.net":           {},
	"tempmail.plus":          {},
	"tempmailaddress.com":    {},
	"tempmailo.com":          {},
	"temporaryemail.net":     {},
	"tempr.email":            {},
	"throwawaymail.com":      {},
	"tmpmail.net":            {},
	"tmpmail.org":            {},
	"trash-mail.com":         {},
	"trashmail.at":           {},
	"trashmail.com":          {},
	"trashmail.de":           {},
	"trashmail.io":           {},
	"trashmail.me":           {},
	"trashmail.net":          {},
	"wegwerfmail.de":         {},
	"wegwerfmail.net":        {},
	"yopmail.com":            {},
	"yopmail.fr":             {},
	"yopmail.net":            {},
}

// ExtractEmailDomain returns the lowercased domain part of an email address.
func ExtractEmailDomain(email string) string {
	e := strings.ToLower(strings.TrimSpace(email))
	at := strings.LastIndex(e, "@")
	if at <= 0 || at >= len(e)-1 {
		return ""
	}
	return strings.TrimSpace(e[at+1:])
}

// IsDisposableEmail returns true if the email's domain matches any built-in disposable
// domain or any site-configured blocked domain (including subdomains).
func IsDisposableEmail(email string, extraBlocked []string) (bool, string) {
	domain := ExtractEmailDomain(email)
	if domain == "" {
		return false, ""
	}
	if matchesDomainSet(domain, builtinDisposableDomains) {
		return true, domain
	}
	if len(extraBlocked) > 0 {
		custom := make(map[string]struct{}, len(extraBlocked))
		for _, d := range extraBlocked {
			dd := strings.ToLower(strings.TrimSpace(d))
			if dd != "" {
				custom[dd] = struct{}{}
			}
		}
		if matchesDomainSet(domain, custom) {
			return true, domain
		}
	}
	return false, domain
}

func matchesDomainSet(domain string, set map[string]struct{}) bool {
	if _, ok := set[domain]; ok {
		return true
	}
	// Check parent domains for subdomain matches (e.g., sub.mailinator.com -> mailinator.com)
	cur := domain
	for {
		dot := strings.IndexByte(cur, '.')
		if dot < 0 || dot >= len(cur)-1 {
			break
		}
		cur = cur[dot+1:]
		if _, ok := set[cur]; ok {
			return true
		}
	}
	return false
}
