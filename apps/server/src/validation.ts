import type { ProfilePatch } from './types.ts';

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string };

const USERNAME_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const MAX_NOTE_LENGTH = 500;
const MAX_TAG_LENGTH = 30;
const MAX_TAG_COUNT = 10;

/** 校验 GitHub 用户名：1~39 位字母数字连字符，不能以连字符开头/结尾或连续出现。 */
export function validateUsername(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, message: '用户名必须是字符串' };
  }
  const username = raw.trim();
  if (!username) {
    return { ok: false, message: '用户名不能为空' };
  }
  if (username.length > 39 || !USERNAME_PATTERN.test(username) || username.includes('--')) {
    return {
      ok: false,
      message: '用户名只能包含字母、数字和单个连字符，且不能以连字符开头或结尾（最长 39 位）',
    };
  }
  return { ok: true, value: username };
}

/** 校验 PUT /profiles/{username} 的请求体，做 trim、去空、去重与长度限制。 */
export function validateProfileUpdate(raw: unknown): ValidationResult<ProfilePatch> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: '请求体必须是 JSON 对象' };
  }
  const input = raw as Record<string, unknown>;
  const patch: ProfilePatch = {};

  if (input.note !== undefined) {
    if (typeof input.note !== 'string') {
      return { ok: false, message: 'note 必须是字符串' };
    }
    const note = input.note.trim();
    if (note.length > MAX_NOTE_LENGTH) {
      return { ok: false, message: `note 不能超过 ${MAX_NOTE_LENGTH} 个字符` };
    }
    patch.note = note;
  }

  if (input.tags !== undefined) {
    if (!Array.isArray(input.tags) || input.tags.some((tag) => typeof tag !== 'string')) {
      return { ok: false, message: 'tags 必须是字符串数组' };
    }
    const tags: string[] = [];
    for (const rawTag of input.tags as string[]) {
      const tag = rawTag.trim();
      if (!tag) continue;
      if (tag.length > MAX_TAG_LENGTH) {
        return { ok: false, message: `单个标签不能超过 ${MAX_TAG_LENGTH} 个字符` };
      }
      if (!tags.includes(tag)) tags.push(tag);
    }
    if (tags.length > MAX_TAG_COUNT) {
      return { ok: false, message: `标签最多 ${MAX_TAG_COUNT} 个` };
    }
    patch.tags = tags;
  }

  if (patch.note === undefined && patch.tags === undefined) {
    return { ok: false, message: '至少需要提供 note 或 tags 之一' };
  }
  return { ok: true, value: patch };
}
