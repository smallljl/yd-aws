import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

const base = 'D:\\AndroidBuildTools';
const jdk = win32.join(base, 'jdk-17.0.2');
const gradle = win32.join(base, 'gradle-8.9');
const sdk = win32.join(base, 'sdk');
const cache = win32.join(base, 'gradle-cache');

// 只使用已安装的整套工具链，避免仅有空目录时误判为可用。
const required = [
  win32.join(jdk, 'bin', 'java.exe'),
  win32.join(jdk, 'bin', 'javac.exe'),
  win32.join(gradle, 'bin', 'gradle.bat'),
  win32.join(sdk, 'platforms', 'android-35', 'android.jar'),
  win32.join(sdk, 'build-tools', '35.0.0', 'aapt2.exe'),
  win32.join(cache, 'caches', 'modules-2'),
];

export function androidCheckEnv(
  env = process.env,
  platform = process.platform,
  exists = existsSync,
) {
  if (platform !== 'win32' || !required.every(file => exists(file))) return env;

  // Windows 环境变量名不区分大小写。复制后再补全，避免影响其他检查和当前进程。
  const configured = new Map(Object.entries(env).map(([key, value]) => [key.toUpperCase(), value]));
  const dirs = (configured.get('PATH') ?? '').split(';').filter(Boolean);
  const onPath = name => dirs.some(dir => exists(win32.join(dir, name)));
  const result = { ...env };
  if (!configured.has('JAVA_HOME') && !onPath('java.exe')) result.JAVA_HOME = jdk;
  if (!configured.has('ANDROID_HOME') && !configured.has('ANDROID_SDK_ROOT')) {
    result.ANDROID_HOME = sdk;
  }
  if (!configured.has('GRADLE_HOME') && !configured.has('GRADLE_BIN') &&
      !onPath('gradle.bat') && !onPath('gradle.cmd')) {
    result.GRADLE_HOME = gradle;
    if (!configured.has('GRADLE_USER_HOME')) result.GRADLE_USER_HOME = cache;
  }
  return result;
}
