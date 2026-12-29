# 安全演练手册（QPS 压测 / Kali 学习 / AWS Shield 与 WAF）

> 仅用于本人拥有或已获书面授权的站点与账号。禁止对未授权第三方目标进行扫描、压测或攻击。
> 所有 AWS 资源与配置操作默认使用控制浏览器可视化页面完成，不在本地执行 AWS CLI；EC2 浏览器终端内只运行压测/探针命令。
> 演练结束务必删除临时 EC2、清空测试黑名单条目，避免持续计费或误拦截。

## 1. 测自己网站的 QPS（EC2 打爆演练）

### 1.1 本地冒烟

压测 API 与 WAF/后端容量时目标必须用 `/api/profiles`（CloudFront `/api/*` 转发到 API Gateway + WAF + Lambda）；
根路径 `/` 仅命中 CloudFront + S3 静态页面（有缓存，不经过 WAF/Lambda），只代表静态分发能力。

```powershell
node infra/load-test/load-test.mjs --url https://<你的 CloudFront 域名>/api/profiles --concurrency 10 --duration 10
node infra/load-test/load-test.mjs --url https://<你的 CloudFront 域名>/api/profiles --concurrency 200 --duration 60 --json
node infra/load-test/load-test.mjs --url https://<你的 CloudFront 域名>/ --concurrency 50 --duration 10
```

输出包含总请求数、QPS、成功率、状态码分布（403/429 表示被 WAF 拦截/限流）与 P50/P95/P99 延迟。
可使用 `--header "x-yd-canary-token: <加白密钥>"` 对比 API 路径加白后的 QPS 上限（根路径不受 WAF 加白规则影响）。

### 1.2 控制浏览器创建低成本 EC2 作为压测机

1. EC2 控制台 → 启动实例：选 Amazon Linux 2023 或 Ubuntu，实例类型选最低成本 `t3.micro`/`t4g.micro`（免费套餐可用）；
   网络选默认或已有 VPC 的公有子网，启用“自动分配公有 IP”；安全组仅保留出站 443，入站不放行 22（改用 EC2 Instance Connect / Session Manager 浏览器连接）。
2. 实例详情页 → 连接 → EC2 Instance Connect（浏览器内终端），安装 Node.js 20（Amazon Linux：`sudo dnf install -y nodejs`）。
3. 在本地上传脚本：S3 控制台创建临时桶并上传 `infra/load-test/load-test.mjs`，浏览器终端内用 `curl` 从 S3 预签名地址下载或直接粘贴脚本；
   执行 `node load-test.mjs --url https://<你的 CloudFront 域名>/api/profiles --concurrency 200 --duration 60` 压测 API/WAF；
   需要区分静态分发能力时可额外压测根路径 `https://<你的 CloudFront 域名>/`。
4. 梯度加压：并发 50 → 200 → 500 → 1000，观察 QPS、延迟和状态码。当前 WAF 限流为每 IP 2000 请求/5 分钟，
   超过后出现 429/403；“EC2 打爆”时重点区分是应用（API Gateway/Lambda/Aurora）、网络还是 WAF 限流先成为瓶颈，
   根路径结果只代表 CloudFront/S3 静态分发，不代表后端容量。
5. 打开 CloudWatch 控制台 → 指标 → `AWS/WAFV2` 查看 `AllowedRequests`/`BlockedRequests` 与 `AWS/ApiGateway`、`AWS/Lambda` 指标；
   WAF 控制台 → Web ACL → 采样请求可看到被拦截样本。
6. 演练结束：EC2 控制台 → 实例状态 → 终止实例；删除临时 S3 对象/桶，确认不再产生费用。

## 2. Kali 学习 AWS Shield / WAF 防护演练

### 2.1 合法边界与准备

- 只对自有域名（CloudFront 地址或已绑定的自有域名）操作；提前确认账单预算与告警，压测/突发请求从低并发开始。
- 在 Kali 中安装 Node.js 20 后复制 `infra/security-lab/probe.mjs`，或直接从本地对目标执行：

```bash
node probe.mjs --url https://<你的站点域名> --canary-token <生产 CanaryAllowToken> --burst 20
node probe.mjs --url https://<你的站点域名> --json
```

探针只发送只读 GET 查询参数载荷（SQLi/XSS/路径穿越/长查询），不包含漏洞利用或破坏性操作。
输出 `blocked=true` 表示被 WAF 拦截（403/406/429），`error` 统计网络/5xx 失败，`allowed` 仅统计明确成功响应；
`canaryAllowlisted=true` 需要同时满足“无 token 的同一 SQLi 载荷被拦截”和“携带加白请求头后成功放行”，
基线未被拦截时输出 `null` 表示无法确认。

### 2.2 Kali 常用工具与学习任务

| Kali 工具 | 用途 | 对应观察点 |
| --- | --- | --- |
| `whatweb`、`nmap -sV` | 识别站点技术栈与暴露面（仅授权目标、低速率） | CloudFront/CloudWatch 日志与 WAF 计数 |
| `curl -I` / `curl -v` | 验证安全响应头、WAF 403 与错误响应契约 | WAF 采样请求、状态码 |
| `sqlmap -u "https://<域名>/api/profiles?q=1" --batch --level=1 --risk=1` | 学习注入探测流量形态（仅自有站点） | SQLi 托管规则组与 KnownBadInputs 拦截记录 |
| `node probe.mjs --burst 50` | 模拟短时突发流量 | 按 IP 限流规则、Shield Standard 自动缓解 |
| WAF 控制台（浏览器） | 查看 Overview、规则命中、采样请求与 IP 黑名单 | `AWSManagedRules*` 规则组命中 |

### 2.3 OWASP Top 10 与 AWS 托管规则映射

| OWASP 风险 | AWS WAF 托管规则组（当前模板已启用） |
| --- | --- |
| 注入（SQLi/命令注入） | `AWSManagedRulesSQLiRuleSet`、`AWSManagedRulesKnownBadInputsRuleSet` |
| 跨站脚本与通用 Web 攻击 | `AWSManagedRulesCommonRuleSet` |
| 路径穿越/命令访问 | `AWSManagedRulesLinuxRuleSet` |
| 管理后台与敏感路径暴露 | `AWSManagedRulesAdminProtectionRuleSet` |
| 恶意 IP/匿名代理 | `AWSManagedRulesAmazonIpReputationList`、`AWSManagedRulesAnonymousIpList` |
| 业务黑名单 IP/CIDR | 自定义 `BusinessBlacklist` 规则（EventBridge 联动 WAF IPSet） |
| 高频请求 | 自定义 `RateLimitPerIp`（每 IP 2000 请求/5 分钟） |

### 2.4 AWS Shield 学习与操作（浏览器）

- **Shield Standard**：默认自动开启，无需配置；为所有 AWS 资源提供 L3/L4 DDoS 自动缓解。CloudWatch 可观察流量与 WAF 拦截。
- **Shield Advanced**：订阅制付费服务（约 $3000/月，不默认开启），支持 CloudFront、Route 53、ALB、EIP、Global Accelerator，
  提供 24×7 应急响应团队（DRT）、健康检查感知、攻击诊断与费用保护；API Gateway REST API 不直接作为 Shield Advanced 保护资源，
  而是通过前置 CloudFront（在 Shield Advanced 中保护该分配）获得增强防护。
- 学习步骤（仅了解，不实际开启付费）：控制浏览器打开 Shield 控制台 → 查看事件与防护概览。Shield Advanced 有
  一年最低订阅承诺期，仅移除受保护资源不会解除承诺或停止计费，详见 `infra/security-runbook.md`；只允许在已经订阅
  Advanced 的账户内做资源级演练（Add resources 为 CloudFront 分配启用保护并查看仪表盘），未订阅账户不要为短期验证开通。
- 重点理解：Shield 负责 L3/L4 流量层 DDoS 吸收，WAF 负责 L7 应用层规则；两者组合覆盖 OWASP 10 与大流量冲击。

### 2.5 AWS 加白（AllowCanary）验证

1. 生产部署时 GitHub Secrets 配置 `PROD_CANARY_ALLOW_TOKEN`，写入 WAF 规则 `AllowCanary`（优先级 0）与 Synthetics Canary 请求头
   `x-yd-canary-token`。PR 环境由 CDK 自动生成 Secrets Manager 密钥。
2. 用探针对比：不带 `--canary-token` 时 SQLi 载荷返回 403；携带正确 token 时同一载荷被放行（返回 200），说明加白规则生效。
3. 控制浏览器 WAF 控制台 → Web ACL → Rules 可查看 `AllowCanary`、`BusinessBlacklist`、7 个 OWASP 托管规则与 `RateLimitPerIp` 的顺序。

### 2.6 学习检查清单

- [ ] 能解释 WAF 规则优先级：AllowCanary(0) → BusinessBlacklist(1) → OWASP 托管规则(10~16) → RateLimitPerIp(20)
- [ ] 能用 load-test 梯度加压测出站点 QPS 与延迟瓶颈，并识别 403/429 的拦截来源
- [ ] 能用 probe 验证 SQLi/XSS/路径穿越拦截与 Canary 加白
- [ ] 能区分 Shield Standard 与 Shield Advanced 能力、支持资源及费用风险
- [ ] 能在 CloudWatch/WAF 控制台定位 BlockedRequests 指标与采样请求，并清理演练资源
