package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/yd-profiles/go-service/internal/profile"
)

// Server 将 HTTP 请求路由到 profile.Store。
type Server struct {
	store profile.Store
}

// New 创建 HTTP 处理器。
func New(store profile.Store) *Server {
	return &Server{store: store}
}

type errorBody struct {
	Error   string `json:"error"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, errorBody{Error: code, Message: message})
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	if path == "/healthz" {
		if r.Method != http.MethodGet {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "接口不存在")
			return
		}
		if err := s.store.Ping(r.Context()); err != nil {
			writeError(w, http.StatusServiceUnavailable, "INTERNAL_ERROR", "数据库暂不可用")
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
		return
	}

	if path == "/profiles" || path == "/profiles/" {
		switch r.Method {
		case http.MethodGet:
			s.handleList(w, r)
		case http.MethodPost:
			s.handleUpsert(w, r)
		default:
			writeError(w, http.StatusNotFound, "NOT_FOUND", "接口不存在")
		}
		return
	}

	if strings.HasPrefix(path, "/profiles/") {
		username := strings.TrimPrefix(path, "/profiles/")
		if username == "" || strings.Contains(username, "/") {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "接口不存在")
			return
		}
		switch r.Method {
		case http.MethodGet:
			s.handleGet(w, r, username)
		case http.MethodPut:
			s.handleUpdate(w, r, username)
		case http.MethodDelete:
			s.handleDelete(w, r, username)
		default:
			writeError(w, http.StatusNotFound, "NOT_FOUND", "接口不存在")
		}
		return
	}

	writeError(w, http.StatusNotFound, "NOT_FOUND", "接口不存在")
}

func (s *Server) handleList(w http.ResponseWriter, r *http.Request) {
	items, err := s.store.List(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "读取人员列表失败")
		return
	}
	if items == nil {
		items = []profile.Profile{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleGet(w http.ResponseWriter, r *http.Request, username string) {
	valid, err := profile.ValidateUsername(username)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_USERNAME", err.Error())
		return
	}
	item, err := s.store.FindByUsername(r.Context(), valid)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "读取人员信息失败")
		return
	}
	if item == nil {
		writeError(w, http.StatusNotFound, "PROFILE_NOT_FOUND", "人员信息不存在")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"profile": item})
}

func (s *Server) handleUpsert(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil || len(strings.TrimSpace(string(body))) == 0 {
		writeError(w, http.StatusBadRequest, "INVALID_JSON", "请求体不能为空")
		return
	}
	var input profile.GitHubProfile
	if err := json.Unmarshal(body, &input); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_JSON", "请求体不是有效的 JSON")
		return
	}
	valid, err := profile.ValidateGitHubProfile(input)
	if err != nil {
		writeError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	result, err := s.store.UpsertFromGitHub(r.Context(), valid)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "写入人员信息失败")
		return
	}
	status := http.StatusOK
	if result.Created {
		status = http.StatusCreated
	}
	writeJSON(w, status, map[string]any{"profile": result.Profile})
}

func (s *Server) handleUpdate(w http.ResponseWriter, r *http.Request, username string) {
	valid, err := profile.ValidateUsername(username)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_USERNAME", err.Error())
		return
	}
	body, readErr := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if readErr != nil || len(strings.TrimSpace(string(body))) == 0 {
		writeError(w, http.StatusBadRequest, "INVALID_JSON", "请求体不能为空")
		return
	}
	var probe any
	if err := json.Unmarshal(body, &probe); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_JSON", "请求体不是有效的 JSON")
		return
	}
	patch, err := profile.ParseProfilePatch(body)
	if err != nil {
		writeError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	item, err := s.store.UpdateLocal(r.Context(), valid, patch)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "修改人员信息失败")
		return
	}
	if item == nil {
		writeError(w, http.StatusNotFound, "PROFILE_NOT_FOUND", "人员信息不存在")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"profile": item})
}

func (s *Server) handleDelete(w http.ResponseWriter, r *http.Request, username string) {
	valid, err := profile.ValidateUsername(username)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_USERNAME", err.Error())
		return
	}
	deleted, err := s.store.DeleteByUsername(r.Context(), valid)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "删除人员信息失败")
		return
	}
	if !deleted {
		writeError(w, http.StatusNotFound, "PROFILE_NOT_FOUND", "人员信息不存在")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
