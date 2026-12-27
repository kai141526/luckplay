package adminauth

import (
	"encoding/json"
	"errors"
	"net/http"

	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

func (h *HTTPHandler) registerRBACRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sys/operators", "sys:operator:read", h.handleListOperators)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sys/operators", "sys:operator:write", h.handleCreateOperator)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/sys/operators/{id}", "sys:operator:write", h.handleUpdateOperator)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sys/operators/{id}/status", "sys:operator:write", h.handleSetOperatorStatus)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sys/operators/{id}/reset-password", "sys:operator:reset_pwd", h.handleResetOperatorPassword)

	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sys/roles", "sys:role:read", h.handleListRoles)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sys/roles", "sys:role:write", h.handleCreateRole)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/sys/roles/{id}", "sys:role:write", h.handleUpdateRole)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/sys/roles/{id}/menus", "sys:role:write", h.handleReplaceRoleMenus)

	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sys/menus", "sys:menu:read", h.handleListMenus)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/sys/menus/{id}", "sys:menu:write", h.handleUpdateMenu)
}

func writeRBACError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrWeakPassword):
		httpx.WriteError(w, r, http.StatusBadRequest, "WEAK_PASSWORD", err.Error())
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	case errors.Is(err, ErrSuperAdminRequired):
		httpx.WriteError(w, r, http.StatusForbidden, "SUPER_ADMIN_REQUIRED", err.Error())
	case errors.Is(err, ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
	case errors.Is(err, ErrCannotDisableSelf):
		httpx.WriteError(w, r, http.StatusConflict, "CANNOT_DISABLE_SELF", err.Error())
	case errors.Is(err, ErrLastSuperAdmin):
		httpx.WriteError(w, r, http.StatusConflict, "LAST_SUPER_ADMIN_PROTECTED", err.Error())
	case errors.Is(err, ErrProtectedResource):
		httpx.WriteError(w, r, http.StatusConflict, "PROTECTED_RESOURCE", err.Error())
	case errors.Is(err, ErrConflict):
		httpx.WriteError(w, r, http.StatusConflict, "CONFLICT", err.Error())
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
	}
}

func (h *HTTPHandler) handleListOperators(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListOperators(r.Context(), r.URL.Query().Get("search"), r.URL.Query().Get("status"))
	if err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleCreateOperator(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	var req CreateOperatorInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.CreateOperatorByAdmin(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", res)
}

func (h *HTTPHandler) handleUpdateOperator(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	id, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "invalid operator id")
		return
	}
	var req UpdateOperatorInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.UpdateOperatorByAdmin(r.Context(), ac.Operator, id, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleSetOperatorStatus(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	id, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "invalid operator id")
		return
	}
	var req struct {
		Status OperatorStatus `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	op, err := h.svc.SetOperatorStatusByAdmin(r.Context(), ac.Operator, id, req.Status, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, op)
}

func (h *HTTPHandler) handleResetOperatorPassword(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	id, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "invalid operator id")
		return
	}
	var req struct {
		NewPassword string `json:"new_password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	if err := h.svc.ResetOperatorPasswordBySuperAdmin(r.Context(), ac.Operator, id, req.NewPassword, httpx.RequestIDFromContext(r.Context())); err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]bool{"reset": true, "sessions_revoked": true})
}

func (h *HTTPHandler) handleListRoles(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListRoles(r.Context())
	if err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleCreateRole(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	var req SaveRoleInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.CreateRole(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", res)
}

func (h *HTTPHandler) handleUpdateRole(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	id, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "invalid role id")
		return
	}
	var req SaveRoleInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.UpdateRole(r.Context(), ac.Operator, id, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleReplaceRoleMenus(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	id, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "invalid role id")
		return
	}
	var req struct {
		MenuIDs []idgen.ID `json:"menu_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	if err := h.svc.ReplaceRoleMenus(r.Context(), ac.Operator, id, req.MenuIDs, httpx.RequestIDFromContext(r.Context())); err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"updated": true, "menu_count": len(req.MenuIDs)})
}

func (h *HTTPHandler) handleListMenus(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListAllMenus(r.Context())
	if err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleUpdateMenu(w http.ResponseWriter, r *http.Request) {
	ac, _ := FromContext(r.Context())
	id, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "invalid menu id")
		return
	}
	var req UpdateMenuInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.UpdateMenu(r.Context(), ac.Operator, id, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeRBACError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}
