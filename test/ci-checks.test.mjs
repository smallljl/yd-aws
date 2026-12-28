import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { androidCheckEnv } from '../ci/android-env.mjs';
import { checkCommand, readCheckPolicy, requiredCheck } from '../scripts/check-policy.mjs';

test('本仓按批选择检查，交付时禁止跳过 Android 或用其他命令替代审计', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const state = {
    status: 'running', checkPolicy: readCheckPolicy(root), node: '06-batch-qa', delivery: {},
  };
  assert.equal(requiredCheck(state), undefined);
  checkCommand(state, 'batch', ['node', 'apps/server/scripts/check.mjs']);
  state.node = '08-regression';
  assert.equal(requiredCheck(state), undefined);
  checkCommand(state, 'regression', ['node', 'apps/app-view/scripts/check.mjs']);
  state.node = '10-deliver';
  const full = ['node', 'ci/check-all.mjs'];
  assert.deepEqual(requiredCheck(state), { phase: 'full', command: full });
  assert.throws(() => checkCommand(state, 'full', [...full, '--skip-android']), /本次未执行/);
  checkCommand(state, 'full', full);
  state.delivery = { full: {}, review: {} };
  const audit = ['node', 'ci/check-audit.mjs'];
  assert.deepEqual(requiredCheck(state), { phase: 'audit', command: audit });
  assert.throws(() => checkCommand(state, 'audit', full), /本次未执行/);
  checkCommand(state, 'audit', audit);
});

const base = 'D:\\AndroidBuildTools';
const installed = {
  JAVA_HOME: win32.join(base, 'jdk-17.0.2'),
  GRADLE_HOME: win32.join(base, 'gradle-8.9'),
  ANDROID_HOME: win32.join(base, 'sdk'),
  GRADLE_USER_HOME: win32.join(base, 'gradle-cache'),
};
const exists = file => file.startsWith(base + '\\');

test('cmd 参数被改写为盘符时，在启动交互式提示符之前拦截', () => {
  for (const args of [
    ['cmd.exe', 'D:/', 'S:/', 'C:/', 'gradle.bat test'],
    ['cmd', '/K', 'echo', '/c', 'gradle.bat test'],
    ['C:\\Windows\\System32\\CMD.EXE', '/d', '/s', '/c', '  '],
  ]) {
    assert.throws(() => checkCommand({}, 'batch', args), /有效的 \/c.*本次未执行/);
  }
  checkCommand({}, 'batch', ['cmd.exe', '/d', '/s', '/C', 'gradle.bat test']);
  checkCommand({}, 'regression', ['node', 'ci/check-all.mjs']);
});

test('Windows 完整工具链仅补入 Android 子进程，不改动原环境', () => {
  const env = Object.freeze({ Path: 'C:\\bin', CI: 'true' });
  assert.deepEqual(androidCheckEnv(env, 'win32', exists), { ...env, ...installed });
  assert.equal(androidCheckEnv(env, 'linux', () => assert.fail('不应探测 D 盘')), env);
  for (const missing of ['javac.exe', 'gradle.bat', 'android.jar', 'aapt2.exe', 'modules-2']) {
    const incomplete = file => exists(file) && !file.endsWith(missing);
    assert.deepEqual(androidCheckEnv(env, 'win32', incomplete), env, missing);
  }
});

test('已有 JDK、Gradle、SDK 和缓存配置优先，包括 PATH 和替代变量', () => {
  const env = {
    java_home: 'E:\\jdk',
    GRADLE_BIN: 'E:\\gradle.cmd',
    ANDROID_SDK_ROOT: 'E:\\sdk',
    GRADLE_USER_HOME: 'E:\\cache',
  };
  assert.deepEqual(androidCheckEnv(env, 'win32', exists), env);
  const custom = { Path: 'C:\\bin;E:\\tools', ANDROID_HOME: 'E:\\sdk' };
  const binaries = ['E:\\tools\\java.exe', 'E:\\tools\\gradle.cmd'];
  const tools = file => exists(file) || binaries.includes(file);
  assert.deepEqual(androidCheckEnv(custom, 'win32', tools), custom);
  const cache = { GRADLE_USER_HOME: env.GRADLE_USER_HOME };
  assert.deepEqual(androidCheckEnv(cache, 'win32', exists), { ...installed, ...cache });
});

// 在独立 Node 进程中模拟子命令的退出码，只验证编排、参数与输出，不启动实际构建。
function check(args = [], status = 0) {
  const script = `
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    childProcess.spawnSync = () => ({ status: ${status} });
    syncBuiltinESMExports();
    await import('./ci/check-all.mjs');
  `;
  return spawnSync(process.execPath, [
    '--input-type=module', '--eval', script, '--', 'ci/check-all.mjs', ...args,
  ], { cwd: new URL('../', import.meta.url), encoding: 'utf8', windowsHide: true });
}

test('全量入口仅在四项检查都通过时报告全部通过', () => {
  const full = check();
  assert.equal(full.status, 0, full.stderr);
  assert.match(full.stdout, /server check.*app-view check.*android check.*infra check.*全部检查通过/s);
  const partial = check(['--skip-android']);
  assert.equal(partial.status, 0, partial.stderr);
  assert.match(partial.stdout, /server check.*app-view check.*infra check.*部分检查通过.*未覆盖 Android/s);
  assert.doesNotMatch(partial.stdout, /android check|全部检查通过/);
  const failed = check([], 7);
  assert.equal(failed.status, 7, failed.stderr);
  assert.doesNotMatch(failed.stdout, /app-view check|检查通过/);
});

test('未知、混合及重复参数在启动第一项检查前即被拒绝', () => {
  const invalid = [
    ['--skip-andriod'],
    ['--skip-android', 'x'],
    ['--skip-android', '--skip-android'],
  ];
  for (const args of invalid) {
    const result = check(args);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /参数无效/);
    assert.equal(result.stdout, '');
  }
});

test('前后端各自的 npm test 不能替代工作流引擎的测试', () => {
  // 只在子进程的内存副本中删掉引擎检查，保留实际工作区和其他任务。
  const script = `
    import fs from 'node:fs';
    import { basename } from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
    const read = fs.readFileSync;
    fs.readFileSync = (path, options) => {
      const file = read(path, options);
      if (basename(path) !== 'ci.yml' || options !== 'utf8') return file;
      return file.replace(/(  workflow:[\\s\\S]*?)      - run: npm test/, '$1');
    };
    syncBuiltinESMExports();
    await import('./ci/check-infra.mjs');
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8', windowsHide: true,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /workflow 缺少命令 npm test/);
});
