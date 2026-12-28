import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomePage from '@/app/page';
import * as api from '@/lib/api';
import type { GitHubProfile, Profile } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  searchGithubUser: vi.fn(),
  addProfile: vi.fn(),
  listProfiles: vi.fn(),
  updateProfile: vi.fn(),
  deleteProfile: vi.fn(),
}));

const apiMock = {
  searchGithubUser: vi.mocked(api.searchGithubUser),
  addProfile: vi.mocked(api.addProfile),
  listProfiles: vi.mocked(api.listProfiles),
  updateProfile: vi.mocked(api.updateProfile),
  deleteProfile: vi.mocked(api.deleteProfile),
};

const githubProfile: GitHubProfile = {
  username: 'octocat',
  githubId: 583231,
  avatarUrl: 'https://avatars.githubusercontent.com/u/583231?v=4',
  htmlUrl: 'https://github.com/octocat',
  name: 'The Octocat',
  company: '@github',
  blog: 'https://github.blog',
  location: 'San Francisco',
  email: null,
  bio: 'GitHub 吉祥物',
  twitterUsername: null,
  publicRepos: 8,
  followers: 15000,
  following: 9,
  githubCreatedAt: '2011-01-25T18:44:36Z',
};

const octocatProfile: Profile = {
  ...githubProfile,
  note: '重点候选人',
  tags: ['核心', '开源'],
  addedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

const hubotProfile: Profile = {
  ...octocatProfile,
  username: 'hubot',
  githubId: 2,
  name: 'Hubot',
  htmlUrl: 'https://github.com/hubot',
  bio: '自动化机器人',
  note: '',
  tags: ['机器人'],
  followers: 3200,
};

function octocatCard(): HTMLElement {
  return screen.getByRole('article', { name: '@octocat 的资料' });
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.listProfiles.mockResolvedValue([]);
});

describe('人员列表加载状态', () => {
  it('展示已保存人员信息', async () => {
    apiMock.listProfiles.mockResolvedValue([octocatProfile]);
    render(<HomePage />);

    expect(await screen.findByRole('article', { name: '@octocat 的资料' })).toBeInTheDocument();
    const card = octocatCard();
    expect(within(card).getByText('The Octocat')).toBeInTheDocument();
    expect(within(card).getByText('@octocat')).toBeInTheDocument();
    expect(within(card).getByText('GitHub 吉祥物')).toBeInTheDocument();
    expect(within(card).getByText('核心')).toBeInTheDocument();
    expect(within(card).getByText('重点候选人')).toBeInTheDocument();
    expect(within(card).getByText(/粉丝 15,000/)).toBeInTheDocument();
    expect(screen.getByText('共 1 人')).toBeInTheDocument();
  });

  it('空列表展示提示文案', async () => {
    render(<HomePage />);
    expect(
      await screen.findByText(/还没有人员信息，请在上方搜索 GitHub 用户名并添加到数据库/),
    ).toBeInTheDocument();
  });

  it('加载失败展示错误并可重试', async () => {
    const user = userEvent.setup();
    apiMock.listProfiles.mockRejectedValueOnce(new Error('加载人员列表失败，请稍后重试'));
    render(<HomePage />);

    expect(await screen.findByText('加载人员列表失败，请稍后重试')).toBeInTheDocument();
    apiMock.listProfiles.mockResolvedValueOnce([octocatProfile]);
    await user.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByRole('article', { name: '@octocat 的资料' })).toBeInTheDocument();
    expect(apiMock.listProfiles).toHaveBeenCalledTimes(2);
  });
});

describe('搜索与添加', () => {
  it('校验用户名输入并在搜索成功后展示预览，添加后更新列表', async () => {
    const user = userEvent.setup();
    render(<HomePage />);
    await screen.findByText(/还没有人员信息/);

    const input = screen.getByLabelText('GitHub 用户名');
    const searchButton = screen.getByRole('button', { name: '搜索' });

    await user.click(searchButton);
    expect(screen.getByRole('alert')).toHaveTextContent('请输入 GitHub 用户名');

    await user.type(input, '-bad');
    await user.click(searchButton);
    expect(screen.getByRole('alert')).toHaveTextContent(/用户名只能包含字母、数字和单个连字符/);
    expect(apiMock.searchGithubUser).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, '  octocat ');
    apiMock.searchGithubUser.mockResolvedValueOnce(githubProfile);
    await user.click(searchButton);

    expect(apiMock.searchGithubUser).toHaveBeenCalledWith('octocat');
    expect(await screen.findByLabelText('搜索结果预览')).toBeInTheDocument();
    expect(screen.getByText('The Octocat')).toBeInTheDocument();
    expect(screen.getByText('@github')).toBeInTheDocument();

    apiMock.addProfile.mockResolvedValueOnce({ profile: octocatProfile, created: true });
    await user.click(screen.getByRole('button', { name: '添加到数据库' }));

    expect(apiMock.addProfile).toHaveBeenCalledWith('octocat');
    expect(await screen.findByText('已将 @octocat 加入数据库')).toBeInTheDocument();
    expect(await screen.findByRole('article', { name: '@octocat 的资料' })).toBeInTheDocument();
    expect(screen.getByText('共 1 人')).toBeInTheDocument();
  });

  it('重复添加时更新资料并保留后端返回的本地字段', async () => {
    const user = userEvent.setup();
    apiMock.listProfiles.mockResolvedValue([octocatProfile]);
    apiMock.searchGithubUser.mockResolvedValue(githubProfile);
    apiMock.addProfile.mockResolvedValue({
      profile: { ...octocatProfile, followers: 16000 },
      created: false,
    });
    render(<HomePage />);
    await screen.findByRole('article', { name: '@octocat 的资料' });

    await user.type(screen.getByLabelText('GitHub 用户名'), 'octocat');
    await user.click(screen.getByRole('button', { name: '搜索' }));
    await screen.findByLabelText('搜索结果预览');
    await user.click(screen.getByRole('button', { name: '添加到数据库' }));

    expect(await screen.findByText('已更新 @octocat 的 GitHub 资料')).toBeInTheDocument();
    expect(screen.getAllByRole('article', { name: '@octocat 的资料' })).toHaveLength(1);
    expect(within(octocatCard()).getByText(/粉丝 16,000/)).toBeInTheDocument();
  });

  it('搜索失败与添加失败展示错误信息', async () => {
    const user = userEvent.setup();
    render(<HomePage />);
    await screen.findByText(/还没有人员信息/);

    apiMock.searchGithubUser.mockRejectedValueOnce(new Error('未找到该 GitHub 用户'));
    await user.type(screen.getByLabelText('GitHub 用户名'), 'nobody');
    await user.click(screen.getByRole('button', { name: '搜索' }));
    expect(await screen.findByText('未找到该 GitHub 用户')).toBeInTheDocument();

    apiMock.searchGithubUser.mockResolvedValueOnce(githubProfile);
    await user.click(screen.getByRole('button', { name: '搜索' }));
    await screen.findByLabelText('搜索结果预览');
    apiMock.addProfile.mockRejectedValueOnce(new Error('GitHub 接口请求过于频繁，请稍后重试'));
    await user.click(screen.getByRole('button', { name: '添加到数据库' }));
    expect(await screen.findByText('GitHub 接口请求过于频繁，请稍后重试')).toBeInTheDocument();
  });
});

describe('列表筛选', () => {
  it('按用户名、昵称与标签筛选并展示无匹配提示', async () => {
    const user = userEvent.setup();
    apiMock.listProfiles.mockResolvedValue([octocatProfile, hubotProfile]);
    render(<HomePage />);
    await screen.findByRole('article', { name: '@hubot 的资料' });

    const filter = screen.getByLabelText('筛选人员');
    await user.type(filter, '机器人');
    expect(screen.queryByRole('article', { name: '@octocat 的资料' })).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: '@hubot 的资料' })).toBeInTheDocument();

    await user.clear(filter);
    await user.type(filter, 'THE OCTO');
    expect(screen.getByRole('article', { name: '@octocat 的资料' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: '@hubot 的资料' })).not.toBeInTheDocument();

    await user.clear(filter);
    await user.type(filter, '不存在');
    expect(screen.getByText(/没有匹配“不存在”的人员/)).toBeInTheDocument();
  });
});

describe('编辑备注与标签', () => {
  it('保存成功后关闭对话框并更新卡片', async () => {
    const user = userEvent.setup();
    apiMock.listProfiles.mockResolvedValue([octocatProfile]);
    apiMock.updateProfile.mockResolvedValue({
      ...octocatProfile,
      note: '新备注',
      tags: ['前端', '核心'],
    });
    render(<HomePage />);
    await screen.findByRole('article', { name: '@octocat 的资料' });

    await user.click(within(octocatCard()).getByRole('button', { name: '编辑' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByText('编辑 @octocat')).toBeInTheDocument();

    const noteInput = within(dialog).getByLabelText('备注');
    expect(noteInput).toHaveValue('重点候选人');
    await user.clear(noteInput);
    await user.type(noteInput, '  新备注  ');
    const tagsInput = within(dialog).getByLabelText('标签');
    await user.clear(tagsInput);
    await user.type(tagsInput, '前端, 核心，前端');
    await user.click(within(dialog).getByRole('button', { name: '保存' }));

    expect(apiMock.updateProfile).toHaveBeenCalledWith('octocat', {
      note: '新备注',
      tags: ['前端', '核心'],
    });
    expect(await screen.findByText('已保存 @octocat 的修改')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const card = octocatCard();
    expect(within(card).getByText('新备注')).toBeInTheDocument();
    expect(within(card).getByText('前端')).toBeInTheDocument();
  });

  it('取消编辑不调用接口', async () => {
    const user = userEvent.setup();
    apiMock.listProfiles.mockResolvedValue([octocatProfile]);
    render(<HomePage />);
    await screen.findByRole('article', { name: '@octocat 的资料' });

    await user.click(within(octocatCard()).getByRole('button', { name: '编辑' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(apiMock.updateProfile).not.toHaveBeenCalled();
    expect(within(octocatCard()).getByText('重点候选人')).toBeInTheDocument();
  });

  it('前端校验超长备注并展示保存失败错误', async () => {
    const user = userEvent.setup();
    apiMock.listProfiles.mockResolvedValue([octocatProfile]);
    render(<HomePage />);
    await screen.findByRole('article', { name: '@octocat 的资料' });

    await user.click(within(octocatCard()).getByRole('button', { name: '编辑' }));
    const dialog = screen.getByRole('dialog');
    const noteInput = within(dialog).getByLabelText('备注');
    await user.clear(noteInput);
    await user.click(noteInput);
    await user.paste('x'.repeat(501));
    await user.click(within(dialog).getByRole('button', { name: '保存' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent('备注不能超过 500 个字符');
    expect(apiMock.updateProfile).not.toHaveBeenCalled();

    await user.clear(noteInput);
    await user.type(noteInput, '合法备注');
    apiMock.updateProfile.mockRejectedValueOnce(new Error('保存失败，请稍后重试'));
    await user.click(within(dialog).getByRole('button', { name: '保存' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('保存失败，请稍后重试');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('删除确认', () => {
  it('取消删除不调用接口，确认后移除卡片', async () => {
    const user = userEvent.setup();
    apiMock.listProfiles.mockResolvedValue([octocatProfile, hubotProfile]);
    apiMock.deleteProfile.mockResolvedValue(undefined);
    render(<HomePage />);
    await screen.findByRole('article', { name: '@octocat 的资料' });

    await user.click(within(octocatCard()).getByRole('button', { name: '删除' }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('删除 @octocat？')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(apiMock.deleteProfile).not.toHaveBeenCalled();
    expect(octocatCard()).toBeInTheDocument();

    await user.click(within(octocatCard()).getByRole('button', { name: '删除' }));
    dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '确认删除' }));

    expect(apiMock.deleteProfile).toHaveBeenCalledWith('octocat');
    await waitFor(() => {
      expect(screen.queryByRole('article', { name: '@octocat 的资料' })).not.toBeInTheDocument();
    });
    expect(screen.getByText('已删除 @octocat')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: '@hubot 的资料' })).toBeInTheDocument();
  });

  it('删除失败时保留记录并展示错误', async () => {
    const user = userEvent.setup();
    apiMock.listProfiles.mockResolvedValue([octocatProfile]);
    apiMock.deleteProfile.mockRejectedValue(new Error('删除失败，请稍后重试'));
    render(<HomePage />);
    await screen.findByRole('article', { name: '@octocat 的资料' });

    await user.click(within(octocatCard()).getByRole('button', { name: '删除' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '确认删除' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('删除失败，请稍后重试');
    expect(octocatCard()).toBeInTheDocument();
  });
});
