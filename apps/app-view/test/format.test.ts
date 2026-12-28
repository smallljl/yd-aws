import { describe, expect, it } from 'vitest';
import {
  formatCount,
  formatDateTime,
  formatTags,
  isValidUsername,
  parseTags,
  validateProfileEdit,
} from '@/lib/format';

describe('isValidUsername', () => {
  it('接受合法用户名并忽略首尾空格', () => {
    expect(isValidUsername('octocat')).toBe(true);
    expect(isValidUsername('  a  ')).toBe(true);
    expect(isValidUsername('Ab-c9')).toBe(true);
    expect(isValidUsername('a'.repeat(39))).toBe(true);
  });

  it('拒绝空值、非法字符、首尾与连续连字符', () => {
    expect(isValidUsername('')).toBe(false);
    expect(isValidUsername('   ')).toBe(false);
    expect(isValidUsername('-octocat')).toBe(false);
    expect(isValidUsername('octocat-')).toBe(false);
    expect(isValidUsername('octo--cat')).toBe(false);
    expect(isValidUsername('octo_cat')).toBe(false);
    expect(isValidUsername('a'.repeat(40))).toBe(false);
  });
});

describe('标签与编辑校验', () => {
  it('parseTags 按多种分隔符拆分、trim 并去重', () => {
    expect(parseTags(' 前端, 开源，前端、  ')).toEqual(['前端', '开源']);
    expect(parseTags('')).toEqual([]);
    expect(formatTags(['核心', '前端'])).toBe('核心, 前端');
  });

  it('validateProfileEdit 校验长度与数量限制', () => {
    expect(validateProfileEdit('重点候选人', '核心, 前端')).toBeNull();
    expect(validateProfileEdit('x'.repeat(501), '')).toBe('备注不能超过 500 个字符');
    expect(validateProfileEdit('', 'x'.repeat(31))).toBe('单个标签不能超过 30 个字符');
    const elevenTags = Array.from({ length: 11 }, (_, index) => `tag-${index}`).join(',');
    expect(validateProfileEdit('', elevenTags)).toBe('标签最多 10 个');
    expect(validateProfileEdit('x'.repeat(500), '')).toBeNull();
  });
});

describe('格式化工具', () => {
  it('formatCount 使用千分位', () => {
    expect(formatCount(15000)).toBe('15,000');
  });

  it('formatDateTime 格式化合法时间并保留非法值', () => {
    expect(formatDateTime('not-a-date')).toBe('not-a-date');
    expect(formatDateTime('2026-01-02T03:04:05Z')).toMatch(/^2026/);
  });
});
