import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createGitHubClient, mapGithubUser } from '../src/github.ts';
import { ApiError } from '../src/types.ts';

const rawUser = {
  login: 'Octocat',
  id: 583231,
  avatar_url: 'https://avatars.githubusercontent.com/u/583231?v=4',
  html_url: 'https://github.com/octocat',
  name: 'The Octocat',
  company: '@github',
  blog: 'https://github.blog',
  location: 'San Francisco',
  email: null,
  bio: null,
  twitter_username: null,
  public_repos: 8,
  followers: 15000,
  following: 9,
  created_at: '2011-01-25T18:44:36Z',
};

function stubFetch(
  handler: (input: unknown, init?: RequestInit) => Promise<Response> | Response,
): typeof fetch {
  return (async (input: unknown, init?: RequestInit) => handler(input, init)) as unknown as typeof fetch;
}

describe('mapGithubUser', () => {
  test('映射 GitHub 字段并保留 null', () => {
    assert.deepEqual(mapGithubUser(rawUser), {
      username: 'Octocat',
      githubId: 583231,
      avatarUrl: 'https://avatars.githubusercontent.com/u/583231?v=4',
      htmlUrl: 'https://github.com/octocat',
      name: 'The Octocat',
      company: '@github',
      blog: 'https://github.blog',
      location: 'San Francisco',
      email: null,
      bio: null,
      twitterUsername: null,
      publicRepos: 8,
      followers: 15000,
      following: 9,
      githubCreatedAt: '2011-01-25T18:44:36Z',
    });
  });

  test('空字符串归为 null，缺少必要字段抛出 502', () => {
    assert.equal(mapGithubUser({ ...rawUser, bio: '' }).bio, null);
    assert.equal(mapGithubUser({ ...rawUser, name: 1 }).name, null);
    assert.throws(
      () => mapGithubUser({ ...rawUser, login: undefined }),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 502 && error.code === 'GITHUB_API_ERROR',
    );
    assert.throws(() => mapGithubUser('not-object'), ApiError);
  });
});

describe('createGitHubClient', () => {
  test('携带约定请求头并返回映射结果', async () => {
    let seenUrl = '';
    let seenInit: RequestInit | undefined;
    const client = createGitHubClient({
      baseUrl: 'https://api.example.test/',
      token: 'demo',
      fetchImpl: stubFetch((input, init) => {
        seenUrl = String(input);
        seenInit = init;
        return new Response(JSON.stringify(rawUser), { status: 200 });
      }),
    });

    const profile = await client.fetchUser('octocat');

    assert.equal(profile.username, 'Octocat');
    assert.equal(seenUrl, 'https://api.example.test/users/octocat');
    assert.equal(seenInit?.method, 'GET');
    const headers = seenInit?.headers as Record<string, string>;
    assert.equal(headers.Accept, 'application/vnd.github+json');
    assert.equal(headers['User-Agent'], 'yd-github-profiles-api');
    assert.equal(headers['X-GitHub-Api-Version'], '2022-11-28');
    assert.equal(headers.Authorization, 'Bearer demo');
    assert.ok(seenInit?.signal instanceof AbortSignal);
  });

  test('未配置 token 时不带 Authorization 头', async () => {
    let headers: Record<string, string> = {};
    const client = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch((_input, init) => {
        headers = init?.headers as Record<string, string>;
        return new Response(JSON.stringify(rawUser), { status: 200 });
      }),
    });
    await client.fetchUser('octocat');
    assert.equal(headers.Authorization, undefined);
  });

  test('404 映射为 GITHUB_USER_NOT_FOUND', async () => {
    const client = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch(() => new Response('{}', { status: 404 })),
    });
    await assert.rejects(
      () => client.fetchUser('nobody'),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 404 && error.code === 'GITHUB_USER_NOT_FOUND',
    );
  });

  test('429 与 403 速率限制映射为 GITHUB_RATE_LIMITED', async () => {
    const tooMany = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch(() => new Response('{}', { status: 429 })),
    });
    await assert.rejects(
      () => tooMany.fetchUser('octocat'),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 429 && error.code === 'GITHUB_RATE_LIMITED',
    );

    const forbidden = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch(
        () =>
          new Response(JSON.stringify({ message: 'API rate limit exceeded for 1.2.3.4' }), {
            status: 403,
          }),
      ),
    });
    await assert.rejects(
      () => forbidden.fetchUser('octocat'),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 429 && error.code === 'GITHUB_RATE_LIMITED',
    );

    const remainingHeader = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch(
        () =>
          new Response('{}', {
            status: 403,
            headers: { 'x-ratelimit-remaining': '0' },
          }),
      ),
    });
    await assert.rejects(
      () => remainingHeader.fetchUser('octocat'),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 429 && error.code === 'GITHUB_RATE_LIMITED',
    );

    const plainForbidden = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch(() => new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 })),
    });
    await assert.rejects(
      () => plainForbidden.fetchUser('octocat'),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 502 && error.code === 'GITHUB_API_ERROR',
    );
  });

  test('5xx、非法 JSON 与缺少字段映射为 GITHUB_API_ERROR', async () => {
    const serverError = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch(() => new Response('boom', { status: 500 })),
    });
    await assert.rejects(
      () => serverError.fetchUser('octocat'),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 502 && error.code === 'GITHUB_API_ERROR',
    );

    const badJson = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch(() => new Response('not-json', { status: 200 })),
    });
    await assert.rejects(
      () => badJson.fetchUser('octocat'),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 502 && error.code === 'GITHUB_API_ERROR',
    );

    const incomplete = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch(() => new Response(JSON.stringify({ login: 'x' }), { status: 200 })),
    });
    await assert.rejects(
      () => incomplete.fetchUser('octocat'),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 502 && error.code === 'GITHUB_API_ERROR',
    );
  });

  test('超时与网络异常映射为 GITHUB_API_ERROR', async () => {
    const timeout = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch(() => {
        const error = new Error('The operation was aborted');
        error.name = 'TimeoutError';
        throw error;
      }),
    });
    await assert.rejects(
      () => timeout.fetchUser('octocat'),
      (error: unknown) =>
        error instanceof ApiError &&
        error.statusCode === 502 &&
        error.code === 'GITHUB_API_ERROR' &&
        /超时/.test(error.message),
    );

    const offline = createGitHubClient({
      baseUrl: 'https://api.example.test',
      fetchImpl: stubFetch(() => {
        throw new TypeError('fetch failed');
      }),
    });
    await assert.rejects(
      () => offline.fetchUser('octocat'),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 502 && error.code === 'GITHUB_API_ERROR',
    );
  });
});
