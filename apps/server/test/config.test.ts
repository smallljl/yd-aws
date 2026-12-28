import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../src/config.ts';

test('loadConfig 提供设计默认值', () => {
  assert.deepEqual(loadConfig({}), {
    port: 3000,
    dbHost: undefined,
    dbPort: 5432,
    dbName: 'github_profiles',
    dbUser: 'postgres',
    dbPassword: '',
    dbSsl: true,
    dbSslCa: undefined,
    allowMemoryStore: false,
    goServiceUrl: undefined,
    githubToken: undefined,
    githubApiBaseUrl: 'https://api.github.com',
    corsOrigin: '*',
    writeKey: undefined,
  });
});

test('loadConfig 读取覆盖值并校验非法端口', () => {
  const config = loadConfig({
    PORT: '4000',
    DB_HOST: 'db.example.internal',
    DB_PORT: '6543',
    DB_NAME: 'profiles',
    DB_USER: 'app',
    DB_PASSWORD: 'pw',
    DB_SSL: 'false',
    DB_SSL_CA: '-----FAKE CA-----',
    ALLOW_MEMORY_STORE: 'true',
    GO_SERVICE_URL: 'http://internal-alb.example.internal///',
    GITHUB_TOKEN: 'token',
    GITHUB_API_BASE_URL: 'https://github.example.test///',
    CORS_ORIGIN: 'https://app.example.test',
    ADMIN_API_KEY: 'k1',
  });
  assert.equal(config.port, 4000);
  assert.equal(config.dbHost, 'db.example.internal');
  assert.equal(config.dbPort, 6543);
  assert.equal(config.dbName, 'profiles');
  assert.equal(config.dbUser, 'app');
  assert.equal(config.dbPassword, 'pw');
  assert.equal(config.dbSsl, false);
  assert.equal(config.dbSslCa, '-----FAKE CA-----');
  assert.equal(config.allowMemoryStore, true);
  assert.equal(config.goServiceUrl, 'http://internal-alb.example.internal');
  assert.equal(config.githubToken, 'token');
  assert.equal(config.githubApiBaseUrl, 'https://github.example.test');
  assert.equal(config.corsOrigin, 'https://app.example.test');
  assert.equal(config.writeKey, 'k1');

  assert.equal(loadConfig({ PORT: 'abc' }).port, 3000);
  assert.equal(loadConfig({ PORT: '70000' }).port, 3000);
  assert.equal(loadConfig({ DB_PORT: '0' }).dbPort, 5432);
});
