import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadApiBaseUrl(): Promise<string> {
  vi.resetModules();
  const module = await import('@/lib/api');
  return module.API_BASE_URL;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('API_BASE_URL 默认值与覆盖', () => {
  it('生产构建未显式配置时默认同源 /api', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', '');
    await expect(loadApiBaseUrl()).resolves.toBe('/api');
  });

  it('本地开发默认连接 localhost:3000', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', '');
    await expect(loadApiBaseUrl()).resolves.toBe('http://localhost:3000');
  });

  it('显式配置优先并去除末尾斜杠', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://api.example.com///');
    await expect(loadApiBaseUrl()).resolves.toBe('https://api.example.com');
  });
});
