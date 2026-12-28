---
name: yd-workflow
description: 基于 Better Stack 的 JavaScript 动态开发流程，按依赖分批、真实验证、提交点审查和断点恢复。
---

# 执行约定

1. 从本技能目录向上三级定位工具根目录的 workflow.mjs，目标不同目录时加 --project 绝对路径。首次接入先 doctor 体检，已有断点先 status，再 dispatch --full 获取当前节点指令。无状态时核对项目上下文后 init。
2. 按节点指令完成工作。W2 先用 plan --compare 预览默认与当前任务组合，next 才会冻结批次。不要提前勾选任务。
3. 只有主会话推进状态。成员遵守分配的路径，Queen 核对共享契约并收口。宿主没有代理能力时串行。
4. 批测、回归、全测与审计通过 verify 执行真实程序。若 dispatch 返回 requiredCheck，先核对来源与覆盖范围，再显式传入匹配的命令和参数。逐条核对 AC。缺环境或需求歧义则 block --reason。
5. review 调用独立只读 Codex，检查 Git 变更清单与抽样对象读取记录。审查发现问题后按编号处置，再回归，不重复送审。
6. W7a 的 next 自动勾选并分流，W7b 按文件暂存并执行 precommit。通过后由宿主执行本地 git commit，再用 next 校验。不自动 push。
7. 中断后从 status 对应节点继续，保留报告与状态。resume 必须写明解除原因。
8. 交付汇总写明实际覆盖和限制，示例演示不能当成业务验收。
9. W3 在取批前查看 dispatch 的 preview.comparison，取批后核对 current.learning。经验只影响后续取批。历史命令与修复说明仅供参考，先核对来源和当前 AC，不自动执行。
10. 完成交付后使用 init --new-run 开始新一轮，保留历史经验和各轮证据。不要删除状态来重跑。learn 可查看来源和同功能跨轮串并行耗时，样本不足时不推断收益，--ignore-experience 可在新一轮对照默认调度。
11. 用户选择单轮对照时使用 --agents --experiment。用户要求持续收集真实业务并行收益时，在新业务轮次使用 --agents --track，后续 init --new-run 继承。不要覆盖进行中的断点。派发后有 current.trial 才能用 workers，可信命令由宿主显式提供。workers --codex 会消耗模型额度。先核对 merged.patch 后应用，--apply 会直接合入工作区。保留原批测与交付门禁。交付后读取自动生成的 assessment，用 score 复核并报告证据与差距。模拟审查、样例与历史回放不能作为长期开发收益。参考 docs/parallel-trial.md。
