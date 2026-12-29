'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { getSecurityOverview, listBlacklist, setAdminKey, updateBlacklist } from '@/lib/api';
import type { BlacklistResponse, SecurityOverview } from '@/lib/types';

const ADMIN_KEY_STORAGE = 'yd-admin-key';

type LoadStatus = 'loading' | 'ready' | 'error';
type BlacklistAction = 'block' | 'unblock';

const BLACKLIST_POLL_ATTEMPTS = 6;
const BLACKLIST_POLL_INTERVAL_MS = 800;

interface BlacklistPollResult {
  list: BlacklistResponse | null;
  settled: boolean;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * eventbridge 模式返回 202 仅代表事件已发布，WAF IPSet 由异步 Lambda 更新。
 * 有限轮询直到目标 IP 状态符合操作结果，避免刷新早于消费完成而永久保留旧列表。
 */
async function waitForBlacklistSettled(
  ip: string,
  action: BlacklistAction,
): Promise<BlacklistPollResult> {
  let latest: BlacklistResponse | null = null;
  for (let attempt = 0; attempt < BLACKLIST_POLL_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await wait(BLACKLIST_POLL_INTERVAL_MS);
    try {
      latest = await listBlacklist();
    } catch {
      if (attempt === BLACKLIST_POLL_ATTEMPTS - 1) return { list: latest, settled: false };
      continue;
    }
    const present = latest.items.some((item) => item.ip === ip);
    if ((action === 'block' && present) || (action === 'unblock' && !present)) {
      return { list: latest, settled: true };
    }
  }
  return { list: latest, settled: false };
}

function formatNumber(value: number): string {
  return value.toLocaleString('zh-CN');
}

function formatPercent(rate: number): string {
  return `${(rate * 100).toFixed(2)}%`;
}

function canaryStatusLabel(status: SecurityOverview['canary']['status']): string {
  if (status === 'healthy') return '健康';
  if (status === 'degraded') return '降级';
  return '无数据';
}

export function SecurityDashboard() {
  const [adminKeyInput, setAdminKeyInput] = useState('');
  const [overview, setOverview] = useState<SecurityOverview | null>(null);
  const [blacklist, setBlacklist] = useState<BlacklistResponse | null>(null);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [ipInput, setIpInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [submitting, setSubmitting] = useState<BlacklistAction | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async (background = false): Promise<void> => {
    if (background) setRefreshing(true);
    else setStatus('loading');
    setError(null);
    try {
      const [nextOverview, nextBlacklist] = await Promise.all([
        getSecurityOverview(),
        listBlacklist(),
      ]);
      setOverview(nextOverview);
      setBlacklist(nextBlacklist);
      setStatus('ready');
    } catch (caught) {
      const message = messageOf(caught, '加载安全运营数据失败，请稍后重试');
      if (background) setFormError(message);
      else {
        setError(message);
        setStatus('error');
      }
    } finally {
      if (background) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem(ADMIN_KEY_STORAGE) ?? '';
      setAdminKeyInput(stored);
      setAdminKey(stored);
    } catch {
      // 隐私模式或禁用存储时忽略，用户仍可在当前页面输入密钥
    }
    void loadData();
  }, [loadData]);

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

  const refreshOverview = useCallback(async (): Promise<void> => {
    try {
      const nextOverview = await getSecurityOverview();
      setOverview(nextOverview);
    } catch (caught) {
      setFormError(messageOf(caught, '刷新安全概览失败，请稍后重试'));
    }
  }, []);

  const handleSubmit = useCallback(
    async (action: BlacklistAction) => {
      const ip = ipInput.trim();
      if (!ip) {
        setFormError('请输入 IP 或 CIDR');
        setNotice(null);
        return;
      }
      setSubmitting(action);
      setFormError(null);
      setNotice(null);
      try {
        const result = await updateBlacklist(ip, action, reasonInput.trim() || undefined);
        const summary = `${action === 'block' ? '已提交拉黑' : '已提交移出'} ${result.entry.ip}`;
        setIpInput('');
        setReasonInput('');
        if (result.mode === 'eventbridge') {
          setNotice(`${summary}，等待 WAF 生效...`);
          const polled = await waitForBlacklistSettled(result.entry.ip, action);
          if (polled.list) setBlacklist(polled.list);
          await refreshOverview();
          setNotice(polled.settled ? summary : `${summary}，WAF 仍在生效中，请稍后刷新`);
        } else {
          setNotice(summary);
          await loadData(true);
        }
      } catch (caught) {
        setFormError(messageOf(caught, '提交黑名单操作失败，请稍后重试'));
      } finally {
        setSubmitting(null);
      }
    },
    [ipInput, reasonInput, loadData, refreshOverview],
  );

  const maxBlocked = overview
    ? Math.max(
        ...overview.waf.topBlockedRules.map((rule) => rule.blockedRequests),
        1,
      )
    : 1;

  return (
    <main className="page">
      <header className="page-header">
        <div className="security-header">
          <div>
            <h1>安全运营看板</h1>
            <p className="page-subtitle">
              WAF、Lambda 与 Canary 近 24 小时安全指标及业务黑名单管理。
            </p>
          </div>
          <nav className="page-nav" aria-label="页面导航">
            <Link href="/">返回人员管理</Link>
          </nav>
        </div>
        <div className="admin-key">
          <label htmlFor="security-admin-key">写入密钥</label>
          <input
            id="security-admin-key"
            name="security-admin-key"
            type="password"
            value={adminKeyInput}
            onChange={(event) => handleAdminKeyChange(event.target.value)}
            placeholder="由管理员提供"
            autoComplete="off"
          />
          <p className="muted">仅保存在当前浏览器会话，提交黑名单时通过 X-Admin-Key 发送。</p>
        </div>
      </header>

      {status === 'loading' ? (
        <section className="panel" role="status">
          <p>正在加载安全运营数据...</p>
        </section>
      ) : null}

      {status === 'error' ? (
        <section className="panel security-error" role="alert">
          <p>{error ?? '加载安全运营数据失败，请稍后重试'}</p>
          <button
            type="button"
            className="button button--primary"
            onClick={() => void loadData()}
          >
            重试
          </button>
        </section>
      ) : null}

      {status === 'ready' && overview ? (
        <div className="security-layout">
          <div className="security-toolbar">
            <div className="security-meta">
              <span className={`security-badge security-badge--${overview.source}`}>
                {overview.source === 'demo' ? '演示数据' : 'AWS 实时数据'}
              </span>
              <span className="muted">
                统计窗口 {overview.windowHours} 小时 · 更新于{' '}
                {new Date(overview.generatedAt).toLocaleString('zh-CN')}
              </span>
            </div>
            <button
              type="button"
              className="button button--ghost"
              disabled={refreshing}
              onClick={() => void loadData()}
            >
              {refreshing ? '刷新中...' : '刷新'}
            </button>
          </div>

          {overview.source === 'demo' ? (
            <p className="security-demo-hint" role="note">
              当前展示演示数据（未配置 AWS CloudWatch/WAF 指标源）。
            </p>
          ) : null}

          <section className="security-cards" aria-label="安全指标概览">
            <article className="security-card">
              <p className="security-card__label">WAF 允许请求</p>
              <p className="security-card__value">{formatNumber(overview.waf.allowedRequests)}</p>
              <p className="muted">{overview.waf.webAclName}</p>
            </article>
            <article className="security-card">
              <p className="security-card__label">WAF 拦截请求</p>
              <p className="security-card__value">{formatNumber(overview.waf.blockedRequests)}</p>
              <p className="muted">拦截率 {formatPercent(overview.waf.blockRate)}</p>
            </article>
            <article className="security-card">
              <p className="security-card__label">Lambda 调用</p>
              <p className="security-card__value">{formatNumber(overview.lambda.invocations)}</p>
              <p className="muted">
                错误 {formatNumber(overview.lambda.errors)}（
                {formatPercent(overview.lambda.errorRate)}）
              </p>
            </article>
            <article className="security-card">
              <p className="security-card__label">Canary 成功率</p>
              <p className="security-card__value">{overview.canary.successPercent}%</p>
              <p className="muted">
                状态：{canaryStatusLabel(overview.canary.status)}
              </p>
            </article>
            <article className="security-card">
              <p className="security-card__label">业务黑名单</p>
              <p className="security-card__value">
                {formatNumber(blacklist?.items.length ?? overview.blacklist.count)}
              </p>
              <p className="muted">
                来源：{overview.blacklist.source === 'waf' ? 'WAF IPSet' : '内存回退'}
              </p>
            </article>
          </section>

          <section className="panel security-rules">
            <h2>规则拦截排行</h2>
            {overview.waf.topBlockedRules.length === 0 ? (
              <p className="muted">暂无规则拦截数据</p>
            ) : (
              <ol className="security-rules__list">
                {overview.waf.topBlockedRules.map((rule) => {
                  const width = Math.max(
                    4,
                    Math.round((rule.blockedRequests / maxBlocked) * 100),
                  );
                  return (
                    <li key={rule.ruleName} className="security-rule">
                      <div className="security-rule__header">
                        <span>{rule.ruleName}</span>
                        <span>{formatNumber(rule.blockedRequests)}</span>
                      </div>
                      <div className="security-rule__track" aria-hidden="true">
                        <div className="security-rule__bar" style={{ width: `${width}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <section className="panel security-services">
            <h2>函数与巡检</h2>
            <div className="security-services__grid">
              <div>
                <h3>Lambda</h3>
                <p className="muted">{overview.lambda.functionName}</p>
                <p>
                  调用 {formatNumber(overview.lambda.invocations)} · 错误{' '}
                  {formatNumber(overview.lambda.errors)}（
                  {formatPercent(overview.lambda.errorRate)}）
                </p>
              </div>
              <div>
                <h3>Synthetics Canary</h3>
                <p className="muted">{overview.canary.name}</p>
                <p>
                  成功率 {overview.canary.successPercent}% · 状态：
                  {canaryStatusLabel(overview.canary.status)}
                </p>
              </div>
            </div>
          </section>

          <section className="panel security-blacklist">
            <div className="profiles-panel__header">
              <div>
                <h2>业务黑名单管理</h2>
                <p className="muted">
                  当前来源：{blacklist?.source === 'waf' ? 'WAF IPSet' : '内存回退'} · 共{' '}
                  {blacklist?.items.length ?? 0} 条
                </p>
              </div>
            </div>

            <div className="security-blacklist__form">
              <div className="security-field">
                <label htmlFor="blacklist-ip">IP 或 CIDR</label>
                <input
                  id="blacklist-ip"
                  name="blacklist-ip"
                  value={ipInput}
                  onChange={(event) => setIpInput(event.target.value)}
                  placeholder="例如 203.0.113.10 或 203.0.113.0/24"
                />
              </div>
              <div className="security-field">
                <label htmlFor="blacklist-reason">原因（可选）</label>
                <input
                  id="blacklist-reason"
                  name="blacklist-reason"
                  value={reasonInput}
                  onChange={(event) => setReasonInput(event.target.value)}
                  placeholder="例如 暴力探测"
                />
              </div>
              <div className="security-blacklist__actions">
                <button
                  type="button"
                  className="button button--danger"
                  disabled={submitting !== null}
                  onClick={() => void handleSubmit('block')}
                >
                  {submitting === 'block' ? '提交中...' : '拉黑'}
                </button>
                <button
                  type="button"
                  className="button button--ghost"
                  disabled={submitting !== null}
                  onClick={() => void handleSubmit('unblock')}
                >
                  {submitting === 'unblock' ? '提交中...' : '移出'}
                </button>
              </div>
            </div>

            {formError ? (
              <p className="form-error" role="alert">
                {formError}
              </p>
            ) : null}
            {notice ? (
              <p className="toast toast--success" role="status">
                {notice}
              </p>
            ) : null}

            {blacklist && blacklist.items.length > 0 ? (
              <ul className="security-blacklist__list" aria-label="业务黑名单条目">
                {blacklist.items.map((item) => (
                  <li key={item.ip} className="security-blacklist__item">
                    <span>{item.ip}</span>
                    <span className="muted">{item.reason ?? '仅 IP'}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted security-blacklist__empty">暂无业务黑名单记录。</p>
            )}
          </section>
        </div>
      ) : null}
    </main>
  );
}
