package adminauth

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

type HTTPHandler struct {
	svc          *Service
	secureCookie bool
}

func NewHTTPHandler(svc *Service, secureCookie bool) *HTTPHandler {
	return &HTTPHandler{svc: svc, secureCookie: secureCookie}
}

// Guard builds the AdminGuardFunc plugged into httpx.AdminRouter (:9443).
// Enforces: 3h/12h opaque token auth -> RBAC perm_code -> {site} site_code isolation.
func (h *HTTPHandler) Guard(requiredPerm string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token := h.extractAdminToken(r)
		ac, err := h.svc.Authenticate(r.Context(), token)
		if err != nil {
			if errors.Is(err, ErrOperatorDisabled) {
				httpx.WriteError(w, r, http.StatusForbidden, "OPERATOR_DISABLED", "operator account is disabled")
				return
			}
			httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_UNAUTHORIZED", "invalid or expired admin session")
			return
		}
		if requiredPerm != "" && !ac.HasPerm(requiredPerm) {
			httpx.WriteError(w, r, http.StatusForbidden, "RBAC_PERMISSION_DENIED", "missing permission: "+requiredPerm)
			return
		}
		if site := strings.TrimSpace(r.PathValue("site")); site != "" {
			if !ac.Operator.CanAccessSite(site) {
				httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site "+strings.ToUpper(site))
				return
			}
		}
		next.ServeHTTP(w, r.WithContext(WithAuthContext(r.Context(), ac)))
	})
}

func (h *HTTPHandler) extractAdminToken(r *http.Request) string {
	if auth := strings.TrimSpace(r.Header.Get("Authorization")); strings.HasPrefix(strings.ToLower(auth), "bearer ") {
		return strings.TrimSpace(auth[7:])
	}
	// In Secure (prod) mode ONLY accept the __Host- cookie to prevent subdomain cookie fixation.
	cookieNames := []string{AdminCookieName}
	if !h.secureCookie {
		cookieNames = append(cookieNames, DevAdminCookieName)
	}
	for _, name := range cookieNames {
		if c, err := r.Cookie(name); err == nil && strings.TrimSpace(c.Value) != "" {
			return strings.TrimSpace(c.Value)
		}
	}
	return ""
}

func (h *HTTPHandler) RegisterRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminLogin(h.handleLogin)
	ar.RegisterAdminAuthenticated(http.MethodGet, "/api/v1/admin/auth/me", h.handleMe)
	ar.RegisterAdminAuthenticated(http.MethodPost, "/api/v1/admin/auth/logout", h.handleLogout)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sites/{site}/approvals", "approval:cosign:read", h.handleListApprovals)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/approvals", "approval:cosign:write", h.handleCreateApproval)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/approvals/{id}/confirm", "approval:cosign:write", h.handleConfirmApproval)
	h.registerRBACRoutes(ar)
}

func (h *HTTPHandler) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.Login(r.Context(), req.Username, req.Password)
	if err != nil {
		if errors.Is(err, ErrOperatorDisabled) {
			httpx.WriteError(w, r, http.StatusForbidden, "OPERATOR_DISABLED", "operator account is disabled")
			return
		}
		httpx.WriteError(w, r, http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid username or password")
		return
	}

	cookieName := DevAdminCookieName
	if h.secureCookie {
		cookieName = AdminCookieName
	}
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    res.Token,
		Path:     "/",
		HttpOnly: true,
		Secure:   h.secureCookie,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   int(SessionAbsoluteTTL.Seconds()),
	})
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleMe(w http.ResponseWriter, r *http.Request) {
	ac, ok := FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_UNAUTHORIZED", "session required")
		return
	}
	perms := make([]string, 0, len(ac.Perms))
	for p := range ac.Perms {
		perms = append(perms, p)
	}
	httpx.WriteOK(w, r, map[string]any{
		"operator":            ac.Operator,
		"perms":               perms,
		"menus":               ac.Menus,
		"idle_expires_at":     ac.Session.IdleExpiresAt,
		"absolute_expires_at": ac.Session.AbsoluteExpiresAt,
	})
}

func (h *HTTPHandler) handleLogout(w http.ResponseWriter, r *http.Request) {
	ac, ok := FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_UNAUTHORIZED", "session required")
		return
	}
	_ = h.svc.Logout(r.Context(), ac)
	for _, name := range []string{AdminCookieName, DevAdminCookieName} {
		http.SetCookie(w, &http.Cookie{Name: name, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: h.secureCookie, SameSite: http.SameSiteStrictMode})
	}
	httpx.WriteOK(w, r, map[string]bool{"logged_out": true})
}

func (h *HTTPHandler) handleListApprovals(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	site := r.PathValue("site")
	list, err := h.svc.ListApprovals(r.Context(), ac.Operator, site, 50)
	if err != nil {
		if errors.Is(err, ErrSiteForbidden) {
			httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
			return
		}
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": list})
}

func (h *HTTPHandler) handleCreateApproval(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	var req CreateApprovalRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	appr, err := h.svc.CreateDevApproval(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		switch {
		case errors.Is(err, ErrDevCoSignDisabled):
			httpx.WriteError(w, r, http.StatusForbidden, "DEV_COSIGN_DISABLED", err.Error())
		case errors.Is(err, ErrSiteForbidden):
			httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
		case errors.Is(err, errOpenApprovalExists):
			httpx.WriteError(w, r, http.StatusConflict, "APPROVAL_CONFLICT", "已有同参数审批单，请由另一名管理员复核，或选用已通过的审批单。")
		case errors.Is(err, ErrConflict):
			httpx.WriteError(w, r, http.StatusConflict, "APPROVAL_CONFLICT", "审批单状态冲突，请刷新审批列表后重试。")
		default:
			httpx.WriteError(w, r, http.StatusBadRequest, "APPROVAL_INVALID", "审批单无效或状态已变更，请刷新后重试。")
		}
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", appr)
}

func (h *HTTPHandler) handleConfirmApproval(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	approvalID, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "invalid approval id")
		return
	}
	appr, err := h.svc.ConfirmDevApproval(r.Context(), ac.Operator, approvalID, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		switch {
		case errors.Is(err, ErrDevCoSignDisabled):
			httpx.WriteError(w, r, http.StatusForbidden, "DEV_COSIGN_DISABLED", err.Error())
		case errors.Is(err, ErrSiteForbidden):
			httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
		case errors.Is(err, ErrSameOperatorCoSign):
			httpx.WriteError(w, r, http.StatusForbidden, "COSIGN_DISTINCT_OPERATOR_REQUIRED", "请由另一名管理员完成二签。")
		case errors.Is(err, ErrApprovalExpired):
			httpx.WriteError(w, r, http.StatusConflict, "APPROVAL_EXPIRED", "审批单已过期（发起后 30 分钟内有效），请重新发起 1签后再由异员 2签复核")
		default:
			httpx.WriteError(w, r, http.StatusConflict, "APPROVAL_INVALID", "审批单无效或状态已变更，请刷新后重试。")
		}
		return
	}
	httpx.WriteOK(w, r, appr)
}
