package profile

// GitHubProfile 是共享契约中的 GitHub 公开信息（字段 camelCase）。
type GitHubProfile struct {
	Username        string  `json:"username"`
	GitHubID        int64   `json:"githubId"`
	AvatarURL       string  `json:"avatarUrl"`
	HTMLURL         string  `json:"htmlUrl"`
	Name            *string `json:"name"`
	Company         *string `json:"company"`
	Blog            *string `json:"blog"`
	Location        *string `json:"location"`
	Email           *string `json:"email"`
	Bio             *string `json:"bio"`
	TwitterUsername *string `json:"twitterUsername"`
	PublicRepos     int     `json:"publicRepos"`
	Followers       int     `json:"followers"`
	Following       int     `json:"following"`
	GitHubCreatedAt string  `json:"githubCreatedAt"`
}

// Profile 是入库后的人员信息：GitHub 字段 + 本地字段。
type Profile struct {
	GitHubProfile
	Note      string   `json:"note"`
	Tags      []string `json:"tags"`
	AddedAt   string   `json:"addedAt"`
	UpdatedAt string   `json:"updatedAt"`
}

// ProfilePatch 只允许修改本地字段；nil 表示未提供。
type ProfilePatch struct {
	Note *string
	Tags *[]string
}

// UpsertResult 返回 upsert 后的记录以及是否新建。
type UpsertResult struct {
	Profile Profile
	Created bool
}
