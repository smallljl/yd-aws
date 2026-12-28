import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { matchRoute, stripApiPrefix } from '../src/router.ts';

describe('路由 /api 前缀兼容', () => {
  test('stripApiPrefix 只剥离完整的 /api 前缀', () => {
    assert.equal(stripApiPrefix('/api'), '/');
    assert.equal(stripApiPrefix('/api/profiles'), '/profiles');
    assert.equal(stripApiPrefix('/api/profiles?x=1'), '/profiles?x=1');
    assert.equal(stripApiPrefix('/profiles'), '/profiles');
    assert.equal(stripApiPrefix('/apiary/profiles'), '/apiary/profiles');
  });

  test('带与不带 /api 前缀匹配到相同路由', () => {
    const cases: Array<[string, string, string, string]> = [
      ['GET', '/profiles', 'GET', '/api/profiles'],
      ['POST', '/profiles', 'POST', '/api/profiles'],
      ['GET', '/profiles/octocat', 'GET', '/api/profiles/octocat'],
      ['PUT', '/profiles/octocat', 'PUT', '/api/profiles/octocat'],
      ['DELETE', '/profiles/octocat', 'DELETE', '/api/profiles/octocat'],
      ['GET', '/github/users/octocat', 'GET', '/api/github/users/octocat'],
    ];
    for (const [method, path, apiMethod, apiPath] of cases) {
      const plain = matchRoute(method, path);
      assert.ok(plain, `${method} ${path} 应匹配`);
      assert.deepEqual(matchRoute(apiMethod, apiPath), plain);
    }
    assert.equal(matchRoute('GET', '/api'), null);
    assert.equal(matchRoute('OPTIONS', '/api/profiles')?.name, 'options');
  });
});
