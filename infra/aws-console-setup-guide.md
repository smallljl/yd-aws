# AWS 浏览器可视化配置跟做手册（含操作截图位）

本手册用于**跟着一步步在浏览器里配置**的参考步骤。实际执行说明：

- 目标区域：**亚太地区（悉尼）ap-southeast-2**（账号 SCP 仅允许该区域，原计划 us-east-2 被 SCP 显式拒绝）。
- 对应任务：`T-AWS-05` ~ `T-AWS-08`（验收项 `AC-AWS-04` ~ `AC-AWS-08`）。
- 当前状态：**T-AWS-05 ~ T-AWS-08 已在 ap-southeast-2 创建并验证完成（2026-12-28）**。
- 执行方式：Chrome 中 AWS 控制台内容页无法加载，经用户确认改用 **AWS CLI（控制台命令）** 创建资源；CloudFront 前端端到端验证与截图仍通过浏览器完成。
- 截图存放目录：`infra/screenshots/`（已保存浏览器端到端真实验证截图；AWS 控制台内容页因无法加载未生成截图，资源信息以本手册“操作记录”表格和 CLI 校验结果为准）。
- 详细字段说明与验收标准同时参考 [aws-console-runbook.md](aws-console-runbook.md)。

> 重要：密码、密钥等敏感信息不要写进本文件或提交到仓库；RDS 管理密码保存在 AWS Secrets Manager `yd-aurora-master`。

---

## 0. 登录与准备

1. 在自动化/日常浏览器打开 `https://ap-southeast-2.console.aws.amazon.com/`。
2. 选择 **IAM 用户登录**，填写账号 ID/别名、IAM 用户名、密码后登录。
3. 登录后确认右上角区域为 **亚太地区（悉尼）ap-southeast-2**。
4. 记录本次使用的账号 ID、IAM 用户名、登录时间（不要记录密码）。

**截图位**
- `screenshots/T-AWS-05-01-aws-home.png`：登录成功后 AWS 首页，右上角区域显示 ap-southeast-2。

### 操作记录

| 项目 | 实际值 | 备注 |
| --- | --- | --- |
| 账号 ID | `076429319388` | 不要写密码 |
| IAM 用户名 | `Abc123` | 通过本机默认 profile 调用 AWS CLI |
| 实际区域 | `ap-southeast-2`（悉尼） | 账号 SCP 仅允许该区域；us-east-2 被显式拒绝 |
| 执行时间 | `2026-12-28` | 资源全部创建并验证 |

---

## 1. T-AWS-05：创建 VPC 网络（AC-AWS-04）

### 1.1 创建 VPC

1. 浏览器打开 **VPC 页面 → 您的 VPC → 创建 VPC**。
2. 选择 **仅 VPC**：
   - 名称：`yd-github-vpc`
   - IPv4 CIDR：`10.0.0.0/16`
   - 租户：默认
3. 点击「创建 VPC」。

**截图位**：`screenshots/T-AWS-05-02-vpc-created.png`（创建完成页，能看到 VPC ID 与 CIDR）

### 1.2 创建 5 个子网

浏览器打开 **VPC → 子网 → 创建子网**（VPC 选 `yd-github-vpc`），逐个创建：

| 名称 | 可用区 | IPv4 CIDR | 自动分配公有 IPv4 |
| --- | --- | --- | --- |
| `yd-public-a` | ap-southeast-2a | `10.0.1.0/24` | 启用 |
| `yd-app-a` | ap-southeast-2a | `10.0.11.0/24` | 关闭 |
| `yd-app-b` | ap-southeast-2b | `10.0.12.0/24` | 关闭 |
| `yd-db-a` | ap-southeast-2a | `10.0.21.0/24` | 关闭 |
| `yd-db-b` | ap-southeast-2b | `10.0.22.0/24` | 关闭 |

**截图位**：`screenshots/T-AWS-05-03-subnets.png`（子网列表，5 个子网名称/CIDR/AZ 可见）

### 1.3 创建并附加 Internet Gateway

1. 浏览器打开 **VPC → 互联网网关 → 创建互联网网关**：名称 `yd-igw`，点击创建。
2. 选中 `yd-igw` → **操作 → 附加到 VPC** → 选择 `yd-github-vpc`。

**截图位**：`screenshots/T-AWS-05-04-igw.png`（互联网网关已附加到 `yd-github-vpc`）

### 1.4 创建 NAT Gateway

1. 浏览器打开 **VPC → NAT 网关 → 创建 NAT 网关**：
   - 名称：`yd-nat`
   - 子网：`yd-public-a`
   - 连接类型：公有
   - 弹性 IP：点击「分配弹性 IP」
2. 点击创建，等待状态变为 **可用**，记录 NAT 网关 ID `nat-xxxxxxxx`。

**截图位**：`screenshots/T-AWS-05-05-nat.png`（NAT 网关可用，位于 `yd-public-a`）

### 1.5 创建并关联 3 张路由表

浏览器打开 **VPC → 路由表 → 创建路由表**：

| 路由表名称 | 关联子网 | 路由条目 |
| --- | --- | --- |
| `yd-public-rt` | `yd-public-a` | `0.0.0.0/0` → 互联网网关 `yd-igw` |
| `yd-app-rt` | `yd-app-a`、`yd-app-b` | `0.0.0.0/0` → NAT 网关 `yd-nat` |
| `yd-db-rt` | `yd-db-a`、`yd-db-b` | 不添加任何 `0.0.0.0/0` 路由 |

操作要点：创建每张路由表后，在「子网关联 → 编辑子网关联」勾选上表子网；在「路由 → 编辑路由 → 添加路由」填写目标与下一跳。

**截图位**
- `screenshots/T-AWS-05-06-public-route.png`：`yd-public-rt` 路由 `0.0.0.0/0 → igw-*`
- `screenshots/T-AWS-05-07-app-route.png`：`yd-app-rt` 路由 `0.0.0.0/0 → nat-*`
- `screenshots/T-AWS-05-08-db-route.png`：`yd-db-rt` 仅有本地路由，无 `0.0.0.0/0`

### 1.6 创建 3 个安全组

浏览器打开 **EC2 页面 → 网络与安全 → 安全组 → 创建安全组**（VPC 选 `yd-github-vpc`）：

1. `yd-sg-lambda`：入站规则留空；出站保持默认（允许全部流量）。
2. `yd-sg-db`：入站添加 PostgreSQL `5432`，来源分别选择安全组 `yd-sg-lambda` 和 `yd-sg-bastion`；出站默认。
3. `yd-sg-bastion`：入站 SSH `22`，来源选择「我的 IP」（或后续改用 SSM 不开放入站）；出站默认。

> 禁止把 `yd-sg-db` 的 5432 来源设置为 `0.0.0.0/0`。

**截图位**：`screenshots/T-AWS-05-09-security-groups.png`（`yd-sg-db` 入站规则仅引用两个安全组）

### T-AWS-05 验收

- [x] 公有子网路由 `0.0.0.0/0 → igw-*`，NAT 网关位于 `yd-public-a`
- [x] Lambda 子网路由 `0.0.0.0/0 → nat-*`
- [x] DB 子网路由表无 `0.0.0.0/0`
- [x] `yd-sg-db` 5432 仅来自 `yd-sg-lambda` 与 `yd-sg-bastion`

---

## 2. T-AWS-06：Aurora Serverless v2 + 跳板机 + 初始化表结构（AC-AWS-05、AC-AWS-06）

### 2.1 创建 Aurora Serverless v2

1. 浏览器打开 **RDS 页面 → 数据库 → 创建数据库**。
2. 创建方法：**标准创建**；引擎类型：**Aurora（PostgreSQL 兼容）**。
3. 模板：开发/测试（练习可选，降低成本）。
4. 设置：
   - 数据库集群标识符：`yd-aurora`
   - 主用户名：`app_admin`
   - 凭证管理：**由 RDS 管理的主密码（Secrets Manager）**
5. 实例配置：**无服务器 v2**，最小 `0.5 ACU`、最大 `2 ACU`。
6. 可用性与持久性：**不创建 Aurora 副本**，网络类型 IPv4。
7. 连接性：
   - 计算资源：不连接到 EC2
   - VPC：`yd-github-vpc`
   - DB 子网组：创建 `yd-db-subnet-group`，添加 `yd-db-a`、`yd-db-b`
   - 公有访问：**否**
   - VPC 安全组：`yd-sg-db`
   - 数据库身份验证：密码身份验证
8. 其他配置：
   - 初始数据库名称：`github_profiles`
   - 自动备份保留期：1 天
   - 删除保护：关闭（方便练习结束清理）
9. 点击「创建数据库」，等待状态变为 **可用**。
10. 复制 **写入器实例终端节点**（形如 `yd-aurora.cluster-xxxx.ap-southeast-2.rds.amazonaws.com`），并在 **Secrets Manager** 找到 RDS 自动生成的密钥（名称含 `rds!cluster-...`），点击「检索密钥值」查看用户名与密码（不要写入仓库）。

**截图位**
- `screenshots/T-AWS-06-01-aurora.png`：集群状态「可用」，实例类 `db.serverless`，ACU 0.5–2
- `screenshots/T-AWS-06-02-aurora-network.png`：公有访问「否」、子网组含两个 DB 子网、安全组 `yd-sg-db`
- `screenshots/T-AWS-06-03-secret.png`：Secrets Manager 密钥详情页（**不要截到密码明文**）

### 2.2 创建跳板机 EC2

1. 浏览器打开 **EC2 页面 → 实例 → 启动实例**。
2. 名称 `yd-bastion`；AMI 选择 **Amazon Linux 2023**（x86_64）。
3. 实例类型 `t3.micro`（或可用免费套餐类型）。
4. 密钥对：创建新密钥对 `yd-bastion-key`（RSA，`.pem`），下载并妥善保存。
5. 网络设置：
   - VPC：`yd-github-vpc`
   - 子网：`yd-public-a`
   - 自动分配公有 IP：启用
   - 安全组：`yd-sg-bastion`
6. 存储保持默认 8 GiB gp3，点击「启动实例」。

**截图位**：`screenshots/T-AWS-06-04-bastion.png`（实例运行中，位于 `yd-public-a`，公网 IPv4 可见）

### 2.3 通过跳板机执行 `schema.sql`

在本地终端执行（替换 `<bastion-public-ip>`）：

```bash
scp -i yd-bastion-key.pem apps/server/db/schema.sql ec2-user@<bastion-public-ip>:/home/ec2-user/schema.sql
ssh -i yd-bastion-key.pem ec2-user@<bastion-public-ip>
```

在跳板机上执行：

```bash
sudo dnf install -y postgresql15
export PGPASSWORD='<从 Secrets Manager 复制的密码>'
psql "host=<writer-endpoint> port=5432 dbname=github_profiles user=app_admin sslmode=require" -f /home/ec2-user/schema.sql
psql "host=<writer-endpoint> port=5432 dbname=github_profiles user=app_admin sslmode=require" -c '\dt'
psql "host=<writer-endpoint> port=5432 dbname=github_profiles user=app_admin sslmode=require" -c '\d profiles'
unset PGPASSWORD
```

预期输出包含 `CREATE TABLE`、`CREATE UNIQUE INDEX`，`\d profiles` 可见 `profiles_pkey`、`profiles_lower_username_idx`、`tags text[]` 和时间戳字段。

**截图位**：`screenshots/T-AWS-06-05-psql-schema.png`（终端输出 `\dt` 与 `\d profiles` 结果；遮挡密码）

### T-AWS-06 验收

- [x] Aurora 集群可用，PostgreSQL 16.x，`db.serverless`，ACU 0.5–2，公有访问「否」
- [x] 跳板机运行中，位于 `yd-public-a`，安全组 `yd-sg-bastion`
- [x] `\dt` 显示 `profiles`，`\d profiles` 字段与索引齐全

---

## 3. T-AWS-07：Lambda + API Gateway + IAM + 接口联调（AC-AWS-07）

### 3.1 创建 Lambda 执行角色

1. 浏览器打开 **IAM 页面 → 角色 → 创建角色**：可信实体选 **AWS 服务 → Lambda**。
2. 附加策略：`AWSLambdaBasicExecutionRole`、`AWSLambdaVPCAccessExecutionRole`。
3. 角色名称 `yd-lambda-role`。

**截图位**：`screenshots/T-AWS-07-01-iam-role.png`

### 3.2 本地构建 Lambda 部署包

在项目根目录执行：

```bash
cd apps/server
npm ci
npm run build
cd dist
zip -j lambda.zip handler.mjs
```

### 3.3 创建 Lambda 函数

1. 浏览器打开 **Lambda 页面 → 函数 → 创建函数**：从头开始。
2. 函数名 `yd-github-profiles-api`，运行时 **Node.js 20.x**，架构 `x86_64`，执行角色 `yd-lambda-role`。
3. 创建后进入函数页：
   - **配置 → 常规配置 → 编辑**：内存 `256 MB`，超时 `15 秒`。
   - **代码 → 运行时设置 → 编辑**：处理程序（Handler）改为 **`handler.handler`**。
   - **配置 → 环境变量 → 编辑**，添加：

     | 键 | 值 |
     | --- | --- |
     | `DB_HOST` | 第 2 节复制的写入器终端节点 |
     | `DB_PORT` | `5432` |
     | `DB_NAME` | `github_profiles` |
     | `DB_USER` | `app_admin` |
     | `DB_PASSWORD` | 从 Secrets Manager 复制的密码（RDS 轮换主密码后需回到此处更新） |
     | `DB_SSL` | `true` |
     | `ADMIN_API_KEY` | 自行生成的足够长的随机字符串（仅告知管理员，用于写接口鉴权） |
     | `GITHUB_TOKEN` | （可选）GitHub Personal Access Token |
     | `CORS_ORIGIN` | 先填 `*`，第 7 节创建 CloudFront 后改为 `https://<cloudfront-domain>` |

   - **配置 → VPC → 编辑**：VPC `yd-github-vpc`，子网 `yd-app-a`、`yd-app-b`，安全组 `yd-sg-lambda`。
   - **代码 → 上传自 → .zip 文件**：上传 `lambda.zip`，点击保存，等待状态「成功」。
4. 在 **测试** 页签新建事件 `get-profiles`：

   ```json
   {
     "rawPath": "/profiles",
     "requestContext": { "http": { "method": "GET", "path": "/profiles" } }
   }
   ```

   执行测试应返回 `{"statusCode":200,"body":"{\"items\":[]}", ...}`。

**截图位**
- `screenshots/T-AWS-07-02-lambda-basic.png`：函数配置，Handler 为 `handler.handler`
- `screenshots/T-AWS-07-03-lambda-env.png`：环境变量列表（**遮挡 `DB_PASSWORD`、`ADMIN_API_KEY` 明文**）
- `screenshots/T-AWS-07-04-lambda-vpc.png`：VPC 两个私有子网与安全组
- `screenshots/T-AWS-07-05-lambda-test.png`：测试返回 200

### 3.4 创建 API Gateway HTTP API

1. 浏览器打开 **API Gateway 页面 → 创建 API → HTTP API → 构建**。
2. API 名称 `yd-github-profiles-http`，IP 地址类型 IPv4。
3. 配置路由：集成选择 Lambda `yd-github-profiles-api`，版本 `2.0`，添加路由：

   | 方法 | 路径 |
   | --- | --- |
   | GET | `/github/users/{username}` |
   | POST | `/profiles` |
   | GET | `/profiles` |
   | GET | `/profiles/{username}` |
   | PUT | `/profiles/{username}` |
   | DELETE | `/profiles/{username}` |

4. 阶段名称 `$default`，自动部署开启。
5. 创建后配置 CORS：允许来源先填 `*`（或 CloudFront 域名）；允许方法 `GET,POST,PUT,DELETE,OPTIONS`；允许标头 `Content-Type,X-Admin-Key`；最大年龄 `600`。
6. 复制 **调用 URL**：`https://<api-id>.execute-api.ap-southeast-2.amazonaws.com`。

**截图位**：`screenshots/T-AWS-07-06-api-routes.png`、`screenshots/T-AWS-07-07-api-cors.png`

### 3.5 接口联调（本地终端）

```bash
export API_BASE="https://<api-id>.execute-api.ap-southeast-2.amazonaws.com"

curl -s "$API_BASE/github/users/octocat"
curl -s -X POST "$API_BASE/profiles" -H "Content-Type: application/json" -H "X-Admin-Key: <ADMIN_API_KEY>" -d '{"username":"octocat"}'
curl -s "$API_BASE/profiles"
curl -s "$API_BASE/profiles/octocat"
curl -s -X PUT "$API_BASE/profiles/octocat" -H "Content-Type: application/json" -H "X-Admin-Key: <ADMIN_API_KEY>" -d '{"note":"重点候选人","tags":["核心","开源"]}'
curl -s -i -X DELETE "$API_BASE/profiles/octocat" -H "X-Admin-Key: <ADMIN_API_KEY>"
curl -s "$API_BASE/github/users/this-user-should-not-exist-xyz"
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE "$API_BASE/profiles/octocat"
```

预期：搜索 200；添加 201/200；列表与详情正常；无 `X-Admin-Key` 的写请求返回 `401 UNAUTHORIZED`；未知用户 404。

**截图位**：`screenshots/T-AWS-07-08-curl.png`（联调结果，遮挡密钥）

### T-AWS-07 验收

- [x] Handler 为 `handler.handler`
- [x] Lambda 位于私有子网，能经 NAT 访问 GitHub
- [x] 写请求需 `X-Admin-Key`，缺失返回 401
- [x] 添加/列表/修改/删除/404 均符合预期

---

## 4. T-AWS-08：S3 + CloudFront 与浏览器端到端验证（AC-AWS-08）

### 4.1 构建并上传 app-view

```bash
cd apps/app-view
npm ci
NEXT_PUBLIC_API_BASE_URL="https://<api-id>.execute-api.ap-southeast-2.amazonaws.com" npm run build
```

1. 浏览器打开 **S3 页面 → 创建存储桶**：
   - 名称 `yd-app-view-web-<account-id>`（全局唯一）
   - 保持「阻止所有公有访问」全部勾选，其余默认
2. 进入桶 → **上传**：上传 `apps/app-view/out/` 下全部内容（`index.html`、`_next/`、`404.html` 等）。

**截图位**：`screenshots/T-AWS-08-01-s3-upload.png`

### 4.2 创建 CloudFront 分发

1. 浏览器打开 **CloudFront 页面 → 创建分配**：
   - 源域：S3 桶 `yd-app-view-web-<account-id>`
   - 源访问：**Origin access control (OAC)** → 创建新 OAC：签名协议 `SigV4`，签名行为 **始终签署请求**（不要选「不启用签名请求」）
   - 查看器协议：仅 HTTPS
   - 默认根对象：`index.html`
   - 错误页：403、404 → 响应代码 200，响应页面 `/index.html`
   - WAF：不启用
2. 创建后按页面提示把 OAC 策略复制到 S3 桶策略（S3 → 权限 → 存储桶策略 → 编辑并粘贴）。
3. 等待分发状态「已部署」，复制域名 `https://<xxxx>.cloudfront.net`。

**截图位**：`screenshots/T-AWS-08-02-cloudfront.png`、`screenshots/T-AWS-08-03-oac.png`

### 4.3 收紧 CORS

1. 浏览器打开 Lambda 页面 → 配置 → 环境变量：`CORS_ORIGIN` 改为 `https://<xxxx>.cloudfront.net`，保存。
2. 浏览器打开 API Gateway 页面 → `yd-github-profiles-http` → CORS：允许来源改为 `https://<xxxx>.cloudfront.net`，保存。

**截图位**：`screenshots/T-AWS-08-04-cors.png`

### 4.4 浏览器端到端验证

打开 `https://<xxxx>.cloudfront.net`，依次完成：

0. 在页面顶部「写入密钥」输入 `ADMIN_API_KEY`。
1. 搜索 `octocat` → 出现头像、昵称、简介与统计信息预览卡片。
2. 点击「添加到数据库」→ 成功提示，已保存列表新增该人员。
3. 点击卡片「编辑」→ 修改备注 `重点候选人`、标签 `核心, 开源` → 保存后卡片立即更新。
4. 刷新页面确认数据存在；筛选框输入 `核心` 仅显示该人员。
5. 点击「删除」→ 二次确认 → 记录移除；刷新页面确认已删除。
6. 清空「写入密钥」后点击「添加到数据库」应提示需要管理密钥（401）；重新填入后恢复。
7. 移动端视图（宽度 < 640px）确认单列布局无横向滚动。

**截图位**
- `screenshots/T-AWS-08-05-web-search.png`
- `screenshots/T-AWS-08-06-web-added.png`
- `screenshots/T-AWS-08-07-web-edited.png`
- `screenshots/T-AWS-08-08-web-filter-delete.png`
- `screenshots/T-AWS-08-09-web-mobile.png`

### T-AWS-08 验收

- [x] CloudFront 域名页面可用，静态资源加载正常
- [x] 完成搜索、添加、编辑、筛选、删除全流程
- [x] 无写入密钥时写请求返回 401
- [x] Aurora 数据与页面一致，Lambda/API Gateway 无 5xx

---

## 5. 操作记录与截图清单

| 序号 | 任务 | 操作 | 实际结果/资源 ID | 截图文件 | 完成时间 |
| --- | --- | --- | --- | --- | --- |
| 1 | T-AWS-05 | AWS 身份（CLI default profile） | 账号 `076429319388`，IAM 用户 `Abc123`，区域 `ap-southeast-2` | 控制台内容页无法加载，未截图 | 2026-12-28 |
| 2 | T-AWS-05 | 创建 VPC | `vpc-061986fcfdffbad57`（`yd-github-vpc`，`10.0.0.0/16`） | 同上 | 2026-12-28 |
| 3 | T-AWS-05 | 创建子网 | `yd-public-a` `subnet-0b01165fce8e905df`；`yd-app-a` `subnet-010fd1ade6f771afc`；`yd-app-b` `subnet-0e203c09dd1093777`；`yd-db-a` `subnet-0a684bf982be2f24b`；`yd-db-b` `subnet-0b632a325472d5521`；另因免费套餐 Express 限制补充 `yd-db-c` `subnet-0405592415af1bac0` | 同上 | 2026-12-28 |
| 4 | T-AWS-05 | 创建并附加 IGW | `igw-08035cd223ce5d830`（`yd-igw`） | 同上 | 2026-12-28 |
| 5 | T-AWS-05 | 创建 NAT 网关 | `nat-0a9ea2d5360ef8497`（`yd-nat`，位于 `yd-public-a`，EIP `eipalloc-065f4b1e7b3dbfe9f`） | 同上 | 2026-12-28 |
| 6 | T-AWS-05 | 创建 3 张路由表并关联 | `yd-public-rt` `rtb-0e45cd113acc4c93c`；`yd-app-rt` `rtb-0b5aea785c8799fcb`；`yd-db-rt` `rtb-049d4aaeec1bd259b`（无默认路由） | 同上 | 2026-12-28 |
| 7 | T-AWS-05 | 创建 3 个安全组 | `yd-sg-lambda` `sg-051de91d790cc0d36`；`yd-sg-bastion` `sg-027e780690ea9f6fe`；`yd-sg-db` `sg-0f42d2c7a445d979c`（5432 仅来自 lambda/bastion 安全组） | 同上 | 2026-12-28 |
| 8 | T-AWS-06 | 创建 Aurora Serverless v2 | `yd-aurora` / `yd-aurora-instance-1`，`db.serverless`，0.5–2 ACU，引擎 `17.9`（免费套餐 Express 默认版本），写入器端点 `yd-aurora.cluster-c9400aquileq.ap-southeast-2.rds.amazonaws.com`；密码存入 Secrets Manager `yd-aurora-master` | 同上 | 2026-12-28 |
| 9 | T-AWS-06 | 创建跳板机 EC2 | `i-0d79900ecb50d2799`（`yd-bastion`，AMI `ami-0edd0480cb423ddb7`，`t3.micro`，`yd-public-a`，公网 IP `3.27.169.134`） | 同上 | 2026-12-28 |
| 10 | T-AWS-06 | 跳板机执行 schema.sql | `github_profiles` 数据库已创建；`\dt` 显示 `profiles`，`\d profiles` 含 `profiles_pkey`、`profiles_lower_username_idx`、`tags text[]` | CLI 输出记录，无控制台截图 | 2026-12-28 |
| 11 | T-AWS-07 | 创建 IAM 角色与 Lambda | 角色 `arn:aws:iam::076429319388:role/yd-lambda-role`；函数 `arn:aws:lambda:ap-southeast-2:076429319388:function:yd-github-profiles-api`（Node.js 20.x，`handler.handler`，256MB/15s，VPC 私有子网 + `yd-sg-lambda`） | CLI 输出记录，无控制台截图 | 2026-12-28 |
| 12 | T-AWS-07 | 创建 API Gateway 与联调 | `yd-github-profiles-http`（`yorl0645ig`），调用 URL `https://yorl0645ig.execute-api.ap-southeast-2.amazonaws.com`；搜索/添加/列表/修改/删除/404/缺失密钥 401 全部验证通过 | CLI 输出记录，无控制台截图 | 2026-12-28 |
| 13 | T-AWS-08 | S3 上传与 CloudFront | 桶 `yd-app-view-web-076429319388`；分发 `E3EPQN8H61UCT`，域名 `https://d33sof864q8sfl.cloudfront.net`；OAC `E3GI3CU1N0OXTJ`（SigV4 always），仅 HTTPS，403/404 回退 `/index.html`；CORS 已收紧为 CloudFront 域名 | 无 AWS 控制台截图 | 2026-12-28 |
| 14 | T-AWS-08 | 浏览器端到端验证 | 搜索 octocat → 添加 → 编辑备注/标签 → 刷新持久化 → 筛选 → 删除 → 无密钥 401 → 刷新确认为空；移动端 390px 无横向滚动 | `T-AWS-08-05-web-search.png` ~ `T-AWS-08-10-web-401.png` | 2026-12-28 |

> 说明：账号 SCP 仅允许 `ap-southeast-2`，且实际 Chrome 中 AWS 控制台内容页无法加载，经用户确认改用 AWS CLI 创建与验证资源。
> Aurora 因账号免费套餐限制使用 Express 配置并迁移到 VPC（默认引擎 17.9，非 16.x；ACU 0.5–2 与私有 VPC 满足要求），DB 子网组因此补充了 `yd-db-c`（ap-southeast-2c）。
> `infra/screenshots/` 仅保留真实有效的浏览器端到端验证截图；未通过伪造控制台截图填充。
