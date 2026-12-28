/** 与 specs/contracts/api.md 一致的前端类型定义。 */
export interface GitHubProfile {
  username: string;
  githubId: number;
  avatarUrl: string;
  htmlUrl: string;
  name: string | null;
  company: string | null;
  blog: string | null;
  location: string | null;
  email: string | null;
  bio: string | null;
  twitterUsername: string | null;
  publicRepos: number;
  followers: number;
  following: number;
  githubCreatedAt: string;
}

export interface Profile extends GitHubProfile {
  note: string;
  tags: string[];
  addedAt: string;
  updatedAt: string;
}

export interface ProfilePatch {
  note?: string;
  tags?: string[];
}

export interface ApiErrorBody {
  error: string;
  message: string;
}

export interface GitHubProfileResponse {
  profile: GitHubProfile;
}

export interface ProfileResponse {
  profile: Profile;
}

export interface ProfilesResponse {
  items: Profile[];
}
