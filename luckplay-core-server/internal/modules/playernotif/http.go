package playernotif

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

type Handler struct {
	svc         *Service
	defaultSite string
}

func NewHandler(svc *Service, defaultSite string) *Handler {
	ds := strings.ToUpper(strings.TrimSpace(defaultSite))
	if ds == "" {
		ds = "TH"
	}
	return &Handler{svc: svc, defaultSite: ds}
}

func (h *Handler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/public/popups", httpx.AuthAnon, h.handlePublicPopups)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/user/popups", httpx.AuthPlayer, h.handleUserPopups)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/user/popups/{id}/dismiss", httpx.AuthPlayer, h.handleDismissPopup)

	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/user/notifications/summary", httpx.AuthPlayer, h.handleUserSummary)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/user/notifications", httpx.AuthPlayer, h.handleUserList)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/user/notifications/{id}/read", httpx.AuthPlayer, h.handleMarkRead)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/user/notifications/batch-read", httpx.AuthPlayer, h.handleBatchMarkRead)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/user/notifications/read-all", httpx.AuthPlayer, h.handleMarkAllRead)
	pr.RegisterPublicRoute(http.MethodDelete, "/api/v1/user/notifications/{id}", httpx.AuthPlayer, h.handleSoftDeleteOne)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/user/notifications/batch-delete", httpx.AuthPlayer, h.handleBatchSoftDelete)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/user/notifications/clear", httpx.AuthPlayer, h.handleClear)
}

func (h *Handler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/cms/popups", "cms:popup:read", h.handleAdminListPopups)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cms/popups", "cms:popup:write", h.handleAdminCreatePopup)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/cms/popups/{id}", "cms:popup:write", h.handleAdminUpdatePopup)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cms/popups/{id}/publish", "cms:popup:write", h.handleAdminPublishPopup)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cms/popups/{id}/archive", "cms:popup:write", h.handleAdminArchivePopup)

	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cms/player-notifications/send", "cms:player_notif:write", h.handleAdminSendMessage)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/cms/player-notifications/batches", "cms:player_notif:read", h.handleAdminListBatches)
}

func writeErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "FORBIDDEN", err.Error())
	case errors.Is(err, ErrVersionConflict):
		httpx.WriteError(w, r, http.StatusConflict, "VERSION_CONFLICT", err.Error())
	case errors.Is(err, ErrMissingLocale):
		httpx.WriteError(w, r, http.StatusBadRequest, "MISSING_LOCALE", err.Error())
	case errors.Is(err, ErrInvalidRoute):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ROUTE", err.Error())
	case errors.Is(err, ErrUnknownTargets):
		httpx.WriteError(w, r, http.StatusBadRequest, "NO_VALID_TARGETS", err.Error())
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "player notification operation failed")
	}
}

func parsePathID(r *http.Request, param string) (idgen.ID, error) {
	raw := strings.TrimSpace(r.PathValue(param))
	v, err := strconv.ParseUint(raw, 10, 64)
	if err != nil || v == 0 {
		return 0, ErrInvalidInput
	}
	return idgen.ID(v), nil
}

func (h *Handler) resolvePublicSite(r *http.Request) string {
	if s := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("site_code"))); s != "" {
		return s
	}
	if s := strings.ToUpper(strings.TrimSpace(r.Header.Get(auth.HeaderSiteCountry))); s != "" {
		return s
	}
	return h.defaultSite
}

func resolveLocale(r *http.Request) string {
	if l := strings.TrimSpace(r.URL.Query().Get("locale")); l != "" {
		return l
	}
	if l := strings.TrimSpace(r.Header.Get("X-Locale")); l != "" {
		return l
	}
	return "en"
}

// --- Public & Player Handlers ---

func (h *Handler) handlePublicPopups(w http.ResponseWriter, r *http.Request) {
	res, err := h.svc.ListPublicPopups(r.Context(), h.resolvePublicSite(r), resolveLocale(r))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleUserPopups(w http.ResponseWriter, r *http.Request) {
	pc, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	res, err := h.svc.ListUserPopups(r.Context(), pc.User.SiteCode, pc.User.ID, resolveLocale(r))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleDismissPopup(w http.ResponseWriter, r *http.Request) {
	pc, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	pid, err := parsePathID(r, "id")
	if err != nil {
		writeErr(w, r, err)
		return
	}
	bucket, err := h.svc.DismissUserPopup(r.Context(), pc.User.SiteCode, pc.User.ID, pc.User.PublicUID, pid)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"dismissed": true, "dismiss_bucket": bucket})
}

func (h *Handler) handleUserSummary(w http.ResponseWriter, r *http.Request) {
	pc, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	sum, err := h.svc.GetPlayerSummary(r.Context(), pc.User.SiteCode, pc.User.ID)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, sum)
}

func (h *Handler) handleUserList(w http.ResponseWriter, r *http.Request) {
	pc, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	q := r.URL.Query()
	cursorID, _ := strconv.ParseUint(strings.TrimSpace(q.Get("cursor")), 10, 64)
	limit, _ := strconv.Atoi(strings.TrimSpace(q.Get("limit")))
	unreadOnly := q.Get("unread_only") == "1" || strings.EqualFold(q.Get("unread_only"), "true")
	res, err := h.svc.ListPlayerNotifications(r.Context(), pc.User.SiteCode, pc.User.ID, ListNotificationsFilter{
		Category:   q.Get("category"),
		UnreadOnly: unreadOnly,
		Locale:     resolveLocale(r),
		CursorID:   cursorID,
		Limit:      limit,
	})
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleMarkRead(w http.ResponseWriter, r *http.Request) {
	pc, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	id, err := parsePathID(r, "id")
	if err != nil {
		writeErr(w, r, err)
		return
	}
	updated, err := h.svc.MarkRead(r.Context(), pc.User.SiteCode, pc.User.ID, pc.User.PublicUID, id)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"updated": updated})
}

func (h *Handler) handleBatchMarkRead(w http.ResponseWriter, r *http.Request) {
	pc, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var req BatchIDsRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, r, ErrInvalidInput)
		return
	}
	n, err := h.svc.BatchMarkRead(r.Context(), pc.User.SiteCode, pc.User.ID, pc.User.PublicUID, req.IDs)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"updated_count": n})
}

func (h *Handler) handleMarkAllRead(w http.ResponseWriter, r *http.Request) {
	pc, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var req ReadAllRequest
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&req)
	}
	if req.Category == "" {
		req.Category = r.URL.Query().Get("category")
	}
	n, err := h.svc.MarkAllRead(r.Context(), pc.User.SiteCode, pc.User.ID, pc.User.PublicUID, req.Category)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"updated_count": n})
}

func (h *Handler) handleSoftDeleteOne(w http.ResponseWriter, r *http.Request) {
	pc, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	id, err := parsePathID(r, "id")
	if err != nil {
		writeErr(w, r, err)
		return
	}
	deleted, err := h.svc.SoftDeleteOne(r.Context(), pc.User.SiteCode, pc.User.ID, pc.User.PublicUID, id)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"deleted": deleted})
}

func (h *Handler) handleBatchSoftDelete(w http.ResponseWriter, r *http.Request) {
	pc, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var req BatchIDsRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, r, ErrInvalidInput)
		return
	}
	n, err := h.svc.BatchSoftDelete(r.Context(), pc.User.SiteCode, pc.User.ID, pc.User.PublicUID, req.IDs)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"deleted_count": n})
}

func (h *Handler) handleClear(w http.ResponseWriter, r *http.Request) {
	pc, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var req ClearNotificationsRequest
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&req)
	}
	n, err := h.svc.ClearPlayerNotifications(r.Context(), pc.User.SiteCode, pc.User.ID, pc.User.PublicUID, req.Scope, req.Category)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"deleted_count": n})
}

// --- Admin CMS Handlers ---

func (h *Handler) handleAdminListPopups(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	q := r.URL.Query()
	items, err := h.svc.ListAdminPopups(r.Context(), ac, q.Get("site_code"), q.Get("status"), q.Get("kind"))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminCreatePopup(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req UpsertPopupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, r, ErrInvalidInput)
		return
	}
	item, err := h.svc.CreateAdminPopup(r.Context(), ac, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, item)
}

func (h *Handler) handleAdminUpdatePopup(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id, err := parsePathID(r, "id")
	if err != nil {
		writeErr(w, r, err)
		return
	}
	var req UpsertPopupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, r, ErrInvalidInput)
		return
	}
	item, err := h.svc.UpdateAdminPopup(r.Context(), ac, id, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, item)
}

func (h *Handler) handleAdminPublishPopup(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id, err := parsePathID(r, "id")
	if err != nil {
		writeErr(w, r, err)
		return
	}
	siteCode := strings.TrimSpace(r.URL.Query().Get("site_code"))
	if siteCode == "" && r.Body != nil {
		var body struct {
			SiteCode string `json:"site_code"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		siteCode = body.SiteCode
	}
	item, err := h.svc.PublishAdminPopup(r.Context(), ac, siteCode, id, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, item)
}

func (h *Handler) handleAdminArchivePopup(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id, err := parsePathID(r, "id")
	if err != nil {
		writeErr(w, r, err)
		return
	}
	siteCode := strings.TrimSpace(r.URL.Query().Get("site_code"))
	if siteCode == "" && r.Body != nil {
		var body struct {
			SiteCode string `json:"site_code"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		siteCode = body.SiteCode
	}
	item, err := h.svc.ArchiveAdminPopup(r.Context(), ac, siteCode, id, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, item)
}

func (h *Handler) handleAdminSendMessage(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req SendPlayerMessageRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, r, ErrInvalidInput)
		return
	}
	res, err := h.svc.SendPlayerMessage(r.Context(), ac, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleAdminListBatches(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	q := r.URL.Query()
	limit, _ := strconv.Atoi(strings.TrimSpace(q.Get("limit")))
	res, err := h.svc.ListAdminMessageBatches(r.Context(), ac, q.Get("site_code"), limit)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}
