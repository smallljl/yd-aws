'use client';

import type { Profile } from '@/lib/types';
import { ProfileCard } from './profile-card';

export interface ProfileListProps {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  profiles: Profile[];
  visibleProfiles: Profile[];
  filter: string;
  onFilterChange: (value: string) => void;
  onRetry: () => void;
  onEdit: (profile: Profile) => void;
  onDelete: (profile: Profile) => void;
}

export function ProfileList({
  status,
  error,
  profiles,
  visibleProfiles,
  filter,
  onFilterChange,
  onRetry,
  onEdit,
  onDelete,
}: ProfileListProps) {
  return (
    <section className="panel profiles-panel" aria-label="已保存人员列表">
      <div className="profiles-panel__header">
        <div>
          <h2>已保存人员</h2>
          <p className="muted">共 {profiles.length} 人</p>
        </div>
        {status === 'ready' && profiles.length > 0 ? (
          <div className="filter-field">
            <label htmlFor="profile-filter">筛选人员</label>
            <input
              id="profile-filter"
              type="search"
              value={filter}
              onChange={(event) => onFilterChange(event.target.value)}
              placeholder="按用户名、昵称或标签筛选"
            />
          </div>
        ) : null}
      </div>

      {status === 'loading' ? (
        <p className="muted" role="status">
          正在加载人员列表…
        </p>
      ) : null}

      {status === 'error' ? (
        <div className="empty-state" role="alert">
          <p>{error ?? '加载人员列表失败，请稍后重试'}</p>
          <button type="button" className="button button--primary" onClick={onRetry}>
            重试
          </button>
        </div>
      ) : null}

      {status === 'ready' && profiles.length === 0 ? (
        <p className="empty-state muted">
          还没有人员信息，请在上方搜索 GitHub 用户名并添加到数据库。
        </p>
      ) : null}

      {status === 'ready' && profiles.length > 0 && visibleProfiles.length === 0 ? (
        <p className="empty-state muted">没有匹配“{filter.trim()}”的人员</p>
      ) : null}

      {visibleProfiles.length > 0 ? (
        <div className="profiles-grid">
          {visibleProfiles.map((profile) => (
            <ProfileCard
              key={profile.username}
              profile={profile}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
