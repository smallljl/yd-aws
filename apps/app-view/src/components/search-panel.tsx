'use client';

import { useState, type FormEvent } from 'react';
import { formatCount, isValidUsername } from '@/lib/format';
import type { GitHubProfile } from '@/lib/types';

export interface SearchPanelProps {
  status: 'idle' | 'loading' | 'success' | 'error';
  preview: GitHubProfile | null;
  error: string | null;
  adding: boolean;
  addError: string | null;
  onSearch: (username: string) => void | Promise<void>;
  onAdd: () => void | Promise<void>;
}

export function SearchPanel({
  status,
  preview,
  error,
  adding,
  addError,
  onSearch,
  onAdd,
}: SearchPanelProps) {
  const [username, setUsername] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = username.trim();
    if (!trimmed) {
      setInputError('请输入 GitHub 用户名');
      return;
    }
    if (!isValidUsername(trimmed)) {
      setInputError('用户名只能包含字母、数字和单个连字符，且不能以连字符开头或结尾');
      return;
    }
    setInputError(null);
    void onSearch(trimmed);
  }

  return (
    <section className="panel search-panel" aria-label="搜索 GitHub 用户">
      <h2>搜索 GitHub 用户</h2>
      <form role="search" className="search-form" onSubmit={handleSubmit} noValidate>
        <label htmlFor="github-username">GitHub 用户名</label>
        <div className="search-form__row">
          <input
            id="github-username"
            name="username"
            type="text"
            value={username}
            onChange={(event) => {
              setUsername(event.target.value);
              if (inputError) setInputError(null);
            }}
            placeholder="例如 octocat"
            autoComplete="off"
            aria-describedby={inputError ? 'username-error' : undefined}
          />
          <button
            type="submit"
            className="button button--primary"
            disabled={status === 'loading'}
          >
            {status === 'loading' ? '搜索中…' : '搜索'}
          </button>
        </div>
        {inputError ? (
          <p id="username-error" className="form-error" role="alert">
            {inputError}
          </p>
        ) : null}
      </form>

      {status === 'loading' ? (
        <p className="muted" role="status">
          正在从 GitHub 查询用户信息…
        </p>
      ) : null}
      {status === 'error' && error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {status === 'success' && preview ? (
        <div className="preview-card" aria-label="搜索结果预览">
          <div className="preview-card__header">
            <img
              className="avatar"
              src={preview.avatarUrl}
              alt={`${preview.name ?? preview.username} 的头像`}
              width={64}
              height={64}
              loading="lazy"
            />
            <div>
              <h3>{preview.name ?? preview.username}</h3>
              <p className="muted">@{preview.username}</p>
            </div>
          </div>
          {preview.bio ? <p className="preview-card__bio">{preview.bio}</p> : null}
          <dl className="preview-meta">
            <div>
              <dt>公司</dt>
              <dd>{preview.company ?? '未提供'}</dd>
            </div>
            <div>
              <dt>地区</dt>
              <dd>{preview.location ?? '未提供'}</dd>
            </div>
          </dl>
          <p className="stats-line">
            仓库 {formatCount(preview.publicRepos)} · 粉丝 {formatCount(preview.followers)} · 关注{' '}
            {formatCount(preview.following)}
          </p>
          <button
            type="button"
            className="button button--primary"
            onClick={() => void onAdd()}
            disabled={adding}
          >
            {adding ? '添加中…' : '添加到数据库'}
          </button>
          {addError ? (
            <p className="form-error" role="alert">
              {addError}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
