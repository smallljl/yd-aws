// 保留 Better Stack 的十个节点 ID。W6 在批次和提交点各执行一次，验证范围不同。
export const workflow = {
  name: "yd-dynamic-workflow",
  entry: "01-init",
  commit: "feature",
  lineLimit: 800,
  maxParallel: 3,
  maxFixRounds: 3,
  blockingPriorities: ["P0", "P1"],
  review: { maxChars: 180_000, timeoutMs: 480_000 },
};

// 角色与提示供 CLI 和 AI 宿主共用。涉及文件、Git 和进程的动作由宿主执行。
export const nodes = {
  "01-init": {
    label: "W1 · 准备与恢复", role: "yd-planner", position: "init",
    instruction: "核对项目根目录、AGENTS.md、docs、工作分支与待提交改动的归属。确认环境和数据库目标，已有状态先用 status 核对断点。",
  },
  "02-plan": {
    label: "W2 / W3 · 规格与取批", role: "yd-planner", position: "planning",
    instruction: "把需求拆入 specs/features/<功能>/tasks.md，逐项注明 AC、前置条件、写入路径和共享契约。plan 预览，next 按依赖取批。规格为空时继续拆解。",
  },
  "03-implement": {
    label: "W4 · 开发", role: "yd-coder", position: "developing",
    instruction: "仅实现本批任务。并行时由 Queen 分配互斥路径，核对接口后合并。成员失败时用 fallback 收回剩余工作。先不要勾选任务，完成后 next。",
  },
  "06-batch-qa": {
    label: "W6 · 批次测试", role: "yd-verifier", position: "developed",
    instruction: "优先核对 dispatch.requiredCheck。按任务走查每一条 AC，固化回归用例。用 verify -- <程序> <参数...> 运行覆盖本批的测试入口。缺少真实环境时用 block 说明限制。",
  },
  "07-consolidate": {
    label: "W7a · 打包与沉淀", role: "yd-planner", position: "tested",
    instruction: "核对测试记录，更新 specs/INDEX.md 和 AGENTS.md。next 自动勾选本批并计算提交点。其他文件有修改时 retest 重测。此处不提交。",
  },
  "04-review": {
    label: "W5 · 独立审查", role: "yd-reviewer", position: "consolidated",
    instruction: "检查敏感信息和变更范围。review --dry-run 只预检，review 调用只读 Codex 一轮。P0/P1 转修复，工具异常暂停。",
  },
  "05-fix": {
    label: "就地修复", role: "yd-fixer", position: "fixing",
    instruction: "复现根因并作最小修复。next --note 记录修复与证据，阻塞项按 #1、#2 等报告序号逐条说明。回到对应测试，不重复送审。",
  },
  "08-regression": {
    label: "W6 · 提交点回归", role: "yd-verifier", position: "reviewed",
    instruction: "按 dispatch.requiredCheck 或项目约定，用 verify -- <程序> <参数...> 执行项目的组合检查入口，覆盖类型、lint、相关测试和已固化用例。失败修复后重新回归。",
  },
  "09-commit": {
    label: "W7b · 硬门提交", role: "yd-coder", position: "regressed",
    instruction: "核对暂存区只包含验收范围，排除 .workflow/。先执行 precommit 校验工作区、暂存区和证据，通过后由宿主执行一次 git commit，不 push。成功后 next 校验提交父节点和内容，失败用 next --result fail --note 记录原因。",
  },
  "10-deliver": {
    label: "W8 · 交付", role: "yd-reviewer", position: "delivering",
    instruction: "依次执行 verify -- <全量测试入口>、review、verify --kind audit -- <安全与依赖审计入口>。核对文档与 AC 后用 next --note 说明覆盖范围和限制，生成交付报告。",
  },
};
