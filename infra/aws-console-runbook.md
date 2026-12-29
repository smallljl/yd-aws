# AWS 浏览器可视化部署手册

本手册全部步骤通过**控制浏览器打开 AWS 管理页面进行可视化点击操作**完成，不使用 AWS CLI，也不使用任何控制台命令修改资源。
目标区域：**亚太地区（悉尼）ap-southeast-2**。所有 `<...>` 占位符需替换为浏览器页面中显示的实际值。
建议按章节顺序执行，每节末尾的「验收」为通过条件。

初始参数：

| 参数 | 取值 |
| --- | --- |
| VPC 名称 / CIDR | `yd-github-vpc` / `10.0.0.0/16` |
| 公有子网（负责 IGW 出网） | `yd-public-a` `10.0.1.0/24` ap-southeast-2a |
| Lambda 私有子网 | `yd-app-a` `10.0.11.0/24` ap-southeast-2a、`yd-app-b` `10.0.12.0/24` ap-southeast-2b |
| 数据库子网 | `yd-db-a` `10.0.21.0/24` ap-southeast-2a、`yd-db-b` `10.0.22.0/24` ap-southeast-2b |
| Aurora 集群 / 数据库 | `yd-aurora` / `github_profiles`，管理员 `app_admin` |
| 跳板机 | `yd-bastion`（Amazon Linux 2023） |

---

## 1. 创建 VPC、子网、IGW 与 NAT（AC-AWS-04）

### 1.1 创建 VPC

1. 在浏览器打开 **VPC 页面 → 您的 VPC → 创建 VPC**。
2. 选择 **仅 VPC**：名称 `yd-github-vpc`，IPv4 CIDR `10.0.0.0/16`，租户 `默认`，点击「创建 VPC」。

### 1.2 创建 5 个子网

**VPC → 子网 → 创建子网**（VPC 选 `yd-github-vpc`），依次创建：

| 名称 | 可用区 | IPv4 CIDR | 自动分配公有 IPv4 |
| --- | --- | --- | --- |
| `yd-public-a` | ap-southeast-2a | `10.0.1.0/24` | 启用 |
| `yd-app-a` | ap-southeast-2a | `10.0.11.0/24` | 关闭 |
| `yd-app-b` | ap-southeast-2b | `10.0.12.0/24` | 关闭 |
| `yd-db-a` | ap-southeast-2a | `10.0.21.0/24` | 关闭 |
| `yd-db-b` | ap-southeast-2b | `10.0.22.0/24` | 关闭 |

### 1.3 创建并附加 Internet Gateway

1. **VPC → 互联网网关 → 创建互联网网关**：名称 `yd-igw`，点击创建。
2. 选中 `yd-igw` → **操作 → 附加到 VPC**，选择 `yd-github-vpc`。

### 1.4 创建 NAT Gateway（公有子网）

1. **VPC → NAT 网关 → 创建 NAT 网关**：
   - 名称 `yd-nat`，子网 `yd-public-a`，连接类型 `公有`。
   - 弹性 IP 分配：点击「分配弹性 IP」。
2. 等待状态变为 `可用`。记录 NAT 网关 ID（`nat-xxxxxxxx`）。

### 1.5 创建并关联 3 张路由表

**VPC → 路由表 → 创建路由表**：

| 路由表名称 | VPC | 关联子网 | 路由条目 |
| --- | --- | --- | --- |
| `yd-public-rt` | `yd-github-vpc` | `yd-public-a` | `0.0.0.0/0` → 互联网网关 `yd-igw` |
| `yd-app-rt` | `yd-github-vpc` | `yd-app-a`、`yd-app-b` | `0.0.0.0/0` → NAT 网关 `yd-nat`（`nat-xxxxxxxx`） |
| `yd-db-rt` | `yd-github-vpc` | `yd-db-a`、`yd-db-b` | 不添加任何 `0.0.0.0/0` 路由（仅本地路由） |

操作要点：每张路由表创建后，在「子网关联 → 编辑子网关联」勾选上表对应子网；在「路由 → 编辑路由 → 添加路由」填写目标与下一跳。

### 1.6 创建 3 个安全组

**浏览器打开 EC2 页面 → 网络与安全 → 安全组 → 创建安全组**（VPC 选 `yd-github-vpc`）：

1. `yd-sg-lambda`：入站规则留空；出站规则保持默认（允许全部流量）。
2. `yd-sg-db`：入站规则添加 **PostgreSQL 5432**，来源分别选择安全组 `yd-sg-lambda` 与 `yd-sg-bastion`（保存第一条后再添加第二条）；出站默认。
3. `yd-sg-bastion`：入站规则 **SSH 22**，来源选择「我的 IP」（或后续改用 SSM 不开放入站）；出站默认。

> 禁止把 `yd-sg-db` 的 5432 来源设置为 `0.0.0.0/0`。

### 验收

- VPC 资源图中，`yd-public-a` 路由表含 `0.0.0.0/0 → igw-*`，且 NAT 网关 `yd-nat` 位于 `yd-public-a`。
- `yd-app-a`、`yd-app-b` 路由表含 `0.0.0.0/0 → nat-*`。
- `yd-db-a`、`yd-db-b` 路由表只有本地路由，无 `igw-*` 或 `nat-*`。
- `yd-sg-db` 入站 5432 仅引用两个安全组。

---

## 2. 创建 Aurora Serverless v2 数据库（AC-AWS-05）

1. 在浏览器打开 **RDS 页面 → 数据库 → 创建数据库**。
2. 创建方法：**标准创建**；引擎类型 **Aurora（PostgreSQL 兼容）**。
3. 模板：**生产** 或 **开发/测试** 均可（本练习可选「开发/测试」以降低成本）。
4. 设置：
   - 数据库集群标识符：`yd-aurora`
   - 主用户名：`app_admin`
   - 凭证管理：**由 RDS 管理的主密码（Secrets Manager）**（部署 Lambda 时从 Secrets Manager 复制到环境变量，密码轮换后需同步更新，见 5.3）
5. 实例配置：**数据库实例类 → 无服务器 v2**，容量设置最小 `0.5 ACU`、最大 `2 ACU`。
6. 可用性与持久性：选择 **不创建 Aurora 副本**（练习环境单实例即可）；网络类型 IPv4。
7. 连接性：
   - 计算资源：**不连接到 EC2 计算资源**
   - VPC：`yd-github-vpc`
   - DB 子网组：点击「创建 DB 子网组」，名称 `yd-db-subnet-group`，添加子网 `yd-db-a`、`yd-db-b`
   - 公有访问：**否**
   - VPC 安全组：`yd-sg-db`
   - 数据库身份验证：密码身份验证
8. 其他配置：
   - 初始数据库名称：`github_profiles`
   - 自动备份保留期：1 天（或按需）
   - 删除保护：关闭（方便练习结束清理）
9. 点击「创建数据库」，等待状态变为 **可用**。
10. 在 `yd-aurora` 详情页复制 **写入器实例终端节点**（形如 `yd-aurora.cluster-xxxx.ap-southeast-2.rds.amazonaws.com`），并打开 **Secrets Manager** 找到 RDS 自动生成的密钥（名称含 `rds!cluster-...`），点击「检索密钥值」查看用户名与密码。

### 验收

- 集群状态 `可用`，引擎 PostgreSQL 16.x，数据库实例类为 `db.serverless`，ACU 范围 0.5–2。
- 连通性与安全性页签：公有访问 `否`，子网组包含 `yd-db-a`、`yd-db-b`，安全组 `yd-sg-db`。

---

## 3. 创建跳板机 EC2（AC-AWS-05）

1. **浏览器打开 EC2 页面 → 实例 → 启动实例**。
2. 名称 `yd-bastion`；AMI 选择 **Amazon Linux 2023**（x86_64）。
3. 实例类型 `t3.micro`（若账号只允许免费套餐可选 `t2.micro`）。
4. 密钥对：选择「创建新密钥对」，名称 `yd-bastion-key`，类型 RSA、格式 `.pem`，下载并妥善保管 `yd-bastion-key.pem`。
5. 网络设置：
   - VPC：`yd-github-vpc`
   - 子网：`yd-public-a`
   - 自动分配公有 IP：**启用**
   - 防火墙（安全组）：选择已有安全组 `yd-sg-bastion`
6. 存储保持默认 8 GiB gp3，点击「启动实例」。
7. 如需使用 SSM Session Manager（可不开放 22 端口）：为实例附加含 `AmazonSSMManagedInstanceCore` 的实例配置文件。

### 验收

- 实例状态 `运行中`，位于 `yd-public-a`，安全组为 `yd-sg-bastion`，具有公网 IPv4。

---

## 4. 通过跳板机初始化数据库表结构（AC-AWS-06）

1. 在本地确认已安装 OpenSSH 客户端，并且当前目录有 `apps/server/db/schema.sql`。
2. 把脚本上传到跳板机（将 `<bastion-public-ip>` 替换为实例公有 IP）：

   ```bash
   scp -i yd-bastion-key.pem apps/server/db/schema.sql ec2-user@<bastion-public-ip>:/home/ec2-user/schema.sql
   ```

3. 登录跳板机并安装 PostgreSQL 客户端：

   ```bash
   ssh -i yd-bastion-key.pem ec2-user@<bastion-public-ip>
   sudo dnf install -y postgresql15
   ```

4. 在跳板机上执行建表脚本（`<writer-endpoint>` 为第 2 节复制的写入器终端节点，密码来自 Secrets Manager）：

   ```bash
   export PGPASSWORD='<从 Secrets Manager 复制的密码>'
   psql "host=<writer-endpoint> port=5432 dbname=github_profiles user=app_admin sslmode=require" -f /home/ec2-user/schema.sql
   ```

   预期输出包含 `CREATE TABLE` 与 `CREATE UNIQUE INDEX`。脚本可重复执行（`IF NOT EXISTS`）。

5. 验证表结构：

   ```bash
   psql "host=<writer-endpoint> port=5432 dbname=github_profiles user=app_admin sslmode=require" -c '\d profiles'
   psql "host=<writer-endpoint> port=5432 dbname=github_profiles user=app_admin sslmode=require" -c '\dt'
   ```

6. 可选：本地通过 SSH 端口转发管理数据库（把跳板机当作代理，本地 `psql` 连接 `localhost:5432`）：

   ```bash
   ssh -i yd-bastion-key.pem -N -L 5432:<writer-endpoint>:5432 ec2-user@<bastion-public-ip>
   ```

   另开终端：`psql "host=localhost port=5432 dbname=github_profiles user=app_admin sslmode=require"`。

操作完成后在跳板机上执行 `unset PGPASSWORD`，不要把密码写入脚本或提交到代码库。

### 验收

- `\dt` 显示 `profiles` 表；`\d profiles` 显示主键 `profiles_pkey`、唯一索引 `profiles_lower_username_idx`、`tags text[]` 与时间戳字段。

---

## 5. 创建 IAM 角色与 Lambda 函数（AC-AWS-07）

### 5.1 创建 Lambda 执行角色

1. **浏览器打开 IAM 页面 → 角色 → 创建角色**：可信实体选择 **AWS 服务 → Lambda**。
2. 附加策略：`AWSLambdaBasicExecutionRole` 与 `AWSLambdaVPCAccessExecutionRole`。
3. 角色名称 `yd-lambda-role`，创建完成。

### 5.2 本地构建部署包

在项目根目录执行（Windows PowerShell 同样可用）：

```bash
cd apps/server
npm ci
npm run build
```

`dist/handler.mjs` 已打包全部运行依赖。把它压缩为 zip（只包含 `handler.mjs`，zip 内文件位于根目录）：

```bash
cd dist
# Windows PowerShell: Compress-Archive -Path handler.mjs -DestinationPath lambda.zip
zip -j lambda.zip handler.mjs
```

### 5.3 创建 Lambda 函数

1. **浏览器打开 Lambda 页面 → 函数 → 创建函数**：从头开始。
2. 函数名 `yd-github-profiles-api`，运行时 **Node.js 20.x**，架构 `x86_64`，执行角色选择 `yd-lambda-role`。
3. 创建后进入函数页：
   - **配置 → 常规配置 → 编辑**：内存 `256 MB`，超时 `15 秒`。
   - **代码 → 运行时设置 → 编辑**：处理程序（Handler）改为 `handler.handler`（上传的 zip 根目录文件为 `handler.mjs`，默认 `index.handler` 会报找不到入口），保存。
   - **配置 → 环境变量 → 编辑**，添加：
     - `DB_HOST`：第 2 节的写入器终端节点
     - `DB_PORT`：`5432`
     - `DB_NAME`：`github_profiles`
     - `DB_USER`：`app_admin`
     - `DB_PASSWORD`：从 Secrets Manager 复制的密码（不要写入代码仓库；RDS 轮换主密码后，必须回到此处更新该值并保存，否则 Lambda 连接数据库会失败）
     - `DB_SSL`：`true`
     - `ADMIN_API_KEY`：写入管理密钥（自行生成一段足够长的随机字符串，仅告知管理员；用于校验写接口请求头 `X-Admin-Key`，不要写入代码仓库）
     - `GITHUB_TOKEN`：（可选）GitHub Personal Access Token，提高速率限制
     - `CORS_ORIGIN`：先填 `*`，第 7 节创建 CloudFront 后改为 `https://<cloudfront-domain>`
   - **配置 → VPC → 编辑**：VPC 选 `yd-github-vpc`，子网勾选 `yd-app-a`、`yd-app-b`，安全组勾选 `yd-sg-lambda`。
   - **代码 → 上传自 → .zip 文件**：上传 `lambda.zip`，点击保存，等待状态「成功」。
   - 验收处理程序：函数页「代码」页签的运行时设置 / Handler 应显示 `handler.handler`。
4. 在 **测试** 页签新建事件 `get-profiles`，使用 API Gateway HTTP API v2 格式：

   ```json
   {
     "rawPath": "/profiles",
     "requestContext": { "http": { "method": "GET", "path": "/profiles" } }
   }
   ```

   执行测试应返回 `{"statusCode":200,"body":"{\"items\":[]}", ...}`，证明 Lambda 在 VPC 私有子网经 NAT 出网并可访问 Aurora。

> 若返回 `{"error":"INTERNAL_ERROR","message":"数据库未配置，服务暂不可用"}`，说明环境变量 `DB_HOST` 未生效；
> 若超时，检查 `yd-app-rt` 是否指向 NAT、`yd-sg-db` 是否允许 `yd-sg-lambda` 的 5432。

---

## 6. 创建 API Gateway HTTP API（AC-AWS-07）

1. **浏览器打开 API Gateway 页面 → 创建 API → HTTP API → 构建**。
2. API 名称 `yd-github-profiles-http`，IP 地址类型 IPv4。
3. 配置路由：集成选择 Lambda `yd-github-profiles-api`，版本 `2.0`，添加以下路由：

   | 方法 | 路径 |
   | --- | --- |
   | GET | `/github/users/{username}` |
   | POST | `/profiles` |
   | GET | `/profiles` |
   | GET | `/profiles/{username}` |
   | PUT | `/profiles/{username}` |
   | DELETE | `/profiles/{username}` |

4. 配置阶段：阶段名称 `$default`，自动部署开启。
5. 创建完成后：
   - **CORS → 配置**：访问控制允许来源先填 `*`（或 `https://<cloudfront-domain>`）；允许方法 `GET,POST,PUT,DELETE,OPTIONS`；允许标头 `Content-Type,X-Admin-Key`；最大年龄 `600`。
   - 写接口的访问控制由 Lambda 校验 `X-Admin-Key`（对应环境变量 `ADMIN_API_KEY`）完成：缺失或不匹配返回 401 `UNAUTHORIZED`；GET 接口保持公开只读。
   - **监控 → 日志** 可按需启用。
6. 复制 **调用 URL**：`https://<api-id>.execute-api.ap-southeast-2.amazonaws.com`。

### 接口联调（本地终端）

```bash
export API_BASE="https://<api-id>.execute-api.ap-southeast-2.amazonaws.com"

# 1) 查询 GitHub 用户（不落库）
curl -s "$API_BASE/github/users/octocat"

# 2) 加入数据库（201 新增 / 200 更新；写操作需携带 X-Admin-Key）
curl -s -X POST "$API_BASE/profiles" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Key: <ADMIN_API_KEY>" \
  -d '{"username":"octocat"}'

# 3) 列表与详情（公开只读）
curl -s "$API_BASE/profiles"
curl -s "$API_BASE/profiles/octocat"

# 4) 修改备注与标签
curl -s -X PUT "$API_BASE/profiles/octocat" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Key: <ADMIN_API_KEY>" \
  -d '{"note":"重点候选人","tags":["核心","开源"]}'

# 5) 删除（204）
curl -s -i -X DELETE "$API_BASE/profiles/octocat" -H "X-Admin-Key: <ADMIN_API_KEY>"

# 6) 错误分支
curl -s "$API_BASE/github/users/this-user-should-not-exist-xyz"   # 404 GITHUB_USER_NOT_FOUND
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE "$API_BASE/profiles/octocat"   # 无密钥应返回 401
```

### 验收

- `POST /profiles` 返回 `profile`（含 `note`/`tags`/`addedAt`/`updatedAt`），`GET /profiles` 能读到记录。
- 修改、删除均生效；不存在的用户返回 404；不带 `X-Admin-Key` 的写请求返回 401 `UNAUTHORIZED`。
- 函数运行时设置中 Handler 为 `handler.handler`。
- 说明 Lambda 在私有子网中能访问 GitHub：`GET /github/users/octocat` 返回 200，且 Lambda 子网路由为 `0.0.0.0/0 → NAT`。

---

## 7. 部署 S3 + CloudFront 托管 app-view（AC-AWS-08）

### 7.1 构建静态导出并上传 S3

1. 在本地使用第 6 节的调用 URL 构建前端：

   ```bash
   cd apps/app-view
   npm ci
   # PowerShell: $env:NEXT_PUBLIC_API_BASE_URL="https://<api-id>.execute-api.ap-southeast-2.amazonaws.com"; npm run build
   NEXT_PUBLIC_API_BASE_URL="https://<api-id>.execute-api.ap-southeast-2.amazonaws.com" npm run build
   ```

2. **浏览器打开 S3 页面 → 创建存储桶**：
   - 名称 `yd-app-view-web-<account-id>`（全局唯一，记录实际名称与区域 ap-southeast-2）。
   - 取消勾选「阻止所有公有访问」保持默认勾选（全部阻止）；其余默认。
3. 进入桶 → **上传**：在浏览器页面把 `apps/app-view/out/` 目录下的全部内容（`index.html`、`_next/`、`404.html` 等）拖入并上传。

### 7.2 创建 CloudFront 分发

1. **浏览器打开 CloudFront 页面 → 创建分配**：
   - 源域：选择 S3 桶 `yd-app-view-web-<account-id>`；源的访问选择 **Origin access control (OAC)** → 创建新 OAC：签名协议 `SigV4`，签名行为选择 **始终签署请求**（不要选「不启用签名请求」，否则无法访问私有 S3 桶，CloudFront 会返回 403）。
   - 查看器协议：**仅 HTTPS**。
   - 默认根对象：`index.html`。
   - 缓存行为：默认即可；**错误页**：添加自定义错误响应 403、404 → 响应代码 200，响应页面路径 `/index.html`。
   - Web 应用程序防火墙（WAF）：不启用。
2. 创建完成后，按 CloudFront 页面提示把 OAC 策略复制到 S3 桶策略（CloudFront 页面会显示「复制策略」按钮，进入 S3 → 权限 → 存储桶策略 → 编辑并粘贴）。
3. **子路径重写**（`/security/` 等静态导出子页面）：浏览器打开 CloudFront 页面 → 函数 → 创建函数，名称 `yd-app-view-rewrite`，运行时 `cloudfront-js-2.0`，粘贴以下代码并保存发布：
   ```js
   function handler(event) {
     var request = event.request;
     var uri = request.uri;
     if (uri.endsWith('/')) request.uri = uri + 'index.html';
     else if (uri.indexOf('.') === -1) request.uri = uri + '/index.html';
     return request;
   }
   ```
   回到分发 → 行为 → 默认行为 → 编辑 → 函数关联 → 查看器请求选择 `yd-app-view-rewrite` → 保存更改。
   直接打开与刷新 `https://<cloudfront-domain>/security/` 应返回安全运营看板页面，不再落到人员管理首页。
3. 等待分发状态「已部署」，复制分发域名 `https://<xxxx>.cloudfront.net`。

### 7.3 收紧 CORS 并更新配置

1. 浏览器打开 Lambda 页面 → 函数 → 配置 → 环境变量：把 `CORS_ORIGIN` 改为 `https://<xxxx>.cloudfront.net`，保存。
2. 浏览器打开 API Gateway 页面 → `yd-github-profiles-http` → CORS：允许来源改为 `https://<xxxx>.cloudfront.net`，保存。
3. 重新访问 API 验证 CORS 响应头：`curl -s -i "$API_BASE/profiles" | grep -i access-control-allow-origin`。

### 7.4 浏览器端到端验证

打开 `https://<xxxx>.cloudfront.net`，依次完成：

0. 在页面顶部「写入密钥」输入第 5.3 节设置的 `ADMIN_API_KEY`（仅保存在当前浏览器会话）。
1. 在「GitHub 用户名」输入 `octocat` → 点击「搜索」→ 出现头像、昵称、简介与统计信息的预览卡片。
2. 点击「添加到数据库」→ 出现成功提示，已保存列表新增该人员。
3. 点击卡片「编辑」→ 修改备注 `重点候选人`、标签 `核心, 开源` → 保存后卡片立即更新。
4. 刷新页面，确认数据来自数据库且仍然存在；在筛选框输入 `核心` 仅显示该人员。
5. 点击「删除」→ 二次确认 → 记录从列表移除；刷新页面确认已删除。
6. 清空「写入密钥」后点击「添加到数据库」应提示需要管理密钥（401）；重新填入后恢复正常。
7. 浏览器开发者工具移动端视图（宽度 < 640px）确认单列布局无横向滚动。

### 验收

- CloudFront 域名返回页面且静态资源加载正常；浏览器完成搜索、添加、编辑、筛选、删除全流程。
- Aurora 中数据与页面一致；Lambda/API Gateway 日志无 5xx 错误。

---

## 8. 清理资源（避免持续计费）

按以下顺序在浏览器页面可视化删除：CloudFront 分配（先禁用再删除）→ 清空并删除 S3 桶 → Lambda 函数 → API Gateway →
Aurora 集群（创建最终快照可选）→ 终止跳板机实例 → 释放 NAT 网关 → 释放弹性 IP → 删除子网、路由表、IGW → 删除 VPC。
同时删除 Secrets Manager 中 RDS 自动生成的密钥（如不再需要）。

---

## 9. 验收核对表

| 验收项 | 对应章节 | 关键证据 |
| --- | --- | --- |
| AC-AWS-04 VPC 网络 | 第 1 节 | 公有子网 → IGW，Lambda 子网 → NAT，DB 子网无出网路由 |
| AC-AWS-05 Aurora 与跳板机 | 第 2、3 节 | 集群可用、公有访问关闭、子网组含两个 DB 子网；跳板机运行中 |
| AC-AWS-06 跳板机建表 | 第 4 节 | `\dt` 显示 `profiles`，`\d profiles` 字段与索引齐全 |
| AC-AWS-07 Lambda 与 API | 第 5、6 节 | Handler 为 `handler.handler`；curl 调通查询、添加、修改、删除与 404 分支；无 `X-Admin-Key` 的写请求返回 401 |
| AC-AWS-08 S3 + CloudFront | 第 7 节 | 浏览器完成完整增删改查流程 |
