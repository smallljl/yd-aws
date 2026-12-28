import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { validateProfileUpdate, validateUsername } from '../src/validation.ts';

describe('validateUsername', () => {
  test('接受合法 GitHub 用户名并去除首尾空格', () => {
    assert.deepEqual(validateUsername('octocat'), { ok: true, value: 'octocat' });
    assert.deepEqual(validateUsername('  a  '), { ok: true, value: 'a' });
    assert.deepEqual(validateUsername('Ab-c9'), { ok: true, value: 'Ab-c9' });
    assert.deepEqual(validateUsername('a'.repeat(39)), { ok: true, value: 'a'.repeat(39) });
  });

  test('拒绝空值、非法字符、首尾连字符与连续连字符', () => {
    for (const input of [undefined, null, 123, {}, '']) {
      assert.equal(validateUsername(input).ok, false, `输入 ${JSON.stringify(input)} 应被拒绝`);
    }
    assert.equal(validateUsername('   ').ok, false);
    assert.equal(validateUsername('a'.repeat(40)).ok, false);
    assert.equal(validateUsername('-octocat').ok, false);
    assert.equal(validateUsername('octocat-').ok, false);
    assert.equal(validateUsername('octo--cat').ok, false);
    assert.equal(validateUsername('octo_cat').ok, false);
    assert.equal(validateUsername('octo cat').ok, false);
  });
});

describe('validateProfileUpdate', () => {
  test('只提供 note 或 tags 时成功并规范化', () => {
    assert.deepEqual(validateProfileUpdate({ note: '  重点候选人  ' }), {
      ok: true,
      value: { note: '重点候选人' },
    });
    assert.deepEqual(validateProfileUpdate({ tags: [' 前端 ', '开源', '前端', '   '] }), {
      ok: true,
      value: { tags: ['前端', '开源'] },
    });
    assert.deepEqual(validateProfileUpdate({ note: '', tags: [], extra: 'ignored' }), {
      ok: true,
      value: { note: '', tags: [] },
    });
  });

  test('拒绝缺少字段、错误类型与超限值', () => {
    for (const input of [null, undefined, 'note', [], {}, { extra: 1 }]) {
      assert.equal(validateProfileUpdate(input).ok, false, `输入 ${JSON.stringify(input)} 应被拒绝`);
    }
    assert.equal(validateProfileUpdate({ note: 42 }).ok, false);
    assert.equal(validateProfileUpdate({ note: 'x'.repeat(501) }).ok, false);
    assert.equal(validateProfileUpdate({ tags: 'frontend' }).ok, false);
    assert.equal(validateProfileUpdate({ tags: ['ok', 1] }).ok, false);
    assert.equal(validateProfileUpdate({ tags: ['x'.repeat(31)] }).ok, false);
    assert.equal(
      validateProfileUpdate({ tags: Array.from({ length: 11 }, (_, i) => `tag-${i}`) }).ok,
      false,
    );
    assert.equal(validateProfileUpdate({ note: 'x'.repeat(500) }).ok, true);
  });
});
