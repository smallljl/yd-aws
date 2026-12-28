---
description: 从需求到交付的 JavaScript 动态开发工作流
argument-hint: 项目目录 [--commit feature|task]
---

用户输入为 $ARGUMENTS。

按同包的 .agents/skills/yd-workflow/SKILL.md 执行。先定位与此命令文件同包的 workflow.mjs，使用其绝对路径，将用户给出的项目根目录作为 --project。

1. 先执行 doctor 体检，读取目标 AGENTS.md、docs 和现有状态，核对环境、数据库、分支和改动归属。
2. 有状态时 status 和 dispatch --full 恢复原节点。无状态时 init，保留用户选择的 feature 或 task 提交模式。
3. 按 dispatch 输出实际开发，依赖和文件范围明确才并行，主会话负责收口。
4. 通过 verify 执行真实检查、review 调用独立 Codex，依据结果推进。不要跳过失败或伪造产物。
5. W7a 更新索引和经验文档，next 自动勾选。W7b 有选择地暂存，precommit 通过后执行本地 git commit，不推送。
6. 连续失败或真正的外部阻塞时按当前断点报告原因。全部完成后返回交付报告及覆盖限制。
