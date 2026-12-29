import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SecurityDashboard } from '@/components/security-dashboard';
import * as api from '@/lib/api';
import type { BlacklistResponse, SecurityOverview } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  getSecurityOverview: vi.fn(),
  listBlacklist: vi.fn(),
  updateBlacklist: vi.fn(),
  setAdminKey: vi.fn(),
}));

const apiMock = {
  getSecurityOverview: vi.mocked(api.getSecurityOverview),
  listBlacklist: vi.mocked(api.listBlacklist),
  updateBlacklist: vi.mocked(api.updateBlacklist),
  setAdminKey: vi.mocked(api.setAdminKey),
};

const overview: SecurityOverview = {
  generatedAt: '2026-03-01T00:00:00.000Z',
  windowHours: 24,
  source: 'demo',
  waf: {
    webAclName: 'yd-test-waf',
    allowedRequests: 1200,
    blockedRequests: 300,
    blockRate: 0.2,
    topBlockedRules: [
      { ruleName: 'BusinessBlacklist', blockedRequests: 120 },
      { ruleName: 'AWSManagedRulesSQLiRuleSet', blockedRequests: 60 },
    ],
  },
  lambda: {
    functionName: 'yd-test-fn',
    invocations: 500,
    errors: 5,
    errorRate: 0.01,
  },
  canary: {
    name: 'yd-test-canary',
    successPercent: 99.2,
    status: 'healthy',
  },
  blacklist: {
    source: 'memory',
    count: 1,
  },
};

const blacklist: BlacklistResponse = {
  source: 'memory',
  items: [{ ip: '203.0.113.10/32', reason: '扫描' }],
};

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  apiMock.getSecurityOverview.mockResolvedValue(overview);
  apiMock.listBlacklist.mockResolvedValue(blacklist);
});

describe('安全运营看板', () => {
  it('加载并展示 WAF/Lambda/Canary 指标、规则排行与业务黑名单', async () => {
    render(<SecurityDashboard />);
    expect(screen.getByText('正在加载安全运营数据...')).toBeInTheDocument();

    expect(await screen.findByText('演示数据')).toBeInTheDocument();
    expect(screen.getByText(/当前展示演示数据/)).toBeInTheDocument();
    expect(screen.getByText('yd-test-waf')).toBeInTheDocument();
    expect(screen.getByText('1,200')).toBeInTheDocument();
    expect(screen.getByText('拦截率 20.00%')).toBeInTheDocument();
    expect(screen.getByText('BusinessBlacklist')).toBeInTheDocument();
    expect(screen.getByText('AWSManagedRulesSQLiRuleSet')).toBeInTheDocument();
    expect(screen.getByText('99.2%')).toBeInTheDocument();
    expect(screen.getAllByText(/健康/).length).toBeGreaterThan(0);
    expect(screen.getByText('203.0.113.10/32')).toBeInTheDocument();
    expect(screen.getByText('扫描')).toBeInTheDocument();
    expect(apiMock.getSecurityOverview).toHaveBeenCalledTimes(1);
    expect(apiMock.listBlacklist).toHaveBeenCalledTimes(1);
  });

  it('加载失败展示错误并可重试', async () => {
    const user = userEvent.setup();
    apiMock.getSecurityOverview.mockRejectedValueOnce(new Error('安全运营指标暂不可用'));
    render(<SecurityDashboard />);

    expect(await screen.findByText('安全运营指标暂不可用')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByText('演示数据')).toBeInTheDocument();
    expect(apiMock.getSecurityOverview).toHaveBeenCalledTimes(2);
  });

  it('刷新按钮重新加载指标与黑名单', async () => {
    const user = userEvent.setup();
    render(<SecurityDashboard />);
    await screen.findByText('演示数据');

    await user.click(screen.getByRole('button', { name: '刷新' }));
    await waitFor(() => {
      expect(apiMock.getSecurityOverview).toHaveBeenCalledTimes(2);
      expect(apiMock.listBlacklist).toHaveBeenCalledTimes(2);
    });
  });

  it('校验黑名单输入并通过 X-Admin-Key 提交拉黑与移出', async () => {
    const user = userEvent.setup();
    render(<SecurityDashboard />);
    await screen.findByText('演示数据');

    await user.click(screen.getByRole('button', { name: '拉黑' }));
    expect(screen.getByText('请输入 IP 或 CIDR')).toBeInTheDocument();
    expect(apiMock.updateBlacklist).not.toHaveBeenCalled();

    const ipInput = screen.getByLabelText('IP 或 CIDR');
    const reasonInput = screen.getByLabelText('原因（可选）');
    await user.type(ipInput, ' 203.0.113.20 ');
    await user.type(reasonInput, ' 暴力探测 ');
    apiMock.updateBlacklist.mockResolvedValueOnce({
      accepted: true,
      mode: 'memory',
      entry: {
        ip: '203.0.113.20/32',
        action: 'block',
        reason: '暴力探测',
        requestedAt: '2026-03-01T00:00:00.000Z',
      },
    });
    apiMock.listBlacklist.mockResolvedValueOnce({
      source: 'memory',
      items: [
        ...blacklist.items,
        { ip: '203.0.113.20/32', reason: '暴力探测' },
      ],
    });
    await user.click(screen.getByRole('button', { name: '拉黑' }));

    expect(apiMock.updateBlacklist).toHaveBeenCalledWith('203.0.113.20', 'block', '暴力探测');
    expect(await screen.findByText('已提交拉黑 203.0.113.20/32')).toBeInTheDocument();
    expect(await screen.findByText('203.0.113.20/32')).toBeInTheDocument();
    await waitFor(() => {
      expect(apiMock.getSecurityOverview).toHaveBeenCalledTimes(2);
    });
    expect(ipInput).toHaveValue('');

    await user.type(screen.getByLabelText('IP 或 CIDR'), '203.0.113.20/32');
    apiMock.updateBlacklist.mockResolvedValueOnce({
      accepted: true,
      mode: 'memory',
      entry: {
        ip: '203.0.113.20/32',
        action: 'unblock',
        requestedAt: '2026-03-01T00:00:00.000Z',
      },
    });
    apiMock.listBlacklist.mockResolvedValueOnce(blacklist);
    await user.click(screen.getByRole('button', { name: '移出' }));
    expect(apiMock.updateBlacklist).toHaveBeenLastCalledWith(
      '203.0.113.20/32',
      'unblock',
      undefined,
    );
  });

  it('eventbridge 模式延迟消费时轮询等待目标 IP 生效再展示结果', async () => {
    const user = userEvent.setup();
    render(<SecurityDashboard />);
    await screen.findByText('演示数据');

    const delayedItem = { ip: '203.0.113.30/32', reason: '延迟生效' };
    apiMock.updateBlacklist.mockResolvedValueOnce({
      accepted: true,
      mode: 'eventbridge',
      entry: {
        ip: '203.0.113.30/32',
        action: 'block',
        reason: '延迟生效',
        requestedAt: '2026-03-01T00:00:00.000Z',
      },
    });
    // 首次轮询仍是旧列表，第二次轮询才出现目标 IP
    apiMock.listBlacklist.mockResolvedValueOnce(blacklist);
    apiMock.listBlacklist.mockResolvedValueOnce({
      source: 'memory',
      items: [...blacklist.items, delayedItem],
    });

    await user.type(screen.getByLabelText('IP 或 CIDR'), '203.0.113.30');
    await user.type(screen.getByLabelText('原因（可选）'), '延迟生效');
    await user.click(screen.getByRole('button', { name: '拉黑' }));

    expect(await screen.findByText(/等待 WAF 生效/)).toBeInTheDocument();
    expect(await screen.findByText('203.0.113.30/32')).toBeInTheDocument();
    expect(await screen.findByText('已提交拉黑 203.0.113.30/32')).toBeInTheDocument();
    expect(apiMock.listBlacklist).toHaveBeenCalledTimes(3);
    expect(apiMock.getSecurityOverview).toHaveBeenCalledTimes(2);
  });

  it('提交失败展示后端错误信息，写入密钥同步到 sessionStorage', async () => {
    const user = userEvent.setup();
    render(<SecurityDashboard />);
    await screen.findByText('演示数据');

    const keyInput = screen.getByLabelText('写入密钥');
    await user.type(keyInput, 'admin-key');
    expect(apiMock.setAdminKey).toHaveBeenLastCalledWith('admin-key');
    expect(window.sessionStorage.getItem('yd-admin-key')).toBe('admin-key');

    await user.type(screen.getByLabelText('IP 或 CIDR'), 'bad-ip');
    apiMock.updateBlacklist.mockRejectedValueOnce(new Error('ip 必须为 IPv4 地址'));
    await user.click(screen.getByRole('button', { name: '拉黑' }));
    expect(await screen.findByText('ip 必须为 IPv4 地址')).toBeInTheDocument();
  });
});
