import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import {
  InMemoryProfileRepository,
  PgProfileRepository,
  createPgPoolAsync,
  rowToProfile,
  type ProfileRow,
  type SqlClient,
} from '../src/repository.ts';
import type { AppConfig } from '../src/config.ts';
import type { GitHubProfile } from '../src/types.ts';

const octocat: GitHubProfile = {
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
};

const hubot: GitHubProfile = {
  ...octocat,
  username: 'hubot',
  githubId: 2,
  htmlUrl: 'https://github.com/hubot',
  name: 'Hubot',
  publicRepos: 1,
};

function makeRow(overrides: Partial<ProfileRow> = {}): ProfileRow {
  return {
    username: 'Octocat',
    github_id: '583231',
    avatar_url: octocat.avatarUrl,
    html_url: octocat.htmlUrl,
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
    github_created_at: new Date('2011-01-25T18:44:36Z'),
    note: '',
    tags: [],
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-02T00:00:00Z'),
    created: true,
    ...overrides,
  };
}

function fakeClient(
  responder: (text: string, values?: unknown[]) => { rows: ProfileRow[]; rowCount?: number },
): { client: SqlClient; calls: Array<{ text: string; values?: unknown[] }> } {
  const calls: Array<{ text: string; values?: unknown[] }> = [];
  const client: SqlClient = {
    async query<T>(text: string, values?: unknown[]) {
      calls.push({ text, values });
      return responder(text, values) as unknown as { rows: T[]; rowCount?: number | null };
    },
  };
  return { client, calls };
}

describe('rowToProfile', () => {
  test('把数据库行映射为契约字段并转换时间', () => {
    const profile = rowToProfile(makeRow({ tags: ['核心', '前端'] }));
    assert.deepEqual(profile, {
      username: 'Octocat',
      githubId: 583231,
      avatarUrl: octocat.avatarUrl,
      htmlUrl: octocat.htmlUrl,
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
      githubCreatedAt: '2011-01-25T18:44:36.000Z',
      note: '',
      tags: ['核心', '前端'],
      addedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    });
  });

  test('兼容字符串时间与 null 本地字段', () => {
    const profile = rowToProfile(
      makeRow({
        github_created_at: '2011-01-25T18:44:36Z',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
        note: null,
        tags: null,
      }),
    );
    assert.equal(profile.githubCreatedAt, '2011-01-25T18:44:36.000Z');
    assert.equal(profile.note, '');
    assert.deepEqual(profile.tags, []);
  });
});

describe('schema.sql', () => {
  test('包含幂等建表、约束与忽略大小写唯一索引', () => {
    const sql = readFileSync(
      fileURLToPath(new URL('../db/schema.sql', import.meta.url)),
      'utf8',
    );
    assert.match(sql, /CREATE TABLE IF NOT EXISTS profiles/);
    assert.match(sql, /tags TEXT\[\] NOT NULL DEFAULT '\{\}'/);
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS profiles_lower_username_idx ON profiles \(lower\(username\)\)/);
    for (const column of ['note', 'created_at', 'updated_at', 'github_id', 'github_created_at']) {
      assert.ok(sql.includes(column), `缺少列 ${column}`);
    }
  });
});

describe('InMemoryProfileRepository', () => {
  test('新增时标记 created，重复添加刷新 GitHub 字段并保留本地字段', async () => {
    const nowValues = ['2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z'];
    const repository = new InMemoryProfileRepository({ now: () => nowValues.shift()! });

    const created = await repository.upsertFromGithub(octocat);
    assert.equal(created.created, true);
    assert.equal(created.profile.note, '');
    assert.deepEqual(created.profile.tags, []);
    assert.equal(created.profile.addedAt, '2026-01-01T00:00:00.000Z');

    const edited = await repository.updateLocal('octocat', { note: '重点关注', tags: ['核心'] });
    assert.equal(edited?.note, '重点关注');
    assert.deepEqual(edited?.tags, ['核心']);
    assert.equal(edited?.updatedAt, '2026-01-02T00:00:00.000Z');

    const again = await repository.upsertFromGithub({ ...octocat, followers: 16000, bio: '更新' });
    assert.equal(again.created, false);
    assert.equal(again.profile.followers, 16000);
    assert.equal(again.profile.bio, '更新');
    assert.equal(again.profile.note, '重点关注');
    assert.deepEqual(again.profile.tags, ['核心']);
    assert.equal(again.profile.addedAt, '2026-01-01T00:00:00.000Z');
  });

  test('按大小写不敏感查询、排序、更新与删除', async () => {
    let tick = 0;
    const repository = new InMemoryProfileRepository({
      now: () => `2026-01-01T00:00:0${tick++}.000Z`,
    });
    await repository.upsertFromGithub(octocat);
    await repository.upsertFromGithub(hubot);

    assert.equal((await repository.findByUsername('OCTOCAT'))?.username, 'Octocat');
    assert.equal(await repository.findByUsername('missing'), null);

    const list = await repository.list();
    assert.deepEqual(
      list.map((item) => item.username),
      ['hubot', 'Octocat'],
    );

    const tagsOnly = await repository.updateLocal('Octocat', { tags: ['A'] });
    assert.equal(tagsOnly?.note, '');
    assert.deepEqual(tagsOnly?.tags, ['A']);
    assert.equal(await repository.updateLocal('missing', { note: 'x' }), null);

    assert.equal(await repository.deleteByUsername('HUBOT'), true);
    assert.equal(await repository.deleteByUsername('hubot'), false);
    assert.equal((await repository.list()).length, 1);
  });

  test('返回的数据是副本，外部修改不影响仓储', async () => {
    const repository = new InMemoryProfileRepository();
    await repository.upsertFromGithub(octocat);
    const first = await repository.findByUsername('octocat');
    first!.tags.push('外部修改');
    first!.username = 'changed';
    const second = await repository.findByUsername('octocat');
    assert.equal(second?.username, 'Octocat');
    assert.deepEqual(second?.tags, []);
  });
});

describe('PgProfileRepository', () => {
  test('upsertFromGithub 使用参数化 UPSERT 且不覆盖本地字段', async () => {
    const { client, calls } = fakeClient(() => ({
      rows: [makeRow({ created: true, note: '旧备注', tags: ['旧标签'] })],
      rowCount: 1,
    }));
    const repository = new PgProfileRepository(client);

    const result = await repository.upsertFromGithub(octocat);

    assert.equal(result.created, true);
    assert.equal(calls.length, 1);
    const call = calls[0]!;
    assert.match(call.text, /INSERT INTO profiles/);
    assert.match(call.text, /ON CONFLICT \(lower\(username\)\) DO UPDATE SET/);
    assert.doesNotMatch(call.text, /note = EXCLUDED/);
    assert.doesNotMatch(call.text, /tags = EXCLUDED/);
    assert.match(call.text, /updated_at = now\(\)/);
    assert.match(call.text, /RETURNING \*, \(xmax = 0\) AS created/);
    assert.deepEqual(call.values, [
      octocat.username,
      octocat.githubId,
      octocat.avatarUrl,
      octocat.htmlUrl,
      octocat.name,
      octocat.company,
      octocat.blog,
      octocat.location,
      octocat.email,
      octocat.bio,
      octocat.twitterUsername,
      octocat.publicRepos,
      octocat.followers,
      octocat.following,
      octocat.githubCreatedAt,
    ]);
  });

  test('upsertFromGithub 根据 created 标记区分更新场景并保留备注标签', async () => {
    const { client } = fakeClient(() => ({
      rows: [makeRow({ created: false, note: '保留', tags: ['保留标签'] })],
      rowCount: 1,
    }));
    const result = await new PgProfileRepository(client).upsertFromGithub(octocat);
    assert.equal(result.created, false);
    assert.equal(result.profile.note, '保留');
    assert.deepEqual(result.profile.tags, ['保留标签']);
  });

  test('list 按 updated_at 降序、username 升序查询并映射', async () => {
    const { client, calls } = fakeClient(() => ({
      rows: [makeRow({ username: 'hubot' }), makeRow()],
      rowCount: 2,
    }));
    const list = await new PgProfileRepository(client).list();
    assert.match(calls[0]!.text, /ORDER BY updated_at DESC, username ASC/);
    assert.deepEqual(list.map((item) => item.username), ['hubot', 'Octocat']);
  });

  test('findByUsername 大小写不敏感查询，未命中返回 null', async () => {
    const found = fakeClient(() => ({ rows: [makeRow()], rowCount: 1 }));
    const profile = await new PgProfileRepository(found.client).findByUsername('OCTOCAT');
    assert.equal(profile?.username, 'Octocat');
    assert.match(found.calls[0]!.text, /WHERE lower\(username\) = lower\(\$1\) LIMIT 1/);
    assert.deepEqual(found.calls[0]!.values, ['OCTOCAT']);

    const missing = fakeClient(() => ({ rows: [], rowCount: 0 }));
    assert.equal(await new PgProfileRepository(missing.client).findByUsername('none'), null);
  });

  test('updateLocal 按传入字段动态更新并刷新 updated_at', async () => {
    const { client, calls } = fakeClient(() => ({ rows: [makeRow()], rowCount: 1 }));
    const repository = new PgProfileRepository(client);

    await repository.updateLocal('Octocat', { note: '新备注', tags: ['一', '二'] });
    assert.match(calls[0]!.text, /SET note = \$1, tags = \$2, updated_at = now\(\)/);
    assert.match(calls[0]!.text, /WHERE lower\(username\) = lower\(\$3\)/);
    assert.deepEqual(calls[0]!.values, ['新备注', ['一', '二'], 'Octocat']);

    await repository.updateLocal('Octocat', { note: '仅备注' });
    assert.match(calls[1]!.text, /SET note = \$1, updated_at = now\(\)/);
    assert.deepEqual(calls[1]!.values, ['仅备注', 'Octocat']);

    await repository.updateLocal('Octocat', { tags: [] });
    assert.match(calls[2]!.text, /SET tags = \$1, updated_at = now\(\)/);
    assert.deepEqual(calls[2]!.values, [[], 'Octocat']);

    await assert.rejects(() => repository.updateLocal('Octocat', {}), /至少一个可更新字段/);

    const missing = fakeClient(() => ({ rows: [], rowCount: 0 }));
    assert.equal(await new PgProfileRepository(missing.client).updateLocal('none', { note: 'x' }), null);
  });

  test('deleteByUsername 依据影响行数返回布尔值', async () => {
    const present = fakeClient(() => ({ rows: [], rowCount: 1 }));
    assert.equal(await new PgProfileRepository(present.client).deleteByUsername('Octocat'), true);
    assert.match(present.calls[0]!.text, /DELETE FROM profiles WHERE lower\(username\) = lower\(\$1\)/);
    assert.deepEqual(present.calls[0]!.values, ['Octocat']);

    const absent = fakeClient(() => ({ rows: [], rowCount: 0 }));
    assert.equal(await new PgProfileRepository(absent.client).deleteByUsername('none'), false);
  });
});

describe('createPgPoolAsync', () => {
  const baseConfig: AppConfig = {
    port: 3000,
    dbHost: 'aurora.example.internal',
    dbPort: 5432,
    dbName: 'github_profiles',
    dbUser: 'app',
    dbPassword: 'test-only',
    dbSsl: true,
    dbSslCa: '-----TEST CA-----',
    allowMemoryStore: false,
    goServiceUrl: undefined,
    githubToken: undefined,
    githubApiBaseUrl: 'https://api.github.com',
    corsOrigin: '*',
    writeKey: undefined,
    securityEventBusName: undefined,
    blacklistIpSetName: undefined,
    blacklistIpSetId: undefined,
    blacklistStateTable: undefined,
    securityMetricsMode: 'demo',
    wafWebAclName: undefined,
    wafMetricsPrefix: undefined,
    canaryName: undefined,
    metricsFunctionName: undefined,
    awsRegion: 'ap-southeast-2',
    awsCredentials: undefined,
  };

  test('默认开启证书与主机名校验并支持自定义 CA', async () => {
    const pool = await createPgPoolAsync(baseConfig);
    try {
      const options = (pool as unknown as { options: { ssl?: unknown } }).options;
      assert.deepEqual(options.ssl, { rejectUnauthorized: true, ca: '-----TEST CA-----' });
    } finally {
      await pool.end();
    }
  });

  test('显式关闭 SSL 与挂载连接池 error 监听', async () => {
    const errors: string[] = [];
    const pool = await createPgPoolAsync(
      { ...baseConfig, dbSsl: false, dbSslCa: undefined },
      (error) => errors.push(error.message),
    );
    try {
      const options = (pool as unknown as { options: { ssl?: unknown } }).options;
      assert.equal(options.ssl, undefined);
      pool.emit('error', new Error('connection terminated'));
      assert.deepEqual(errors, ['connection terminated']);
    } finally {
      await pool.end();
    }
  });
});
