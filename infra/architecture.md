# 系统架构

## 目标架构

```text
                             Internet
                                │
        ┌───────────────────────┼──────────────────────────┐
        │                       │                          │
        ▼                       ▼                          ▼
  CloudFront (OAC)      API Gateway HTTP API        跳板机 EC2
  S3: app-view 静态导出   ($default stage)            yd-bastion
        │                       │                    (公有子网 yd-public-a)
        │ HTTPS                 │ Lambda Proxy           │ SSH / SSM
        │                       ▼                        │
        │               Lambda yd-github-profiles-api    │
        │               (私有子网 yd-app-a / yd-app-b)     │
        │                       │                        │
        │          ┌────────────┴────────────┐           │
        │          ▼                         ▼           │
        │   0.0.0.0/0 → NAT Gateway    5432/TCP          │
        │   (公有子网 yd-public-a)       │                │
        │          │                    │                │
        │          ▼                    ▼                ▼
        │   0.0.0.0/0 → IGW     Aurora Serverless v2 (PostgreSQL 16)
        │          │            yd-aurora（DB 子网 yd-db-a / yd-db-b，无出网路由）
        │          ▼
        │   GitHub API (api.github.com)
```

## VPC 网络规划（ap-southeast-2，VPC 10.0.0.0/16）

| 子网 | CIDR | AZ | 路由表 | 用途 |
| --- | --- | --- | --- | --- |
| `yd-public-a` | `10.0.1.0/24` | ap-southeast-2a | `yd-public-rt`：`0.0.0.0/0 → IGW` | IGW 出网子网：NAT Gateway、跳板机 |
| `yd-app-a` | `10.0.11.0/24` | ap-southeast-2a | `yd-app-rt`：`0.0.0.0/0 → NAT` | Lambda（私有） |
| `yd-app-b` | `10.0.12.0/24` | ap-southeast-2b | `yd-app-rt`：`0.0.0.0/0 → NAT` | Lambda（私有，跨 AZ） |
| `yd-db-a` | `10.0.21.0/24` | ap-southeast-2a | `yd-db-rt`：仅 local | Aurora（DB 子网组） |
| `yd-db-b` | `10.0.22.0/24` | ap-southeast-2b | `yd-db-rt`：仅 local | Aurora（DB 子网组） |

安全组：

| 安全组 | 入站 | 出站 |
| --- | --- | --- |
| `yd-sg-lambda` | 无 | 全部（经 NAT 访问 GitHub 与 Aurora 5432） |
| `yd-sg-db` | 5432 仅来自 `yd-sg-lambda`、`yd-sg-bastion` | 默认 |
| `yd-sg-bastion` | 22 仅来自管理员公网 IP（或使用 SSM 不开放入站） | 默认 |

## 应用模块

| 模块 | 目录 | 部署位置 | 说明 |
| --- | --- | --- | --- |
| `app-view` | `apps/app-view` | S3 + CloudFront | Next.js 静态导出，搜索预览、添加、筛选、编辑、删除 |
| `app → server` | `apps/server` | Lambda + API Gateway HTTP API | REST 接口、GitHub 客户端、PostgreSQL 仓储 |
| 数据库 | `apps/server/db/schema.sql` | Aurora Serverless v2 PostgreSQL 16 | `profiles` 表，通过跳板机初始化 |
| Android 客户端 | `apps/android` | 用户设备（APK 由 CI 构建） | Compose 列表/详情，只读展示已入库人员 |
| CI/CD | `.github/workflows` | GitHub Actions | 测试构建 + 部署 S3/CloudFront/Lambda |

接口与数据模型：[specs/contracts/api.md](../specs/contracts/api.md)。

## 关键设计决策

- 单一公有子网承担 IGW 出网：NAT Gateway 放在 `yd-public-a`，私有 Lambda 子网仅通过 NAT 出网访问 GitHub，
  满足“一个子网负责 IGW 出网、其他子网部署 Lambda”。
- Aurora 与 Lambda 同 VPC：数据库位于独立 DB 子网（无默认路由），公有访问关闭，仅安全组放通 5432。
- 数据库管理走跳板机：跳板机在公有子网，通过 SSH 登录执行 `psql` 或建立 SSH 端口转发，不暴露数据库到公网。
- Lambda 使用 Node.js 20、esbuild 单文件产物 `dist/handler.mjs`（已内置 `pg` 等依赖），通过浏览器可视化页面上传 zip。
- 前端通过 `NEXT_PUBLIC_API_BASE_URL` 在构建时绑定 API Gateway Invoke URL，无运行时服务端。
- AWS 资源的创建与修改全部通过控制浏览器进行可视化点击操作完成（不使用 AWS CLI 或控制台命令），见 [aws-console-runbook.md](aws-console-runbook.md)；
  GitHub Actions 仅用于自动化发布与回滚。
