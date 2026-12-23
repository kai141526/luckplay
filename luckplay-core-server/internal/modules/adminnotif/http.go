package adminnotif

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

func (h *Handler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/notifications/summary", "ops:notif:read", h.handleSummary)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/notifications", "ops:notif:read", h.handleList)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/notifications/read-all", "ops:notif:read", h.handleMarkAllRead)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/notifications/{id}/read", "ops:notif:read", h.handleMarkRead)
	ar.RegisterAdminRoute(http.MethodDelete, "/api/v1/admin/notifications/{id}/read", "ops:notif:read", h.handleMarkUnread)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/notifications/{id}/ack", "ops:notif:handle", h.handleAck)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/notifications/{id}/resolve", "ops:notif:handle", h.handleResolve)

	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/notification-templates", "ops:notif:read", h.handleListTemplates)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/notification-templates/{template_code}", "ops:notif:template:write", h.handleUpdateTemplate)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/notification-audience-options", "ops:notif:template:write", h.handleAudienceOptions)

	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/notification-channels", "ops:notif:read", h.handleListChannels)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/notification-channels/{channel_code}", "ops:notif:channel:write", h.handleUpdateChannel)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/notification-channels/{channel_code}/toggle", "ops:notif:channel:write", h.handleToggleChannel)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/notification-channels/{channel_code}/probe", "ops:notif:channel:write", h.handleProbeChannel)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/notification-channels/{channel_code}/test", "ops:notif:channel:write", h.handleTestChannel)
}

func writeNotifError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrTemplateLocked):
		httpx.WriteError(w, r, http.StatusForbidden, "TEMPLATE_LOCKED", err.Error())
	case errors.Is(err, ErrForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "FORBIDDEN", err.Error())
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "notification operation failed")
	}
}

func parseSnowflakePathID(r *http.Request, param string) (idgen.ID, error) {
	raw := strings.TrimSpace(r.PathValue(param))
	v, err := strconv.ParseUint(raw, 10, 64)
	if err != nil || v == 0 {
		return 0, ErrInvalidInput
	}
	return idgen.ID(v), nil
}

func (h *Handler) handleSummary(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	siteCode := strings.TrimSpace(r.URL.Query().Get("site_code"))
	sum, err := h.svc.GetSummary(r.Context(), ac, siteCode)
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, sum)
}

func (h *Handler) handleList(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	q := r.URL.Query()
	cursorID, _ := strconv.ParseUint(strings.TrimSpace(q.Get("cursor")), 10, 64)
	limit, _ := strconv.Atoi(strings.TrimSpace(q.Get("limit")))
	locale := strings.TrimSpace(q.Get("locale"))
	if locale == "" {
		locale = ac.Operator.PreferredLocale
	}
	res, err := h.svc.ListNotifications(r.Context(), ac, ListNotificationsFilter{
		SiteCode:  q.Get("site_code"),
		Severity:  q.Get("severity"),
		Status:    q.Get("status"),
		ReadState: q.Get("read_state"),
		Query:     q.Get("q"),
		Locale:    locale,
		CursorID:  cursorID,
		Limit:     limit,
	})
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleMarkAllRead(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	siteCode := strings.TrimSpace(r.URL.Query().Get("site_code"))
	n, err := h.svc.MarkAllRead(r.Context(), ac, siteCode)
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"marked_count": n})
}

func (h *Handler) handleMarkRead(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	aid, err := parseSnowflakePathID(r, "id")
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	if err := h.svc.MarkRead(r.Context(), ac.Operator.ID, aid); err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"read_by_me": true})
}

func (h *Handler) handleMarkUnread(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	aid, err := parseSnowflakePathID(r, "id")
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	if err := h.svc.MarkUnread(r.Context(), ac.Operator.ID, aid); err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"read_by_me": false})
}

func (h *Handler) handleAck(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	aid, err := parseSnowflakePathID(r, "id")
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	if err := h.svc.AckAlert(r.Context(), ac, aid); err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"status": StatusAcked})
}

func (h *Handler) handleResolve(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	aid, err := parseSnowflakePathID(r, "id")
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	var body ResolveAlertInput
	if r.Body != nil {
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&body); err != nil && err.Error() != "EOF" {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
	}
	if err := h.svc.ResolveAlert(r.Context(), ac, aid, body.ResolveNote); err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"status": StatusResolved})
}

func (h *Handler) handleListTemplates(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListTemplates(r.Context())
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleUpdateTemplate(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	code := strings.TrimSpace(r.PathValue("template_code"))
	var body UpdateTemplateInput
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	updated, err := h.svc.UpdateTemplate(r.Context(), ac, code, body)
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, updated)
}

func (h *Handler) handleAudienceOptions(w http.ResponseWriter, r *http.Request) {
	opts, err := h.svc.ListAudienceOptions(r.Context())
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, opts)
}

func (h *Handler) handleListChannels(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListChannels(r.Context())
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleUpdateChannel(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	code := strings.TrimSpace(r.PathValue("channel_code"))
	var body UpdateChannelInput
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	res, err := h.svc.UpdateChannel(r.Context(), ac, code, body)
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleToggleChannel(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	code := strings.TrimSpace(r.PathValue("channel_code"))
	var body ToggleChannelInput
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	res, err := h.svc.ToggleChannel(r.Context(), ac, code, body.IsEnabled)
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleProbeChannel(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	code := strings.TrimSpace(r.PathValue("channel_code"))
	var body struct {
		AdapterMode string `json:"adapter_mode"`
	}
	if r.Body != nil {
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&body); err != nil && err.Error() != "EOF" {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
	}
	res, err := h.svc.ProbeChannel(r.Context(), ac, code, body.AdapterMode)
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleTestChannel(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	code := strings.TrimSpace(r.PathValue("channel_code"))
	res, err := h.svc.TestChannel(r.Context(), ac, code)
	if err != nil {
		writeNotifError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}
