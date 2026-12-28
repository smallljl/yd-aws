# yd dynamic workflow

YD Flow 用 React 展示工作流的执行路径、阶段详情和耗时分布。命令行执行器使用 Node.js 20+ 和 Git，可独立运行。首次使用界面时，在本目录安装依赖并启动预览。

```powershell
npm ci
npm run dev
```

打开 [本机界面](http://127.0.0.1:4173/)，点击左上角项目名切换记录。当前目录没有初始化时，首页展示 [示例回放](http://127.0.0.1:4173/?demo=1)。用 `npm run dev -- --project D:/your-project` 可直接查看指定项目。详情见 [回放操作](docs/flow-visualization.md) 和 [真实数据接入](docs/live-binding.md)。

运行 `npm run build` 后，双击 `dist/index.html` 即可离线展示示例。

## 复核 100 分验收清单

在工具目录执行以下命令。预演读取项目剩余任务，验收运行工具自己的测试。两者都不会改写目标项目的断点或执行其业务脚本。

```powershell
node workflow.mjs forecast --project D:/your-project
npm run acceptance -- --project D:/your-project
```

验收按[原有的 25 项清单](docs/project-ready.md#本地开发验收清单)逐项列出依据，保存在 `.scratch/acceptance.json`。本机需要 Git、Node.js 20+、已安装的 npm 依赖以及 Edge 或通过 `FLOW_BROWSER` 指定的 Chromium。默认复核本机的独立审查记录。没有记录时，审查两项待验证。加 `--live` 会在新建的隔离项目调用两轮真实 Codex 审查，使用模型额度。首次运行没有本地对照演练时会自动生成一份模拟审查样例。

执行失败时报告标为 failed，不产生总分。检查运行成功仍可能有待验证项。真实长期收益只由指定项目的交付证据决定。运行命令和结果解释见[验收说明](docs/acceptance.md)。

![YD Flow 工作流回放](docs/flow-preview.png)

[查看两轮独立读仓记录](http://127.0.0.1:4173/?project=verified&panel=reviews)与[验收清单](docs/project-ready.md)。在本机重新生成样例可执行 `npm run smoke:live -- --verified`，会调用两轮真实审查。自进化面板按功能展示跨轮串并行观察。通过 `npm run benchmark:parallel` 可单独比较三组本地检查耗时。

要验证开发任务是否真正并行，运行 `npm run demo:trial`，再启动或重启 `npm run dev`。打开[串并行配对明细](http://127.0.0.1:4173/?project=trial&panel=learning)，可逐对查看批次、耗时、返工与降级。演练用真实进程和 Git 提交、模拟审查。接入真实项目请看[串并行对照指南](docs/parallel-trial.md)。

希望持续记录真实业务效果时，首次在目标项目使用 `init --agents --track`。之后每次 `init --new-run` 继承对照设置。交付时自动核验长期收益并写入交付报告。可用 `node workflow.mjs score --project D:/your-project` 只读复核这一项的 4 分。演练和历史源码回放不参与评分。

## 先试运行

```powershell
node workflow.mjs check
node workflow.mjs demo
node workflow.mjs demo --commit task --failure
npm test
```

示例先并行完成客服 API 与页面，再串行做依赖它们的测试。feature 模式将这两批合成一个提交点，task 模式每批进入提交点。

## 接入项目

第一次使用先看[项目开发指南与验收清单](docs/project-ready.md)。在真实项目的「运行概览」里点「项目体检」，可以检查分支、任务、断点和证据。

可以保留这个目录，在命令中用绝对路径引用执行器。目标必须是已有至少一个提交的 Git 项目根目录。

```powershell
# 只读体检，先核对运行环境、分支和现有改动
node D:/learn/project/yd-workflow/workflow.mjs doctor --project D:/your-project

# 只读查看原项目可执行批次，不修改原有状态
node D:/learn/project/yd-workflow/workflow.mjs plan --project D:/learn/project/better-stack-app

# 在新的项目或隔离工作区启动
node D:/learn/project/yd-workflow/workflow.mjs init --project D:/your-project --commit feature --base main --agents
node D:/learn/project/yd-workflow/workflow.mjs dispatch --project D:/your-project --full
```

使用前把目标项目的 `.workflow/` 加入其 `.gitignore`，并核对开发分支、已有改动归属、环境与数据库目标。已有旧版状态时 init 会拒绝覆盖。迁移请使用独立工作区，保留旧断点和证据。

首次使用 `--agents` 表示 AI 宿主确实支持多代理，省略时串行。后续 `init --new-run` 继承代理设置，可用 `--serial` 切回串行。CLI 负责选择任务、检查证据和保存状态，AI 宿主负责实现、派发代理、合并代码和执行本地提交。默认流程不会自行生成业务代码或启动 AI 代理。另有可选 `--agents --experiment` 模式，在可对照的批次中显式运行 `workers --codex` 才会调用开发模型，每项一次，消耗额度。

## 规格格式

每个功能使用 `specs/features/<功能名>/tasks.md`，同时编写 requirements.md 中的验收标准和 design.md 中的共享契约。

```markdown
# FAQ

- [ ] T-FAQ-01 查询接口 (AC-FAQ-01)
  <!-- yd {"kind":"code","paths":["apps/api/faq.js"],"dependsOn":[]} -->
- [ ] T-FAQ-02 聊天页面 (AC-FAQ-02)
  <!-- yd {"kind":"code","paths":["apps/web/chat.js"],"dependsOn":[]} -->
- [ ] T-FAQ-03 集成测试 (AC-FAQ-01、AC-FAQ-02)
  <!-- yd {"kind":"test","paths":["test/faq.test.js"],"dependsOn":["T-FAQ-01","T-FAQ-02"]} -->
```

功能依赖可在所有任务之前声明 `<!-- yd-feature {"dependsOn":["base"]} -->`。kind 支持 code、db、test、external、other。只有依赖满足、明确路径互不重叠的 code 任务会并行。路径声明用于调度判断，成员仍须遵守分配范围。

兼容 Better Stack 的 T-RI-01、AC-RI-01 和标题加状态复选框。缺少明确元数据的旧任务按串行处理。空规格、未知依赖和循环依赖不能当成全部完成。缺少 AC 的待办需要先补齐。

## 每个节点怎么执行

以下命令在目标项目根目录中运行，`<执行器>` 替换为本目录 workflow.mjs 的绝对路径。每次先查看 dispatch，再执行该节点工作。

| 当前节点 | 操作 |
| --- | --- |
| W2 / W3 规格与取批 | 编写规格，运行 `node <执行器> plan` 预览，`next` 冻结批次 |
| W4 开发 | AI 实现本批代码后运行 `next`，不提前勾选任务 |
| W6 批次测试 | `verify -- node scripts/check-batch.mjs`，脚本应覆盖本批每条 AC |
| W7a 沉淀 | `next` 勾选本批，计算累计行数并自动分流 |
| W5 审查 | 先 `review --dry-run` 检查范围，再 `review` 调用真实 Codex |
| 修复 | 修复后 `next --note "根因、修复与证据"`，有 findings 时逐条说明 #1、#2 |
| W6 提交点回归 | `verify -- node scripts/check-regression.mjs` |
| W7b 提交 | 按文件暂存，`precommit` 通过后执行一次本地 git commit，再 `next` 验证提交 |
| W8 交付 | 全测 verify、分支 review、审计 verify，最后 `next --note "文档核对及已知限制"` |

可在项目根目录配置 [四项固定命令](examples/workflow.checks.json)。执行器在初始化时读取配置，核对宿主显式传入的命令。批测和回归也可以按任务选择命令，见[本仓配置](workflow.checks.json)。

| 阶段 | 本仓配置 | 执行方式 |
| --- | --- | --- |
| 批测和回归 | `"host"` | 由宿主按验收条件选择对应测试，通过 `verify --` 显式运行 |
| 交付全测 | `["node", "ci/check-all.mjs"]` | 运行后端、前端、Android 和基础设施检查。加 `--skip-android` 只能用于局部验证 |
| 交付审计 | `["node", "ci/check-audit.mjs"]` | 审计三个 npm 项目的生产依赖，扫描业务敏感信息 |

测试日志保留在目标 `.workflow/checks/`。工作流会核对退出码、阶段、原始命令、批次所属提交点、Git 快照和文件摘要。重测后以最后一次通过的记录为准。宿主仍须逐条核对测试能否覆盖验收条件。

Windows 下 verify 直接调用可执行程序。组合检查可写成 Node 脚本，通过 spawnSync 顺序运行各检查，任何检查失败都返回非零。也可显式运行 `powershell.exe -NoProfile -File scripts/check.ps1`，脚本需传播失败退出码。

## 动态规则

- 每批仅一个功能。依赖结果必须在前一批通过后才能使用。
- feature 模式在功能结束或累计新增加删除行数达到 800 时进入提交点，task 模式每批进入。
- 每提交点独立审查一轮，修复后回归。中断后恢复同一快照的报告时，核对独立读仓来源和 Git 对象。普通轮次拒绝模拟报告。仅隔离实验在初始化时显式使用 `--rehearsal`，演练只能读取模拟报告，下一轮须重新指定。
- 批测失败回批测，审查、回归和提交失败修复后回回归。同一来源连续失败三次暂停。
- 中断后用 status 和 dispatch 恢复当前节点。block --reason 暂停，resume --note 恢复。
- W7a 之后要补改文件可 retest 返回批测，提交前有补改可 retest 返回回归。
- 所有任务完成且没有未提交批次才进入交付。交付要求全测、分支审查、审计和覆盖说明。分支终审发现阻塞项后，修复补交必须是本轮最后一笔提交，需重新全测并审计。新增任务留到下一轮。

真实审查需要已登录的 Codex CLI。保留当前 Codex 配置中的模型。审查材料包括完整文本 diff，疑似凭据、二进制或过大的材料会在本地中止，相关检测不能替代人工敏感信息核对。

## 文件说明

| 文件 | 用途 |
| --- | --- |
| workflow.config.mjs | 节点职责和策略 |
| workflow.mjs | 命令行入口 |
| scripts/planner.mjs | 任务依赖和并行调度 |
| scripts/engine.mjs | 可独立测试的状态机 |
| scripts/specs.mjs | 读取旧版和新版规格、安全勾选 |
| scripts/repository.mjs | Git 快照、原子保存和进程锁 |
| scripts/actions.mjs | 真实验证与提交检查 |
| scripts/doctor.mjs | 项目体检和接入诊断 |
| scripts/assurance.mjs | 任务勾选、证据摘要、回归和暂存区比对 |
| scripts/check-policy.mjs | 固定各检查阶段的命令参数 |
| scripts/codex-review.mjs | 只读 Codex 审查与报告校验 |
| scripts/review-access.mjs | 核对 Git 差异清单、对象内容与 CLI 工具调用结果 |
| scripts/throughput.mjs、scripts/trial.mjs | 跨轮耗时、配对、进程重叠与合入验证 |
| scripts/assessment.mjs、scripts/benefit.mjs | 跨轮复核交付、审查、补丁与实际并行收益 |
| scripts/workers.mjs、scripts/codex-worker.mjs | 隔离任务、检查文件范围、生成补丁与可选 Codex 接入 |
| .claude/agents/ | 六个角色职责 |
| docs/design.md | 设计与参考图的对应关系 |
| web/main.jsx | React 工作流界面入口 |
| web/ExecutionPath.jsx | 交互式 SVG 路径、玻璃节点与回路 |
| web/live.mjs | 真实节点与历史事件映射 |
| scripts/preview.mjs | 本机预览和只读接口 |

`npm run check` 检查执行器并构建 React 界面。`npm test` 运行工作流和数据映射测试。`npm run test:ui` 使用本机浏览器验证离线交互与真实状态同步。

当前版本提供本地调度和宿主接入接口。常规代理由宿主隔离，对照模式的 `workers` 提供独立 Git 目录。旧版状态没有自动迁移。自动化集成测试使用模拟报告，另提供 node scripts/smoke-live.mjs 运行隔离项目的真实 Codex 验收，每次会调用两轮本机已登录的 Codex。

## 经验积累与自适应调度

每次推进会从执行历史生成 .workflow/experience.json 和 .workflow/lessons.md。W3 取批时读取同一份经验，dispatch 展示本批使用的依据、修复记录和已成功的检查入口。

- 同一功能的代理首次降级，最多并行两项。再次降级先串行。每两个不同批次一次通过，恢复一级。降级当批、返工或重测不计入恢复。
- 同一范围在两个批次验证失败，后续单独验证。联合失败只拆原组合。两个提交点在同一文件发现阻塞问题时也会单独处理。批测和审查各自恢复。
- 槽位紧张时优先考虑下游依赖链长的就绪任务。没有并行代理时仍然串行执行。
- 修复经验保留功能、任务编号、原始说明、运行编号与事件序号，便于追溯。
- 检查命令统计实际通过、失败和耗时，供宿主核对，不自动执行历史命令。
- 学习只调整后续取批。当前批次仍保持冻结，800 行阈值、独立审查、回归与提交门禁保持原规则。

运行 node workflow.mjs learn --project <项目> 查看经验。交付后可用 init --new-run 开启下一轮，旧状态归档，经验继续积累，各轮审查和检查日志分别保存。进行中的断点不能被 new-run 覆盖。

运行 `node workflow.mjs plan --project <项目> --compare` 对照当前安排与默认调度。加 `--ignore-experience` 只影响这次预览。新一轮 init 加同名参数则整轮只记录经验。

运行 `npm run demo:learn` 后启动或重启 `npm run dev`，打开[自进化实验](http://127.0.0.1:4173/?project=learning&panel=learning)。详见[实验步骤、恢复条件与测速](docs/self-learning.md)。

W7a 可在批测后更新 AGENTS.md 和 specs/INDEX.md，代码变化需要 retest。自动生成的 test-report.md、checks.md、regression.md 和 review-log.md 保留命令、结果、快照及审查处置。

支持项目命令的 Claude 宿主可加载同包 .claude/commands/yd/workflow.md，使用 /yd:workflow 入口。CLI 可直接使用。
