package profile

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

const (
	MaxNoteLength = 500
	MaxTagLength  = 30
	MaxTagCount   = 10
)

var usernamePattern = regexp.MustCompile(`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$`)

// ValidateUsername 校验 GitHub 用户名：1~39 位字母数字连字符，不能以连字符开头/结尾或连续出现。
func ValidateUsername(raw string) (string, error) {
	username := strings.TrimSpace(raw)
	if username == "" {
		return "", fmt.Errorf("用户名不能为空")
	}
	if len(username) > 39 || !usernamePattern.MatchString(username) || strings.Contains(username, "--") {
		return "", fmt.Errorf("用户名只能包含字母、数字和单个连字符，且不能以连字符开头或结尾（最长 39 位）")
	}
	return username, nil
}

// ValidateGitHubProfile 校验 Lambda 传入的 GitHub 公开信息。
func ValidateGitHubProfile(input GitHubProfile) (GitHubProfile, error) {
	username, err := ValidateUsername(input.Username)
	if err != nil {
		return GitHubProfile{}, err
	}
	if input.GitHubCreatedAt == "" {
		return GitHubProfile{}, fmt.Errorf("githubCreatedAt 不能为空")
	}
	if input.PublicRepos < 0 || input.Followers < 0 || input.Following < 0 {
		return GitHubProfile{}, fmt.Errorf("统计字段不能为负数")
	}
	input.Username = username
	return input, nil
}

// ParseProfilePatch 解析并校验 PUT /profiles/{username} 请求体。
func ParseProfilePatch(raw []byte) (ProfilePatch, error) {
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(raw, &payload); err != nil || payload == nil {
		return ProfilePatch{}, fmt.Errorf("请求体必须是 JSON 对象")
	}

	var patch ProfilePatch
	if rawNote, ok := payload["note"]; ok {
		var note string
		if err := json.Unmarshal(rawNote, &note); err != nil {
			return ProfilePatch{}, fmt.Errorf("note 必须是字符串")
		}
		note = strings.TrimSpace(note)
		if utf8.RuneCountInString(note) > MaxNoteLength {
			return ProfilePatch{}, fmt.Errorf("note 不能超过 %d 个字符", MaxNoteLength)
		}
		patch.Note = &note
	}

	if rawTags, ok := payload["tags"]; ok {
		var input []string
		if err := json.Unmarshal(rawTags, &input); err != nil {
			return ProfilePatch{}, fmt.Errorf("tags 必须是字符串数组")
		}
		tags := make([]string, 0, len(input))
		seen := make(map[string]struct{}, len(input))
		for _, rawTag := range input {
			tag := strings.TrimSpace(rawTag)
			if tag == "" {
				continue
			}
			if utf8.RuneCountInString(tag) > MaxTagLength {
				return ProfilePatch{}, fmt.Errorf("单个标签不能超过 %d 个字符", MaxTagLength)
			}
			if _, exists := seen[tag]; exists {
				continue
			}
			seen[tag] = struct{}{}
			tags = append(tags, tag)
		}
		if len(tags) > MaxTagCount {
			return ProfilePatch{}, fmt.Errorf("标签最多 %d 个", MaxTagCount)
		}
		patch.Tags = &tags
	}

	if patch.Note == nil && patch.Tags == nil {
		return ProfilePatch{}, fmt.Errorf("至少需要提供 note 或 tags 之一")
	}
	return patch, nil
}
