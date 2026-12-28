'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { formatTags } from '@/lib/format';
import type { Profile } from '@/lib/types';

export interface EditProfileDialogProps {
  profile: Profile;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (note: string, tagsInput: string) => void | Promise<void>;
}

export function EditProfileDialog({
  profile,
  saving,
  error,
  onCancel,
  onSave,
}: EditProfileDialogProps) {
  const [note, setNote] = useState(profile.note);
  const [tagsInput, setTagsInput] = useState(formatTags(profile.tags));

  useEffect(() => {
    setNote(profile.note);
    setTagsInput(formatTags(profile.tags));
  }, [profile]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void onSave(note, tagsInput);
  }

  return (
    <div className="dialog-backdrop">
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="edit-dialog-title">
        <h2 id="edit-dialog-title">编辑 @{profile.username}</h2>
        <form className="dialog-form" onSubmit={handleSubmit}>
          <label htmlFor="edit-note">备注</label>
          <textarea
            id="edit-note"
            value={note}
            rows={4}
            onChange={(event) => setNote(event.target.value)}
            placeholder="填写对该人员的备注（最多 500 字符）"
          />
          <label htmlFor="edit-tags">标签</label>
          <input
            id="edit-tags"
            value={tagsInput}
            onChange={(event) => setTagsInput(event.target.value)}
            placeholder="使用逗号分隔，例如：前端, 核心, 开源"
          />
          <p className="muted dialog-hint">
            标签最多 10 个，每个不超过 30 个字符，重复标签会自动去除。
          </p>
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="dialog-actions">
            <button type="button" className="button button--ghost" onClick={onCancel} disabled={saving}>
              取消
            </button>
            <button type="submit" className="button button--primary" disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
