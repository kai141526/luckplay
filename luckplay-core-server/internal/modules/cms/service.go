package cms

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

var (
	ErrInvalidInput       = errors.New("cms: invalid input")
	ErrNotFound           = errors.New("cms: faq not found")
	ErrMissingLocale      = errors.New("cms: missing required site language translation for publishing")
	ErrInvalidPlaceholder = errors.New("cms: invalid or unclosed dynamic placeholder")
)

var allowedPlaceholders = map[string]bool{
	"site_code":          true,
	"currency":           true,
	"currency_symbol":    true,
	"min_first_deposit":  true,
	"ship_deadline_days": true,
}

var placeholderRegex = regexp.MustCompile(`\{\{([a-z0-9_]+)\}\}`)

type FAQ struct {
	ID           idgen.ID          `json:"id"`
	SiteCode     string            `json:"site_code"`
	Category     string            `json:"category"`
	QuestionEN   string            `json:"question_en"`
	AnswerEN     string            `json:"answer_en"`
	QuestionI18n map[string]string `json:"question_i18n"`
	AnswerI18n   map[string]string `json:"answer_i18n"`
	ShowOnHome   bool              `json:"show_on_home"`
	ShowInVault  bool              `json:"show_in_vault"`
	SortOrder    int               `json:"sort_order"`
	Status       string            `json:"status"`
	Version      uint64            `json:"version"`
	UpdatedAt    time.Time         `json:"updated_at"`
}

type PublicFAQ struct {
	ID          idgen.ID `json:"id"`
	Category    string   `json:"category"`
	Question    string   `json:"question"`
	Answer      string   `json:"answer"`
	ShowOnHome  bool     `json:"show_on_home"`
	ShowInVault bool     `json:"show_in_vault"`
	SortOrder   int      `json:"sort_order"`
}

type UpsertFAQRequest struct {
	ID           idgen.ID          `json:"id,omitempty"`
	SiteCode     string            `json:"site_code"`
	Category     string            `json:"category"`
	QuestionEN   string            `json:"question_en"`
	AnswerEN     string            `json:"answer_en"`
	QuestionI18n map[string]string `json:"question_i18n"`
	AnswerI18n   map[string]string `json:"answer_i18n"`
	ShowOnHome   bool              `json:"show_on_home"`
	ShowInVault  bool              `json:"show_in_vault"`
	SortOrder    int               `json:"sort_order"`
	Status       string            `json:"status"` // DRAFT | PUBLISHED | ARCHIVED
}

type Service struct {
	db        *sql.DB
	idGen     *idgen.Generator
	siteRepo  siteconfig.Repository
	adminAuth *adminauth.Service
	clock     func() time.Time
}

func NewService(db *sql.DB, idGen *idgen.Generator, siteRepo siteconfig.Repository, adminAuth *adminauth.Service, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{db: db, idGen: idGen, siteRepo: siteRepo, adminAuth: adminAuth, clock: clock}
}

// ValidatePlaceholders verifies that every {{token}} is well-formed and in the strict whitelist (zero broken braces).
func ValidatePlaceholders(text string) error {
	cleaned := placeholderRegex.ReplaceAllStringFunc(text, func(m string) string {
		key := m[2 : len(m)-2]
		if !allowedPlaceholders[key] {
			return "{{INVALID}}"
		}
		return ""
	})
	if strings.Contains(cleaned, "{{") || strings.Contains(cleaned, "}}") {
		return ErrInvalidPlaceholder
	}
	return nil
}

// RenderPlaceholders substitutes whitelisted dynamic site parameters safely.
func RenderPlaceholders(text string, params map[string]string) string {
	return placeholderRegex.ReplaceAllStringFunc(text, func(m string) string {
		key := m[2 : len(m)-2]
		if v, ok := params[key]; ok {
			return v
		}
		return m
	})
}

func formatMinorPlain(minor int64, decimals uint8, symbol string) string {
	if minor <= 0 {
		return symbol + "0"
	}
	div := int64(1)
	for i := uint8(0); i < decimals; i++ {
		div *= 10
	}
	whole := minor / div
	frac := minor % div
	if decimals == 0 || frac == 0 {
		return fmt.Sprintf("%s%d", symbol, whole)
	}
	return fmt.Sprintf("%s%d.%0*d", symbol, whole, decimals, frac)
}

func (s *Service) buildSiteParams(ctx context.Context, st siteconfig.Site) map[string]string {
	params := map[string]string{
		"site_code":          st.SiteCode,
		"currency":           st.Currency,
		"currency_symbol":    st.DisplaySymbol,
		"min_first_deposit":  formatMinorPlain(0, st.DisplayDecimals, st.DisplaySymbol),
		"ship_deadline_days": "7",
	}
	if pol, ok, err := s.siteRepo.GetActivePolicy(ctx, st.SiteCode, siteconfig.PurposeFirstDeposit); err == nil && ok && pol.IsActive {
		if cfg, err := siteconfig.ParseAndValidateFirstDepositPolicy(pol.ConfigJSON); err == nil {
			params["min_first_deposit"] = formatMinorPlain(cfg.MinQualifyingMinor, st.DisplayDecimals, st.DisplaySymbol)
		}
	}
	if pol, ok, err := s.siteRepo.GetActivePolicy(ctx, st.SiteCode, siteconfig.PurposePackMargin); err == nil && ok && pol.IsActive {
		var m map[string]any
		if json.Unmarshal(pol.ConfigJSON, &m) == nil {
			if d, ok := m["ship_deadline_days"].(float64); ok && d >= 1 {
				params["ship_deadline_days"] = strconv.Itoa(int(d))
			}
		}
	}
	return params
}

func (s *Service) validateFAQForPublish(st siteconfig.Site, req UpsertFAQRequest) error {
	if err := ValidatePlaceholders(req.QuestionEN); err != nil {
		return err
	}
	if err := ValidatePlaceholders(req.AnswerEN); err != nil {
		return err
	}
	for _, q := range req.QuestionI18n {
		if err := ValidatePlaceholders(q); err != nil {
			return err
		}
	}
	for _, a := range req.AnswerI18n {
		if err := ValidatePlaceholders(a); err != nil {
			return err
		}
	}
	if strings.ToUpper(strings.TrimSpace(req.Status)) == "PUBLISHED" {
		reqLangs := st.Languages
		if len(reqLangs) == 0 {
			reqLangs = []string{"en"}
		}
		for _, lang := range reqLangs {
			q := strings.TrimSpace(req.QuestionI18n[lang])
			a := strings.TrimSpace(req.AnswerI18n[lang])
			if lang == "en" {
				if q == "" {
					q = strings.TrimSpace(req.QuestionEN)
				}
				if a == "" {
					a = strings.TrimSpace(req.AnswerEN)
				}
			}
			if q == "" || a == "" {
				return fmt.Errorf("%w: %s", ErrMissingLocale, lang)
			}
		}
	}
	return nil
}

func (s *Service) ListPublicFAQs(ctx context.Context, siteCode, placement, locale string) ([]PublicFAQ, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	st, err := s.siteRepo.GetSite(ctx, site)
	if err != nil || !st.IsEnabled {
		return nil, ErrNotFound
	}
	q := `SELECT id, category, question_en, answer_en, question_i18n, answer_i18n, show_on_home, show_in_vault, sort_order
	      FROM mkt_cms_faqs
	      WHERE site_code = ? AND status = 'PUBLISHED' AND is_delete = 0`
	switch strings.ToLower(strings.TrimSpace(placement)) {
	case "home":
		q += ` AND show_on_home = 1`
	case "vault":
		q += ` AND show_in_vault = 1`
	}
	q += ` ORDER BY sort_order ASC, id ASC LIMIT 100`
	rows, err := s.db.QueryContext(ctx, q, site)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	params := s.buildSiteParams(ctx, st)
	loc := strings.TrimSpace(locale)
	if loc == "" {
		loc = st.DefaultLanguage
	}
	out := make([]PublicFAQ, 0)
	for rows.Next() {
		var id idgen.ID
		var cat, qEN, aEN, qRaw, aRaw string
		var homeInt, vaultInt, sortOrder int
		if err := rows.Scan(&id, &cat, &qEN, &aEN, &qRaw, &aRaw, &homeInt, &vaultInt, &sortOrder); err != nil {
			return nil, err
		}
		qMap := make(map[string]string)
		aMap := make(map[string]string)
		_ = json.Unmarshal([]byte(qRaw), &qMap)
		_ = json.Unmarshal([]byte(aRaw), &aMap)
		qText := strings.TrimSpace(qMap[loc])
		if qText == "" {
			qText = qEN
		}
		aText := strings.TrimSpace(aMap[loc])
		if aText == "" {
			aText = aEN
		}
		out = append(out, PublicFAQ{
			ID:          id,
			Category:    cat,
			Question:    RenderPlaceholders(qText, params),
			Answer:      RenderPlaceholders(aText, params),
			ShowOnHome:  homeInt == 1,
			ShowInVault: vaultInt == 1,
			SortOrder:   sortOrder,
		})
	}
	return out, rows.Err()
}

func (s *Service) ListAdminFAQs(ctx context.Context, op adminauth.Operator, siteCode string) ([]FAQ, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, site_code, category, question_en, answer_en, question_i18n, answer_i18n,
		       show_on_home, show_in_vault, sort_order, status, version, updated_at
		FROM mkt_cms_faqs
		WHERE site_code = ? AND is_delete = 0
		ORDER BY sort_order ASC, id DESC LIMIT 200`, site)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]FAQ, 0)
	for rows.Next() {
		var f FAQ
		var qRaw, aRaw string
		var homeInt, vaultInt int
		if err := rows.Scan(&f.ID, &f.SiteCode, &f.Category, &f.QuestionEN, &f.AnswerEN, &qRaw, &aRaw,
			&homeInt, &vaultInt, &f.SortOrder, &f.Status, &f.Version, &f.UpdatedAt); err != nil {
			return nil, err
		}
		f.QuestionI18n = make(map[string]string)
		f.AnswerI18n = make(map[string]string)
		_ = json.Unmarshal([]byte(qRaw), &f.QuestionI18n)
		_ = json.Unmarshal([]byte(aRaw), &f.AnswerI18n)
		f.ShowOnHome = homeInt == 1
		f.ShowInVault = vaultInt == 1
		out = append(out, f)
	}
	return out, rows.Err()
}

func (s *Service) UpsertAdminFAQ(ctx context.Context, op adminauth.Operator, req UpsertFAQRequest, requestID string) (FAQ, error) {
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if !op.CanAccessSite(site) {
		return FAQ{}, adminauth.ErrSiteForbidden
	}
	st, err := s.siteRepo.GetSite(ctx, site)
	if err != nil {
		return FAQ{}, ErrNotFound
	}
	cat := strings.ToUpper(strings.TrimSpace(req.Category))
	if cat == "" {
		cat = "GENERAL"
	}
	status := strings.ToUpper(strings.TrimSpace(req.Status))
	if status == "" {
		status = "DRAFT"
	}
	if status != "DRAFT" && status != "PUBLISHED" && status != "ARCHIVED" {
		return FAQ{}, fmt.Errorf("%w: invalid status", ErrInvalidInput)
	}
	req.Status = status
	if req.QuestionI18n == nil {
		req.QuestionI18n = map[string]string{}
	}
	if req.AnswerI18n == nil {
		req.AnswerI18n = map[string]string{}
	}
	qEN := strings.TrimSpace(req.QuestionEN)
	if qEN == "" {
		qEN = strings.TrimSpace(req.QuestionI18n["en"])
	}
	aEN := strings.TrimSpace(req.AnswerEN)
	if aEN == "" {
		aEN = strings.TrimSpace(req.AnswerI18n["en"])
	}
	if qEN == "" || aEN == "" {
		return FAQ{}, fmt.Errorf("%w: question_en and answer_en required", ErrInvalidInput)
	}
	req.QuestionEN = qEN
	req.AnswerEN = aEN
	req.QuestionI18n["en"] = qEN
	req.AnswerI18n["en"] = aEN

	if err := s.validateFAQForPublish(st, req); err != nil {
		return FAQ{}, err
	}

	qJSON, _ := json.Marshal(req.QuestionI18n)
	aJSON, _ := json.Marshal(req.AnswerI18n)
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := op.ActorTag()
	homeInt, vaultInt := 0, 0
	if req.ShowOnHome {
		homeInt = 1
	}
	if req.ShowInVault {
		vaultInt = 1
	}

	var id idgen.ID
	var ver uint64
	if req.ID == 0 {
		id, err = s.idGen.NextID()
		if err != nil {
			return FAQ{}, err
		}
		if _, err := s.db.ExecContext(ctx, `
			INSERT INTO mkt_cms_faqs (
				id, site_code, category, question_en, answer_en, question_i18n, answer_i18n,
				show_on_home, show_in_vault, sort_order, status, version, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`,
			id, site, cat, qEN, aEN, string(qJSON), string(aJSON), homeInt, vaultInt, req.SortOrder, status, actor, actor, now, now); err != nil {
			return FAQ{}, err
		}
		ver = 1
	} else {
		id = req.ID
		res, err := s.db.ExecContext(ctx, `
			UPDATE mkt_cms_faqs
			SET category = ?, question_en = ?, answer_en = ?, question_i18n = ?, answer_i18n = ?,
			    show_on_home = ?, show_in_vault = ?, sort_order = ?, status = ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ? AND site_code = ? AND is_delete = 0`,
			cat, qEN, aEN, string(qJSON), string(aJSON), homeInt, vaultInt, req.SortOrder, status, actor, now, id, site)
		if err != nil {
			return FAQ{}, err
		}
		if aff, _ := res.RowsAffected(); aff == 0 {
			return FAQ{}, ErrNotFound
		}
		_ = s.db.QueryRowContext(ctx, `SELECT version FROM mkt_cms_faqs WHERE id = ?`, id).Scan(&ver)
	}

	out := FAQ{
		ID:           id,
		SiteCode:     site,
		Category:     cat,
		QuestionEN:   qEN,
		AnswerEN:     aEN,
		QuestionI18n: req.QuestionI18n,
		AnswerI18n:   req.AnswerI18n,
		ShowOnHome:   req.ShowOnHome,
		ShowInVault:  req.ShowInVault,
		SortOrder:    req.SortOrder,
		Status:       status,
		Version:      ver,
		UpdatedAt:    now,
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, site, "CMS_FAQ_UPSERT", "CMS_FAQ", id.String(), requestID, nil, out)
	}
	return out, nil
}

// ==================== HTTP Handler ====================

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

func (h *Handler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/public/cms/faqs", httpx.AuthAnon, h.handlePublicListFAQs)
}

func (h *Handler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/cms/faqs", "cms:faq:read", h.handleAdminListFAQs)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cms/faqs", "cms:faq:write", h.handleAdminUpsertFAQ)
}

func writeCMSError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrMissingLocale):
		httpx.WriteError(w, r, http.StatusBadRequest, "MISSING_LOCALE_TRANSLATION", err.Error())
	case errors.Is(err, ErrInvalidPlaceholder):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_PLACEHOLDER", err.Error())
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "cms request failed")
	}
}

func (h *Handler) handlePublicListFAQs(w http.ResponseWriter, r *http.Request) {
	site := strings.TrimSpace(r.URL.Query().Get("site_code"))
	if site == "" {
		site = strings.TrimSpace(r.Header.Get(auth.HeaderSiteCountry))
	}
	if site == "" {
		site = "TH"
	}
	items, err := h.svc.ListPublicFAQs(r.Context(), site, r.URL.Query().Get("placement"), r.URL.Query().Get("locale"))
	if err != nil {
		writeCMSError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"site_code": strings.ToUpper(site), "items": items})
}

func (h *Handler) handleAdminListFAQs(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	items, err := h.svc.ListAdminFAQs(r.Context(), ac.Operator, r.URL.Query().Get("site_code"))
	if err != nil {
		writeCMSError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminUpsertFAQ(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req UpsertFAQRequest
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	res, err := h.svc.UpsertAdminFAQ(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeCMSError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}
