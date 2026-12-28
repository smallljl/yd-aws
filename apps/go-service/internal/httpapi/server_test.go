package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/yd-profiles/go-service/internal/profile"
)

func newTestServer() *Server {
	ticks := 0
	return New(profile.NewMemoryStore(func() string {
		ticks++
		return fmt.Sprintf("2026-01-01T00:00:%02dZ", ticks)
	}))
}

func request(t *testing.T, server *Server, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	server.ServeHTTP(rec, req)
	return rec
}

func decode(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("响应不是 JSON: %s", rec.Body.String())
	}
	return body
}

const githubPayload = `{
  "username":"octocat","githubId":583231,"avatarUrl":"https://avatars.example/583231",
  "htmlUrl":"https://github.com/octocat","name":"The Octocat","company":"@github","blog":null,
  "location":"San Francisco","email":null,"bio":null,"twitterUsername":null,
  "publicRepos":8,"followers":15000,"following":9,"githubCreatedAt":"2011-01-25T18:44:36Z"
}`

func TestHealthz(t *testing.T) {
	rec := request(t, newTestServer(), http.MethodGet, "/healthz", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("状态码不符: %d", rec.Code)
	}
	if decode(t, rec)["status"] != "ok" {
		t.Fatalf("响应体不符: %s", rec.Body.String())
	}
}

func TestProfileLifecycle(t *testing.T) {
	server := newTestServer()

	empty := request(t, server, http.MethodGet, "/profiles", "")
	if empty.Code != http.StatusOK || decode(t, empty)["items"] == nil {
		t.Fatalf("空列表响应不符: %d %s", empty.Code, empty.Body.String())
	}

	created := request(t, server, http.MethodPost, "/profiles", githubPayload)
	if created.Code != http.StatusCreated {
		t.Fatalf("新增状态码不符: %d %s", created.Code, created.Body.String())
	}
	createdProfile := decode(t, created)["profile"].(map[string]any)
	if createdProfile["username"] != "octocat" || createdProfile["followers"].(float64) != 15000 {
		t.Fatalf("新增响应字段不符: %+v", createdProfile)
	}
	if createdProfile["note"] != "" || createdProfile["tags"] == nil {
		t.Fatalf("本地字段默认值不符: %+v", createdProfile)
	}
	if createdProfile["githubCreatedAt"] != "2011-01-25T18:44:36Z" {
		t.Fatalf("时间字段不符: %+v", createdProfile)
	}

	updated := request(t, server, http.MethodPut, "/profiles/octocat", `{"note":" 重点 ","tags":["核心","待跟进"]}`)
	if updated.Code != http.StatusOK {
		t.Fatalf("修改状态码不符: %d %s", updated.Code, updated.Body.String())
	}
	updatedProfile := decode(t, updated)["profile"].(map[string]any)
	if updatedProfile["note"] != "重点" || len(updatedProfile["tags"].([]any)) != 2 {
		t.Fatalf("修改响应不符: %+v", updatedProfile)
	}

	again := request(t, server, http.MethodPost, "/profiles", strings.Replace(githubPayload, `"octocat"`, `"OCTOCAT"`, 1))
	if again.Code != http.StatusOK {
		t.Fatalf("重复写入状态码不符: %d %s", again.Code, again.Body.String())
	}
	againProfile := decode(t, again)["profile"].(map[string]any)
	if againProfile["note"] != "重点" {
		t.Fatalf("upsert 应保留本地字段: %+v", againProfile)
	}

	list := request(t, server, http.MethodGet, "/profiles", "")
	if len(decode(t, list)["items"].([]any)) != 1 {
		t.Fatalf("列表数量不符: %s", list.Body.String())
	}

	got := request(t, server, http.MethodGet, "/profiles/OCTOCAT", "")
	if got.Code != http.StatusOK || decode(t, got)["profile"].(map[string]any)["username"] != "OCTOCAT" {
		t.Fatalf("详情响应不符: %d %s", got.Code, got.Body.String())
	}

	removed := request(t, server, http.MethodDelete, "/profiles/octocat", "")
	if removed.Code != http.StatusNoContent || removed.Body.Len() != 0 {
		t.Fatalf("删除响应不符: %d %q", removed.Code, removed.Body.String())
	}
	missing := request(t, server, http.MethodGet, "/profiles/octocat", "")
	if missing.Code != http.StatusNotFound || decode(t, missing)["error"] != "PROFILE_NOT_FOUND" {
		t.Fatalf("删除后详情不符: %d %s", missing.Code, missing.Body.String())
	}
	removedAgain := request(t, server, http.MethodDelete, "/profiles/octocat", "")
	if removedAgain.Code != http.StatusNotFound {
		t.Fatalf("重复删除状态码不符: %d", removedAgain.Code)
	}
}

func TestErrors(t *testing.T) {
	server := newTestServer()
	cases := []struct {
		name   string
		method string
		path   string
		body   string
		status int
		code   string
	}{
		{"未知路由", http.MethodGet, "/unknown", "", http.StatusNotFound, "NOT_FOUND"},
		{"非法用户名查询", http.MethodGet, "/profiles/bad--name", "", http.StatusBadRequest, "INVALID_USERNAME"},
		{"不存在详情", http.MethodGet, "/profiles/nobody", "", http.StatusNotFound, "PROFILE_NOT_FOUND"},
		{"空请求体", http.MethodPost, "/profiles", "", http.StatusBadRequest, "INVALID_JSON"},
		{"非法 JSON", http.MethodPost, "/profiles", "{", http.StatusBadRequest, "INVALID_JSON"},
		{"非对象 patch", http.MethodPut, "/profiles/octocat", "[]", http.StatusBadRequest, "VALIDATION_ERROR"},
		{"缺少字段 patch", http.MethodPut, "/profiles/octocat", "{}", http.StatusBadRequest, "VALIDATION_ERROR"},
		{"不存在修改", http.MethodPut, "/profiles/nobody", `{"note":"x"}`, http.StatusNotFound, "PROFILE_NOT_FOUND"},
		{"不存在删除", http.MethodDelete, "/profiles/nobody", "", http.StatusNotFound, "PROFILE_NOT_FOUND"},
		{"POST 用户名非法", http.MethodPost, "/profiles", `{"username":"bad--name","githubCreatedAt":"x"}`, http.StatusBadRequest, "VALIDATION_ERROR"},
		{"POST JSON 非对象", http.MethodPost, "/profiles", `[]`, http.StatusBadRequest, "INVALID_JSON"},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			rec := request(t, server, testCase.method, testCase.path, testCase.body)
			if rec.Code != testCase.status {
				t.Fatalf("状态码不符: %d %s", rec.Code, rec.Body.String())
			}
			if decode(t, rec)["error"] != testCase.code {
				t.Fatalf("错误码不符: %s", rec.Body.String())
			}
		})
	}
}

func TestContractFieldNames(t *testing.T) {
	rec := request(t, newTestServer(), http.MethodPost, "/profiles", githubPayload)
	profileMap := decode(t, rec)["profile"].(map[string]any)
	fields := []string{
		"username", "githubId", "avatarUrl", "htmlUrl", "name", "company", "blog", "location",
		"email", "bio", "twitterUsername", "publicRepos", "followers", "following",
		"githubCreatedAt", "note", "tags", "addedAt", "updatedAt",
	}
	for _, field := range fields {
		if _, ok := profileMap[field]; !ok {
			t.Errorf("缺少契约字段 %s", field)
		}
	}
}
