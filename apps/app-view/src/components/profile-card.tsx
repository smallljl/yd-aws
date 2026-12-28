import { formatCount, formatDateTime } from '@/lib/format';
import type { Profile } from '@/lib/types';

export interface ProfileCardProps {
  profile: Profile;
  onEdit: (profile: Profile) => void;
  onDelete: (profile: Profile) => void;
}

export function ProfileCard({ profile, onEdit, onDelete }: ProfileCardProps) {
  const displayName = profile.name?.trim() || profile.username;
  return (
    <article className="profile-card" aria-label={`@${profile.username} 的资料`}>
      <div className="profile-card__header">
        <img
          className="avatar"
          src={profile.avatarUrl}
          alt={`${displayName} 的头像`}
          width={52}
          height={52}
          loading="lazy"
        />
        <div className="profile-card__identity">
          <h3>{displayName}</h3>
          <p className="muted">@{profile.username}</p>
        </div>
      </div>

      {profile.bio ? <p className="profile-card__bio">{profile.bio}</p> : null}

      {profile.tags.length > 0 ? (
        <ul className="tag-list" aria-label="标签">
          {profile.tags.map((tag) => (
            <li key={tag} className="tag">
              {tag}
            </li>
          ))}
        </ul>
      ) : null}

      {profile.note ? (
        <p className="profile-card__note">
          <span className="muted">备注：</span>
          {profile.note}
        </p>
      ) : null}

      <p className="stats-line">
        仓库 {formatCount(profile.publicRepos)} · 粉丝 {formatCount(profile.followers)} · 关注{' '}
        {formatCount(profile.following)}
      </p>
      <p className="muted profile-card__updated">更新于 {formatDateTime(profile.updatedAt)}</p>

      <div className="profile-card__actions">
        <button type="button" className="button button--ghost" onClick={() => onEdit(profile)}>
          编辑
        </button>
        <button type="button" className="button button--danger" onClick={() => onDelete(profile)}>
          删除
        </button>
        <a className="profile-link" href={profile.htmlUrl} target="_blank" rel="noreferrer">
          打开 GitHub ↗
        </a>
      </div>
    </article>
  );
}
