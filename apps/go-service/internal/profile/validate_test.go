package profile

import (
	"strings"
	"testing"
)

func TestValidateUsername(t *testing.T) {
	valid := []string{"octocat", "a", "A-b-1", "user_1"}
	if _, err := ValidateUsername("user_1"); err == nil {
		t.Fatal("下划线应被拒绝")
	}
	for _, input := range valid[:3] {
		got, err := ValidateUsername("  " + input + "  ")
		if err != nil {
			t.Fatalf("%q 应通过: %v", input, err)
		}
		if got != input {
			t.Fatalf("trim 结果不符: %q", got)
		}
	}
	invalid := []string{"", " ", "-abc", "abc-", "bad--name", strings.Repeat("a", 40), "a b", "中文"}
	for _, input := range invalid {
		if _, err := ValidateUsername(input); err == nil {
			t.Fatalf("%q 应被拒绝", input)
		}
	}
}

func TestValidateGitHubProfile(t *testing.T) {
	valid := GitHubProfile{
		Username:        " Octocat ",
		GitHubID:        583231,
		AvatarURL:       "https://avatars.example/1",
		HTMLURL:         "https://github.com/octocat",
		PublicRepos:     8,
		Followers:       10,
		Following:       1,
		GitHubCreatedAt: "2011-01-25T18:44:36Z",
	}
	got, err := ValidateGitHubProfile(valid)
	if err != nil {
		t.Fatalf("合法输入失败: %v", err)
	}
	if got.Username != "Octocat" {
		t.Fatalf("用户名未 trim: %q", got.Username)
	}

	if _, err := ValidateGitHubProfile(GitHubProfile{Username: "bad--name", GitHubCreatedAt: "x"}); err == nil {
		t.Fatal("非法用户名应失败")
	}
	if _, err := ValidateGitHubProfile(GitHubProfile{Username: "octocat"}); err == nil {
		t.Fatal("缺少 githubCreatedAt 应失败")
	}
	if _, err := ValidateGitHubProfile(GitHubProfile{Username: "octocat", GitHubCreatedAt: "x", Followers: -1}); err == nil {
		t.Fatal("负数统计应失败")
	}
}

func TestParseProfilePatch(t *testing.T) {
	patch, err := ParseProfilePatch([]byte(`{"note":"  重点  ","tags":[" 核心 ","核心",""],"unknown":1}`))
	if err != nil {
		t.Fatalf("合法请求失败: %v", err)
	}
	if patch.Note == nil || *patch.Note != "重点" {
		t.Fatalf("note 不符: %+v", patch.Note)
	}
	if patch.Tags == nil || len(*patch.Tags) != 1 || (*patch.Tags)[0] != "核心" {
		t.Fatalf("tags 不符: %+v", patch.Tags)
	}

	cases := []string{
		`[]`,
		`{}`,
		`{"note":123}`,
		`{"tags":"a"}`,
		`{"note":"` + strings.Repeat("a", 501) + `"}`,
		`{"tags":["` + strings.Repeat("a", 31) + `"]}`,
		`{"tags":["1","2","3","4","5","6","7","8","9","10","11"]}`,
	}
	for _, input := range cases {
		if _, err := ParseProfilePatch([]byte(input)); err == nil {
			t.Fatalf("应校验失败: %s", input)
		}
	}
}
