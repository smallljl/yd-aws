# security-lab 验收要求

模块：提供可复用的 QPS 压测脚本、WAF/Shield 演练探针与学习手册，覆盖任务.md 末尾第 1、2 条。
所有演练只允许针对本人拥有或已获授权的站点，脚本不包含攻击代码或外部目标。

## AC-LAB-01 QPS 压测脚本

- `infra/load-test/load-test.mjs`（Node 20+，无第三方依赖）：支持 `--url`、`--concurrency`、`--duration`
  （秒）、`--method`、`--header`，基于 `node:http/https` 在持续时间内并发请求，输出总请求数、QPS、
  成功率、P50/P95/P99 延迟与状态码分布；参数非法退出非零；导出 `runLoadTest` 供测试。
- `infra/load-test/load-test.test.mjs` 用本地临时 HTTP 服务自检并发请求、QPS、状态分布与参数校验。

## AC-LAB-02 WAF/Shield 演练探针与 Kali 手册

- `infra/security-lab/probe.mjs`：向授权目标发送 OWASP 典型检测载荷（SQLi、XSS、路径穿越、超长/异常请求）
  与可选限流突发，并支持 `--canary-token` 携带 `x-yd-canary-token` 验证 WAF 加白规则；输出每条用例状态码与是否被拦截
  （403/429 视为拦截），导出 `runProbe`；`probe.test.mjs` 用本地模拟 WAF 验证拦截判定与加白路径。
- `infra/security-lab/runbook.md`：内容包括
  1) 控制浏览器创建低成本 EC2 并运行 QPS 压测、观察 WAF 限流/CloudWatch 指标、结束后终止实例的步骤；
  2) Kali 工具（whatweb/nikto/nmap/sqlmap/curl/ab 等）对自有站点的授权演练流程、OWASP 10 与 AWS 托管规则对应关系、
     Shield Standard 与 Shield Advanced 能力/限制、CloudWatch 与 WAF 采样查看与“AWS 加白”验证；明确禁止未授权测试。

## AC-LAB-03 校验接入

- `ci/check-all.mjs` 增加安全工具检查步骤（运行两份 Node 测试并校验脚本可加载）；
- `ci/check-infra.mjs` 校验压测/演练脚本、手册与架构文档关键词；`node ci/check-all.mjs --skip-android` 通过。
