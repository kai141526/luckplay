package antiabuse

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/httpx"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Only typed, non-secret fields can reach the DB, cache and audit log.
type smsOptions struct {
	SenderID  string `json:"sender_id,omitempty"`
	TimeoutMS int    `json:"timeout_ms,omitempty"`
}

var senderRE = regexp.MustCompile("^[a-zA-Z0-9]{1,20}$")

func (o *smsOptions) valid() bool {
	return o != nil && (o.SenderID == "" || senderRE.MatchString(o.SenderID)) && validTimeout(o.TimeoutMS)
}
func validTimeout(ms int) bool { return ms == 0 || (ms >= 1000 && ms <= 5000) }

type emailOptions struct {
	SenderName string `json:"sender_name,omitempty"`
	From       string `json:"from_address,omitempty"`
	Reply      string `json:"reply_to,omitempty"`
	Template   string `json:"template_code,omitempty"`
	TimeoutMS  int    `json:"timeout_ms,omitempty"`
}
type emailDraft struct {
	Provider string        `json:"provider_code"`
	Version  uint64        `json:"version"`
	Options  *emailOptions `json:"config_json"`
}

var templateRE = regexp.MustCompile("^[a-zA-Z0-9_-]{1,64}$")

func (o *emailOptions) valid() bool {
	if o == nil || !validTimeout(o.TimeoutMS) || utf8.RuneCountInString(o.SenderName) > 64 || strings.IndexFunc(o.SenderName, unicode.IsControl) >= 0 || strings.ContainsAny(o.SenderName, "<>") || (o.Template != "" && !templateRE.MatchString(o.Template)) {
		return false
	}
	for _, addr := range []string{o.From, o.Reply} {
		if addr != "" {
			normalized, err := auth.NormalizeEmail(addr)
			parsed, parseErr := mail.ParseAddress(addr)
			if err != nil || parseErr != nil || parsed.Address != addr || normalized != strings.ToLower(addr) {
				return false
			}
		}
	}
	return true
}
func (s *Service) emailDraft(ctx context.Context, code string) (emailDraft, error) {
	v := emailDraft{Provider: code, Options: &emailOptions{}}
	if code != "SMTP" && code != "AWS_SES" && code != "SENDGRID" {
		return v, ErrInvalidInput
	}
	var raw []byte
	var enabled bool
	err := s.db.QueryRowContext(ctx, "SELECT config_json,version,is_enabled FROM cnf_otp_provider_configs WHERE channel='EMAIL' AND provider_code=? AND is_delete=0", code).Scan(&raw, &v.Version, &enabled)
	if errors.Is(err, sql.ErrNoRows) {
		return v, nil
	}
	if err != nil {
		return v, err
	}
	if enabled || json.Unmarshal(raw, &v.Options) != nil || !v.Options.valid() {
		return v, ErrInvalidInput
	}
	return v, nil
}

// Drafts cannot enable an unimplemented adapter or change live email routing.
func (s *Service) saveEmailDraft(ctx context.Context, op adminauth.Operator, in emailDraft, rid string) error {
	if !op.IsSuperAdmin || !in.Options.valid() {
		return ErrInvalidInput
	}
	prev, err := s.emailDraft(ctx, in.Provider)
	if err != nil {
		return err
	}
	if prev.Version != in.Version {
		return siteconfig.ErrVersionConflict
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	data, _ := json.Marshal(in.Options)
	actor := op.ActorTag()
	if in.Version == 0 {
		id, e := s.idGen.NextID()
		if e != nil {
			return e
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO cnf_otp_provider_configs (id,channel,provider_code,is_enabled,auto_sync_sites,manual_allow_codes,manual_deny_codes,config_json,create_by,update_by) VALUES (?,'EMAIL',?,0,0,JSON_ARRAY(),JSON_ARRAY(),?,?,?)`, id, in.Provider, data, actor, actor)
	} else {
		var res sql.Result
		res, err = tx.ExecContext(ctx, `UPDATE cnf_otp_provider_configs SET config_json=?,version=version+1,update_by=? WHERE channel='EMAIL' AND provider_code=? AND is_enabled=0 AND version=? AND is_delete=0`, data, actor, in.Provider, in.Version)
		if err == nil {
			if n, _ := res.RowsAffected(); n != 1 {
				return siteconfig.ErrVersionConflict
			}
		}
	}
	if err != nil {
		return err
	}
	audit, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO sys_audit_logs (id,operator_id,site_code,action,resource_type,resource_id,request_id,before_json,after_json,is_delete,create_by,update_by,created_at)
 VALUES(?,?,'GLOBAL','OTP_PROVIDER_UPDATE','OTP_PROVIDER',?,?,JSON_OBJECT('version',?),JSON_OBJECT('version',?),0,?,?,?)`, audit, op.ID, "EMAIL/"+in.Provider, rid, in.Version, in.Version+1, actor, actor, s.clock().UTC())
	if err != nil {
		return err
	}
	return tx.Commit()
}
func (h *HTTPHandler) handleEmailProvider(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok || !ac.Operator.IsSuperAdmin {
		httpx.WriteError(w, r, 403, "SUPER_ADMIN_REQUIRED", "super admin required")
		return
	}
	code := r.URL.Query().Get("provider_code")
	if r.Method == http.MethodPut {
		var in emailDraft
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if dec.Decode(&in) != nil || dec.Decode(new(any)) != io.EOF || in.Provider != code {
			h.writeAdminError(w, r, ErrInvalidInput)
			return
		}
		if err := h.svc.saveEmailDraft(r.Context(), ac.Operator, in, httpx.RequestIDFromContext(r.Context())); err != nil {
			h.writeAdminError(w, r, err)
			return
		}
	}
	out, err := h.svc.emailDraft(r.Context(), code)
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, out)
}
