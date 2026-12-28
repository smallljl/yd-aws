package profile

import (
	"context"
	"sort"
	"strings"
	"sync"
	"time"
)

// Store 是人员仓储接口：HTTP 层只依赖此接口，便于无数据库测试。
type Store interface {
	List(ctx context.Context) ([]Profile, error)
	FindByUsername(ctx context.Context, username string) (*Profile, error)
	UpsertFromGitHub(ctx context.Context, input GitHubProfile) (UpsertResult, error)
	UpdateLocal(ctx context.Context, username string, patch ProfilePatch) (*Profile, error)
	DeleteByUsername(ctx context.Context, username string) (bool, error)
	Ping(ctx context.Context) error
}

// MemoryStore 是内存仓储实现，用于单元测试与本地无数据库调试。
type MemoryStore struct {
	mu    sync.Mutex
	items map[string]Profile
	now   func() string
}

// NewMemoryStore 创建内存仓储；可注入时钟便于稳定排序测试。
func NewMemoryStore(now func() string) *MemoryStore {
	if now == nil {
		now = func() string { return time.Now().UTC().Format(time.RFC3339Nano) }
	}
	return &MemoryStore{items: make(map[string]Profile), now: now}
}

func cloneProfile(input Profile) Profile {
	output := input
	output.Tags = append([]string{}, input.Tags...)
	return output
}

func (s *MemoryStore) List(_ context.Context) ([]Profile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	result := make([]Profile, 0, len(s.items))
	for _, item := range s.items {
		result = append(result, cloneProfile(item))
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].UpdatedAt != result[j].UpdatedAt {
			return result[i].UpdatedAt > result[j].UpdatedAt
		}
		return result[i].Username < result[j].Username
	})
	return result, nil
}

func (s *MemoryStore) FindByUsername(_ context.Context, username string) (*Profile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	found, ok := s.items[strings.ToLower(username)]
	if !ok {
		return nil, nil
	}
	cloned := cloneProfile(found)
	return &cloned, nil
}

func (s *MemoryStore) UpsertFromGitHub(_ context.Context, input GitHubProfile) (UpsertResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := strings.ToLower(input.Username)
	existing, exists := s.items[key]
	timestamp := s.now()
	item := Profile{
		GitHubProfile: input,
		Note:          "",
		Tags:          []string{},
		AddedAt:       timestamp,
		UpdatedAt:     timestamp,
	}
	if exists {
		item.Note = existing.Note
		item.Tags = append([]string{}, existing.Tags...)
		item.AddedAt = existing.AddedAt
	}
	s.items[key] = item
	return UpsertResult{Profile: cloneProfile(item), Created: !exists}, nil
}

func (s *MemoryStore) UpdateLocal(_ context.Context, username string, patch ProfilePatch) (*Profile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := strings.ToLower(username)
	existing, ok := s.items[key]
	if !ok {
		return nil, nil
	}
	if patch.Note != nil {
		existing.Note = *patch.Note
	}
	if patch.Tags != nil {
		existing.Tags = append([]string{}, (*patch.Tags)...)
	}
	existing.UpdatedAt = s.now()
	s.items[key] = existing
	cloned := cloneProfile(existing)
	return &cloned, nil
}

func (s *MemoryStore) DeleteByUsername(_ context.Context, username string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := strings.ToLower(username)
	if _, ok := s.items[key]; !ok {
		return false, nil
	}
	delete(s.items, key)
	return true, nil
}

func (s *MemoryStore) Ping(context.Context) error {
	return nil
}
