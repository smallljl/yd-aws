package profile

import (
	"context"
	"fmt"
	"testing"
)

func sampleGitHub(username string) GitHubProfile {
	return GitHubProfile{
		Username:        username,
		GitHubID:        100,
		AvatarURL:       "https://avatars.example/100",
		HTMLURL:         "https://github.com/" + username,
		PublicRepos:     2,
		Followers:       3,
		Following:       4,
		GitHubCreatedAt: "2020-01-01T00:00:00Z",
	}
}

func TestMemoryStoreCRUD(t *testing.T) {
	ctx := context.Background()
	ticks := 0
	store := NewMemoryStore(func() string {
		ticks++
		return fmt.Sprintf("2026-01-01T00:00:%02dZ", ticks)
	})

	created, err := store.UpsertFromGitHub(ctx, sampleGitHub("Octocat"))
	if err != nil || !created.Created {
		t.Fatalf("首次写入应创建: %+v, %v", created, err)
	}
	if created.Profile.Note != "" || len(created.Profile.Tags) != 0 {
		t.Fatalf("默认本地字段不符: %+v", created.Profile)
	}

	note := "重点"
	tags := []string{"核心", "待跟进"}
	updated, err := store.UpdateLocal(ctx, "octocat", ProfilePatch{Note: &note, Tags: &tags})
	if err != nil || updated == nil || updated.Note != note || len(updated.Tags) != 2 {
		t.Fatalf("修改失败: %+v, %v", updated, err)
	}
	if updated.AddedAt != created.Profile.AddedAt || updated.UpdatedAt == created.Profile.UpdatedAt {
		t.Fatalf("时间字段不符: %+v", updated)
	}

	again, err := store.UpsertFromGitHub(ctx, sampleGitHub("OCTOCAT"))
	if err != nil || again.Created {
		t.Fatalf("重复写入应更新: %+v, %v", again, err)
	}
	if again.Profile.Note != note || len(again.Profile.Tags) != 2 {
		t.Fatalf("upsert 应保留本地字段: %+v", again.Profile)
	}

	other, err := store.UpsertFromGitHub(ctx, sampleGitHub("alice"))
	if err != nil {
		t.Fatalf("写入 alice 失败: %v", err)
	}
	if other.Profile.UpdatedAt == again.Profile.UpdatedAt {
		t.Fatal("时钟未递增，测试无法区分排序")
	}

	items, err := store.List(ctx)
	if err != nil || len(items) != 2 {
		t.Fatalf("列表数量不符: %+v, %v", items, err)
	}
	if items[0].Username != "alice" {
		t.Fatalf("应按 updatedAt 降序: %+v", items)
	}

	found, err := store.FindByUsername(ctx, "octocat")
	if err != nil || found == nil || found.Username != "OCTOCAT" {
		t.Fatalf("大小写不敏感查询失败: %+v, %v", found, err)
	}

	deleted, err := store.DeleteByUsername(ctx, "OCTOCAT")
	if err != nil || !deleted {
		t.Fatalf("删除失败: %v, %v", deleted, err)
	}
	missing, err := store.FindByUsername(ctx, "octocat")
	if err != nil || missing != nil {
		t.Fatalf("删除后仍可查到: %+v, %v", missing, err)
	}
	deletedAgain, err := store.DeleteByUsername(ctx, "octocat")
	if err != nil || deletedAgain {
		t.Fatalf("重复删除应返回 false: %v, %v", deletedAgain, err)
	}
	if err := store.Ping(ctx); err != nil {
		t.Fatalf("Ping 失败: %v", err)
	}
}
