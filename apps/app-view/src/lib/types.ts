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

export interface WafBlockedRule {
  ruleName: string;
  blockedRequests: number;
}

export interface SecurityOverview {
  generatedAt: string;
  windowHours: number;
  source: 'aws' | 'demo';
  waf: {
    webAclName: string;
    allowedRequests: number;
    blockedRequests: number;
    blockRate: number;
    topBlockedRules: WafBlockedRule[];
  };
  lambda: {
    functionName: string;
    invocations: number;
    errors: number;
    errorRate: number;
  };
  canary: {
    name: string;
    successPercent: number;
    status: 'healthy' | 'degraded' | 'unknown';
  };
  blacklist: {
    source: 'waf' | 'memory';
    count: number;
  };
}

export interface SecurityOverviewResponse {
  overview: SecurityOverview;
}

export interface BlacklistItem {
  ip: string;
  reason?: string;
}

export interface BlacklistResponse {
  source: 'waf' | 'memory';
  items: BlacklistItem[];
}

export interface BlacklistEntry {
  ip: string;
  action: 'block' | 'unblock';
  reason?: string;
  requestedAt: string;
}

export interface BlacklistUpdateResult {
  accepted: true;
  mode: 'eventbridge' | 'memory';
  entry: BlacklistEntry;
}
