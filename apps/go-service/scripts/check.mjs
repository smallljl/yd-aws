// Go 服务组合检查：gofmt -> go vet -> go test -> go build，任一失败立即退出非零。
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function run(label, command, args) {
  console.log(`\n[go-service] ${label}`);
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[go-service] ${label} 失败，退出码 ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

const fmt = spawnSync('gofmt', ['-l', '.'], {
  cwd: root,
  encoding: 'utf8',
  windowsHide: true,
});
if (fmt.error) {
  console.error(fmt.error.message);
  process.exit(1);
}
if (fmt.stdout.trim()) {
  console.error('[go-service] gofmt 未格式化文件:');
  console.error(fmt.stdout.trim());
  process.exit(1);
}
console.log('[go-service] gofmt 通过');

run('go vet', 'go', ['vet', './...']);
run('go test', 'go', ['test', './...']);
run('go build', 'go', ['build', './...']);
console.log('\n[go-service] 全部检查通过');
