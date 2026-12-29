# security-lab 设计

## 目录

| 路径 | 说明 |
| --- | --- |
| `infra/load-test/load-test.mjs` | 无依赖 QPS 压测 CLI + `runLoadTest` 导出 |
| `infra/load-test/load-test.test.mjs` | 本地 HTTP 服务自检（node --test） |
| `infra/security-lab/probe.mjs` | WAF/Shield 演练探针 CLI + `runProbe` 导出 |
| `infra/security-lab/probe.test.mjs` | 模拟 WAF 拦截与 canary 加白路径测试 |
| `infra/security-lab/runbook.md` | EC2 压测与 Kali/Shield 学习手册（控制浏览器操作） |
| `infra/security-lab/scripts/check.mjs` | 运行两个测试文件并检查 CLI `--help` 可加载 |

## 压测脚本

- 使用固定并发 worker 循环在 `duration` 内持续发请求；记录每条请求耗时（performance.now）与状态码；
  退出时计算 QPS（总请求 / 实际耗时秒）、成功率（2xx/3xx 占比）、延迟分位数与状态计数，打印可读摘要并可选 `--json`。
- CLI 参数解析失败、URL 非法、并发或时长非正数时打印错误并退出 2；收到 SIGINT 时提前汇总输出。
- 用于自有站点 QPS/限流验证，搭配 `infra/security-lab/runbook.md` 的低成本 EC2 步骤，不自动创建 AWS 资源。

## 演练探针

- 载荷以编码形式放入 `/api/profiles?q=<payload>` 等无害查询参数（只读 GET），不发送破坏性请求；
  用例：`sqli`（`' OR '1'='1`）、`xss`（`<script>alert(1)</script>`）、`traversal`（`../../etc/passwd`）、
  `long-query`（超长参数）、可选 `burst`（`--burst` 次快速请求验证 429/403）。
- 每个请求可附加 `x-yd-canary-token`；若加白规则生效，同一载荷返回非 403 视为白名单命中（`allowlisted: true`），
  用于验证 WAF AllowCanary 规则。`runProbe({ baseUrl, canaryToken, burst })` 返回 `{ cases, summary }`。
- 不实现漏洞利用、绕过或对外攻击功能；手册明确合法授权范围与 AWS Shield 学习路径。
