'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EditProfileDialog } from '@/components/edit-profile-dialog';
import { ProfileList } from '@/components/profile-list';
import { SearchPanel } from '@/components/search-panel';
import {
  addProfile,
  deleteProfile,
  listProfiles,
  searchGithubUser,
  setAdminKey,
  updateProfile,
} from '@/lib/api';
import { parseTags, validateProfileEdit } from '@/lib/format';
import type { GitHubProfile, Profile } from '@/lib/types';

type LoadStatus = 'loading' | 'ready' | 'error';
type SearchStatus = 'idle' | 'loading' | 'success' | 'error';

interface Toast {
  kind: 'success' | 'error';
  text: string;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

function sameUsername(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

const ADMIN_KEY_STORAGE = 'yd-admin-key';

export default function HomePage() {
  const [adminKeyInput, setAdminKeyInput] = useState('');
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [listStatus, setListStatus] = useState<LoadStatus>('loading');
  const [listError, setListError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  const [searchStatus, setSearchStatus] = useState<SearchStatus>('idle');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [preview, setPreview] = useState<GitHubProfile | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [editing, setEditing] = useState<Profile | null>(null);
  const [deleting, setDeleting] = useState<Profile | null>(null);
  const [mutating, setMutating] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  const loadProfiles = useCallback(async () => {
    setListStatus('loading');
    setListError(null);
    try {
      const items = await listProfiles();
      setProfiles(items);
      setListStatus('ready');
    } catch (error) {
      setListError(messageOf(error, '加载人员列表失败，请稍后重试'));
      setListStatus('error');
    }
  }, []);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem(ADMIN_KEY_STORAGE) ?? '';
      setAdminKeyInput(stored);
      setAdminKey(stored);
    } catch {
      // 隐私模式或禁用存储时忽略，用户仍可在当前页面输入密钥
    }
  }, []);

  const handleAdminKeyChange = useCallback((value: string) => {
    setAdminKeyInput(value);
    setAdminKey(value);
    try {
      if (value.trim()) window.sessionStorage.setItem(ADMIN_KEY_STORAGE, value);
      else window.sessionStorage.removeItem(ADMIN_KEY_STORAGE);
    } catch {
      // 存储不可用时仅保留内存中的密钥
    }
  }, []);

  const handleSearch = useCallback(async (username: string) => {
    setSearchStatus('loading');
    setSearchError(null);
    setAddError(null);
    setPreview(null);
    try {
      const result = await searchGithubUser(username);
      setPreview(result);
      setSearchStatus('success');
    } catch (error) {
      setSearchError(messageOf(error, '搜索失败，请稍后重试'));
      setSearchStatus('error');
    }
  }, []);

  const handleAdd = useCallback(async () => {
    if (!preview) return;
    setAdding(true);
    setAddError(null);
    try {
      const { profile, created } = await addProfile(preview.username);
      setProfiles((current) => {
        const exists = current.some((item) => sameUsername(item.username, profile.username));
        return exists
          ? current.map((item) =>
              sameUsername(item.username, profile.username) ? profile : item,
            )
          : [profile, ...current];
      });
      setListStatus('ready');
      setListError(null);
      setToast({
        kind: 'success',
        text: created
          ? `已将 @${profile.username} 加入数据库`
          : `已更新 @${profile.username} 的 GitHub 资料`,
      });
    } catch (error) {
      setAddError(messageOf(error, '添加失败，请稍后重试'));
    } finally {
      setAdding(false);
    }
  }, [preview]);

  const handleOpenEdit = useCallback((profile: Profile) => {
    setDialogError(null);
    setEditing(profile);
  }, []);

  const handleOpenDelete = useCallback((profile: Profile) => {
    setDialogError(null);
    setDeleting(profile);
  }, []);

  const handleSaveEdit = useCallback(
    async (note: string, tagsInput: string) => {
      if (!editing) return;
      const validation = validateProfileEdit(note, tagsInput);
      if (validation) {
        setDialogError(validation);
        return;
      }
      setMutating(true);
      setDialogError(null);
      try {
        const updated = await updateProfile(editing.username, {
          note: note.trim(),
          tags: parseTags(tagsInput),
        });
        setProfiles((current) =>
          current.map((item) =>
            sameUsername(item.username, updated.username) ? updated : item,
          ),
        );
        setEditing(null);
        setToast({ kind: 'success', text: `已保存 @${updated.username} 的修改` });
      } catch (error) {
        setDialogError(messageOf(error, '保存失败，请稍后重试'));
      } finally {
        setMutating(false);
      }
    },
    [editing],
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!deleting) return;
    setMutating(true);
    setDialogError(null);
    try {
      await deleteProfile(deleting.username);
      const username = deleting.username;
      setProfiles((current) =>
        current.filter((item) => !sameUsername(item.username, username)),
      );
      setDeleting(null);
      setToast({ kind: 'success', text: `已删除 @${username}` });
    } catch (error) {
      setDialogError(messageOf(error, '删除失败，请稍后重试'));
    } finally {
      setMutating(false);
    }
  }, [deleting]);

  const visibleProfiles = useMemo(() => {
    const keyword = filter.trim().toLowerCase();
    if (!keyword) return profiles;
    return profiles.filter(
      (profile) =>
        profile.username.toLowerCase().includes(keyword) ||
        (profile.name ?? '').toLowerCase().includes(keyword) ||
        profile.tags.some((tag) => tag.toLowerCase().includes(keyword)),
    );
  }, [filter, profiles]);

  return (
    <main className="page">
      <header className="page-header">
        <h1>GitHub 人员管理</h1>
        <p className="page-subtitle">
          搜索 GitHub 用户，将公开信息加入数据库，并维护本地备注与标签。
        </p>
        <nav className="page-nav" aria-label="页面导航">
          <Link href="/security">进入安全运营看板 →</Link>
        </nav>
        <div className="admin-key">
          <label htmlFor="admin-key">写入密钥</label>
          <input
            id="admin-key"
            name="admin-key"
            type="password"
            value={adminKeyInput}
            onChange={(event) => handleAdminKeyChange(event.target.value)}
            placeholder="由管理员提供"
            autoComplete="off"
          />
          <p className="muted">仅保存在当前浏览器会话，写入/删除时通过 X-Admin-Key 发送。</p>
        </div>
      </header>

      {toast ? (
        <div className={`toast toast--${toast.kind}`} role="status" aria-live="polite">
          <span>{toast.text}</span>
          <button
            type="button"
            className="toast__close"
            aria-label="关闭提示"
            onClick={() => setToast(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      <div className="page-layout">
        <SearchPanel
          status={searchStatus}
          preview={preview}
          error={searchError}
          adding={adding}
          addError={addError}
          onSearch={handleSearch}
          onAdd={handleAdd}
        />
        <ProfileList
          status={listStatus}
          error={listError}
          profiles={profiles}
          visibleProfiles={visibleProfiles}
          filter={filter}
          onFilterChange={setFilter}
          onRetry={() => void loadProfiles()}
          onEdit={handleOpenEdit}
          onDelete={handleOpenDelete}
        />
      </div>

      {editing ? (
        <EditProfileDialog
          key={editing.username}
          profile={editing}
          saving={mutating}
          error={dialogError}
          onCancel={() => {
            if (mutating) return;
            setEditing(null);
            setDialogError(null);
          }}
          onSave={handleSaveEdit}
        />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title={`删除 @${deleting.username}？`}
          description="删除后该人员的 GitHub 信息、备注与标签将从数据库中移除，此操作不可撤销。"
          confirmLabel="确认删除"
          busy={mutating}
          error={dialogError}
          onCancel={() => {
            if (mutating) return;
            setDeleting(null);
            setDialogError(null);
          }}
          onConfirm={handleConfirmDelete}
        />
      ) : null}
    </main>
  );
}
