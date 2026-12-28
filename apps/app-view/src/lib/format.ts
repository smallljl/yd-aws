const USERNAME_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;

export const MAX_NOTE_LENGTH = 500;
export const MAX_TAG_LENGTH = 30;
export const MAX_TAG_COUNT = 10;

/** 前端用户名校验，与后端规则保持一致。 */
export function isValidUsername(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && USERNAME_PATTERN.test(trimmed) && !trimmed.includes('--');
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat('zh-CN').format(value);
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/** 解析逗号/中文逗号/顿号分隔的标签输入，trim、去空并去重。 */
export function parseTags(input: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of input.split(/[,，、]/)) {
    const tag = raw.trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
  }
  return tags;
}

export function formatTags(tags: string[]): string {
  return tags.join(', ');
}

/** 校验编辑表单；返回中文错误信息，合法时返回 null。 */
export function validateProfileEdit(note: string, tagsInput: string): string | null {
  if (note.trim().length > MAX_NOTE_LENGTH) {
    return `备注不能超过 ${MAX_NOTE_LENGTH} 个字符`;
  }
  const tags = parseTags(tagsInput);
  if (tags.length > MAX_TAG_COUNT) {
    return `标签最多 ${MAX_TAG_COUNT} 个`;
  }
  if (tags.some((tag) => tag.length > MAX_TAG_LENGTH)) {
    return `单个标签不能超过 ${MAX_TAG_LENGTH} 个字符`;
  }
  return null;
}
