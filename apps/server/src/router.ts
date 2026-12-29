import { ApiError } from './types.ts';

export type RouteName =
  | 'githubUser'
  | 'addProfile'
  | 'listProfiles'
  | 'getProfile'
  | 'updateProfile'
  | 'deleteProfile'
  | 'listBlacklist'
  | 'updateBlacklist'
  | 'getSecurityOverview'
  | 'options';

export interface RouteMatch {
  name: RouteName;
  username?: string;
}

/** 拆分并解码 URL 路径；无效的百分号编码转成 400。 */
export function parsePath(path: string): string[] {
  const pathname = path.split('?')[0] ?? '';
  return pathname
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        throw new ApiError(400, 'VALIDATION_ERROR', '路径包含无效的编码');
      }
    });
}

/** 去掉 CloudFront `/api/*` 转发带来的可选前缀，`/api` 本身视为根路径。 */
export function stripApiPrefix(path: string): string {
  const normalized = path.replace(/^\/api(?=\/|\?|$)/, '');
  return normalized || '/';
}

/** 按共享契约匹配方法 + 路径；未知组合返回 null。 */
export function matchRoute(method: string, path: string): RouteMatch | null {
  const upperMethod = method.toUpperCase();
  if (upperMethod === 'OPTIONS') return { name: 'options' };

  const segments = parsePath(stripApiPrefix(path));
  if (segments.length === 3 && segments[0] === 'github' && segments[1] === 'users') {
    if (upperMethod !== 'GET') return null;
    return { name: 'githubUser', username: segments[2] as string };
  }
  if (segments.length === 1 && segments[0] === 'profiles') {
    if (upperMethod === 'GET') return { name: 'listProfiles' };
    if (upperMethod === 'POST') return { name: 'addProfile' };
    return null;
  }
  if (segments.length === 2 && segments[0] === 'profiles') {
    const username = segments[1] as string;
    if (upperMethod === 'GET') return { name: 'getProfile', username };
    if (upperMethod === 'PUT') return { name: 'updateProfile', username };
    if (upperMethod === 'DELETE') return { name: 'deleteProfile', username };
    return null;
  }
  if (segments.length === 2 && segments[0] === 'security' && segments[1] === 'blacklist') {
    if (upperMethod === 'GET') return { name: 'listBlacklist' };
    if (upperMethod === 'POST') return { name: 'updateBlacklist' };
    return null;
  }
  if (segments.length === 2 && segments[0] === 'security' && segments[1] === 'overview') {
    if (upperMethod === 'GET') return { name: 'getSecurityOverview' };
    return null;
  }
  return null;
}
